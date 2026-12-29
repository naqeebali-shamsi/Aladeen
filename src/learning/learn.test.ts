import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PROJECT_A, PROJECT_B } from '../intel/__fixtures__/facts.js';
import { computeDigest } from '../observability/digest.js';
import type { SessionTrace } from '../observability/session-trace.js';
import { IngestStorage } from '../observability/storage.js';
import { runLearn } from './learn.js';
import { LessonStore } from './store.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

function loopingTrace(sessionId: string, projectId: string, file: string): SessionTrace {
  return {
    schemaVersion: '1', sessionId, agentCli: { name: 'codex' }, client: { app: 'codex-cli', initiator: 'human' },
    workspace: { cwdScrubbed: '(unknown)', projectId, projectIdSource: 'git-remote' },
    startedAt: '2026-06-01T09:00:00.000Z', endedAt: '2026-06-01T10:00:00.000Z', outcome: 'completed',
    events: Array.from({ length: 12 }, (_, seq) => ({
      kind: 'file_change' as const, seq, action: 'edit' as const, path: file,
      source: { kind: 'codex-transcript' as const, file: 'x.jsonl', line: seq },
    })),
    scrubbing: { passes: [] },
  };
}

describe('runLearn', () => {
  it('never writes another project\'s lessons into this repository', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-learn-'));
    roots.push(root);
    const storage = new IngestStorage(root);
    for (const trace of [loopingTrace('mine', PROJECT_A, 'src/mine.ts'), loopingTrace('theirs', PROJECT_B, 'src/confidential.ts')]) {
      await storage.writeTrace(trace);
      await storage.writeDigest(computeDigest(trace));
    }
    const { lessons, summary } = await runLearn(storage, new LessonStore(root), { projectId: PROJECT_A });
    expect(summary.sessionsScanned).toBe(1);
    expect(JSON.stringify(lessons)).toContain('mine.ts');
    expect(JSON.stringify(lessons)).not.toContain('confidential');
  });
});
