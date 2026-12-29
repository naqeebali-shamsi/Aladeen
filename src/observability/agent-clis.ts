// Canonical `agentCli.name` values an ingester may emit. Lesson review and
// recurrence measurement refuse evidence from any other name.
export const AGENT_CLIS = [
  'claude-code', 'opencode', 'codex', 'openclaw', 'aladeen',
  'omp', 'cursor', 'gemini-cli', 'chatgpt',
] as const;

export const KNOWN_AGENT_CLIS: ReadonlySet<string> = new Set(AGENT_CLIS);
