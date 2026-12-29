import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  SessionTraceSchema,
  type SessionEvent,
  type SessionTrace,
} from '../session-trace.js';
import { Scrubber } from '../scrubber.js';
import { parseJsonl, readJsonlFile, type RawLine } from './_shared/jsonl.js';
import { dominantModel, providerForModel } from './_shared/labels.js';
import { ProjectResolver } from '../project-identity.js';
import { inferOutcome } from './_shared/outcome.js';
import { classifyError } from './_shared/classify-error.js';
import { classifyUserMessageOrigin } from './_shared/classify-origin.js';

// Ingester for OpenAI Codex CLI session transcripts. Codex writes JSONL
// rollouts to:
//   ~/.codex/sessions/YYYY/MM/DD/rollout-<iso>-<uuid>.jsonl
//
// Each line is a JSON event with `timestamp`, `type`, and `payload`.
// Top-level event types observed:
//   - session_meta   one-per-session header (id, cwd, model_provider, cli_version, instructions)
//   - turn_context   model/tool/permission settings per turn
//   - response_item  canonical conversation stream (messages, function_call, function_call_output, reasoning, custom_tool_call*)
//   - event_msg      UX events (task_started, task_complete, token_count, user_message, agent_message, ...)
//
// We map from `response_item` because it's the canonical artifact;
// `event_msg` is treated as a side channel and only used for end-of-task
// markers. Reasoning items are dropped, same policy as the other
// ingesters.
//
// Successful patch calls supply explicit file changes. Arbitrary shell
// commands are not parsed for writes.

interface SessionMetaPayload {
  id?: string;
  timestamp?: string;
  cwd?: string;
  originator?: string;
  cli_version?: string;
  source?: string | { subagent?: { thread_spawn?: { parent_thread_id?: string } } };
  parent_thread_id?: string;
  git?: { branch?: string; repository_url?: string };
  model_provider?: string;
}

interface FunctionCallPayload {
  type: 'function_call';
  name?: string;
  call_id?: string;
  arguments?: string;       // JSON-encoded string
  input?: string;
}

interface FunctionCallOutputPayload {
  type: 'function_call_output';
  call_id?: string;
  output?: unknown;
}

interface MessagePayload {
  type: 'message';
  role?: 'user' | 'assistant' | 'developer' | 'system';
  content?: Array<{ type?: string; text?: string }> | string;
}

export interface CodexIngestResult {
  trace: SessionTrace;
  warnings: string[];
  skippedTypes: Record<string, number>;
}

export class CodexIngester {
  constructor(
    private readonly scrubber: Scrubber = new Scrubber(),
    private readonly resolver: ProjectResolver = new ProjectResolver(),
  ) {}

  // Walk a Codex sessions root and return every rollout-*.jsonl found.
  // The on-disk layout is YYYY/MM/DD/rollout-*.jsonl, but we tolerate any
  // depth so a user can pass either ~/.codex/sessions or a specific day.
  async listSessions(rootDir: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && /^rollout-.*\.jsonl$/i.test(entry.name)) {
          out.push(full);
        }
      }
    };
    await walk(rootDir);
    return out;
  }

  async ingestFile(filePath: string): Promise<CodexIngestResult> {
    const lines = await readJsonlFile(filePath);
    const stats = await stat(filePath);
    return this.ingestLines(lines, filePath, { mtime: stats.mtime });
  }

  ingestText(text: string, filePath: string, opts: { mtime?: Date } = {}): CodexIngestResult {
    return this.ingestLines(parseJsonl(text), filePath, opts);
  }

  private ingestLines(lines: RawLine[], filePath: string, opts: { mtime?: Date }): CodexIngestResult {
    const events: SessionEvent[] = [];
    const skippedTypes: Record<string, number> = {};
    const warnings: string[] = [];

    let seq = 0;
    const nextSeq = () => seq++;

    let meta: SessionMetaPayload = {};
    let sawMeta = false;
    const models: string[] = [];
    const patches = new Map<string, Array<{ action: 'edit' | 'create' | 'delete'; path: string }>>();
    const changedFiles: string[] = [];
    const commands = new Map<string, string>();
    let sessionStartTs: string | undefined;
    let lastTs: string | undefined;
    let cliVersion: string | undefined;

    const srcRef = (line: number) => ({
      kind: 'codex-transcript' as const,
      file: filePath,
      line,
    });

    events.push({
      kind: 'session_start',
      seq: nextSeq(),
      source: srcRef(0),
    });

    for (const { raw, lineNumber } of lines) {
      const ts = typeof raw['timestamp'] === 'string' ? (raw['timestamp'] as string) : undefined;
      if (ts) {
        if (!sessionStartTs || ts < sessionStartTs) sessionStartTs = ts;
        if (!lastTs || ts > lastTs) lastTs = ts;
      }
      const type = typeof raw['type'] === 'string' ? (raw['type'] as string) : 'unknown';
      const payload = (raw['payload'] as Record<string, unknown> | undefined) ?? {};

      if (type === 'session_meta') {
        if (!sawMeta) {
          sawMeta = true;
          meta = payload as SessionMetaPayload;
          cliVersion = meta.cli_version;
          if (meta.timestamp && (!sessionStartTs || meta.timestamp < sessionStartTs)) {
            sessionStartTs = meta.timestamp;
          }
        }
        continue;
      }

      if (type !== 'response_item' && type !== 'event_msg' && type !== 'turn_context') {
        skippedTypes[type] = (skippedTypes[type] ?? 0) + 1;
        continue;
      }

      const payloadType = typeof payload['type'] === 'string' ? (payload['type'] as string) : 'unknown';

      // event_msg side channel: only mine task markers and ignore noise.
      if (type === 'event_msg') {
        skippedTypes[`event_msg:${payloadType}`] = (skippedTypes[`event_msg:${payloadType}`] ?? 0) + 1;
        continue;
      }
      if (type === 'turn_context') {
        if (typeof payload['model'] === 'string') models.push(payload['model']);
        skippedTypes['turn_context'] = (skippedTypes['turn_context'] ?? 0) + 1;
        continue;
      }

      // response_item dispatch.
      switch (payloadType) {
        case 'message': {
          const m = payload as unknown as MessagePayload;
          const role = m.role;
          if (role === 'developer' || role === 'system') {
            // System prompts are huge and have no failure-mining signal.
            skippedTypes[`message:${role}`] = (skippedTypes[`message:${role}`] ?? 0) + 1;
            break;
          }
          const text = extractMessageText(m.content);
          if (!text) break;
          const scrubbed = this.scrubber.scrubMessage(text);
          if (role === 'user') {
            events.push({
              kind: 'user_message',
              seq: nextSeq(),
              timestamp: ts,
              source: srcRef(lineNumber),
              text: scrubbed.text,
              origin: classifyUserMessageOrigin(scrubbed.text),
            });
          } else if (role === 'assistant') {
            events.push({
              kind: 'agent_message',
              seq: nextSeq(),
              timestamp: ts,
              source: srcRef(lineNumber),
              text: scrubbed.text,
            });
          }
          break;
        }
        case 'function_call':
        case 'custom_tool_call': {
          const fc = payload as unknown as FunctionCallPayload;
          const callId = fc.call_id;
          const name = fc.name;
          if (!callId || !name) break;
          const input = fc.input ?? fc.arguments;
          const argsObj: Record<string, unknown> = payloadType === 'custom_tool_call' && name === 'exec' && input !== undefined
            ? { input }
            : parseFunctionCallArgs(input);
          const scrubbedArgs = this.scrubber.scrubArgs(argsObj);
          if (typeof argsObj['command'] === 'string') commands.set(callId, argsObj['command']);
          if (payloadType === 'custom_tool_call' && (name === 'apply_patch' || name === 'exec') && input) {
            const patchText = (typeof argsObj['input'] === 'string' ? argsObj['input'] : input)
              // An escaped newline is followed by a patch marker; `\new-file` in a Windows path is not.
              .replace(/\\+(?:r\\+n|n)(?=\*\*\*|@@|[+\- ]|$)/g, '\n');
            const changes: Array<{ action: 'edit' | 'create' | 'delete'; path: string }> = [];
            for (const match of patchText.includes('*** Begin Patch')
              ? patchText.matchAll(/^\*\*\* (Update|Add|Delete) File: (.+)\r?$/gm) : []) {
              changes.push({
                action: match[1] === 'Update' ? 'edit' : match[1] === 'Add' ? 'create' : 'delete',
                path: match[2].replace(/\\{2,}/g, '\\'),
              });
            }
            if (changes.length > 0) patches.set(callId, changes);
          }
          events.push({
            kind: 'tool_call',
            seq: nextSeq(),
            timestamp: ts,
            source: srcRef(lineNumber),
            toolName: name,
            callId,
            args: scrubbedArgs,
          });
          break;
        }
        case 'function_call_output':
        case 'custom_tool_call_output': {
          const out = payload as unknown as FunctionCallOutputPayload;
          if (!out.call_id) break;
          const rawOut = extractOutputText(out.output);
          const { header, exitCode, commandOutput, running, failed } = inspectOutput(out.output, rawOut);
          const noMatch = exitCode === 1 && !commandOutput.trim()
            && /^(?:rg|grep|findstr)(?:\s|$)/i.test(commands.get(out.call_id)?.trimStart() ?? '');
          const ok = running || (!failed && (exitCode === undefined || exitCode === 0 || noMatch)
            && !(patches.has(out.call_id) && /^(?:Failed to|Error:|error:|Invalid patch)/.test(rawOut)));
          const scrubbed = rawOut ? this.scrubber.scrubOutput(rawOut).text : undefined;
          events.push({
            kind: 'tool_result',
            seq: nextSeq(),
            timestamp: ts,
            source: srcRef(lineNumber),
            callId: out.call_id,
            ok,
            output: scrubbed,
            errorClass: ok ? undefined : classifyError(`${header}\n${rawOut.slice(-2000)}`),
          });
          if (ok && !running) {
            for (const change of patches.get(out.call_id) ?? []) {
              changedFiles.push(change.path);
              events.push({
                kind: 'file_change',
                seq: nextSeq(),
                timestamp: ts,
                source: srcRef(lineNumber),
                ...change,
                path: this.scrubber.scrubPath(change.path),
              });
            }
          }
          patches.delete(out.call_id);
          commands.delete(out.call_id);
          break;
        }
        case 'reasoning':
          skippedTypes['reasoning'] = (skippedTypes['reasoning'] ?? 0) + 1;
          break;
        default:
          skippedTypes[`response_item:${payloadType}`] = (skippedTypes[`response_item:${payloadType}`] ?? 0) + 1;
      }
    }

    events.push({
      kind: 'session_end',
      seq: nextSeq(),
      source: srcRef(lines.length > 0 ? lines[lines.length - 1].lineNumber : 0),
      timestamp: lastTs,
    });

    const outcome = inferOutcome(events, {
      sawFatalError: false,
      sawInterrupt: false,
      mtime: opts.mtime,
    });

    const source = meta.source;
    const subagent = typeof source === 'object' && source !== null && 'subagent' in source;
    const parentId = (typeof source === 'object' && source !== null
      ? source.subagent?.thread_spawn?.parent_thread_id : undefined) ?? meta.parent_thread_id;
    const app = meta.originator === 'Codex Desktop' ? 'codex-desktop'
      : meta.originator === 'codex_exec' || source === 'exec' ? 'codex-exec'
        : meta.originator === 'codex_vscode' ? 'codex-ide'
          : meta.originator === 'codex_cli_rs' || source === 'cli' ? 'codex-cli' : 'codex';
    const model = dominantModel(models);
    const identity = (meta.cwd ? this.resolver.resolve(meta.cwd, { remoteUrl: meta.git?.repository_url }) : undefined)
      ?? this.resolver.resolveFromFiles(changedFiles, meta.cwd);
    const trace: SessionTrace = {
      schemaVersion: '1',
      sessionId: `codex:${meta.id ?? path.basename(filePath, '.jsonl')}`,
      parentSessionId: subagent && parentId ? `codex:${parentId}` : undefined,
      client: {
        app,
        initiator: !sawMeta ? 'unknown' : subagent ? 'subagent'
          : app === 'codex-exec' || !events.some((event) => event.kind === 'user_message' && event.origin === 'human')
            ? 'script' : 'human',
        model,
        provider: meta.model_provider ?? providerForModel(model),
      },
      agentCli: {
        name: 'codex',
        version: cliVersion,
      },
      workspace: {
        cwdScrubbed: meta.cwd ? this.scrubber.scrubPath(meta.cwd) : '(unknown)',
        gitRepoNameHash: meta.cwd
          ? createHash('sha256').update(meta.cwd).digest('hex').slice(0, 16)
          : undefined,
        gitBranch: meta.git?.branch ?? null,
        projectId: identity?.projectId,
        projectIdSource: identity?.source,
        projectLabel: identity?.label,
      },
      startedAt: sessionStartTs,
      endedAt: lastTs,
      outcome,
      events,
      // Codex token_count payloads in observed sessions don't include the
      // input/output counts — they're informational rate-limit signals.
      // Leave cost undefined until a session yields actual numbers.
      scrubbing: this.scrubber.manifest(),
      ingesterExtras: Object.keys(skippedTypes).length > 0
        ? { codex: { skippedTypes, modelProvider: meta.model_provider, originator: meta.originator } }
        : { codex: { modelProvider: meta.model_provider, originator: meta.originator } },
    };

    const parsed = SessionTraceSchema.safeParse(trace);
    if (!parsed.success) {
      warnings.push(
        `SessionTrace failed schema validation: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    }

    return { trace, warnings, skippedTypes };
  }
}

function extractMessageText(content: MessagePayload['content']): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function extractOutputText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(extractOutputText).filter(Boolean).join('\n');
  if (value && typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('output' in value) return extractOutputText(value.output);
    if ('content' in value) return extractOutputText(value.content);
  }
  return '';
}

function inspectOutput(value: unknown, text: string): {
  header: string;
  exitCode: number | undefined;
  commandOutput: string;
  running: boolean;
  failed: boolean;
} {
  const lines = text.split('\n');
  let headerEnd = 0;
  while (headerEnd < lines.length && headerEnd < 10
    && /^(?:Script (?:completed|failed|running)\b|Wall time\b|Chunk ID:|Process exited with code\b|Exit code:)/.test(lines[headerEnd])) {
    headerEnd++;
  }
  const header = lines.slice(0, headerEnd).join('\n').slice(0, 2000);
  const running = /^Script running\b/m.test(header);
  const failed = /^Script failed\b/m.test(header);
  const match = /^(?:Exit code:|Process exited with code)\s*(-?\d+)\b/m.exec(header);
  let exitCode = match ? Number(match[1]) : undefined;
  const outputStart = /^Output:\s*$/i.test(lines[headerEnd] ?? '') ? headerEnd + 1 : headerEnd;
  let commandOutput = lines.slice(outputStart).join('\n');

  const inspectJson = (part: unknown): void => {
    if (Array.isArray(part)) {
      for (const item of part) inspectJson(item);
      return;
    }
    if (typeof part === 'string') {
      try {
        inspectJson(JSON.parse(part));
      } catch {
        // Ordinary output is not JSON metadata.
      }
      return;
    }
    if (!part || typeof part !== 'object') return;
    if ('text' in part && typeof part.text === 'string') {
      inspectJson(part.text);
      return;
    }
    const metadata = 'metadata' in part && part.metadata && typeof part.metadata === 'object'
      ? part.metadata : undefined;
    const code = 'exit_code' in part ? part.exit_code
      : metadata && 'exit_code' in metadata ? metadata.exit_code : undefined;
    if (typeof code === 'number') {
      exitCode = code;
      if ('output' in part) commandOutput = extractOutputText(part.output);
      else if ('content' in part) commandOutput = extractOutputText(part.content);
    } else {
      if ('output' in part) inspectJson(part.output);
      if ('content' in part) inspectJson(part.content);
    }
  };
  inspectJson(value);
  if (/^Script completed\b/m.test(header) && /^\s*\{/.test(lines[headerEnd] ?? '')) {
    inspectJson(lines.slice(headerEnd).join('\n'));
  }
  return { header, exitCode, commandOutput, running, failed };
}

function parseFunctionCallArgs(args: string | undefined): Record<string, unknown> {
  if (!args) return {};
  try {
    const parsed = JSON.parse(args);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : { raw: args };
  } catch {
    // Codex sometimes stores partial-stream arguments that aren't valid
    // JSON at end-of-line. Don't crash — record the raw string and let
    // the downstream consumer decide what to do.
    return { raw: args };
  }
}

