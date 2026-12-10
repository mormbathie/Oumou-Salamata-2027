/** Pure helpers for the dashboard overview (dates are Dakar dates, i.e. UTC+0 all year). */
export const monthKey = (date: Date) => date.toISOString().slice(0, 7);
export const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/** Months of the school year from its first month up to (and including) the current month. */
export function schoolYearMonths(start: Date, end: Date, now = new Date()) {
  const last = monthKey(now < end ? now : end);
  const months: string[] = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (monthKey(cursor) <= last && months.length < 24) {
    months.push(monthKey(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

/** Net collections (payments − refunds) summed by key, as the dashboard's "Encaissements nets". */
export function netBy(keys: string[], payments: { amount: number; paymentDate: Date }[], refunds: { amount: number; refundedOn: Date }[], key: (date: Date) => string) {
  const totals = new Map(keys.map(k => [k, 0]));
  for (const p of payments) { const k = key(p.paymentDate); if (totals.has(k)) totals.set(k, totals.get(k)! + p.amount); }
  for (const r of refunds) { const k = key(r.refundedOn); if (totals.has(k)) totals.set(k, totals.get(k)! - r.amount); }
  return keys.map(k => ({ key: k, amount: Math.round(totals.get(k)!) }));
}

/** Pupils by As-Sakina cycle (the registration report's own rule): preschool, elementary, other programmes. */
export function cycleSplit(cycles: string[]) {
  const split = { preschool: 0, elementary: 0, other: 0 };
  for (const cycle of cycles) {
    if (cycle === 'PRESCHOOL') split.preschool++;
    else if (cycle === 'ELEMENTARY') split.elementary++;
    else split.other++;
  }
  return split;
}
