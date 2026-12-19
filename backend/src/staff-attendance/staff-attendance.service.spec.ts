import { BadRequestException } from '@nestjs/common';
import { AttendanceStatus, Role } from '@prisma/client';
import { expectedOn, normaliseWorkDays, OFF_SCHEDULE, StaffAttendanceService } from './staff-attendance.service';

describe('StaffAttendanceService', () => {
  const actor = { userId: 'controller-1', username: 'control', firstName: 'Awa', lastName: 'Sow', roles: ['CONTROLEUR_PRESENCE'] };
  const teacher = { id: 'teacher-1', firstName: 'Ali', lastName: 'Fall', email: 'ali@example.com', role: Role.ENSEIGNANT };
  const settings = { timeZone: 'Africa/Dakar', startTime: '08:00', restDays: '' };
  const saturday = { timeZone: 'Africa/Dakar', startTime: '08:00', restDays: '0,6' };
  const prisma = {
    staffQrCard: { findUnique: jest.fn() },
    schoolCalendarSettings: { upsert: jest.fn() },
    schoolHoliday: { findUnique: jest.fn(), findMany: jest.fn() },
    staffAttendance: { findUnique: jest.fn(), upsert: jest.fn(), update: jest.fn(), createMany: jest.fn() },
    staffWorkSchedule: { findUnique: jest.fn() },
    timetableSlot: { findMany: jest.fn() },
    user: { findMany: jest.fn(), findUnique: jest.fn() },
  } as any;
  prisma.$executeRaw = jest.fn().mockResolvedValue(0);
  prisma.$transaction = (fn: any) => fn(prisma);
  const service = new StaffAttendanceService(prisma);
  const code = `ASSTAFF1:${'a'.repeat(48)}`;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.staffQrCard.findUnique.mockResolvedValue({ teacher });
    prisma.schoolCalendarSettings.upsert.mockResolvedValue(settings);
    prisma.schoolHoliday.findUnique.mockResolvedValue(null);
    prisma.staffAttendance.findUnique.mockResolvedValue(null);
    prisma.staffAttendance.upsert.mockImplementation(async ({ create }: any) => create);
    prisma.staffWorkSchedule.findUnique.mockResolvedValue(null);
    prisma.timetableSlot.findMany.mockResolvedValue([]);
  });
  afterEach(() => jest.useRealTimers());

  it('records the authenticated controller on arrival', async () => {
    const result = await service.scan(code, actor);
    expect(result.event).toBe('arrival');
    expect(prisma.staffAttendance.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ teacherId: teacher.id, checkInById: actor.userId, checkInByName: 'Awa Sow' }),
    }));
  });

  it('records the authenticated controller on departure', async () => {
    prisma.staffAttendance.findUnique.mockResolvedValue({ id: 'attendance-1', checkInAt: new Date(Date.now()-3600000), checkOutAt: null, status: AttendanceStatus.PRESENT });
    prisma.staffAttendance.update.mockImplementation(async ({ data }: any) => data);
    const result = await service.scan(code, actor);
    expect(result.event).toBe('departure');
    expect(prisma.staffAttendance.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ checkOutById: actor.userId, checkOutByName: 'Awa Sow' }),
    }));
  });

  it('rejects a scan on a holiday', async () => {
    prisma.schoolHoliday.findUnique.mockResolvedValue({ name: 'Fête scolaire' });
    await expect(service.scan(code, actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.staffAttendance.upsert).not.toHaveBeenCalled();
  });

  describe('working weeks', () => {
    // Saturday 19 December 2026, 09:20 in Dakar (UTC+0).
    const at = (iso: string) => jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate'] });

    it('accepts a Saturday punch for someone whose week includes Saturday, late from their own start', async () => {
      at('2026-12-19T09:20:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      prisma.staffWorkSchedule.findUnique.mockResolvedValue({ days: { '1': { start: '08:00' }, '6': { start: '09:00' } } });
      const result = await service.scan(code, actor, 'arrival');
      expect(result.event).toBe('arrival');
      expect(result.attendance).toEqual(expect.objectContaining({ status: AttendanceStatus.LATE, minutesLate: 20, reason: null }));
    });

    it('never refuses someone who comes on a day off: kept without lateness, marked off schedule', async () => {
      at('2026-12-19T09:20:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      const result = await service.scan(code, actor, 'arrival');
      expect(result.offSchedule).toBe(true);
      expect(result.attendance).toEqual(expect.objectContaining({ status: AttendanceStatus.PRESENT, minutesLate: 0, reason: OFF_SCHEDULE }));
    });

    it('marks absent only the staff expected that day', async () => {
      at('2026-12-19T18:00:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      prisma.user.findMany.mockResolvedValue([
        { id: 'sat', workSchedule: { days: { '6': { start: '09:00' } } }, timetableSlots: [] },
        { id: 'weekdays', workSchedule: { days: { '1': { start: '08:00' } } }, timetableSlots: [] },
        { id: 'school', workSchedule: null, timetableSlots: [] },
        { id: 'teaches-saturday', workSchedule: null, timetableSlots: [{ weekday: 6, start: '10:00' }] },
      ]);
      prisma.staffAttendance.createMany.mockResolvedValue({ count: 1 });
      await service.finalize('2026-12-19');
      expect(prisma.staffAttendance.createMany.mock.calls[0][0].data.map((row: any) => row.teacherId)).toEqual(['sat', 'teaches-saturday']);
    });

    it('refuses to close a day when nobody is expected', async () => {
      at('2026-12-19T18:00:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      prisma.user.findMany.mockResolvedValue([{ id: 'school', workSchedule: null }]);
      await expect(service.finalize('2026-12-19')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('falls back to the school calendar without a personal week', () => {
      expect(expectedOn(6, null, saturday)).toEqual({ works: false, start: '08:00', end: undefined, personal: false, source: 'school' });
      expect(expectedOn(2, { days: { '2': { start: '10:00' } } }, saturday)).toEqual({ works: true, start: '10:00', end: undefined, personal: true, source: 'personal' });
      expect(expectedOn(3, { days: { '2': { start: '10:00' } } }, saturday).works).toBe(false);
    });

    it('reads a teacher’s week from the class timetables first: days taught, from the first course', () => {
      const slots = [{ weekday: 6, start: '10:00' }, { weekday: 6, start: '09:00' }, { weekday: 3, start: '08:30' }];
      expect(expectedOn(6, { days: { '1': { start: '08:00' } } }, saturday, slots)).toEqual({ works: true, start: '09:00', end: undefined, personal: true, source: 'timetable' });
      expect(expectedOn(1, { days: { '1': { start: '08:00' } } }, saturday, slots).works).toBe(false);
      expect(expectedOn(1, { days: { '1': { start: '08:00' } } }, saturday, []).source).toBe('personal');
    });

    it('a Saturday course in the timetable makes the punch on time from that course', async () => {
      at('2026-12-19T09:05:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      prisma.timetableSlot.findMany.mockResolvedValue([{ weekday: 6, start: '09:00' }]);
      const result = await service.scan(code, actor, 'arrival');
      expect(result.attendance).toEqual(expect.objectContaining({ status: AttendanceStatus.LATE, minutesLate: 5, reason: null }));
    });

    it('an accepted leave excuses only the days the person is expected, not holidays nor days already punched', async () => {
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      // Teaches Monday, Tuesday and Saturday.
      prisma.user.findUnique.mockResolvedValue({ id: 't', role: 'ENSEIGNANT', roles: [], workSchedule: null, timetableSlots: [{ weekday: 1, start: '08:00' }, { weekday: 2, start: '08:00' }, { weekday: 6, start: '09:00' }] });
      prisma.schoolHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-22T00:00:00Z') }]);
      prisma.staffAttendance.findUnique.mockImplementation(async ({ where }: any) => where.teacherId_date.date.toISOString().startsWith('2026-12-26') ? { checkInAt: new Date() } : null);
      const days = await service.excuseLeave(prisma, 't', new Date('2026-12-21T00:00:00Z'), new Date('2026-12-28T00:00:00Z'), 'Absence autorisée (DEM-1)');
      expect(days).toEqual(['2026-12-21', '2026-12-28']);
      expect(prisma.staffAttendance.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ status: AttendanceStatus.EXCUSED, reason: 'Absence autorisée (DEM-1)' }) }));
    });

    it('notes an early departure before the end of the day’s last course, never refused', async () => {
      at('2026-12-19T11:20:00Z');
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(saturday);
      prisma.timetableSlot.findMany.mockResolvedValue([{ weekday: 6, start: '09:00', end: '10:00' }, { weekday: 6, start: '11:00', end: '12:00' }]);
      prisma.staffAttendance.findUnique.mockResolvedValue({ id: 'a1', checkInAt: new Date('2026-12-19T08:55:00Z'), checkOutAt: null });
      prisma.staffAttendance.update.mockImplementation(async ({ data }: any) => data);
      const early = await service.scan(code, actor, 'departure');
      expect(early.attendance).toEqual(expect.objectContaining({ minutesEarly: 40 }));
      expect((early as any).expectedEnd).toBe('12:00');
      at('2026-12-19T12:05:00Z');
      const onTime = await service.scan(code, actor, 'departure');
      expect(onTime.attendance).toEqual(expect.objectContaining({ minutesEarly: 0 }));
    });

    it('validates a working week', () => {
      expect(normaliseWorkDays({ '6': { start: '09:00', extra: 1 } })).toEqual({ '6': { start: '09:00' } });
      expect(() => normaliseWorkDays({})).toThrow(BadRequestException);
      expect(() => normaliseWorkDays({ '7': { start: '09:00' } })).toThrow(BadRequestException);
      expect(() => normaliseWorkDays({ '1': { start: '25:00' } })).toThrow(BadRequestException);
    });
  });
});
