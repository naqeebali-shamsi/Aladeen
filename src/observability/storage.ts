import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { globalConfigDir } from '../config/paths.js';
import { FACTS_VERSION, SessionFactsSchema, type SessionFacts } from '../intel/types.js';
import { SessionTraceSchema, RunDigestSchema, type SessionTrace, type RunDigest } from './session-trace.js';

export class IngestStorage {
  constructor(repoRoot: string, readonly dataDir: string = path.join(repoRoot, '.aladeen')) {}
  private get baseDir(): string { return path.join(this.dataDir, 'ingested'); }
  private get sessionsDir(): string { return path.join(this.baseDir, 'sessions'); }
  private get digestsDir(): string { return path.join(this.baseDir, 'digests'); }
  private get factsDir(): string { return path.join(this.baseDir, 'facts'); }

  async ensureDirs(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    for (const dir of [this.baseDir, this.sessionsDir, this.digestsDir, this.factsDir]) {
      try {
        if ((await lstat(dir)).isSymbolicLink()) throw new Error(`Refusing to write through symbolic link: ${dir}`);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      await mkdir(dir, { recursive: true });
    }
  }

  private async write(dir: string, id: string, suffix: string, content: string): Promise<string> {
    await this.ensureDirs();
    const file = path.join(dir, `${storageName(id)}.${suffix}.json`);
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try { await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' }); await rename(temp, file); }
    finally { await unlink(temp).catch(error => { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }); }
    return file;
  }
  async writeTrace(trace: SessionTrace): Promise<string> { return this.write(this.sessionsDir, trace.sessionId, 'trace', JSON.stringify(trace)); }
  async writeDigest(digest: RunDigest): Promise<string> { return this.write(this.digestsDir, digest.sessionId, 'digest', JSON.stringify(digest, null, 2)); }
  async writeFacts(facts: SessionFacts): Promise<string> {
    const validated = SessionFactsSchema.parse(facts);
    return this.write(this.factsDir, validated.sessionId, 'facts', JSON.stringify(validated));
  }
  async loadStoredFacts(sessionId: string): Promise<SessionFacts | null> {
    for (const name of names(sessionId)) {
      try {
        const parsed = SessionFactsSchema.safeParse(JSON.parse(await readFile(path.join(this.factsDir, `${name}.facts.json`), 'utf8')));
        if (parsed.success && parsed.data.version === FACTS_VERSION && parsed.data.sessionId === sessionId) return parsed.data;
      } catch { /* Try the legacy name. */ }
    }
    return null;
  }
  async listSessionIds(): Promise<string[]> { return [...new Set((await this.listDigests()).map(digest => digest.sessionId))].sort(); }
  async listDigests(): Promise<RunDigest[]> {
    let entries: string[];
    try { entries = await readdir(this.digestsDir); } catch { return []; }
    const out = new Map<string, RunDigest>();
    for (const name of entries) {
      if (!name.endsWith('.digest.json')) continue;
      try {
        const parsed = RunDigestSchema.safeParse(JSON.parse(await readFile(path.join(this.digestsDir, name), 'utf8')));
        if (parsed.success && (!out.has(parsed.data.sessionId) || name === `${storageName(parsed.data.sessionId)}.digest.json`)) out.set(parsed.data.sessionId, parsed.data);
      } catch { /* Skip unreadable or corrupt digests. */ }
    }
    return [...out.values()];
  }
  async loadTrace(sessionId: string): Promise<SessionTrace | null> {
    for (const name of names(sessionId)) {
      try {
        const parsed = SessionTraceSchema.safeParse(JSON.parse(await readFile(path.join(this.sessionsDir, `${name}.trace.json`), 'utf8')));
        if (parsed.success && parsed.data.sessionId === sessionId) return parsed.data;
      } catch { /* Try the legacy name. */ }
    }
    return null;
  }
}

function realDirectory(dir: string): boolean {
  try { return lstatSync(dir).isDirectory(); } catch { return false; }
}
export function userStorage(): IngestStorage { return new IngestStorage('', globalConfigDir()); }
export function openStorage(repoRoot: string): IngestStorage {
  const user = userStorage();
  try {
    if (readdirSync(path.join(user.dataDir, 'ingested', 'digests')).some(name => name.endsWith('.digest.json'))) return user;
  } catch { /* No user digests. */ }
  const local = path.join(repoRoot, '.aladeen');
  return realDirectory(local) && realDirectory(path.join(local, 'ingested')) ? new IngestStorage(repoRoot) : user;
}
export function sanitizeForFs(id: string): string { return id.replace(/[^A-Za-z0-9._-]/g, '_'); }
function storageName(id: string): string {
  const prefixed = id.replace(':', '_');
  const safe = sanitizeForFs(prefixed);
  return safe === prefixed ? safe : `${safe}-${createHash('sha256').update(id).digest('hex').slice(0, 12)}`;
}
function names(id: string): string[] { return [...new Set([storageName(id), sanitizeForFs(id)])]; }
