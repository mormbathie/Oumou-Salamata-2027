// The English teacher of CI, CP, CE1: another teacher of each class who marks only "Anglais" there. They see and
// enter English marks only and make no report card; the class teacher's report card counts English with the rest.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{GradesService}=require('../dist/src/grades/grades.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const classes=new ClassesService(db,{findAll:async()=>[]}),grades=new GradesService(db);
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,room,main,english,pupil,subjects=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-ANG-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  main=await db.user.create({data:{email:`main-${tag}@sans-email.invalid`,firstName:'Titulaire',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  english=await db.user.create({data:{email:`english-${tag}@sans-email.invalid`,firstName:'Anglais',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  room=await db.classroom.create({data:{name:'CI '+tag,level:'CI',academicYearId:year.id,teacherId:main.id}});
  await classes.update(room.id,{coTeacherIds:[english.id]},director);
  pupil=await db.student.create({data:{matricule:`QA-ANG-${tag}`,firstName:'Awa',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2038-01-01')}});
  await db.enrollment.create({data:{studentId:pupil.id,classroomId:room.id,academicYearId:year.id}});
  const maths=await classes.createSubject({name:'Maths '+tag,code:`MA-${tag}`,maxScore:40,level:'CI'});subjects.push(maths);
  const ang=await classes.createSubject({name:'Anglais '+tag,code:`AN-${tag}`,maxScore:10,level:'CI'});subjects.push(ang);
  const asMain={roles:['ENSEIGNANT'],email:main.email},asEnglish={roles:['ENSEIGNANT'],email:english.email.toUpperCase()};
  const save=(who,subject,score)=>grades.recordBatchGrades({classroomId:room.id,subjectId:subject.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:pupil.id,score}]},who);

  // The subject must exist for the level; only another teacher of the class can be limited.
  await assert.rejects(classes.setTeacherSubject(room.id,english.id,'Latin',director),/n’existe pas/);
  await assert.rejects(classes.setTeacherSubject(room.id,main.id,'Anglais '+tag,director),/autres professeurs/);
  await classes.setTeacherSubject(room.id,english.id,'anglais '+tag.toLowerCase(),director);
  assert.equal((await db.classroomTeacher.findFirst({where:{classroomId:room.id,userId:english.id}})).subject,'Anglais '+tag,'the subject keeps its real name');
  assert.equal((await classes.findAll(asEnglish))[0].onlySubject,'Anglais '+tag);
  assert.equal((await classes.findAll(asMain))[0].onlySubject,null);

  // The English teacher marks English only, and makes or reads no report card.
  await assert.rejects(save(asEnglish,maths,30),/seulement : Anglais/);
  await save(asEnglish,ang,8);
  await save(asMain,maths,30);
  assert.deepEqual((await grades.getGrades({classroomId:room.id},asEnglish)).map(g=>g.subject.name),['Anglais '+tag],'English marks only');
  assert.deepEqual((await grades.getGrades({},asEnglish)).map(g=>g.subject.name),['Anglais '+tag]);
  assert.equal((await grades.getGrades({classroomId:room.id},asMain)).length,2,'the class teacher sees every mark');
  await assert.rejects(grades.generateClassReportCards(room.id,'TRIMESTRE_1',year.id,asEnglish),/titulaire/);
  await assert.rejects(grades.getClassReportCards(room.id,'TRIMESTRE_1',year.id,asEnglish),/titulaire/);

  // The class teacher's report card counts English: (30 + 8) / (40 + 10) × 10 = 7.6.
  await grades.generateClassReportCards(room.id,'TRIMESTRE_1',year.id,asMain);
  const card=await grades.getReportCardDetails(pupil.id,room.id,'TRIMESTRE_1',year.id,asMain);
  assert.deepEqual(card.subjectBreakdown.map(l=>[l.subjectName,l.score]),[['Anglais '+tag,8],['Maths '+tag,30]].sort());
  assert.equal(card.overallAverage,7.6);

  // Back to every subject: the teacher may mark anything in the class again.
  await classes.setTeacherSubject(room.id,english.id,null,director);
  await save(asEnglish,maths,32);
  console.log('PASS: teacher of one subject — the English teacher marks and sees English only, makes no report card; English counts on the class report card');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  if(pupil)await db.student.delete({where:{id:pupil.id}}).catch(()=>{});
  for(const s of subjects)await db.subject.delete({where:{id:s.id}}).catch(()=>{});
  for(const u of [main,english].filter(Boolean))await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
