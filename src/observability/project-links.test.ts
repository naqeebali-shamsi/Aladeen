import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeFacts, PROJECT_A, PROJECT_B, T0 } from '../intel/__fixtures__/facts.js';
import { applyProjectLinks, ProjectLinkStore, suggestProjects } from './project-links.js';
import { IngestStorage } from './storage.js';
import { createSources } from './sources.js';

describe('ProjectLinkStore', () => {
  it('round trips links without discarding existing links', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'links-test-'));
    try {
      const store = new ProjectLinkStore(dir);
      const first = { projectId: PROJECT_A, label: 'Orchard', source: 'user-confirmed' as const };
      const second = { projectId: PROJECT_B, label: 'Harbor', source: 'cwd' as const };
      await store.confirm('chatgpt:one', first);
      await store.confirm('chatgpt:two', second);
      expect(await store.get('chatgpt:one')).toEqual(first);
      expect(await store.get('missing')).toBeNull();
      expect(await store.list()).toEqual({ 'chatgpt:one': first, 'chatgpt:two': second });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('reapplies a confirmed link after a conversation is reimported', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'links-reimport-'));
    try {
      const file = join(dir, 'conversations.json');
      await writeFile(file, JSON.stringify([{ id: 'conversation', mapping: {} }]));
      const target = (await createSources(dir, { homeDir: dir }).chatgpt.list(file))[0];
      const result = await target.ingest();
      if (!result) throw new Error('Expected conversation');
      const storage = new IngestStorage(dir);
      const links = new ProjectLinkStore(dir);
      await links.confirm(result.trace.sessionId, { projectId: PROJECT_A, label: 'Orchard', source: 'user-confirmed' });
      await storage.writeTrace(result.trace);
      await applyProjectLinks(storage, links);
      await storage.writeTrace(result.trace);
      await applyProjectLinks(storage, links);
      expect((await storage.loadStoredFacts(result.trace.sessionId))?.projectId).toBe(PROJECT_A);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('refuses to overwrite a corrupt file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'links-test-'));
    try {
      await mkdir(join(dir, '.aladeen'));
      const path = join(dir, '.aladeen', 'project-links.json');
      await writeFile(path, '{broken');
      const store = new ProjectLinkStore(dir);
      await expect(store.confirm('session', { projectId: PROJECT_A, label: 'Orchard', source: 'cwd' })).rejects.toThrow(/corrupt/i);
      expect(await readFile(path, 'utf8')).toBe('{broken');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
describe('suggestProjects', () => {
  it('does not suggest a project from time alone', () => {
    const chat = makeFacts({ ask: 'Investigate billing', startedMs: T0 });
    const project = makeFacts({ ask: 'Improve rendering', projectLabel: 'Orchard', startedMs: T0 });
    expect(suggestProjects(chat, [project])).toEqual([]);
  });
  it('ranks word overlap and whole-label matches with signal-only reasons', () => {
    const chat = makeFacts({ ask: 'Repair Orchard invoice validation', startedMs: null });
    const named = makeFacts({ projectId: PROJECT_A, projectLabel: 'Orchard', ask: 'Unrelated request' });
    const overlap = makeFacts({ projectId: PROJECT_B, projectLabel: 'Harbor', ask: 'Repair invoice validation' });
    const suggestions = suggestProjects(chat, [overlap, named]);
    expect(suggestions.map(s => s.projectId)).toEqual([PROJECT_A, PROJECT_B]);
    expect(suggestions[0].reasons).toEqual(['Project label appears in the request']);
    expect(suggestions[1].reasons).toEqual(['Distinctive request words overlap with a project session']);
    expect(suggestProjects(makeFacts({ ask: 'Orchardist work', startedMs: null }), [named])).toEqual([]);
  });
});
