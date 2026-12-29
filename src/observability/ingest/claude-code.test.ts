import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectResolver } from '../project-identity.js';
import { readJsonlFile } from './_shared/jsonl.js';
import { ClaudeCodeIngester } from './claude-code.js';
import { Scrubber } from '../scrubber.js';
import { projectIdForPath, projectIdForTrace } from '../../learning/scope.js';

function jsonl(lines: object[]): string {
  return lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
}

function fixtureIngester(): ClaudeCodeIngester {
  return new ClaudeCodeIngester(new Scrubber({ homeDir: '/fixture-home' }), new ProjectResolver({ homeDir: '/fixture-home' }));
}

describe('ClaudeCodeIngester.ingestText', () => {
  it.each([
    [undefined, 'claude-code', 'unknown'],
    ['claude-desktop', 'claude-desktop', 'human'],
    ['cli', 'claude-code-cli', 'human'],
    ['claude-vscode', 'claude-code-vscode', 'human'],
    ['sdk-ts', 'claude-agent-sdk', 'script'],
    ['sdk-cli', 'claude-agent-sdk', 'script'],
    ['sdk-py', 'claude-agent-sdk', 'script'],
    ['other', 'claude-other', 'unknown'],
    ['sdk-custom', 'claude-sdk-custom', 'script'],
  ])('labels entrypoint %s', (entrypoint, app, initiator) => {
    const result = fixtureIngester().ingestText(jsonl([
      { type: 'user', entrypoint, message: { content: 'hello' } },
    ]), { sessionId: 'labels', filePath: '/tmp/labels.jsonl' });
    expect(result.trace.client).toMatchObject({ app, initiator, provider: 'anthropic' });
  });

  it('prioritizes subagent provenance and honors user message metadata', () => {
    const records = [
      { type: 'user', entrypoint: 'cli', promptSource: 'sdk', message: { content: 'from sdk' } },
      { type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'meta' }] } },
      { type: 'user', isSidechain: true, message: { content: 'sidechain' } },
      { type: 'user', promptSource: 'typed', message: { content: 'typed' } },
      { type: 'user', promptSource: 'suggestion_accepted', message: { content: 'accepted' } },
    ];
    const ingester = fixtureIngester();
    const source = { sessionId: 'labels', filePath: '/tmp/labels.jsonl' };
    const top = ingester.ingestText(jsonl(records), source);
    expect(top.trace.events.filter((event) => event.kind === 'user_message').map((event) => event.origin))
      .toEqual(['human', 'injected', 'injected', 'human', 'human']);
    expect(ingester.ingestText(jsonl(records), { ...source, parentSessionId: 'parent' }).trace.client?.initiator).toBe('subagent');
    expect(ingester.ingestText(jsonl(records.map((record) => ({ ...record, isSidechain: true }))), source).trace.client?.initiator).toBe('subagent');
    const script = ingester.ingestText(jsonl([
      { type: 'user', entrypoint: 'sdk-ts', promptSource: 'sdk', message: { content: 'script prompt' } },
    ]), source);
    expect(script.trace.client?.initiator).toBe('script');
    expect(script.trace.events.find((event) => event.kind === 'user_message')).toMatchObject({ origin: 'human' });
  });

  it('keeps desktop SDK prompts as human', () => {
    const trace = fixtureIngester().ingestText(jsonl([
      { type: 'user', entrypoint: 'claude-desktop', promptSource: 'sdk', message: { content: 'Please fix this' } },
    ]), { sessionId: 'desktop', filePath: 'desktop.jsonl' }).trace;
    expect(trace.client?.initiator).toBe('human');
    expect(trace.events.find((event) => event.kind === 'user_message')).toMatchObject({ origin: 'human' });
  });

  it.each([
    { texts: ['<scheduled-task name="check">run</scheduled-task>'], expected: 'script' },
    { texts: ['<scheduled-task name="check">run</scheduled-task>', '<system-reminder>hook</system-reminder>'], expected: 'script' },
    { texts: ['<scheduled-task name="check">run</scheduled-task>', 'Please check this too'], expected: 'human' },
    { texts: [], expected: 'script' },
  ])('classifies interactive sessions from human messages', ({ texts, expected }) => {
    const records = [
      { type: 'system', entrypoint: 'cli' },
      ...texts.map((text) => ({ type: 'user', message: { content: text } })),
    ];
    const trace = fixtureIngester().ingestText(jsonl(records), { sessionId: 'schedule', filePath: 'schedule.jsonl' }).trace;
    expect(trace.client?.initiator).toBe(expected);
  });

  it.each([
    '[Request interrupted by user]',
    '[Request interrupted by user for tool use]',
  ])('emits user interrupts for %s', (text) => {
    const trace = fixtureIngester().ingestText(jsonl([
      { type: 'user', entrypoint: 'cli', message: { content: [{ type: 'text', text }] } },
    ]), { sessionId: 'interrupt', filePath: 'interrupt.jsonl' }).trace;
    expect(trace.events.find((event) => event.kind === 'user_message')).toMatchObject({ origin: 'injected' });
    expect(trace.events.find((event) => event.kind === 'interrupt')).toMatchObject({ initiator: 'user' });
    expect(trace.outcome).toBe('interrupted');
  });

  it('uses the dominant assistant model and last meaningful branch', () => {
    const result = fixtureIngester().ingestText(jsonl([
      { type: 'assistant', gitBranch: 'main', message: { model: 'gpt-a' } },
      { type: 'assistant', gitBranch: 'topic', message: { model: 'claude-b' } },
      { type: 'assistant', gitBranch: 'HEAD', message: { model: 'claude-b' } },
      { type: 'assistant', gitBranch: '', message: { model: 'gpt-a' } },
      { type: 'assistant', message: { model: '<synthetic>' } },
    ]), { sessionId: 'models', filePath: '/tmp/models.jsonl' });
    expect(result.trace.client).toMatchObject({ model: 'gpt-a', provider: 'openai' });
    expect(result.trace.workspace.gitBranch).toBe('topic');
  });

  it('resolves cwd changes within one repo and rejects different repos', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'aladeen-identity-'));
    try {
      const one = path.join(root, 'one');
      const nested = path.join(one, 'nested');
      const two = path.join(root, 'two');
      await Promise.all([mkdir(path.join(one, '.git'), { recursive: true }), mkdir(nested, { recursive: true }), mkdir(path.join(two, '.git'), { recursive: true })]);
      await Promise.all([
        writeFile(path.join(one, '.git', 'config'), '[remote "origin"]\n url = https://example.test/team/one.git\n'),
        writeFile(path.join(two, '.git', 'config'), '[remote "origin"]\n url = https://example.test/team/two.git\n'),
      ]);
      const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: root }), new ProjectResolver({ homeDir: root }));
      const source = { sessionId: 'scope', filePath: path.join(root, 'scope.jsonl') };
      const record = (cwd: string) => ({ type: 'user', cwd, message: { content: 'go' } });
      const same = ingester.ingestText(jsonl([record(one), record(nested)]), source);
      expect(same.trace.workspace).toMatchObject({
        cwdScrubbed: `~${path.sep}one`, projectIdSource: 'git-remote', projectLabel: 'one',
      });
      expect(same.trace.workspace.projectId).toMatch(/^project:[a-f0-9]{64}$/);
      expect(same.trace.ingesterExtras?.workspaceCwdSource).toBe('transcript');
      const different = ingester.ingestText(jsonl([record(one), record(two)]), source);
      expect(different.trace.workspace.projectId).toBeUndefined();
      expect(different.trace.ingesterExtras?.workspaceCwdSource).toBeUndefined();
      expect(different.warnings).toContain('Conflicting or invalid transcript cwd metadata; project identity is unknown.');

      const files = (firstCount: number) => Array.from({ length: 5 }, (_, i) => [
        { type: 'assistant', message: { content: [{ type: 'tool_use', id: `call-${i}`, name: 'Edit',
          input: { file_path: path.join(i < firstCount ? one : two, `file-${i}.ts`) } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `call-${i}`, content: 'ok' }] } },
      ]).flat();
      const fallback = ingester.ingestText(jsonl([record(one), record(two), ...files(4)]), source);
      expect(fallback.trace.workspace).toMatchObject({
        projectId: same.trace.workspace.projectId, projectIdSource: 'git-remote', projectLabel: 'one',
      });
      expect(fallback.warnings).not.toContain('Conflicting or invalid transcript cwd metadata; project identity is unknown.');
      const inconclusive = ingester.ingestText(jsonl([record(one), record(two), ...files(3)]), source);
      expect(inconclusive.trace.workspace.projectId).toBeUndefined();
      expect(inconclusive.warnings).toContain('Conflicting or invalid transcript cwd metadata; project identity is unknown.');

      for (const cwd of [root, path.parse(root).root]) {
        const fromFiles = ingester.ingestText(jsonl([record(cwd), ...files(4)]), source);
        expect(fromFiles.trace.workspace).toMatchObject({
          projectId: same.trace.workspace.projectId, projectIdSource: 'git-remote', projectLabel: 'one',
        });
        expect(fromFiles.warnings).toEqual([]);
        const withProject = ingester.ingestText(jsonl([record(cwd), record(one)]), source);
        expect(withProject.trace.workspace.projectId).toBe(same.trace.workspace.projectId);
        expect(withProject.warnings).toEqual([]);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('streams files and preserves source line numbers after an oversized line', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'aladeen-jsonl-'));
    try {
      const filePath = path.join(root, 'session.jsonl');
      await writeFile(filePath, '{"type":"user","message":{"content":"one"}}\n' + 'x'.repeat(4_000_001) + '\n' + '{"type":"user","message":{"content":"two"}}\n');
      const lines = await readJsonlFile(filePath);
      expect(lines.map((line) => line.lineNumber)).toEqual([1, 3]);
      expect((await readJsonlFile(filePath, { maxLineChars: 10 })).length).toBe(0);
      const result = await fixtureIngester().ingestFile({ sessionId: 'stream', filePath });
      expect(result.trace.events.filter((event) => event.kind === 'user_message').map((event) => event.source.line)).toEqual([1, 3]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('uses consistent actual top-level cwd metadata, including Windows variants', () => {
    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(jsonl([
      { type: 'user', cwd: 'N:\\Fixture-Repo\\', message: { role: 'user', content: 'go' } },
      { type: 'assistant', cwd: 'n:/fixture-repo', message: { role: 'assistant', content: 'done' } },
    ]), { sessionId: 'scope', filePath: '/tmp/projects/lossy-encoded/scope.jsonl' });
    expect(result.trace.ingesterExtras?.workspaceCwdSource).toBe('transcript');
    expect(projectIdForTrace(result.trace)).toBe(projectIdForPath('N:/Fixture-Repo'));
  });

  it('scrubs actual transcript cwd and keeps subagent project identity independent of storage directories', () => {
    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(jsonl([
      { type: 'user', cwd: '/home/test/repo', message: { role: 'user', content: 'go' } },
    ]), { sessionId: 'subagent', parentSessionId: 'parent', filePath: '/tmp/projects/-home-test-repo/parent/subagents/worker.jsonl' });
    expect(result.trace.workspace.cwdScrubbed).toBe('~/repo');
    expect(projectIdForTrace(result.trace)).toBe(projectIdForPath('/home/test/repo'));
  });

  it('leaves encoded-only metadata unknown and ignores cwd embedded in prompt content', () => {
    const result = new ClaudeCodeIngester().ingestText(jsonl([
      { type: 'user', message: { role: 'user', content: '<cwd>N:/claimed-project</cwd>' } },
    ]), { sessionId: 'scope', filePath: '/tmp/projects/-home-test-hyphenated-project/scope.jsonl' });
    expect(result.trace.ingesterExtras?.workspaceCwdSource).toBeUndefined();
    expect(projectIdForTrace(result.trace)).toBeUndefined();
  });

  it.each([
    ['N:/fixture-one', 'N:/fixture-two'],
    ['N:/fixture-one', 'relative-project'],
  ])('does not assign scope when transcript cwd changes or becomes invalid', (first, second) => {
    const result = new ClaudeCodeIngester().ingestText(jsonl([
      { type: 'user', cwd: first, message: { role: 'user', content: 'go' } },
      { type: 'assistant', cwd: second, message: { role: 'assistant', content: 'done' } },
    ]), { sessionId: 'scope', filePath: '/tmp/projects/encoded/scope.jsonl' });
    expect(result.trace.ingesterExtras?.workspaceCwdSource).toBeUndefined();
    expect(projectIdForTrace(result.trace)).toBeUndefined();
    expect(result.warnings).toContain('Conflicting or invalid transcript cwd metadata; project identity is unknown.');
  });

  it('maps user/assistant/tool_use/tool_result to normalized events', () => {
    const text = jsonl([
      { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-05-19T10:00:00.000Z', content: 'fix the bug' },
      { type: 'user', timestamp: '2026-05-19T10:00:01.000Z', message: { role: 'user', content: 'fix the bug' } },
      { type: 'assistant', timestamp: '2026-05-19T10:00:02.000Z', message: {
          role: 'assistant',
          model: 'claude-opus-4-7',
          content: [
            { type: 'text', text: 'I will read src/foo.ts.' },
            { type: 'tool_use', id: 'tool-1', name: 'Read', input: { file_path: '/home/test/src/foo.ts' } },
          ],
          usage: { input_tokens: 100, output_tokens: 20 },
      }},
      { type: 'user', timestamp: '2026-05-19T10:00:03.000Z', message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'tool-1', content: 'export const foo = 1;' },
          ],
      }},
      { type: 'assistant', timestamp: '2026-05-19T10:00:04.000Z', message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'tool-2', name: 'Edit', input: { file_path: '/home/test/src/foo.ts', old_string: 'foo = 1', new_string: 'foo = 2' } },
          ],
      }},
      { type: 'user', timestamp: '2026-05-19T10:00:05.000Z', message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'tool-2', content: 'file edited' },
          ],
      }},
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-1',
      filePath: '/tmp/projects/-home-test-projects/sess-1.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    const kinds = result.trace.events.map((e) => e.kind);
    expect(kinds).toEqual([
      'session_start',
      'user_message',
      'agent_message',
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'file_change',
      'session_end',
    ]);

    // Path is scrubbed.
    const fileChange = result.trace.events.find((e) => e.kind === 'file_change');
    expect(fileChange).toBeDefined();
    if (fileChange?.kind === 'file_change') {
      expect(fileChange.path).toBe('~/src/foo.ts');
      expect(fileChange.action).toBe('edit');
      expect(fileChange.contentSha256).toMatch(/^[a-f0-9]{64}$/);
    }

    // Cost aggregated from assistant.usage.
    expect(result.trace.cost?.inputTokens).toBe(100);
    expect(result.trace.cost?.outputTokens).toBe(20);

    // queue-operation tracked, not emitted as event.
    expect(result.skippedTypes['queue-operation']).toBe(1);

    // Old file (mtime > 5 min ago) and no errors → completed.
    expect(result.trace.outcome).toBe('completed');
  });

  it('tags user_message.origin: human prompts vs injected context vs protocol', () => {
    const text = jsonl([
      { type: 'user', timestamp: '2026-05-19T10:00:00.000Z', message: { role: 'user', content: 'fix the bug in src/foo.ts' } },
      // Injected env block arrives as role=user string content.
      { type: 'user', timestamp: '2026-05-19T10:00:01.000Z', message: { role: 'user', content: '<environment_context><cwd>/home/test</cwd></environment_context>' } },
      // Injected context can also be a text block inside a content array.
      { type: 'user', timestamp: '2026-05-19T10:00:02.000Z', message: { role: 'user', content: [
        { type: 'text', text: '# AGENTS.md instructions for /home/test' },
      ] } },
      // Multi-agent teammate traffic is protocol, not a human ask.
      { type: 'user', timestamp: '2026-05-19T10:00:03.000Z', message: { role: 'user', content: '<teammate-message teammate_id="lead">status?</teammate-message>' } },
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-origin',
      filePath: '/tmp/x/sess-origin.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    const origins = result.trace.events
      .filter((e) => e.kind === 'user_message')
      .map((e) => (e.kind === 'user_message' ? e.origin : undefined));
    expect(origins).toEqual(['human', 'injected', 'injected', 'protocol']);
  });

  it('marks tool_result as not ok and classifies the error', () => {
    const text = jsonl([
      { type: 'assistant', timestamp: '2026-05-19T10:00:02.000Z', message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'badcmd' } },
          ],
      }},
      { type: 'user', timestamp: '2026-05-19T10:00:03.000Z', message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'tool-1', content: 'bash: badcmd: command not found', is_error: true },
          ],
      }},
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-2',
      filePath: '/tmp/projects/-home-test/sess-2.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    const toolResult = result.trace.events.find((e) => e.kind === 'tool_result');
    expect(toolResult).toBeDefined();
    if (toolResult?.kind === 'tool_result') {
      expect(toolResult.ok).toBe(false);
      expect(toolResult.errorClass).toBe('binary_not_found');
    }
  });

  it('detects user-initiated interrupts from queue-operation content', () => {
    const text = jsonl([
      { type: 'user', timestamp: '2026-05-19T10:00:00.000Z', message: { role: 'user', content: 'go' } },
      { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-05-19T10:00:05.000Z', content: '/interrupt' },
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-3',
      filePath: '/tmp/x/sess-3.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    expect(result.trace.events.some((e) => e.kind === 'interrupt')).toBe(true);
    expect(result.trace.outcome).toBe('interrupted');
  });

  it('tolerates corrupt JSONL lines without aborting the whole ingest', () => {
    const text = '{not json\n' + JSON.stringify({
      type: 'user',
      timestamp: '2026-05-19T10:00:00.000Z',
      message: { role: 'user', content: 'ok' },
    }) + '\n';

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-4',
      filePath: '/tmp/x/sess-4.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    expect(result.trace.events.some((e) => e.kind === 'user_message')).toBe(true);
  });

  it('classifies a fatal API-error turn as errored and emits a fatal error event', () => {
    const text = jsonl([
      { type: 'user', timestamp: '2026-05-19T10:00:00.000Z', message: { role: 'user', content: 'do it' } },
      { type: 'assistant', timestamp: '2026-05-19T10:00:01.000Z', isApiErrorMessage: true, message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'API Error: 429 Too Many Requests' }],
      }},
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-5',
      filePath: '/tmp/x/sess-5.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    // Rule 3: an explicit fatal-error turn classifies as errored (not 'completed').
    expect(result.trace.outcome).toBe('errored');
    const err = result.trace.events.find((e) => e.kind === 'error');
    expect(err).toBeDefined();
    if (err?.kind === 'error') {
      expect(err.fatal).toBe(true);
      expect(err.errorClass).toBe('rate_limit');
      expect(err.message).toContain('429');
    }
    // The API-error turn is consumed as an error event, not re-surfaced as an agent_message.
    expect(result.trace.events.some((e) => e.kind === 'agent_message')).toBe(false);
  });

  it('classifies a fatal system-level error (level:error) as errored', () => {
    const text = jsonl([
      { type: 'user', timestamp: '2026-05-19T10:00:00.000Z', message: { role: 'user', content: 'go' } },
      { type: 'system', level: 'error', timestamp: '2026-05-19T10:00:02.000Z', content: 'ENOSPC: no space left on device' },
    ]);

    const ingester = new ClaudeCodeIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, {
      sessionId: 'sess-6',
      filePath: '/tmp/x/sess-6.jsonl',
    }, { mtime: new Date('2026-01-01T00:00:00.000Z') });

    expect(result.trace.outcome).toBe('errored');
    expect(result.trace.events.some((e) => e.kind === 'error' && e.fatal)).toBe(true);
  });
});
