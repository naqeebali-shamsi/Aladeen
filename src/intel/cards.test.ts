import { describe, expect, it } from 'vitest';
import { makeFacts } from './__fixtures__/facts.js';
import { buildCards, WorkflowCardSchema } from './cards.js';

describe('workflow cards', () => {
  it('uses only judgeable human sessions with an applicable practice and coarsens counts', () => {
    const facts = [
      ...Array.from({ length: 14 }, (_, i) => makeFacts({ practices: { 'names-file': true }, trouble: i < 8 })),
      ...Array.from({ length: 12 }, (_, i) => makeFacts({ practices: { 'names-file': false }, trouble: i < 11 })),
      makeFacts({ practices: { 'names-file': true }, initiator: 'script', trouble: true }),
      makeFacts({ practices: { 'names-file': true }, parentSessionId: 'parent', trouble: true }),
      makeFacts({ practices: { 'names-file': false }, judgeable: false, trouble: true }),
      makeFacts({ practices: {} }),
    ];
    expect(buildCards(facts)).toEqual([]);
    expect(buildCards(facts, { minPerSide: 10 })).toEqual([{ schemaVersion: '1', taskType: 'feature', practice: 'names-file', withPractice: { hits: 6, total: 10 }, withoutPractice: { hits: 9, total: 10 } }]);
    expect(buildCards(facts, { minPerSide: 13 })).toEqual([]);
  });

  it('preserves the rate gap when coarsening each side', () => {
    const facts = [
      ...Array.from({ length: 12 }, (_, i) => makeFacts({ practices: { 'names-file': true }, trouble: i < 4 })),
      ...Array.from({ length: 12 }, (_, i) => makeFacts({ practices: { 'names-file': false }, trouble: i < 5 })),
    ];
    const [card] = buildCards(facts, { minPerSide: 10 });
    expect(card.withPractice).toEqual({ hits: 3, total: 10 });
    expect(card.withoutPractice).toEqual({ hits: 4, total: 10 });
    expect(Math.abs((card.withoutPractice.hits / card.withoutPractice.total - card.withPractice.hits / card.withPractice.total) - 1 / 12)).toBeLessThan(0.03);
  });

  it('rejects unknown keys and invalid count relationships', () => {
    const card = { schemaVersion: '1', taskType: 'feature', practice: 'names-file', withPractice: { hits: 5, total: 10 }, withoutPractice: { hits: 0, total: 10 } };
    expect(WorkflowCardSchema.safeParse({ ...card, ask: 'not shareable' }).success).toBe(false);
    expect(WorkflowCardSchema.safeParse({ ...card, withPractice: { hits: 11, total: 10 } }).success).toBe(false);
    expect(WorkflowCardSchema.safeParse({ ...card, withPractice: { hits: 0, total: 100_001 } }).success).toBe(false);
    expect(WorkflowCardSchema.safeParse({ ...card, withoutPractice: { hits: 0.5, total: 10 } }).success).toBe(false);
    expect(WorkflowCardSchema.safeParse({ ...card, withPractice: { hits: 0, total: 10, extra: true } }).success).toBe(false);
  });
});
