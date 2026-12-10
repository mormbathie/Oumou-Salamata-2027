// Import of data kept elsewhere, on a real database: As-Sakina's own rules for pupils (matricule, age, parent by phone),
// payments (monthly billing rules, closed cash day refused, never twice), grades and staff (school roles only).
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{FinancesService}=require('../dist/src/finances/finances.service');const{TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');
const{StudentsService}=require('../dist/src/students/students.service');const{ExternalImportService}=require('../dist/src/external-import/external-import.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,6).replace(/\d/g,'x'),T='Qa'+tag;
 // Keycloak is not reachable in tests: the account is created locally the way UsersService does.
 const users={create:async input=>{const id='kc-imp-'+randomUUID();await db.user.create({data:{keycloakId:id,username:input.username,email:input.email,firstName:input.firstName,lastName:input.lastName,role:input.roles[0],roles:input.roles,phone:input.phone||null,mustChangePassword:true}});return{id,username:input.username};}};
 const service=new ExternalImportService(db,new StudentsService(db,{}),new FinancesService(db),users,new TuitionBillingService(db));
 const actor={userId:'kc-imp-'+tag,username:'imp-'+tag,firstName:'Admin',lastName:T,roles:['ADMIN']};
 const year=await db.academicYear.findFirst({where:{isCurrent:true}});assert.ok(year,'run test/setup-ci.cjs first');
 const room=await db.classroom.create({data:{name:'CE2 '+T,level:'CE2',program:'PRIMARY',monthlyTuition:15000,registrationFee:50000,academicYearId:year.id}});
 const today=new Date().toISOString().slice(0,10),start=year.startDate.toISOString().slice(0,10);
 const fr=d=>d.split('-').reverse().join('/');
 let closingDay;
 try{
  // Reading a CSV: the title row is found under a school header; columns are suggested.
  const csv=`Liste ${T};;\nNom;Prénom;Sexe;Né le;Classe;Téléphone parent;Prénom parent;Inscrit le\n${T};Awa;F;05/03/2018;CE2 ${T};77 123 45 67;Fatou;${fr(start)}\n${T};Moussa;M;12/01/2018;CE2 ${T};771234567;Fatou;\n${T};Bébé;F;01/01/2030;CE2 ${T};771234567;Fatou;\n${T};Lamine;M;2018-04-04;Inconnue;;;\n`;
  const read=await service.read({originalname:'eleves.csv',buffer:Buffer.from(csv)});
  assert.equal(read.firstLine,3);assert.equal(read.rows.length,4);
  const map=read.suggestions.students;
  assert.equal(map.lastName,0);assert.equal(map.firstName,1);assert.equal(map.parentPhone,5);assert.equal(map.enrollmentDate,7);
  const rows=read.rows.map(row=>Object.fromEntries(Object.entries(map).filter(([,i])=>i!==undefined&&i!==null&&i>=0).map(([k,i])=>[k,row[i]])));
  const checked=await service.check('students',{rows,firstLine:3});
  assert.deepEqual(checked.counts,{total:4,ok:2,skip:0,error:2});
  assert.match(checked.rows[2].messages.join(' '),/futur/,'a birth date in the future');
  assert.match(checked.rows[3].messages.join(' '),/Classe « Inconnue » inconnue/);
  const auditsBefore=await db.businessAudit.count({where:{action:'EXTERNAL_IMPORT'}});
  const done=await service.run('students',{rows,firstLine:3},actor);
  assert.equal(done.done,2,JSON.stringify(done.results));
  const pupils=await db.student.findMany({where:{lastName:T},include:{enrollments:true,parent:true},orderBy:{firstName:'asc'}});
  assert.equal(pupils.length,2);
  pupils.forEach(p=>assert.match(p.matricule,/^OS-\d{4}-\d{4}$/));
  assert.equal(pupils[0].parentId,pupils[1].parentId,'one parent found by phone');
  const awa=pupils.find(p=>p.firstName==='Awa');assert.equal(awa.enrollments[0].enrollmentDate.toISOString().slice(0,10),start);
  assert.equal(await db.invoice.count({where:{studentId:{in:pupils.map(p=>p.id)}}}),0,'no invoice unless asked');
  assert.equal(await db.businessAudit.count({where:{action:'EXTERNAL_IMPORT'}}),auditsBefore+1);
  // The same file again: pupils already present are skipped.
  assert.equal((await service.check('students',{rows,firstLine:3})).counts.skip,2);

  // Payments: an existing month is paid; a missing month is created with the school's discount; July is in the registration.
  await db.studentDiscount.create({data:{studentId:awa.id,academicYearId:year.id,category:'DISCOUNT',tuitionKind:'AMOUNT',tuitionValue:5000,reason:'Test '+T,actorId:actor.userId,actorName:'QA',actorRole:'ADMIN'}});
  const month=start.slice(0,7),july=year.endDate.toISOString().slice(0,4)+'-07';
  closingDay=new Date(Date.now()-86400000*2).toISOString().slice(0,10);
  if(!await db.cashClosing.findUnique({where:{day:closingDay}}))await db.cashClosing.create({data:{day:closingDay,expectedCash:0,countedCash:0,difference:0,summary:'{}',actorId:actor.userId,actorName:'QA',actorRole:'ADMIN',notes:'QA-IMP '+tag}});else closingDay=null;
  const payDay=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const payments=[
   {matricule:awa.matricule,amount:'6 000',paymentDate:fr(payDay),month,method:'Wave',reference:'W-'+tag},
   {matricule:awa.matricule,amount:'4000',paymentDate:fr(payDay),month,method:'espèces'},
   {matricule:awa.matricule,amount:'1',paymentDate:fr(payDay),month,method:'espèces',reference:'trop'},
   {matricule:awa.matricule,amount:'15000',paymentDate:fr(payDay),month:july,method:'espèces'},
   {matricule:awa.matricule,amount:'1000',paymentDate:fr(today.slice(0,8)+'01'>today?today:today),month:'2099-01',method:'espèces'},
   {studentName:'Inconnu '+T,amount:'1000',paymentDate:fr(payDay),method:'espèces'},
   {matricule:awa.matricule,amount:'1000',paymentDate:'31/12/2030',method:'espèces'},
  ];
  if(closingDay)payments.push({matricule:awa.matricule,amount:'1000',paymentDate:fr(closingDay),kind:'inscription',method:'espèces'});
  const pc=await service.check('payments',{rows:payments,firstLine:2});
  const msg=i=>pc.rows[i].messages.join(' ');
  assert.equal(pc.rows[0].status,'ok',msg(0));assert.equal(pc.rows[1].status,'ok',msg(1));
  assert.match(msg(2),/dépasse la mensualité .* \(0 F\)/,'the month is capped at its discounted amount: 10 000 F');
  if(july>=start)assert.match(msg(3),/inclus dans l’inscription/);
  assert.equal(pc.rows[4].status,'error');
  assert.equal(pc.rows[5].status,'error');assert.match(msg(6),/futur/);
  if(closingDay)assert.match(msg(7),/clôturée : ligne refusée/);
  const paid=await service.run('payments',{rows:payments.slice(0,2),firstLine:2},actor);
  assert.equal(paid.done,2,JSON.stringify(paid.results));
  const tuition=await db.invoice.findMany({where:{studentId:awa.id,type:'TUITION'},include:{payments:true}});
  assert.equal(tuition.length,1,'one month created, never twice');assert.equal(tuition[0].billingMonth,month);
  assert.equal(tuition[0].amount,10000,'discount applied by the monthly billing');assert.equal(tuition[0].balance,0);
  assert.equal(tuition[0].payments.length,2);assert.ok(tuition[0].payments.every(p=>p.paymentDate.toISOString().slice(0,10)===payDay));
  // Re-running the same file pays nothing twice.
  const again=await service.check('payments',{rows:payments.slice(0,2),firstLine:2});
  assert.equal(again.counts.skip,2);

  // Grades: the subject must exist; the same grade twice is skipped.
  const subject=await db.subject.create({data:{name:'Lecture '+T,code:'LEC-'+tag,coefficient:2}});
  const grades=[{matricule:awa.matricule,subject:'lecture '+T.toLowerCase(),score:'14,5',term:'T1',examType:'Devoir',date:fr(payDay)},{matricule:awa.matricule,subject:'Chant',score:'12',term:'1'},{matricule:awa.matricule,subject:'Lecture '+T,score:'25',term:'1'}];
  const gc=await service.check('grades',{rows:grades,firstLine:2});
  assert.deepEqual(gc.counts,{total:3,ok:1,skip:0,error:2});
  assert.equal((await service.run('grades',{rows:grades.slice(0,1),firstLine:2},actor)).done,1);
  const grade=await db.grade.findFirst({where:{studentId:awa.id,subjectId:subject.id}});assert.equal(grade.score,14.5);assert.equal(grade.term,'TRIMESTRE_1');assert.equal(grade.coefficient,2);
  assert.equal((await service.check('grades',{rows:grades.slice(0,1),firstLine:2})).counts.skip,1);

  // Staff: As-Sakina roles only, never an administrator; a teacher becomes the class's main teacher only if it has none.
  const phone='70'+String(Date.now()).slice(-7);
  const staff=[{fullName:'Aminata '+T,role:'Enseignante',phone,classroom:'CE2 '+T},{fullName:'Ali '+T,role:'Administrateur',email:'ali-'+tag+'@ecole.test'},{fullName:'Paul '+T,role:'Jardinier',email:'paul-'+tag+'@ecole.test'}];
  const sc=await service.check('staff',{rows:staff,firstLine:2});
  assert.equal(sc.rows[0].status,'ok',sc.rows[0].messages.join(' '));assert.match(sc.rows[1].messages.join(' '),/administrateur ne se donne pas/);assert.match(sc.rows[2].messages.join(' '),/non reconnue/);
  const hired=await service.run('staff',{rows:staff.slice(0,1),firstLine:2},actor);
  assert.equal(hired.done,1,JSON.stringify(hired.results));assert.equal(hired.extra.length,1);assert.ok(hired.extra[0].password.length>=10);
  const teacher=await db.user.findFirst({where:{lastName:T,firstName:'Aminata'}});
  assert.deepEqual(teacher.roles,['ENSEIGNANT']);assert.match(teacher.email,/@personnel\.invalid$/);
  assert.equal((await db.classroom.findUnique({where:{id:room.id}})).teacherId,teacher.id);
  assert.ok(await db.businessAudit.findFirst({where:{action:'CLASS_TEACHERS_CHANGED',entityId:room.id}}));
  assert.equal((await service.check('staff',{rows:staff.slice(0,1),firstLine:2})).counts.skip,1,'same phone: already there');
  await assert.rejects(service.check('nimporte',{rows:[{}]}),/inconnu/);
  console.log('external-import: OK');
 }finally{
  const ids=(await db.student.findMany({where:{lastName:T},select:{id:true}})).map(s=>s.id);
  const invoices=(await db.invoice.findMany({where:{studentId:{in:ids}},select:{id:true}})).map(i=>i.id);
  await db.payment.deleteMany({where:{invoiceId:{in:invoices}}});await db.invoice.deleteMany({where:{id:{in:invoices}}});
  await db.grade.deleteMany({where:{studentId:{in:ids}}});await db.studentDiscount.deleteMany({where:{studentId:{in:ids}}});
  await db.enrollment.deleteMany({where:{studentId:{in:ids}}});
  const parents=(await db.student.findMany({where:{id:{in:ids}},select:{parentId:true}})).map(s=>s.parentId).filter(Boolean);
  await db.student.deleteMany({where:{id:{in:ids}}});await db.parent.deleteMany({where:{id:{in:parents}}}).catch(()=>{});
  await db.classroom.update({where:{id:room.id},data:{teacherId:null}}).catch(()=>{});
  await db.user.deleteMany({where:{lastName:T}});await db.subject.deleteMany({where:{code:'LEC-'+tag}});
  await db.classroom.delete({where:{id:room.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:actor.userId}});
  if(closingDay)await db.cashClosing.deleteMany({where:{day:closingDay,notes:'QA-IMP '+tag}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1)});
