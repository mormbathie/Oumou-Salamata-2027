import { doorLocation, DoorBadgeService } from './door-badge.service';
import { ForbiddenException } from '@nestjs/common';
const config={latitude:14.7,longitude:-17.4,radiusMeters:100};
describe('Door badge proximity',()=>{
  it('notes a position at the door',()=>expect(doorLocation({...config,accuracy:10},config)).toMatchObject({status:'NEAR',distance:0}));
  it('notes a remote position without refusing it',()=>expect(doorLocation({latitude:14.8,longitude:-17.4,accuracy:10},config)).toMatchObject({status:'FAR'}));
  it('accepts an imprecise position near the door',()=>expect(doorLocation({...config,accuracy:80},config)).toMatchObject({status:'NEAR',accuracy:80}));
  it.each([NaN,Infinity,91,undefined])('treats a missing or invalid latitude %s as unknown',latitude=>expect(doorLocation({latitude,longitude:-17.4,accuracy:10},config)).toEqual({status:'UNKNOWN'}));
  it('treats no position at all as unknown',()=>expect(doorLocation(undefined,config)).toEqual({status:'UNKNOWN'}));
  it('rejects roles outside the staff before accessing the database',async()=>{const prisma:any={$transaction:jest.fn()};await expect(new DoorBadgeService(prisma,{} as any).punch({code:'ASDOOR1:'+'a'.repeat(48),action:'arrival',...config,accuracy:10},{userId:'qa',username:'QA',roles:['PARENT']})).rejects.toBeInstanceOf(ForbiddenException);expect(prisma.$transaction).not.toHaveBeenCalled();});
});
