import { BadRequestException } from '@nestjs/common';
import { InvoiceStatus, InvoiceType, Prisma } from '@prisma/client';
export type InvoiceQuery = { studentId?:string; classroomId?:string; status?:string; type?:string; academicYearId?:string; category?:string; group?:string; month?:string; search?:string };
export const validMonth = (value:unknown):value is string => typeof value==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Number(value.slice(0,4))>=2000 && Number(value.slice(0,4))<=2200;
export function invoiceWhere(q:InvoiceQuery = {}):Prisma.InvoiceWhereInput {
 for(const [key,value] of Object.entries(q))if(value!==undefined && (typeof value!=='string'||value.length>(key==='search'?150:100)))throw new BadRequestException('Filtre financier invalide.');
 if(q.type&&!Object.values(InvoiceType).includes(q.type as InvoiceType))throw new BadRequestException('Type de facture invalide.');
 if(q.status&&!Object.values(InvoiceStatus).includes(q.status as InvoiceStatus))throw new BadRequestException('Statut invalide.');
 if(q.group&&!['REGISTRATION','TUITION','OTHER'].includes(q.group))throw new BadRequestException('Catégorie de factures invalide.');
 if(q.month&&q.month!=='UNKNOWN'&&!validMonth(q.month))throw new BadRequestException('Mois requis au format AAAA-MM.');
 const where:Prisma.InvoiceWhereInput={cancelledAt:null};
 if(q.studentId)where.studentId=q.studentId;
 if(q.academicYearId)where.academicYearId=q.academicYearId;
 if(q.category)where.category=q.category;
 if(q.status)where.status=q.status as InvoiceStatus;
 const and:Prisma.InvoiceWhereInput[]=[];
 if(q.type)and.push({type:q.type as InvoiceType});
 if(q.group==='OTHER')and.push({type:{notIn:['REGISTRATION','TUITION']}});
 else if(q.group)and.push({type:q.group as InvoiceType});
 if(q.month)where.billingMonth=q.month==='UNKNOWN'?null:q.month;
 if(q.classroomId)and.push({student:{enrollments:{some:{classroomId:q.classroomId,...(q.academicYearId?{academicYearId:q.academicYearId}:{})}}}});
 const search=q.search?.trim();if(search)for(const word of search.split(/\s+/))and.push({student:{OR:['firstName','lastName','matricule'].map(key=>({[key]:{contains:word,mode:'insensitive'}}))}});
 if(and.length)where.AND=and;
 return where;
}
export function receiptTotals(invoice:{payments:{amount:number;cancelledAt?:Date|null;refunds?:{amount:number}[]}[]}) {
 const active=invoice.payments.filter(p=>!p.cancelledAt);
 const grossPaid=active.reduce((sum,p)=>sum+p.amount,0);
 const refunded=active.reduce((sum,p)=>sum+(p.refunds||[]).reduce((s,r)=>s+r.amount,0),0);
 return {grossPaid,refunded,paid:grossPaid-refunded};
}
export function financialTotals(invoices:any[]) {
 const totalInvoiced=invoices.reduce((s,i)=>s+i.amount,0),grossCollected=invoices.reduce((s,i)=>s+receiptTotals(i).grossPaid,0),totalRefunded=invoices.reduce((s,i)=>s+receiptTotals(i).refunded,0);
 return {totalInvoiced,grossCollected,totalRefunded,totalCollected:grossCollected-totalRefunded,totalOutstanding:invoices.reduce((s,i)=>s+i.balance,0),invoiceCount:invoices.length,
 recoveryRate:totalInvoiced?Math.round(grossCollected/totalInvoiced*1000)/10:0,
 byStatus:Object.fromEntries(Object.values(InvoiceStatus).map(status=>[status,invoices.filter(i=>i.status===status).length]))};
}
export function registrationCycle(c:any) {
 if(!c||['DAARA_DAY','DAARA_BOARDING','FRANCO_ARAB_BOARDING'].includes(c.program))return 'OTHER';
 if(['TPS','PS','MS','GS'].includes(c.level))return 'PRESCHOOL';
 if(['CI','CP','CE1','CE2','CM1','CM2'].includes(c.level))return 'ELEMENTARY';
 if(c.program==='PRESCHOOL')return 'PRESCHOOL';
 if(c.program==='ELEMENTARY')return 'ELEMENTARY';
 return 'OTHER';
}
export function monthLabel(month:string) { return new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric',timeZone:'Africa/Dakar'}).format(new Date(month+'-15T12:00:00Z')); }
