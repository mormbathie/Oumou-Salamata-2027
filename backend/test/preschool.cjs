// Preschool on a real database: only active maternelle pupils of the current year, a teacher only sees the
// classes they teach, parents' phones stay with the administration, a pick-up by someone not on the list needs
// a reason and is recorded, the notebook is saved and seen by the parent (and by another responsible person),
// and only the direction changes the health record.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{PreschoolService,dakarDay,ageOf}=require('../dist/src/preschool/preschool.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag='qa'+randomUUID().slice(0,8),service=new PreschoolService(db);
 const admin={userId:'kc-ps-'+tag,username:'ps-'+tag,firstName:'Admin',lastName:tag,roles:['ADMIN']};
 const teacherMail=`prof-${tag}@example.test`,gate={userId:'kc-gate-'+tag,username:'gate-'+tag,roles:['CONTROLEUR_PRESENCE']};
 const asTeacher={userId:'kc-t-'+tag,username:'t-'+tag,email:teacherMail,roles:['ENSEIGNANT']},asOther={userId:'kc-o-'+tag,username:'o-'+tag,email:'autre-'+teacherMail,roles:['ENSEIGNANT']};
 const mother=`mere-${tag}@example.test`,uncle=`oncle-${tag}@example.test`;
 let year,createdYear=false,teacher,ps,ci,parent,uncleParent,kid,big;
 try{
  year=await db.academicYear.findFirst({where:{isCurrent:true}});
  if(!year){year=await db.academicYear.create({data:{name:'QA '+tag,startDate:new Date('2026-09-01'),endDate:new Date('2027-07-31'),isCurrent:true}});createdYear=true;}
  teacher=await db.user.create({data:{email:teacherMail,firstName:'Prof',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  ps=await db.classroom.create({data:{name:'PS '+tag,level:'PS',program:'PRESCHOOL',academicYearId:year.id,teacherId:teacher.id}});
  ci=await db.classroom.create({data:{name:'CI '+tag,level:'CI',program:'ELEMENTARY',academicYearId:year.id,teacherId:teacher.id}});
  parent=await db.parent.create({data:{firstName:'Fatou',lastName:tag,phone:'771112233',email:mother}});
  uncleParent=await db.parent.create({data:{firstName:'Oncle',lastName:tag,phone:'772223344',email:uncle}});
  kid=await db.student.create({data:{matricule:'PS-'+tag,firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2022-03-10'),parentId:parent.id,
   enrollments:{create:{classroomId:ps.id,academicYearId:year.id}},guardians:{create:{parentId:uncleParent.id,relation:'Oncle'}}}});
  big=await db.student.create({data:{matricule:'CI-'+tag,firstName:'Modou',lastName:tag,gender:'MALE',dateOfBirth:new Date('2019-03-10'),parentId:parent.id,enrollments:{create:{classroomId:ci.id,academicYearId:year.id}}}});

  // Pupils: maternelle only; the teacher sees their class, another teacher nothing; no parent phone for a teacher.
  const forAdmin=await service.pupils({},admin);const mine=forAdmin.pupils.filter(p=>p.lastName===tag);
  assert.deepEqual(mine.map(p=>p.id),[kid.id],'elementary pupils are not in the maternelle');assert.equal(mine[0].section,'PS');assert.equal(mine[0].parent.phone,'771112233');
  const forTeacher=(await service.pupils({},asTeacher)).pupils;assert.deepEqual(forTeacher.map(p=>p.id),[kid.id]);assert.equal(forTeacher[0].parent,null,'parents stay with the administration');
  assert.equal((await service.pupils({},asOther)).pupils.length,0);
  await assert.rejects(service.pupils({section:'XX'},admin),/Section inconnue/);
  assert.equal(ageOf(new Date('2022-03-10'),new Date('2026-12-10')),'4 ans 9 mois');assert.throws(()=>dakarDay('2026-02-30'),/Date invalide/);

  // Authorised people and pick-ups.
  await assert.rejects(service.createPerson({studentId:big.id,fullName:'X',relation:'Tante'},admin),/maternelle/);
  await assert.rejects(service.createPerson({studentId:kid.id,fullName:'',relation:'Tante'},admin),/obligatoire/);
  const aunt=await service.createPerson({studentId:kid.id,fullName:'Tante Binta',relation:'Tante',phone:'773334455'},admin);
  assert.ok(await db.businessAudit.findFirst({where:{action:'PRESCHOOL_PICKUP_PERSON_ADDED',entityId:aunt.id}}));
  const board=(await service.board(undefined,ps.id,gate)).find(r=>r.id===kid.id);assert.equal(board.persons.length,1);assert.equal(board.parent.name,'Fatou '+tag);assert.equal(board.parent.phone,null,'the gate does not get the parent phone');
  await service.logPickup({studentId:kid.id,pickupPersonId:aunt.id},gate);
  await assert.rejects(service.logPickup({studentId:kid.id,personName:'Inconnu'},gate),/indiquez qui a donné l’accord/);
  const unlisted=await service.logPickup({studentId:kid.id,personName:'Voisine',note:'Appel de la maman à 16h'},gate);assert.equal(unlisted.authorized,false);
  assert.ok(await db.businessAudit.findFirst({where:{action:'PRESCHOOL_PICKUP_UNLISTED',entityId:unlisted.id}}));
  await service.updatePerson(aunt.id,{active:false},admin);
  await assert.rejects(service.logPickup({studentId:kid.id,pickupPersonId:aunt.id},gate),/pas autorisée/);
  const parentPickup=await service.logPickup({studentId:kid.id,parent:true},gate);assert.equal(parentPickup.relation,'Parent');

  // Notebook: saved, emptied page removed, out-of-class pupil refused.
  const date='2026-12-08';
  assert.deepEqual(await service.saveDiary({date,entries:[{studentId:kid.id,meal:'ALL',mood:'HAPPY',message:'Belle journée'}]},asTeacher),{saved:1,removed:0});
  await assert.rejects(service.saveDiary({date,entries:[{studentId:kid.id,meal:'PIZZA'}]},asTeacher),/Repas/);
  await assert.rejects(service.saveDiary({date,entries:[{studentId:kid.id,meal:'ALL'}]},asOther),/pas dans vos classes/);
  const page=(await service.diary(date,undefined,asTeacher)).find(r=>r.id===kid.id);assert.equal(page.entry.message,'Belle journée');
  for(const who of [mother,uncle]){const seen=await service.forParent({roles:['PARENT'],email:who,emailVerified:true});assert.deepEqual(seen.map(c=>c.id),[kid.id]);assert.equal(seen[0].diary[0].meal,'ALL');assert.equal(seen[0].pickups.length,3);}
  assert.deepEqual(await service.forParent({roles:['PARENT'],email:mother,emailVerified:false}),[]);
  assert.deepEqual(await service.saveDiary({date,entries:[{studentId:kid.id}]},asTeacher),{saved:0,removed:1});

  // Health: the direction edits the record (audited); teachers record infirmary visits only.
  await assert.rejects(service.updateHealthProfile(kid.id,{allergies:'Arachide'},asTeacher),/direction/);
  const health=await service.updateHealthProfile(kid.id,{allergies:'Arachide',bloodGroup:'O+'},admin);assert.equal(health.allergies,'Arachide');
  const audit=await db.businessAudit.findFirst({where:{action:'PRESCHOOL_HEALTH_PROFILE_UPDATED',entityId:kid.id}});assert.equal(JSON.parse(audit.details).before.allergies,null);
  await service.createHealthLog({studentId:kid.id,reason:'Chute dans la cour',care:'Désinfection',parentNotified:true},asTeacher);
  await assert.rejects(service.createHealthLog({studentId:kid.id,reason:'X',occurredAt:'2099-01-01T10:00:00Z'},asTeacher),/Date invalide/);
  assert.equal((await service.healthLogs(kid.id,asTeacher)).length,1);assert.equal((await service.healthLogs(kid.id,asOther)).length,0);
  console.log('PASS preschool: maternelle scope, teacher classes, family privacy, pick-up register, notebook for parents and guardians, health record');
 }finally{
  const ids=[kid?.id,big?.id].filter(Boolean);
  await db.businessAudit.deleteMany({where:{actorId:{in:[admin.userId,gate.userId,asTeacher.userId]}}});
  if(ids.length)await db.student.deleteMany({where:{id:{in:ids}}});
  await db.parent.deleteMany({where:{id:{in:[parent?.id,uncleParent?.id].filter(Boolean)}}});
  await db.classroom.deleteMany({where:{id:{in:[ps?.id,ci?.id].filter(Boolean)}}});
  if(teacher)await db.user.delete({where:{id:teacher.id}});
  if(createdYear)await db.academicYear.delete({where:{id:year.id}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
