export function describePattern(key: string): string {
  const parts = key.split('|');
  if (parts.length === 2 && parts[1]) {
    if (parts[0] === 'error-storm') return `repeated ${parts[1].replace(/_/g, ' ').replace(/ error$/, '')} errors`;
    if (parts[0] === 'edit-loop') return `${parts[1]} edited over and over`;
  }
  if (parts.length === 3 && parts[0] === 'repeated-tool-failure' && parts[1] && parts[2]) {
    return `${parts[1]} failing repeatedly (${parts[2].replace(/_/g, ' ')})`;
  }
  switch (key) {
    case 'correction-followup': return 'you had to correct the agent';
    case 'vague-opening-ask': return 'opening request was unclear';
    case 'multi-intent-ask': return 'several requests at once';
    case 'interrupt-mid-action': return 'you stopped the agent mid-action';
    case 'completed-but-thrashed': return 'finished, but with many failures';
    default: return key;
  }
}
