import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  isWithinWindow,
  shouldRunNow,
  runDaemonOnce,
  readDaemonState,
} from './scheduler.js';
import type { SourceResult } from './maintenance.js';

const late = new Date(2026, 5, 23, 2, 30);
const day = new Date(2026, 5, 23, 14, 0);

function source(): SourceResult {
  return { source: 'codex', status: 'skipped', sourcePath: 'x', targets: 0, ingested: 0, failed: 0, warnings: 0 };
}

describe('daemon idle scheduler', () => {
  it('handles normal and midnight-crossing windows', () => {
    expect(isWithinWindow(late, '01:00-05:00')).toBe(true);
    expect(isWithinWindow(day, '01:00-05:00')).toBe(false);
    expect(isWithinWindow(new Date(2026, 5, 23, 23, 30), '22:00-03:00')).toBe(true);
    expect(isWithinWindow(new Date(2026, 5, 24, 2, 30), '22:00-03:00')).toBe(true);
  });

  it('requires late window, idle time, and interval', () => {
    expect(shouldRunNow({ now: day, window: '01:00-05:00', minIdleMinutes: 20, minIntervalHours: 20, idleSeconds: 9999 }).reason)
      .toBe('outside-window');
    expect(shouldRunNow({ now: late, window: '01:00-05:00', minIdleMinutes: 20, minIntervalHours: 20, idleSeconds: 60 }).reason)
      .toBe('not-idle');
    expect(shouldRunNow({ now: late, window: '01:00-05:00', minIdleMinutes: 20, minIntervalHours: 20, idleSeconds: null }).reason)
      .toBe('idle-unknown');
    expect(shouldRunNow({ now: late, window: '01:00-05:00', minIdleMinutes: 20, minIntervalHours: 20, idleSeconds: 2000 }).ok)
      .toBe(true);
  });

  it('runs maintenance once and persists last result when ready', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'aladeen-daemon-'));
    try {
      const out = await runDaemonOnce({
        repoRoot: root,
        sources: ['codex'],
        window: '01:00-05:00',
        minIdleMinutes: 20,
        minIntervalHours: 20,
        stateFile: path.join(root, 'state.json'),
        idleSeconds: async () => 3600,
        apply: false,
        now: () => late,
      }, {
        ingestSource: async () => source(),
        runLearn: async () => ({
          summary: {
            sessionsScanned: 0, tracesMissing: 0, candidates: 0, created: 0, reinforced: 0,
            promoted: 0, demoted: 0, retired: 0, resurrected: 0, totalLessons: 0,
            activeLessons: 0, measured: 0, verified: 0,
          },
          lessons: [],
        }),
      });
      expect(out.ran).toBe(true);
      const state = await readDaemonState(path.join(root, 'state.json'));
      expect(state.lastRunAt).toBe(late.toISOString());
      expect(state.lastResult?.sources[0].source).toBe('codex');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
