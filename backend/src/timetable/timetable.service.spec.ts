import { BadRequestException, ConflictException } from '@nestjs/common';
import { classClash, normaliseSlot, overlaps, TimetableService } from './timetable.service';
import { leavePeriod } from '../requests/requests.service';

const actor = { userId: 'kc-dir', username: 'dir', firstName: 'Awa', lastName: 'Ndiaye', roles: ['DIRECTEUR'] };
const slot = (weekday: number, start: string, end: string, groupName: string | null = null) => ({ weekday, start, end, groupName });

describe('Timetable', () => {
  it('sees overlapping courses, and lets two groups of one class have courses at the same time', () => {
    expect(overlaps(slot(1, '08:00', '09:00'), slot(1, '08:30', '10:00'))).toBe(true);
    expect(overlaps(slot(1, '08:00', '09:00'), slot(1, '09:00', '10:00'))).toBe(false);
    expect(overlaps(slot(1, '08:00', '09:00'), slot(2, '08:00', '09:00'))).toBe(false);
    expect(classClash(slot(1, '08:00', '09:00', 'Filles'), slot(1, '08:00', '09:00', 'Garçons'))).toBe(false);
    expect(classClash(slot(1, '08:00', '09:00', 'Filles'), slot(1, '08:00', '09:00', 'filles'))).toBe(true);
    expect(classClash(slot(1, '08:00', '09:00', 'Filles'), slot(1, '08:00', '09:00'))).toBe(true);
  });

  it('checks a course', () => {
    expect(normaliseSlot({ weekday: 6, start: '09:00', end: '10:00', subject: ' Arabe ', room: '', groupName: ' ' })).toEqual({ weekday: 6, start: '09:00', end: '10:00', subject: 'Arabe', room: null, groupName: null, teacherId: null });
    for (const bad of [{ weekday: 7 }, { start: '10:00', end: '09:00' }, { start: '05:00' }, { subject: '' }]) {
      expect(() => normaliseSlot({ weekday: 1, start: '08:00', end: '09:00', subject: 'Maths', ...bad })).toThrow(BadRequestException);
    }
  });

  describe('placing a course', () => {
    const tx: any = {
      $executeRaw: jest.fn(), classroom: { findFirst: jest.fn() }, arabicClass: { findFirst: jest.fn() }, user: { findUnique: jest.fn() },
      timetableSlot: { findMany: jest.fn(), create: jest.fn() },
    };
    const prisma: any = { $transaction: (fn: any) => fn(tx) };
    const service = new TimetableService(prisma);
    const input = { classKind: 'FR', classId: 'ce1', weekday: 1, start: '08:00', end: '09:00', subject: 'Maths', teacherId: 't1' };
    beforeEach(() => {
      jest.clearAllMocks();
      tx.classroom.findFirst.mockResolvedValue({ name: 'CE1' });
      tx.user.findUnique.mockResolvedValue({ id: 't1', firstName: 'Ali', lastName: 'Fall', role: 'ENSEIGNANT', roles: [] });
      tx.timetableSlot.findMany.mockResolvedValue([]);
      tx.timetableSlot.create.mockImplementation(async ({ data }: any) => ({ id: 's1', ...data, teacher: { id: 't1', firstName: 'Ali', lastName: 'Fall' }, classroom: { id: 'ce1', name: 'CE1' }, arabicClass: null, arabicClassId: null }));
    });

    it('saves a free course', async () => {
      await expect(service.createSlot(input, actor)).resolves.toEqual(expect.objectContaining({ className: 'CE1', teacherName: 'Ali Fall', classKind: 'FR' }));
    });

    it('refuses a teacher in two classes at the same time, naming the other class', async () => {
      tx.timetableSlot.findMany.mockResolvedValueOnce([{ ...slot(1, '08:30', '09:30'), subject: 'Arabe', classroom: { name: 'CP' }, arabicClass: null }]);
      await expect(service.createSlot(input, actor)).rejects.toThrow(ConflictException);
      await expect(service.createSlot(input, actor)).resolves.toBeTruthy();
      tx.timetableSlot.findMany.mockResolvedValueOnce([{ ...slot(1, '08:30', '09:30'), subject: 'Arabe', classroom: { name: 'CP' }, arabicClass: null }]);
      await expect(service.createSlot(input, actor)).rejects.toThrow('CP');
    });

    it('refuses someone who does not teach, and a class of another year', async () => {
      tx.user.findUnique.mockResolvedValueOnce({ id: 't1', firstName: 'A', lastName: 'B', role: 'COMPTABLE', roles: [] });
      await expect(service.createSlot(input, actor)).rejects.toThrow('enseignant');
      tx.classroom.findFirst.mockResolvedValueOnce(null);
      await expect(service.createSlot(input, actor)).rejects.toThrow('année en cours');
    });
  });

  describe('end-of-day report', () => {
    const prisma: any = { timetableSlot: { findUnique: jest.fn() }, $transaction: jest.fn() };
    const service = new TimetableService(prisma);
    it('refuses a future day, and a course not given that weekday', async () => {
      await expect(service.reportLesson({ slotId: 's', date: '2999-01-04', type: 'ABSENCE' }, actor)).rejects.toThrow('à venir');
      prisma.timetableSlot.findUnique.mockResolvedValue({ id: 's', weekday: 2, start: '08:00', end: '09:00', subject: 'Maths', classroomId: 'c', classroom: { name: 'CE1' }, teacher: null });
      await expect(service.reportLesson({ slotId: 's', date: '2026-12-14', type: 'ABSENCE' }, actor)).rejects.toThrow('jour de la semaine');
      await expect(service.reportLesson({ slotId: 's', date: '2026-12-15', type: 'STRIKE', fromTime: '09:30' }, actor)).rejects.toThrow('pendant le cours');
      await expect(service.reportLesson({ slotId: 's', date: '2026-12-15', type: 'OTHER' }, actor)).rejects.toThrow('Type');
    });
  });
});

describe('Leave requests', () => {
  it('needs a period in order, of 90 days at most', () => {
    expect(leavePeriod({ leaveStart: '2026-12-21', leaveEnd: '2026-12-23', leaveType: 'SYNDICALE' })).toEqual({ leaveType: 'SYNDICALE', leaveStart: new Date('2026-12-21T00:00:00Z'), leaveEnd: new Date('2026-12-23T00:00:00Z') });
    expect(leavePeriod({ leaveStart: '2026-12-21' }).leaveEnd).toEqual(new Date('2026-12-21T00:00:00Z'));
    expect(() => leavePeriod({})).toThrow('dates');
    expect(() => leavePeriod({ leaveStart: '2026-12-23', leaveEnd: '2026-12-21' })).toThrow('après');
    expect(() => leavePeriod({ leaveStart: '2026-01-01', leaveEnd: '2026-06-01' })).toThrow('90');
    expect(() => leavePeriod({ leaveStart: '2026-12-21', leaveType: 'VACANCES' })).toThrow('Type');
  });
});
