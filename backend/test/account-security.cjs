const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppLockService, MAX_PIN_FAILURES } = require('../dist/src/auth/app-lock.service');
const { AuthService } = require('../dist/src/auth/auth.service');
const { StudentsService } = require('../dist/src/students/students.service');
const { ClassesService } = require('../dist/src/classes/classes.service');
const { EXPORT_MODELS } = require('../dist/src/data-transfer/data-transfer.service');

(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname.includes('_test'), 'Dedicated local/CI test database required');
  const db = new PrismaClient(), tag = 'acct-' + crypto.randomUUID().slice(0, 8);
  const ids = { users: [], students: [], parents: [], classes: [] };
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31'), isCurrent: true } });
    const user = async (name, role, roles, phone) => {
      const row = await db.user.create({ data: { keycloakId: `${tag}-${name}`, username: `${tag}-${name}`, email: `${tag}-${name}@ecole.test`, firstName: name, lastName: tag, role, roles, phone } });
      ids.users.push(row.id); return row;
    };
    const teacher = await user('prof', 'ENSEIGNANT', ['ENSEIGNANT', 'PARENT'], '77 410 20 30');
    const accountant = await user('compta', 'COMPTABLE', ['COMPTABLE', 'ENSEIGNANT'], null);
    await user('parentonly', 'PARENT', ['PARENT'], '76 410 20 30');
    await user('dup-a', 'ENSEIGNANT', ['ENSEIGNANT'], '78 410 20 30');
    await user('dup-b', 'DIRECTEUR', ['DIRECTEUR'], '+221784102030');

    // Phone sign-in: unique staff number only; a shared number or a parent's number is never resolved.
    const auth = new AuthService({ get: () => undefined }, db);
    assert.equal(await auth.resolveLogin('+221 77 410 20 30'), teacher.username);
    assert.equal(await auth.resolveLogin('78 410 20 30'), '78 410 20 30');
    assert.equal(await auth.resolveLogin('76 410 20 30'), '76 410 20 30');

    // Unlock code: hash only, wrong codes counted, locked until the next password sign-in.
    const lock = new AppLockService(db);
    const actor = { userId: teacher.keycloakId, username: teacher.username, firstName: 'prof', lastName: tag, roles: ['ENSEIGNANT', 'PARENT'] };
    assert.deepEqual(await lock.status(actor), { hasPin: false, needsPhone: false });
    await lock.setPin(actor, { pin: '2580' });
    const stored = await db.accountPin.findUnique({ where: { keycloakId: teacher.keycloakId } });
    assert.ok(stored.hash.startsWith('scrypt$') && !stored.hash.includes('2580'));
    assert.deepEqual(await lock.verifyPin(actor, '2580'), { unlocked: true });
    await Promise.allSettled(Array.from({ length: MAX_PIN_FAILURES + 3 }, () => lock.verifyPin(actor, '0000')));
    await assert.rejects(lock.verifyPin(actor, '2580'), error => error.response?.code === 'PIN_LOCKED');
    await lock.passwordSignIn(teacher.keycloakId);
    assert.deepEqual(await lock.verifyPin(actor, '2580'), { unlocked: true });
    await assert.rejects(lock.savePhone({ ...actor, userId: accountant.keycloakId, username: accountant.username }, '77 410 20 30'), /déjà utilisé/);
    assert.equal((await lock.status({ ...actor, userId: accountant.keycloakId })).needsPhone, true);
    const audits = await db.businessAudit.findMany({ where: { actorId: teacher.keycloakId }, select: { action: true } });
    assert.deepEqual(audits.map(row => row.action).sort(), ['ACCOUNT_PIN_LOCKED', 'ACCOUNT_PIN_SET']);

    // Families hidden from teachers; a teacher who is a parent sees their own child with its family.
    const classroom = await db.classroom.create({ data: { name: `${tag} CE1`, level: 'CE1', academicYearId: year.id, teacherId: teacher.id } }); ids.classes.push(classroom.id);
    const other = await db.classroom.create({ data: { name: `${tag} CM1`, level: 'CM1', academicYearId: year.id } }); ids.classes.push(other.id);
    const pupil = async (name, classroomId, parentEmail) => {
      const parent = await db.parent.create({ data: { firstName: 'Parent', lastName: name, phone: '77 000 00 00', email: parentEmail } }); ids.parents.push(parent.id);
      const row = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id } });
      ids.students.push(row.id);
      await db.enrollment.create({ data: { studentId: row.id, classroomId, academicYearId: year.id } });
      return row;
    };
    const taught = await pupil('taught', classroom.id, `${tag}-family@ecole.test`);
    const ownChild = await pupil('own', other.id, teacher.email);
    const outside = await pupil('outside', other.id, `${tag}-other@ecole.test`);
    const students = new StudentsService(db, {});
    const teacherView = await students.findAll({ search: tag }, { ...actor, email: teacher.email, emailVerified: true });
    assert.deepEqual(teacherView.map(row => row.id).sort(), [taught.id, ownChild.id].sort());
    assert.equal(teacherView.find(row => row.id === taught.id).parent, null);
    assert.equal(teacherView.find(row => row.id === ownChild.id).parent.email, teacher.email);
    const detail = await students.findOne(taught.id, { ...actor, email: teacher.email, emailVerified: true });
    assert.equal(detail.parent, null);
    assert.equal(detail.parentId, null);
    await assert.rejects(students.findOne(outside.id, { ...actor, email: teacher.email, emailVerified: true }), /non trouvé/);
    const classes = new ClassesService(db, { findAll: async () => [] });
    const classView = await classes.findOne(classroom.id, { roles: ['ENSEIGNANT'], email: teacher.email });
    assert.ok(classView.enrollments.every(row => !row.student.parent));
    // An accountant who also teaches keeps the accountant's view of every pupil and family.
    const accountantView = await students.findAll({ search: tag }, { roles: ['COMPTABLE', 'ENSEIGNANT'], email: accountant.email, emailVerified: true });
    assert.equal(accountantView.length, 3);
    assert.ok(accountantView.every(row => row.parent && row.parent.phone));

    // Unlock codes are never exported.
    assert.ok(!EXPORT_MODELS.includes('AccountPin') && !EXPORT_MODELS.includes('User'));
    console.log('PASS accounts: staff phone sign-in (unique numbers only), unlock code hash/lock/password reset, audits, families hidden from teachers, multi-role union, codes never exported');
  } finally {
    await db.enrollment.deleteMany({ where: { studentId: { in: ids.students } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.businessAudit.deleteMany({ where: { actorId: { startsWith: tag } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.academicYear.deleteMany({ where: { name: tag } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
