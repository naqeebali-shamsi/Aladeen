import { FACTS_VERSION, type SessionFacts } from '../types.js';

export const PROJECT_A = `project:${'a'.repeat(64)}`;
export const PROJECT_B = `project:${'b'.repeat(64)}`;
export const T0 = Date.parse('2026-06-01T09:00:00Z');
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

// A clean, judgeable human session. Override only what a test is about.
export function makeFacts(over: Partial<SessionFacts> = {}): SessionFacts {
  const reasons = over.troubleReasons ?? (over.trouble ? ['high-tool-failure' as const] : []);
  return {
    version: FACTS_VERSION,
    sessionId: 's1',
    projectId: PROJECT_A,
    app: 'claude-code-cli',
    provider: 'anthropic',
    model: 'claude-x',
    initiator: 'human',
    startedMs: T0,
    endedMs: T0 + HOUR,
    outcome: 'completed',
    taskType: 'feature',
    ask: 'add a login form',
    humanTurns: 1,
    toolResults: 10,
    toolFailures: 0,
    activity: ['read', 'edit', 'test'],
    files: [],
    patterns: [],
    hitLimit: false,
    practices: {},
    judgeable: true,
    ...over,
    trouble: reasons.length > 0,
    troubleReasons: reasons,
  };
}
