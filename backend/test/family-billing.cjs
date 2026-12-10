// Family payment and whole-year payment on a real database: As-Sakina's own monthly rules, one grouped receipt,
// a preview that must still be true when paying, and no month ever billed twice.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{FinancesService}=require('../dist/src/finances/finances.service');const{TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');const{FamilyBillingService}=require('../dist/src/finances/family-billing.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag='QA-FB-'+randomUUID().slice(0,8),finances=new FinancesService(db),billing=new TuitionBillingService(db),family=new FamilyBillingService(db,finances,billing);
 const actor={userId:'kc-'+tag,username:tag,firstName:'Caisse',lastName:tag,roles:['COMPTABLE']};
 const ids=[];let room,parent;
 try{
  const year=await db.academicYear.findFirst({where:{isCurrent:true}});assert.ok(year,'run test/setup-ci.cjs first');
  room=await db.classroom.create({data:{name:'CE2 '+tag,level:'CE2',program:'PRIMARY',monthlyTuition:15000,registrationFee:50000,academicYearId:year.id}});
  parent=await db.parent.create({data:{firstName:'Awa',lastName:tag,phone:'771234567'}});
  const pupil=async n=>{const s=await db.student.create({data:{matricule:tag+n,firstName:'Enfant'+n,lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2018-01-01'),parentId:parent.id}});ids.push(s.id);await db.enrollment.create({data:{studentId:s.id,classroomId:room.id,academicYearId:year.id,enrollmentDate:year.startDate}});return s;};
  const one=await pupil(1),two=await pupil(2);
  const invoice=(s,amount,title)=>db.invoice.create({data:{invoiceNumber:'FAC-'+randomUUID(),studentId:s.id,academicYearId:year.id,title,type:'OTHER',amount,paidAmount:0,balance:amount,status:'UNPAID',dueDate:new Date()}});

  // Family payment: chosen invoices of both children, one family receipt; a stranger's invoice is refused.
  const a=await invoice(one,5000,'Tenue'),b=await invoice(two,7000,'Cantine');
  const outsider=await db.student.create({data:{matricule:tag+'X',firstName:'Autre',lastName:tag,gender:'MALE',dateOfBirth:new Date('2018-01-01')}});ids.push(outsider.id);
  const c=await invoice(outsider,3000,'Autre');
  await assert.rejects(family.payFamily(parent.id,{paymentMethod:'CASH',invoices:[{id:c.id,balance:3000}]},actor),/n’appartient pas/);
  const statement=await family.family(parent.id);assert.equal(statement.children.length,2);assert.equal(statement.balance,12000);
  const paid=await family.payFamily(parent.id,{paymentMethod:'WAVE',reference:'W1',invoices:[{id:a.id,balance:5000},{id:b.id,balance:7000}]},actor);
  assert.equal(paid.receipt.total,12000);assert.equal(paid.receipt.lines.length,2);assert.match(paid.receipt.reference,/^RG-/);
  assert.equal(await db.payment.count({where:{batchId:paid.batchId}}),2);
  await assert.rejects(family.payFamily(parent.id,{paymentMethod:'CASH',invoices:[{id:a.id,balance:5000}]},actor),/déjà réglée/);

  // Whole year: the months to create are exactly those the monthly billing would create, with its amounts.
  await db.studentDiscount.create({data:{studentId:one.id,academicYearId:year.id,category:'DISCOUNT',tuitionKind:'AMOUNT',tuitionValue:5000,reason:'Test '+tag,actorId:actor.userId,actorName:'QA',actorRole:'ADMIN'}});
  const extra=await invoice(one,2000,'Fournitures');
  const preview=await family.yearPreview(one.id);
  assert.equal(await db.invoice.count({where:{studentId:one.id,type:'TUITION'}}),0,'a preview creates nothing');
  const now=new Date().toISOString().slice(0,7),last=year.endDate.toISOString().slice(0,7);
  for(const line of preview.toCreate){
   const monthly=(await billing.preview({classroomId:room.id,academicYearId:year.id,month:line.month})).rows.find(r=>r.studentId===one.id);
   assert.equal(monthly.reason,'CREATE');assert.equal(line.amount,monthly.amount,'same amount as the monthly billing');assert.equal(line.amount,10000,'discount applied');
   assert.ok(line.month>=now&&line.month<=last);
  }
  // July is included in the registration: never billed by the year payment.
  assert.ok(!preview.toCreate.some(line=>line.month.endsWith('-07')));
  if(last>=now)assert.ok(preview.skipped.some(line=>line.reason==='INCLUDED_IN_REGISTRATION'));
  assert.equal(preview.total,preview.toCreate.reduce((s,l)=>s+l.amount,0)+2000);
  // Anything changing after the preview asks for a new one.
  await assert.rejects(family.payYear(one.id,{paymentMethod:'CASH'},actor),/aperçu/);
  await db.invoice.update({where:{id:extra.id},data:{amount:2500,balance:2500}});
  await assert.rejects(family.payYear(one.id,{paymentMethod:'CASH',approvalToken:preview.approvalToken},actor),/ont changé depuis l’aperçu/);
  const fresh=await family.yearPreview(one.id);
  const year1=await family.payYear(one.id,{paymentMethod:'CASH',approvalToken:fresh.approvalToken},actor);
  assert.equal(year1.total,fresh.total);assert.equal(year1.createdMonths,fresh.toCreate.length);assert.equal(year1.receipt.lines.length,fresh.toCreate.length+1);
  const created=await db.invoice.findMany({where:{studentId:one.id,type:'TUITION'}});
  assert.ok(created.every(i=>i.balance===0&&i.status==='PAID'&&i.discountAmount===5000&&i.dueDate.toISOString().slice(8,10)==='10'));
  assert.equal(await db.invoice.count({where:{studentId:one.id,academicYearId:year.id,cancelledAt:null,balance:{gt:0}}}),0);
  // The monthly billing then finds these months already invoiced: nothing is billed twice.
  for(const line of fresh.toCreate){const row=(await billing.preview({classroomId:room.id,academicYearId:year.id,month:line.month})).rows.find(r=>r.studentId===one.id);assert.equal(row.reason,'ALREADY_INVOICED');}
  const audit=await db.businessAudit.findFirst({where:{action:'TUITION_YEAR_PAID',entityId:one.id}});assert.equal(JSON.parse(audit.details).payments.length,year1.count);
  await assert.rejects(family.payYear(one.id,{paymentMethod:'CASH',approvalToken:(await family.yearPreview(one.id)).approvalToken},actor),/déjà réglée/);
  // A grouped receipt can be printed again.
  assert.equal((await family.batchReceipt(year1.batchId)).total,year1.total);
  console.log('PASS family billing: family receipt, only the family’s invoices, whole year with the monthly rules (discount, July included), preview checked, no double billing');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:actor.userId}});
  await db.studentDiscount.deleteMany({where:{studentId:{in:ids}}});
  await db.student.deleteMany({where:{id:{in:ids}}});
  if(room)await db.classroom.delete({where:{id:room.id}});if(parent)await db.parent.delete({where:{id:parent.id}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
