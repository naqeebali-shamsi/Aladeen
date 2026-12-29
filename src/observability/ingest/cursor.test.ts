import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CursorIngester } from './cursor.js';
import { Scrubber } from '../scrubber.js';

describe('CursorIngester', () => {
  it('extracts the query, keeps calls without invented results, and flags file timing and ambiguous projects', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cursor-ingest-'));
    try {
      const dir = path.join(root, 'projects', '-a-b', 'agent-transcripts', 'session');
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, 'session.jsonl');
      await writeFile(file, [
        { role: 'user', message: { content: [{ type: 'text', text: '<attached_files>private context</attached_files><user_query>Fix it</user_query>' }] } },
        { role: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { path: 'src/example.ts' } }] } },
      ].map(x => JSON.stringify(x)).join('\n'));
      const old = new Date('2020-01-01T00:00:00Z');
      await utimes(file, old, old);
      const existing = ['/a', '/a/b', '/a-b'];
      const ingester = new CursorIngester({ scrubber: new Scrubber({ homeDir: root }), directoryExists: async p => existing.includes(p) });
      const sources = await ingester.listSessions(root);
      const { trace } = await ingester.ingestFile(sources[0]);
      expect(trace.events.find(e => e.kind === 'user_message')).toMatchObject({ text: 'Fix it', origin: 'human' });
      expect(trace.events.find(e => e.kind === 'tool_call')).toMatchObject({ callId: 'cursor-2-0' });
      expect(trace.events.find(e => e.kind === 'file_change')).toMatchObject({ action: 'edit', path: 'src/example.ts' });
      expect(trace.events.some(e => e.kind === 'tool_result')).toBe(false);
      expect(trace.events.every(e => e.timestamp === undefined)).toBe(true);
      expect(trace.outcome).toBe('unknown');
      expect(trace.workspace.projectId).toBeUndefined();
      expect(trace.ingesterExtras?.cursor).toEqual({ timing: 'file' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('uses transcript timestamps and preserves subagent provenance', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cursor-ingest-'));
    try {
      const dir = path.join(root, 'projects', '-missing', 'agent-transcripts', 'parent', 'subagents');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'child.jsonl'), JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: '<timestamp>2020-02-01T00:00:00Z</timestamp><user_query>Work</user_query>' }] } }));
      const ingester = new CursorIngester({ directoryExists: async () => false });
      const source = (await ingester.listSessions(root))[0];
      const { trace } = await ingester.ingestFile(source);
      expect(trace.parentSessionId).toBe('cursor:parent');
      expect(trace.client?.initiator).toBe('subagent');
      expect(trace.startedAt).toBe('2020-02-01T00:00:00.000Z');
      expect(trace.ingesterExtras?.cursor).toEqual({ timing: 'transcript' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
