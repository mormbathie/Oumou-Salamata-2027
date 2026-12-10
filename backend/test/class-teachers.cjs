// Several teachers per class: what another teacher of the class can open, what stays closed, and the class lists.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const ExcelJS=require('exceljs');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{StudentsService}=require('../dist/src/students/students.service');
const{AttendanceService}=require('../dist/src/attendance/attendance.service');const{GradesService}=require('../dist/src/grades/grades.service');
const{ClassListsService}=require('../dist/src/class-lists/class-lists.service');const{AcademicTransitionService}=require('../dist/src/classes/academic-transition.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),actor={userId:'qa-'+tag,username:'QA',roles:['DIRECTEUR']};
 const classes=new ClassesService(db,{findAll:async()=>[]}),students=new StudentsService(db,{studentPhoto:async()=>({})}),attendance=new AttendanceService(db),grades=new GradesService(db),lists=new ClassListsService(db),transition=new AcademicTransitionService(db);
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,next,main,arabic,other,accountant,room,otherRoom,parent,pupil,stranger;
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-CT-'+tag,startDate:new Date('2040-09-01'),endDate:new Date('2041-07-31'),isCurrent:true}});
  const user=(name,roles)=>db.user.create({data:{email:`${name}-${tag}@example.test`,firstName:name,lastName:tag,role:roles[0],roles}});
  main=await user('main',['ENSEIGNANT']);arabic=await user('arabic',['ENSEIGNANT']);other=await user('other',['ENSEIGNANT']);accountant=await user('compta',['COMPTABLE']);
  room=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id,teacherId:main.id}});
  otherRoom=await db.classroom.create({data:{name:'CM2 '+tag,level:'CM2',academicYearId:year.id,teacherId:other.id}});
  parent=await db.parent.create({data:{firstName:'Awa',lastName:tag,phone:'77'+tag.replace(/\D/g,'').padEnd(7,'1').slice(0,7)}});
  pupil=await db.student.create({data:{matricule:'QA-CT-'+tag,firstName:'Bineta',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2033-03-04'),parentId:parent.id}});
  stranger=await db.student.create({data:{matricule:'QA-CT2-'+tag,firstName:'Ousmane',lastName:tag,gender:'MALE',dateOfBirth:new Date('2030-03-04')}});
  await db.enrollment.create({data:{studentId:pupil.id,classroomId:room.id,academicYearId:year.id}});
  await db.enrollment.create({data:{studentId:stranger.id,classroomId:otherRoom.id,academicYearId:year.id}});
  const as=u=>({roles:u.roles,email:u.email.toUpperCase()});

  // Before being added, the Arabic teacher opens nothing of the class.
  await assert.rejects(classes.findOne(room.id,as(arabic)));
  await assert.rejects(attendance.getClassAttendanceSheet(room.id,'2040-10-01',as(arabic)));
  await assert.rejects(classes.update(room.id,{coTeacherIds:[accountant.id]},actor),/introuvable/);

  await classes.update(room.id,{coTeacherIds:[arabic.id,main.id]},actor);
  assert.deepEqual((await db.classroomTeacher.findMany({where:{classroomId:room.id}})).map(r=>r.userId),[arabic.id],'main teacher never listed twice');
  assert.equal(await db.businessAudit.count({where:{action:'CLASS_TEACHERS_CHANGED',entityId:room.id,actorId:actor.userId}}),1);

  // The Arabic teacher now has the class, its pupils, attendance and grades; e-mail case does not matter.
  assert.deepEqual((await classes.findAll(as(arabic))).map(c=>c.id),[room.id]);
  const opened=await classes.findOne(room.id,as(arabic));assert.equal(opened.coTeachers[0].user.id,arabic.id);
  assert.equal(opened.enrollments[0].student.parent,undefined,'no family in the class for a teacher');
  assert.deepEqual((await students.findAll({},as(arabic))).map(s=>s.id),[pupil.id]);
  const record=await students.findOne(pupil.id,as(arabic));assert.equal(record.parent,null);assert.equal(record.parentId,null);
  await assert.rejects(students.findOne(stranger.id,as(arabic)));
  await attendance.getClassAttendanceSheet(room.id,'2040-10-01',as(arabic));
  await assert.rejects(attendance.getAttendanceStats({classroomId:otherRoom.id},as(arabic)));
  await grades.getClassReportCards(room.id,'TRIMESTRE_1',year.id,as(arabic));
  await assert.rejects(grades.getClassReportCards(otherRoom.id,'TRIMESTRE_1',year.id,as(arabic)));
  // The main teacher keeps everything.
  assert.deepEqual((await classes.findAll(as(main))).map(c=>c.id),[room.id]);

  // Class lists: teacher sees only taught classes, never families; accountant sees all with families.
  const mine=await lists.lists({},as(arabic));assert.deepEqual(mine.map(l=>l.id),[room.id]);
  assert.equal(mine[0].teacher,`main ${tag}, arabic ${tag}`);assert.equal(mine[0].students[0].parentPhone,'');
  await assert.rejects(lists.lists({classId:otherRoom.id},as(arabic)),/non accessible/);
  const all=(await lists.lists({},as(accountant))).filter(l=>[room.id,otherRoom.id].includes(l.id));
  assert.deepEqual(all.map(l=>l.id),[room.id,otherRoom.id],'CP before CM2');assert.equal(all[0].students[0].parentPhone,parent.phone);
  const book=new ExcelJS.Workbook();await book.xlsx.load(await lists.workbook({classId:room.id,columns:'index,lastName,parentPhone'},as(arabic)));
  assert.equal(book.worksheets.length,1);assert.equal(book.worksheets[0].getCell('C6').value,null,'no parent column for a teacher');

  // Moving to the next year keeps the other teachers of the class.
  next=await transition.prepare({name:'2041-2042',startDate:'2041-09-01',endDate:'2042-07-31'},actor);
  const copied=await db.classroom.findFirst({where:{academicYearId:next.id,name:room.name},include:{coTeachers:true}});
  assert.equal(copied.teacherId,main.id);assert.deepEqual(copied.coTeachers.map(r=>r.userId),[arabic.id]);

  // Removing the teacher closes the class again.
  await classes.update(room.id,{coTeacherIds:[]},actor);
  await assert.rejects(classes.findOne(room.id,as(arabic)));
  assert.deepEqual(await students.findAll({},as(arabic)),[]);
  console.log('PASS: other teachers of a class open its pupils, attendance, grades and lists without families, follow the year change, and lose access when removed');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:actor.userId}});
  for(const y of [next,year].filter(Boolean))await db.academicYear.delete({where:{id:y.id}});
  for(const s of [pupil,stranger].filter(Boolean))await db.student.delete({where:{id:s.id}});
  if(parent)await db.parent.delete({where:{id:parent.id}});
  for(const u of [main,arabic,other,accountant].filter(Boolean))await db.user.delete({where:{id:u.id}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
