// Parents' association cash book on a real database: entries and expenses get their own APE- numbers, the balance
// ignores cancelled lines, a cancellation needs a reason and is audited, nothing touches the school's money, and the
// Excel export opens.
process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { ApeService } = require('../dist/src/ape/ape.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new ApeService(db);
  const tag = 'qa-ape-' + randomUUID().slice(0, 8);
  const board = { userId: tag, username: 'bureau-' + tag, firstName: 'Bureau', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'] };
  let createdYear = null;
  try {
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = createdYear = await db.academicYear.create({ data: { name: 'QA ' + tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31'), isCurrent: true } }); }
    const day = new Date(Math.min(Date.now(), year.endDate.getTime())).toISOString().slice(0, 10);
    const before = await service.summary();
    const school = { payments: await db.payment.count(), cashbook: await db.cashbookEntry.count(), invoices: await db.invoice.count() };

    const transfer = await service.createEntry({ direction: 'IN', label: 'Reversement de la ligne APE des factures', amount: 150000, date: day, paymentMethod: 'BANK' }, board);
    assert.match(transfer.number, /^APE-ENT-\d{4}-[0-9A-F]{6}$/);
    const spend = await service.createEntry({ direction: 'OUT', label: 'Achat de savon', amount: 40000, date: day, paymentMethod: 'CASH', note: 'Facture boutique' }, board);
    assert.match(spend.number, /^APE-DEP-\d{4}-[0-9A-F]{6}$/);
    await assert.rejects(service.createEntry({ direction: 'X', label: 'x', amount: 1, date: day }, board), /entrée ou d’une dépense/);
    await assert.rejects(service.createEntry({ direction: 'IN', label: 'x', amount: 1.5, date: day }, board), /Montant invalide/);
    await assert.rejects(service.createEntry({ direction: 'IN', label: '', amount: 10, date: day }, board), /libellé est obligatoire/);
    await assert.rejects(service.createEntry({ direction: 'IN', label: 'x', amount: 10, date: '2099-01-01' }, board), /futur/);
    await assert.rejects(service.createEntry({ direction: 'IN', label: 'x', amount: 10, date: '2026-02-30' }, board), /Date invalide/);
    await assert.rejects(service.createEntry({ direction: 'IN', label: 'x', amount: 10, date: day, paymentMethod: 'BITCOIN' }, board), /Mode de paiement/);

    let summary = await service.summary();
    assert.equal(summary.totals.income - before.totals.income, 150000);
    assert.equal(summary.totals.balance - before.totals.balance, 110000);

    await assert.rejects(service.cancelEntry(spend.id, 'non', board), /précis/);
    const cancelled = await service.cancelEntry(spend.id, 'Achat saisi deux fois', board);
    assert.equal(cancelled.cancellationReason, 'Achat saisi deux fois'); assert.equal(cancelled.cancelledByName.length > 0, true);
    await assert.rejects(service.cancelEntry(spend.id, 'Achat saisi deux fois', board), /déjà annulée/);
    await assert.rejects(service.cancelEntry(randomUUID(), 'Opération inconnue', board), /introuvable/);
    summary = await service.summary();
    assert.equal(summary.totals.balance - before.totals.balance, 150000, 'a cancelled expense no longer counts');
    assert.ok(summary.entries.some(entry => entry.id === spend.id && entry.cancelledAt), 'a cancelled line stays visible');
    const audit = await db.businessAudit.findFirst({ where: { action: 'APE_ENTRY_CANCELLED', entityId: spend.id } });
    assert.equal(audit.reason, 'Achat saisi deux fois'); assert.equal(audit.actorRole, 'ASSOCIATION_PARENTS');
    assert.equal(await db.businessAudit.count({ where: { action: 'APE_ENTRY_RECORDED', actorId: tag } }), 2);

    assert.deepEqual({ payments: await db.payment.count(), cashbook: await db.cashbookEntry.count(), invoices: await db.invoice.count() }, school, 'the school’s money is untouched');

    const book = new ExcelJS.Workbook(); await book.xlsx.load(await service.workbook());
    const sheet = book.getWorksheet('Caisse APE'); assert.ok(sheet);
    const cells = []; sheet.eachRow(row => row.eachCell(cell => cells.push(String(cell.value ?? ''))));
    assert.ok(cells.includes(transfer.number)); assert.ok(!cells.includes(spend.number), 'cancelled lines are not in the export');
    console.log('PASS ape: separate cash book, APE- numbers, validation, cancellation with reason and audit, school money untouched, Excel export');
  } finally {
    await db.businessAudit.deleteMany({ where: { actorId: tag } });
    await db.apeEntry.deleteMany({ where: { actorId: tag } });
    if (createdYear) await db.academicYear.delete({ where: { id: createdYear.id } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });
