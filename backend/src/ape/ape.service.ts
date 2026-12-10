import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { PAYMENT_METHODS } from '../cashbook/cashbook.service';

// Parents' association (APE) cash book. Its money is kept apart from the school's: entries live in their own table
// and never appear in invoices, payments, cash closings or school statistics. There is no per-family contribution:
// the APE line stays on the school invoices, and the school's transfer of that money is recorded here as an entry.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const frDay = (value: Date) => `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}`;
const clean = (value: unknown, max: number, label: string, required = false) => {
  const text = String(value ?? '').trim();
  if (required && !text) throw new BadRequestException(`${label} est obligatoire.`);
  if (text.length > max) throw new BadRequestException(`${label} : ${max} caractères au maximum.`);
  return text || null;
};
const amountOf = (value: unknown) => {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException('Montant invalide (nombre entier de F CFA).');
  return amount;
};
export const apeDay = (value: unknown) => {
  const text = String(value || '');
  const date = new Date(`${text}T12:00:00Z`);
  if (!DAY.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new BadRequestException('Date invalide.');
  if (date.getTime() > Date.now() + 24 * 3600 * 1000) throw new BadRequestException('La date ne peut pas être dans le futur.');
  return date;
};
const methodOf = (value: unknown) => {
  const method = String(value || 'CASH');
  if (!PAYMENT_METHODS[method]) throw new BadRequestException('Mode de paiement invalide.');
  return method;
};

@Injectable()
export class ApeService {
  constructor(private readonly prisma: PrismaService) {}

  private async year(academicYearId?: string) {
    const year = academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: String(academicYearId) } })
      : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Année scolaire introuvable.');
    return year;
  }

  /** The association's cash book for a school year, with its totals (cancelled lines stay listed but do not count). */
  async summary(academicYearId?: string) {
    const year = await this.year(academicYearId);
    const [years, entries] = await Promise.all([
      this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' }, select: { id: true, name: true, isCurrent: true } }),
      this.prisma.apeEntry.findMany({ where: { date: { gte: year.startDate, lte: new Date(year.endDate.getTime() + 24 * 3600 * 1000 - 1) } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    const live = entries.filter(entry => !entry.cancelledAt);
    const income = live.filter(entry => entry.direction === 'IN').reduce((sum, entry) => sum + entry.amount, 0);
    const expenses = live.filter(entry => entry.direction === 'OUT').reduce((sum, entry) => sum + entry.amount, 0);
    return { year: { id: year.id, name: year.name }, years, entries, paymentMethods: PAYMENT_METHODS, totals: { income, expenses, balance: income - expenses, count: live.length, cancelled: entries.length - live.length } };
  }

  async createEntry(body: { direction?: string; label?: string; amount?: unknown; date?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const direction = String(body?.direction || '');
    if (!['IN', 'OUT'].includes(direction)) throw new BadRequestException('Indiquez s’il s’agit d’une entrée ou d’une dépense.');
    const date = apeDay(body.date);
    const data = {
      direction, label: clean(body.label, 200, 'Le libellé', true)!, amount: amountOf(body.amount), date, paymentMethod: methodOf(body.paymentMethod),
      note: clean(body.note, 300, 'La note'), actorId: author.id, actorName: author.name,
    };
    return this.prisma.$transaction(async tx => {
      const number = `APE-${direction === 'IN' ? 'ENT' : 'DEP'}-${date.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
      const entry = await tx.apeEntry.create({ data: { ...data, number } });
      await tx.businessAudit.create({ data: { action: 'APE_ENTRY_RECORDED', entityId: entry.id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ number, direction, amount: entry.amount, label: entry.label, date: frDay(date) }) } });
      return entry;
    });
  }

  /** A wrong line is never deleted: it is cancelled with a reason and stays visible, crossed out. */
  async cancelEntry(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = clean(reason, 300, 'Le motif de l’annulation', true)!;
    if (text.length < 5) throw new BadRequestException('Le motif de l’annulation doit être précis (5 caractères au moins).');
    return this.prisma.$transaction(async tx => {
      const row = await tx.apeEntry.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Opération introuvable.');
      const updated = await tx.apeEntry.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: text, cancelledByName: author.name } });
      if (!updated.count) throw new BadRequestException('Cette opération est déjà annulée.');
      await tx.businessAudit.create({ data: { action: 'APE_ENTRY_CANCELLED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason: text,
        details: JSON.stringify({ number: row.number, direction: row.direction, amount: row.amount, label: row.label }) } });
      return tx.apeEntry.findUnique({ where: { id } });
    });
  }

  /** Excel: the association's cash book for the year. */
  async workbook(academicYearId?: string) {
    const data = await this.summary(academicYearId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'École As Sakina'; wb.title = 'Caisse de l’association des parents d’élèves'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const sheet = wb.addWorksheet('Caisse APE', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    const f = (value: number) => value.toLocaleString('fr-FR');
    banner(sheet, 7, `CAISSE DE L’APE — ${data.year.name}`, `Entrées ${f(data.totals.income)} F · dépenses ${f(data.totals.expenses)} F · solde ${f(data.totals.balance)} F`, logo);
    const columns = [{ label: 'Date', width: 12 }, { label: 'N°', width: 22 }, { label: 'Libellé', width: 42 }, { label: 'Mode', width: 16 }, { label: 'Entrée (F CFA)', width: 15, money: true }, { label: 'Dépense (F CFA)', width: 15, money: true }, { label: 'Saisi par', width: 20 }];
    sheet.columns = columns.map(column => ({ width: column.width }));
    const header = sheet.getRow(6);
    columns.forEach((column, index) => {
      const cell = header.getCell(index + 1);
      cell.value = column.label; cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } }; cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    header.height = 24;
    const border = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
    const rows: unknown[][] = [...data.entries].filter(row => !row.cancelledAt).sort((a, b) => a.date.getTime() - b.date.getTime())
      .map(row => [frDay(row.date), row.number, row.label + (row.note ? ` (${row.note})` : ''), PAYMENT_METHODS[row.paymentMethod] || row.paymentMethod, row.direction === 'IN' ? row.amount : null, row.direction === 'OUT' ? row.amount : null, row.actorName]);
    rows.push(['', '', 'TOTAL', '', data.totals.income, data.totals.expenses, ''], ['', '', `SOLDE : ${f(data.totals.balance)} F CFA`, '', null, null, '']);
    rows.forEach((values, rowIndex) => {
      const row = sheet.getRow(7 + rowIndex);
      values.forEach((value, index) => {
        const cell = row.getCell(index + 1);
        cell.value = value as any; cell.font = { name: 'Calibri', size: 11, bold: rowIndex >= rows.length - 2 }; cell.border = { top: border, bottom: border, left: border, right: border };
        cell.alignment = { vertical: 'middle', wrapText: true, horizontal: columns[index].money ? 'right' : 'left' };
        if (columns[index].money) cell.numFmt = '#,##0';
        if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
      });
    });
    sheet.pageSetup = { ...sheet.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:6' };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
