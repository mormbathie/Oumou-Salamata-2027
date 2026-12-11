import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { FinancesModule } from '../finances/finances.module';
import { MonthlyReportController } from './monthly-report.controller';
import { MonthlyReportService } from './monthly-report.service';
import { SalariesService } from './salaries.service';

@Module({ imports: [PrismaModule, FinancesModule], controllers: [MonthlyReportController], providers: [MonthlyReportService, SalariesService] })
export class MonthlyReportModule {}
