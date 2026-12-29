import { DRIFT_DIMENSIONS, type DriftDimension, type DriftFinding, type DriftReport, type SessionFacts } from './types.js';
import { holm, jensenShannon, seededRandom } from './stats.js';

export function detectDrift(before: SessionFacts[], after: SessionFacts[], opts: { dimensions?: DriftDimension[]; permutations?: number } = {}): DriftReport {
  const report: DriftReport = { beforeSessions: before.length, afterSessions: after.length, findings: [], drifted: false };
  if (before.length === 0 || after.length === 0) return report;
  const pooled = [...before, ...after];
  const labels: Record<string, string> = Object.create(null);
  for (const fact of pooled) if (fact.projectId && fact.projectLabel) labels[fact.projectId] = fact.projectLabel;
  if (Object.keys(labels).length) report.projectLabels = labels;
  const seed = JSON.stringify(pooled.map(f => f.sessionId).sort());
  const permutations = opts.permutations ?? 500;
  const findings: DriftFinding[] = [];
  for (const dimension of opts.dimensions ?? DRIFT_DIMENSIONS) {
    const values = pooled.map(f => (dimension === 'project' ? f.projectId : f[dimension]) ?? 'unknown');
    const counts = (start: number, end: number): Record<string, number> => {
      const result: Record<string, number> = Object.create(null);
      for (let i = start; i < end; i++) {
        const value = values[i]!;
        result[value] = (result[value] ?? 0) + 1;
      }
      return result;
    };
    const beforeCounts = counts(0, before.length);
    const afterCounts = counts(before.length, values.length);
    const divergence = jensenShannon(beforeCounts, afterCounts);
    const random = seededRandom(`${seed}:${dimension}`);
    let extreme = 0;
    for (let permutation = 0; permutation < permutations; permutation++) {
      for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [values[i], values[j]] = [values[j]!, values[i]!];
      }
      if (jensenShannon(counts(0, before.length), counts(before.length, values.length)) >= divergence - 1e-12) extreme++;
    }
    findings.push({ dimension, divergence, pValue: (1 + extreme) / (1 + permutations), drifted: false, before: beforeCounts, after: afterCounts });
  }
  const adjusted = holm(findings.map(f => f.pValue));
  findings.forEach((finding, i) => {
    finding.pValue = adjusted[i]!;
    finding.drifted = finding.pValue < 0.05 && finding.divergence >= 0.1;
  });
  report.findings = findings;
  report.drifted = findings.some(f => f.drifted);
  return report;
}

export function formatDrift(report: DriftReport): string {
  if (report.beforeSessions < 10 || report.afterSessions < 10) {
    return `Not enough sessions to compare the two periods (${report.beforeSessions} before, ${report.afterSessions} after).`;
  }
  const drifted = report.findings.filter(f => f.drifted).sort((a, b) => b.divergence - a.divergence);
  if (!drifted.length) return `No meaningful change in tools, models or tasks between the two periods (${report.beforeSessions} before, ${report.afterSessions} after).`;
  const labels = report.projectLabels;
  const changes = drifted.map(finding => {
    const keys = new Set([...Object.keys(finding.before), ...Object.keys(finding.after)]);
    const shifts = [...keys].map(key => ({
      key,
      before: (finding.before[key] ?? 0) / report.beforeSessions,
      after: (finding.after[key] ?? 0) / report.afterSessions,
    })).sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before) || a.key.localeCompare(b.key));
    const largest = shifts.slice(0, 2).map(shift => `${finding.dimension === 'project' ? labels?.[shift.key] ?? shift.key : shift.key} ${Math.round(shift.before * 100)}% to ${Math.round(shift.after * 100)}%`).join(', ');
    return `${finding.dimension} changed (${largest})`;
  });
  return `The two periods are not comparable: ${changes.join('; ')} (${report.beforeSessions} before, ${report.afterSessions} after).`;
}

export function splitByTime(facts: SessionFacts[], atMs: number): { before: SessionFacts[]; after: SessionFacts[]; undated: number } {
  const before: SessionFacts[] = [];
  const after: SessionFacts[] = [];
  let undated = 0;
  for (const fact of facts) {
    if (fact.startedMs === null) undated++;
    else if (fact.startedMs < atMs) before.push(fact);
    else after.push(fact);
  }
  return { before, after, undated };
}
