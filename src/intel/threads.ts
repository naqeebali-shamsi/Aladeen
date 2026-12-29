import { createHash } from 'node:crypto';
import { humanFacts } from './facts.js';
import type { SessionFacts, ThreadLink, WorkThread } from './types.js';

const HOUR = 3_600_000;
const DEFAULT_BRANCHES = new Set(['main', 'master', 'develop', 'trunk', 'head']);
const STOPWORDS = new Set(['about', 'after', 'also', 'and', 'before', 'change', 'could', 'from', 'have', 'into', 'make', 'please', 'that', 'the', 'their', 'then', 'these', 'this', 'those', 'using', 'want', 'with', 'would', 'your']);
const UBIQUITOUS_FILES: Record<string, true> = {
  'package.json': true, 'readme.md': true, 'changelog.md': true, 'tsconfig.json': true,
  '.gitignore': true, 'agents.md': true, 'claude.md': true, 'package-lock.json': true,
  'npm-shrinkwrap.json': true, 'pnpm-lock.yaml': true, 'bun.lockb': true,
};
const CONTINUATION = /\b(?:continue|resume|pick up where|left off|take over|taking over|took over|hand off|handoff|handover|carry on|as discussed|previous (?:session|agent|chat)|where we were)\b/i;

const TOOL_NAMES: ReadonlyArray<[prefix: string, names: string]> = [
  ['claude', 'claude'], ['codex', 'codex|chatgpt'], ['omp', 'omp|oh my pi'], ['cursor', 'cursor'],
  ['gemini', 'gemini|antigravity'], ['opencode', 'opencode'], ['chatgpt', 'chatgpt|gpt'],
];

// 'past-work' means the ask talks about what that tool already did, which
// "ask codex about databases" does not.
function toolMention(app: string, ask: string): 'none' | 'named' | 'past-work' {
  const names = TOOL_NAMES.find(([prefix]) => app.toLowerCase().startsWith(prefix))?.[1];
  if (!names || !new RegExp(`\\b(?:${names})\\b`, 'i').test(ask)) return 'none';
  const pastWork = new RegExp(
    `\\b(?:by|from)\\s+(?:${names})\\b|\\b(?:${names})\\s+(?:code\\s+|desktop\\s+|cli\\s+)?(?:was|did|has|had|made|built|started|wrote|left|failed|stopped|got|could)\\b`, 'i');
  return pastWork.test(ask) ? 'past-work' : 'named';
}

function words(ask: string | undefined): Set<string> {
  return new Set((ask?.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(word => !STOPWORDS.has(word)));
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const item of a) if (b.has(item)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

function paths(files: string[]): string[] {
  return [...new Set(files.map(file => file.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase()).filter(file => {
    const name = file.split('/').at(-1)!;
    return file && !Object.hasOwn(UBIQUITOUS_FILES, name) && !name.endsWith('.lock');
  }))];
}

function fileSimilarity(a: string[], b: string[]): number {
  const left = paths(a);
  const right = paths(b);
  const used = new Set<number>();
  let matches = 0;
  for (const path of left) {
    const index = right.findIndex((other, i) => !used.has(i) && (path === other || path.endsWith('/' + other) || other.endsWith('/' + path)));
    if (index !== -1) { used.add(index); matches++; }
  }
  const similarity = matches ? matches / (left.length + right.length - matches) : 0;
  return Math.max(similarity, matches >= 3 ? Math.min(1, 0.5 + matches / 20) : 0);
}

function link(a: SessionFacts, b: SessionFacts): ThreadLink | null {
  const reasons: string[] = [];
  let score = 0;
  const files = fileSimilarity(a.files, b.files);
  if (files) { score += 0.65 * files; reasons.push('shared changed files'); }
  const branch = a.gitBranch?.toLowerCase();
  if (branch && !DEFAULT_BRANCHES.has(branch) && branch === b.gitBranch?.toLowerCase()) {
    score += 0.65;
    reasons.push('same feature branch');
  }
  const similarity = jaccard(words(a.ask), words(b.ask));
  if (similarity) { score += 0.35 * similarity; reasons.push('similar requests'); }
  const gap = Math.max(0, b.startedMs! - (a.endedMs ?? a.startedMs!));
  const ask = (b.ask ?? '').slice(0, 300);
  const continuation = gap <= 48 * HOUR && CONTINUATION.test(ask);
  const mention = gap <= 48 * HOUR ? toolMention(a.app, ask) : 'none';
  if (continuation) {
    score += 0.35;
    reasons.push('says it continues earlier work');
  }
  if (mention !== 'none') {
    score += continuation ? 0.25 : mention === 'past-work' ? 0.35 : 0.15;
    reasons.push('names the earlier tool');
  }
  const timeScore = gap < HOUR ? 0.1 : Math.max(0, 0.1 * (48 * HOUR - gap) / (47 * HOUR));
  if (timeScore > 0) { score += timeScore; reasons.push('close in time'); }
  score = Math.min(1, score);
  if (score < 0.4) return null;
  return { from: a.sessionId, to: b.sessionId, score, confidence: score >= 0.7 ? 'high' : 'medium', reasons };
}

export function buildThreads(facts: SessionFacts[]): WorkThread[] {
  const projects = new Map<string, SessionFacts[]>();
  for (const fact of humanFacts(facts)) {
    if (!fact.projectId || fact.startedMs === null) continue;
    const group = projects.get(fact.projectId) ?? [];
    group.push(fact);
    projects.set(fact.projectId, group);
  }
  const threads: WorkThread[] = [];
  for (const [projectId, sessions] of projects) {
    sessions.sort((a, b) => a.startedMs! - b.startedMs! || a.sessionId.localeCompare(b.sessionId));
    const owners = new Map<string, WorkThread>();
    for (let i = 0; i < sessions.length; i++) {
      const current = sessions[i];
      let best: ThreadLink | null = null;
      let considered = 0;
      for (let j = i - 1; j >= 0 && considered < 10; j--) {
        const previous = sessions[j];
        if (current.startedMs! - (previous.endedMs ?? previous.startedMs!) > 7 * 24 * HOUR) continue;
        considered++;
        const candidate = link(previous, current);
        if (candidate && (!best || candidate.score > best.score)) best = candidate;
      }
      let thread = best ? owners.get(best.from) : undefined;
      if (!thread) {
        thread = { id: 'thread-' + createHash('sha256').update(current.sessionId).digest('hex').slice(0, 12), projectId, projectLabel: current.projectLabel, sessionIds: [], links: [], apps: [], startedMs: current.startedMs!, endedMs: current.endedMs ?? current.startedMs! };
        threads.push(thread);
      }
      thread.sessionIds.push(current.sessionId);
      if (best) thread.links.push(best);
      if (thread.apps.at(-1) !== current.app) thread.apps.push(current.app);
      thread.endedMs = Math.max(thread.endedMs, current.endedMs ?? current.startedMs!);
      thread.projectLabel ??= current.projectLabel;
      owners.set(current.sessionId, thread);
    }
  }
  return threads.sort((a, b) => b.startedMs - a.startedMs || a.id.localeCompare(b.id));
}

export function formatThreads(threads: WorkThread[], _facts: SessionFacts[], limit = threads.length): string {
  if (!threads.length) return 'No work threads found.';
  const linked = threads.filter(thread => thread.sessionIds.length > 1).sort((a, b) => b.startedMs - a.startedMs || a.id.localeCompare(b.id));
  const single = threads.length - linked.length;
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const lines = linked.slice(0, limit).map(thread => {
    const confidence = thread.links.some(link => link.confidence === 'medium') ? 'medium' : 'high';
    const reasons = [...new Set(thread.links.flatMap(link => link.reasons))].join(', ');
    return `- ${thread.projectLabel ?? 'unnamed project'}: ${thread.apps.join(' -> ')} (${thread.sessionIds.length} sessions, ${day(thread.startedMs)} to ${day(thread.endedMs)}). Confidence: ${confidence}. Why: ${reasons}.`;
  });
  if (linked.length > limit) lines.push(`...and ${linked.length - limit} more threads.`);
  if (!linked.length) lines.push('No sessions could be linked into a longer thread yet.');
  if (single) lines.push(`${single} other ${single === 1 ? 'session stands' : 'sessions stand'} alone.`);
  return lines.join('\n');
}
