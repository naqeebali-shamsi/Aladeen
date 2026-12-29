import { describe, expect, it } from 'vitest';
import { makeFacts, PROJECT_A, PROJECT_B } from './__fixtures__/facts.js';
import { attributePatterns, formatAttribution } from './attribution.js';
import type { SessionFacts } from './types.js';

function group(projectId: string, app: string, count: number, patterns: string[] = []): SessionFacts[] {
  return Array.from({ length: count }, (_, i) => makeFacts({ sessionId: `${app}-${projectId}-${i}`, projectId, app, patterns }));
}

describe('attributePatterns', () => {
  it('attributes recurrence seen in multiple apps to the project, including subagents', () => {
    const facts = [...group(PROJECT_A, 'a', 1, ['edit-loop']), ...group(PROJECT_A, 'b', 1, ['edit-loop'])];
    facts[1].initiator = 'subagent';
    facts[0].projectLabel = 'Example';
    const result = attributePatterns(facts);
    expect(result.items[0]).toMatchObject({ owner: 'project', sessions: 2, projectLabel: 'Example' });
    expect(result.markdown).toContain('Example');
    expect(result.markdown).not.toContain(PROJECT_A);
  });

  it('attributes a recurring app pattern only with a comparison app and another project', () => {
    const facts = [...group(PROJECT_A, 'a', 2, ['repeat']), ...group(PROJECT_A, 'b', 5), ...group(PROJECT_B, 'a', 1, ['repeat'])];
    const result = attributePatterns(facts);
    const item = result.items.find(i => i.projectId === PROJECT_A);
    expect(item).toMatchObject({ owner: 'tool', tool: 'a', sessions: 2 });
    expect(result.markdown).toContain('another app with at least five sessions does not');
  });

  it('explains missing comparison and missing cross-project recurrence', () => {
    const only = group(PROJECT_A, 'a', 2, ['repeat']);
    expect(attributePatterns(only).items[0]).toMatchObject({ owner: 'undetermined', reason: expect.stringContaining('five sessions') });
    const withComparison = [...only, ...group(PROJECT_A, 'b', 5)];
    expect(attributePatterns(withComparison).items[0].reason).toContain('another project');
    const withElsewhere = [...only, ...group(PROJECT_B, 'a', 1, ['repeat'])];
    expect(attributePatterns(withElsewhere).items[0].reason).toContain('five sessions');
    expect(attributePatterns([...only, ...group(PROJECT_A, 'b', 4), ...group(PROJECT_B, 'a', 1, ['repeat'])]).items[0].owner).toBe('undetermined');
  });

  it('does not turn a tool-specific pattern seen in one app into a project pattern', () => {
    const facts = [...group(PROJECT_A, 'a', 2, ['repeated-tool-failure|widget|timeout']), ...group(PROJECT_A, 'b', 5)];
    const result = attributePatterns(facts);
    expect(result.items[0].owner).toBe('undetermined');
    expect(result.markdown).toContain('Undetermined patterns: 1');
    expect(result.markdown).not.toContain('widget');
  });

  it('limits and sorts each attributed section while preserving all items', () => {
    const facts = Array.from({ length: 12 }, (_, i) => [
      ...group(PROJECT_A, 'a', i + 1, [`edit-loop|item${i}.ts`]),
      ...group(PROJECT_A, 'b', 1, [`edit-loop|item${i}.ts`]),
    ]).flat();
    const result = attributePatterns(facts);
    expect(result.items).toHaveLength(12);
    expect(result.markdown).toContain('item11.ts edited over and over (13 sessions)');
    expect(result.markdown).not.toContain('item0.ts');
    expect(result.markdown).toContain('...and 2 more');
    expect(result.markdown.match(/more than one app/g)).toHaveLength(1);
    expect(formatAttribution(result.items)).toBe(result.markdown);
  });

  it('caps and sorts tool-associated patterns independently', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      projectId: PROJECT_A, pattern: `error-storm|kind${i}`, owner: 'tool' as const,
      tool: 'example-app', reason: 'comparison', sessions: i + 2,
    }));
    const markdown = formatAttribution(items);
    expect(markdown).toContain('repeated kind11 errors (13 sessions, app example-app)');
    expect(markdown).not.toContain('repeated kind0 errors');
    expect(markdown).toContain('...and 2 more');
    expect(markdown.match(/another app with at least five sessions/g)).toHaveLength(1);
  });

  it('counts undetermined patterns without listing their details', () => {
    const result = attributePatterns(group(PROJECT_A, 'a', 2, ['first', 'second']));
    expect(result.items).toHaveLength(2);
    expect(result.markdown).toContain('Undetermined patterns: 2');
    expect(result.markdown).not.toContain('first');
    expect(result.markdown).not.toContain('second');
  });

  it('ignores single occurrences and unlinked sessions and orders deterministically', () => {
    const facts = [...group(PROJECT_B, 'b', 2, ['z', 'a']), ...group(PROJECT_A, 'a', 2, ['z']), makeFacts({ projectId: undefined, patterns: ['orphan'] }), ...group(PROJECT_A, 'c', 1, ['once'])];
    const result = attributePatterns(facts);
    expect(result.items.map(i => i.pattern)).toEqual(['a', 'z', 'z']);
    expect(attributePatterns([...facts].reverse())).toEqual(result);
  });
});
