import type { SessionEvent, SessionOutcome } from '../../session-trace.js';

// Shared outcome inference in event order. Fresh sessions are running.
// An interrupt or fatal error ends the session only if no progress follows;
// context flags are fallbacks when their corresponding events are absent.
// Trailing tool failures still indicate an error. An unmatched tool call
// indicates giving up only if neither progress nor a user message follows.
// Otherwise, user messages or tool calls indicate completion; empty streams
// remain unknown.

export interface OutcomeContext {
  sawFatalError: boolean;
  sawInterrupt: boolean;
  // Modification time of the source artifact. If recent (< 5 min), the
  // session is treated as still in progress regardless of trailing events.
  mtime?: Date;
}

export function inferOutcome(events: SessionEvent[], ctx: OutcomeContext): SessionOutcome {
  if (ctx.mtime && Date.now() - ctx.mtime.getTime() < 5 * 60 * 1000) {
    return 'running';
  }
  let lastProgress = -1;
  let lastUserMessage = -1;
  let lastInterrupt = -1;
  let lastFatalError = -1;
  let sawErrorEvent = false;
  const openCalls = new Map<string, number>();
  for (const [index, event] of events.entries()) {
    if (event.kind === 'agent_message' || event.kind === 'file_change'
      || (event.kind === 'tool_result' && event.ok)) lastProgress = index;
    if (event.kind === 'user_message') lastUserMessage = index;
    else if (event.kind === 'interrupt') lastInterrupt = index;
    else if (event.kind === 'error') {
      sawErrorEvent = true;
      if (event.fatal) lastFatalError = index;
    } else if (event.kind === 'tool_call') openCalls.set(event.callId, index);
    else if (event.kind === 'tool_result') openCalls.delete(event.callId);
  }

  if (lastInterrupt >= 0 ? lastInterrupt > lastProgress : ctx.sawInterrupt) return 'interrupted';
  if (lastFatalError > lastProgress || (!sawErrorEvent && ctx.sawFatalError)) return 'errored';

  const toolResults = events.filter(
    (e): e is Extract<SessionEvent, { kind: 'tool_result' }> => e.kind === 'tool_result',
  );
  if (toolResults.length > 0) {
    const tail = toolResults.slice(-5);
    const fails = tail.filter((r) => !r.ok).length;
    const lastResult = toolResults[toolResults.length - 1];
    if (tail.length >= 3 && fails / tail.length >= 0.8 && !lastResult.ok) {
      return 'errored';
    }
  }

  for (const index of openCalls.values()) {
    if (index > lastProgress && index > lastUserMessage) return 'gave_up';
  }

  if (events.some((e) => e.kind === 'user_message' || e.kind === 'tool_call')) {
    return 'completed';
  }
  return 'unknown';
}
