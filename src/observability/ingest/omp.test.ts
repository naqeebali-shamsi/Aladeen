import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OmpIngester } from './omp.js';
import { Scrubber } from '../scrubber.js';
import { ProjectResolver } from '../project-identity.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'omp-ingest-'));
  dirs.push(dir);
  const ingester = new OmpIngester({ scrubber: new Scrubber({ homeDir: dir }), resolver: new ProjectResolver({ homeDir: dir }) });
  return { dir, ingester };
}

async function log(file: string, records: object[]) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, records.map((record) => JSON.stringify(record)).join('\n') + '\n');
  const old = new Date('2020-01-01T00:00:00Z');
  await utimes(file, old, old);
}

const header = { type: 'session', id: 'parent-id', timestamp: '2025-01-01T00:00:00.000Z' };

describe('OmpIngester', () => {
  it('labels the dominant assistant model and its provider and sums usage', async () => {
    const { dir, ingester } = await setup();
    const filePath = path.join(dir, 'session.jsonl');
    await log(filePath, [header,
      { type: 'runtime', runtime: { version: '1.0' } },
      { type: 'message', message: { role: 'user', content: 'Make a change' } },
      { type: 'message', message: { role: 'assistant', model: 'other', provider: 'google-test', content: [] } },
      { type: 'message', message: { role: 'assistant', model: 'main', provider: 'openai-codex', content: [{ type: 'text', text: 'Done' }], usage: { input: 3, output: 2, cacheRead: 1, cacheWrite: 4, cost: { total: 0.25 } } } },
      { type: 'message', message: { role: 'assistant', model: 'main', provider: 'openai-codex', content: [], usage: { input: 7, output: 1, cost: { total: 0.5 } } } },
      { type: 'runtime', runtime: { version: '2.0' } },
      { type: 'compaction' },
    ]);
    const { trace, warnings } = await ingester.ingestFile({ filePath });
    expect(warnings).toEqual([]);
    expect(trace.client).toEqual({ app: 'omp', model: 'main', provider: 'openai', initiator: 'human' });
    expect(trace.agentCli).toEqual({ name: 'omp', version: '2.0' });
    expect(trace.cost).toEqual({ inputTokens: 10, outputTokens: 3, cacheReadTokens: 1, cacheCreationTokens: 4, estimatedUsd: 0.75 });
    expect(trace.ingesterExtras).toEqual({ omp: { skippedTypes: { runtime: 2, compaction: 1 } } });
  });

  it('normalizes Google providers and preserves explicit and implicit user attribution', async () => {
    const { dir, ingester } = await setup();
    const filePath = path.join(dir, 'session.jsonl');
    await log(filePath, [header,
      { type: 'message', message: { role: 'user', attribution: 'agent', content: 'Injected task' } },
      { type: 'message', message: { role: 'user', attribution: 'user', content: [{ type: 'text', text: 'Human task' }] } },
      { type: 'message', message: { role: 'user', content: 'Older task' } },
      { type: 'message', message: { role: 'assistant', model: 'model', provider: 'google-vertex', content: [] } },
    ]);
    const { trace } = await ingester.ingestFile({ filePath });
    expect(trace.client).toMatchObject({ provider: 'google', initiator: 'human' });
    expect(trace.events.filter((event) => event.kind === 'user_message').map((event) => event.origin)).toEqual(['injected', 'human', 'human']);
    const sub = await ingester.ingestFile({ filePath, parentSessionId: 'parent' });
    expect(sub.trace.client?.initiator).toBe('subagent');
    expect(sub.trace.parentSessionId).toBe('omp:parent');
    await log(filePath, [header, { type: 'message', message: { role: 'user', attribution: 'agent', content: 'Injected' } }]);
    expect((await ingester.ingestFile({ filePath })).trace.client?.initiator).toBe('unknown');
    await log(filePath, [header, { type: 'session_init' }, { type: 'message', message: { role: 'user', content: 'Task' } }]);
    expect((await ingester.ingestFile({ filePath })).trace.client?.initiator).toBe('subagent');
  });

  it('finds the changed repository when cwd is home or a filesystem root', async () => {
    const { dir, ingester } = await setup();
    const repo = path.join(dir, 'repo');
    await mkdir(path.join(repo, '.git'), { recursive: true });
    await writeFile(path.join(repo, '.git', 'config'), '[remote "origin"]\nurl = https://example.test/team/repo.git\n');
    const expected = new ProjectResolver({ homeDir: dir }).resolve(repo);
    const filePath = path.join(dir, 'session.jsonl');
    for (const cwd of [dir, path.parse(dir).root]) {
      await log(filePath, [
        { ...header, cwd },
        { type: 'message', message: { role: 'assistant', content: [0, 1, 2].map((i) => ({
          type: 'toolCall', id: `call-${i}`, name: 'write', arguments: { path: path.join(repo, `file-${i}.ts`) },
        })) } },
        ...[0, 1, 2].map((i) => ({ type: 'message', message: { role: 'toolResult', toolCallId: `call-${i}`, content: [] } })),
      ]);
      const { trace } = await ingester.ingestFile({ filePath });
      expect(trace.workspace).toMatchObject({
        projectId: expected?.projectId, projectIdSource: 'git-remote', projectLabel: 'repo',
      });
    }
  });

  it('creates changes only for successful writes and distinct local edit paths', async () => {
    const { dir, ingester } = await setup();
    const filePath = path.join(dir, 'session.jsonl');
    await log(filePath, [header,
      { type: 'message', message: { role: 'assistant', content: [
        { type: 'toolCall', id: 'a', name: 'edit', arguments: { input: '@@:open one.ts\n@@:find\nx\n@@:open two.ts\n@@:open one.ts\n@@:open agent://peer' } },
        { type: 'toolCall', id: 'b', name: 'write', arguments: { path: 'created.ts' } },
        { type: 'toolCall', id: 'c', name: 'write', arguments: { path: 'failed.ts' } },
      ] } },
      { type: 'message', message: { role: 'toolResult', toolCallId: 'a', content: [{ type: 'text', text: 'ok' }] } },
      { type: 'message', message: { role: 'toolResult', toolCallId: 'b', content: [] } },
      { type: 'message', message: { role: 'toolResult', toolCallId: 'c', isError: true, content: [{ type: 'text', text: 'permission denied' }] } },
    ]);
    const { trace } = await ingester.ingestFile({ filePath });
    expect(trace.events.filter((event) => event.kind === 'file_change').map((event) => ({ action: event.action, path: event.path })))
      .toEqual([{ action: 'edit', path: 'one.ts' }, { action: 'edit', path: 'two.ts' }, { action: 'create', path: 'created.ts' }]);
    expect(trace.events.find((event) => event.kind === 'tool_result' && !event.ok)).toMatchObject({ errorClass: 'permission_denied' });
  });

  it('records aborts and only treats the last assistant error as fatal', async () => {
    const { dir, ingester } = await setup();
    const filePath = path.join(dir, 'session.jsonl');
    await log(filePath, [header,
      { type: 'message', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'timeout' } },
      { type: 'message', message: { role: 'assistant', content: [], stopReason: 'aborted' } },
    ]);
    let result = await ingester.ingestFile({ filePath });
    expect(result.trace.events.find((event) => event.kind === 'error')).toMatchObject({ fatal: false, errorClass: 'timeout' });
    expect(result.trace.events.find((event) => event.kind === 'interrupt')).toMatchObject({ initiator: 'user' });
    expect(result.trace.outcome).toBe('interrupted');
    await log(filePath, [header, { type: 'message', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'timeout' } }]);
    result = await ingester.ingestFile({ filePath });
    expect(result.trace.events.find((event) => event.kind === 'error')).toMatchObject({ fatal: true });
    expect(result.trace.outcome).toBe('errored');
  });

  it('recognizes work after an abort or error and preserves event order', async () => {
    const { dir, ingester } = await setup();
    const filePath = path.join(dir, 'session.jsonl');
    await log(filePath, [header,
      { type: 'message', message: { role: 'user', content: 'Work' } },
      { type: 'message', message: { role: 'assistant', content: [], stopReason: 'aborted' } },
      { type: 'message', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'timeout' } },
      { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }] } },
    ]);
    let result = await ingester.ingestFile({ filePath });
    expect(result.trace.events.filter((event) => event.kind === 'interrupt' || event.kind === 'error' || event.kind === 'agent_message')
      .map((event) => event.kind)).toEqual(['interrupt', 'error', 'agent_message']);
    expect(result.trace.events.find((event) => event.kind === 'error')).toMatchObject({ fatal: false });
    expect(result.trace.outcome).toBe('completed');

    await log(filePath, [header,
      { type: 'message', message: { role: 'user', content: 'Work' } },
      { type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'a', name: 'read', arguments: {} }], stopReason: 'error', errorMessage: 'timeout' } },
      { type: 'message', message: { role: 'toolResult', toolCallId: 'a', content: [] } },
    ]);
    result = await ingester.ingestFile({ filePath });
    expect(result.trace.events.find((event) => event.kind === 'error')).toMatchObject({ fatal: true });
    expect(result.trace.outcome).toBe('completed');
  });

  it('discovers files without reading headers and rejects non-session JSONL during ingestion', async () => {
    const { dir, ingester } = await setup();
    const project = path.join(dir, 'encoded');
    const rootFile = path.join(project, '2025_parent-id.jsonl');
    const child = path.join(project, '2025_parent-id', 'Worker.jsonl');
    const grandchild = path.join(project, '2025_parent-id', 'Worker', 'Helper.jsonl');
    const nestedSession = path.join(project, '2025_parent-id', 'Worker', '2026_child-id', 'Helper.jsonl');
    const unrelated = path.join(project, 'unrelated.jsonl');
    await log(rootFile, [header]);
    await log(child, [{ type: 'session', id: 'child-id' }, { type: 'session_init' }]);
    await log(grandchild, [{ type: 'session', id: 'grandchild-id' }]);
    await log(nestedSession, [{ type: 'session', id: 'nested-id' }]);
    await log(unrelated, [{ type: 'custom' }]);
    expect(await ingester.listSessions(dir)).toEqual([{ filePath: rootFile }, { filePath: unrelated }]);
    expect(await ingester.listSessions(dir, { includeSubagents: true })).toEqual([
      { filePath: rootFile }, { filePath: unrelated }, { filePath: child, parentSessionId: 'parent-id' },
      { filePath: grandchild, parentSessionId: 'parent-id' }, { filePath: nestedSession, parentSessionId: 'child-id' },
    ]);
    await expect(ingester.ingestFile({ filePath: unrelated })).rejects.toThrow('not an OMP session log');
  });
});
