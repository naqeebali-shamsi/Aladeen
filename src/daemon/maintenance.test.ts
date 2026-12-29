import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DAEMON_SOURCES, runMaintenance, type SourceResult } from './maintenance.js';
import { SOURCE_NAMES } from '../observability/sources.js';
import type { Lesson } from '../learning/lesson.js';
import { LessonStore } from '../learning/store.js';
import { projectIdForPath } from '../learning/scope.js';
import { IngestStorage } from '../observability/storage.js';
import { computeDigest } from '../observability/digest.js';
import type { SessionTrace } from '../observability/session-trace.js';
import { LEARNED_BLOCK_START, LEARNED_BLOCK_END } from '../learning/actuate.js';

const NOW = new Date('2026-06-23T02:00:00.000Z');

function emptySummary() {
  return {
    sessionsScanned: 0, tracesMissing: 0, candidates: 0, created: 0, reinforced: 0,
    promoted: 0, demoted: 0, retired: 0, resurrected: 0, totalLessons: 0,
    activeLessons: 0, measured: 0, verified: 0,
  };
}

function source(over: Partial<SourceResult> = {}): SourceResult {
  return {
    source: 'claude-code', status: 'skipped', sourcePath: 'x', targets: 0,
    ingested: 0, failed: 0, warnings: 0, ...over,
  };
}

function approvedLesson(id = 'approved'): Lesson {
  return {
    schemaVersion: '1', id, candidateKey: 'error-storm|timeout',
    dims: { errorClass: 'timeout' },
    statement: '`timeout` errors recur multiple times within single sessions. When the same error class '
      + 'repeats, stop and address the cause before continuing — repetition without a strategy '
      + 'change did not resolve it in observed sessions.',
    category: 'environment', scope: { agentClis: ['codex'], universal: false },
    status: 'corroborated',
    evidence: [{ sessionId: 's1', seq: 1 }, { sessionId: 's2', seq: 1 }],
    seenSessionIds: ['s1', 's2'],
    recurrence: { sessionCount: 2, eventCount: 2, firstSeenAt: NOW.toISOString(), lastSeenAt: NOW.toISOString() },
    decay: { layer: 'short', importance: 0.8, retention: 0.9, computedAt: NOW.toISOString() },
    provenance: { createdAt: NOW.toISOString(), source: 'detector:error-storm@1' },
    revisions: [], targetFingerprints: [],
  };
}

function heldLesson(): Lesson {
  return {
    ...approvedLesson('held'),
    provenance: { createdAt: NOW.toISOString(), source: 'manual' },
    statement: 'Inferred preference awaiting independent review.',
  };
}

function maintenanceDeps(lessons: Lesson[], root: string) {
  const projectId = projectIdForPath(root)!;
  for (const lesson of lessons) lesson.scope.projectId ??= projectId;
  return {
    loadReviewContext: async () => ({
      projectId,
      evidence: ['s1', 's2'].map((sessionId) => ({
        sessionId, projectId, agentCli: 'codex', observedAt: NOW.toISOString(),
        candidateKeys: new Set(['error-storm|timeout']), eventSeqs: new Set([1]),
        candidateEvidence: new Map([['error-storm|timeout', new Set([1])]]),
      })),
    }),
    ingestSource: async () => source(),
    runLearn: async () => ({
      summary: { ...emptySummary(), sessionsScanned: 2, totalLessons: lessons.length, activeLessons: lessons.length },
      lessons,
    }),
    now: () => new Date(NOW),
  };
}

describe('runMaintenance', () => {
  it('passes the user store to ingesters even when the repository has a local store', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-store-'));
    try {
      const home = path.join(root, 'user');
      vi.stubEnv('ALADEEN_HOME', home);
      const repo = path.join(root, 'repo');
      await new IngestStorage(repo).ensureDirs();
      let dataDir = '';
      await runMaintenance({ repoRoot: repo, sources: ['codex'], apply: false }, {
        ingestSource: async (_source, opts) => { dataDir = opts.storage.dataDir; return source(); },
        runLearn: async () => ({ summary: emptySummary(), lessons: [] }),
        loadReviewContext: async () => ({ projectId: undefined, evidence: [] }),
      });
      expect(dataDir).toBe(home);
    } finally { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); }
  });
  it('maintains every automatic source but not manual ChatGPT exports', () => {
    expect(DAEMON_SOURCES).toEqual(SOURCE_NAMES.filter(name => name !== 'chatgpt'));
  });
  it('continues across missing sources and writes a daemon log line', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-'));
    try {
      const logFile = path.join(root, '.aladeen', 'daemon', 'daemon.log');
      const result = await runMaintenance({ repoRoot: root, sources: ['claude-code'], apply: false, logFile }, {
        ingestSource: async () => source({ message: 'no sessions found' }),
        runLearn: async () => ({ summary: emptySummary(), lessons: [] }),
        now: () => new Date(NOW),
      });

      expect(result.sources[0]).toMatchObject({ status: 'skipped', message: 'no sessions found' });
      expect(result.learn).toBeUndefined();
      const lines = (await readFile(logFile, 'utf-8')).trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]).sources[0].source).toBe('claude-code');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reviews and holds unsupported lessons during default daemon application', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-review-'));
    try {
      const ownerFile = path.join(root, 'AGENTS.md');
      const ownerRules = '# Owner rules\n\nPreserve the existing production deployment.\n';
      await writeFile(ownerFile, ownerRules, 'utf-8');
      const result = await runMaintenance({ repoRoot: root, sources: [] }, maintenanceDeps([heldLesson()], root));

      expect(result.review).toEqual([expect.objectContaining({ lessonId: 'held', verdict: 'hold' })]);
      expect(result.applied).toMatchObject({ written: false, lessonCount: 0 });
      expect(await readFile(ownerFile, 'utf-8')).toBe(ownerRules);
      const audit = JSON.parse(await readFile(path.join(root, '.aladeen', 'lessons', 'review.json'), 'utf-8'));
      expect(audit).toEqual(result.review);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('writes only approved lessons while returning decisions for every candidate', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-mixed-'));
    try {
      const ownerFile = path.join(root, 'AGENTS.md');
      const ownerRules = '# Owner rules\n\nNever change payment settings automatically.\n';
      await writeFile(ownerFile, ownerRules, 'utf-8');
      const approved = approvedLesson();
      const held = heldLesson();
      const result = await runMaintenance({ repoRoot: root, sources: [] }, maintenanceDeps([approved, held], root));

      expect(result.review).toEqual([
        expect.objectContaining({ lessonId: 'approved', verdict: 'approve', reviewedAt: NOW.toISOString() }),
        expect.objectContaining({ lessonId: 'held', verdict: 'hold' }),
      ]);
      expect(result.applied).toMatchObject({ written: true, lessonCount: 1 });
      const content = await readFile(ownerFile, 'utf-8');
      expect(content.startsWith(ownerRules)).toBe(true);
      expect(content).toContain(approved.statement);
      expect(content).not.toContain(held.statement);
      expect(approved.status).toBe('actuated');
      expect(held.status).toBe('corroborated');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('withdraws previously managed rules when every candidate is held, preserving owner text', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-withdraw-'));
    try {
      const ownerFile = path.join(root, 'AGENTS.md');
      const before = '# Owner rules\nPreserve this exact instruction.\n';
      const after = '\nMore owner rules.\n';
      await writeFile(ownerFile, `${before}${LEARNED_BLOCK_START}\nOld learned rule.\n${LEARNED_BLOCK_END}${after}`, 'utf-8');
      const held = heldLesson();
      held.status = 'actuated';
      held.actuation = { target: 'agents-md', filePath: ownerFile, appliedAt: '2026-06-20T02:00:00.000Z' };
      held.measurement = {
        computedAt: NOW.toISOString(), appliedAt: held.actuation.appliedAt,
        preSessions: 10, preExhibiting: 2, preRate: 0.2,
        postSessions: 10, postExhibiting: 8, postRate: 0.8,
        relativeReduction: -3, excludedNoTimestamp: 0, verdict: 'regressed',
      };
      const originalMeasurement = { ...held.measurement };
      const store = new LessonStore(root);
      await store.write(held);
      const result = await runMaintenance({ repoRoot: root, sources: [] }, maintenanceDeps([held], root));

      expect(result.applied).toMatchObject({ written: true, lessonCount: 0 });
      expect(await readFile(ownerFile, 'utf-8')).toBe(before + after);
      expect(result.review[0]).toMatchObject({ lessonId: 'held', verdict: 'hold' });
      const [persisted] = await store.list();
      expect(persisted.id).toBe('held');
      expect(persisted.status).toBe('corroborated');
      expect(persisted.actuation).toBeUndefined();
      expect(persisted.measurement).toEqual(originalMeasurement);
      expect(persisted.revisions).toContainEqual({ at: NOW.toISOString(), change: 'withdrawn:agents-md' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('withdraws stored held guidance even when no ingested sessions remain', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-zero-sessions-'));
    try {
      const ownerFile = path.join(root, 'AGENTS.md');
      const before = '# Owner rules\nKeep this exact owner instruction.\n';
      const after = '\nOwner footer.\n';
      await writeFile(ownerFile, `${before}${LEARNED_BLOCK_START}\nUnsupported stored rule.\n${LEARNED_BLOCK_END}${after}`, 'utf-8');
      const held = heldLesson();
      held.status = 'actuated';
      held.actuation = { target: 'agents-md', filePath: ownerFile, appliedAt: '2026-06-20T02:00:00.000Z' };
      const store = new LessonStore(root);
      await store.write(held);
      const result = await runMaintenance({ repoRoot: root, sources: [] }, {
        ...maintenanceDeps([], root),
        runLearn: async () => ({ summary: emptySummary(), lessons: await store.list() }),
      });

      expect(result.learn).toBeUndefined();
      expect(result.review).toEqual([expect.objectContaining({ lessonId: 'held', verdict: 'hold' })]);
      expect(result.applied).toMatchObject({ written: true, lessonCount: 0 });
      expect(await readFile(ownerFile, 'utf-8')).toBe(before + after);
      const [persisted] = await store.list();
      expect(persisted.status).toBe('corroborated');
      expect(persisted.actuation).toBeUndefined();
      expect(persisted.revisions).toContainEqual({ at: NOW.toISOString(), change: 'withdrawn:agents-md' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('records review decisions with application disabled and leaves the owner file byte-for-byte intact', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-noapply-'));
    try {
      const ownerFile = path.join(root, 'AGENTS.md');
      const original = Buffer.from(`# Owner rules\r\n${LEARNED_BLOCK_START}\r\nOld rule.\r\n${LEARNED_BLOCK_END}\r\n`, 'utf-8');
      await writeFile(ownerFile, original);
      const result = await runMaintenance({ repoRoot: root, sources: [], apply: false }, maintenanceDeps([approvedLesson(), heldLesson()], root));

      expect(result.applied).toBeUndefined();
      expect(result.review.map((decision) => decision.verdict)).toEqual(['approve', 'hold']);
      expect(await readFile(ownerFile)).toEqual(original);
      const audit = JSON.parse(await readFile(path.join(root, '.aladeen', 'lessons', 'review.json'), 'utf-8'));
      expect(audit).toEqual(result.review);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});





describe('daemon resolves scoped evidence from stored traces', () => {
  it.each(['local', 'foreign', 'unknown', 'missing'] as const)('publishes only verified local source support: %s', async (kind) => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-maint-evidence-'));
    const resolvedRoot = path.resolve(root);
    expect(resolvedRoot.startsWith(path.resolve(tmpdir()) + path.sep)).toBe(true);
    try {
      vi.stubEnv('ALADEEN_HOME', path.join(root, '.aladeen'));
      const ownerFile = path.join(root, 'AGENTS.md');
      const ownerRules = '# Owner rules\nKeep this exact instruction.\n';
      await writeFile(ownerFile, ownerRules, 'utf-8');
      const storage = new IngestStorage(root);
      for (const sessionId of ['s1', 's2']) {
        const trace: SessionTrace = {
          schemaVersion: '1', sessionId, agentCli: { name: 'codex' },
          workspace: { cwdScrubbed: kind === 'foreign' ? path.join(root, 'other-project') : kind === 'unknown' ? '(unknown)' : root },
          outcome: 'errored', startedAt: NOW.toISOString(), endedAt: NOW.toISOString(),
          scrubbing: { passes: [] },
          events: [0, 1, 2].map((seq) => ({
            kind: 'error', seq, source: { kind: 'codex-transcript', file: 'synthetic.jsonl' },
            errorClass: 'timeout', message: 'timeout', fatal: false,
          })),
        };
        await storage.writeDigest(computeDigest(trace));
        if (kind !== 'missing') await storage.writeTrace(trace);
      }
      const lesson = approvedLesson();
      const result = await runMaintenance({ repoRoot: root, sources: [] }, {
        ...maintenanceDeps([lesson], root), loadReviewContext: undefined,
      });
      if (kind === 'local') {
        expect(result.review[0]).toMatchObject({ verdict: 'approve', resolvedEvidenceSessions: 2 });
        expect(result.applied).toMatchObject({ written: true, lessonCount: 1 });
        expect(await readFile(ownerFile, 'utf-8')).toContain(lesson.statement);
      } else {
        expect(result.review[0]).toMatchObject({ verdict: 'hold', resolvedEvidenceSessions: 0 });
        expect(result.applied).toMatchObject({ written: false, lessonCount: 0 });
        expect(await readFile(ownerFile, 'utf-8')).toBe(ownerRules);
      }
    } finally {
      vi.unstubAllEnvs();
      await rm(resolvedRoot, { recursive: true, force: true });
    }
  });
});
