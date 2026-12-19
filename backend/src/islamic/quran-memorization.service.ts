import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { isOwnChild, familyEmails, pupilsTaughtBy } from '../auth/role-scope';
import { JUZ_AMMA_FIRST, SURAHS } from './quran-surahs';

export const MEMORIZATION_STATUSES = ['LEARNING', 'MEMORIZED', 'REVIEW'] as const;
export const APPRECIATIONS = ['EXCELLENT', 'TRES_BIEN', 'BIEN', 'PASSABLE', 'INSUFFISANT'] as const;
const JUZ_AMMA_SIZE = 114 - JUZ_AMMA_FIRST + 1;
/** Roles that see and manage every pupil's memorization and every halkha. */
const MANAGERS = ['ADMIN', 'DIRECTEUR'];
export const NO_CIRCLE = '__NONE__';

type Entry = { surah: number; status: string; recitedAt?: Date | null };
type User = ActingUser & { email?: string; emailVerified?: boolean };

/** Counts for one pupil: surahs and verses memorized, Juz Amma progress, last recitation. */
export function memorizationSummary(entries: Entry[]) {
  const memorized = entries.filter(entry => entry.status === 'MEMORIZED');
  const ayahs = memorized.reduce((sum, entry) => sum + (SURAHS[entry.surah - 1]?.[3] || 0), 0);
  const lastRecitedAt = entries.reduce<Date | null>((last, entry) => entry.recitedAt && (!last || entry.recitedAt > last) ? entry.recitedAt : last, null);
  return {
    memorized: memorized.length,
    learning: entries.filter(entry => entry.status === 'LEARNING').length,
    review: entries.filter(entry => entry.status === 'REVIEW').length,
    ayahsMemorized: ayahs,
    juzAmma: memorized.filter(entry => entry.surah >= JUZ_AMMA_FIRST).length,
    juzAmmaTotal: JUZ_AMMA_SIZE,
    lastRecitedAt: lastRecitedAt ? lastRecitedAt.toISOString() : null,
  };
}

const manages = (user?: User | null) => Boolean(user?.roles?.some(role => MANAGERS.includes(role)));
const cleanName = (value: unknown) => {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new BadRequestException('Le nom de la halkha est obligatoire.');
  if (name.length > 120) throw new BadRequestException('Le nom de la halkha : 120 caractères au maximum.');
  return name;
};

/**
 * Quran memorization and halkhas. The direction sees everything; an oustaz sees the pupils of the halkhas
 * entrusted to him; a teacher sees the pupils of the classes he teaches. Nobody here sees the families.
 */
@Injectable()
export class QuranMemorizationService {
  constructor(private readonly prisma: PrismaService) {}

  private async currentYearId() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, orderBy: { startDate: 'desc' } });
    return year?.id;
  }

  /** Halkhas entrusted to this account (by its Keycloak id). */
  async ownCircleIds(user?: User | null): Promise<string[]> {
    if (!user?.userId) return [];
    const rows = await this.prisma.quranCircleTeacher.findMany({ where: { user: { keycloakId: String(user.userId) }, circle: { active: true } }, select: { circleId: true } });
    return rows.map(row => row.circleId);
  }

  /** The pupils this account may follow; null for the direction (everyone). */
  async pupilScope(user?: User | null): Promise<Prisma.StudentWhereInput | null> {
    if (manages(user)) return null;
    const roles = user?.roles || [];
    const or: Prisma.StudentWhereInput[] = [];
    if (roles.includes('OUSTAZ')) {
      const circles = await this.ownCircleIds(user);
      if (circles.length) or.push({ quranCircleId: { in: circles } });
    }
    if (roles.includes('ENSEIGNANT') && user?.email) {
      or.push({ enrollments: { some: { status: 'REGISTERED', academicYear: { isCurrent: true }, ...pupilsTaughtBy(user.email) } } });
    }
    return or.length ? { OR: or } : { id: { in: [] } };
  }

  private async assertCanFollow(studentId: string, user: User) {
    const scope = await this.pupilScope(user);
    if (!scope) return;
    const allowed = await this.prisma.student.count({ where: { AND: [{ id: studentId }, scope] } });
    if (!allowed) throw new ForbiddenException('Cet élève n’est ni dans une de vos halkhas ni dans une de vos classes.');
  }

  /** Halkhas visible to this account (the direction: all of them, archived ones included). */
  async circles(user: User) {
    const own = manages(user) ? null : await this.ownCircleIds(user);
    const rows = await this.prisma.quranCircle.findMany({
      where: own ? { id: { in: own } } : {},
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, active: true, _count: { select: { students: { where: { status: 'ACTIVE' } } } },
        teachers: { select: { user: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    return rows.map(({ _count, teachers, ...circle }) => ({ ...circle, pupils: _count.students, oustaz: teachers.map(row => `${row.user.firstName} ${row.user.lastName}`.trim()) }));
  }

  async createCircle(body: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const name = cleanName(body?.name);
    if (await this.prisma.quranCircle.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) throw new BadRequestException('Une halkha porte déjà ce nom.');
    return this.prisma.$transaction(async tx => {
      const circle = await tx.quranCircle.create({ data: { name, createdByName: author.name } });
      await tx.businessAudit.create({ data: { action: 'QURAN_CIRCLE_CREATED', entityId: circle.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ name }) } });
      return circle;
    });
  }

  /** Renames a halkha or archives it (an archived halkha keeps its pupils, but no longer appears in the choices). */
  async updateCircle(id: string, body: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const circle = await this.prisma.quranCircle.findUnique({ where: { id } });
    if (!circle) throw new NotFoundException('Halkha introuvable.');
    const data: Prisma.QuranCircleUpdateInput = {};
    if (body?.name !== undefined) {
      data.name = cleanName(body.name);
      if (await this.prisma.quranCircle.findFirst({ where: { id: { not: id }, name: { equals: data.name as string, mode: 'insensitive' } } })) throw new BadRequestException('Une halkha porte déjà ce nom.');
    }
    if (body?.active !== undefined) data.active = body.active === true;
    return this.prisma.$transaction(async tx => {
      const updated = await tx.quranCircle.update({ where: { id }, data });
      await tx.businessAudit.create({ data: { action: 'QURAN_CIRCLE_UPDATED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ before: { name: circle.name, active: circle.active }, after: { name: updated.name, active: updated.active } }) } });
      return updated;
    });
  }

  /** Puts several pupils in a halkha (or takes them out with circleId null). */
  async assignPupils(body: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const ids: string[] = Array.isArray(body?.studentIds) ? [...new Set<string>(body.studentIds.map((id: unknown) => String(id)))] : [];
    if (!ids.length || ids.length > 500) throw new BadRequestException('Choisissez au moins un élève.');
    const circleId = body?.circleId ? String(body.circleId) : null;
    const circle = circleId ? await this.prisma.quranCircle.findUnique({ where: { id: circleId } }) : null;
    if (circleId && (!circle || !circle.active)) throw new BadRequestException('Halkha introuvable ou archivée.');
    const students = await this.prisma.student.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, quranCircleId: true } });
    if (students.length !== ids.length) throw new BadRequestException('Un des élèves est introuvable.');
    const changed = students.filter(student => student.quranCircleId !== circleId);
    await this.prisma.$transaction(async tx => {
      if (changed.length) await tx.student.updateMany({ where: { id: { in: changed.map(student => student.id) } }, data: { quranCircleId: circleId, updatedById: author.id, updatedByName: author.name } });
      if (changed.length) await tx.businessAudit.create({ data: { action: 'QURAN_CIRCLE_PUPILS_ASSIGNED', entityId: circleId || NO_CIRCLE, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ circle: circle?.name || null, students: changed.map(student => `${student.firstName} ${student.lastName}`.trim()) }) } });
    });
    return { updated: changed.length };
  }

  /** Oustaz accounts and the halkhas entrusted to each one. */
  async oustazAssignments() {
    const users = await this.prisma.user.findMany({
      where: { OR: [{ role: 'OUSTAZ' }, { roles: { has: 'OUSTAZ' } }] },
      select: { id: true, firstName: true, lastName: true, username: true, quranCircles: { select: { circleId: true } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return users.map(user => ({ id: user.id, name: `${user.firstName} ${user.lastName}`.trim() || user.username, username: user.username, circleIds: user.quranCircles.map(row => row.circleId) }));
  }

  /** Replaces the halkhas of one oustaz; the change is kept in the audit log. */
  async assignOustaz(userId: string, body: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const wanted: string[] = Array.isArray(body?.circleIds) ? [...new Set<string>(body.circleIds.map((id: unknown) => String(id)))] : [];
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, roles: true, firstName: true, lastName: true, quranCircles: { select: { circle: { select: { id: true, name: true } } } } } });
    if (!user) throw new NotFoundException('Compte introuvable.');
    if (user.role !== 'OUSTAZ' && !user.roles.includes('OUSTAZ')) throw new BadRequestException('Ce compte n’a pas le rôle Oustaz.');
    const circles = await this.prisma.quranCircle.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
    if (circles.length !== wanted.length) throw new BadRequestException('Halkha introuvable.');
    await this.prisma.$transaction([
      this.prisma.quranCircleTeacher.deleteMany({ where: { userId, circleId: { notIn: wanted } } }),
      ...wanted.map(circleId => this.prisma.quranCircleTeacher.upsert({ where: { circleId_userId: { circleId, userId } }, update: {}, create: { circleId, userId } })),
      this.prisma.businessAudit.create({ data: { action: 'OUSTAZ_HALKHAS_UPDATED', entityId: userId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ oustaz: `${user.firstName} ${user.lastName}`.trim(), previous: user.quranCircles.map(row => row.circle.name).sort(), circles: circles.map(circle => circle.name).sort() }) } }),
    ]);
    return (await this.oustazAssignments()).find(row => row.id === userId);
  }

  /** Active pupils with their progress, filtered by class and/or halkha, plus the per-class averages. */
  async overview(filters: { classroomId?: string; quranCircleId?: string }, user: User) {
    const scope = await this.pupilScope(user);
    const academicYearId = await this.currentYearId();
    const where: Prisma.StudentWhereInput[] = [{ status: 'ACTIVE', departure: { is: null } }];
    if (scope) where.push(scope);
    if (filters.quranCircleId) where.push({ quranCircleId: filters.quranCircleId === NO_CIRCLE ? null : String(filters.quranCircleId) });
    if (filters.classroomId) where.push({ enrollments: { some: { classroomId: String(filters.classroomId), academicYearId, status: 'REGISTERED' } } });
    const students = await this.prisma.student.findMany({
      where: { AND: where },
      select: {
        id: true, firstName: true, lastName: true, matricule: true, gender: true, quranLevel: true,
        quranCircle: { select: { id: true, name: true } },
        enrollments: { where: { academicYearId, status: 'REGISTERED' }, select: { classroom: { select: { id: true, name: true } } }, take: 1 },
        quranMemorization: { select: { surah: true, status: true, recitedAt: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const rows = students.map(({ enrollments, quranMemorization, ...student }) => ({
      ...student, classroom: enrollments[0]?.classroom || null, ...memorizationSummary(quranMemorization),
    }));
    const byClass = new Map<string, { classroomId: string | null; name: string; students: number; memorized: number }>();
    for (const row of rows) {
      const key = row.classroom?.id || 'none';
      const bucket = byClass.get(key) || { classroomId: row.classroom?.id || null, name: row.classroom?.name || 'Sans classe', students: 0, memorized: 0 };
      bucket.students += 1;
      bucket.memorized += row.memorized;
      byClass.set(key, bucket);
    }
    const totalMemorized = rows.reduce((sum, row) => sum + row.memorized, 0);
    return {
      students: rows,
      summary: {
        students: rows.length,
        totalMemorized,
        averageMemorized: rows.length ? Math.round((totalMemorized / rows.length) * 10) / 10 : 0,
        juzAmmaComplete: rows.filter(row => row.juzAmma === JUZ_AMMA_SIZE).length,
        toReview: rows.reduce((sum, row) => sum + row.review, 0),
        byClass: [...byClass.values()].map(bucket => ({ ...bucket, average: Math.round((bucket.memorized / bucket.students) * 10) / 10 })).sort((a, b) => b.average - a.average),
      },
    };
  }

  /** One pupil's sheet: every surah with its status, and the summary. A parent sees the sheet of his own children only. */
  async student(studentId: string, user: User) {
    const roles = user?.roles || [];
    const staff = roles.some(role => ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'].includes(role));
    const academicYearId = await this.currentYearId();
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true, firstName: true, lastName: true, matricule: true, quranLevel: true, ...familyEmails,
        quranCircle: { select: { id: true, name: true } },
        enrollments: { where: { academicYearId, status: 'REGISTERED' }, select: { classroom: { select: { id: true, name: true } } }, take: 1 },
        quranMemorization: { orderBy: { surah: 'asc' } },
      },
    });
    if (!student) throw new NotFoundException('Élève introuvable.');
    let allowed = false;
    if (staff) { try { await this.assertCanFollow(studentId, user); allowed = true; } catch { allowed = false; } }
    if (!allowed && roles.includes('PARENT')) {
      if (!user.emailVerified) throw new ForbiddenException('Vérifiez votre adresse e-mail pour voir le dossier de votre enfant.');
      allowed = isOwnChild(student, user);
    }
    if (!allowed) throw new ForbiddenException('Cet élève n’est pas rattaché à votre compte.');
    const { enrollments, quranMemorization, parent: _parent, guardians: _guardians, ...rest } = student;
    return { student: { ...rest, classroom: enrollments[0]?.classroom || null }, entries: quranMemorization, summary: memorizationSummary(quranMemorization) };
  }

  /** Sets (or clears, with status null) the status of one surah for one pupil. */
  async setSurah(studentId: string, surahValue: string, body: { status?: string | null; appreciation?: string | null; comment?: string | null; recitedAt?: string | null }, actor: User) {
    const surah = Number(surahValue);
    if (!Number.isInteger(surah) || surah < 1 || surah > 114) throw new BadRequestException('Numéro de sourate invalide (1 à 114).');
    if (!(await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } }))) throw new NotFoundException('Élève introuvable.');
    await this.assertCanFollow(studentId, actor);
    if (!body?.status) {
      await this.prisma.quranMemorization.deleteMany({ where: { studentId, surah } });
      return this.student(studentId, actor);
    }
    if (!(MEMORIZATION_STATUSES as readonly string[]).includes(body.status)) throw new BadRequestException('Statut invalide.');
    const appreciation = body.appreciation || null;
    if (appreciation && !(APPRECIATIONS as readonly string[]).includes(appreciation)) throw new BadRequestException('Appréciation invalide.');
    let recitedAt: Date | null = null;
    if (body.recitedAt) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.recitedAt)) throw new BadRequestException('Date de récitation invalide (AAAA-MM-JJ).');
      recitedAt = new Date(`${body.recitedAt}T00:00:00.000Z`);
      if (!Number.isFinite(recitedAt.getTime())) throw new BadRequestException('Date de récitation invalide (AAAA-MM-JJ).');
      if (recitedAt.getTime() > Date.now() + 86_400_000) throw new BadRequestException('La date de récitation ne peut pas être dans le futur.');
    } else if (body.status === 'MEMORIZED') recitedAt = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const comment = body.comment ? String(body.comment).trim().slice(0, 500) || null : null;
    const author = actorStamp(actor);
    const data = { status: body.status, appreciation, comment, recitedAt, recordedById: author.id, recordedByName: author.name };
    await this.prisma.quranMemorization.upsert({ where: { studentId_surah: { studentId, surah } }, create: { studentId, surah, ...data }, update: data });
    return this.student(studentId, actor);
  }

  /** The pupil's Quran level (stage of memorization), kept on the pupil record. */
  async setLevel(studentId: string, body: { quranLevel?: string | null }, actor: User) {
    const quranLevel = String(body?.quranLevel ?? '').trim();
    if (quranLevel.length > 400) throw new BadRequestException('Le niveau du Coran ne peut pas dépasser 400 caractères.');
    const before = await this.prisma.student.findUnique({ where: { id: studentId }, select: { quranLevel: true } });
    if (!before) throw new NotFoundException('Élève introuvable.');
    await this.assertCanFollow(studentId, actor);
    const author = actorStamp(actor);
    await this.prisma.$transaction([
      this.prisma.student.update({ where: { id: studentId }, data: { quranLevel: quranLevel || null, updatedById: author.id, updatedByName: author.name } }),
      this.prisma.businessAudit.create({ data: { action: 'STUDENT_QURAN_LEVEL_UPDATED', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ previous: before.quranLevel, quranLevel: quranLevel || null }) } }),
    ]);
    return this.student(studentId, actor);
  }
}
