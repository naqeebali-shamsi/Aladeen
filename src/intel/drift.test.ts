import { describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { detectDrift, formatDrift, splitByTime } from './drift.js';

function group(prefix: string, apps: string[]) {
  return apps.map((app, i) => makeFacts({ sessionId: `${prefix}-${i}`, app }));
}

describe('drift detection', () => {
  it('detects a complete app swap with corrected, deterministic p-values', () => {
    const before = group('before', Array(30).fill('A'));
    const after = group('after', Array(30).fill('B'));
    const report = detectDrift(before, after);
    expect(report).toEqual(detectDrift(before, after));
    const app = report.findings.find(f => f.dimension === 'app');
    expect(report.drifted).toBe(true);
    expect(app?.drifted).toBe(true);
    expect(app?.divergence).toBeCloseTo(1);
    expect(app?.pValue).toBeLessThan(0.05);
    expect(formatDrift(report)).toContain('app changed');
    expect(formatDrift(report)).toContain('30 before, 30 after');
  });
  it('does not flag identical mixes or tiny samples', () => {
    const mix = [...Array(15).fill('A'), ...Array(15).fill('B')];
    expect(detectDrift(group('x', mix), group('y', mix)).drifted).toBe(false);
    const tiny = detectDrift(group('x', ['A', 'A', 'A']), group('y', ['B', 'B', 'B']));
    expect(tiny.drifted).toBe(false);
    expect(formatDrift(tiny)).toBe('Not enough sessions to compare the two periods (3 before, 3 after).');
  });
  it('tracks unknowns and displays known project labels', () => {
    const before = group('x', Array(30).fill('A')).map(f => ({ ...f, projectId: 'project-one', projectLabel: 'First' }));
    const after = group('y', Array(30).fill('A')).map(f => ({ ...f, projectId: undefined, projectLabel: undefined }));
    const report = detectDrift(before, after, { dimensions: ['project'] });
    expect(report.findings[0]?.before['project-one']).toBe(30);
    expect(report.findings[0]?.after.unknown).toBe(30);
    expect(formatDrift(report)).toContain('First 100% to 0%');
    expect(formatDrift(report)).toContain('unknown 0% to 100%');
  });
  it('returns no findings for empty groups and splits dated sessions at the boundary', () => {
    const facts = [makeFacts({ sessionId: 'early', startedMs: 99 }), makeFacts({ sessionId: 'boundary', startedMs: 100 }), makeFacts({ sessionId: 'undated', startedMs: null })];
    expect(detectDrift([], facts).findings).toEqual([]);
    expect(formatDrift(detectDrift([], facts))).toBe('Not enough sessions to compare the two periods (0 before, 3 after).');
    const split = splitByTime(facts, 100);
    expect(split.before.map(f => f.sessionId)).toEqual(['early']);
    expect(split.after.map(f => f.sessionId)).toEqual(['boundary']);
    expect(split.undated).toBe(1);
  });
});
