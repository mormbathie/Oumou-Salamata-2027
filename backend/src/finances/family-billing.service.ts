import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { FinancesService } from './finances.service';
import { TuitionBillingService } from './tuition-billing.service';

const invoiceSelect = { id: true, invoiceNumber: true, title: true, type: true, billingMonth: true, amount: true, paidAmount: true, balance: true, dueDate: true, status: true } as const;
// Africa/Dakar is UTC all year.
const currentMonth = () => new Date().toISOString().slice(0, 7);

/**
 * Family billing: one statement and one payment for all the children of a parent, and the payment of a whole
 * school year at once. The months still to bill are created by As-Sakina's own monthly billing rules (amounts,
 * discounts, the month included in the registration), never by another calculation.
 */
@Injectable()
export class FamilyBillingService {
  constructor(private readonly prisma: PrismaService, private readonly finances: FinancesService, private readonly tuition: TuitionBillingService) {}

  private method(value: unknown) {
    if (!Object.values(PaymentMethod).includes(value as PaymentMethod)) throw new BadRequestException('Mode de paiement invalide.');
    return value as PaymentMethod;
  }

  private text(value: unknown, label: string) {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.length > 1000) throw new BadRequestException(`${label} invalide (1 000 caractères maximum).`);
    return value.trim() || undefined;
  }

  /** A parent's children: as main parent, or as another person responsible for the pupil. */
  private children(parentId: string) {
    return { OR: [{ parentId }, { guardians: { some: { parentId } } }] };
  }

  /** The parent, each child with their open invoices. */
  async family(parentId: string) {
    const parent = await this.prisma.parent.findUnique({ where: { id: parentId }, select: { id: true, firstName: true, lastName: true, phone: true, email: true } });
    if (!parent) throw new NotFoundException('Parent introuvable.');
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } });
    const children = await this.prisma.student.findMany({
      where: { ...this.children(parentId), departure: { is: null } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, matricule: true,
        enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, select: { classroom: { select: { name: true } } } },
        invoices: { where: { cancelledAt: null, balance: { gt: 0 } }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }], select: invoiceSelect } },
    });
    const rows = children.map(child => ({ id: child.id, firstName: child.firstName, lastName: child.lastName, matricule: child.matricule,
      classroom: child.enrollments[0]?.classroom?.name || null, enrolled: child.enrollments.length > 0, invoices: child.invoices,
      balance: child.invoices.reduce((sum, invoice) => sum + invoice.balance, 0) }));
    return { parent, academicYear: year, children: rows, balance: rows.reduce((sum, row) => sum + row.balance, 0) };
  }

  /** What paying the whole year means for a pupil: months to create, open invoices of the year, total and approval token. */
  private async yearPlan(tx: Prisma.TransactionClient, studentId: string) {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { id: true, firstName: true, lastName: true, matricule: true, departure: { select: { id: true } } } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    if (student.departure) throw new BadRequestException('Cet élève a quitté l’établissement.');
    const months = await this.tuition.studentYearPlan(tx, studentId, currentMonth());
    const open = await tx.invoice.findMany({ where: { studentId, academicYearId: months.academicYearId, cancelledAt: null, balance: { gt: 0 } }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }], select: invoiceSelect });
    const total = months.create.reduce((sum, row) => sum + row.amount, 0) + open.reduce((sum, row) => sum + row.balance, 0);
    // The cashier pays exactly what the preview showed: any change (new invoice, payment, discount, tariff) asks for a new preview.
    const approvalToken = createHash('sha256').update(JSON.stringify({ studentId, create: months.create, blocked: months.blocked, open: open.map(row => [row.id, row.balance]) })).digest('hex');
    return { student, months, open, total, approvalToken };
  }

  /** Preview of the whole-year payment: nothing is created or paid. */
  async yearPreview(studentId: string) {
    return this.prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const plan = await this.yearPlan(tx, studentId);
      return { studentId, student: plan.student, academicYear: plan.months.academicYear, classroom: plan.months.classroom,
        toCreate: plan.months.create, skipped: plan.months.skipped, blocked: plan.months.blocked, open: plan.open, total: plan.total, approvalToken: plan.approvalToken };
    }, { isolationLevel: 'RepeatableRead' });
  }

  /** Whole school year: creates the remaining monthly invoices and pays everything still due this year, in one go. */
  async payYear(studentId: string, data: { paymentMethod?: string; reference?: string; notes?: string; approvalToken?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const paymentMethod = this.method(data?.paymentMethod);
    const reference = this.text(data?.reference, 'Référence'), notes = this.text(data?.notes, 'Notes');
    if (typeof data?.approvalToken !== 'string' || !data.approvalToken) throw new BadRequestException('Affichez d’abord l’aperçu du paiement de l’année.');
    const batchId = randomUUID();
    const result = await this.prisma.$transaction(async tx => {
      // Same locking order as the monthly billing (class, then pupil): the two never create the same month.
      const enrollment = await tx.enrollment.findFirst({ where: { studentId, status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroomId: true } });
      if (enrollment) await tx.$queryRaw(Prisma.sql`SELECT id FROM "Classroom" WHERE id = ${enrollment.classroomId} FOR UPDATE`);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`);
      const plan = await this.yearPlan(tx, studentId);
      if (plan.approvalToken !== data.approvalToken) throw new ConflictException('Les factures de l’élève ont changé depuis l’aperçu. Affichez à nouveau l’aperçu avant d’encaisser.');
      if (plan.months.blocked.length) throw new BadRequestException(`Des mensualités sont à vérifier avant de payer l’année (${plan.months.blocked.map(row => row.label).join(', ')}). Réglez-les dans Finances.`);
      for (const line of plan.months.create) await this.tuition.createMonthInvoice(tx, plan.months, studentId, line, author);
      const open = await tx.invoice.findMany({ where: { studentId, academicYearId: plan.months.academicYearId, cancelledAt: null, balance: { gt: 0 } }, select: { id: true, balance: true } });
      if (!open.length) throw new BadRequestException('Toute l’année est déjà réglée.');
      const payments = await this.finances.settleInTransaction(tx, open, { paymentMethod, reference, notes: notes || `Paiement de l’année ${plan.months.academicYear}` }, author, batchId);
      const total = payments.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'TUITION_YEAR_PAID', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ batchId, academicYear: plan.months.academicYear, createdMonths: plan.months.create.map(row => row.month), payments, total, paymentMethod }) } });
      return { batchId, count: payments.length, total, createdMonths: plan.months.create.length };
    }, { timeout: 30000 });
    return { ...result, receipt: await this.batchReceipt(result.batchId) };
  }

  /** Pays the chosen open invoices of a family's children together, with one family receipt. */
  async payFamily(parentId: string, data: { invoices?: { id: string; balance: number }[]; paymentMethod?: string; reference?: string; notes?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const paymentMethod = this.method(data?.paymentMethod);
    const reference = this.text(data?.reference, 'Référence'), notes = this.text(data?.notes, 'Notes');
    const items = Array.isArray(data?.invoices) ? data.invoices : [];
    if (!items.length || items.length > 300 || items.some(item => !item?.id || typeof item.id !== 'string' || !Number.isSafeInteger(item.balance) || item.balance <= 0)
      || new Set(items.map(item => item.id)).size !== items.length) throw new BadRequestException('Sélection de factures invalide.');
    const batchId = randomUUID();
    await this.prisma.$transaction(async tx => {
      const owned = await tx.invoice.count({ where: { id: { in: items.map(item => item.id) }, cancelledAt: null, student: this.children(parentId) } });
      if (owned !== items.length) throw new BadRequestException('Une facture n’appartient pas à un enfant de cette famille.');
      const payments = await this.finances.settleInTransaction(tx, items, { paymentMethod, reference, notes }, author, batchId);
      const total = payments.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'FAMILY_PAYMENT_SETTLED', entityId: parentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ batchId, payments, total, paymentMethod }) } });
    }, { timeout: 30000 });
    return { batchId, receipt: await this.batchReceipt(batchId) };
  }

  /** Everything needed to print (or print again) one grouped receipt. */
  async batchReceipt(batchId: string) {
    if (!batchId || typeof batchId !== 'string' || batchId.length > 64) throw new BadRequestException('Reçu introuvable.');
    const payments = await this.prisma.payment.findMany({ where: { batchId, cancelledAt: null }, orderBy: { createdAt: 'asc' }, include: {
      invoice: { select: { ...invoiceSelect, academicYear: { select: { name: true } }, student: { select: { id: true, firstName: true, lastName: true, matricule: true,
        parent: { select: { firstName: true, lastName: true, phone: true } },
        enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { classroom: { select: { name: true } } } } } } } },
    } });
    if (!payments.length) throw new NotFoundException('Reçu introuvable ou annulé.');
    const first = payments[0];
    return {
      batchId, reference: `RG-${batchId.slice(0, 8).toUpperCase()}`, paymentDate: first.paymentDate, paymentMethod: first.paymentMethod,
      paymentReference: first.reference, receivedBy: first.receivedBy, receivedByRole: first.receivedByRole, academicYear: first.invoice.academicYear?.name || null,
      payer: first.invoice.student.parent,
      total: payments.reduce((sum, row) => sum + row.amount, 0),
      lines: payments.map(row => ({ paymentNumber: row.paymentNumber, amount: row.amount, invoiceNumber: row.invoice.invoiceNumber, title: row.invoice.title,
        type: row.invoice.type, billingMonth: row.invoice.billingMonth, balanceAfter: row.invoice.balance,
        student: { id: row.invoice.student.id, firstName: row.invoice.student.firstName, lastName: row.invoice.student.lastName, matricule: row.invoice.student.matricule,
          classroom: row.invoice.student.enrollments[0]?.classroom?.name || null } })),
    };
  }
}
