import { canReach, isPureParent } from './directory';

describe('Who can reach whom', () => {
  it('keeps parents away from teachers and attendance controllers', () => {
    expect(canReach(['ENSEIGNANT'], ['PARENT'])).toBe(false);
    expect(canReach(['CONTROLEUR_PRESENCE'], ['PARENT'])).toBe(false);
    expect(canReach(['PARENT'], ['ENSEIGNANT'])).toBe(false);
    expect(canReach(['PARENT'], ['CONTROLEUR_PRESENCE'])).toBe(false);
  });

  it('lets the administration and the accountant reach the families, and parents reach them back', () => {
    for (const role of ['ADMIN', 'DIRECTEUR', 'COMPTABLE']) {
      expect(canReach([role], ['PARENT'])).toBe(true);
      expect(canReach(['PARENT'], [role])).toBe(true);
    }
    expect(canReach(['PARENT'], ['PARENT'])).toBe(false);
  });

  it('treats a parent who is also staff as staff, and staff reach each other', () => {
    expect(isPureParent(['PARENT', 'ENSEIGNANT'])).toBe(false);
    expect(canReach(['ENSEIGNANT'], ['PARENT', 'COMPTABLE'])).toBe(true);
    expect(canReach(['ENSEIGNANT'], ['DIRECTEUR'])).toBe(true);
    expect(canReach(['PARENT', 'ENSEIGNANT'], ['ENSEIGNANT'])).toBe(true);
  });
});
