import { exportRegistration } from './registration-export';
import { TuitionBillingService, type TuitionBatch } from './tuition-billing.service';
import { type InvoiceQuery } from './invoice-reporting';
import type { RegistrationReportQuery } from './registration-report.service';
import { RegistrationReportService } from './registration-report.service';
import { Controller, Get, Post, Body, Param, Query, UseGuards, StreamableFile, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { FinancesService } from './finances.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { InvoiceType, PaymentMethod } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Finances & Facturation')
@Controller('finances')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class FinancesController {
  constructor(private readonly financesService: FinancesService, private readonly reportService: RegistrationReportService, private readonly tuition: TuitionBillingService) {}

  @Get('registration-report')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  registrationReport(@Query() query: RegistrationReportQuery) { return this.reportService.report(query); }

  @Get('registration-report/export')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  async exportReport(@Query() query:RegistrationReportQuery & {format?:string}) {
    const {format='xlsx',...filters}=query;
    if(!['xlsx','csv'].includes(format))throw new BadRequestException('Format Excel ou CSV requis.');
    const data=await this.reportService.report(filters);
    const exported=await exportRegistration(data,format,filters);
    return new StreamableFile(exported.buffer,{type:exported.mime,disposition:`attachment; filename="synthese-inscriptions.${exported.extension}"`});
  }

  @Get('stats')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Statistiques financières globales (recouvrement, total encaissé)' })
  @ApiQuery({ name: 'academicYearId', required: false })
  async getStats(@Query() query: InvoiceQuery) { return this.financesService.getFinancialStats(query); }

  @Get('overview')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  overview(@Query() query: InvoiceQuery) { return this.financesService.overview(query); }

  @Get('invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Liste des factures avec filtres' })
  @ApiQuery({ name: 'studentId', required: false })
  @ApiQuery({ name: 'classroomId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'academicYearId', required: false })
  async getInvoices(@Query() query: InvoiceQuery) { return this.financesService.getInvoices(query); }

  @Get('students/:studentId/missing-tuition')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  @ApiOperation({ summary: 'Mensualités manquantes d’un élève (mois passés et mois en cours non facturés)' })
  missingTuition(@Param('studentId') studentId: string) { return this.tuition.missingTuition(studentId); }

  @Post('students/:studentId/missing-tuition')
  @Roles('ADMIN','DIRECTEUR')
  @ApiOperation({ summary: 'Générer les mensualités manquantes choisies pour un élève' })
  generateMissingTuition(@Param('studentId') studentId: string, @Body() body: { months?: string[] }, @CurrentUser() actor: any) { return this.tuition.generateMissingTuition(studentId, body, actor); }

  @Get('tuition/history-review')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  reviewTuition(@Query() query: InvoiceQuery) { return this.tuition.historyReview(query.academicYearId!, query); }

  @Post('tuition/confirm-history')
  @Roles('ADMIN')
  confirmHistory(@Body() body:any,@CurrentUser() actor:any) { return this.tuition.confirmHistory(body,actor); }

  @Post('invoices/:id/period')
  @Roles('ADMIN')
  setPeriod(@Param('id') id:string, @Body() body:any, @CurrentUser() actor:any) { return this.tuition.setPeriod(id,body,actor); }

  @Get('invoices/:id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Détails d\'une facture avec historique des paiements et reçu' })
  async getInvoice(@Param('id') id: string) {
    return this.financesService.getInvoice(id);
  }

  @Post('invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Créer une facture pour un élève' })
  async createInvoice(
    @Body()
    body: {
      studentId: string;
      academicYearId?: string;
      title: string;
      type: InvoiceType;
      amount: number;
      dueDate: string;
    },
    @CurrentUser() actor: any,
  ) {
    return this.financesService.createInvoice(body, actor);
  }

  @Get('tuition/auto-status')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  autoStatus() { return this.tuition.autoStatus(); }

  @Post('invoices/generate-batch')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Générer automatiquement les mensualités pour toute une classe' })
  async generateBatch(@Body() body:TuitionBatch,@CurrentUser() actor:any) { return this.tuition.generate(body,actor); }

  @Post('invoices/generate-batch-preview')
  @Roles('ADMIN','DIRECTEUR','COMPTABLE')
  previewBatch(@Body() body:TuitionBatch) { return this.tuition.preview(body); }

  @Post('activities/invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async activityInvoice(@Body() body: { studentId: string; category: string; month?: string }, @CurrentUser() actor: any) {
    return this.financesService.createActivityInvoice(body, actor);
  }

  @Get('payments')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Historique des paiements, page par page (plus récents d’abord)' })
  paymentHistory(@Query('skip') skip?: string, @Query('take') take?: string) {
    return this.financesService.paymentHistory(Number(skip), Number(take));
  }

  @Post('payments/settle-batch')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async settleBatch(@Body() body: { invoices: { id: string; balance: number }[]; paymentMethod: PaymentMethod; reference?: string; notes?: string }, @CurrentUser() actor: any) {
    return this.financesService.settleBatch(body, actor);
  }

  @Post('payments')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Enregistrer un paiement / versement pour une facture (génère un reçu)' })
  async recordPayment(
    @Body()
    body: {
      invoiceId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      reference?: string;
      notes?: string;
      paymentDate?: string;
      clientRequestId?: string;
    },
    @CurrentUser() actor: any,
  ) {
    return this.financesService.recordPayment(body, actor);
  }
}
