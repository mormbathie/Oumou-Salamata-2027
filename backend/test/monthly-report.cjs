// Monthly report and salaries on a real database: a full-day tuition is split between the tuition pot and the
// journée continue (tuition paid first), a late payment is flagged, a June down payment is kept apart and counts
// in June, salaries are charged to their pot and write their cash book line (protected in the cash book), cash
// book expenses go to the pot chosen, monthly transport is billed, the class grid matches, a closed month shows
// later changes, and the Excel book opens.
process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { FinancesService } = require('../dist/src/finances/finances.service');
const { TuitionBillingService } = require('../dist/src/finances/tuition-billing.service');
const { CashbookService } = require('../dist/src/cashbook/cashbook.service');
const { MonthlyReportService } = require('../dist/src/monthly-report/monthly-report.service');
const { SalariesService } = require('../dist/src/monthly-report/salaries.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const tag = 'QA-BM-' + randomUUID().slice(0, 8);
  const finances = new FinancesService(db), billing = new TuitionBillingService(db), cashbook = new CashbookService(db);
  const reports = new MonthlyReportService(db, finances, billing), salaries = new SalariesService(db);
  const director = { userId: 'kc-' + tag, username: tag, firstName: 'Directeur', lastName: tag, roles: ['DIRECTEUR'] };
  const admin = { ...director, userId: 'kc-admin-' + tag, roles: ['ADMIN'] };
  const ids = [], employees = [];
  let room, parent, closedHere = false;
  const month = new Date().toISOString().slice(0, 7), today = new Date().toISOString().slice(0, 10);
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    assert.ok(year, 'run test/setup-ci.cjs first');
    assert.ok(year.startDate <= new Date() && year.endDate >= new Date(), 'the current school year must contain today');
    const june = `${year.endDate.getUTCFullYear()}-06`;
    room = await db.classroom.create({ data: { name: 'CP ' + tag, level: 'CP', program: 'ELEMENTARY', monthlyTuition: 12500, registrationFee: 50000, academicYearId: year.id } });
    parent = await db.parent.create({ data: { firstName: 'Awa', lastName: tag, phone: '771234567' } });
    const pupil = async (n, data = {}) => {
      const student = await db.student.create({ data: { matricule: tag + n, firstName: 'Enfant' + n, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id, ...data } });
      ids.push(student.id);
      await db.enrollment.create({ data: { studentId: student.id, classroomId: room.id, academicYearId: year.id, enrollmentDate: year.startDate } });
      return student;
    };
    const fullDay = await pupil(1, { fullDay: true }), ordinary = await pupil(2, { transportZone: 2 });
    const tuition = (student, amount, billingMonth) => db.invoice.create({ data: { invoiceNumber: 'FAC-' + randomUUID(), studentId: student.id, academicYearId: year.id, title: 'Scolarité ' + billingMonth, type: 'TUITION', category: 'TUITION', billingMonth, amount, paidAmount: 0, balance: amount, status: 'UNPAID', dueDate: new Date() } });
    const pay = (invoice, amount) => finances.recordPayment({ invoiceId: invoice.id, amount, paymentMethod: 'CASH', paymentDate: today }, director);
    const fund = (report, key) => report.funds.find(item => item.key === key);
    const before = await reports.report(month);

    // Full-day tuition 35 000 F: 20 000 F paid → 12 500 F tuition first, then 7 500 F journée continue.
    const a = await tuition(fullDay, 35000, month), b = await tuition(ordinary, 12500, month);
    await pay(a, 20000); await pay(b, 12500);
    // A late payment for the previous month (when it is still in the school year).
    const previous = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 15)).toISOString().slice(0, 7);
    const withLate = previous >= year.startDate.toISOString().slice(0, 7);
    if (withLate) await pay(await tuition(ordinary, 12500, previous), 12500);

    // June down payment ("AVJ"): the June invoice is issued ahead, the payment kept apart from this month's pots.
    await assert.rejects(reports.recordAdvance({ studentId: fullDay.id, month, amount: 1000, paymentDate: today }, director), /avant le mois/);
    await assert.rejects(reports.recordAdvance({ studentId: fullDay.id, month: june, amount: 999999, paymentDate: today }, director), /dépasse la mensualité/);
    const advance = await reports.recordAdvance({ studentId: fullDay.id, month: june, amount: 5000, paymentDate: today, paymentMethod: 'WAVE' }, director);
    assert.equal(advance.billingMonth, june); assert.equal(advance.paidAmount, 5000);
    await reports.recordAdvance({ studentId: fullDay.id, month: june, amount: 2500, paymentDate: today }, director);
    assert.equal(await db.invoice.count({ where: { studentId: fullDay.id, billingMonth: june, cancelledAt: null } }), 1, 'a second down payment uses the same June invoice');
    assert.equal((await billing.preview({ classroomId: room.id, academicYearId: year.id, month: june })).rows.find(row => row.studentId === fullDay.id).reason, 'ALREADY_INVOICED', 'June is not billed twice on the 1st');
    const advances = await reports.advances(year.id);
    const mine = advances.rows.find(row => row.studentId === fullDay.id);
    assert.equal(mine.advance, 7500); assert.equal(mine.month, june); assert.equal(mine.payments.length, 2);

    // Monthly transport, billed at the zone's price.
    await assert.rejects(finances.createActivityInvoice({ studentId: fullDay.id, category: 'TRANSPORT', month }, director), /zone de transport/);
    await assert.rejects(finances.createActivityInvoice({ studentId: ordinary.id, category: 'EVENING', month }, director), /Cours du soir/);
    const transport = await finances.createActivityInvoice({ studentId: ordinary.id, category: 'TRANSPORT', month }, director);
    assert.equal(transport.type, 'TRANSPORT'); assert.ok(transport.amount > 0);
    assert.equal((await finances.createActivityInvoice({ studentId: ordinary.id, category: 'TRANSPORT', month }, director)).id, transport.id, 'one invoice per pupil and month');
    await pay(transport, transport.amount);

    // Salaries: each person in a pot; a raise is dated; a payment writes its cash book line.
    const hire = async (firstName, job, fundKey, amount) => { const employee = await salaries.createEmployee({ firstName, lastName: tag, job, fundKey, startMonth: month, amount }, director); employees.push(employee.id); return employee; };
    await assert.rejects(salaries.createEmployee({ firstName: 'X', lastName: tag, job: 'Y', fundKey: 'BANQUE', startMonth: month, amount: 1 }, director), /Caisse du bilan inconnue/);
    const teacher = await hire('Mariétou', 'Enseignante CP', 'MENSUALITES', 100000);
    await hire('Fatou', 'Cuisinière', 'JOURNEE_CONTINUE', 50000);
    await hire('Seisei', 'Professeur de karaté', 'KARATE', 20000);
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 15)).toISOString().slice(0, 7);
    await salaries.addRate(teacher.id, { fromMonth: next, amount: 120000, reason: 'Augmentation de salaire' }, director);
    assert.equal((await salaries.payroll(month)).rows.find(row => row.employeeId === teacher.id).due, 100000);
    assert.equal((await salaries.payroll(next)).rows.find(row => row.employeeId === teacher.id).due, 120000);
    const first = await salaries.pay({ employeeId: teacher.id, month, amount: 60000, paidOn: today }, director);
    assert.match(first.number, /^SAL-\d{4}-[0-9A-F]{6}$/);
    const line = await db.cashbookEntry.findUnique({ where: { id: first.cashbookEntryId }, include: { category: true } });
    assert.equal(line.amount, 60000); assert.equal(line.direction, 'OUT'); assert.equal(line.fundKey, 'MENSUALITES'); assert.equal(line.category.name, 'Salaires et primes');
    await assert.rejects(salaries.pay({ employeeId: teacher.id, month, amount: 50000, paidOn: today }, director), /Il reste 40/);
    await assert.rejects(cashbook.updateEntry(line.id, { amount: 1 }, director), /page Salaires/);
    await assert.rejects(cashbook.cancelEntry(line.id, 'Erreur de saisie', director), /page Salaires/);
    const second = await salaries.pay({ employeeId: teacher.id, month, amount: 40000, paidOn: today }, director);
    await salaries.cancelPayment(second.id, 'Payé deux fois par erreur', director);
    assert.ok((await db.cashbookEntry.findUnique({ where: { id: second.cashbookEntryId } })).cancelledAt, 'the cash book line is cancelled with the salary payment');
    assert.equal((await salaries.payroll(month)).rows.find(row => row.employeeId === teacher.id).remaining, 40000);

    // A cash book expense charged to the karate pot.
    const other = (await cashbook.categories()).find(category => category.name === 'Autre dépense');
    await cashbook.createEntry({ categoryId: other.id, amount: 3000, date: today, label: 'Ceintures ' + tag, fundKey: 'KARATE', values: { beneficiaire: 'Boutique' } }, director);

    const after = await reports.report(month);
    const row = after.classes.find(item => item.classroomId === room.id);
    assert.equal(row.tuition, 12500 + 12500 + (withLate ? 12500 : 0));
    assert.equal(row.fullDay, 7500);
    assert.equal(row.late, withLate ? 12500 : 0);
    assert.equal(row.advance, 7500);
    assert.equal(row.total, 32500 + (withLate ? 12500 : 0), 'the down payment is not in this month’s total');
    assert.deepEqual(row.expected, { count: 2, amount: 47500, paidCount: 1, balance: 15000 });
    const delta = (key, field) => fund(after, key)[field] - fund(before, key)[field];
    assert.equal(delta('MENSUALITES', 'families'), 25000 + (withLate ? 12500 : 0));
    assert.equal(delta('JOURNEE_CONTINUE', 'families'), 7500);
    assert.equal(delta('TRANSPORT', 'families'), transport.amount);
    assert.equal(delta('MENSUALITES', 'salaries'), 100000, 'the whole salary due is charged, paid or not');
    assert.equal(delta('MENSUALITES', 'salariesPaid'), 60000);
    assert.equal(delta('MENSUALITES', 'expenses'), 0, 'the salary line of the cash book is not counted twice');
    assert.equal(delta('JOURNEE_CONTINUE', 'salaries'), 50000);
    assert.equal(delta('KARATE', 'salaries'), 20000);
    assert.equal(delta('KARATE', 'expenses'), 3000);
    assert.equal(after.totals.net - before.totals.net, (32500 + (withLate ? 12500 : 0) + transport.amount) - (170000 + 3000));
    assert.equal(after.totals.advance - before.totals.advance, 7500);
    assert.equal(after.cumulative.balance, after.cumulative.carried + after.totals.net);

    // June's report counts the down payments received earlier (when June is later than this month).
    if (june > month) {
      const juneReport = await reports.report(june);
      assert.equal(juneReport.classes.find(item => item.classroomId === room.id).earlier, 7500);
    }

    // The class grid: one line per pupil, the month's cell with its status and its journée continue share.
    const grid = await reports.grid({ academicYearId: year.id, classroomId: room.id });
    const cell = (student, m) => grid.rows.find(item => item.studentId === student.id).cells.find(item => item.month === m);
    assert.equal(cell(fullDay, month).status, 'PARTIAL'); assert.equal(cell(fullDay, month).fullDay, 22500);
    assert.equal(cell(ordinary, month).status, 'PAID');
    assert.equal(cell(fullDay, june).paidAhead, true);
    if (withLate) assert.equal(cell(ordinary, previous).paidLate, true);
    const transportGrid = await reports.grid({ academicYearId: year.id, kind: 'TRANSPORT' });
    assert.ok(transportGrid.rows.some(item => item.studentId === ordinary.id) && !transportGrid.rows.some(item => item.studentId === fullDay.id));

    // Closing: the figures are kept; a later payment shows as a change; only the administrator reopens.
    if (!(await db.monthlyReportClosing.findUnique({ where: { month } }))) {
      await reports.close(month, 'Bilan vérifié', director); closedHere = true;
      assert.equal((await reports.report(month)).closing.changed, false);
      await assert.rejects(reports.close(month, '', director), /déjà clôturé/);
      await pay(a, 1000);
      const changed = await reports.report(month);
      assert.equal(changed.closing.changed, true);
      await assert.rejects(reports.reopen(month, 'Correction', director), /administrateur/);
      await reports.reopen(month, 'Paiement oublié', admin); closedHere = false;
      assert.equal((await reports.report(month)).closing, null);
    }

    // Staff list from the director's file ("LISTE TELEPHONIQUE"): preview, creation, no duplicate on a second send.
    const list = new ExcelJS.Workbook();
    list.addWorksheet('Feuil1').getCell('A1').value = 'rien';
    const phoneSheet = list.addWorksheet('LISTE TELEPHONIQUE');
    phoneSheet.addRow(['NBRS', 'PRENOMS NOMS', 'TELEPHONES']); phoneSheet.addRow([]);
    phoneSheet.addRow([1, `AICHA KA${tag}`, 782299613]);
    phoneSheet.addRow([2, `MOUHAMED NDIAYE${tag} CHAUFFEUR`, '76 878 68 15']);
    phoneSheet.addRow([3, `FAUX NUMERO${tag}`, '12']);
    const file = { buffer: Buffer.from(await list.xlsx.writeBuffer()), originalname: 'liste.xlsx' };
    const staffBefore = await db.employee.count();
    const preview = await salaries.importList(file, { startMonth: month }, director);
    assert.deepEqual(preview.counts, { new: 2, exists: 0, invalid: 1 });
    assert.equal(await db.employee.count(), staffBefore, 'a preview creates nothing');
    const driver = preview.rows.find(item => item.job === 'Chauffeur');
    assert.equal(driver.fundKey, 'TRANSPORT'); assert.equal(driver.phone, '221768786815'); assert.equal(driver.firstName, 'Mouhamed');
    const applied = await salaries.importList(file, { apply: true, startMonth: month }, director);
    assert.equal(applied.created, 2);
    assert.deepEqual((await salaries.importList(file, { apply: true, startMonth: month }, director)).counts, { new: 0, exists: 2, invalid: 1 }, 'sending the list again creates no one twice');
    const imported = (await salaries.employees()).filter(item => item.lastName.toLowerCase().includes(tag.toLowerCase()) && ['Aicha', 'Mouhamed'].includes(item.firstName));
    assert.equal(imported.length, 2); assert.ok(imported.every(item => item.currentSalary === 0 && item.account === null));
    assert.ok(!(await salaries.payroll(month)).rows.some(item => imported.some(person => person.id === item.employeeId)), 'no salary yet, no payroll line');
    await assert.rejects(salaries.importList({ buffer: Buffer.from('a;b\n1;2'), originalname: 'x.csv' }, {}, director), /Aucune ligne/);
    const csv = await salaries.importList({ buffer: Buffer.from(`Prénom;Nom;Téléphone;Fonction;Salaire;Caisse\nFatou;Sall${tag};77 100 20 30;Cuisinière;45 000;Journée continue\n`), originalname: 'p.csv' }, { startMonth: month }, director);
    assert.equal(csv.rows[0].salary, 45000); assert.equal(csv.rows[0].fundKey, 'JOURNEE_CONTINUE'); assert.equal(csv.rows[0].status, 'NEW');

    const book = new ExcelJS.Workbook(); await book.xlsx.load(await reports.workbook(month));
    const cells = []; book.getWorksheet('Bilan').eachRow(item => item.eachCell(c => cells.push(String(c.value ?? ''))));
    assert.ok(cells.includes(room.name)); assert.ok(book.getWorksheet('Salaires'));
    console.log('PASS monthly report: tuition and journée continue split, late and June down payments, salaries by pot with their cash book line, pot of an expense, monthly transport, class grid, closing, Excel');
  } finally {
    if (closedHere) await db.monthlyReportClosing.deleteMany({ where: { month } });
    await db.salaryPayment.deleteMany({ where: { employeeId: { in: employees } } });
    await db.employee.deleteMany({ where: { OR: [{ id: { in: employees } }, { lastName: { contains: tag, mode: 'insensitive' } }] } });
    await db.cashbookEntry.deleteMany({ where: { createdById: director.userId } });
    await db.businessAudit.deleteMany({ where: { actorId: { in: [director.userId, admin.userId] } } });
    await db.student.deleteMany({ where: { id: { in: ids } } });
    if (room) await db.classroom.delete({ where: { id: room.id } });
    if (parent) await db.parent.delete({ where: { id: parent.id } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
