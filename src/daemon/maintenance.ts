import { mkdir, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { userStorage, type IngestStorage } from '../observability/storage.js';
import { SOURCE_NAMES, type SourceName } from '../observability/sources.js';
import { runSync, type SyncSourceSummary } from '../observability/sync.js';
import { ProjectResolver } from '../observability/project-identity.js';
import { runLearn, type LearnSummary } from '../learning/learn.js';
import { loadReviewContext } from '../learning/evidence.js';
import { reviewLessons, type ReviewDecision } from '../learning/review.js';
import { LessonStore } from '../learning/store.js';
import { applyLearnedBlock, markActuated, markWithdrawn } from '../learning/actuate.js';

export type DaemonSource = Exclude<SourceName, 'chatgpt'>;
export const DAEMON_SOURCES: readonly DaemonSource[] = SOURCE_NAMES.filter((source): source is DaemonSource => source !== 'chatgpt');

export interface SourceResult {
  source: DaemonSource;
  status: 'ingested' | 'skipped' | 'failed';
  sourcePath: string;
  targets: number;
  ingested: number;
  failed: number;
  warnings: number;
  message?: string;
}

export interface DaemonApplyResult {
  filePath: string;
  written: boolean;
  lessonCount: number;
}

export interface MaintenanceResult {
  startedAt: string;
  finishedAt: string;
  repoRoot: string;
  sources: SourceResult[];
  learn?: LearnSummary;
  review: ReviewDecision[];
  applied?: DaemonApplyResult;
}

export interface MaintenanceOptions {
  repoRoot: string;
  sources?: readonly DaemonSource[];
  apply?: boolean;
  target?: string;
  claudeMd?: boolean;
  logFile?: string;
  log?: (line: string) => void;
}

export interface MaintenanceDeps {
  ingestSource?: (source: DaemonSource, opts: { repoRoot: string; storage: IngestStorage }) => Promise<SourceResult>;
  runLearn?: typeof runLearn;
  store?: LessonStore;
  now?: () => Date;
  loadReviewContext?: typeof loadReviewContext;
}

export async function runMaintenance(opts: MaintenanceOptions, deps: MaintenanceDeps = {}): Promise<MaintenanceResult> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const repoRoot = path.resolve(opts.repoRoot);
  const storage = userStorage();
  const sources = opts.sources ?? DAEMON_SOURCES;
  let results: SourceResult[];
  if (deps.ingestSource) {
    const ingest = deps.ingestSource;
    results = await Promise.all(sources.map(async source => {
      try { return await ingest(source, { repoRoot, storage }); }
      catch (err) {
        return { source, status: 'failed' as const, sourcePath: '', targets: 0, ingested: 0, failed: 1, warnings: 0, message: describeError(err) };
      }
    }));
  } else {
    const summary = await runSync({ repoRoot, storage, sources });
    results = summary.sources.map(toSourceResult);
  }

  const store = deps.store ?? new LessonStore(repoRoot);
  const learn = await (deps.runLearn ?? runLearn)(storage, store, { projectId: new ProjectResolver().resolve(repoRoot)?.projectId });
  const reviewedAt = now();
  const target = opts.target ?? path.join(repoRoot, opts.claudeMd ? 'CLAUDE.md' : 'AGENTS.md');
  const reviewContext = await (deps.loadReviewContext ?? loadReviewContext)(storage, path.dirname(path.resolve(target)));
  const review = reviewLessons(learn.lessons, reviewedAt, reviewContext);
  await store.writeReview(review);
  let applied: DaemonApplyResult | undefined;

  if (opts.apply !== false) {
    const appliedAt = reviewedAt;
    const applyResult = await applyLearnedBlock(target, learn.lessons, appliedAt, undefined, reviewContext);
    applied = {
      filePath: applyResult.filePath,
      written: applyResult.written,
      lessonCount: applyResult.lessonCount,
    };
    if (applyResult.written) {
      markWithdrawn(learn.lessons, applyResult.selected, target, opts.claudeMd ? 'claude-md' : 'agents-md', appliedAt);
      markActuated(applyResult.selected, target, opts.claudeMd ? 'claude-md' : 'agents-md', appliedAt);
      await store.writeAll(learn.lessons);
    }
  }

  const result: MaintenanceResult = {
    startedAt,
    finishedAt: now().toISOString(),
    repoRoot,
    sources: results,
    learn: learn.summary.sessionsScanned > 0 ? learn.summary : undefined,
    applied,
    review,
  };

  await logMaintenance(result, opts.logFile, opts.log);
  return result;
}

function toSourceResult(summary: SyncSourceSummary): SourceResult {
  return {
    source: summary.source as DaemonSource,
    status: summary.failed ? 'failed' : summary.imported ? 'ingested' : 'skipped',
    sourcePath: summary.sourcePath,
    targets: summary.found,
    ingested: summary.imported,
    failed: summary.failed,
    warnings: summary.warnings,
    message: summary.message ?? (summary.notInstalled ? 'not installed' : undefined),
  };
}

export async function ingestSource(source: DaemonSource, opts: { repoRoot: string; storage: IngestStorage }): Promise<SourceResult> {
  const summary = await runSync({ ...opts, sources: [source] });
  return toSourceResult(summary.sources[0]);
}

async function logMaintenance(result: MaintenanceResult, logFile?: string, log?: (line: string) => void): Promise<void> {
  const line = JSON.stringify(result);
  log?.(line);
  if (!logFile) return;
  await mkdir(path.dirname(logFile), { recursive: true });
  await appendFile(logFile, `${line}\n`, 'utf-8');
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
