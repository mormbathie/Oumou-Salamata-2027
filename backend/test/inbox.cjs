// Bell notifications on a real database: who receives what, parents by their e-mail, no duplicates, muted categories.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{InboxService}=require('../dist/src/inbox/inbox.service');const{AttendanceService}=require('../dist/src/attendance/attendance.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),inbox=new InboxService(db),attendance=new AttendanceService(db);
 const cursorBefore=await db.appSetting.findUnique({where:{key:'inbox.cursor'}});let year,room,parent,pupil,other,invoice;const users=[];
 const mine=kc=>db.inboxNotification.findMany({where:{userId:kc},orderBy:{createdAt:'asc'}});
 try{
  inbox.onModuleInit();
  const user=async(name,roles,email)=>{const u=await db.user.create({data:{keycloakId:`kc-${name}-${tag}`,email:email||`${name}-${tag}@example.test`,firstName:name,lastName:tag,role:roles[0],roles}});users.push(u);return u;};
  const admin=await user('admin',['ADMIN']),director=await user('director',['DIRECTEUR']),cashier=await user('cashier',['COMPTABLE']),teacher=await user('teacher',['ENSEIGNANT']);
  const familyAccount=await user('mother',['PARENT'],`Famille-${tag}@Example.test`);
  // Same e-mail as nobody's family: never told about the pupil.
  const stranger=await user('stranger',['PARENT']);
  year=await db.academicYear.create({data:{name:'QA-IN-'+tag,startDate:new Date('2050-09-01'),endDate:new Date('2051-07-31'),isCurrent:false}});
  room=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id,teacherId:teacher.id}});
  parent=await db.parent.create({data:{firstName:'Awa',lastName:tag,phone:'770000000',email:`famille-${tag}@example.test`}});
  pupil=await db.student.create({data:{matricule:'QA-IN-'+tag,firstName:'Bineta',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2043-01-01'),parentId:parent.id}});
  await db.enrollment.create({data:{studentId:pupil.id,classroomId:room.id,academicYearId:year.id}});
  invoice=await db.invoice.create({data:{invoiceNumber:'QA-IN-'+tag,studentId:pupil.id,academicYearId:year.id,title:'Mensualité octobre',type:'TUITION',amount:15000,paidAmount:0,balance:15000,status:'UNPAID',dueDate:new Date('2050-10-05')}});

  // First pass only places the cursor: nothing from the past is announced.
  await db.appSetting.deleteMany({where:{key:'inbox.cursor'}});
  assert.equal(await inbox.scan(),0);

  const payment=await db.payment.create({data:{paymentNumber:'QA-IN-P-'+tag,invoiceId:invoice.id,amount:15000,receivedBy:'Caissier',receivedById:cashier.keycloakId}});
  await db.businessAudit.create({data:{action:'FEE_SETTINGS_UPDATED',entityId:year.id,actorId:director.keycloakId,actorName:'Directeur',actorRole:'DIRECTEUR',reason:'Test',details:'{}'}});
  await inbox.scan();await inbox.scan(); // read twice: never twice the same notification
  const forAdmin=await mine(admin.keycloakId);
  assert.deepEqual(forAdmin.map(n=>n.title).sort(),['Paiement reçu : 15 000 F','Paramètres des tarifs modifiés'].sort());
  assert.equal((await mine(director.keycloakId)).length,1,'the director gets the payment, not his own change');
  assert.equal((await mine(cashier.keycloakId)).length,0,'the cashier is the author of the payment; settings are not for the accountant');
  const family=await mine(familyAccount.keycloakId);
  assert.equal(family.length,1);assert.equal(family[0].link,'/parent-portal','parents get the parent space link, matched by e-mail whatever the case');
  assert.equal((await mine(stranger.keycloakId)).length,0);assert.equal((await mine(teacher.keycloakId)).length,0);

  // Payments of a family batch: one notification for the batch, not one per receipt.
  const p2=await db.payment.create({data:{paymentNumber:'QA-IN-P2-'+tag,invoiceId:invoice.id,amount:5000,receivedById:cashier.keycloakId}});
  const p3=await db.payment.create({data:{paymentNumber:'QA-IN-P3-'+tag,invoiceId:invoice.id,amount:5000,receivedById:cashier.keycloakId}});
  await db.businessAudit.create({data:{action:'PAYMENT_BATCH_SETTLED',entityId:'batch-'+tag,actorId:cashier.keycloakId,actorName:'Caissier',actorRole:'COMPTABLE',details:JSON.stringify({total:10000,payments:[{invoiceId:invoice.id,paymentId:p2.id,paymentNumber:p2.paymentNumber,amount:5000},{invoiceId:invoice.id,paymentId:p3.id,paymentNumber:p3.paymentNumber,amount:5000}]})}});
  await inbox.scan();
  const family2=await mine(familyAccount.keycloakId);assert.equal(family2.length,2);assert.equal(family2[1].title,'Paiement reçu : 10 000 F');

  // Muted category: nothing more in it.
  await inbox.saveSettings({userId:familyAccount.keycloakId,roles:['PARENT']},{muted:['finances']});
  assert.ok(!(await inbox.settings({userId:familyAccount.keycloakId,roles:['PARENT']})).categories.some(c=>c.key==='securite'||c.key==='administration'));
  await db.payment.create({data:{paymentNumber:'QA-IN-P4-'+tag,invoiceId:invoice.id,amount:1000}});await inbox.scan();
  assert.equal((await mine(familyAccount.keycloakId)).length,2);

  // An absence marked in class: the family is told, the direction gets one summary per sheet.
  await attendance.saveClassAttendanceSheet({classroomId:room.id,date:'2050-10-12',records:[{studentId:pupil.id,status:'ABSENT'}]},{userId:teacher.keycloakId,roles:['ADMIN'],email:teacher.email});
  await attendance.saveClassAttendanceSheet({classroomId:room.id,date:'2050-10-12',records:[{studentId:pupil.id,status:'ABSENT'}]},{userId:teacher.keycloakId,roles:['ADMIN'],email:teacher.email});
  await new Promise(r=>setTimeout(r,500));
  const absence=(await mine(familyAccount.keycloakId)).filter(n=>n.category==='presences');
  assert.equal(absence.length,1);assert.match(absence[0].body,/absent\(e\) le 12\/10\/2050/);
  assert.equal((await mine(admin.keycloakId)).filter(n=>n.category==='presences').length,1,'saving the same sheet again does not notify twice');

  // Reading.
  const listed=await inbox.list({userId:admin.keycloakId},{});assert.ok(listed.unread>=3);assert.ok(!('sourceKey' in listed.items[0]));
  assert.equal((await inbox.markRead({userId:admin.keycloakId},{all:true})).unread,0);
  await assert.rejects(inbox.markRead({userId:admin.keycloakId},{}),/Aucune notification/);
  console.log('PASS inbox: payments/settings/absences to the right accounts, parents matched by e-mail, batch announced once, no duplicates on re-read, muted categories, read state');
 }finally{
  inbox.onModuleDestroy();
  const kcs=users.map(u=>u.keycloakId);
  await db.inboxNotification.deleteMany({where:{userId:{in:kcs}}});await db.inboxPreference.deleteMany({where:{userId:{in:kcs}}});
  await db.businessAudit.deleteMany({where:{actorId:{in:kcs}}});
  if(year)await db.academicYear.delete({where:{id:year.id}});
  if(pupil)await db.student.delete({where:{id:pupil.id}});if(parent)await db.parent.delete({where:{id:parent.id}});
  await db.user.deleteMany({where:{id:{in:users.map(u=>u.id)}}});
  await db.appSetting.deleteMany({where:{key:'inbox.cursor'}});if(cursorBefore)await db.appSetting.create({data:cursorBefore});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
