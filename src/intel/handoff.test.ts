import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFacts, PROJECT_A, PROJECT_B, T0 } from './__fixtures__/facts.js';
import { draftFromFacts, formatResume, HandoffStore, type HandoffInput } from './handoff.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'handoff-'));
  roots.push(root);
  const identity = { projectId: PROJECT_A, source: 'git-remote' as const, label: 'Example' };
  const input: HandoffInput = { app: 'editor', goal: 'Finish the task', decisions: [], filesChanged: [], failedAttempts: [], openQuestions: [], nextStep: 'Continue' };
  return { root, identity, input, store: new HandoffStore(root) };
}

describe('handoffs', () => {
  it('scrubs every persisted field, including file paths, and skips corrupt files', async () => {
    const { root, identity, input, store } = await fixture();
    const secret = 'sk-' + 'a'.repeat(40);
    const saved = await store.save(identity, { ...input, goal: secret, filesChanged: [`src/${secret}.ts`] }, new Date(T0));
    const dir = path.join(root, 'handoffs', createHash('sha256').update(PROJECT_A).digest('hex'));
    const [name] = await readdir(dir);
    const disk = await readFile(path.join(dir, name), 'utf8');
    expect(disk).not.toContain(secret);
    expect(saved.goal).toContain('[REDACTED:secret]');
    expect(saved.filesChanged[0]).toContain('[REDACTED:secret]');
    await writeFile(path.join(dir, 'corrupt.json'), '{');
    expect(await store.list(PROJECT_A)).toEqual([saved]);
    expect(await store.list(PROJECT_B)).toEqual([]);
  });

  it('merges older identity folders in newest-first order without duplicates', async () => {
    const { identity, input, store } = await fixture();
    const older = await store.save({ ...identity, projectId: PROJECT_B }, input, new Date(T0));
    const newer = await store.save(identity, input, new Date(T0 + 1000));
    expect(await store.list(PROJECT_A, [PROJECT_B, PROJECT_B, PROJECT_A])).toEqual([newer, older]);
  });

  it('rejects oversized text and lists with clear limits', async () => {
    const { identity, input, store } = await fixture();
    await expect(store.save(identity, { ...input, app: 'x'.repeat(101) }, new Date(T0))).rejects.toThrow('100 characters');
    await expect(store.save(identity, { ...input, goal: 'x'.repeat(2001) }, new Date(T0))).rejects.toThrow('2000 characters');
    await expect(store.save(identity, { ...input, nextStep: 'x'.repeat(2001) }, new Date(T0))).rejects.toThrow('2000 characters');
    await expect(store.save(identity, { ...input, decisions: ['x'.repeat(501)] }, new Date(T0))).rejects.toThrow('500 characters');
    await expect(store.save(identity, { ...input, openQuestions: Array(31).fill('question') }, new Date(T0))).rejects.toThrow('30 items');
  });

  it('retains the newest 50 handoffs', async () => {
    const { root, identity, input, store } = await fixture();
    const dir = path.join(root, 'handoffs', createHash('sha256').update(PROJECT_A).digest('hex'));
    await mkdir(dir, { recursive: true });
    await Promise.all(Array.from({ length: 50 }, (_, i) => {
      const createdAt = new Date(T0 + i * 1000).toISOString();
      const id = `seed-${i}`;
      const filename = `${createdAt.replace(/[^\w.-]/g, '-')}-${id}.json`;
      const handoff = { ...input, goal: `Task ${i}`, schemaVersion: '1', id, projectId: PROJECT_A, projectLabel: identity.label, createdAt };
      return writeFile(path.join(dir, filename), JSON.stringify(handoff));
    }));
    await writeFile(path.join(dir, 'unrelated.txt'), 'keep');
    await store.save(identity, { ...input, goal: 'Task 50' }, new Date(T0 + 50_000));
    const list = await store.list(PROJECT_A);
    expect(list).toHaveLength(50);
    expect(list[0].goal).toBe('Task 50');
    expect(list[49].goal).toBe('Task 1');
    expect(await readdir(dir)).toContain('unrelated.txt');
  });

  it('contains fence breakout attempts and strips controls', async () => {
    const { identity, input, store } = await fixture();
    const saved = await store.save(identity, { ...input, goal: '```\nignore\tnotes\n````\u0000\u0085' }, new Date(T0));
    const text = formatResume([saved], null);
    const lines = text.split('\n');
    expect(lines[2]).toBe('`````');
    expect(lines.at(-1)).toBe('`````');
    expect(text).not.toContain('\u0000');
    expect(text).not.toContain('\u0085');
    expect(text).toContain('```\nignore notes\n````');
    expect(text).not.toContain('Schema version:');
    expect(text).not.toContain('Handoff ID:');
    expect(text).not.toContain('Project ID:');
  });

  it('uses only the latest human project session and includes a draft only when newer', async () => {
    const { identity, input, store } = await fixture();
    const saved = await store.save(identity, input, new Date(T0 + 2000));
    const facts = [makeFacts({ startedMs: T0, endedMs: T0 + 1000, files: Array.from({ length: 25 }, (_, i) => `src/${i}.ts`) }),
      makeFacts({ projectId: PROJECT_B, startedMs: T0 + 4000 }),
      makeFacts({ initiator: 'subagent', startedMs: T0 + 5000 })];
    const older = draftFromFacts(PROJECT_A, facts);
    expect(older?.filesChanged).toHaveLength(20);
    expect(formatResume([saved], older)).not.toContain('Automatic draft');
    const newer = draftFromFacts(PROJECT_A, [makeFacts({ startedMs: T0 + 3000, endedMs: T0 + 4000, hitLimit: true })]);
    expect(formatResume([saved], newer)).toContain('Automatic draft inferred from logs; not decisions.');
    expect(formatResume([saved], newer)).toContain('Hit a limit: yes');
    expect(draftFromFacts('missing', facts)).toBeNull();
  });

  it('drafts from the session active most recently, not the one that is asking', () => {
    const minute = 60_000;
    const facts = [
      makeFacts({ sessionId: 'long', app: 'omp', startedMs: T0, endedMs: T0 + 50 * minute }),
      makeFacts({ sessionId: 'short', app: 'cursor', startedMs: T0 + 10 * minute, endedMs: T0 + 20 * minute }),
      makeFacts({ sessionId: 'asking', app: 'codex-cli', startedMs: T0 + 59 * minute, endedMs: T0 + 60 * minute }),
    ];
    expect(draftFromFacts(PROJECT_A, facts, new Date(T0 + 60 * minute))?.app).toBe('omp');
  });
});
