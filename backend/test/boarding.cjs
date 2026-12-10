// Boarding house on a real database: only pupils ticked "interne" by the direction are boarders, ticking never
// changes an invoice, parents' contacts stay with the administration, rooms are not mixed, the evening roll call
// and leaves behave, and the pocket money ledger never overdraws and corrects a wrong line by a cancellation.
process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { BoardingService } = require('../dist/src/boarding/boarding.service');

const actor = { userId: 'qa-boarding', username: 'qa-surveillant', roles: ['SURVEILLANT_INTERNAT'] };
const director = { userId: 'qa-dir-boarding', username: 'qa-direction', roles: ['DIRECTEUR'] };

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new BoardingService(db);
  const tag = 'QA-INT-' + randomUUID().slice(0, 8);
  const ids = { students: [], classes: [], rooms: [], years: [], invoices: [], parents: [] };
  try {
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31'), isCurrent: true } }); ids.years.push(year.id); }
    const classroom = await db.classroom.create({ data: { name: tag + '-CE1', level: 'CE1', academicYearId: year.id } });
    ids.classes.push(classroom.id);
    const parent = await db.parent.create({ data: { firstName: 'Papa', lastName: tag, phone: '771234567' } });
    ids.parents.push(parent.id);
    const pupil = (firstName, gender, isBoarder) => db.student.create({ data: { matricule: `${tag}-${firstName}`, firstName, lastName: tag, dateOfBirth: new Date('2016-01-01'), gender, isBoarder, parentId: parent.id,
      enrollments: { create: { classroomId: classroom.id, academicYearId: year.id } } } });
    const boy = await pupil('Garcon', 'MALE', true);
    const girl = await pupil('Fille', 'FEMALE', true);
    const external = await pupil('Externe', 'MALE', false);
    ids.students.push(boy.id, girl.id, external.id);

    // Boarders: ticked pupils only; parent contacts for the direction, never for the boarding staff.
    const forStaff = await service.boarders(tag, actor);
    assert.deepEqual(forStaff.map(row => row.id).sort(), [boy.id, girl.id].sort(), 'only pupils ticked "interne" are boarders');
    assert.ok(forStaff.every(row => row.parent === null), 'the boarding staff does not see the parents');
    assert.equal((await service.boarders(tag, director))[0].parent.phone, '771234567');

    // Ticking "interne" never touches an invoice.
    const invoice = await db.invoice.create({ data: { invoiceNumber: 'FAC-' + randomUUID(), studentId: external.id, academicYearId: year.id, title: 'Mensualité', type: 'TUITION', amount: 25000, paidAmount: 0, balance: 25000, status: 'UNPAID', dueDate: new Date() } });
    ids.invoices.push(invoice.id);
    assert.deepEqual(await service.setBoarders({ studentIds: [external.id, boy.id], isBoarder: true }, director), { selectedCount: 2, updatedCount: 1, isBoarder: true });
    const after = await db.invoice.findUnique({ where: { id: invoice.id } });
    assert.equal(after.amount, 25000, 'tariffs never change'); assert.equal(after.balance, 25000);
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'STUDENT_BOARDING_CHANGED', entityId: external.id, actorId: director.userId } }));
    await assert.rejects(service.setBoarders({ studentIds: [boy.id, 'missing'], isBoarder: true }, director), /introuvables/);
    await service.setBoarders({ studentIds: [external.id], isBoarder: false }, director);

    // Rooms and beds.
    await assert.rejects(service.createRoom({ name: tag + '-Mixte', beds: 2 }), /garçons ou de filles/, 'no mixed rooms');
    const room = await service.createRoom({ name: tag + '-Ch1', gender: 'MALE', beds: 2 });
    ids.rooms.push(room.id);
    const [bed1, bed2] = room.beds.sort((a, b) => a.label.localeCompare(b.label));
    await service.assignBed(bed1.id, { studentId: boy.id });
    await assert.rejects(service.assignBed(bed2.id, { studentId: girl.id }), /garçons/);
    await assert.rejects(service.assignBed(bed2.id, { studentId: external.id }), /interne/);
    await service.assignBed(bed2.id, { studentId: boy.id });
    assert.equal((await db.boardingBed.findUnique({ where: { id: bed1.id } })).studentId, null, 'moving a pupil frees the previous bed');
    await assert.rejects(service.deleteRoom(room.id), /Libérez/);

    // Leaves and evening roll call.
    const now = Date.now();
    await service.createLeave({ studentId: girl.id, kind: 'WEEKEND', departedAt: new Date(now - 3600e3).toISOString(), expectedReturnAt: new Date(now + 86400e3).toISOString(), pickupName: 'Mère' }, actor);
    await assert.rejects(service.createLeave({ studentId: girl.id, kind: 'WEEKEND', departedAt: new Date(now).toISOString(), expectedReturnAt: new Date(now + 3600e3).toISOString(), pickupName: 'Mère' }, actor), /déjà en sortie/);
    const sheet = await service.rollCall();
    assert.equal(sheet.rows.find(row => row.id === girl.id).status, 'ON_LEAVE', 'a pupil on leave is pre-filled as away');
    await service.saveRollCall({ records: [{ studentId: boy.id, status: 'PRESENT' }, { studentId: girl.id, status: 'ON_LEAVE' }] }, actor);
    await assert.rejects(service.saveRollCall({ records: [{ studentId: external.id, status: 'PRESENT' }] }, actor), /pas interne/);
    const leave = (await service.leaves({ open: 'true', studentId: girl.id }))[0];
    await service.returnLeave(leave.id, {}, actor);
    await assert.rejects(service.returnLeave(leave.id, {}, actor), /déjà enregistré/);

    // Pocket money: a separate ledger, never overdrawn, corrected by a cancellation with a reason.
    const deposit = await service.recordPocketMoney({ studentId: boy.id, kind: 'DEPOSIT', amount: 5000, label: 'Dépôt du père' }, actor);
    const attempts = await Promise.allSettled([1, 2, 3].map(() => service.recordPocketMoney({ studentId: boy.id, kind: 'WITHDRAWAL', amount: 2000, label: 'Achat' }, actor)));
    assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 2, 'concurrent withdrawals never overdraw the balance');
    assert.equal((await service.pocketMoney(boy.id)).balance, 1000);
    await assert.rejects(service.cancelPocketMoney(deposit.entry.id, { reason: 'Erreur de saisie' }, actor), /négatif/, 'cancelling the deposit would overdraw');
    const withdrawal = attempts.find(r => r.status === 'fulfilled').value.entry;
    await assert.rejects(service.cancelPocketMoney(withdrawal.id, { reason: 'x' }, actor), /précis/);
    assert.deepEqual(await service.cancelPocketMoney(withdrawal.id, { reason: 'Achat saisi deux fois' }, actor), { balance: 3000 });
    await assert.rejects(service.cancelPocketMoney(withdrawal.id, { reason: 'Achat saisi deux fois' }, actor), /déjà annulée/);
    const ledger = await service.pocketMoney(boy.id);
    assert.equal(ledger.entries.length, 3, 'a cancelled line stays visible'); assert.equal(ledger.balance, 3000);
    assert.equal((await db.businessAudit.findFirst({ where: { action: 'POCKET_MONEY_CANCELLED', entityId: withdrawal.id } })).reason, 'Achat saisi deux fois');
    assert.equal(await db.payment.count({ where: { invoice: { studentId: boy.id } } }), 0, 'pocket money is never a school payment');

    // A day pupil loses his bed; health and visits.
    await service.setBoarders({ studentIds: [boy.id], isBoarder: false }, director);
    assert.equal(await db.boardingBed.count({ where: { studentId: boy.id } }), 0, 'a day pupil loses his bed');
    await service.setBoarders({ studentIds: [boy.id], isBoarder: true }, director);
    await service.createHealth({ studentId: boy.id, reason: 'Fièvre', care: 'Paracétamol', parentNotified: true }, actor);
    await service.createVisit({ studentId: boy.id, visitorName: 'Oncle' }, actor);
    const overview = await service.overview();
    assert.ok(overview.boarders >= 2 && overview.pocketMoneyHeld >= 3000);
    console.log('PASS boarding: ticked boarders, no repricing, family privacy, rooms and beds, leaves, roll call, visits, health, pocket money with cancellation');
  } finally {
    await db.businessAudit.deleteMany({ where: { actorId: { in: [actor.userId, director.userId] } } });
    await db.invoice.deleteMany({ where: { id: { in: ids.invoices } } });
    await db.boardingRoom.deleteMany({ where: { id: { in: ids.rooms } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });
