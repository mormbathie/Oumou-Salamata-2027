// WhatsApp messages on a real database: real balances, parent's choice, class announcements and the log.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{NotificationsService}=require('../dist/src/notifications/notifications.service');const{ParentsService}=require('../dist/src/parents/parents.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),service=new NotificationsService(db),parents=new ParentsService(db,{removeStoredFiles:async()=>undefined});
 const actor={userId:'kc-wa-'+tag,username:'wa-'+tag,firstName:'Fatou',lastName:tag,roles:['COMPTABLE']};
 let year,room,other,mother,father,awa,bara,invoice,payment;
 try{
  year=await db.academicYear.create({data:{name:'QA-WA-'+tag,startDate:new Date('2050-09-01'),endDate:new Date('2051-07-31'),isCurrent:false}});
  room=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id}});
  other=await db.classroom.create({data:{name:'CM2 '+tag,level:'CM2',academicYearId:year.id}});
  mother=await db.parent.create({data:{firstName:'Awa',lastName:'Mère '+tag,phone:'77 111 11 11'}});
  father=await db.parent.create({data:{firstName:'Moussa',lastName:'Père '+tag,phone:'33 820 00 00'}});
  awa=await db.student.create({data:{matricule:'QA-WA1-'+tag,firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2043-01-01'),parentId:mother.id}});
  bara=await db.student.create({data:{matricule:'QA-WA2-'+tag,firstName:'Bara',lastName:tag,gender:'MALE',dateOfBirth:new Date('2043-02-01'),parentId:father.id}});
  await db.enrollment.create({data:{studentId:awa.id,classroomId:room.id,academicYearId:year.id}});
  await db.enrollment.create({data:{studentId:bara.id,classroomId:other.id,academicYearId:year.id}});
  invoice=await db.invoice.create({data:{invoiceNumber:'QA-WA-'+tag,studentId:awa.id,academicYearId:year.id,title:'Mensualité octobre',type:'TUITION',amount:15000,paidAmount:5000,balance:10000,status:'PARTIAL',dueDate:new Date('2050-10-05')}});
  payment=await db.payment.create({data:{paymentNumber:'QA-WA-'+tag,invoiceId:invoice.id,amount:5000,paymentMethod:'CASH',paymentDate:new Date('2050-10-02')}});
  const moneyBefore=JSON.stringify(await db.invoice.findUnique({where:{id:invoice.id}}));

  // Receipt and reminder use the invoice's real balance and the school's name.
  const receipt=await service.payment(payment.id);
  assert.equal(receipt.recipients.length,1);assert.equal(receipt.recipients[0].phone,'221771111111');
  assert.match(receipt.text,/5 000 F CFA pour Awa/);assert.match(receipt.text,/Reste à payer sur cette facture : 10 000 F CFA/);assert.match(receipt.text,/École Abou Oubayda As Sakina/);
  const reminder=await service.reminder(invoice.id);assert.match(reminder.text,/solde de 10 000 F CFA/);
  // The father's only number is a landline: nobody to contact.
  const barInvoice=await db.invoice.create({data:{invoiceNumber:'QA-WB-'+tag,studentId:bara.id,academicYearId:year.id,title:'Mensualité octobre',type:'TUITION',amount:15000,paidAmount:0,balance:15000,status:'UNPAID',dueDate:new Date('2050-10-05')}});
  assert.equal((await service.reminder(barInvoice.id)).recipients.length,0);
  // A WhatsApp number is checked; the parent's refusal is respected.
  await assert.rejects(parents.update(father.id,{whatsappPhone:'33 820 11 11'}),/Numéro WhatsApp invalide/);
  await parents.update(father.id,{whatsappPhone:'76 222 22 22'});
  assert.equal((await service.reminder(barInvoice.id)).recipients[0].phone,'221762222222');
  await parents.update(mother.id,{whatsappOptOut:true});
  assert.equal((await service.payment(payment.id)).recipients.length,0);
  await parents.update(mother.id,{whatsappOptOut:false});

  // Absences of the day: one message per absent or late pupil.
  const day='2050-10-06';
  await db.attendance.create({data:{studentId:awa.id,classroomId:room.id,date:new Date(day+'T00:00:00Z'),status:'LATE'}});
  const absences=(await service.absences(day)).filter(row=>row.studentId===awa.id);
  assert.equal(absences.length,1);assert.equal(absences[0].kind,'LATE');assert.match(absences[0].text,/est arrivé\(e\) en retard ce 06\/10\/2050/);
  await assert.rejects(service.absences('2050-02-30'),/Date invalide/);

  // A class announcement reaches only that class's parents.
  const announce=await service.announcement({audience:'CLASS',classroomId:room.id,message:'Réunion des parents samedi à 10 h.'});
  assert.deepEqual(announce.recipients.map(r=>r.phone),['221771111111']);
  await assert.rejects(service.announcement({audience:'QURAN_CIRCLE',message:'Réunion des parents samedi.'}),/Destinataires invalides/);
  await assert.rejects(service.announcement({audience:'ALL',message:'court'}),/au moins 10/);

  // Opening a link is logged once per message and parent, with a counter.
  await service.logOpened({kind:'PAYMENT',referenceId:payment.id,phone:'221771111111',studentId:awa.id,parentId:mother.id,message:receipt.text},actor);
  await service.logOpened({kind:'PAYMENT',referenceId:payment.id,phone:'221771111111',studentId:awa.id,parentId:mother.id,message:receipt.text},actor);
  const again=await service.payment(payment.id);assert.equal(again.recipients[0].openCount,2);assert.equal(again.recipients[0].lastOpenedBy,'Fatou '+tag);
  const journal=await service.journal({studentId:awa.id});assert.equal(journal.length,1);assert.equal(journal[0].student.matricule,'QA-WA1-'+tag);

  // Preparing messages never changes an invoice.
  assert.equal(JSON.stringify(await db.invoice.findUnique({where:{id:invoice.id}})),moneyBefore);
  console.log('PASS whatsapp: real balances, school name, parent refusal and number check, absences, class announcement, open log');
 }finally{
  await db.whatsAppMessageLog.deleteMany({where:{actorId:actor.userId}});
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const s of [awa,bara])if(s)await db.student.delete({where:{id:s.id}});
  for(const p of [mother,father])if(p)await db.parent.delete({where:{id:p.id}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
