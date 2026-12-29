import { humanFacts, lengthBucket } from './facts.js';
import { compareRates, holm, mantelHaenszel } from './stats.js';
import type { Stratum } from './stats.js';
import type { EvidenceCheck, Rate, SessionFacts, TaskType } from './types.js';

export interface RoutingAdvice { taskType: TaskType; better: string; than: string; check: EvidenceCheck; strata: number }

type Group = Map<string, Rate>;
interface Comparison { taskType: TaskType; a: string; b: string; strata: Stratum[]; projects: number; p: number | null; difference: number | null }

function modelFamily(model: string | undefined): string | undefined {
  return model?.replace(/:[^:]+$/, '').replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '') || undefined;
}

function add(groups: Map<string, Group>, name: string, fact: SessionFacts): void {
  let projects = groups.get(name);
  if (!projects) { projects = new Map(); groups.set(name, projects); }
  const project = JSON.stringify([fact.projectId!, lengthBucket(fact)]);
  let count = projects.get(project);
  if (!count) { count = { hits: 0, total: 0 }; projects.set(project, count); }
  count.total++;
  if (fact.trouble) count.hits++;
}

function pairs(taskType: TaskType, groups: Map<string, Group>, out: Comparison[]): void {
  const names = [...groups.keys()].sort();
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = groups.get(names[i])!;
      const b = groups.get(names[j])!;
      const strata: Stratum[] = [];
      const projects = new Set<string>();
      for (const project of [...a.keys()].sort()) {
        const left = a.get(project)!;
        const right = b.get(project);
        if (right) {
          strata.push({ aHits: left.hits, aTotal: left.total, bHits: right.hits, bTotal: right.total });
          projects.add(project.slice(0, project.lastIndexOf(',')));
        }
      }
      if (!strata.length) continue;
      const result = mantelHaenszel(strata);
      out.push({ taskType, a: names[i], b: names[j], strata, projects: projects.size, p: result.pValue, difference: result.riskDifference });
    }
  }
}

function remaining(check: EvidenceCheck): number {
  if (check.sessionsNeededPerSide === null) return Infinity;
  const target = Math.max(10, check.sessionsNeededPerSide);
  return Math.max(0, target - check.a.total) + Math.max(0, target - check.b.total);
}

export function compareSetups(facts: SessionFacts[]): { advice: RoutingAdvice[]; markdown: string } {
  const eligible = humanFacts(facts).filter(f => f.judgeable && f.projectId);
  const comparisons: Comparison[] = [];
  const tasks = [...new Set(eligible.map(f => f.taskType))].sort();
  for (const task of tasks) {
    const setups = new Map<string, Group>();
    const byModel = new Map<string, Map<string, Group>>();
    const byApp = new Map<string, Map<string, Group>>();
    for (const fact of eligible.filter(f => f.taskType === task)) {
      const model = modelFamily(fact.model);
      add(setups, [fact.app, fact.provider, model].filter(Boolean).join(' / '), fact);
      if (model) {
        const modelName = [fact.provider, model].filter(Boolean).join(' / ');
        let apps = byModel.get(modelName);
        if (!apps) { apps = new Map(); byModel.set(modelName, apps); }
        add(apps, `${fact.app} (app, model ${modelName})`, fact);
        let models = byApp.get(fact.app);
        if (!models) { models = new Map(); byApp.set(fact.app, models); }
        add(models, `${modelName} (model, app ${fact.app})`, fact);
      }
    }
    pairs(task, setups, comparisons);
    for (const key of [...byModel.keys()].sort()) pairs(task, byModel.get(key)!, comparisons);
    for (const key of [...byApp.keys()].sort()) pairs(task, byApp.get(key)!, comparisons);
  }
  const adjusted = holm(comparisons.map(c => c.p ?? 1));
  const advice = comparisons.map((c, index): RoutingAdvice => {
    const a: Rate = { hits: 0, total: 0 };
    const b: Rate = { hits: 0, total: 0 };
    for (const s of c.strata) { a.hits += s.aHits; a.total += s.aTotal; b.hits += s.bHits; b.total += s.bTotal; }
    const check = compareRates(a, b, { pValue: adjusted[index] });
    if (c.p === null) check.pValue = null;
    return { taskType: c.taskType, better: (c.difference ?? 0) >= 0 ? c.a : c.b, than: (c.difference ?? 0) >= 0 ? c.b : c.a, check, strata: c.projects };
  });
  advice.sort((a, b) => Number(b.check.status === 'supported') - Number(a.check.status === 'supported') || remaining(a.check) - remaining(b.check) || a.taskType.localeCompare(b.taskType) || a.better.localeCompare(b.better) || a.than.localeCompare(b.than));
  const supported = advice.filter(a => a.check.status === 'supported');
  const lines: string[] = [];
  if (supported.length) {
    for (const item of supported) {
      const first = item.better < item.than ? item.better : item.than;
      const second = item.better < item.than ? item.than : item.better;
      const counts = `${first}: ${item.check.a.hits}/${item.check.a.total}; ${second}: ${item.check.b.hits}/${item.check.b.total}`;
      lines.push(`For ${item.taskType}, ${item.better} goes with less trouble than ${item.than} across ${item.strata} shared projects (troubled sessions: ${counts}).`);
    }
  } else {
    lines.push('Not enough like-for-like sessions yet to recommend a setup.');
    const closest = advice[0];
    if (closest) {
      const needed = remaining(closest.check);
      const first = closest.better < closest.than ? closest.better : closest.than;
      const second = closest.better < closest.than ? closest.than : closest.better;
      lines.push(`Closest pair for ${closest.taskType}: ${first} (${closest.check.a.hits}/${closest.check.a.total} troubled sessions) and ${second} (${closest.check.b.hits}/${closest.check.b.total}); ${Number.isFinite(needed) ? `${needed} more sessions needed across both sides` : 'more sessions needed; the number is not yet known'}.`);
    }
  }
  lines.push('App and model differences cannot always be separated; comparisons marked app or model hold the other label fixed.');
  lines.push('You may give harder tasks to certain tools, so this shows what goes together, not what causes it.');
  return { advice, markdown: lines.join('\n\n') };
}
