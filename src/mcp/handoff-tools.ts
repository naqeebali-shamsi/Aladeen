import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IngestStorage } from '../observability/storage.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { loadFacts } from '../intel/facts.js';
import { draftFromFacts, formatResume, HandoffSchema, HandoffStore, RESUME_NOTICE } from '../intel/handoff.js';

export function registerHandoffTools(server: McpServer, deps: {
  storage: IngestStorage;
  repoRoot: string;
  store?: HandoffStore;
  resolver?: ProjectResolver;
  now?: () => Date;
}): void {
  const store = deps.store ?? new HandoffStore();
  const resolver = deps.resolver ?? new ProjectResolver();
  const unresolved = () => {
    const text = 'Could not identify the project. Please provide project_path; desktop apps may start the server outside the project.';
    return { content: [{ type: 'text' as const, text }], structuredContent: { text }, isError: true };
  };

  server.registerTool('save_handoff', {
    title: 'Save a project handoff',
    description: 'Save context before the user switches tools, hits a limit, or ends a long session.',
    inputSchema: {
      project_path: z.string().optional(),
      app: HandoffSchema.shape.app,
      goal: HandoffSchema.shape.goal,
      decisions: HandoffSchema.shape.decisions.optional(),
      files_changed: HandoffSchema.shape.filesChanged.optional(),
      failed_attempts: HandoffSchema.shape.failedAttempts.optional(),
      open_questions: HandoffSchema.shape.openQuestions.optional(),
      next_step: HandoffSchema.shape.nextStep,
    },
  }, async (input) => {
    const identity = resolver.resolve(input.project_path ?? deps.repoRoot);
    if (!identity) return unresolved();
    const handoff = await store.save(identity, {
      app: input.app, goal: input.goal, decisions: input.decisions ?? [],
      filesChanged: input.files_changed ?? [], failedAttempts: input.failed_attempts ?? [],
      openQuestions: input.open_questions ?? [], nextStep: input.next_step,
    }, deps.now?.() ?? new Date());
    const differentProject = input.project_path !== undefined && resolver.resolve(deps.repoRoot)?.projectId !== identity.projectId;
    const prefix = differentProject ? `Project: ${identity.label.replace(/[\r\n]+/g, ' ')}\n` : '';
    const text = `${prefix}Saved handoff for ${handoff.projectLabel} at ${handoff.createdAt}. In the next tool, ask it to resume this project.`;
    return { content: [{ type: 'text' as const, text }], structuredContent: { text } };
  });

  server.registerTool('resume_project', {
    title: 'Resume a project',
    description: 'Use at the start of a session when the user continues earlier work, including work from another tool.',
    inputSchema: { project_path: z.string().optional() },
  }, async (input) => {
    const identity = resolver.resolve(input.project_path ?? deps.repoRoot);
    if (!identity) return unresolved();
    const [handoffs, facts] = await Promise.all([store.list(identity.projectId, resolver.aliases(input.project_path ?? deps.repoRoot)), loadFacts(deps.storage).catch(() => null)]);
    const draft = facts === null ? null : draftFromFacts(identity.projectId, facts);
    const differentProject = input.project_path !== undefined && resolver.resolve(deps.repoRoot)?.projectId !== identity.projectId;
    const prefix = differentProject ? `Project: ${identity.label.replace(/[\r\n]+/g, ' ')}\n` : '';
    const text = prefix + formatResume(handoffs, draft) + (facts === null ? '\nSession logs could not be loaded.' : '');
    return { content: [{ type: 'text' as const, text }], structuredContent: { text, handoff: handoffs[0] ?? null, draft, ...(handoffs.length || draft ? { notice: RESUME_NOTICE } : {}) } };
  });
}
