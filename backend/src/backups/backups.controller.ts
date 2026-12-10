import { Controller, Get, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BackupsService } from './backups.service';

/** The administrator only: the whole school database is in these files. */
@ApiTags('Sauvegardes')
@Controller('backups')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class BackupsController {
  constructor(private readonly service: BackupsService) {}

  @Get() @Roles('ADMIN') @ApiOperation({ summary: 'Sauvegardes du serveur et copies faites à la demande' })
  list() { return this.service.list(); }

  @Get('download') @Roles('ADMIN') @ApiOperation({ summary: 'Télécharger une sauvegarde (.sql.gz)' })
  async download(@Query('id') id: string, @CurrentUser() user: any, @Res() response: any) {
    const { stream, filename } = await this.service.download(id, user);
    response.setHeader('Content-Type', 'application/gzip');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  }

  @Post('copies') @Roles('ADMIN') @ApiOperation({ summary: 'Faire une copie des données maintenant' })
  createCopy(@CurrentUser() user: any) { return this.service.createCopy(user); }
}
