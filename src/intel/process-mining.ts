import { humanFacts, lengthBucket } from './facts.js';
import { compareRates, mantelHaenszel, type Stratum } from './stats.js';
import type { Activity, Rate, SessionFacts, TaskType } from './types.js';

export interface ProcessReport {
  sessions: number;
  transitions: Array<{ from: Activity; to: Activity; count: number; smooth: number; troubled: number }>;
  variants: Array<{ path: Activity[]; sessions: number; trouble: Rate }>;
  reworkLoops: Array<{ loop: Activity[]; sessions: number; repeats: number; trouble: Rate }>;
  markdown: string;
}

function phases(activity: Activity[]): Activity[] {
  const result: Activity[] = [];
  for (const phase of activity) {
    if (phase !== 'other' && result[result.length - 1] !== phase) result.push(phase);
  }
  return result;
}

function cycleLength(path: Activity[], start: number, length: number): number {
  let repeats = 1;
  while (start + (repeats + 1) * length <= path.length &&
    path.slice(start, start + length).every((phase, i) => phase === path[start + repeats * length + i])) {
    repeats++;
  }
  return repeats;
}

function coarsePhases(path: Activity[]): Activity[] {
  const result = new Set<Activity>();
  for (const phase of path) {
    if (phase === 'read' || phase === 'search' || phase === 'web') result.add('read');
    else if (phase === 'test' || phase === 'build') result.add('test');
    else if (phase === 'plan' || phase === 'edit' || phase === 'delegate') result.add(phase);
  }
  return [...result];
}

export function mineProcesses(facts: SessionFacts[], opts?: { taskType?: TaskType }): ProcessReport {
  const sessions = humanFacts(facts).filter(f => f.judgeable && f.activity.length > 0 && (!opts?.taskType || f.taskType === opts.taskType));
  const transitions = new Map<string, ProcessReport['transitions'][number]>();
  const variants = new Map<string, ProcessReport['variants'][number]>();
  const loops = new Map<string, ProcessReport['reworkLoops'][number]>();
  const membership = new Map<SessionFacts, Set<string>>();
  for (const session of sessions) {
    const seenTransitions = new Set<string>();
    for (let i = 1; i < session.activity.length; i++) {
      const from = session.activity[i - 1];
      const to = session.activity[i];
      const key = `${from}|${to}`;
      const item = transitions.get(key) ?? { from, to, count: 0, smooth: 0, troubled: 0 };
      item.count++;
      if (!seenTransitions.has(key)) {
        if (session.trouble) item.troubled++; else item.smooth++;
        seenTransitions.add(key);
      }
      transitions.set(key, item);
    }
    const path = phases(session.activity);
    const variant = coarsePhases(path);
    if (variant.length) {
      const variantKey = variant.join('|');
      const group = variants.get(variantKey) ?? { path: variant, sessions: 0, trouble: { hits: 0, total: 0 } };
      group.sessions++;
      group.trouble.total++;
      if (session.trouble) group.trouble.hits++;
      variants.set(variantKey, group);
    }

    const sessionLoops = new Map<string, { loop: Activity[]; repeats: number }>();
    for (let size = 2; size <= 3; size++) {
      for (let i = 0; i + size * 2 <= path.length;) {
        const loop = path.slice(i, i + size);
        const repeats = cycleLength(path, i, size);
        if (repeats >= 2 && loop.includes('edit')) {
          const rotations = loop.flatMap((phase, index) => phase === 'edit' ? [[...loop.slice(index), ...loop.slice(0, index)]] : []);
          rotations.sort((a, b) => a.join('|').localeCompare(b.join('|')));
          const canonical = rotations[0];
          const key = canonical.join('|');
          const existing = sessionLoops.get(key);
          if (existing) existing.repeats += repeats;
          else sessionLoops.set(key, { loop: canonical, repeats });
          i += size * repeats;
        } else i++;
      }
    }
    membership.set(session, new Set(sessionLoops.keys()));
    for (const [key, found] of sessionLoops) {
      const item = loops.get(key) ?? { loop: found.loop, sessions: 0, repeats: 0, trouble: { hits: 0, total: 0 } };
      item.sessions++;
      item.repeats += found.repeats;
      item.trouble.total++;
      if (session.trouble) item.trouble.hits++;
      loops.set(key, item);
    }
  }
  const rankedVariants = [...variants.values()].sort((a, b) => b.sessions - a.sessions || a.path.join('|').localeCompare(b.path.join('|'))).slice(0, 10);
  const rankedLoops = [...loops.values()].sort((a, b) => b.sessions - a.sessions || b.repeats - a.repeats || a.loop.join('|').localeCompare(b.loop.join('|'))).slice(0, 10);
  const lines = [`Sessions with activity: ${sessions.length}.`];
  if (sessions.length < 10) lines.push('Not enough sessions yet: at least 10 are needed.');
  if (rankedVariants[0]) lines.push(`Most common path: ${rankedVariants[0].path.join(' -> ')} (${rankedVariants[0].sessions}/${sessions.length} sessions).`);
  for (const loop of rankedLoops) lines.push(`Loop ${[...loop.loop, loop.loop[0]].join(' -> ')}: ${loop.sessions}/${sessions.length} sessions, ${loop.repeats} repetitions; trouble in ${loop.trouble.hits}/${loop.trouble.total} sessions with this loop.`);
  lines.push('Long sessions naturally contain more loops, which is why similar-length sessions are compared.');
  if (rankedLoops[0]) {
    const top = rankedLoops[0];
    const totalTrouble = sessions.filter(s => s.trouble).length;
    const without = { hits: totalTrouble - top.trouble.hits, total: sessions.length - top.sessions };
    const strata = new Map<string, Stratum>();
    for (const session of sessions) {
      const key = JSON.stringify([session.taskType, lengthBucket(session)]);
      const stratum = strata.get(key) ?? { aHits: 0, aTotal: 0, bHits: 0, bTotal: 0 };
      if (membership.get(session)!.has(top.loop.join('|'))) {
        stratum.bTotal++;
        if (session.trouble) stratum.bHits++;
      } else {
        stratum.aTotal++;
        if (session.trouble) stratum.aHits++;
      }
      strata.set(key, stratum);
    }
    const result = mantelHaenszel([...strata.values()]);
    const check = compareRates(without, top.trouble, { pValue: result.pValue ?? 1 });
    if (result.pValue === null) { check.pValue = null; check.status = 'not-enough-evidence'; }
    const rates = `Trouble with the top loop: ${top.trouble.hits}/${top.trouble.total}; without it: ${without.hits}/${without.total}.`;
    if (check.status === 'supported') lines.push(`${rates} Trouble rates differ between sessions with and without this loop.`);
    else if (check.status === 'no-difference') lines.push(`${rates} No clear difference seen.`);
    else {
      const target = check.sessionsNeededPerSide === null ? null : Math.max(10, check.sessionsNeededPerSide);
      lines.push(`${rates} Not enough evidence yet to tell whether rates differ.${target === null ? '' : ` About ${Math.max(0, target - without.total)} sessions without and ${Math.max(0, target - top.trouble.total)} with the loop are still needed.`}`);
    }
  } else lines.push('No repeated edit loops were observed.');
  return { sessions: sessions.length, transitions: [...transitions.values()].sort((a, b) => b.count - a.count || `${a.from}|${a.to}`.localeCompare(`${b.from}|${b.to}`)), variants: rankedVariants, reworkLoops: rankedLoops, markdown: lines.join('\n') };
}
