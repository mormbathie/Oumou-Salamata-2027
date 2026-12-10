// Optional modules on the real application: a switched-off module is refused by the server, money never is.
process.env.NODE_ENV='test';process.env.TUITION_AUTO_GENERATION='false';process.env.KEYCLOAK_SESSION_SETTINGS='off';delete process.env.KEYCLOAK_ADMIN_USERNAME;
const assert=require('node:assert/strict');const{PrismaClient}=require('@prisma/client');const{NestFactory}=require('@nestjs/core');
const{AppModule}=require('../dist/src/app.module');const{FeaturesService}=require('../dist/src/features/features.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),actor={userId:'qa-features',username:'QA',roles:['ADMIN']};let app;
 const before=await db.featureFlag.findMany();
 try{
  app=await NestFactory.create(AppModule,{logger:false});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1');
  const base=`http://127.0.0.1:${app.getHttpServer().address().port}/api`,features=app.get(FeaturesService);
  const status=async path=>{const r=await fetch(base+path);return {status:r.status,body:await r.json().catch(()=>({}))};};
  await features.set('grades',false,actor);
  const refused=await status('/grades');assert.equal(refused.status,403);assert.equal(refused.body.code,'FEATURE_DISABLED');
  assert.equal((await status('/attendance/stats')).status,401,'other modules still go to sign-in');
  assert.equal((await status('/finances/overview')).status,401,'money routes are never switched off');
  assert.equal((await db.featureFlag.findUnique({where:{key:'grades'}})).enabled,false);
  assert.equal(await db.businessAudit.count({where:{action:'FEATURE_DISABLED',entityId:'grades',actorId:actor.userId}}),1);
  const fresh=new FeaturesService(db);await fresh.reload();assert.equal(fresh.isEnabled('grades'),false,'choice kept after a restart');
  await assert.rejects(features.set('autoTuition',false,actor),/inconnue/);
  await features.set('grades',true,actor);
  assert.equal((await status('/grades')).status,401);
  console.log('PASS features: switched-off module refused by the server (403 FEATURE_DISABLED), kept after restart, audited; money routes never switchable');
 }finally{
  if(app)await app.close();
  await db.businessAudit.deleteMany({where:{actorId:actor.userId}});
  await db.featureFlag.deleteMany({});if(before.length)await db.featureFlag.createMany({data:before});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
