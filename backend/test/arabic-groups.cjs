// An Arabic class shared by two teachers: the girls with one, the boys with the other. Each teacher sees, lists,
// marks and ranks only their own group; pupils placed in the Arabic class join the group of their sex.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{ArabicClassesService}=require('../dist/src/classes/arabic-classes.service');const{ArabicClassGroupsService}=require('../dist/src/classes/arabic-class-groups.service');
const{GradesService}=require('../dist/src/grades/grades.service');const{StudentsService}=require('../dist/src/students/students.service');const{ClassListsService}=require('../dist/src/class-lists/class-lists.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const classes=new ClassesService(db,{findAll:async()=>[]}),arabic=new ArabicClassesService(db),groups=new ArabicClassGroupsService(db),grades=new GradesService(db),lists=new ClassListsService(db);
 const students=new StudentsService(db,{studentPhoto:async()=>({})});
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,room,oustaz,oustaza,pupils=[],subject;
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-ARG-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  oustaz=await db.user.create({data:{email:`oustaz-${tag}@sans-email.invalid`,firstName:'Oustaz',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  oustaza=await db.user.create({data:{email:`oustaza-${tag}@sans-email.invalid`,firstName:'Oustaza',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  room=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id}});
  const add=async(name,gender)=>{const p=await db.student.create({data:{matricule:`QA-ARG-${name}-${tag}`,firstName:name,lastName:tag,gender,dateOfBirth:new Date('2037-01-01')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  const awa=await add('Awa','FEMALE'),binta=await add('Binta','FEMALE'),modou=await add('Modou','MALE'),ousmane=await add('Ousmane','MALE'),fatou=await add('Fatou','FEMALE');
  const ar=await arabic.create({name:'CE1 arabe '+tag,level:'CE1',teacherId:oustaz.id});
  await arabic.setStudents(ar.id,[awa.id,binta.id,modou.id,ousmane.id]);
  const asOustaz={roles:['ENSEIGNANT'],email:oustaz.email},asOustaza={roles:['ENSEIGNANT'],email:oustaza.email.toUpperCase()};
  const names=rows=>rows.map(p=>p.firstName).sort();

  // Before any group the Oustaza does not reach the class at all.
  await assert.rejects(arabic.get(ar.id,asOustaza),/pas affectée/);

  // Split by sex; the girls go to the Oustaza, the boys stay with the class's Oustaz.
  let view=await groups.splitByGender(ar.id,director);
  assert.deepEqual(view.groups.map(g=>[g.name,g.count]),[['Filles',2],['Garçons',2]]);
  const girls=view.groups.find(g=>g.gender==='FEMALE'),boys=view.groups.find(g=>g.gender==='MALE');
  view=await groups.save(ar.id,{groups:[{id:girls.id,name:'Filles',gender:'FEMALE',teacherId:oustaza.id},{id:boys.id,name:'Garçons',gender:'MALE',teacherId:oustaz.id}]},director);
  assert.deepEqual(view.groups.map(g=>[g.name,g.teacherName]),[['Filles',`Oustaza ${tag}`],['Garçons',`Oustaz ${tag}`]]);

  // Each teacher sees only their group: the class, its count, the pupils, the class lists, a pupil's file.
  assert.deepEqual(names((await arabic.get(ar.id,asOustaza)).students),['Awa','Binta']);
  assert.deepEqual(names((await arabic.get(ar.id,asOustaz)).students),['Modou','Ousmane']);
  assert.deepEqual(names((await arabic.get(ar.id,director)).students),['Awa','Binta','Modou','Ousmane']);
  const mine=await arabic.list(asOustaza);assert.deepEqual(mine.map(c=>[c.id,c._count.students,c.groups.map(g=>g.name)]),[[ar.id,2,['Filles']]]);
  assert.deepEqual(names(await students.findAll({},asOustaza)),['Awa','Binta']);
  assert.equal((await students.findOne(awa.id,asOustaza)).id,awa.id);await assert.rejects(students.findOne(modou.id,asOustaza));
  assert.deepEqual(names((await lists.lists({},asOustaza)).find(l=>l.id===ar.id).students),['Awa','Binta']);

  // Marks: each marks their group only; report cards are ranked within each group.
  subject=await classes.createSubject({name:'Coran '+tag,code:`AR-${tag}`,maxScore:10,level:'CE1',track:'AR'});
  const save=(who,marks)=>grades.recordBatchGrades({arabicClassId:ar.id,subjectId:subject.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:marks},who);
  await assert.rejects(save(asOustaza,[{studentId:modou.id,score:5}]),/pas dans cette classe d’arabe/);
  await save(asOustaza,[{studentId:awa.id,score:6},{studentId:binta.id,score:8}]);
  await save(asOustaz,[{studentId:modou.id,score:9},{studentId:ousmane.id,score:4}]);
  assert.deepEqual((await grades.getGrades({arabicClassId:ar.id},asOustaza)).map(g=>g.student.firstName).sort(),['Awa','Binta']);
  assert.equal((await grades.generateClassReportCards(undefined,'TRIMESTRE_1',year.id,asOustaza,ar.id)).count,2,'the Oustaza makes her group only');
  await grades.generateClassReportCards(undefined,'TRIMESTRE_1',year.id,director,ar.id);
  const cards=await db.reportCard.findMany({where:{arabicClassId:ar.id,term:'TRIMESTRE_1'},include:{student:true}});
  assert.deepEqual(Object.fromEntries(cards.map(c=>[c.student.firstName,[c.rank,c.classAverage]])),{Binta:[1,7],Awa:[2,7],Modou:[1,6.5],Ousmane:[2,6.5]});
  assert.deepEqual(names((await grades.getClassReportCards(undefined,'TRIMESTRE_1',year.id,asOustaz,ar.id)).map(c=>c.student)),['Modou','Ousmane']);
  await assert.rejects(grades.getReportCardDetails(awa.id,undefined,'TRIMESTRE_1',year.id,asOustaz,ar.id),/votre groupe/);

  // A girl placed in the Arabic class joins the girls; a pupil leaving it loses their group.
  await arabic.setStudents(ar.id,[awa.id,binta.id,modou.id,ousmane.id,fatou.id]);
  assert.equal((await db.student.findUnique({where:{id:fatou.id}})).arabicGroupId,girls.id);
  await arabic.setStudents(ar.id,[awa.id,modou.id,ousmane.id,fatou.id]);
  assert.equal((await db.student.findUnique({where:{id:binta.id}})).arabicGroupId,null);
  await groups.assign(ar.id,{enrollmentIds:[fatou.id],groupId:boys.id},director);
  assert.ok(names((await arabic.get(ar.id,asOustaz)).students).includes('Fatou'));

  // Removing the groups gives the whole class back to its Oustaz; the Oustaza no longer reaches it.
  await groups.save(ar.id,{groups:[]},director);
  assert.equal((await arabic.get(ar.id,asOustaz)).students.length,4);await assert.rejects(arabic.get(ar.id,asOustaza),/pas affectée/);
  console.log('PASS: Arabic class groups — each teacher sees, lists, marks and ranks only their group; pupils joining go to the group of their sex');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  if(subject)await db.subject.delete({where:{id:subject.id}}).catch(()=>{});
  for(const u of [oustaz,oustaza].filter(Boolean))await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
