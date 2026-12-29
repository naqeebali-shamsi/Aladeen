import { humanFacts } from './facts.js';
import { PROMPT_PRACTICES, type PracticeId, type SessionFacts } from './types.js';

export interface SkillState {
  practice: PracticeId;
  opportunities: number;
  used: number;
  mastery: number | null;
  status: 'not-enough-evidence' | 'learning' | 'mastered';
}

// Conventional starting values, not fitted to these sessions. The guess rate
// also accounts for single-request being easy to satisfy by accident.
const INITIAL = 0.3;
const TRANSITION = 0.1;
const GUESS = 0.2;
const SLIP = 0.1;

export function traceSkills(facts: SessionFacts[]): SkillState[] {
  const sessions = humanFacts(facts).slice().sort((a, b) => {
    if (a.startedMs === null && b.startedMs !== null) return 1;
    if (b.startedMs === null && a.startedMs !== null) return -1;
    return (a.startedMs ?? 0) - (b.startedMs ?? 0) || a.sessionId.localeCompare(b.sessionId);
  });
  return PROMPT_PRACTICES.map(practice => {
    let mastery = INITIAL;
    let used = 0;
    const observations: boolean[] = [];
    for (const session of sessions) {
      const correct = session.practices[practice];
      if (correct === undefined) continue;
      observations.push(correct);
      if (correct) used++;
      const learnedLikelihood = correct ? 1 - SLIP : SLIP;
      const unlearnedLikelihood = correct ? GUESS : 1 - GUESS;
      const posterior = mastery * learnedLikelihood / (mastery * learnedLikelihood + (1 - mastery) * unlearnedLikelihood);
      mastery = posterior + (1 - posterior) * TRANSITION;
    }
    const opportunities = observations.length;
    const status = opportunities < 5 ? 'not-enough-evidence'
      : opportunities >= 10 && mastery >= 0.95 && observations.slice(-10).filter(Boolean).length >= 8 ? 'mastered'
        : 'learning';
    return { practice, opportunities, used, mastery: opportunities < 5 ? null : mastery, status };
  });
}
