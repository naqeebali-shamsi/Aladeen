import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { SessionFacts } from '../intel/types.js';
import { PROJECT_ID_SOURCES } from './session-trace.js';
import type { ProjectIdentity } from './project-identity.js';
import type { IngestStorage } from './storage.js';
import { computeDigest } from './digest.js';
import { computeFacts } from '../intel/facts.js';

const linksSchema = z.record(z.string(), z.object({ projectId: z.string(), source: z.enum(PROJECT_ID_SOURCES), label: z.string() }));

export class ProjectLinkStore {
  private readonly file: string;
  constructor(repoRoot: string, dataDir = join(repoRoot, '.aladeen')) { this.file = join(dataDir, 'project-links.json'); }
  async list(): Promise<Record<string, ProjectIdentity>> {
    let content: string;
    try { content = await readFile(this.file, 'utf8'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
      throw error;
    }
    try { return linksSchema.parse(JSON.parse(content)); }
    catch { throw new Error('Corrupt project links file'); }
  }
  async get(sessionId: string): Promise<ProjectIdentity | null> { return (await this.list())[sessionId] ?? null; }
  async confirm(sessionId: string, identity: ProjectIdentity): Promise<void> {
    const links = await this.list();
    Object.defineProperty(links, sessionId, { value: identity, enumerable: true, configurable: true, writable: true });
    const dir = join(this.file, '..');
    await mkdir(dir, { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try { await writeFile(temp, JSON.stringify(links, null, 2), 'utf8'); await rename(temp, this.file); }
    finally { await unlink(temp).catch(error => { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }); }
  }
}

export async function applyProjectLinks(storage: IngestStorage, store: ProjectLinkStore): Promise<void> {
  for (const [id, identity] of Object.entries(await store.list())) {
    const trace = await storage.loadTrace(id);
    if (!trace || trace.agentCli.name !== 'chatgpt') continue;
    if (trace.workspace.projectId === identity.projectId && trace.workspace.projectIdSource === identity.source && trace.workspace.projectLabel === identity.label) continue;
    trace.workspace.projectId = identity.projectId;
    trace.workspace.projectIdSource = identity.source;
    trace.workspace.projectLabel = identity.label;
    await storage.writeTrace(trace);
    await storage.writeDigest(computeDigest(trace));
    await storage.writeFacts(computeFacts(trace));
  }
}

export interface LinkSuggestion { projectId: string; label: string; score: number; reasons: string[] }
const stopwords = new Set(['about', 'after', 'also', 'and', 'before', 'been', 'from', 'have', 'into', 'make', 'more', 'please', 'that', 'their', 'then', 'there', 'these', 'this', 'using', 'want', 'what', 'when', 'with', 'your']);
function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => word.length >= 4 && !stopwords.has(word)));
}
function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common / (a.size + b.size - common);
}
function containsLabel(ask: string, label: string): boolean {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Boolean(label.trim()) && new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(ask);
}
export function suggestProjects(facts: SessionFacts, candidates: SessionFacts[]): LinkSuggestion[] {
  const ask = facts.ask ?? '';
  const terms = words(ask);
  const projects = new Map<string, { label: string; overlap: number; named: boolean; close: boolean }>();
  for (const candidate of candidates) {
    if (!candidate.projectId) continue;
    const label = candidate.projectLabel ?? candidate.projectId;
    const previous = projects.get(candidate.projectId);
    const candidateOverlap = overlap(terms, words(candidate.ask ?? ''));
    const close = facts.startedMs !== null && candidate.startedMs !== null && Math.abs(facts.startedMs - candidate.startedMs) <= 3 * 86400000;
    projects.set(candidate.projectId, {
      label: candidate.projectLabel ?? previous?.label ?? label,
      overlap: Math.max(previous?.overlap ?? 0, candidateOverlap),
      named: (previous?.named ?? false) || Boolean(candidate.projectLabel && containsLabel(ask, candidate.projectLabel)),
      close: (previous?.close ?? false) || close,
    });
  }
  const results: LinkSuggestion[] = [];
  for (const [projectId, project] of projects) {
    const score = Math.min(1, project.overlap * 0.6 + (project.named ? 0.6 : 0) + (project.close ? 0.1 : 0));
    if (score < 0.2) continue;
    const reasons: string[] = [];
    if (project.named) reasons.push('Project label appears in the request');
    if (project.overlap > 0) reasons.push('Distinctive request words overlap with a project session');
    if (project.close) reasons.push('A project session is within three days');
    results.push({ projectId, label: project.label, score, reasons });
  }
  return results.sort((a, b) => b.score - a.score || a.projectId.localeCompare(b.projectId)).slice(0, 3);
}
