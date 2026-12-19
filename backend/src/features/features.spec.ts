jest.mock('../auth/guards/jwt-auth.guard', () => ({ JwtAuthGuard: class {} }));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { Reflector } from '@nestjs/core';
import { FeaturesService } from './features.service';
import { FeatureGuard } from './feature.guard';
import { FEATURE_KEY } from './feature.decorator';
import { ALWAYS_ON, FEATURES } from './feature-registry';
import { ClassListsController } from '../class-lists/class-lists.controller';
import { GradesController } from '../grades/grades.controller';
import { AttendanceController } from '../attendance/attendance.controller';
import { StaffAttendanceController } from '../staff-attendance/staff-attendance.controller';
import { TimetableController } from '../timetable/timetable.controller';
import { RequestsController } from '../requests/requests.controller';
import { ChatController } from '../chat/chat.controller';
import { NotificationsController } from '../notifications/notifications.controller';
import { DataTransferController } from '../data-transfer/data-transfer.controller';
import { FinancesController } from '../finances/finances.controller';
import { DiscountsController } from '../finances/discounts.controller';
import { SuppliesController } from '../finances/supplies.controller';
import { FeeSettingsController } from '../fee-settings/fee-settings.controller';
import { StudentsController } from '../students/students.controller';

const actor = { userId: 'admin', username: 'admin', roles: ['ADMIN'] };
const prisma = (rows: { key: string; enabled: boolean }[] = []) => ({
  featureFlag: { findMany: jest.fn(async () => rows), upsert: jest.fn() },
  businessAudit: { create: jest.fn() },
  $transaction: jest.fn(async (operations: unknown[]) => operations),
});

describe('Optional modules', () => {
  it('never lets money or the core records be switched off', () => {
    const keys = FEATURES.map(feature => feature.key);
    expect(keys.filter(key => ALWAYS_ON.includes(key))).toEqual([]);
    expect(keys).toEqual(['classLists', 'grades', 'attendance', 'staffAttendance', 'timetable', 'requests', 'messages', 'whatsapp', 'preschool', 'preschool.pickups', 'preschool.diary', 'preschool.health', 'islamicLife', 'quranReader', 'quranCircles', 'quranMemorization', 'boarding', 'boarding.rollCall', 'boarding.leaves', 'boarding.health', 'ape', 'dataTransfer']);
    for (const controller of [FinancesController, DiscountsController, SuppliesController, FeeSettingsController, StudentsController]) {
      expect(Reflect.getMetadata(FEATURE_KEY, controller)).toBeUndefined();
    }
  });

  it('tags the routes of each optional module', () => {
    expect([ClassListsController, GradesController, AttendanceController, StaffAttendanceController, TimetableController, RequestsController, ChatController, NotificationsController, DataTransferController].map(c => Reflect.getMetadata(FEATURE_KEY, c)))
      .toEqual(['classLists', 'grades', 'attendance', 'staffAttendance', 'timetable', 'requests', 'messages', 'whatsapp', 'dataTransfer']);
  });

  it('uses defaults and stored choices; unknown keys are never blocked', async () => {
    const service = new FeaturesService(prisma([{ key: 'grades', enabled: false }]) as any);
    await service.reload();
    expect(service.isEnabled('grades')).toBe(false);
    expect(service.isEnabled('attendance')).toBe(true);
    expect(service.isEnabled('autoTuition')).toBe(true);
    const off = new FeaturesService(prisma([{ key: 'preschool', enabled: false }]) as any);
    await off.reload();
    expect(off.isEnabled('preschool.diary')).toBe(false); // a sub-module follows its module
    expect(service.states()).toEqual({ classLists: true, grades: false, attendance: true, staffAttendance: true, timetable: true, requests: true, messages: true, whatsapp: true, preschool: true, 'preschool.pickups': true, 'preschool.diary': true, 'preschool.health': true, islamicLife: true, quranReader: true, quranCircles: true, quranMemorization: true, boarding: true, 'boarding.rollCall': true, 'boarding.leaves': true, 'boarding.health': true, ape: true, dataTransfer: true });
  });

  it('records each change with its author and rejects unknown or money modules', async () => {
    const db = prisma();
    const service = new FeaturesService(db as any);
    await service.set('grades', false, actor);
    expect(service.isEnabled('grades')).toBe(false);
    expect(db.businessAudit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'FEATURE_DISABLED', entityId: 'grades', actorId: 'admin' }) });
    await expect(service.set('autoTuition', false, actor)).rejects.toThrow('inconnue');
    await expect(service.set('discounts', false, actor)).rejects.toThrow('inconnue');
    await expect(service.set('grades', 'yes' as any, actor)).rejects.toThrow('invalide');
  });

  it('refuses the routes of a module that is switched off', async () => {
    const service = new FeaturesService(prisma([{ key: 'grades', enabled: false }]) as any);
    await service.reload();
    const guard = new FeatureGuard(new Reflector(), service);
    const context = (classFeature?: string) => {
      class Controller {} function handler() {}
      if (classFeature) Reflect.defineMetadata(FEATURE_KEY, classFeature, Controller);
      return { getClass: () => Controller, getHandler: () => handler } as any;
    };
    expect(guard.canActivate(context('attendance'))).toBe(true);
    expect(() => guard.canActivate(context('grades'))).toThrow('désactivée');
    expect(guard.canActivate(context())).toBe(true);
  });
});
