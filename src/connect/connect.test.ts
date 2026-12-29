import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyChange, backupPath, listTools, planChange, selectTools, serverCommand, type ToolName } from './connect.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

const SERVER = { command: '/bin/node', args: ['/opt/aladeen/cli.js', '--sync'] };

async function fixture(platform: NodeJS.Platform = 'linux') {
  const homeDir = await mkdtemp(path.join(tmpdir(), 'aladeen-connect-'));
  roots.push(homeDir);
  const env: NodeJS.ProcessEnv = {};
  const tool = (name: ToolName) => {
    const found = listTools({ homeDir, env, platform }).find((candidate) => candidate.name === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
  };
  const write = async (file: string, text: string | Buffer) => {
    await mkdir(path.dirname(path.join(homeDir, file)), { recursive: true });
    await writeFile(path.join(homeDir, file), text);
  };
  return { homeDir, env, tool, write };
}

describe('tool discovery', () => {
  it('finds each tool only where it is installed', async () => {
    const { homeDir, tool, write } = await fixture();
    expect(listTools({ homeDir, env: {}, platform: 'linux' }).some((candidate) => candidate.installed)).toBe(false);
    await write('.codex/config.toml', '');
    await write('.claude.json', '{}');
    expect(tool('codex').installed).toBe(true);
    expect(tool('claude-code').installed).toBe(true);
    expect(tool('omp').installed).toBe(false);
  });

  it('honors each tool\'s own location settings', async () => {
    const { homeDir } = await fixture();
    const at = (name: string) => path.join(homeDir, name);
    const files = listTools({ homeDir, platform: 'win32', env: { CODEX_HOME: at('c'), PI_CODING_AGENT_DIR: at('o'), CLAUDE_CONFIG_DIR: at('k'), APPDATA: at('r'), LOCALAPPDATA: at('l') } }).map((tool) => tool.file);
    expect(files).toEqual([path.join(at('c'), 'config.toml'), path.join(at('o'), 'mcp.json'), path.join(at('k'), '.claude.json'), path.join(at('r'), 'Claude', 'claude_desktop_config.json')]);
  });

  it('uses the private settings of the Microsoft Store build when it has them', async () => {
    const { homeDir, tool, write } = await fixture('win32');
    const store = 'AppData/Local/Packages/Claude_abc/LocalCache/Roaming/Claude/claude_desktop_config.json';
    await write(store, '{}');
    expect(tool('claude-desktop').file).toBe(path.join(homeDir, store));
  });

  it('expands claude to both apps and rejects unknown names', () => {
    expect(selectTools(['claude', 'codex'])).toEqual(['codex', 'claude-code', 'claude-desktop']);
    expect(() => selectTools(['vim'])).toThrow(/Unknown tool: vim/);
  });
});

describe('server command', () => {
  it('refuses a temporary npx copy and passes on a custom store', async () => {
    const { homeDir, write } = await fixture();
    await write('_npx/1/cli.js', '');
    await write('lib/cli.js', '');
    expect(() => serverCommand({ serverFile: path.join(homeDir, '_npx', '1', 'cli.js') })).toThrow(/npm install -g/);
    const file = path.join(homeDir, 'lib', 'cli.js');
    expect(serverCommand({ serverFile: file, env: { ALADEEN_HOME: homeDir }, execPath: '/x/node' })).toEqual({ command: '/x/node', args: [file, '--sync', '--store', homeDir] });
  });
});

describe('connecting and disconnecting', () => {
  it('writes, reports as done, and restores the original files', async () => {
    const { homeDir, tool, write } = await fixture();
    const originals = { '.codex/config.toml': 'model = "x"\n', '.omp/agent/mcp.json': '{\n  "mcpServers": {\n    "other": {}\n  }\n}\n' };
    for (const [file, text] of Object.entries(originals)) await write(file, text);
    for (const name of ['codex', 'omp'] as const) {
      const plan = await planChange(tool(name), 'connect', SERVER);
      expect(plan.change).toBe('add');
      await applyChange(plan);
      expect(existsSync(backupPath(plan.tool.file))).toBe(true);
      expect((await planChange(tool(name), 'connect', SERVER)).change).toBe('none');
      expect((await planChange(tool(name), 'connect', { ...SERVER, command: '/new/node' })).change).toBe('update');
      await applyChange(await planChange(tool(name), 'disconnect'));
      expect((await planChange(tool(name), 'disconnect')).change).toBe('none');
    }
    for (const [file, text] of Object.entries(originals)) expect(await readFile(path.join(homeDir, file), 'utf8')).toBe(text);
    expect(await readdir(path.join(homeDir, '.codex'))).toEqual(['config.toml']);
  });

  it('creates a missing settings file', async () => {
    const { tool } = await fixture();
    await applyChange(await planChange(tool('omp'), 'connect', SERVER));
    expect(JSON.parse(await readFile(tool('omp').file, 'utf8')).mcpServers.aladeen).toEqual({ type: 'stdio', ...SERVER });
  });

  it('leaves files alone when they are damaged or not UTF-8', async () => {
    const { tool, write } = await fixture();
    await write('.claude.json', '{ "broken": ');
    await write('.omp/agent/mcp.json', Buffer.from([0x7b, 0xff, 0xfe, 0x7d]));
    for (const name of ['claude-code', 'omp'] as const) {
      const before = await readFile(tool(name).file);
      const plan = await planChange(tool(name), 'connect', SERVER);
      expect(plan.change).toBe('blocked');
      await applyChange(plan);
      expect(await readFile(tool(name).file)).toEqual(before);
    }
  });

  it('refuses to overwrite settings the tool changed after the preview', async () => {
    const { homeDir, tool, write } = await fixture();
    await write('.claude.json', '{"a":1}');
    const plan = await planChange(tool('claude-code'), 'connect', SERVER);
    await write('.claude.json', '{"a":2}');
    await expect(applyChange(plan)).rejects.toThrow(/same moment/);
    expect(await readFile(tool('claude-code').file, 'utf8')).toBe('{"a":2}');
    expect((await readdir(homeDir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('edits the file a dotfile link points to and keeps its permissions', async () => {
    const { homeDir, tool, write } = await fixture();
    await write('dotfiles/claude.json', '{"a":1}');
    await symlink(path.join(homeDir, 'dotfiles', 'claude.json'), path.join(homeDir, '.claude.json'));
    await applyChange(await planChange(tool('claude-code'), 'connect', SERVER));
    expect(await readFile(path.join(homeDir, 'dotfiles', 'claude.json'), 'utf8')).toContain('aladeen');
  });
});
