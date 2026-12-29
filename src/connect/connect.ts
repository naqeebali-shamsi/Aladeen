import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  ConfigEditError, getJsonServer, getTomlServer, removeJsonServer, removeTomlServer, setJsonServer, setTomlServer,
  type ServerCommand,
} from './config-edit.js';

export const SERVER_NAME = 'aladeen';
export const TOOL_NAMES = ['codex', 'omp', 'claude-code', 'claude-desktop'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
export type ConnectAction = 'connect' | 'disconnect';

export interface Environment { homeDir: string; env: NodeJS.ProcessEnv; platform: NodeJS.Platform }
export interface ToolTarget { name: ToolName; label: string; file: string; format: 'json' | 'toml'; installed: boolean }

export interface ConnectPlan {
  tool: ToolTarget;
  change: 'add' | 'update' | 'remove' | 'none' | 'blocked';
  before: string | null;
  after: string;
  /** What the entry starts today, when there already is one. */
  current?: ServerCommand;
  problem?: string;
}

export function currentEnvironment(): Environment {
  return { homeDir: os.homedir(), env: process.env, platform: process.platform };
}

function claudeDesktopDir({ homeDir, env, platform }: Environment): string {
  if (platform === 'darwin') return path.join(homeDir, 'Library', 'Application Support', 'Claude');
  if (platform !== 'win32') return path.join(env.XDG_CONFIG_HOME || path.join(homeDir, '.config'), 'Claude');
  // The Microsoft Store build can keep a private copy of its roaming folder.
  const packages = path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'Packages');
  try {
    for (const name of readdirSync(packages)) {
      const dir = path.join(packages, name, 'LocalCache', 'Roaming', 'Claude');
      if (name.startsWith('Claude_') && existsSync(path.join(dir, 'claude_desktop_config.json'))) return dir;
    }
  } catch { /* No packaged apps. */ }
  return path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Claude');
}

export function listTools(environment: Environment = currentEnvironment()): ToolTarget[] {
  const { homeDir, env } = environment;
  const codex = env.CODEX_HOME || path.join(homeDir, '.codex');
  const omp = env.PI_CODING_AGENT_DIR || path.join(homeDir, env.PI_CONFIG_DIR || '.omp', 'agent');
  const claude = env.CLAUDE_CONFIG_DIR;
  const claudeFile = path.join(claude || homeDir, '.claude.json');
  const desktop = claudeDesktopDir(environment);
  return [
    { name: 'codex', label: 'Codex (terminal and desktop app)', file: path.join(codex, 'config.toml'), format: 'toml', installed: existsSync(codex) },
    { name: 'omp', label: 'OMP', file: path.join(omp, 'mcp.json'), format: 'json', installed: existsSync(omp) },
    { name: 'claude-code', label: 'Claude Code', file: claudeFile, format: 'json', installed: existsSync(claudeFile) || existsSync(claude || path.join(homeDir, '.claude')) },
    { name: 'claude-desktop', label: 'Claude Desktop', file: path.join(desktop, 'claude_desktop_config.json'), format: 'json', installed: existsSync(desktop) },
  ];
}

export function selectTools(names: readonly string[]): ToolName[] {
  const wanted = names.flatMap((name) => (name === 'claude' ? ['claude-code', 'claude-desktop'] : [name]));
  const unknown = wanted.filter((name) => !TOOL_NAMES.some((tool) => tool === name));
  if (unknown.length) throw new Error(`Unknown tool: ${unknown.join(', ')}. Choose from: ${TOOL_NAMES.join(', ')}, or claude for both Claude apps.`);
  return TOOL_NAMES.filter((tool) => wanted.includes(tool));
}

/** Desktop apps do not inherit the shell's PATH, so entries name both files in full. */
export function serverCommand(opts: { serverFile?: string; env?: NodeJS.ProcessEnv; execPath?: string } = {}): ServerCommand {
  const env = opts.env ?? process.env;
  const file = opts.serverFile ?? fileURLToPath(new URL('../mcp/cli.js', import.meta.url));
  if (!existsSync(file)) throw new Error('The Aladeen server is not built. Run `npm run build` first.');
  if (/[\\/]_npx[\\/]/.test(file)) throw new Error('npx uses a temporary copy that can disappear. Run `npm install -g aladeen` first.');
  const store = env.ALADEEN_HOME?.trim();
  return { command: nodePath(opts.execPath ?? process.execPath, env), args: [file, '--sync', ...(store ? ['--store', path.resolve(store)] : [])] };
}

/** Prefers a stable link such as /opt/homebrew/bin/node over the versioned file it points to. */
function nodePath(execPath: string, env: NodeJS.ProcessEnv): string {
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir) || dir.includes('fnm_multishells')) continue;
    const candidate = path.join(dir, path.basename(execPath));
    try { if (realpathSync(candidate) === realpathSync(execPath)) return candidate; } catch { /* Not in this folder. */ }
  }
  return execPath;
}

async function readText(file: string): Promise<string | null> {
  let bytes: Buffer;
  try { bytes = await readFile(file); } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new ConfigEditError('The file is not UTF-8 text.');
  return text;
}

function jsonCommand(entry: Record<string, unknown> | undefined): ServerCommand | undefined {
  return entry && {
    command: typeof entry.command === 'string' ? entry.command : '',
    args: Array.isArray(entry.args) ? entry.args.filter((arg): arg is string => typeof arg === 'string') : [],
  };
}

export async function planChange(tool: ToolTarget, action: ConnectAction, server?: ServerCommand): Promise<ConnectPlan> {
  let before: string | null = null;
  try {
    before = await readText(tool.file);
    const text = before ?? '';
    const current = tool.format === 'toml' ? getTomlServer(text, SERVER_NAME) : jsonCommand(getJsonServer(text, SERVER_NAME));
    if (action === 'disconnect') {
      if (!current) return { tool, change: 'none', before, after: text };
      const after = tool.format === 'toml' ? removeTomlServer(text, SERVER_NAME) : removeJsonServer(text, SERVER_NAME);
      return { tool, change: 'remove', before, after, current };
    }
    if (!server) throw new Error('A server command is required to connect.');
    if (current && current.command === server.command && current.args.join('\0') === server.args.join('\0')) return { tool, change: 'none', before, after: text, current };
    const entry = tool.name === 'claude-desktop' ? { ...server } : { type: 'stdio', ...server };
    const after = tool.format === 'toml' ? setTomlServer(text, SERVER_NAME, server) : setJsonServer(text, SERVER_NAME, entry);
    return { tool, change: current ? 'update' : 'add', before, after, current };
  } catch (error) {
    if (!(error instanceof ConfigEditError)) throw error;
    return { tool, change: 'blocked', before, after: before ?? '', problem: error.message };
  }
}

export const backupPath = (file: string): string => `${file}.aladeen-backup`;

export async function applyChange(plan: ConnectPlan): Promise<void> {
  if (plan.change === 'none' || plan.change === 'blocked') return;
  // Dotfile setups link these files elsewhere; replace the target, not the link.
  const file = plan.before === null ? plan.tool.file : await realpath(plan.tool.file);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const mode = plan.before === null ? 0o600 : (await stat(file)).mode;
    await writeFile(temp, plan.after, { encoding: 'utf8', flag: 'wx', mode });
    if (plan.before !== null) await copyFile(file, backupPath(file));
    if (await readText(file) !== plan.before) throw new Error(`${plan.tool.label} changed its settings at the same moment. Nothing was written; run the command again.`);
    await replace(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  if (plan.change === 'remove') await rm(backupPath(file), { force: true });
}

/** Windows refuses the rename while a scanner or the tool itself has the file open. */
async function replace(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); } catch (error) {
      const busy = error instanceof Error && 'code' in error && ['EPERM', 'EBUSY', 'EACCES'].includes(String(error.code));
      if (!busy || attempt === 5) throw error;
      await delay(50 * attempt);
    }
  }
}
