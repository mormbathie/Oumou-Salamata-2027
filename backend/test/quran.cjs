// Halkhas and Quran memorization on a real database: the direction manages the halkhas and entrusts them to an
// oustaz; the oustaz follows only the pupils of his halkhas, a teacher only those of his classes, a parent only the
// sheet of his own child (also as another responsible person); every change is recorded.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{QuranMemorizationService}=require('../dist/src/islamic/quran-memorization.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag='qa'+randomUUID().slice(0,8),service=new QuranMemorizationService(db);
 const admin={userId:'kc-qa-'+tag,username:'qa-'+tag,firstName:'Admin',lastName:tag,roles:['ADMIN']};
 const oustazUser={userId:'kc-ou-'+tag,username:'ou-'+tag,firstName:'Oustaz',lastName:tag,roles:['OUSTAZ']};
 const teacherMail=`prof-${tag}@example.test`,asTeacher={userId:'kc-t-'+tag,username:'t-'+tag,email:teacherMail,roles:['ENSEIGNANT']};
 const mother=`mere-${tag}@example.test`,uncle=`oncle-${tag}@example.test`;
 let year,createdYear=false,oustaz,teacher,classroom,parent,second,kid,other,circleIds=[];
 try{
  year=await db.academicYear.findFirst({where:{isCurrent:true}});
  if(!year){year=await db.academicYear.create({data:{name:'QA '+tag,startDate:new Date('2026-09-01'),endDate:new Date('2027-07-31'),isCurrent:true}});createdYear=true;}
  oustaz=await db.user.create({data:{keycloakId:oustazUser.userId,email:`ou-${tag}@example.test`,firstName:'Oustaz',lastName:tag,role:'OUSTAZ',roles:['OUSTAZ']}});
  teacher=await db.user.create({data:{email:teacherMail,firstName:'Prof',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  classroom=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id,teacherId:teacher.id}});
  parent=await db.parent.create({data:{firstName:'Fatou',lastName:tag,phone:'771112233',email:mother}});
  second=await db.parent.create({data:{firstName:'Oncle',lastName:tag,phone:'772223344',email:uncle}});
  kid=await db.student.create({data:{matricule:'Q1-'+tag,firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2018-03-10'),parentId:parent.id,guardians:{create:{parentId:second.id,relation:'Oncle'}}}});
  other=await db.student.create({data:{matricule:'Q2-'+tag,firstName:'Modou',lastName:tag,gender:'MALE',dateOfBirth:new Date('2018-03-10'),enrollments:{create:{classroomId:classroom.id,academicYearId:year.id}}}});

  // Halkhas: created by the direction, names unique, archived rather than deleted.
  const a=await service.createCircle({name:'Halkha Abou Bakr '+tag},admin);circleIds.push(a.id);
  await assert.rejects(service.createCircle({name:'halkha abou bakr '+tag},admin),/déjà ce nom/);
  await assert.rejects(service.createCircle({name:'  '},admin),/obligatoire/);
  const b=await service.createCircle({name:'Halkha Omar '+tag},admin);circleIds.push(b.id);
  await service.updateCircle(b.id,{active:false},admin);
  await assert.rejects(service.assignPupils({circleId:b.id,studentIds:[kid.id]},admin),/archivée/);
  assert.deepEqual(await service.assignPupils({circleId:a.id,studentIds:[kid.id]},admin),{updated:1});
  assert.deepEqual(await service.assignPupils({circleId:a.id,studentIds:[kid.id]},admin),{updated:0},'no change, nothing recorded');
  assert.equal(await db.businessAudit.count({where:{action:'QURAN_CIRCLE_PUPILS_ASSIGNED',entityId:a.id}}),1);

  // Oustaz: sees nothing until a halkha is entrusted to him, then only its pupils.
  assert.equal((await service.overview({},oustazUser)).students.length,0);
  await assert.rejects(service.assignOustaz(teacher.id,{circleIds:[a.id]},admin),/rôle Oustaz/);
  await service.assignOustaz(oustaz.id,{circleIds:[a.id]},admin);
  assert.ok(await db.businessAudit.findFirst({where:{action:'OUSTAZ_HALKHAS_UPDATED',entityId:oustaz.id}}));
  assert.deepEqual((await service.overview({},oustazUser)).students.map(s=>s.id),[kid.id]);
  assert.deepEqual((await service.circles(oustazUser)).map(c=>c.id),[a.id]);
  await assert.rejects(service.setSurah(other.id,'1',{status:'MEMORIZED'},oustazUser),/ni dans une de vos halkhas/);

  // Memorization: statuses checked, a memorized surah gets today's date, emptying clears it.
  await assert.rejects(service.setSurah(kid.id,'115',{status:'MEMORIZED'},oustazUser),/1 à 114/);
  await assert.rejects(service.setSurah(kid.id,'1',{status:'FINI'},oustazUser),/Statut invalide/);
  await assert.rejects(service.setSurah(kid.id,'1',{status:'LEARNING',recitedAt:'2099-01-01'},oustazUser),/futur/);
  let sheet=await service.setSurah(kid.id,'114',{status:'MEMORIZED',appreciation:'TRES_BIEN'},oustazUser);
  sheet=await service.setSurah(kid.id,'1',{status:'MEMORIZED'},oustazUser);
  assert.equal(sheet.summary.memorized,2);assert.equal(sheet.summary.ayahsMemorized,13);assert.equal(sheet.summary.juzAmma,1);assert.ok(sheet.entries[0].recitedAt);
  assert.equal(sheet.student.parent,undefined,'no family data on the sheet');
  sheet=await service.setSurah(kid.id,'1',{status:null},oustazUser);assert.equal(sheet.summary.memorized,1);
  await service.setLevel(kid.id,{quranLevel:'Hizb 60'},oustazUser);
  assert.ok(await db.businessAudit.findFirst({where:{action:'STUDENT_QURAN_LEVEL_UPDATED',entityId:kid.id}}));

  // Teacher: pupils of his classes only.
  assert.deepEqual((await service.overview({},asTeacher)).students.map(s=>s.id),[other.id]);
  await service.setSurah(other.id,'112',{status:'LEARNING'},asTeacher);
  await assert.rejects(service.student(kid.id,asTeacher),/pas rattaché/);

  // Parents: main parent and other responsible person, verified e-mail only.
  for(const email of [mother,uncle])assert.equal((await service.student(kid.id,{roles:['PARENT'],email,emailVerified:true})).summary.memorized,1);
  await assert.rejects(service.student(kid.id,{roles:['PARENT'],email:mother,emailVerified:false}),/Vérifiez/);
  await assert.rejects(service.student(other.id,{roles:['PARENT'],email:mother,emailVerified:true}),/pas rattaché/);

  // Direction: everyone, filters by halkha and "without halkha".
  const all=await service.overview({quranCircleId:a.id},admin);assert.deepEqual(all.students.map(s=>s.id),[kid.id]);assert.equal(all.students[0].quranCircle.name,'Halkha Abou Bakr '+tag);
  assert.ok((await service.overview({quranCircleId:'__NONE__'},admin)).students.some(s=>s.id===other.id));
  console.log('PASS quran: halkhas managed by the direction, oustaz and teacher scopes, memorization rules, parent and guardian sheets, audits');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:{in:[admin.userId,oustazUser.userId,asTeacher.userId]}}});
  await db.student.deleteMany({where:{id:{in:[kid?.id,other?.id].filter(Boolean)}}});
  await db.parent.deleteMany({where:{id:{in:[parent?.id,second?.id].filter(Boolean)}}});
  if(classroom)await db.classroom.delete({where:{id:classroom.id}});
  await db.quranCircle.deleteMany({where:{id:{in:circleIds}}});
  await db.user.deleteMany({where:{id:{in:[oustaz?.id,teacher?.id].filter(Boolean)}}});
  if(createdYear)await db.academicYear.delete({where:{id:year.id}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
