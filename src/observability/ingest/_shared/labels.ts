export function dominantModel(models: Iterable<string | undefined>): string | undefined {
  const counts = new Map<string, number>();
  for (const model of models) {
    if (model && model !== '<synthetic>') counts.set(model, (counts.get(model) ?? 0) + 1);
  }
  let winner: string | undefined;
  let highest = 0;
  for (const [model, count] of counts) {
    if (count > highest) {
      winner = model;
      highest = count;
    }
  }
  return winner;
}

export function providerForModel(model: string | undefined): string | undefined {
  if (!model) return undefined;
  if (/^claude/i.test(model)) return 'anthropic';
  if (/^(?:gpt|o\d|codex)/i.test(model)) return 'openai';
  if (/^gemini/i.test(model)) return 'google';
  return undefined;
}
