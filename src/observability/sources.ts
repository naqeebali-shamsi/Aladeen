import os from 'node:os';
import path from 'node:path';
import { readdir, stat } from 'node:fs/promises';
import { ClaudeCodeIngester } from './ingest/claude-code.js';
import { CodexIngester } from './ingest/codex.js';
import { OmpIngester } from './ingest/omp.js';
import { CursorIngester } from './ingest/cursor.js';
import { GeminiIngester } from './ingest/gemini.js';
import { OpencodeIngester } from './ingest/opencode.js';
import { OpenClawIngester } from './ingest/openclaw.js';
import { AladeenRunsIngester } from './ingest/aladeen-runs.js';
import { ChatgptIngester } from './ingest/chatgpt.js';
import { ProjectResolver } from './project-identity.js';
import { Scrubber } from './scrubber.js';
import type { SessionTrace } from './session-trace.js';

export const SOURCE_NAMES = ['claude-code', 'codex', 'omp', 'cursor', 'gemini', 'opencode', 'openclaw', 'aladeen-runs', 'chatgpt'] as const;
export type SourceName = (typeof SOURCE_NAMES)[number];
export interface SourceTarget { key: string; filePath?: string; ingest(): Promise<{ trace: SessionTrace; warnings: string[] } | null> }
export interface SourceDefinition {
  label: string;
  defaultPath: string | undefined;
  list(sourcePath: string, opts?: { includeSubagents?: boolean; allProjects?: boolean }): Promise<SourceTarget[]>;
}

export function createSources(repoRoot: string, opts: { homeDir?: string; env?: NodeJS.ProcessEnv } = {}): Record<SourceName, SourceDefinition> {
  const home = opts.homeDir ?? os.homedir();
  const env = opts.env ?? process.env;
  const scrubber = new Scrubber({ homeDir: home });
  const resolver = new ProjectResolver({ homeDir: home });
  const claude = new ClaudeCodeIngester(scrubber, resolver);
  const codex = new CodexIngester(scrubber, resolver);
  const omp = new OmpIngester({ scrubber, resolver });
  const cursor = new CursorIngester({ scrubber, resolver });
  const gemini = new GeminiIngester({ scrubber, resolver });
  const opencode = new OpencodeIngester({ scrubber }, resolver);
  const openclaw = new OpenClawIngester(scrubber, resolver);
  const runs = new AladeenRunsIngester(scrubber, resolver);
  const chatgpt = new ChatgptIngester({ scrubber, resolver });
  const target = (name: SourceName, filePath: string, ingest: SourceTarget['ingest']): SourceTarget => ({ key: `${name}:${path.resolve(filePath)}`, filePath, ingest });
  return {
    'claude-code': {
      label: 'Claude Code', defaultPath: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'),
      async list(p, options = {}) {
        const info = await stat(p);
        if (info.isFile()) return [target('claude-code', p, () => claude.ingestFile({ filePath: p, sessionId: path.basename(p).replace(/\.jsonl$/, '') }))];
        const dirs = options.allProjects ? (await readdir(p, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => path.join(p, e.name)) : [p];
        const files = (await Promise.all(dirs.map(dir => claude.listSessions(dir)))).flat();
        return files.filter(f => options.includeSubagents || !f.parentSessionId).map(f => target('claude-code', f.filePath, () => claude.ingestFile(f)));
      },
    },
    codex: { label: 'Codex', defaultPath: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions'), async list(p, options = {}) {
      const files = (await stat(p)).isFile() ? [p] : await codex.listSessions(p);
      return files.map(f => {
        const item = target('codex', f, async () => { const result = await codex.ingestFile(f); return !options.includeSubagents && result.trace.client?.initiator === 'subagent' ? null : result; });
        if (options.includeSubagents) item.key += ':include-subagents';
        return item;
      });
    } },
    omp: { label: 'OMP', defaultPath: path.join(home, '.omp', 'agent', 'sessions'), async list(p, options = {}) { return (await omp.listSessions(p, options)).map(f => target('omp', f.filePath, () => omp.ingestFile(f))); } },
    cursor: { label: 'Cursor', defaultPath: path.join(home, '.cursor'), async list(p, options = {}) { return (await cursor.listSessions(p)).filter(f => options.includeSubagents || !f.parentSessionId).map(f => target('cursor', f.filePath, () => cursor.ingestFile(f))); } },
    gemini: { label: 'Gemini', defaultPath: path.join(home, '.gemini'), async list(p) { return (await gemini.listSessions(p)).map(f => target('gemini', f.filePath, () => gemini.ingestFile(f))); } },
    opencode: { label: 'OpenCode', defaultPath: path.join(home, '.local', 'share', 'opencode', 'opencode.db'), async list(p) { return (await opencode.listSessions(p)).map(s => ({ key: `opencode:${path.resolve(p)}:${s.id}`, ingest: () => opencode.ingestSession(p, s) })); } },
    openclaw: { label: 'OpenClaw', defaultPath: path.join(home, '.openclaw'), async list(p) { return (await openclaw.listSessions(p)).map(f => target('openclaw', f.filePath, () => openclaw.ingestFile(f))); } },
    'aladeen-runs': { label: 'Aladeen runs', defaultPath: path.join(repoRoot, '.aladeen', 'runs'), async list(p) { return (await runs.listRunFiles(p)).map(f => target('aladeen-runs', f, () => runs.ingestFile(f))); } },
    chatgpt: { label: 'ChatGPT', defaultPath: undefined, async list(p) { return (await chatgpt.readExport(p)).map(c => ({ key: `chatgpt:${path.resolve(p)}:${c.id ?? c.conversation_id}`, ingest: async () => chatgpt.ingestConversation(c, p) })); } },
  };
}
