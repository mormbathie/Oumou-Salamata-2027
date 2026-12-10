import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { isStaff, normalizedPhone } from './phone';

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** Wrong codes allowed before the session is closed and the password is asked again. */
export const MAX_PIN_FAILURES = 5;
/** After a password sign-in, an existing code may be replaced without it for this long (forgotten code). */
export const PIN_RESET_WINDOW_SECONDS = 15 * 60;

export function validPin(value: unknown) {
  const pin = String(value ?? '');
  if (!/^\d{4,6}$/.test(pin)) throw new BadRequestException('Le code doit contenir 4 à 6 chiffres.');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    throw new BadRequestException('Ce code est trop facile à deviner (chiffres identiques ou qui se suivent).');
  }
  return pin;
}

export async function hashPin(pin: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(pin, salt, 32)).toString('base64')}`;
}

export async function pinMatches(pin: string, stored: string) {
  const [scheme, salt, hash] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(String(pin ?? ''), Buffer.from(salt, 'base64'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Staff accounts without a phone number are asked for it once, so they can sign in with it. */
export function needsPhone(user: { phone?: string | null; role?: string | null; roles?: string[] | null } | null) {
  return Boolean(user && isStaff(user) && !String(user.phone || '').trim());
}

/**
 * The application lock: after a few minutes without use the application asks for the account's unlock
 * code instead of the password. The code never leaves the server; only its hash is kept.
 */
@Injectable()
export class AppLockService {
  constructor(private readonly prisma: PrismaService) {}

  private async account(actor: ActingUser) {
    if (!actor?.userId) throw new UnauthorizedException('Session invalide.');
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { id: true, keycloakId: true, username: true, phone: true, role: true, roles: true } });
    if (!user?.keycloakId) throw new BadRequestException('Compte introuvable dans l’application. Reconnectez-vous.');
    return user as typeof user & { keycloakId: string };
  }

  private audit(action: string, actor: ActingUser, details: Record<string, unknown>) {
    const author = actorStamp(actor);
    return this.prisma.businessAudit.create({ data: { action, entityId: author.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }

  async status(actor: ActingUser) {
    if (!actor?.userId) return { hasPin: false, needsPhone: false };
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true, role: true, roles: true, pin: { select: { id: true } } } });
    return { hasPin: Boolean(user?.pin), needsPhone: needsPhone(user) };
  }

  async setPin(actor: ActingUser, body: { pin?: string; currentPin?: string }) {
    const user = await this.account(actor);
    const pin = validPin(body?.pin);
    const existing = await this.prisma.accountPin.findUnique({ where: { keycloakId: user.keycloakId } });
    if (existing) {
      const recentPassword = Boolean(existing.signedInAt && Date.now() - existing.signedInAt.getTime() < PIN_RESET_WINDOW_SECONDS * 1000);
      if (!recentPassword) {
        const required = { code: 'PIN_CURRENT_REQUIRED', message: 'Saisissez votre code actuel, ou reconnectez-vous avec votre mot de passe pour en choisir un nouveau.' };
        if (!body?.currentPin || existing.failures >= MAX_PIN_FAILURES) throw new ForbiddenException(required);
        if (!await pinMatches(body.currentPin, existing.hash)) {
          // A wrong current code counts like a wrong unlock code.
          await this.prisma.accountPin.update({ where: { id: existing.id }, data: { failures: { increment: 1 } } });
          throw new ForbiddenException(required);
        }
      }
    }
    const hash = await hashPin(pin);
    await this.prisma.accountPin.upsert({ where: { keycloakId: user.keycloakId }, create: { keycloakId: user.keycloakId, hash }, update: { hash, failures: 0 } });
    await this.audit(existing ? 'ACCOUNT_PIN_CHANGED' : 'ACCOUNT_PIN_SET', actor, { username: user.username });
    return { hasPin: true };
  }

  /** Called after each successful password sign-in: the counter restarts and a forgotten code may be replaced. */
  async passwordSignIn(keycloakId?: string | null) {
    if (keycloakId) await this.prisma.accountPin.updateMany({ where: { keycloakId }, data: { signedInAt: new Date(), failures: 0 } });
  }

  async verifyPin(actor: ActingUser, value: unknown) {
    const user = await this.account(actor);
    const stored = await this.prisma.accountPin.findUnique({ where: { keycloakId: user.keycloakId } });
    if (!stored) return { unlocked: true };
    // Blocked until the next password sign-in (see passwordSignIn), whatever code is tried.
    if (stored.failures >= MAX_PIN_FAILURES) throw new ForbiddenException({ code: 'PIN_LOCKED', message: 'Trop de codes incorrects. Reconnectez-vous avec votre mot de passe.' });
    if (await pinMatches(String(value ?? ''), stored.hash)) {
      if (stored.failures) await this.prisma.accountPin.update({ where: { id: stored.id }, data: { failures: 0 } });
      return { unlocked: true };
    }
    // Counted atomically, so parallel attempts cannot exceed the limit.
    const counted = await this.prisma.accountPin.update({ where: { id: stored.id }, data: { failures: { increment: 1 } } });
    if (counted.failures >= MAX_PIN_FAILURES) {
      // The client closes the session; the counter restarts only at the next password sign-in.
      // Recorded once, by the attempt that reached the limit (parallel attempts go past it).
      if (counted.failures === MAX_PIN_FAILURES) await this.audit('ACCOUNT_PIN_LOCKED', actor, { username: user.username, failures: MAX_PIN_FAILURES });
      throw new ForbiddenException({ code: 'PIN_LOCKED', message: 'Trop de codes incorrects. Reconnectez-vous avec votre mot de passe.' });
    }
    const remaining = MAX_PIN_FAILURES - counted.failures;
    throw new ForbiddenException({ code: 'PIN_INVALID', remaining, message: `Code incorrect. Encore ${remaining} essai(s).` });
  }

  async savePhone(actor: ActingUser, value: unknown) {
    const user = await this.account(actor);
    const phone = String(value ?? '').trim();
    const number = normalizedPhone(phone);
    if (!number) throw new BadRequestException('Numéro invalide. Exemple : 77 123 45 67.');
    // Signing in with a number only works when exactly one account carries it.
    const others = await this.prisma.user.findMany({ where: { id: { not: user.id }, phone: { not: null } }, select: { phone: true } });
    if (others.some(other => normalizedPhone(other.phone) === number)) {
      throw new ConflictException('Ce numéro est déjà utilisé par un autre compte. Contactez l’administration.');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { phone } });
    await this.audit('ACCOUNT_PHONE_SAVED', actor, { username: user.username, previous: user.phone || null, phone });
    return { phone, needsPhone: false };
  }
}
