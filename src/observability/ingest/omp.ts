import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { SessionTraceSchema, type SessionEvent, type SessionTrace } from '../session-trace.js';
import { Scrubber } from '../scrubber.js';
import { ProjectResolver } from '../project-identity.js';
import { readJsonlFile } from './_shared/jsonl.js';
import { dominantModel } from './_shared/labels.js';
import { classifyError } from './_shared/classify-error.js';
import { classifyUserMessageOrigin } from './_shared/classify-origin.js';
import { inferOutcome } from './_shared/outcome.js';

export interface OmpSource {
  filePath: string;
  parentSessionId?: string;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return undefined;
  const parts = value.map(object).filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => String(block['text']));
  return parts.length ? parts.join('\n') : undefined;
}

function normalizeProvider(provider: string | undefined): string | undefined {
  if (provider === 'openai-codex') return 'openai';
  if (provider?.startsWith('google-')) return 'google';
  return provider;
}

export class OmpIngester {
  private readonly scrubber: Scrubber;
  private readonly resolver: ProjectResolver;

  constructor(opts: { scrubber?: Scrubber; resolver?: ProjectResolver } = {}) {
    this.scrubber = opts.scrubber ?? new Scrubber();
    this.resolver = opts.resolver ?? new ProjectResolver();
  }

  async listSessions(root: string, opts: { includeSubagents?: boolean } = {}): Promise<OmpSource[]> {
    const sources: OmpSource[] = [];
    const walk = async (dir: string, parentSessionId?: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
        const filePath = path.join(dir, entry.name);
        sources.push({ filePath, ...(parentSessionId ? { parentSessionId } : {}) });
      }
      if (opts.includeSubagents) {
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const separator = entry.name.lastIndexOf('_');
          const inferredId = separator >= 0 && separator < entry.name.length - 1
            ? entry.name.slice(separator + 1) : parentSessionId;
          await walk(path.join(dir, entry.name), inferredId);
        }
      }
    };
    let projects;
    try {
      projects = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (object(error)['code'] === 'ENOENT') return sources;
      throw error;
    }
    for (const project of projects) {
      if (project.isDirectory()) await walk(path.join(root, project.name));
    }
    return sources;
  }

  async ingestFile(source: OmpSource): Promise<{ trace: SessionTrace; warnings: string[] }> {
    const [lines, stats] = await Promise.all([readJsonlFile(source.filePath), stat(source.filePath)]);
    const header = lines.find(({ raw }) => raw['type'] === 'session');
    if (!header) throw new Error('not an OMP session log');
    const id = string(header.raw['id']) ?? path.basename(source.filePath, '.jsonl');
    const cwd = string(header.raw['cwd']);
    const events: SessionEvent[] = [];
    const changedFiles: string[] = [];
    const skippedTypes: Record<string, number> = {};
    const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
    const models: Array<string | undefined> = [];
    const providers = new Map<string, string>();
    let version: string | undefined;
    let hasHuman = false;
    let hasInit = false;
    let sawInterrupt = false;
    let sawFatalError = false;
    let earliest: string | undefined;
    let latest: string | undefined;
    let anyUsage = false;
    let input = 0, output = 0, cacheRead = 0, cacheWrite = 0, usd = 0;
    let lastAssistantLine: number | undefined;
    for (const { raw, lineNumber } of lines) {
      if (raw['type'] === 'message' && object(raw['message'])['role'] === 'assistant') lastAssistantLine = lineNumber;
    }
    const ref = (line: number) => ({ kind: 'omp-session' as const, file: source.filePath, line });
    const next = () => events.length;
    events.push({ kind: 'session_start', seq: next(), source: ref(header.lineNumber) });
    for (const { raw, lineNumber } of lines) {
      const type = string(raw['type']) ?? 'unknown';
      const timestamp = string(raw['timestamp']);
      if (timestamp) {
        if (!earliest || timestamp < earliest) earliest = timestamp;
        if (!latest || timestamp > latest) latest = timestamp;
      }
      const runtimeVersion = string(object(raw['runtime'])['version']);
      if (runtimeVersion) version = runtimeVersion;
      if (type === 'runtime') version = string(raw['version']) ?? version;
      if (type === 'session_init') { hasInit = true; continue; }
      if (type === 'session' || type === 'title' || type === 'model_change') continue;
      if (type !== 'message') {
        skippedTypes[type] = (skippedTypes[type] ?? 0) + 1;
        continue;
      }
      const message = object(raw['message']);
      const role = string(message['role']);
      const sourceRef = ref(lineNumber);
      if (role === 'user') {
        const attribution = message['attribution'];
        if (attribution === 'user' || (attribution === undefined && !source.parentSessionId)) hasHuman = true;
        const content = text(message['content']);
        if (content !== undefined) {
          const cleaned = this.scrubber.scrubMessage(content).text;
          events.push({ kind: 'user_message', seq: next(), timestamp, source: sourceRef, text: cleaned,
            origin: attribution === 'agent' ? 'injected' : classifyUserMessageOrigin(cleaned) });
        }
      } else if (role === 'assistant') {
        const model = string(message['model']);
        const provider = string(message['provider']);
        models.push(model);
        if (model && provider && !providers.has(model)) providers.set(model, provider);
        const usage = object(message['usage']);
        if (message['usage'] && typeof message['usage'] === 'object') {
          anyUsage = true;
          if (typeof usage['input'] === 'number') input += usage['input'];
          if (typeof usage['output'] === 'number') output += usage['output'];
          if (typeof usage['cacheRead'] === 'number') cacheRead += usage['cacheRead'];
          if (typeof usage['cacheWrite'] === 'number') cacheWrite += usage['cacheWrite'];
          const amount = object(usage['cost'])['total'];
          if (typeof amount === 'number') usd += amount;
        }
        if (Array.isArray(message['content'])) {
          for (const item of message['content']) {
            const block = object(item);
            if (block['type'] === 'text' && typeof block['text'] === 'string') {
              events.push({ kind: 'agent_message', seq: next(), timestamp, source: sourceRef,
                text: this.scrubber.scrubMessage(block['text']).text, model });
            } else if (block['type'] === 'toolCall') {
              const callId = string(block['id']);
              const name = string(block['name']);
              if (!callId || !name) continue;
              const args = object(block['arguments']);
              calls.set(callId, { name, args });
              events.push({ kind: 'tool_call', seq: next(), timestamp, source: sourceRef,
                toolName: name, callId, args: this.scrubber.scrubArgs(args) });
            }
          }
        }
        if (message['stopReason'] === 'aborted') {
          sawInterrupt = true;
          events.push({ kind: 'interrupt', seq: next(), timestamp, source: sourceRef, initiator: 'user' });
        } else if (message['stopReason'] === 'error') {
          const error = string(message['errorMessage']) ?? '';
          const fatal = lineNumber === lastAssistantLine;
          if (fatal) sawFatalError = true;
          events.push({ kind: 'error', seq: next(), timestamp, source: sourceRef,
            errorClass: classifyError(error), message: this.scrubber.scrubMessage(error).text, fatal });
        }
      } else if (role === 'toolResult') {
        const callId = string(message['toolCallId']);
        if (!callId) continue;
        const outputText = text(message['content']);
        const ok = message['isError'] !== true;
        events.push({ kind: 'tool_result', seq: next(), timestamp, source: sourceRef, callId, ok,
          output: outputText === undefined ? undefined : this.scrubber.scrubOutput(outputText).text,
          errorClass: ok ? undefined : classifyError(outputText ?? '') });
        const call = calls.get(callId);
        if (ok && call && (call.name === 'write' || call.name === 'edit')) {
          const paths = new Set<string>();
          const directPath = string(call.args['path']);
          if (directPath) paths.add(directPath);
          const editInput = string(call.args['input']);
          if (call.name === 'edit' && editInput) {
            for (const match of editInput.matchAll(/^@@\u200b?:open[ \t]+(.+?)[ \t]*$/gm)) paths.add(match[1]);
          }
          for (const file of paths) {
            if (file.includes('://')) continue;
            changedFiles.push(file);
            events.push({ kind: 'file_change', seq: next(), timestamp, source: sourceRef,
              action: call.name === 'write' ? 'create' : 'edit', path: this.scrubber.scrubMessage(this.scrubber.scrubPath(file)).text });
          }
        }
      }
    }
    events.push({ kind: 'session_end', seq: next(), timestamp: latest, source: ref(lines.at(-1)?.lineNumber ?? 0) });
    const model = dominantModel(models);
    const identity = (cwd ? this.resolver.resolve(cwd) : undefined) ?? this.resolver.resolveFromFiles(changedFiles, cwd);
    const trace: SessionTrace = {
      schemaVersion: '1', sessionId: `omp:${id}`,
      parentSessionId: source.parentSessionId ? `omp:${source.parentSessionId}` : undefined,
      agentCli: { name: 'omp', version },
      workspace: { cwdScrubbed: cwd ? this.scrubber.scrubMessage(this.scrubber.scrubPath(cwd)).text : '(unknown)',
        gitBranch: null, projectId: identity?.projectId, projectIdSource: identity?.source,
        projectLabel: identity ? this.scrubber.scrubMessage(identity.label).text : undefined },
      client: { app: 'omp', model, provider: normalizeProvider(model ? providers.get(model) : undefined),
        initiator: source.parentSessionId || hasInit ? 'subagent' : hasHuman ? 'human' : 'unknown' },
      startedAt: earliest, endedAt: latest,
      outcome: inferOutcome(events, { sawFatalError, sawInterrupt, mtime: stats.mtime }), events,
      cost: anyUsage ? { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead,
        cacheCreationTokens: cacheWrite, estimatedUsd: usd > 0 ? usd : undefined } : undefined,
      scrubbing: this.scrubber.manifest(), ingesterExtras: { omp: { skippedTypes } },
    };
    const parsed = SessionTraceSchema.safeParse(trace);
    const warnings = parsed.success ? [] : [`SessionTrace failed schema validation: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`];
    return { trace, warnings };
  }
}
