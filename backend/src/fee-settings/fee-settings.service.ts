import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { defaultClass, defaultOptions, defaultPrograms, readPolicy, applyPolicy, withBadge } from './fee-policy';
@Injectable()
export class FeeSettingsService {
 constructor(private readonly db:PrismaService){}
 async current(){const y=await this.db.academicYear.findFirst({where:{isCurrent:true}});if(!y)return {academicYear:{id:null,name:'Année à créer',isCurrent:false},revision:0,programs:structuredClone(defaultPrograms),options:{...defaultOptions},classes:[],articles:await this.db.supplyArticle.findMany({orderBy:{name:'asc'}})};return this.get(y.id);}
 async get(academicYearId:string,db:any=this.db){
  const year=await db.academicYear.findUnique({where:{id:academicYearId}});if(!year)throw new NotFoundException('Année scolaire introuvable.');
  const rooms=await db.classroom.findMany({where:{academicYearId},orderBy:{name:'asc'}});
  const saved=await readPolicy(db,academicYearId);
  const config=saved||{programs:structuredClone(defaultPrograms),options:{...defaultOptions},classes:[],revision:0};
  return {academicYear:{id:year.id,name:year.name,isCurrent:year.isCurrent},revision:config.revision,programs:saved?.compositionVersion?config.programs:withBadge(config.programs),options:config.options,classes:rooms.map((c:any)=>({...defaultClass(c),...(saved?applyPolicy(c,config).feeTariff:{}),...config.classes.find((r:any)=>r.id===c.id),name:c.name,level:c.level,program:c.program})),articles:await db.supplyArticle.findMany({orderBy:{name:'asc'}})};
 }
 async save(data:any,actor:ActingUser){
  if(!actor.roles?.some(role=>['ADMIN','DIRECTEUR'].includes(role)))throw new ForbiddenException('Modification réservée à l’administrateur et au directeur.');
  const author=actorStamp(actor);
  if(!data||typeof data.academicYearId!=='string'||!Number.isSafeInteger(data.revision)||data.revision<0||typeof data.reason!=='string'||data.reason.trim().length<5||data.reason.length>1000)throw new BadRequestException('Année, version et motif de modification requis.');
  const amount=(v:any)=>Number.isSafeInteger(v)&&v>=0&&v<=100000000;
  const fields=['registrationFee','reRegistrationFee','monthlyTuition'];
  if(!Array.isArray(data.programs)||data.programs.length!==defaultPrograms.length||new Set(data.programs.map((p:any)=>p?.id)).size!==defaultPrograms.length||data.programs.some((p:any)=>!defaultPrograms.some(d=>d.id===p?.id)||fields.some(k=>!amount(p[k]))||!Array.isArray(p.fees)||p.fees.length>30||p.fees.some((f:any)=>!Array.isArray(f)||f.length!==2||typeof f[0]!=='string'||!f[0].trim()||f[0].length>120||!amount(f[1]))||new Set(p.fees.map((f:any)=>f[0].trim().replace(/\s+/g,' ').toLocaleLowerCase('fr'))).size!==p.fees.length))throw new BadRequestException('Formules ou montants invalides (FCFA entiers positifs ou nuls).');
  if(!data.options||Object.keys(defaultOptions).some(k=>!amount(data.options[k])))throw new BadRequestException('Prix des options invalides.');
  if(!Array.isArray(data.classes)||data.classes.length>1000||new Set(data.classes.map((c:any)=>c?.id)).size!==data.classes.length||data.classes.some((c:any)=>typeof c?.id!=='string'||[...fields,'fullDayRegistrationFee','fullDayMonthlyTuition'].some(k=>!amount(c[k]))))throw new BadRequestException('Tarifs des classes invalides.');
  if(!Array.isArray(data.articles)||new Set(data.articles.map((a:any)=>a?.id)).size!==data.articles.length||data.articles.some((a:any)=>typeof a?.id!=='string'||!Number.isSafeInteger(a.price)||a.price<1||a.price>1000000||typeof a.active!=='boolean'))throw new BadRequestException('Prix des fournitures invalides.');
  return this.db.$transaction(async tx=>{
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261118)`;
   await tx.$queryRaw`SELECT id FROM "SupplyArticle" ORDER BY id FOR UPDATE`;
   const before=await this.get(data.academicYearId,tx);
   if(before.revision!==data.revision)throw new ConflictException('Les tarifs ont changé. Rechargez les montants avant de réessayer.');
   if(data.classes.length!==before.classes.length||data.classes.some((c:any)=>!before.classes.some((r:any)=>r.id===c.id)))throw new ConflictException('La liste des classes a changé. Rechargez les tarifs.');
   if(data.articles.length!==before.articles.length||data.articles.some((a:any)=>!before.articles.some((r:any)=>r.id===a.id&&r.price===a.expectedPrice&&r.active===a.expectedActive)))throw new ConflictException('Le catalogue a changé. Rechargez les tarifs.');
   const config={compositionVersion:1,programs:data.programs.map(p=>({id:p.id,...Object.fromEntries(fields.map(k=>[k,p[k]])),fees:p.fees.map((f:any)=>[f[0].trim().replace(/\s+/g,' '),f[1]])})),options:Object.fromEntries(Object.keys(defaultOptions).map(k=>[k,data.options[k]])),classes:data.classes.map(c=>({id:c.id,...Object.fromEntries([...fields,'fullDayRegistrationFee','fullDayMonthlyTuition'].map(k=>[k,c[k]]))}))};
   await tx.schoolFeeSettings.upsert({where:{academicYearId:data.academicYearId},create:{academicYearId:data.academicYearId,revision:1,config:JSON.stringify(config)},update:{revision:{increment:1},config:JSON.stringify(config)}});
   for(const a of data.articles)if(a.price!==a.expectedPrice||a.active!==a.expectedActive)await tx.supplyArticle.update({where:{id:a.id},data:{price:a.price,active:a.active}});
   await tx.businessAudit.create({data:{action:'FEE_SETTINGS_UPDATED',entityId:data.academicYearId,actorId:author.id,actorName:author.name,actorRole:author.role,reason:data.reason.trim(),details:JSON.stringify({before,after:{...config,articles:data.articles},revision:data.revision+1})}});
   return this.get(data.academicYearId,tx);
  },{timeout:15000});
 }
}
