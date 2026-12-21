import { priceClass } from '../fee-settings/fee-policy';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { schoolFees } from '../school/school-options';
import { tuitionDiscount } from './discounts.service';
import { invoiceWhere, monthLabel, validMonth } from './invoice-reporting';
export type TuitionBatch={classroomId:string;academicYearId?:string;month:string;dueDate?:string;approvalToken?:string};
export function julyForYear(year:{startDate:Date;endDate:Date}) {
 const july=`${year.endDate.getUTCFullYear()}-07`;
 return july;
}
const AUTO_WINDOW_DAYS=5,AUTO_AUTHOR={id:'system:tuition-auto',name:'Génération automatique',role:'SYSTEME'};
const periodRange=(month:string)=>({start:new Date(month+'-01T00:00:00Z'),end:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)-1)});
@Injectable()
export class TuitionBillingService {
 constructor(private readonly prisma:PrismaService){}
 private async plan(tx:Prisma.TransactionClient,data:TuitionBatch){
  if(!data||typeof data.classroomId!=='string'||!data.classroomId||data.classroomId.length>100||!validMonth(data.month)||data.academicYearId!==undefined&&typeof data.academicYearId!=='string')throw new BadRequestException('Classe et mois AAAA-MM requis.');
  const classroom=await tx.classroom.findUnique({where:{id:data.classroomId},include:{academicYear:true,enrollments:{orderBy:{studentId:'asc'},include:{student:{include:{departure:true}}}}}});
  if(!classroom)throw new NotFoundException('Classe introuvable.');
  if(data.academicYearId&&data.academicYearId!==classroom.academicYearId)throw new BadRequestException('La classe ne correspond pas à l’année scolaire.');
  const year=classroom.academicYear,range=periodRange(data.month);
  if(range.end<year.startDate||range.start>year.endDate)throw new BadRequestException('Le mois facturé est hors de l’année scolaire.');
  const invoices=await tx.invoice.findMany({where:{academicYearId:year.id,cancelledAt:null,studentId:{in:classroom.enrollments.map(e=>e.studentId)},type:{in:['TUITION','REGISTRATION']}},orderBy:{id:'asc'}});
  const priced=await priceClass(tx,classroom);
  const discounts=await tx.studentDiscount.findMany({where:{academicYearId:year.id,revokedAt:null,studentId:{in:classroom.enrollments.map(e=>e.studentId)}},orderBy:{id:'asc'}});
  const fingerprints:any[]=[];
  const rows=classroom.enrollments.map(e=>{
   const s=e.student,own=invoices.filter(i=>i.studentId===s.id),registration=own.filter(i=>i.type==='REGISTRATION'),tuition=own.filter(i=>i.type==='TUITION');
   // Confirmed by the school (2026-11-27): every class includes July in its registration unless an admin recorded an exception.
   const coverage=registration.map(i=>i.includedTuitionMonth || julyForYear(year));
   const grossAmount=schoolFees(s,priced).monthlyTuition,rule=discounts.find(d=>d.studentId===s.id)||null;
   const discountAmount=tuitionDiscount(rule,data.month,grossAmount),amount=grossAmount-discountAmount,discountId=discountAmount?rule!.id:null;
   fingerprints.push({id:s.id,updated:s.updatedAt,enrollmentDate:e.enrollmentDate,status:e.status,studentStatus:s.status,departure:s.departure,amount,discountId,discountAmount,coverage,unknown:tuition.filter(i=>!i.billingMonth).map(i=>i.id)});
   let reason='CREATE';
   const existing=tuition.filter(i=>i.billingMonth===data.month);
   if(existing.length)reason=existing.length>1?'DUPLICATE_REVIEW':'ALREADY_INVOICED';
   else if(e.academicYearId!==year.id||e.status!=='REGISTERED'||(s.status!=='ACTIVE'&&!s.departure)||e.enrollmentDate>range.end||(s.departure&&s.departure.departedOn<range.start))reason='INELIGIBLE';
   else if(tuition.some(i=>!i.billingMonth))reason='UNKNOWN_BILLING_MONTH';
   else if(coverage.some(m=>m===data.month)||(!registration.length&&data.month===julyForYear(year)))reason='INCLUDED_IN_REGISTRATION';
   else if(coverage.some(m=>!m))reason='UNKNOWN_INCLUDED_MONTH';
   else if(!Number.isSafeInteger(grossAmount)||grossAmount<=0)reason='INVALID_TARIFF';
   else if(amount<=0)reason='EXEMPT';
   return {studentId:s.id,name:`${s.firstName} ${s.lastName}`,matricule:s.matricule,fullDay:s.fullDay,grossAmount,discountAmount,discountId,amount,reason,existingInvoiceIds:existing.map(i=>i.id)};
  });
  const counts=Object.fromEntries(['CREATE','ALREADY_INVOICED','DUPLICATE_REVIEW','INELIGIBLE','UNKNOWN_BILLING_MONTH','INCLUDED_IN_REGISTRATION','UNKNOWN_INCLUDED_MONTH','INVALID_TARIFF','EXEMPT'].map(reason=>[reason,rows.filter(r=>r.reason===reason).length]));
  const approvalToken=createHash('sha256').update(JSON.stringify({classroomId:classroom.id,year:year.id,month:data.month,dueDate:data.dueDate,tariff:[priced.feeRevision,priced.feeTariff,classroom.registrationFee,classroom.monthlyTuition],fingerprints})).digest('hex');
  return {academicYearId:year.id,academicYear:year.name,classroomId:classroom.id,classroom:classroom.name,month:data.month,monthLabel:monthLabel(data.month),rows,counts,discountTotal:rows.filter(r=>r.reason==='CREATE').reduce((sum,r)=>sum+r.discountAmount,0),total:rows.filter(r=>r.reason==='CREATE').reduce((sum,r)=>sum+r.amount,0),approvalToken};
 }
 /**
  * The months still to bill for one pupil this school year, from `fromMonth` to the end of the year, decided by
  * the same monthly plan as the automatic billing (amounts, discounts, the month included in the registration,
  * exemptions). `create`: months to invoice now; `skipped`: nothing to bill (included, already invoiced, exempt…);
  * `blocked`: months needing the office's review first, which stop a whole-year payment.
  */
 async studentYearPlan(tx:Prisma.TransactionClient,studentId:string,fromMonth:string){
  const enrollment=await tx.enrollment.findFirst({where:{studentId,status:'REGISTERED',academicYear:{isCurrent:true}},include:{classroom:true,academicYear:true}});
  if(!enrollment)throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
  const year=enrollment.academicYear;
  const first=[fromMonth,year.startDate.toISOString().slice(0,7),enrollment.enrollmentDate.toISOString().slice(0,7)].sort().at(-1)!;
  const last=year.endDate.toISOString().slice(0,7);
  const months:string[]=[];
  for(let [y,m]=first.split('-').map(Number),guard=0;guard<24;guard++){const key=`${y}-${String(m).padStart(2,'0')}`;if(key>last)break;months.push(key);m++;if(m>12){m=1;y++;}}
  const create:any[]=[],skipped:any[]=[],blocked:any[]=[];
  for(const month of months){
   const plan=await this.plan(tx,{classroomId:enrollment.classroomId,academicYearId:year.id,month});
   const row=plan.rows.find(r=>r.studentId===studentId);
   if(!row)continue;
   const line={month,label:plan.monthLabel,reason:row.reason,amount:row.amount,grossAmount:row.grossAmount,discountAmount:row.discountAmount,discountId:row.discountId};
   if(row.reason==='CREATE')create.push(line);
   else if(['DUPLICATE_REVIEW','UNKNOWN_BILLING_MONTH','UNKNOWN_INCLUDED_MONTH','INVALID_TARIFF'].includes(row.reason))blocked.push(line);
   else skipped.push(line);
  }
  return {academicYearId:year.id,academicYear:year.name,classroomId:enrollment.classroomId,classroom:enrollment.classroom.name,create,skipped,blocked};
 }
 /** The monthly billing's decision for one pupil and one month (same rules: tariff, discount, July, enrollment date). */
 async studentMonthPlan(tx:Prisma.TransactionClient,studentId:string,month:string){
  const enrollment=await tx.enrollment.findFirst({where:{studentId,status:'REGISTERED',academicYear:{isCurrent:true}},include:{classroom:true,academicYear:true}});
  if(!enrollment)throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
  const plan=await this.plan(tx,{classroomId:enrollment.classroomId,academicYearId:enrollment.academicYearId,month});
  const row=plan.rows.find(r=>r.studentId===studentId);
  if(!row)throw new BadRequestException('L’élève n’apparaît pas dans la facturation de sa classe pour ce mois.');
  return {academicYearId:enrollment.academicYearId,classroom:enrollment.classroom.name,line:{month,label:plan.monthLabel,reason:row.reason,amount:row.amount,grossAmount:row.grossAmount,discountAmount:row.discountAmount,discountId:row.discountId}};
 }
 /** Creates one monthly invoice exactly as the monthly billing does (same title, due date on the 10th and discount fields). */
 async createMonthInvoice(tx:Prisma.TransactionClient,plan:{academicYearId:string;classroom:string},studentId:string,line:{month:string;amount:number;grossAmount:number;discountAmount:number;discountId:string|null},author:{id:string;name:string;role:string}){
  return tx.invoice.create({data:{
   studentId,academicYearId:plan.academicYearId,billingMonth:line.month,type:'TUITION',category:'TUITION',
   invoiceNumber:`FAC-${new Date().getUTCFullYear()}-${randomUUID().toUpperCase()}`,title:`Scolarité ${monthLabel(line.month)} - ${plan.classroom}`,
   amount:line.amount,paidAmount:0,balance:line.amount,...(line.discountAmount?{grossAmount:line.grossAmount,discountAmount:line.discountAmount,discountId:line.discountId}:{}),dueDate:new Date(`${line.month}-10T00:00:00Z`),status:'UNPAID',
   createdById:author.id,createdByName:author.name,createdByRole:author.role,
  }});
 }
 /**
  * A pupil's open monthly invoices (from `fromMonth` on) priced for `classroom`: tariff of that class, the pupil's options
  * and discount (same rules as the monthly billing), title naming that class. A month already paid in full, or already
  * paid beyond the new amount, is kept as billed (an accounting decision); earlier months are never touched.
  */
 async repriceOpenTuition(tx:Prisma.TransactionClient,studentId:string,classroom:any,fromMonth:string,rename=true){
  if(!validMonth(fromMonth))throw new BadRequestException('Mois de départ AAAA-MM requis.');
  const student=await tx.student.findUniqueOrThrow({where:{id:studentId}});
  const priced=await priceClass(tx,classroom);
  const rule=await tx.studentDiscount.findFirst({where:{studentId,academicYearId:classroom.academicYearId,revokedAt:null},orderBy:{id:'asc'}});
  const invoices=await tx.invoice.findMany({where:{studentId,academicYearId:classroom.academicYearId,type:'TUITION',cancelledAt:null,billingMonth:{gte:fromMonth}},orderBy:{billingMonth:'asc'}});
  const grossAmount=schoolFees(student,priced).monthlyTuition;
  return invoices.map(invoice=>{
   const month=invoice.billingMonth!,discountAmount=tuitionDiscount(rule,month,grossAmount),amount=grossAmount-discountAmount;
   const title=rename?`Scolarité ${monthLabel(month)} - ${classroom.name}`:invoice.title;
   const action=invoice.paidAmount>0&&invoice.balance<=0?'KEEP_PAID':amount<invoice.paidAmount?'KEEP_OVERPAID':amount===invoice.amount&&title===invoice.title?'SAME':'UPDATE';
   return {invoiceId:invoice.id,invoiceNumber:invoice.invoiceNumber,month,label:monthLabel(month),previousTitle:invoice.title,title,previousAmount:invoice.amount,paidAmount:invoice.paidAmount,grossAmount,discountAmount,discountId:discountAmount?rule!.id:null,amount,action};
  });
 }
 /** Writes the lines of repriceOpenTuition marked UPDATE (invoices locked first), one audit entry per invoice. */
 async applyReprice(tx:Prisma.TransactionClient,studentId:string,lines:Awaited<ReturnType<TuitionBillingService['repriceOpenTuition']>>,author:{id:string;name:string;role:string},reason:string){
  const changed=lines.filter(line=>line.action==='UPDATE');
  if(!changed.length)return 0;
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id IN (${Prisma.join(changed.map(line=>line.invoiceId).sort())}) ORDER BY id FOR UPDATE`);
  for(const line of changed){
   const invoice=await tx.invoice.findUniqueOrThrow({where:{id:line.invoiceId}});
   if(invoice.cancelledAt||invoice.paidAmount!==line.paidAmount||invoice.amount!==line.previousAmount)throw new ConflictException('Une mensualité vient d’être encaissée ou modifiée. Rechargez l’aperçu.');
   const balance=line.amount-invoice.paidAmount;
   await tx.invoice.update({where:{id:invoice.id},data:{
    amount:line.amount,balance,title:line.title,
    ...(line.discountAmount||invoice.grossAmount!=null?{grossAmount:line.grossAmount,discountAmount:line.discountAmount,discountId:line.discountId}:{}),
    status:balance<=0?'PAID':invoice.paidAmount>0?'PARTIAL':'UNPAID',
   }});
   await tx.businessAudit.create({data:{action:'TUITION_REPRICED_CLASS_CHANGE',entityId:invoice.id,actorId:author.id,actorName:author.name,actorRole:author.role,reason,
    details:JSON.stringify({studentId,invoiceNumber:invoice.invoiceNumber,billingMonth:line.month,previousTitle:line.previousTitle,title:line.title,previousAmount:line.previousAmount,amount:line.amount,grossAmount:line.grossAmount,discountAmount:line.discountAmount,paidAmount:invoice.paidAmount,balance})}});
  }
  return changed.length;
 }
 /**
  * Months of the current school year, up to `untilMonth`, that the monthly billing would bill this pupil but that have no
  * invoice (typically a pupil enrolled after that month's automatic run). Other months are listed with their reason.
  */
 async missingTuition(studentId:string,untilMonth=new Date().toISOString().slice(0,7)){
  if(typeof studentId!=='string'||!studentId||studentId.length>100)throw new BadRequestException('Élève requis.');
  return this.prisma.$transaction(async tx=>{
   await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
   const plan=await this.studentYearPlan(tx,studentId,'2000-01');
   const upTo=(rows:any[])=>rows.filter(row=>row.month<=untilMonth);
   const enrollment=await tx.enrollment.findFirst({where:{studentId,status:'REGISTERED',academicYear:{isCurrent:true}},select:{enrollmentDate:true}});
   return {...plan,enrollmentDate:enrollment?.enrollmentDate||null,untilMonth,create:upTo(plan.create),skipped:upTo(plan.skipped),blocked:upTo(plan.blocked),total:upTo(plan.create).reduce((sum,row)=>sum+row.amount,0)};
  },{isolationLevel:'RepeatableRead'});
 }
 /** Creates the chosen missing months, each exactly as the monthly billing would have (title, due date, discount). */
 async generateMissingTuition(studentId:string,data:{months?:unknown},actor:ActingUser){
  if(!actor?.roles?.some(role=>role==='ADMIN'||role==='DIRECTEUR'))throw new ForbiddenException('Réservé à l’administrateur et au directeur.');
  const months=Array.isArray(data?.months)?data.months:[];
  if(!months.length||months.length>12||months.some(month=>!validMonth(month))||new Set(months).size!==months.length)throw new BadRequestException('Choisissez les mois à générer (AAAA-MM).');
  const author=actorStamp(actor),untilMonth=new Date().toISOString().slice(0,7);
  try{return await this.prisma.$transaction(async tx=>{
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id=${studentId} FOR UPDATE`);
   const plan=await this.studentYearPlan(tx,studentId,'2000-01');
   const created:any[]=[];
   for(const month of [...months as string[]].sort()){
    const line=plan.create.find(row=>row.month===month);
    if(!line||month>untilMonth)throw new ConflictException(`${monthLabel(month)} ne peut pas être généré (déjà facturé, inclus dans l’inscription, exonéré ou à venir). Rechargez la liste.`);
    const invoice=await this.createMonthInvoice(tx,plan,studentId,line,author);
    created.push({month,label:line.label,amount:line.amount,invoiceNumber:invoice.invoiceNumber});
   }
   await tx.businessAudit.create({data:{action:'TUITION_MISSING_GENERATED',entityId:studentId,actorId:author.id,actorName:author.name,actorRole:author.role,details:JSON.stringify({classroom:plan.classroom,months:created})}});
   return {createdCount:created.length,total:created.reduce((sum,row)=>sum+row.amount,0),created,message:`${created.length} mensualité(s) générée(s) : ${created.map(row=>row.label).join(', ')}.`};
  },{timeout:30000});}catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw new ConflictException('Cette mensualité existe déjà. Rechargez la liste.');throw error;}
 }
 async preview(data:TuitionBatch){
  return this.prisma.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');return this.plan(tx,data);},{isolationLevel:'RepeatableRead'});
 }
 async generate(data:TuitionBatch,actor:ActingUser){
  if(!actor?.roles?.includes('ADMIN'))throw new ForbiddenException('Seul l’administrateur peut générer les mensualités manuellement. Elles sont générées automatiquement le 1er de chaque mois.');
  return this.execute(data,actorStamp(actor));
 }
 /** Monthly automatic run: once per month, within the first days (catch-up after downtime), safe ("À créer") rows only. */
 async autoRun(now=new Date(),academicYearId?:string){
  const month=now.toISOString().slice(0,7),day=now.getUTCDate(); // Africa/Dakar is UTC all year.
  if(day>AUTO_WINDOW_DAYS)return null;
  const range=periodRange(month);
  const year=await this.prisma.academicYear.findFirst({where:{...(academicYearId?{id:academicYearId}:{isCurrent:true}),startDate:{lte:range.end},endDate:{gte:range.start}}});
  if(!year)return null;
  const claimed=await this.prisma.$transaction(async tx=>{
   await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('tuition-auto-run'))`);
   if(await tx.businessAudit.count({where:{action:'TUITION_AUTO_STARTED',entityId:month}}))return false;
   await tx.businessAudit.create({data:{action:'TUITION_AUTO_STARTED',entityId:month,actorId:AUTO_AUTHOR.id,actorName:AUTO_AUTHOR.name,actorRole:AUTO_AUTHOR.role,details:JSON.stringify({academicYearId:year.id})}});
   return true;
  });
  if(!claimed)return null;
  const dueDate=`${month}-10`,classes=[] as any[];
  for(const c of await this.prisma.classroom.findMany({where:{academicYearId:year.id},orderBy:{name:'asc'},select:{id:true,name:true}})){
   try{
    const plan=await this.preview({classroomId:c.id,academicYearId:year.id,month,dueDate});
    const result=plan.counts.CREATE?await this.execute({classroomId:c.id,academicYearId:year.id,month,dueDate,approvalToken:plan.approvalToken},AUTO_AUTHOR):{createdCount:0};
    classes.push({classroomId:c.id,classroom:c.name,createdCount:result.createdCount,total:plan.total,counts:plan.counts});
   }catch(error:any){classes.push({classroomId:c.id,classroom:c.name,createdCount:0,error:String(error?.message||error).slice(0,300)});}
  }
  const summary={month,academicYearId:year.id,createdCount:classes.reduce((n,c)=>n+c.createdCount,0),total:classes.reduce((n,c)=>n+(c.createdCount?c.total||0:0),0),toReview:classes.reduce((n,c)=>n+(c.counts?['DUPLICATE_REVIEW','UNKNOWN_BILLING_MONTH','UNKNOWN_INCLUDED_MONTH','INVALID_TARIFF'].reduce((m,k)=>m+(c.counts[k]||0),0):0),0),errors:classes.filter(c=>c.error).length,classes};
  await this.prisma.businessAudit.create({data:{action:'TUITION_AUTO_COMPLETED',entityId:month,actorId:AUTO_AUTHOR.id,actorName:AUTO_AUTHOR.name,actorRole:AUTO_AUTHOR.role,details:JSON.stringify(summary)}});
  return summary;
 }
 async autoStatus(){
  const last=await this.prisma.businessAudit.findFirst({where:{action:'TUITION_AUTO_COMPLETED'},orderBy:{createdAt:'desc'}});
  return {enabled:process.env.TUITION_AUTO_GENERATION!=='false',windowDays:AUTO_WINDOW_DAYS,last:last?{at:last.createdAt,...JSON.parse(last.details||'{}')}:null};
 }
 private async execute(data:TuitionBatch,author:{id:string;name:string;role:string}){
  if(!data||typeof data.classroomId!=='string'||!data.classroomId||data.classroomId.length>100||!validMonth(data.month))throw new BadRequestException('Classe et mois AAAA-MM requis.');
  if(!data?.dueDate||!/^\d{4}-\d{2}-\d{2}$/.test(data.dueDate)||!Number.isFinite(new Date(data.dueDate).getTime())||new Date(data.dueDate).toISOString().slice(0,10)!==data.dueDate)throw new BadRequestException('Date d’échéance invalide.');
  return this.prisma.$transaction(async tx=>{
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Classroom" WHERE id = ${data.classroomId} FOR UPDATE`);
   await tx.$queryRaw(Prisma.sql`SELECT s.id FROM "Student" s JOIN "Enrollment" e ON e."studentId"=s.id WHERE e."classroomId"=${data.classroomId} ORDER BY s.id FOR UPDATE OF s`);
   const plan=await this.plan(tx,data);
   if(!data.approvalToken||data.approvalToken!==plan.approvalToken)throw new ConflictException('Les informations ont changé. Vérifiez à nouveau le récapitulatif.');
   let createdCount=0;
   for(const row of plan.rows.filter(r=>r.reason==='CREATE')){
    const created=await tx.invoice.createMany({skipDuplicates:true,data:[{
     studentId:row.studentId,academicYearId:plan.academicYearId,billingMonth:data.month,type:'TUITION',category:'TUITION',
     invoiceNumber:`FAC-${new Date().getUTCFullYear()}-${randomUUID().toUpperCase()}`,title:`Scolarité ${monthLabel(data.month)} - ${plan.classroom}`,
     amount:row.amount,paidAmount:0,balance:row.amount,...(row.discountAmount?{grossAmount:row.grossAmount,discountAmount:row.discountAmount,discountId:row.discountId}:{}),dueDate:new Date(data.dueDate!),status:'UNPAID',
     createdById:author.id,createdByName:author.name,createdByRole:author.role,
    }]});createdCount+=created.count;
   }
   const skippedCount=plan.rows.length-createdCount;
   await tx.businessAudit.create({data:{action:'TUITION_BATCH_GENERATED',entityId:plan.classroomId,actorId:author.id,actorName:author.name,actorRole:author.role,details:JSON.stringify({month:data.month,academicYearId:plan.academicYearId,createdCount,skippedCount,counts:plan.counts})}});
   return {message:`${createdCount} factures créées ; ${skippedCount} élèves ignorés.`,createdCount,skippedCount,alreadyInvoicedCount:plan.counts.ALREADY_INVOICED,counts:plan.counts};
  },{timeout:30000});
 }
 async setPeriod(id:string,data:{month?:string;includedMonth?:string;reason?:string;expected?:string|null},actor:ActingUser){
  if(!actor?.roles?.includes('ADMIN'))throw new ForbiddenException('Administrateur requis pour renseigner une période historique.');
  const author=actorStamp(actor);
  if(typeof data?.reason!=='string'||data.reason.trim().length<10||data.reason.length>1000)throw new BadRequestException('Motif de 10 à 1 000 caractères requis.');
  const reason=data.reason.trim();
  try{return await this.prisma.$transaction(async tx=>{
   const initial=await tx.invoice.findUnique({where:{id}});if(!initial)throw new NotFoundException('Facture introuvable.');
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id=${initial.studentId} FOR UPDATE`);
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id=${id} FOR UPDATE`);
   const invoice=await tx.invoice.findUniqueOrThrow({where:{id},include:{academicYear:true}});
   if(invoice.cancelledAt)throw new BadRequestException('Facture annulée.');
   const field=invoice.type==='TUITION'?'billingMonth':invoice.type==='REGISTRATION'?'includedTuitionMonth':null;
   const month=field==='billingMonth'?data.month:data.includedMonth;
   if(!field||(!validMonth(month)&&!(field==='includedTuitionMonth'&&month==='NONE')))throw new BadRequestException('Période ou type de facture invalide.');
   if((invoice[field]||null)!==(data.expected||null))throw new ConflictException('La période a changé. Rechargez la facture.');
   if(month!=='NONE'){
    const r=periodRange(month!);if(r.end<invoice.academicYear.startDate||r.start>invoice.academicYear.endDate)throw new BadRequestException('Mois hors année scolaire.');
   }
   const updated=await tx.invoice.update({where:{id},data:{[field]:month}});
   await tx.businessAudit.create({data:{action:'INVOICE_PERIOD_CONFIRMED',entityId:id,actorId:author.id,actorName:author.name,actorRole:author.role,reason,details:JSON.stringify({field,previous:invoice[field],value:month,invoiceNumber:invoice.invoiceNumber})}});
   return updated;
  });}catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw new ConflictException('Une autre mensualité active existe déjà pour cet élève et ce mois. Faites vérifier les factures, sans supprimer les paiements.');throw error;}
 }
 async confirmHistory(data:{items:{id:string;month:string;expectedTitle:string}[];reason:string},actor:ActingUser){
  if(!actor?.roles?.includes('ADMIN'))throw new ForbiddenException('Administrateur requis.');
  const author=actorStamp(actor);
  if(!data||!Array.isArray(data.items)||!data.items.length||data.items.length>500||new Set(data.items.map(i=>i?.id)).size!==data.items.length||data.items.some(i=>!i||typeof i.id!=='string'||!i.id||!validMonth(i.month)||typeof i.expectedTitle!=='string')||typeof data.reason!=='string'||data.reason.trim().length<10||data.reason.length>1000)throw new BadRequestException('Sélection et motif de vérification invalides (500 factures maximum).');
  const ids=data.items.map(i=>i.id),reason=data.reason.trim();
  try{return await this.prisma.$transaction(async tx=>{
   const initial=await tx.invoice.findMany({where:{id:{in:ids}},select:{studentId:true}});
   if(initial.length!==ids.length)throw new ConflictException('Une facture a disparu. Rechargez le diagnostic.');
   const students=[...new Set(initial.map(i=>i.studentId))].sort();
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id IN (${Prisma.join(students)}) ORDER BY id FOR UPDATE`);
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id IN (${Prisma.join([...ids].sort())}) ORDER BY id FOR UPDATE`);
   const current=await tx.invoice.findMany({where:{id:{in:ids}},include:{academicYear:true}});
   const related=await tx.invoice.findMany({where:{studentId:{in:students},type:'TUITION',cancelledAt:null},select:{id:true,studentId:true,academicYearId:true,billingMonth:true,title:true}});
   for(const item of data.items){
    const invoice=current.find(i=>i.id===item.id);
    if(!invoice||invoice.type!=='TUITION'||invoice.cancelledAt||invoice.billingMonth||invoice.title!==item.expectedTitle||suggestedTuitionMonth(invoice.title)!==item.month)throw new ConflictException('Une proposition a changé ou doit être vérifiée individuellement. Aucun mois n’a été enregistré.');
    const range=periodRange(item.month);
    if(range.end<invoice.academicYear.startDate||range.start>invoice.academicYear.endDate)throw new BadRequestException('Une période proposée est hors de l’année scolaire.');
    if(related.some(other=>other.id!==invoice.id&&other.studentId===invoice.studentId&&other.academicYearId===invoice.academicYearId&&(other.billingMonth||suggestedTuitionMonth(other.title))===item.month))throw new ConflictException('Un doublon potentiel existe. Vérifiez les pièces ; aucune facture payée ne sera supprimée.');
   }
   for(const item of data.items){
    await tx.invoice.update({where:{id:item.id},data:{billingMonth:item.month}});
    await tx.businessAudit.create({data:{action:'INVOICE_PERIOD_CONFIRMED',entityId:item.id,actorId:author.id,actorName:author.name,actorRole:author.role,reason,details:JSON.stringify({field:'billingMonth',previous:null,value:item.month,mode:'APPROVED_HISTORY_BATCH'})}});
   }
   return {confirmedCount:ids.length};
  },{timeout:30000});}catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw new ConflictException('Une mensualité de même période existe déjà. Aucun mois du lot n’a été enregistré.');throw error;}
 }
 async historyReview(academicYearId:string,filters:import('./invoice-reporting').InvoiceQuery={}){
  if(typeof academicYearId!=='string'||!academicYearId||academicYearId.length>100)throw new BadRequestException('Année scolaire requise.');
  return this.prisma.$transaction(async tx=>{
   await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
   const selected=await tx.invoice.findMany({where:invoiceWhere({...filters,academicYearId,group:'TUITION',month:'UNKNOWN'}),select:{id:true}});
   const selectedIds=new Set(selected.map(i=>i.id));
   const invoices=await tx.invoice.findMany({where:{academicYearId,type:'TUITION',cancelledAt:null},include:{academicYear:true,student:{select:{firstName:true,lastName:true,matricule:true}},payments:{where:{cancelledAt:null},select:{amount:true}}},orderBy:{createdAt:'asc'}});
   return invoices.filter(i=>selectedIds.has(i.id)).map(i=>{const suggestedMonth=suggestedTuitionMonth(i.title);const duplicates=suggestedMonth?invoices.filter(other=>other.id!==i.id&&other.studentId===i.studentId&&(other.billingMonth||suggestedTuitionMonth(other.title))===suggestedMonth).map(other=>({id:other.id,invoiceNumber:other.invoiceNumber,paid:other.payments.reduce((s,p)=>s+p.amount,0)})):[];
    const range=suggestedMonth?periodRange(suggestedMonth):null;
    return {id:i.id,invoiceNumber:i.invoiceNumber,title:i.title,student:i.student,amount:i.amount,paid:i.payments.reduce((s,p)=>s+p.amount,0),suggestedMonth,possibleDuplicates:duplicates,canConfirm:!!range&&range.end>=i.academicYear.startDate&&range.start<=i.academicYear.endDate&&!duplicates.length,requiresConfirmation:true};});
  },{isolationLevel:'RepeatableRead'});
 }
}
function suggestedTuitionMonth(title:string){
 const months=['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
 const match=title.match(/^Scolarité (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) (20\d{2}) - /i);
 return match?`${match[2]}-${String(months.indexOf(match[1].toLowerCase())+1).padStart(2,'0')}`:null;
}
