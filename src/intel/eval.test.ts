import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeFacts, T0, DAY } from './__fixtures__/facts.js';
import { evaluateGolden, evaluateRanking, formatEval, GoldenStore } from './eval.js';

describe('rolling ranking evaluation', () => {
  it('does not rank patterns appearing only in the test window and reports novelty', () => {
    const facts = Array.from({ length: 50 }, (_, i) => makeFacts({
      sessionId: `session-${i}`, startedMs: T0 + i * DAY,
      patterns: i < 25 ? ['old'] : ['new'],
    }));
    const report = evaluateRanking(facts, { folds: [0.5] });
    expect(report.novelShare).toBe(1);
    expect(report.rankers.current.recall).toBe(0);
    expect(report.rankers.current.ndcg).toBe(0);
    expect(report.status).toBe('not-enough-evidence');
  });

  it('averages novelty across usable folds and ignores undated sessions', () => {
    const facts = Array.from({ length: 50 }, (_, i) => makeFacts({
      sessionId: `session-${i}`, startedMs: T0 + i * DAY,
      patterns: i < 20 ? ['old'] : ['old', 'new'],
    }));
    facts.push(makeFacts({ startedMs: null, patterns: ['new'] }));
    const report = evaluateRanking(facts, { folds: [0.4, 0.5, 0.6] });
    expect(report.status).toBe('ok');
    expect(report.folds).toBe(3);
    expect(report.novelShare).toBeCloseTo(1 / 6);
    expect(formatEval(report)).toContain('precision: how much of the advice was relevant');
    expect(evaluateRanking(facts, { folds: [0.4, 0.5, 0.6] }).rankers.random).toEqual(report.rankers.random);
  });

  it('describes ties and wins against each baseline', () => {
    const report = evaluateRanking([]);
    report.status = 'ok';
    report.rankers.current.ndcg = 0.8;
    report.rankers.frequency.ndcg = 0.797;
    report.rankers.decay.ndcg = 0.7;
    report.rankers.random.ndcg = 0.5;
    expect(formatEval(report)).toContain('The current ranking matches simple frequency and beats the old decay ranking and random order');
    report.rankers.random.ndcg = 0.9;
    expect(formatEval(report)).toContain('trails random order');
  });

  it('returns numbers with too few dated sessions or usable folds', () => {
    const report = evaluateRanking([makeFacts({ patterns: ['x'] })]);
    expect(report.status).toBe('not-enough-evidence');
    expect(report.folds).toBe(0);
    expect(report.rankers.current.ndcg).toBe(0);
  });
});

describe('golden evaluation', () => {
  it('reports unlabeled top keys and uses graded relevance', () => {
    const result = evaluateGolden(['unknown', 'important', 'minor'], [
      { key: 'important', relevance: 3, labeledAt: '2026-01-01' },
      { key: 'minor', relevance: 1, labeledAt: '2026-01-01' },
    ], 3);
    expect(result.unlabeledInTopK).toEqual(['unknown']);
    expect(result.labeled).toBe(2);
    expect(result.recall).toBe(1);
    expect(result.precision).toBeCloseTo(1 / 3);
    expect(result.ndcg).toBeGreaterThan(0);
    expect(result.ndcg).toBeLessThan(1);
  });

  it('persists updates and refuses corrupt files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aladeen-eval-'));
    try {
      const store = new GoldenStore(dir);
      expect(await store.list()).toEqual([]);
      await store.set({ key: 'x', relevance: 2, labeledAt: '2026-01-01' });
      await store.set({ key: 'x', relevance: 3, labeledAt: '2026-01-02' });
      expect(await store.list()).toEqual([{ key: 'x', relevance: 3, labeledAt: '2026-01-02' }]);
      const folder = join(dir, '.aladeen', 'eval');
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'golden.json'), '{broken');
      await expect(store.list()).rejects.toThrow();
      await expect(store.set({ key: 'y', relevance: 0, labeledAt: '2026-01-03' })).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
