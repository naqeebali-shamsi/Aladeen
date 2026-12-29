import { describe, expect, it } from 'vitest';
import { makeFacts, PROJECT_A, PROJECT_B } from './__fixtures__/facts.js';
import { compareSetups } from './routing.js';
import type { SessionFacts, TaskType } from './types.js';

function sessions(app: string, projectId: string, total: number, hits: number, taskType: TaskType = 'feature'): SessionFacts[] {
  return Array.from({ length: total }, (_, i) => makeFacts({ sessionId: `${app}-${projectId}-${taskType}-${i}`, app, provider: undefined, model: undefined, projectId, taskType, trouble: i < hits }));
}

describe('compareSetups', () => {
  it('uses shared-project strata rather than misleading pooled rates', () => {
    const facts = [
      ...sessions('a', PROJECT_A, 10, 1), ...sessions('b', PROJECT_A, 90, 18),
      ...sessions('a', PROJECT_B, 90, 72), ...sessions('b', PROJECT_B, 10, 9),
    ];
    const result = compareSetups(facts);
    expect(result.advice).toHaveLength(1);
    expect(result.advice[0].better).toBe('a');
    expect(result.advice[0].strata).toBe(2);
    expect(result.advice[0].check.a).toEqual({ hits: 73, total: 100 });
    expect(result.advice[0].check.b).toEqual({ hits: 27, total: 100 });
    expect(result.markdown).toContain('not what causes it');
  });

  it('compares length within projects while counting shared projects once', () => {
    const facts = [
      ...sessions('a', PROJECT_A, 90, 9).map(f => ({ ...f, toolResults: 5 })),
      ...sessions('b', PROJECT_A, 10, 2).map(f => ({ ...f, toolResults: 5 })),
      ...sessions('a', PROJECT_A, 10, 8).map(f => ({ ...f, toolResults: 250 })),
      ...sessions('b', PROJECT_A, 90, 81).map(f => ({ ...f, toolResults: 250 })),
    ];
    const item = compareSetups(facts).advice[0];
    expect(item.better).toBe('a');
    expect(item.strata).toBe(1);
    expect(item.check.a.hits).toBeLessThan(item.check.b.hits);
    expect(item.check.status).not.toBe('supported');
  });

  it('excludes unshared projects and non-human or unjudgeable sessions', () => {
    expect(compareSetups([...sessions('a', PROJECT_A, 10, 1), ...sessions('b', PROJECT_B, 10, 1)]).advice).toEqual([]);
    const facts = [...sessions('a', PROJECT_A, 10, 1), ...sessions('b', PROJECT_A, 10, 2), ...sessions('a', PROJECT_B, 20, 10), makeFacts({ app: 'b', initiator: 'subagent' }), makeFacts({ app: 'b', judgeable: false })];
    const item = compareSetups(facts).advice[0];
    expect(item.check.a.total).toBe(10);
    expect(item.check.b.total).toBe(10);
  });

  it('corrects comparisons across task types and orders independently of input order', () => {
    const tasks: TaskType[] = ['feature', 'bugfix', 'test', 'review', 'docs'];
    const facts = tasks.flatMap((task, i) => [...sessions('a', PROJECT_A, 30, i === 0 ? 5 : 10, task), ...sessions('b', PROJECT_A, 30, i === 0 ? 14 : 10, task)]);
    const result = compareSetups(facts);
    expect(result.advice).toHaveLength(5);
    expect(result.advice.every(a => a.check.status !== 'supported')).toBe(true);
    expect(result.advice.find(a => a.taskType === 'feature')!.check.pValue).toBeGreaterThan(0.05);
    expect(compareSetups([...facts].reverse())).toEqual(result);
  });

  it('normalizes model families and compares apps and models with a shared counterpart', () => {
    const make = (app: string, model: string) => makeFacts({ app, model, provider: 'p' });
    const result = compareSetups([make('a', 'm-20250101:high'), make('b', 'm-20250202:low'), make('a', 'n-1.2')]);
    expect(result.advice.some(a => a.better.includes('(app, model p / m)'))).toBe(true);
    expect(result.advice.some(a => a.better.includes('(model, app a)'))).toBe(true);
    expect(result.advice.some(a => a.better.includes('20250101'))).toBe(false);
  });
});
