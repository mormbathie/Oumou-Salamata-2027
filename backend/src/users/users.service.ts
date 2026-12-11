import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { Role as LocalRole } from '@prisma/client';
import { AuthService } from '../auth/auth.service';
import { normalizedPhone } from '../auth/phone';
import { ActingUser, actorStamp } from '../audit/actor';
import { announce, rolesText } from '../inbox/inbox-events';
import { SchoolMailService } from '../finances/school-mail.service';

const APP_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];
const SCHOOL_NAME = 'École Abou Oubayda As Sakina';

/** One or several roles: `roles` (list) or the former single `role`, kept in priority order (the first is the main one). */
export function requestedRoles(input: { role?: string; roles?: string[] }) {
  const raw = Array.isArray(input?.roles) ? input.roles : input?.role ? [input.role] : [];
  const roles = [...new Set(raw.map(role => String(role || '').toUpperCase()))];
  if (!roles.length || roles.some(role => !APP_ROLES.includes(role))) throw new BadRequestException('Choisissez au moins un rôle valide.');
  return APP_ROLES.filter(role => roles.includes(role));
}

/** A real mailbox: reserved names (.invalid, .test, .local, example.com…) never receive e-mails. */
export function reachableEmail(email?: string | null) {
  const value = String(email || '').trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) && !/(\.(invalid|test|local|localhost|example)|@(.+\.)?example\.(com|org|net))$/.test(value) ? value : null;
}

/** Accounts created without an e-mail get this reserved, never-delivered address (Keycloak and the local table need one). */
const NO_EMAIL_DOMAIN = 'sans-email.invalid';

export function placeholderEmail(username: string) {
  return `${String(username || '').trim().toLowerCase()}@${NO_EMAIL_DOMAIN}`;
}

/** The address shown on screen: the placeholder of an account without e-mail is shown empty. */
export function shownEmail(email?: string | null) {
  const value = String(email || '').trim();
  return value.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`) ? '' : value;
}

/** The e-mail is optional: empty gives the placeholder, otherwise it must look like an address. */
function accountEmail(value: unknown, username: string) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!email) return placeholderEmail(username);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Adresse e-mail invalide (laissez le champ vide si la personne n’en a pas).');
  return email;
}

@Injectable()
export class UsersService {
  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, private readonly auth: AuthService, @Optional() private readonly mail?: SchoolMailService) {}

  private get keycloakUrl() {
    return (
      this.config.get<string>('KEYCLOAK_INTERNAL_URL') ||
      this.config.get<string>('KEYCLOAK_AUTH_SERVER_URL') ||
      'http://localhost:8080'
    ).replace(/\/$/, '');
  }

  private get realm() {
    return this.config.get<string>('KEYCLOAK_REALM') || 'oumou-salamat';
  }

  private async adminToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.tokenExpiresAt - 30_000) {
      return this.cachedToken;
    }

    const username = this.config.get<string>('KEYCLOAK_ADMIN_USERNAME');
    const password = this.config.get<string>('KEYCLOAK_ADMIN_PASSWORD');
    if (!username || !password) {
      throw new ServiceUnavailableException(
        'La gestion des comptes n’est pas configurée. Contactez l’administrateur.',
      );
    }

    let response: Response;
    try {
      response = await fetch(
        `${this.keycloakUrl}/realms/master/protocol/openid-connect/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'password',
            client_id: 'admin-cli',
            username,
            password,
          }),
        },
      );
    } catch {
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }

    if (!response.ok) {
      throw new ServiceUnavailableException(
        'La connexion au service des comptes a échoué. Contactez l’administrateur.',
      );
    }

    const data = await response.json();
    this.cachedToken = data.access_token;
    this.tokenExpiresAt = Date.now() + Number(data.expires_in || 60) * 1000;
    return this.cachedToken!;
  }

  private async request(path: string, init: RequestInit = {}) {
    let response: Response;
    try {
      response = await fetch(`${this.keycloakUrl}/admin/realms/${this.realm}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${await this.adminToken()}`,
          'Content-Type': 'application/json',
          ...init.headers,
        },
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }

    if (!response.ok) {
      const raw = await response.text();
      let message = 'Le service des comptes a refusé la demande.';
      try {
        const body = JSON.parse(raw);
        message = body.errorMessage || body.error || message;
      } catch {
        // Do not return raw server or proxy responses to the browser.
      }
      if (response.status === 404) throw new NotFoundException(message);
      if (response.status === 409) throw new ConflictException(message);
      if (response.status === 400) throw new BadRequestException(message);
      throw new BadGatewayException(message);
    }

    if (response.status === 204) return null;
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }

  async findAll() {
    const users = await this.request('/users?max=500');
    const managedUsers = await Promise.all(
      users.map(async (user: any) => {
        const mappings = await this.request(`/users/${encodeURIComponent(user.id)}/role-mappings/realm`);
        return this.publicUser(user, mappings);
      }),
    );
    await Promise.all(managedUsers.map((user) => this.syncLocalUser(user)));
    const locals = await this.prisma.user.findMany({ where: { keycloakId: { in: managedUsers.map((user) => user.id) } }, select: { keycloakId: true, phone: true } });
    const phones = new Map(locals.map((local) => [local.keycloakId, local.phone || '']));
    return managedUsers.map((user) => ({ ...user, phone: phones.get(user.id) || '' }));
  }

  async create(input: {
    username: string;
    email?: string;
    firstName: string;
    lastName: string;
    password: string;
    role?: string;
    roles?: string[];
    phone?: string;
  }) {
    const username = input.username?.trim();
    if (!username || !input.firstName?.trim() || !input.lastName?.trim()) {
      throw new BadRequestException('Le nom d’utilisateur, le prénom et le nom sont obligatoires.');
    }
    const email = accountEmail(input.email, username);
    if (!input.password || input.password.length < 8) {
      throw new BadRequestException('Le mot de passe doit contenir au moins 8 caractères.');
    }
    const roleNames = requestedRoles(input);
    const phone = await this.staffPhone(input.phone);

    const created = await this.request('/users', {
      method: 'POST',
      body: JSON.stringify({
        username,
        email,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        enabled: true,
        emailVerified: false,
        requiredActions: [],
      }),
    });
    const user = created || (await this.request(`/users?username=${encodeURIComponent(username)}&exact=true`))?.[0];
    if (!user?.id) {
      throw new BadGatewayException('Le compte a été créé, mais son identifiant est indisponible.');
    }

    try {
      await this.request(`/users/${encodeURIComponent(user.id)}/reset-password`, {
        method: 'PUT',
        body: JSON.stringify({ type: 'password', value: input.password, temporary: false }),
      });
      const roles = await Promise.all(roleNames.map((name) => this.ensureRealmRole(name)));
      await this.request(`/users/${encodeURIComponent(user.id)}/role-mappings/realm`, {
        method: 'POST',
        body: JSON.stringify(roles),
      });
      const safeUser = this.publicUser(user, roles);
      await this.syncLocalUser(safeUser);
      await this.prisma.user.updateMany({ where: { keycloakId: user.id }, data: { mustChangePassword: true, phone } });
      // The account exists: a failed e-mail never undoes it (the administrator can send the username again).
      const usernameSent = await this.sendUsername(user.id, 'created').then(() => true, () => false);
      return { ...safeUser, phone: phone || '', usernameSent };
    } catch (error) {
      try {
        await this.request(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      } catch {
        // Preserve the provisioning error; Keycloak may already have removed the partial account.
      }
      throw error;
    }
  }

  async resetPassword(id: string, password: string, actorId?: string) {
    if (!password || password.length < 8) {
      throw new BadRequestException('Le mot de passe doit contenir au moins 8 caractères.');
    }
    await this.request(`/users/${encodeURIComponent(id)}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: password, temporary: false }),
    });
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    if (user?.requiredActions?.includes('UPDATE_PASSWORD')) {
      await this.request(`/users/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ id, requiredActions: user.requiredActions.filter((action: string) => action !== 'UPDATE_PASSWORD') }),
      });
    }
    await this.prisma.user.updateMany({ where: { keycloakId: id }, data: { mustChangePassword: true } });
    announce({ sourceKey: `password:${id}:${Date.now()}`, category: 'compte', actorId, keycloakIds: [id], link: '/profile',
      title: 'Mot de passe réinitialisé', body: `Le mot de passe du compte ${user?.username || ''} a été changé par l’administration.`.replace('  ', ' ') });
    return { updated: true, temporary: false };
  }

  async changeOwnPassword(actor: { userId: string; username: string }, currentPassword: string, newPassword: string, totp?: string) {
    if (!actor?.userId || !actor?.username) throw new BadRequestException('Utilisateur invalide.');
    if (!currentPassword || !newPassword || newPassword.length < 8) {
      throw new BadRequestException('Le mot de passe actuel et un nouveau mot de passe de 8 caractères minimum sont obligatoires.');
    }
    if (currentPassword === newPassword) throw new BadRequestException('Choisissez un nouveau mot de passe différent.');
    await this.auth.directLogin(actor.username, currentPassword, totp);
    await this.request(`/users/${encodeURIComponent(actor.userId)}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: newPassword, temporary: false }),
    });
    await this.prisma.user.updateMany({ where: { keycloakId: actor.userId }, data: { mustChangePassword: false } });
    announce({ sourceKey: `own-password:${actor.userId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: actor.userId, link: '/users',
      title: 'Mot de passe changé', body: `${actor.username} a changé son mot de passe.` });
    return { updated: true };
  }

  async getOwnProfile(actor: { userId: string }) {
    if (!actor?.userId) throw new BadRequestException('Utilisateur invalide.');
    const user = await this.request(`/users/${encodeURIComponent(actor.userId)}`);
    const local = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true } });
    return {
      id: user.id,
      username: user.username,
      email: shownEmail(user.email),
      emailVerified: Boolean(user.emailVerified),
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      phone: local?.phone || '',
    };
  }

  async updateOwnProfile(actor: { userId: string }, input: { firstName: string; lastName: string; email?: string; phone?: string }) {
    if (!actor?.userId) throw new BadRequestException('Utilisateur invalide.');
    const firstName = input?.firstName?.trim();
    const lastName = input?.lastName?.trim();
    const phone = input?.phone?.trim() || null;
    if (!firstName || !lastName) {
      throw new BadRequestException('Le prénom et le nom sont obligatoires.');
    }
    if (phone && (phone.length > 30 || !/^[+\d\s().-]+$/.test(phone))) {
      throw new BadRequestException('Numéro de téléphone invalide.');
    }
    const current = await this.request(`/users/${encodeURIComponent(actor.userId)}`);
    const email = accountEmail(input?.email, current.username);
    const duplicate = await this.prisma.user.findFirst({ where: { email, keycloakId: { not: actor.userId } }, select: { id: true } });
    if (duplicate) throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
    if (phone) await this.assertPhoneFree(phone, actor.userId);
    const before = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true } });
    const emailChanged = current.email?.toLowerCase() !== email;
    await this.request(`/users/${encodeURIComponent(actor.userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ id: actor.userId, firstName, lastName, email, emailVerified: emailChanged ? false : Boolean(current.emailVerified) }),
    });
    await this.prisma.user.updateMany({ where: { keycloakId: actor.userId }, data: { firstName, lastName, email, phone } });
    // The e-mail opens a parent's access to the children's records: the administrator is told of every change.
    const changes = [
      (current.firstName || '') !== firstName || (current.lastName || '') !== lastName ? `nom : ${[current.firstName, current.lastName].filter(Boolean).join(' ') || '—'} → ${firstName} ${lastName}` : '',
      emailChanged ? `e-mail : ${shownEmail(current.email) || '—'} → ${shownEmail(email) || 'aucune'}` : '',
      (before?.phone || null) !== phone ? `téléphone : ${before?.phone || '—'} → ${phone || '—'}` : '',
    ].filter(Boolean);
    if (changes.length) {
      announce({ sourceKey: `own-profile:${actor.userId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: actor.userId, link: '/users',
        title: `Informations modifiées : ${firstName} ${lastName}`, body: `${current.username || ''} a modifié son profil — ${changes.join(' ; ')}.`.trim() });
    }
    return this.getOwnProfile(actor);
  }

  async requestOwnEmailVerification(actor: { userId: string }) {
    const profile = await this.getOwnProfile(actor);
    if (profile.emailVerified) return { sent: false, verified: true };
    if (!profile.email) throw new BadRequestException('Ajoutez d’abord une adresse e-mail à votre profil.');
    await this.request(`/users/${encodeURIComponent(actor.userId)}/send-verify-email`, { method: 'PUT' });
    return { sent: true, verified: false };
  }

  async update(id: string, input: { email?: string; firstName: string; lastName: string; role?: string; roles?: string[]; phone?: string }, actorId: string) {
    const firstName = input.firstName?.trim();
    const lastName = input.lastName?.trim();
    if (!firstName || !lastName) {
      throw new BadRequestException('Le prénom et le nom sont obligatoires.');
    }
    const roleNames = requestedRoles(input);
    if (id === actorId && !roleNames.includes('ADMIN')) {
      throw new ConflictException('Vous ne pouvez pas retirer votre propre rôle administrateur.');
    }

    // Undefined: the phone number is left as it is (older screens do not send it).
    const phone = input.phone === undefined ? undefined : await this.staffPhone(input.phone, id);
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    const email = accountEmail(input.email, user.username);
    await this.request(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ id, email, firstName, lastName, emailVerified: user.email?.toLowerCase() === email ? Boolean(user.emailVerified) : false }),
    });
    const mappings: any[] = await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`);
    const oldAppRoles = mappings.filter((role) => APP_ROLES.includes(role.name) && !roleNames.includes(role.name));
    if (oldAppRoles.length) {
      await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, {
        method: 'DELETE',
        body: JSON.stringify(oldAppRoles),
      });
    }
    const missing = roleNames.filter((name) => !mappings.some((role) => role.name === name));
    if (missing.length) {
      const roles = await Promise.all(missing.map((name) => this.ensureRealmRole(name)));
      await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, {
        method: 'POST',
        body: JSON.stringify(roles),
      });
    }
    const safeUser = this.publicUser({ ...user, email, firstName, lastName }, roleNames.map((name) => ({ name })));
    await this.syncLocalUser(safeUser);
    if (phone !== undefined) await this.prisma.user.updateMany({ where: { keycloakId: id }, data: { phone } });
    if (oldAppRoles.length || missing.length) {
      announce({ sourceKey: `roles:${id}:${Date.now()}`, category: 'compte', actorId, keycloakIds: [id], link: '/profile',
        title: 'Rôles du compte modifiés', body: `${firstName} ${lastName} : ${rolesText(roleNames) || 'aucun rôle'}.` });
    }
    return { ...safeUser, ...(phone !== undefined ? { phone: phone || '' } : {}) };
  }

  /** A staff phone number (optional), refused when another account already signs in with it. */
  private async staffPhone(value: unknown, keycloakId?: string) {
    const phone = String(value ?? '').trim();
    if (!phone) return null;
    if (phone.length > 30 || !/^[+\d\s().-]+$/.test(phone) || !normalizedPhone(phone)) throw new BadRequestException('Numéro de téléphone invalide. Exemple : 77 123 45 67.');
    await this.assertPhoneFree(phone, keycloakId);
    return phone;
  }

  /** Signing in with a number only works when exactly one account carries it. */
  private async assertPhoneFree(phone: string, keycloakId?: string) {
    const number = normalizedPhone(phone);
    if (!number) return;
    const others = await this.prisma.user.findMany({ where: { phone: { not: null }, ...(keycloakId ? { NOT: { keycloakId } } : {}) }, select: { phone: true } });
    if (others.some((other) => normalizedPhone(other.phone) === number)) throw new ConflictException('Ce numéro de téléphone est déjà utilisé par un autre compte.');
  }

  // ---- Telling each person their username (never a password) ------------------------------------------

  private get appOrigin() {
    return (this.config.get<string>('CORS_ORIGINS') || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
  }

  /** Active accounts and the address their username would be sent to (accounts without a real mailbox are listed apart). */
  async usernameRecipients() {
    const accounts: any[] = await this.request('/users?max=2000&briefRepresentation=true');
    return accounts.filter((account) => account.enabled !== false).map((account) => ({
      id: account.id, username: account.username, email: reachableEmail(account.email),
      name: `${account.firstName || ''} ${account.lastName || ''}`.trim() || account.username,
    })).sort((a, b) => Number(Boolean(b.email)) - Number(Boolean(a.email)) || a.name.localeCompare(b.name, 'fr'));
  }

  /** E-mails a person their username. The message never contains a password. */
  async sendUsername(id: string, reason: 'reminder' | 'created' = 'reminder', actor?: ActingUser) {
    if (!this.mail) throw new ServiceUnavailableException('Service e-mail indisponible.');
    const account = await this.request(`/users/${encodeURIComponent(id)}`);
    if (!account?.id) throw new NotFoundException('Compte introuvable.');
    const email = reachableEmail(account.email);
    if (!email) throw new BadRequestException(`Le compte ${account.username} n’a pas d’adresse e-mail réelle.`);
    const local = await this.prisma.user.findUnique({ where: { keycloakId: account.id }, select: { phone: true, role: true, roles: true } });
    const roles = local?.roles?.length ? local.roles : local?.role ? [local.role] : [];
    const staff = roles.some((role) => role !== 'PARENT');
    const name = String(account.firstName || '').trim();
    const lines = [
      `Bonjour${name ? ' ' + name : ''},`, '',
      reason === 'created' ? `Votre compte a été créé sur l’application de l’${SCHOOL_NAME}. Voici votre nom d’utilisateur :`
        : `Voici votre nom d’utilisateur pour vous connecter à l’application de l’${SCHOOL_NAME} :`, '',
      `    Nom d’utilisateur : ${account.username}`, '',
      `Adresse de connexion : ${this.appOrigin}/login`,
    ];
    if (staff && local?.phone) lines.push(`Vous pouvez aussi vous connecter avec votre numéro de téléphone (${local.phone}).`);
    lines.push('', reason === 'created'
      ? 'Votre mot de passe provisoire vous est remis par l’administration ; vous le changerez à la première connexion.'
      : 'Mot de passe oublié ? Sur la page de connexion, cliquez sur « Mot de passe oublié ».');
    lines.push('', 'Ce message ne contient jamais de mot de passe. Si vous n’êtes pas concerné(e), ignorez-le.', '', SCHOOL_NAME);
    await this.mail.send(email, `Votre nom d’utilisateur — ${SCHOOL_NAME}`, lines.join('\n'));
    if (actor) {
      const author = actorStamp(actor);
      await this.prisma.businessAudit.create({ data: { action: 'USERNAME_SENT', entityId: account.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ username: account.username, email }) } });
    }
    return { sent: true, email, username: account.username };
  }

  /** Ends every open session of an account: it must sign in again on all its devices. */
  async logout(id: string, actor: ActingUser) {
    const author = actorStamp(actor);
    if (id === author.id) throw new ConflictException('Utilisez le bouton « Déconnexion » pour fermer votre propre session.');
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    const sessions = await this.request(`/users/${encodeURIComponent(id)}/sessions`).catch(() => []);
    await this.request(`/users/${encodeURIComponent(id)}/logout`, { method: 'POST' });
    const count = Array.isArray(sessions) ? sessions.length : 0;
    await this.prisma.businessAudit.create({ data: { action: 'USER_SESSIONS_REVOKED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ username: user?.username, sessions: count }) } });
    return { id, username: user?.username, sessions: count };
  }

  private async ensureRealmRole(roleName: string) {
    const path = `/roles/${encodeURIComponent(roleName)}`;
    try {
      return await this.request(path);
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }

    try {
      await this.request('/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: roleName,
          description: roleName === 'CONTROLEUR_PRESENCE'
            ? 'Contrôle des présences par scan des QR codes'
            : roleName === 'OUSTAZ' ? 'Oustaz : halkhas et mémorisation du Coran'
            : roleName === 'SURVEILLANT_INTERNAT' ? 'Surveillant de l’internat'
            : roleName === 'ASSOCIATION_PARENTS' ? 'Bureau de l’association des parents (APE)' : roleName,
        }),
      });
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
    return this.request(path);
  }

  async setEnabled(id: string, enabled: boolean, actorId: string) {
    if (id === actorId && !enabled) {
      throw new ConflictException('Vous ne pouvez pas désactiver votre propre compte.');
    }
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    await this.request(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ id, enabled }),
    });
    return { id, enabled, username: user.username };
  }

  async remove(id: string, actorId: string) {
    if (id === actorId) {
      throw new ConflictException('Vous ne pouvez pas supprimer votre propre compte.');
    }
    await this.request(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const localUser = await this.prisma.user.findUnique({ where: { keycloakId: id }, select: { id: true } });
    if (localUser) {
      await this.prisma.$transaction([
        this.prisma.classroom.updateMany({ where: { teacherId: localUser.id }, data: { teacherId: null } }),
        this.prisma.user.delete({ where: { id: localUser.id } }),
      ]);
    }
    return { id, deleted: true };
  }

  async syncLocalUser(user: { id: string; username: string; email?: string; firstName: string; lastName: string; roles: string[] }) {
    if (!user.id || !user.username) return;
    const roles = APP_ROLES.filter((candidate) => user.roles.includes(candidate));
    const roleName = roles[0] || 'ENSEIGNANT';
    const data = {
      roles,
      keycloakId: user.id,
      username: user.username,
      email: (user.email || placeholderEmail(user.username)).toLowerCase(),
      firstName: user.firstName || user.username,
      lastName: user.lastName || '',
      role: roleName as LocalRole,
    };
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ keycloakId: user.id }, { email: data.email }, { username: data.username }] },
    });
    if (existing) {
      return this.prisma.user.update({ where: { id: existing.id }, data });
    }
    return this.prisma.user.create({ data });
  }

  private publicUser(user: any, roleMappings: any[] = []) {
    const roles = APP_ROLES.filter((role) => roleMappings.some((mapping) => mapping.name === role));
    return {
      id: user.id,
      username: user.username,
      email: shownEmail(user.email),
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      enabled: Boolean(user.enabled),
      emailVerified: Boolean(user.emailVerified),
      roles,
    };
  }
}
