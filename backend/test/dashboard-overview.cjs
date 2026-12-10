// Dashboard trend on a real database: the same "net collections" as the summary (cancelled payments and
// cancelled invoices left out, refunds deducted), pupils by the school's own cycles, the biggest balances.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{DashboardService}=require('../dist/src/dashboard/dashboard.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag='QA-DO-'+randomUUID().slice(0,8),service=new DashboardService(db);
 const year=await db.academicYear.findFirst({where:{isCurrent:true}});assert.ok(year,'run test/setup-ci.cjs first');
 // A fixed day inside the school year and in the past, so the test does not depend on today's payments.
 const now=new Date(Math.min(Date.now(),year.endDate.getTime()-86400000));
 const day=new Date(now.toISOString().slice(0,10)+'T09:00:00Z'),dayText=day.toISOString().slice(0,10),month=dayText.slice(0,7);
 const ids={students:[],rooms:[]};
 try{
  const before=await service.getOverview(now),summaryBefore=(await service.getSummary({mode:'date',start:dayText})).collection.total;
  const room=await db.classroom.create({data:{name:'GS '+tag,level:'GS',program:'PRESCHOOL',monthlyTuition:15000,registrationFee:50000,academicYearId:year.id}});ids.rooms.push(room.id);
  const pupil=await db.student.create({data:{matricule:tag,firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2021-01-01')}});ids.students.push(pupil.id);
  await db.enrollment.create({data:{studentId:pupil.id,classroomId:room.id,academicYearId:year.id}});
  const invoice=(amount,extra={})=>db.invoice.create({data:{invoiceNumber:'FAC-'+randomUUID(),studentId:pupil.id,academicYearId:year.id,title:'Test',type:'OTHER',amount,paidAmount:0,balance:amount,status:'UNPAID',dueDate:new Date('2000-01-01'),...extra}});
  const live=await invoice(900000),cancelled=await invoice(5000,{cancelledAt:new Date()});
  const pay=(inv,amount,extra={})=>db.payment.create({data:{paymentNumber:'REC-'+randomUUID(),invoiceId:inv.id,amount,paymentDate:day,receivedBy:'QA',...extra}});
  const kept=await pay(live,7000);await pay(live,3000,{cancelledAt:new Date()});await pay(cancelled,4000);
  await db.refund.create({data:{refundNumber:'RB-'+randomUUID(),paymentId:kept.id,amount:1500,refundedOn:new Date(dayText),paymentMethod:'CASH',reason:'QA',recipient:'QA',mode:'PARTIAL',requestKey:randomUUID(),actorId:'qa',actorName:'QA',actorRole:'ADMIN'}});

  const after=await service.getOverview(now),summaryAfter=(await service.getSummary({mode:'date',start:dayText})).collection.total;
  const at=(o,key,field)=>o[field].find(r=>r[field==='monthly'?'month':'day']===key)?.amount;
  assert.equal(at(after,month,'monthly')-at(before,month,'monthly'),5500,'7 000 kept − 1 500 refunded; cancelled payment and invoice left out');
  assert.equal(at(after,dayText,'daily')-at(before,dayText,'daily'),5500);
  assert.equal(summaryAfter-summaryBefore,5500,'the same figure as the summary for that day');
  assert.equal(at(after,dayText,'daily'),summaryAfter,'the day in the calendar equals the summary of that day');
  assert.equal(after.monthly[0].month,year.startDate.toISOString().slice(0,7));
  assert.equal(after.cycles.preschool-before.cycles.preschool,1,'GS counted in preschool');
  assert.ok(after.topBalances.some(r=>r.studentId===pupil.id&&r.balance===900000&&r.classroom==='GS '+tag),'biggest balance listed');
  assert.ok(after.followUps.overdueInvoices>=1);
  console.log('dashboard-overview: OK');
 }finally{
  const inv=(await db.invoice.findMany({where:{studentId:{in:ids.students}},select:{id:true}})).map(i=>i.id);
  await db.refund.deleteMany({where:{payment:{invoiceId:{in:inv}}}});await db.payment.deleteMany({where:{invoiceId:{in:inv}}});await db.invoice.deleteMany({where:{id:{in:inv}}});
  await db.enrollment.deleteMany({where:{studentId:{in:ids.students}}});await db.student.deleteMany({where:{id:{in:ids.students}}});await db.classroom.deleteMany({where:{id:{in:ids.rooms}}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1)});
