import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { checkFund } from '../monthly-report/funds';

// Cash book: the school's expenses and any other money in or out that is not a family payment.
// A separate register: it never touches payments, cash days or cash closings. Each category carries its
// own form fields ("Employé", "N° de facture"…) that explain the entry. Entries are never deleted: a
// mistake is corrected by the direction (the previous values stay in the audit trail) or cancelled with
// a reason and stays visible.
export const FIELD_TYPES = ['text', 'number', 'date', 'select'] as const;
export const PAYMENT_METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK: 'Virement / banque', CHECK: 'Chèque', OTHER: 'Autre' };
export const DIRECTIONS: Record<string, string> = { OUT: 'Dépense', IN: 'Entrée' };
export type CashField = { key: string; label: string; type: (typeof FIELD_TYPES)[number]; required: boolean; options: string[] };
export type CashDetail = { key: string; label: string; value: string };
type EntryQuery = { from?: string; to?: string; categoryId?: string; direction?: string; search?: string; includeCancelled?: string };
type EntryBody = { categoryId?: string; amount?: unknown; date?: string; label?: string; paymentMethod?: string; values?: Record<string, unknown>; fundKey?: string | null };

const text = (label: string, required = false): CashField => ({ key: label.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase(), label, type: 'text', required, options: [] });
export const DEFAULT_CATEGORIES: { name: string; direction: 'IN' | 'OUT'; fields: CashField[] }[] = [
  { name: 'Salaires et primes', direction: 'OUT', fields: [text('Employé', true), text('Mois concerné')] },
  { name: 'Fournitures et matériel', direction: 'OUT', fields: [text('Fournisseur'), text('N° de facture')] },
  { name: 'Nourriture et cantine', direction: 'OUT', fields: [text('Fournisseur')] },
  { name: 'Eau et électricité', direction: 'OUT', fields: [text('N° de facture'), text('Période')] },
  { name: 'Transport et carburant', direction: 'OUT', fields: [text('Véhicule')] },
  { name: 'Entretien et réparations', direction: 'OUT', fields: [text('Prestataire')] },
  { name: 'Loyer', direction: 'OUT', fields: [text('Mois concerné')] },
  { name: 'Autre dépense', direction: 'OUT', fields: [text('Bénéficiaire')] },
  { name: 'Don ou subvention', direction: 'IN', fields: [text('Donateur')] },
  { name: 'Autre entrée', direction: 'IN', fields: [text('Provenance')] },
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (value: string) => DAY.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const frDay = (value: Date) => `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}`;
const fmt = (value: number) => new Intl.NumberFormat('fr-FR').format(value).replace(/[  ]/g, ' ');
const parseList = <T>(value: string | null | undefined): T[] => { try { const list = JSON.parse(value || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };

/** Checks the form fields the direction defines for a category. */
export function normalizeFields(input: unknown): CashField[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new BadRequestException('Les champs doivent être une liste.');
  if (input.length > 15) throw new BadRequestException('15 champs au maximum par catégorie.');
  const keys = new Set<string>();
  return input.map((raw: any, index) => {
    const label = String(raw?.label || '').trim();
    if (!label || label.length > 60) throw new BadRequestException(`Champ ${index + 1} : nom obligatoire (60 caractères au maximum).`);
    const type = String(raw?.type || 'text') as CashField['type'];
    if (!FIELD_TYPES.includes(type)) throw new BadRequestException(`Champ « ${label} » : type inconnu.`);
    let key = String(raw?.key || '');
    if (!/^[a-z0-9_]{1,40}$/.test(key)) key = `f_${randomBytes(4).toString('hex')}`;
    if (keys.has(key)) throw new BadRequestException(`Champ « ${label} » en double.`);
    keys.add(key);
    const options = type === 'select' ? [...new Set((Array.isArray(raw?.options) ? raw.options : []).map((option: unknown) => String(option || '').trim()).filter(Boolean))] as string[] : [];
    if (type === 'select' && (!options.length || options.length > 30 || options.some(option => option.length > 60))) throw new BadRequestException(`Champ « ${label} » : indiquez entre 1 et 30 choix (60 caractères au maximum).`);
    return { key, label, type, required: raw?.required === true, options };
  });
}

/** Checks the values typed for an entry against its category fields; returns the snapshot stored with the entry. */
export function entryDetails(fields: CashField[], values: Record<string, unknown> = {}): CashDetail[] {
  return fields.flatMap(field => {
    const raw = values?.[field.key];
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!value) {
      if (field.required) throw new BadRequestException(`Le champ « ${field.label} » est obligatoire.`);
      return [];
    }
    if (value.length > 300) throw new BadRequestException(`Le champ « ${field.label} » est trop long (300 caractères au maximum).`);
    if (field.type === 'number' && !/^-?\d+([.,]\d+)?$/.test(value)) throw new BadRequestException(`Le champ « ${field.label} » doit être un nombre.`);
    if (field.type === 'date' && !validDay(value)) throw new BadRequestException(`Le champ « ${field.label} » doit être une date.`);
    if (field.type === 'select' && !field.options.includes(value)) throw new BadRequestException(`Choix invalide pour « ${field.label} ».`);
    return [{ key: field.key, label: field.label, value }];
  });
}

/** First use: the usual categories, once (concurrent first uses are serialized by the lock). */
export async function ensureDefaultCategories(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('CASHBOOK-DEFAULT-CATEGORIES'))`;
  if (await tx.cashbookCategory.count()) return;
  await tx.cashbookCategory.createMany({ data: DEFAULT_CATEGORIES.map((category, sortOrder) => ({ name: category.name, direction: category.direction, fields: JSON.stringify(category.fields), sortOrder })) });
}

const categoryView = <T extends { fields: string }>(row: T) => ({ ...row, fields: parseList<CashField>(row.fields) });
const entryView = <T extends { details: string }>(row: T) => ({ ...row, details: parseList<CashDetail>(row.details) });
const ENTRY_INCLUDE = { category: { select: { name: true } } } as const;

@Injectable()
export class CashbookService {
  constructor(private readonly prisma: PrismaService) {}

  meta() { return { fieldTypes: FIELD_TYPES, paymentMethods: PAYMENT_METHODS, directions: DIRECTIONS }; }

  async categories() {
    if (!(await this.prisma.cashbookCategory.count())) await this.prisma.$transaction(tx => ensureDefaultCategories(tx));
    const rows = await this.prisma.cashbookCategory.findMany({ orderBy: [{ archived: 'asc' }, { direction: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }], include: { _count: { select: { entries: true } } } });
    return rows.map(({ _count, ...row }) => ({ ...categoryView(row), entryCount: _count.entries }));
  }

  async createCategory(body: { name?: string; direction?: string; fields?: unknown; fundKey?: string | null }, actor: ActingUser) {
    const author = actorStamp(actor);
    const name = String(body?.name || '').trim();
    if (!name || name.length > 60) throw new BadRequestException('Nom de catégorie obligatoire (60 caractères au maximum).');
    if (!['IN', 'OUT'].includes(String(body?.direction))) throw new BadRequestException('Indiquez s’il s’agit d’une dépense ou d’une entrée.');
    const fields = normalizeFields(body.fields);
    const category = await this.prisma.$transaction(async tx => {
      const created = await tx.cashbookCategory.create({ data: { name, direction: String(body.direction), fields: JSON.stringify(fields), fundKey: checkFund(body.fundKey), sortOrder: (await tx.cashbookCategory.count()) + 1 } });
      await this.audit(tx, 'CASHBOOK_CATEGORY_CREATED', created.id, author, { name, direction: created.direction, fields: fields.map(field => field.label) });
      return created;
    });
    return categoryView(category);
  }

  /** Name, fields and archiving can change; the direction cannot (past entries keep their meaning). */
  async updateCategory(id: string, body: { name?: string; fields?: unknown; archived?: boolean; fundKey?: string | null }, actor: ActingUser) {
    const author = actorStamp(actor);
    const current = await this.prisma.cashbookCategory.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Catégorie introuvable.');
    const data: Prisma.CashbookCategoryUpdateInput = {};
    if (body?.name !== undefined) {
      const name = String(body.name || '').trim();
      if (!name || name.length > 60) throw new BadRequestException('Nom de catégorie obligatoire (60 caractères au maximum).');
      data.name = name;
    }
    if (body?.fields !== undefined) data.fields = JSON.stringify(normalizeFields(body.fields));
    if (body?.archived !== undefined) data.archived = body.archived === true;
    // Pot of the monthly report for the category's entries (null = general pot for an expense, "Autres" for an income).
    if (body?.fundKey !== undefined) data.fundKey = checkFund(body.fundKey);
    const category = await this.prisma.$transaction(async tx => {
      const updated = await tx.cashbookCategory.update({ where: { id }, data });
      await this.audit(tx, 'CASHBOOK_CATEGORY_UPDATED', id, author, { name: updated.name, archived: updated.archived, fundKey: updated.fundKey, fields: parseList<CashField>(updated.fields).map(field => field.label) });
      return updated;
    });
    return categoryView(category);
  }

  private where(query: EntryQuery): Prisma.CashbookEntryWhereInput {
    const where: Prisma.CashbookEntryWhereInput = {};
    if (query.from || query.to) {
      if ((query.from && !validDay(query.from)) || (query.to && !validDay(query.to))) throw new BadRequestException('Période invalide.');
      where.date = { ...(query.from ? { gte: new Date(`${query.from}T00:00:00Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}) };
    }
    if (query.categoryId) where.categoryId = String(query.categoryId);
    if (query.direction) {
      if (!['IN', 'OUT'].includes(query.direction)) throw new BadRequestException('Filtre invalide.');
      where.direction = query.direction;
    }
    if (query.includeCancelled !== 'true') where.cancelledAt = null;
    const search = String(query.search || '').trim().slice(0, 100);
    if (search) where.OR = [{ label: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }, { createdByName: { contains: search, mode: 'insensitive' } }];
    return where;
  }

  /** Entries of the period with totals (cancelled entries never count in the totals). */
  async entries(query: EntryQuery = {}) {
    const rows = await this.prisma.cashbookEntry.findMany({ where: this.where(query), orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 2000, include: ENTRY_INCLUDE });
    const entries = rows.map(entryView);
    const active = entries.filter(entry => !entry.cancelledAt);
    const income = active.filter(entry => entry.direction === 'IN').reduce((sum, entry) => sum + entry.amount, 0);
    const expense = active.filter(entry => entry.direction === 'OUT').reduce((sum, entry) => sum + entry.amount, 0);
    const byCategory = new Map<string, { categoryId: string; name: string; direction: string; total: number; count: number }>();
    for (const entry of active) {
      const row = byCategory.get(entry.categoryId) || { categoryId: entry.categoryId, name: entry.category.name, direction: entry.direction, total: 0, count: 0 };
      row.total += entry.amount; row.count++;
      byCategory.set(entry.categoryId, row);
    }
    return { entries, totals: { income, expense, net: income - expense, count: active.length }, byCategory: [...byCategory.values()].sort((a, b) => b.total - a.total) };
  }

  private checked(body: EntryBody, fallback?: { amount: number; day: string; paymentMethod: string; label: string }, categoryName = '') {
    const amount = body.amount === undefined && fallback ? fallback.amount : Number(body.amount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) throw new BadRequestException('Montant invalide (nombre entier de F CFA).');
    const day = body.date === undefined && fallback ? fallback.day : String(body.date || '');
    if (!validDay(day)) throw new BadRequestException('Date invalide.');
    if (new Date(`${day}T00:00:00Z`).getTime() > Date.now() + 24 * 3600 * 1000) throw new BadRequestException('La date ne peut pas être dans le futur.');
    const paymentMethod = body.paymentMethod === undefined && fallback ? fallback.paymentMethod : String(body.paymentMethod || 'CASH');
    if (!PAYMENT_METHODS[paymentMethod]) throw new BadRequestException('Mode de paiement invalide.');
    const label = body.label === undefined && fallback ? fallback.label : String(body.label || '').trim() || categoryName;
    if (label.length > 200) throw new BadRequestException('Libellé trop long (200 caractères au maximum).');
    return { amount, day, paymentMethod, label };
  }

  async createEntry(body: EntryBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const category = await this.prisma.cashbookCategory.findUnique({ where: { id: String(body?.categoryId || '') } });
    if (!category || category.archived) throw new BadRequestException('Choisissez une catégorie active.');
    const { amount, day, paymentMethod, label } = this.checked(body || {}, undefined, category.name);
    const details = entryDetails(parseList<CashField>(category.fields), body.values || {});
    const number = `${category.direction === 'IN' ? 'ENT' : 'DEP'}-${day.slice(0, 4)}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const entry = await this.prisma.$transaction(async tx => {
      const created = await tx.cashbookEntry.create({ data: {
        number, categoryId: category.id, direction: category.direction, amount, date: new Date(`${day}T12:00:00Z`), label, paymentMethod, details: JSON.stringify(details), fundKey: checkFund(body.fundKey),
        createdById: author.id, createdByName: author.name, createdByRole: author.role,
      }, include: ENTRY_INCLUDE });
      await this.audit(tx, 'CASHBOOK_ENTRY_CREATED', created.id, author, { number, category: category.name, direction: category.direction, amount, date: day, label });
      return created;
    });
    return entryView(entry);
  }

  /**
   * Corrects an entry (amount, date, label, mode, category of the same kind, details). The number does not
   * change; who corrected it and when is shown, and the previous values are kept in the audit trail.
   */
  async updateEntry(id: string, body: EntryBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const entry = await this.prisma.cashbookEntry.findUnique({ where: { id }, include: { category: true } });
    if (!entry) throw new NotFoundException('Opération introuvable.');
    if (entry.cancelledAt) throw new BadRequestException('Une opération annulée ne se modifie plus.');
    await this.notFromSalaries(id);
    body = body || {};
    let category = entry.category;
    if (body.categoryId !== undefined && body.categoryId !== entry.categoryId) {
      const next = await this.prisma.cashbookCategory.findUnique({ where: { id: String(body.categoryId || '') } });
      if (!next || next.archived) throw new BadRequestException('Choisissez une catégorie active.');
      if (next.direction !== entry.direction) throw new BadRequestException(`Choisissez une catégorie de ${entry.direction === 'IN' ? 'recette' : 'dépense'} : une dépense ne devient pas une entrée.`);
      category = next;
    }
    const { amount, day, paymentMethod, label } = this.checked(body, { amount: entry.amount, day: entry.date.toISOString().slice(0, 10), paymentMethod: entry.paymentMethod, label: entry.label }, category.name);
    const details = body.values !== undefined || category.id !== entry.categoryId ? entryDetails(parseList<CashField>(category.fields), body.values || {}) : parseList<CashDetail>(entry.details);
    const fundKey = body.fundKey !== undefined ? checkFund(body.fundKey) : entry.fundKey;
    const before = { category: entry.category.name, amount: entry.amount, date: entry.date.toISOString().slice(0, 10), label: entry.label, paymentMethod: entry.paymentMethod, details: parseList<CashDetail>(entry.details), fundKey: entry.fundKey };
    const after = { category: category.name, amount, date: day, label, paymentMethod, details, fundKey };
    const changed = (Object.keys(before) as (keyof typeof before)[]).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    if (!changed.length) throw new BadRequestException('Aucune modification.');
    await this.prisma.$transaction(async tx => {
      // Refused if it was cancelled meanwhile.
      const done = await tx.cashbookEntry.updateMany({ where: { id, cancelledAt: null }, data: {
        categoryId: category.id, amount, date: new Date(`${day}T12:00:00Z`), label, paymentMethod, details: JSON.stringify(details), fundKey,
        editedAt: new Date(), editedByName: author.name, editCount: { increment: 1 },
      } });
      if (done.count !== 1) throw new BadRequestException('Cette opération vient d’être annulée. Actualisez la liste.');
      await this.audit(tx, 'CASHBOOK_ENTRY_UPDATED', id, author, { number: entry.number, changed, before, after });
    });
    return entryView((await this.prisma.cashbookEntry.findUnique({ where: { id }, include: ENTRY_INCLUDE }))!);
  }

  async cancelEntry(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = String(reason || '').trim();
    if (text.length < 3) throw new BadRequestException('Indiquez le motif de l’annulation.');
    const entry = await this.prisma.cashbookEntry.findUnique({ where: { id } });
    if (!entry) throw new NotFoundException('Opération introuvable.');
    if (entry.cancelledAt) throw new BadRequestException('Cette opération est déjà annulée.');
    await this.notFromSalaries(id);
    const updated = await this.prisma.$transaction(async tx => {
      const done = await tx.cashbookEntry.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: text.slice(0, 300), cancelledByName: author.name } });
      if (done.count !== 1) throw new BadRequestException('Cette opération est déjà annulée.');
      await this.audit(tx, 'CASHBOOK_ENTRY_CANCELLED', id, author, { number: entry.number, amount: entry.amount, reason: text });
      return tx.cashbookEntry.findUnique({ where: { id }, include: ENTRY_INCLUDE });
    });
    return entryView(updated!);
  }

  /** Excel file of the period with the school's header: one line per entry, then totals per category. */
  async workbook(query: EntryQuery) {
    const { entries, totals, byCategory } = await this.entries({ ...query, includeCancelled: 'false' });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Groupe scolaire islamique Abou Oubayda As Sakina'; wb.title = 'Dépenses et autres mouvements'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const sheet = wb.addWorksheet('Mouvements', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    const columns = [
      { key: 'date', label: 'Date', width: 12 }, { key: 'number', label: 'N°', width: 17 }, { key: 'type', label: 'Type', width: 10 },
      { key: 'category', label: 'Catégorie', width: 24 }, { key: 'label', label: 'Libellé', width: 32 }, { key: 'details', label: 'Détails', width: 40 },
      { key: 'method', label: 'Mode', width: 15 }, { key: 'income', label: 'Entrée (F CFA)', width: 15 }, { key: 'expense', label: 'Dépense (F CFA)', width: 15 }, { key: 'author', label: 'Saisi par', width: 20 },
    ];
    const period = query.from || query.to ? `Du ${query.from ? frDay(new Date(`${query.from}T00:00:00Z`)) : '…'} au ${query.to ? frDay(new Date(`${query.to}T00:00:00Z`)) : '…'}` : 'Toutes les dates';
    banner(sheet, columns.length, 'DÉPENSES ET AUTRES MOUVEMENTS', `${period} · ${totals.count} opération(s) · Entrées ${fmt(totals.income)} F · Dépenses ${fmt(totals.expense)} F · Solde ${fmt(totals.net)} F`, logo);
    sheet.columns = columns.map(column => ({ key: column.key, width: column.width }));
    const border = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
    const header = sheet.getRow(6);
    columns.forEach((column, index) => {
      const cell = header.getCell(index + 1);
      cell.value = column.label;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    header.height = 24;
    [...entries].reverse().forEach((entry, index) => {
      const row = sheet.getRow(7 + index);
      const values: Record<string, unknown> = {
        date: frDay(entry.date), number: entry.number, type: DIRECTIONS[entry.direction], category: entry.category.name, label: entry.label,
        details: entry.details.map(detail => `${detail.label} : ${detail.value}`).join(' · '),
        method: PAYMENT_METHODS[entry.paymentMethod] || entry.paymentMethod, income: entry.direction === 'IN' ? entry.amount : null, expense: entry.direction === 'OUT' ? entry.amount : null, author: entry.createdByName,
      };
      columns.forEach((column, columnIndex) => {
        const cell = row.getCell(columnIndex + 1);
        cell.value = values[column.key] as any;
        cell.font = { name: 'Calibri', size: 11 };
        cell.alignment = { vertical: 'middle', wrapText: column.key === 'details' || column.key === 'label', horizontal: ['income', 'expense'].includes(column.key) ? 'right' : 'left' };
        if (['income', 'expense'].includes(column.key)) cell.numFmt = '#,##0';
        cell.border = { top: border, bottom: border, left: border, right: border };
        if (index % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
      });
    });
    let line = 7 + entries.length + 1;
    const bold = (row: ExcelJS.Row, label: string, income: number | null, expense: number | null) => {
      row.getCell(1).value = label; row.getCell(8).value = income; row.getCell(9).value = expense;
      [1, 8, 9].forEach(column => { row.getCell(column).font = { name: 'Calibri', size: 11, bold: true }; row.getCell(column).numFmt = '#,##0'; });
    };
    bold(sheet.getRow(line++), 'TOTAL', totals.income, totals.expense);
    bold(sheet.getRow(line++), `SOLDE (entrées − dépenses) : ${fmt(totals.net)} F CFA`, null, null);
    line++;
    sheet.getRow(line++).getCell(1).value = 'Par catégorie';
    sheet.getRow(line - 1).getCell(1).font = { name: 'Calibri', size: 12, bold: true };
    for (const row of byCategory) {
      const excelRow = sheet.getRow(line++);
      excelRow.getCell(1).value = `${row.name} (${row.count})`;
      excelRow.getCell(row.direction === 'IN' ? 8 : 9).value = row.total;
      excelRow.getCell(row.direction === 'IN' ? 8 : 9).numFmt = '#,##0';
    }
    if (entries.length) sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + entries.length, column: columns.length } };
    sheet.pageSetup = { ...sheet.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:6' };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** A salary line belongs to its salary payment: it is corrected or cancelled from the salaries page, together. */
  private async notFromSalaries(entryId: string) {
    if (await this.prisma.salaryPayment.findUnique({ where: { cashbookEntryId: entryId } })) throw new BadRequestException('Cette ligne vient d’un paiement de salaire : corrigez-la ou annulez-la depuis la page Salaires.');
  }

  private audit(tx: Prisma.TransactionClient, action: string, entityId: string, author: { id: string; name: string; role: string }, details: unknown) {
    return tx.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }
}
