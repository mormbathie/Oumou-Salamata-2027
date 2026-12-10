import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { StudentsModule } from '../students/students.module';
import { FinancesModule } from '../finances/finances.module';
import { UsersModule } from '../users/users.module';
import { ExternalImportController } from './external-import.controller';
import { ExternalImportService } from './external-import.service';

@Module({ imports: [PrismaModule, StudentsModule, FinancesModule, UsersModule], controllers: [ExternalImportController], providers: [ExternalImportService] })
export class ExternalImportModule {}
