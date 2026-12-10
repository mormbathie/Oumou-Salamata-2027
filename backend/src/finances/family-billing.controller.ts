import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { FamilyBillingService } from './family-billing.service';

@ApiTags('Finances & Facturation')
@Controller('finances')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
@ApiBearerAuth()
export class FamilyBillingController {
  constructor(private readonly family: FamilyBillingService) {}

  @Get('families/:parentId') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Facture famille : enfants et factures impayées' })
  summary(@Param('parentId') parentId: string) { return this.family.family(parentId); }

  @Post('families/:parentId/pay') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Encaisser en une fois les factures choisies des enfants (reçu famille)' })
  pay(@Param('parentId') parentId: string, @Body() body: any, @CurrentUser() actor: any) { return this.family.payFamily(parentId, body, actor); }

  @Get('students/:studentId/pay-year') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Aperçu du paiement de toute l’année (rien n’est créé ni encaissé)' })
  yearPreview(@Param('studentId') studentId: string) { return this.family.yearPreview(studentId); }

  @Post('students/:studentId/pay-year') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Payer toute l’année : crée les mensualités restantes selon les règles de l’école et encaisse tout' })
  payYear(@Param('studentId') studentId: string, @Body() body: any, @CurrentUser() actor: any) { return this.family.payYear(studentId, body, actor); }

  @Get('receipts/batch/:batchId') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Reçu groupé (famille, année entière ou règlement groupé) à réimprimer' })
  receipt(@Param('batchId') batchId: string) { return this.family.batchReceipt(batchId); }
}
