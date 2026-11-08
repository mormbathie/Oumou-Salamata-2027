import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { receiptTotals, registrationCycle } from './invoice-reporting';
export const registrationStates = ['ALL','PAID','PARTIAL','UNPAID','OUTSTANDING','NOT_INVOICED'];
export type RegistrationReportQuery={academicYearId?:string;classroomId?:string;karate?:string;fullDay?:string;status?:string;cycle?:string;search?:string};
@Injectable()
export class RegistrationReportService {
 constructor(private readonly prisma:PrismaService) {}
 async report(query:RegistrationReportQuery) {
  for(const [key,value] of Object.entries(query))if(value!==undefined&&(typeof value!=='string'||value.length>(key==='search'?150:100)))throw new BadRequestException('Filtre invalide.');
  for(const v of [query.karate,query.fullDay])if(v!==undefined&&!['','true','false'].includes(v))throw new BadRequestException('Filtre d’option invalide.');
  const status=query.status||'ALL',cycle=query.cycle||'';
  if(!registrationStates.includes(status)||!['','PRESCHOOL','ELEMENTARY','OTHER'].includes(cycle))throw new BadRequestException('Filtre de synthèse invalide.');
  return this.prisma.$transaction(async tx=>{
   await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
   const year=query.academicYearId?await tx.academicYear.findUnique({where:{id:query.academicYearId}}):await tx.academicYear.findFirst({where:{isCurrent:true}});
   if(!year)throw new NotFoundException('Année scolaire introuvable.');
   const raw=await tx.classroom.findMany({where:{academicYearId:year.id},select:{id:true,name:true,level:true,program:true},orderBy:[{name:'asc'},{id:'asc'}]});
   if(query.classroomId&&query.classroomId!=='UNASSIGNED'&&!raw.some(c=>c.id===query.classroomId))throw new BadRequestException('Classe étrangère à l’année sélectionnée.');
   const classes=raw.map(c=>({...c,cycle:registrationCycle(c)})).filter(c=>!cycle||c.cycle===cycle);
   const search=query.search?.trim();
   const students=await tx.student.findMany({where:{AND:[
    {OR:[{enrollments:{some:{academicYearId:year.id}}},{invoices:{some:{academicYearId:year.id,type:'REGISTRATION',cancelledAt:null}}}]},
    ...(search?search.split(/\s+/).map(word=>({OR:['firstName','lastName','matricule'].map(key=>({[key]:{contains:word,mode:'insensitive' as const}}))})):[]),
   ],...(query.karate?{karate:query.karate==='true'}:{}),...(query.fullDay?{fullDay:query.fullDay==='true'}:{})},
   select:{id:true,firstName:true,lastName:true,matricule:true,karate:true,fullDay:true,
    enrollments:{where:{academicYearId:year.id},orderBy:{id:'asc'},take:1,select:{classroom:{select:{id:true,name:true,level:true,program:true}}}},
    invoices:{where:{academicYearId:year.id,type:'REGISTRATION',cancelledAt:null},orderBy:{id:'asc'},select:{id:true,invoiceNumber:true,amount:true,balance:true,payments:{select:{amount:true,cancelledAt:true,refunds:{select:{amount:true}}}}}},
   },orderBy:[{lastName:'asc'},{firstName:'asc'},{id:'asc'}]});
   const rows=students.map(s=>{
    const c=s.enrollments[0]?.classroom;
    const invoices=s.invoices.map(i=>({...i,...receiptTotals(i),payments:undefined,status:i.balance<=0?'PAID':receiptTotals(i).grossPaid>0?'PARTIAL':'UNPAID'}));
    const sum=(key:string)=>invoices.reduce((n,i)=>n+Number(i[key]||0),0);
    const balance=sum('balance'),grossPaid=sum('grossPaid');
    return {id:s.id,name:`${s.firstName} ${s.lastName}`,matricule:s.matricule,classroomId:c?.id||null,classroom:c?.name||'Sans classe',cycle:registrationCycle(c),karate:s.karate,fullDay:s.fullDay,
     invoiced:sum('amount'),grossPaid,refunded:sum('refunded'),paid:sum('paid'),balance,
     status:!invoices.length?'NOT_INVOICED':balance<=0?'PAID':grossPaid>0?'PARTIAL':'UNPAID',invoiceCount:invoices.length,invoices};
   }).filter(r=>(!query.classroomId||(query.classroomId==='UNASSIGNED'?r.classroomId===null:r.classroomId===query.classroomId))&&(!cycle||r.cycle===cycle)&&(status==='ALL'||(status==='OUTSTANDING'?['PARTIAL','UNPAID'].includes(r.status):r.status===status)));
   const empty=()=>({students:0,payingStudents:0,paidStudents:0,invoiced:0,grossPaid:0,refunded:0,paid:0,balance:0,counts:{PAID:0,PARTIAL:0,UNPAID:0,NOT_INVOICED:0}});
   const totals=empty();
   const groups=new Map<string,{classroomId:string|null;classroom:string;cycle:string}&ReturnType<typeof empty>>();
   for(const c of classes.filter(c=>!query.classroomId||c.id===query.classroomId))groups.set(c.id,{classroomId:c.id,classroom:c.name,cycle:c.cycle,...empty()});
   for(const r of rows){
    const key=r.classroomId||'UNASSIGNED';if(!groups.has(key))groups.set(key,{classroomId:r.classroomId,classroom:r.classroom,cycle:r.cycle,...empty()});
    for(const target of [totals,groups.get(key)!]){
     target.students++;if(r.grossPaid>0)target.payingStudents++;if(r.status==='PAID')target.paidStudents++;
     for(const field of ['invoiced','grossPaid','refunded','paid','balance'] as const)target[field]+=r[field];
     target.counts[r.status]++;
    }
   }
   return {academicYear:{id:year.id,name:year.name},classes,totals,classSummaries:[...groups.values()],rows};
  },{isolationLevel:'RepeatableRead'});
 }
}
