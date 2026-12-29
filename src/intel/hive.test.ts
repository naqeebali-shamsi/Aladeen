import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { HiveBundleSchema, HiveStore, type HiveBundle } from './hive.js';
import type { TransferReport } from './transfer.js';
import { PRACTICES, TASK_TYPES } from './types.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
async function home(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hive-test-'));
  dirs.push(dir);
  return dir;
}
const supported: TransferReport = {
  projects: 0, heldOut: [], practices: [], patterns: { ndcg: 0, baselineNdcg: 0, pValue: null },
  status: 'supported', reason: '',
};
const facts = () => [
  ...Array.from({ length: 20 }, () => makeFacts({ projectId: 'private-project', projectLabel: 'private-label', ask: 'private-ask', files: ['private-file'], app: 'private-app', model: 'private-model', practices: { 'names-file': true } })),
  ...Array.from({ length: 20 }, () => makeFacts({ practices: { 'names-file': false }, trouble: true })),
];
function bundle(index: number, withHits: number, withoutHits: number, total = 50): HiveBundle {
  return { schemaVersion: '1', contributorId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, createdMonth: '2026-06', cards: [{ schemaVersion: '1', taskType: 'feature', practice: 'names-file', withPractice: { hits: withHits, total }, withoutPractice: { hits: withoutHits, total } }] };
}
async function importData(store: HiveStore, dir: string, data: unknown, name: string, opts?: { replace?: boolean }): Promise<void> {
  const file = path.join(dir, name);
  await writeFile(file, JSON.stringify(data));
  await store.importBundle(file, opts);
}

describe('hive exchange', () => {
  it('previews only aggregate keys and rotates the contributor identity on opt out', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    const first = await store.preview(facts());
    expect(first.bundle.contributorId).toBe('00000000-0000-0000-0000-000000000000');
    const serialized = JSON.stringify(first.bundle);
    for (const sentinel of ['private-project', 'private-label', 'private-ask', 'private-file', 'private-app', 'private-model']) expect(serialized).not.toContain(sentinel);
    const keys: string[] = [];
    JSON.parse(serialized, (key, value: unknown) => { keys.push(key); return value; });
    for (const forbidden of ['projectId', 'projectLabel', 'label', 'ask', 'file', 'files', 'app', 'model', 'timestamp', 'createdAt']) expect(keys).not.toContain(forbidden);
    expect(first.bundle.createdMonth).toMatch(/^\d{4}-\d{2}$/);
    await store.optIn();
    const id = (await store.status()).contributorId;
    await store.optOut();
    expect(await store.status()).toEqual({ optedIn: false });
    await store.optIn();
    expect((await store.status()).contributorId).not.toBe(id);
  });

  it('explains every export refusal and refuses stale previews and overwrites', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    const outFile = path.join(dir, 'bundle.json');
    const preview = await store.preview(facts());
    await expect(store.exportBundle(facts(), supported, { digest: preview.digest, outFile })).rejects.toThrow(/opt in/i);
    await store.optIn();
    const current = await store.preview(facts());
    await expect(store.exportBundle(facts(), { ...supported, status: 'not-enough-evidence' }, { digest: current.digest, outFile })).rejects.toThrow(/transfer evidence/i);
    await expect(store.exportBundle(facts(), supported, { digest: preview.digest, outFile })).rejects.toThrow(/digest/i);
    const empty = await store.preview([]);
    await expect(store.exportBundle([], supported, { digest: empty.digest, outFile })).rejects.toThrow(/no eligible cards/i);
    await store.exportBundle(facts(), supported, { digest: current.digest, outFile });
    expect(JSON.parse(await readFile(outFile, 'utf8'))).toEqual(current.bundle);
    await expect(store.exportBundle(facts(), supported, { digest: current.digest, outFile })).rejects.toThrow(/already exists/i);
  });

  it('rejects malformed, oversized, duplicate and own bundles, and protects prior imports', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    await store.optIn();
    const own = await store.preview(facts());
    await expect(importData(store, dir, own.bundle, 'own.json')).rejects.toThrow(/own bundle/i);
    const data = bundle(1, 5, 40);
    expect(HiveBundleSchema.safeParse({ ...data, extra: true }).success).toBe(false);
    expect(HiveBundleSchema.safeParse({ ...data, cards: [...data.cards, data.cards[0]] }).success).toBe(false);
    await expect(importData(store, dir, { ...data, extra: true }, 'invalid.json')).rejects.toThrow();
    await expect(importData(store, dir, { ...data, cards: [...data.cards, data.cards[0]] }, 'duplicate.json')).rejects.toThrow();
    const large = path.join(dir, 'large.json');
    await writeFile(large, ' '.repeat(1_000_001));
    await expect(store.importBundle(large)).rejects.toThrow(/1 MB/i);
    await importData(store, dir, data, 'first.json');
    await importData(store, dir, data, 'again.json');
    await expect(importData(store, dir, bundle(1, 40, 5), 'replacement.json')).rejects.toThrow(/replace/i);
    expect(JSON.parse(await readFile(path.join(dir, 'hive', 'imports', `${data.contributorId}.json`), 'utf8'))).toEqual(data);
    await importData(store, dir, bundle(1, 40, 5), 'replacement.json', { replace: true });
    const saved = JSON.parse(await readFile(path.join(dir, 'hive', 'imports', `${data.contributorId}.json`), 'utf8'));
    expect(saved.cards[0].withPractice.hits).toBe(40);
    await store.optOut();
    expect(JSON.parse(await readFile(path.join(dir, 'hive', 'imports', `${data.contributorId}.json`), 'utf8'))).toEqual(saved);
  });

  it('ignores corrupt stored imports and counts only valid contributors', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    for (let i = 1; i <= 5; i++) await importData(store, dir, bundle(i, 0, 50), `${i}.json`);
    await writeFile(path.join(dir, 'hive', 'imports', 'broken.json'), '{');
    await writeFile(path.join(dir, 'hive', 'imports', 'wrong-name.json'), JSON.stringify(bundle(6, 0, 50)));
    expect(await store.contributorCount()).toBe(5);
    expect(await store.recommendations()).toHaveLength(1);
  });

  it('adjusts across all tasks before applying the task filter', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    for (let i = 1; i <= 5; i++) {
      const data = bundle(i, 22, 30);
      await importData(store, dir, data, `single-${i}.json`);
    }
    expect(await store.recommendations({ taskType: 'feature' })).toHaveLength(1);
    for (let i = 1; i <= 5; i++) {
      const data = bundle(i, 22, 30);
      for (const taskType of TASK_TYPES) {
        for (const practice of PRACTICES) {
          if (taskType === 'feature' && practice === 'names-file') continue;
          data.cards.push({ schemaVersion: '1', taskType, practice, withPractice: { hits: 25, total: 50 }, withoutPractice: { hits: 25, total: 50 } });
        }
      }
      await importData(store, dir, data, `many-${i}.json`, { replace: true });
    }
    expect(await store.recommendations({ taskType: 'feature' })).toEqual([]);
  });

  it('requires distinct contributors, limits heavy contributors, and excludes harmful practices', async () => {
    const dir = await home();
    const store = new HiveStore(dir);
    for (let i = 1; i <= 4; i++) await importData(store, dir, bundle(i, 0, 50), `${i}.json`);
    expect(await store.recommendations()).toEqual([]);
    await importData(store, dir, bundle(5, 100_000, 0, 100_000), 'heavy.json');
    const results = await store.recommendations();
    expect(results).toHaveLength(1);
    expect(results[0].contributors).toBe(5);
    expect(results[0].riskDifference).toBeGreaterThan(0);
    expect(results[0].check.status).toBe('supported');
    for (let i = 1; i <= 5; i++) await importData(store, dir, bundle(i, 50, 0), `harmful-${i}.json`, { replace: true });
    expect(await store.recommendations()).toEqual([]);
  });
});
