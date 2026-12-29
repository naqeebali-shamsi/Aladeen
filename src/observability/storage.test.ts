import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LessonStore } from '../learning/store.js';
import type { Lesson } from '../learning/lesson.js';
import { ProjectResolver } from './project-identity.js';
import { computeDigest } from './digest.js';
import { computeFacts } from '../intel/facts.js';
import { IngestStorage, openStorage, userStorage } from './storage.js';
import type { SessionTrace } from './session-trace.js';

function trace(sessionId: string): SessionTrace {
  return { schemaVersion: '1', sessionId, agentCli: { name: 'chatgpt' }, workspace: { cwdScrubbed: '/example' }, outcome: 'completed', events: [], scrubbing: { passes: [] } };
}

describe('ingested storage safety', () => {
  it('prefers user digests and rejects linked local stores', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'storage-choice-'));
    try {
      const home = path.join(root, 'user');
      vi.stubEnv('ALADEEN_HOME', home);
      const repo = path.join(root, 'repo');
      await mkdir(path.join(repo, '.aladeen', 'ingested'), { recursive: true });
      expect(openStorage(repo).dataDir).toBe(path.join(repo, '.aladeen'));
      await userStorage().writeDigest(computeDigest(trace('user:one')));
      expect(openStorage(repo).dataDir).toBe(home);
      await rm(path.join(home, 'ingested'), { recursive: true });
      await rm(path.join(repo, '.aladeen', 'ingested'), { recursive: true });
      await symlink(home, path.join(repo, '.aladeen', 'ingested'), 'junction');
      expect(openStorage(repo).dataDir).toBe(home);
    } finally { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); }
  });

  it('refuses linked directories and replaces linked output files without following them', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'storage-link-'));
    try {
      const store = new IngestStorage(root);
      const outside = path.join(root, 'outside');
      await mkdir(outside);
      await mkdir(path.join(root, '.aladeen'), { recursive: true });
      await symlink(outside, path.join(root, '.aladeen', 'ingested'), 'junction');
      await expect(store.writeTrace(trace('a'))).rejects.toThrow(/symbolic link/i);
      await rm(path.join(root, '.aladeen', 'ingested'));
      await store.ensureDirs();
      const victim = path.join(outside, 'victim');
      await writeFile(victim, 'untouched');
      const output = path.join(root, '.aladeen', 'ingested', 'sessions', 'a.trace.json');
      await symlink(victim, output, 'file');
      await store.writeTrace(trace('a'));
      expect(await readFile(victim, 'utf8')).toBe('untouched');
      expect((await store.loadTrace('a'))?.sessionId).toBe('a');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('filters CLI lessons by the requested project unless all projects are requested', { timeout: 30000 }, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'lessons-project-'));
    try {
      const projectId = new ProjectResolver().resolve(root)!.projectId;
      const now = '2026-01-01T00:00:00.000Z';
      const lesson: Lesson = {
        schemaVersion: '1', id: 'local', candidateKey: 'test', dims: {}, statement: 'Local lesson',
        category: 'process', scope: { agentClis: [], universal: false, projectId },
        status: 'corroborated', evidence: [], seenSessionIds: [],
        recurrence: { sessionCount: 1, eventCount: 1, firstSeenAt: now, lastSeenAt: now },
        decay: { layer: 'short', importance: 0.8, retention: 0.9, computedAt: now },
        provenance: { createdAt: now, source: 'manual' }, revisions: [], targetFingerprints: [],
      };
      const store = new LessonStore(root);
      await store.write(lesson);
      await store.write({ ...lesson, id: 'other', statement: 'Other lesson', scope: { ...lesson.scope, projectId: `project:${'b'.repeat(64)}` } });
      const run = promisify(execFile);
      const args = [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/cli.tsx'), 'lessons', '--repo-root', root];
      const filtered = await run(process.execPath, args);
      expect(filtered.stdout).toContain('Local lesson');
      expect(filtered.stdout).not.toContain('Other lesson');
      expect(filtered.stderr).toContain('1 other-project lesson');
      const all = await run(process.execPath, [...args, '--all-projects']);
      expect(all.stdout).toContain('Other lesson');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('keeps colliding sanitized ids separate and checks legacy trace identity', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'storage-ids-'));
    try {
      const store = new IngestStorage(root);
      const first = trace('chatgpt:a/b');
      const second = trace('chatgpt:a?b');
      for (const item of [first, second]) {
        await store.writeTrace(item); await store.writeDigest(computeDigest(item)); await store.writeFacts(computeFacts(item));
      }
      expect(await store.listSessionIds()).toEqual([first.sessionId, second.sessionId]);
      expect((await store.loadTrace(first.sessionId))?.sessionId).toBe(first.sessionId);
      expect((await store.loadStoredFacts(second.sessionId))?.sessionId).toBe(second.sessionId);
      await writeFile(path.join(root, '.aladeen', 'ingested', 'sessions', 'chatgpt_c_d.trace.json'), JSON.stringify(trace('chatgpt:c?d')));
      expect(await store.loadTrace('chatgpt:c/d')).toBeNull();
      expect((await store.loadTrace('chatgpt:c?d'))?.sessionId).toBe('chatgpt:c?d');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
