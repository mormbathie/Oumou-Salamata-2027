import { taughtBy, teaches } from './role-scope';

describe('Classes taught by a teacher (main teacher or other teacher of the class)', () => {
  it('matches the main teacher or one of the other teachers, whatever the e-mail case', () => {
    const classroom = { teacher: { email: 'main@ecole.sn' }, coTeachers: [{ user: { email: 'Arabe@Ecole.sn' } }] };
    expect(teaches(classroom, 'MAIN@ecole.sn')).toBe(true);
    expect(teaches(classroom, 'arabe@ecole.sn')).toBe(true);
    expect(teaches(classroom, 'autre@ecole.sn')).toBe(false);
  });
  it('never matches without an e-mail or a class', () => {
    expect(teaches({ teacher: { email: '' }, coTeachers: [{ user: { email: '' } }] }, '')).toBe(false);
    expect(teaches({ teacher: null, coTeachers: [] }, undefined)).toBe(false);
    expect(teaches(null, 'main@ecole.sn')).toBe(false);
  });
  it('builds one filter covering both ways of teaching a class', () => {
    expect(taughtBy('main@ecole.sn')).toEqual({ OR: [
      { teacher: { is: { email: { equals: 'main@ecole.sn', mode: 'insensitive' } } } },
      { coTeachers: { some: { user: { email: { equals: 'main@ecole.sn', mode: 'insensitive' } } } } },
    ] });
  });
});
