import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CashbookController } from './cashbook.controller';
import { CashbookService } from './cashbook.service';

@Module({ imports: [PrismaModule], controllers: [CashbookController], providers: [CashbookService] })
export class CashbookModule {}
