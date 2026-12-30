import { createRequire } from 'node:module';
import { z } from 'zod';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { openStorage, type IngestStorage } from '../observability/storage.js';
import { formatReport } from '../observability/report.js';
import { replayFingerprint } from '../observability/replay.js';
import { suggestRemedy } from '../observability/remedy.js';
import { suggestLoops } from '../observability/loops.js';
import type { RunDigest } from '../observability/session-trace.js';
import { LessonStore } from '../learning/store.js';
import { rankLessons, formatLessons } from '../learning/learn.js';
import type { Lesson } from '../learning/lesson.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { HandoffStore } from '../intel/handoff.js';
import { ExperimentStore } from '../intel/experiments.js';
import { HiveStore } from '../intel/hive.js';
import { registerHandoffTools } from './handoff-tools.js';
import { registerCoachTools } from './coach-tools.js';

// Aladeen as an MCP server. Wraps the same observability primitives the
// CLI uses (IngestStorage / formatReport / replayFingerprint) so any
// MCP-aware agent — Claude Code, opencode, Codex, Cursor, etc. — can query
// Aladeen's accumulated knowledge mid-session via a single `.mcp.json` line.
//
// Tools cover failure analysis, lessons, handoffs, coaching, and setup advice.
//
// Two resources shipped:
//   - aladeen://digests           → JSON array of every RunDigest on disk
//   - aladeen://sessions/{id}     → single SessionTrace JSON (URI template)
//
// All reads are local-only — the server never touches the network and
// never spawns the agent CLIs. The data it serves was produced by prior
// `aladeen ingest <source>` invocations.

export interface BuildServerOptions {
  // Repo root that owns the .aladeen/ingested store. Defaults to process.cwd()
  // when wrapped by the bin entry; tests inject an isolated tmpdir.
  repoRoot?: string;
  // Override the storage; tests prefer this over file-system mocking.
  storage?: IngestStorage;
  // Override the lesson store (.aladeen/lessons). Same repoRoot fallback.
  lessonStore?: LessonStore;
  homeDir?: string;
  resolver?: ProjectResolver;
  // Settles when a sync started alongside the server has finished.
  sync?: Promise<void>;
}

const INSTRUCTIONS = [
  'Aladeen carries work between AI tools, so the user can stop in one and continue in another.',
  'When you start work in a project, first call resume_project once, before reading files, with project_path set to the project folder. This matters most when the user only says "continue": the earlier session may have been in another tool, so do it even if you or another memory tool have no record of one. Tell the user in one line what you are picking up, then do what they asked; their request always comes first. Skip this for questions that are not about a project, and in subagents.',
  'Call save_handoff without being asked when a piece of work is finished or paused, when the user says they are stopping or switching tools, or when a usage or context limit is near.',
  'Also at the start, call coach_tip once, and query_lessons before a larger change. Other tools explain past failures and compare setups.',
].join(' ');

export function buildServer(opts: BuildServerOptions = {}): McpServer {
  const repoRoot = opts.repoRoot ?? process.cwd();
  const storage = opts.storage ?? openStorage(repoRoot);
  const lessonStore = opts.lessonStore ?? new LessonStore(repoRoot);
  const resolver = opts.resolver ?? new ProjectResolver({ homeDir: opts.homeDir });
  const { version } = z.object({ version: z.string() }).parse(createRequire(import.meta.url)('../../package.json'));

  const server = new McpServer(
    { name: 'aladeen', version },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: INSTRUCTIONS,
    },
  );

  // ── Tool 1: query_failure_patterns ────────────────────────────────────
  server.registerTool(
    'query_failure_patterns',
    {
      title: 'Query failure patterns',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description:
        'Returns the same failure-pattern report the `aladeen report` CLI produces. ' +
        'Shows outcome distribution, fingerprint buckets, edit-loop hotspots, tool ' +
        'usage rollup, and a per-session table. Use this at the start of a session ' +
        'to learn which failure shapes have recurred in the user\'s history.',
      inputSchema: {
        all: z.boolean().optional()
          .describe('When true, include successful sessions in the per-session table. Default false.'),
        limit: z.number().int().positive().max(200).optional()
          .describe('Max sessions in the per-session table. Default 20.'),
      },
    },
    async (input) => {
      const digests = await storage.listDigests();
      const text = formatReport(digests, {
        failuresOnly: !input.all,
        limitSessions: input.limit ?? 20,
      });
      return {
        content: [{ type: 'text', text }],
        structuredContent: {
          sessionCount: digests.length,
          fingerprintCount: countDistinctFingerprints(digests),
        },
      };
    },
  );

  // ── Tool 2: replay_fingerprint ────────────────────────────────────────
  server.registerTool(
    'replay_fingerprint',
    {
      title: 'Replay a failure-pattern fingerprint',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description:
        'Drill into every session matching a patternFingerprint (prefix match ' +
        'accepted when unambiguous). Returns a markdown report covering cross-session ' +
        'tool/file/error aggregates plus the first user ask and first failed tool ' +
        'result from each matching session. Use this after query_failure_patterns ' +
        'identifies a bucket worth investigating.',
      inputSchema: {
        fingerprint: z.string().min(1)
          .describe('The patternFingerprint shown in query_failure_patterns output. Prefix match works when unambiguous.'),
        max_sessions: z.number().int().positive().max(50).optional()
          .describe('Max sessions to deep-load. Default 10.'),
      },
    },
    async (input) => {
      const result = await replayFingerprint(input.fingerprint, storage, {
        maxDeepLoad: input.max_sessions ?? 10,
      });
      return {
        content: [{ type: 'text', text: result.markdown }],
        structuredContent: {
          fingerprint: result.fingerprint,
          matchCount: result.matchedDigests.length,
        },
        isError: result.matchedDigests.length === 0,
      };
    },
  );

  // ── Tool 3: suggest_remedy ────────────────────────────────────────────
  server.registerTool(
    'suggest_remedy',
    {
      title: 'Suggest a remedy for a failure-pattern fingerprint',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description:
        'Returns a read-only remedy suggestion for a failing pattern: a known-fix pointer when the ' +
        "shape is a solved bug in this repo's own engine, otherwise the prior sessions that hit " +
        'the same (agent + error) shape and later completed — their ask, tools, and change-shaped ' +
        'file evidence. Confidence is an honest tier (known-fix / medium / low / none) and every ' +
        'result prints its denominators. It SUGGESTS a remedy; it NEVER executes or launches an ' +
        "agent. Acting on a remedy is the calling agent's or human's decision.",
      inputSchema: {
        fingerprint: z.string().min(1)
          .describe('The patternFingerprint from query_failure_patterns. Prefix match when unambiguous.'),
        max_samples: z.number().int().positive().max(20).optional()
          .describe('Max resolved siblings to deep-load for evidence. Default 3 (hard cap 3).'),
      },
    },
    async (input) => {
      const result = await suggestRemedy(input.fingerprint, storage, {
        maxResolvedSamples: input.max_samples ?? 3,
      });
      return {
        content: [{ type: 'text', text: result.markdown }],
        // Machine-actionable structured form so a calling agent can act WITHOUT scraping the
        // markdown. Still suggestion-only: known-fix rules expose their headline/remedy/citations
        // (the agent reads the cited file and applies the analogous fix in ITS own session);
        // resolved siblings expose change-shaped evidence ONLY (path + line counts + sha, never
        // file content). Aladeen does not execute anything.
        structuredContent: {
          fingerprint: result.fingerprint,
          tier: result.tier,
          subSignature: result.subSignature,
          guardrail: result.guardrail,
          nFailed: result.nFailed,
          nResolved: result.nResolved,
          ruleCount: result.ruleMatches.length,
          rules: result.ruleMatches.map((r) => ({
            id: r.id,
            headline: r.headline,
            remedyText: r.remedyText,
            citations: r.citations,
          })),
          resolvedSampleCount: result.resolvedSiblings.length,
          resolvedSiblings: result.resolvedSiblings.map((s) => ({
            sessionId: s.sessionId,
            ask: s.ask,
            sharedTools: s.sharedTools,
            sharedFiles: s.sharedFiles,
            changeShaped: s.changeShaped,
            hasFileTelemetry: s.hasFileTelemetry,
          })),
        },
        isError: result.failingDigests.length === 0,
      };
    },
  );

  // ── Tool 4: query_lessons ─────────────────────────────────────────────
  server.registerTool(
    'query_lessons',
    {
      title: 'Query learned lessons',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description:
        'Returns the decay-ranked lessons Aladeen has mined from this project\'s agent ' +
        'session logs — recurring failure shapes (repeated tool failures, edit loops, ' +
        'interrupts, error storms, thrash) with their evidence counts, lifecycle status ' +
        '(hypothesis / corroborated / actuated / verified), and — for actuated lessons — ' +
        'an observational before/after recurrence measurement. Read these at the start of ' +
        'a task to avoid the mistakes that recurred before. Knowledge only; it executes nothing.',
      inputSchema: {
        project_path: z.string().optional().describe('Path to the project. Defaults to the server repository root.'),
        include_retired: z.boolean().optional()
          .describe('Include lessons that decayed below the retention floor. Default false.'),
        limit: z.number().int().positive().max(100).optional()
          .describe('Max lessons to return (highest retention first). Default 25.'),
      },
    },
    async (input) => {
      const identity = resolver.resolve(input.project_path ?? repoRoot);
      if (!identity) {
        const text = 'Could not identify the project. Please provide project_path.';
        return { content: [{ type: 'text', text }], structuredContent: { text }, isError: true };
      }
      const lessons = await lessonStore.list();
      const excludedUnscoped = lessons.filter((l) => !l.scope.projectId).length;
      const all = lessons.filter((l) => l.scope.projectId === identity.projectId);
      const active = input.include_retired ? all : all.filter((l) => l.status !== 'retired');
      const ranked = rankLessons(active).slice(0, input.limit ?? 25);
      const text = (ranked.length === 0
        ? 'No lessons yet. Run `aladeen ingest <source>` then `aladeen learn`.'
        : formatLessons(ranked, { includeRetired: input.include_retired }))
        + `\nLessons excluded without a project: ${excludedUnscoped}.`;
      // isError intentionally absent — an empty lesson store is a valid initial
      // state, not a lookup failure (unlike replay/remedy on an unknown fp).
      return {
        content: [{ type: 'text', text }],
        structuredContent: {
          totalLessons: all.length,
          excludedUnscoped,
          activeLessons: all.filter((l) => l.status !== 'retired').length,
          returned: ranked.length,
          lessons: ranked.map(toStructuredLesson),
        },
      };
    },
  );

  // ── Tool 5: suggest_loops ─────────────────────────────────────────────
  server.registerTool(
    'suggest_loops',
    {
      title: 'Suggest loop automations from recurring work',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description:
        "Infers which recurring workflows in the user's session history could become a Claude Code " +
        'automation — a /loop (self-paced iterate-until-done or a fixed-interval poll), a /schedule ' +
        'routine, or a .claude/loop.md maintenance check. Clusters the first HUMAN ask across ' +
        'sessions (origin-tagged), scores recurrence / cadence / safety, and maps each to a mechanism ' +
        'with a concrete suggested command. Read-only — it SUGGESTS loops, it NEVER creates or runs ' +
        'them. Cross-CLI: recurring work in any ingested CLI is a candidate to automate as a Claude loop.',
      inputSchema: {
        min_sessions: z.number().int().positive().max(50).optional()
          .describe('Recurrence floor for a candidate. Default 3.'),
      },
    },
    async (input) => {
      const result = await suggestLoops(storage, { minSessions: input.min_sessions ?? 3 });
      // Empty candidate set is a valid answer (like query_lessons), not a lookup error.
      return {
        content: [{ type: 'text', text: result.markdown }],
        structuredContent: {
          sessionsScanned: result.sessionsScanned,
          humanAsksFound: result.humanAsksFound,
          noiseFiltered: result.noiseFiltered,
          fanoutFiltered: result.fanoutFiltered,
          candidateCount: result.candidates.length,
          candidates: result.candidates.map((c) => ({
            label: c.label,
            source: c.source,
            class: c.class,
            mechanism: c.mechanism,
            command: c.command,
            rationale: c.rationale,
            sessionCount: c.sessionCount,
            providers: c.providers,
            safety: c.safety,
            cadence: c.cadence,
            sessionIds: c.sessionIds,
          })),
        },
      };
    },
  );

  // ── Resource 1: aladeen://digests ─────────────────────────────────────
  server.registerResource(
    'digests',
    'aladeen://digests',
    {
      title: 'All ingested run digests',
      description: 'JSON array of every RunDigest currently stored in .aladeen/ingested/digests/. Use this when you need structured access instead of the formatted report.',
      mimeType: 'application/json',
    },
    async () => {
      const digests = await storage.listDigests();
      return {
        contents: [{
          uri: 'aladeen://digests',
          mimeType: 'application/json',
          text: JSON.stringify(digests, null, 2),
        }],
      };
    },
  );

  // ── Resource 2: aladeen://sessions/{sessionId} ────────────────────────
  server.registerResource(
    'session',
    new ResourceTemplate('aladeen://sessions/{sessionId}', { list: undefined }),
    {
      title: 'A single SessionTrace by id',
      description: 'Full SessionTrace JSON for one session. The {sessionId} placeholder accepts the same id format shown in query_failure_patterns output.',
      mimeType: 'application/json',
    },
    async (uri, params) => {
      const sessionId = Array.isArray(params['sessionId']) ? params['sessionId'][0] : params['sessionId'];
      if (!sessionId) {
        return {
          contents: [{
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ error: 'sessionId is required' }),
          }],
          isError: true,
        };
      }
      const trace = await storage.loadTrace(sessionId);
      if (!trace) {
        return {
          contents: [{
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ error: `No trace found for sessionId "${sessionId}"` }),
          }],
          isError: true,
        };
      }
      return {
        contents: [{
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(trace, null, 2),
        }],
      };
    },
  );

  registerHandoffTools(server, { storage, repoRoot, resolver, store: new HandoffStore(opts.homeDir), sync: opts.sync });
  registerCoachTools(server, {
    storage, repoRoot, resolver,
    experiments: new ExperimentStore(opts.homeDir),
    hive: new HiveStore(opts.homeDir),
  });
  return server;
}

function countDistinctFingerprints(digests: RunDigest[]): number {
  return new Set(digests.map((d) => d.patternFingerprint)).size;
}

// Machine-actionable lesson form so a calling agent can act without scraping
// markdown. Evidence is reference-only (sessionId + seq), never file content —
// the same honesty boundary suggest_remedy holds.
function toStructuredLesson(l: Lesson) {
  return {
    id: l.id,
    statement: l.statement,
    category: l.category,
    status: l.status,
    scope: l.scope,
    retention: l.decay.retention,
    layer: l.decay.layer,
    // Counts only — keep the structured path's evidence boundary crisp
    // (reference-level, no trace timestamps), matching suggest_remedy.
    recurrence: { sessionCount: l.recurrence.sessionCount, eventCount: l.recurrence.eventCount },
    evidenceCount: l.evidence.length,
    // Carry the FULL denominator picture so a calling agent can audit the
    // verdict without scraping markdown: the gate magnitude (relativeReduction)
    // and how many sessions were excluded for lacking a clock. A rate without
    // these can mislead — the honesty invariant demands both.
    measurement: l.measurement
      ? {
          verdict: l.measurement.verdict,
          preRate: l.measurement.preRate,
          postRate: l.measurement.postRate,
          preSessions: l.measurement.preSessions,
          postSessions: l.measurement.postSessions,
          relativeReduction: l.measurement.relativeReduction,
          excludedNoTimestamp: l.measurement.excludedNoTimestamp,
          pValue: l.measurement.pValue,
          sessionsNeeded: l.measurement.sessionsNeeded,
          driftedDimensions: l.measurement.driftedDimensions,
        }
      : undefined,
  };
}
