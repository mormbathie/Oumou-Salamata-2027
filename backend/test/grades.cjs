// Grades with a barème per subject (ressources /40, compétences /20…), numbered assessments that replace
// instead of piling up, and a report card made from the compositions only, averaged on 10.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{GradesService}=require('../dist/src/grades/grades.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const classes=new ClassesService(db,{findAll:async()=>[]}),grades=new GradesService(db);
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,room,teacher,pupils=[],subjects=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-GR-'+tag,startDate:new Date('2042-09-01'),endDate:new Date('2043-07-31'),isCurrent:true}});
  teacher=await db.user.create({data:{email:`gr-${tag}@sans-email.invalid`,firstName:'Maître',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  room=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id,teacherId:teacher.id}});
  for(const name of ['Awa','Modou']){const p=await db.student.create({data:{matricule:`QA-GR-${name}-${tag}`,firstName:name,lastName:tag,gender:name==='Awa'?'FEMALE':'MALE',dateOfBirth:new Date('2035-01-01')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});}
  const[awa,modou]=pupils;const as={roles:['ENSEIGNANT'],email:teacher.email};

  // Subjects carry their barème, level, field and order; a bad barème or a used code is refused.
  const res=await classes.createSubject({name:'Mathématiques — ressources',code:`M-RES-${tag}`,maxScore:40,level:'CE1',domain:'Mathématiques',sortOrder:1});
  const comp=await classes.createSubject({name:'Mathématiques — compétences',code:`M-COMP-${tag}`,maxScore:20,level:'CE1',domain:'Mathématiques',sortOrder:2});
  const song=await classes.createSubject({name:'Récitation / chant',code:`CHANT-${tag}`,maxScore:10,level:'CE1',sortOrder:3});
  subjects=[res,comp,song];
  assert.equal(res.maxScore,40);assert.equal(res.coefficient,1);assert.equal(res.domain,'Mathématiques');
  await assert.rejects(classes.createSubject({name:'X',code:`m-res-${tag}`}),/déjà utilisé/);
  await assert.rejects(classes.createSubject({name:'X',code:`X-${tag}`,maxScore:0}),/Barème invalide/);
  assert.equal((await classes.updateSubject(song.id,{maxScore:10,sortOrder:3})).maxScore,10);

  // A mark above the barème, or an unknown kind of assessment, is refused.
  const save=(subject,examType,marks)=>grades.recordBatchGrades({classroomId:room.id,subjectId:subject.id,term:'TRIMESTRE_1',examType,grades:marks},as);
  await assert.rejects(save(comp,'COMPOSITION_1',[{studentId:awa.id,score:25}]),/hors du barème/);
  await assert.rejects(save(comp,'BAC',[{studentId:awa.id,score:5}]),/Type d’évaluation/);

  // Composition: Awa 30/40, 15/20, 8/10 = 53/70; Modou 20/40, 10/20, 5/10 = 35/70. A devoir does not count.
  await save(res,'COMPOSITION_1',[{studentId:awa.id,score:'30'},{studentId:modou.id,score:20}]);
  await save(comp,'COMPOSITION',[{studentId:awa.id,score:12},{studentId:modou.id,score:10}]);
  await save(song,'COMPOSITION_1',[{studentId:awa.id,score:8},{studentId:modou.id,score:5}]);
  await save(res,'DEVOIR_1',[{studentId:awa.id,score:2},{studentId:modou.id,score:40}]);
  await save(res,'EXERCICE_2',[{studentId:modou.id,score:39}]);

  // Saving the same assessment again replaces the mark (12 → 15); an empty mark takes it away.
  const again=await save(comp,'COMPOSITION_1',[{studentId:awa.id,score:'15'},{studentId:modou.id,score:10}]);
  assert.equal(again.count,2);assert.equal(again.removed,0);
  assert.equal(await db.grade.count({where:{subjectId:comp.id,studentId:awa.id}}),1,'never a second mark for the same assessment');
  assert.equal((await db.grade.findFirst({where:{subjectId:comp.id,studentId:awa.id}})).score,15);
  assert.equal((await db.grade.findFirst({where:{subjectId:res.id,studentId:awa.id,examType:'COMPOSITION_1'}})).maxScore,40);
  const cleared=await save(res,'EXERCICE_2',[{studentId:modou.id,score:''}]);
  assert.equal(cleared.removed,1);assert.equal(await db.grade.count({where:{examType:'EXERCICE_2',studentId:modou.id}}),0);

  // The grades of one assessment can be listed on their own.
  assert.equal((await grades.getGrades({classroomId:room.id,subjectId:res.id,term:'TRIMESTRE_1',examType:'devoir_1'},as)).length,2);

  // Report card: points / total of the barèmes × 10. Awa 53/70 → 7.57, Modou 35/70 → 5.
  const card=await grades.generateReportCard(awa.id,room.id,'TRIMESTRE_1',year.id,as);
  assert.equal(card.totalScore,53);assert.equal(card.totalMaxScore,70);assert.equal(card.overallAverage,7.57);assert.equal(card.averageOutOf,10);
  assert.deepEqual(card.subjectBreakdown.map(l=>[l.subjectName,l.score,l.maxScore]),[['Mathématiques — ressources',30,40],['Mathématiques — compétences',15,20],['Récitation / chant',8,10]]);
  assert.equal(card.otherAssessments.length,1,'the devoir is shown apart and does not count');
  await grades.generateReportCard(modou.id,room.id,'TRIMESTRE_1',year.id,as);
  const list=await grades.getClassReportCards(room.id,'TRIMESTRE_1',year.id,as);
  assert.deepEqual(list.map(c=>[c.studentId,c.rank,c.overallAverage]),[[awa.id,1,7.57],[modou.id,2,5]]);
  assert.equal(list[0].classAverage,6.29);

  // Without a composition there is no report card yet.
  await assert.rejects(grades.generateReportCard(awa.id,room.id,'TRIMESTRE_2',year.id,as),/composition/);
  console.log('PASS: subjects have a barème, assessments are numbered and replaced not doubled, report cards come from compositions on 10');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const p of pupils)await db.student.delete({where:{id:p.id}});
  for(const s of subjects)await db.subject.delete({where:{id:s.id}}).catch(()=>{});
  if(teacher)await db.user.delete({where:{id:teacher.id}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
