import { describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { mineProcesses } from './process-mining.js';

describe('mineProcesses', () => {
  it('reduces adjacent cycles and repeated phases before grouping paths', () => {
    const report = mineProcesses([
      makeFacts({ sessionId: 'a', activity: ['read', 'edit', 'test', 'edit', 'test', 'edit', 'test', 'other'] }),
      makeFacts({ sessionId: 'b', activity: ['read', 'edit', 'edit', 'test'] }),
    ]);
    expect(report.variants).toEqual([{ path: ['read', 'edit', 'test'], sessions: 2, trouble: { hits: 0, total: 2 } }]);
    expect(report.markdown).toContain('Not enough sessions');
  });

  it('groups coarse first appearances and omits empty variants', () => {
    const report = mineProcesses([
      makeFacts({ activity: ['shell', 'web', 'search', 'edit', 'build', 'read', 'test'] }),
      makeFacts({ activity: ['read', 'edit', 'test'] }),
      makeFacts({ activity: ['shell', 'git', 'ask', 'other'] }),
    ]);
    expect(report.variants).toEqual([{ path: ['read', 'edit', 'test'], sessions: 2, trouble: { hits: 0, total: 2 } }]);
    expect(report.markdown).toContain('2/3 sessions');
  });

  it('merges rotations and prints a closed loop', () => {
    const report = mineProcesses([
      makeFacts({ activity: ['read', 'edit', 'read', 'edit'] }),
      makeFacts({ activity: ['edit', 'read', 'edit', 'read'] }),
    ]);
    expect(report.reworkLoops).toEqual([{ loop: ['edit', 'read'], sessions: 2, repeats: 4, trouble: { hits: 0, total: 2 } }]);
    expect(report.markdown).toContain('Loop edit -> read -> edit: 2/2');
    expect(report.markdown).toContain('similar-length sessions');
  });

  it('compares loops within task and length and reports a powered null result', () => {
    const equal = Array.from({ length: 1000 }, (_, i) => makeFacts({
      activity: i < 500 ? ['edit', 'read', 'edit', 'read'] : ['read', 'edit'],
      trouble: i % 500 < 125,
    }));
    expect(mineProcesses(equal).markdown).toContain('No clear difference seen');
    const confounded = Array.from({ length: 80 }, (_, i) => makeFacts({
      toolResults: i < 40 ? 5 : 250,
      activity: i < 40 ? ['edit', 'read', 'edit', 'read'] : ['read', 'edit'],
      trouble: i >= 40,
    }));
    expect(mineProcesses(confounded).markdown).toContain('Not enough evidence yet to tell whether rates differ');
  });

  it('counts transitions per occurrence but outcomes once per session', () => {
    const report = mineProcesses([
      makeFacts({ sessionId: 'a', activity: ['edit', 'test', 'edit', 'test', 'edit', 'test'] }),
      makeFacts({ sessionId: 'b', activity: ['edit', 'test', 'edit', 'test'], trouble: true }),
      makeFacts({ sessionId: 'c', initiator: 'script', activity: ['edit', 'test'], trouble: true }),
    ]);
    expect(report.sessions).toBe(2);
    expect(report.transitions.find(t => t.from === 'edit' && t.to === 'test')).toEqual({ from: 'edit', to: 'test', count: 5, smooth: 1, troubled: 1 });
    expect(report.reworkLoops.find(l => l.loop.join(',') === 'edit,test')).toEqual({ loop: ['edit', 'test'], sessions: 2, repeats: 5, trouble: { hits: 1, total: 2 } });
  });

  it('detects three-phase edit loops and filters unjudgeable or different tasks', () => {
    const report = mineProcesses([
      makeFacts({ activity: ['read', 'edit', 'test', 'read', 'edit', 'test'], trouble: true }),
      makeFacts({ sessionId: 'b', judgeable: false }),
      makeFacts({ sessionId: 'c', taskType: 'docs' }),
      makeFacts({ sessionId: 'd', parentSessionId: 'parent' }),
    ], { taskType: 'feature' });
    expect(report.sessions).toBe(1);
    expect(report.reworkLoops).toContainEqual({ loop: ['edit', 'test', 'read'], sessions: 1, repeats: 2, trouble: { hits: 1, total: 1 } });
    expect(report.markdown).toContain('1/1');
  });
});
