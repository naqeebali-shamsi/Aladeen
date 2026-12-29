import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GeminiIngester } from './gemini.js';
import { Scrubber } from '../scrubber.js';

describe('GeminiIngester', () => {
  it('reads JSON sessions, maps projects, and treats cancelled calls as failures', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'gemini-ingest-'));
    try {
      const project = path.join(root, 'work');
      const chats = path.join(root, 'tmp', 'project-key', 'chats');
      await mkdir(project, { recursive: true });
      await mkdir(chats, { recursive: true });
      await writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects: { [project.toLowerCase()]: 'project-key' } }));
      await writeFile(path.join(chats, 'session-one.json'), JSON.stringify({ sessionId: 'one', startTime: '2020-01-01T00:00:00Z', messages: [
        { id: 'u', type: 'user', content: 'Fix the bug' },
        { id: 'a', type: 'gemini', model: 'gemini-example', content: [{ text: 'Working' }], toolCalls: [{ id: 't', name: 'replace', args: { file_path: 'src/example.ts' }, status: 'cancelled' }] },
      ] }));
      const ingester = new GeminiIngester({ scrubber: new Scrubber({ homeDir: root }) });
      const source = (await ingester.listSessions(root))[0];
      const result = await ingester.ingestFile(source);
      expect(result?.trace.sessionId).toBe('gemini:one');
      expect(result?.trace.workspace.projectId).toMatch(/^project:[a-f0-9]{64}$/);
      expect(result?.trace.client).toMatchObject({ app: 'gemini-cli', provider: 'google', model: 'gemini-example', initiator: 'human' });
      expect(result?.trace.events.find(e => e.kind === 'tool_result')).toMatchObject({ callId: 't', ok: false });
      expect(result?.trace.events.some(e => e.kind === 'file_change')).toBe(false);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('keeps the latest repeated JSONL message at its first position and applies lastUpdated patches', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'gemini-ingest-'));
    try {
      const file = path.join(root, 'session-one.jsonl');
      await writeFile(file, [
        { sessionId: 'one', kind: 'subagent', lastUpdated: '2020-01-01T00:00:00Z' },
        { id: 'a', type: 'gemini', content: 'old' },
        { id: 'u', type: 'user', content: 'Hello' },
        { id: 'a', type: 'gemini', content: 'new' },
        { $set: { lastUpdated: '2020-02-01T00:00:00Z' } },
      ].map(x => JSON.stringify(x)).join('\n'));
      const result = await new GeminiIngester({ scrubber: new Scrubber({ homeDir: root }) }).ingestFile({ filePath: file, root });
      expect(result?.trace.events.filter(e => e.kind === 'agent_message' || e.kind === 'user_message').map(e => e.text)).toEqual(['new', 'Hello']);
      expect(result?.trace.endedAt).toBe('2020-02-01T00:00:00.000Z');
      expect(result?.trace.client?.initiator).toBe('subagent');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('ignores empty shells and sessions with only injected user context', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'gemini-ingest-'));
    try {
      const file = path.join(root, 'session-empty.json');
      const ingester = new GeminiIngester({ scrubber: new Scrubber({ homeDir: root }) });
      await writeFile(file, JSON.stringify({ sessionId: 'empty', messages: [] }));
      expect(await ingester.ingestFile({ filePath: file, root })).toBeNull();
      await writeFile(file, JSON.stringify({ sessionId: 'empty', messages: [{ type: 'user', content: '<session_context>context</session_context>' }] }));
      expect(await ingester.ingestFile({ filePath: file, root })).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
