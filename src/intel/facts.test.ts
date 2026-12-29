import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionEvent, SessionTrace } from '../observability/session-trace.js';
import { computeDigest } from '../observability/digest.js';
import { IngestStorage } from '../observability/storage.js';
import { classifyActivity, classifyTask, computeFacts, humanFacts, inferTask, lengthBucket, loadFacts, promptPractices } from './facts.js';
import { makeFacts } from './__fixtures__/facts.js';

const source = { kind: 'claude-code-jsonl' as const, file: 'fixture' };
function trace(events: SessionEvent[] = []): SessionTrace {
  return { schemaVersion: '1', sessionId: 'example:1', agentCli: { name: 'codex' }, workspace: { cwdScrubbed: '/example' }, outcome: 'completed', events, scrubbing: { passes: [] } };
}
function call(seq: number, toolName: string, args: Record<string, unknown> = {}): SessionEvent {
  return { kind: 'tool_call', seq, source, toolName, callId: String(seq), args };
}

describe('session facts', () => {
  it('does not invent project identity for new-format traces', () => {
    const legacy = trace();
    expect(computeFacts(legacy).projectId).toBeDefined();
    expect(computeFacts({ ...legacy, client: { app: 'codex', initiator: 'human' } }).projectId).toBeUndefined();
    expect(computeFacts({ ...legacy, client: { app: 'codex', initiator: 'human' },
      workspace: { ...legacy.workspace, projectId: 'project:known' } }).projectId).toBe('project:known');
  });

  it('uses human origin, not injected messages or legacy initiator guesses', () => {
    const facts = computeFacts(trace([
      { kind: 'user_message', seq: 0, source, text: '<environment_context>internal</environment_context>' },
      { kind: 'user_message', seq: 1, source, text: '  Fix\n the issue  ' },
      { kind: 'user_message', seq: 2, source, text: 'ignored', origin: 'protocol' },
    ]));
    expect(facts).toMatchObject({ app: 'codex', initiator: 'unknown', ask: 'Fix the issue', humanTurns: 1, taskType: 'bugfix' });
    expect(humanFacts([facts])).toEqual([]);
    expect(computeFacts({ ...trace(), parentSessionId: 'parent' }).initiator).toBe('subagent');
  });

  it('classifies compound commands by priority and supports command arrays', () => {
    expect(classifyActivity('Bash', { command: 'cat file && npm run build && npm test' })).toBe('test');
    expect(classifyActivity('shell_command', { cmd: ['git', 'status'] })).toBe('git');
    expect(classifyActivity('Shell', { input: 'cat x && echo done && rg text' })).toBe('shell');
    expect(classifyActivity('bash', { command: 'cat x && rg word' })).toBe('search');
    expect(classifyActivity('NotebookRead', {})).toBe('read');
    expect(classifyActivity('StrReplace', {})).toBe('edit');
    expect(classifyActivity('unknown', {})).toBe('other');
  });

  it('classifies Codex exec snippets and tool aliases', () => {
    expect(classifyActivity('exec', { input: "tools.exec_command({cmd: 'npm test'})" })).toBe('test');
    expect(classifyActivity('functions.exec', { input: 'tools.exec_command({command: "git status"})' })).toBe('git');
    expect(classifyActivity('exec', { input: 'tools.exec_command({"cmd": `npm test`})' })).toBe('test');
    expect(classifyActivity('exec', { input: "tools.exec_command({cmd: 'rg pattern'}); tools.exec_command({cmd: 'npm run build'})" })).toBe('build');
    expect(classifyActivity('exec', { input: "tools.apply_patch('patch'); tools.exec_command({cmd: 'npm test'})" })).toBe('edit');
    expect(classifyActivity('exec', { input: "tools.web__run({query: 'x'})" })).toBe('web');
    expect(classifyActivity('exec', { input: "tools.exec_command({cmd: 'cat file'}); tools.web__run({})" })).toBe('read');
    expect(classifyActivity('exec', { input: 'tools.unknown()' })).toBe('shell');
    for (const name of ['readfile', 'readlints']) expect(classifyActivity(name, {})).toBe('read');
    for (const name of ['rg', 'listdir', 'semanticsearch']) expect(classifyActivity(name, {})).toBe('search');
    for (const name of ['spawn_agent', 'followup_task', 'send_message']) expect(classifyActivity(name, {})).toBe('delegate');
    expect(classifyActivity('delete', {})).toBe('edit');
    expect(classifyActivity('eval', {})).toBe('other');
  });

  it('distinguishes absent from false workflow practices and counts raw edits', () => {
    expect(computeFacts(trace([call(0, 'Read')])).practices).toEqual({});
    const facts = computeFacts(trace([call(0, 'Edit'), call(1, 'Edit'), call(2, 'Edit'), call(3, 'Bash', { command: 'npm test' })]));
    expect(facts.activity).toEqual(['edit', 'test']);
    expect(facts.practices).toEqual({ 'explore-before-edit': false, 'verify-after-edit': true, 'plan-first': false });
    expect(computeFacts(trace([call(0, 'Read'), call(1, 'Edit')])).practices).toEqual({ 'explore-before-edit': true, 'verify-after-edit': false });
    expect(promptPractices('Change src/main.ts and ensure it passes')).toMatchObject({ 'names-file': true, 'states-done-criteria': true, 'single-request': true });
    expect(promptPractices('One\n- a\n- b\n- c')['single-request']).toBe(false);
    expect(promptPractices('A and also B plus, C')['single-request']).toBe(false);
    expect(classifyTask(undefined)).toBe('other');
  });

  it('requires a failing consecutive run of edits on one file', () => {
    const change = (seq: number, path: string): SessionEvent => ({ kind: 'file_change', seq, source, action: 'edit', path });
    const failure = (seq: number): SessionEvent => ({ kind: 'tool_result', seq, source, callId: String(seq), ok: false });
    const spread = Array.from({ length: 30 }, (_, i) => change(i, `file${i % 3}.ts`));
    expect(computeFacts(trace(spread)).trouble).toBe(false);

    const run = [change(0, 'a.ts'), failure(1), change(2, 'a.ts'), failure(3), change(4, 'a.ts'), change(5, 'a.ts'), change(6, 'a.ts')];
    expect(computeFacts(trace(run)).troubleReasons).toContain('edit-loop');
    expect(computeFacts(trace(run.filter((event) => event.seq !== 6))).troubleReasons).not.toContain('edit-loop');
    expect(computeFacts(trace(run.filter((event) => event.seq !== 3))).troubleReasons).not.toContain('edit-loop');
    expect(computeFacts(trace([...run.slice(0, 4), change(4, 'b.ts'), ...run.slice(4)])).troubleReasons).not.toContain('edit-loop');
    expect(computeFacts(trace([failure(0), failure(1), ...Array.from({ length: 5 }, (_, i) => change(i + 2, 'a.ts'))])).troubleReasons).not.toContain('edit-loop');
  });

  it('chooses the earliest task keyword in the first 600 characters', () => {
    expect(classifyTask('review the PR then fix the error')).toBe('review');
    expect(classifyTask('open issues')).toBe('other');
    expect(classifyTask('read the page')).toBe('other');
    expect(classifyTask('page layout refinements')).toBe('design');
    expect(classifyTask(`${'x'.repeat(250)} assess this`)).toBe('review');
    expect(classifyTask(`${'x'.repeat(600)} fix this`)).toBe('other');
    expect(classifyTask('look into the behavior')).toBe('research');
    expect(classifyTask("it doesn't work")).toBe('bugfix');
    expect(classifyTask('set up hosting')).toBe('feature');
  });

  it('infers tasks from changed files and activity when the ask is inconclusive', () => {
    expect(inferTask('proceed', ['edit'], ['guide.MD', 'notes.txt'])).toBe('docs');
    expect(inferTask('proceed', ['read'], [])).toBe('research');
    expect(inferTask('proceed', ['search', 'web'], [])).toBe('research');
    expect(inferTask('proceed', ['read', 'edit'], ['app.ts'])).toBe('other');
    expect(inferTask('fix this', ['edit'], ['guide.md'])).toBe('bugfix');
    expect(computeFacts(trace([{ kind: 'file_change', seq: 0, source, action: 'edit', path: 'guide.md' }])).taskType).toBe('docs');
    expect(computeFacts(trace([call(0, 'Read')])).taskType).toBe('research');
  });

  it('buckets sessions at each tool result boundary', () => {
    for (const [toolResults, bucket] of [[0, 'short'], [19, 'short'], [20, 'medium'], [59, 'medium'], [60, 'long'], [199, 'long'], [200, 'very-long']] as const) {
      expect(lengthBucket(makeFacts({ toolResults }))).toBe(bucket);
    }
  });

  it('retains trouble reasons even when too few results to judge', () => {
    const facts = computeFacts(trace([{ kind: 'tool_result', seq: 0, source, callId: '1', ok: false, errorClass: 'rate_limit' }]));
    expect(facts).toMatchObject({ judgeable: false, trouble: true, troubleReasons: ['high-tool-failure'], hitLimit: true });
  });

  it('recomputes stale stored facts and sorts undated sessions last', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'facts-'));
    try {
      const storage = new IngestStorage(root);
      const first = { ...trace(), startedAt: '2026-01-01T00:00:00.000Z' };
      await storage.writeTrace(first);
      const later = { ...trace(), sessionId: 'later' };
      await storage.writeTrace(later);
      await storage.writeDigest(computeDigest(later));
      await storage.writeDigest(computeDigest(first));
      expect(await storage.listSessionIds()).toEqual(['example:1', 'later']);
      const file = await storage.writeFacts(computeFacts(first));
      await writeFile(file, JSON.stringify({ ...computeFacts(first), version: 0 }));
      expect(await storage.loadStoredFacts(first.sessionId)).toBeNull();
      const facts = await loadFacts(storage);
      expect(facts.map((item) => item.sessionId)).toEqual(['example:1', 'later']);
      expect(await storage.loadStoredFacts(first.sessionId)).toEqual(computeFacts(first));
      const tracePath = await storage.writeTrace(first);
      await writeFile(tracePath, 'not a trace');
      expect(await storage.listSessionIds()).toEqual(['example:1', 'later']);
      expect((await loadFacts(storage)).map(item => item.sessionId)).toEqual(['example:1', 'later']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
