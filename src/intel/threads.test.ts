import { describe, expect, it } from 'vitest';
import { buildThreads, formatThreads } from './threads.js';
import { HOUR, PROJECT_B, T0, makeFacts } from './__fixtures__/facts.js';

describe('buildThreads', () => {
  it('does not join unrelated sessions merely because they are close', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', ask: 'repair invoice rendering', files: ['src/invoice.ts'] }),
      makeFacts({ sessionId: 'b', startedMs: T0 + HOUR, ask: 'investigate database latency', files: ['src/database.ts'] }),
    ]);
    expect(threads).toHaveLength(2);
  });

  it('links matching file suffixes despite separators and case, even when sessions overlap', () => {
    const facts = [
      makeFacts({ sessionId: 'a', app: 'claude-desktop', projectLabel: 'Example', files: ['C:\\Work\\Src\\Feature.ts'] }),
      makeFacts({ sessionId: 'b', app: 'omp', startedMs: T0 + HOUR / 2, files: ['src/feature.ts'] }),
    ];
    const threads = buildThreads(facts);
    expect(threads).toHaveLength(1);
    expect(threads[0].links[0].confidence).toBe('high');
    expect(formatThreads(threads, facts)).toContain('claude-desktop -> omp');
    expect(formatThreads(threads, facts)).toContain('Example');
  });

  it('links feature branches but not default branches', () => {
    const pair = (branch: string) => [
      makeFacts({ sessionId: 'a', gitBranch: branch, ask: 'repair invoice rendering' }),
      makeFacts({ sessionId: 'b', gitBranch: branch, ask: 'investigate database latency', startedMs: T0 + HOUR }),
    ];
    expect(buildThreads(pair('feature/report'))).toHaveLength(1);
    for (const branch of ['main', 'master', 'develop', 'trunk', 'HEAD']) expect(buildThreads(pair(branch))).toHaveLength(2);
  });

  it('ignores non-human and child sessions and never crosses projects', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', files: ['src/file.ts'] }),
      makeFacts({ sessionId: 'b', projectId: PROJECT_B, files: ['src/file.ts'] }),
      makeFacts({ sessionId: 'script', initiator: 'script' }),
      makeFacts({ sessionId: 'subagent', initiator: 'subagent' }),
      makeFacts({ sessionId: 'child', parentSessionId: 'a' }),
      makeFacts({ sessionId: 'undated', startedMs: null }),
      makeFacts({ sessionId: 'unidentified', projectId: undefined }),
    ]);
    expect(threads).toHaveLength(2);
    expect(threads.flatMap(thread => thread.sessionIds).sort()).toEqual(['a', 'b']);
  });

  it('prefers the named earlier tool over a nearer session', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'codex', app: 'codex', ask: 'repair invoices', endedMs: T0 + HOUR }),
      makeFacts({ sessionId: 'claude', app: 'claude-code', ask: 'review database', startedMs: T0 + 2 * HOUR, endedMs: T0 + 3 * HOUR }),
      makeFacts({ sessionId: 'next', app: 'omp', ask: 'take over from codex', startedMs: T0 + 4 * HOUR }),
    ]);
    const link = threads.flatMap(thread => thread.links).find(item => item.to === 'next');
    expect(link?.from).toBe('codex');
    expect(link?.reasons).toContain('says it continues earlier work');
    expect(link?.reasons).toContain('names the earlier tool');
  });

  it('does not link a bare continuation after 48 hours', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', ask: 'repair invoices' }),
      makeFacts({ sessionId: 'b', ask: 'continue', startedMs: T0 + 5 * 24 * HOUR }),
    ]);
    expect(threads).toHaveLength(2);
  });

  it('links large file lists with substantial shared files', () => {
    const shared = Array.from({ length: 10 }, (_, i) => `src/shared${i}.ts`);
    const files = (prefix: string) => [...shared, ...Array.from({ length: 30 }, (_, i) => `src/${prefix}${i}.ts`)];
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', ask: 'repair invoices', files: files('first') }),
      makeFacts({ sessionId: 'b', ask: 'review database', files: files('second'), startedMs: T0 + HOUR }),
    ]);
    expect(threads).toHaveLength(1);
    expect(threads[0].links[0].reasons).toContain('shared changed files');
  });

  it('ignores ubiquitous files for file similarity', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', ask: 'repair invoices', files: ['package.json', 'docs/README.md'] }),
      makeFacts({ sessionId: 'b', ask: 'review database', files: ['package.json', 'docs/README.md'], startedMs: T0 + HOUR }),
    ]);
    expect(threads).toHaveLength(2);
  });

  it('does not link on time plus weak request similarity or a tool name alone', () => {
    const first = makeFacts({ sessionId: 'a', app: 'codex', ask: 'repair invoice rendering' });
    const weak = makeFacts({ sessionId: 'b', ask: 'repair database latency', startedMs: T0 + HOUR });
    const named = makeFacts({ sessionId: 'b', ask: 'ask codex about databases', startedMs: T0 + HOUR });
    expect(buildThreads([first, weak])).toHaveLength(2);
    expect(buildThreads([first, named])).toHaveLength(2);
  });

  it('links when the ask describes what the earlier tool did', () => {
    const first = makeFacts({ sessionId: 'a', app: 'codex-desktop', ask: 'build the importer', startedMs: T0, endedMs: T0 + HOUR });
    const next = makeFacts({ sessionId: 'b', app: 'omp', ask: 'codex built a parser, review it', startedMs: T0 + 2 * HOUR });
    expect(buildThreads([first, next])).toHaveLength(1);
  });

  it('does not match tool names inside other words', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', app: 'codex', ask: 'repair invoices', endedMs: T0 }),
      makeFacts({ sessionId: 'b', ask: 'continue codexes', startedMs: T0 + 48 * HOUR }),
    ]);
    expect(threads).toHaveLength(2);
  });

  it('prefers the most recent equally scored continuation candidate', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', ask: 'repair invoices', endedMs: T0 + 4 * HOUR }),
      makeFacts({ sessionId: 'b', ask: 'review database', startedMs: T0 + HOUR, endedMs: T0 + 4 * HOUR }),
      makeFacts({ sessionId: 'c', ask: 'continue', startedMs: T0 + 4 * HOUR }),
    ]);
    expect(threads.flatMap(thread => thread.links).find(link => link.to === 'c')?.from).toBe('b');
  });

  it('recognizes continuation phrases and tool aliases within the first 300 characters', () => {
    const cases = [
      ['claude-code', 'continue what claude was doing'],
      ['codex-cli', 'resume chatgpt'],
      ['omp', 'pick up where oh my pi left off'],
      ['cursor', 'taking over from cursor'],
      ['gemini-cli', 'took over from antigravity'],
      ['opencode', 'hand off from opencode'],
      ['chatgpt', 'handoff from gpt'],
      ['claude-code', 'handover from claude'],
      ['codex', 'carry on from codex'],
      ['omp', 'as discussed with omp'],
      ['cursor', 'previous session with cursor'],
      ['gemini-cli', 'previous agent was gemini'],
      ['opencode', 'previous chat with opencode'],
      ['chatgpt', 'where we were with chatgpt'],
    ];
    for (const [app, ask] of cases) {
      const threads = buildThreads([
        makeFacts({ sessionId: 'a', app, ask: 'repair invoices' }),
        makeFacts({ sessionId: 'b', app: 'other', ask, startedMs: T0 + HOUR }),
      ]);
      expect(threads, ask).toHaveLength(1);
      expect(threads[0].links[0].reasons).toContain('names the earlier tool');
    }
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', app: 'codex', ask: 'repair invoices' }),
      makeFacts({ sessionId: 'b', ask: `${'x'.repeat(300)} continue codex`, startedMs: T0 + HOUR }),
    ]);
    expect(threads).toHaveLength(2);
  });

  it('does not link sessions more than seven days apart', () => {
    const threads = buildThreads([
      makeFacts({ sessionId: 'a', files: ['x.ts'] }),
      makeFacts({ sessionId: 'b', files: ['x.ts'], startedMs: T0 + 9 * 24 * HOUR }),
    ]);
    expect(threads).toHaveLength(2);
  });
});
