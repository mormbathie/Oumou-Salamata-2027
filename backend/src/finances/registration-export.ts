import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const columns=['Classe','Élèves inscrits','Ayant versé','À jour','Facturé (FCFA)','Encaissé brut (FCFA)','Remboursé (FCFA)','Encaissé net (FCFA)','Reste à payer (FCFA)'];
const classValues=(r:any)=>[r.classroom,r.students,r.payingStudents,r.paidStudents,r.invoiced,r.grossPaid,r.refunded,r.paid,r.balance];
const states={PAID:'Payée',PARTIAL:'Partiellement payée',UNPAID:'Impayée',NOT_INVOICED:'Non facturée'};
export async function exportRegistration(report:any,format:string,filters:Record<string,unknown>){
 const scope=[report.academicYear.name,report.classes.find((c:any)=>c.id===filters.classroomId)?.name||(filters.classroomId==='UNASSIGNED'?'Sans classe':'Toutes les classes'),filters.cycle==='PRESCHOOL'?'Maternelle':filters.cycle==='ELEMENTARY'?'Préscolaire / élémentaire':filters.cycle==='OTHER'?'Autres programmes':'Tous les cycles','Journée continue : '+(filters.fullDay==='true'?'Oui':filters.fullDay==='false'?'Non':'Tous'),states[String(filters.status)]||(filters.status==='OUTSTANDING'?'Non soldée':'Toutes les situations'),filters.search?'Recherche : '+filters.search:''].filter(Boolean).join(' · ');
 const tables=[{name:'Classes',headers:columns,rows:[...report.classSummaries.map(classValues),classValues({...report.totals,classroom:'TOTAL GÉNÉRAL'})]},
 {name:'Élèves',headers:['Nom','Matricule','Classe','Journée continue','Facturé (FCFA)','Payé brut (FCFA)','Remboursé (FCFA)','Encaissé net (FCFA)','Reste à payer (FCFA)','Situation'],rows:report.rows.map((r:any)=>[r.name,r.matricule,r.classroom,r.fullDay?'Oui':'Non',r.invoiced,r.grossPaid,r.refunded,r.paid,r.balance,states[r.status]||r.status])}];
 if(format==='csv'){
  const cell=(v:unknown)=>'"'+String(typeof v==='string'&&/^[\s]*[=+@\-]/.test(v)?"'"+v:v??'').replaceAll('"','""')+'"';
  const lines=[['SYNTHÈSE DES INSCRIPTIONS',report.academicYear.name],[scope],[],...tables.flatMap(t=>[[t.name],t.headers,...t.rows,[]])];
  return {buffer:Buffer.from('\uFEFF'+lines.map(r=>r.map(cell).join(';')).join('\r\n')),mime:'text/csv; charset=utf-8',extension:'csv'};
 }
 const wb=new ExcelJS.Workbook();wb.creator='Assakina School';wb.title='Synthèse des inscriptions';
 const logo=wb.addImage({buffer:readFileSync(join(__dirname,'../data-transfer/assets/school-logo.png')) as any,extension:'png'});
 for(const table of tables){
  const s=wb.addWorksheet(table.name,{views:[{state:'frozen',ySplit:6}],pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
  s.columns=table.headers.map((h,i)=>({width:i<3?29:23}));
  s.addImage(logo,{tl:{col:0,row:0},ext:{width:62,height:62}});s.mergeCells(1,2,2,table.headers.length);s.getCell(1,2).value='ABOU OUBAYDA AS SAKINA · SYNTHÈSE DES INSCRIPTIONS';s.getCell(1,2).font={bold:true,size:15,color:{argb:'FF14532D'}};
  s.mergeCells(3,1,3,table.headers.length);s.getCell(3,1).value=report.academicYear.name+' · Encaissements réels des inscriptions uniquement';
  s.mergeCells(4,1,4,table.headers.length);s.getCell(4,1).value=scope;s.getRow(4).height=36;s.getCell(4,1).alignment={wrapText:true,vertical:'middle'};
  s.getRow(6).values=table.headers;s.getRow(6).height=32;
  s.getRow(6).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF14532D'}};c.font={bold:true,color:{argb:'FFFFFFFF'}};c.alignment={wrapText:true,vertical:'middle'};});
  table.rows.forEach((row:any[],index:number)=>{const r=s.addRow(row);r.height=26;r.eachCell(c=>{c.alignment={vertical:'middle',wrapText:true};if(typeof c.value==='number')c.numFmt='#,##0';if(index%2===0)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F8F4'}};});});
  if(table.name==='Classes')s.lastRow!.font={bold:true,color:{argb:'FF14532D'}};
  s.autoFilter={from:{row:6,column:1},to:{row:6+table.rows.length-(table.name==='Classes'?1:0),column:table.headers.length}};
  s.pageSetup.printTitlesRow='1:6';
 }
 return {buffer:Buffer.from(await wb.xlsx.writeBuffer()),mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',extension:'xlsx'};
}
