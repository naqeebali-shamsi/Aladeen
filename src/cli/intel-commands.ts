import { Command } from 'commander';
import path from 'node:path';
import { buildCoachReport } from '../intel/coach.js';
import { detectDrift, formatDrift, splitByTime } from '../intel/drift.js';
import { evaluateGolden, evaluateRanking, formatEval, GoldenStore, type GoldenLabel } from '../intel/eval.js';
import { assignArm, evaluateExperiment, ExperimentStore, practiceTip } from '../intel/experiments.js';
import { computeFacts, humanFacts, loadFacts } from '../intel/facts.js';
import { draftFromFacts, formatResume, HandoffStore } from '../intel/handoff.js';
import { HiveStore } from '../intel/hive.js';
import { mineProcesses } from '../intel/process-mining.js';
import { compareSetups } from '../intel/routing.js';
import { analyzeSwitches } from '../intel/switching.js';
import { buildThreads, formatThreads } from '../intel/threads.js';
import { formatTransfer, runTransferTest } from '../intel/transfer.js';
import { attributePatterns, formatAttribution } from '../intel/attribution.js';
import { PRACTICES, TASK_TYPES, type PracticeId, type SessionFacts, type TaskType } from '../intel/types.js';
import { rankLessons } from '../learning/learn.js';
import { LessonStore } from '../learning/store.js';
import { ProjectResolver, type ProjectIdentity } from '../observability/project-identity.js';
import { ProjectLinkStore, suggestProjects } from '../observability/project-links.js';
import { openStorage, type IngestStorage } from '../observability/storage.js';

type Options = { repoRoot?: string; json?: boolean; project?: string; task?: string; since?: string; limit?: string; goal?: string; next?: string; app?: string; decision?: string[]; file?: string[]; failed?: string[]; question?: string[]; digest?: string; replace?: boolean };
type Context = { opts: Options; root: string; facts: SessionFacts[]; storage: IngestStorage };
type Result = { data: unknown; text: string };
type Handler = (ctx: Context, args: string[]) => Promise<Result> | Result;

function command(parent: Command, name: string, description: string): Command {
  return parent.command(name).description(description)
    .option('--repo-root <path>', 'Use this repository root.')
    .option('--json', 'Print JSON output.');
}
function action(cmd: Command, handler: Handler, needs: 'sessions' | 'nothing' = 'sessions'): void {
  cmd.action(async (...args: unknown[]) => {
    const current = args[args.length - 1];
    if (!(current instanceof Command)) return;
    const opts: Options = current.optsWithGlobals();
    const root = path.resolve(opts.repoRoot ?? process.cwd());
    try {
      const storage = openStorage(root);
      const facts = needs === 'sessions' ? await loadFacts(storage) : [];
      if (needs === 'sessions' && !facts.length) {
        console.log('No sessions yet. Run `aladeen sync` first.');
        return;
      }
      const positional = args.slice(0, -2).filter((arg): arg is string => typeof arg === 'string');
      const result = await handler({ opts, root, facts, storage }, positional);
      console.log(opts.json ? JSON.stringify(result.data, null, 2) : result.text);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });
}
function result(data: unknown, text: string): Result { return { data, text }; }
function identity(project?: string): ProjectIdentity {
  const value = new ProjectResolver().resolve(path.resolve(project ?? process.cwd()));
  if (!value) throw new Error('Could not resolve the project.');
  return value;
}
function taskType(value?: string): TaskType | undefined {
  if (value === undefined) return undefined;
  const found = TASK_TYPES.find(item => item === value);
  if (!found) throw new Error(`Unknown task type. Choose from: ${TASK_TYPES.join(', ')}.`);
  return found;
}
function practice(value: string | undefined): PracticeId {
  const found = PRACTICES.find(item => item === value);
  if (!found) throw new Error(`Unknown practice. Choose from: ${PRACTICES.join(', ')}.`);
  return found;
}
function scoped(facts: SessionFacts[], project?: string): SessionFacts[] {
  if (!project) return facts;
  const projectId = identity(project).projectId;
  return facts.filter(fact => fact.projectId === projectId);
}
function collect(value: string, previous: string[]): string[] { return [...previous, value]; }
// A pattern can exist once per project; labels are per pattern, so keep its best-ranked lesson.
async function ranked(root: string) {
  const seen = new Set<string>();
  return rankLessons(await new LessonStore(root).list()).filter(({ candidateKey }) => !seen.has(candidateKey) && seen.add(candidateKey));
}

export function registerIntelCommands(program: Command): void {
  const coach = command(program, 'coach', 'Review your working habits.');
  action(coach, ({ facts }) => { const report = buildCoachReport(facts); return result(report, report.markdown); });
  action(command(coach, 'start <practice>', 'Start a coaching experiment.'), async (_ctx, [name]) => {
    const experiment = await new ExperimentStore().start(practice(name), new Date());
    return result(experiment, `Started an experiment for ${experiment.practice}.`);
  }, 'nothing');
  action(command(coach, 'status', 'Show the active coaching experiment.'), async ({ facts }) => {
    const store = new ExperimentStore(); const experiment = await store.active();
    if (!experiment) return result(null, 'No active experiment. Run `aladeen coach start <practice>` to start one.');
    const report = evaluateExperiment(experiment, await store.exposures(experiment.id), facts);
    return result(report, report.markdown);
  });
  action(command(coach, 'stop', 'Stop the active coaching experiment.'), async ({ facts }) => {
    const store = new ExperimentStore(); const experiment = await store.stop(new Date());
    if (!experiment) return result(null, 'No active experiment.');
    const report = evaluateExperiment(experiment, await store.exposures(experiment.id), facts);
    return result(report, report.markdown);
  });
  const tip = command(coach, 'tip', 'Show a coaching tip.').option('--project <path>', 'Use this project.');
  action(tip, async ({ facts, opts }) => {
    const project = identity(opts.project); const store = new ExperimentStore(); const experiment = await store.active();
    if (!experiment) {
      const suggestion = buildCoachReport(facts).suggested;
      return result(suggestion, suggestion ? practiceTip(suggestion.practice) : 'No practice to suggest yet.');
    }
    const now = new Date(); const arm = assignArm(experiment, project.projectId, now);
    await store.recordExposure({ experimentId: experiment.id, projectId: project.projectId, day: now.toISOString().slice(0, 10), arm, at: now.toISOString() });
    return result({ arm, practice: arm === 'advise' ? experiment.practice : null }, arm === 'advise' ? practiceTip(experiment.practice) : 'No tip today (this is a comparison day).');
  });

  action(command(program, 'workflow', 'Analyze common workflows.').option('--task <type>', 'Filter by task type.'), ({ facts, opts }) => {
    const report = mineProcesses(facts, { taskType: taskType(opts.task) }); return result(report, report.markdown);
  });
  const evaluation = command(program, 'eval', 'Evaluate lesson ranking.');
  action(evaluation, async ({ facts, root }) => {
    const report = evaluateRanking(facts); const labels = await new GoldenStore(root).list();
    const golden = labels.length ? evaluateGolden((await ranked(root)).map(lesson => lesson.candidateKey), labels) : undefined;
    return result({ report, golden }, formatEval(report, golden));
  });
  action(command(evaluation, 'label <pattern-key> <relevance>', 'Label a pattern for evaluation.'), async ({ root }, [key, value]) => {
    if (value !== '0' && value !== '1' && value !== '2' && value !== '3') throw new Error('Relevance must be 0, 1, 2, or 3.');
    const relevance = value === '0' ? 0 : value === '1' ? 1 : value === '2' ? 2 : 3;
    const label: GoldenLabel = { key, relevance, labeledAt: new Date().toISOString() }; await new GoldenStore(root).set(label);
    return result(label, `Labeled ${key} with relevance ${relevance}.`);
  }, 'nothing');
  action(command(evaluation, 'unlabeled', 'List patterns that need labels.'), async ({ root }) => {
    const labels = new Set((await new GoldenStore(root).list()).map(label => label.key));
    const lessons = (await ranked(root)).filter(lesson => !labels.has(lesson.candidateKey)).slice(0, 10).map(({ candidateKey, statement }) => ({ candidateKey, statement }));
    return result(lessons, lessons.length ? lessons.map(lesson => `${lesson.candidateKey}: ${lesson.statement}`).join('\n') : 'No unlabeled patterns.');
  }, 'nothing');
  action(command(program, 'drift', 'Compare session mix over time.').option('--since <YYYY-MM-DD>', 'Split at this date.'), ({ facts, opts }) => {
    const human = humanFacts(facts); const dates = human.map(fact => fact.startedMs).filter((time): time is number => time !== null).sort((a, b) => a - b);
    let at = dates.length ? (dates[0] + dates[dates.length - 1]) / 2 : 0;
    if (opts.since !== undefined) {
      at = Date.parse(`${opts.since}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.since) || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== opts.since) throw new Error('Use a valid date in YYYY-MM-DD format.');
    }
    const split = splitByTime(human, at); const report = detectDrift(split.before, split.after);
    return result({ report, undated: split.undated }, `${formatDrift(report)}${split.undated ? `\nUndated sessions excluded: ${split.undated}.` : ''}`);
  });
  action(command(program, 'transfer', 'Evaluate transfer across projects.'), ({ facts }) => { const report = runTransferTest(facts); return result(report, formatTransfer(report)); });
  action(command(program, 'threads', 'Show connected work sessions.').option('--project <path>', 'Use this project.').option('--limit <number>', 'Limit the number of threads.', '10'), ({ facts, opts }) => {
    const limit = Number(opts.limit); if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Limit must be a positive integer.');
    const selected = scoped(facts, opts.project); const threads = buildThreads(selected); return result(threads.slice(0, limit), formatThreads(threads, selected, limit));
  });
  action(command(program, 'switches', 'Analyze switches between tools.'), ({ facts }) => { const report = analyzeSwitches(buildThreads(facts), facts); return result(report, report.markdown); });
  action(command(program, 'setups', 'Compare tool and model setups.'), ({ facts }) => { const report = compareSetups(facts); return result(report, report.markdown); });
  action(command(program, 'owners', 'Attribute recurring patterns.').option('--project <path>', 'Use this project.'), ({ facts, opts }) => {
    if (!opts.project) { const report = attributePatterns(facts); return result(report, report.markdown); }
    const projectId = identity(opts.project).projectId; const report = attributePatterns(facts); const items = report.items.filter(item => item.projectId === projectId);
    return result({ items }, formatAttribution(items));
  });
  const handoff = command(program, 'handoff', 'Save or resume a project handoff.');
  const save = command(handoff, 'save', 'Save a project handoff.').option('--project <path>', 'Use this project.').requiredOption('--goal <text>', 'Set the goal.').requiredOption('--next <text>', 'Set the next step.').option('--app <name>', 'Set the app.').option('--decision <text>', 'Record a decision.', collect, []).option('--file <path>', 'Record a changed file.', collect, []).option('--failed <text>', 'Record a failed attempt.', collect, []).option('--question <text>', 'Record an open question.', collect, []);
  action(save, async ({ opts }) => {
    const saved = await new HandoffStore().save(identity(opts.project), { goal: opts.goal!, nextStep: opts.next!, app: opts.app ?? '', decisions: opts.decision ?? [], filesChanged: opts.file ?? [], failedAttempts: opts.failed ?? [], openQuestions: opts.question ?? [] }, new Date());
    return result(saved, `Saved handoff for ${saved.projectLabel}.`);
  }, 'nothing');
  action(command(handoff, 'show', 'Show a project resume.').option('--project <path>', 'Use this project.'), async ({ storage, opts }) => {
    const cwd = path.resolve(opts.project ?? process.cwd()); const resolver = new ProjectResolver();
    const project = resolver.resolve(cwd);
    if (!project) throw new Error('Could not resolve the project.');
    const handoffs = await new HandoffStore().list(project.projectId, resolver.aliases(cwd)); const draft = draftFromFacts(project.projectId, await loadFacts(storage));
    return result({ handoffs, draft }, formatResume(handoffs, draft));
  }, 'nothing');
  const hive = command(program, 'hive', 'Manage file-based workflow sharing.');
  action(command(hive, 'status', 'Show sharing status.'), async () => { const status = await new HiveStore().status(); return result(status, status.optedIn ? 'Sharing is enabled.' : 'Sharing is disabled.'); }, 'nothing');
  action(command(hive, 'join', 'Enable workflow sharing.'), async () => { await new HiveStore().optIn(); return result({ optedIn: true }, 'Sharing is enabled. Nothing leaves this machine until you export a bundle and send it yourself. Bundles are pseudonymous, not anonymous: all your bundles carry the same random ID until you leave and join again.'); }, 'nothing');
  action(command(hive, 'leave', 'Disable workflow sharing.'), async () => { await new HiveStore().optOut(); return result({ optedIn: false }, 'Sharing is disabled.'); }, 'nothing');
  action(command(hive, 'preview', 'Preview the bundle without sharing.'), async ({ facts }) => { const preview = await new HiveStore().preview(facts); const message = 'Nothing has been shared. Bundles are pseudonymous, not anonymous: all your bundles carry the same random ID until you leave and join again.'; return result({ ...preview, message }, `${JSON.stringify(preview.bundle, null, 2)}\nDigest: ${preview.digest}\n${message}`); });
  action(command(hive, 'export <file>', 'Export a reviewed workflow bundle.').requiredOption('--digest <digest>', 'Confirm the preview digest.'), async ({ facts, opts }, [file]) => {
    await new HiveStore().exportBundle(facts, runTransferTest(facts), { digest: opts.digest!, outFile: file }); return result({ file }, `Exported bundle to ${file}.`);
  });
  action(command(hive, 'import <file>', 'Import a workflow bundle.').option('--replace', 'Replace an existing bundle from the same contributor.'), async ({ opts }, [file]) => { const imported = await new HiveStore().importBundle(file, { replace: opts.replace ?? false }); return result(imported, `Imported ${imported.cards} cards.`); }, 'nothing');
  action(command(hive, 'advice', 'Show shared workflow recommendations.').option('--task <type>', 'Filter by task type.'), async ({ opts }) => {
    const store = new HiveStore(); const advice = await store.recommendations({ taskType: taskType(opts.task) });
    if (advice.length) return result(advice, advice.map(item => item.text).join('\n'));
    const count = await store.contributorCount();
    return result(advice, count < 5 ? `At least 5 independent contributors are needed for recommendations. Contributors: ${count}.` : `Contributors: ${count}. No shared practice has enough evidence yet.`);
  }, 'nothing');
  action(command(program, 'link [session]', 'Link a ChatGPT session to a project.').option('--project <path>', 'Use this project.'), async ({ facts, opts, root, storage }, [session]) => {
    if (!session) {
      const suggestions = facts.filter(fact => fact.app === 'chatgpt' && !fact.projectId).map(fact => ({ sessionId: fact.sessionId, date: fact.startedMs === null ? null : new Date(fact.startedMs).toISOString().slice(0, 10), suggestions: suggestProjects(fact, facts) }));
      const text = suggestions.length ? suggestions.map(item => `${item.sessionId} ${item.date ?? 'undated'}\n${item.suggestions.length ? item.suggestions.map(s => `  ${s.label}: ${s.reasons.join('; ')}`).join('\n') : '  No suggestions.'}`).join('\n') : 'No unlinked ChatGPT sessions.';
      return result(suggestions, text);
    }
    if (!opts.project) throw new Error('Provide --project <path> to confirm a link.');
    const trace = await storage.loadTrace(session);
    if (!trace || trace.sessionId !== session || trace.agentCli.name !== 'chatgpt') throw new Error('ChatGPT session not found.');
    const project = { ...identity(opts.project), source: 'user-confirmed' as const };
    await new ProjectLinkStore(root, storage.dataDir).confirm(session, project);
    trace.workspace.projectId = project.projectId; trace.workspace.projectIdSource = project.source; trace.workspace.projectLabel = project.label;
    await storage.writeTrace(trace); await storage.writeFacts(computeFacts(trace));
    return result({ sessionId: session, project }, `Linked ${session} to ${project.label}.`);
  });
}
