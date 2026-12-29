import { z } from 'zod';
import { humanFacts } from './facts.js';
import { PRACTICES, TASK_TYPES, type SessionFacts } from './types.js';

const RateSchema = z.object({
  hits: z.number().int().min(0).max(100_000),
  total: z.number().int().min(0).max(100_000),
}).strict().refine((rate) => rate.hits <= rate.total, 'Hits cannot exceed total');

export const WorkflowCardSchema = z.object({
  schemaVersion: z.literal('1'),
  taskType: z.enum(TASK_TYPES),
  practice: z.enum(PRACTICES),
  withPractice: RateSchema,
  withoutPractice: RateSchema,
}).strict();
export type WorkflowCard = z.infer<typeof WorkflowCardSchema>;

// Exact activity counts are coarsened; this is not differential privacy.
function coarsen(rate: { hits: number; total: number }): { hits: number; total: number } {
  const total = Math.min(100_000, Math.floor(rate.total / 5) * 5);
  const hits = rate.total === 0 ? 0 : Math.round(rate.hits / rate.total * total);
  return { hits, total };
}

export function buildCards(facts: SessionFacts[], opts?: { minPerSide?: number }): WorkflowCard[] {
  const groups = new Map<string, WorkflowCard>();
  for (const fact of humanFacts(facts)) {
    if (!fact.judgeable) continue;
    for (const practice of PRACTICES) {
      const used = fact.practices[practice];
      if (used === undefined) continue;
      const key = `${fact.taskType}|${practice}`;
      let card = groups.get(key);
      if (!card) {
        card = { schemaVersion: '1', taskType: fact.taskType, practice, withPractice: { hits: 0, total: 0 }, withoutPractice: { hits: 0, total: 0 } };
        groups.set(key, card);
      }
      const side = used ? card.withPractice : card.withoutPractice;
      side.total++;
      if (fact.trouble) side.hits++;
    }
  }
  const min = opts?.minPerSide ?? 20;
  return [...groups.values()]
    .filter((card) => card.withPractice.total >= min && card.withoutPractice.total >= min)
    .map((card) => ({ ...card, withPractice: coarsen(card.withPractice), withoutPractice: coarsen(card.withoutPractice) }))
    .sort((a, b) => a.taskType.localeCompare(b.taskType) || a.practice.localeCompare(b.practice));
}
