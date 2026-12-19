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
  return { ...student, parent: null, parentId: null, ...('guardians' in student ? { guardians: [] } : {}) };
}

/** Holds a role, from the account's main role or from its role list. */
export const holdsRole = (user: { role?: string | null; roles?: string[] | null } | null | undefined, role: string) =>
  Boolean(user && (user.role === role || user.roles?.includes(role)));

/** Staff who punch in and out and may have their own working week (not the direction, parents or the APE). */
export const STAFF_ROLES = ['ENSEIGNANT', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'CONTROLEUR_PRESENCE', 'COMPTABLE'];
export const isStaff = (user: { role?: string | null; roles?: string[] | null } | null | undefined) => STAFF_ROLES.some(role => holdsRole(user, role));
export const withStaffRole = (): Prisma.UserWhereInput => ({ OR: [{ role: { in: STAFF_ROLES as any } }, { roles: { hasSome: STAFF_ROLES } }] });

/** Local accounts holding a role (main role or one of their roles). */
export const withRole = (role: string): Prisma.UserWhereInput => ({ OR: [{ role: role as any }, { roles: { has: role } }] });

/**
 * The signed-in parent's own children: verified e-mail equal to the e-mail of the main parent, or of one of the
 * other people responsible for the pupil (they see the child like the main parent; the main parent stays invoiced).
 */
export function ownChildren(requester: { email?: string; emailVerified?: boolean } | null | undefined): Prisma.StudentWhereInput | null {
  if (!requester?.email || !requester.emailVerified) return null;
  const email = { equals: requester.email, mode: 'insensitive' as const };
  return { OR: [{ parent: { is: { email } } }, { guardians: { some: { parent: { email } } } }] };
}

/** Load with a pupil so `isOwnChild` can be checked in memory. */
export const familyEmails = {
  parent: { select: { email: true } },
  guardians: { select: { parent: { select: { email: true } } } },
} as const;

type Family = { parent?: { email?: string | null } | null; guardians?: { parent?: { email?: string | null } | null }[] };
export const isOwnChild = (student: Family, requester: { email?: string; emailVerified?: boolean } | null | undefined) => {
  const wanted = requester?.email && requester.emailVerified ? requester.email.toLowerCase() : '';
  return Boolean(wanted) && (String(student.parent?.email || '').toLowerCase() === wanted
    || Boolean(student.guardians?.some(row => String(row.parent?.email || '').toLowerCase() === wanted)));
};

/** The main parent's identity papers are for the main parent and the school only, never for another responsible person. */
export const isMainParent = (student: { parent?: { email?: string | null } | null }, requester: { email?: string } | null | undefined) =>
  Boolean(requester?.email) && String(student.parent?.email || '').toLowerCase() === String(requester!.email).toLowerCase();

/** Classes taught by this account: as the main teacher or as one of the other teachers of the class. */
export function taughtBy(email: string | null | undefined): Prisma.ClassroomWhereInput {
  const match = { email: { equals: String(email || ''), mode: 'insensitive' as const } };
  return { OR: [{ teacher: { is: match } }, { coTeachers: { some: { user: match } } }] };
}

/** Select to load with a classroom so `teaches` can be checked in memory. */
export const teacherEmails = {
  teacher: { select: { email: true } },
  coTeachers: { select: { user: { select: { email: true } } } },
} as const;

type TaughtClass = { teacher?: { email?: string | null } | null; coTeachers?: { user?: { email?: string | null } | null }[] } | null | undefined;

/** True when the account (by e-mail) is the main teacher or one of the other teachers of the class. */
export function teaches(classroom: TaughtClass, email?: string | null) {
  const wanted = String(email || '').toLowerCase();
  if (!wanted || !classroom) return false;
  return String(classroom.teacher?.email || '').toLowerCase() === wanted
    || Boolean(classroom.coTeachers?.some(row => String(row.user?.email || '').toLowerCase() === wanted));
}

/** Arabic classes of the current year taught by this account: as the class's teacher, or as the teacher of one of its groups. */
export function arabicTaughtBy(email: string | null | undefined): Prisma.ArabicClassWhereInput {
  const match = { email: { equals: String(email || ''), mode: 'insensitive' as const } };
  return { academicYear: { isCurrent: true }, OR: [{ teacher: { is: match } }, { groups: { some: { teacher: { is: match } } } }] };
}

/**
 * Pupils this teacher sees through an Arabic class: the whole class, unless they lead a group of that class
 * (girls / boys…): then only the pupils of their own group(s).
 */
export function arabicPupilsTaughtBy(email: string | null | undefined): Prisma.StudentWhereInput {
  const match = { email: { equals: String(email || ''), mode: 'insensitive' as const } };
  return {
    arabicClass: { is: arabicTaughtBy(email) },
    OR: [
      { arabicClass: { is: { groups: { none: { teacher: { is: match } } } } } },
      { arabicGroup: { is: { teacher: { is: match } } } },
    ],
  };
}

/** Select to load with a pupil so `teachesArabic` can be checked in memory. */
export const arabicTeacherEmails = {
  arabicClass: { select: { academicYear: { select: { isCurrent: true } }, teacher: { select: { email: true } }, groups: { select: { teacher: { select: { email: true } } } } } },
  arabicGroup: { select: { teacher: { select: { email: true } } } },
} as const;

type EmailHolder = { teacher?: { email?: string | null } | null } | null | undefined;
type ArabicPupil = {
  arabicClass?: { academicYear?: { isCurrent: boolean } | null; teacher?: { email?: string | null } | null; groups?: EmailHolder[] } | null;
  arabicGroup?: EmailHolder;
} | null | undefined;

/** True when the account sees this pupil through their Arabic class of the current year (see `arabicPupilsTaughtBy`). */
export function teachesArabic(student: ArabicPupil, email?: string | null) {
  const wanted = String(email || '').toLowerCase();
  const room = student?.arabicClass;
  if (!wanted || !room?.academicYear?.isCurrent) return false;
  const mine = (row: EmailHolder) => String(row?.teacher?.email || '').toLowerCase() === wanted;
  const leadsGroup = Boolean(room.groups?.some(mine));
  if (leadsGroup) return mine(student!.arabicGroup);
  return String(room.teacher?.email || '').toLowerCase() === wanted;
}

const sameEmail = (email: string | null | undefined) => ({ email: { equals: String(email || ''), mode: 'insensitive' as const } });

/**
 * Enrollments whose pupil this teacher sees through a French class: in a class they teach, the whole class,
 * unless they lead a group of that class (girls / boys…): then only the pupils of their own group(s).
 */
export function pupilsTaughtBy(email: string | null | undefined): Prisma.EnrollmentWhereInput {
  const match = sameEmail(email);
  return {
    classroom: taughtBy(email),
    OR: [
      { classroom: { groups: { none: { teacher: { is: match } } } } },
      { classGroup: { is: { teacher: { is: match } } } },
    ],
  };
}

/** Select to load with an enrollment so `teachesPupil` can be checked in memory. */
export const pupilTeacherEmails = {
  classroom: { select: { ...teacherEmails, groups: { select: { teacher: { select: { email: true } } } } } },
  classGroup: { select: { teacher: { select: { email: true } } } },
} as const;

type TaughtEnrollment = {
  classroom?: (TaughtClass & { groups?: { teacher?: { email?: string | null } | null }[] }) | null;
  classGroup?: { teacher?: { email?: string | null } | null } | null;
} | null | undefined;

/** True when this teacher sees the pupil of this enrollment (see `pupilsTaughtBy`). */
export function teachesPupil(enrollment: TaughtEnrollment, email?: string | null) {
  const wanted = String(email || '').toLowerCase();
  if (!wanted || !enrollment?.classroom || !teaches(enrollment.classroom, email)) return false;
  const mine = (group?: { teacher?: { email?: string | null } | null } | null) => String(group?.teacher?.email || '').toLowerCase() === wanted;
  if (!enrollment.classroom.groups?.some(mine)) return true;
  return mine(enrollment.classGroup);
}

type SubjectTaughtClass = {
  teacher?: { email?: string | null } | null;
  coTeachers?: { subject?: string | null; user?: { email?: string | null } | null }[];
} | null | undefined;

/**
 * The only subject this teacher marks in the class (e.g. "Anglais" for the English teacher of CI, CP, CE1),
 * or null when they teach every subject of it (main teacher, or another teacher with no subject set).
 */
export function onlySubjectIn(classroom: SubjectTaughtClass, email?: string | null): string | null {
  const wanted = String(email || '').toLowerCase();
  if (!wanted || !classroom || String(classroom.teacher?.email || '').toLowerCase() === wanted) return null;
  const row = classroom.coTeachers?.find(item => String(item.user?.email || '').toLowerCase() === wanted);
  return row?.subject?.trim() || null;
}

/** Same subject name, whatever the case and the spaces. */
export const sameSubject = (name: string | null | undefined, wanted: string) =>
  String(name || '').trim().toLowerCase() === wanted.trim().toLowerCase();
