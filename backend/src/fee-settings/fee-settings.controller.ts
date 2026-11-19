import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { FeeSettingsService } from './fee-settings.service';
@Controller('fee-settings')
@UseGuards(JwtAuthGuard,RolesGuard)
export class FeeSettingsController {
 constructor(private readonly service:FeeSettingsService){}
 @Get('current') current(){return this.service.current();}
 @Get(':yearId') @Roles('ADMIN','DIRECTEUR','COMPTABLE') get(@Param('yearId') id:string){return this.service.get(id);}
 @Put() @Roles('ADMIN','DIRECTEUR') save(@Body() data:any,@CurrentUser() actor:any){return this.service.save(data,actor);}
}
