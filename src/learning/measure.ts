import type { SessionFacts } from '../intel/types.js';
import { detectDrift } from '../intel/drift.js';
import { fisherExact, holm, sessionsNeeded } from '../intel/stats.js';
import { KNOWN_AGENT_CLIS } from '../observability/agent-clis.js';
import type { Lesson, Measurement, MeasurementVerdict } from './lesson.js';

// Recurrence measurement — the step that turns an actuated lesson into a
// VERIFIED one (or surfaces that it isn't working). Pure: no I/O, clock
// injected.
//
// The question it answers, honestly: after this lesson's guardrail went into
// AGENTS.md at time T, did its failure shape recur in a SMALLER fraction of
// sessions than before T? We split every timestamped session into a
// pre-actuation and post-actuation window by its own clock, and compare the
// fraction of eligible sessions exhibiting the lesson's candidateKey. Only
// exact known project identity and observed providers are eligible; universal
// provider scope never grants cross-project authority.
//
// This is OBSERVATIONAL, not a controlled experiment. Three honesty rules are
// baked in and must survive downstream rendering:
//   1. Always carry denominators (preSessions / postSessions). A rate with no
//      sample size is a lie.
//   2. Never claim causation. The shape was actuated because it was common, so
//      regression to the mean alone predicts some drop; session mix also drifts
//      for reasons unrelated to the guardrail.
//   3. Improvement requires a material, statistically supported drop without
//      detected session-mix drift. Batch comparisons use Holm adjustment.
//      Verified status is withdrawn when evidence no longer supports it.

export interface MeasureParams {
  // Below this many post-actuation sessions, refuse to judge.
  minPostSessions: number;
  // Relative reduction (preRate-postRate)/preRate at/above which we call it
  // improved. 0.5 = "the shape now recurs in at most half as many sessions."
  improveThreshold: number;
  // Post rate must exceed pre rate by at least this relative margin to count
  // as regressed (a noise band so tiny upticks read as unchanged).
  regressMargin: number;
}

export const DEFAULT_MEASURE_PARAMS: MeasureParams = {
  minPostSessions: 5,
  improveThreshold: 0.5,
  regressMargin: 0.05,
};

// One ingested session, reduced to what measurement needs: when it happened
// and which lesson shapes it exhibited. Built by learn.ts from the same
// detector pass that feeds consolidation, so the candidateKeys here are
// exactly the keys consolidate.ts dedups on.
export interface SessionObservation {
  sessionId: string;
  // Epoch ms from trace.endedAt ?? trace.startedAt, or null when the source
  // carried no clock (those sessions can't be windowed and are excluded).
  timestampMs: number | null;
  candidateKeys: Set<string>;
  // Identity is explicit: missing project/provider observations cannot supply
  // evidence that a project-specific rule helped.
  projectId?: string;
  agentCli?: string;
  // When available, detect sessions that began before actuation and ended
  // afterward. They were not exposed to the rule for the entire session.
  startedAtMs?: number | null;
  facts?: SessionFacts;
}

// Measure one lesson. Returns null when the lesson has not been actuated
// (nothing to measure against) or its appliedAt is unparseable.
export function measureLesson(
  lesson: Pick<Lesson, 'candidateKey' | 'actuation' | 'scope'>,
  observations: SessionObservation[],
  now: Date,
  params: MeasureParams = DEFAULT_MEASURE_PARAMS,
): Measurement | null {
  if (!lesson.actuation) return null;
  const appliedMs = Date.parse(lesson.actuation.appliedAt);
  if (Number.isNaN(appliedMs)) return null;

  let preSessions = 0;
  let preExhibiting = 0;
  let postSessions = 0;
  let postExhibiting = 0;
  let excludedNoTimestamp = 0;
  let excludedScope = 0;
  let duplicateObservations = 0;
  const preFacts: SessionFacts[] = [];
  const postFacts: SessionFacts[] = [];
  let allHaveFacts = true;

  // Identical copies count once. A conflicting duplicate makes the entire
  // session unusable, so input ordering cannot decide which version wins.
  const sessions = new Map<string, { observation: SessionObservation; count: number; conflict: boolean }>();
  for (const observation of observations) {
    const existing = sessions.get(observation.sessionId);
    if (!existing) sessions.set(observation.sessionId, { observation, count: 1, conflict: false });
    else {
      existing.count += 1;
      existing.conflict ||= !sameObservation(existing.observation, observation);
    }
  }

  const knownProject = typeof lesson.scope.projectId === 'string'
    && /^project:[a-f0-9]{64}$/.test(lesson.scope.projectId);
  for (const { observation: obs, count, conflict } of sessions.values()) {
    // Count records excluded by deduplication, including every record of a
    // conflicting group rather than pretending its first record was trusted.
    duplicateObservations += conflict ? count : count - 1;
    if (conflict) continue;
    if (!obs.sessionId.trim() || !knownProject || obs.projectId !== lesson.scope.projectId
      || !obs.agentCli || !KNOWN_AGENT_CLIS.has(obs.agentCli) || !lesson.scope.agentClis.includes(obs.agentCli)) {
      excludedScope += 1;
      continue;
    }
    const timestamp = obs.timestampMs;
    const started = obs.startedAtMs;
    if (timestamp === null || !Number.isFinite(timestamp) || timestamp > now.getTime()
      || (started !== undefined && started !== null && (
        !Number.isFinite(started) || started > timestamp || started > now.getTime()
        || (started < appliedMs && timestamp >= appliedMs)
      ))) {
      // Includes absent, invalid, future and baseline-straddling clocks. An
      // unusable clock must not silently become a clean post-rule session.
      excludedNoTimestamp += 1;
      continue;
    }
    const exhibits = obs.candidateKeys.has(lesson.candidateKey);
    if (!obs.facts) allHaveFacts = false;
    if (timestamp < appliedMs) {
      if (obs.facts) preFacts.push(obs.facts);
      preSessions += 1;
      if (exhibits) preExhibiting += 1;
    } else {
      if (obs.facts) postFacts.push(obs.facts);
      postSessions += 1;
      if (exhibits) postExhibiting += 1;
    }
  }

  const preRate = preSessions > 0 ? preExhibiting / preSessions : 0;
  const postRate = postSessions > 0 ? postExhibiting / postSessions : 0;
  const relativeReduction = preRate > 0 ? (preRate - postRate) / preRate : undefined;

  const pValue = preSessions && postSessions
    ? fisherExact(preExhibiting, preSessions, postExhibiting, postSessions)
    : null;
  const target = preRate > 0 ? sessionsNeeded(preRate, preRate / 2) : null;
  const needed = target === null ? null : Math.max(0, target - preSessions) + Math.max(0, target - postSessions);
  const family = (facts: SessionFacts[]) => facts.map((fact) => ({
    ...fact,
    model: fact.model?.replace(/[-_.]20\d{2}(?:[-_.]?\d{2}){2}(?=$|[-_.])/g, '').replace(/(\d+)[.-]\d+(?=$|[-_.])/g, '$1'),
  }));
  const driftedDimensions = allHaveFacts
    ? detectDrift(family(preFacts), family(postFacts), { dimensions: ['app', 'provider', 'model', 'taskType'] })
      .findings.filter((finding) => finding.drifted).map((finding) => finding.dimension)
    : [];

  const measurement: Measurement = {
    computedAt: now.toISOString(),
    appliedAt: lesson.actuation.appliedAt,
    preSessions,
    preExhibiting,
    preRate,
    postSessions,
    postExhibiting,
    postRate,
    relativeReduction,
    excludedNoTimestamp,
    excludedScope,
    duplicateObservations,
    pValue,
    sessionsNeeded: needed,
    driftedDimensions,
    verdict: 'insufficient-data',
  };
  measurement.verdict = classify(measurement, params);
  return measurement;
}

function sameObservation(a: SessionObservation, b: SessionObservation): boolean {
  return a.projectId === b.projectId && a.agentCli === b.agentCli
    && Object.is(a.timestampMs, b.timestampMs)
    && Object.is(a.startedAtMs ?? null, b.startedAtMs ?? null)
    && (a.facts === undefined) === (b.facts === undefined)
    && (!a.facts || !b.facts || (
      a.facts.app === b.facts.app && a.facts.provider === b.facts.provider
      && a.facts.model === b.facts.model && a.facts.taskType === b.facts.taskType
    ))
    && a.candidateKeys.size === b.candidateKeys.size
    && [...a.candidateKeys].every((key) => b.candidateKeys.has(key));
}

function classify(m: Measurement, params: MeasureParams): MeasurementVerdict {
  if (m.postSessions < params.minPostSessions || m.preSessions === 0) return 'insufficient-data';
  const significant = m.pValue != null && m.pValue < 0.05;
  if (m.postRate > m.preRate * (1 + params.regressMargin) && significant) return 'regressed';
  if (m.driftedDimensions?.length) return 'not-comparable';
  if (m.preRate === 0) {
    if (m.postRate === 0) return 'unchanged';
    return 'insufficient-data';
  }
  if (m.relativeReduction !== undefined && m.relativeReduction >= params.improveThreshold && significant) return 'improved';
  return m.sessionsNeeded != null && m.sessionsNeeded > 0 ? 'insufficient-data' : 'unchanged';
}

export interface MeasureResult {
  lessons: Lesson[];
  measured: number;   // lessons that got a measurement this pass
  verified: number;   // actuated -> verified transitions this pass
}

// Attach measurement to every actuated/verified lesson and flip actuated ->
// verified where the evidence supports it. Mutates clones, mirroring
// consolidate.ts's contract (learn.ts owns persistence).
export function measureLessons(
  lessons: Lesson[],
  observations: SessionObservation[],
  now: Date,
  params: MeasureParams = DEFAULT_MEASURE_PARAMS,
): MeasureResult {
  const nowIso = now.toISOString();
  let measured = 0;
  let verified = 0;

  const measurements = lessons.map((lesson) => measureLesson(lesson, observations, now, params));
  const testable = measurements.filter((m): m is Measurement => m !== null && m.pValue != null);
  const adjusted = holm(testable.map((m) => m.pValue!));
  for (let i = 0; i < testable.length; i += 1) {
    testable[i].pValue = adjusted[i];
    testable[i].verdict = classify(testable[i], params);
  }

  const out = lessons.map((lesson, index) => {
    const measurement = measurements[index];
    if (!measurement) return lesson;

    const next: Lesson = structuredClone(lesson);
    next.measurement = measurement;
    measured += 1;

    if (measurement.verdict === 'improved' && next.status === 'actuated') {
      next.revisions.push({ at: nowIso, change: 'status:actuated->verified' });
      next.status = 'verified';
      verified += 1;
    } else if (measurement.verdict !== 'improved' && next.status === 'verified') {
      next.revisions.push({ at: nowIso, change: 'status:verified->actuated' });
      next.status = 'actuated';
    }
    return next;
  });

  return { lessons: out, measured, verified };
}

export function formatMeasurement(m: Measurement): string {
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const exclusions = [
    m.excludedNoTimestamp > 0 ? `${m.excludedNoTimestamp} session(s) had unusable timing` : '',
    (m.excludedScope ?? 0) > 0 ? `${m.excludedScope} session(s) outside known project/provider scope` : '',
    (m.duplicateObservations ?? 0) > 0 ? `${m.duplicateObservations} duplicate/conflicting observation(s)` : '',
  ].filter(Boolean);
  const excluded = exclusions.length > 0 ? `; excluded: ${exclusions.join('; ')}` : '';
  if (m.verdict === 'insufficient-data') {
    const needed = m.sessionsNeeded != null && m.sessionsNeeded > 0
      ? `, about ${m.sessionsNeeded.toLocaleString('en-US')} more sessions needed to detect a halving` : '';
    return `not enough evidence yet: ${m.postSessions} sessions since ${m.appliedAt.slice(0, 10)}${needed}${excluded}`;
  }
  if (m.verdict === 'not-comparable') {
    return `not comparable: ${(m.driftedDimensions ?? []).join(', ')} changed since the rule was added${excluded}`;
  }
  // relativeReduction > 0 means the shape recurred LESS after actuation; < 0
  // means MORE. Spell out the direction rather than leaning on a sign that
  // collides with the usual "negative = bad" reading.
  const change = m.relativeReduction === undefined
    ? ''
    : m.relativeReduction >= 0
      ? ` (${Math.round(m.relativeReduction * 100)}% less often)`
      : ` (${Math.abs(Math.round(m.relativeReduction * 100))}% more often)`;
  // The improved/verified path is the one most likely to be over-read as proof.
  // Surface the regression-to-mean caveat wherever the verdict renders, not just
  // in source comments — a common shape drops by reverting to its mean alone.
  const tail = m.verdict === 'improved'
    ? ' · observational, not causal (common shapes regress to the mean)'
    : ' · observational';
  return `measured: shape in ${pct(m.preRate)} of ${m.preSessions} pre-actuation session(s) → `
    + `${pct(m.postRate)} of ${m.postSessions} post${change}${excluded} · ${m.verdict}${tail}`;
}
