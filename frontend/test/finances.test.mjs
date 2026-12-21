import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const catalog=JSON.parse(readFileSync(new URL('../src/i18n/catalog.json',import.meta.url),'utf8'));
const i18n={locale:()=> 'fr-FR',getLanguage:()=> 'fr',t:key=>catalog[key]?.fr||key,roleLabel:role=>role,statusLabel:status=>status};
function load(file,modules={}){
 const exports={};
 const source=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(source,{exports,require:key=>{assert.ok(key in modules,`Unexpected dependency ${key}`);return modules[key];},Intl,URL,Date,console,window:{location:{origin:'https://school.test'}}});
 return exports;
}
const billing=load('../src/utils/billing.ts',{'../i18n':i18n});
test('billing defaults use Dakar even across a month and year boundary',()=>{
 for(const tz of ['Africa/Tunis','Asia/Tokyo','America/Los_Angeles']){
  const previous=process.env.TZ;process.env.TZ=tz;
  try{assert.equal(billing.dakarMonth(new Date('2027-01-01T00:30:00+01:00')),'2026-12');assert.equal(billing.dakarMonth(new Date('2027-01-01T01:30:00+01:00')),'2027-01');}
  finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
 }
});
test('unknown periods remain explicit instead of being inferred from dates',()=>{
 assert.equal(billing.billingMonthLabel(null),'Mois non renseigné');assert.equal(billing.billingMonthLabel('2026-13'),'Mois non renseigné');assert.equal(billing.billingMonthLabel('2026-10'),'octobre 2026');
});
const {school}=load('../src/config/school.ts');
const print=load('../src/utils/financialPrint.ts',{'./billing':billing,'../i18n':i18n,'../config/school':{school}});
test('both invoice and receipt copies show the billed month independently of issue/payment dates',()=>{
 const invoice={invoiceNumber:'FAC-QA',type:'TUITION',billingMonth:'2026-10',createdAt:'2026-11-07T10:00:00Z',dueDate:'2026-11-10',academicYearId:'year',academicYear:{name:'2026-2027'},title:'Scolarité',amount:15000,paidAmount:5000,balance:10000,status:'PARTIAL',student:{firstName:'Awa',lastName:'Diop',matricule:'OS-QA'}};
 const payment={paymentNumber:'REC-QA',paymentDate:'2026-11-08T10:00:00Z',paymentMethod:'CASH',amount:5000};
 for(const html of [print.financialPrintHtml(invoice),print.financialPrintHtml(invoice,payment)]){
  assert.equal((html.match(/octobre 2026/g)||[]).length,2);assert.equal((html.match(/<article class="copy/g)||[]).length,2);assert.ok(html.includes('Exemplaire parent'));assert.ok(html.includes('Exemplaire comptabilité'));
 }
});

test('mandatory password update remains accessible before school prices load',()=>{
 const require=createRequire(import.meta.url),React=require('react'),server=require('react-dom/server');
 let mustChangePassword=true;
 const {FeeProvider}=load('../src/fees/FeeProvider.tsx',{'react':React,'react/jsx-runtime':require('react/jsx-runtime'),'../services/api':{default:{get:()=>Promise.reject(new Error('not connected'))}},'../config/school':{configureFees:()=>{}},'../auth/AuthContext':{useAuth:()=>({user:{mustChangePassword}})}});
 const child=React.createElement('div',null,'Changer mon mot de passe provisoire');
 const html=server.renderToStaticMarkup(React.createElement(FeeProvider,null,child));
 assert.ok(html.includes('Changer mon mot de passe provisoire'));assert.ok(!html.includes('Chargement des tarifs'));
 mustChangePassword=false;
 assert.ok(server.renderToStaticMarkup(React.createElement(FeeProvider,null,child)).includes('Chargement des tarifs'));
});
const groupedI18n={...i18n,t:(key,values=[])=>(catalog[key]?.fr||key).replace(/\{(\d+)\}/g,(_,i)=>String(values[Number(i)]??''))};
const grouped=load('../src/utils/groupedPrint.ts',{'./billing':billing,'../i18n':groupedI18n,'../config/school':{school},'./financialPrint':print,'./schoolMarks':{marksHtml:m=>m?.stamp?'<span class="marks"><img class="stamp" src="'+m.stamp+'"></span>':'',schoolMarks:async()=>null}});
test('grouped receipt merges consecutive months per pupil and keeps the school header',()=>{
 const awa={firstName:'Awa',lastName:'Diop',matricule:'AS-1',classroom:'CE1'},moussa={firstName:'Moussa',lastName:'Diop',matricule:'AS-2',classroom:'CI'};
 const lines=[...['2026-10','2026-11','2026-12'].map(m=>({amount:10000,title:'x',type:'TUITION',billingMonth:m,student:awa})),
  {amount:10000,title:'x',type:'TUITION',billingMonth:'2027-02',student:awa},
  {amount:15000,title:'Scolarité octobre 2026 - CI',type:'TUITION',billingMonth:'2026-10',student:moussa},
  {amount:3000,title:'Fournitures',type:'OTHER',billingMonth:null,student:moussa}];
 const rows=grouped.compactLines(lines);
 assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r=>[r.pupil,r.label,r.amount]))),[
  ['Awa Diop','Scolarité octobre 2026 → décembre 2026 (3 mois)',30000],['Awa Diop','Scolarité février 2027',10000],
  ['Moussa Diop','Scolarité octobre 2026',15000],['Moussa Diop','Fournitures',3000]]);
 const html=grouped.groupedDocumentHtml({kind:'receipt',reference:'RG-QA',date:'2026-11-08T10:00:00Z',academicYear:'2026-2027',payer:{firstName:'Fatou',lastName:'Diop',phone:'770000000'},paymentMethod:'WAVE',lines,total:68000});
 assert.match(html,new RegExp(school.name));assert.match(html,/REÇU DE PAIEMENT GROUPÉ/);assert.match(html,/RG-QA/);assert.match(html,/68 000 FCFA/);
 assert.equal(html.match(/<article/g).length,2);assert.doesNotMatch(html,/Oumouna/i);
});
test('PDF version does not open the print dialog, still splits an overloaded copy, and is named after the pupil',()=>{
 const invoice={invoiceNumber:'FAC-QA',type:'TUITION',billingMonth:'2026-10',academicYear:{name:'2026-2027'},title:'Scolarité',amount:15000,paidAmount:15000,balance:0,status:'PAID',student:{firstName:'Aïssatou',lastName:'Bâ'}};
 const payment={paymentNumber:'REC-2026-0012',paymentDate:'2026-11-08T10:00:00Z',paymentMethod:'CASH',amount:15000};
 const pdf=print.financialPrintHtml(invoice,payment,undefined,false),printed=print.financialPrintHtml(invoice,payment);
 assert.doesNotMatch(pdf,/window\.print\(\)/);assert.match(printed,/schoolFit\(\);window\.focus\(\);window\.print\(\)/);assert.match(pdf,/\.two-pages \.copy\{height:auto/);
 assert.equal(print.financialPdfName(invoice,payment),'Aissatou-Ba-REC-2026-0012.pdf');assert.equal(print.financialPdfName(invoice),'Aissatou-Ba-FAC-QA.pdf');
});
test('parent copy: one copy with its QR code, and a stamp only when the school uploaded one',()=>{
 const invoice={invoiceNumber:'FAC-QA',type:'TUITION',billingMonth:'2026-10',academicYear:{name:'2026-2027'},title:'Scolarité',amount:15000,paidAmount:15000,balance:0,status:'PAID',student:{firstName:'Awa',lastName:'Diop'}};
 const payment={id:'p1',paymentNumber:'REC-QA',paymentDate:'2026-11-08T10:00:00Z',paymentMethod:'CASH',amount:15000};
 const seal={qr:'data:image/png;base64,QR',url:'https://assakina-school.com/verifier/p1.code',stamp:null,signature:null,signerName:'',signerTitle:'La Direction'};
 const bare=print.financialPrintHtml(invoice,payment,undefined,false,seal);
 assert.equal(bare.match(/<article/g).length,1);assert.match(bare,/data:image\/png;base64,QR/);assert.match(bare,/parent-receipt/);
 assert.doesNotMatch(bare,/class="stamp"|class="marks"/);assert.doesNotMatch(bare,/Exemplaire comptabilité/);
 const stamped=print.financialPrintHtml(invoice,payment,undefined,false,{...seal,stamp:'data:image/png;base64,STAMP'});
 assert.match(stamped,/class="stamp" src="data:image\/png;base64,STAMP"/);
 assert.equal(print.financialPrintHtml(invoice,payment).match(/<article/g).length,2);
});
