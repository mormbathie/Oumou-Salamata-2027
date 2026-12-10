import { Prisma } from '@prisma/client';

/**
 * An account may hold several roles: it gets the union of their rights. A teacher's restriction to their
 * own classes therefore applies only when none of the account's other roles already opens the same thing.
 */
export function teacherOnly(roles: string[] | null | undefined, wider: string[]) {
  return Boolean(roles?.includes('ENSEIGNANT') && !roles.some(role => wider.includes(role)));
}

/** Parents, their names and phone numbers are for the administration (admin, director, accountant) only. */
export const FAMILY_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];
export const seesFamilies = (roles: string[] | null | undefined) => Boolean(roles?.some(role => FAMILY_ROLES.includes(role)));

/** A pupil record shown to a teacher: the family is removed. */
export function withoutFamily<T extends Record<string, any>>(student: T): T {
  return { ...student, parent: null, parentId: null };
}

/** Holds a role, from the account's main role or from its role list. */
export const holdsRole = (user: { role?: string | null; roles?: string[] | null } | null | undefined, role: string) =>
  Boolean(user && (user.role === role || user.roles?.includes(role)));

/** Local accounts holding a role (main role or one of their roles). */
export const withRole = (role: string): Prisma.UserWhereInput => ({ OR: [{ role: role as any }, { roles: { has: role } }] });

/** The signed-in parent's own children: verified e-mail equal to the parent record's e-mail. */
export function ownChildren(requester: { email?: string; emailVerified?: boolean } | null | undefined): Prisma.StudentWhereInput | null {
  if (!requester?.email || !requester.emailVerified) return null;
  return { parent: { is: { email: { equals: requester.email, mode: 'insensitive' } } } };
}

export const isOwnChild = (student: { parent?: { email?: string | null } | null }, requester: { email?: string; emailVerified?: boolean } | null | undefined) =>
  Boolean(requester?.email && requester.emailVerified && String(student.parent?.email || '').toLowerCase() === requester.email.toLowerCase());
