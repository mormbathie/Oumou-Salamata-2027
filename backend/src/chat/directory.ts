import { PrismaService } from '../prisma/prisma.service';
import { FAMILY_ROLES } from '../auth/role-scope';
import { rolesText } from '../inbox/inbox-events';

const APP_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];
/** Whom a parent can write to or ask: the administration and the accountant (the roles that see the families). */
export const PARENT_CONTACTS = FAMILY_ROLES;

/** `photo`: version of the profile photo (changes when it is replaced), or null without photo. */
export type Contact = { id: string; name: string; roles: string[]; label: string; photo: string | null };

/** Profile photo versions of these accounts (only those that have one). */
export async function photoVersions(prisma: PrismaService, ids?: string[]) {
  const rows = await prisma.accountProfile.findMany({ where: { photo: { not: null }, ...(ids ? { keycloakId: { in: ids } } : {}) }, select: { keycloakId: true, updatedAt: true } });
  return new Map(rows.map(row => [row.keycloakId, String(row.updatedAt.getTime())]));
}

export const appRoles = (roles?: (string | null | undefined)[] | null) => [...new Set((roles || []).map(role => String(role || '').toUpperCase()).filter(role => APP_ROLES.includes(role)))];
/** An account that is only a parent (not also a member of the staff). */
export const isPureParent = (roles?: string[] | null) => { const held = appRoles(roles); return held.length > 0 && held.every(role => role === 'PARENT'); };
const holdsAny = (roles: string[] | null | undefined, wanted: string[]) => appRoles(roles).some(role => wanted.includes(role));

/**
 * Can an account with `actorRoles` see (write to, ask, add to a group) an account with `targetRoles`?
 * Parents only reach the administration and the accountant; only those roles reach the parents, so a
 * teacher or an attendance controller never sees a parent's account.
 */
export function canReach(actorRoles: string[] | null | undefined, targetRoles: string[] | null | undefined) {
  if (isPureParent(actorRoles)) return holdsAny(targetRoles, PARENT_CONTACTS);
  if (isPureParent(targetRoles)) return holdsAny(actorRoles, FAMILY_ROLES);
  return true;
}

export const nameOf = (user: { firstName?: string | null; lastName?: string | null; username?: string | null; email?: string | null }) =>
  [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username || user.email || 'Compte';

/** The accounts this person can reach, by name (never themself, never an account without sign-in). */
export async function contactsOf(prisma: PrismaService, actor: { userId: string; roles?: string[] }): Promise<Contact[]> {
  const [users, photos] = await Promise.all([
    prisma.user.findMany({ where: { keycloakId: { not: null } }, select: { keycloakId: true, firstName: true, lastName: true, username: true, email: true, role: true, roles: true } }),
    photoVersions(prisma),
  ]);
  return users
    .map(user => { const roles = appRoles(user.roles?.length ? user.roles : [user.role]); return { id: user.keycloakId!, name: nameOf(user), roles, label: rolesText(roles), photo: photos.get(user.keycloakId!) ?? null }; })
    .filter(user => user.id !== actor.userId && user.roles.length && canReach(actor.roles, user.roles))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
