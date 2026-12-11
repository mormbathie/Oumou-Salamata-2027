import { Body, Controller, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MonthlyReportService } from './monthly-report.service';
import { SalariesService } from './salaries.service';
import { FUNDS, checkMonth } from './funds';

/** Never optional: money (like the cash book). The direction and the accountant read it; the direction closes a month. */
@ApiTags('Bilan du mois et salaires')
@Controller('monthly-report')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class MonthlyReportController {
  constructor(private readonly reports: MonthlyReportService, private readonly salaries: SalariesService) {}

  @Get('meta') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async meta() { return { funds: FUNDS, years: await this.reports.years() }; }

  @Get('report') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Bilan d’un mois : encaissements par classe et par caisse, salaires, dépenses, restant' })
  report(@Query('month') month: string, @Query('academicYearId') academicYearId?: string) { return this.reports.report(month, academicYearId || undefined); }

  @Get('report/export') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async export(@Query('month') month: string, @Query('academicYearId') academicYearId: string | undefined, @Res() response: Response) {
    const file = await this.reports.workbook(month, academicYearId || undefined);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="bilan-${checkMonth(month)}.xlsx"`);
    response.send(file);
  }

  @Post('report/:month/close') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Clôturer le mois : ses chiffres sont conservés tels quels' })
  close(@Param('month') month: string, @Body() body: { note?: string }, @CurrentUser() actor: any) { return this.reports.close(month, body?.note, actor); }

  @Post('report/:month/reopen') @Roles('ADMIN')
  reopen(@Param('month') month: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.reports.reopen(month, body?.reason, actor); }

  @Get('grid') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Suivi mois par mois des élèves d’une classe (mensualités) ou d’une activité' })
  grid(@Query() query: any) { return this.reports.grid(query); }

  @Get('advances') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  advances(@Query('academicYearId') academicYearId?: string) { return this.reports.advances(academicYearId || undefined); }

  @Post('advances') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Encaisser un acompte sur une mensualité à venir (acompte de juin)' })
  recordAdvance(@Body() body: any, @CurrentUser() actor: any) { return this.reports.recordAdvance(body, actor); }

  @Get('employees') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  employees() { return this.salaries.employees(); }

  @Post('employees') @Roles('ADMIN', 'DIRECTEUR')
  createEmployee(@Body() body: any, @CurrentUser() actor: any) { return this.salaries.createEmployee(body, actor); }

  @Post('employees/import') @Roles('ADMIN', 'DIRECTEUR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: 'Importer une liste du personnel (Excel ou CSV) : aperçu, puis création' })
  importEmployees(@UploadedFile() file: any, @Query('apply') apply: string, @Query('startMonth') startMonth: string, @CurrentUser() actor: any) { return this.salaries.importList(file, { apply: apply === 'true', startMonth }, actor); }

  @Patch('employees/:id') @Roles('ADMIN', 'DIRECTEUR')
  updateEmployee(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.salaries.updateEmployee(id, body, actor); }

  @Post('employees/:id/rates') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Nouveau salaire à partir d’un mois (augmentation)' })
  addRate(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.salaries.addRate(id, body, actor); }

  @Get('payroll') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  payroll(@Query('month') month: string) { return this.salaries.payroll(month); }

  @Post('salary-payments') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Verser un salaire (écrit aussi la ligne du cahier de caisse)' })
  pay(@Body() body: any, @CurrentUser() actor: any) { return this.salaries.pay(body, actor); }

  @Post('salary-payments/:id/cancel') @Roles('ADMIN', 'DIRECTEUR')
  cancelPayment(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.salaries.cancelPayment(id, body?.reason, actor); }
}
