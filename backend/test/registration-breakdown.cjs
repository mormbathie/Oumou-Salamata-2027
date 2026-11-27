// Historical filename retained in CI: the report now uses actual class totals, never allocation.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs');
const {PrismaClient,Prisma}=require('@prisma/client');
const {RegistrationReportService}=require('../dist/src/finances/registration-report.service');
const {FinancesService}=require('../dist/src/finances/finances.service');
const {TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');
const {exportRegistration}=require('../dist/src/finances/registration-export');
const ExcelJS=require('exceljs');
(async()=>{
 const url=new URL(process.env.DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&['/ci_test','/as_sakina_test2'].includes(url.pathname),'Dedicated isolated test DB required');
 const db=new PrismaClient(),tag='finance-v2-'+randomUUID(),actor={userId:tag,username:'QA finances',roles:['ADMIN']},ids=[],invoiceIds=[];let year;
 const report=new RegistrationReportService(db),finances=new FinancesService(db),billing=new TuitionBillingService(db);
 async function snapshot(){const out={};for(const m of Prisma.dmmf.datamodel.models){const id=m.fields.find(f=>f.isId).name;out[m.name]=await db.$queryRawUnsafe(`SELECT "${id}"::text AS id,md5(to_jsonb(t)::text) AS hash FROM "${m.name}" t ORDER BY "${id}"`);}return out;}
 const room=async(level,program='PRESCHOOL')=>db.classroom.create({data:{name:tag+' '+level,level,program,registrationFee:50000,monthlyTuition:15000,academicYearId:year.id}});
 async function pupil(c,fullDay=false,extras={}){const s=await db.student.create({data:{firstName:'QA',lastName:tag+' '+ids.length,matricule:tag+'-'+ids.length,dateOfBirth:new Date('2021-01-01'),gender:'FEMALE',fullDay,...extras}});ids.push(s.id);await db.enrollment.create({data:{studentId:s.id,classroomId:c.id,academicYearId:year.id,enrollmentDate:new Date('2026-09-01')}});return s;}
 async function invoice(s,amount,type='REGISTRATION',extras={}){const i=await db.invoice.create({data:{studentId:s.id,academicYearId:year.id,invoiceNumber:randomUUID(),title:'Historique inchangé',type,amount,paidAmount:0,balance:amount,dueDate:new Date('2026-11-10'),...extras}});invoiceIds.push(i.id);return i;}
 async function pay(i,amount){return finances.recordPayment({invoiceId:i.id,amount,paymentMethod:'CASH'},actor);}
 try{
  year=await db.academicYear.create({data:{name:tag,startDate:new Date('2026-09-01'),endDate:new Date('2027-07-31'),isCurrent:false}});
  const ms=await room('MS'),ci=await room('CI','ELEMENTARY');
  const a=await pupil(ms),b=await pupil(ms,true),c=await pupil(ci),unbilled=await pupil(ci),cancelled=await pupil(ci);
  const ia=await invoice(a,50000);await pay(ia,12000);await pay(ia,8000);
  const ib=await invoice(b,65000);const bPaid=await pay(ib,65000);
  await db.refund.create({data:{paymentId:bPaid.createdPayment.id,refundNumber:randomUUID(),amount:10000,refundedOn:new Date('2026-11-01'),paymentMethod:'CASH',reason:'Remboursement de test',recipient:'Parent',mode:'ALREADY_PAID_REGULARIZATION',requestKey:randomUUID(),actorId:tag,actorName:'QA',actorRole:'ADMIN'}});
  await pay(await invoice(c,40000),40000);await pay(await invoice(c,10000),10000);
  await invoice(cancelled,50000,'REGISTRATION',{cancelledAt:new Date(),paidAmount:50000,balance:0});
  const supply=await invoice(a,6000,'OTHER',{category:'SUPPLIES',title:'Inscription dans le titre mais fournitures dans la catégorie'});await pay(supply,6000);
  const baseline=await snapshot();
  const r=await report.report({academicYearId:year.id});
  assert.equal('allocation' in r,false);assert.equal(r.rows.some(s=>'allocationState' in s),false);
  assert.deepEqual({students:r.totals.students,payers:r.totals.payingStudents,paid:r.totals.paidStudents,invoiced:r.totals.invoiced,gross:r.totals.grossPaid,refunded:r.totals.refunded,net:r.totals.paid,balance:r.totals.balance},{students:5,payers:3,paid:2,invoiced:165000,gross:135000,refunded:10000,net:125000,balance:30000});
  const ar=r.rows.find(x=>x.id===a.id);assert.equal(ar.status,'PARTIAL');assert.equal(ar.grossPaid,20000);assert.equal(ar.balance,30000);
  assert.equal(r.rows.find(x=>x.id===c.id).invoiceCount,2);assert.equal(r.classSummaries.find(x=>x.classroomId===ms.id).payingStudents,2);
  assert.equal(r.classSummaries.reduce((s,x)=>s+x.students,0),5);assert.equal(r.classSummaries.reduce((s,x)=>s+x.paid,0),125000);
  const filtered=await report.report({academicYearId:year.id,classroomId:ms.id,fullDay:'false',status:'PARTIAL',search:a.matricule});assert.equal(filtered.rows.length,1);assert.equal(filtered.totals.grossPaid,20000);
  const byOptions=await report.report({academicYearId:year.id,cycle:'PRESCHOOL',fullDay:'true'});assert.equal(byOptions.totals.paid,55000);assert.equal(byOptions.totals.balance,0);
  assert.equal((await report.report({academicYearId:year.id,status:'NOT_INVOICED'})).rows.length,2);
  await assert.rejects(report.report({academicYearId:year.id,classroomId:'foreign'}));
  let overview=await finances.overview({academicYearId:year.id,group:'REGISTRATION',classroomId:ms.id,search:a.matricule,status:'PARTIAL'});
  assert.equal(overview.invoices.length,1);assert.equal(overview.stats.totalCollected,20000);assert.equal(overview.stats.totalOutstanding,30000);
  assert.equal((await finances.overview({academicYearId:year.id,group:'OTHER'})).stats.totalCollected,6000);
  assert.deepEqual(await snapshot(),baseline,'All read-only reports must leave every source row unchanged');
  const book=new ExcelJS.Workbook();const xlsx=await exportRegistration(filtered,'xlsx',{academicYearId:year.id,classroomId:ms.id,status:'PARTIAL'});await book.xlsx.load(xlsx.buffer);assert.equal(book.worksheets.length,2);assert.equal(book.getWorksheet('Élèves').rowCount,7);assert.equal(book.getWorksheet('Élèves').getCell('F7').value,20000);assert.equal(book.getWorksheet('Élèves').getCell('I7').value,30000);
  const csv=(await exportRegistration(filtered,'csv',{})).buffer.toString();assert.ok(csv.includes('20000'));assert.ok(!csv.includes('ventilé'));
  // Old periods are unknown until explicitly confirmed; duplicate suggestions are not edits.
  const old1=await invoice(a,15000,'TUITION',{title:'Scolarité Novembre 2026 - MS'}),old2=await invoice(a,15000,'TUITION',{title:'Scolarité Novembre 2026 - MS'});await pay(old1,5000);
  const beforeMetadata=await db.invoice.findUnique({where:{id:old1.id}}),beforePayments=await db.payment.findMany({where:{invoiceId:old1.id}});
  let history=await billing.historyReview(year.id);assert.equal(history.find(i=>i.id===old1.id).possibleDuplicates.length,1);assert.equal((await db.invoice.findUnique({where:{id:old1.id}})).billingMonth,null);
  let oldPlan=await billing.preview({classroomId:ms.id,academicYearId:year.id,month:'2026-11',dueDate:'2026-11-10'});assert.equal(oldPlan.rows.find(x=>x.studentId===a.id).reason,'UNKNOWN_BILLING_MONTH');
  await assert.rejects(billing.setPeriod(old1.id,{month:'2026-10',reason:'Mois vérifié dans les pièces'}, {...actor,roles:['COMPTABLE']}));
  await billing.setPeriod(old1.id,{month:'2026-10',expected:null,reason:'Mois vérifié dans les pièces'},actor);
  await assert.rejects(billing.setPeriod(old2.id,{month:'2026-10',expected:null,reason:'Vérification doublon de test'},actor),e=>e.status===409);
  await billing.setPeriod(old2.id,{month:'2026-11',expected:null,reason:'Mois vérifié dans les pièces'},actor);
  const afterMetadata=await db.invoice.findUnique({where:{id:old1.id}});for(const key of ['amount','paidAmount','balance','invoiceNumber','studentId','academicYearId','title'])assert.deepEqual(afterMetadata[key],beforeMetadata[key]);
  assert.deepEqual(await db.payment.findMany({where:{invoiceId:old1.id}}),beforePayments);
  overview=await finances.overview({academicYearId:year.id,group:'TUITION',month:'2026-10',classroomId:ms.id,search:a.matricule});assert.equal(overview.invoices.length,1);assert.equal(overview.stats.totalCollected,5000);assert.equal(overview.stats.totalOutstanding,10000);
  const hist1=await invoice(b,15000,'TUITION',{title:'Scolarité Septembre 2026 - MS'}),hist2=await invoice(c,15000,'TUITION',{title:'Scolarité Octobre 2026 - CI'});await pay(hist1,3000);
  const historicBefore=await db.invoice.findMany({where:{id:{in:[hist1.id,hist2.id]}},orderBy:{id:'asc'}}),historicPayments=await db.payment.findMany({where:{invoiceId:{in:[hist1.id,hist2.id]}},orderBy:{id:'asc'}});
  const approval={reason:'Périodes vérifiées sur les pièces de test',items:[{id:hist1.id,month:'2026-09',expectedTitle:hist1.title},{id:hist2.id,month:'2026-10',expectedTitle:hist2.title}]};
  await assert.rejects(billing.confirmHistory(approval,{...actor,roles:['DIRECTEUR']}),e=>e.status===403);
  await assert.rejects(billing.confirmHistory({...approval,items:[approval.items[0],{...approval.items[1],expectedTitle:'Titre périmé'}]},actor),e=>e.status===409);
  assert.equal((await db.invoice.findUnique({where:{id:hist1.id}})).billingMonth,null,'No partial metadata confirmation');
  assert.equal((await billing.confirmHistory(approval,actor)).confirmedCount,2);
  const historicAfter=await db.invoice.findMany({where:{id:{in:[hist1.id,hist2.id]}},orderBy:{id:'asc'}});
  for(let index=0;index<historicBefore.length;index++)for(const key of ['amount','paidAmount','balance','invoiceNumber','studentId','academicYearId','title'])assert.deepEqual(historicAfter[index][key],historicBefore[index][key]);
  assert.deepEqual(await db.payment.findMany({where:{invoiceId:{in:[hist1.id,hist2.id]}},orderBy:{id:'asc'}}),historicPayments);
  await assert.rejects(billing.confirmHistory(approval,actor),e=>e.status===409);
  // Concurrent/repeated generation, individual rates, July, enrolment and departure dates.
  const cp=await room('CP','ELEMENTARY'),ordinary=await pupil(cp),full=await pupil(cp,true),future=await pupil(cp),left=await pupil(cp);
  for(const s of [ordinary,full,future,left])await invoice(s,s.fullDay?65000:50000);
  await db.enrollment.updateMany({where:{studentId:future.id},data:{enrollmentDate:new Date('2026-12-01')}});
  await db.student.update({where:{id:left.id},data:{status:'INACTIVE'}});
  await db.studentDeparture.create({data:{studentId:left.id,departedOn:new Date('2026-10-01'),reason:'Test départ',requestKey:randomUUID(),actorId:tag,actorName:'QA',actorRole:'ADMIN'}});
  const batch={classroomId:cp.id,academicYearId:year.id,month:'2026-11',dueDate:'2026-11-10'};const plan=await billing.preview(batch);assert.equal(plan.counts.CREATE,2);assert.equal(plan.total,50000);assert.equal(plan.counts.INELIGIBLE,2);
  const results=await Promise.all([billing.generate({...batch,approvalToken:plan.approvalToken},actor),billing.generate({...batch,approvalToken:plan.approvalToken},actor)]);assert.equal(results.reduce((s,r)=>s+r.createdCount,0),2);assert.equal(results.reduce((s,r)=>s+r.alreadyInvoicedCount,0),2);
  assert.equal((await billing.generate({...batch,approvalToken:plan.approvalToken},actor)).createdCount,0);
  let monthly=await db.invoice.findMany({where:{academicYearId:year.id,billingMonth:'2026-11',studentId:{in:[ordinary.id,full.id]},cancelledAt:null}});assert.equal(monthly.length,2);assert.deepEqual(monthly.map(i=>i.amount).sort((a,b)=>a-b),[15000,35000]);
  await assert.rejects(db.invoice.create({data:{...monthly[0],id:randomUUID(),invoiceNumber:randomUUID()}}),e=>e.code==='P2002');
  const july=await billing.preview({...batch,month:'2027-07'});assert.equal(july.counts.CREATE,0);assert.ok(july.counts.INCLUDED_IN_REGISTRATION>=2);
  await assert.rejects(billing.preview({...batch,month:'2028-11'}));
  // Only July is included for every class, Daara/Hifz and boarding included; other months stay billable.
  for(const c of [await room('DAARA','DAARA_DAY'),await room('CM2','FRANCO_ARAB_BOARDING')]){
   const s=await pupil(c);await invoice(s,60000);const other={classroomId:c.id,academicYearId:year.id,month:'2026-10',dueDate:'2026-11-10'};
   const october=await billing.preview(other);assert.equal(october.counts.CREATE,1,c.level+' October is billable');assert.equal(october.counts.UNKNOWN_INCLUDED_MONTH,0);
   const julyOther=await billing.preview({...other,month:'2027-07'});assert.equal(julyOther.counts.CREATE,0);assert.equal(julyOther.counts.INCLUDED_IN_REGISTRATION,1);
  }
  await db.student.update({where:{id:ordinary.id},data:{fullDay:true}});await assert.rejects(billing.generate({...batch,approvalToken:plan.approvalToken},actor),e=>e.status===409);
  await db.student.update({where:{id:ordinary.id},data:{fullDay:false}});
  // Cancelled invoices do not reserve an active month, but their history remains intact.
  const previous=monthly.find(i=>i.studentId===ordinary.id);await db.invoice.update({where:{id:previous.id},data:{cancelledAt:new Date(),balance:0,cancellationReason:'Test de régénération'}});
  const afterCancel=await billing.preview(batch);assert.equal(afterCancel.counts.CREATE,1);assert.equal((await billing.generate({...batch,approvalToken:afterCancel.approvalToken},actor)).createdCount,1);assert.ok((await db.invoice.findUnique({where:{id:previous.id}})).cancelledAt);
  if(process.env.FINANCE_FIXTURE_FILE)fs.writeFileSync(process.env.FINANCE_FIXTURE_FILE,JSON.stringify({report:r,filtered,monthlyOverview:overview,preview:plan,year}),{mode:0o600});
  console.log('PASS class summary: real partial/multiple/full payments, distinct pupils, refunds, no allocation, combined filters and exports, all source hashes unchanged; historical periods audited without money changes; parallel/repeated generation protected in DB; July and enrolment/departure rules; cancelled-month regeneration');
 }finally{
  await db.refund.deleteMany({where:{actorId:tag}});await db.studentDeparture.deleteMany({where:{actorId:tag}});await db.businessAudit.deleteMany({where:{actorId:tag}});
  await db.student.deleteMany({where:{id:{in:ids}}});if(year){await db.classroom.deleteMany({where:{academicYearId:year.id}});await db.academicYear.delete({where:{id:year.id}});}await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
