import { describe, expect, it } from 'vitest';
import { describePattern } from './patterns.js';

describe('describePattern', () => {
  it.each([
    ['error-storm|timeout', 'repeated timeout errors'],
    ['edit-loop|App.tsx', 'App.tsx edited over and over'],
    ['repeated-tool-failure|bash|tool_error', 'bash failing repeatedly (tool error)'],
    ['correction-followup', 'you had to correct the agent'],
    ['vague-opening-ask', 'opening request was unclear'],
    ['multi-intent-ask', 'several requests at once'],
    ['interrupt-mid-action', 'you stopped the agent mid-action'],
    ['completed-but-thrashed', 'finished, but with many failures'],
    ['unknown|value', 'unknown|value'],
    ['edit-loop', 'edit-loop'],
  ])('describes %s', (key, expected) => {
    expect(describePattern(key)).toBe(expected);
  });
});
