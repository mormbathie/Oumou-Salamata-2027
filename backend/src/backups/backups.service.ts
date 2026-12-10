import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';

const SERVER_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-\d+$/;
const COPY_NAME = /^manuelle-\d{8}T\d{6}Z\.sql\.gz$/;
const KEEP_COPIES = 8;

const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const fromStamp = (value: string) => { const m = value.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null; };
const serverDate = (name: string) => { const [day, time] = name.split('T'); return `${day}T${time.slice(0, 8).replace(/-/g, ':')}Z`; };

/**
 * pg_dump 17 (the only client in the image) writes a setting PostgreSQL 16 does not know. It is removed so that a
 * copy loads cleanly with the server's own psql; data inside COPY blocks is never touched.
 */
export class Postgres16Dump extends Transform {
  private rest = '';
  private inCopy = false;
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    const lines = (this.rest + chunk.toString('utf8')).split('\n');
    this.rest = lines.pop() ?? '';
    const kept = lines.filter(line => this.keep(line));
    if (kept.length) this.push(kept.join('\n') + '\n');
    done();
  }
  _flush(done: TransformCallback) {
    if (this.rest && this.keep(this.rest)) this.push(this.rest);
    done();
  }
  private keep(line: string) {
    if (this.inCopy) { if (line === '\\.') this.inCopy = false; return true; }
    if (/^COPY .* FROM stdin;$/.test(line)) { this.inCopy = true; return true; }
    return !/^SET transaction_timeout = /.test(line);
  }
}

/**
 * Backups of the school database, seen from the site: the server's nightly backups and copies made on request,
 * listed and downloaded by the administrator. Nothing here ever writes over the data in use: a restore stays a
 * manual operation on the server.
 */
@Injectable()
export class BackupsService {
  private busy = '';

  constructor(private readonly prisma: PrismaService) {}

  private get serverDir() { return process.env.BACKUPS_SERVER_DIR || '/backups/daily'; }
  private get copiesDir() { return process.env.RESTORE_POINTS_DIR || join(process.cwd(), 'restore-points'); }

  /** The application database for pg_dump (without Prisma's parameters). */
  private connection() {
    const raw = process.env.DATABASE_URL;
    if (!raw) throw new ServiceUnavailableException('Base de données non configurée.');
    const url = new URL(raw);
    url.search = '';
    return url.toString();
  }

  async list() {
    const backups: { id: string; source: 'server' | 'copy'; label: string; date: string; size: number }[] = [];
    let serverAvailable = true;
    try {
      for (const name of await readdir(this.serverDir)) {
        if (!SERVER_NAME.test(name)) continue;
        try {
          // A backup still being written has no .complete marker: never offered.
          await stat(join(this.serverDir, name, '.complete'));
          const info = await stat(join(this.serverDir, name, 'postgres.sql.gz'));
          backups.push({ id: `server:${name}`, source: 'server', label: 'Sauvegarde automatique du serveur', date: serverDate(name), size: info.size });
        } catch { /* incomplete backup */ }
      }
    } catch { serverAvailable = false; }
    try {
      for (const name of await readdir(this.copiesDir)) {
        if (!COPY_NAME.test(name)) continue;
        const info = await stat(join(this.copiesDir, name));
        backups.push({ id: `copy:${name}`, source: 'copy', label: 'Copie faite à la demande', date: fromStamp(name) || info.mtime.toISOString(), size: info.size });
      }
    } catch { /* no copy yet */ }
    backups.sort((a, b) => b.date.localeCompare(a.date));
    return { backups, serverAvailable, keepCopies: KEEP_COPIES, busy: this.busy || null };
  }

  private fileOf(id: string) {
    const [kind, name] = String(id || '').split(/:(.+)/);
    if (kind === 'server' && SERVER_NAME.test(name || '')) return { path: join(this.serverDir, name, 'postgres.sql.gz'), date: serverDate(name) };
    if (kind === 'copy' && COPY_NAME.test(name || '')) return { path: join(this.copiesDir, name), date: fromStamp(name) };
    throw new NotFoundException('Sauvegarde introuvable.');
  }

  /** The whole school database leaves the server: recorded with its author. */
  async download(id: string, actor: ActingUser) {
    const { path, date } = this.fileOf(id);
    try { await stat(path); } catch { throw new NotFoundException('Sauvegarde introuvable.'); }
    const author = actorStamp(actor);
    await this.prisma.businessAudit.create({ data: { action: 'BACKUP_DOWNLOADED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ id }) } });
    const day = (date || new Date().toISOString()).slice(0, 16).replace(/[:T]/g, '-');
    return { stream: createReadStream(path), filename: `as-sakina-donnees-${day}.sql.gz` };
  }

  /** A copy of the data in use, now (before a delicate operation, for example). */
  async createCopy(actor: ActingUser) {
    if (this.busy) throw new ConflictException('Une copie est déjà en cours : réessayez dans un instant.');
    this.busy = 'Copie de sauvegarde en cours';
    const author = actorStamp(actor);
    try {
      await mkdir(this.copiesDir, { recursive: true, mode: 0o700 });
      const name = `manuelle-${stamp()}.sql.gz`;
      const temporary = join(this.copiesDir, `.${name}.part`);
      try {
        const filter = new Postgres16Dump();
        const written = pipeline(filter, createGzip({ level: 6 }), createWriteStream(temporary, { mode: 0o600 }));
        await this.dump(filter);
        await written;
        if ((await stat(temporary)).size < 100) throw new ServiceUnavailableException('Copie vide : opération interrompue.');
        await rename(temporary, join(this.copiesDir, name));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
      await this.pruneCopies();
      await this.prisma.businessAudit.create({ data: { action: 'BACKUP_COPY_CREATED', entityId: name, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ name }) } });
      return { id: `copy:${name}` };
    } finally { this.busy = ''; }
  }

  private dump(output: NodeJS.WritableStream) {
    return new Promise<void>((resolve, reject) => {
      const child = spawn('pg_dump', ['--no-password', '-d', this.connection()], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new ServiceUnavailableException('Copie trop longue : interrompue.')); }, 10 * 60000);
      child.stdout.pipe(output);
      child.stderr.on('data', chunk => { if (stderr.length < 20000) stderr += chunk; });
      child.on('error', error => { clearTimeout(timer); reject((error as any).code === 'ENOENT' ? new ServiceUnavailableException('Outil de copie (pg_dump) absent du serveur.') : error); });
      child.on('close', code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new ServiceUnavailableException(`Copie impossible : ${stderr.trim().split('\n').pop() || `pg_dump (${code})`}`));
      });
    });
  }

  private async pruneCopies() {
    const names = (await readdir(this.copiesDir)).filter(name => COPY_NAME.test(name)).sort().reverse();
    for (const name of names.slice(KEEP_COPIES)) await rm(join(this.copiesDir, name), { force: true });
  }
}
