import { humanFacts, lengthBucket } from './facts.js';
import { compareRates, holm, mantelHaenszel, ndcgAtK, seededRandom, type Stratum } from './stats.js';
import { PRACTICES, type EvidenceCheck, type EvidenceStatus, type PracticeId, type Rate, type SessionFacts } from './types.js';

export interface TransferReport {
  projects: number;
  heldOut: Array<{ projectId: string; label?: string; sessions: number }>;
  practices: Array<{ practice: PracticeId; check: EvidenceCheck; directionAgreement: Rate }>;
  patterns: { ndcg: number; baselineNdcg: number; pValue: number | null };
  status: EvidenceStatus;
  reason: string;
}

export function generalizePattern(key: string): string | null {
  if (key.startsWith('edit-loop|')) return 'edit-loop';
  if (/[\\/]/.test(key) || /(?:^|\|)[^|]*\.[^|.]+$/.test(key)) return null;
  return key;
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function patternCounts(facts: SessionFacts[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const fact of facts) {
    const patterns = new Set(fact.patterns.map(generalizePattern).filter((key): key is string => key !== null));
    for (const key of patterns) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function stratum(facts: SessionFacts[], practice: PracticeId): Stratum {
  const result: Stratum = { aHits: 0, aTotal: 0, bHits: 0, bTotal: 0 };
  for (const fact of facts) {
    const used = fact.practices[practice];
    if (used === undefined) continue;
    if (used) {
      result.bTotal++;
      if (fact.trouble) result.bHits++;
    } else {
      result.aTotal++;
      if (fact.trouble) result.aHits++;
    }
  }
  return result;
}

function groupStrata(facts: SessionFacts[], practice: PracticeId, group: (fact: SessionFacts) => string): Stratum[] {
  const groups = new Map<string, SessionFacts[]>();
  for (const fact of facts) {
    const key = group(fact);
    const members = groups.get(key) ?? [];
    members.push(fact);
    groups.set(key, members);
  }
  return [...groups.values()].map((members) => stratum(members, practice));
}

export function runTransferTest(facts: SessionFacts[], opts: { minProjects?: number; minSessionsPerProject?: number } = {}): TransferReport {
  const minProjects = opts.minProjects ?? 5;
  const minSessions = opts.minSessionsPerProject ?? 8;
  const grouped = new Map<string, SessionFacts[]>();
  for (const fact of humanFacts(facts)) {
    if (!fact.judgeable || !fact.projectId) continue;
    const members = grouped.get(fact.projectId) ?? [];
    members.push(fact);
    grouped.set(fact.projectId, members);
  }
  const projects = [...grouped.entries()].filter(([, members]) => members.length >= minSessions)
    .sort(([a], [b]) => a.localeCompare(b));
  const heldOut = projects.map(([projectId, members]) => ({
    projectId, label: members.find((fact) => fact.projectLabel)?.projectLabel, sessions: members.length,
  }));
  const random = seededRandom(JSON.stringify(projects.map(([id, members]) => [id, members.map((f) => f.sessionId).sort()])));
  const gains = projects.map(([, members]) => patternCounts(members));
  const rankings = gains.map((_, held) => {
    const counts = new Map<string, number>();
    gains.forEach((other, index) => {
      if (index === held) return;
      for (const [key, count] of other) counts.set(key, (counts.get(key) ?? 0) + count);
    });
    return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b));
  });
  const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const ndcg = mean(rankings.map((ranked, i) => ndcgAtK(ranked, gains[i]!, 5)));
  const permutations = 500;
  let baseline = 0;
  let extreme = 0;
  for (let n = 0; n < permutations; n++) {
    const score = mean(rankings.map((ranked, i) => ndcgAtK(shuffled(ranked, random), gains[i]!, 5)));
    baseline += score;
    if (score >= ndcg) extreme++;
  }
  const patterns = { ndcg, baselineNdcg: baseline / permutations, pValue: projects.length >= 2 ? (extreme + 1) / (permutations + 1) : null };
  const practiceData = PRACTICES.map((practice) => {
    const agreement: Rate = { hits: 0, total: 0 };
    const strata: Stratum[] = [];
    projects.forEach(([, heldFacts], held) => {
      const training = projects.flatMap(([, members], i) => i === held ? [] : members);
      const direction = mantelHaenszel(groupStrata(training, practice, (fact) => JSON.stringify([fact.app, lengthBucket(fact)]))).riskDifference;
      const heldStrata = groupStrata(heldFacts, practice, (fact) => lengthBucket(fact))
        .filter((s) => s.aTotal > 0 && s.bTotal > 0);
      if (!heldStrata.length) return;
      strata.push(...heldStrata);
      const heldDifference = mantelHaenszel(heldStrata).riskDifference;
      agreement.total++;
      if (heldDifference !== null && heldDifference !== 0 && direction !== null && direction !== 0 && Math.sign(direction) === Math.sign(heldDifference)) agreement.hits++;
    });
    const a = { hits: 0, total: 0 };
    const b = { hits: 0, total: 0 };
    for (const s of strata) {
      a.hits += s.aHits; a.total += s.aTotal;
      b.hits += s.bHits; b.total += s.bTotal;
    }
    const result = mantelHaenszel(strata);
    return { practice, agreement, a, b, pValue: result.pValue, difference: result.riskDifference };
  });
  const adjusted = holm(practiceData.map((item) => item.pValue ?? 1));
  const practices = practiceData.map((item, i) => {
    const check = compareRates(item.a, item.b, { pValue: adjusted[i]! });
    const rawDifference = check.difference;
    const unclear = rawDifference !== null && item.difference !== null
      && Math.sign(rawDifference) !== Math.sign(item.difference);
    if (item.pValue === null) check.pValue = null;
    if (item.pValue === null || unclear || (check.status === 'supported'
      && (item.agreement.total < minProjects || item.agreement.hits <= item.agreement.total / 2))) {
      check.status = 'not-enough-evidence';
      check.reason = unclear ? 'the comparison is unclear because the sessions differ too much'
        : `Not enough evidence yet: ${item.agreement.total} comparable held-out projects, ${minProjects} required, with agreement in a majority.`;
    }
    return { practice: item.practice, check, directionAgreement: item.agreement, stratifiedDifference: item.difference, unclear };
  });
  const winner = practices.find(({ check, directionAgreement, stratifiedDifference }) => check.status === 'supported'
    && stratifiedDifference !== null && stratifiedDifference < 0
    && directionAgreement.total >= minProjects && directionAgreement.hits / directionAgreement.total > 0.5);
  let status: EvidenceStatus;
  let reason: string;
  if (projects.length < minProjects) {
    status = 'not-enough-evidence';
    reason = `Need ${minProjects - projects.length} more eligible projects with at least ${minSessions} judgeable human sessions each (${projects.length}/${minProjects} projects). The most comparable practice has ${Math.max(...practices.map(({ directionAgreement }) => directionAgreement.total))} comparable held-out projects.`;
  } else if (winner) {
    status = 'supported';
    reason = `${winner.practice} goes with less trouble and agrees in ${winner.directionAgreement.hits}/${winner.directionAgreement.total} comparable held-out projects.`;
  } else if (practices.some(({ unclear }) => unclear)) {
    status = 'not-enough-evidence';
    reason = `The comparison is unclear because the sessions differ too much. The most comparable practice has ${Math.max(...practices.map(({ directionAgreement }) => directionAgreement.total))} comparable held-out projects.`;
  } else if (practices.some(({ check }) => check.status === 'supported' || check.status === 'no-difference')) {
    status = 'no-difference';
    reason = `No practice has both supported lower trouble and matching direction in a majority of comparable held-out projects. The most comparable practice has ${Math.max(...practices.map(({ directionAgreement }) => directionAgreement.total))} comparable held-out projects.`;
  } else {
    status = 'not-enough-evidence';
    reason = `No practice has enough evidence of lower trouble and matching direction across held-out projects; the most comparable practice has ${Math.max(...practices.map(({ directionAgreement }) => directionAgreement.total))} comparable held-out projects, and ${minProjects} are needed.`;
  }
  return { projects: projects.length, heldOut, practices: practices.map(({ practice, check, directionAgreement }) => ({ practice, check, directionAgreement })), patterns, status, reason };
}

export function formatTransfer(r: TransferReport): string {
  const verdict = r.status === 'supported' ? 'Supported' : r.status === 'no-difference' ? 'No transferable practice established' : 'Not enough evidence yet';
  const lines = [`${verdict}: ${r.reason}`, `Eligible projects: ${r.projects}.`,
    `Pattern ranking NDCG@5: ${r.patterns.ndcg.toFixed(3)}; shuffled baseline: ${r.patterns.baselineNdcg.toFixed(3)}; permutation p: ${r.patterns.pValue === null ? 'unavailable' : r.patterns.pValue.toFixed(3)}.`];
  for (const { practice, check, directionAgreement } of r.practices) {
    const status = check.reason === 'the comparison is unclear because the sessions differ too much' ? check.reason : check.status === 'supported' ? 'supported' : check.status === 'no-difference' ? 'no clear difference seen' : 'not enough evidence yet';
    const target = check.sessionsNeededPerSide === null ? null : Math.max(10, check.sessionsNeededPerSide);
    const needed = check.status === 'not-enough-evidence' && target !== null
      ? `; about ${Math.max(0, target - check.a.total)} without and ${Math.max(0, target - check.b.total)} with the practice still needed` : '';
    lines.push(`${practice}: ${status}; trouble without ${check.a.hits}/${check.a.total}, with ${check.b.hits}/${check.b.total}; direction agreement ${directionAgreement.hits}/${directionAgreement.total} projects${needed}.`);
  }
  return lines.join('\n');
}
