import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { computeImportance, computeRetention, relevanceScore } from '../learning/decay.js';
import { ndcgAtK, precisionAtK, recallAtK, seededRandom } from './stats.js';
import type { SessionFacts } from './types.js';

export type RankerName = 'current' | 'frequency' | 'decay' | 'random';
type Metrics = { precision: number; recall: number; ndcg: number };
export interface EvalReport {
  folds: number;
  trainSessions: number;
  testSessions: number;
  k: number;
  rankers: Record<RankerName, Metrics>;
  novelShare: number;
  status: 'ok' | 'not-enough-evidence';
  reason: string;
}

const NAMES: RankerName[] = ['current', 'frequency', 'decay', 'random'];
const emptyMetrics = (): Metrics => ({ precision: 0, recall: 0, ndcg: 0 });

export function evaluateRanking(facts: SessionFacts[], opts: { k?: number; folds?: number[] } = {}): EvalReport {
  const k = opts.k ?? 5;
  const dated = facts.filter((f): f is SessionFacts & { startedMs: number } => f.startedMs !== null)
    .sort((a, b) => a.startedMs - b.startedMs || a.sessionId.localeCompare(b.sessionId));
  const rankers: Record<RankerName, Metrics> = {
    current: emptyMetrics(), frequency: emptyMetrics(), decay: emptyMetrics(), random: emptyMetrics(),
  };
  let folds = 0;
  let trainSessions = 0;
  let testSessions = 0;
  let novelShare = 0;
  for (const fraction of opts.folds ?? [0.4, 0.5, 0.6, 0.7, 0.8]) {
    const end = Math.floor(dated.length * fraction);
    const train = dated.slice(0, end);
    const test = dated.slice(end, Math.min(dated.length, end + Math.floor(dated.length * 0.2)));
    if (train.length === 0 || test.length === 0) continue;
    const gains = new Map<string, number>();
    for (const session of test) for (const key of new Set(session.patterns)) gains.set(key, (gains.get(key) ?? 0) + 1);
    if (gains.size === 0) continue;
    const training = new Map<string, { count: number; last: number }>();
    for (const session of train) for (const key of new Set(session.patterns)) {
      const previous = training.get(key);
      training.set(key, { count: (previous?.count ?? 0) + 1, last: session.startedMs });
    }
    const now = new Date(train[train.length - 1].startedMs);
    const keys = [...training.keys()].sort();
    const relevant = new Set(gains.keys());
    const score = (ranked: string[]): Metrics => ({
      precision: precisionAtK(ranked, relevant, k),
      recall: recallAtK(ranked, relevant, k),
      ndcg: ndcgAtK(ranked, gains, k),
    });
    const add = (name: RankerName, result: Metrics, weight = 1): void => {
      rankers[name].precision += result.precision * weight;
      rankers[name].recall += result.recall * weight;
      rankers[name].ndcg += result.ndcg * weight;
    };
    const sorted = (value: (entry: { count: number; last: number }) => number): string[] =>
      [...keys].sort((a, b) => value(training.get(b)!) - value(training.get(a)!)
        || training.get(b)!.count - training.get(a)!.count || a.localeCompare(b));
    add('current', score(sorted((entry) => relevanceScore({ sessionCount: entry.count, lastSeenMs: entry.last }, now))));
    add('frequency', score(sorted((entry) => entry.count)));
    add('decay', score(sorted((entry) => {
      const lastSeenAt = new Date(entry.last).toISOString();
      const importance = computeImportance({
        recurrence: { sessionCount: entry.count, eventCount: entry.count, lastSeenAt },
        provenance: { createdAt: lastSeenAt, source: 'evaluation' },
      }, now);
      return computeRetention(importance, (now.getTime() - entry.last) / 86_400_000, entry.count >= 2 ? 'long' : 'short');
    })));
    const random = seededRandom(`ranking:${fraction}:${train.map((f) => f.sessionId).join('|')}`);
    for (let i = 0; i < 200; i++) {
      const shuffled = [...keys];
      for (let j = shuffled.length - 1; j > 0; j--) {
        const other = Math.floor(random() * (j + 1));
        [shuffled[j], shuffled[other]] = [shuffled[other], shuffled[j]];
      }
      add('random', score(shuffled), 1 / 200);
    }
    novelShare += [...gains.keys()].filter((key) => !training.has(key)).length / gains.size;
    trainSessions += train.length;
    testSessions += test.length;
    folds++;
  }
  if (folds) for (const name of NAMES) {
    rankers[name].precision /= folds;
    rankers[name].recall /= folds;
    rankers[name].ndcg /= folds;
  }
  const enough = dated.length >= 50 && folds >= 3;
  return {
    folds, trainSessions, testSessions, k, rankers, novelShare: folds ? novelShare / folds : 0,
    status: enough ? 'ok' : 'not-enough-evidence',
    reason: enough ? `${dated.length} dated sessions across ${folds} usable folds.`
      : `Not enough evidence yet: ${dated.length} dated sessions and ${folds} usable folds; need at least 50 sessions and 3 folds.`,
  };
}

export interface GoldenLabel { key: string; relevance: 0 | 1 | 2 | 3; labeledAt: string }
const GoldenLabelsSchema = z.array(z.object({
  key: z.string(), relevance: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), labeledAt: z.string(),
}));

export class GoldenStore {
  private readonly file: string;
  constructor(repoRoot: string) { this.file = join(repoRoot, '.aladeen', 'eval', 'golden.json'); }
  async list(): Promise<GoldenLabel[]> {
    let contents: string;
    try { contents = await readFile(this.file, 'utf8'); } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    return GoldenLabelsSchema.parse(JSON.parse(contents));
  }
  async set(label: GoldenLabel): Promise<void> {
    const labels = await this.list();
    const next = labels.filter((item) => item.key !== label.key);
    next.push(GoldenLabelsSchema.element.parse(label));
    const directory = join(this.file, '..');
    await mkdir(directory, { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(next, null, 2) + '\n', 'utf8');
      await rename(temp, this.file);
    } finally {
      await unlink(temp).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    }
  }
}

export interface GoldenEvaluation {
  precision: number; recall: number; ndcg: number; labeled: number; unlabeledInTopK: string[];
}

export function evaluateGolden(ranked: string[], labels: GoldenLabel[], k = 5): GoldenEvaluation {
  const byKey = new Map(labels.map((label) => [label.key, label]));
  const relevant = new Set([...byKey.values()].filter((label) => label.relevance >= 2).map((label) => label.key));
  const gains = new Map([...byKey.values()].map((label) => [label.key, 2 ** label.relevance - 1]));
  return {
    precision: precisionAtK(ranked, relevant, k), recall: recallAtK(ranked, relevant, k), ndcg: ndcgAtK(ranked, gains, k),
    labeled: byKey.size, unlabeledInTopK: ranked.slice(0, k).filter((key) => !byKey.has(key)),
  };
}

export function formatEval(report: EvalReport, golden?: GoldenEvaluation): string {
  const lines = [`Ranking evaluation: ${report.folds} folds, ${report.trainSessions} training and ${report.testSessions} test session observations (sessions can appear in multiple folds); k=${report.k}.`,
    report.reason, 'Ranker      Precision  Recall  NDCG'];
  for (const name of NAMES) {
    const m = report.rankers[name];
    lines.push(`${name.padEnd(11)} ${m.precision.toFixed(3).padStart(9)} ${m.recall.toFixed(3).padStart(7)} ${m.ndcg.toFixed(3).padStart(6)}`);
  }
  lines.push(`Novel test patterns: ${(report.novelShare * 100).toFixed(1)}% on average; these could not be ranked from training.`);
  if (report.status !== 'ok') lines.push('Not enough evidence yet to compare the current ranking with the baselines.');
  else {
    const names: Record<Exclude<RankerName, 'current'>, string> = {
      frequency: 'simple frequency', decay: 'the old decay ranking', random: 'random order',
    };
    const baselines: Array<Exclude<RankerName, 'current'>> = ['frequency', 'decay', 'random'];
    const tolerance = 0.005 + Number.EPSILON;
    const groups = [
      { verb: 'matches', items: baselines.filter((name) => Math.abs(report.rankers.current.ndcg - report.rankers[name].ndcg) <= tolerance) },
      { verb: 'beats', items: baselines.filter((name) => report.rankers.current.ndcg - report.rankers[name].ndcg > tolerance) },
      { verb: 'trails', items: baselines.filter((name) => report.rankers[name].ndcg - report.rankers.current.ndcg > tolerance) },
    ];
    const clauses = groups.filter((group) => group.items.length).map(({ verb, items }) => {
      const labels = items.map((name) => names[name]);
      return `${verb} ${labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0]}`;
    });
    lines.push(`The current ranking ${clauses.join(' and ')} on NDCG.`);
  }
  if (golden) lines.push(`Golden labels: ${golden.labeled}; unlabeled in top ${report.k}: ${golden.unlabeledInTopK.join(', ') || 'none'}.`);
  lines.push('precision: how much of the advice was relevant; recall: how many problems we warned about; NDCG: whether the most useful advice came first');
  return lines.join('\n');
}
