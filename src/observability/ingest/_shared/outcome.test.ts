import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../../session-trace.js';
import { inferOutcome } from './outcome.js';

const source = { kind: 'omp-session' as const, file: 'session.jsonl' };
const user: SessionEvent = { kind: 'user_message', seq: 0, source, text: 'Work' };
const agent: SessionEvent = { kind: 'agent_message', seq: 1, source, text: 'Done' };
const interrupt: SessionEvent = { kind: 'interrupt', seq: 1, source, initiator: 'user' };
const error: SessionEvent = { kind: 'error', seq: 1, source, errorClass: 'network', message: 'Error', fatal: true };
const call: SessionEvent = { kind: 'tool_call', seq: 1, source, callId: 'call', toolName: 'read', args: {} };
const success: SessionEvent = { kind: 'tool_result', seq: 2, source, callId: 'call', ok: true };
const failure: SessionEvent = { kind: 'tool_result', seq: 2, source, callId: 'call', ok: false };
const change: SessionEvent = { kind: 'file_change', seq: 2, source, action: 'edit', path: 'file.ts' };
const context = { sawInterrupt: false, sawFatalError: false };

describe('inferOutcome', () => {
  it('treats fresh sessions as running before other rules', () => {
    expect(inferOutcome([user, interrupt], { ...context, mtime: new Date() })).toBe('running');
  });

  it('only treats the last interrupt as terminal when no progress follows', () => {
    for (const progress of [agent, success, change]) {
      expect(inferOutcome([user, interrupt, progress], { ...context, sawInterrupt: true })).toBe('completed');
    }
    expect(inferOutcome([user, interrupt, agent, interrupt], context)).toBe('interrupted');
    expect(inferOutcome([user, interrupt, failure], context)).toBe('interrupted');
    expect(inferOutcome([user], { ...context, sawInterrupt: true })).toBe('interrupted');
  });

  it('distinguishes recovered fatal errors from terminal errors and legacy flags', () => {
    for (const progress of [agent, success, change]) {
      expect(inferOutcome([user, error, progress], { ...context, sawFatalError: true })).toBe('completed');
    }
    expect(inferOutcome([user, error], context)).toBe('errored');
    expect(inferOutcome([user, error, agent, error], context)).toBe('errored');
    expect(inferOutcome([user, agent], { ...context, sawFatalError: true })).toBe('errored');
    expect(inferOutcome([user, { ...error, fatal: false }], { ...context, sawFatalError: true })).toBe('completed');
  });

  it('only gives up on unmatched calls without later progress or user messages', () => {
    for (const later of [agent, success, change, user]) {
      expect(inferOutcome([user, call, later], context)).toBe('completed');
    }
    expect(inferOutcome([user, call], context)).toBe('gave_up');
    expect(inferOutcome([user, call, agent, { ...call, callId: 'later' }], context)).toBe('gave_up');
    expect(inferOutcome([user, call, failure], context)).toBe('completed');
  });

  it('retains trailing failure and empty stream rules', () => {
    expect(inferOutcome([user, failure, failure, failure], context)).toBe('errored');
    expect(inferOutcome([], context)).toBe('unknown');
  });
});
