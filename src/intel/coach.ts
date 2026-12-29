import { humanFacts, lengthBucket } from './facts.js';
import { practiceTip } from './experiments.js';
import { traceSkills, type SkillState } from './skills.js';
import { compareRates, holm, mantelHaenszel, type Stratum } from './stats.js';
import { PRACTICES, PROMPT_PRACTICES, type EvidenceCheck, type PracticeId, type Rate, type SessionFacts, type TaskType } from './types.js';

export interface CoachReport {
  humanSessions: number;
  judgeable: number;
  excluded: { script: number; subagent: number; unknown: number };
  habits: Array<{ practice: PracticeId; used: Rate; check: EvidenceCheck }>;
  recurring: Array<{ taskType: TaskType; label: string; sessions: number; projects: number; apps: string[]; trouble: Rate }>;
  skills: SkillState[];
  suggested: { practice: PracticeId; why: string } | null;
  markdown: string;
}

const STOPWORDS = new Set('about after again also among and are because been before being between both can could each first following for from have into just like make more must need only other out please some than that the their them then there these they this those through under using very want what when where which while will with would your user request files file agent agents team work code project repo https github session local read start content change machine folder context brief report actual actually different single failed tasks write best issue issues store over take help based create current currently everything something really right check sure thing things'.split(' '));

const PRACTICE_NAMES: Record<PracticeId, string> = {
  'names-file': 'Names the file',
  'states-done-criteria': 'Says what done looks like',
  'gives-context': 'Gives context',
  'single-request': 'One request at a time',
  'explore-before-edit': 'Explores before editing',
  'plan-first': 'Plans first',
  'verify-after-edit': 'Checks after editing',
};

const PRACTICE_ACTIONS: Record<PracticeId, string> = {
  'names-file': 'Naming the file',
  'states-done-criteria': 'Saying what done looks like',
  'gives-context': 'Giving context',
  'single-request': 'Making one request at a time',
  'explore-before-edit': 'Exploring before editing',
  'plan-first': 'Planning first',
  'verify-after-edit': 'Checking the change after editing',
};

function words(ask: string | undefined): Set<string> {
  return new Set((ask?.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((word) => !STOPWORDS.has(word)));
}

function recurringWork(facts: SessionFacts[]): CoachReport['recurring'] {
  const tokens = facts.map((fact) => words(fact.ask));
  const global = new Map<string, number>();
  for (const set of tokens) for (const word of set) global.set(word, (global.get(word) ?? 0) + 1);
  const candidates: Array<{ taskType: TaskType; pair: string[]; indices: number[] }> = [];
  for (const taskType of new Set(facts.map((fact) => fact.taskType))) {
    const counts = new Map<string, number>();
    facts.forEach((fact, i) => {
      if (fact.taskType === taskType) for (const word of tokens[i]) counts.set(word, (counts.get(word) ?? 0) + 1);
    });
    const eligible = [...counts.keys()].filter((word) => counts.get(word)! >= 3 && global.get(word)! < facts.length / 2)
      .sort((a, b) => global.get(a)! - global.get(b)! || a.localeCompare(b));
    for (let i = 0; i < eligible.length; i++) for (let j = i + 1; j < eligible.length; j++) {
      const pair = [eligible[i], eligible[j]];
      const indices = facts.flatMap((fact, index) => fact.taskType === taskType && pair.every((word) => tokens[index].has(word)) ? [index] : []);
      if (indices.length >= 4 && indices.length >= 0.6 * Math.min(global.get(pair[0])!, global.get(pair[1])!)) candidates.push({ taskType, pair, indices });
    }
  }
  candidates.sort((a, b) => b.indices.length - a.indices.length ||
    (global.get(a.pair[0])! + global.get(a.pair[1])!) - (global.get(b.pair[0])! + global.get(b.pair[1])!) ||
    a.taskType.localeCompare(b.taskType) || a.pair.join(' ').localeCompare(b.pair.join(' ')));
  const assigned = new Set<number>();
  const result: CoachReport['recurring'] = [];
  for (const candidate of candidates) {
    const indices = candidate.indices.filter((index) => !assigned.has(index));
    const days = new Set(indices.flatMap((index) => facts[index].startedMs === null ? [] : [new Date(facts[index].startedMs!).toISOString().slice(0, 10)]));
    if (indices.length < (candidate.taskType === 'other' ? 5 : 4) || days.size < 2) continue;
    const group = indices.map((index) => facts[index]);
    const judged = group.filter((fact) => fact.judgeable);
    result.push({ taskType: candidate.taskType, label: `${candidate.taskType}: ${candidate.pair.join(' ')}`, sessions: group.length,
      projects: new Set(group.flatMap((fact) => fact.projectId ? [fact.projectId] : [])).size,
      apps: [...new Set(group.map((fact) => fact.app))].sort(),
      trouble: { hits: judged.filter((fact) => fact.trouble).length, total: judged.length } });
    indices.forEach((index) => assigned.add(index));
    if (result.length === 8) break;
  }
  return result;
}

function rateText(rate: Rate): string {
  return `${rate.hits} of ${rate.total}`;
}

export function buildCoachReport(facts: SessionFacts[]): CoachReport {
  const human = humanFacts(facts);
  const excluded = { script: 0, subagent: 0, unknown: 0 };
  for (const fact of facts) {
    if (fact.parentSessionId || fact.initiator === 'subagent') excluded.subagent++;
    else if (fact.initiator === 'script') excluded.script++;
    else if (fact.initiator === 'unknown') excluded.unknown++;
  }
  const raw = PRACTICES.map((practice) => {
    const applicable = human.filter((fact) => fact.practices[practice] !== undefined);
    const used = { hits: applicable.filter((fact) => fact.practices[practice]).length, total: applicable.length };
    const a: Rate = { hits: 0, total: 0 };
    const b: Rate = { hits: 0, total: 0 };
    const strata = new Map<string, Stratum>();
    for (const fact of applicable) {
      if (!fact.judgeable) continue;
      const withPractice = fact.practices[practice];
      const side = withPractice ? b : a;
      side.total++;
      if (fact.trouble) side.hits++;
      const key = JSON.stringify([fact.app, fact.taskType, lengthBucket(fact)]);
      const stratum = strata.get(key) ?? { aHits: 0, aTotal: 0, bHits: 0, bTotal: 0 };
      if (withPractice) { stratum.bTotal++; if (fact.trouble) stratum.bHits++; }
      else { stratum.aTotal++; if (fact.trouble) stratum.aHits++; }
      strata.set(key, stratum);
    }
    const comparable = [...strata.values()].filter((s) => s.aTotal > 0 && s.bTotal > 0);
    const result = mantelHaenszel(comparable);
    const comparableA = comparable.reduce((sum, s) => sum + s.aTotal, 0);
    const comparableB = comparable.reduce((sum, s) => sum + s.bTotal, 0);
    return { practice, used, a, b, p: result.pValue, difference: result.riskDifference, comparableA, comparableB };
  });
  const corrected = holm(raw.map((item) => item.p ?? 1));
  const habits = raw.map((item, index) => {
    const check = compareRates(item.a, item.b, { pValue: corrected[index] });
    const unclear = check.difference !== null && item.difference !== null
      && Math.sign(check.difference) !== Math.sign(item.difference);
    if (item.p === null) check.pValue = null;
    if (item.p === null || unclear || item.comparableA < 10 || item.comparableB < 10) {
      check.status = 'not-enough-evidence';
      check.reason = unclear ? 'the comparison is unclear because the sessions differ too much'
        : `Not enough evidence yet: ${item.comparableA} without and ${item.comparableB} with the practice in comparable sessions.`;
    }
    return { practice: item.practice, used: item.used, check, stratifiedDifference: item.difference, unclear };
  });
  const skills = traceSkills(human);
  const prompt = new Set<PracticeId>(PROMPT_PRACTICES);
  const choices = habits.filter(({ practice, used, check, stratifiedDifference }) => check.a.total >= 5 && check.b.total >= 5 &&
    stratifiedDifference !== null && stratifiedDifference <= -0.05 + Number.EPSILON && check.b.hits / check.b.total < check.a.hits / check.a.total &&
    used.total > 0 && used.hits / used.total < 0.8 &&
    !skills.some((skill) => skill.practice === practice && skill.status === 'mastered'));
  choices.sort((a, b) => Number(b.check.status === 'supported') - Number(a.check.status === 'supported') ||
    a.stratifiedDifference! - b.stratifiedDifference! || Number(prompt.has(b.practice)) - Number(prompt.has(a.practice)));
  const choice = choices[0];
  const suggested = choice ? { practice: choice.practice, why: `${PRACTICE_ACTIONS[choice.practice]}: ${rateText(choice.check.b)} sessions with it ran into trouble, ${rateText(choice.check.a)} without it. ${choice.check.status === 'supported' ? 'This association is supported, not proof of cause.' : choice.check.status === 'no-difference' ? 'No clear difference seen.' : 'This is a hunch to test, not enough evidence yet.'}` } : null;
  const recurring = recurringWork(human);
  const judgeable = human.filter((fact) => fact.judgeable).length;
  const lines = ['# Your coaching report', '', '## What I looked at',
    `You have ${human.length} human sessions, including ${judgeable} judgeable sessions. Excluded: ${excluded.script} script, ${excluded.subagent} subagent, ${excluded.unknown} unknown.`,
    ...(excluded.unknown ? [`For ${excluded.unknown} sessions Aladeen could not tell who started them.`] : []),
    ...(human.length === 0 ? ['No eligible sessions yet. Import your sessions to start seeing useful patterns.'] : []),
    '', '## What goes well'];
  const good = habits.filter((habit) => habit.check.status === 'supported' && habit.stratifiedDifference !== null && habit.stratifiedDifference < 0);
  if (good.length) for (const habit of good) lines.push(`- ${PRACTICE_ACTIONS[habit.practice]} goes with less trouble: ${rateText(habit.check.b)} with it, ${rateText(habit.check.a)} without it.`);
  else lines.push('There is not enough evidence yet to highlight a habit.');
  lines.push('', '## What to try next');
  if (suggested) lines.push(`${suggested.why} ${practiceTip(suggested.practice)}`, `Start a test with \`aladeen coach start ${suggested.practice}\`.`);
  else lines.push('There is no clear practice to suggest yet. More judgeable sessions can help.');
  lines.push('', '## Recurring work');
  if (recurring.length) for (const group of recurring) lines.push(`- ${group.label}: ${group.sessions} sessions, ${group.projects} projects, apps ${group.apps.join(', ')}, trouble ${rateText(group.trouble)} judgeable sessions.`);
  else lines.push('There is no clear recurring work yet.');
  lines.push('', '## Skills');
  for (const [status, label] of [['mastered', 'Look settled'], ['learning', 'Still forming'], ['not-enough-evidence', 'Too little data']] as const) {
    const names = skills.filter(skill => skill.status === status).map(skill => PRACTICE_ACTIONS[skill.practice].toLowerCase());
    if (names.length) lines.push(`- ${label}: ${names.join(', ')}.`);
  }
  lines.push('', '## Habit table', '', '| Practice | Used / applicable | Trouble without | Trouble with | Status |', '| --- | --- | --- | --- | --- |');
  for (const habit of habits) {
    const status = habit.unclear ? 'the comparison is unclear because the sessions differ too much' : habit.check.status === 'supported' ? 'supported association' : habit.check.status === 'no-difference' ? 'no clear difference seen' : 'not enough evidence yet';
    const target = habit.check.sessionsNeededPerSide === null ? null : Math.max(10, habit.check.sessionsNeededPerSide);
    const missing = target === null ? [] : [
      { count: target - habit.check.a.total, side: 'without it' },
      { count: target - habit.check.b.total, side: 'with it' },
    ].filter(side => side.count > 0);
    const needed = habit.check.status === 'not-enough-evidence' && missing.length
      ? ` (about ${missing.map(side => `${side.count} more sessions ${side.side}`).join(' and ')} needed)` : '';
    lines.push(`| ${PRACTICE_NAMES[habit.practice]} (\`${habit.practice}\`) | ${rateText(habit.used)} | ${rateText(habit.check.a)} | ${rateText(habit.check.b)} | ${status}${needed} |`);
  }
  return { humanSessions: human.length, judgeable, excluded, habits: habits.map(({ practice, used, check }) => ({ practice, used, check })), recurring, skills, suggested, markdown: lines.join('\n') };
}
