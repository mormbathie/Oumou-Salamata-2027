// Read-only preflight, compatible with the pre-migration production schema.
const {PrismaClient}=require('@prisma/client');
const fs=require('node:fs');
const db=new PrismaClient();
(async()=>{
 const report=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  const rows=await tx.$queryRawUnsafe(`SELECT i.id,i."invoiceNumber",i."studentId",i."academicYearId",i.title,i.type,i.amount,i."paidAmount",i.balance,(SELECT count(*)::int FROM "Payment" p WHERE p."invoiceId"=i.id AND p."cancelledAt" IS NULL) AS "receiptCount" FROM "Invoice" i WHERE i."cancelledAt" IS NULL ORDER BY i.id`);
  const proposals=rows.filter(r=>r.type==='TUITION').map(r=>{const match=r.title.match(/^Scolarité (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) (20\d{2}) - /i),months=['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];return {...r,suggestedMonth:match?`${match[2]}-${String(months.indexOf(match[1].toLowerCase())+1).padStart(2,'0')}`:null};});
  const possibleDuplicates=proposals.filter(r=>r.suggestedMonth&&proposals.some(other=>other.id!==r.id&&other.studentId===r.studentId&&other.academicYearId===r.academicYearId&&other.suggestedMonth===r.suggestedMonth));
  return {note:'Suggestions à vérifier sur les pièces. Aucun UPDATE, aucun tarif recalculé, aucune suppression.',activeInvoiceCount:rows.length,byType:Object.fromEntries([...new Set(rows.map(r=>r.type))].map(type=>[type,rows.filter(r=>r.type===type).length])),tuitionCount:proposals.length,ambiguousPeriodCount:proposals.filter(r=>!r.suggestedMonth).length,possibleDuplicateCount:possibleDuplicates.length,proposals,possibleDuplicates};
 },{isolationLevel:'RepeatableRead'});
 const args=process.argv.slice(2);if(args.length){if(args.length!==2||args[0]!=='--output')throw Error('Usage: node prisma/review-invoice-periods.cjs [--output /private/report.json]');fs.writeFileSync(args[1],JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});}
 console.log(JSON.stringify({readOnly:true,activeInvoiceCount:report.activeInvoiceCount,byType:report.byType,tuitionCount:report.tuitionCount,ambiguousPeriodCount:report.ambiguousPeriodCount,possibleDuplicateCount:report.possibleDuplicateCount,reportSaved:args.length>0}));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
