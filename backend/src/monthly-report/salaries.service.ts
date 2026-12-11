import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { normalizedPhone } from '../auth/phone';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { PAYMENT_METHODS, ensureDefaultCategories } from '../cashbook/cashbook.service';
import { FUNDS, checkFund, checkMonth, fundLabel, monthName, salaryDue } from './funds';

const SALARY_CATEGORY = 'Salaires et primes';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const name = (employee: { firstName: string; lastName: string }) => `${employee.firstName} ${employee.lastName}`.trim();
const amountOf = (value: unknown, label = 'Montant') => {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException(`${label} invalide (nombre entier de F CFA).`);
  return amount;
};
const textOf = (value: unknown, label: string, max: number, required = false) => {
  const text = String(value ?? '').trim();
  if (required && !text) throw new BadRequestException(`${label} obligatoire.`);
  if (text.length > max) throw new BadRequestException(`${label} trop long (${max} caractères au maximum).`);
  return text || null;
};

type EmployeeBody = { firstName?: string; lastName?: string; job?: string; phone?: string; fundKey?: string; startMonth?: string; endMonth?: string | null; amount?: unknown; notes?: string; userId?: string | null };

/**
 * Staff and salaries. Every person paid by the school is listed, with or without an account (driver, cooks,
 * karate coach…), with the pot of the monthly report that pays them. A raise is a new dated rate. Each payment
 * writes its line in the cash book ("Salaires et primes"); a mistake is cancelled with a reason, together with
 * its cash book line.
 */
@Injectable()
export class SalariesService {
  constructor(private readonly prisma: PrismaService) {}

  async employees() {
    const [rows, users] = await Promise.all([
      this.prisma.employee.findMany({ include: { rates: { orderBy: { fromMonth: 'desc' } } }, orderBy: [{ endMonth: 'asc' }, { lastName: 'asc' }, { firstName: 'asc' }] }),
      this.prisma.user.findMany({ where: { phone: { not: null } }, select: { id: true, username: true, phone: true, role: true } }),
    ]);
    // The account that signs in with this person's phone number, if one was created.
    const byPhone = new Map(users.flatMap(user => { const phone = normalizedPhone(user.phone); return phone ? [[phone, user] as const] : []; }));
    const month = new Date().toISOString().slice(0, 7);
    return rows.map(row => {
      const account = (row.userId && users.find(user => user.id === row.userId)) || (normalizedPhone(row.phone) ? byPhone.get(normalizedPhone(row.phone)!) : undefined);
      return { ...row, name: name(row), fundLabel: fundLabel(row.fundKey), currentSalary: salaryDue({ ...row, endMonth: null, startMonth: '0000-00' }, month), active: !row.endMonth || row.endMonth >= month, account: account ? { username: account.username, role: account.role } : null };
    });
  }

  async createEmployee(body: EmployeeBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const firstName = textOf(body?.firstName, 'Prénom', 80, true)!, lastName = textOf(body?.lastName, 'Nom', 80, true)!;
    const job = textOf(body?.job, 'Fonction', 80, true)!;
    const fundKey = checkFund(body?.fundKey, false)!;
    const startMonth = checkMonth(body?.startMonth, 'Premier mois payé');
    // The salary may be set later (a staff list imported without salaries): no salary, no payroll line.
    const amount = body?.amount === undefined || body?.amount === null || body?.amount === '' ? null : amountOf(body?.amount, 'Salaire mensuel');
    const userId = body?.userId ? String(body.userId) : null;
    if (userId && !(await this.prisma.user.findUnique({ where: { id: userId } }))) throw new BadRequestException('Compte utilisateur introuvable.');
    return this.prisma.$transaction(async tx => {
      const phone = textOf(body.phone, 'Téléphone', 30);
      if (phone && !normalizedPhone(phone)) throw new BadRequestException('Numéro de téléphone invalide.');
      const employee = await tx.employee.create({ data: { firstName, lastName, job, phone: phone ? normalizedPhone(phone) : null, fundKey, startMonth, notes: textOf(body.notes, 'Note', 300), userId } });
      if (amount) await tx.salaryRate.create({ data: { employeeId: employee.id, fromMonth: startMonth, amount, reason: 'Salaire à l’embauche', actorName: author.name } });
      await this.audit(tx, 'EMPLOYEE_CREATED', employee.id, author, { name: name(employee), job, fund: fundLabel(fundKey), startMonth, amount });
      return employee;
    });
  }

  /** Name, job, phone, pot, note and the last month paid (a departure); the salary changes with a dated rate. */
  async updateEmployee(id: string, body: EmployeeBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const current = await this.prisma.employee.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Employé introuvable.');
    const data: Prisma.EmployeeUpdateInput = {};
    if (body?.firstName !== undefined) data.firstName = textOf(body.firstName, 'Prénom', 80, true)!;
    if (body?.lastName !== undefined) data.lastName = textOf(body.lastName, 'Nom', 80, true)!;
    if (body?.job !== undefined) data.job = textOf(body.job, 'Fonction', 80, true)!;
    if (body?.phone !== undefined) {
      const phone = textOf(body.phone, 'Téléphone', 30);
      if (phone && !normalizedPhone(phone)) throw new BadRequestException('Numéro de téléphone invalide.');
      data.phone = phone ? normalizedPhone(phone) : null;
    }
    if (body?.notes !== undefined) data.notes = textOf(body.notes, 'Note', 300);
    if (body?.fundKey !== undefined) data.fundKey = checkFund(body.fundKey, false)!;
    if (body?.endMonth !== undefined) {
      const endMonth = body.endMonth ? checkMonth(body.endMonth, 'Dernier mois payé') : null;
      if (endMonth && endMonth < current.startMonth) throw new BadRequestException('Le dernier mois payé précède le premier.');
      data.endMonth = endMonth;
    }
    if (!Object.keys(data).length) throw new BadRequestException('Aucune modification.');
    return this.prisma.$transaction(async tx => {
      const updated = await tx.employee.update({ where: { id }, data });
      await this.audit(tx, 'EMPLOYEE_UPDATED', id, author, { name: name(updated), before: { job: current.job, fund: current.fundKey, endMonth: current.endMonth }, after: { job: updated.job, fund: updated.fundKey, endMonth: updated.endMonth } });
      return updated;
    });
  }

  /** A raise (or a decrease) from a month on. The months already past keep their salary. */
  async addRate(id: string, body: { fromMonth?: string; amount?: unknown; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const employee = await this.prisma.employee.findUnique({ where: { id } });
    if (!employee) throw new NotFoundException('Employé introuvable.');
    const fromMonth = checkMonth(body?.fromMonth, 'Mois de départ');
    if (fromMonth < employee.startMonth) throw new BadRequestException('Ce mois précède l’embauche.');
    const amount = amountOf(body?.amount, 'Nouveau salaire');
    const reason = textOf(body?.reason, 'Motif', 200, true)!;
    return this.prisma.$transaction(async tx => {
      const rate = await tx.salaryRate.upsert({ where: { employeeId_fromMonth: { employeeId: id, fromMonth } }, create: { employeeId: id, fromMonth, amount, reason, actorName: author.name }, update: { amount, reason, actorName: author.name } });
      await this.audit(tx, 'SALARY_RATE_SET', id, author, { name: name(employee), fromMonth, amount, reason });
      return rate;
    });
  }

  /** The month's payroll: every person employed that month, what is due, what was paid and what remains. */
  async payroll(month: string) {
    checkMonth(month);
    const [employees, payments] = await Promise.all([
      this.prisma.employee.findMany({ include: { rates: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
      this.prisma.salaryPayment.findMany({ where: { month }, orderBy: { paidOn: 'asc' } }),
    ]);
    const rows = employees.map(employee => {
      const own = payments.filter(payment => payment.employeeId === employee.id);
      const paid = own.filter(payment => !payment.cancelledAt).reduce((sum, payment) => sum + payment.amount, 0);
      const due = salaryDue(employee, month);
      return { employeeId: employee.id, name: name(employee), job: employee.job, fundKey: employee.fundKey, fundLabel: fundLabel(employee.fundKey), due, paid, remaining: Math.max(0, due - paid), payments: own };
    }).filter(row => row.due > 0 || row.payments.length);
    const total = (key: 'due' | 'paid' | 'remaining') => rows.reduce((sum, row) => sum + row[key], 0);
    return { month, monthLabel: monthName(month), rows, totals: { due: total('due'), paid: total('paid'), remaining: total('remaining'), count: rows.length }, paymentMethods: PAYMENT_METHODS };
  }

  /** Pays a salary (all or part of it) and writes the matching line in the cash book, in one transaction. */
  async pay(body: { employeeId?: string; month?: string; amount?: unknown; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const month = checkMonth(body?.month, 'Mois du salaire');
    const amount = amountOf(body?.amount);
    const paidOn = String(body?.paidOn || new Date().toISOString().slice(0, 10));
    if (!DAY.test(paidOn) || new Date(`${paidOn}T00:00:00Z`).toISOString().slice(0, 10) !== paidOn) throw new BadRequestException('Date de paiement invalide.');
    if (new Date(`${paidOn}T00:00:00Z`).getTime() > Date.now() + 24 * 3600 * 1000) throw new BadRequestException('La date ne peut pas être dans le futur.');
    const paymentMethod = String(body?.paymentMethod || 'CASH');
    if (!PAYMENT_METHODS[paymentMethod]) throw new BadRequestException('Mode de paiement invalide.');
    const note = textOf(body?.note, 'Note', 200);
    return this.prisma.$transaction(async tx => {
      // One payment at a time per employee: two clicks cannot pay the same salary twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'SALARY:' + String(body?.employeeId || '')}))`;
      const employee = await tx.employee.findUnique({ where: { id: String(body?.employeeId || '') }, include: { rates: true } });
      if (!employee) throw new NotFoundException('Employé introuvable.');
      const due = salaryDue(employee, month);
      if (!due) throw new BadRequestException(`${name(employee)} n’est pas payé(e) pour ${monthName(month)} (hors de sa période d’emploi ou sans salaire).`);
      const paid = (await tx.salaryPayment.aggregate({ where: { employeeId: employee.id, month, cancelledAt: null }, _sum: { amount: true } }))._sum.amount || 0;
      if (paid + amount > due && !note) throw new BadRequestException(`Il reste ${(due - paid).toLocaleString('fr-FR')} F à verser. Pour une prime ou un rappel au-delà du salaire, indiquez le motif dans la note.`);
      const category = await this.salaryCategory(tx);
      const year = paidOn.slice(0, 4), suffix = randomBytes(3).toString('hex').toUpperCase();
      const label = `Salaire ${monthName(month)} – ${name(employee)}`;
      const entry = await tx.cashbookEntry.create({ data: {
        number: `DEP-${year}-${suffix}`, categoryId: category.id, direction: 'OUT', amount, date: new Date(`${paidOn}T12:00:00Z`), label, paymentMethod, fundKey: employee.fundKey,
        details: JSON.stringify([{ key: 'employe', label: 'Employé', value: name(employee) }, { key: 'mois_concerne', label: 'Mois concerné', value: monthName(month) }, ...(note ? [{ key: 'note', label: 'Note', value: note }] : [])]),
        createdById: author.id, createdByName: author.name, createdByRole: author.role,
      } });
      const payment = await tx.salaryPayment.create({ data: { number: `SAL-${year}-${suffix}`, employeeId: employee.id, month, amount, paidOn: new Date(`${paidOn}T12:00:00Z`), paymentMethod, note, cashbookEntryId: entry.id, actorId: author.id, actorName: author.name } });
      await this.audit(tx, 'SALARY_PAID', payment.id, author, { number: payment.number, cashbook: entry.number, name: name(employee), month, amount, due, paidBefore: paid });
      return payment;
    });
  }

  async cancelPayment(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = String(reason || '').trim();
    if (text.length < 5) throw new BadRequestException('Indiquez le motif de l’annulation (5 caractères au moins).');
    return this.prisma.$transaction(async tx => {
      const payment = await tx.salaryPayment.findUnique({ where: { id } });
      if (!payment) throw new NotFoundException('Paiement introuvable.');
      const done = await tx.salaryPayment.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: text.slice(0, 300), cancelledByName: author.name } });
      if (done.count !== 1) throw new BadRequestException('Ce paiement est déjà annulé.');
      await tx.cashbookEntry.updateMany({ where: { id: payment.cashbookEntryId, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: `Paiement de salaire ${payment.number} annulé : ${text}`.slice(0, 300), cancelledByName: author.name } });
      await this.audit(tx, 'SALARY_PAYMENT_CANCELLED', id, author, { number: payment.number, amount: payment.amount, month: payment.month }, text);
      return tx.salaryPayment.findUnique({ where: { id } });
    });
  }

  /**
   * A staff list from an Excel or CSV file, such as the director's "LISTE TELEPHONIQUE" sheet: one person per line
   * with "Prénoms Noms" (or "Prénom" and "Nom") and "Téléphone"; "Fonction", "Salaire" and "Caisse" are optional.
   * `apply` false: nothing is written, every line says what would happen. A person already listed (same phone
   * number, or same name without number) is skipped, so the same file can be sent twice.
   */
  async importList(file: { buffer?: Buffer; originalname?: string } | undefined, options: { apply?: boolean; startMonth?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    if (!file?.buffer?.length) throw new BadRequestException('Choisissez un fichier Excel (.xlsx) ou CSV.');
    const startMonth = checkMonth(options.startMonth || new Date().toISOString().slice(0, 7), 'Premier mois payé');
    const table = await readTable(file.buffer, file.originalname || '');
    const existing = await this.prisma.employee.findMany({ select: { firstName: true, lastName: true, phone: true } });
    const phones = new Set(existing.map(row => normalizedPhone(row.phone)).filter(Boolean));
    const names = new Set(existing.map(row => key(`${row.firstName} ${row.lastName}`)));
    const rows = table.map(({ line, values }) => {
      const parsed = parseStaffLine(values);
      const problem = !parsed.firstName || !parsed.lastName ? 'Prénom et nom introuvables.'
        : parsed.phoneText && !parsed.phone ? `Numéro invalide : ${parsed.phoneText}.`
        : parsed.salaryText && !parsed.salary ? `Salaire invalide : ${parsed.salaryText}.`
        : parsed.fundText && !parsed.fundKey ? `Caisse inconnue : ${parsed.fundText}.` : null;
      const duplicate = !problem && ((parsed.phone && phones.has(parsed.phone)) || names.has(key(`${parsed.firstName} ${parsed.lastName}`)));
      if (!problem && !duplicate) { if (parsed.phone) phones.add(parsed.phone); names.add(key(`${parsed.firstName} ${parsed.lastName}`)); }
      return { line, firstName: parsed.firstName, lastName: parsed.lastName, job: parsed.job, phone: parsed.phone, salary: parsed.salary, fundKey: parsed.fundKey, fundLabel: fundLabel(parsed.fundKey), status: problem ? 'INVALID' : duplicate ? 'EXISTS' : 'NEW', problem };
    });
    if (!rows.length) throw new BadRequestException('Aucune ligne trouvée : le fichier doit avoir une colonne « Prénoms Noms » (ou « Prénom » et « Nom ») et une colonne « Téléphone ».');
    const toCreate = rows.filter(row => row.status === 'NEW');
    const counts = { new: toCreate.length, exists: rows.filter(row => row.status === 'EXISTS').length, invalid: rows.filter(row => row.status === 'INVALID').length };
    if (!options.apply) return { startMonth, rows, counts, created: 0 };
    await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('EMPLOYEE-IMPORT'))`;
      for (const row of toCreate) {
        const employee = await tx.employee.create({ data: { firstName: row.firstName, lastName: row.lastName, job: row.job, phone: row.phone, fundKey: row.fundKey, startMonth } });
        if (row.salary) await tx.salaryRate.create({ data: { employeeId: employee.id, fromMonth: startMonth, amount: row.salary, reason: 'Liste du personnel importée', actorName: author.name } });
      }
      await this.audit(tx, 'EMPLOYEES_IMPORTED', startMonth, author, { file: file.originalname, startMonth, ...counts, names: toCreate.map(row => `${row.firstName} ${row.lastName}`) });
    }, { timeout: 30000 });
    return { startMonth, rows, counts, created: toCreate.length };
  }

  /** The cash book's "Salaires et primes" category, created if the direction removed or never opened it. */
  private async salaryCategory(tx: Prisma.TransactionClient) {
    await ensureDefaultCategories(tx);
    const existing = await tx.cashbookCategory.findFirst({ where: { name: SALARY_CATEGORY, direction: 'OUT' }, orderBy: { archived: 'asc' } });
    if (existing) return existing;
    return tx.cashbookCategory.create({ data: { name: SALARY_CATEGORY, direction: 'OUT', fields: JSON.stringify([{ key: 'employe', label: 'Employé', type: 'text', required: true, options: [] }, { key: 'mois_concerne', label: 'Mois concerné', type: 'text', required: false, options: [] }]), sortOrder: 0 } });
  }

  private audit(tx: Prisma.TransactionClient, action: string, entityId: string, author: { id: string; name: string; role: string }, details: unknown, reason?: string) {
    return tx.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, reason: reason ?? null, details: JSON.stringify(details) } });
  }
}

const key = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const cellText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const object = value as any;
    if (object.richText) return object.richText.map((part: any) => part.text).join('').trim();
    if (object.result !== undefined) return cellText(object.result);
    if (object.text !== undefined) return cellText(object.text);
    return '';
  }
  return String(value).trim();
};
type Column = 'fullName' | 'firstName' | 'lastName' | 'phone' | 'job' | 'salary' | 'fund';
const HEADERS: [Column, RegExp][] = [
  ['fullName', /^pr[eé]noms?\s*(et\s*)?noms?$|^noms?\s*(et\s*)?pr[eé]noms?$|^noms? complets?$/],
  ['firstName', /^pr[eé]noms?$/], ['lastName', /^noms?( de famille)?$/],
  ['phone', /t[eé]l[eé]phone|^t[eé]l\.?$|num[eé]ro|contact/], ['job', /fonction|poste|r[oô]le|m[eé]tier/],
  ['salary', /salaire|montant/], ['fund', /caisse/],
];
/** The first sheet (the phone list first) whose header row names a person and a phone number. */
async function readTable(buffer: Buffer, filename: string) {
  let sheets: string[][][] = [];
  if (/\.csv$/i.test(filename) || !buffer.subarray(0, 2).equals(Buffer.from('PK'))) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const separator = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    sheets = [text.split(/\r?\n/).map(line => line.split(separator).map(cell => cell.replace(/^"|"$/g, '').trim()))];
  } else {
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(buffer as any); } catch { throw new BadRequestException('Fichier Excel illisible.'); }
    const ordered = [...book.worksheets].sort((a, b) => Number(/t[eé]l[eé]phon/i.test(b.name)) - Number(/t[eé]l[eé]phon/i.test(a.name)));
    sheets = ordered.map(sheet => { const rows: string[][] = []; sheet.eachRow({ includeEmpty: true }, (row, number) => { rows[number - 1] = (row.values as unknown[]).slice(1).map(cellText); }); return Array.from(rows, row => row || []); });
  }
  for (const rows of sheets) {
    for (let index = 0; index < Math.min(rows.length, 15); index++) {
      const columns = new Map<Column, number>();
      rows[index].forEach((cell, position) => { const header = key(cell); const match = HEADERS.find(([column, pattern]) => !columns.has(column) && pattern.test(header)); if (match) columns.set(match[0], position); });
      if (!columns.has('phone') || !(columns.has('fullName') || (columns.has('firstName') && columns.has('lastName')))) continue;
      return rows.slice(index + 1).map((row, offset) => ({ line: index + offset + 2, values: Object.fromEntries([...columns].map(([column, position]) => [column, row[position] || ''])) as Record<Column, string> }))
        .filter(({ values }) => values.fullName || values.firstName || values.lastName).slice(0, 500);
    }
  }
  return [];
}
const capital = (value: string) => value.toLocaleLowerCase('fr').replace(/(^|[\s'-])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase('fr'));
/** One line of the list. A job written after the name ("MOUHAMED NDIAYE CHAUFFEUR") becomes the job. */
function parseStaffLine(values: Record<Column, string>) {
  let job = values.job || '';
  let full = (values.fullName || '').replace(/\s+/g, ' ').trim();
  const trailing = full.match(/\s+(chauffeur|gardien|cuisini[eè]re?|surveillante?|femme de m[eé]nage)$/i);
  if (trailing && !job) { job = trailing[1]; full = full.slice(0, trailing.index).trim(); }
  let firstName = values.firstName?.trim() || '', lastName = values.lastName?.trim() || '';
  if (!firstName && !lastName && full) { const parts = full.split(' '); lastName = parts.length > 1 ? parts.pop()! : ''; firstName = parts.join(' '); }
  const phoneText = (values.phone || '').trim();
  const salaryText = (values.salary || '').trim();
  const salary = salaryText ? Number(salaryText.replace(/[\s\u00a0\u202f.]/g, '').replace(/f(cfa)?$/i, '')) : 0;
  const fundText = (values.fund || '').trim();
  const fund = fundText ? FUNDS.find(item => key(item.label) === key(fundText) || key(item.key) === key(fundText).replace(/ /g, '_')) : null;
  const chauffeur = /chauffeur/i.test(job);
  return {
    firstName: capital(firstName).slice(0, 80), lastName: capital(lastName).slice(0, 80), job: (capital(job) || 'Personnel').slice(0, 80),
    phoneText, phone: phoneText ? normalizedPhone(phoneText) : null,
    salaryText, salary: Number.isInteger(salary) && salary > 0 && salary <= 100_000_000 ? salary : 0,
    fundText, fundKey: (fund?.key || (chauffeur ? 'TRANSPORT' : 'MENSUALITES')) as string,
  };
}
