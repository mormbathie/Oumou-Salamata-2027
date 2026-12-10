import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { IslamicService } from './islamic.service';
import { QuranMemorizationService } from './quran-memorization.service';
import { QuranService } from './quran.service';

const STAFF = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'OUSTAZ'];
const FOLLOWERS = ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'];
const DIRECTION = ['ADMIN', 'DIRECTEUR'];

@ApiTags('Vie islamique')
@RequireFeature('islamicLife')
@Controller('islamic')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class IslamicController {
  constructor(private readonly islamic: IslamicService) {}

  @Get('today') @Roles(...STAFF, 'PARENT') @ApiOperation({ summary: 'Date hégirienne, heures de prière, Ramadan, verset et hadith du jour' })
  today() { return this.islamic.today(); }

  @Get('prayer-times') @Roles(...STAFF, 'PARENT') @ApiOperation({ summary: 'Heures de prière de chaque jour d’un mois (AAAA-MM)' })
  prayerTimes(@Query('month') month?: string) { return this.islamic.month(month); }

  @Get('events') @Roles(...STAFF) @ApiOperation({ summary: 'Fêtes et événements islamiques de l’année scolaire' })
  events(@Query('academicYearId') academicYearId?: string) { return this.islamic.events(academicYearId); }

  @Put('hijri-adjustment') @Roles(...DIRECTION) @ApiOperation({ summary: 'Décaler le calendrier hégirien (observation locale de la lune)' })
  setAdjustment(@Body() body: { adjustment: number }, @CurrentUser() actor: any) { return this.islamic.setAdjustment(body?.adjustment, actor); }
}

@ApiTags('Halkhas coraniques')
@RequireFeature('quranCircles')
@Controller('quran-circles')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class QuranCirclesController {
  constructor(private readonly service: QuranMemorizationService) {}

  @Get() @Roles(...FOLLOWERS) @ApiOperation({ summary: 'Halkhas (un oustaz ne voit que les siennes)' })
  list(@CurrentUser() user: any) { return this.service.circles(user); }

  @Post() @Roles(...DIRECTION) @ApiOperation({ summary: 'Créer une halkha' })
  create(@Body() body: any, @CurrentUser() user: any) { return this.service.createCircle(body, user); }

  @Patch(':id') @Roles(...DIRECTION) @ApiOperation({ summary: 'Renommer ou archiver une halkha' })
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) { return this.service.updateCircle(id, body, user); }

  @Put('pupils') @Roles(...DIRECTION) @ApiOperation({ summary: 'Mettre des élèves dans une halkha (ou les en retirer)' })
  assign(@Body() body: any, @CurrentUser() user: any) { return this.service.assignPupils(body, user); }

  @Get('oustaz') @Roles(...DIRECTION) @ApiOperation({ summary: 'Oustaz et halkhas qui leur sont confiées' })
  oustaz() { return this.service.oustazAssignments(); }

  @Put('oustaz/:userId') @Roles(...DIRECTION) @ApiOperation({ summary: 'Confier des halkhas à un oustaz' })
  assignOustaz(@Param('userId') userId: string, @Body() body: any, @CurrentUser() user: any) { return this.service.assignOustaz(userId, body, user); }
}

@ApiTags('Mémorisation du Coran')
@RequireFeature('quranMemorization')
@Controller('quran-memorization')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class QuranMemorizationController {
  constructor(private readonly service: QuranMemorizationService) {}

  @Get() @Roles(...FOLLOWERS) @ApiOperation({ summary: 'Progression des élèves suivis (par classe ou halkha)' })
  overview(@Query('classroomId') classroomId: string | undefined, @Query('quranCircleId') quranCircleId: string | undefined, @CurrentUser() user: any) {
    return this.service.overview({ classroomId, quranCircleId }, user);
  }

  @Get('students/:id') @Roles(...FOLLOWERS, 'PARENT') @ApiOperation({ summary: 'Fiche de mémorisation d’un élève' })
  student(@Param('id') id: string, @CurrentUser() user: any) { return this.service.student(id, user); }

  @Put('students/:id/level') @Roles(...FOLLOWERS) @ApiOperation({ summary: 'Niveau du Coran d’un élève' })
  setLevel(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) { return this.service.setLevel(id, body, user); }

  @Put('students/:id/surahs/:surah') @Roles(...FOLLOWERS) @ApiOperation({ summary: 'Statut d’une sourate pour un élève (vide = effacer)' })
  setSurah(@Param('id') id: string, @Param('surah') surah: string, @Body() body: any, @CurrentUser() user: any) { return this.service.setSurah(id, surah, body, user); }
}

@ApiTags('Le Saint Coran')
@RequireFeature('quranReader')
@Controller('quran')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class QuranReaderController {
  constructor(private readonly quran: QuranService) {}

  @Get('surahs') @Roles(...STAFF, 'PARENT')
  surahs() { return this.quran.surahs(); }

  @Get('index') @Roles(...STAFF, 'PARENT') @ApiOperation({ summary: 'Sommaire du Mushaf : sourates et juz avec leur première page' })
  index() { return this.quran.index(); }

  @Get('pages/:page') @Roles(...STAFF, 'PARENT') @ApiOperation({ summary: 'Une page du Mushaf de Médine (1 à 604) : texte arabe et traduction française' })
  page(@Param('page') page: string) { return this.quran.page(page); }
}
