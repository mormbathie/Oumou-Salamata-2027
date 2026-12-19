import { isStaff, STAFF_ROLES } from '../auth/role-scope';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StaffAttendanceService } from './staff-attendance.service';
import { ActingUser, actorStamp } from '../audit/actor';

/**
 * Where the teacher was when scanning the door's code, compared with the door. Never blocks the punch
 * (indoors a phone's position is often imprecise): the result is only noted for the direction.
 */
export function doorLocation(input: { latitude?: unknown; longitude?: unknown; accuracy?: unknown } | null | undefined, config: { latitude: number | null; longitude: number | null; radiusMeters: number }) {
  const latitude = Number(input?.latitude), longitude = Number(input?.longitude), accuracy = Number(input?.accuracy);
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return { status: 'UNKNOWN' as const };
  if (config.latitude === null || config.longitude === null) return { status: 'UNKNOWN' as const };
  const rad = (n: number) => n * Math.PI / 180;
  const a = Math.sin(rad(latitude-config.latitude)/2)**2 + Math.cos(rad(config.latitude))*Math.cos(rad(latitude))*Math.sin(rad(longitude-config.longitude)/2)**2;
  const distance = Math.round(6371000 * 2 * Math.atan2(Math.sqrt(Math.min(1,a)),Math.sqrt(Math.max(0,1-a))));
  const precision = Number.isFinite(accuracy) && accuracy > 0 ? Math.round(accuracy) : null;
  return { status: distance <= config.radiusMeters ? 'NEAR' as const : 'FAR' as const, distance, accuracy: precision };
}
@Injectable()
export class DoorBadgeService {
  constructor(private readonly prisma: PrismaService, private readonly staff: StaffAttendanceService) {}
  private manager(actor: ActingUser) { if (!actor.roles?.some(r => ['ADMIN','DIRECTEUR'].includes(r))) throw new ForbiddenException('Configuration réservée à la direction.'); }
  async settings(actor: ActingUser) {
    this.manager(actor);
    return this.prisma.staffDoorBadge.upsert({ where: { id: 1 }, update: {}, create: { id: 1, token: randomBytes(24).toString('hex') } });
  }
  async configure(data: { enabled: boolean; latitude?: number; longitude?: number; radiusMeters: number; rotate?: boolean }, actor: ActingUser) {
    this.manager(actor); const author=actorStamp(actor);
    if (typeof data?.enabled !== 'boolean' || !Number.isInteger(data.radiusMeters) || data.radiusMeters<50 || data.radiusMeters>300 || (data.rotate !== undefined && typeof data.rotate !== 'boolean')) throw new BadRequestException('Périmètre autorisé : 50 à 300 mètres.');
    if ((data.enabled || data.latitude !== undefined || data.longitude !== undefined) && (![data.latitude,data.longitude].every(Number.isFinite) || Math.abs(data.latitude!)>90 || Math.abs(data.longitude!)>180)) throw new BadRequestException('Enregistrez la position de la porte avant l’activation.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const current=await tx.staffDoorBadge.findUnique({where:{id:1}});
      const update={ enabled:data.enabled, radiusMeters:data.radiusMeters, ...(data.latitude !== undefined ? {latitude:data.latitude,longitude:data.longitude} : {}), ...(data.rotate ? {token:randomBytes(24).toString('hex')} : {}) };
      const saved=await tx.staffDoorBadge.upsert({where:{id:1},update,create:{id:1,token:randomBytes(24).toString('hex'),...update}});
      await tx.businessAudit.create({data:{action:'STAFF_DOOR_CONFIGURED',entityId:'staff-door',actorId:author.id,actorName:author.name,actorRole:author.role,details:JSON.stringify({enabled:saved.enabled,radiusMeters:saved.radiusMeters,codeRotated:!current||!!data.rotate})}});
      return saved;
    });
  }
  async punch(data: { code: string; action: 'arrival'|'departure'; latitude?: number; longitude?: number; accuracy?: number }, actor: ActingUser) {
    if (!actor.roles?.some(role => STAFF_ROLES.includes(role))) throw new ForbiddenException('Pointage réservé au personnel.');
    if (!data || !['arrival','departure'].includes(data.action) || typeof data.code !== 'string' || !/^ASDOOR1:[0-9a-f]{48}$/.test(data.code)) throw new BadRequestException('QR code ou action invalide.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const config=await tx.staffDoorBadge.findUnique({where:{id:1}});
      if (!config?.enabled) throw new BadRequestException('Le pointage à la porte n’est pas encore activé par la direction.');
      const received=Buffer.from(data.code.slice(8)); const expected=Buffer.from(config.token);
      if (received.length !== expected.length || !timingSafeEqual(received,expected)) throw new ForbiddenException('Ce QR code a été remplacé. Scannez celui affiché à la porte.');
      const teacher=await tx.user.findUnique({where:{keycloakId:actor.userId}});
      if (!teacher || !isStaff(teacher)) throw new ForbiddenException('Compte du personnel introuvable. Contactez la direction.');
      const result=await this.staff.recordPunch(tx,teacher,actor,data.action);
      // Away from the door or without a position: accepted, and written down for the direction.
      const place=doorLocation(data,config);
      if (place.status !== 'NEAR') {
        const author=actorStamp(actor);
        await tx.businessAudit.create({data:{action:'STAFF_DOOR_PUNCH_AWAY',entityId:teacher.id,actorId:author.id,actorName:author.name,actorRole:author.role,
          details:JSON.stringify({teacher:`${teacher.firstName} ${teacher.lastName}`.trim(),action:data.action,position:place.status==='FAR'?'hors du périmètre':'position indisponible',...(place.status==='FAR'?{distanceMeters:place.distance,precisionMeters:place.accuracy,perimeterMeters:config.radiusMeters}:{})})}});
      }
      return { ...result, location: place };
    });
  }
}
