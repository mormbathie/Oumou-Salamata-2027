// Roll call of the Arabic classes: the class's teacher calls the whole class, the teacher of a group (e.g. the boys of
// Moyenne section) calls that group only, another teacher cannot; the records stay apart from the French class's and
// appear in the pupil's attendance history.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ArabicClassesService}=require('../dist/src/classes/arabic-classes.service');const{ArabicClassGroupsService}=require('../dist/src/classes/arabic-class-groups.service');
const{AttendanceService}=require('../dist/src/attendance/attendance.service');const{StudentsService}=require('../dist/src/students/students.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const arabic=new ArabicClassesService(db),groups=new ArabicClassGroupsService(db),attendance=new AttendanceService(db),students=new StudentsService(db,{});
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,users=[],pupils=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-ATT-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  const user=async n=>{const u=await db.user.create({data:{email:`${n}-${tag}@sans-email.invalid`,firstName:n,lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});users.push(u);return u;};
  const main=await user('titulaire'),boys=await user('garcons'),other=await user('autre');
  const room=await db.classroom.create({data:{name:'MS '+tag,level:'MS',academicYearId:year.id}});
  const add=async(name,gender)=>{const p=await db.student.create({data:{matricule:`QA-ATT-${name}-${tag}`,firstName:name,lastName:tag,gender,dateOfBirth:new Date('2040-01-01')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  const awa=await add('Awa','FEMALE'),modou=await add('Modou','MALE');
  const ar=await arabic.create({name:'MS arabe '+tag,level:'MS',teacherId:main.id});
  await arabic.setStudents(ar.id,[awa.id,modou.id]);
  await groups.splitByGender(ar.id,director);
  const boysGroup=await db.arabicClassGroup.findFirst({where:{arabicClassId:ar.id,gender:'MALE'}});
  await db.arabicClassGroup.update({where:{id:boysGroup.id},data:{teacherId:boys.id}});
  const as=u=>({roles:['ENSEIGNANT'],email:u.email,userId:u.id,firstName:u.firstName,lastName:u.lastName});
  const names=sheet=>sheet.students.map(r=>r.student.firstName).sort();

  // The group's teacher finds the class in their list and calls the boys only.
  assert.ok((await arabic.list(as(boys))).some(c=>c.id===ar.id));
  assert.deepEqual(names(await attendance.getArabicSheet(ar.id,'2044-10-01',as(boys))),['Modou']);
  assert.deepEqual(names(await attendance.getArabicSheet(ar.id,'2044-10-01',as(main))),['Awa','Modou'],'the class teacher leading no group calls the whole class');
  assert.deepEqual(names(await attendance.getArabicSheet(ar.id,'2044-10-01',director)),['Awa','Modou']);
  await assert.rejects(attendance.getArabicSheet(ar.id,'2044-10-01',as(other)),/pas affectée/);
  await assert.rejects(attendance.saveArabicSheet({arabicClassId:ar.id,date:'2044-10-01',records:[{studentId:awa.id,status:'PRESENT'}]},as(boys)),/pas dans cette classe/);

  const saved=await attendance.saveArabicSheet({arabicClassId:ar.id,date:'2044-10-01',records:[{studentId:modou.id,status:'ABSENT',reason:'malade'}]},as(boys));
  assert.equal(saved.students[0].status,'ABSENT');
  await attendance.saveArabicSheet({arabicClassId:ar.id,date:'2044-10-01',records:[{studentId:modou.id,status:'LATE'}]},as(boys));
  assert.equal(await db.arabicAttendance.count({where:{studentId:modou.id}}),1,'saved again: one record');
  assert.equal(await db.attendance.count({where:{studentId:modou.id}}),0,'apart from the French roll call');
  const file=await students.findOne(modou.id,{roles:['ADMIN']});
  assert.ok(file.attendances.some(a=>a.classroom.name==='MS arabe '+tag&&a.status==='LATE'));
  console.log('PASS: Arabic roll call — class teacher, group teacher (own group only), refused to others; kept apart and shown in the pupil’s history');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  for(const u of users)await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1);});
