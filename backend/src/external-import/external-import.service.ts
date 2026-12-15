import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InvoiceType, PaymentMethod } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { StudentsService } from '../students/students.service';
import { FinancesService } from '../finances/finances.service';
import { UsersService } from '../users/users.service';
import { TuitionBillingService } from '../finances/tuition-billing.service';
import { FeaturesService } from '../features/features.service';
import { validateProgramAge } from '../school/school-options';
import { cashDay } from '../finances/cash-day';
import { announce } from '../inbox/inbox-events';
import { FIELDS, ImportKind, suggestMapping } from './fields';
import { amountValue, dateValue, emailValue, genderValue, monthValue, paymentMethodValue, phoneValue, plain, termValue, text } from './values';

export const MAX_ROWS = 3000;
const KINDS = Object.keys(FIELDS) as ImportKind[];
type Row = Record<string, string>;
type Options = { createInvoices?: boolean };
export type Checked = { line: number; status: 'ok' | 'skip' | 'error'; messages: string[]; summary: string; data?: any };

const money = (value: number) => `${Math.round(value).toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;
const nameKey = (first: unknown, last: unknown) => `${plain(first)}|${plain(last)}`;
/** "Awa Fatou Diop" → first names "Awa Fatou", name "Diop". */
function splitName(full: string) {
  const parts = text(full).split(' ').filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] || '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}
// As-Sakina's own roles only: an import never invents a role.
const ROLE_WORDS: [RegExp, string][] = [
  [/directeur|directrice|direction|principal/, 'DIRECTEUR'],
  [/comptable|caissier|caissiere|caisse|econome|intendant|gestionnaire/, 'COMPTABLE'],
  [/controleur|presence|gardien|vigile|portier|securite/, 'CONTROLEUR_PRESENCE'],
  [/enseignant|enseignante|instituteur|institutrice|maitre|maitresse|professeur|prof|educateur|educatrice|monitrice|moniteur|oustaz|ustaz/, 'ENSEIGNANT'],
];

/**
 * Imports data kept elsewhere (another software, an Excel list, a notebook typed in a spreadsheet):
 * pupils and parents, payments already received, grades, staff. Every line is checked first; only valid
 * lines are imported, through the same rules as the screens (numbering, receipts, duplicates, journal).
 */
@Injectable()
export class ExternalImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly students: StudentsService,
    private readonly finances: FinancesService,
    private readonly users: UsersService,
    private readonly billing: TuitionBillingService,
    @Optional() private readonly features?: FeaturesService,
  ) {}

  kinds() {
    return KINDS.map(kind => ({ kind, ...FIELDS[kind] }));
  }

  // ---- Reading the file ---------------------------------------------------------------------------

  async read(file: { originalname?: string; buffer?: Buffer; size?: number } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Choisissez un fichier Excel (.xlsx) ou CSV.');
    const name = String(file.originalname || '').toLowerCase();
    let table: string[][];
    if (name.endsWith('.csv') || name.endsWith('.txt')) table = this.csv(file.buffer.toString('utf8').replace(/^﻿/, ''));
    else if (name.endsWith('.xlsx')) table = await this.xlsx(file.buffer);
    else throw new BadRequestException('Format non reconnu : enregistrez le fichier en Excel (.xlsx) ou CSV. Les anciens fichiers .xls doivent être réenregistrés en .xlsx.');
    // The title row is the first one with at least two filled cells (lists often start with a school header).
    const start = table.findIndex(row => row.filter(cell => cell.trim()).length >= 2);
    if (start < 0) throw new BadRequestException('Le fichier ne contient aucun tableau.');
    const headers = table[start].map((cell, index) => cell.trim() || `Colonne ${index + 1}`);
    const rows = table.slice(start + 1).filter(row => row.some(cell => cell.trim())).map(row => headers.map((_, index) => (row[index] ?? '').trim()));
    if (!rows.length) throw new BadRequestException('Le tableau ne contient aucune ligne sous les titres.');
    if (rows.length > MAX_ROWS) throw new BadRequestException(`Le fichier contient ${rows.length} lignes : importez-le en plusieurs fois (${MAX_ROWS} au plus).`);
    return { headers, rows, firstLine: start + 2, suggestions: Object.fromEntries(KINDS.map(kind => [kind, suggestMapping(kind, headers)])) };
  }

  private async xlsx(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(buffer as any); }
    catch { throw new BadRequestException('Fichier Excel illisible. Réenregistrez-le en .xlsx et réessayez.'); }
    // The first sheet that holds data.
    const sheet = workbook.worksheets.find(ws => ws.actualRowCount > 1) || workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Le fichier Excel ne contient aucune feuille.');
    const table: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      if (number > MAX_ROWS + 50) return;
      const cells: string[] = [];
      for (let index = 1; index <= Math.min(sheet.columnCount, 80); index++) cells.push(this.cell(row.getCell(index).value));
      table[number - 1] = cells;
    });
    return Array.from(table, row => row || []);
  }

  private cell(value: ExcelJS.CellValue): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'object') {
      const object = value as any;
      if ('result' in object) return this.cell(object.result);
      if ('richText' in object) return object.richText.map((part: any) => part.text).join('');
      if ('text' in object) return String(object.text);
      if ('hyperlink' in object) return String(object.hyperlink).replace(/^mailto:/, '');
      return '';
    }
    return String(value);
  }

  /** CSV with ; or , separators and quoted values (as saved by Excel or Google Sheets). */
  private csv(content: string) {
    const firstLine = content.split(/\r?\n/, 1)[0] || '';
    const separator = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
    const rows: string[][] = [];
    let row: string[] = [], cell = '', quoted = false;
    for (let index = 0; index < content.length; index++) {
      const char = content[index];
      if (quoted) {
        if (char === '"' && content[index + 1] === '"') { cell += '"'; index++; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === separator) { row.push(cell); cell = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && content[index + 1] === '\n') index++;
        row.push(cell); rows.push(row); row = []; cell = '';
        if (rows.length > MAX_ROWS + 50) break;
      } else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // ---- Checking and importing -----------------------------------------------------------------------

  private validate(kind: string, rows: unknown): { kind: ImportKind; rows: Row[] } {
    if (!KINDS.includes(kind as ImportKind)) throw new BadRequestException('Type d’import inconnu.');
    if (kind === 'grades' && this.features && !this.features.isEnabled('grades')) throw new BadRequestException('Le module des notes est désactivé : réactivez-le avant d’importer des notes.');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('Aucune ligne à importer.');
    if (rows.length > MAX_ROWS) throw new BadRequestException(`${MAX_ROWS} lignes au plus par import.`);
    const keys = new Set(FIELDS[kind as ImportKind].fields.map(field => field.key));
    return { kind: kind as ImportKind, rows: rows.map(row => Object.fromEntries(Object.entries(row && typeof row === 'object' ? row : {}).filter(([key]) => keys.has(key)).map(([key, value]) => [key, text(value).slice(0, 500)]))) };
  }

  async check(kind: string, body: { rows?: unknown; firstLine?: number; options?: Options }) {
    const input = this.validate(kind, body?.rows);
    const firstLine = Number.isInteger(body?.firstLine) ? Number(body.firstLine) : 2;
    const checked = await this.checkRows(input.kind, input.rows, firstLine, body?.options || {});
    return { rows: checked.map(({ data: _data, ...row }) => row), counts: this.count(checked) };
  }

  async run(kind: string, body: { rows?: unknown; firstLine?: number; options?: Options }, actor: ActingUser) {
    const author = actorStamp(actor);
    const input = this.validate(kind, body?.rows);
    const firstLine = Number.isInteger(body?.firstLine) ? Number(body.firstLine) : 2;
    const options = body?.options || {};
    const checked = await this.checkRows(input.kind, input.rows, firstLine, options);
    const results: { line: number; status: 'done' | 'skip' | 'error'; message: string }[] = [];
    const extra: any[] = [];
    for (const row of checked) {
      if (row.status !== 'ok') { results.push({ line: row.line, status: row.status === 'skip' ? 'skip' : 'error', message: row.messages.join(' ') }); continue; }
      try {
        const message = await this.execute(input.kind, row, options, actor, extra);
        results.push({ line: row.line, status: 'done', message });
      } catch (error: any) {
        const reason = error?.response?.message || error?.message || 'Erreur inconnue';
        results.push({ line: row.line, status: 'error', message: Array.isArray(reason) ? reason.join(' ') : String(reason) });
      }
    }
    const done = results.filter(row => row.status === 'done').length;
    const failed = results.filter(row => row.status === 'error').length;
    const skipped = results.filter(row => row.status === 'skip').length;
    if (input.kind === 'staff') extra.forEach(row => { row.note = 'Mot de passe provisoire, affiché une seule fois : à changer à la première connexion.'; });
    await this.prisma.businessAudit.create({ data: { action: 'EXTERNAL_IMPORT', entityId: input.kind, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ kind: input.kind, lines: input.rows.length, done, skipped, failed }) } });
    if (done) announce({ sourceKey: `import:${randomUUID()}`, category: input.kind === 'payments' ? 'finances' : input.kind === 'grades' ? 'notes' : input.kind === 'staff' ? 'securite' : 'eleves',
      audience: input.kind === 'staff' ? 'admin' : undefined, actorId: author.id, link: input.kind === 'payments' ? '/finances' : input.kind === 'grades' ? '/grades' : input.kind === 'staff' ? '/users' : '/students',
      title: `Import : ${FIELDS[input.kind].label.toLowerCase()}`, body: `${done} ligne(s) importée(s)${skipped ? `, ${skipped} déjà présente(s)` : ''}${failed ? `, ${failed} en erreur` : ''} — par ${author.name}.` });
    return { done, skipped, failed, results, extra };
  }

  private count(rows: Checked[]) {
    return { total: rows.length, ok: rows.filter(row => row.status === 'ok').length, skip: rows.filter(row => row.status === 'skip').length, error: rows.filter(row => row.status === 'error').length };
  }

  private checkRows(kind: ImportKind, rows: Row[], firstLine: number, options: Options): Promise<Checked[]> {
    if (kind === 'students') return this.checkStudents(rows, firstLine);
    if (kind === 'payments') return this.checkPayments(rows, firstLine);
    if (kind === 'grades') return this.checkGrades(rows, firstLine);
    return this.checkStaff(rows, firstLine, options);
  }

  private execute(kind: ImportKind, row: Checked, options: Options, actor: ActingUser, extra: any[]) {
    if (kind === 'students') return this.importStudent(row, options, actor);
    if (kind === 'payments') return this.importPayment(row, actor);
    if (kind === 'grades') return this.importGrade(row);
    return this.importStaff(row, actor, extra);
  }

  private async currentYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours : créez-la avant d’importer.');
    return year;
  }

  private async classrooms(yearId: string) {
    const rows = await this.prisma.classroom.findMany({ where: { academicYearId: yearId }, select: { id: true, name: true, level: true, teacherId: true } });
    const byName = new Map<string, typeof rows[number]>();
    rows.forEach(row => { byName.set(plain(row.name), row); byName.set(plain(row.name).replace(/ /g, ''), row); });
    return { rows, find: (value: string) => byName.get(plain(value)) || byName.get(plain(value).replace(/ /g, '')) };
  }

  /** Finds pupils by the school's matricule or by exact first and last names. */
  private async pupils() {
    const students = await this.prisma.student.findMany({ where: { departure: { is: null } }, select: { id: true, matricule: true, firstName: true, lastName: true, dateOfBirth: true,
      enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, select: { classroomId: true, academicYearId: true } } } });
    const byMatricule = new Map<string, typeof students[number]>();
    const byName = new Map<string, typeof students>();
    students.forEach(student => {
      byMatricule.set(plain(student.matricule), student);
      for (const key of [nameKey(student.firstName, student.lastName), nameKey(student.lastName, student.firstName)]) byName.set(key, [...(byName.get(key) || []), student]);
    });
    const find = (row: Row): { student?: typeof students[number]; error?: string } => {
      if (row.matricule) {
        const found = byMatricule.get(plain(row.matricule));
        if (found) return { student: found };
        if (!row.studentName && !row.firstName) return { error: `Matricule « ${row.matricule} » inconnu.` };
      }
      const names = row.studentName ? splitName(row.studentName) : { firstName: row.firstName || '', lastName: row.lastName || '' };
      if (!names.firstName || !names.lastName) return { error: 'Élève non indiqué (matricule, ou prénom et nom).' };
      let matches = byName.get(nameKey(names.firstName, names.lastName)) || [];
      // "Diop Awa Fatou" written name first.
      if (!matches.length && row.studentName) { const parts = text(row.studentName).split(' '); matches = byName.get(nameKey(parts.slice(1).join(' '), parts[0])) || []; }
      if (!matches.length) return { error: `Élève « ${names.firstName} ${names.lastName} » introuvable.` };
      if (matches.length > 1) return { error: `Plusieurs élèves s’appellent « ${names.firstName} ${names.lastName} » : indiquez le matricule.` };
      return { student: matches[0] };
    };
    return { find, students };
  }

  // ---- Pupils and parents ---------------------------------------------------------------------------

  private async checkStudents(rows: Row[], firstLine: number): Promise<Checked[]> {
    const year = await this.currentYear();
    const classes = await this.classrooms(year.id);
    const programs = new Map((await this.prisma.classroom.findMany({ where: { academicYearId: year.id }, select: { id: true, program: true } })).map(row => [row.id, row.program]));
    const existing = await this.prisma.student.findMany({ select: { firstName: true, lastName: true, dateOfBirth: true } });
    const known = new Set(existing.map(row => `${nameKey(row.firstName, row.lastName)}|${row.dateOfBirth.toISOString().slice(0, 10)}`));
    const today = new Date().toISOString().slice(0, 10);
    const yearStart = year.startDate.toISOString().slice(0, 10), yearEnd = year.endDate.toISOString().slice(0, 10);
    const seen = new Map<string, number>();
    return rows.map((row, index) => {
      const line = firstLine + index, messages: string[] = [];
      const names = row.firstName || row.lastName ? { firstName: row.firstName || '', lastName: row.lastName || '' } : splitName(row.fullName || '');
      if (!names.firstName || !names.lastName) messages.push('Prénom et nom de l’élève obligatoires.');
      const gender = genderValue(row.gender);
      if (!gender) messages.push(row.gender ? `Sexe « ${row.gender} » non reconnu (M ou F).` : 'Sexe manquant.');
      const dateOfBirth = dateValue(row.dateOfBirth);
      if (!dateOfBirth) messages.push(row.dateOfBirth ? `Date de naissance « ${row.dateOfBirth} » non reconnue (ex. 05/03/2018).` : 'Date de naissance manquante.');
      else if (dateOfBirth > today) messages.push('Date de naissance dans le futur.');
      const classroom = row.classroom ? classes.find(row.classroom) : null;
      if (row.classroom && !classroom) messages.push(`Classe « ${row.classroom} » inconnue cette année (classes : ${classes.rows.map(item => item.name).join(', ') || 'aucune'}).`);
      // The school's age rule for the class, exactly as at the registration desk.
      if (classroom && dateOfBirth) { try { validateProgramAge(programs.get(classroom.id), dateOfBirth); } catch (error: any) { messages.push(String(error?.response?.message || error?.message)); } }
      const enrollmentDate = row.enrollmentDate ? dateValue(row.enrollmentDate) : null;
      if (row.enrollmentDate && !enrollmentDate) messages.push(`Date d’inscription « ${row.enrollmentDate} » non reconnue.`);
      else if (enrollmentDate && (enrollmentDate < yearStart || enrollmentDate > yearEnd || enrollmentDate > today)) messages.push(`Date d’inscription ${enrollmentDate.split('-').reverse().join('/')} hors de l’année ${year.name} ou dans le futur.`);
      if (enrollmentDate && !classroom) messages.push('Date d’inscription sans classe : indiquez la classe.');
      const parentNames = row.parentFirstName || row.parentLastName ? { firstName: row.parentFirstName || '', lastName: row.parentLastName || names.lastName } : splitName(row.parentName || '');
      if (!parentNames.lastName) parentNames.lastName = names.lastName;
      const phone = phoneValue(row.parentPhone);
      if (!parentNames.firstName) messages.push('Prénom du parent manquant.');
      if (!phone) messages.push(row.parentPhone ? `Téléphone du parent « ${row.parentPhone} » invalide.` : 'Téléphone du parent manquant.');
      const email = row.parentEmail ? emailValue(row.parentEmail) : null;
      if (row.parentEmail && !email) messages.push(`E-mail du parent « ${row.parentEmail} » invalide.`);
      const summary = `${names.firstName} ${names.lastName}`.trim() + (classroom ? ` — ${classroom.name}` : '') + (parentNames.firstName ? ` · parent ${parentNames.firstName} ${parentNames.lastName}` : '');
      if (messages.length) return { line, status: 'error' as const, messages, summary };
      const key = `${nameKey(names.firstName, names.lastName)}|${dateOfBirth}`;
      if (known.has(key)) return { line, status: 'skip' as const, messages: ['Élève déjà présent : ignoré.'], summary };
      if (seen.has(key)) return { line, status: 'error' as const, messages: [`Même élève que la ligne ${seen.get(key)}.`], summary };
      seen.set(key, line);
      return { line, status: 'ok' as const, messages: classroom ? [] : ['Sans classe : l’élève sera enregistré sans inscription (à compléter).'], summary, data: {
        firstName: names.firstName, lastName: names.lastName, gender, dateOfBirth, placeOfBirth: row.placeOfBirth || undefined,
        classroomId: classroom?.id, academicYearId: classroom ? year.id : undefined, enrollmentDate: enrollmentDate ? `${enrollmentDate}T00:00:00Z` : undefined, address: row.address || undefined,
        parentData: { firstName: parentNames.firstName, lastName: parentNames.lastName, phone: phone!, email: email || undefined, relation: text(row.parentRelation) || 'Parent', profession: row.parentProfession || undefined },
      } };
    });
  }

  /** Through the registration desk's own code: matricule OS-…, duplicates, age, parent found by phone, registration invoice if asked. */
  private async importStudent(row: Checked, options: Options, actor: ActingUser) {
    const created: any = await this.students.create({ ...row.data, generateInvoice: options.createInvoices === true }, actor);
    return `Inscrit : ${created?.matricule || ''}`.trim();
  }

  // ---- Payments ---------------------------------------------------------------------------------------

  private async checkPayments(rows: Row[], firstLine: number): Promise<Checked[]> {
    const year = await this.currentYear();
    const pupils = await this.pupils();
    const studentIds = pupils.students.map(student => student.id);
    const invoices = await this.prisma.invoice.findMany({ where: { studentId: { in: studentIds }, cancelledAt: null }, select: { id: true, studentId: true, academicYearId: true, type: true, billingMonth: true, balance: true, title: true, createdAt: true } });
    const balances = new Map(invoices.map(invoice => [invoice.id, invoice.balance]));
    const closed = new Set((await this.prisma.cashClosing.findMany({ select: { day: true } })).map(row => row.day));
    const planned = new Map<string, number>(); // month invoices to create: student|month -> remaining
    const today = cashDay(new Date());
    const result: Checked[] = [];
    for (const [index, row] of rows.entries()) {
      const line = firstLine + index, messages: string[] = [];
      const { student, error } = pupils.find(row);
      if (error) messages.push(error);
      const amount = amountValue(row.amount);
      if (!amount) messages.push(row.amount ? `Montant « ${row.amount} » invalide.` : 'Montant manquant.');
      const paymentDate = dateValue(row.paymentDate);
      if (!paymentDate) messages.push(row.paymentDate ? `Date « ${row.paymentDate} » non reconnue.` : 'Date du paiement manquante.');
      else if (paymentDate > today) messages.push('Date du paiement dans le futur.');
      // A closed cash day is never reopened by an import (the school's choice).
      else if (closed.has(paymentDate)) messages.push(`La journée de caisse du ${paymentDate.split('-').reverse().join('/')} est clôturée : ligne refusée.`);
      const method = paymentMethodValue(row.method);
      if (!method) messages.push(`Mode de paiement « ${row.method} » non reconnu.`);
      const nature = plain(row.kind);
      const month = row.month ? monthValue(row.month, year) : null;
      if (row.month && !month) messages.push(`Mois « ${row.month} » non reconnu.`);
      const kind = /inscri|forfait/.test(nature) ? 'REGISTRATION' : month || /mensu|scolar|mois/.test(nature) ? 'TUITION' : 'ANY';
      if (kind === 'TUITION' && !month) messages.push('Mensualité sans mois : indiquez le mois payé.');
      const who = student ? `${student.firstName} ${student.lastName}` : row.studentName || `${row.firstName || ''} ${row.lastName || ''}`.trim();
      const summary = `${who} — ${amount ? money(amount) : '?'}${kind === 'TUITION' && month ? ` · mensualité ${month}` : kind === 'REGISTRATION' ? ' · inscription' : ' · plus anciennes factures'}${paymentDate ? ` · ${paymentDate.split('-').reverse().join('/')}` : ''}`;
      if (messages.length || !student || !amount || !paymentDate || !method) { result.push({ line, status: 'error', messages, summary }); continue; }
      // The same payment imported again is recognised (re-running a file never pays twice).
      const key = createHash('sha256').update([student.id, amount, paymentDate, kind, month || '', plain(row.reference)].join('|')).digest('hex').slice(0, 40);
      if (await this.prisma.payment.findFirst({ where: { clientRequestId: { startsWith: `${key}-` }, cancelledAt: null }, select: { id: true } })) { result.push({ line, status: 'skip', messages: ['Paiement déjà importé : ignoré.'], summary }); continue; }
      const own = invoices.filter(invoice => invoice.studentId === student.id);
      const parts: { invoiceId?: string; createMonth?: string; amount: number; label: string }[] = [];
      if (kind === 'REGISTRATION') {
        const invoice = own.filter(item => item.type === InvoiceType.REGISTRATION && (balances.get(item.id) || 0) > 0).sort((a, b) => (a.academicYearId === year.id ? -1 : 1) - (b.academicYearId === year.id ? -1 : 1))[0];
        if (!invoice) messages.push('Aucune facture d’inscription à payer pour cet élève.');
        else if (amount > balances.get(invoice.id)!) messages.push(`Le montant dépasse le reste à payer de l’inscription (${money(balances.get(invoice.id)!)}).`);
        else parts.push({ invoiceId: invoice.id, amount, label: invoice.title });
      } else if (kind === 'TUITION') {
        const invoice = own.find(item => item.type === InvoiceType.TUITION && item.billingMonth === month);
        if (invoice) {
          if (amount > balances.get(invoice.id)!) messages.push(balances.get(invoice.id)! <= 0 ? `La mensualité ${month} est déjà entièrement payée.` : `Le montant dépasse le reste à payer de la mensualité ${month} (${money(balances.get(invoice.id)!)}).`);
          else parts.push({ invoiceId: invoice.id, amount, label: invoice.title });
        } else {
          // The month does not exist yet: the school's own monthly billing decides (tariff, discount, July, enrollment date).
          const plannedKey = `${student.id}|${month}`;
          let fee = planned.get(plannedKey);
          if (fee === undefined) {
            try {
              const plan = await this.prisma.$transaction(tx => this.billing.studentMonthPlan(tx, student.id, month!), { isolationLevel: 'RepeatableRead' });
              const reasons: Record<string, string> = {
                INCLUDED_IN_REGISTRATION: `Le mois ${month} est inclus dans l’inscription : indiquez « inscription » comme nature.`,
                INELIGIBLE: `Le mois ${month} n’est pas facturé à cet élève (avant son inscription ou après son départ).`,
                EXEMPT: `L’élève ne paie pas de mensualité en ${month} (exonération ou gratuité).`,
                ALREADY_INVOICED: `La mensualité ${month} existe déjà : actualisez et vérifiez la ligne.`,
              };
              if (plan.line.reason === 'CREATE') fee = plan.line.amount;
              else messages.push(reasons[plan.line.reason] || `Mensualité ${month} à vérifier dans Finances avant l’import.`);
            } catch (error: any) { messages.push(String(error?.response?.message || error?.message || 'Mois impossible à facturer.')); }
          }
          if (fee !== undefined) {
            if (amount > fee) messages.push(`Le montant dépasse la mensualité ${month} (${money(fee)}).`);
            else { planned.set(plannedKey, fee - amount); parts.push({ createMonth: month!, amount, label: `mensualité ${month} (créée)` }); }
          }
        }
      } else {
        let left = amount;
        for (const invoice of own.filter(item => (balances.get(item.id) || 0) > 0).sort((a, b) => String(a.billingMonth || '0000').localeCompare(String(b.billingMonth || '0000')) || a.createdAt.getTime() - b.createdAt.getTime())) {
          if (left <= 0) break;
          const part = Math.min(left, balances.get(invoice.id)!);
          parts.push({ invoiceId: invoice.id, amount: part, label: invoice.title }); left -= part;
        }
        if (left > 0) messages.push(`Le montant dépasse ce que l’élève doit (${money(amount - left)} au plus). Indiquez le mois ou la nature.`);
      }
      if (messages.length) { result.push({ line, status: 'error', messages, summary }); continue; }
      parts.forEach(part => { if (part.invoiceId) balances.set(part.invoiceId, balances.get(part.invoiceId)! - part.amount); });
      result.push({ line, status: 'ok', messages: parts.length > 1 ? [`Réparti : ${parts.map(part => `${part.label} ${money(part.amount)}`).join(', ')}.`] : [], summary,
        data: { studentId: student.id, parts, paymentDate, method, reference: row.reference || undefined, key } });
    }
    return result;
  }

  /** Each part goes through the cash desk's own payment code (receipt number, closed day refused, sent twice = once). */
  private async importPayment(row: Checked, actor: ActingUser) {
    const author = actorStamp(actor);
    const { studentId, parts, paymentDate, method, reference, key } = row.data;
    const receipts: string[] = [];
    for (const [index, part] of (parts as any[]).entries()) {
      let invoiceId = part.invoiceId as string | undefined;
      if (!invoiceId) {
        invoiceId = await this.prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`;
          const existing = await tx.invoice.findFirst({ where: { studentId, type: InvoiceType.TUITION, billingMonth: part.createMonth, cancelledAt: null, academicYear: { isCurrent: true } }, select: { id: true } });
          if (existing) return existing.id;
          const plan = await this.billing.studentMonthPlan(tx, studentId, part.createMonth);
          if (plan.line.reason !== 'CREATE') throw new BadRequestException(`La mensualité ${part.createMonth} ne peut plus être créée (${plan.line.reason}). Vérifiez la ligne.`);
          return (await this.billing.createMonthInvoice(tx, plan, studentId, plan.line, author)).id;
        });
      }
      const result: any = await this.finances.recordPayment({ invoiceId: invoiceId!, amount: part.amount, paymentMethod: method as PaymentMethod, reference,
        notes: `Import de données${reference ? ` (réf. ${reference})` : ''}`, paymentDate: `${paymentDate}T12:00:00Z`, clientRequestId: `${key}-${index + 1}` }, actor);
      receipts.push(result?.createdPayment?.paymentNumber || '');
    }
    return `Reçu ${receipts.filter(Boolean).join(', ')}`;
  }

  // ---- Grades -----------------------------------------------------------------------------------------

  private async checkGrades(rows: Row[], firstLine: number): Promise<Checked[]> {
    const pupils = await this.pupils();
    const subjects = await this.prisma.subject.findMany({ select: { id: true, name: true, code: true, coefficient: true, maxScore: true } });
    const subjectOf = (value: string) => subjects.find(subject => plain(subject.name) === plain(value) || plain(subject.code) === plain(value));
    const year = await this.currentYear();
    const today = new Date().toISOString().slice(0, 10);
    const result: Checked[] = [];
    for (const [index, row] of rows.entries()) {
      const line = firstLine + index, messages: string[] = [];
      const { student, error } = pupils.find(row);
      if (error) messages.push(error);
      const enrollment = student?.enrollments[0];
      if (student && !enrollment) messages.push('Élève sans classe cette année.');
      const subject = row.subject ? subjectOf(row.subject) : undefined;
      if (!subject) messages.push(row.subject ? `Matière « ${row.subject} » inconnue (matières : ${subjects.map(item => item.name).join(', ') || 'aucune'}).` : 'Matière manquante.');
      const maxScore = row.maxScore ? Number(String(row.maxScore).replace(',', '.')) : subject?.maxScore || 20;
      if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 1000) messages.push(`Barème « ${row.maxScore} » invalide.`);
      const score = Number(String(row.score || '').replace(',', '.').replace(/\s/g, ''));
      if (!row.score || !Number.isFinite(score)) messages.push(row.score ? `Note « ${row.score} » invalide.` : 'Note manquante.');
      else if (score < 0 || score > maxScore) messages.push(`Note ${score} hors du barème (0 à ${maxScore}).`);
      const term = termValue(row.term);
      if (!term) messages.push(row.term ? `Trimestre « ${row.term} » non reconnu (1, 2 ou 3).` : 'Trimestre manquant.');
      const examNumber = Number(/(\d{1,2})/.exec(String(row.examType || ''))?.[1] || 1);
      const examType = `${/compo/.test(plain(row.examType)) ? 'COMPOSITION' : /interro/.test(plain(row.examType)) ? 'INTERRO' : /exerc/.test(plain(row.examType)) ? 'EXERCICE' : 'DEVOIR'}_${examNumber}`;
      const date = row.date ? dateValue(row.date) : today;
      if (!date) messages.push(`Date « ${row.date} » non reconnue.`);
      const summary = `${student ? `${student.firstName} ${student.lastName}` : row.studentName || `${row.firstName || ''} ${row.lastName || ''}`.trim()} — ${subject?.name || row.subject || '?'} : ${row.score || '?'}/${maxScore} · ${term ? `T${term.slice(-1)}` : '?'}`;
      if (messages.length || !student || !enrollment || !subject || !term || !date) { result.push({ line, status: 'error', messages, summary }); continue; }
      const duplicate = await this.prisma.grade.findFirst({ where: { studentId: student.id, subjectId: subject.id, term, examType, score, academicYearId: year.id, date: new Date(`${date}T12:00:00Z`) }, select: { id: true } });
      if (duplicate) { result.push({ line, status: 'skip', messages: ['Note déjà présente : ignorée.'], summary }); continue; }
      result.push({ line, status: 'ok', messages: [], summary, data: { studentId: student.id, subjectId: subject.id, classroomId: enrollment.classroomId, academicYearId: enrollment.academicYearId, term, score, maxScore, coefficient: subject.coefficient, examType, date: new Date(`${date}T12:00:00Z`), remarks: row.remarks || null } });
    }
    return result;
  }

  private async importGrade(row: Checked) {
    await this.prisma.grade.create({ data: row.data });
    return 'Note enregistrée';
  }

  // ---- Staff ------------------------------------------------------------------------------------------

  private async checkStaff(rows: Row[], firstLine: number, _options: Options): Promise<Checked[]> {
    const year = await this.currentYear();
    const classes = await this.classrooms(year.id);
    const accounts = await this.prisma.user.findMany({ select: { email: true, username: true, phone: true, firstName: true, lastName: true } });
    const digits = (value?: string | null) => String(value || '').replace(/\D/g, '').slice(-9);
    const seen = new Set<string>();
    return rows.map((row, index) => {
      const line = firstLine + index, messages: string[] = [];
      const names = row.firstName || row.lastName ? { firstName: row.firstName || '', lastName: row.lastName || '' } : splitName(row.fullName || '');
      if (!names.firstName || !names.lastName) messages.push('Prénom et nom obligatoires.');
      const words = plain(row.role);
      const roles = [...new Set(ROLE_WORDS.filter(([pattern]) => pattern.test(words)).map(([, role]) => role))];
      if (/admin/.test(words)) messages.push('Le rôle administrateur ne se donne pas par import : créez ce compte dans Utilisateurs.');
      if (/parent/.test(words)) messages.push('Les comptes parents ne se créent pas par cet import.');
      if (!roles.length) messages.push(row.role ? `Fonction « ${row.role} » non reconnue (enseignant, comptable, directeur, contrôleur de présence).` : 'Fonction manquante.');
      const phone = row.phone ? phoneValue(row.phone) : null;
      if (row.phone && !phone) messages.push(`Téléphone « ${row.phone} » invalide.`);
      const email = row.email ? emailValue(row.email) : null;
      if (row.email && !email) messages.push(`E-mail « ${row.email} » invalide.`);
      if (!phone && !email) messages.push('Téléphone ou e-mail obligatoire (pour se connecter).');
      const classroom = row.classroom ? classes.find(row.classroom) : null;
      if (row.classroom && !classroom) messages.push(`Classe « ${row.classroom} » inconnue cette année.`);
      const summary = `${names.firstName} ${names.lastName}`.trim() + (roles.length ? ` — ${roles.map(role => role.toLowerCase().replace('_', ' ')).join(', ')}` : '') + (classroom ? ` · ${classroom.name}` : '');
      if (messages.length) return { line, status: 'error' as const, messages, summary };
      const exists = accounts.some(account => (email && account.email?.toLowerCase() === email) || (phone && (digits(account.phone) === digits(phone) || digits(account.username) === digits(phone))));
      if (exists) return { line, status: 'skip' as const, messages: ['Compte déjà existant (même e-mail ou téléphone) : ignoré.'], summary };
      const key = email || digits(phone);
      if (seen.has(key)) return { line, status: 'error' as const, messages: ['Même e-mail ou téléphone qu’une ligne précédente.'], summary };
      seen.add(key);
      // A class that already has its main teacher keeps it: the change is made in Classes.
      const notes = classroom && roles.includes('ENSEIGNANT') && classroom.teacherId ? [`La classe ${classroom.name} a déjà un titulaire : elle reste inchangée (à régler dans Classes).`] : [];
      return { line, status: 'ok' as const, messages: notes, summary, data: { ...names, roles, phone, email, classroomId: classroom?.id && roles.includes('ENSEIGNANT') && !classroom.teacherId ? classroom.id : undefined } };
    });
  }

  private async importStaff(row: Checked, actor: ActingUser, extra: any[]) {
    const author = actorStamp(actor);
    const { firstName, lastName, roles, phone, email, classroomId } = row.data;
    const base = `${plain(firstName).split(' ')[0]}.${plain(lastName).replace(/ /g, '')}`.replace(/[^a-z0-9.]/g, '') || 'personnel';
    let username = base, suffix = 1;
    while (await this.prisma.user.findFirst({ where: { username }, select: { id: true } })) username = `${base}${++suffix}`;
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const password = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join('');
    // Without an e-mail, a reserved address that never receives mail; the account signs in with its phone.
    const created: any = await this.users.create({ username, email: email || `${username}@personnel.invalid`, firstName, lastName, roles, phone: phone || undefined, password });
    let classNote = '';
    if (classroomId) {
      const local = await this.prisma.user.findUnique({ where: { keycloakId: created.id }, select: { id: true } });
      if (local) {
        await this.prisma.$transaction(async tx => {
          const done = await tx.classroom.updateMany({ where: { id: classroomId, teacherId: null }, data: { teacherId: local.id } });
          if (done.count === 1) {
            const room = await tx.classroom.findUnique({ where: { id: classroomId }, select: { name: true } });
            await tx.businessAudit.create({ data: { action: 'CLASS_TEACHERS_CHANGED', entityId: classroomId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ classroom: room?.name, added: [local.id], removed: [], source: 'import' }) } });
            classNote = ` · titulaire de ${room?.name}`;
          }
        });
      }
    }
    extra.push({ name: `${firstName} ${lastName}`, username, phone, password });
    return `Compte ${username} créé${classNote}`;
  }
}
