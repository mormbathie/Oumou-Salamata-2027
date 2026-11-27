jest.mock('../auth/guards/jwt-auth.guard',()=>({JwtAuthGuard:class{}}));
import {Reflector} from '@nestjs/core';
import {FinancesController} from './finances.controller';
import {ROLES_KEY} from '../auth/decorators/roles.decorator';
describe('Financial report and period permissions',()=>{
 const reflector=new Reflector();
 it.each(['registrationReport','exportReport','overview','getInvoices','getStats','previewBatch','autoStatus','reviewTuition'])('permits finance staff on %s',method=>{
  expect(reflector.get(ROLES_KEY,FinancesController.prototype[method])).toEqual(['ADMIN','DIRECTEUR','COMPTABLE']);
 });
 it('reserves historical metadata confirmation to the administrator',()=>{
  for(const method of ['setPeriod','confirmHistory','generateBatch'])expect(reflector.get(ROLES_KEY,FinancesController.prototype[method])).toEqual(['ADMIN']);
 });
});
