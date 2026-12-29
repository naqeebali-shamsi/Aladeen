import { describe, expect, it } from 'vitest';
import { CodexIngester } from './codex.js';
import { Scrubber } from '../scrubber.js';
import { ProjectResolver } from '../project-identity.js';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

function jsonl(lines: object[]): string {
  return lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
}

describe('CodexIngester.ingestText', () => {
  it.each([
    [{ originator: 'Codex Desktop' }, 'codex-desktop', 'human'],
    [{ originator: 'codex_exec' }, 'codex-exec', 'script'],
    [{ source: 'exec' }, 'codex-exec', 'script'],
    [{ originator: 'codex_cli_rs' }, 'codex-cli', 'human'],
    [{ source: 'cli' }, 'codex-cli', 'human'],
    [{ originator: 'codex_vscode' }, 'codex-ide', 'human'],
  ])('labels client from metadata %o', (payload, app, initiator) => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'session_meta', payload },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Please fix this' }] } },
    ]), 'rollout.jsonl').trace;
    expect(trace.client).toMatchObject({ app, initiator });
  });

  it.each([
    { texts: ['<scheduled-task name="check">run</scheduled-task>'], expected: 'script' },
    { texts: ['<scheduled-task name="check">run</scheduled-task>', '<system-reminder>hook</system-reminder>'], expected: 'script' },
    { texts: ['<scheduled-task name="check">run</scheduled-task>', 'Please check this too'], expected: 'human' },
    { texts: [], expected: 'script' },
  ])('classifies interactive sessions from human messages', ({ texts, expected }) => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'session_meta', payload: { source: 'cli' } },
      ...texts.map((text) => ({
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
      })),
    ]), 'rollout.jsonl').trace;
    expect(trace.client?.initiator).toBe(expected);
  });

  it('keeps the first metadata for a subagent and uses turn-context models', () => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'session_meta', payload: {
        id: 'child', originator: 'codex_cli_rs', model_provider: 'custom',
        source: { subagent: { thread_spawn: { parent_thread_id: 'parent', depth: 1 } } },
        git: { branch: 'feature' },
      } },
      { type: 'session_meta', payload: { id: 'parent', originator: 'Codex Desktop' } },
      { type: 'turn_context', payload: { model: 'gpt-one' } },
      { type: 'turn_context', payload: { model: 'gpt-two' } },
      { type: 'turn_context', payload: { model: 'gpt-two' } },
    ]), 'rollout.jsonl').trace;
    expect(trace.sessionId).toBe('codex:child');
    expect(trace.parentSessionId).toBe('codex:parent');
    expect(trace.client).toEqual({ app: 'codex-cli', initiator: 'subagent', provider: 'custom', model: 'gpt-two' });
    expect(trace.workspace.gitBranch).toBe('feature');
  });

  it('marks missing metadata unknown and infers provider from the model', () => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'turn_context', payload: { model: 'gpt-example' } },
    ]), 'rollout.jsonl').trace;
    expect(trace.client).toEqual({ app: 'codex', initiator: 'unknown', provider: 'openai', model: 'gpt-example' });
  });

  it('resolves a remote for a nonexistent cwd and reads the file through the streaming path', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'codex-ingest-'));
    try {
      const file = path.join(dir, 'rollout.jsonl');
      await writeFile(file, jsonl([{ type: 'session_meta', payload: {
        id: 'remote', cwd: path.join(dir, 'absent'), git: { repository_url: 'https://example.com/acme/widgets.git' },
      } }]));
      const trace = (await new CodexIngester(new Scrubber({ homeDir: dir }), new ProjectResolver({ homeDir: dir })).ingestFile(file)).trace;
      expect(trace.workspace.projectId).toMatch(/^project:[a-f0-9]{64}$/);
      expect(trace.workspace.projectIdSource).toBe('git-remote');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('finds the changed repository when cwd is home or a filesystem root', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'codex-ingest-'));
    try {
      const repo = path.join(dir, 'repo');
      await mkdir(path.join(repo, '.git'), { recursive: true });
      await writeFile(path.join(repo, '.git', 'config'), '[remote "origin"]\nurl = https://example.test/team/repo.git\n');
      const resolver = new ProjectResolver({ homeDir: dir });
      const ingester = new CodexIngester(new Scrubber({ homeDir: dir }), resolver);
      const patch = `*** Begin Patch\n${[0, 1, 2].map((i) => `*** Update File: ${path.join(repo, `file-${i}.ts`)}`).join('\n')}\n*** End Patch`;
      for (const cwd of [dir, path.parse(dir).root]) {
        const { trace } = ingester.ingestText(jsonl([
          { type: 'session_meta', payload: { cwd } },
          { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'patch', input: patch } },
          { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'patch', output: 'Success' } },
        ]), 'rollout.jsonl');
        expect(trace.workspace).toMatchObject({
          projectId: resolver.resolve(repo)?.projectId, projectIdSource: 'git-remote', projectLabel: 'repo',
        });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('emits scrubbed patch changes only after successful output', () => {
    const patch = '*** Begin Patch\n*** Update File: /home/test/repo/a.ts\n*** Add File: b.ts\n*** Delete File: c.ts\n*** End Patch';
    const trace = new CodexIngester(new Scrubber({ homeDir: '/home/test' })).ingestText(jsonl([
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'ok', input: patch } },
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'ok', output: 'Success. Updated files' } },
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'failed', arguments: patch } },
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'failed', output: 'Exit code: 1\nFailed to apply patch' } },
      { type: 'response_item', payload: { type: 'function_call', name: 'shell_command', call_id: 'shell', arguments: JSON.stringify({ command: 'touch ignored.ts' }) } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'shell', output: 'Exit code: 0' } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.filter((event) => event.kind === 'file_change').map((event) => {
      if (event.kind !== 'file_change') throw new Error('Unexpected event');
      return [event.action, event.path];
    })).toEqual([['edit', '~/repo/a.ts'], ['create', 'b.ts'], ['delete', 'c.ts']]);
  });
  it('maps message / function_call / function_call_output into the standard event stream', () => {
    const text = jsonl([
      { timestamp: '2026-02-19T10:00:00.000Z', type: 'session_meta', payload: {
          id: '019c7604', timestamp: '2026-02-19T10:00:00.000Z',
          cwd: '/home/test/repo', model_provider: 'openai', cli_version: '0.104.0',
      }},
      { timestamp: '2026-02-19T10:00:01.000Z', type: 'response_item', payload: {
          type: 'message', role: 'developer', content: [{ type: 'text', text: 'system instructions...' }],
      }},
      { timestamp: '2026-02-19T10:00:02.000Z', type: 'response_item', payload: {
          type: 'message', role: 'user', content: 'list the repo',
      }},
      { timestamp: '2026-02-19T10:00:03.000Z', type: 'response_item', payload: {
          type: 'function_call', name: 'shell_command', call_id: 'call_1',
          arguments: JSON.stringify({ command: 'ls', workdir: '/home/test/repo' }),
      }},
      { timestamp: '2026-02-19T10:00:04.000Z', type: 'response_item', payload: {
          type: 'function_call_output', call_id: 'call_1',
          output: 'Exit code: 0\nWall time: 0.2 seconds\nOutput:\nfoo.ts\nbar.ts',
      }},
      { timestamp: '2026-02-19T10:00:05.000Z', type: 'response_item', payload: {
          type: 'function_call', name: 'shell_command', call_id: 'call_2',
          arguments: JSON.stringify({ command: 'badcmd', workdir: '/home/test/repo' }),
      }},
      { timestamp: '2026-02-19T10:00:06.000Z', type: 'response_item', payload: {
          type: 'function_call_output', call_id: 'call_2',
          output: "Exit code: 127\nOutput:\n'badcmd' is not recognized as an internal or external command",
      }},
      { timestamp: '2026-02-19T10:00:07.000Z', type: 'event_msg', payload: { type: 'task_complete' } },
    ]);

    const ingester = new CodexIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, '/tmp/rollout.jsonl', {
      mtime: new Date('2026-01-01T00:00:00.000Z'),
    });

    const kinds = result.trace.events.map((e) => e.kind);
    expect(kinds).toEqual([
      'session_start',
      'user_message',
      'tool_call', 'tool_result',
      'tool_call', 'tool_result',
      'session_end',
    ]);

    expect(result.trace.agentCli).toEqual({ name: 'codex', version: '0.104.0' });
    expect(result.trace.workspace.cwdScrubbed).toBe('~/repo');

    const failResult = result.trace.events.find((e) => e.kind === 'tool_result' && !e.ok);
    if (failResult?.kind === 'tool_result') {
      expect(failResult.errorClass).toBe('binary_not_found');
    }

    // Developer/system messages don't pollute the event stream.
    expect(result.skippedTypes['message:developer']).toBe(1);
  });

  it('tags user_message.origin: human prompt vs injected context vs protocol', () => {
    const text = jsonl([
      { timestamp: '2026-02-19T10:00:01.000Z', type: 'response_item', payload: {
          type: 'message', role: 'user', content: 'list the repo and explain src/cli.tsx',
      }},
      // Codex funnels env/context/abort notices through role=user too.
      { timestamp: '2026-02-19T10:00:02.000Z', type: 'response_item', payload: {
          type: 'message', role: 'user', content: [{ type: 'text', text: '<environment_context><cwd>/home/test/repo</cwd></environment_context>' }],
      }},
      { timestamp: '2026-02-19T10:00:03.000Z', type: 'response_item', payload: {
          type: 'message', role: 'user', content: '<turn_aborted>The user interrupted the previous response</turn_aborted>',
      }},
      { timestamp: '2026-02-19T10:00:04.000Z', type: 'response_item', payload: {
          type: 'message', role: 'user', content: '<subagent_notification>child done</subagent_notification>',
      }},
    ]);
    const ingester = new CodexIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, '/tmp/rollout.jsonl', { mtime: new Date('2026-01-01T00:00:00.000Z') });

    const origins = result.trace.events
      .filter((e) => e.kind === 'user_message')
      .map((e) => (e.kind === 'user_message' ? e.origin : undefined));
    expect(origins).toEqual(['human', 'injected', 'injected', 'protocol']);
  });

  it('treats absent "Exit code:" prefix as ok=true (custom tool output convention)', () => {
    const text = jsonl([
      { timestamp: '2026-02-19T10:00:01.000Z', type: 'response_item', payload: {
          type: 'function_call', name: 'web_search', call_id: 'call_w',
          arguments: JSON.stringify({ query: 'codex docs' }),
      }},
      { timestamp: '2026-02-19T10:00:02.000Z', type: 'response_item', payload: {
          type: 'function_call_output', call_id: 'call_w',
          output: 'Search results: [...]',
      }},
    ]);
    const ingester = new CodexIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, '/tmp/x.jsonl', { mtime: new Date('2026-01-01T00:00:00.000Z') });
    const tr = result.trace.events.find((e) => e.kind === 'tool_result');
    if (tr?.kind === 'tool_result') expect(tr.ok).toBe(true);
  });

  it.each([
    ['string', 'Exit code: 2\nOutput:\nbad'],
    ['blocks', [{ type: 'input_text', text: 'Exit code: 2\nOutput:\n' }, { type: 'output_text', text: 'bad' }]],
    ['output object', { output: 'Exit code: 2\nOutput:\nbad' }],
    ['content object', { content: [{ type: 'output_text', text: 'Exit code: 2\nOutput:\nbad' }] }],
  ])('reads failure text from %s', (_label, output) => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'x', output } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.find((event) => event.kind === 'tool_result')).toMatchObject({
      ok: false, output: expect.stringContaining('bad'),
    });
  });

  it.each([
    ['Script failed\nWall time 0.1 seconds', false],
    ['Script running with cell ID 1\nWall time 0.1 seconds', true],
    ['Chunk ID: abc\nWall time: 0.1 seconds\nProcess exited with code 2\nOutput:\nerror', false],
    ['Exit code: 0\nOutput:\nExit code: 1', true],
    ['Script completed\nWall time 0.1 seconds\nordinary output\nExit code: 1', true],
    [`Exit code: 0\nOutput:\n${'line\n'.repeat(12)}exit code 1`, true],
    [JSON.stringify({ metadata: { exit_code: 3 }, output: 'error' }), false],
  ])('classifies harness output %s', (output, ok) => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'x', output } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.find((event) => event.kind === 'tool_result')).toMatchObject({ ok });
  });

  it('uses nested command metadata after a completed script', () => {
    const output = [
      { type: 'input_text', text: 'Script completed\nWall time 0.1 seconds' },
      { type: 'input_text', text: JSON.stringify({ exit_code: 2, output: 'failure' }) },
    ];
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'x', output } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.find((event) => event.kind === 'tool_result')).toMatchObject({ ok: false });
  });

  it.each([
    ['rg missing .', '', true],
    ['grep missing file', '', true],
    ['findstr missing file', '', true],
    ['rg missing .', 'error', false],
    ['other command', '', false],
  ])('handles exit 1 for %s with output %s', (command, output, ok) => {
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'response_item', payload: { type: 'function_call', name: 'shell_command', call_id: 'x', arguments: JSON.stringify({ command }) } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'x', output: `Exit code: 1\nOutput:\n${output}` } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.find((event) => event.kind === 'tool_result')).toMatchObject({ ok });
  });

  it('records escaped patches inside successful exec input only', () => {
    const input = 'const patch = "*** Begin Patch\\\\n*** Update File: a.ts\\\\n*** Add File: b.ts\\\\n*** Delete File: c.ts\\\\n*** End Patch";';
    const trace = new CodexIngester().ingestText(jsonl([
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'ok', input } },
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'ok', output: 'Script completed' } },
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'bad', input } },
      { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'bad', output: 'Script failed' } },
    ]), 'rollout.jsonl').trace;
    expect(trace.events.find((event) => event.kind === 'tool_call')).toMatchObject({ args: { input } });
    expect(trace.events.filter((event) => event.kind === 'file_change')).toMatchObject([
      { action: 'edit', path: 'a.ts' },
      { action: 'create', path: 'b.ts' },
      { action: 'delete', path: 'c.ts' },
    ]);
  });

  it('falls back to {raw: ...} when function_call arguments are not valid JSON', () => {
    const text = jsonl([
      { timestamp: '2026-02-19T10:00:01.000Z', type: 'response_item', payload: {
          type: 'function_call', name: 'shell_command', call_id: 'call_x',
          arguments: '{"command": "ls"',  // truncated
      }},
    ]);
    const ingester = new CodexIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, '/tmp/x.jsonl', { mtime: new Date('2026-01-01T00:00:00.000Z') });
    const call = result.trace.events.find((e) => e.kind === 'tool_call');
    if (call?.kind === 'tool_call') {
      expect(call.args).toHaveProperty('raw');
    }
  });

  it('flags a dangling function_call (no matching output) as gave_up', () => {
    const text = jsonl([
      { timestamp: '2026-02-19T10:00:01.000Z', type: 'response_item', payload: {
          type: 'function_call', name: 'shell_command', call_id: 'call_d',
          arguments: JSON.stringify({ command: 'sleep 99' }),
      }},
    ]);
    const ingester = new CodexIngester(new Scrubber({ homeDir: '/home/test' }));
    const result = ingester.ingestText(text, '/tmp/x.jsonl', { mtime: new Date('2026-01-01T00:00:00.000Z') });
    expect(result.trace.outcome).toBe('gave_up');
  });
});
