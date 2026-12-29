import { runDetectors } from '../learning/detectors.js';
import { projectIdForTrace } from '../learning/scope.js';
import { computeDigest } from '../observability/digest.js';
import { classifyUserMessageOrigin } from '../observability/ingest/_shared/classify-origin.js';
import type { SessionTrace } from '../observability/session-trace.js';
import type { IngestStorage } from '../observability/storage.js';
import { FACTS_VERSION, type Activity, type PracticeId, type SessionFacts, type TaskType, type TroubleReason } from './types.js';

const tools: Record<string, Activity> = {
  read: 'read', read_file: 'read', readfile: 'read', readlints: 'read', view: 'read', notebookread: 'read',
  grep: 'search', rg: 'search', glob: 'search', find: 'search', semanticsearch: 'search', search_file_content: 'search', list_directory: 'search', listdir: 'search', ls: 'search',
  edit: 'edit', delete: 'edit', write: 'edit', replace: 'edit', write_file: 'edit', apply_patch: 'edit', strreplace: 'edit', multiedit: 'edit', ast_edit: 'edit',
  webfetch: 'web', websearch: 'web', web_search: 'web',
  todowrite: 'plan', todo: 'plan', createplan: 'plan', update_plan: 'plan', exitplanmode: 'plan',
  task: 'delegate', agent: 'delegate', spawn_agent: 'delegate', followup_task: 'delegate', send_message: 'delegate',
  ask: 'ask', askuserquestion: 'ask', askquestion: 'ask', request_user_input: 'ask',
};
const shells: Record<string, true> = {
  bash: true, shell: true, shell_command: true, exec_command: true, run_shell_command: true, powershell: true,
};

export function classifyActivity(toolName: string, args: Record<string, unknown>): Activity {
  const name = toolName.toLowerCase();
  let command: string;
  if (name === 'exec' || name === 'functions.exec') {
    const input = typeof args.input === 'string' ? args.input : '';
    if (input.includes('apply_patch')) return 'edit';
    const commands = [...input.matchAll(/(?:["'](?:cmd|command)["']|\b(?:cmd|command))\s*:\s*(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)].map(match => match[2]!);
    if (commands.length) command = commands.join(' && ');
    else return input.includes('web__') ? 'web' : 'shell';
  } else {
    if (!shells[name]) return tools[name] ?? 'other';
    const input = args.command ?? args.cmd ?? args.input;
    command = typeof input === 'string' ? input : Array.isArray(input) ? input.filter((x): x is string => typeof x === 'string').join(' ') : '';
  }
  const classes = command.split(/&&|\|\||[;|\n]/).map((part): Activity => {
    if (/\b(?:vitest|jest|pytest)\b|\bnpm\s+(?:run\s+)?test\b|\b(?:go|cargo|dotnet)\s+test\b/i.test(part)) return 'test';
    if (/\b(?:tsc|eslint|make)\b|\bnpm\s+run\s+(?:build|typecheck|lint)\b|\bcargo\s+build\b/i.test(part)) return 'build';
    if (/\b(?:git|gh)\b/i.test(part)) return 'git';
    if (/^\s*(?:cat|ls|head|tail|type|get-content)\b/i.test(part) || /^\s*sed\s+-n\b/i.test(part)) return 'read';
    if (/^\s*(?:rg|grep|find|fd)\b/i.test(part)) return 'search';
    return 'shell';
  });
  const priority: Activity[] = ['test', 'build', 'git', 'shell', 'search', 'read'];
  return priority.find((activity) => classes.includes(activity)) ?? 'shell';
}

export function classifyTask(ask: string | undefined): TaskType {
  const text = (ask ?? '').slice(0, 600);
  const rules: Array<[TaskType, RegExp]> = [
    ['bugfix', /\b(?:fix|bug|broken|error|crash|fail(?:ure|ing)?|not working|doesn't work|wrong|debug|issue with)\b/i],
    ['feature', /\b(?:add|implement|create|build|feature|support|make|write|generate|set up|setup|integrate|enable)\b/i],
    ['refactor', /\b(?:refactor|restructure|reorganize|simplify|cleanup|clean up|rename|consolidate|merge|clean)\b/i],
    ['review', /\b(?:review|audit|inspect|assess|assessment|check|verify|evaluate|critique)\b/i],
    ['test', /\b(?:test|tests|testing|coverage)\b/i],
    ['docs', /\b(?:docs|documentation|document|readme|changelog|notes)\b/i],
    ['design', /\b(?:design|layout|style|ui|ux|landing|animation|logo|visual|page(?=\b[^.!?\n]*\b(?:design|layout|style|ui|ux|visual)\b))\b/i],
    ['ops', /\b(?:deploy|deployment|ci|infrastructure|docker|release|publish|install|configure|server|domain|hosting|migrate)\b/i],
    ['research', /\b(?:research|investigate|explain|explore|compare|understand|gather|find|look into|analy[sz]e|summari[sz]e|what|why|how|figure out)\b/i],
  ];
  let task: TaskType = 'other';
  let earliest = Infinity;
  for (const [type, pattern] of rules) {
    const match = pattern.exec(text);
    if (match && match.index < earliest) {
      earliest = match.index;
      task = type;
    }
  }
  return task;
}

export function inferTask(ask: string | undefined, activity: Activity[], files: string[]): TaskType {
  const task = classifyTask(ask);
  if (task !== 'other') return task;
  if (files.length > 0 && files.every((file) => /\.(?:md|txt)$/i.test(file))) return 'docs';
  if (!activity.includes('edit') && activity.some((item) => item === 'read' || item === 'search' || item === 'web')) return 'research';
  return 'other';
}

export function lengthBucket(f: SessionFacts): 'short' | 'medium' | 'long' | 'very-long' {
  if (f.toolResults < 20) return 'short';
  if (f.toolResults < 60) return 'medium';
  if (f.toolResults < 200) return 'long';
  return 'very-long';
}

function hasFailingEditRun(trace: SessionTrace): boolean {
  let path: string | undefined;
  let changes = 0;
  let failures = 0;
  // Repeated edits alone are common in long sessions; failures distinguish a troubled run.
  for (const event of trace.events) {
    if (event.kind === 'file_change') {
      if (event.path !== path) {
        path = event.path;
        changes = 0;
        failures = 0;
      }
      changes++;
    } else if (event.kind === 'tool_result' && !event.ok && path !== undefined) {
      failures++;
    }
    if (changes >= 5 && failures >= 2) return true;
  }
  return false;
}

export function promptPractices(ask: string): Partial<Record<PracticeId, boolean>> {
  const listItems = (ask.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/gm) ?? []).length;
  const extraIntents = (ask.match(/\b(?:and also|and then|also,|plus,)/gi) ?? []).length;
  return {
    'names-file': /(?:\b[\w.-]+[\\/])+[\w.-]+|\b[\w-]+\.(?:ts|tsx|js|jsx|json|md|py|go|rs|java|cs|c|h|cpp|css|html|yaml|yml|toml|sh|sql|xml|txt|swift)\b/i.test(ask),
    'states-done-criteria': /\b(?:should|must|expect|verify|ensure|so that|acceptance|done when|passes)\b/i.test(ask),
    'gives-context': ask.trim().split(/\s+/).filter(Boolean).length >= 40,
    'single-request': listItems < 3 && extraIntents < 2,
  };
}

export function computeFacts(trace: SessionTrace): SessionFacts {
  const digest = computeDigest(trace);
  const patterns = [...new Set(runDetectors({ trace, digest }).map((candidate) => candidate.candidateKey))];
  const humanMessages = trace.events.flatMap((event) => event.kind === 'user_message' && (event.origin ?? classifyUserMessageOrigin(event.text)) === 'human' ? [event.text] : []);
  const rawAsk = humanMessages[0];
  const ask = rawAsk?.replace(/\s+/g, ' ').trim().slice(0, 600);
  const allActivity = trace.events.flatMap((event) => event.kind === 'tool_call' ? [classifyActivity(event.toolName, event.args)] : []);
  const activity = allActivity.filter((item, index) => index === 0 || item !== allActivity[index - 1]).slice(0, 400);
  const files = [...new Set(trace.events.flatMap((event) => event.kind === 'file_change' ? [event.path] : []))].slice(0, 200);
  const results = trace.events.filter((event) => event.kind === 'tool_result');
  const toolFailures = results.filter((event) => !event.ok).length;
  const troubleReasons: TroubleReason[] = [];
  if (results.length > 0 && toolFailures / results.length >= 0.2) troubleReasons.push('high-tool-failure');
  if (hasFailingEditRun(trace)) troubleReasons.push('edit-loop');
  if (patterns.some((key) => key === 'correction-followup' || key.startsWith('correction-followup|'))) troubleReasons.push('user-correction');
  if (trace.outcome === 'interrupted') troubleReasons.push('interrupted');
  if (trace.outcome === 'errored') troubleReasons.push('errored');
  if (trace.outcome === 'gave_up') troubleReasons.push('gave-up');
  const practices = rawAsk ? promptPractices(rawAsk) : {};
  const firstEdit = allActivity.indexOf('edit');
  if (firstEdit !== -1) {
    const lastEdit = allActivity.lastIndexOf('edit');
    practices['explore-before-edit'] = allActivity.slice(0, firstEdit).some((item) => item === 'read' || item === 'search');
    practices['verify-after-edit'] = allActivity.slice(lastEdit + 1).some((item) => item === 'test' || item === 'build');
    if (allActivity.filter((item) => item === 'edit').length >= 3) practices['plan-first'] = allActivity.slice(0, firstEdit).includes('plan');
  }
  return {
    version: FACTS_VERSION, sessionId: trace.sessionId, parentSessionId: trace.parentSessionId,
    projectId: trace.client ? trace.workspace.projectId : projectIdForTrace(trace), projectLabel: trace.workspace.projectLabel,
    app: trace.client?.app ?? trace.agentCli.name, provider: trace.client?.provider, model: trace.client?.model,
    initiator: trace.client?.initiator ?? (trace.parentSessionId ? 'subagent' : 'unknown'),
    gitBranch: trace.workspace.gitBranch ?? undefined,
    startedMs: trace.startedAt ? Date.parse(trace.startedAt) : null, endedMs: trace.endedAt ? Date.parse(trace.endedAt) : null,
    outcome: trace.outcome, taskType: inferTask(ask, allActivity, files), ask, humanTurns: humanMessages.length,
    toolResults: results.length, toolFailures, activity, files, patterns,
    hitLimit: trace.events.some((event) => (event.kind === 'error' || event.kind === 'tool_result') && (event.errorClass === 'rate_limit' || event.errorClass === 'context_overflow')),
    practices, judgeable: results.length >= 3 && trace.outcome !== 'running' && trace.outcome !== 'unknown',
    trouble: troubleReasons.length > 0, troubleReasons,
  };
}

export async function loadFacts(storage: IngestStorage): Promise<SessionFacts[]> {
  const facts: SessionFacts[] = [];
  for (const id of await storage.listSessionIds()) {
    let item = await storage.loadStoredFacts(id);
    if (!item) {
      const trace = await storage.loadTrace(id);
      if (!trace) continue;
      item = computeFacts(trace);
      await storage.writeFacts(item);
    }
    facts.push(item);
  }
  return facts.sort((a, b) => (a.startedMs ?? Infinity) - (b.startedMs ?? Infinity) || a.sessionId.localeCompare(b.sessionId));
}

export function humanFacts(facts: SessionFacts[]): SessionFacts[] {
  return facts.filter((item) => item.initiator === 'human' && !item.parentSessionId);
}
