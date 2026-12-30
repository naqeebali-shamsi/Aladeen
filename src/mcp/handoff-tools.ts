import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IngestStorage } from '../observability/storage.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { loadFacts } from '../intel/facts.js';
import { draftFromFacts, formatResume, HandoffSchema, HandoffStore, RESUME_NOTICE } from '../intel/handoff.js';

const SYNC_WAIT_MS = 10_000;

// Claude Code hides MCP tools behind a search step unless a tool asks to stay
// visible. A handoff nobody thinks to look for is never used.
const ALWAYS_VISIBLE = { 'anthropic/alwaysLoad': true };

/** True once the store is up to date; false when the caller should not wait any longer. */
async function settled(sync: Promise<void> | undefined): Promise<boolean> {
  if (!sync) return true;
  return Promise.race([sync.then(() => true, () => true), delay(SYNC_WAIT_MS, false, { ref: false })]);
}

export function registerHandoffTools(server: McpServer, deps: {
  storage: IngestStorage;
  repoRoot: string;
  store?: HandoffStore;
  resolver?: ProjectResolver;
  now?: () => Date;
  sync?: Promise<void>;
}): void {
  const store = deps.store ?? new HandoffStore();
  const resolver = deps.resolver ?? new ProjectResolver();
  const unresolved = () => {
    const text = 'Could not identify the project. Please provide project_path; desktop apps may start the server outside the project.';
    return { content: [{ type: 'text' as const, text }], structuredContent: { text }, isError: true };
  };

  server.registerTool('save_handoff', {
    title: 'Save a project handoff',
    description: 'Save where the work stands so another AI tool can continue it. Use when a piece of work is finished or paused, when the user is about to stop or switch tools, or when a limit is near. Write what the next tool needs: the goal, decisions made, files changed, what failed, and the next step.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    _meta: ALWAYS_VISIBLE,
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
    description: 'Load where the last session in this project stopped, including work done in another AI tool. Call this first when the user says "continue", "resume" or "pick up where I left off", before reading files or asking what they were doing. It returns what was decided, what already failed and the next step, which the files do not show.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: ALWAYS_VISIBLE,
    inputSchema: { project_path: z.string().optional() },
  }, async (input) => {
    const identity = resolver.resolve(input.project_path ?? deps.repoRoot);
    if (!identity) return unresolved();
    const current = await settled(deps.sync);
    const [handoffs, facts] = await Promise.all([store.list(identity.projectId, resolver.aliases(input.project_path ?? deps.repoRoot)), loadFacts(deps.storage).catch(() => null)]);
    const draft = facts === null ? null : draftFromFacts(identity.projectId, facts, deps.now?.() ?? new Date());
    const differentProject = input.project_path !== undefined && resolver.resolve(deps.repoRoot)?.projectId !== identity.projectId;
    const prefix = differentProject ? `Project: ${identity.label.replace(/[\r\n]+/g, ' ')}\n` : '';
    const text = prefix + formatResume(handoffs, draft) + (facts === null ? '\nSession logs could not be loaded.' : '') + (current ? '' : '\nRecent sessions are still being imported, so newer work may be missing.');
    return { content: [{ type: 'text' as const, text }], structuredContent: { text, handoff: handoffs[0] ?? null, draft, ...(handoffs.length || draft ? { notice: RESUME_NOTICE } : {}) } };
  });
}
