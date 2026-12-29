import { describe, expect, it } from 'vitest';
import { buildCoachReport } from './coach.js';
import { DAY, T0, makeFacts } from './__fixtures__/facts.js';
import type { PracticeId, SessionFacts } from './types.js';

function sample(practice: PracticeId, without: number, withCount: number): SessionFacts[] {
  return Array.from({ length: without + withCount }, (_, i) => makeFacts({
    sessionId: `session-${i}`,
    practices: { [practice]: i >= without },
    trouble: i < without,
  }));
}

describe('buildCoachReport', () => {
  it('excludes script, subagent, parented and unknown sessions from habits', () => {
    const human = makeFacts({ practices: { 'names-file': true } });
    const excluded = [
      makeFacts({ initiator: 'script', practices: { 'names-file': false }, trouble: true }),
      makeFacts({ initiator: 'subagent', practices: { 'names-file': false }, trouble: true }),
      makeFacts({ initiator: 'human', parentSessionId: 'parent', practices: { 'names-file': false }, trouble: true }),
      makeFacts({ initiator: 'unknown', practices: { 'names-file': false }, trouble: true }),
    ];
    const report = buildCoachReport([human, ...excluded]);
    const habit = report.habits.find((item) => item.practice === 'names-file')!;
    expect(report.excluded).toEqual({ script: 1, subagent: 2, unknown: 1 });
    expect(habit.used).toEqual({ hits: 1, total: 1 });
    expect(habit.check.a).toEqual({ hits: 0, total: 0 });
    expect(habit.check.b).toEqual({ hits: 0, total: 1 });
    expect(report.markdown).toContain('For 1 sessions Aladeen could not tell who started them.');
  });

  it('does not support a difference entirely confounded by app', () => {
    const facts = sample('plan-first', 30, 30).map((fact, i) => ({ ...fact, app: i < 30 ? 'hard-app' : 'easy-app' }));
    const habit = buildCoachReport(facts).habits.find((item) => item.practice === 'plan-first')!;
    expect(habit.check.status).not.toBe('supported');
    expect(habit.check.pValue).toBeNull();
  });

  it('does not list a Simpson reversal as a supported habit', () => {
    const facts = [
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': false }, trouble: i < 18 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': true }, trouble: i < 1 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': false }, trouble: i < 9 })),
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': true }, trouble: i < 72 })),
    ];
    const report = buildCoachReport(facts);
    expect(report.habits.find(h => h.practice === 'plan-first')!.check.status).not.toBe('supported');
    expect(report.markdown).toContain('the comparison is unclear because the sessions differ too much');
    expect(report.markdown).not.toContain('Plans first goes with less trouble');
  });

  it('requires ten comparable sessions on each side for a supported habit', () => {
    const facts = [
      ...sample('plan-first', 9, 30),
      ...Array.from({ length: 100 }, () => makeFacts({ app: 'other', practices: { 'plan-first': false }, trouble: true })),
    ];
    const report = buildCoachReport(facts);
    expect(report.habits.find(h => h.practice === 'plan-first')!.check.status).not.toBe('supported');
    expect(report.markdown).not.toContain('Planning first goes with less trouble');
  });

  it('suggests a favorable practice with enough observations, but not one already used in 80 percent', () => {
    const report = buildCoachReport(sample('plan-first', 5, 5));
    expect(report.suggested?.practice).toBe('plan-first');
    expect(report.suggested?.why).toContain('hunch to test');
    expect(report.markdown).toContain('aladeen coach start plan-first');
    expect(buildCoachReport(sample('plan-first', 5, 20)).suggested).toBeNull();
    expect(buildCoachReport(sample('plan-first', 4, 5)).suggested).toBeNull();
  });

  it('requires recurring work to span days and assigns each session once', () => {
    const group = Array.from({ length: 4 }, (_, i) => makeFacts({ sessionId: `group-${i}`, ask: 'repair orbital widget rendering', startedMs: T0 }));
    const others = Array.from({ length: 5 }, (_, i) => makeFacts({ sessionId: `other-${i}`, ask: 'different unrelated request', taskType: 'docs' }));
    expect(buildCoachReport([...group, ...others]).recurring).toHaveLength(0);
    group[3] = { ...group[3], startedMs: T0 + DAY };
    const recurring = buildCoachReport([...group, ...others]).recurring;
    expect(recurring).toHaveLength(1);
    expect(recurring[0].sessions).toBe(4);
    expect(recurring[0].label).toMatch(/^feature: /);
  });

  it('does not suggest a habit whose apparent benefit comes from short sessions', () => {
    const facts = [
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': true }, trouble: i < 18 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': false }, trouble: i < 1 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': true }, trouble: i < 9 })),
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': false }, trouble: i < 72 })),
    ];
    const report = buildCoachReport(facts);
    expect(report.habits.find(h => h.practice === 'plan-first')!.check.difference).toBeLessThan(0);
    expect(report.suggested).toBeNull();
  });

  it('reports a sufficiently powered null comparison without asking for more sessions', () => {
    const facts = Array.from({ length: 1000 }, (_, i) => makeFacts({
      practices: { 'plan-first': i >= 500 }, trouble: i % 500 < 125,
    }));
    const line = buildCoachReport(facts).markdown.split('\n').find(text => text.startsWith('| Plans first (`plan-first`) |'))!;
    expect(line).toContain('no clear difference seen');
    expect(line).not.toContain('needed');
  });

  it('filters generic labels and requires five other-task sessions', () => {
    const group = Array.from({ length: 5 }, (_, i) => makeFacts({
      taskType: 'other', ask: 'request user files orbital widget', startedMs: T0 + (i % 2) * DAY,
    }));
    const fillers = Array.from({ length: 8 }, () => makeFacts({ taskType: 'docs', ask: 'unrelated documentation' }));
    expect(buildCoachReport([...group.slice(0, 4), ...fillers]).recurring).toHaveLength(0);
    const recurring = buildCoachReport([...group, ...fillers]).recurring;
    expect(recurring).toHaveLength(1);
    expect(recurring[0].label).toBe('other: orbital widget');
  });

  it('requires at least a five-point stratified reduction and a negative raw difference', () => {
    const comparison = (withHits: number) => Array.from({ length: 200 }, (_, i) => makeFacts({
      practices: { 'plan-first': i >= 100 },
      trouble: i < 100 ? i < 50 : i - 100 < withHits,
    }));
    expect(buildCoachReport(comparison(46)).suggested).toBeNull();
    expect(buildCoachReport(comparison(45)).suggested?.practice).toBe('plan-first');
    expect(buildCoachReport(comparison(44)).suggested?.practice).toBe('plan-first');
    const confounded = [
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': true }, trouble: i < 1 })),
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 5, practices: { 'plan-first': false }, trouble: i < 18 })),
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': true }, trouble: i < 72 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ toolResults: 250, practices: { 'plan-first': false }, trouble: i < 9 })),
    ];
    expect(buildCoachReport(confounded).suggested).toBeNull();
  });

  it('names practices, uses readable counts and only requests missing sessions', () => {
    const report = buildCoachReport(sample('verify-after-edit', 5, 5));
    expect(report.suggested?.why).toContain('Checking the change after editing: 0 of 5 sessions with it ran into trouble, 5 of 5 without it.');
    expect(report.markdown).toContain('Checks after editing (`verify-after-edit`)');
    expect(report.markdown).toContain('Names the file (`names-file`)');
    expect(report.markdown).toContain('## Skills');
    expect(report.markdown).toContain('Too little data:');
    const uneven = Array.from({ length: 205 }, (_, i) => makeFacts({
      practices: { 'plan-first': i >= 200 },
      trouble: i < 100 || (i >= 200 && i < 202),
    }));
    const line = buildCoachReport(uneven).markdown.split('\n').find(text => text.startsWith('| Plans first (`plan-first`) |'))!;
    expect(line).toContain('more sessions with it');
    expect(line).not.toContain('more sessions without it');
    expect(line).not.toMatch(/\b0 more/);
  });

  it('rejects loosely associated pairs and requires four co-occurrences', () => {
    const group = [
      ...Array.from({ length: 4 }, (_, i) => makeFacts({ ask: 'orbital widget', startedMs: T0 + (i % 2) * DAY })),
      ...Array.from({ length: 3 }, () => makeFacts({ ask: 'orbital', startedMs: T0 })),
      ...Array.from({ length: 3 }, () => makeFacts({ ask: 'widget', startedMs: T0 })),
      ...Array.from({ length: 12 }, () => makeFacts({ taskType: 'docs', ask: 'unrelated' })),
    ];
    expect(buildCoachReport(group).recurring).toHaveLength(0);
    expect(buildCoachReport(group).markdown).toContain('There is no clear recurring work yet.');
    expect(buildCoachReport([...group.slice(0, 3), ...group.slice(10)]).recurring).toHaveLength(0);
  });

  it('uses cautious wording for unsupported differences and helps with empty input', () => {
    const report = buildCoachReport(sample('verify-after-edit', 5, 5));
    expect(report.markdown).toContain('not enough evidence yet');
    expect(report.markdown).not.toMatch(/\b(improves|causes)\b/i);
    const empty = buildCoachReport([]);
    expect(empty.suggested).toBeNull();
    expect(empty.markdown).toContain('No eligible sessions yet');
  });
});
