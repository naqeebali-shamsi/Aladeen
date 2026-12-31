#!/usr/bin/env node
import { Command } from 'commander';
import { lstat, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BlueprintSchema } from './engine/types.js';
import type { Blueprint, ExecutionState } from './engine/types.js';
import { StatePersistence } from './engine/state.js';
import { createImplementFeatureLocalBlueprint } from './blueprints/index.js';
import { createLocalFirstRunnerOptions } from './engine/local-runner-options.js';
import { bucketFailures } from './engine/failure-buckets.js';
import { configExists, loadSecretsIntoEnv } from './config/index.js';
import { z } from 'zod';
import { createSources, SOURCE_NAMES, type SourceName } from './observability/sources.js';
import { runSync, SyncBusyError } from './observability/sync.js';
import { registerIntelCommands } from './cli/intel-commands.js';
import { registerConnectCommands } from './cli/connect-command.js';
import { IngestStorage, openStorage, userStorage } from './observability/storage.js';
import { applyProjectLinks, ProjectLinkStore } from './observability/project-links.js';
import { ProjectResolver } from './observability/project-identity.js';
import { formatReport } from './observability/report.js';
import { replayFingerprint } from './observability/replay.js';
import { suggestRemedy } from './observability/remedy.js';
import { applyRemedy, defaultApplyDeps } from './observability/apply.js';
import { suggestLoops } from './observability/loops.js';
import { runIngestPipeline } from './observability/ingest-runner.js';
import { runLearn, formatLearnSummary, formatLessons, rankLessons } from './learning/learn.js';
import { loadReviewContext } from './learning/evidence.js';
import { reviewLessons } from './learning/review.js';
import { LessonStore } from './learning/store.js';
import { applyLearnedBlock, markActuated, markWithdrawn } from './learning/actuate.js';
import { exportLessonsMarkdown } from './learning/export-md.js';
import { runDaemonOnce } from './daemon/scheduler.js';
import { formatSelfImprovementComparison } from './daemon/comparison.js';
import { installWindowsTask } from './daemon/windows-task.js';

// The interactive TUI and blueprint runner pull in Ink/React and the optional
// native `node-pty` dependency (which has no Linux prebuild). Load them lazily so
// the observability commands (ingest/report/replay/remedy) and the MCP server run
// even when node-pty isn't installed; only the interactive commands require it.
async function loadTui(): Promise<typeof import('./tui/launch.js')> {
  try {
    return await import('./tui/launch.js');
  } catch (err) {
    console.error(
      'The interactive UI and blueprint runner need the optional "node-pty" dependency, which is not installed.\n' +
        'Reinstall on a machine with a C/C++ build toolchain (Python 3 + make + g++ on Linux), or just use the\n' +
        'observability commands — ingest, report, replay, remedy — and the `aladeen-mcp` server, which do not need it.\n' +
        `\nUnderlying error: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
}

const program = new Command();

program
  .name('aladeen')
  .version(z.object({ version: z.string() }).parse(createRequire(import.meta.url)('../package.json')).version)
  .description('Observability + learning layer for agent CLIs. Ingest session logs, surface failure patterns, replay known-good blueprints, mine lessons, measure whether guardrails work.');

program
  .command('setup')
  .description('Interactive provider setup wizard (detect, auth, smoke-test, save config)')
  .option('--scope <scope>', 'Where to save config: global or project', 'global')
  .option('--repo-root <path>', 'Repository root for project-scoped config', process.cwd())
  .action(async (opts: { scope: string; repoRoot: string }) => {
    if (opts.scope !== 'global' && opts.scope !== 'project') {
      console.error(`Invalid --scope "${opts.scope}". Use "global" or "project".`);
      process.exit(1);
    }
    console.clear();
    (await loadTui()).launchSetup({ scope: opts.scope as 'global' | 'project', repoRoot: opts.repoRoot });
  });

program
  .command('run <blueprint>')
  .description('Load, validate, and execute a blueprint JSON file')
  .option('--resume <runId>', 'Resume a previously persisted run')
  .option('--repo-root <path>', 'Repository root for state persistence', process.cwd())
  .option('--local-first', 'Use local-first runner (context assembly, model router, heuristic evaluator)')
  .option('--skip-setup-check', 'Skip the first-run setup-wizard prompt')
  .action(async (
    blueprintPath: string,
    opts: { resume?: string; repoRoot: string; localFirst?: boolean; skipSetupCheck?: boolean },
  ) => {
    try {
      // First-run experience: if no config exists, hand off to setup wizard
      await loadSecretsIntoEnv();
      if (!opts.skipSetupCheck && !(await configExists(opts.repoRoot))) {
        console.clear();
        (await loadTui()).launchSetup({ repoRoot: opts.repoRoot });
        return;
      }

      // Load blueprint
      const resolved = path.resolve(blueprintPath);
      const raw = await readFile(resolved, 'utf-8');
      const parsed = JSON.parse(raw);
      const result = BlueprintSchema.safeParse(parsed);

      if (!result.success) {
        console.error('Invalid blueprint:');
        for (const issue of result.error.issues) {
          console.error(`  ${issue.path.join('.')}: ${issue.message}`);
        }
        process.exit(1);
      }

      const blueprint: Blueprint = result.data as Blueprint;

      // Optionally load resume state
      let resumeState: ExecutionState | undefined;
      if (opts.resume) {
        const persistence = new StatePersistence(opts.repoRoot);
        try {
          resumeState = await persistence.load(opts.resume);
          console.log(`Resuming run ${opts.resume}`);
        } catch (err) {
          console.error(`Failed to load run state for "${opts.resume}": ${err instanceof Error ? err.message : String(err)}`);
          process.exit(1);
        }
      }

      const runnerOptions = opts.localFirst ? createLocalFirstRunnerOptions(opts.repoRoot) : undefined;
      console.clear();
      (await loadTui()).launchApp({
        blueprint,
        resumeState,
        repoRoot: opts.repoRoot,
        runnerOptions,
      });
    } catch (err) {
      console.error(`Failed to load blueprint: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  });

program
  .command('run-local-feature <taskId>')
  .description('Run the canonical local-only implement-feature blueprint')
  .requiredOption('--prompt <text>', 'Feature prompt to implement')
  .option('--adapter <id>', 'Local adapter id', 'local-ollama')
  .option('--base-branch <branch>', 'Base branch', 'main')
  .option('--repo-root <path>', 'Repository root for state persistence', process.cwd())
  .action(async (
    taskId: string,
    opts: { prompt: string; adapter: string; baseBranch: string; repoRoot: string }
  ) => {
    const blueprint = createImplementFeatureLocalBlueprint({
      taskId,
      prompt: opts.prompt,
      adapterId: opts.adapter,
      repoRoot: opts.repoRoot,
      baseBranch: opts.baseBranch,
    });
    const runnerOptions = createLocalFirstRunnerOptions(opts.repoRoot);
    console.clear();
    (await loadTui()).launchApp({
      blueprint,
      repoRoot: opts.repoRoot,
      runnerOptions,
    });
  });

program
  .command('resume <runId>')
  .description('Resume a saved run with a supplied blueprint file')
  .requiredOption('--blueprint <path>', 'Path to blueprint JSON used for the run')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--local-first', 'Use local-first runner options')
  .action(async (runId: string, opts: { blueprint: string; repoRoot: string; localFirst?: boolean }) => {
    const persistence = new StatePersistence(opts.repoRoot);
    const resumeState = await persistence.load(runId);
    const raw = await readFile(path.resolve(opts.blueprint), 'utf-8');
    const parsed = JSON.parse(raw);
    const result = BlueprintSchema.safeParse(parsed);
    if (!result.success) {
      console.error('Invalid blueprint provided for resume.');
      process.exit(1);
    }
    const blueprint: Blueprint = result.data as Blueprint;
    const runnerOptions = opts.localFirst ? createLocalFirstRunnerOptions(opts.repoRoot) : undefined;
    console.clear();
    (await loadTui()).launchApp({
      blueprint,
      resumeState,
      repoRoot: opts.repoRoot,
      runnerOptions,
    });
  });

program
  .command('inspect-run <runId>')
  .description('Print detailed run status and quality metadata')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .action(async (runId: string, opts: { repoRoot: string }) => {
    const persistence = new StatePersistence(opts.repoRoot);
    const state = await persistence.load(runId);
    console.log(`Run:       ${state.runId}`);
    console.log(`Blueprint: ${state.blueprintId}`);
    console.log(`Status:    ${state.status}`);
    console.log(`Started:   ${state.startedAt}`);
    console.log(`Completed: ${state.completedAt ?? 'in progress'}`);
    console.log(`Retries:   ${state.totalRetries}`);
    if (state.runPolicy) {
      console.log(`Mode:      ${state.runPolicy.mode}`);
      console.log(`Cloud FB:  ${state.runPolicy.cloudFallbackAllowed ? 'enabled' : 'disabled'}`);
    }
    if (state.quality?.evaluatorOverall !== undefined) {
      console.log(`Eval:      ${state.quality.evaluatorOverall}`);
    }
    if (state.escalationReason) {
      console.log(`Escalated: ${state.escalationReason}`);
    }
  });

program
  .command('list-runs')
  .description('List saved blueprint runs from .aladeen/runs/')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--no-sweep', 'Skip the stale-run sweep (default: sweep before listing)')
  .action(async (opts: { repoRoot: string; sweep: boolean }) => {
    const persistence = new StatePersistence(opts.repoRoot);

    if (opts.sweep) {
      const swept = await persistence.sweepStale();
      if (swept.length > 0) {
        console.log(`Marked ${swept.length} stale run(s) as abandoned:`);
        for (const id of swept) console.log(`  ${id}`);
        console.log('');
      }
    }

    const runs = await persistence.list();
    if (runs.length === 0) {
      console.log('No saved runs found.');
      return;
    }

    console.log(`Found ${runs.length} run(s):\n`);
    for (const state of runs) {
      console.log(`  ${state.runId}`);
      console.log(`    Blueprint: ${state.blueprintId}`);
      console.log(`    Status:    ${state.status}`);
      console.log(`    Started:   ${state.startedAt}`);
      console.log(`    Completed: ${state.completedAt ?? 'in progress'}`);
      if (state.escalationReason) {
        console.log(`    Reason:    ${state.escalationReason.slice(0, 120)}`);
      }
      console.log('');
    }
  });

program
  .command('failure-patterns')
  .description('Group failed/escalated/abandoned runs by (nodeId, outcome) to surface dominant failure modes')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .action(async (opts: { repoRoot: string }) => {
    const persistence = new StatePersistence(opts.repoRoot);
    const runs = await persistence.list();
    const buckets = bucketFailures(runs);

    if (buckets.length === 0) {
      console.log(runs.length === 0 ? 'No saved runs found.' : `All ${runs.length} run(s) completed cleanly — no failure patterns.`);
      return;
    }

    console.log(`Found ${buckets.length} failure pattern(s) across ${runs.length} run(s):\n`);
    for (const b of buckets) {
      const location = b.nodeId === '__run__' ? 'run-level' : `node "${b.nodeId}"`;
      console.log(`  [${b.count}×] ${b.outcome} at ${location}`);
      console.log(`    Sample runs: ${b.sampleRunIds.join(', ')}`);
      if (b.sampleErrors.length > 0) {
        console.log(`    Sample error: ${b.sampleErrors[0]}`);
      }
      console.log('');
    }
  });

program
  .command('ingest <source>')
  .description('Ingest sessions from a supported agent or a ChatGPT export')
  .option('--path <path>', 'Source path or ChatGPT export')
  .option('--repo-root <path>', 'Repository root for storage', process.cwd())
  .option('--include-subagents', 'Include subagent sessions')
  .option('--quiet', 'Suppress per-session output')
  .action(async (source: string, opts: { path?: string; repoRoot: string; includeSubagents?: boolean; quiet?: boolean }) => {
    if (!SOURCE_NAMES.some(name => name === source)) {
      console.error(`Unknown source "${source}". Supported: ${SOURCE_NAMES.join(', ')}`);
      process.exitCode = 1;
      return;
    }
    const name = source as SourceName;
    const definition = createSources(opts.repoRoot)[name];
    const sourcePath = opts.path ?? (name === 'claude-code' && definition.defaultPath
      ? path.join(definition.defaultPath, path.resolve(opts.repoRoot).replace(/[\\/:]/g, '-'))
      : definition.defaultPath);
    if (!sourcePath) {
      console.error(`${source} requires --path`);
      process.exitCode = 1;
      return;
    }
    try {
      const allProjects = name === 'claude-code' && definition.defaultPath !== undefined
        && path.resolve(sourcePath) === path.resolve(definition.defaultPath);
      const targets = await definition.list(sourcePath, {
        includeSubagents: opts.includeSubagents || (name === 'claude-code' && !allProjects),
        allProjects,
      });
      if (!targets.length) {
        console.error(`No sessions found at ${sourcePath}`);
        process.exitCode = 1;
        return;
      }
      const storage = userStorage();
      const summary = await runIngestPipeline({
        sourceLabel: definition.label, sourcePath, targets,
        ingestOne: target => target.ingest(),
        displayId: (target, result) => result?.trace.sessionId ?? target.key,
        storage, quiet: opts.quiet,
      });
      await applyProjectLinks(storage, new ProjectLinkStore(opts.repoRoot, storage.dataDir));
      if (summary.errors.length) process.exitCode = 1;
    } catch (error) {
      console.error(`Could not ingest ${source}: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  });

program
  .command('sync')
  .description('Incrementally ingest installed agent sessions')
  .option('--source <name...>', 'Only sync these sources')
  .option('--force', 'Reimport unchanged files')
  .option('--adopt <folder>', 'Import sessions from an older repository store')
  .option('--include-subagents', 'Include subagent sessions')
  .option('--quiet', 'Suppress per-file errors')
  .option('--repo-root <path>', 'Repository root for storage', process.cwd())
  .action(async (opts: { source?: string[]; force?: boolean; includeSubagents?: boolean; quiet?: boolean; repoRoot: string; adopt?: string }) => {
    const invalid = opts.source?.filter(source => !SOURCE_NAMES.some(name => name === source) || source === 'chatgpt') ?? [];
    if (invalid.length) {
      console.error(`Unknown sync source: ${invalid.join(', ')}. Supported: ${SOURCE_NAMES.filter(name => name !== 'chatgpt').join(', ')}`);
      process.exitCode = 1;
      return;
    }
    const summary = await runSync({
      repoRoot: opts.repoRoot, storage: userStorage(), adopt: opts.adopt,
      sources: opts.source as SourceName[] | undefined, force: opts.force,
      includeSubagents: opts.includeSubagents, log: opts.quiet ? undefined : line => console.error(line),
    }).catch((error: unknown) => {
      if (!(error instanceof SyncBusyError)) throw error;
      console.error(`${error.message} Try again when it finishes.`);
      process.exitCode = 1;
    });
    if (!summary) return;
    console.log('Source           Found  Imported  Unchanged  Empty  Failed  Status');
    for (const s of summary.sources) {
      console.log(`${s.source.padEnd(17)}${String(s.found).padStart(5)}${String(s.imported).padStart(10)}${String(s.unchanged).padStart(11)}${String(s.empty).padStart(7)}${String(s.failed).padStart(8)}  ${s.notInstalled ? 'not installed' : s.message ?? ''}`);
    }
    console.log(`Relinked: ${summary.relinked}`);
    if (opts.adopt) console.log(`Adopted: ${summary.adopted}`);
    if (summary.cleaned) console.log(`Cleaned with newer redaction rules: ${summary.cleaned}`);
    const localDir = path.join(opts.repoRoot, '.aladeen');
    const localIsReal = await Promise.all([localDir, path.join(localDir, 'ingested')].map(dir => lstat(dir).then(info => info.isDirectory()).catch(() => false)));
    if (!opts.adopt && localIsReal.every(Boolean) && (await new IngestStorage(opts.repoRoot).listSessionIds()).length) {
      console.log(`To import the older local store: aladeen sync --adopt "${opts.repoRoot}"`);
    }
    console.log('\nNext: aladeen coach');
    if (summary.sources.some(s => s.failed)) process.exitCode = 1;
  });

program
  .command('report')
  .description('Print failure pattern report from ingested sessions')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--all', 'Include successful sessions in the per-session table')
  .option('--limit <n>', 'Max sessions in per-session table', '20')
  .action(async (opts: { repoRoot: string; all?: boolean; limit: string }) => {
    const storage = openStorage(opts.repoRoot);
    const digests = await storage.listDigests();
    const limit = Number.parseInt(opts.limit, 10);
    console.log(formatReport(digests, {
      failuresOnly: !opts.all,
      limitSessions: Number.isFinite(limit) ? limit : 20,
    }));
  });

program
  .command('replay <fingerprint>')
  .description('Drill into all sessions matching a patternFingerprint (prefix match when unambiguous)')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--max-sessions <n>', 'Max sessions to deep-load', '10')
  .action(async (fp: string, opts: { repoRoot: string; maxSessions: string }) => {
    const storage = openStorage(opts.repoRoot);
    const max = Number.parseInt(opts.maxSessions, 10);
    const result = await replayFingerprint(fp, storage, {
      maxDeepLoad: Number.isFinite(max) ? max : 10,
    });
    if (result.matchedDigests.length === 0) {
      console.error(result.markdown);
      process.exit(1);
    }
    console.log(result.markdown);
  });

program
  .command('remedy <fingerprint>')
  .description('Remedy a failing fingerprint. Default: read-only suggestion (a known-fix pointer, or prior sessions of the same shape that later completed). With --apply: run a proven Class-A known-fix in an isolated worktree and show the diff — it never merges and never runs your agent.')
  .option('--repo-root <path>', 'Repository root (where .aladeen/ lives)', process.cwd())
  .option('--max-samples <n>', 'Max resolved siblings to deep-load for evidence', '3')
  .option('--apply', 'Opt-in: run a proven Class-A known-fix in an isolated worktree (suggests only, otherwise)')
  .option('--dir <path>', 'Target repo to repair when --apply (defaults to --repo-root)')
  .option('--keep', 'Keep the isolated worktree after --apply for inspection')
  .action(async (fp: string, opts: { repoRoot: string; maxSamples: string; apply?: boolean; dir?: string; keep?: boolean }) => {
    const storage = openStorage(opts.repoRoot);
    const max = Number.parseInt(opts.maxSamples, 10);
    const result = await suggestRemedy(fp, storage, {
      maxResolvedSamples: Number.isFinite(max) ? max : 3,
    });
    // No bucket matched at all → error exit (mirrors `replay`). A matched bucket
    // with tier 'none' is a valid, successful answer (prints the honest no-remedy markdown).
    if (result.failingDigests.length === 0) {
      console.error(result.markdown);
      process.exit(1);
    }
    console.log(result.markdown);

    if (!opts.apply) return;

    // --apply: opt-in, isolated execution of a runnable Class-A known-fix ONLY. `runnableFix`
    // (inside applyRemedy) declines anything else honestly; nothing touches the real working tree.
    const targetRepo = opts.dir ?? opts.repoRoot;
    const applyResult = await applyRemedy(result, { keepWorktree: opts.keep }, defaultApplyDeps(targetRepo));
    console.log('\n' + applyResult.markdown);
    // Exit semantics: declined (not runnable) → 0; ran → surface the fix's own exit code so CI sees failures.
    if (applyResult.applied && typeof applyResult.exitCode === 'number' && applyResult.exitCode !== 0) {
      process.exit(applyResult.exitCode);
    }
  });

program
  .command('loops')
  .description('Suggest loop automations from recurring shapes in your session history: which workflows could become a Claude Code /loop, a /schedule routine, or a .claude/loop.md check. Read-only; suggests, never creates or runs them.')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--min-sessions <n>', 'Recurrence floor for a candidate', '3')
  .option('--json', 'Print machine-readable candidates')
  .action(async (opts: { repoRoot: string; minSessions: string; json?: boolean }) => {
    const storage = openStorage(opts.repoRoot);
    const min = Number.parseInt(opts.minSessions, 10);
    const report = await suggestLoops(storage, {
      minSessions: Number.isFinite(min) ? min : 3,
    });
    if (opts.json) {
      console.log(JSON.stringify({
        candidates: report.candidates,
        sessionsScanned: report.sessionsScanned,
        humanAsksFound: report.humanAsksFound,
        noiseFiltered: report.noiseFiltered,
        fanoutFiltered: report.fanoutFiltered,
      }, null, 2));
      return;
    }
    console.log(report.markdown);
  });

program
  .command('learn')
  .description('Mine lessons from ingested sessions: deterministic detectors → cross-session consolidation → decay-ranked store (.aladeen/lessons/). Suggests; writes agent guidance only with --apply.')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--apply', 'Write top corroborated lessons into an Aladeen-owned fenced block (default target: AGENTS.md)')
  .option('--target <path>', 'Actuation file for --apply (overrides the default)')
  .option('--claude-md', 'Actuate into CLAUDE.md instead of AGENTS.md')
  .option('--json', 'Print a machine-readable summary')
  .action(async (opts: {
    repoRoot: string; apply?: boolean; target?: string; claudeMd?: boolean; json?: boolean;
  }) => {
    const storage = openStorage(opts.repoRoot);
    const store = new LessonStore(opts.repoRoot);
    const result = await runLearn(storage, store, { projectId: new ProjectResolver().resolve(path.resolve(opts.repoRoot))?.projectId });

    if (result.summary.sessionsScanned === 0) {
      console.error('No sessions of this project found. Reviewing stored lessons only; run `aladeen sync` to import sessions.');
    }

    const reviewedAt = new Date();
    const reviewTarget = opts.target ? path.dirname(path.resolve(opts.target)) : opts.repoRoot;
    const reviewContext = await loadReviewContext(storage, reviewTarget);
    const review = reviewLessons(result.lessons, reviewedAt, reviewContext);
    await store.writeReview(review);
    let applied: { filePath: string; written: boolean; lessonCount: number } | undefined;
    if (opts.apply) {
      const now = reviewedAt;
      const target = opts.target
        ?? path.join(opts.repoRoot, opts.claudeMd ? 'CLAUDE.md' : 'AGENTS.md');
      const applyResult = await applyLearnedBlock(target, result.lessons, now, undefined, reviewContext);
      applied = { filePath: applyResult.filePath, written: applyResult.written, lessonCount: applyResult.lessonCount };
      if (applyResult.written) {
        markWithdrawn(result.lessons, applyResult.selected, target, opts.claudeMd ? 'claude-md' : 'agents-md', now);
        markActuated(applyResult.selected, target, opts.claudeMd ? 'claude-md' : 'agents-md', now);
        await store.writeAll(result.lessons);
      }
    }

    if (opts.json) {
      console.log(JSON.stringify({ summary: result.summary, review, applied }, null, 2));
      return;
    }

    console.log(formatLearnSummary(result.summary));
    console.log(`Review: ${review.filter((d) => d.verdict === 'approve').length} approved, ${review.filter((d) => d.verdict === 'hold').length} held, ${review.filter((d) => d.verdict === 'reject').length} rejected. Use aladeen lessons --review for reasons.`);
    if (applied) {
      console.log('');
      console.log(applied.written
        ? `Wrote ${applied.lessonCount} lesson(s) into ${applied.filePath} (fenced block — re-run \`learn --apply\` to refresh).`
        : 'Managed block already matches the reviewed selection; no write needed.');
    }
  });

program
  .command('lessons')
  .description('List learned lessons ranked by decay-weighted retention')
  .option('--repo-root <path>', 'Repository root', process.cwd())
  .option('--all', 'Include retired lessons')
  .option('--all-projects', 'Include lessons from other projects')
  .option('--review', 'Preview deterministic actuation decisions without changing guidance')
  .option('--json', 'Print raw lesson JSON')
  .option('--export-md <dir>', 'Export lessons as semantic Markdown notes (Obsidian/basic-memory-compatible)')
  .action(async (opts: { repoRoot: string; all?: boolean; allProjects?: boolean; review?: boolean; json?: boolean; exportMd?: string }) => {
    const store = new LessonStore(opts.repoRoot);
    const allLessons = await store.list();
    const projectId = new ProjectResolver().resolve(path.resolve(opts.repoRoot))?.projectId;
    const lessons = opts.allProjects ? allLessons : allLessons.filter(lesson => !lesson.scope.projectId || lesson.scope.projectId === projectId);
    const hidden = allLessons.length - lessons.length;
    if (hidden) console.error(`${hidden} other-project lesson(s) hidden. Use --all-projects to show them.`);

    if (opts.review) {
      const context = await loadReviewContext(openStorage(opts.repoRoot), opts.repoRoot);
      const decisions = reviewLessons(lessons, new Date(), context);
      console.log(opts.json ? JSON.stringify(decisions, null, 2)
        : decisions.map((d) => `${d.lessonId} ${d.verdict}: ${d.reasons.join(', ')}`).join('\n') || 'No lessons to review.');
      return;
    }
    if (opts.exportMd) {
      const count = await exportLessonsMarkdown(lessons, opts.exportMd);
      console.log(count === 0
        ? 'No lessons to export. Run `aladeen learn` first.'
        : `Exported ${count} lesson note(s) to ${opts.exportMd}`);
      return;
    }
    if (opts.json) {
      console.log(JSON.stringify(rankLessons(lessons), null, 2));
      return;
    }
    console.log(formatLessons(lessons, { includeRetired: opts.all }));
  });

const daemon = program
  .command('daemon')
  .description('Run Aladeen maintenance silently during a late-hour idle window');

daemon
  .command('once')
  .description('Run one idle-gated maintenance pass; exits without work when the machine is active or outside the window')
  .option('--repo-root <path>', 'Repository root for .aladeen storage', process.cwd())
  .option('--window <range>', 'Local late-hour window, HH:MM-HH:MM', '01:00-05:00')
  .option('--min-idle-minutes <n>', 'Required system idle time before running', '20')
  .option('--min-interval-hours <n>', 'Minimum hours between successful maintenance runs', '20')
  .option('--wait', 'Wait inside the current window until the machine becomes idle')
  .option('--check-interval-minutes <n>', 'Polling interval while --wait is active', '5')
  .option('--quiet', 'Suppress human output; still writes daemon log')
  .option('--target <path>', 'Actuation target file (default: AGENTS.md under repo root)')
  .option('--claude-md', 'Actuate into CLAUDE.md instead of AGENTS.md')
  .option('--no-apply', 'Ingest and learn, but do not update the learned block')
  .action(async (opts: {
    repoRoot: string; window: string; minIdleMinutes: string; minIntervalHours: string;
    wait?: boolean; checkIntervalMinutes: string; quiet?: boolean; target?: string; claudeMd?: boolean; apply: boolean;
  }) => {
    const repoRoot = path.resolve(opts.repoRoot);
    const out = await runDaemonOnce({
      repoRoot,
      window: opts.window,
      minIdleMinutes: parsePositiveInt(opts.minIdleMinutes, '--min-idle-minutes'),
      minIntervalHours: parsePositiveInt(opts.minIntervalHours, '--min-interval-hours'),
      wait: Boolean(opts.wait),
      checkIntervalMs: parsePositiveInt(opts.checkIntervalMinutes, '--check-interval-minutes') * 60_000,
      target: opts.target,
      claudeMd: opts.claudeMd,
      apply: opts.apply,
      logFile: path.join(repoRoot, '.aladeen', 'daemon', 'daemon.log'),
    });
    if (!opts.quiet) {
      console.log(out.ran
        ? `Aladeen daemon maintenance ran: ${out.result?.sources.map((s) => `${s.source}:${s.status}`).join(', ')}`
        : `Aladeen daemon skipped: ${out.decision.reason}`);
    }
  });

daemon
  .command('run')
  .description('Long-running low-resource loop; use the Windows task installer for normal use')
  .option('--repo-root <path>', 'Repository root for .aladeen storage', process.cwd())
  .option('--window <range>', 'Local late-hour window, HH:MM-HH:MM', '01:00-05:00')
  .option('--min-idle-minutes <n>', 'Required system idle time before running', '20')
  .option('--min-interval-hours <n>', 'Minimum hours between successful maintenance runs', '20')
  .option('--check-interval-minutes <n>', 'Polling interval', '5')
  .option('--quiet', 'Suppress console output')
  .action(async (opts: {
    repoRoot: string; window: string; minIdleMinutes: string; minIntervalHours: string; checkIntervalMinutes: string; quiet?: boolean;
  }) => {
    const repoRoot = path.resolve(opts.repoRoot);
    const checkIntervalMs = parsePositiveInt(opts.checkIntervalMinutes, '--check-interval-minutes') * 60_000;
    for (;;) {
      const out = await runDaemonOnce({
        repoRoot,
        window: opts.window,
        minIdleMinutes: parsePositiveInt(opts.minIdleMinutes, '--min-idle-minutes'),
        minIntervalHours: parsePositiveInt(opts.minIntervalHours, '--min-interval-hours'),
        wait: true,
        checkIntervalMs,
        logFile: path.join(repoRoot, '.aladeen', 'daemon', 'daemon.log'),
      });
      if (!opts.quiet) console.log(out.ran ? 'Aladeen daemon maintenance ran.' : `Aladeen daemon skipped: ${out.decision.reason}`);
      await new Promise((resolve) => setTimeout(resolve, checkIntervalMs));
    }
  });

daemon
  .command('install-windows-task')
  .description('Install a hidden Windows Task Scheduler job that runs daemon once during the idle window')
  .option('--repo-root <path>', 'Repository root for .aladeen storage', process.cwd())
  .option('--task-name <name>', 'Windows scheduled task name', 'Aladeen Nightly Idle Maintenance')
  .option('--window <range>', 'Local late-hour window, HH:MM-HH:MM', '01:00-05:00')
  .option('--min-idle-minutes <n>', 'Task Scheduler idle condition', '20')
  .option('--min-interval-hours <n>', 'Daemon min interval', '20')
  .option('--wait-timeout-hours <n>', 'How long Task Scheduler may wait for idle', '4')
  .action(async (opts: {
    repoRoot: string; taskName: string; window: string; minIdleMinutes: string; minIntervalHours: string; waitTimeoutHours: string;
  }) => {
    const result = await installWindowsTask({
      repoRoot: path.resolve(opts.repoRoot),
      taskName: opts.taskName,
      window: opts.window,
      minIdleMinutes: parsePositiveInt(opts.minIdleMinutes, '--min-idle-minutes'),
      minIntervalHours: parsePositiveInt(opts.minIntervalHours, '--min-interval-hours'),
      waitTimeoutHours: parsePositiveInt(opts.waitTimeoutHours, '--wait-timeout-hours'),
    });
    console.log(`Installed Windows task: ${result.taskName}`);
  });

daemon
  .command('compare')
  .description('Compare Aladeen self-improvement with OhMyPi and Hermes from local evidence')
  .action(() => {
    console.log(formatSelfImprovementComparison());
  });

program
  .command('dashboard')
  .description('Open the local Aladeen dashboard (retro sci-fi control center; reads .aladeen/ingested, 100% local)')
  .option('--repo-root <path>', 'Repository root that owns .aladeen/ingested', process.cwd())
  .option('--port <n>', 'Port to bind on 127.0.0.1 (0 = pick a free port)', '4173')
  .option('--no-open', 'Do not auto-open the browser; just print the URL')
  .action(async (opts: { repoRoot: string; port: string; open: boolean }) => {
    const { startDashboardServer } = await import('./dashboard/server.js');
    const { openBrowser } = await import('./dashboard/open-browser.js');
    const storage = openStorage(opts.repoRoot);
    const { url, close } = await startDashboardServer({
      storage,
      host: '127.0.0.1',
      port: Number.parseInt(opts.port, 10) || 0,
      repoRoot: opts.repoRoot,
    });
    console.log(`\n  ◢ ALADEEN online → ${url}`);
    console.log(`    100% local · 127.0.0.1 · Ctrl-C to stop\n`);
    if (opts.open) await openBrowser(url);
    const shutdown = () => { close().finally(() => process.exit(0)); };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

registerIntelCommands(program);
registerConnectCommands(program);

program
  .command('tui', { isDefault: true })
  .description('Launch the interactive multi-CLI TUI')
  .action(async () => {
    console.clear();
    (await loadTui()).launchApp();
  });

function parsePositiveInt(raw: string, flag: string): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return n;
}

program.parse(process.argv);
