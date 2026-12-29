import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Scrubber } from '../scrubber.js';
import type { SessionEvent, SessionTrace } from '../session-trace.js';
import { ProjectResolver } from '../project-identity.js';
import { readJsonlFile } from './_shared/jsonl.js';
import { classifyUserMessageOrigin } from './_shared/classify-origin.js';

export interface CursorSource {
  filePath: string;
  sessionId: string;
  parentSessionId?: string;
  projectDir?: string;
}

async function isDirectory(p: string): Promise<boolean> {
  try { return (await stat(p)).isDirectory(); } catch { return false; }
}

async function decodeDirectory(encoded: string, exists: (p: string) => Promise<boolean>): Promise<string | undefined> {
  const windows = /^[a-zA-Z]-/.test(encoded);
  const parts = (windows ? encoded.slice(2) : encoded.replace(/^-/, '')).split('-');
  const root = windows ? `${encoded[0]}:/` : '/';
  const join = windows ? path.win32.join : path.posix.join;
  const matches: string[] = [];
  async function walk(base: string, index: number): Promise<void> {
    if (matches.length > 1) return;
    if (index === parts.length) { matches.push(base); return; }
    for (let end = parts.length; end > index; end--) {
      const candidate = join(base, parts.slice(index, end).join('-'));
      if (await exists(candidate)) await walk(candidate, end);
    }
  }
  await walk(root, 0);
  return matches.length === 1 ? matches[0] : undefined;
}

export class CursorIngester {
  private readonly scrubber: Scrubber;
  private readonly resolver: ProjectResolver;
  private readonly directoryExists: (p: string) => Promise<boolean>;
  constructor(opts: { scrubber?: Scrubber; resolver?: ProjectResolver; directoryExists?: (p: string) => Promise<boolean> } = {}) {
    this.scrubber = opts.scrubber ?? new Scrubber();
    this.resolver = opts.resolver ?? new ProjectResolver();
    this.directoryExists = opts.directoryExists ?? isDirectory;
  }

  async listSessions(root: string): Promise<CursorSource[]> {
    const out: CursorSource[] = [];
    const projects = path.join(root, 'projects');
    for (const project of await readdir(projects, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const transcripts = path.join(projects, project.name, 'agent-transcripts');
      let sessions;
      try { sessions = await readdir(transcripts, { withFileTypes: true }); } catch { continue; }
      for (const session of sessions) {
        if (!session.isDirectory()) continue;
        const dir = path.join(transcripts, session.name);
        const filePath = path.join(dir, `${session.name}.jsonl`);
        try { if ((await stat(filePath)).isFile()) out.push({ filePath, sessionId: session.name, projectDir: project.name }); } catch { /* Missing transcript. */ }
        let subs;
        try { subs = await readdir(path.join(dir, 'subagents'), { withFileTypes: true }); } catch { continue; }
        for (const sub of subs) if (sub.isFile() && sub.name.endsWith('.jsonl')) out.push({ filePath: path.join(dir, 'subagents', sub.name), sessionId: sub.name.slice(0, -6), parentSessionId: session.name, projectDir: project.name });
      }
    }
    return out;
  }

  private scrubValue(value: unknown): unknown {
    if (typeof value === 'string') return this.scrubber.scrubMessage(value).text;
    if (Array.isArray(value)) return value.map(item => this.scrubValue(item));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.scrubValue(item)]));
    }
    return value;
  }

  async ingestFile(source: CursorSource): Promise<{ trace: SessionTrace; warnings: string[] }> {
    const [lines, stats] = await Promise.all([readJsonlFile(source.filePath), stat(source.filePath)]);
    const events: SessionEvent[] = [];
    const timestamps: number[] = [];
    const ref = (line: number) => ({ kind: 'cursor-transcript' as const, file: source.filePath, line });
    events.push({ kind: 'session_start', seq: events.length, source: ref(0) });
    for (const { raw, lineNumber } of lines) {
      if (raw.role !== 'user' && raw.role !== 'assistant') continue;
      const message = raw.message;
      if (!message || typeof message !== 'object' || !('content' in message) || !Array.isArray(message.content)) continue;
      for (const [index, block] of message.content.entries()) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'text' && typeof block.text === 'string') {
          const stamp = /<timestamp>\s*([\s\S]*?)\s*<\/timestamp>/.exec(block.text)?.[1];
          const ms = stamp ? Date.parse(stamp) : NaN;
          const timestamp = Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
          if (timestamp) timestamps.push(ms);
          const query = /<user_query>([\s\S]*?)<\/user_query>/.exec(block.text);
          const text = this.scrubber.scrubMessage(raw.role === 'user' && query ? query[1].trim() : block.text).text;
          if (raw.role === 'user') events.push({ kind: 'user_message', seq: events.length, source: ref(lineNumber), timestamp, text, origin: classifyUserMessageOrigin(text) });
          else events.push({ kind: 'agent_message', seq: events.length, source: ref(lineNumber), timestamp, text });
        } else if (raw.role === 'assistant' && block.type === 'tool_use' && typeof block.name === 'string') {
          const input: Record<string, unknown> = block.input && typeof block.input === 'object' && !Array.isArray(block.input) ? block.input : {};
          const args = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, this.scrubValue(value)]));
          events.push({ kind: 'tool_call', seq: events.length, source: ref(lineNumber), toolName: block.name, callId: `cursor-${lineNumber}-${index}`, args });
          const file = typeof input.path === 'string' ? input.path : input.file_path;
          const action = block.name === 'Write' ? 'create' : block.name === 'Delete' ? 'delete' : ['StrReplace', 'Edit', 'search_replace', 'ApplyPatch'].includes(block.name) ? 'edit' : undefined;
          if (action && typeof file === 'string') events.push({ kind: 'file_change', seq: events.length, source: ref(lineNumber), action, path: this.scrubber.scrubPath(file) });
        }
      }
    }
    events.push({ kind: 'session_end', seq: events.length, source: ref(lines.at(-1)?.lineNumber ?? 0) });
    const transcriptFile = source.parentSessionId ? path.dirname(path.dirname(source.filePath)) : source.filePath;
    const encoded = source.projectDir ?? path.basename(source.parentSessionId
      ? path.dirname(path.dirname(transcriptFile))
      : path.dirname(path.dirname(path.dirname(transcriptFile))));
    const cwd = await decodeDirectory(encoded, this.directoryExists);
    const identity = cwd ? this.resolver.resolve(cwd) : undefined;
    const trace: SessionTrace = {
      schemaVersion: '1', sessionId: `cursor:${source.sessionId}`, parentSessionId: source.parentSessionId ? `cursor:${source.parentSessionId}` : undefined,
      agentCli: { name: 'cursor' }, client: { app: 'cursor', initiator: source.parentSessionId ? 'subagent' : 'human' },
      workspace: { cwdScrubbed: cwd ? this.scrubber.scrubPath(cwd) : '', projectId: identity?.projectId, projectIdSource: identity?.source, projectLabel: identity ? this.scrubber.scrubMessage(identity.label).text : undefined },
      startedAt: timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : stats.birthtime.toISOString(),
      endedAt: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : stats.mtime.toISOString(),
      outcome: Date.now() - stats.mtimeMs < 300_000 ? 'running' : 'unknown', events, scrubbing: this.scrubber.manifest(),
      ingesterExtras: { cursor: { timing: timestamps.length ? 'transcript' : 'file' } },
    };
    return { trace, warnings: [] };
  }
}
