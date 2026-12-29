import { describe, expect, it } from 'vitest';
import { dominantModel, providerForModel } from './labels.js';

describe('model labels', () => {
  it('ignores empty and synthetic models, and resolves ties by first appearance', () => {
    expect(dominantModel([undefined, '', '<synthetic>', 'gpt-a', 'claude-b', 'claude-b', 'gpt-a'])).toBe('gpt-a');
    expect(dominantModel(['', '<synthetic>'])).toBeUndefined();
  });

  it.each([
    ['claude-sonnet', 'anthropic'], ['gpt-4', 'openai'], ['o3-mini', 'openai'],
    ['codex-mini', 'openai'], ['gemini-pro', 'google'], ['other', undefined],
  ])('recognizes provider for %s', (model, provider) => {
    expect(providerForModel(model)).toBe(provider);
  });
});
