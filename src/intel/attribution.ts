import { describePattern } from './patterns.js';
import type { SessionFacts } from './types.js';

export type PatternOwner = 'project' | 'tool' | 'undetermined';
type Item = { projectId: string; projectLabel?: string; pattern: string; owner: PatternOwner; tool?: string; reason: string; sessions: number };

export function attributePatterns(facts: SessionFacts[]): { items: Item[]; markdown: string } {
  const projects = new Map<string, SessionFacts[]>();
  for (const fact of facts) {
    if (!fact.projectId) continue;
    const sessions = projects.get(fact.projectId) ?? [];
    sessions.push(fact);
    projects.set(fact.projectId, sessions);
  }
  const items: Item[] = [];
  for (const projectId of [...projects.keys()].sort()) {
    const sessions = projects.get(projectId)!;
    const labels = sessions.map(s => s.projectLabel).filter((s): s is string => Boolean(s)).sort();
    const patterns = [...new Set(sessions.flatMap(s => s.patterns))].sort();
    for (const pattern of patterns) {
      const matched = sessions.filter(s => s.patterns.includes(pattern));
      if (matched.length < 2) continue;
      const apps = [...new Set(matched.map(s => s.app))].sort();
      let owner: PatternOwner = 'undetermined';
      let reason: string;
      let tool: string | undefined;
      if (apps.length >= 2) {
        owner = 'project';
        reason = 'The pattern appears in multiple apps in this project.';
      } else {
        const app = apps[0];
        const otherApps = [...new Set(sessions.filter(s => s.app !== app).map(s => s.app))];
        const comparison = otherApps.some(other => sessions.filter(s => s.app === other && !s.patterns.includes(pattern)).length >= 5);
        const elsewhere = facts.some(s => s.projectId && s.projectId !== projectId && s.app === app && s.patterns.includes(pattern));
        if (comparison && elsewhere) {
          owner = 'tool';
          tool = app;
          reason = 'Another app has at least five sessions without the pattern here, and this app has it in another project.';
        } else if (!comparison && !elsewhere) {
          reason = 'No other app has five sessions without the pattern here, and this app has not shown it in another project.';
        } else if (!comparison) {
          reason = 'No other app has five sessions without the pattern here.';
        } else {
          reason = 'This app has not shown the pattern in another project.';
        }
      }
      items.push({ projectId, projectLabel: labels[0], pattern, owner, ...(tool ? { tool } : {}), reason, sessions: matched.length });
    }
  }
  const order: PatternOwner[] = ['project', 'tool', 'undetermined'];
  items.sort((a, b) => order.indexOf(a.owner) - order.indexOf(b.owner) || (a.projectLabel ?? 'unnamed project').localeCompare(b.projectLabel ?? 'unnamed project') || a.pattern.localeCompare(b.pattern) || a.projectId.localeCompare(b.projectId));
  return { items, markdown: formatAttribution(items) };
}

export function formatAttribution(items: Item[]): string {
  const sections: string[] = [];
  for (const owner of ['project', 'tool'] as const) {
    const entries = items.filter(item => item.owner === owner).sort((a, b) =>
      b.sessions - a.sessions || (a.projectLabel ?? 'unnamed project').localeCompare(b.projectLabel ?? 'unnamed project') ||
      a.pattern.localeCompare(b.pattern) || a.projectId.localeCompare(b.projectId));
    if (!entries.length) continue;
    const heading = owner === 'project' ? 'Project-associated patterns:' : 'Tool-associated patterns:';
    const reason = owner === 'project'
      ? 'These were seen in more than one app in the project.'
      : 'Only this app shows each pattern here, another app with at least five sessions does not, and this app also shows it in another project.';
    const lines = [heading, reason, ...entries.slice(0, 10).map(item =>
      `- ${item.projectLabel ?? 'unnamed project'}: ${describePattern(item.pattern)} (${item.sessions} sessions${item.tool ? `, app ${item.tool}` : ''}).`)];
    if (entries.length > 10) lines.push(`...and ${entries.length - 10} more`);
    sections.push(lines.join('\n'));
  }
  const undetermined = items.filter(item => item.owner === 'undetermined').length;
  if (undetermined) sections.push(`Undetermined patterns: ${undetermined}\nThere is not enough evidence to associate these with a project or app.`);
  return sections.join('\n\n') || 'Not enough recurring patterns yet to attribute.';
}
