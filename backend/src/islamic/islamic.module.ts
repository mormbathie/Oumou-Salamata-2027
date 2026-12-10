import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { IslamicController, QuranCirclesController, QuranMemorizationController, QuranReaderController } from './islamic.controller';
import { IslamicService } from './islamic.service';
import { QuranMemorizationService } from './quran-memorization.service';
import { QuranService } from './quran.service';

@Module({
  imports: [PrismaModule],
  controllers: [IslamicController, QuranCirclesController, QuranMemorizationController, QuranReaderController],
  providers: [IslamicService, QuranMemorizationService, QuranService],
})
export class IslamicModule {}
