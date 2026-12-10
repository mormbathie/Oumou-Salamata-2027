import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ApeController } from './ape.controller';
import { ApeService } from './ape.service';

@Module({ imports: [PrismaModule], controllers: [ApeController], providers: [ApeService] })
export class ApeModule {}
