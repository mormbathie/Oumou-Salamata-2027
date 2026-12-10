import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { RequestsService } from './requests.service';

// Everyone asks (the direction or one account they can reach); the parents only the administration and the accountant.
const EVERYONE = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];

@ApiTags('Demandes')
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...EVERYONE)
@RequireFeature('requests')
@ApiBearerAuth()
export class RequestsController {
  constructor(private readonly service: RequestsService) {}

  @Get() @Roles(...EVERYONE) @ApiOperation({ summary: 'Demandes (toutes pour l’administrateur, les siennes pour les autres)' })
  list(@CurrentUser() user: any, @Query('status') status?: string) { return this.service.list(user, status); }

  @Get('recipients') @Roles(...EVERYONE) @ApiOperation({ summary: 'À qui adresser une demande' })
  recipients(@CurrentUser() user: any) { return this.service.recipients(user); }

  @Post() @Roles(...EVERYONE) @ApiOperation({ summary: 'Faire une demande à la direction ou à une personne' })
  create(@CurrentUser() user: any, @Body() body: any) { return this.service.create(user, body); }

  @Post(':id/decision') @Roles(...EVERYONE) @ApiOperation({ summary: 'Accepter ou refuser une demande' })
  decide(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) { return this.service.decide(user, id, body); }

  @Post(':id/cancel') @Roles(...EVERYONE) @ApiOperation({ summary: 'Retirer sa demande tant qu’elle est en attente' })
  cancel(@CurrentUser() user: any, @Param('id') id: string) { return this.service.cancel(user, id); }
}
