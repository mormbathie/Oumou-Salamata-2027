import { FeeSettingsModule } from './fee-settings/fee-settings.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { ClassesModule } from './classes/classes.module';
import { ClassListsModule } from './class-lists/class-lists.module';
import { FeaturesModule } from './features/features.module';
import { InboxModule } from './inbox/inbox.module';
import { RequestsModule } from './requests/requests.module';
import { ChatModule } from './chat/chat.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ParentsModule } from './parents/parents.module';
import { StudentsModule } from './students/students.module';
import { ReceiptsModule } from './receipts/receipts.module';
import { CashbookModule } from './cashbook/cashbook.module';
import { ExternalImportModule } from './external-import/external-import.module';
import { BackupsModule } from './backups/backups.module';
import { PreschoolModule } from './preschool/preschool.module';
import { IslamicModule } from './islamic/islamic.module';
import { BoardingModule } from './boarding/boarding.module';
import { ApeModule } from './ape/ape.module';
import { MonthlyReportModule } from './monthly-report/monthly-report.module';
import { FinancesModule } from './finances/finances.module';
import { GradesModule } from './grades/grades.module';
import { AttendanceModule } from './attendance/attendance.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UsersModule } from './users/users.module';
import { DocumentsModule } from './documents/documents.module';
import { StaffAttendanceModule } from './staff-attendance/staff-attendance.module';
import { DataTransferModule } from './data-transfer/data-transfer.module';
import { PlaneteModule } from './planete/planete.module';
import { TimetableModule } from './timetable/timetable.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    FeeSettingsModule,
    AuthModule,
    ClassesModule,
    ClassListsModule,
    FeaturesModule,
    InboxModule,
    RequestsModule,
    ChatModule,
    NotificationsModule,
    ParentsModule,
    StudentsModule,
    FinancesModule,
    ReceiptsModule,
    CashbookModule,
    ExternalImportModule,
    BackupsModule,
    PreschoolModule,
    IslamicModule,
    BoardingModule,
    ApeModule,
    MonthlyReportModule,
    GradesModule,
    AttendanceModule,
    DashboardModule,
    UsersModule,
    DocumentsModule,
    StaffAttendanceModule,
    DataTransferModule,
    PlaneteModule,
    TimetableModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
