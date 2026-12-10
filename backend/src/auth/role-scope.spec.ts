import { holdsRole, isOwnChild, seesFamilies, teacherOnly, withoutFamily } from './role-scope';

describe('Rights of accounts with several roles', () => {
  const wider = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];
  it('limits a teacher to their classes only when no other role opens everything', () => {
    expect(teacherOnly(['ENSEIGNANT'], wider)).toBe(true);
    expect(teacherOnly(['ENSEIGNANT', 'PARENT'], wider)).toBe(true);
    expect(teacherOnly(['COMPTABLE', 'ENSEIGNANT'], wider)).toBe(false);
    expect(teacherOnly(['COMPTABLE'], wider)).toBe(false);
  });
  it('shows families only to the administration', () => {
    expect(seesFamilies(['ENSEIGNANT'])).toBe(false);
    expect(seesFamilies(['CONTROLEUR_PRESENCE'])).toBe(false);
    expect(seesFamilies(['ENSEIGNANT', 'COMPTABLE'])).toBe(true);
    expect(withoutFamily({ id: 's1', parentId: 'p1', parent: { phone: '77' } })).toEqual({ id: 's1', parentId: null, parent: null });
  });
  it('recognises the teacher role in the main role or the role list', () => {
    expect(holdsRole({ role: 'COMPTABLE', roles: ['COMPTABLE', 'ENSEIGNANT'] }, 'ENSEIGNANT')).toBe(true);
    expect(holdsRole({ role: 'ENSEIGNANT', roles: [] }, 'ENSEIGNANT')).toBe(true);
    expect(holdsRole({ role: 'COMPTABLE', roles: ['COMPTABLE'] }, 'ENSEIGNANT')).toBe(false);
  });
  it('recognises a parent’s own child only with a verified e-mail', () => {
    const child = { parent: { email: 'Awa@Ecole.sn' } };
    expect(isOwnChild(child, { email: 'awa@ecole.sn', emailVerified: true })).toBe(true);
    expect(isOwnChild(child, { email: 'awa@ecole.sn', emailVerified: false })).toBe(false);
    expect(isOwnChild({ parent: { email: '' } }, { email: '', emailVerified: true })).toBe(false);
  });
});
