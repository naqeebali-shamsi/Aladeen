import { humanFacts } from './facts.js';
import { compareRates } from './stats.js';
import type { EvidenceCheck, LinkConfidence, SessionFacts, WorkThread } from './types.js';

export interface ToolSwitch {
  projectId: string;
  projectLabel?: string;
  threadId: string;
  from: string;
  to: string;
  fromSession: string;
  toSession: string;
  gapHours: number;
  reason: 'hit-limit' | 'stuck' | 'unknown';
  confidence: LinkConfidence;
  troubleBefore: boolean | null;
  troubleAfter: boolean | null;
}

export interface SwitchReport {
  switches: ToolSwitch[];
  routes: Array<{ from: string; to: string; count: number }>;
  reasons: Record<ToolSwitch['reason'], number>;
  helped: EvidenceCheck;
  markdown: string;
}

function pathConfidence(thread: WorkThread, from: string, to: string): LinkConfidence {
  const queue: Array<{ id: string; confidence: LinkConfidence }> = [{ id: from, confidence: 'high' }];
  const seen = new Set([from]);
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current.id === to) return current.confidence;
    for (const link of thread.links) {
      const next = link.from === current.id ? link.to : link.to === current.id ? link.from : undefined;
      if (!next || seen.has(next)) continue;
      seen.add(next);
      const confidence = current.confidence === 'low' || link.confidence === 'low' ? 'low' : current.confidence === 'medium' || link.confidence === 'medium' ? 'medium' : 'high';
      queue.push({ id: next, confidence });
    }
  }
  return 'low';
}

export function analyzeSwitches(threads: WorkThread[], facts: SessionFacts[]): SwitchReport {
  const sessions = new Map(humanFacts(facts).map(fact => [fact.sessionId, fact]));
  const switches: ToolSwitch[] = [];
  const reasons: SwitchReport['reasons'] = { 'hit-limit': 0, stuck: 0, unknown: 0 };
  const routes: SwitchReport['routes'] = [];
  let beforeHits = 0;
  let afterHits = 0;
  let paired = 0;
  for (const thread of threads) {
    for (let i = 1; i < thread.sessionIds.length; i++) {
      const before = sessions.get(thread.sessionIds[i - 1]);
      const after = sessions.get(thread.sessionIds[i]);
      if (!before || !after || before.app === after.app) continue;
      const reason = before.hitLimit ? 'hit-limit' : before.judgeable && before.trouble ? 'stuck' : 'unknown';
      const troubleBefore = before.judgeable ? before.trouble : null;
      const troubleAfter = after.judgeable ? after.trouble : null;
      if (troubleBefore !== null && troubleAfter !== null) {
        paired++;
        if (troubleBefore) beforeHits++;
        if (troubleAfter) afterHits++;
      }
      reasons[reason]++;
      const route = routes.find(item => item.from === before.app && item.to === after.app);
      if (route) route.count++;
      else routes.push({ from: before.app, to: after.app, count: 1 });
      switches.push({ projectId: thread.projectId, projectLabel: thread.projectLabel, threadId: thread.id, from: before.app, to: after.app, fromSession: before.sessionId, toSession: after.sessionId, gapHours: Math.max(0, (after.startedMs! - (before.endedMs ?? before.startedMs!)) / 3_600_000), reason, confidence: pathConfidence(thread, before.sessionId, after.sessionId), troubleBefore, troubleAfter });
    }
  }
  routes.sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const helped = compareRates({ hits: beforeHits, total: paired }, { hits: afterHits, total: paired });
  const evidence = helped.status === 'supported'
    ? `Trouble before and after switching differs (${beforeHits}/${paired} before, ${afterHits}/${paired} after); this does not establish causation.`
    : `Not enough evidence yet to say whether trouble differs before and after switching (${beforeHits}/${paired} before, ${afterHits}/${paired} after${helped.sessionsNeededPerSide === null ? '' : `; ${helped.sessionsNeededPerSide} sessions per side needed`}).`;
  const markdown = [
    `Switches: ${switches.length}; judgeable pairs: ${paired}/${switches.length}.`,
    `Top routes: ${routes.length ? routes.map(route => `${route.from} -> ${route.to}: ${route.count}/${switches.length}`).join(', ') : 'none'}.`,
    `Reasons: hit-limit ${reasons['hit-limit']}/${switches.length}, stuck ${reasons.stuck}/${switches.length}, unknown ${reasons.unknown}/${switches.length}. Preference cannot be read from logs.`,
    evidence,
    'People often switch after a bad session, so some improvement would be expected even if switching did nothing.',
  ].join('\n');
  return { switches, routes, reasons, helped, markdown };
}
