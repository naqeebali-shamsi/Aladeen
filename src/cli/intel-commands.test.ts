import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFacts } from '../intel/__fixtures__/facts.js';
import { assignArm, ExperimentStore } from '../intel/experiments.js';
import { HiveStore } from '../intel/hive.js';
import { HandoffStore } from '../intel/handoff.js';
import { computeDigest } from '../observability/digest.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { ProjectLinkStore } from '../observability/project-links.js';
import type { SessionTrace } from '../observability/session-trace.js';
import { IngestStorage } from '../observability/storage.js';
import { registerIntelCommands } from './intel-commands.js';

let root: string;
let home: string;
let oldHome: string | undefined;
let oldExit: number | string | undefined;
let stdout: string[];
let stderr: string[];

async function run(...args: string[]): Promise<void> {
  const program = new Command();
  registerIntelCommands(program);
  await program.parseAsync([...args, '--repo-root', root], { from: 'user' });
}

async function addSession(): Promise<void> {
  const trace: SessionTrace = {
    schemaVersion: '1', sessionId: 'chatgpt:sample', agentCli: { name: 'chatgpt' },
    workspace: { cwdScrubbed: '' }, client: { app: 'chatgpt', initiator: 'human' },
    startedAt: '2026-06-01T09:00:00.000Z', outcome: 'completed', events: [], scrubbing: { passes: [] },
  };
  const storage = new IngestStorage(root);
  await storage.writeTrace(trace);
  await storage.writeDigest(computeDigest(trace));
  await storage.writeFacts(makeFacts({ sessionId: trace.sessionId, app: 'chatgpt', projectId: undefined }));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'intel-cli-repo-'));
  home = await mkdtemp(join(tmpdir(), 'intel-cli-home-'));
  oldHome = process.env.ALADEEN_HOME; process.env.ALADEEN_HOME = home;
  oldExit = process.exitCode; process.exitCode = 0;
  stdout = []; stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { stdout.push(args.map(String).join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { stderr.push(args.map(String).join(' ')); });
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (oldHome === undefined) delete process.env.ALADEEN_HOME; else process.env.ALADEEN_HOME = oldHome;
  process.exitCode = oldExit;
  await rm(root, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

describe('intelligence commands', () => {
  it('explains an empty store', async () => {
    await run('coach');
    expect(stdout).toEqual(['No sessions yet. Run `aladeen sync` first.']);
    expect(process.exitCode).toBe(0);
  });
  it('records exposure on both arms and only gives advice to the advise arm', async () => {
    await addSession();
    const store = new ExperimentStore();
    const experiment = await store.start('names-file', new Date());
    const record = vi.spyOn(ExperimentStore.prototype, 'recordExposure');
    const resolver = new ProjectResolver();
    const projects = new Map<string, string>();
    for (let i = 0; projects.size < 2 && i < 100; i++) {
      const project = join(root, `project-${i}`); await mkdir(project);
      const resolved = resolver.resolve(project)!;
      projects.set(assignArm(experiment, resolved.projectId, new Date()), project);
    }
    expect(projects.size).toBe(2);
    await run('coach', 'tip', '--project', projects.get('advise')!);
    expect(stdout.at(-1)).not.toContain('comparison day');
    await run('coach', 'tip', '--project', projects.get('withhold')!);
    expect(stdout.at(-1)).toBe('No tip today (this is a comparison day).');
    const exposures = await store.exposures(experiment.id);
    expect(exposures.map(exposure => exposure.arm).sort()).toEqual(['advise', 'withhold']);
    expect(exposures.every(exposure => typeof exposure.at === 'string' && Number.isFinite(Date.parse(exposure.at)))).toBe(true);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls.every(([exposure]) => typeof exposure.at === 'string' && Number.isFinite(Date.parse(exposure.at)))).toBe(true);
  });
  it('lists practices when a practice is invalid', async () => {
    await addSession(); await run('coach', 'start', 'invalid');
    expect(stderr.join('\n')).toContain('names-file');
    expect(stderr.join('\n')).toContain('verify-after-edit');
    expect(process.exitCode).toBe(1);
  });
  it('reports the contributor count and distinguishes missing evidence from too few contributors', async () => {
    vi.spyOn(HiveStore.prototype, 'recommendations').mockResolvedValue([]);
    const count = vi.spyOn(HiveStore.prototype, 'contributorCount').mockResolvedValue(3);
    await run('hive', 'advice');
    expect(stdout.at(-1)).toContain('At least 5 independent contributors are needed');
    expect(stdout.at(-1)).toContain('Contributors: 3');
    count.mockResolvedValue(5);
    await run('hive', 'advice');
    expect(stdout.at(-1)).toBe('Contributors: 5. No shared practice has enough evidence yet.');
  });
  it('explains pseudonymous bundle identity when joining and previewing', async () => {
    await addSession();
    await run('hive', 'join');
    expect(stdout.at(-1)).toContain('pseudonymous, not anonymous');
    expect(stdout.at(-1)).toContain('same random ID until you leave and join again');
    await run('hive', 'preview');
    expect(stdout.at(-1)).toContain('pseudonymous, not anonymous');
    expect(stdout.at(-1)).toContain('same random ID until you leave and join again');
  });
  it('passes the replace option to bundle import', async () => {
    const importBundle = vi.spyOn(HiveStore.prototype, 'importBundle').mockResolvedValue({ contributorId: 'example', cards: 1 });
    await run('hive', 'import', 'sample.json', '--replace');
    expect(importBundle).toHaveBeenCalledWith('sample.json', { replace: true });
    await run('hive', 'import', 'sample.json');
    expect(importBundle).toHaveBeenLastCalledWith('sample.json', { replace: false });
  });
  it('passes project aliases to handoff lookup', async () => {
    const aliases = vi.spyOn(ProjectResolver.prototype, 'aliases').mockReturnValue(['old-project']);
    const list = vi.spyOn(HandoffStore.prototype, 'list').mockResolvedValue([]);
    await run('handoff', 'show', '--project', root);
    expect(aliases).toHaveBeenCalledWith(root);
    expect(list).toHaveBeenCalledWith(new ProjectResolver().resolve(root)!.projectId, ['old-project']);
  });
  it('resolves a project once when scoping multiple sessions', async () => {
    await addSession();
    const storage = new IngestStorage(root);
    const second = { schemaVersion: '1' as const, sessionId: 'second', agentCli: { name: 'codex' }, workspace: { cwdScrubbed: '' }, outcome: 'completed' as const, events: [], scrubbing: { passes: [] } };
    await storage.writeDigest(computeDigest(second));
    await storage.writeFacts(makeFacts({ sessionId: 'second' }));
    const resolve = vi.spyOn(ProjectResolver.prototype, 'resolve');
    await run('threads', '--project', root);
    expect(resolve).toHaveBeenCalledTimes(1);
  });
  it('uses attribution formatting for a project filter', async () => {
    await addSession();
    const projectId = new ProjectResolver().resolve(root)!.projectId;
    const storage = new IngestStorage(root);
    for (const sessionId of ['pattern-one', 'pattern-two']) {
      const trace: SessionTrace = { schemaVersion: '1', sessionId, agentCli: { name: 'codex' }, workspace: { cwdScrubbed: '' }, outcome: 'completed', events: [], scrubbing: { passes: [] } };
      await storage.writeDigest(computeDigest(trace));
      await storage.writeFacts(makeFacts({ sessionId, projectId, patterns: ['edit-loop'] }));
    }
    await run('owners', '--project', root);
    expect(stdout.at(-1)).toContain('Undetermined patterns: 1');
    expect(stdout.at(-1)).toContain('not enough evidence');
  });
  it('prints an export refusal without a stack trace', async () => {
    await addSession(); await run('hive', 'export', join(root, 'bundle.json'), '--digest', 'invalid');
    expect(stderr).toEqual(['Opt in before exporting a bundle.']);
    expect(process.exitCode).toBe(1);
  });
  it('confirms a link and updates both the trace and stored facts', async () => {
    await addSession();
    const project = join(root, 'project'); await mkdir(project);
    await run('link', 'chatgpt:sample', '--project', project);
    const identity = new ProjectResolver().resolve(project)!;
    const storage = new IngestStorage(root);
    expect(await new ProjectLinkStore(root).get('chatgpt:sample')).toEqual({ ...identity, source: 'user-confirmed' });
    expect((await storage.loadTrace('chatgpt:sample'))?.workspace).toMatchObject({ projectId: identity.projectId, projectIdSource: 'user-confirmed', projectLabel: identity.label });
    expect(await storage.loadStoredFacts('chatgpt:sample')).toMatchObject({ projectId: identity.projectId, projectLabel: identity.label });
  });
  it('rejects an unknown evaluation relevance', async () => {
    await addSession(); await run('eval', 'label', 'pattern', '4');
    expect(stderr).toEqual(['Relevance must be 0, 1, 2, or 3.']);
    expect(process.exitCode).toBe(1);
  });
});
