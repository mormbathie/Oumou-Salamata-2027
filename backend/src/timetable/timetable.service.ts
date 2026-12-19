import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { CURRENT_SLOTS } from '../staff-attendance/staff-attendance.service';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const LESSON_TYPES: Record<string, string> = { ABSENCE: 'Absence', AUTHORIZED: 'Absence autorisée', STRIKE: 'Faits de grève' };
const TEACHING_ROLES = ['ENSEIGNANT', 'OUSTAZ'];
const DAY_NAMES = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

export type SlotInput = { classKind?: string; classId?: string; weekday?: number; start?: string; end?: string; subject?: string; teacherId?: string | null; room?: string | null; groupName?: string | null };
type SlotLike = { id?: string; weekday: number; start: string; end: string; groupName?: string | null };

/** Two courses of the same day overlap when one starts before the other ends. */
export const overlaps = (a: SlotLike, b: SlotLike) => a.weekday === b.weekday && a.start < b.end && b.start < a.end;

/**
 * Two courses of one class may be at the same time only for two different parts of the class (girls / boys…):
 * both name their group and the names differ.
 */
export const classClash = (a: SlotLike, b: SlotLike) => overlaps(a, b) && !(a.groupName && b.groupName && a.groupName.trim().toLowerCase() !== b.groupName.trim().toLowerCase());

/** Checks a course sent by the direction. */
export function normaliseSlot(input: SlotInput) {
  const weekday = Number(input?.weekday);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new BadRequestException('Jour invalide.');
  const start = String(input?.start || ''), end = String(input?.end || '');
  if (!TIME.test(start) || !TIME.test(end)) throw new BadRequestException('Heures invalides (HH:MM).');
  if (start >= end) throw new BadRequestException('L’heure de fin doit être après l’heure de début.');
  if (start < '06:00' || end > '21:00') throw new BadRequestException('Les cours se placent entre 06:00 et 21:00.');
  const subject = String(input?.subject || '').trim();
  if (!subject || subject.length > 80) throw new BadRequestException('Indiquez la matière (80 caractères au plus).');
  const room = String(input?.room ?? '').trim() || null, groupName = String(input?.groupName ?? '').trim() || null;
  if ((room?.length || 0) > 40 || (groupName?.length || 0) > 40) throw new BadRequestException('Salle ou groupe trop long (40 caractères au plus).');
  const teacherId = input?.teacherId ? String(input.teacherId) : null;
  return { weekday, start, end, subject, room, groupName, teacherId };
}

const dateOnly = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new BadRequestException('Date invalide (AAAA-MM-JJ).');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('Date invalide.');
  return date;
};
const todayInDakar = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const fullName = (user?: { firstName: string; lastName: string } | null) => user ? `${user.firstName} ${user.lastName}`.trim() : null;
const SLOT_SELECT = {
  id: true, weekday: true, start: true, end: true, subject: true, room: true, groupName: true, teacherId: true, classroomId: true, arabicClassId: true, updatedByName: true,
  teacher: { select: { id: true, firstName: true, lastName: true } },
  classroom: { select: { id: true, name: true } }, arabicClass: { select: { id: true, name: true } },
} satisfies Prisma.TimetableSlotSelect;
const shape = (slot: Prisma.TimetableSlotGetPayload<{ select: typeof SLOT_SELECT }>) => ({
  id: slot.id, weekday: slot.weekday, start: slot.start, end: slot.end, subject: slot.subject, room: slot.room, groupName: slot.groupName, updatedByName: slot.updatedByName,
  teacherId: slot.teacherId, teacherName: fullName(slot.teacher),
  classKind: slot.classroomId ? 'FR' : 'AR', classId: slot.classroomId || slot.arabicClassId, className: slot.classroom?.name || slot.arabicClass?.name || '',
});
const order = (a: { weekday: number; start: string }, b: { weekday: number; start: string }) => ((a.weekday || 7) - (b.weekday || 7)) || a.start.localeCompare(b.start);

/**
 * Class timetables (French and Arabic classes of the current year), each teacher's timetable read from them,
 * and the end-of-day report: courses that did not take place (absence, authorised absence, strike) and
 * incidents in a class. The staff attendance reads the teachers' weeks from these timetables.
 */
@Injectable()
export class TimetableService {
  constructor(private readonly prisma: PrismaService) {}

  private classWhere(kind: string, id: string) {
    if (kind === 'FR') return { classroomId: id };
    if (kind === 'AR') return { arabicClassId: id };
    throw new BadRequestException('Type de classe invalide.');
  }

  /** Classes of the current year, the teachers and the subjects already used, for the forms. */
  async options() {
    const [classes, arabic, teachers, subjects, used] = await Promise.all([
      this.prisma.classroom.findMany({ where: { academicYear: { isCurrent: true } }, orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, name: true, level: true } }),
      this.prisma.arabicClass.findMany({ where: { academicYear: { isCurrent: true } }, orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, name: true, level: true } }),
      this.prisma.user.findMany({ where: { OR: [{ role: { in: TEACHING_ROLES as any } }, { roles: { hasSome: TEACHING_ROLES } }] }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, firstName: true, lastName: true } }),
      this.prisma.subject.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
      this.prisma.timetableSlot.findMany({ where: CURRENT_SLOTS, select: { subject: true }, distinct: ['subject'] }),
    ]);
    return {
      classes: [...classes.map(c => ({ kind: 'FR', ...c })), ...arabic.map(c => ({ kind: 'AR', ...c, name: c.name }))],
      teachers: teachers.map(t => ({ id: t.id, name: fullName(t) })),
      subjects: [...new Set([...subjects.map(s => s.name), ...used.map(s => s.subject)])].sort((a, b) => a.localeCompare(b, 'fr')),
    };
  }

  async classTimetable(kind: string, id: string) {
    const slots = await this.prisma.timetableSlot.findMany({ where: this.classWhere(kind, id), select: SLOT_SELECT });
    return slots.map(shape).sort(order);
  }

  async teacherTimetable(userId: string) {
    const teacher = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, firstName: true, lastName: true } });
    if (!teacher) throw new NotFoundException('Enseignant introuvable.');
    const slots = await this.prisma.timetableSlot.findMany({ where: { teacherId: userId, ...CURRENT_SLOTS }, select: SLOT_SELECT });
    const shaped = slots.map(shape).sort(order);
    const minutes = shaped.reduce((sum, s) => sum + (Number(s.end.slice(0, 2)) * 60 + Number(s.end.slice(3))) - (Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3))), 0);
    return { teacher: { id: teacher.id, name: fullName(teacher) }, slots: shaped, weeklyMinutes: minutes, courses: shaped.length };
  }

  async myTimetable(actor: ActingUser) {
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { id: true } });
    if (!user) throw new ForbiddenException('Compte introuvable.');
    return this.teacherTimetable(user.id);
  }

  /** A class must belong to the current year; the teacher must teach; no teacher in two places at once. */
  private async check(tx: Prisma.TransactionClient, classWhere: { classroomId?: string; arabicClassId?: string }, slot: ReturnType<typeof normaliseSlot>, ignoreId?: string) {
    const room = classWhere.classroomId
      ? await tx.classroom.findFirst({ where: { id: classWhere.classroomId, academicYear: { isCurrent: true } }, select: { name: true } })
      : await tx.arabicClass.findFirst({ where: { id: classWhere.arabicClassId, academicYear: { isCurrent: true } }, select: { name: true } });
    if (!room) throw new BadRequestException('Classe introuvable dans l’année en cours.');
    if (slot.teacherId) {
      const teacher = await tx.user.findUnique({ where: { id: slot.teacherId } });
      if (!teacher || !TEACHING_ROLES.some(role => teacher.role === role || teacher.roles.includes(role))) throw new BadRequestException('Choisissez un enseignant ou un oustaz.');
      const busy = (await tx.timetableSlot.findMany({ where: { teacherId: slot.teacherId, weekday: slot.weekday, ...CURRENT_SLOTS, ...(ignoreId ? { id: { not: ignoreId } } : {}) }, select: SLOT_SELECT }))
        .find(other => overlaps(slot, other));
      if (busy) throw new ConflictException(`${fullName(teacher)} a déjà cours le ${DAY_NAMES[busy.weekday].toLowerCase()} de ${busy.start} à ${busy.end} (${busy.classroom?.name || busy.arabicClass?.name}, ${busy.subject}).`);
    }
    const clash = (await tx.timetableSlot.findMany({ where: { ...classWhere, weekday: slot.weekday, ...(ignoreId ? { id: { not: ignoreId } } : {}) }, select: SLOT_SELECT }))
      .find(other => classClash(slot, other));
    if (clash) throw new ConflictException(`La classe a déjà ${clash.subject} de ${clash.start} à ${clash.end} ce jour-là. Pour deux groupes en même temps (filles / garçons…), indiquez un groupe différent sur chaque cours.`);
  }

  async createSlot(input: SlotInput, actor: ActingUser) {
    const slot = normaliseSlot(input), classWhere = this.classWhere(String(input?.classKind), String(input?.classId || '')), author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261220)`;
      await this.check(tx, classWhere, slot);
      const created = await tx.timetableSlot.create({ data: { ...classWhere, ...slot, updatedByName: author.name }, select: SLOT_SELECT });
      return shape(created);
    });
  }

  async updateSlot(id: string, input: SlotInput, actor: ActingUser) {
    const slot = normaliseSlot(input), author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261220)`;
      const current = await tx.timetableSlot.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Cours introuvable.');
      const classWhere = current.classroomId ? { classroomId: current.classroomId } : { arabicClassId: current.arabicClassId! };
      await this.check(tx, classWhere, slot, id);
      return shape(await tx.timetableSlot.update({ where: { id }, data: { ...slot, updatedByName: author.name }, select: SLOT_SELECT }));
    });
  }

  async deleteSlot(id: string) {
    const removed = await this.prisma.timetableSlot.deleteMany({ where: { id } });
    if (!removed.count) throw new NotFoundException('Cours introuvable.');
    return { deleted: true };
  }

  // ── End-of-day report ───────────────────────────────────────────────────────────────────────────────

  /** The courses of a day (all classes, or one) with what was reported, and the incidents. */
  async dayReport(dateStr: string, kind?: string, classId?: string) {
    const date = dateOnly(dateStr);
    const where: Prisma.TimetableSlotWhereInput = { weekday: date.getUTCDay(), ...CURRENT_SLOTS, ...(kind && classId ? this.classWhere(kind, classId) : {}) };
    const [slots, reports, incidents, holiday] = await Promise.all([
      this.prisma.timetableSlot.findMany({ where, select: SLOT_SELECT }),
      this.prisma.lessonReport.findMany({ where: { date } }),
      this.prisma.classIncident.findMany({ where: { date, ...(kind && classId ? this.classWhere(kind, classId) : {}) }, orderBy: { createdAt: 'asc' } }),
      this.prisma.schoolHoliday.findUnique({ where: { date } }),
    ]);
    const bySlot = new Map(reports.filter(r => r.slotId).map(r => [r.slotId!, r]));
    const lessons = slots.map(shape).sort((a, b) => a.className.localeCompare(b.className, 'fr') || a.start.localeCompare(b.start)).map(slot => ({ ...slot, report: bySlot.get(slot.id) || null }));
    // Reports whose course was removed from the timetable since: still shown.
    const orphans = reports.filter(r => !r.slotId || !slots.some(s => s.id === r.slotId));
    return { date: dateStr, holiday, lessons, orphans, incidents, types: LESSON_TYPES };
  }

  async reportLesson(input: { slotId?: string; date?: string; type?: string; fromTime?: string | null; note?: string | null }, actor: ActingUser) {
    const date = dateOnly(String(input?.date || ''));
    if (String(input.date) > todayInDakar()) throw new BadRequestException('On ne signale pas un cours d’un jour à venir.');
    const type = String(input?.type || '');
    if (!(type in LESSON_TYPES)) throw new BadRequestException('Type d’absence invalide.');
    const fromTime = input?.fromTime ? String(input.fromTime) : null;
    if (fromTime && !TIME.test(fromTime)) throw new BadRequestException('Heure invalide (HH:MM).');
    const note = String(input?.note ?? '').trim() || null;
    if ((note?.length || 0) > 500) throw new BadRequestException('Observation trop longue (500 caractères au plus).');
    const slot = await this.prisma.timetableSlot.findUnique({ where: { id: String(input?.slotId || '') }, select: SLOT_SELECT });
    if (!slot) throw new NotFoundException('Cours introuvable.');
    if (slot.weekday !== date.getUTCDay()) throw new BadRequestException('Ce cours n’a pas lieu ce jour de la semaine.');
    if (fromTime && (fromTime < slot.start || fromTime >= slot.end)) throw new BadRequestException(`L’heure doit être pendant le cours (${slot.start} – ${slot.end}).`);
    const author = actorStamp(actor), shaped = shape(slot);
    const data = { date, className: shaped.className, subject: slot.subject, start: slot.start, end: slot.end, teacherId: slot.teacherId, teacherName: shaped.teacherName, type, fromTime, note, recordedById: author.id, recordedByName: author.name };
    return this.prisma.$transaction(async tx => {
      const saved = await tx.lessonReport.upsert({ where: { slotId_date: { slotId: slot.id, date } }, update: data, create: { slotId: slot.id, ...data } });
      await tx.businessAudit.create({ data: { action: 'LESSON_NOT_HELD', entityId: saved.id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ date: input.date, className: data.className, subject: data.subject, hours: `${data.start}-${data.end}`, teacher: data.teacherName, type: LESSON_TYPES[type], fromTime, note }) } });
      return saved;
    });
  }

  async removeLessonReport(id: string, actor: ActingUser) {
    const report = await this.prisma.lessonReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Signalement introuvable.');
    const author = actorStamp(actor);
    await this.prisma.$transaction([
      this.prisma.lessonReport.delete({ where: { id } }),
      this.prisma.businessAudit.create({ data: { action: 'LESSON_REPORT_REMOVED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ date: report.date.toISOString().slice(0, 10), className: report.className, subject: report.subject, teacher: report.teacherName }) } }),
    ]);
    return { deleted: true };
  }

  async addIncident(input: { classKind?: string; classId?: string; date?: string; time?: string | null; description?: string }, actor: ActingUser) {
    const date = dateOnly(String(input?.date || ''));
    if (String(input.date) > todayInDakar()) throw new BadRequestException('On ne déclare pas un incident d’un jour à venir.');
    const classWhere = this.classWhere(String(input?.classKind), String(input?.classId || ''));
    const time = input?.time ? String(input.time) : null;
    if (time && !TIME.test(time)) throw new BadRequestException('Heure invalide (HH:MM).');
    const description = String(input?.description || '').trim();
    if (description.length < 3 || description.length > 1000) throw new BadRequestException('Décrivez l’incident (3 à 1 000 caractères).');
    const room = classWhere.classroomId
      ? await this.prisma.classroom.findUnique({ where: { id: classWhere.classroomId }, select: { name: true } })
      : await this.prisma.arabicClass.findUnique({ where: { id: classWhere.arabicClassId }, select: { name: true } });
    if (!room) throw new NotFoundException('Classe introuvable.');
    const author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      const incident = await tx.classIncident.create({ data: { ...classWhere, className: room.name, date, time, description, recordedById: author.id, recordedByName: author.name } });
      await tx.businessAudit.create({ data: { action: 'CLASS_INCIDENT', entityId: incident.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ date: input.date, className: room.name, time, description }) } });
      return incident;
    });
  }

  async removeIncident(id: string, actor: ActingUser) {
    const incident = await this.prisma.classIncident.findUnique({ where: { id } });
    if (!incident) throw new NotFoundException('Incident introuvable.');
    const author = actorStamp(actor);
    await this.prisma.$transaction([
      this.prisma.classIncident.delete({ where: { id } }),
      this.prisma.businessAudit.create({ data: { action: 'CLASS_INCIDENT_REMOVED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ date: incident.date.toISOString().slice(0, 10), className: incident.className, description: incident.description }) } }),
    ]);
    return { deleted: true };
  }

  /** Courses not held in a month, per teacher and type, with the incidents of the month. */
  async monthSummary(month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new BadRequestException('Mois invalide (AAAA-MM).');
    const start = new Date(`${month}-01T00:00:00.000Z`), end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const [reports, incidents] = await Promise.all([
      this.prisma.lessonReport.findMany({ where: { date: { gte: start, lt: end } }, orderBy: [{ date: 'asc' }, { start: 'asc' }] }),
      this.prisma.classIncident.findMany({ where: { date: { gte: start, lt: end } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    const teachers = new Map<string, { teacherName: string; ABSENCE: number; AUTHORIZED: number; STRIKE: number; minutes: number }>();
    for (const r of reports) {
      const key = r.teacherId || r.teacherName || '—';
      const row = teachers.get(key) || { teacherName: r.teacherName || 'Sans enseignant', ABSENCE: 0, AUTHORIZED: 0, STRIKE: 0, minutes: 0 };
      (row as any)[r.type] += 1;
      const from = r.fromTime || r.start;
      row.minutes += (Number(r.end.slice(0, 2)) * 60 + Number(r.end.slice(3))) - (Number(from.slice(0, 2)) * 60 + Number(from.slice(3)));
      teachers.set(key, row);
    }
    return { month, teachers: [...teachers.values()].sort((a, b) => a.teacherName.localeCompare(b.teacherName, 'fr')), reports, incidents, types: LESSON_TYPES };
  }
}
