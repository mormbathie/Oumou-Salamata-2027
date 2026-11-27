// Automatic monthly generation: once per month, first days only, safe rows only, discounts applied, audited.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');
(async()=>{
 const url=new URL(process.env.DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.pathname.includes('test'),'Dedicated isolated test DB required');
 const db=new PrismaClient(),tag='auto-'+randomUUID(),ids=[];let year;const billing=new TuitionBillingService(db),month='2031-11';
 await db.businessAudit.deleteMany({where:{action:{in:['TUITION_AUTO_STARTED','TUITION_AUTO_COMPLETED']},entityId:month}});
 try{
  year=await db.academicYear.create({data:{name:tag,startDate:new Date('2031-09-01'),endDate:new Date('2032-07-31'),isCurrent:false}});
  const c=await db.classroom.create({data:{name:tag+' TPS',level:'TPS',program:'PRESCHOOL',registrationFee:46000,monthlyTuition:15000,academicYearId:year.id}});
  const pupil=async(n,extra)=>{const s=await db.student.create({data:{firstName:'QA',lastName:tag+n,matricule:tag+n,dateOfBirth:new Date('2028-01-01'),gender:'MALE'}});ids.push(s.id);await db.enrollment.create({data:{studentId:s.id,classroomId:c.id,academicYearId:year.id,enrollmentDate:new Date('2031-09-01')}});if(extra)await extra(s);return s;};
  const ok=await pupil(1),legacy=await pupil(2,s=>db.invoice.create({data:{studentId:s.id,academicYearId:year.id,invoiceNumber:randomUUID(),title:'Ancienne mensualité',type:'TUITION',amount:15000,paidAmount:0,balance:15000,dueDate:new Date('2031-10-10')}}));
  await assert.rejects(billing.generate({classroomId:c.id,academicYearId:year.id,month,dueDate:month+'-10',approvalToken:'x'},{userId:tag,username:'QA',roles:['DIRECTEUR']}),e=>e.status===403);
  assert.equal(await billing.autoRun(new Date(month+'-20T08:00:00Z'),year.id),null,'outside the first days');
  const r=await billing.autoRun(new Date(month+'-02T08:00:00Z'),year.id);
  assert.equal(r.createdCount,1);assert.equal(r.toReview,1);assert.equal(r.total,15000);
  const inv=await db.invoice.findFirst({where:{studentId:ok.id,billingMonth:month}});assert.equal(inv.createdByName,'Génération automatique');assert.equal(inv.dueDate.toISOString().slice(0,10),month+'-10');
  assert.equal(await db.invoice.count({where:{studentId:legacy.id,billingMonth:month}}),0,'ambiguous record left for review');
  assert.equal(await billing.autoRun(new Date(month+'-03T08:00:00Z'),year.id),null,'once per month');
  const status=await billing.autoStatus();assert.equal(status.last.month,month);
  console.log('PASS tuition auto: admin-only manual generation, first-days window, once per month, safe rows only, audited summary');
 }finally{
  await db.businessAudit.deleteMany({where:{OR:[{entityId:month,action:{in:['TUITION_AUTO_STARTED','TUITION_AUTO_COMPLETED','TUITION_BATCH_GENERATED']}},{actorId:tag}]}});
  await db.student.deleteMany({where:{id:{in:ids}}});if(year){await db.businessAudit.deleteMany({where:{action:'TUITION_BATCH_GENERATED',details:{contains:year.id}}});await db.classroom.deleteMany({where:{academicYearId:year.id}});await db.academicYear.delete({where:{id:year.id}});}await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
