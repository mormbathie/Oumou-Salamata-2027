// Social cases and discounts: registration reduced once, issued monthly invoices kept in line with the active discount, history kept on revocation.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {DiscountsService}=require('../dist/src/finances/discounts.service');
const {TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');
const {FinancesService}=require('../dist/src/finances/finances.service');
(async()=>{
 const url=new URL(process.env.DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.pathname.includes('test'),'Dedicated isolated test DB required');
 const db=new PrismaClient(),tag='discount-'+randomUUID(),admin={userId:tag,username:'QA réductions',roles:['ADMIN']},director={userId:tag,username:'QA directeur',roles:['DIRECTEUR']},accountant={userId:tag,username:'QA comptable',roles:['COMPTABLE']},ids=[];let year;
 const discounts=new DiscountsService(db),billing=new TuitionBillingService(db),finances=new FinancesService(db);
 try{
  year=await db.academicYear.create({data:{name:tag,startDate:new Date('2026-09-01'),endDate:new Date('2027-07-31'),isCurrent:false}});
  const c=await db.classroom.create({data:{name:tag+' TPS',level:'TPS',program:'PRESCHOOL',registrationFee:46000,monthlyTuition:15000,academicYearId:year.id}});
  const pupil=async n=>{const s=await db.student.create({data:{firstName:'QA',lastName:tag+n,matricule:tag+n,dateOfBirth:new Date('2023-01-01'),gender:'MALE'}});ids.push(s.id);await db.enrollment.create({data:{studentId:s.id,classroomId:c.id,academicYearId:year.id,enrollmentDate:new Date('2026-09-01')}});await db.invoice.create({data:{studentId:s.id,academicYearId:year.id,invoiceNumber:randomUUID(),title:'Inscription',type:'REGISTRATION',amount:46000,paidAmount:0,balance:46000,dueDate:new Date('2026-10-01'),includedTuitionMonth:'2027-07'}});return s;};
  const half=await pupil(1),free=await pupil(2),fixed=await pupil(3),paid=await pupil(4),plain=await pupil(5);
  const base={academicYearId:year.id,category:'SOCIAL_CASE',reason:'Famille en difficulté, décision de la direction'};
  await assert.rejects(discounts.create({...base,studentId:half.id,tuitionKind:'PERCENT',tuitionValue:50},accountant),e=>e.status===403);
  await assert.rejects(discounts.create({...base,studentId:half.id,tuitionKind:'PERCENT',tuitionValue:150},admin),e=>e.status===400);
  await assert.rejects(discounts.create({...base,studentId:half.id},admin),e=>e.status===400);
  const d1=await discounts.create({...base,studentId:half.id,registrationKind:'PERCENT',registrationValue:50,tuitionKind:'PERCENT',tuitionValue:50},director);
  const reg=await db.invoice.findFirst({where:{studentId:half.id,type:'REGISTRATION'}});
  assert.deepEqual([reg.grossAmount,reg.discountAmount,reg.amount,reg.balance,reg.discountId],[46000,23000,23000,23000,d1.id]);
  await assert.rejects(discounts.create({...base,studentId:half.id,tuitionKind:'AMOUNT',tuitionValue:1000},admin),e=>e.status===409);
  await discounts.create({...base,studentId:free.id,tuitionKind:'PERCENT',tuitionValue:100,startMonth:'2026-10',endMonth:'2026-12'},admin);
  await discounts.create({...base,category:'SIBLINGS',studentId:fixed.id,tuitionKind:'AMOUNT',tuitionValue:5000},admin);
  // A registration already paid in full cannot be reduced without a refund.
  const paidReg=await db.invoice.findFirst({where:{studentId:paid.id,type:'REGISTRATION'}});await finances.recordPayment({invoiceId:paidReg.id,amount:46000,paymentMethod:'CASH'},admin);
  await assert.rejects(discounts.create({...base,studentId:paid.id,registrationKind:'AMOUNT',registrationValue:6000},admin),e=>e.status===400);
  assert.equal(await db.studentDiscount.count({where:{studentId:paid.id}}),0);
  const batch={classroomId:c.id,academicYearId:year.id,month:'2026-10',dueDate:'2026-11-10'};
  const plan=await billing.preview(batch);const row=id=>plan.rows.find(r=>r.studentId===id);
  assert.equal(plan.counts.CREATE,4);assert.equal(plan.counts.EXEMPT,1);
  assert.deepEqual([row(half.id).amount,row(half.id).discountAmount,row(fixed.id).amount,row(plain.id).amount,row(free.id).reason],[7500,7500,10000,15000,'EXEMPT']);
  assert.equal(plan.total,7500+10000+15000+15000);assert.equal(plan.discountTotal,12500);
  assert.equal((await billing.generate({...batch,approvalToken:plan.approvalToken},admin)).createdCount,4);
  const oct=await db.invoice.findFirst({where:{studentId:half.id,billingMonth:'2026-10'}});assert.deepEqual([oct.amount,oct.grossAmount,oct.discountAmount,oct.discountId],[7500,15000,7500,d1.id]);
  assert.equal((await db.invoice.findFirst({where:{studentId:plain.id,billingMonth:'2026-10'}})).discountAmount,0);
  assert.equal((await billing.preview({...batch,month:'2027-01'})).rows.find(r=>r.studentId===free.id).amount,15000,'exemption period ends in December');
  // A discount recorded after the invoices were issued reduces them too; one paid beyond the new amount is left for review.
  const plainOct=await db.invoice.findFirst({where:{studentId:plain.id,billingMonth:'2026-10'}});
  const late=await discounts.create({...base,category:'SIBLINGS',studentId:plain.id,tuitionKind:'AMOUNT',tuitionValue:5000},admin);
  assert.deepEqual(late.invoicesChanged.map(r=>[r.month,r.before,r.after]),[['2026-10',15000,10000]]);
  assert.deepEqual(await db.invoice.findUnique({where:{id:plainOct.id}}).then(i=>[i.amount,i.balance,i.grossAmount,i.discountAmount,i.discountId,i.status]),[10000,10000,15000,5000,late.id,'UNPAID']);
  await discounts.revoke(late.id,{reason:'Erreur de saisie, réduction annulée'},admin);
  assert.deepEqual(await db.invoice.findUnique({where:{id:plainOct.id}}).then(i=>[i.amount,i.balance,i.grossAmount,i.discountAmount,i.discountId]),[15000,15000,null,0,null]);
  await finances.recordPayment({invoiceId:plainOct.id,amount:15000,paymentMethod:'CASH'},admin);
  const tooLate=await discounts.create({...base,studentId:plain.id,tuitionKind:'PERCENT',tuitionValue:100},admin);
  assert.deepEqual([tooLate.invoicesChanged.length,tooLate.invoicesToReview.map(r=>r.month)],[0,['2026-10']]);
  assert.equal((await db.invoice.findUnique({where:{id:plainOct.id}})).amount,15000,'a paid invoice is never reduced below its payments');
  await discounts.revoke(tooLate.id,{reason:'Erreur de saisie, réduction annulée'},admin);
  // Revocation brings the issued invoices back to the full tariff (registration included); the next month too.
  await assert.rejects(discounts.revoke(d1.id,{reason:'court'},admin),e=>e.status===400);
  await discounts.revoke(d1.id,{reason:'Situation familiale rétablie, fin du cas social'},director);
  await assert.rejects(discounts.revoke(d1.id,{reason:'Situation familiale rétablie, fin du cas social'},director),e=>e.status===409);
  const nov=await billing.preview({...batch,month:'2026-11'});assert.equal(nov.rows.find(r=>r.studentId===half.id).amount,15000);
  assert.deepEqual(await db.invoice.findUnique({where:{id:oct.id}}).then(i=>[i.amount,i.balance,i.discountAmount,i.discountId]),[15000,15000,0,null]);
  assert.deepEqual(await db.invoice.findUnique({where:{id:reg.id}}).then(i=>[i.amount,i.balance,i.discountAmount]),[46000,46000,0]);
  const list=await discounts.list(year.id);assert.equal(list.totals.active,2);assert.equal(list.totals.registration,0);assert.equal(list.totals.tuition,5000);
  assert.equal(list.rows.find(r=>r.id===d1.id).grantedTuition,0);
  assert.equal(await db.businessAudit.count({where:{actorId:tag,action:{in:['STUDENT_DISCOUNT_GRANTED','STUDENT_DISCOUNT_REVOKED']}}}),8);
  console.log('PASS discounts: roles, validation, registration once (not below paid), % / fixed / exemption with period, batch totals, discounts recorded later and revocations applied to issued invoices (never below payments), audit');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:tag}});await db.student.deleteMany({where:{id:{in:ids}}});
  if(year){await db.classroom.deleteMany({where:{academicYearId:year.id}});await db.academicYear.delete({where:{id:year.id}});}await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
