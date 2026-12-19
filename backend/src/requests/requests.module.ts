import { Module } from '@nestjs/common';
import { StaffAttendanceModule } from '../staff-attendance/staff-attendance.module';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';

@Module({ imports: [StaffAttendanceModule], controllers: [RequestsController], providers: [RequestsService] })
export class RequestsModule {}
