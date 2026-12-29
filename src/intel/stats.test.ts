import { describe, expect, it } from 'vitest';
import { benjaminiHochberg, compareRates, fisherExact, holm, jensenShannon, mantelHaenszel, median, ndcgAtK, precisionAtK, rate, recallAtK, seededRandom, sessionsNeeded, shrinkRate, wilson } from './stats.js';

describe('statistical evidence', () => {
  it('computes two-sided Fisher exact probabilities', () => {
    expect(fisherExact(9, 70, 31, 86)).toBeCloseTo(0.000937, 5);
    expect(fisherExact(8, 69, 19, 73)).toBeCloseTo(0.0334, 3);
    expect(fisherExact(0, 0, 0, 0)).toBeCloseTo(1);
  });
  it('estimates power, uncertainty and shrinkage', () => {
    expect(sessionsNeeded(0.256, 0.128)).toBe(148);
    expect(sessionsNeeded(20 / 255, 10 / 255)).toBe(564);
    expect(sessionsNeeded(0.2, 0.2)).toBeNull();
    expect(wilson(0, 9).low).toBe(0);
    expect(wilson(0, 9).high).toBeCloseTo(0.299, 3);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 });
    expect(shrinkRate(0, 9, 7 / 255)).toBeCloseTo(0.01893, 4);
  });
  it('corrects multiple comparisons in their original order', () => {
    expect(holm([0.04, 0.001, 0.03, 0.01])).toEqual([0.06, 0.004, 0.06, 0.03]);
    const corrected = benjaminiHochberg([0.04, 0.001, 0.03, 0.01]);
    [0.04, 0.004, 0.04, 0.02].forEach((value, i) => expect(corrected[i]).toBeCloseTo(value));
  });
  it('scores ranking against all relevant items and ideal gains', () => {
    const relevant = new Set(['a', 'b']);
    expect(precisionAtK(['a', 'x'], relevant, 2)).toBe(0.5);
    expect(recallAtK(['a', 'x'], relevant, 2)).toBe(0.5);
    expect(recallAtK(['a'], new Set(), 1)).toBe(0);
    const gains = new Map([['a', 3], ['b', 2], ['c', 1]]);
    expect(ndcgAtK(['a', 'b', 'c'], gains, 3)).toBeCloseTo(1);
    expect(ndcgAtK(['c'], gains, 1)).toBeCloseTo(1 / 3);
    expect(ndcgAtK(['b', 'a'], gains, 2)).toBeCloseTo((2 + 3 / Math.log2(3)) / (3 + 2 / Math.log2(3)));
    expect(ndcgAtK(['b', 'a'], new Map([['a', 2000], ['b', 1000]]), 2)).toBeCloseTo((1000 + 2000 / Math.log2(3)) / (2000 + 1000 / Math.log2(3)));
    expect(ndcgAtK(['a'], new Map(), 1)).toBe(0);
  });
  it('adjusts for a Simpson paradox using within-stratum comparisons', () => {
    const strata = [
      { aHits: 81, aTotal: 90, bHits: 10, bTotal: 10 },
      { aHits: 1, aTotal: 10, bHits: 18, bTotal: 90 },
      { aHits: 3, aTotal: 3, bHits: 0, bTotal: 0 },
    ];
    expect((10 + 18) / 100).toBeLessThan((81 + 1) / 100);
    const result = mantelHaenszel(strata);
    expect(result.riskDifference).toBeCloseTo(0.1);
    expect(result.usedSessions).toBe(200);
    expect(result.pValue).not.toBeNull();
    expect(mantelHaenszel([strata[2]!]).riskDifference).toBeNull();
  });
  it('does not mistake insufficient power for no difference', () => {
    const result = compareRates({ hits: 10, total: 40 }, { hits: 10, total: 40 });
    expect(result.status).toBe('not-enough-evidence');
    expect(result.reason).toContain('10/40 in the first group and 10/40 in the second group');
    expect(result.sessionsNeededPerSide).toBeGreaterThan(40);
    expect(compareRates({ hits: 0, total: 5 }, { hits: 5, total: 5 }, { pValue: 0.001 }).status).toBe('not-enough-evidence');
    expect(compareRates({ hits: 0, total: 30 }, { hits: 20, total: 30 }).status).toBe('supported');
    expect(compareRates({ hits: 0, total: 300 }, { hits: 0, total: 300 }).status).toBe('not-enough-evidence');
  });
  it('handles divergence, deterministic random values and empty summaries', () => {
    expect(jensenShannon({ a: 5 }, { b: 5 })).toBeCloseTo(1);
    expect(jensenShannon({ a: 5 }, { a: 10 })).toBeCloseTo(0);
    const a = seededRandom('seed');
    const b = seededRandom('seed');
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
    expect(median([3, 1, 2, 4])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(rate({ hits: 0, total: 0 })).toBeNull();
  });
});
