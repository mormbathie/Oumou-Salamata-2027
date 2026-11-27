import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { TuitionBillingService } from './tuition-billing.service';
// Checks every hour; TuitionBillingService.autoRun bills each month at most once, during its first days only.
@Injectable()
export class TuitionAutoScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('TuitionAuto');
  private timer?: NodeJS.Timeout; private running = false;
  constructor(private readonly billing: TuitionBillingService) {}
  onApplicationBootstrap() {
    if (process.env.TUITION_AUTO_GENERATION === 'false' || process.env.NODE_ENV === 'test') return;
    setTimeout(() => void this.tick(), 60_000).unref();
    this.timer = setInterval(() => void this.tick(), 60 * 60_000); this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick() {
    if (this.running || new Date().getUTCHours() < 6) return; // 06:00 Dakar time (UTC)
    this.running = true;
    try { const r = await this.billing.autoRun(); if (r) this.logger.log(`Mensualités ${r.month} : ${r.createdCount} factures créées, ${r.toReview} dossiers à vérifier, ${r.errors} erreurs.`); }
    catch (e: any) { this.logger.error(`Génération automatique impossible : ${e?.message || e}`); }
    finally { this.running = false; }
  }
}
