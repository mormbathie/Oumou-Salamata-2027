// Parent copy of a receipt on a real database: signed QR code, public check, parent scope, real stamp only.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ReceiptsService}=require('../dist/src/receipts/receipts.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),service=new ReceiptsService(db);
 const admin={userId:'kc-rc-'+tag,username:'rc-'+tag,firstName:'Awa',lastName:'Directrice',roles:['DIRECTEUR']};
 const mail=`parent-${tag}@example.test`,parentUser={roles:['PARENT'],email:mail.toUpperCase(),emailVerified:true};
 let year,parent,other,awa,bara,invoice,payment,otherPayment;
 const stampBefore=await db.appSetting.findUnique({where:{key:'receipts.stamp'}});
 try{
  year=await db.academicYear.create({data:{name:'QA-RC-'+tag,startDate:new Date('2050-09-01'),endDate:new Date('2051-07-31'),isCurrent:false}});
  parent=await db.parent.create({data:{firstName:'Fatou',lastName:'Sarr '+tag,phone:'77 123 45 67',email:mail}});
  other=await db.parent.create({data:{firstName:'Moussa',lastName:'Ba '+tag,phone:'77 765 43 21'}});
  awa=await db.student.create({data:{matricule:'QA-RC1-'+tag,firstName:'Awa',lastName:'Sarr',gender:'FEMALE',dateOfBirth:new Date('2043-01-01'),parentId:parent.id}});
  bara=await db.student.create({data:{matricule:'QA-RC2-'+tag,firstName:'Bara',lastName:'Ba',gender:'MALE',dateOfBirth:new Date('2043-02-01'),parentId:other.id}});
  invoice=await db.invoice.create({data:{invoiceNumber:'QA-RC-'+tag,studentId:awa.id,academicYearId:year.id,title:'Scolarité octobre 2050',type:'TUITION',amount:15000,paidAmount:15000,balance:0,status:'PAID',dueDate:new Date('2050-10-10')}});
  payment=await db.payment.create({data:{paymentNumber:'QA-RC-'+tag,invoiceId:invoice.id,amount:15000,paymentMethod:'WAVE',paymentDate:new Date('2050-10-02')}});
  const barInvoice=await db.invoice.create({data:{invoiceNumber:'QA-RD-'+tag,studentId:bara.id,academicYearId:year.id,title:'Scolarité octobre 2050',type:'TUITION',amount:15000,paidAmount:15000,balance:0,status:'PAID',dueDate:new Date('2050-10-10')}});
  otherPayment=await db.payment.create({data:{paymentNumber:'QA-RD-'+tag,invoiceId:barInvoice.id,amount:15000,paymentMethod:'CASH',paymentDate:new Date('2050-10-02')}});

  // The parent gets the seal of their own child's receipt (e-mail matched without case), not another family's.
  const seal=await service.seal(payment.id,parentUser);
  assert.match(seal.path,new RegExp(`^/verifier/${payment.id}\\.[A-Za-z0-9_-]{22}$`));
  await assert.rejects(service.seal(otherPayment.id,parentUser),/ne concerne pas vos enfants/);
  await assert.rejects(service.seal(payment.id,{...parentUser,emailVerified:false}),/Accès refusé/);
  await assert.rejects(service.seal(payment.id,{roles:['ENSEIGNANT'],email:mail,emailVerified:true}),/Accès refusé/);
  assert.equal((await service.seal(otherPayment.id,{roles:['COMPTABLE']})).code.split('.')[0],otherPayment.id);

  // Public check: only what proves the payment; the pupil's first name and initial, no family, no phone.
  const check=await service.verify(seal.code);
  assert.deepEqual({...check,paymentDate:check.paymentDate.toISOString()},{valid:true,cancelled:false,receiptNumber:payment.paymentNumber,paymentDate:'2050-10-02T00:00:00.000Z',amount:15000,paymentMethod:'WAVE',
   purpose:'Scolarité octobre 2050',invoiceNumber:invoice.invoiceNumber,schoolYear:year.name,student:'Awa S.'});
  assert.doesNotMatch(JSON.stringify(check),/77 123|Fatou|parent/i);
  // A made-up or altered code is refused, without saying whether the payment exists.
  const forged=`${otherPayment.id}.${seal.code.split('.')[1]}`;
  for(const code of [forged,seal.code.slice(0,-1)+(seal.code.endsWith('A')?'B':'A'),`${payment.id}`,`${seal.code}.x`,'x'.repeat(300),''])assert.deepEqual(await service.verify(code),{valid:false});
  // The same secret is used by every server instance: a new service instance gives the same code.
  assert.equal((await new ReceiptsService(db).codeFor(payment.id)),seal.code);

  // A cancelled payment: no new seal, and the check says it no longer counts.
  await db.payment.update({where:{id:payment.id},data:{cancelledAt:new Date()}});
  await assert.rejects(service.seal(payment.id,parentUser),/annulé/);
  assert.equal((await service.verify(seal.code)).cancelled,true);

  // Only a real uploaded stamp is placed: nothing is drawn by default; images are checked; the change is audited.
  await db.appSetting.deleteMany({where:{key:'receipts.stamp'}});
  assert.deepEqual(await service.stampSettings(),{stamp:null,signature:null,signerName:'',signerTitle:'La Direction'});
  await assert.rejects(service.saveStamp({stamp:'data:image/svg+xml;base64,PHN2Zz4='},admin),/image PNG ou JPEG attendue/);
  await assert.rejects(service.saveStamp({stamp:'data:image/png;base64,'+'A'.repeat(700001)},admin),/trop lourde/);
  const png='data:image/png;base64,iVBORw0KGgo=';
  await service.saveStamp({stamp:png,signerName:'  Awa Directrice ',signerTitle:''},admin);
  assert.deepEqual(await service.stampSettings(),{stamp:png,signature:null,signerName:'Awa Directrice',signerTitle:'La Direction'});
  const audit=await db.businessAudit.findFirst({where:{action:'RECEIPT_STAMP_SAVED',actorId:admin.userId}});
  assert.ok(audit);assert.equal(audit.actorName,'Awa Directrice');assert.doesNotMatch(audit.details,/base64/);
  console.log('PASS receipts: signed QR code, public check limited to the proof, parents see only their children, real stamp only');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:admin.userId}});
  if(stampBefore)await db.appSetting.upsert({where:{key:'receipts.stamp'},create:stampBefore,update:{value:stampBefore.value}});else await db.appSetting.deleteMany({where:{key:'receipts.stamp'}});
  for(const p of [payment,otherPayment])if(p)await db.payment.deleteMany({where:{id:p.id}});
  if(year)await db.invoice.deleteMany({where:{academicYearId:year.id}});
  for(const s of [awa,bara])if(s)await db.student.deleteMany({where:{id:s.id}});
  for(const p of [parent,other])if(p)await db.parent.deleteMany({where:{id:p.id}});
  if(year)await db.academicYear.deleteMany({where:{id:year.id}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1);});
