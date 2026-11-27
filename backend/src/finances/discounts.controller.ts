import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { type DiscountInput, DiscountsService } from './discounts.service';
@Controller('discounts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
export class DiscountsController {
  constructor(private readonly service: DiscountsService) {}
  @Get() list(@Query('academicYearId') academicYearId?: string) { return this.service.list(academicYearId); }
  @Post() @Roles('ADMIN', 'DIRECTEUR') create(@Body() data: DiscountInput, @CurrentUser() actor: any) { return this.service.create(data, actor); }
  @Post(':id/revoke') @Roles('ADMIN', 'DIRECTEUR') revoke(@Param('id') id: string, @Body() data: { reason?: string }, @CurrentUser() actor: any) { return this.service.revoke(id, data, actor); }
}
