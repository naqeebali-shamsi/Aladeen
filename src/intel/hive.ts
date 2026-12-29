// This exchange does not prevent Sybil attacks (one person creating many IDs)
// and does not provide differential privacy. Both are needed for hosted sharing.
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { globalConfigDir } from '../config/paths.js';
import { buildCards, WorkflowCardSchema, type WorkflowCard } from './cards.js';
import { compareRates, holm, mantelHaenszel, shrinkRate, type Stratum } from './stats.js';
import type { TransferReport } from './transfer.js';
import type { EvidenceCheck, PracticeId, SessionFacts, TaskType } from './types.js';

const ZERO_ID = '00000000-0000-0000-0000-000000000000';
const ContributorId = z.string().regex(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000)$/);
const ConfigSchema = z.object({ optedIn: z.literal(true), contributorId: ContributorId.refine((id) => id !== ZERO_ID) }).strict();
export const HiveBundleSchema = z.object({
  schemaVersion: z.literal('1'),
  contributorId: ContributorId,
  createdMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  cards: z.array(WorkflowCardSchema),
}).strict().refine((bundle) => new Set(bundle.cards.map((card) => `${card.taskType}|${card.practice}`)).size === bundle.cards.length, 'Duplicate cards');
export type HiveBundle = z.infer<typeof HiveBundleSchema>;
export interface HiveRecommendation {
  taskType: TaskType;
  practice: PracticeId;
  contributors: number;
  check: EvidenceCheck;
  riskDifference: number;
  text: string;
}

async function writeExclusive(target: string, content: string): Promise<void> {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await link(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export class HiveStore {
  private readonly root: string;
  constructor(homeDir?: string) { this.root = path.join(homeDir ?? globalConfigDir(), 'hive'); }

  async status(): Promise<{ optedIn: boolean; contributorId?: string }> {
    try {
      return ConfigSchema.parse(JSON.parse(await readFile(path.join(this.root, 'config.json'), 'utf8')));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { optedIn: false };
      throw error;
    }
  }

  async optIn(): Promise<void> {
    if ((await this.status()).optedIn) return;
    await mkdir(this.root, { recursive: true });
    await writeExclusive(path.join(this.root, 'config.json'), JSON.stringify({ optedIn: true, contributorId: randomUUID() }));
  }

  async optOut(): Promise<void> {
    await rm(path.join(this.root, 'config.json'), { force: true });
  }

  async preview(facts: SessionFacts[]): Promise<{ bundle: HiveBundle; digest: string }> {
    const status = await this.status();
    const bundle: HiveBundle = {
      schemaVersion: '1', contributorId: status.contributorId ?? ZERO_ID,
      createdMonth: new Date().toISOString().slice(0, 7), cards: buildCards(facts),
    };
    const digest = createHash('sha256').update(JSON.stringify(bundle)).digest('hex').slice(0, 16);
    return { bundle, digest };
  }

  async exportBundle(facts: SessionFacts[], transfer: TransferReport, opts: { digest: string; outFile: string }): Promise<void> {
    if (!(await this.status()).optedIn) throw new Error('Opt in before exporting a bundle.');
    if (transfer.status !== 'supported') throw new Error('Supported transfer evidence is required before exporting.');
    const { bundle, digest } = await this.preview(facts);
    if (opts.digest !== digest) throw new Error('The preview digest is stale or does not match. Preview again before exporting.');
    if (bundle.cards.length === 0) throw new Error('There are no eligible cards to export.');
    try {
      await writeExclusive(opts.outFile, JSON.stringify(bundle));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw new Error('The output file already exists; choose another file.');
      throw error;
    }
  }

  async importBundle(file: string, opts?: { replace?: boolean }): Promise<{ contributorId: string; cards: number }> {
    if ((await stat(file)).size > 1_000_000) throw new Error('Bundle exceeds the 1 MB limit.');
    const bytes = await readFile(file);
    if (bytes.byteLength > 1_000_000) throw new Error('Bundle exceeds the 1 MB limit.');
    const bundle = HiveBundleSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (bundle.contributorId === ZERO_ID) throw new Error('A preview bundle cannot be imported.');
    if (bundle.contributorId === (await this.status()).contributorId) throw new Error('You cannot import your own bundle.');
    const imports = path.join(this.root, 'imports');
    await mkdir(imports, { recursive: true });
    const target = path.join(imports, `${bundle.contributorId}.json`);
    const content = JSON.stringify(bundle);
    try {
      const existing = await readFile(target, 'utf8');
      let identical = false;
      try { identical = JSON.stringify(HiveBundleSchema.parse(JSON.parse(existing))) === content; } catch { /* Invalid stored data is not identical. */ }
      if (identical) return { contributorId: bundle.contributorId, cards: bundle.cards.length };
      if (!opts?.replace) throw new Error('A different bundle for this contributor already exists. Use replace to overwrite it.');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    if (opts?.replace) {
      const temporary = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, content, { flag: 'wx' });
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
    } else {
      try { await writeExclusive(target, content); }
      catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
        const existing = await readFile(target, 'utf8');
        let identical = false;
        try { identical = JSON.stringify(HiveBundleSchema.parse(JSON.parse(existing))) === content; } catch { /* Invalid stored data is not identical. */ }
        if (!identical) throw new Error('A different bundle for this contributor already exists. Use replace to overwrite it.');
      }
    }
    return { contributorId: bundle.contributorId, cards: bundle.cards.length };
  }

  private async importedBundles(): Promise<HiveBundle[]> {
    const imports = path.join(this.root, 'imports');
    let files: string[];
    try { files = await readdir(imports); } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    const bundles: HiveBundle[] = [];
    for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
      let content: string;
      try { content = await readFile(path.join(imports, file), 'utf8'); }
      catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
        throw error;
      }
      try {
        const parsed = HiveBundleSchema.safeParse(JSON.parse(content));
        if (parsed.success && file === `${parsed.data.contributorId}.json` && parsed.data.contributorId !== ZERO_ID) bundles.push(parsed.data);
      } catch { /* Ignore invalid stored imports. */ }
    }
    return bundles;
  }

  async contributorCount(): Promise<number> {
    return new Set((await this.importedBundles()).map((bundle) => bundle.contributorId)).size;
  }

  async recommendations(opts?: { taskType?: TaskType; minContributors?: number }): Promise<HiveRecommendation[]> {
    const groups = new Map<string, { card: WorkflowCard; strata: Stratum[]; contributors: Set<string> }>();
    for (const bundle of await this.importedBundles()) {
      for (const card of bundle.cards) {
        const a = card.withPractice;
        const b = card.withoutPractice;
        if (!a.total || !b.total) continue;
        const key = `${card.taskType}|${card.practice}`;
        let group = groups.get(key);
        if (!group) { group = { card, strata: [], contributors: new Set() }; groups.set(key, group); }
        if (group.contributors.has(bundle.contributorId)) continue;
        group.contributors.add(bundle.contributorId);
        const aTotal = Math.min(a.total, 50);
        const bTotal = Math.min(b.total, 50);
        const aHits = a.hits / a.total * aTotal;
        const bHits = b.hits / b.total * bTotal;
        const prior = (aHits + bHits) / (aTotal + bTotal);
        group.strata.push({ aTotal, bTotal, aHits: shrinkRate(aHits, aTotal, prior) * aTotal, bHits: shrinkRate(bHits, bTotal, prior) * bTotal });
      }
    }
    const candidates = [...groups.values()].filter((g) => g.contributors.size >= (opts?.minContributors ?? 5)).map((g) => ({ ...g, result: mantelHaenszel(g.strata) }));
    const adjusted = holm(candidates.map((g) => g.result.pValue ?? 1));
    const recommendations: HiveRecommendation[] = [];
    candidates.forEach((g, index) => {
      const a = { hits: 0, total: 0 };
      const b = { hits: 0, total: 0 };
      for (const s of g.strata) { a.hits += s.aHits; a.total += s.aTotal; b.hits += s.bHits; b.total += s.bTotal; }
      const check = compareRates(a, b, { pValue: adjusted[index] });
      const difference = g.result.riskDifference;
      if (check.status !== 'supported' || difference === null || difference <= 0 || (opts?.taskType && g.card.taskType !== opts.taskType)) return;
      recommendations.push({ taskType: g.card.taskType, practice: g.card.practice, contributors: g.contributors.size, check, riskDifference: difference,
        text: `${g.card.practice} goes with less trouble for ${g.card.taskType}: ${a.hits.toFixed(1)}/${a.total} sessions with the practice and ${b.hits.toFixed(1)}/${b.total} without it, across ${g.contributors.size} contributors (adjusted estimates).` });
    });
    return recommendations.sort((a, b) => b.riskDifference - a.riskDifference || a.taskType.localeCompare(b.taskType) || a.practice.localeCompare(b.practice));
  }
}
