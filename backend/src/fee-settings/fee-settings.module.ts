import { Module } from '@nestjs/common';
import { FeeSettingsController } from './fee-settings.controller';
import { FeeSettingsService } from './fee-settings.service';
@Module({controllers:[FeeSettingsController],providers:[FeeSettingsService]})
export class FeeSettingsModule {}
