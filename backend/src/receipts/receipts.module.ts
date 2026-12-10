import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ReceiptsController, ReceiptVerificationController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';

@Module({
  imports: [PrismaModule],
  controllers: [ReceiptsController, ReceiptVerificationController],
  providers: [ReceiptsService],
})
export class ReceiptsModule {}
