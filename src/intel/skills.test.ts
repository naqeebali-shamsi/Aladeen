import { describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { traceSkills } from './skills.js';

function observations(values: boolean[]) {
  return values.map((value, index) => makeFacts({
    sessionId: `s${index}`, startedMs: index, practices: { 'names-file': value },
  }));
}

function namesFile(values: boolean[]) {
  return traceSkills(observations(values)).find(s => s.practice === 'names-file')!;
}

describe('traceSkills', () => {
  it('uses Bayesian updates and the learning transition for each opportunity', () => {
    // First correct: posterior 0.27/0.41, then learning gives 0.69268293.
    const first = (0.27 / 0.41) * 0.9 + 0.1;
    // Second incorrect: posterior uses slip 0.1 and non-guess 0.8.
    const secondPosterior = first * 0.1 / (first * 0.1 + (1 - first) * 0.8);
    let expected = secondPosterior * 0.9 + 0.1;
    for (let i = 0; i < 3; i++) {
      const posterior = expected * 0.1 / (expected * 0.1 + (1 - expected) * 0.8);
      expected = posterior * 0.9 + 0.1;
    }
    expect(namesFile([true, false, false, false, false]).mastery).toBeCloseTo(expected, 12);
  });

  it('requires sufficient opportunities even for a lucky streak', () => {
    expect(namesFile(Array(9).fill(true)).status).toBe('learning');
    expect(namesFile(Array(10).fill(true)).status).toBe('mastered');
    expect(namesFile([true, true, true, true]).mastery).toBeNull();
  });

  it('removes mastery after recent misses', () => {
    expect(namesFile([...Array(20).fill(true), false, false, false]).status).toBe('learning');
  });

  it('ignores absent practice keys and non-human sessions', () => {
    const facts = [
      ...observations([true, false]),
      makeFacts({ sessionId: 'absent', practices: {} }),
      makeFacts({ sessionId: 'script', initiator: 'script', practices: { 'names-file': true } }),
      makeFacts({ sessionId: 'child', parentSessionId: 'parent', practices: { 'names-file': true } }),
    ];
    expect(traceSkills(facts).find(s => s.practice === 'names-file')).toEqual({ practice: 'names-file', opportunities: 2, used: 1, mastery: null, status: 'not-enough-evidence' });
  });
});
