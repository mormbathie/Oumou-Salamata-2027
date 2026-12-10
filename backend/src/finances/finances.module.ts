import { TuitionAutoScheduler } from './tuition-auto.scheduler';
import { DiscountsController } from './discounts.controller';
import { DiscountsService } from './discounts.service';
import { TuitionBillingService } from './tuition-billing.service';
import { SuppliesController } from './supplies.controller';
import { SuppliesService } from './supplies.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { RegistrationReportService } from './registration-report.service';
import { SchoolMailService } from './school-mail.service';
import { AuthModule } from '../auth/auth.module';
import { FinanceControlController } from './finance-control.controller';
import { FinanceControlService } from './finance-control.service';
import { Module } from '@nestjs/common';
import { FinancesService } from './finances.service';
import { FinancesController } from './finances.controller';
import { FamilyBillingController } from './family-billing.controller';
import { FamilyBillingService } from './family-billing.service';

@Module({
  imports: [AuthModule],
  controllers: [DiscountsController, SuppliesController, RefundsController, FinancesController, FamilyBillingController, FinanceControlController],
  providers: [TuitionAutoScheduler, DiscountsService, TuitionBillingService,SuppliesService, RefundsService, RegistrationReportService, FinancesService, FinanceControlService, SchoolMailService, FamilyBillingService],
  exports: [FinancesService, TuitionBillingService],
})
export class FinancesModule {}
