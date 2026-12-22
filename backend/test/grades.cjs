// Grades with a barème per subject (ressources /40, compétences /20…), numbered assessments that replace
// instead of piling up, and a report card made from the compositions only, averaged on 10.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{ArabicClassesService}=require('../dist/src/classes/arabic-classes.service');const{GradesService}=require('../dist/src/grades/grades.service');const{StudentsService}=require('../dist/src/students/students.service');const{ClassListsService}=require('../dist/src/class-lists/class-lists.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const classes=new ClassesService(db,{findAll:async()=>[]}),grades=new GradesService(db),arabic=new ArabicClassesService(db);
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,room,teacher,oustaz,cpRoom,pupils=[],subjects=[];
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

  // Arabic: a CI Arabic class taught by another teacher, with Awa (CE1 in French) and Fatou (CP in French).
  oustaz=await db.user.create({data:{email:`ar-${tag}@sans-email.invalid`,firstName:'Oustaz',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  cpRoom=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id}});
  const fatou=await db.student.create({data:{matricule:`QA-GR-Fatou-${tag}`,firstName:'Fatou',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2036-01-01')}});pupils.push(fatou);
  await db.enrollment.create({data:{studentId:fatou.id,classroomId:cpRoom.id,academicYearId:year.id}});
  const asOustaz={roles:['ENSEIGNANT'],email:oustaz.email.toUpperCase()};
  await assert.rejects(arabic.create({name:'CI arabe',level:'CI',teacherId:'nobody'}),/Enseignant introuvable/);
  const ci=await arabic.create({name:'CI arabe',level:'ci',teacherId:oustaz.id});
  assert.equal(ci.level,'CI');await assert.rejects(arabic.create({name:'CI arabe',level:'CI'}),/existe déjà/);
  const stray=await db.student.create({data:{matricule:`QA-GR-Stray-${tag}`,firstName:'Sans',lastName:tag,gender:'MALE',dateOfBirth:new Date('2036-01-01')}});pupils.push(stray);
  await assert.rejects(arabic.setStudents(ci.id,[awa.id,stray.id]),/pas inscrit/);
  assert.deepEqual(await arabic.setStudents(ci.id,[awa.id,fatou.id]),{count:2,left:0,joined:2});
  const listed=(await arabic.pupils()).filter(p=>p.lastName===tag);
  assert.deepEqual(listed.map(p=>[p.firstName,p.frenchClass,p.arabicClass]),[['Awa','CE1 '+tag,'CI arabe'],['Modou','CE1 '+tag,null],['Fatou','CP '+tag,'CI arabe']].sort((a,b)=>a[1].localeCompare(b[1],'fr')||0));
  const detail=await arabic.get(ci.id,asOustaz);
  assert.deepEqual(detail.students.map(p=>[p.firstName,p.frenchClass]).sort(),[['Awa','CE1 '+tag],['Fatou','CP '+tag]]);

  // Each teacher reaches only their own classes: the CE1 teacher does not open the Arabic class, the oustaz sees only his.
  assert.deepEqual((await arabic.list(asOustaz)).map(c=>c.id),[ci.id]);assert.deepEqual(await arabic.list(as),[]);
  await assert.rejects(arabic.get(ci.id,as),/ne vous est pas affectée/);
  const quran=await classes.createSubject({name:'القرآن',code:`AR-CI-QURAN-${tag}`,maxScore:10,level:'CI',track:'AR',sortOrder:1});
  const fiqh=await classes.createSubject({name:'الفقه',code:`AR-CI-FIQH-${tag}`,maxScore:10,level:'CI',track:'ar',sortOrder:2});subjects.push(quran,fiqh);
  assert.equal(fiqh.track,'AR');await assert.rejects(classes.createSubject({name:'X',code:`X2-${tag}`,track:'EN'}),/Langue/);
  const saveAr=(subject,examType,marks,who=asOustaz)=>grades.recordBatchGrades({arabicClassId:ci.id,subjectId:subject.id,term:'TRIMESTRE_1',examType,grades:marks},who);
  await assert.rejects(saveAr(quran,'COMPOSITION_1',[{studentId:awa.id,score:9}],as),/ne vous est pas affectée/);
  await assert.rejects(saveAr(res,'COMPOSITION_1',[{studentId:awa.id,score:9}]),/matière de français/);
  await assert.rejects(save(quran,'COMPOSITION_1',[{studentId:awa.id,score:9}]),/matière d’arabe/);
  await assert.rejects(saveAr(quran,'COMPOSITION_1',[{studentId:modou.id,score:9}]),/pas dans cette classe d’arabe/);

  // Awa 9/10 + 6/10 = 15/20 → 7.5; Fatou 10/10 + 9/10 = 19/20 → 9.5. Each mark keeps the pupil's French class.
  await saveAr(quran,'COMPOSITION_1',[{studentId:awa.id,score:9},{studentId:fatou.id,score:10}]);
  await saveAr(fiqh,'COMPOSITION_1',[{studentId:awa.id,score:6},{studentId:fatou.id,score:9}]);
  await saveAr(fiqh,'DEVOIR_1',[{studentId:awa.id,score:1}]);
  assert.equal((await db.grade.findFirst({where:{studentId:fatou.id,subjectId:quran.id}})).classroomId,cpRoom.id);
  assert.equal((await grades.getGrades({arabicClassId:ci.id,subjectId:quran.id,term:'TRIMESTRE_1'},asOustaz)).length,2);
  assert.equal((await grades.getGrades({classroomId:room.id,term:'TRIMESTRE_1'},as)).filter(g=>g.track==='AR').length,0,'Arabic marks never show in the French class');

  // Arabic report cards: ranked within the Arabic class; Awa keeps her French report card unchanged.
  assert.equal((await grades.generateClassReportCards(undefined,'TRIMESTRE_1',undefined,asOustaz,ci.id)).count,2);
  const arCards=await grades.getClassReportCards(undefined,'TRIMESTRE_1',undefined,asOustaz,ci.id);
  assert.deepEqual(arCards.map(c=>[c.studentId,c.rank,c.overallAverage,c.track]),[[fatou.id,1,9.5,'AR'],[awa.id,2,7.5,'AR']]);
  const arCard=await grades.getReportCardDetails(awa.id,undefined,'TRIMESTRE_1',undefined,asOustaz,ci.id);
  assert.deepEqual(arCard.subjectBreakdown.map(l=>[l.subjectName,l.score]),[['القرآن',9],['الفقه',6]]);assert.equal(arCard.otherAssessments.length,1);
  const frCard=await grades.getReportCardDetails(awa.id,room.id,'TRIMESTRE_1',year.id,as);
  assert.equal(frCard.overallAverage,7.57);assert.equal(frCard.subjectBreakdown.length,3);
  assert.deepEqual((await grades.getClassReportCards(room.id,'TRIMESTRE_1',year.id,as)).map(c=>c.studentId),[awa.id,modou.id]);

  // The oustaz sees his pupils in the pupil list, their files and the class lists, not the other pupils.
  const students=new StudentsService(db,{studentPhoto:async()=>({})}),lists=new ClassListsService(db);
  assert.deepEqual((await students.findAll({},asOustaz)).map(p=>p.firstName).sort(),['Awa','Fatou']);
  assert.equal((await students.findOne(fatou.id,asOustaz)).id,fatou.id);await assert.rejects(students.findOne(modou.id,asOustaz));
  assert.deepEqual((await students.findAll({},as)).map(p=>p.firstName).sort(),['Awa','Modou'],'the French teacher keeps only his class');
  const arList=(await lists.lists({},asOustaz));assert.deepEqual(arList.map(l=>l.name),['CI arabe']);
  assert.deepEqual(arList[0].students.map(p=>[p.firstName,p.classroom]).sort(),[['Awa','CE1 '+tag],['Fatou','CP '+tag]]);
  assert.deepEqual((await lists.lists({},as)).map(l=>l.name),['CE1 '+tag]);

  // Leaving the Arabic class: the pupil is no longer offered there.
  assert.deepEqual(await arabic.setStudents(ci.id,[fatou.id]),{count:1,left:1,joined:1});
  assert.equal((await db.student.findUnique({where:{id:awa.id}})).arabicClassId,null);
  // The direction locks the marks of a class for a term: nobody changes them (teacher or direction) until unlocked.
  const boss={userId:randomUUID(),username:'qa.directeur.'+tag,firstName:'Direction',lastName:tag,roles:['DIRECTEUR']};
  assert.deepEqual(await grades.lockState({classroomId:room.id,term:'TRIMESTRE_1'},as),{locked:false});
  const lockedState=await grades.setLock({classroomId:room.id,term:'TRIMESTRE_1',locked:true},boss);
  assert.equal(lockedState.locked,true);assert.equal(lockedState.lockedByName,'Direction '+tag);
  assert.equal((await grades.lockState({classroomId:room.id,term:'TRIMESTRE_1'},as)).locked,true,'the teacher sees the lock');
  await assert.rejects(save(song,'COMPOSITION_1',[{studentId:awa.id,score:10}]),/verrouillées/);
  await assert.rejects(grades.recordBatchGrades({classroomId:room.id,subjectId:song.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:awa.id,score:10}]},boss),/verrouillées/);
  await assert.rejects(grades.recordGrade({studentId:awa.id,subjectId:song.id,classroomId:room.id,term:'TRIMESTRE_1',score:1},as),/verrouillées/);
  assert.equal((await db.grade.findFirst({where:{subjectId:song.id,studentId:awa.id,examType:'COMPOSITION_1'}})).score,8,'the locked mark is unchanged');
  assert.equal((await save(song,'DEVOIR_1',[{studentId:awa.id,score:7}]).catch(e=>e)).status,403,'a lock is per term, refused for any assessment of the term');
  assert.equal((await grades.generateReportCard(awa.id,room.id,'TRIMESTRE_1',year.id,as)).totalScore,53,'report cards are still made from locked marks');
  assert.equal((await grades.recordBatchGrades({classroomId:room.id,subjectId:song.id,term:'TRIMESTRE_2',examType:'DEVOIR_1',grades:[{studentId:awa.id,score:4}]},as)).count,1,'another term stays open');
  await assert.rejects(grades.setLock({classroomId:room.id,term:'TRIMESTRE_9',locked:true},boss),/Trimestre invalide/);
  assert.equal((await grades.setLock({classroomId:room.id,term:'TRIMESTRE_1',locked:false},boss)).locked,false);
  assert.equal((await save(song,'COMPOSITION_1',[{studentId:awa.id,score:8}])).count,1,'unlocked: the teacher can change the marks again');
  assert.deepEqual((await db.businessAudit.findMany({where:{entityId:`FR:${room.id}:${year.id}:TRIMESTRE_1`},orderBy:{createdAt:'asc'}})).map(a=>a.action),['GRADES_LOCKED','GRADES_UNLOCKED']);
  // An Arabic class is locked on its own.
  await grades.setLock({arabicClassId:ci.id,term:'TRIMESTRE_1',locked:true},boss);
  await assert.rejects(saveAr(quran,'COMPOSITION_1',[{studentId:fatou.id,score:10}]),/verrouillées/);
  assert.equal((await save(song,'COMPOSITION_1',[{studentId:awa.id,score:8}])).count,1,'the French class is not locked by the Arabic one');
  await grades.setLock({arabicClassId:ci.id,term:'TRIMESTRE_1',locked:false},boss);
  await db.businessAudit.deleteMany({where:{actorId:boss.userId}});

  // A subject is deleted only while it has no mark (so no mark is ever lost with it).
  await assert.rejects(classes.deleteSubject(song.id,boss),/note\(s\) saisie\(s\)/);
  const mistake=await classes.createSubject({name:'صرف',code:`AR-CP-SARF-${tag}`,maxScore:10,level:'CP',track:'AR'});
  assert.deepEqual(await classes.deleteSubject(mistake.id,boss),{deleted:true,name:'صرف',code:`AR-CP-SARF-${tag}`});
  assert.equal(await db.subject.count({where:{id:mistake.id}}),0);
  await assert.rejects(classes.deleteSubject(mistake.id,boss),/introuvable/);
  assert.equal((await db.businessAudit.findFirst({where:{entityId:mistake.id}})).action,'SUBJECT_DELETED');
  await db.businessAudit.deleteMany({where:{actorId:boss.userId}});
  console.log('PASS: the direction locks and unlocks the marks of a class for a term; a subject without marks can be deleted');
  console.log('PASS: Arabic classes independent of the French class, Arabic subjects and report cards ranked in the Arabic class');
  console.log('PASS: subjects have a barème, assessments are numbered and replaced not doubled, report cards come from compositions on 10');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const p of pupils)await db.student.delete({where:{id:p.id}});
  for(const s of subjects)await db.subject.delete({where:{id:s.id}}).catch(()=>{});
  for(const u of [teacher,oustaz].filter(Boolean))await db.user.delete({where:{id:u.id}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
