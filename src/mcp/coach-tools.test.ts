import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IngestStorage } from '../observability/storage.js';
import { computeDigest } from '../observability/digest.js';
import type { SessionTrace } from '../observability/session-trace.js';
import { ProjectResolver, type ProjectIdentity } from '../observability/project-identity.js';
import { assignArm, ExperimentStore, practiceTip } from '../intel/experiments.js';
import { buildCoachReport } from '../intel/coach.js';
import { loadFacts } from '../intel/facts.js';
import { HiveStore } from '../intel/hive.js';
import { makeFacts, T0, DAY } from '../intel/__fixtures__/facts.js';
import { registerCoachTools } from './coach-tools.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
type Result = { content: Array<{ type: string; text: string }>; structuredContent: Record<string, unknown>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<Result>;

class TestResolver extends ProjectResolver {
  override resolve(cwd: string): ProjectIdentity | undefined {
    return cwd === 'outside' ? undefined : { projectId: cwd, label: 'Example', source: 'user-confirmed' };
  }
}

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'coach-mcp-'));
  roots.push(root);
  const handlers = new Map<string, Handler>();
  const server = { registerTool(name: string, _config: unknown, handler: Handler) { handlers.set(name, handler); } } as unknown as McpServer;
  const storage = new IngestStorage(root);
  const experiments = new ExperimentStore(root);
  const now = new Date('2026-06-01T00:00:00Z');
  registerCoachTools(server, { storage, repoRoot: 'project', experiments, resolver: new TestResolver({ homeDir: root }), hive: new HiveStore(root), now: () => now });
  return { handlers, storage, experiments, now };
}

describe('coach tools', () => {
  it('records exposure in both experiment arms without exposing the arm', async () => {
    const { handlers, experiments, now } = await fixture();
    const experiment = await experiments.start('names-file', now);
    const record = vi.spyOn(experiments, 'recordExposure');
    const projects = Array.from({ length: 100 }, (_, i) => `project-${i}`);
    const advise = projects.find((id) => assignArm(experiment, id, now) === 'advise');
    const withhold = projects.find((id) => assignArm(experiment, id, now) === 'withhold');
    if (!advise || !withhold) throw new Error('Expected both experiment arms');
    const tip = handlers.get('coach_tip')!;
    const a = await tip({ project_path: advise });
    const b = await tip({ project_path: withhold });
    expect(a.structuredContent).toEqual({ tip: practiceTip('names-file') });
    expect(b.structuredContent).toEqual({ tip: null });
    expect(b.content[0].text).toBe('No tip for this session.');
    expect(Object.keys(a.structuredContent)).toEqual(Object.keys(b.structuredContent));
    expect(record).toHaveBeenCalledWith({ experimentId: experiment.id, projectId: advise, day: '2026-06-01', arm: 'advise', at: now.toISOString() });
    expect(record).toHaveBeenCalledWith({ experimentId: experiment.id, projectId: withhold, day: '2026-06-01', arm: 'withhold', at: now.toISOString() });
    expect(await experiments.exposures(experiment.id)).toEqual(expect.arrayContaining([
      { projectId: advise, day: '2026-06-01', arm: 'advise', at: now.toISOString() },
      { projectId: withhold, day: '2026-06-01', arm: 'withhold', at: now.toISOString() },
    ]));
  });

  it('describes the cross-project counts scope of reports and setup advice', async () => {
    const configs = new Map<string, { description: string }>();
    const server = { registerTool(name: string, config: { description: string }) { configs.set(name, config); } } as unknown as McpServer;
    const { storage, experiments } = await fixture();
    registerCoachTools(server, { storage, experiments, repoRoot: 'project' });
    for (const name of ['coach_report', 'suggest_setup']) {
      expect(configs.get(name)?.description).toContain('ALL their projects');
      expect(configs.get(name)?.description).toContain('counts only');
    }
  });

  it('does not expose request text or recurring labels in the coaching report', async () => {
    const { handlers, storage } = await fixture();
    const sentinel = 'quartz badger';
    for (let i = 0; i < 9; i++) {
      const sessionId = `sample-${i}`;
      const trace: SessionTrace = { schemaVersion: '1', sessionId, agentCli: { name: 'codex' }, workspace: { cwdScrubbed: 'example' }, outcome: 'completed', events: [], scrubbing: { passes: [] } };
      await storage.writeTrace(trace);
      await storage.writeDigest(computeDigest(trace));
      await storage.writeFacts(makeFacts({ sessionId, ask: i < 4 ? sentinel : 'routine maintenance', practices: { 'names-file': true }, startedMs: T0 + DAY * i, endedMs: T0 + DAY * i + 1000 }));
    }
    expect(buildCoachReport(await loadFacts(storage)).markdown).toContain('badger quartz');
    const result = await handlers.get('coach_report')!({});
    expect(JSON.stringify(result)).not.toContain('badger');
    expect(JSON.stringify(result)).not.toContain('quartz');
    expect(result.content[0].text).not.toContain('Recurring work');
    expect(result.structuredContent.habits).toBeInstanceOf(Array);
    const habits = result.structuredContent.habits as Array<{ used: { total: number } }>;
    expect(habits.some((habit) => habit.used.total === 9)).toBe(true);
  });

  it('asks for a project path when the project cannot be identified', async () => {
    const { handlers } = await fixture();
    for (const name of ['coach_tip', 'project_threads']) {
      const result = await handlers.get(name)!({ project_path: 'outside' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('project_path');
    }
  });
});
