// Cash book on a real database: expenses and other money in or out, never mixed with family payments.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{CashbookService}=require('../dist/src/cashbook/cashbook.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),service=new CashbookService(db);
 const director={userId:'kc-cb-'+tag,username:'cb-'+tag,firstName:'Awa',lastName:'Directrice',roles:['DIRECTEUR']};
 const accountant={userId:'kc-cb2-'+tag,username:'cb2-'+tag,firstName:'Moussa',lastName:'Comptable',roles:['COMPTABLE']};
 const ids=[];let category,income;
 const paymentsBefore=await db.payment.count(),closingsBefore=await db.cashClosing.count();
 try{
  // Default categories are created once, even when two people open the page at the same time.
  const [a,b]=await Promise.all([service.categories(),service.categories()]);
  assert.ok(a.length>=10);assert.equal(a.length,b.length);
  assert.ok(a.some(c=>c.name==='Salaires et primes'&&c.fields.some(f=>f.label==='Employé'&&f.required)));
  category=await service.createCategory({name:'Gardiennage '+tag,direction:'OUT',fields:[{label:'Agent',required:true},{label:'Mode',type:'select',options:['Caisse','Banque',' Caisse ']}]},director);
  ids.push(category.id);assert.deepEqual(category.fields[1].options,['Caisse','Banque']);
  await assert.rejects(service.createCategory({name:'X',direction:'BOTH'},director),/dépense ou d’une entrée/);
  await assert.rejects(service.createCategory({name:'X',direction:'OUT',fields:[{label:'Choix',type:'select',options:[]}]},director),/entre 1 et 30 choix/);

  // An expense: checked amount, date and required fields; numbered DEP-…; recorded with its author.
  await assert.rejects(service.createEntry({categoryId:category.id,amount:1500.5,date:'2026-11-02',values:{}},accountant),/Montant invalide/);
  await assert.rejects(service.createEntry({categoryId:category.id,amount:15000,date:'2999-01-01',values:{}},accountant),/futur/);
  await assert.rejects(service.createEntry({categoryId:category.id,amount:15000,date:'2026-02-30',values:{}},accountant),/Date invalide/);
  await assert.rejects(service.createEntry({categoryId:category.id,amount:15000,date:'2026-11-02',values:{}},accountant),/« Agent » est obligatoire/);
  await assert.rejects(service.createEntry({categoryId:category.id,amount:15000,date:'2026-11-02',values:{[category.fields[0].key]:'Ibou',[category.fields[1].key]:'Poche'}},accountant),/Choix invalide/);
  const expense=await service.createEntry({categoryId:category.id,amount:15000,date:'2026-11-02',paymentMethod:'WAVE',values:{[category.fields[0].key]:'Ibou',[category.fields[1].key]:'Caisse'}},accountant);
  assert.match(expense.number,/^DEP-2026-[0-9A-F]{6}$/);assert.equal(expense.label,'Gardiennage '+tag);assert.equal(expense.createdByName,'Moussa Comptable');
  assert.deepEqual(expense.details.map(d=>d.value),['Ibou','Caisse']);
  const giftCategory=(await service.categories()).find(c=>c.name==='Don ou subvention');
  income=await service.createEntry({categoryId:giftCategory.id,amount:40000,date:'2026-11-03',label:'Don '+tag,values:{}},director);
  assert.match(income.number,/^ENT-2026-/);

  // Totals of the period: income − expense; a cancelled entry stays visible but no longer counts.
  const period={from:'2026-11-01',to:'2026-11-30',search:tag};
  let list=await service.entries(period);
  assert.deepEqual(list.totals,{income:40000,expense:15000,net:25000,count:2});
  // A correction keeps the number, says who corrected it and keeps the old values in the history.
  await assert.rejects(service.updateEntry(expense.id,{amount:15000},director),/Aucune modification/);
  await assert.rejects(service.updateEntry(expense.id,{categoryId:giftCategory.id},director),/une dépense ne devient pas une entrée/);
  const fixed=await service.updateEntry(expense.id,{amount:12500,values:{[category.fields[0].key]:'Ibrahima'}},director);
  assert.equal(fixed.number,expense.number);assert.equal(fixed.amount,12500);assert.equal(fixed.editedByName,'Awa Directrice');assert.equal(fixed.editCount,1);
  assert.deepEqual(fixed.details.map(d=>d.value),['Ibrahima']);
  const history=await db.businessAudit.findFirst({where:{action:'CASHBOOK_ENTRY_UPDATED',entityId:expense.id}});
  const changes=JSON.parse(history.details);assert.equal(changes.before.amount,15000);assert.equal(changes.after.amount,12500);assert.deepEqual(changes.changed,['amount','details']);
  await assert.rejects(service.cancelEntry(income.id,'',director),/motif/);
  await service.cancelEntry(income.id,'Doublon de saisie',director);
  await assert.rejects(service.cancelEntry(income.id,'encore',director),/déjà annulée/);
  await assert.rejects(service.updateEntry(income.id,{amount:1},director),/annulée ne se modifie plus/);
  list=await service.entries(period);
  assert.deepEqual(list.totals,{income:0,expense:12500,net:-12500,count:1});
  assert.equal((await service.entries({...period,includeCancelled:'true'})).entries.length,2);
  // An archived category no longer takes new entries; its history stays.
  await service.updateCategory(category.id,{archived:true},director);
  await assert.rejects(service.createEntry({categoryId:category.id,amount:1000,date:'2026-11-04',values:{}},accountant),/catégorie active/);

  // The Excel file has the school's name and only the active entries.
  const file=await service.workbook(period);
  const ExcelJS=require('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load(file);
  assert.equal(wb.creator,'Groupe scolaire islamique Abou Oubayda As Sakina');
  const texts=[];wb.worksheets[0].eachRow(row=>row.eachCell(cell=>texts.push(String(cell.value))));
  assert.ok(texts.includes(expense.number));assert.ok(!texts.includes(income.number));assert.ok(!texts.join(' ').match(/Oumouna/i));

  // Separate register: no family payment, no cash closing was touched.
  assert.equal(await db.payment.count(),paymentsBefore);assert.equal(await db.cashClosing.count(),closingsBefore);
  const actions=(await db.businessAudit.findMany({where:{actorId:{in:[director.userId,accountant.userId]}},select:{action:true}})).map(r=>r.action);
  for(const action of ['CASHBOOK_CATEGORY_CREATED','CASHBOOK_ENTRY_CREATED','CASHBOOK_ENTRY_UPDATED','CASHBOOK_ENTRY_CANCELLED','CASHBOOK_CATEGORY_UPDATED'])assert.ok(actions.includes(action),action);
  console.log('PASS cashbook: categories with their fields, checked entries, corrections kept in history, cancellations, totals, Excel, never touches payments or closings');
 }finally{
  await db.businessAudit.deleteMany({where:{actorId:{in:[director.userId,accountant.userId]}}});
  await db.cashbookEntry.deleteMany({where:{OR:[{label:{contains:tag}},{categoryId:{in:ids}}]}});
  await db.cashbookCategory.deleteMany({where:{id:{in:ids}}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1);});
