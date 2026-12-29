import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IngestStorage } from '../observability/storage.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { loadFacts } from '../intel/facts.js';
import { buildCoachReport } from '../intel/coach.js';
import { assignArm, ExperimentStore, practiceTip } from '../intel/experiments.js';
import { HiveStore } from '../intel/hive.js';
import { compareSetups } from '../intel/routing.js';
import { buildThreads, formatThreads } from '../intel/threads.js';
import { TASK_TYPES } from '../intel/types.js';

export function registerCoachTools(server: McpServer, deps: {
  storage: IngestStorage;
  repoRoot: string;
  experiments?: ExperimentStore;
  resolver?: ProjectResolver;
  hive?: HiveStore;
  now?: () => Date;
}): void {
  const experiments = deps.experiments ?? new ExperimentStore();
  const resolver = deps.resolver ?? new ProjectResolver();
  const hive = deps.hive ?? new HiveStore();
  const unresolved = () => {
    const text = 'Could not identify the project. Please provide project_path; desktop apps may start the server outside the project.';
    return { content: [{ type: 'text' as const, text }], structuredContent: { text }, isError: true };
  };

  server.registerTool('coach_tip', {
    title: 'Get a coaching tip',
    // Records which day a tip was shown while an experiment runs.
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: 'Pass the tip on to the user in one sentence when available; do not nag.',
    inputSchema: { project_path: z.string().optional() },
  }, async (input) => {
    const identity = resolver.resolve(input.project_path ?? deps.repoRoot);
    if (!identity) return unresolved();
    const experiment = await experiments.active();
    let tip: string | null = null;
    if (experiment) {
      const now = deps.now?.() ?? new Date();
      const arm = assignArm(experiment, identity.projectId, now);
      await experiments.recordExposure({ experimentId: experiment.id, projectId: identity.projectId, day: now.toISOString().slice(0, 10), arm, at: now.toISOString() });
      if (arm === 'advise') tip = practiceTip(experiment.practice);
    } else {
      const report = buildCoachReport(await loadFacts(deps.storage));
      if (report.suggested) tip = practiceTip(report.suggested.practice);
    }
    return { content: [{ type: 'text' as const, text: tip ?? 'No tip for this session.' }], structuredContent: { tip } };
  });

  server.registerTool('coach_report', {
    title: 'Review coaching habits',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: 'Summarize the user\'s sessions across ALL their projects as counts only, without request text.',
    inputSchema: {},
  }, async () => {
    const report = buildCoachReport(await loadFacts(deps.storage));
    const text = report.markdown.replace(/\n## Recurring work\n[\s\S]*?(?=\n## Habit table)/, '');
    return { content: [{ type: 'text' as const, text }], structuredContent: { habits: report.habits } };
  });

  server.registerTool('suggest_setup', {
    title: 'Suggest a setup',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: 'Summarize the user\'s sessions across ALL their projects as counts only, and compare setups with community recommendations.',
    inputSchema: { task_type: z.enum(TASK_TYPES).optional() },
  }, async (input) => {
    const [facts, recommendations] = await Promise.all([
      loadFacts(deps.storage), hive.recommendations({ taskType: input.task_type }),
    ]);
    const comparison = compareSetups(facts);
    const text = [comparison.markdown, ...(recommendations.length ? ['## Community recommendations', ...recommendations.map((item) => `- ${item.text}`)] : [])].join('\n\n');
    return { content: [{ type: 'text' as const, text }], structuredContent: { advice: comparison.advice, recommendations } };
  });

  server.registerTool('project_threads', {
    title: 'Review project work threads',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: 'Show recent work threads across tools without request text.',
    inputSchema: { project_path: z.string().optional(), limit: z.number().int().positive().max(200).optional() },
  }, async (input) => {
    const identity = resolver.resolve(input.project_path ?? deps.repoRoot);
    if (!identity) return unresolved();
    const facts = await loadFacts(deps.storage);
    const threads = buildThreads(facts.filter((fact) => fact.projectId === identity.projectId));
    const limit = input.limit ?? 20;
    const text = formatThreads(threads, facts, limit);
    return { content: [{ type: 'text' as const, text }], structuredContent: { threads: threads.slice(0, limit) } };
  });
}
