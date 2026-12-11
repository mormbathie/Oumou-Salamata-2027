import { BadRequestException } from '@nestjs/common';
import { defaultPrograms } from '../fee-settings/fee-policy';
import { schoolFees } from '../school/school-options';

// The pots of the monthly report, as the director keeps them in his Excel book: the tuition pays the teachers
// and the rent, the journée continue pays its own staff, and each activity has its own small pot.
export const FUNDS = [
  { key: 'MENSUALITES', label: 'Mensualités' },
  { key: 'JOURNEE_CONTINUE', label: 'Journée continue' },
  { key: 'INSCRIPTIONS', label: 'Inscriptions' },
  { key: 'HIFZ', label: 'Hifz (daara)' },
  { key: 'KARATE', label: 'Karaté' },
  { key: 'TRANSPORT', label: 'Transport' },
  { key: 'COURS_DU_SOIR', label: 'Cours du soir' },
  { key: 'FOURNITURES', label: 'Fournitures' },
  { key: 'AUTRES', label: 'Autres' },
] as const;
export type FundKey = (typeof FUNDS)[number]['key'];
export const FUND_KEYS = FUNDS.map(fund => fund.key) as readonly string[];
export const fundLabel = (key: string) => FUNDS.find(fund => fund.key === key)?.label || key;
/** An expense with no pot comes out of the general pot (tuition); an income with no pot goes to "Autres". */
export const DEFAULT_EXPENSE_FUND: FundKey = 'MENSUALITES';
export const DEFAULT_INCOME_FUND: FundKey = 'AUTRES';

export function checkFund(value: unknown, optional = true): FundKey | null {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (typeof value !== 'string' || !FUND_KEYS.includes(value)) throw new BadRequestException('Caisse du bilan inconnue.');
  return value as FundKey;
}

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export function checkMonth(value: unknown, label = 'Mois'): string {
  if (typeof value !== 'string' || !MONTH.test(value)) throw new BadRequestException(`${label} requis au format AAAA-MM.`);
  return value;
}
export const monthStart = (month: string) => new Date(`${month}-01T00:00:00Z`);
export const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) - 1);
export const nextMonth = (month: string) => { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
export const monthOf = (date: Date) => date.toISOString().slice(0, 7); // Dakar is UTC all year.
/** Months from `first` to `last`, both included. */
export function monthsBetween(first: string, last: string) {
  const months: string[] = [];
  for (let month = first, guard = 0; month <= last && guard < 36; month = nextMonth(month), guard++) months.push(month);
  return months;
}
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthName = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

type InvoiceLike = { type: string; category: string | null; amount: number; grossAmount?: number | null; billingMonth?: string | null; billingKey?: string | null };
type ClassLike = { level?: string | null; program?: string | null } | null | undefined;

export const isDaara = (classroom: ClassLike) => ['DAARA_DAY', 'DAARA_BOARDING', 'FRANCO_ARAB_BOARDING'].includes(classroom?.program || '');

/** Pot of an invoice that is not a monthly tuition (a tuition is split between the tuition and the journée continue). */
export function invoiceFund(invoice: InvoiceLike, classroom: ClassLike): FundKey {
  const category = (invoice.category || '').toUpperCase();
  if (invoice.type === 'REGISTRATION') return 'INSCRIPTIONS';
  if (invoice.type === 'TUITION') return isDaara(classroom) ? 'HIFZ' : 'MENSUALITES';
  if (category === 'KARATE' || category === 'KIMONO') return 'KARATE';
  if (category === 'TRANSPORT' || invoice.type === 'TRANSPORT') return 'TRANSPORT';
  if (category === 'EVENING') return 'COURS_DU_SOIR';
  if (invoice.type === 'CANTEEN') return 'JOURNEE_CONTINUE';
  if (category === 'SUPPLIES') return 'FOURNITURES';
  return 'AUTRES';
}

/**
 * The ordinary monthly tuition of a class (without the journée continue). The full-day pupil pays more: the
 * difference is the journée continue's share, as the director writes it ("MENS" 12 500 and "DEP JC" 22 500 in CP).
 */
export function ordinaryMonthly(classroom: any, policy: any): number {
  if (classroom?.program === 'FULL_DAY') {
    const id = ['TPS', 'PS', 'MS', 'GS'].includes(classroom.level) ? 'PRESCHOOL' : 'ELEMENTARY';
    const program = (policy?.programs || defaultPrograms).find((item: any) => item.id === id);
    return Number(program?.monthlyTuition) || 0;
  }
  return schoolFees({}, classroom).monthlyTuition;
}

/**
 * How much of a monthly tuition goes to the tuition pot and how much to the journée continue. The tuition part
 * is paid first: a family that pays 12 500 F out of 35 000 F has settled the tuition, not the journée continue.
 */
export function tuitionShares(invoice: InvoiceLike, ordinary: number) {
  const amount = Math.max(0, invoice.amount);
  const gross = Math.max(amount, Number(invoice.grossAmount ?? invoice.amount) || 0);
  if (!(ordinary > 0) || gross <= ordinary) return { tuition: amount, fullDay: 0 };
  const tuition = Math.min(amount, ordinary);
  return { tuition, fullDay: amount - tuition };
}

/** Splits one payment between the pots, given what the invoice had already received before it. */
export function splitPayment(shares: { tuition: number; fullDay: number }, paidBefore: number, amount: number) {
  const start = Math.max(0, paidBefore), end = start + Math.max(0, amount);
  const tuition = Math.max(0, Math.min(end, shares.tuition) - Math.min(start, shares.tuition));
  return { tuition, fullDay: Math.max(0, amount) - tuition };
}

/** The month an invoice pays for: the billing month of a tuition, or the month at the end of an activity's key. */
export function servedMonth(invoice: InvoiceLike): string | null {
  if (invoice.billingMonth && MONTH.test(invoice.billingMonth)) return invoice.billingMonth;
  const last = invoice.billingKey?.split(':').at(-1);
  return last && MONTH.test(last) ? last : null;
}

/** On time, a late payment for a past month ("P TARD"), or an advance on a coming month (the June down payment). */
export function timing(served: string | null, reportMonth: string): 'CURRENT' | 'LATE' | 'ADVANCE' {
  if (!served || served === reportMonth) return 'CURRENT';
  return served < reportMonth ? 'LATE' : 'ADVANCE';
}

/** Salary due for a month: the latest rate that applies, or nothing outside the employment period. */
export function salaryDue(employee: { startMonth: string; endMonth: string | null; rates: { fromMonth: string; amount: number }[] }, month: string) {
  if (month < employee.startMonth || (employee.endMonth && month > employee.endMonth)) return 0;
  const rate = [...employee.rates].filter(item => item.fromMonth <= month).sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0];
  return rate?.amount || 0;
}
