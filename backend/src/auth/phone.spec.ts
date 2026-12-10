import { isStaff, normalizedPhone, phoneLogin } from './phone';

describe('Phone numbers used to sign in', () => {
  it('reads a Senegalese mobile in every usual notation', () => {
    for (const typed of ['77 123 45 67', '771234567', '+221 77 123 45 67', '00221771234567', '(77) 123-45-67']) {
      expect(normalizedPhone(typed)).toBe('221771234567');
    }
  });
  it('refuses landlines, short numbers and foreign numbers without their country code', () => {
    expect(normalizedPhone('33 823 45 67')).toBeNull();
    expect(normalizedPhone('12345')).toBeNull();
    expect(normalizedPhone('0612345678')).toBeNull();
    expect(normalizedPhone('+33 6 12 34 56 78')).toBe('33612345678');
  });
  it('treats only number-like sign-in text as a phone number', () => {
    expect(phoneLogin('awa.diop')).toBeNull();
    expect(phoneLogin('awa@ecole.sn')).toBeNull();
    expect(phoneLogin(' 77 123 45 67 ')).toBe('221771234567');
  });
  it('signs staff in by phone, never a parent-only account', () => {
    expect(isStaff({ role: 'PARENT', roles: ['PARENT'] })).toBe(false);
    expect(isStaff({ role: 'COMPTABLE', roles: ['COMPTABLE', 'PARENT'] })).toBe(true);
    expect(isStaff({ role: 'ENSEIGNANT', roles: [] })).toBe(true);
  });
});
