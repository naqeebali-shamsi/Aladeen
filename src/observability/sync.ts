import { randomUUID } from 'node:crypto';
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import { computeFacts } from '../intel/facts.js';
import { HandoffStore } from '../intel/handoff.js';
import { computeDigest } from './digest.js';
import { applyProjectLinks, ProjectLinkStore } from './project-links.js';
import { ProjectResolver } from './project-identity.js';
import { Scrubber, SCRUBBER_VERSIONS } from './scrubber.js';
import { SessionTraceSchema, type SessionTrace } from './session-trace.js';
import { IngestStorage } from './storage.js';
import { createSources, SOURCE_NAMES, type SourceName } from './sources.js';

export const IMPORT_FORMAT = 1;
// Shaped like a file entry, so an older Aladeen sharing the store can still read the state.
const STORED = '$stored';
const stateSchema = z.record(z.string(), z.object({ size: z.number(), mtimeMs: z.number(), scrubber: z.string(), format: z.number() }));
type State = z.infer<typeof stateSchema>;
export interface SyncSourceSummary { source: SourceName; sourcePath: string; found: number; imported: number; unchanged: number; empty: number; failed: number; notInstalled: boolean; warnings: number; message?: string }
export interface SyncSummary { sources: SyncSourceSummary[]; relinked: number; adopted: number; cleaned: number }
export interface SyncOptions { repoRoot: string; storage: IngestStorage; sources?: readonly SourceName[]; force?: boolean; includeSubagents?: boolean; log?: (line: string) => void; homeDir?: string; env?: NodeJS.ProcessEnv; paths?: Partial<Record<SourceName, string>>; adopt?: string }

export class SyncBusyError extends Error {
  constructor() { super('Another sync is already running.'); }
}

const LOCK_LIMIT_MS = 2 * 60 * 60 * 1000;

function isRunning(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return error instanceof Error && 'code' in error && error.code === 'EPERM'; }
}

/** Every connected tool can start a sync, and overlapping runs would lose each other's progress. */
async function lockStore(storage: IngestStorage): Promise<() => Promise<void>> {
  await storage.ensureDirs();
  const file = path.join(storage.dataDir, 'ingested', 'sync.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, String(process.pid), { encoding: 'utf8', flag: 'wx' });
      return () => unlink(file).catch(() => undefined);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    }
    const [owner, age] = await Promise.all([
      readFile(file, 'utf8').then(Number, () => 0),
      stat(file).then((info) => Date.now() - info.mtimeMs, () => Infinity),
    ]);
    // An empty file may belong to a process that has only just created it.
    if (age < LOCK_LIMIT_MS && (owner > 0 ? isRunning(owner) : age < 5000)) break;
    await unlink(file).catch(() => undefined);
  }
  throw new SyncBusyError();
}

export async function runSync(opts: SyncOptions): Promise<SyncSummary> {
  const release = await lockStore(opts.storage);
  try { return await syncStore(opts); } finally { await release(); }
}

function rescrub(trace: SessionTrace, scrubber: Scrubber): SessionTrace {
  return SessionTraceSchema.parse({
    ...trace,
    events: scrubber.scrubArgs({ events: trace.events }).events,
    ingesterExtras: trace.ingesterExtras && scrubber.scrubArgs(trace.ingesterExtras),
    scrubbing: scrubber.manifest(),
  });
}

async function store(storage: IngestStorage, trace: SessionTrace): Promise<void> {
  await storage.writeTrace(trace);
  await storage.writeDigest(computeDigest(trace));
  await storage.writeFacts(computeFacts(trace));
}

/** Tools delete old logs, so sessions that can't be imported again are cleaned where they are. */
async function cleanStored(storage: IngestStorage, scrubber: Scrubber, log?: (line: string) => void): Promise<{ cleaned: number; failed: number }> {
  let cleaned = 0;
  let failed = 0;
  for (const id of await storage.listSessionIds()) {
    try {
      const trace = await storage.loadTrace(id);
      if (!trace) continue;
      const version = trace.scrubbing.passes.find((pass) => pass.reason === 'secret')?.version;
      if (Number(version) >= Number(SCRUBBER_VERSIONS.secret)) continue;
      await store(storage, rescrub(trace, scrubber));
      cleaned++;
    } catch (error) { failed++; log?.(`${id}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  failed += await new HandoffStore(storage.dataDir).rescrub();
  return { cleaned, failed };
}

async function syncStore(opts: SyncOptions): Promise<SyncSummary> {
  const file = path.join(opts.storage.dataDir, 'ingested', 'sync-state.json');
  let state: State = {};
  let identity: Record<string, { cwd: string; source: 'cwd' | 'git-history' }> = {};
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const entries = Object.entries(raw);
      state = stateSchema.parse(Object.fromEntries(entries.filter(([key]) => key !== '$identity')));
      const parsed = z.record(z.string(), z.object({ cwd: z.string(), source: z.enum(['cwd', 'git-history']) })).safeParse(Object.fromEntries(entries).$identity);
      if (parsed.success) identity = parsed.data;
    }
  } catch { /* Missing or invalid state starts a fresh sync. */ }
  const save = async () => {
    await opts.storage.ensureDirs();
    const temp = `${file}.${randomUUID()}.tmp`;
    try { await writeFile(temp, JSON.stringify({ ...state, $identity: identity }), { encoding: 'utf8', flag: 'wx' }); await rename(temp, file); }
    finally { await unlink(temp).catch(e => { if (!(e instanceof Error && 'code' in e && e.code === 'ENOENT')) throw e; }); }
  };
  const registry = createSources(opts.repoRoot, { homeDir: opts.homeDir, env: opts.env });
  const summaries: SyncSourceSummary[] = [];
  let processed = 0;
  for (const source of opts.sources ?? SOURCE_NAMES.filter(name => name !== 'chatgpt')) {
    const definition = registry[source];
    const sourcePath = opts.paths?.[source] ?? definition.defaultPath ?? '';
    const summary: SyncSourceSummary = { source, sourcePath, found: 0, imported: 0, unchanged: 0, empty: 0, failed: 0, notInstalled: false, warnings: 0 };
    summaries.push(summary);
    if (!sourcePath) { summary.failed++; summary.message = 'A path is required'; continue; }
    try {
      await stat(sourcePath);
      const targets = await definition.list(sourcePath, { includeSubagents: opts.includeSubagents, allProjects: source === 'claude-code' });
      summary.found = targets.length;
      for (const target of targets) {
        const key = target.key;
        try {
          const info = target.filePath ? await stat(target.filePath) : undefined;
          const fingerprint = info && { size: info.size, mtimeMs: info.mtimeMs, scrubber: SCRUBBER_VERSIONS.secret, format: IMPORT_FORMAT };
          const previous = state[key];
          if (!opts.force && fingerprint && previous && previous.size === fingerprint.size && previous.mtimeMs === fingerprint.mtimeMs && Number(previous.scrubber) >= Number(fingerprint.scrubber) && previous.format === fingerprint.format) { summary.unchanged++; continue; }
          const result = await target.ingest();
          if (result) {
            await store(opts.storage, result.trace);
            const workspace = result.trace.workspace;
            if (workspace.projectIdSource === 'cwd' || workspace.projectIdSource === 'git-history') identity[result.trace.sessionId] = { cwd: workspace.cwdScrubbed, source: workspace.projectIdSource };
            else delete identity[result.trace.sessionId];
            summary.imported++;
            summary.warnings += result.warnings.length;
          } else summary.empty++;
          if (fingerprint && (!result || result.trace.outcome !== 'running')) state[key] = fingerprint;
          else delete state[key];
        } catch (error) { delete state[key]; summary.failed++; opts.log?.(`${source}: ${target.key}: ${error instanceof Error ? error.message : String(error)}`); }
        processed++;
        if (processed % 25 === 0) await save();
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') summary.notInstalled = true;
      else { summary.failed++; summary.message = error instanceof Error ? error.message : String(error); opts.log?.(`${source}: ${summary.message}`); }
    }
  }
  const scrubber = new Scrubber({ homeDir: opts.homeDir });
  let cleaned = 0;
  if (!(Number(state[STORED]?.scrubber) >= Number(SCRUBBER_VERSIONS.secret))) {
    const result = await cleanStored(opts.storage, scrubber, opts.log);
    cleaned = result.cleaned;
    // A partial clean is retried by the next sync.
    if (!result.failed) state[STORED] = { size: 0, mtimeMs: 0, scrubber: SCRUBBER_VERSIONS.secret, format: IMPORT_FORMAT };
  }
  let adopted = 0;
  if (opts.adopt) {
    const old = new IngestStorage(opts.adopt);
    const existing = new Set(await opts.storage.listSessionIds());
    for (const id of await old.listSessionIds()) {
      if (existing.has(id) || await opts.storage.loadTrace(id)) continue;
      const trace = await old.loadTrace(id);
      if (!trace) continue;
      const clean = rescrub(trace, scrubber);
      await store(opts.storage, clean);
      if (clean.workspace.projectIdSource === 'cwd' || clean.workspace.projectIdSource === 'git-history') identity[id] = { cwd: clean.workspace.cwdScrubbed, source: clean.workspace.projectIdSource };
      existing.add(id);
      adopted++;
    }
  }
  let relinked = 0;
  const resolver = new ProjectResolver({ homeDir: opts.homeDir });
  for (const [id, entry] of Object.entries(identity)) {
    const facts = await opts.storage.loadStoredFacts(id);
    if (!facts) continue;
    const home = opts.homeDir ?? os.homedir();
    const cwd = entry.cwd === '~' ? home : /^~[\\/]/.test(entry.cwd) ? path.resolve(home, entry.cwd.slice(2)) : entry.cwd;
    const resolved = resolver.resolve(cwd);
    if (!resolved || resolved.projectId === facts.projectId) continue;
    const trace = await opts.storage.loadTrace(id);
    if (!trace || (trace.workspace.projectIdSource !== 'cwd' && trace.workspace.projectIdSource !== 'git-history')) continue;
    trace.workspace.projectId = resolved.projectId;
    trace.workspace.projectIdSource = resolved.source;
    trace.workspace.projectLabel = resolved.label;
    await store(opts.storage, trace);
    if (resolved.source === 'cwd' || resolved.source === 'git-history') identity[id] = { cwd: entry.cwd, source: resolved.source };
    else delete identity[id];
    relinked++;
  }
  await applyProjectLinks(opts.storage, new ProjectLinkStore(opts.repoRoot, opts.storage.dataDir));
  await save();
  return { sources: summaries, relinked, adopted, cleaned };
}
