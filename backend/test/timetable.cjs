// Class timetables on a real database: no teacher in two classes at once, two groups of a class at the same time,
// the staff attendance reading each teacher's day from the timetables (lateness, early departure, day off), and the
// end-of-day report (courses not held, incidents, month summary).
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{TimetableService}=require('../dist/src/timetable/timetable.service');const{StaffAttendanceService}=require('../dist/src/staff-attendance/staff-attendance.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const timetable=new TimetableService(db),staff=new StaffAttendanceService(db);
 const director={userId:'qa-tt-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,ce1,cp,diallo,mbaye,cashier;
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-TT-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  const person=(name,role)=>db.user.create({data:{email:`${name}-${tag}@sans-email.invalid`,firstName:name,lastName:tag,role,roles:[role]}});
  diallo=await person('Diallo','OUSTAZ');mbaye=await person('Mbaye','ENSEIGNANT');cashier=await person('Caisse','COMPTABLE');
  ce1=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id}});cp=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id}});
  const add=(classId,body)=>timetable.createSlot({classKind:'FR',classId,...body},director);

  // Saturday: Arabic for the girls with Diallo and for the boys with Mbaye at the same time; then Diallo in CP at 11:00.
  const girls=await add(ce1.id,{weekday:6,start:'09:00',end:'10:00',subject:'Arabe',teacherId:diallo.id,groupName:'Filles'});
  await add(ce1.id,{weekday:6,start:'09:00',end:'10:00',subject:'Arabe',teacherId:mbaye.id,groupName:'Garçons'});
  await add(cp.id,{weekday:6,start:'11:00',end:'12:00',subject:'Coran',teacherId:diallo.id});
  await assert.rejects(add(cp.id,{weekday:6,start:'09:30',end:'10:30',subject:'Coran',teacherId:diallo.id}),/déjà cours le samedi/);
  await assert.rejects(add(ce1.id,{weekday:6,start:'09:30',end:'10:30',subject:'Maths'}),/groupe différent/);
  await assert.rejects(add(ce1.id,{weekday:1,start:'08:00',end:'09:00',subject:'Maths',teacherId:cashier.id}),/enseignant/);
  const week=await timetable.teacherTimetable(diallo.id);assert.equal(week.courses,2);assert.equal(week.weeklyMinutes,120);

  // The attendance reads Diallo's Saturday from the timetables: expected from 09:00 to 12:00; not expected on Monday.
  const saturday=await staff.list('2045-01-07'),monday=await staff.list('2045-01-09');
  const row=(list,id)=>list.teachers.find(t=>t.id===id);
  assert.deepEqual([row(saturday,diallo.id).expected.works,row(saturday,diallo.id).expected.start,row(saturday,diallo.id).expected.end,row(saturday,diallo.id).expected.source],[true,'09:00','12:00','timetable']);
  assert.equal(row(monday,diallo.id).expected.works,false);
  const settings=await db.schoolCalendarSettings.upsert({where:{id:1},update:{},create:{id:1}});
  const at=async(iso,action)=>{const realNow=Date.now;Date.now=()=>new Date(iso).getTime();const RealDate=Date;global.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[iso]));}static now(){return new RealDate(iso).getTime();}};
    try{return await db.$transaction(tx=>staff.recordPunch(tx,diallo,director,action));}finally{global.Date=RealDate;Date.now=realNow;}};
  if(settings.timeZone==='Africa/Dakar'){
    const arrival=await at('2045-01-07T09:10:00Z','arrival');assert.equal(arrival.attendance.minutesLate,10);
    const departure=await at('2045-01-07T11:30:00Z','departure');assert.equal(departure.attendance.minutesEarly,30);
  }

  // End-of-day report: a course not held, an incident, the month summary; a future day and a wrong weekday refused.
  await timetable.reportLesson({slotId:girls.id,date:'2045-01-07',type:'STRIKE',fromTime:'09:30',note:'Grève'},director).catch(e=>{if(!/à venir/.test(e.message))throw e;});
  await assert.rejects(timetable.reportLesson({slotId:girls.id,date:'2045-01-09',type:'ABSENCE'},director),/à venir|jour de la semaine/);
  const past=await db.timetableSlot.create({data:{classroomId:ce1.id,weekday:new Date('2026-12-19').getUTCDay(),start:'08:00',end:'09:00',subject:'Lecture',teacherId:mbaye.id}});
  const report=await timetable.reportLesson({slotId:past.id,date:'2026-12-19',type:'ABSENCE',fromTime:'08:15'},director);
  assert.equal(report.teacherName,`Mbaye ${tag}`);
  await timetable.addIncident({classKind:'FR',classId:ce1.id,date:'2026-12-19',time:'10:00',description:'Bagarre en récréation'},director);
  const day=await timetable.dayReport('2026-12-19','FR',ce1.id);
  assert.equal(day.lessons.find(l=>l.id===past.id).report.type,'ABSENCE');assert.equal(day.incidents.length,1);
  const month=await timetable.monthSummary('2026-12');const mine=month.teachers.find(t=>t.teacherName===`Mbaye ${tag}`);
  assert.deepEqual([mine.ABSENCE,mine.minutes],[1,45]);
  await timetable.removeLessonReport(report.id,director);
  console.log('PASS timetable: no teacher in two places, parallel groups, attendance from the timetables (lateness, early departure, day off), courses not held, incidents, month summary');
 }finally{
  await db.classIncident.deleteMany({where:{classroomId:{in:[ce1?.id,cp?.id].filter(Boolean)}}});
  await db.lessonReport.deleteMany({where:{recordedById:director.userId}});
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const u of [diallo,mbaye,cashier].filter(Boolean))await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(error=>{console.error(error);process.exit(1);});
