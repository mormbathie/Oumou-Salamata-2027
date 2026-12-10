jest.mock('../users/users.service', () => ({ UsersService: class {} }));
import { BadRequestException } from '@nestjs/common';
import { ClassesService } from './classes.service';

describe('Other teachers of a class', () => {
  const actor = { userId: 'kc-admin', username: 'admin', firstName: 'Awa', lastName: 'Diop', roles: ['ADMIN'] };
  const setup = (existing: string[] = []) => {
    const tx = {
      classroomTeacher: {
        findMany: jest.fn().mockResolvedValue(existing.map(userId => ({ userId }))),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      classroom: { update: jest.fn().mockResolvedValue({ id: 'c1', name: 'CP A' }) },
      businessAudit: { create: jest.fn() },
    };
    const prisma: any = {
      classroom: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', academicYearId: 'y1', teacherId: 'main', registrationFee: 0, monthlyTuition: 0 }), update: jest.fn() },
      user: { count: jest.fn(), findFirst: jest.fn() },
      schoolFeeSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((run: any) => run(tx)),
    };
    return { service: new ClassesService(prisma, {} as any), prisma, tx };
  };

  it('replaces the list, leaves out the main teacher and records who changed it', async () => {
    const { service, prisma, tx } = setup(['old']);
    prisma.user.count.mockResolvedValue(2);
    await service.update('c1', { coTeacherIds: ['arabic', 'quran', 'arabic', 'main'] }, actor);
    expect(prisma.user.count).toHaveBeenCalledWith({ where: expect.objectContaining({ id: { in: ['arabic', 'quran'] } }) });
    expect(tx.classroomTeacher.deleteMany).toHaveBeenCalledWith({ where: { classroomId: 'c1', userId: { notIn: ['arabic', 'quran'] } } });
    expect(tx.classroomTeacher.createMany).toHaveBeenCalledWith({ data: [{ classroomId: 'c1', userId: 'arabic' }, { classroomId: 'c1', userId: 'quran' }], skipDuplicates: true });
    const audit = tx.businessAudit.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ action: 'CLASS_TEACHERS_CHANGED', entityId: 'c1', actorId: 'kc-admin', actorName: 'Awa Diop' });
    expect(JSON.parse(audit.details)).toEqual({ classroom: 'CP A', added: ['arabic', 'quran'], removed: ['old'] });
  });

  it('refuses an account that is not a teacher or a malformed list', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(0);
    await expect(service.update('c1', { coTeacherIds: ['accountant'] }, actor)).rejects.toThrow('Un des professeurs est introuvable.');
    await expect(service.update('c1', { coTeacherIds: 'x' }, actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.update('c1', { coTeacherIds: Array.from({ length: 21 }, (_, i) => 'u' + i) }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes the new main teacher from the other teachers', async () => {
    const { service, prisma, tx } = setup(['arabic']);
    prisma.user.findFirst.mockResolvedValue({ id: 'arabic' });
    await service.update('c1', { teacherId: 'arabic' }, actor);
    expect(tx.classroomTeacher.deleteMany).toHaveBeenCalledWith({ where: { classroomId: 'c1', userId: 'arabic' } });
    expect(tx.classroom.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { teacherId: 'arabic' } });
  });

  it('writes no audit when nothing changed', async () => {
    const { service, prisma, tx } = setup(['arabic']);
    prisma.user.count.mockResolvedValue(1);
    await service.update('c1', { coTeacherIds: ['arabic'] }, actor);
    expect(tx.businessAudit.create).not.toHaveBeenCalled();
  });
});
