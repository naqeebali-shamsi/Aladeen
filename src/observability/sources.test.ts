import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSources, SOURCE_NAMES } from './sources.js';

describe('source registry', () => {
  it('honors injected home and configuration paths', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'sources-'));
    try {
      const sources = createSources(home, { homeDir: home, env: { CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CODEX_HOME: path.join(home, 'codex') } });
      expect(Object.keys(sources)).toEqual([...SOURCE_NAMES]);
      expect(sources['claude-code'].defaultPath).toBe(path.join(home, 'claude', 'projects'));
      expect(sources.codex.defaultPath).toBe(path.join(home, 'codex', 'sessions'));
      expect(sources.chatgpt.defaultPath).toBeUndefined();
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it('checks Codex metadata before including subagents', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'sources-'));
    try {
      const file = path.join(home, 'rollout-child.jsonl');
      await writeFile(file, JSON.stringify({ type: 'session_meta', payload: {
        id: 'child', source: { subagent: { thread_spawn: { parent_thread_id: 'parent' } } },
      } }));
      const source = createSources(home, { homeDir: home, env: {} }).codex;
      const excluded = await source.list(home);
      expect(await excluded[0].ingest()).toBeNull();
      const included = await source.list(home, { includeSubagents: true });
      expect((await included[0].ingest())?.trace.client?.initiator).toBe('subagent');
    } finally { await rm(home, { recursive: true, force: true }); }
  });
  
  it('excludes Claude and Cursor subagents unless requested', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'sources-'));
    try {
      const project = path.join(home, 'projects', 'example');
      await mkdir(path.join(project, 'parent', 'subagents'), { recursive: true });
      await writeFile(path.join(project, 'parent.jsonl'), '');
      await writeFile(path.join(project, 'parent', 'subagents', 'child.jsonl'), '');
      const cursor = path.join(home, 'cursor');
      const transcript = path.join(cursor, 'projects', 'example', 'agent-transcripts', 'parent');
      await mkdir(path.join(transcript, 'subagents'), { recursive: true });
      await writeFile(path.join(transcript, 'parent.jsonl'), '');
      await writeFile(path.join(transcript, 'subagents', 'child.jsonl'), '');
      const sources = createSources(home, { homeDir: home, env: {} });
      expect(await sources['claude-code'].list(path.dirname(project), { allProjects: true })).toHaveLength(1);
      expect(await sources['claude-code'].list(path.dirname(project), { allProjects: true, includeSubagents: true })).toHaveLength(2);
      expect(await sources.cursor.list(cursor)).toHaveLength(1);
      expect(await sources.cursor.list(cursor, { includeSubagents: true })).toHaveLength(2);
    } finally { await rm(home, { recursive: true, force: true }); }
  });
});
