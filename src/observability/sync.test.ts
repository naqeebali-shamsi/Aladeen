import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSync, SyncBusyError } from './sync.js';
import { IngestStorage } from './storage.js';
import { ProjectLinkStore } from './project-links.js';
import { createSources } from './sources.js';
import { computeDigest } from './digest.js';
import { computeFacts } from '../intel/facts.js';
import { HandoffStore } from '../intel/handoff.js';
import { ProjectResolver } from './project-identity.js';

const old = new Date('2020-01-01T00:00:00Z');
async function session(file: string, text: string) {
  await writeFile(file, JSON.stringify({ sessionId: 'one', messages: [{ id: 'user', type: 'user', content: text }] }));
  await utimes(file, old, old);
}

describe('runSync', () => {
  it('refuses to overlap a running sync, but recovers from one that died', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-'));
    try {
      const storage = new IngestStorage(root);
      const opts = { repoRoot: root, storage, homeDir: root, env: {}, sources: ['gemini'] as const };
      await storage.ensureDirs();
      const lock = path.join(root, '.aladeen', 'ingested', 'sync.lock');
      await writeFile(lock, String(process.pid));
      await expect(runSync(opts)).rejects.toBeInstanceOf(SyncBusyError);
      expect(await readFile(lock, 'utf8')).toBe(String(process.pid));
      await writeFile(lock, '2147483646');
      await runSync(opts);
      await expect(readFile(lock, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      const both = await Promise.allSettled([runSync(opts), runSync(opts)]);
      expect(both.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('skips unchanged files, reimports changes and old scrubber versions, and honors force', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-'));
    try {
      const chats = path.join(root, 'gemini', 'tmp', 'p', 'chats');
      await mkdir(chats, { recursive: true });
      const file = path.join(chats, 'session-one.json');
      await session(file, 'hello');
      const opts = { repoRoot: root, storage: new IngestStorage(root), homeDir: root, env: {}, sources: ['gemini'] as const, paths: { gemini: path.join(root, 'gemini') } };
      expect((await runSync(opts)).sources[0]).toMatchObject({ found: 1, imported: 1 });
      expect((await runSync(opts)).sources[0]).toMatchObject({ unchanged: 1, imported: 0 });
      await session(file, 'a longer request');
      expect((await runSync(opts)).sources[0].imported).toBe(1);
      expect((await runSync({ ...opts, force: true })).sources[0].imported).toBe(1);
      const stateFile = path.join(root, '.aladeen', 'ingested', 'sync-state.json');
      const state: Record<string, { scrubber: string }> = JSON.parse(await readFile(stateFile, 'utf8'));
      for (const entry of Object.values(state)) entry.scrubber = 'old';
      await writeFile(stateFile, JSON.stringify(state));
      expect((await runSync(opts)).sources[0].imported).toBe(1);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('records empty sessions but retries running sessions', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-'));
    try {
      const chats = path.join(root, 'gemini', 'tmp', 'p', 'chats');
      await mkdir(chats, { recursive: true });
      await writeFile(path.join(chats, 'session-empty.json'), JSON.stringify({ sessionId: 'empty', messages: [] }));
      await writeFile(path.join(chats, 'session-running.json'), JSON.stringify({ sessionId: 'running', messages: [{ type: 'user', content: 'hello' }] }));
      const opts = { repoRoot: root, storage: new IngestStorage(root), homeDir: root, env: {}, sources: ['gemini'] as const, paths: { gemini: path.join(root, 'gemini') } };
      expect((await runSync(opts)).sources[0]).toMatchObject({ imported: 1, empty: 1 });
      expect((await runSync(opts)).sources[0]).toMatchObject({ imported: 1, unchanged: 1 });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('applies confirmed links to stored ChatGPT traces', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-'));
    try {
      const file = path.join(root, 'conversations.json');
      await writeFile(file, JSON.stringify([{ id: 'conversation', mapping: {} }]));
      const storage = new IngestStorage(root);
      const targets = await createSources(root, { homeDir: root, env: {} }).chatgpt.list(file);
      const result = await targets[0].ingest();
      if (!result) throw new Error('Expected conversation');
      await storage.writeTrace(result.trace);
      const identity = { projectId: `project:${'a'.repeat(64)}`, source: 'user-confirmed' as const, label: 'Example' };
      await new ProjectLinkStore(root).confirm(result.trace.sessionId, identity);
      await runSync({ repoRoot: root, storage, homeDir: root, env: {}, sources: [] });
      expect((await storage.loadTrace(result.trace.sessionId))?.workspace).toMatchObject({
        projectId: identity.projectId, projectIdSource: identity.source, projectLabel: identity.label,
      });
      expect(await storage.loadStoredFacts(result.trace.sessionId)).toMatchObject({ projectId: identity.projectId });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('relinks unchanged stored identities after a remote appears', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-relink-'));
    try {
      const project = path.join(root, 'project');
      await mkdir(project);
      const identity = new ProjectResolver({ homeDir: root }).resolve(project)!;
      const file = path.join(root, 'conversations.json');
      await writeFile(file, JSON.stringify([{ id: 'conversation', mapping: {} }]));
      const target = (await createSources(root, { homeDir: root }).chatgpt.list(file))[0];
      const result = await target.ingest();
      if (!result) throw new Error('Expected conversation');
      result.trace.workspace = { cwdScrubbed: '~/project', projectId: identity.projectId, projectIdSource: 'cwd', projectLabel: identity.label };
      const storage = new IngestStorage(root);
      await storage.writeTrace(result.trace);
      await storage.writeDigest(computeDigest(result.trace));
      await storage.writeFacts(computeFacts(result.trace));
      await writeFile(path.join(storage.dataDir, 'ingested', 'sync-state.json'), JSON.stringify({ $identity: { [result.trace.sessionId]: { cwd: '~/project', source: 'cwd' } } }));
      await mkdir(path.join(project, '.git'));
      await writeFile(path.join(project, '.git', 'config'), '[remote "origin"]\nurl = https://example.com/team/project.git\n');
      const summary = await runSync({ repoRoot: root, storage, sources: [], homeDir: root });
      expect(summary.relinked).toBe(1);
      expect((await storage.loadTrace(result.trace.sessionId))?.workspace.projectIdSource).toBe('git-remote');
      expect((await storage.loadStoredFacts(result.trace.sessionId))?.projectId).toBe((await storage.loadTrace(result.trace.sessionId))?.workspace.projectId);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('adopts only missing sessions and scrubs old event and extra strings', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-adopt-'));
    try {
      const file = path.join(root, 'conversations.json');
      await writeFile(file, JSON.stringify([{ id: 'conversation', mapping: {} }]));
      const target = (await createSources(root, { homeDir: root }).chatgpt.list(file))[0];
      const result = await target.ingest();
      if (!result) throw new Error('Expected conversation');
      const token = 'ghp_' + 'A'.repeat(30);
      result.trace.ingesterExtras = { nested: { token } };
      result.trace.events.push({ kind: 'user_message', seq: 0, text: token, source: { kind: 'chatgpt-export', file: 'synthetic.json' } });
      const old = new IngestStorage(path.join(root, 'old'));
      const storage = new IngestStorage(path.join(root, 'new'));
      await old.writeTrace(result.trace);
      await old.writeDigest(computeDigest(result.trace));
      const opts = { repoRoot: root, storage, sources: [] as const, homeDir: root, adopt: path.join(root, 'old') };
      expect((await runSync(opts)).adopted).toBe(1);
      expect(JSON.stringify(await storage.loadTrace(result.trace.sessionId))).not.toContain(token);
      expect(await storage.loadStoredFacts(result.trace.sessionId)).not.toBeNull();
      expect((await runSync(opts)).adopted).toBe(0);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('cleans stored sessions and handoffs whose original logs are gone, once', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-clean-'));
    try {
      const file = path.join(root, 'conversations.json');
      await writeFile(file, JSON.stringify([{ id: 'conversation', mapping: {} }]));
      const result = await (await createSources(root, { homeDir: root }).chatgpt.list(file))[0].ingest();
      if (!result) throw new Error('Expected conversation');
      const token = 'sb_' + 'secret_' + 'A'.repeat(22) + '_' + 'B'.repeat(8);
      const { trace } = result;
      trace.events.push({ kind: 'user_message', seq: 0, text: `use ${token} here`, source: { kind: 'chatgpt-export', file: 'synthetic.json' } });
      trace.scrubbing = { passes: [{ reason: 'secret', version: '5' }] };
      const storage = new IngestStorage(root);
      await storage.writeTrace(trace);
      await storage.writeDigest(computeDigest(trace));
      await storage.writeFacts(computeFacts(trace));
      const handoffs = new HandoffStore(storage.dataDir);
      const identity = { projectId: 'synthetic', label: 'synthetic', source: 'cwd' as const };
      const saved = await handoffs.save(identity, { app: 'codex', goal: 'GOAL', decisions: [], filesChanged: [], failedAttempts: [], openQuestions: [], nextStep: 'next' }, old);
      const [folder] = await readdir(path.join(storage.dataDir, 'handoffs'));
      const [name] = await readdir(path.join(storage.dataDir, 'handoffs', folder));
      await writeFile(path.join(storage.dataDir, 'handoffs', folder, name), JSON.stringify({ ...saved, goal: token }));

      await writeFile(path.join(storage.dataDir, 'handoffs', folder, 'damaged.json'), '{');

      const opts = { repoRoot: root, storage, sources: [] as const, homeDir: root };
      expect((await runSync(opts)).cleaned).toBe(1);
      const stored = JSON.stringify([await storage.loadTrace(trace.sessionId), await storage.loadStoredFacts(trace.sessionId)]);
      expect(stored).not.toContain(token);
      expect(stored).toContain('use [REDACTED:secret] here');
      expect(await handoffs.list('synthetic')).toEqual([{ ...saved, goal: '[REDACTED:secret]' }]);
      expect((await runSync(opts)).cleaned).toBe(0);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('leaves sessions alone when a newer Aladeen already cleaned them', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-newer-'));
    try {
      const chats = path.join(root, 'gemini', 'tmp', 'p', 'chats');
      await mkdir(chats, { recursive: true });
      await session(path.join(chats, 'session-one.json'), 'hello');
      const opts = { repoRoot: root, storage: new IngestStorage(root), homeDir: root, env: {}, sources: ['gemini'] as const, paths: { gemini: path.join(root, 'gemini') } };
      await runSync(opts);
      const stateFile = path.join(root, '.aladeen', 'ingested', 'sync-state.json');
      const state: Record<string, { scrubber: string }> = JSON.parse(await readFile(stateFile, 'utf8'));
      for (const entry of Object.values(state)) if ('scrubber' in entry) entry.scrubber = '999';
      await writeFile(stateFile, JSON.stringify(state));
      expect((await runSync(opts)).sources[0]).toMatchObject({ unchanged: 1, imported: 0 });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('continues past corrupt files and reports missing installations', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sync-'));
    try {
      const chats = path.join(root, 'gemini', 'tmp', 'p', 'chats');
      await mkdir(chats, { recursive: true });
      await session(path.join(chats, 'session-good.json'), 'hello');
      await writeFile(path.join(chats, 'session-bad.json'), '{');
      const summary = await runSync({ repoRoot: root, storage: new IngestStorage(root), homeDir: root, env: {}, sources: ['gemini', 'codex'], paths: { gemini: path.join(root, 'gemini') } });
      expect(summary.sources[0]).toMatchObject({ found: 2, imported: 1, failed: 1 });
      expect(summary.sources[1]).toMatchObject({ notInstalled: true, failed: 0 });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
