import { BadRequestException } from '@nestjs/common';

/** Accounts created without an e-mail get this reserved, never-delivered address (Keycloak and the local table need one). */
const NO_EMAIL_DOMAIN = 'sans-email.invalid';

export function placeholderEmail(username: string) {
  return `${String(username || '').trim().toLowerCase()}@${NO_EMAIL_DOMAIN}`;
}

/** The address shown on screen: the placeholder of an account without e-mail is shown empty. */
export function shownEmail(email?: string | null) {
  const value = String(email || '').trim();
  return value.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`) ? '' : value;
}

/** The e-mail is optional: empty gives the placeholder, otherwise it must look like an address. */
export function accountEmail(value: unknown, username: string) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!email) return placeholderEmail(username);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Adresse e-mail invalide (laissez le champ vide si la personne n’en a pas).');
  return email;
}
