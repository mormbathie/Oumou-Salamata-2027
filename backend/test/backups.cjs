// Backups seen from the site: only complete server backups are listed, any file outside them is refused,
// a download and a copy are recorded with their author, and old copies are removed. Nothing is ever restored here.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib');
const{PrismaClient}=require('@prisma/client');const{BackupsService}=require('../dist/src/backups/backups.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8),root=fs.mkdtempSync(path.join(os.tmpdir(),'as-backups-'));
 const server=path.join(root,'daily'),copies=path.join(root,'copies'),bin=path.join(root,'bin');
 const oldPath=process.env.PATH;
 process.env.BACKUPS_SERVER_DIR=server;process.env.RESTORE_POINTS_DIR=copies;
 const actor={userId:'kc-bk-'+tag,username:'bk-'+tag,firstName:'Admin',lastName:tag,roles:['ADMIN']};
 const service=new BackupsService(db);
 try{
  // No server folder (a computer without the nightly backups): the page still works.
  let list=await service.list();assert.equal(list.serverAvailable,false);assert.deepEqual(list.backups,[]);
  fs.mkdirSync(server);
  const backup=(name,complete)=>{const dir=path.join(server,name);fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'postgres.sql.gz'),zlib.gzipSync('-- dump '+name));if(complete)fs.writeFileSync(path.join(dir,'.complete'),name);};
  backup('2026-12-08T02-00-00Z-101',true);backup('2026-12-09T02-00-00Z-102',true);backup('2026-12-10T02-00-00Z-103',false);
  fs.mkdirSync(path.join(server,'not-a-backup'));
  list=await service.list();
  assert.equal(list.serverAvailable,true);
  assert.deepEqual(list.backups.map(b=>b.id),['server:2026-12-09T02-00-00Z-102','server:2026-12-08T02-00-00Z-101'],'newest first, an unfinished backup is never offered');
  assert.equal(list.backups[0].date,'2026-12-09T02:00:00Z');

  // Download: only a listed name, never a path outside the backups.
  for(const id of ['server:../../etc','server:2026-12-09T02-00-00Z-102/../x','copy:../secret.sql.gz','file:/etc/passwd',''])await assert.rejects(service.download(id,actor),/introuvable/);
  const got=await service.download('server:2026-12-09T02-00-00Z-102',actor);
  assert.equal(got.filename,'as-sakina-donnees-2026-12-09-02-00.sql.gz');
  const chunks=[];for await(const c of got.stream)chunks.push(c);assert.equal(zlib.gunzipSync(Buffer.concat(chunks)).toString(),'-- dump 2026-12-09T02-00-00Z-102');
  assert.ok(await db.businessAudit.findFirst({where:{action:'BACKUP_DOWNLOADED',actorId:actor.userId}}),'download recorded');

  // A copy now: dumped, compressed, listed, recorded; a failed dump leaves no half file.
  fs.mkdirSync(bin);const fake=path.join(bin,'pg_dump');
  fs.writeFileSync(fake,'#!/bin/sh\necho "-- PostgreSQL database dump"\necho "SET statement_timeout = 0;"\necho "SET transaction_timeout = 0;"\necho "COPY public.t (v) FROM stdin;"\necho "SET transaction_timeout = 0;"\necho "\\\\."\nfor i in $(seq 1 50); do echo "INSERT INTO t VALUES ($i);"; done\n',{mode:0o755});
  process.env.PATH=bin+path.delimiter+oldPath;
  const copy=await service.createCopy(actor);
  assert.match(copy.id,/^copy:manuelle-\d{8}T\d{6}Z\.sql\.gz$/);
  list=await service.list();assert.equal(list.backups.filter(b=>b.source==='copy').length,1);
  const sql=zlib.gunzipSync(fs.readFileSync(path.join(copies,copy.id.slice(5)))).toString();
  assert.match(sql,/INSERT INTO t VALUES \(50\);\n$/);assert.match(sql,/SET statement_timeout = 0;/);
  // PostgreSQL 16 does not know transaction_timeout: removed from the statements, kept as data inside COPY.
  assert.equal(sql.split('\n').filter(l=>l==='SET transaction_timeout = 0;').length,1);
  assert.match(sql,/FROM stdin;\nSET transaction_timeout = 0;\n\\\.\n/);
  assert.ok(await db.businessAudit.findFirst({where:{action:'BACKUP_COPY_CREATED',actorId:actor.userId}}));
  fs.writeFileSync(fake,'#!/bin/sh\necho "pg_dump: error: server version mismatch" >&2\nexit 1\n',{mode:0o755});
  await assert.rejects(service.createCopy(actor),/Copie impossible : pg_dump: error: server version mismatch/);
  assert.deepEqual(fs.readdirSync(copies).filter(n=>n.endsWith('.part')),[],'no half file left');
  // Only the 8 most recent copies are kept.
  for(let i=0;i<10;i++)fs.writeFileSync(path.join(copies,`manuelle-202501${String(i+10)}T000000Z.sql.gz`),'x'.repeat(200));
  fs.writeFileSync(fake,'#!/bin/sh\nfor i in $(seq 1 50); do echo "SELECT $i;"; done\n',{mode:0o755});
  await service.createCopy(actor);
  const kept=fs.readdirSync(copies).filter(n=>n.startsWith('manuelle-'));
  assert.equal(kept.length,8);assert.ok(!kept.includes('manuelle-20250110T000000Z.sql.gz'),'the oldest copies go first');
  console.log('backups: OK');
 }finally{
  process.env.PATH=oldPath;
  await db.businessAudit.deleteMany({where:{actorId:actor.userId}});
  fs.rmSync(root,{recursive:true,force:true});await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exit(1)});
