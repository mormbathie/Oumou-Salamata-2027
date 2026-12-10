import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { ApeService } from './ape.service';

// The association's board (and the administrator) keep its cash book; the direction consults it; nobody else has access.
const READERS = ['ASSOCIATION_PARENTS', 'ADMIN', 'DIRECTEUR'];
const WRITERS = ['ASSOCIATION_PARENTS', 'ADMIN'];

@ApiTags('Association des parents')
@RequireFeature('ape')
@Controller('ape')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ApeController {
  constructor(private readonly service: ApeService) {}

  @Get() @Roles(...READERS) @ApiOperation({ summary: 'Caisse de l’APE pour une année scolaire' })
  summary(@Query('academicYearId') academicYearId?: string) { return this.service.summary(academicYearId); }

  @Post('entries') @Roles(...WRITERS) @ApiOperation({ summary: 'Entrée (dont le reversement de l’école) ou dépense de l’APE' })
  createEntry(@Body() body: any, @CurrentUser() actor: any) { return this.service.createEntry(body, actor); }

  @Post('entries/:id/cancel') @Roles(...WRITERS) @ApiOperation({ summary: 'Annuler une opération de l’APE (motif obligatoire)' })
  cancelEntry(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.service.cancelEntry(id, body?.reason, actor); }

  @Get('export') @Roles(...READERS) @ApiOperation({ summary: 'Caisse de l’APE en Excel' })
  async export(@Query('academicYearId') academicYearId: string | undefined, @Res() response: Response) {
    const file = await this.service.workbook(academicYearId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="caisse-ape.xlsx"');
    response.send(file);
  }
}
