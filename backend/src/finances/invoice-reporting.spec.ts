import {invoiceWhere,receiptTotals,financialTotals,validMonth,monthLabel} from './invoice-reporting';
import {registrationAdjustment,registrationSnapshot,schoolFees} from '../school/school-options';
describe('Actual financial reporting',()=>{
 it('never allocates partial payments and excludes cancelled receipts and their refunds',()=>{
  const invoice={amount:50000,balance:30000,status:'PARTIAL',payments:[{amount:12000,refunds:[]},{amount:8000,refunds:[]},{amount:50000,cancelledAt:new Date(),refunds:[{amount:1000}]}]};
  expect(receiptTotals(invoice)).toEqual({grossPaid:20000,refunded:0,paid:20000});
  expect(financialTotals([invoice])).toMatchObject({totalInvoiced:50000,totalCollected:20000,totalOutstanding:30000,byStatus:{PARTIAL:1}});
 });
 it('deducts refunds without generating debt',()=>{
  expect(financialTotals([{amount:50000,balance:0,status:'PAID',payments:[{amount:50000,refunds:[{amount:10000}]}]}])).toMatchObject({grossCollected:50000,totalRefunded:10000,totalCollected:40000,totalOutstanding:0});
 });
 it('combines categories, dates, school year, search and class without title guessing',()=>{
  const where=invoiceWhere({group:'TUITION',month:'2026-11',academicYearId:'y',classroomId:'c',search:'Awa',status:'PARTIAL'});
  expect(where).toMatchObject({cancelledAt:null,billingMonth:'2026-11',academicYearId:'y',status:'PARTIAL'});
  expect(JSON.stringify(where)).not.toContain('title');
  expect(invoiceWhere({group:'OTHER'}).AND).toEqual([{type:{notIn:['REGISTRATION','TUITION']}}]);
  expect(invoiceWhere({month:'UNKNOWN'}).billingMonth).toBeNull();
 });
 it.each([{month:'2026-13'},{status:'bad'},{type:'bad'},{group:'bad'},{search:'x'.repeat(151)}])('rejects malformed filters %j',q=>expect(()=>invoiceWhere(q)).toThrow());
 it('validates and formats calendar periods explicitly',()=>{expect(validMonth('2026-11')).toBe(true);expect(validMonth('Novembre')).toBe(false);expect(monthLabel('2027-07')).toBe('juillet 2027');});
});
describe('Prospective tariffs and historic snapshots',()=>{
 const maternal={level:'MS',program:'PRESCHOOL',registrationFee:50000,monthlyTuition:15000};
 const ci={level:'CI',program:'ELEMENTARY',registrationFee:40000,monthlyTuition:15000};
 it('charges only the confirmed new rates on new ordinary registrations',()=>{
  expect(schoolFees({},maternal).registrationFee).toBe(46000);expect(schoolFees({},ci).registrationFee).toBe(50000);
  expect(schoolFees({fullDay:true},maternal).registrationFee).toBe(65000);expect(schoolFees({fullDay:true},ci).registrationFee).toBe(65000);
  expect(schoolFees({supplies:true},ci).registrationFee).toBe(50000);
 });
 it('keeps old full-day adjustments and does not reprice unrelated historic changes',()=>{
  expect(registrationAdjustment({},{supplies:true},ci,ci,{amount:77500,registrationOptions:'{"supplies":true}'}).delta).toBe(0);
  expect(registrationAdjustment({},{fullDay:true},ci,ci,{amount:40000,registrationOptions:'{}'}).delta).toBe(25000);
  expect(registrationAdjustment({},{fullDay:true},maternal,maternal,{amount:50000,registrationOptions:'{}'}).delta).toBe(15000);
  expect(registrationAdjustment({},{fullDay:true},ci,ci,{amount:50000,registrationOptions:registrationSnapshot({})}).delta).toBe(15000);
 });
 it('does not change unconfirmed programmes, grades or custom tariffs',()=>{
  expect(schoolFees({}, {...ci,level:'CE2'}).registrationFee).toBe(40000);
  expect(schoolFees({}, {...maternal,registrationFee:55000}).registrationFee).toBe(55000);
  expect(schoolFees({}, {...ci,program:'FRANCO_ARAB_BOARDING',registrationFee:100000}).registrationFee).toBe(100000);
 });
});
