// Other people responsible for a pupil, on a real database: the responsible person with a parent account sees
// the child like the main parent (never the main parent's identity papers), changes are recorded, and the
// family payment of that person groups the child too. The main parent stays the one invoiced.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{StudentsService}=require('../dist/src/students/students.service');const{FinancesService}=require('../dist/src/finances/finances.service');
const{TuitionBillingService}=require('../dist/src/finances/tuition-billing.service');const{FamilyBillingService}=require('../dist/src/finances/family-billing.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag='Qa'+randomUUID().slice(0,6).replace(/\d/g,'g'),students=new StudentsService(db,{});
 const family=new FamilyBillingService(db,new FinancesService(db),new TuitionBillingService(db));
 const admin={userId:'kc-gd-'+tag,username:'gd-'+tag,firstName:'Admin',lastName:tag,roles:['ADMIN']};
 const mother=`mere-${tag}@example.test`.toLowerCase(),father=`pere-${tag}@example.test`.toLowerCase();
 let id;
 try{
  await assert.rejects(students.create({firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:'2018-01-01',parentData:{firstName:'Fatou',lastName:tag,phone:'771112233',email:mother},guardians:[{relation:'Père',data:{firstName:'Moussa'}}],generateInvoice:false},admin),/Prénom et téléphone/);
  const created=await students.create({firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:'2018-01-01',parentData:{firstName:'Fatou',lastName:tag,phone:'771112233',email:mother,relation:'Mère'},
   guardians:[{relation:'Père',data:{firstName:'Moussa',phone:'772223344',email:father}},{relation:'Mère',data:{firstName:'Fatou',lastName:tag,phone:'771112233'}}],generateInvoice:false},admin);
  id=created.id;
  const rows=await db.studentGuardian.findMany({where:{studentId:id},include:{parent:true}});
  assert.equal(rows.length,1,'the main parent is never a second responsible person');assert.equal(rows[0].relation,'Père');assert.equal(rows[0].parent.email,father);
  assert.equal(created.guardians.length,1);
  // The father's parent account sees the child, not the mother's identity papers.
  const mainParent=await db.student.findUnique({where:{id},select:{parentId:true}});
  await db.parentDocument.create({data:{parentId:mainParent.parentId,category:'NATIONAL_ID_CARD',originalName:'cni.pdf',mimeType:'application/pdf',size:10,storageKey:'qa/'+tag}});
  const asFather={roles:['PARENT'],email:father,emailVerified:true},asMother={roles:['PARENT'],email:mother,emailVerified:true};
  assert.deepEqual((await students.findAll({},asFather)).map(s=>s.id),[id]);
  const seen=await students.findOne(id,asFather);assert.equal(seen.id,id);assert.deepEqual(seen.parent.documents,[],'identity papers stay with the main parent');
  assert.equal((await students.findOne(id,asMother)).parent.documents.length,1);
  await assert.rejects(students.findOne(id,{roles:['PARENT'],email:'autre-'+tag+'@example.test',emailVerified:true}),/non trouvé/);
  await assert.rejects(students.findOne(id,{...asFather,emailVerified:false}),/Vérifiez/);
  // The father's family payment groups the child; the invoice stays on the pupil (main parent invoiced).
  const year=await db.academicYear.findFirst({where:{isCurrent:true}});
  await db.invoice.create({data:{invoiceNumber:'FAC-'+randomUUID(),studentId:id,academicYearId:year.id,title:'Tenue',type:'OTHER',amount:5000,paidAmount:0,balance:5000,status:'UNPAID',dueDate:new Date()}});
  const fatherFamily=await family.family(rows[0].parentId);assert.deepEqual(fatherFamily.children.map(c=>c.id),[id]);assert.equal(fatherFamily.balance,5000);
  // Removing the father: recorded, and his access ends.
  await students.update(id,{guardians:[]},admin);
  assert.equal(await db.studentGuardian.count({where:{studentId:id}}),0);
  const audit=await db.businessAudit.findFirst({where:{action:'STUDENT_GUARDIANS_CHANGED',entityId:id}});assert.ok(audit);
  assert.match(JSON.parse(audit.details).before[0],/Moussa .*\(Père\)/);
  await assert.rejects(students.findOne(id,asFather),/non trouvé/);
  // Sending the same list again changes nothing and records nothing.
  await students.update(id,{guardians:[{parentId:rows[0].parentId,relation:'Père'}]},admin);await students.update(id,{guardians:[{parentId:rows[0].parentId,relation:'Père'}]},admin);
  assert.equal(await db.businessAudit.count({where:{action:'STUDENT_GUARDIANS_CHANGED',entityId:id}}),2);
  await assert.rejects(students.update(id,{guardians:Array(5).fill({parentId:rows[0].parentId})},admin),/Quatre/);
  console.log('guardians: OK');
 }finally{
  if(id){await db.invoice.deleteMany({where:{studentId:id}});await db.studentGuardian.deleteMany({where:{studentId:id}});}
  const parents=await db.parent.findMany({where:{lastName:tag},select:{id:true}});
  await db.student.deleteMany({where:{lastName:tag}});await db.parentDocument.deleteMany({where:{parentId:{in:parents.map(p=>p.id)}}});await db.parent.deleteMany({where:{lastName:tag}});
  await db.businessAudit.deleteMany({where:{actorId:admin.userId}});await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1)});
