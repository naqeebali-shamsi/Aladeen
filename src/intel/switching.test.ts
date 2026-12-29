import { describe, expect, it } from 'vitest';
import { buildThreads } from './threads.js';
import { analyzeSwitches } from './switching.js';
import { HOUR, T0, makeFacts } from './__fixtures__/facts.js';

describe('analyzeSwitches', () => {
  it('reports an overlapping cross-app switch and prioritizes a limit over trouble', () => {
    const facts = [
      makeFacts({ sessionId: 'a', app: 'claude-desktop', files: ['src/file.ts'], hitLimit: true, trouble: true }),
      makeFacts({ sessionId: 'b', app: 'omp', files: ['src/file.ts'], startedMs: T0 + HOUR / 2 }),
    ];
    const report = analyzeSwitches(buildThreads(facts), facts);
    expect(report.switches).toHaveLength(1);
    expect(report.switches[0]).toMatchObject({ from: 'claude-desktop', to: 'omp', gapHours: 0, reason: 'hit-limit', confidence: 'high', troubleBefore: true, troubleAfter: false });
    expect(report.routes).toEqual([{ from: 'claude-desktop', to: 'omp', count: 1 }]);
    expect(report.helped.a).toEqual({ hits: 1, total: 1 });
    expect(report.helped.b).toEqual({ hits: 0, total: 1 });
    expect(report.markdown.toLowerCase()).toContain('not enough evidence yet');
    expect(report.markdown).toContain('Preference cannot be read from logs');
    expect(report.markdown).toContain('People often switch after a bad session, so some improvement would be expected even if switching did nothing.');
    expect(report.markdown).not.toContain('switching helped');
  });

  it('qualifies even a supported difference without attributing it to switching', () => {
    const facts = Array.from({ length: 30 }, (_, i) => [
      makeFacts({ sessionId: `before-${i}`, app: 'one', trouble: true }),
      makeFacts({ sessionId: `after-${i}`, app: 'two', startedMs: T0 + HOUR }),
    ]).flat();
    const threads = Array.from({ length: 30 }, (_, i) => ({
      id: `thread-${i}`, projectId: 'project', sessionIds: [`before-${i}`, `after-${i}`],
      links: [], apps: ['one', 'two'], startedMs: T0, endedMs: T0 + 2 * HOUR,
    }));
    const report = analyzeSwitches(threads, facts);
    expect(report.helped.status).toBe('supported');
    expect(report.markdown).toContain('People often switch after a bad session, so some improvement would be expected even if switching did nothing.');
    expect(report.markdown).not.toContain('switching helped');
  });

  it('uses the weakest link on the path between consecutive sessions', () => {
    const facts = [
      makeFacts({ sessionId: 'a', app: 'one', ask: 'alpha', files: ['x.ts', 'y.ts'] }),
      makeFacts({ sessionId: 'b', app: 'one', ask: 'beta', files: ['x.ts'], startedMs: T0 + 2 * HOUR }),
      makeFacts({ sessionId: 'c', app: 'two', ask: 'gamma', files: ['y.ts'], startedMs: T0 + 3 * HOUR, judgeable: false }),
    ];
    const report = analyzeSwitches(buildThreads(facts), facts);
    expect(report.switches).toHaveLength(1);
    expect(report.switches[0].confidence).toBe('medium');
    expect(report.switches[0].troubleAfter).toBeNull();
    expect(report.helped.a.total).toBe(0);
  });

  it('labels judgeable trouble as stuck and other switches unknown', () => {
    const facts = [
      makeFacts({ sessionId: 'a', app: 'one', files: ['x.ts'], trouble: true }),
      makeFacts({ sessionId: 'b', app: 'two', files: ['x.ts'], startedMs: T0 + HOUR }),
      makeFacts({ sessionId: 'c', app: 'three', files: ['x.ts'], startedMs: T0 + 2 * HOUR }),
    ];
    const report = analyzeSwitches(buildThreads(facts), facts);
    expect(report.reasons).toEqual({ 'hit-limit': 0, stuck: 1, unknown: 1 });
  });
});
