import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PaymentMethod } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { applyPolicy, readPolicy } from '../fee-settings/fee-policy';
import { FinancesService } from '../finances/finances.service';
import { TuitionBillingService, julyForYear } from '../finances/tuition-billing.service';
import { banner, schoolLogo } from '../data-transfer/export-design';
import {
  DEFAULT_EXPENSE_FUND, DEFAULT_INCOME_FUND, FUNDS, checkMonth, fundLabel, invoiceFund, isDaara, monthEnd, monthName, monthOf, monthStart,
  monthsBetween, ordinaryMonthly, salaryDue, servedMonth, splitPayment, timing, tuitionShares,
} from './funds';

type ClassRow = { classroomId: string | null; name: string; level: string | null; daara: boolean; tuition: number; fullDay: number; late: number; earlier: number; advance: number; total: number; expected: { count: number; amount: number; paidCount: number; balance: number } };
type FundRow = { key: string; label: string; families: number; cashbookIncome: number; income: number; salariesDue: number; salariesPaid: number; salaries: number; expenses: number; charges: number; net: number };
const GRID_KINDS = ['TUITION', 'KARATE', 'TRANSPORT', 'EVENING'] as const;
const ADVANCE_LABEL = 'Avances (AVJ)';

/**
 * The director's monthly report ("BILAN DU MOIS"), computed from what the application already records:
 * family payments split by class and by pot (the journée continue share apart from the tuition), the cash
 * book's other income and expenses, and the month's salaries. Money paid ahead for a coming month (the June
 * down payment, "AVJ") is shown apart and counts in the report of the month it pays for.
 */
@Injectable()
export class MonthlyReportService {
  constructor(private readonly prisma: PrismaService, private readonly finances: FinancesService, private readonly billing: TuitionBillingService) {}

  private async yearFor(month: string, academicYearId?: string) {
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: String(academicYearId) } });
      if (!year) throw new NotFoundException('Année scolaire introuvable.');
      return year;
    }
    return await this.prisma.academicYear.findFirst({ where: { startDate: { lte: monthEnd(month) }, endDate: { gte: monthStart(month) } }, orderBy: { isCurrent: 'desc' } })
      || await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
  }

  async years() {
    return this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' }, select: { id: true, name: true, isCurrent: true, startDate: true, endDate: true } });
  }

  /** Classes of the year with their prices applied, and the pupil → class map of each school year involved. */
  private async classesOf(yearIds: string[], studentIds: string[]) {
    const ids = [...new Set(yearIds)];
    const [classrooms, enrollments, policies] = await Promise.all([
      this.prisma.classroom.findMany({ where: { academicYearId: { in: ids } }, orderBy: { name: 'asc' } }),
      this.prisma.enrollment.findMany({ where: { academicYearId: { in: ids }, studentId: { in: [...new Set(studentIds)] } }, select: { studentId: true, academicYearId: true, classroomId: true } }),
      Promise.all(ids.map(async id => [id, await readPolicy(this.prisma, id)] as const)),
    ]);
    const policy = new Map(policies);
    const classes = new Map(classrooms.map(classroom => {
      const priced = applyPolicy(classroom, policy.get(classroom.academicYearId) || null);
      return [classroom.id, { ...classroom, ordinary: ordinaryMonthly(priced, policy.get(classroom.academicYearId)), daara: isDaara(classroom) }];
    }));
    const classOf = new Map(enrollments.map(enrollment => [`${enrollment.studentId}:${enrollment.academicYearId}`, enrollment.classroomId]));
    return { classes, classOf };
  }

  async report(monthInput: unknown, academicYearId?: string) {
    const month = checkMonth(monthInput);
    const year = await this.yearFor(month, academicYearId);
    const report = await this.compute(month, year?.id || null);
    const firstMonth = year ? monthOf(year.startDate) : month;
    const previous = monthsBetween(firstMonth, month).filter(item => item < month);
    const history: { month: string; label: string; income: number; charges: number; net: number }[] = [];
    for (const item of previous) {
      const past = await this.compute(item, year?.id || null);
      history.push({ month: item, label: monthName(item), income: past.totals.income, charges: past.totals.charges, net: past.totals.net });
    }
    const carried = history.reduce((sum, item) => sum + item.net, 0);
    const closing = await this.prisma.monthlyReportClosing.findUnique({ where: { month } });
    let closed: any = null;
    if (closing) {
      const snapshot = JSON.parse(closing.snapshot || '{}');
      closed = { closedAt: closing.createdAt, actorName: closing.actorName, note: closing.note, totals: snapshot.totals, changed: JSON.stringify(snapshot.totals) !== JSON.stringify(report.totals) };
    }
    return { ...report, academicYear: year ? { id: year.id, name: year.name } : null, history, cumulative: { previousMonths: previous.length, carried, balance: carried + report.totals.net }, closing: closed };
  }

  /** The figures of one month (no history): used for the report, each past month of the cumulative and the closing. */
  private async compute(month: string, academicYearId: string | null) {
    const start = monthStart(month), end = monthEnd(month);
    const paymentInclude = { invoice: { select: { id: true, type: true, category: true, amount: true, grossAmount: true, billingMonth: true, billingKey: true, academicYearId: true, studentId: true } } } as const;
    const [inMonth, earlier, refunds] = await Promise.all([
      this.prisma.payment.findMany({ where: { cancelledAt: null, paymentDate: { gte: start, lte: end }, invoice: academicYearId ? { academicYearId } : {} }, include: paymentInclude }),
      // Paid before this month for this month: the June down payments, counted in June's report.
      this.prisma.payment.findMany({ where: { cancelledAt: null, paymentDate: { lt: start }, invoice: { type: 'TUITION', billingMonth: month, ...(academicYearId ? { academicYearId } : {}) } }, include: paymentInclude }),
      this.prisma.refund.findMany({ where: { refundedOn: { gte: start, lte: end }, payment: { invoice: academicYearId ? { academicYearId } : {} } }, include: { payment: { include: paymentInclude } } }),
    ]);
    const counted = [...inMonth, ...earlier];
    const invoiceIds = [...new Set([...counted.map(payment => payment.invoiceId), ...refunds.map(refund => refund.payment.invoiceId)])];
    const siblings = invoiceIds.length ? await this.prisma.payment.findMany({ where: { invoiceId: { in: invoiceIds }, cancelledAt: null }, select: { id: true, invoiceId: true, amount: true, paymentDate: true, createdAt: true }, orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] }) : [];
    const paidBefore = new Map<string, number>();
    const running = new Map<string, number>();
    for (const payment of siblings) { paidBefore.set(payment.id, running.get(payment.invoiceId) || 0); running.set(payment.invoiceId, (running.get(payment.invoiceId) || 0) + payment.amount); }

    const expectedInvoices = await this.prisma.invoice.findMany({ where: { type: 'TUITION', billingMonth: month, cancelledAt: null, ...(academicYearId ? { academicYearId } : {}) }, select: { studentId: true, academicYearId: true, amount: true, paidAmount: true, balance: true } });
    const yearIds = [...counted.map(payment => payment.invoice.academicYearId), ...refunds.map(refund => refund.payment.invoice.academicYearId), ...(academicYearId ? [academicYearId] : [])];
    const studentIds = [...counted.map(payment => payment.invoice.studentId), ...refunds.map(refund => refund.payment.invoice.studentId), ...expectedInvoices.map(invoice => invoice.studentId)];
    const { classes, classOf } = await this.classesOf(yearIds, studentIds);

    const classRows = new Map<string, ClassRow>();
    const classRow = (classroomId: string | null) => {
      const key = classroomId || 'NONE';
      if (!classRows.has(key)) {
        const classroom = classroomId ? classes.get(classroomId) : null;
        classRows.set(key, { classroomId, name: classroom?.name || 'Sans classe', level: classroom?.level || null, daara: !!classroom?.daara, tuition: 0, fullDay: 0, late: 0, earlier: 0, advance: 0, total: 0, expected: { count: 0, amount: 0, paidCount: 0, balance: 0 } });
      }
      return classRows.get(key)!;
    };
    if (academicYearId) for (const classroom of classes.values()) if (classroom.academicYearId === academicYearId) classRow(classroom.id);
    const funds = new Map<string, FundRow>(FUNDS.map(fund => [fund.key, { key: fund.key, label: fund.label, families: 0, cashbookIncome: 0, income: 0, salariesDue: 0, salariesPaid: 0, salaries: 0, expenses: 0, charges: 0, net: 0 }]));
    const sources = new Map<string, { fundKey: string; label: string; amount: number }>();
    const addSource = (fundKey: string, label: string, amount: number) => {
      const key = `${fundKey}:${label}`;
      const row = sources.get(key) || { fundKey, label, amount: 0 };
      row.amount += amount; sources.set(key, row);
    };
    const timingTotals = { late: 0, advance: 0, earlier: 0 };

    /** Splits an amount of a payment (or minus a refund) between class row and pots. */
    const book = (invoice: (typeof counted)[number]['invoice'], paymentId: string, paymentAmount: number, amount: number, when: 'CURRENT' | 'LATE' | 'EARLIER') => {
      const classroomId = classOf.get(`${invoice.studentId}:${invoice.academicYearId}`) || null;
      const classroom = classroomId ? classes.get(classroomId) : null;
      const row = classRow(classroomId);
      const fundKey = invoiceFund(invoice, classroom);
      if (invoice.type === 'TUITION') {
        const shares = fundKey === 'HIFZ' ? { tuition: invoice.amount, fullDay: 0 } : tuitionShares(invoice, classroom?.ordinary || 0);
        const split = splitPayment(shares, paidBefore.get(paymentId) || 0, paymentAmount);
        const ratio = paymentAmount ? amount / paymentAmount : 0;
        const tuition = Math.round(split.tuition * ratio), fullDay = amount - tuition;
        row.tuition += tuition; row.fullDay += fullDay; row.total += amount;
        if (when === 'LATE') { row.late += amount; timingTotals.late += amount; }
        if (when === 'EARLIER') { row.earlier += amount; timingTotals.earlier += amount; }
        funds.get(fundKey)!.families += tuition; addSource(fundKey, fundKey === 'HIFZ' ? 'Mensualités du hifz' : 'Mensualités', tuition);
        if (fullDay) { funds.get('JOURNEE_CONTINUE')!.families += fullDay; addSource('JOURNEE_CONTINUE', 'Part journée continue des mensualités', fullDay); }
        return;
      }
      funds.get(fundKey)!.families += amount;
      addSource(fundKey, sourceLabel(invoice), amount);
    };

    for (const payment of inMonth) {
      const served = servedMonth(payment.invoice);
      const when = timing(served, month);
      if (payment.invoice.type === 'TUITION' && when === 'ADVANCE') {
        const classroomId = classOf.get(`${payment.invoice.studentId}:${payment.invoice.academicYearId}`) || null;
        classRow(classroomId).advance += payment.amount; timingTotals.advance += payment.amount;
        continue;
      }
      book(payment.invoice, payment.id, payment.amount, payment.amount, when === 'LATE' ? 'LATE' : 'CURRENT');
    }
    for (const payment of earlier) book(payment.invoice, payment.id, payment.amount, payment.amount, 'EARLIER');
    for (const refund of refunds) {
      const payment = refund.payment;
      // A refund of money paid ahead for a later month comes off that month's down payments, not this month's pots.
      if (payment.invoice.type === 'TUITION' && timing(servedMonth(payment.invoice), month) === 'ADVANCE') {
        const classroomId = classOf.get(`${payment.invoice.studentId}:${payment.invoice.academicYearId}`) || null;
        classRow(classroomId).advance -= refund.amount; timingTotals.advance -= refund.amount;
        continue;
      }
      book(payment.invoice, payment.id, payment.amount, -refund.amount, 'CURRENT');
    }

    for (const invoice of expectedInvoices) {
      const row = classRow(classOf.get(`${invoice.studentId}:${invoice.academicYearId}`) || null);
      row.expected.count++; row.expected.amount += invoice.amount; row.expected.balance += invoice.balance;
      if (invoice.balance <= 0) row.expected.paidCount++;
    }

    // Cash book: other income and expenses of the month. Salary lines are counted by salary month, below.
    const entries = await this.prisma.cashbookEntry.findMany({ where: { cancelledAt: null, date: { gte: start, lte: end } }, include: { category: { select: { name: true, fundKey: true } } } });
    const salaryEntryIds = new Set((await this.prisma.salaryPayment.findMany({ where: { cashbookEntryId: { in: entries.map(entry => entry.id) } }, select: { cashbookEntryId: true } })).map(row => row.cashbookEntryId));
    const expenseLines = new Map<string, { fundKey: string; category: string; amount: number; count: number }>();
    for (const entry of entries) {
      if (salaryEntryIds.has(entry.id)) continue;
      const fundKey = entry.fundKey || entry.category.fundKey || (entry.direction === 'IN' ? DEFAULT_INCOME_FUND : DEFAULT_EXPENSE_FUND);
      const fund = funds.get(fundKey) || funds.get(entry.direction === 'IN' ? DEFAULT_INCOME_FUND : DEFAULT_EXPENSE_FUND)!;
      if (entry.direction === 'IN') { fund.cashbookIncome += entry.amount; addSource(fund.key, entry.category.name, entry.amount); continue; }
      fund.expenses += entry.amount;
      const key = `${fund.key}:${entry.category.name}`;
      const line = expenseLines.get(key) || { fundKey: fund.key, category: entry.category.name, amount: 0, count: 0 };
      line.amount += entry.amount; line.count++; expenseLines.set(key, line);
    }

    // Salaries of the month: what is due counts in the report even if part of it is not paid yet.
    const [employees, salaryPayments] = await Promise.all([
      this.prisma.employee.findMany({ include: { rates: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
      this.prisma.salaryPayment.findMany({ where: { month, cancelledAt: null } }),
    ]);
    const salaries = employees.map(employee => {
      const due = salaryDue(employee, month);
      const paid = salaryPayments.filter(payment => payment.employeeId === employee.id).reduce((sum, payment) => sum + payment.amount, 0);
      return { employeeId: employee.id, name: `${employee.firstName} ${employee.lastName}`.trim(), job: employee.job, fundKey: employee.fundKey, fundLabel: fundLabel(employee.fundKey), due, paid, charge: Math.max(due, paid) };
    }).filter(row => row.due || row.paid);
    for (const row of salaries) {
      const fund = funds.get(row.fundKey) || funds.get(DEFAULT_EXPENSE_FUND)!;
      fund.salariesDue += row.due; fund.salariesPaid += row.paid; fund.salaries += row.charge;
    }

    for (const fund of funds.values()) {
      fund.income = fund.families + fund.cashbookIncome;
      fund.charges = fund.salaries + fund.expenses;
      fund.net = fund.income - fund.charges;
    }
    const fundRows = [...funds.values()];
    const sum = (key: keyof FundRow) => fundRows.reduce((total, fund) => total + (fund[key] as number), 0);
    const classList = [...classRows.values()].sort((a, b) => Number(a.classroomId === null) - Number(b.classroomId === null) || levelOrder(a.level) - levelOrder(b.level) || a.name.localeCompare(b.name, 'fr'));
    return {
      month, monthLabel: monthName(month),
      classes: classList,
      classTotals: classList.reduce((total, row) => ({ tuition: total.tuition + row.tuition, fullDay: total.fullDay + row.fullDay, late: total.late + row.late, earlier: total.earlier + row.earlier, advance: total.advance + row.advance, total: total.total + row.total, expected: total.expected + row.expected.amount, balance: total.balance + row.expected.balance }), { tuition: 0, fullDay: 0, late: 0, earlier: 0, advance: 0, total: 0, expected: 0, balance: 0 }),
      funds: fundRows,
      sources: [...sources.values()].filter(row => row.amount).sort((a, b) => FUNDS.findIndex(f => f.key === a.fundKey) - FUNDS.findIndex(f => f.key === b.fundKey) || b.amount - a.amount),
      salaries,
      expenses: [...expenseLines.values()].sort((a, b) => b.amount - a.amount),
      timing: timingTotals,
      totals: { income: sum('income'), salariesDue: sum('salariesDue'), salariesPaid: sum('salariesPaid'), salaries: sum('salaries'), expenses: sum('expenses'), charges: sum('charges'), net: sum('net'), advance: timingTotals.advance },
    };
  }

  /** Closes the month: its figures are kept as they are now. A later correction shows as a difference. */
  async close(monthInput: unknown, note: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const month = checkMonth(monthInput);
    if (month > new Date().toISOString().slice(0, 7)) throw new BadRequestException('Un mois à venir ne se clôture pas.');
    const report = await this.report(month);
    const text = String(note || '').trim().slice(0, 500) || null;
    try {
      return await this.prisma.$transaction(async tx => {
        const closing = await tx.monthlyReportClosing.create({ data: { month, snapshot: JSON.stringify({ ...report, history: undefined, closing: undefined }), note: text, actorId: author.id, actorName: author.name } });
        await tx.businessAudit.create({ data: { action: 'MONTHLY_REPORT_CLOSED', entityId: month, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ month, totals: report.totals, note: text }) } });
        return closing;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ce mois est déjà clôturé.');
      throw error;
    }
  }

  /** Reopens a closed month (administrator, with a reason); the figures it had stay in the audit trail. */
  async reopen(monthInput: unknown, reason: unknown, actor: ActingUser) {
    if (!actor?.roles?.includes('ADMIN')) throw new ForbiddenException('Seul l’administrateur peut rouvrir un mois clôturé.');
    const author = actorStamp(actor);
    const month = checkMonth(monthInput);
    const text = String(reason || '').trim();
    if (text.length < 5) throw new BadRequestException('Indiquez le motif de la réouverture (5 caractères au moins).');
    return this.prisma.$transaction(async tx => {
      const closing = await tx.monthlyReportClosing.findUnique({ where: { month } });
      if (!closing) throw new BadRequestException('Ce mois n’est pas clôturé.');
      await tx.monthlyReportClosing.delete({ where: { month } });
      await tx.businessAudit.create({ data: { action: 'MONTHLY_REPORT_REOPENED', entityId: month, actorId: author.id, actorName: author.name, actorRole: author.role, reason: text, details: JSON.stringify({ month, closedAt: closing.createdAt, closedBy: closing.actorName, snapshot: JSON.parse(closing.snapshot).totals }) } });
      return { month, reopened: true };
    });
  }

  /**
   * The class sheet of the director: one line per pupil, one column per month. TUITION shows the monthly
   * tuition (with the journée continue share); KARATE, TRANSPORT and EVENING the activity's monthly payments.
   */
  async grid(query: { academicYearId?: string; classroomId?: string; kind?: string }) {
    const kind = (query.kind || 'TUITION') as (typeof GRID_KINDS)[number];
    if (!GRID_KINDS.includes(kind)) throw new BadRequestException('Type de suivi inconnu.');
    const year = query.academicYearId ? await this.prisma.academicYear.findUnique({ where: { id: String(query.academicYearId) } }) : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('Année scolaire introuvable.');
    if (kind === 'TUITION' && !query.classroomId) throw new BadRequestException('Choisissez une classe.');
    const enrollments = await this.prisma.enrollment.findMany({
      where: { academicYearId: year.id, status: 'REGISTERED', ...(query.classroomId ? { classroomId: String(query.classroomId) } : {}) },
      include: { classroom: true, student: { include: { departure: true } } },
    });
    const pupils = enrollments.filter(enrollment => kind === 'TUITION' || (kind === 'KARATE' ? enrollment.student.karate : kind === 'TRANSPORT' ? !!enrollment.student.transportZone : enrollment.student.eveningClasses));
    const studentIds = pupils.map(enrollment => enrollment.studentId);
    const invoiceWhere: Prisma.InvoiceWhereInput = kind === 'TUITION' ? { type: { in: ['TUITION', 'REGISTRATION'] } } : { category: kind };
    const invoices = await this.prisma.invoice.findMany({ where: { academicYearId: year.id, cancelledAt: null, studentId: { in: studentIds }, ...invoiceWhere }, include: { payments: { where: { cancelledAt: null }, select: { amount: true, paymentDate: true } } } });
    const policy = await readPolicy(this.prisma, year.id);
    const months = monthsBetween(monthOf(year.startDate), monthOf(year.endDate));
    const today = new Date().toISOString().slice(0, 7);
    const rows = pupils.map(enrollment => {
      const student = enrollment.student;
      const own = invoices.filter(invoice => invoice.studentId === student.id);
      const included = own.filter(invoice => invoice.type === 'REGISTRATION').map(invoice => invoice.includedTuitionMonth || julyForYear(year));
      const ordinary = ordinaryMonthly(applyPolicy(enrollment.classroom, policy), policy);
      const departed = student.departure?.departedOn ? monthOf(student.departure.departedOn) : null;
      const cells = months.map(month => {
        const invoice = own.find(item => item.type !== 'REGISTRATION' && servedMonth(item) === month);
        if (!invoice) {
          const status = kind === 'TUITION' && included.includes(month) ? 'INCLUDED' : departed && month > departed ? 'STOPPED' : month < monthOf(enrollment.enrollmentDate) ? 'BEFORE' : 'NONE';
          return { month, status, amount: 0, paid: 0, balance: 0, fullDay: 0, paidLate: false, paidAhead: false };
        }
        const lastPayment = invoice.payments.reduce<Date | null>((last, payment) => !last || payment.paymentDate > last ? payment.paymentDate : last, null);
        const firstPayment = invoice.payments.reduce<Date | null>((first, payment) => !first || payment.paymentDate < first ? payment.paymentDate : first, null);
        const status = invoice.amount <= 0 ? 'EXEMPT' : invoice.balance <= 0 ? 'PAID' : invoice.paidAmount > 0 ? 'PARTIAL' : month < today ? 'LATE' : 'UNPAID';
        const fullDay = kind === 'TUITION' && !isDaara(enrollment.classroom) ? tuitionShares(invoice, ordinary).fullDay : 0;
        return { month, status, amount: invoice.amount, paid: invoice.paidAmount, balance: invoice.balance, fullDay, paidLate: !!lastPayment && monthOf(lastPayment) > month, paidAhead: !!firstPayment && monthOf(firstPayment) < month, invoiceId: invoice.id };
      });
      return { studentId: student.id, name: `${student.firstName} ${student.lastName}`.trim(), matricule: student.matricule, classroom: enrollment.classroom.name, fullDay: student.fullDay, stopped: !!departed || student.status !== 'ACTIVE', cells, paid: cells.reduce((s, c) => s + c.paid, 0), balance: cells.reduce((s, c) => s + c.balance, 0) };
    }).sort((a, b) => a.classroom.localeCompare(b.classroom, 'fr') || a.name.localeCompare(b.name, 'fr'));
    const columns = months.map((month, index) => ({ month, label: monthName(month), paid: rows.reduce((s, r) => s + r.cells[index].paid, 0), balance: rows.reduce((s, r) => s + r.cells[index].balance, 0), fullDay: rows.reduce((s, r) => s + (r.cells[index].status === 'PAID' ? r.cells[index].fullDay : 0), 0) }));
    return { academicYear: { id: year.id, name: year.name }, kind, months: columns, rows };
  }

  /** Down payments on a coming month's tuition ("AVJ": paid from January on for June). */
  async advances(academicYearId?: string) {
    const year = academicYearId ? await this.prisma.academicYear.findUnique({ where: { id: String(academicYearId) } }) : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('Année scolaire introuvable.');
    const invoices = await this.prisma.invoice.findMany({
      where: { academicYearId: year.id, type: 'TUITION', cancelledAt: null, payments: { some: { cancelledAt: null } } },
      include: { payments: { where: { cancelledAt: null }, orderBy: { paymentDate: 'asc' }, select: { id: true, paymentNumber: true, amount: true, paymentDate: true, paymentMethod: true, receivedBy: true } }, student: { select: { firstName: true, lastName: true, matricule: true } } },
    });
    const withAdvance = invoices.filter(invoice => invoice.billingMonth && invoice.payments.some(payment => monthOf(payment.paymentDate) < invoice.billingMonth!));
    const { classes, classOf } = await this.classesOf([year.id], withAdvance.map(invoice => invoice.studentId));
    const rows = withAdvance.map(invoice => {
      const advance = invoice.payments.filter(payment => monthOf(payment.paymentDate) < invoice.billingMonth!);
      const classroomId = classOf.get(`${invoice.studentId}:${year.id}`);
      return {
        invoiceId: invoice.id, studentId: invoice.studentId, name: `${invoice.student.firstName} ${invoice.student.lastName}`.trim(), matricule: invoice.student.matricule,
        classroom: classroomId ? classes.get(classroomId)?.name || '' : '', month: invoice.billingMonth, monthLabel: monthName(invoice.billingMonth!),
        amount: invoice.amount, paid: invoice.paidAmount, balance: invoice.balance, advance: advance.reduce((sum, payment) => sum + payment.amount, 0), payments: advance,
      };
    }).sort((a, b) => a.classroom.localeCompare(b.classroom, 'fr') || a.name.localeCompare(b.name, 'fr'));
    return { academicYear: { id: year.id, name: year.name }, juneMonth: `${year.endDate.getUTCFullYear()}-06`, rows, total: rows.reduce((sum, row) => sum + row.advance, 0) };
  }

  /**
   * Records a down payment on a coming month: the month's tuition invoice is issued ahead (same amount, discount
   * and rules as the automatic billing on the 1st) and the payment is recorded on it with its receipt.
   */
  async recordAdvance(body: { studentId?: string; month?: string; amount?: unknown; paymentMethod?: string; paymentDate?: string; reference?: string; clientRequestId?: string }, actor: ActingUser) {
    actorStamp(actor);
    const studentId = String(body?.studentId || '');
    const month = checkMonth(body?.month, 'Mois payé d’avance');
    const amount = Number(body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new BadRequestException('Montant invalide (nombre entier de F CFA).');
    const paymentDate = String(body?.paymentDate || new Date().toISOString().slice(0, 10));
    if (monthOf(new Date(`${paymentDate}T12:00:00Z`)) >= month) throw new BadRequestException('Un acompte se verse avant le mois qu’il paie. Pour le mois en cours, encaissez la mensualité normalement.');
    const paymentMethod = String(body?.paymentMethod || 'CASH') as PaymentMethod;
    const invoice = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`);
      const plan = await this.billing.studentMonthPlan(tx, studentId, month);
      if (plan.line.reason === 'ALREADY_INVOICED') {
        const existing = await tx.invoice.findFirst({ where: { studentId, academicYearId: plan.academicYearId, type: 'TUITION', billingMonth: month, cancelledAt: null } });
        if (!existing) throw new BadRequestException('Mensualité introuvable.');
        return existing;
      }
      if (plan.line.reason !== 'CREATE') throw new BadRequestException(ADVANCE_REFUSALS[plan.line.reason] || 'Cette mensualité ne peut pas être payée d’avance : faites vérifier le dossier.');
      if (amount > plan.line.amount) throw new BadRequestException(`L’acompte dépasse la mensualité de ${monthName(month)} (${plan.line.amount.toLocaleString('fr-FR')} F).`);
      return this.billing.createMonthInvoice(tx, plan, studentId, plan.line, actorStamp(actor));
    });
    if (amount > invoice.balance) throw new BadRequestException(invoice.balance <= 0 ? `La mensualité de ${monthName(month)} est déjà entièrement payée.` : `Il ne reste que ${invoice.balance.toLocaleString('fr-FR')} F à payer sur la mensualité de ${monthName(month)}.`);
    return this.finances.recordPayment({ invoiceId: invoice.id, amount, paymentMethod, paymentDate, reference: body?.reference ? String(body.reference).slice(0, 100) : undefined, notes: `Acompte sur la mensualité de ${monthName(month)}`, clientRequestId: body?.clientRequestId }, actor);
  }

  /** The report as an Excel book laid out like the director's own "BILAN" sheet. */
  async workbook(monthInput: unknown, academicYearId?: string) {
    const report = await this.report(monthInput, academicYearId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Groupe scolaire islamique Abou Oubayda As Sakina'; wb.title = `Bilan ${report.monthLabel}`; wb.created = new Date();
    const logo = schoolLogo(wb);
    const green = 'FF14532D', pale = 'FFF4F8F5', line = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
    const table = (sheet: ExcelJS.Worksheet, top: number, headers: string[], rows: (string | number | null)[][], totals?: (string | number | null)[]) => {
      const head = sheet.getRow(top);
      headers.forEach((label, index) => { const cell = head.getCell(index + 1); cell.value = label; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: green } }; cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
      head.height = 30;
      const all = totals ? [...rows, totals] : rows;
      all.forEach((values, rowIndex) => {
        const row = sheet.getRow(top + 1 + rowIndex);
        values.forEach((value, index) => {
          const cell = row.getCell(index + 1); cell.value = value as any; cell.border = { top: line, bottom: line, left: line, right: line };
          if (typeof value === 'number') { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
          if (totals && rowIndex === all.length - 1) { cell.font = { bold: true }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7F3EC' } }; }
          else if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pale } };
        });
      });
      return top + all.length + 2;
    };
    const title = (sheet: ExcelJS.Worksheet, row: number, text: string) => { const cell = sheet.getRow(row).getCell(1); cell.value = text; cell.font = { bold: true, size: 13, color: { argb: green } }; return row + 1; };

    const sheet = wb.addWorksheet('Bilan', { views: [{ showGridLines: false }] });
    sheet.columns = [{ width: 30 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
    banner(sheet, 8, `BILAN ${report.monthLabel.toUpperCase()}`, `${report.academicYear?.name || ''} · Encaissements du mois par classe et par caisse, salaires du mois et dépenses${report.closing ? ` · Clôturé le ${new Date(report.closing.closedAt).toLocaleDateString('fr-FR')} par ${report.closing.actorName}` : ''}`, logo);
    let row = title(sheet, 7, 'Encaissements des familles par classe');
    row = table(sheet, row, ['Classe', 'Mensualités', 'Journée continue', 'dont retards', 'Acomptes déjà reçus', 'Total du mois', ADVANCE_LABEL, 'Reste à encaisser du mois'],
      report.classes.map(item => [item.name, item.tuition, item.fullDay, item.late, item.earlier, item.total, item.advance, item.expected.balance]),
      ['TOTAL', report.classTotals.tuition, report.classTotals.fullDay, report.classTotals.late, report.classTotals.earlier, report.classTotals.total, report.classTotals.advance, report.classTotals.balance]);
    row = title(sheet, row, 'Caisses : recettes, salaires, dépenses et restant');
    const active = report.funds.filter(fund => fund.income || fund.charges);
    row = table(sheet, row, ['Caisse', 'Recettes familles', 'Autres entrées', 'Salaires du mois', 'Autres dépenses', 'Restant'],
      active.map(fund => [fund.label, fund.families, fund.cashbookIncome, fund.salaries, fund.expenses, fund.net]),
      ['TOTAL', active.reduce((s, f) => s + f.families, 0), active.reduce((s, f) => s + f.cashbookIncome, 0), report.totals.salaries, report.totals.expenses, report.totals.net]);
    row = table(sheet, row, ['Cumul de l’année', 'Montant'], [[`Restant des ${report.cumulative.previousMonths} mois précédents`, report.cumulative.carried], [`Restant de ${report.monthLabel}`, report.totals.net]], ['Restant cumulé', report.cumulative.balance]);

    const pay = wb.addWorksheet('Salaires', { views: [{ showGridLines: false }] });
    pay.columns = [{ width: 30 }, { width: 22 }, { width: 22 }, { width: 16 }, { width: 16 }, { width: 16 }];
    banner(pay, 6, `SALAIRES ${report.monthLabel.toUpperCase()}`, 'Le salaire dû compte dans le bilan même s’il n’est pas encore entièrement versé.', logo);
    table(pay, 7, ['Employé', 'Fonction', 'Caisse', 'Dû', 'Versé', 'Reste à verser'], report.salaries.map(item => [item.name, item.job, item.fundLabel, item.due, item.paid, Math.max(0, item.due - item.paid)]),
      ['TOTAL', null, null, report.totals.salariesDue, report.totals.salariesPaid, report.salaries.reduce((s, item) => s + Math.max(0, item.due - item.paid), 0)]);

    const spend = wb.addWorksheet('Recettes et dépenses', { views: [{ showGridLines: false }] });
    spend.columns = [{ width: 24 }, { width: 40 }, { width: 16 }];
    banner(spend, 3, `DÉTAIL ${report.monthLabel.toUpperCase()}`, 'Recettes par origine et dépenses du cahier de caisse (hors salaires) par caisse.', logo);
    let next = title(spend, 7, 'Recettes');
    next = table(spend, next, ['Caisse', 'Origine', 'Montant'], report.sources.map(item => [fundLabel(item.fundKey), item.label, item.amount]), ['TOTAL', null, report.totals.income]);
    next = title(spend, next, 'Dépenses (hors salaires)');
    table(spend, next, ['Caisse', 'Catégorie', 'Montant'], report.expenses.map(item => [fundLabel(item.fundKey), `${item.category} (${item.count})`, item.amount]), ['TOTAL', null, report.totals.expenses]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

const ADVANCE_REFUSALS: Record<string, string> = {
  INCLUDED_IN_REGISTRATION: 'Ce mois est déjà payé avec l’inscription.',
  INELIGIBLE: 'L’élève n’est pas concerné par ce mois (inscription, départ ou statut).',
  EXEMPT: 'L’élève est exonéré pour ce mois.',
  DUPLICATE_REVIEW: 'Plusieurs mensualités existent pour ce mois : faites-les vérifier.',
  UNKNOWN_BILLING_MONTH: 'D’anciennes mensualités sans mois renseigné doivent d’abord être vérifiées.',
  UNKNOWN_INCLUDED_MONTH: 'Le mois inclus dans l’inscription doit d’abord être renseigné.',
  INVALID_TARIFF: 'Le tarif de la classe est à vérifier.',
};
const LEVELS = ['TPS', 'PS', 'MS', 'GS', 'CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2', 'DAARA'];
const levelOrder = (level: string | null) => { const index = LEVELS.indexOf(level || ''); return index < 0 ? LEVELS.length : index; };
function sourceLabel(invoice: { type: string; category: string | null }) {
  const category = (invoice.category || '').toUpperCase();
  if (invoice.type === 'REGISTRATION') return 'Inscriptions';
  return ({ KARATE: 'Karaté (mensualités)', KIMONO: 'Kimonos', TRANSPORT: 'Transport (mensualités)', EVENING: 'Cours du soir (mensualités)', SUPPLIES: 'Fournitures' } as Record<string, string>)[category]
    || ({ CANTEEN: 'Cantine', UNIFORM: 'Tenues', TRANSPORT: 'Transport' } as Record<string, string>)[invoice.type] || 'Autres factures';
}
