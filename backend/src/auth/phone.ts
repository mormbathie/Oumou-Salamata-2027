/**
 * A phone number in one canonical form, whatever the notation typed ("77 123 45 67", "+221 77…", "00221…"):
 * Senegalese mobiles become 2217XXXXXXXX, other countries are kept only when written in international form.
 */
export function normalizedPhone(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value || value.length > 30) return null;
  const international = value.startsWith('+') || value.startsWith('00');
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && digits.length === 9) digits = '221' + digits;
  if (digits.startsWith('221')) return /^2217\d{8}$/.test(digits) ? digits : null;
  if (!international) return null;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** What a person typed in the sign-in field, as a phone number when it looks like one. */
export function phoneLogin(value: unknown): string | null {
  const input = String(value ?? '').trim();
  return /^[+\d][\d\s().-]*$/.test(input) ? normalizedPhone(input) : null;
}

/** Staff roles: only these accounts sign in with the phone number saved on their account. */
export const STAFF_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];

export function isStaff(user: { role?: string | null; roles?: string[] | null } | null | undefined) {
  const roles = user?.roles?.length ? user.roles : user?.role ? [user.role] : [];
  return roles.some(role => STAFF_ROLES.includes(role));
}
