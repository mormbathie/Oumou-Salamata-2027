// Requests on a real database: who may be asked, who answers, who is told, and that nothing else changes.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{InboxService}=require('../dist/src/inbox/inbox.service');const{RequestsService}=require('../dist/src/requests/requests.service');const{StaffAttendanceService}=require('../dist/src/staff-attendance/staff-attendance.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),inbox=new InboxService(db),requests=new RequestsService(db,new StaffAttendanceService(db));const users=[];
 const told=async(kc,text)=>{for(let i=0;i<40;i++){const rows=await db.inboxNotification.findMany({where:{userId:kc}});if(rows.some(row=>row.title.includes(text)))return true;await new Promise(r=>setTimeout(r,25));}return false;};
 try{
  inbox.onModuleInit();
  const user=async(name,roles)=>{const u=await db.user.create({data:{keycloakId:`kc-${name}-${tag}`,email:`${name}-${tag}@example.test`,username:`${name}-${tag}`,firstName:name,lastName:tag,role:roles[0],roles}});users.push(u);return{userId:u.keycloakId,username:u.username,firstName:name,lastName:tag,roles};};
  const admin=await user('admin',['ADMIN']),director=await user('director',['DIRECTEUR']),cashier=await user('cashier',['COMPTABLE']),teacher=await user('teacher',['ENSEIGNANT']),mother=await user('mother',['PARENT']),controller=await user('controller',['CONTROLEUR_PRESENCE']);
  const moneyBefore=JSON.stringify(await Promise.all([db.invoice.count(),db.payment.count(),db.studentDiscount.count(),db.schoolFeeSettings.findMany()]));

  // Teachers and attendance controllers never see a parent's account; parents only reach the administration and the accountant.
  const ids=async actor=>(await requests.recipients(actor)).accounts.map(a=>a.id);
  assert.ok(!(await ids(teacher)).includes(mother.userId));assert.ok(!(await ids(controller)).includes(mother.userId));
  assert.ok((await ids(cashier)).includes(mother.userId));
  const parentReach=await ids(mother);assert.ok(parentReach.includes(cashier.userId)&&parentReach.includes(director.userId));assert.ok(!parentReach.includes(teacher.userId));
  await assert.rejects(requests.create(teacher,{kind:'OTHER',title:'Bonjour',recipientId:mother.userId}),/non autorisé/);
  await assert.rejects(requests.create(mother,{kind:'OTHER',title:'Bonjour',recipientId:teacher.userId}),/non autorisé/);
  await assert.rejects(requests.create(teacher,{kind:'NOPE',title:'Bonjour'}),/Type de demande/);
  await assert.rejects(requests.create(teacher,{kind:'EXPENSE',title:'Craies',amount:'-5'}),/Montant invalide/);

  // To the direction: the director answers, never the author; a refusal needs a reason; answered once only.
  await assert.rejects(requests.create(teacher,{kind:'LEAVE',title:'Absence vendredi'}),/dates/);
  // Monday 7 and Tuesday 8 January 2030: working days of the school calendar.
  const leave=await requests.create(teacher,{kind:'LEAVE',title:'Absence vendredi',message:'Rendez-vous médical',leaveType:'PERSONNELLE',leaveStart:'2030-01-07',leaveEnd:'2030-01-08'});
  assert.match(leave.requestNumber,/^DEM-\d{4}-[0-9A-F]{6}$/);
  assert.ok(await told(director.userId,'Absence vendredi'));assert.ok(await told(admin.userId,'Absence vendredi'));
  assert.equal((await requests.list(cashier)).items.some(i=>i.id===leave.id),false,'the accountant does not see a request to the direction');
  await assert.rejects(requests.decide(cashier,leave.id,{decision:'APPROVED'}),/direction/);
  await assert.rejects(requests.decide(director,leave.id,{decision:'REJECTED'}),/motif/);
  const accepted=await requests.decide(director,leave.id,{decision:'APPROVED',note:'Accordé'});
  // The accepted leave excuses the teacher's working days of the period in the staff attendance.
  const teacherRow=users.find(u=>u.keycloakId===teacher.userId);
  const excused=await db.staffAttendance.findMany({where:{teacherId:teacherRow.id,date:{gte:new Date('2030-01-07'),lte:new Date('2030-01-08')}}});
  const settings=await db.schoolCalendarSettings.findUnique({where:{id:1}});const rest=(settings?.restDays??'0,6').split(',').filter(Boolean).map(Number);
  const expectedDays=['2030-01-07','2030-01-08'].filter(d=>!rest.includes(new Date(d).getUTCDay()));
  assert.deepEqual(accepted.excusedDays,expectedDays);assert.equal(excused.length,expectedDays.length);assert.ok(excused.every(r=>r.status==='EXCUSED'&&r.reason.includes(leave.requestNumber)));
  assert.ok(await told(teacher.userId,'Demande acceptée'));
  await assert.rejects(requests.decide(admin,leave.id,{decision:'REJECTED',note:'Non'}),/déjà été traitée/);

  // The director's own request goes to the administrator.
  const own=await requests.create(director,{kind:'EXPENSE',title:'Cartouches imprimante',amount:'25 000'});
  assert.equal(own.amount,25000);
  await assert.rejects(requests.decide(director,own.id,{decision:'APPROVED'}),/administrateur/);
  await requests.decide(admin,own.id,{decision:'REJECTED',note:'Budget épuisé'});

  // To one account: only that account answers and is told; the author alone may withdraw while pending.
  const discount=await requests.create(mother,{kind:'DISCOUNT',title:'Remise pour deux enfants',recipientId:cashier.userId});
  assert.ok(await told(cashier.userId,'Remise pour deux enfants'));
  assert.equal(await told(director.userId,'Remise pour deux enfants'),false,'a request to one account is not broadcast');
  await assert.rejects(requests.decide(director,discount.id,{decision:'APPROVED'}),/Seul/);
  await assert.rejects(requests.cancel(cashier,discount.id),/auteur/);
  await requests.cancel(mother,discount.id);
  await assert.rejects(requests.cancel(mother,discount.id),/déjà reçu/);
  const listed=await requests.list(cashier);assert.equal(listed.items.find(i=>i.id===discount.id).status,'CANCELLED');
  assert.equal((await requests.list(admin)).items.filter(i=>[leave.id,own.id,discount.id].includes(i.id)).length,3,'the administrator sees every request');

  // Answering a discount request records a reply only: no invoice, payment, discount or tariff changes.
  assert.equal(JSON.stringify(await Promise.all([db.invoice.count(),db.payment.count(),db.studentDiscount.count(),db.schoolFeeSettings.findMany()])),moneyBefore);
  const audits=await db.businessAudit.findMany({where:{entityId:{in:[leave.id,own.id,discount.id]}}});
  assert.deepEqual(audits.map(a=>a.action).sort(),['LEAVE_EXCUSED','REQUEST_CANCELLED','REQUEST_CREATED','REQUEST_CREATED','REQUEST_CREATED','REQUEST_DECIDED','REQUEST_DECIDED']);
  console.log('PASS requests: reachable recipients, parents kept from teachers, direction and personal answers, notifications, withdrawal, audits, money untouched');
 }finally{
  inbox.onModuleDestroy();
  const kcs=users.map(u=>u.keycloakId);
  await db.inboxNotification.deleteMany({where:{userId:{in:kcs}}});
  await db.businessAudit.deleteMany({where:{actorId:{in:kcs}}});
  await db.staffRequest.deleteMany({where:{authorId:{in:kcs}}});
  await db.user.deleteMany({where:{id:{in:users.map(u=>u.id)}}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
