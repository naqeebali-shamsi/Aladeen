import { z } from 'zod';
import {
  SESSION_INITIATORS,
  SESSION_OUTCOMES,
} from '../observability/session-trace.js';

// Shared contract of the intelligence layer. Every analysis (eval, drift,
// threads, coach, hive) is a pure function over SessionFacts; only facts.ts
// reads traces. Facts are derived and disposable: delete and recompute freely.

export const TASK_TYPES = [
  'bugfix', 'feature', 'refactor', 'review', 'test', 'docs', 'design', 'ops', 'research', 'other',
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const ACTIVITIES = [
  'read', 'search', 'edit', 'test', 'build', 'git', 'shell', 'web', 'plan', 'delegate', 'ask', 'other',
] as const;
export type Activity = (typeof ACTIVITIES)[number];

// Observable habits. The first four are visible in the opening ask (the user's
// side); the last three are visible in the tool stream (how the work ran).
export const PROMPT_PRACTICES = [
  'names-file', 'states-done-criteria', 'gives-context', 'single-request',
] as const;
export const WORKFLOW_PRACTICES = [
  'explore-before-edit', 'plan-first', 'verify-after-edit',
] as const;
export const PRACTICES = [...PROMPT_PRACTICES, ...WORKFLOW_PRACTICES] as const;
export type PracticeId = (typeof PRACTICES)[number];

export const TROUBLE_REASONS = [
  'high-tool-failure', 'edit-loop', 'user-correction', 'interrupted', 'errored', 'gave-up',
] as const;
export type TroubleReason = (typeof TROUBLE_REASONS)[number];

export const FACTS_VERSION = 1;

export const SessionFactsSchema = z.object({
  version: z.literal(FACTS_VERSION),
  sessionId: z.string(),
  parentSessionId: z.string().optional(),
  projectId: z.string().optional(),
  projectLabel: z.string().optional(),
  // 'unknown' when a legacy trace carries no labels. Never guessed.
  app: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  initiator: z.enum(SESSION_INITIATORS),
  gitBranch: z.string().optional(),
  startedMs: z.number().nullable(),
  endedMs: z.number().nullable(),
  outcome: z.enum(SESSION_OUTCOMES),
  taskType: z.enum(TASK_TYPES),
  // First human ask, scrubbed, single-lined, at most 600 chars. Local only.
  ask: z.string().optional(),
  humanTurns: z.number().int().nonnegative(),
  toolResults: z.number().int().nonnegative(),
  toolFailures: z.number().int().nonnegative(),
  // Consecutive duplicates collapsed; at most 400 entries.
  activity: z.array(z.enum(ACTIVITIES)),
  // Scrubbed paths of changed files, at most 200.
  files: z.array(z.string()),
  // Distinct detector candidateKeys (detectors.ts) seen in this session.
  patterns: z.array(z.string()),
  // Hit a rate, quota or context limit.
  hitLimit: z.boolean(),
  // Absent key = the practice does not apply (e.g. verify-after-edit when
  // nothing was edited). Absent is never the same as false.
  practices: z.partialRecord(z.enum(PRACTICES), z.boolean()),
  // Enough activity to judge at all: at least 3 tool results and a finished
  // outcome (not 'running' or 'unknown').
  judgeable: z.boolean(),
  // Meaningful only when judgeable. trouble === troubleReasons.length > 0.
  trouble: z.boolean(),
  troubleReasons: z.array(z.enum(TROUBLE_REASONS)),
});
export type SessionFacts = z.infer<typeof SessionFactsSchema>;

export interface Rate {
  hits: number;
  total: number;
}

// The default answer is "not enough evidence yet". Only 'supported' may be
// presented as a finding.
export type EvidenceStatus = 'supported' | 'no-difference' | 'not-enough-evidence' | 'blocked-by-drift';

export interface EvidenceCheck {
  status: EvidenceStatus;
  a: Rate;
  b: Rate;
  // b.rate - a.rate on raw rates; null when either side is empty.
  difference: number | null;
  // Two-sided. Already corrected when several checks were run together.
  pValue: number | null;
  // Sessions per side for 80% power to see the target change; null if unknown.
  sessionsNeededPerSide: number | null;
  reason: string;
}

export const DRIFT_DIMENSIONS = ['app', 'provider', 'model', 'taskType', 'project', 'initiator'] as const;
export type DriftDimension = (typeof DRIFT_DIMENSIONS)[number];

export interface DriftFinding {
  dimension: DriftDimension;
  // Jensen-Shannon divergence, base 2, in [0, 1].
  divergence: number;
  // Seeded permutation test: how often chance alone gives this divergence.
  pValue: number;
  drifted: boolean;
  before: Record<string, number>;
  after: Record<string, number>;
}

export interface DriftReport {
  beforeSessions: number;
  afterSessions: number;
  findings: DriftFinding[];
  drifted: boolean;
  projectLabels?: Record<string, string>;
}

export type LinkConfidence = 'high' | 'medium' | 'low';

export interface ThreadLink {
  from: string;
  to: string;
  confidence: LinkConfidence;
  score: number;
  reasons: string[];
}

export interface WorkThread {
  id: string;
  projectId: string;
  projectLabel?: string;
  sessionIds: string[];      // chronological
  links: ThreadLink[];
  apps: string[];
  startedMs: number;
  endedMs: number;
}
