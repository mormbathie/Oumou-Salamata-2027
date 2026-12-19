import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RequireFeature } from '../features/feature.decorator';
import { TimetableService } from './timetable.service';

const MANAGERS = ['ADMIN', 'DIRECTEUR'];
const READERS = [...MANAGERS, 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ'];
const REPORTERS = [...MANAGERS, 'CONTROLEUR_PRESENCE'];

@ApiTags('Emplois du temps et rapport de fin de journée')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequireFeature('timetable')
@Controller('timetable')
export class TimetableController {
  constructor(private readonly service: TimetableService) {}

  @Get('options') @Roles(...READERS)
  options() { return this.service.options(); }

  @Get('class') @Roles(...READERS)
  classTimetable(@Query('kind') kind: string, @Query('id') id: string) { return this.service.classTimetable(kind, id); }

  @Get('teacher/:userId') @Roles(...REPORTERS)
  teacherTimetable(@Param('userId') userId: string) { return this.service.teacherTimetable(userId); }

  @Get('me') @Roles('ENSEIGNANT', 'OUSTAZ')
  me(@CurrentUser() actor: any) { return this.service.myTimetable(actor); }

  @Post('slots') @Roles(...MANAGERS)
  createSlot(@Body() body: any, @CurrentUser() actor: any) { return this.service.createSlot(body, actor); }

  @Patch('slots/:id') @Roles(...MANAGERS)
  updateSlot(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.updateSlot(id, body, actor); }

  @Delete('slots/:id') @Roles(...MANAGERS)
  deleteSlot(@Param('id') id: string) { return this.service.deleteSlot(id); }

  @Get('day-report') @Roles(...REPORTERS)
  dayReport(@Query('date') date: string, @Query('kind') kind?: string, @Query('id') id?: string) { return this.service.dayReport(date, kind, id); }

  @Post('lesson-reports') @Roles(...REPORTERS)
  reportLesson(@Body() body: any, @CurrentUser() actor: any) { return this.service.reportLesson(body, actor); }

  @Delete('lesson-reports/:id') @Roles(...REPORTERS)
  removeLessonReport(@Param('id') id: string, @CurrentUser() actor: any) { return this.service.removeLessonReport(id, actor); }

  @Post('incidents') @Roles(...REPORTERS)
  addIncident(@Body() body: any, @CurrentUser() actor: any) { return this.service.addIncident(body, actor); }

  @Delete('incidents/:id') @Roles(...REPORTERS)
  removeIncident(@Param('id') id: string, @CurrentUser() actor: any) { return this.service.removeIncident(id, actor); }

  @Get('summary') @Roles(...MANAGERS)
  summary(@Query('month') month: string) { return this.service.monthSummary(month); }
}
