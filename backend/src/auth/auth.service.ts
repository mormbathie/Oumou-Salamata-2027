import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { isStaff, normalizedPhone, phoneLogin } from './phone';

const APP_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];

@Injectable()
export class AuthService {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
  ) {}

  private get tokenUrl() {
    const keycloakUrl = this.configService.get<string>('KEYCLOAK_INTERNAL_URL') ||
      this.configService.get<string>('KEYCLOAK_AUTH_SERVER_URL') || 'http://localhost:8080';
    const realm = this.configService.get<string>('KEYCLOAK_REALM') || 'oumou-salamat';
    return `${keycloakUrl}/realms/${realm}/protocol/openid-connect/token`;
  }

  private get clientId() {
    return this.configService.get<string>('KEYCLOAK_CLIENT_ID') || 'oumou-salamat-app';
  }

  private async exchangeToken(params: Record<string, string>) {
    const response = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, ...params }),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const description = String(errorData.error_description || 'Identifiants invalides');
      if (/account is not fully set up/i.test(description)) {
        throw new ForbiddenException({ code: 'PASSWORD_UPDATE_REQUIRED', message: 'Votre compte nécessite une mise à jour. Contactez un administrateur pour réinitialiser le mot de passe.' });
      }
      throw new UnauthorizedException('Identifiant, mot de passe ou code de vérification incorrect.');
    }
    return response.json();
  }

  /**
   * The Keycloak username behind what was typed: a staff member may type the phone number saved on their
   * account. The number is used only when exactly one staff account carries it; otherwise the text is kept.
   */
  async resolveLogin(raw: unknown) {
    const typed = String(raw ?? '').trim();
    const phone = phoneLogin(typed);
    if (!phone) return typed;
    const candidates = await this.prisma.user.findMany({ where: { phone: { not: null }, username: { not: null }, keycloakId: { not: null } }, select: { username: true, phone: true, role: true, roles: true } });
    const matches = candidates.filter(user => isStaff(user) && normalizedPhone(user.phone) === phone);
    return matches.length === 1 ? matches[0].username! : typed;
  }

  async directLogin(rawUsername: string, password: string, totp?: string) {
    const username = await this.resolveLogin(rawUsername);
    try {
      const tokenData = await this.exchangeToken({ grant_type: 'password', username, password, ...(totp ? { totp } : {}) });

      // Find or sync local user in db
      const localUser = await this.prisma.user.findFirst({ where: { username } });

      return {
        ...tokenData,
        user: localUser || { username },
      };
    } catch (err: any) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Le service de connexion est indisponible. Réessayez plus tard.');
    }
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) throw new UnauthorizedException('Session expirée. Reconnectez-vous.');
    try {
      return await this.exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Impossible de renouveler la session.');
    }
  }

  async logout(refreshToken?: string) {
    if (!refreshToken) return;
    const response = await fetch(this.tokenUrl.replace(/\/token$/, '/logout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, refresh_token: refreshToken }),
    });
    if (!response.ok) throw new UnauthorizedException('La déconnexion a échoué.');
  }

  async getProfile(user: any) {
    // Only defined identifiers: `{ email: undefined }` would match any account.
    const identifiers = [
      ...(user.userId ? [{ keycloakId: String(user.userId) }] : []),
      ...(user.username ? [{ username: String(user.username) }] : []),
      ...(user.email ? [{ email: String(user.email).toLowerCase() }] : []),
    ];
    const localUser = identifiers.length ? await this.prisma.user.findFirst({ where: { OR: identifiers } }) : null;

    const roles = APP_ROLES.filter((role) => (user.roles || []).includes(role));
    const appRole = roles[0];
    let syncedUser = localUser;
    if (user.userId && user.email && user.username && appRole) {
      const role = appRole as any;
      const localData = {
        keycloakId: user.userId,
        email: user.email.toLowerCase(),
        username: user.username,
        firstName: user.firstName || user.username,
        lastName: user.lastName || '',
        role,
        roles,
      };
      const existing = await this.prisma.user.findFirst({
        where: { OR: [{ keycloakId: user.userId }, { email: localData.email }, { username: user.username }] },
      });
      syncedUser = existing
        ? await this.prisma.user.update({ where: { id: existing.id }, data: existing.keycloakId === user.userId ? { keycloakId: user.userId, username: user.username, role, roles } : localData })
        : await this.prisma.user.create({ data: localData });
    }

    return {
      ...user,
      mustChangePassword: Boolean(syncedUser?.mustChangePassword),
      localProfile: syncedUser,
    };
  }
}
