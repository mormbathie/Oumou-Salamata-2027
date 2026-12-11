import { checkFund, invoiceFund, monthsBetween, ordinaryMonthly, salaryDue, servedMonth, splitPayment, timing, tuitionShares } from './funds';

describe('Monthly report pots', () => {
  it('splits a full-day tuition like the director: 12 500 F tuition and 22 500 F journée continue in CP', () => {
    const shares = tuitionShares({ type: 'TUITION', category: 'TUITION', amount: 35000 }, 12500);
    expect(shares).toEqual({ tuition: 12500, fullDay: 22500 });
    expect(tuitionShares({ type: 'TUITION', category: 'TUITION', amount: 12500 }, 12500)).toEqual({ tuition: 12500, fullDay: 0 });
  });

  it('pays the tuition first, then the journée continue', () => {
    const shares = { tuition: 12500, fullDay: 22500 };
    expect(splitPayment(shares, 0, 10000)).toEqual({ tuition: 10000, fullDay: 0 });
    expect(splitPayment(shares, 10000, 10000)).toEqual({ tuition: 2500, fullDay: 7500 });
    expect(splitPayment(shares, 20000, 15000)).toEqual({ tuition: 0, fullDay: 15000 });
  });

  it('takes a discount off the tuition part only when the invoice is below the ordinary tuition', () => {
    // Full-day pupil with a 5 000 F discount: 30 000 F billed, the ordinary 12 500 F still goes to the tuition.
    expect(tuitionShares({ type: 'TUITION', category: 'TUITION', amount: 30000, grossAmount: 35000 }, 12500)).toEqual({ tuition: 12500, fullDay: 17500 });
    expect(tuitionShares({ type: 'TUITION', category: 'TUITION', amount: 8000, grossAmount: 35000 }, 12500)).toEqual({ tuition: 8000, fullDay: 0 });
  });

  it('puts each kind of invoice in its pot', () => {
    const pot = (type: string, category: string | null, program?: string) => invoiceFund({ type, category, amount: 1 }, { level: 'CP', program });
    expect(pot('REGISTRATION', null)).toBe('INSCRIPTIONS');
    expect(pot('TUITION', 'TUITION')).toBe('MENSUALITES');
    expect(pot('TUITION', 'TUITION', 'DAARA_DAY')).toBe('HIFZ');
    expect(pot('OTHER', 'KARATE')).toBe('KARATE');
    expect(pot('OTHER', 'KIMONO')).toBe('KARATE');
    expect(pot('TRANSPORT', 'TRANSPORT')).toBe('TRANSPORT');
    expect(pot('OTHER', 'EVENING')).toBe('COURS_DU_SOIR');
    expect(pot('OTHER', 'SUPPLIES')).toBe('FOURNITURES');
    expect(pot('UNIFORM', null)).toBe('AUTRES');
  });

  it('reads the ordinary tuition of a full-day class from its programme', () => {
    expect(ordinaryMonthly({ level: 'CP', program: 'FULL_DAY' }, { programs: [{ id: 'ELEMENTARY', monthlyTuition: 12500 }] })).toBe(12500);
    expect(ordinaryMonthly({ level: 'CP', program: 'ELEMENTARY', registrationFee: 50000, monthlyTuition: 12500 }, null)).toBe(12500);
  });

  it('tells an on-time payment from a late one and from a June down payment', () => {
    expect(servedMonth({ type: 'TUITION', category: 'TUITION', amount: 1, billingMonth: '2027-06' })).toBe('2027-06');
    expect(servedMonth({ type: 'OTHER', category: 'KARATE', amount: 1, billingKey: 'KARATE:s:y:2027-01' })).toBe('2027-01');
    expect(timing('2027-01', '2027-01')).toBe('CURRENT');
    expect(timing('2026-12', '2027-01')).toBe('LATE');
    expect(timing('2027-06', '2027-01')).toBe('ADVANCE');
    expect(timing(null, '2027-01')).toBe('CURRENT');
  });

  it('uses the salary in force that month, a raise only from its month, nothing outside employment', () => {
    const employee = { startMonth: '2026-10', endMonth: '2027-05', rates: [{ fromMonth: '2026-10', amount: 60000 }, { fromMonth: '2026-12', amount: 80000 }] };
    expect(salaryDue(employee, '2026-09')).toBe(0);
    expect(salaryDue(employee, '2026-11')).toBe(60000);
    expect(salaryDue(employee, '2026-12')).toBe(80000);
    expect(salaryDue(employee, '2027-06')).toBe(0);
  });

  it('checks pots and lists the months of a school year', () => {
    expect(checkFund('KARATE')).toBe('KARATE');
    expect(checkFund('')).toBeNull();
    expect(() => checkFund('BANQUE')).toThrow('Caisse du bilan inconnue');
    expect(monthsBetween('2026-10', '2027-01')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
  });
});
