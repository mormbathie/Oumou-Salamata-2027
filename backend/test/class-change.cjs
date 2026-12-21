// A pupil leaves the Quran boarding for the French-Arabic boarding during the year: from the chosen month, the unpaid
// monthly invoices take the new class's tariff and name, earlier and paid months stay as billed, and the next months are
// billed at the new tariff. A pupil enrolled after a month's automatic run gets that month from the "missing" button.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{StudentsService}=require('../dist/src/students/students.service');const{TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const students=new StudentsService(db,{}),billing=new TuitionBillingService(db);
 const admin={userId:'qa-adm-'+tag,username:'qa-adm',roles:['ADMIN'],firstName:'QA',lastName:'Admin'};
 const accountant={userId:'qa-cpt-'+tag,username:'qa-cpt',roles:['COMPTABLE'],firstName:'QA',lastName:'Comptable'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,pupil;
 // The school year around today, so that "missing up to this month" has past months.
 const now=new Date(),y0=now.getUTCFullYear(),m0=now.getUTCMonth()-3; // the year began three months ago
 const month=(offset)=>new Date(Date.UTC(y0,m0+offset,1)).toISOString().slice(0,7);
 const thisMonth=now.toISOString().slice(0,7);
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-CLS-'+tag,startDate:new Date(Date.UTC(y0,m0,1)),endDate:new Date(Date.UTC(y0,m0+11,28)),isCurrent:true}});
  const quran=await db.classroom.create({data:{name:'Internat Coran '+tag,level:'DAARA',program:'DAARA_BOARDING',monthlyTuition:50000,registrationFee:75000,academicYearId:year.id}});
  const french=await db.classroom.create({data:{name:'Internat Franco Arabe '+tag,level:'DAARA',program:'FRANCO_ARAB_BOARDING',monthlyTuition:75000,registrationFee:100000,academicYearId:year.id}});
  pupil=await db.student.create({data:{matricule:`QA-CLS-${tag}`,firstName:'Yacine',lastName:tag,gender:'MALE',dateOfBirth:new Date('2014-01-01')}});
  await db.enrollment.create({data:{studentId:pupil.id,classroomId:quran.id,academicYearId:year.id,enrollmentDate:new Date(`${month(0)}-05T00:00:00Z`)}});

  // Missing months: October to this month, none billed yet; future months are never offered.
  let missing=await billing.missingTuition(pupil.id);
  const expected=[];for(let m=month(0);m<=thisMonth;m=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),1)).toISOString().slice(0,7))expected.push(m);
  assert.deepEqual(missing.create.map(r=>r.month),expected);
  assert.ok(missing.create.every(r=>r.amount===50000));
  await assert.rejects(billing.generateMissingTuition(pupil.id,{months:[month(0)]},accountant),/administrateur/);
  const later=new Date(Date.UTC(Number(thisMonth.slice(0,4)),Number(thisMonth.slice(5,7)),1)).toISOString().slice(0,7);
  await assert.rejects(billing.generateMissingTuition(pupil.id,{months:[later]},admin),/ne peut pas être généré/);
  const first3=[month(0),month(1),month(2)];
  const made=await billing.generateMissingTuition(pupil.id,{months:first3},admin);
  assert.equal(made.createdCount,first3.length);
  await assert.rejects(billing.generateMissingTuition(pupil.id,{months:[month(0)]},admin),/ne peut pas être généré/,'never billed twice');
  missing=await billing.missingTuition(pupil.id);
  assert.ok(!missing.create.some(r=>first3.includes(r.month)));

  // October paid in full, November partly paid.
  const inv=async m=>db.invoice.findFirst({where:{studentId:pupil.id,billingMonth:m,cancelledAt:null}});
  const oct=await inv(month(0));await db.invoice.update({where:{id:oct.id},data:{paidAmount:50000,balance:0,status:'PAID'}});
  const nov=await inv(month(1));await db.invoice.update({where:{id:nov.id},data:{paidAmount:20000,balance:30000,status:'PARTIAL'}});

  // Preview from October: nothing written, October kept (paid), the others at 75 000.
  const preview=await students.changeClass(pupil.id,{classroomId:french.id,fromMonth:month(0),preview:true},admin);
  assert.equal(preview.from.monthlyTuition,50000);assert.equal(preview.to.monthlyTuition,75000);
  assert.equal(preview.lines.find(l=>l.month===month(0)).action,'KEEP_PAID');
  assert.equal(preview.lines.find(l=>l.month===month(1)).action,'UPDATE');
  assert.equal((await db.enrollment.findFirst({where:{studentId:pupil.id}})).classroomId,quran.id,'a preview writes nothing');
  assert.equal((await inv(month(1))).amount,50000);
  await assert.rejects(students.changeClass(pupil.id,{classroomId:quran.id,fromMonth:month(0)},admin),/déjà dans cette classe/);

  // Registration paid at the Quran boarding fee (75 000); the French-Arabic one is 100 000.
  const reg=await db.invoice.create({data:{studentId:pupil.id,academicYearId:year.id,type:'REGISTRATION',invoiceNumber:`QA-REG-${tag}`,title:'Inscription - '+quran.name,amount:75000,paidAmount:75000,balance:0,status:'PAID',dueDate:new Date(),includedTuitionMonth:'NONE'}});
  const withReg=await students.changeClass(pupil.id,{classroomId:french.id,fromMonth:month(1),preview:true},admin);
  assert.deepEqual([withReg.registration.delta,withReg.registration.amount,withReg.registration.possible],[25000,100000,true]);
  // Confirmed from November: October untouched, November and later at 75 000 with the new class name.
  const done=await students.changeClass(pupil.id,{classroomId:french.id,fromMonth:month(1),adjustRegistration:true},admin);
  {const r=await db.invoice.findUnique({where:{id:reg.id}});assert.deepEqual([r.amount,r.paidAmount,r.balance,r.status],[100000,75000,25000,'PARTIAL']);assert.match(r.title,/Franco Arabe/);}
  assert.equal((await db.enrollment.findFirst({where:{studentId:pupil.id}})).classroomId,french.id);
  const octAfter=await inv(month(0));assert.equal(octAfter.amount,50000);assert.match(octAfter.title,/Internat Coran/);
  {const n=await inv(month(1));assert.equal(n.amount,75000);assert.equal(n.balance,55000);assert.equal(n.status,'PARTIAL');assert.match(n.title,/Internat Franco Arabe/);}
  assert.equal(done.updateCount,first3.length-1);
  assert.equal(await db.businessAudit.count({where:{action:'STUDENT_CLASS_CHANGED',entityId:pupil.id}}),1);

  // The next months are billed at the new tariff.
  const next=await billing.missingTuition(pupil.id,month(6));
  assert.ok(next.create.length>0);assert.ok(next.create.every(r=>r.amount===75000));
  // A pupil typed in later than they came: the corrected start date opens the earlier months, with a reason.
  const late=await db.student.create({data:{matricule:`QA-LATE-${tag}`,firstName:'Kalidou',lastName:tag,gender:'MALE',dateOfBirth:new Date('2014-01-01')}});
  try{
   await db.enrollment.create({data:{studentId:late.id,classroomId:quran.id,academicYearId:year.id,enrollmentDate:new Date(`${thisMonth}-01T00:00:00Z`)}});
   assert.deepEqual((await billing.missingTuition(late.id)).create.map(r=>r.month),[thisMonth]);
   await assert.rejects(students.setEnrollmentDate(late.id,{date:`${month(1)}-03`,reason:''},admin),/motif/);
   await assert.rejects(students.setEnrollmentDate(late.id,{date:'2099-01-01',reason:'erreur de saisie'},admin),/année scolaire|futur/);
   await students.setEnrollmentDate(late.id,{date:`${month(1)}-03`,reason:'présent depuis ce mois'},admin);
   assert.deepEqual((await billing.missingTuition(late.id)).create.map(r=>r.month).slice(0,2),[month(1),month(2)]);
   assert.equal(await db.businessAudit.count({where:{action:'STUDENT_ENROLLMENT_DATE_CHANGED',entityId:late.id}}),1);
  }finally{await db.student.delete({where:{id:late.id}});}
  // Several pupils typed in late, fixed together: the preview keeps nothing, the confirmation bills the months since.
  const lates=[];
  try{
   for(const n of [1,2]){const st=await db.student.create({data:{matricule:`QA-BATCH${n}-${tag}`,firstName:'Late'+n,lastName:tag,gender:'MALE',dateOfBirth:new Date('2014-01-01')}});lates.push(st);
    await db.enrollment.create({data:{studentId:st.id,classroomId:quran.id,academicYearId:year.id,enrollmentDate:new Date(`${thisMonth}-01T12:00:00Z`)}});}
   assert.ok((await students.lateRegistrations()).rows.some(r=>r.studentId===lates[0].id));
   const items=lates.map(st=>({studentId:st.id,date:`${month(1)}-01`}));
   await assert.rejects(students.fixLateRegistrations({items,reason:'présents avant',preview:true},accountant),/administrateur/);
   const pv=await students.fixLateRegistrations({items,reason:'présents avant',preview:true},admin);
   assert.equal(pv.rows.length,2);assert.deepEqual(pv.rows[0].months.map(m=>m.month).slice(0,2),[month(1),month(2)]);
   assert.equal(await db.invoice.count({where:{studentId:{in:lates.map(x=>x.id)}}}),0,'a preview keeps nothing');
   assert.equal((await db.enrollment.findFirst({where:{studentId:lates[0].id}})).enrollmentDate.toISOString().slice(0,7),thisMonth);
   const fixed=await students.fixLateRegistrations({items,reason:'présents avant'},admin);
   assert.equal(fixed.createdCount,pv.createdCount);
   assert.deepEqual((await db.invoice.findMany({where:{studentId:lates[0].id,type:'TUITION'},orderBy:{billingMonth:'asc'}})).map(i=>i.billingMonth),pv.rows.find(r=>r.id===lates[0].id).months.map(m=>m.month));
   await assert.rejects(students.fixLateRegistrations({items,reason:'présents avant'},admin),/avant celle enregistrée/,'not twice');
   // At registration: "present since" bills the months since at once.
   const created=await students.create({firstName:'Nouveau',lastName:tag,gender:'MALE',dateOfBirth:'2014-01-01',classroomId:quran.id,generateInvoice:false,presentSince:`${month(2)}-05`},admin);
   lates.push({id:created.id});
   assert.deepEqual((await db.invoice.findMany({where:{studentId:created.id,type:'TUITION'},orderBy:{billingMonth:'asc'}})).map(i=>i.billingMonth)[0],month(2));
  }finally{for(const st of lates)await db.student.delete({where:{id:st.id}}).catch(()=>{});}
  // An option that changes the tariff (full day): unpaid months follow it with the discount kept, paid months stay.
  {const room=await db.classroom.create({data:{name:'MS '+tag,level:'MS',program:'PRESCHOOL',monthlyTuition:15000,registrationFee:50000,academicYearId:year.id}});
   const kid=await db.student.create({data:{matricule:`QA-FD-${tag}`,firstName:'Mouhammad',lastName:tag,gender:'MALE',dateOfBirth:new Date('2022-01-01')}});
   try{
    await db.enrollment.create({data:{studentId:kid.id,classroomId:room.id,academicYearId:year.id,enrollmentDate:new Date(`${month(0)}-02T00:00:00Z`)}});
    await db.studentDiscount.create({data:{studentId:kid.id,academicYearId:year.id,category:'SOCIAL',tuitionKind:'AMOUNT',tuitionValue:10000,startMonth:month(1),reason:'cas social',actorId:'qa',actorName:'QA',actorRole:'ADMIN'}});
    await billing.generateMissingTuition(kid.id,{months:[month(0),month(1),month(2)]},admin);
    const first=await db.invoice.findFirst({where:{studentId:kid.id,billingMonth:month(0)}});await db.invoice.update({where:{id:first.id},data:{paidAmount:first.amount,balance:0,status:'PAID'}});
    const before=await db.invoice.findFirst({where:{studentId:kid.id,billingMonth:month(1)}});
    await students.update(kid.id,{fullDay:true},admin);
    const after=async m=>db.invoice.findFirst({where:{studentId:kid.id,billingMonth:m}});
    assert.equal((await after(month(0))).amount,first.amount,'paid month kept');
    const nov=await after(month(1));assert.equal(nov.amount,before.amount+20000);assert.equal(nov.discountAmount,10000);assert.equal(nov.title,before.title,'title kept');
    assert.equal((await after(month(2))).amount,nov.amount);
   }finally{await db.student.delete({where:{id:kid.id}});}
  }
  console.log('PASS: class change — unpaid monthly fees from the chosen month follow the new class, paid and earlier months kept; missing months generated once, never ahead');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  if(pupil)await db.student.delete({where:{id:pupil.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:admin.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1);});
