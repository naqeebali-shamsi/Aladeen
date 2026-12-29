export interface HarnessComparisonRow {
  system: 'OhMyPi' | 'Aladeen' | 'Hermes';
  verdict: string;
  evidence: string[];
}

export function selfImprovementComparison(): HarnessComparisonRow[] {
  return [
    {
      system: 'OhMyPi',
      verdict: 'More mature for in-runtime self-improvement: hooks, rule injection, memory tools, auto-managed skills.',
      evidence: [
        'omp://hooks.md — session/tool hooks can observe and mutate runtime context.',
        'omp://memory.md and omp://mnemosyne-memory-backend.md — local memory extraction/consolidation/autoRecall/autoRetain.',
        'omp://tools/recall.md, retain.md, reflect.md — first-class memory operations.',
        'omp://skills.md — omp-managed auto-learned skills under ~/.omp/agent/managed-skills.',
      ],
    },
    {
      system: 'Aladeen',
      verdict: 'Strong as an external observability and learning layer; weaker before this daemon because it required manual ingest/learn/apply.',
      evidence: [
        'src/learning/learn.ts — deterministic detectors → consolidation → measurement.',
        'src/learning/actuate.ts — bounded fenced AGENTS.md/CLAUDE.md actuation.',
        'src/mcp/server.ts — read-only query/replay/remedy/lessons/loop tools.',
        'src/observability/loops.ts — suggests loops but never schedules/runs them.',
      ],
    },
    {
      system: 'Hermes',
      verdict: 'Unconfirmed from local source. Planned integration exists, but no Hermes implementation is present here.',
      evidence: [
        'ROADMAP.md — mentions planned ~/.hermes/state.db ingester and Hermes session summarization/Obsidian ideas.',
        'src/observability/session-trace.ts — schema reserves hermes-session SourceKind.',
        'src/observability/ingest/ — no Hermes ingester file exists.',
      ],
    },
  ];
}

export function formatSelfImprovementComparison(rows = selfImprovementComparison()): string {
  return rows.map((r) => [
    `## ${r.system}`,
    r.verdict,
    ...r.evidence.map((e) => `- ${e}`),
  ].join('\n')).join('\n\n');
}
