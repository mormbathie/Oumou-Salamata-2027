import { defaultOptions, readPolicy } from '../fee-settings/fee-policy';
import { invoiceWhere, financialTotals, receiptTotals, monthLabel, type InvoiceQuery } from './invoice-reporting';
import { TuitionBillingService } from './tuition-billing.service';
import { cashDay, openCashDay } from './cash-day';
import { schoolFees, optionTariffs } from '../school/school-options';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, InvoiceStatus, InvoiceType, PaymentMethod } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ActingUser, actorStamp } from '../audit/actor';

const PAYMENT_RESULT_INCLUDE = {
  student: {
    include: {
      parent: true,
      enrollments: { include: { classroom: true } },
    },
  },
  payments: { orderBy: { paymentDate: 'desc' as const } },
  academicYear: true,
};

@Injectable()
export class FinancesService {
  constructor(private prisma: PrismaService) {}

  async getInvoices(params: InvoiceQuery = {}) {
    const invoices = await this.prisma.invoice.findMany({where:invoiceWhere(params),include:{
      student:{include:{parent:true,enrollments:{include:{classroom:true},orderBy:{enrollmentDate:'desc'}}}},
      payments:{include:{refunds:true},orderBy:[{paymentDate:'desc'},{id:'asc'}]},academicYear:true,
    },orderBy:[{createdAt:'desc'},{id:'asc'}]});
    return invoices.map(invoice=>({...invoice,...receiptTotals(invoice),student:{...invoice.student,
      enrollments:invoice.student.enrollments.filter(e=>e.academicYearId===invoice.academicYearId)}}));
  }

  /** Every payment, newest first, a page at a time: `nextSkip` is null once the list is exhausted. */
  async paymentHistory(skip = 0, take = 30) {
    const start = Number.isInteger(skip) && skip > 0 ? skip : 0;
    const size = Number.isInteger(take) ? Math.min(100, Math.max(1, take)) : 30;
    const rows = await this.prisma.payment.findMany({
      skip: start, take: size + 1,
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, paymentNumber: true, amount: true, paymentDate: true, paymentMethod: true, reference: true, receivedBy: true, notes: true, batchId: true,
        cancelledAt: true, cancellationReason: true, cancelledByName: true,
        refunds: { select: { amount: true } },
        invoice: { select: { invoiceNumber: true, title: true, type: true, student: { select: { id: true, firstName: true, lastName: true, matricule: true } } } },
      },
    });
    const items = rows.slice(0, size).map(({ refunds, ...payment }) => ({ ...payment, refunded: refunds.reduce((sum, refund) => sum + refund.amount, 0) }));
    return { items, nextSkip: rows.length > size ? start + size : null };
  }

  async overview(params: InvoiceQuery = {}) {
    return this.prisma.$transaction(async tx=>{
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const academicYear=params.academicYearId?await tx.academicYear.findUnique({where:{id:params.academicYearId}}):await tx.academicYear.findFirst({where:{isCurrent:true}});
      if(params.academicYearId&&!academicYear)throw new NotFoundException('Année scolaire introuvable.');
      const scope={...params,...(academicYear?{academicYearId:academicYear.id}:{})};
      const invoices=await new FinancesService(tx as PrismaService).getInvoices(scope);
      const classes=await tx.classroom.findMany({where:academicYear?{academicYearId:academicYear.id}:{},orderBy:{name:'asc'}});
      if(params.classroomId&&!classes.some(c=>c.id===params.classroomId))throw new BadRequestException('Classe étrangère à l’année sélectionnée.');
      return {invoices,stats:financialTotals(invoices),scope,academicYear,classes};
    },{isolationLevel:'RepeatableRead'});
  }

  async getInvoice(id: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        student: {
          include: {
            parent: true,
            enrollments: {
              include: { classroom: true },
            },
          },
        },
        payments: {
          include: { refunds: true },
          orderBy: { paymentDate: 'desc' },
        },
        academicYear: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Facture avec l'ID ${id} non trouvée`);
    }

    return invoice;
  }

  async createInvoice(data: {
    studentId: string;
    academicYearId?: string;
    title: string;
    type: InvoiceType;
    amount: number;
    dueDate: string | Date;
  }, actor: ActingUser) {
    const author = actorStamp(actor);
    if (!Object.values(InvoiceType).includes(data.type) || !Number.isSafeInteger(data.amount) || data.amount <= 0 || !Number.isFinite(new Date(data.dueDate).getTime())) throw new BadRequestException('Type, montant ou échéance invalide.');
    if (data.type === InvoiceType.TUITION) throw new BadRequestException('Utilisez la génération de mensualités avec un mois facturé et un récapitulatif.');
    let academicYearId = data.academicYearId;
    if (!academicYearId) {
      const currentYear = await this.prisma.academicYear.findFirst({
        where: { isCurrent: true },
      });
      academicYearId = currentYear?.id;
    }

    if (!academicYearId) {
      throw new BadRequestException('Année académique non définie');
    }

    const year = new Date().getFullYear();
    const invoiceNumber = `FAC-${year}-${randomUUID().toUpperCase()}`;

    return this.prisma.invoice.create({
      data: {
        invoiceNumber,
        studentId: data.studentId,
        academicYearId,
        title: data.title,
        type: data.type,
        amount: data.amount,
        paidAmount: 0,
        balance: data.amount,
        dueDate: new Date(data.dueDate),
        status: InvoiceStatus.UNPAID,
        createdById: author.id,
        createdByName: author.name,
        createdByRole: author.role,
      },
      include: { student: true },
    });
  }

  async recordPayment(data: {
    invoiceId: string;
    amount: number;
    paymentMethod: PaymentMethod;
    reference?: string;
    notes?: string;
    paymentDate?: string | Date;
    clientRequestId?: string;
  }, actor: ActingUser) {
    const author = actorStamp(actor);
    const clientRequestId = typeof data.clientRequestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(data.clientRequestId) ? data.clientRequestId : undefined;
    // The same collection sent again (connection lost before the answer, double tap) gets its receipt back.
    const recorded = async (db: Prisma.TransactionClient | PrismaService = this.prisma) => {
      if (!clientRequestId) return null;
      const payment = await db.payment.findFirst({ where: { clientRequestId, invoiceId: data.invoiceId, cancelledAt: null } });
      if (!payment) return null;
      const invoice = await db.invoice.findUnique({ where: { id: payment.invoiceId }, include: PAYMENT_RESULT_INCLUDE });
      return invoice ? { ...invoice, createdPayment: payment, alreadyRecorded: true } : null;
    };
    const previous = await recorded();
    if (previous) return previous;
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: data.invoiceId },
    });

    if (!invoice) {
      throw new NotFoundException(`Facture avec l'ID ${data.invoiceId} introuvable`);
    }

    if (data.paymentDate && !Number.isFinite(new Date(data.paymentDate).getTime())) throw new BadRequestException('Date de paiement invalide.');
    if (!Object.values(PaymentMethod).includes(data.paymentMethod)) throw new BadRequestException('Mode de paiement invalide.');
    if (!Number.isFinite(data.amount) || data.amount <= 0) {
      throw new BadRequestException('Le montant du paiement doit être un nombre supérieur à zéro');
    }

    if (invoice.cancelledAt) throw new BadRequestException('Cette facture est annulée.');
    if (data.amount > invoice.balance) {
      // The first copy may have been recorded a moment ago.
      const justRecorded = await recorded();
      if (justRecorded) return justRecorded;
      throw new BadRequestException(invoice.balance <= 0
        ? 'Cette facture est déjà entièrement payée. Actualisez la liste pour voir son reçu.'
        : `Le montant (${data.amount}) dépasse le solde restant (${invoice.balance})`);
    }

    const year = new Date().getFullYear();
    const paymentNumber = 'REC-' + year + '-' + randomUUID().slice(0, 8).toUpperCase();

    return this.prisma.$transaction(async (tx) => {
      if (clientRequestId) {
        // Copies of one collection arriving together wait for each other; the later ones answer with the first.
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${'PAYMENT-REQUEST:' + clientRequestId}))`);
        const first = await recorded(tx);
        if (first) return first;
      }
      await openCashDay(tx, cashDay(data.paymentDate ? new Date(data.paymentDate) : new Date()));
      const updated = await tx.invoice.updateMany({
        where: { id: invoice.id, cancelledAt: null, balance: { gte: data.amount } },
        data: {
          paidAmount: { increment: data.amount },
          balance: { decrement: data.amount },
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException('Le solde de cette facture a changé. Actualisez la page avant de réessayer.');
      }

      const payment = await tx.payment.create({
        data: {
          paymentNumber,
          invoiceId: invoice.id,
          amount: data.amount,
          paymentDate: data.paymentDate ? new Date(data.paymentDate) : new Date(),
          paymentMethod: data.paymentMethod,
          reference: data.reference,
          receivedBy: author.name,
          receivedById: author.id,
          receivedByRole: author.role,
          notes: data.notes,
          clientRequestId,
        },
      });

      const include = PAYMENT_RESULT_INCLUDE;
      const updatedInvoice = await tx.invoice.findUnique({ where: { id: invoice.id }, include });
      if (!updatedInvoice) throw new NotFoundException('Facture introuvable après l’enregistrement du paiement.');

      const status = updatedInvoice.balance <= 0
        ? InvoiceStatus.PAID
        : updatedInvoice.paidAmount > 0
          ? InvoiceStatus.PARTIAL
          : InvoiceStatus.UNPAID;
      const invoiceWithStatus = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status },
        include,
      });

      return { ...invoiceWithStatus, createdPayment: payment };
    });
  }

  async settleBatch(data: {
    invoices: { id: string; balance: number }[];
    paymentMethod: PaymentMethod;
    reference?: string;
    notes?: string;
  }, actor: ActingUser) {
    if (!Array.isArray(data.invoices) || !data.invoices.length || data.invoices.length > 1000) {
      throw new BadRequestException('Sélectionnez entre 1 et 1 000 factures.');
    }
    if (!Object.values(PaymentMethod).includes(data.paymentMethod)) throw new BadRequestException('Mode de paiement invalide.');
    if (data.invoices.some(item => !item || typeof item.id !== 'string' || !item.id || !Number.isSafeInteger(item.balance) || item.balance <= 0)
      || new Set(data.invoices.map(item => item.id)).size !== data.invoices.length) {
      throw new BadRequestException('Sélection de factures invalide.');
    }
    if ([data.reference, data.notes].some(value => value !== undefined && (typeof value !== 'string' || value.length > 1000))) {
      throw new BadRequestException('Référence ou notes invalides (1 000 caractères maximum).');
    }
    const author = actorStamp(actor);
    const batchId = randomUUID();
    return this.prisma.$transaction(async tx => {
      const payments = await this.settleInTransaction(tx, data.invoices, data, author, batchId);
      const total = payments.reduce((sum, payment) => sum + payment.amount, 0);
      await tx.businessAudit.create({ data: {
        action: 'PAYMENT_BATCH_SETTLED', entityId: batchId,
        actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ payments, total, paymentMethod: data.paymentMethod }),
      } });
      return { batchId, count: payments.length, total, payments };
    }, { timeout: 30000 });
  }

  /**
   * Pays the given invoices in full inside the caller's transaction, all with the same batch (one grouped
   * receipt). Each invoice must still have exactly the balance the cashier approved, otherwise nothing is paid.
   */
  async settleInTransaction(tx: Prisma.TransactionClient, invoices: { id: string; balance: number }[],
    data: { paymentMethod: PaymentMethod; reference?: string; notes?: string }, author: { id: string; name: string; role: string }, batchId: string) {
    const paymentDate = new Date();
    await openCashDay(tx, cashDay(paymentDate));
    const payments: { invoiceId: string; paymentId: string; paymentNumber: string; amount: number }[] = [];
    // Stable order and exact approved balances prevent stale selections and double payment.
    for (const item of [...invoices].sort((a, b) => a.id.localeCompare(b.id))) {
      const updated = await tx.invoice.updateMany({
        where: { id: item.id, cancelledAt: null, balance: item.balance },
        data: { paidAmount: { increment: item.balance }, balance: 0, status: InvoiceStatus.PAID },
      });
      if (updated.count !== 1) throw new BadRequestException('Une facture a changé ou est déjà réglée. Aucun paiement du lot n’a été enregistré. Actualisez la page.');
      const payment = await tx.payment.create({ data: {
        invoiceId: item.id, amount: item.balance, paymentDate, paymentMethod: data.paymentMethod,
        paymentNumber: 'REC-' + paymentDate.getFullYear() + '-' + randomUUID().toUpperCase(),
        reference: data.reference, notes: data.notes, batchId,
        receivedBy: author.name, receivedById: author.id, receivedByRole: author.role,
      } });
      payments.push({ invoiceId: item.id, paymentId: payment.id, paymentNumber: payment.paymentNumber, amount: item.balance });
    }
    return payments;
  }

  async generateTuitionInvoicesForClass(data: any, actor: ActingUser) {
    return new TuitionBillingService(this.prisma).generate(data, actor);
  }

  async createActivityInvoice(data: { studentId: string; category: string; month?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    if (!['KIMONO', 'KARATE', 'TRANSPORT', 'EVENING'].includes(data.category)) throw new BadRequestException('Catégorie invalide.');
    const monthly = data.category !== 'KIMONO';
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${data.studentId} FOR UPDATE`);
      const student = await tx.student.findUnique({ where: { id: data.studentId }, include: {
        enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, include: { classroom: true, academicYear: true } },
      } });
      const enrollment = student?.enrollments[0];
      if (!student || !enrollment || student.status !== 'ACTIVE') throw new BadRequestException('Élève actif inscrit requis.');
      if (['KIMONO', 'KARATE'].includes(data.category) && ['TPS', 'PS'].includes(enrollment.classroom.level)) throw new BadRequestException('Karaté et Kimono interdits en TPS et PS.');
      if (data.category === 'KARATE' && !student.karate) throw new BadRequestException('L’option Karaté doit être active.');
      if (data.category === 'TRANSPORT' && !student.transportZone) throw new BadRequestException('Indiquez d’abord la zone de transport de l’élève dans son dossier.');
      if (data.category === 'EVENING' && !student.eveningClasses) throw new BadRequestException('L’option Cours du soir doit être active dans le dossier de l’élève.');
      if (monthly && (!data.month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(data.month))) throw new BadRequestException('Mois requis au format AAAA-MM.');
      const billingKey = `${data.category}:${student.id}:${enrollment.academicYearId}:${monthly ? data.month : 'once'}`;
      const prices: any = { ...defaultOptions, ...optionTariffs, ...((await readPolicy(tx, enrollment.academicYearId))?.options || {}) };
      const amount = data.category === 'KIMONO' ? prices.kimono : data.category === 'KARATE' ? prices.karateMonthly
        : data.category === 'EVENING' ? prices.eveningMonthly : prices[`transport${student.transportZone}`];
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new BadRequestException('Tarif introuvable : vérifiez les tarifs des options.');
      const month = monthly ? monthLabel(data.month!) : '';
      const title = { KIMONO: 'Vente Kimono', KARATE: `Karaté ${data.month}`, TRANSPORT: `Transport ${month} (zone ${student.transportZone})`, EVENING: `Cours du soir ${month}` }[data.category as 'KIMONO'];
      // The unique key protects concurrent submissions, not only clicks in the UI.
      return tx.invoice.upsert({ where: { billingKey }, update: {}, create: {
        billingKey, category: data.category, studentId: student.id, academicYearId: enrollment.academicYearId,
        invoiceNumber: 'FAC-' + new Date().getFullYear() + '-' + randomUUID().slice(0, 12).toUpperCase(),
        title, type: data.category === 'TRANSPORT' ? InvoiceType.TRANSPORT : InvoiceType.OTHER, amount, paidAmount: 0, balance: amount, dueDate: new Date(), status: InvoiceStatus.UNPAID,
        createdById: author.id, createdByName: author.name, createdByRole: author.role,
      }, include: { student: true, payments: { orderBy: { paymentDate: 'desc' } } } });
    });
  }

  async getFinancialStats(query?: string | InvoiceQuery) {
    const params = typeof query === 'string' ? {academicYearId:query} : query || {};
    const result=await this.overview(params);
    return {...result.stats,recentPayments:result.invoices.flatMap(i=>i.payments.filter(p=>!p.cancelledAt).map(p=>({...p,invoice:{...i,payments:undefined}}))).sort((a,b)=>+b.paymentDate-+a.paymentDate).slice(0,10)};
  }
}
