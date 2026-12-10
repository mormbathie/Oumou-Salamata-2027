import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PreschoolController } from './preschool.controller';
import { PreschoolService } from './preschool.service';

@Module({ imports: [PrismaModule], controllers: [PreschoolController], providers: [PreschoolService] })
export class PreschoolModule {}
