import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArabicClassesService } from './arabic-classes.service';
import type { ArabicClassInput } from './arabic-classes.service';
import { ArabicClassGroupsService } from './arabic-class-groups.service';
import type { GroupInput } from './class-groups.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Classes d’arabe')
@Controller('arabic-classes')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ArabicClassesController {
  constructor(private readonly arabicClasses: ArabicClassesService, private readonly groups: ArabicClassGroupsService) {}

  @Get()
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT')
  @ApiOperation({ summary: 'Classes d’arabe de l’année (un enseignant ne voit que les siennes)' })
  list(@CurrentUser() user: any) { return this.arabicClasses.list(user); }

  @Get('pupils')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Élèves de l’année avec leur classe de français et leur classe d’arabe' })
  pupils() { return this.arabicClasses.pupils(); }

  @Get(':id/groups')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Groupes de la classe d’arabe (filles / garçons…), enseignants et élèves' })
  groupsOf(@Param('id') id: string) { return this.groups.overview(id); }

  @Put(':id/groups')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Enregistrer les groupes de la classe d’arabe et leurs enseignants' })
  saveGroups(@Param('id') id: string, @Body() body: { groups?: GroupInput[] }, @CurrentUser() user: any) { return this.groups.save(id, body, user); }

  @Post(':id/groups/split-by-gender')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Répartir la classe d’arabe en filles et garçons' })
  splitGroups(@Param('id') id: string, @CurrentUser() user: any) { return this.groups.splitByGender(id, user); }

  @Put(':id/groups/assign')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Placer des élèves de la classe d’arabe dans un groupe' })
  assignGroup(@Param('id') id: string, @Body() body: { enrollmentIds?: string[]; groupId?: string | null }, @CurrentUser() user: any) { return this.groups.assign(id, body, user); }

  @Get(':id')
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT')
  @ApiOperation({ summary: 'Une classe d’arabe et ses élèves' })
  get(@Param('id') id: string, @CurrentUser() user: any) { return this.arabicClasses.get(id, user); }

  @Post()
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Créer une classe d’arabe' })
  create(@Body() body: ArabicClassInput) { return this.arabicClasses.create(body); }

  @Put(':id')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Modifier une classe d’arabe (nom, niveau, enseignant)' })
  update(@Param('id') id: string, @Body() body: ArabicClassInput) { return this.arabicClasses.update(id, body); }

  @Put(':id/students')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Choisir les élèves de la classe d’arabe' })
  setStudents(@Param('id') id: string, @Body() body: { studentIds: string[] }) { return this.arabicClasses.setStudents(id, body?.studentIds || []); }
}
