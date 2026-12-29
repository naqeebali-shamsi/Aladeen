import { describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { formatTransfer, generalizePattern, runTransferTest } from './transfer.js';
import type { SessionFacts } from './types.js';

function project(id: number, size: number, helpful: boolean): SessionFacts[] {
  return Array.from({ length: size }, (_, i) => {
    const used = i % 2 === 0;
    return makeFacts({
      sessionId: `session-${id}-${i}`,
      projectId: `project-${id}`,
      projectLabel: `Project ${id}`,
      practices: { 'names-file': used },
      trouble: helpful ? !used : used,
      patterns: used ? ['edit-loop|widget.ts', 'vague-opening-ask'] : ['error-storm|timeout'],
    });
  });
}

describe('generalizePattern', () => {
  it('retains portable detector keys and removes project-specific paths', () => {
    expect(generalizePattern('edit-loop|src/widget.ts')).toBe('edit-loop');
    expect(generalizePattern('repeated-tool-failure|Bash|timeout')).toBe('repeated-tool-failure|Bash|timeout');
    expect(generalizePattern('error-storm|timeout')).toBe('error-storm|timeout');
    expect(generalizePattern('vague-opening-ask')).toBe('vague-opening-ask');
    expect(generalizePattern('correction-followup')).toBe('correction-followup');
    expect(generalizePattern('multi-intent-ask')).toBe('multi-intent-ask');
    expect(generalizePattern('other|src/widget.ts')).toBeNull();
    expect(generalizePattern('other|src\\widget.ts')).toBeNull();
    expect(generalizePattern('other|widget.ts')).toBeNull();
  });
});

describe('runTransferTest', () => {
  it('supports a practice associated with less trouble in every project', () => {
    const facts = Array.from({ length: 5 }, (_, i) => project(i, 40, true)).flat();
    const report = runTransferTest(facts);
    const practice = report.practices.find((item) => item.practice === 'names-file')!;
    expect(report.status).toBe('supported');
    expect(practice.check.status).toBe('supported');
    expect(practice.check.a).toEqual({ hits: 100, total: 100 });
    expect(practice.check.b).toEqual({ hits: 0, total: 100 });
    expect(practice.directionAgreement).toEqual({ hits: 5, total: 5 });
    expect(formatTransfer(report)).toMatch(/^Supported:/);
    expect(runTransferTest(facts)).toEqual(report);
  });

  it('requires enough comparable projects and counts ties against agreement', () => {
    const facts = [
      ...project(0, 40, true),
      ...Array.from({ length: 4 }, (_, i) => project(i + 1, 40, true).map(f => ({
        ...f, practices: { 'names-file': true },
      }))),
    ];
    const report = runTransferTest(facts);
    expect(report.status).not.toBe('supported');
    expect(report.practices.find(p => p.practice === 'names-file')!.check.status).not.toBe('supported');
    expect(report.reason).toContain('1 comparable held-out projects');
    const ties = Array.from({ length: 5 }, (_, id) => project(id, 40, true).map((f, i) => ({
      ...f, trouble: id === 0 ? false : f.trouble, troubleReasons: id === 0 ? [] : f.troubleReasons,
      practices: { 'names-file': i % 2 === 0 },
    }))).flat();
    expect(runTransferTest(ties).practices.find(p => p.practice === 'names-file')!.directionAgreement.total).toBe(5);
  });

  it('rejects a Simpson reversal between raw and stratified trouble', () => {
    const facts = Array.from({ length: 5 }, (_, id) => [
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 5, practices: { 'names-file': false }, trouble: i < 18 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 5, practices: { 'names-file': true }, trouble: i < 1 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 250, practices: { 'names-file': false }, trouble: i < 9 })),
      ...Array.from({ length: 90 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 250, practices: { 'names-file': true }, trouble: i < 72 })),
    ]).flat();
    const report = runTransferTest(facts);
    expect(report.status).not.toBe('supported');
    expect(report.practices.find(p => p.practice === 'names-file')!.check.status).not.toBe('supported');
    expect(report.reason.toLowerCase()).toContain('the comparison is unclear because the sessions differ too much');
  });

  it('tests shuffled rankings against the observed shared pattern order', () => {
    const facts = Array.from({ length: 5 }, (_, id) =>
      project(id, 20, true).map((fact, i) => ({
        ...fact,
        patterns: ['frequent', ...(i < 10 ? ['middle'] : []), ...(i < 3 ? ['rare'] : [])],
      }))).flat();
    const report = runTransferTest(facts);
    expect(report.patterns.ndcg).toBeCloseTo(1);
    expect(report.patterns.baselineNdcg).toBeLessThan(report.patterns.ndcg);
    expect(report.patterns.pValue).toBeLessThan(0.05);
    const onePattern = facts.map((fact) => ({ ...fact, patterns: ['only'] }));
    expect(runTransferTest(onePattern).patterns.pValue).toBe(1);
    const noPatterns = facts.map((fact) => ({ ...fact, patterns: [] }));
    expect(runTransferTest(noPatterns).patterns.pValue).toBe(1);
  });

  it('does not support a practice that helps only one large project', () => {
    const facts = [project(0, 400, true), ...Array.from({ length: 4 }, (_, i) => project(i + 1, 40, false))].flat();
    const report = runTransferTest(facts);
    expect(report.status).not.toBe('supported');
    expect(report.practices.find((item) => item.practice === 'names-file')!.directionAgreement.hits).toBeLessThanOrEqual(2);
  });

  it('does not transfer a length-confounded habit', () => {
    const facts = Array.from({ length: 5 }, (_, id) => [
      ...Array.from({ length: 30 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 5, practices: { 'names-file': true }, trouble: i < 6 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 5, practices: { 'names-file': false }, trouble: i < 1 })),
      ...Array.from({ length: 10 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 250, practices: { 'names-file': true }, trouble: i < 9 })),
      ...Array.from({ length: 30 }, (_, i) => makeFacts({ projectId: `project-${id}`, toolResults: 250, practices: { 'names-file': false }, trouble: i < 24 })),
    ]).flat();
    const report = runTransferTest(facts);
    expect(report.status).not.toBe('supported');
    expect(report.practices.find(p => p.practice === 'names-file')!.directionAgreement).toEqual({ hits: 5, total: 5 });
  });

  it('formats powered null comparisons without asking for more sessions', () => {
    const facts = Array.from({ length: 5 }, (_, id) => Array.from({ length: 200 }, (_, i) => makeFacts({
      projectId: `project-${id}`, practices: { 'names-file': i >= 100 }, trouble: i % 100 < 25,
    }))).flat();
    const line = formatTransfer(runTransferTest(facts)).split('\n').find(text => text.startsWith('names-file:'))!;
    expect(line).toContain('no clear difference seen');
    expect(line).not.toContain('needed');
  });

  it('reports the number of additional eligible projects needed', () => {
    const report = runTransferTest([project(0, 40, true), project(1, 40, true), project(2, 7, true)].flat());
    expect(report.status).toBe('not-enough-evidence');
    expect(report.projects).toBe(2);
    expect(report.reason).toContain('3 more');
    expect(formatTransfer(report)).toMatch(/^Not enough evidence yet:/);
  });

  it('excludes scripts, subagents, children and unjudgeable sessions', () => {
    const base = project(0, 8, true);
    const excluded = [
      ...project(1, 8, true).map((f) => ({ ...f, initiator: 'script' as const })),
      ...project(2, 8, true).map((f) => ({ ...f, initiator: 'subagent' as const })),
      ...project(3, 8, true).map((f) => ({ ...f, parentSessionId: 'parent' })),
      ...project(4, 8, true).map((f) => ({ ...f, judgeable: false })),
    ];
    const report = runTransferTest([...base, ...excluded]);
    expect(report.projects).toBe(1);
    expect(report.heldOut).toEqual([{ projectId: 'project-0', label: 'Project 0', sessions: 8 }]);
  });
});
