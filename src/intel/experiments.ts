import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { globalConfigDir } from '../config/paths.js';
import { detectDrift } from './drift.js';
import { compareRates, fisherExact, holm } from './stats.js';
import { PRACTICES, type DriftReport, type EvidenceCheck, type PracticeId, type Rate, type SessionFacts } from './types.js';

export interface Experiment { id: string; practice: PracticeId; startedAt: string; stoppedAt?: string; seed: string }
export type Arm = 'advise' | 'withhold';
type Exposure = { experimentId: string; projectId: string; day: string; arm: Arm; at?: string };

const experimentSchema = z.object({
  id: z.string(), practice: z.enum(PRACTICES), startedAt: z.string(), stoppedAt: z.string().optional(), seed: z.string(),
});
const exposureSchema = z.object({
  experimentId: z.string(), projectId: z.string(), day: z.string(), arm: z.enum(['advise', 'withhold']),
  at: z.string().refine((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value))).optional(),
});

const pending = new Map<string, Promise<void>>();

async function serialized<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = pending.get(key) ?? Promise.resolve();
  const result = previous.then(operation);
  const current = result.then(() => undefined, () => undefined);
  pending.set(key, current);
  try { return await result; }
  finally {
    if (pending.get(key) === current) pending.delete(key);
  }
}

export function assignArm(experiment: Experiment, projectId: string, at: Date): Arm {
  const day = at.toISOString().slice(0, 10);
  const byte = createHash('sha256').update(`${experiment.seed}|${projectId}|${day}`).digest()[0]!;
  return byte < 128 ? 'advise' : 'withhold';
}

export class ExperimentStore {
  private readonly dir: string;
  constructor(homeDir?: string) { this.dir = path.join(homeDir ?? globalConfigDir(), 'coach'); }

  async list(): Promise<Experiment[]> {
    let content: string;
    try { content = await readFile(path.join(this.dir, 'experiments.json'), 'utf8'); }
    catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    try { return z.array(experimentSchema).parse(JSON.parse(content)); }
    catch { throw new Error('Corrupt experiments.json: could not read experiments'); }
  }

  async active(): Promise<Experiment | null> {
    return (await this.list()).find((experiment) => !experiment.stoppedAt) ?? null;
  }

  private async save(experiments: Experiment[]): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = path.join(this.dir, 'experiments.json');
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(experiments, null, 2), 'utf8');
    await rename(temporary, target);
  }

  async start(practice: PracticeId, now: Date): Promise<Experiment> {
    return serialized(path.join(this.dir, 'experiments.json'), async () => {
      const experiments = await this.list();
      const active = experiments.find((experiment) => !experiment.stoppedAt);
      if (active) throw new Error(`Experiment ${active.id} (${active.practice}) is already active`);
      const experiment: Experiment = { id: randomUUID(), practice, startedAt: now.toISOString(), seed: randomUUID() };
      await this.save([...experiments, experiment]);
      return experiment;
    });
  }

  async stop(now: Date): Promise<Experiment | null> {
    return serialized(path.join(this.dir, 'experiments.json'), async () => {
      const experiments = await this.list();
      const active = experiments.find((experiment) => !experiment.stoppedAt);
      if (!active) return null;
      active.stoppedAt = now.toISOString();
      await this.save(experiments);
      return active;
    });
  }

  private async readExposures(): Promise<Exposure[]> {
    let content: string;
    try { content = await readFile(path.join(this.dir, 'exposures.jsonl'), 'utf8'); }
    catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    const exposures: Exposure[] = [];
    for (const line of content.split('\n')) {
      try {
        const parsed = exposureSchema.safeParse(JSON.parse(line));
        if (parsed.success) exposures.push(parsed.data);
      } catch { /* Skip damaged lines. */ }
    }
    return exposures;
  }

  async recordExposure(exposure: Exposure): Promise<void> {
    const at = exposure.at ?? new Date().toISOString();
    await serialized(path.join(this.dir, 'exposures.jsonl'), async () => {
      const existing = await this.readExposures();
      if (existing.some((row) => row.experimentId === exposure.experimentId && row.projectId === exposure.projectId && row.day === exposure.day)) return;
      await mkdir(this.dir, { recursive: true });
      await appendFile(path.join(this.dir, 'exposures.jsonl'), `${JSON.stringify({ ...exposure, at })}\n`, 'utf8');
    });
  }

  async exposures(experimentId: string): Promise<Array<{ projectId: string; day: string; arm: Arm; at?: string }>> {
    return (await this.readExposures()).filter((row) => row.experimentId === experimentId)
      .map(({ projectId, day, arm, at }) => ({ projectId, day, arm, ...(at === undefined ? {} : { at }) }));
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export interface ExperimentResult { experiment: Experiment; adoption: EvidenceCheck; outcome: EvidenceCheck; baseline: Rate; drift: DriftReport; markdown: string }

type Unit = { arm: Arm; adoptionHits: number; adoptionTotal: number; troubleHits: number; total: number };

export function evaluateExperiment(experiment: Experiment, exposures: Array<{ projectId: string; day: string; arm: Arm; at?: string }>, facts: SessionFacts[]): ExperimentResult {
  const start = Date.parse(experiment.startedAt);
  const stop = experiment.stoppedAt ? Date.parse(experiment.stoppedAt) : Infinity;
  const eligible = facts.filter((fact) => fact.initiator === 'human' && !fact.parentSessionId && fact.judgeable && fact.startedMs !== null);
  const before = eligible.filter((fact) => fact.startedMs! < start);
  const after = eligible.filter((fact) => fact.startedMs! > start && fact.startedMs! < stop);
  const baseline = { hits: before.filter((fact) => fact.trouble).length, total: before.length };
  const drift = detectDrift(before, after);
  const assignments = new Map<string, { arm: Arm; at?: string }>();
  const key = (projectId: string, day: string) => JSON.stringify([projectId, day]);
  for (const exposure of exposures) {
    const id = key(exposure.projectId, exposure.day);
    if (!assignments.has(id)) assignments.set(id, exposure);
  }
  const units = new Map<string, Unit>();
  for (const fact of after) {
    if (!fact.projectId) continue;
    const id = key(fact.projectId, new Date(fact.startedMs!).toISOString().slice(0, 10));
    const assignment = assignments.get(id);
    if (!assignment || (assignment.at !== undefined && !(fact.startedMs! > Date.parse(assignment.at)))) continue;
    let unit = units.get(id);
    if (!unit) {
      unit = { arm: assignment.arm, adoptionHits: 0, adoptionTotal: 0, troubleHits: 0, total: 0 };
      units.set(id, unit);
    }
    unit.total++;
    if (fact.trouble) unit.troubleHits++;
    const used = fact.practices[experiment.practice];
    if (used !== undefined) {
      unit.adoptionTotal++;
      if (used) unit.adoptionHits++;
    }
  }
  const adoptionA: Rate = { hits: 0, total: 0 }, adoptionB: Rate = { hits: 0, total: 0 };
  const outcomeA: Rate = { hits: 0, total: 0 }, outcomeB: Rate = { hits: 0, total: 0 };
  for (const unit of units.values()) {
    const adoption = unit.arm === 'withhold' ? adoptionA : adoptionB;
    const outcome = unit.arm === 'withhold' ? outcomeA : outcomeB;
    if (unit.adoptionTotal) {
      adoption.total++;
      if (unit.adoptionHits * 2 >= unit.adoptionTotal) adoption.hits++;
    }
    outcome.total++;
    if (unit.troubleHits * 2 >= unit.total) outcome.hits++;
  }
  const p = (a: Rate, b: Rate) => a.total && b.total ? fisherExact(a.hits, a.total, b.hits, b.total) : 1;
  const adjusted = holm([p(adoptionA, adoptionB), p(outcomeA, outcomeB)]);
  const adoption = compareRates(adoptionA, adoptionB, { pValue: adjusted[0] });
  const outcome = compareRates(outcomeA, outcomeB, { pValue: adjusted[1] });
  const lines = [
    `Adoption status: ${adoption.status}; outcome status: ${outcome.status}.`,
    describeCheck('Practice use', adoption, true),
    describeCheck('Trouble', outcome, false),
    `Baseline trouble before the experiment: ${baseline.hits}/${baseline.total} sessions.`,
    "The randomized comparison uses sessions after the day's first tip check; older records without a check time include the whole day.",
  ];
  if (drift.drifted) lines.push('The before/after baseline is not comparable because the session mix changed; the randomized comparison still is.');
  return { experiment, adoption, outcome, baseline, drift, markdown: lines.join('\n') };
}

function describeCheck(label: string, check: EvidenceCheck, adoption: boolean): string {
  const counts = `withhold ${check.a.hits}/${check.a.total}, advise ${check.b.hits}/${check.b.total} project-days`;
  if (check.status === 'supported') {
    const direction = check.difference! > 0 ? 'more' : 'less';
    return `${label}: advice goes with ${direction} ${adoption ? 'practice use' : 'trouble'} (${counts}).`;
  }
  const remaining = check.sessionsNeededPerSide === null ? '' : `: about ${Math.max(0, check.sessionsNeededPerSide - Math.min(check.a.total, check.b.total))} more project-days per side`;
  return `${label}: not enough evidence yet${remaining} (${counts}).`;
}

export function practiceTip(practice: PracticeId): string {
  const tips: Record<PracticeId, string> = {
    'names-file': 'Name the file you want changed in your request.',
    'states-done-criteria': 'Say how you will know the task is done.',
    'gives-context': 'Give the relevant context for your request.',
    'single-request': 'Ask for one focused outcome at a time.',
    'explore-before-edit': 'Ask the agent to inspect the relevant code before editing.',
    'plan-first': 'Ask for a short plan before the work begins.',
    'verify-after-edit': 'Ask the agent to check the change after editing.',
  };
  return tips[practice];
}
