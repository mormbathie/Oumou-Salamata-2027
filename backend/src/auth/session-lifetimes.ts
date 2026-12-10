import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountSecurityService } from './account-security.service';

/** At startup, brings the existing Keycloak realm to the session lifetimes of the application lock. */
@Injectable()
export class SessionLifetimes implements OnApplicationBootstrap {
  private readonly logger = new Logger(SessionLifetimes.name);
  constructor(private readonly security: AccountSecurityService, private readonly config: ConfigService) {}

  onApplicationBootstrap() {
    if (!this.config.get<string>('KEYCLOAK_ADMIN_USERNAME') || this.config.get<string>('KEYCLOAK_SESSION_SETTINGS') === 'off') return;
    // In the background: Keycloak may still be starting, and the API must not wait for it.
    void this.apply(5);
  }

  private async apply(attempts: number) {
    try {
      if (await this.security.ensureSessionLifetimes()) this.logger.log('Sessions Keycloak : 30 jours sans utilisation, 90 jours au plus.');
    } catch {
      if (attempts > 1) { setTimeout(() => void this.apply(attempts - 1), 30_000).unref(); return; }
      this.logger.warn('Durée des sessions Keycloak non appliquée : nouvel essai au prochain démarrage.');
    }
  }
}
