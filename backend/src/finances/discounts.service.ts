import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { ActingUser, actorStamp } from '../audit/actor';
import { PrismaService } from '../prisma/prisma.service';
import { validMonth } from './invoice-reporting';

export const DISCOUNT_CATEGORIES = ['SOCIAL_CASE', 'SIBLINGS', 'STAFF_CHILD', 'OTHER'];
export const DISCOUNT_KINDS = ['PERCENT', 'AMOUNT'];
export type DiscountInput = {
  studentId: string; academicYearId?: string; category: string; reason: string;
  registrationKind?: string | null; registrationValue?: number | null;
  tuitionKind?: string | null; tuitionValue?: number | null;
  startMonth?: string | null; endMonth?: string | null;
};
type DiscountRule = { id: string; tuitionKind: string | null; tuitionValue: number | null; startMonth: string | null; endMonth: string | null };

/** Amount removed from one monthly invoice; 0 when the rule does not cover that month. */
export function tuitionDiscount(rule: DiscountRule | null | undefined, month: string, gross: number) {
  if (!rule || !rule.tuitionKind || !rule.tuitionValue || !Number.isSafeInteger(gross) || gross <= 0) return 0;
  if ((rule.startMonth && month < rule.startMonth) || (rule.endMonth && month > rule.endMonth)) return 0;
  return discountValue(rule.tuitionKind, rule.tuitionValue, gross);
}
export function discountValue(kind: string, value: number, gross: number) {
  return Math.max(0, Math.min(gross, kind === 'PERCENT' ? Math.round(gross * value / 100) : value));
}
function part(kind: unknown, value: unknown, label: string) {
  if (kind === undefined || kind === null || kind === '') return { kind: null, value: null };
  if (!DISCOUNT_KINDS.includes(kind as string)) throw new BadRequestException(`Type de réduction invalide (${label}).`);
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (kind === 'PERCENT' ? (value as number) > 100 : (value as number) > 10_000_000)) throw new BadRequestException(kind === 'PERCENT' ? `Pourcentage de 1 à 100 requis (${label}).` : `Montant entier positif en F CFA requis (${label}).`);
  return { kind: kind as string, value: value as number };
}
function manager(actor: ActingUser) {
  if (!actor?.roles?.some(r => r === 'ADMIN' || r === 'DIRECTEUR')) throw new ForbiddenException('Réservé à l’administrateur et au directeur.');
  return actorStamp(actor);
}
const statusOf = (amount: number, paid: number) => amount - paid <= 0 ? InvoiceStatus.PAID : paid > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID;

/**
 * Keeps every monthly invoice of the pupil for the year in line with the discount now active (or none):
 * amount = tariff − discount, whatever the discount was when the invoice was issued. Payments are never touched;
 * an invoice already paid beyond its new amount is left as it is and returned to be reviewed.
 */
export async function syncTuitionDiscounts(tx: Prisma.TransactionClient, studentId: string, academicYearId: string) {
  const rule = await tx.studentDiscount.findFirst({ where: { studentId, academicYearId, revokedAt: null }, orderBy: { createdAt: 'desc' } });
  const invoices = await tx.invoice.findMany({ where: { studentId, academicYearId, type: 'TUITION', cancelledAt: null, billingMonth: { not: null } }, orderBy: { billingMonth: 'asc' } });
  const changed: { invoiceId: string; month: string; before: number; after: number }[] = [], toReview: { invoiceId: string; month: string; paid: number; after: number }[] = [];
  for (const invoice of invoices) {
    const gross = invoice.grossAmount ?? invoice.amount + invoice.discountAmount;
    const discount = tuitionDiscount(rule, invoice.billingMonth!, gross), amount = gross - discount, discountId = discount ? rule!.id : null;
    if (amount === invoice.amount && discount === invoice.discountAmount && discountId === invoice.discountId) continue;
    if (invoice.paidAmount > amount) { toReview.push({ invoiceId: invoice.id, month: invoice.billingMonth!, paid: invoice.paidAmount, after: amount }); continue; }
    await tx.invoice.update({ where: { id: invoice.id }, data: { amount, balance: amount - invoice.paidAmount, status: statusOf(amount, invoice.paidAmount),
      grossAmount: discount ? gross : null, discountAmount: discount, discountId } });
    changed.push({ invoiceId: invoice.id, month: invoice.billingMonth!, before: invoice.amount, after: amount });
  }
  return { changed, toReview };
}

const monthRange = (month: string) => ({ start: new Date(month + '-01T00:00:00Z'), end: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) - 1) });

@Injectable()
export class DiscountsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(academicYearId?: string) {
    if (academicYearId !== undefined && (typeof academicYearId !== 'string' || academicYearId.length > 100)) throw new BadRequestException('Année scolaire invalide.');
    const year = academicYearId ? await this.prisma.academicYear.findUnique({ where: { id: academicYearId } }) : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('Année scolaire introuvable.');
    const [rows, invoices] = await Promise.all([
      this.prisma.studentDiscount.findMany({ where: { academicYearId: year.id }, orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
        include: { student: { select: { id: true, firstName: true, lastName: true, matricule: true, enrollments: { where: { academicYearId: year.id }, take: 1, select: { classroom: { select: { name: true } } } } } } } }),
      this.prisma.invoice.findMany({ where: { academicYearId: year.id, cancelledAt: null, discountAmount: { gt: 0 } }, select: { discountId: true, discountAmount: true, type: true } }),
    ]);
    const granted = (id: string, type?: string) => invoices.filter(i => i.discountId === id && (!type || i.type === type)).reduce((s, i) => s + i.discountAmount, 0);
    return {
      academicYear: { id: year.id, name: year.name, startDate: year.startDate, endDate: year.endDate },
      totals: { active: rows.filter(r => !r.revokedAt).length, socialCases: rows.filter(r => !r.revokedAt && r.category === 'SOCIAL_CASE').length,
        granted: invoices.reduce((s, i) => s + i.discountAmount, 0), registration: invoices.filter(i => i.type === 'REGISTRATION').reduce((s, i) => s + i.discountAmount, 0), tuition: invoices.filter(i => i.type === 'TUITION').reduce((s, i) => s + i.discountAmount, 0) },
      rows: rows.map(({ student, ...r }) => ({ ...r, student: { id: student.id, name: `${student.firstName} ${student.lastName}`, matricule: student.matricule, classroom: student.enrollments[0]?.classroom?.name || null },
        grantedRegistration: granted(r.id, 'REGISTRATION'), grantedTuition: granted(r.id, 'TUITION') })),
    };
  }

  async create(data: DiscountInput, actor: ActingUser) {
    const author = manager(actor);
    if (!data || typeof data.studentId !== 'string' || !data.studentId || data.studentId.length > 100) throw new BadRequestException('Choisissez un élève.');
    if (!DISCOUNT_CATEGORIES.includes(data.category)) throw new BadRequestException('Catégorie invalide.');
    if (typeof data.reason !== 'string' || data.reason.trim().length < 10 || data.reason.length > 1000) throw new BadRequestException('Motif de 10 à 1 000 caractères requis.');
    const registration = part(data.registrationKind, data.registrationValue, 'inscription');
    const tuition = part(data.tuitionKind, data.tuitionValue, 'mensualités');
    if (!registration.kind && !tuition.kind) throw new BadRequestException('Indiquez une réduction sur l’inscription, les mensualités, ou les deux.');
    const startMonth = data.startMonth || null, endMonth = data.endMonth || null;
    for (const m of [startMonth, endMonth]) if (m !== null && !validMonth(m)) throw new BadRequestException('Mois AAAA-MM invalide.');
    if ((startMonth || endMonth) && !tuition.kind) throw new BadRequestException('La période ne concerne que les mensualités.');
    if (startMonth && endMonth && startMonth > endMonth) throw new BadRequestException('Le mois de début doit précéder le mois de fin.');
    const reason = data.reason.trim();
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${data.studentId} FOR UPDATE`);
      const student = await tx.student.findUnique({ where: { id: data.studentId }, include: { departure: true, enrollments: { include: { academicYear: true } } } });
      if (!student) throw new NotFoundException('Élève introuvable.');
      if (student.departure) throw new BadRequestException('Cet élève a quitté l’école : aucune réduction ne peut être ajoutée.');
      const enrollment = data.academicYearId ? student.enrollments.find(e => e.academicYearId === data.academicYearId) : student.enrollments.find(e => e.academicYear.isCurrent);
      if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour cette année scolaire.');
      const year = enrollment.academicYear;
      for (const m of [startMonth, endMonth]) if (m) { const r = monthRange(m); if (r.end < year.startDate || r.start > year.endDate) throw new BadRequestException('Mois hors de l’année scolaire.'); }
      if (await tx.studentDiscount.count({ where: { studentId: student.id, academicYearId: year.id, revokedAt: null } })) throw new ConflictException('Une réduction est déjà active pour cet élève cette année. Retirez-la d’abord pour en enregistrer une nouvelle.');
      let invoice: any = null, registrationDiscount = 0;
      if (registration.kind) {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${student.id} AND "academicYearId" = ${year.id} AND type = 'REGISTRATION' FOR UPDATE`);
        const invoices = await tx.invoice.findMany({ where: { studentId: student.id, academicYearId: year.id, type: 'REGISTRATION', cancelledAt: null } });
        if (invoices.length !== 1) throw new BadRequestException(invoices.length ? 'Plusieurs factures d’inscription existent : faites vérifier le dossier.' : 'Aucune facture d’inscription active pour cette année : choisissez « Aucune réduction » sur l’inscription.');
        invoice = invoices[0];
        if (invoice.discountAmount > 0) throw new ConflictException('L’inscription a déjà reçu une réduction.');
        registrationDiscount = discountValue(registration.kind, registration.value!, invoice.amount);
        if (invoice.amount - registrationDiscount < invoice.paidAmount) throw new BadRequestException(`L’inscription est déjà payée (${invoice.paidAmount.toLocaleString('fr-FR')} F) au-delà du montant réduit. Choisissez « Aucune réduction » sur l’inscription, ou un remboursement si nécessaire.`);
      }
      const discount = await tx.studentDiscount.create({ data: {
        studentId: student.id, academicYearId: year.id, category: data.category, reason,
        registrationKind: registration.kind, registrationValue: registration.value, tuitionKind: tuition.kind, tuitionValue: tuition.value,
        startMonth: tuition.kind ? startMonth : null, endMonth: tuition.kind ? endMonth : null,
        registrationInvoiceId: invoice?.id ?? null, registrationDiscount,
        actorId: author.id, actorName: author.name, actorRole: author.role,
      } });
      if (invoice && registrationDiscount > 0) {
        const amount = invoice.amount - registrationDiscount, balance = amount - invoice.paidAmount;
        await tx.invoice.update({ where: { id: invoice.id }, data: { grossAmount: invoice.amount, discountAmount: registrationDiscount, discountId: discount.id, amount, balance,
          status: balance <= 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID } });
      }
      const sync = await syncTuitionDiscounts(tx, student.id, year.id);
      await tx.businessAudit.create({ data: { action: 'STUDENT_DISCOUNT_GRANTED', entityId: discount.id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({ studentId: student.id, academicYearId: year.id, category: data.category, registration, tuition, startMonth, endMonth, registrationInvoiceId: invoice?.id ?? null, previousAmount: invoice?.amount ?? null, registrationDiscount, invoicesChanged: sync.changed, invoicesToReview: sync.toReview }) } });
      return { ...discount, invoicesChanged: sync.changed, invoicesToReview: sync.toReview };
    });
  }

  async revoke(id: string, data: { reason?: string }, actor: ActingUser) {
    const author = manager(actor);
    if (typeof data?.reason !== 'string' || data.reason.trim().length < 10 || data.reason.length > 1000) throw new BadRequestException('Motif de 10 à 1 000 caractères requis.');
    const reason = data.reason.trim();
    return this.prisma.$transaction(async tx => {
      const initial = await tx.studentDiscount.findUnique({ where: { id } });
      if (!initial) throw new NotFoundException('Réduction introuvable.');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${initial.studentId} FOR UPDATE`);
      const current = await tx.studentDiscount.findUniqueOrThrow({ where: { id } });
      if (current.revokedAt) throw new ConflictException('Cette réduction est déjà retirée.');
      const updated = await tx.studentDiscount.update({ where: { id }, data: { revokedAt: new Date(), revokedReason: reason, revokedById: author.id, revokedByName: author.name, revokedByRole: author.role } });
      // The registration invoice returns to its tariff (payments are kept; a balance may reappear).
      let registrationRestored: { invoiceId: string; before: number; after: number } | null = null;
      if (current.registrationInvoiceId) {
        const invoice = await tx.invoice.findUnique({ where: { id: current.registrationInvoiceId } });
        if (invoice && !invoice.cancelledAt && invoice.discountId === id && invoice.discountAmount > 0) {
          const amount = invoice.grossAmount ?? invoice.amount + invoice.discountAmount;
          await tx.invoice.update({ where: { id: invoice.id }, data: { amount, balance: amount - invoice.paidAmount, status: statusOf(amount, invoice.paidAmount), grossAmount: null, discountAmount: 0, discountId: null } });
          registrationRestored = { invoiceId: invoice.id, before: invoice.amount, after: amount };
        }
      }
      const sync = await syncTuitionDiscounts(tx, current.studentId, current.academicYearId);
      await tx.businessAudit.create({ data: { action: 'STUDENT_DISCOUNT_REVOKED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({ studentId: current.studentId, academicYearId: current.academicYearId, registrationRestored, invoicesChanged: sync.changed, invoicesToReview: sync.toReview }) } });
      return { ...updated, registrationRestored, invoicesChanged: sync.changed, invoicesToReview: sync.toReview };
    });
  }
}
