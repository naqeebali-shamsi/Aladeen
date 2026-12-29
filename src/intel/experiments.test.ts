import { mkdtemp, mkdir, appendFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DAY, makeFacts, T0 } from './__fixtures__/facts.js';
import { assignArm, evaluateExperiment, ExperimentStore, practiceTip, type Arm, type Experiment } from './experiments.js';
import { PRACTICES, type SessionFacts } from './types.js';

const experiment: Experiment = { id: 'experiment-1', practice: 'names-file', startedAt: new Date(T0).toISOString(), seed: 'synthetic-seed' };
const homes: string[] = [];
async function home(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aladeen-experiment-'));
  homes.push(dir);
  return dir;
}
afterEach(async () => { await Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

describe('experiments', () => {
  it('assigns consistently by UTC project-day and balances assignments', () => {
    const morning = new Date('2026-06-02T01:00:00Z');
    const evening = new Date('2026-06-02T23:00:00Z');
    expect(assignArm(experiment, 'project', morning)).toBe(assignArm(experiment, 'project', evening));
    const arms = Array.from({ length: 1000 }, (_, i) => assignArm(experiment, 'project', new Date(T0 + i * DAY)));
    expect(new Set(arms).size).toBe(2);
    expect(arms.filter((arm) => arm === 'advise').length).toBeGreaterThan(400);
    expect(arms.filter((arm) => arm === 'advise').length).toBeLessThan(600);
  });

  it('stores experiments and refuses a second active one', async () => {
    const store = new ExperimentStore(await home());
    const started = await store.start('names-file', new Date(T0));
    await expect(store.start('plan-first', new Date(T0))).rejects.toThrow(started.id);
    expect(await store.active()).toEqual(started);
    expect(await store.stop(new Date(T0 + DAY))).toMatchObject({ id: started.id, stoppedAt: new Date(T0 + DAY).toISOString() });
    expect(await store.active()).toBeNull();
    expect((await store.start('plan-first', new Date(T0 + DAY))).practice).toBe('plan-first');
  });

  it('records each exposure once and skips corrupt lines', async () => {
    const dir = await home();
    const store = new ExperimentStore(dir);
    const exposure = { experimentId: 'e', projectId: 'p', day: '2026-06-02', arm: 'advise' as const, at: '2026-06-02T12:00:00.000Z' };
    await store.recordExposure(exposure);
    await Promise.all(Array.from({ length: 5 }, () => store.recordExposure({ ...exposure, arm: 'withhold' })));
    await store.recordExposure({ ...exposure, projectId: 'new', at: undefined });
    await appendFile(path.join(dir, 'coach', 'exposures.jsonl'), `${JSON.stringify({ ...exposure, projectId: 'legacy', at: undefined })}\nbad json\n{}\n`);
    const rows = await store.exposures('e');
    expect(rows[0]).toEqual({ projectId: 'p', day: exposure.day, arm: 'advise', at: exposure.at });
    expect(rows[1].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(rows[2]).toEqual({ projectId: 'legacy', day: exposure.day, arm: 'advise' });
    expect(await store.exposures('other')).toEqual([]);
  });

  it('reports corrupt experiment storage instead of treating it as empty', async () => {
    const dir = await home();
    await mkdir(path.join(dir, 'coach'));
    await writeFile(path.join(dir, 'coach', 'experiments.json'), '{broken');
    await expect(new ExperimentStore(dir).list()).rejects.toThrow(/corrupt experiments\.json/i);
  });

  it('ignores unexposed and ineligible sessions and collapses each day', () => {
    const date = T0 + DAY;
    const day = new Date(date).toISOString().slice(0, 10);
    const facts: SessionFacts[] = [
      makeFacts({ sessionId: 'a', projectId: 'p', startedMs: date, practices: { 'names-file': true }, trouble: true }),
      makeFacts({ sessionId: 'b', projectId: 'p', startedMs: date + 1000, practices: { 'names-file': false } }),
      makeFacts({ sessionId: 'c', projectId: 'p', startedMs: date + 2000, practices: {} }),
      makeFacts({ sessionId: 'd', projectId: 'unexposed', startedMs: date, practices: { 'names-file': true }, trouble: true }),
      makeFacts({ sessionId: 'e', projectId: 'p', startedMs: date, initiator: 'script', trouble: true }),
      makeFacts({ sessionId: 'f', projectId: 'p', startedMs: date, judgeable: false, trouble: true }),
      makeFacts({ sessionId: 'baseline', startedMs: T0 - 1, trouble: true }),
    ];
    const result = evaluateExperiment(experiment, [{ projectId: 'p', day, arm: 'advise' }], facts);
    expect(result.adoption.b).toEqual({ hits: 1, total: 1 });
    expect(result.outcome.b).toEqual({ hits: 0, total: 1 });
    expect(result.baseline).toEqual({ hits: 1, total: 1 });
    expect(result.markdown).toContain('project-days');
  });

  it('counts only sessions after the first tip check in both arms', () => {
    const at = T0 + DAY;
    const day = new Date(at).toISOString().slice(0, 10);
    const exposures = [
      { projectId: 'a', day, arm: 'advise' as const, at: new Date(at).toISOString() },
      { projectId: 'b', day, arm: 'withhold' as const, at: new Date(at).toISOString() },
      { projectId: 'legacy', day, arm: 'advise' as const },
    ];
    const facts = [
      ...['a', 'b'].flatMap((projectId) => [
        makeFacts({ projectId, startedMs: at - 1, practices: { 'names-file': true }, trouble: true }),
        makeFacts({ projectId, startedMs: at, practices: { 'names-file': true }, trouble: true }),
        makeFacts({ projectId, startedMs: at + 1, practices: { 'names-file': false } }),
      ]),
      makeFacts({ projectId: 'legacy', startedMs: at - 1, practices: { 'names-file': true }, trouble: true }),
    ];
    const result = evaluateExperiment(experiment, exposures, facts);
    expect(result.adoption.a).toEqual({ hits: 0, total: 1 });
    expect(result.adoption.b).toEqual({ hits: 1, total: 2 });
    expect(result.outcome.a).toEqual({ hits: 0, total: 1 });
    expect(result.outcome.b).toEqual({ hits: 1, total: 2 });
    expect(result.markdown).toContain('first tip check');
  });

  it('finds a clear randomized effect but does not claim a null effect', () => {
    const exposures: Array<{ projectId: string; day: string; arm: Arm }> = [];
    const effect: SessionFacts[] = [];
    const noEffect: SessionFacts[] = [];
    for (let i = 0; i < 80; i++) {
      const projectId = `project-${i}`;
      const arm = i < 40 ? 'withhold' : 'advise';
      const startedMs = T0 + DAY;
      exposures.push({ projectId, day: new Date(startedMs).toISOString().slice(0, 10), arm });
      effect.push(makeFacts({ sessionId: `effect-${i}`, projectId, startedMs, practices: { 'names-file': arm === 'advise' }, trouble: arm === 'withhold' }));
      noEffect.push(makeFacts({ sessionId: `null-${i}`, projectId, startedMs, practices: { 'names-file': i % 2 === 0 }, trouble: i % 2 === 0 }));
    }
    const strong = evaluateExperiment(experiment, exposures, effect);
    expect(strong.adoption.status).toBe('supported');
    expect(strong.outcome.status).toBe('supported');
    expect(strong.markdown).toContain('more practice use');
    const neutral = evaluateExperiment(experiment, exposures, noEffect);
    expect(neutral.adoption.status).not.toBe('supported');
    expect(neutral.outcome.status).not.toBe('supported');
    expect(neutral.markdown).toContain('not enough evidence yet');
  });

  it('provides a tip for each practice', () => {
    for (const practice of PRACTICES) expect(practiceTip(practice).length).toBeGreaterThan(0);
  });
});
