import { isStaff, withStaffRole } from '../auth/role-scope';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';

export type WorkDays = Record<string, { start: string; end?: string }>;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const OFF_SCHEDULE = 'Jour hors emploi du temps';

/** Parses the school's rest days ("0,6"). */
export const parseRestDays = (value: string) => value ? value.split(',').filter(Boolean).map(Number) : [];

/** Courses of the current school year (French or Arabic class). */
export const CURRENT_SLOTS = { OR: [{ classroom: { academicYear: { isCurrent: true } } }, { arabicClass: { academicYear: { isCurrent: true } } }] };
/** What to load with a staff member to know their week. */
export const WEEK_INCLUDE = { workSchedule: true, timetableSlots: { where: CURRENT_SLOTS, select: { weekday: true, start: true, end: true } } } as const;

/** A teacher's week read from the class timetables: the days they teach, from their first course to the end of their last. */
export function timetableWeek(slots: { weekday: number; start: string; end?: string }[] | null | undefined): WorkDays | null {
  if (!slots?.length) return null;
  const days: WorkDays = {};
  for (const slot of slots) {
    const day = days[String(slot.weekday)];
    if (!day) { days[String(slot.weekday)] = { start: slot.start, ...(slot.end ? { end: slot.end } : {}) }; continue; }
    if (slot.start < day.start) day.start = slot.start;
    if (slot.end && (!day.end || slot.end > day.end)) day.end = slot.end;
  }
  return days;
}

/**
 * Whether a staff member is expected on a weekday (0 = Sunday … 6 = Saturday) and from what time: from the
 * class timetables when they teach courses there, otherwise their own working week when the direction set
 * one, otherwise the school calendar (rest days and start of day).
 */
export function expectedOn(weekday: number, schedule: { days: unknown } | null | undefined, settings: { restDays: string; startTime: string }, slots?: { weekday: number; start: string; end?: string }[] | null) {
  const fromTimetable = timetableWeek(slots);
  const days = fromTimetable || (schedule?.days as WorkDays | undefined);
  if (days && typeof days === 'object') {
    const day = days[String(weekday)];
    return { works: Boolean(day), start: day?.start || settings.startTime, end: fromTimetable ? day?.end : undefined, personal: true, source: fromTimetable ? 'timetable' as const : 'personal' as const };
  }
  return { works: !parseRestDays(settings.restDays).includes(weekday), start: settings.startTime, end: undefined as string | undefined, personal: false, source: 'school' as const };
}

/** Checks and normalises a working week sent by the direction. */
export function normaliseWorkDays(input: unknown): WorkDays {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Emploi du temps invalide.');
  const days: WorkDays = {};
  for (const [key, value] of Object.entries(input as Record<string, any>)) {
    if (!/^[0-6]$/.test(key) || !value || typeof value !== 'object' || !TIME.test(value.start || '')) throw new BadRequestException('Jour ou heure d’arrivée invalide (HH:MM).');
    days[key] = { start: value.start };
  }
  if (!Object.keys(days).length) throw new BadRequestException('Choisissez au moins un jour de travail.');
  return days;
}

@Injectable()
export class StaffAttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  private date(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Date invalide (AAAA-MM-JJ).');
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('Date invalide.');
    return date;
  }

  private async settings() {
    return this.prisma.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  }

  private localTime(now: Date, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return { date: `${values.year}-${values.month}-${values.day}`, minutes: Number(values.hour) * 60 + Number(values.minute) };
  }

  async myCard(actor: { userId: string }) {
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, include: { staffCard: true } });
    if (!user || !isStaff(user)) throw new ForbiddenException('Carte réservée au personnel.');
    if (user.staffCard) return { code: `ASSTAFF1:${user.staffCard.token}` };
    const token = randomBytes(24).toString('hex');
    const saved = await this.prisma.staffQrCard.upsert({ where: { teacherId: user.id }, update: {}, create: { teacherId: user.id, token } });
    return { code: `ASSTAFF1:${saved.token}` };
  }

  async scan(code: string, actor: ActingUser, action?: 'arrival' | 'departure') {
    if (action !== undefined && !['arrival','departure'].includes(action)) throw new BadRequestException('Action de pointage invalide.');
    if (!/^ASSTAFF1:[0-9a-f]{48}$/.test(code || '')) throw new BadRequestException('QR code du personnel invalide.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const card = await tx.staffQrCard.findUnique({ where: { token: code.slice(9) }, include: { teacher: true } });
      if (!card?.teacher || !isStaff(card.teacher)) throw new NotFoundException('Membre du personnel introuvable.');
      return this.recordPunch(tx, card.teacher, actor, action);
    });
  }

  async recordPunch(tx: Prisma.TransactionClient, teacher: { id: string; firstName: string; lastName: string; email: string }, actor: ActingUser, action?: 'arrival' | 'departure') {
    const operator = actorStamp(actor);
    const settings = await tx.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const now = new Date(), local = this.localTime(now, settings.timeZone), date = this.date(local.date);
    const holiday = await tx.schoolHoliday.findUnique({ where: { date } });
    if (holiday) throw new BadRequestException(`Ce jour est férié : ${holiday.name}.`);
    const existing = await tx.staffAttendance.findUnique({ where: { teacherId_date: { teacherId: teacher.id, date } } });
    if (existing?.checkOutAt) return { teacher: this.safeTeacher(teacher), attendance: existing, event: 'already-complete' };
    const intent = action || (existing?.checkInAt ? 'departure' : 'arrival');
    if (intent === 'arrival' && existing?.checkInAt) return { teacher: this.safeTeacher(teacher), attendance: existing, event: 'already-arrived' };
    // Coming on a day outside one's week (a Saturday, a day without classes) is never refused: the arrival is
    // kept, without lateness, and marked so the direction sees it.
    const schedule = await tx.staffWorkSchedule.findUnique({ where: { userId: teacher.id } });
    const slots = await tx.timetableSlot.findMany({ where: { teacherId: teacher.id, ...CURRENT_SLOTS }, select: { weekday: true, start: true, end: true } });
    const expected = expectedOn(date.getUTCDay(), schedule, settings, slots);
    if (intent === 'departure') {
      if (!existing?.checkInAt) throw new BadRequestException('Enregistrez votre arrivée avant le départ.');
      if (!action && now.getTime() - existing.checkInAt.getTime() < 30000) return { teacher: this.safeTeacher(teacher), attendance: existing, event: 'already-arrived' };
      // Leaving before the end of the day's last course (class timetables): noted, never refused.
      const minutesEarly = expected.works && expected.end ? Math.max(0, Number(expected.end.slice(0, 2)) * 60 + Number(expected.end.slice(3)) - local.minutes) : 0;
      const attendance = await tx.staffAttendance.update({ where: { id: existing.id }, data: { checkOutAt: now, minutesEarly, checkOutById: operator.id, checkOutByName: operator.name } });
      return { teacher: this.safeTeacher(teacher), attendance, event: 'departure', ...(minutesEarly ? { expectedEnd: expected.end } : {}) };
    }
    const [hour, minute] = expected.start.split(':').map(Number);
    const minutesLate = expected.works ? Math.max(0, local.minutes - (hour * 60 + minute)) : 0;
    const status = minutesLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT, reason = expected.works ? null : OFF_SCHEDULE;
    const attendance = await tx.staffAttendance.upsert({
      where: { teacherId_date: { teacherId: teacher.id, date } },
      update: { checkInAt: now, status, minutesLate, reason, checkInById: operator.id, checkInByName: operator.name },
      create: { teacherId: teacher.id, date, checkInAt: now, status, minutesLate, reason, checkInById: operator.id, checkInByName: operator.name },
    });
    return { teacher: this.safeTeacher(teacher), attendance, event: 'arrival', offSchedule: !expected.works };
  }

  async myHistory(actor: { userId: string }, start?: string, end?: string) {
    const teacher = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, include: WEEK_INCLUDE });
    if (!teacher || !isStaff(teacher)) throw new ForbiddenException('Historique réservé au personnel.');
    const settings = await this.settings();
    const week = [1, 2, 3, 4, 5, 6, 0].map(weekday => ({ weekday, ...expectedOn(weekday, teacher.workSchedule, settings, teacher.timetableSlots) }));
    const records = await this.prisma.staffAttendance.findMany({
      where: { teacherId: teacher.id, date: { ...(start ? { gte: this.date(start) } : {}), ...(end ? { lte: this.date(end) } : {}) } },
      orderBy: { date: 'desc' }, take: 365,
    });
    return { teacher: this.safeTeacher(teacher), records, summary: this.summary(records), week };
  }

  async list(dateStr?: string) {
    const settings = await this.settings();
    const day = this.date(dateStr || this.localTime(new Date(), settings.timeZone).date);
    const teachers = await this.prisma.user.findMany({ where: withStaffRole(), include: WEEK_INCLUDE, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] });
    const records = await this.prisma.staffAttendance.findMany({ where: { date: day } });
    const byTeacher = new Map(records.map((record) => [record.teacherId, record]));
    const isRestDay = parseRestDays(settings.restDays).includes(day.getUTCDay());
    const holiday = await this.prisma.schoolHoliday.findUnique({ where: { date: day } });
    const rows = teachers.map((teacher) => ({ ...this.safeTeacher(teacher), roles: this.staffRoles(teacher), expected: expectedOn(day.getUTCDay(), teacher.workSchedule, settings, teacher.timetableSlots), attendance: byTeacher.get(teacher.id) || null }));
    return { date: day.toISOString().slice(0, 10), isRestDay, holiday, expectedCount: rows.filter(row => row.expected.works).length, teachers: rows };
  }

  async finalize(dateStr: string) {
    const settings = await this.settings();
    const today = this.localTime(new Date(), settings.timeZone).date;
    const day = this.date(dateStr);
    if (dateStr > today) throw new BadRequestException('Impossible de clôturer une date future.');
    const holiday = await this.prisma.schoolHoliday.findUnique({ where: { date: day } });
    if (holiday) throw new BadRequestException(`Ce jour est férié : ${holiday.name}.`);
    // Only the staff expected that day (their own week, or the school calendar) can be marked absent.
    const staff = await this.prisma.user.findMany({ where: withStaffRole(), select: { id: true, ...WEEK_INCLUDE } });
    const teachers = staff.filter(person => expectedOn(day.getUTCDay(), person.workSchedule, settings, person.timetableSlots).works);
    if (!teachers.length) throw new BadRequestException('Personne n’est attendu ce jour : c’est un jour de repos pour tout le personnel.');
    const result = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      return tx.staffAttendance.createMany({ data: teachers.map(teacher => ({ teacherId: teacher.id, date: day, status: AttendanceStatus.ABSENT })), skipDuplicates: true });
    });
    return { date: dateStr, absencesRecorded: result.count };
  }

  /** Everyone's working week, for the direction. */
  async schedules() {
    const [settings, staff] = await Promise.all([
      this.settings(),
      this.prisma.user.findMany({ where: withStaffRole(), include: WEEK_INCLUDE, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
    ]);
    return {
      settings,
      staff: staff.map(person => ({ ...this.safeTeacher(person), roles: this.staffRoles(person), schedule: person.workSchedule ? { days: person.workSchedule.days, updatedAt: person.workSchedule.updatedAt, updatedByName: person.workSchedule.updatedByName } : null, timetable: timetableWeek(person.timetableSlots) })),
    };
  }

  async setSchedule(userId: string, input: { days: unknown }, actor: ActingUser) {
    const days = normaliseWorkDays(input?.days), author = actorStamp(actor);
    const person = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!person || !isStaff(person)) throw new NotFoundException('Membre du personnel introuvable.');
    return this.prisma.$transaction(async tx => {
      const saved = await tx.staffWorkSchedule.upsert({ where: { userId }, update: { days, updatedById: author.id, updatedByName: author.name }, create: { userId, days, updatedById: author.id, updatedByName: author.name } });
      await tx.businessAudit.create({ data: { action: 'STAFF_SCHEDULE_SET', entityId: userId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ person: `${person.firstName} ${person.lastName}`.trim(), days }) } });
      return saved;
    });
  }

  /** Back to the school calendar. */
  async clearSchedule(userId: string, actor: ActingUser) {
    const author = actorStamp(actor);
    const removed = await this.prisma.staffWorkSchedule.deleteMany({ where: { userId } });
    if (removed.count) await this.prisma.businessAudit.create({ data: { action: 'STAFF_SCHEDULE_CLEARED', entityId: userId, actorId: author.id, actorName: author.name, actorRole: author.role, details: '{}' } });
    return { cleared: removed.count > 0 };
  }

  /** One day off granted by the direction (no class that day, authorised absence): recorded as excused. */
  async excuse(input: { userId: string; date: string; reason: string }, actor: ActingUser) {
    const date = this.date(input?.date), reason = input?.reason?.trim(), author = actorStamp(actor);
    if (!reason || reason.length > 200) throw new BadRequestException('Indiquez le motif (200 caractères au plus).');
    const person = await this.prisma.user.findUnique({ where: { id: input.userId } });
    if (!person || !isStaff(person)) throw new NotFoundException('Membre du personnel introuvable.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const existing = await tx.staffAttendance.findUnique({ where: { teacherId_date: { teacherId: person.id, date } } });
      if (existing?.checkInAt) throw new BadRequestException('Cette personne a déjà pointé ce jour-là.');
      const attendance = await tx.staffAttendance.upsert({
        where: { teacherId_date: { teacherId: person.id, date } },
        update: { status: AttendanceStatus.EXCUSED, minutesLate: 0, reason },
        create: { teacherId: person.id, date, status: AttendanceStatus.EXCUSED, reason },
      });
      await tx.businessAudit.create({ data: { action: 'STAFF_DAY_EXCUSED', entityId: person.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ person: `${person.firstName} ${person.lastName}`.trim(), date: input.date, reason }) } });
      return attendance;
    });
  }

  /**
   * An accepted leave: each day of the period on which the person is expected (and not a holiday) is recorded
   * as excused, unless they already punched in. Returns the days recorded.
   */
  async excuseLeave(tx: Prisma.TransactionClient, userId: string, start: Date, end: Date, reason: string) {
    const settings = await tx.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const person = await tx.user.findUnique({ where: { id: userId }, include: WEEK_INCLUDE });
    if (!person || !isStaff(person)) return [];
    const holidays = new Set((await tx.schoolHoliday.findMany({ where: { date: { gte: start, lte: end } } })).map(h => h.date.toISOString().slice(0, 10)));
    const days: string[] = [];
    for (let day = new Date(start); day <= end; day = new Date(day.getTime() + 86400000)) {
      const key = day.toISOString().slice(0, 10);
      if (holidays.has(key) || !expectedOn(day.getUTCDay(), person.workSchedule, settings, person.timetableSlots).works) continue;
      const existing = await tx.staffAttendance.findUnique({ where: { teacherId_date: { teacherId: userId, date: day } } });
      if (existing?.checkInAt) continue;
      await tx.staffAttendance.upsert({ where: { teacherId_date: { teacherId: userId, date: day } }, update: { status: AttendanceStatus.EXCUSED, minutesLate: 0, reason }, create: { teacherId: userId, date: day, status: AttendanceStatus.EXCUSED, reason } });
      days.push(key);
    }
    return days;
  }

  async getCalendar() {
    const [settings, holidays] = await Promise.all([this.settings(), this.prisma.schoolHoliday.findMany({ orderBy: { date: 'asc' } })]);
    return { settings, holidays };
  }

  async updateCalendar(input: { restDays: number[]; startTime: string; timeZone: string }) {
    if (!Array.isArray(input?.restDays) || input.restDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input?.startTime || '')) {
      throw new BadRequestException('Jours de repos ou heure de début invalides.');
    }
    try { new Intl.DateTimeFormat('fr-FR', { timeZone: input.timeZone }); } catch { throw new BadRequestException('Fuseau horaire invalide.'); }
    return this.prisma.schoolCalendarSettings.upsert({
      where: { id: 1 },
      update: { restDays: [...new Set(input.restDays)].sort().join(','), startTime: input.startTime, timeZone: input.timeZone },
      create: { id: 1, restDays: [...new Set(input.restDays)].sort().join(','), startTime: input.startTime, timeZone: input.timeZone },
    });
  }

  async addHoliday(input: { date: string; name: string }) {
    const date = this.date(input?.date);
    const name = input?.name?.trim();
    if (!name || name.length > 120) throw new BadRequestException('Nom du jour férié invalide.');
    return this.prisma.schoolHoliday.upsert({ where: { date }, update: { name }, create: { date, name } });
  }

  async removeHoliday(id: string) {
    await this.prisma.schoolHoliday.delete({ where: { id } });
    return { deleted: true };
  }

  private safeTeacher(teacher: { id: string; firstName: string; lastName: string; email: string }) {
    return { id: teacher.id, firstName: teacher.firstName, lastName: teacher.lastName, email: teacher.email };
  }

  private staffRoles(user: { role?: string | null; roles?: string[] | null }) {
    return [...new Set([user.role, ...(user.roles || [])])].filter((role): role is string => Boolean(role));
  }

  private summary(records: { status: AttendanceStatus; minutesLate: number; minutesEarly: number }[]) {
    return {
      present: records.filter((record) => record.status === AttendanceStatus.PRESENT).length,
      late: records.filter((record) => record.status === AttendanceStatus.LATE).length,
      absent: records.filter((record) => record.status === AttendanceStatus.ABSENT).length,
      excused: records.filter((record) => record.status === AttendanceStatus.EXCUSED).length,
      minutesLate: records.reduce((sum, record) => sum + record.minutesLate, 0),
      earlyDepartures: records.filter((record) => record.minutesEarly > 0).length,
      minutesEarly: records.reduce((sum, record) => sum + record.minutesEarly, 0),
    };
  }
}
