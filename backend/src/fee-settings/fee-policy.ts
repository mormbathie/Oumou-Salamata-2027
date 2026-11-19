import { schoolFees } from '../school/school-options';
export const defaultPrograms = [
 ['PRESCHOOL',46000,15000,[['Inscription',7000],['Mensualité incluse : juillet',15000],['Fournitures',8000],['Blouse et blouson',12000],['Infirmerie',1000],['APE',1000],['Social',500],['Badge',0],['Mouchoirs',1000]]],
 ['ELEMENTARY',50000,15000,[['Inscription',7000],['Mensualité incluse : juillet',15000],['Fournitures',10000],['Blouse et blouson',14000],['Infirmerie',1000],['APE',1000],['Social',500],['Badge',0],['Mouchoirs',1000]]],
 ['FULL_DAY',65000,35000,[]],['DAARA_DAY',60000,35000,[]],['DAARA_BOARDING',75000,50000,[]],['FRANCO_ARAB_BOARDING',100000,75000,[]],
].map(([id,registrationFee,monthlyTuition,fees])=>({id,registrationFee,reRegistrationFee:registrationFee,monthlyTuition,fees}));
export const defaultOptions = {karateRegistration:2000,karateMonthly:2000,kimono:6000,eveningMonthly:5000,transport1:10000,transport2:15000,transport3:20000};
export function programId(c:any){return ['DAARA_DAY','DAARA_BOARDING','FRANCO_ARAB_BOARDING','FULL_DAY'].includes(c.program)?c.program:['TPS','PS','MS','GS'].includes(c.level)?'PRESCHOOL':['CI','CP','CE1','CE2','CM1','CM2'].includes(c.level)?'ELEMENTARY':c.program||'ELEMENTARY';}
export async function readPolicy(db:any,academicYearId:string){
 if(!db.schoolFeeSettings)return null;
 const row=await db.schoolFeeSettings.findUnique({where:{academicYearId}});
 return row?{...JSON.parse(row.config),revision:row.revision}:null;
}
export function applyPolicy(c:any,policy:any){
 if(!policy)return c;
 const own=policy.classes.find((r:any)=>r.id===c.id);
 const p=policy.programs.find((p:any)=>p.id===programId(c));
 const full=policy.programs.find((p:any)=>p.id==='FULL_DAY');
 return {...c,feeTariff:own||{registrationFee:c.registrationFee,reRegistrationFee:p?.reRegistrationFee??c.registrationFee,monthlyTuition:c.monthlyTuition,fullDayRegistrationFee:full.registrationFee,fullDayMonthlyTuition:full.monthlyTuition},feeOptions:policy.options,feeRevision:policy.revision};
}
export async function priceClass(db:any,c:any){return c?applyPolicy(c,await readPolicy(db,c.academicYearId)):c;}
export function defaultClass(c:any){const normal=schoolFees({},c);const full=schoolFees({fullDay:true},c);return {id:c.id,registrationFee:normal.registrationFee,reRegistrationFee:normal.registrationFee,monthlyTuition:normal.monthlyTuition,fullDayRegistrationFee:full.registrationFee,fullDayMonthlyTuition:full.monthlyTuition};}

// Present the new editable line on old price lists without changing stored prices.
export function withBadge(programs:any[]){return programs.map(p=>({...p,fees:['PRESCHOOL','ELEMENTARY'].includes(p.id)&&!p.fees.some((f:any)=>f[0].trim().toLocaleLowerCase('fr')==='badge')?[...p.fees,['Badge',0]]:p.fees}));}
