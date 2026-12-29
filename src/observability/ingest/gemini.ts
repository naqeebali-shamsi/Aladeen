import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Scrubber } from '../scrubber.js';
import type { SessionEvent, SessionTrace } from '../session-trace.js';
import { ProjectResolver } from '../project-identity.js';
import { readJsonlFile } from './_shared/jsonl.js';
import { dominantModel } from './_shared/labels.js';
import { classifyUserMessageOrigin } from './_shared/classify-origin.js';
import { classifyError } from './_shared/classify-error.js';
import { inferOutcome } from './_shared/outcome.js';

export interface GeminiSource { filePath: string; projectDir?: string; root?: string }

type RecordObject = Record<string, unknown>;
function object(value: unknown): RecordObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordObject : undefined;
}
function iso(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}
function content(value: unknown): string {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? value.map(v => object(v)?.text).filter((v): v is string => typeof v === 'string').join('\n') : '';
}

export class GeminiIngester {
  private readonly scrubber: Scrubber;
  private readonly resolver: ProjectResolver;
  constructor(opts: { scrubber?: Scrubber; resolver?: ProjectResolver } = {}) {
    this.scrubber = opts.scrubber ?? new Scrubber();
    this.resolver = opts.resolver ?? new ProjectResolver();
  }
  private scrubValue(value: unknown): unknown {
    if (typeof value === 'string') return this.scrubber.scrubMessage(value).text;
    if (Array.isArray(value)) return value.map(item => this.scrubValue(item));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.scrubValue(item)]));
    }
    return value;
  }

  async listSessions(root: string): Promise<GeminiSource[]> {
    const out: GeminiSource[] = [];
    const tmp = path.join(root, 'tmp');
    for (const project of await readdir(tmp, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const chats = path.join(tmp, project.name, 'chats');
      let entries;
      try { entries = await readdir(chats, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) if (entry.isFile() && /^session-.*\.jsonl?$/.test(entry.name)) out.push({ filePath: path.join(chats, entry.name), projectDir: project.name, root });
    }
    return out;
  }
  async ingestFile(source: GeminiSource): Promise<{ trace: SessionTrace; warnings: string[] } | null> {
    let header: RecordObject;
    const records: Array<{ raw: RecordObject; line: number }> = [];
    if (source.filePath.endsWith('.jsonl')) {
      const lines = await readJsonlFile(source.filePath);
      header = lines[0]?.raw ?? {};
      for (const { raw, lineNumber } of lines.slice(1)) {
        const patch = object(raw.$set);
        if (patch) { if (typeof patch.lastUpdated === 'string') header.lastUpdated = patch.lastUpdated; }
        else records.push({ raw, line: lineNumber });
      }
    } else {
      header = object(JSON.parse(await readFile(source.filePath, 'utf8'))) ?? {};
      if (Array.isArray(header.messages)) for (const item of header.messages) { const raw = object(item); if (raw) records.push({ raw, line: 0 }); }
    }
    const positions = new Map<string, number>();
    const messages: typeof records = [];
    for (const record of records) {
      const id = record.raw.id;
      if (typeof id === 'string' && positions.has(id)) messages[positions.get(id)!] = record;
      else { if (typeof id === 'string') positions.set(id, messages.length); messages.push(record); }
    }
    const events: SessionEvent[] = [];
    const models: string[] = [];
    let human = false;
    let modelTurn = false;
    let sawError = false;
    const cost = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    let hasTokens = false;
    const ref = (line: number) => ({ kind: 'gemini-cli-log' as const, file: source.filePath, line });
    events.push({ kind: 'session_start', seq: events.length, source: ref(0) });
    for (const { raw, line } of messages) {
      const timestamp = iso(raw.timestamp);
      const text = this.scrubber.scrubMessage(content(raw.content)).text;
      if (raw.type === 'user') {
        const origin = classifyUserMessageOrigin(text);
        if (origin === 'human') human = true;
        events.push({ kind: 'user_message', seq: events.length, source: ref(line), timestamp, text, origin });
      } else if (raw.type === 'gemini') {
        modelTurn = true;
        const model = typeof raw.model === 'string' && raw.model ? raw.model : undefined;
        if (model) models.push(model);
        if (text) events.push({ kind: 'agent_message', seq: events.length, source: ref(line), timestamp, text, model });
        const tokens = object(raw.tokens);
        if (tokens) {
          hasTokens = true;
          if (typeof tokens.input === 'number') cost.inputTokens += tokens.input;
          if (typeof tokens.output === 'number') cost.outputTokens += tokens.output;
          if (typeof tokens.cached === 'number') cost.cacheReadTokens += tokens.cached;
        }
        if (Array.isArray(raw.toolCalls)) for (const item of raw.toolCalls) {
          const call = object(item);
          if (!call || typeof call.id !== 'string' || typeof call.name !== 'string') continue;
          const args = object(call.args) ?? {};
          const callTime = iso(call.timestamp) ?? timestamp;
          const scrubbedArgs = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, this.scrubValue(value)]));
          events.push({ kind: 'tool_call', seq: events.length, source: ref(line), timestamp: callTime, callId: call.id, toolName: call.name, args: scrubbedArgs });
          if (call.status === 'success' || call.status === 'error' || call.status === 'cancelled') {
            const ok = call.status === 'success';
            const outputs: string[] = [];
            if (Array.isArray(call.result)) for (const result of call.result) {
              const response = object(object(object(result)?.functionResponse)?.response);
              const value = response?.output ?? response?.error;
              if (typeof value === 'string') outputs.push(value);
              else if (value !== undefined) outputs.push(JSON.stringify(value) ?? '');
            }
            const output = outputs.join('\n');
            events.push({ kind: 'tool_result', seq: events.length, source: ref(line), timestamp: callTime, callId: call.id, ok, output: output ? this.scrubber.scrubOutput(output).text : undefined, errorClass: ok ? undefined : classifyError(output) });
            const action = call.name === 'write_file' ? 'create' : call.name === 'replace' ? 'edit' : undefined;
            if (ok && action && typeof args.file_path === 'string') events.push({ kind: 'file_change', seq: events.length, source: ref(line), timestamp: callTime, action, path: this.scrubber.scrubPath(args.file_path) });
          }
        }
      } else if (raw.type === 'error') {
        sawError = true;
        events.push({ kind: 'error', seq: events.length, source: ref(line), timestamp, message: text, errorClass: classifyError(text), fatal: true });
      }
    }
    if (!human && !modelTurn) return null;
    events.push({ kind: 'session_end', seq: events.length, source: ref(0) });
    const root = source.root ?? path.dirname(path.dirname(path.dirname(path.dirname(source.filePath))));
    const projectDir = source.projectDir ?? path.basename(path.dirname(path.dirname(source.filePath)));
    let cwd: string | undefined;
    try {
      const projects = object(object(JSON.parse(await readFile(path.join(root, 'projects.json'), 'utf8')))?.projects);
      cwd = projects ? Object.entries(projects).find(([, value]) => value === projectDir)?.[0] : undefined;
    } catch { /* No project registry. */ }
    const identity = cwd ? this.resolver.resolve(cwd) : undefined;
    const model = dominantModel(models);
    const stats = await stat(source.filePath);
    const trace: SessionTrace = {
      schemaVersion: '1', sessionId: `gemini:${typeof header.sessionId === 'string' ? header.sessionId : path.basename(source.filePath).replace(/^session-|\.jsonl?$/g, '')}`,
      agentCli: { name: 'gemini-cli' }, client: { app: 'gemini-cli', provider: 'google', model, initiator: header.kind === 'subagent' ? 'subagent' : human ? 'human' : 'script' },
      workspace: { cwdScrubbed: cwd ? this.scrubber.scrubPath(cwd) : '', projectId: identity?.projectId, projectIdSource: identity?.source, projectLabel: identity ? this.scrubber.scrubMessage(identity.label).text : undefined },
      startedAt: iso(header.startTime), endedAt: iso(header.lastUpdated), outcome: inferOutcome(events, { sawFatalError: sawError, sawInterrupt: false, mtime: stats.mtime }),
      events, cost: hasTokens ? cost : undefined, scrubbing: this.scrubber.manifest(),
    };
    return { trace, warnings: [] };
  }
}
