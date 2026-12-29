// Installs the packed npm archive into an empty folder and uses it the way a
// new user would: connect a tool, start the server that entry names, hand work
// over, pick it up, disconnect. Everything happens in a temporary home.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(path.join(tmpdir(), 'aladeen-package-'));
const shell = process.platform === 'win32';
const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', shell, stdio: ['ignore', 'pipe', 'inherit'] });

try {
  const home = path.join(work, 'home');
  const project = path.join(work, 'project');
  for (const dir of [path.join(home, '.codex'), path.join(home, '.omp', 'agent'), path.join(project, '.git')]) mkdirSync(dir, { recursive: true });
  const settings = 'model = "example"\n';
  const codex = path.join(home, '.codex', 'config.toml');
  writeFileSync(codex, settings);

  const [archive] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', work.replaceAll('\\', '/')], root));
  writeFileSync(path.join(work, 'package.json'), '{"private":true}');
  npm(['install', '--no-audit', '--no-fund', '--omit=optional', `./${archive.filename}`], work);

  const installed = path.join(work, 'node_modules', 'aladeen');
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'roaming'), LOCALAPPDATA: path.join(home, 'local') };
  for (const name of ['ALADEEN_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR', 'PI_CONFIG_DIR', 'XDG_CONFIG_HOME']) delete env[name];
  const cli = (...args) => execFileSync(process.execPath, [path.join(installed, 'dist', 'cli.js'), ...args], { cwd: project, env, encoding: 'utf8' });

  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(cli('--version').trim(), version);

  assert.match(cli('connect'), /Nothing changed/);
  assert.equal(readFileSync(codex, 'utf8'), settings, 'a preview must not write');
  assert.match(cli('connect', '--yes'), /Connected: OMP/);
  assert.match(readFileSync(codex, 'utf8'), /\[mcp_servers\.aladeen\]/);

  const entry = JSON.parse(readFileSync(path.join(home, '.omp', 'agent', 'mcp.json'), 'utf8')).mcpServers.aladeen;
  const require = createRequire(path.join(installed, 'package.json'));
  const load = (name) => import(pathToFileURL(require.resolve(name)).href);
  const { Client } = await load('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await load('@modelcontextprotocol/sdk/client/stdio.js');
  const session = async (name, use) => {
    const client = new Client({ name, version: '1' });
    await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, cwd: home, env }));
    try { return await use(client); } finally { await client.close(); }
  };
  await session('first-tool', async (client) => {
    assert.match(client.getInstructions() ?? '', /resume_project/);
    const saved = await client.callTool({ name: 'save_handoff', arguments: { project_path: project, app: 'first-tool', goal: 'Ship the importer', next_step: 'Run the tests' } });
    assert.notEqual(saved.isError, true);
  });
  const resumed = await session('second-tool', (client) => client.callTool({ name: 'resume_project', arguments: { project_path: project } }));
  assert.match(resumed.content[0].text, /Ship the importer[\s\S]*Run the tests/);
  assert.ok(existsSync(path.join(home, '.aladeen', 'ingested', 'sync-state.json')), 'starting the server must sync the store');

  assert.match(cli('disconnect', '--yes'), /Disconnected: Codex/);
  assert.equal(readFileSync(codex, 'utf8'), settings, 'disconnect must restore the file');
  console.log(`aladeen ${version}: install, connect, handoff and disconnect all work.`);
} finally {
  // A detached sync may still hold a file for a moment on Windows.
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
