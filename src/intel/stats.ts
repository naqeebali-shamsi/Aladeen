import type { EvidenceCheck, Rate } from './types.js';

export function wilson(hits: number, total: number, z = 1.96): { low: number; high: number } {
  if (total === 0) return { low: 0, high: 1 };
  const p = hits / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total)) / denominator;
  return { low: hits === 0 ? 0 : Math.max(0, center - margin), high: hits === total ? 1 : Math.min(1, center + margin) };
}

export function fisherExact(aHits: number, aTotal: number, bHits: number, bTotal: number): number {
  const n = aTotal + bTotal;
  const hits = aHits + bHits;
  const logFact = [0];
  for (let i = 1; i <= n; i++) logFact.push(logFact[i - 1]! + Math.log(i));
  const choose = (n0: number, k: number): number => logFact[n0]! - logFact[k]! - logFact[n0 - k]!;
  const logProbability = (x: number): number => choose(aTotal, x) + choose(bTotal, hits - x) - choose(n, hits);
  const observed = logProbability(aHits);
  let sum = 0;
  for (let x = Math.max(0, hits - bTotal); x <= Math.min(aTotal, hits); x++) {
    const p = logProbability(x);
    if (p <= observed + 1e-10) sum += Math.exp(p);
  }
  return Math.min(1, sum);
}

// Acklam's inverse standard normal approximation.
function normalQuantile(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425 || p > 0.97575) {
    const q = Math.sqrt(-2 * Math.log(p < 0.5 ? p : 1 - p));
    const value = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
    return p < 0.5 ? value : -value;
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

export function sessionsNeeded(p1: number, p2: number, opts: { alpha?: number; power?: number } = {}): number | null {
  if (p1 === p2) return null;
  const mean = (p1 + p2) / 2;
  const zAlpha = normalQuantile(1 - (opts.alpha ?? 0.05) / 2);
  const zPower = normalQuantile(opts.power ?? 0.8);
  return Math.ceil((zAlpha * Math.sqrt(2 * mean * (1 - mean)) + zPower * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2);
}

export function shrinkRate(hits: number, total: number, priorRate: number, strength = 20): number {
  return (hits + priorRate * strength) / (total + strength);
}

export function holm(pValues: number[]): number[] {
  const sorted = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const result = new Array<number>(pValues.length);
  let previous = 0;
  sorted.forEach(({ p, i }, rank) => { previous = Math.max(previous, Math.min(1, p * (sorted.length - rank))); result[i] = previous; });
  return result;
}

export function benjaminiHochberg(pValues: number[]): number[] {
  const sorted = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const result = new Array<number>(pValues.length);
  let next = 1;
  for (let rank = sorted.length - 1; rank >= 0; rank--) {
    const item = sorted[rank]!;
    next = Math.min(next, item.p * sorted.length / (rank + 1));
    result[item.i] = next;
  }
  return result;
}

export function precisionAtK(ranked: string[], relevant: ReadonlySet<string>, k: number): number {
  if (k <= 0) return 0;
  return ranked.slice(0, k).filter((item, index, all) => all.indexOf(item) === index && relevant.has(item)).length / k;
}
export function recallAtK(ranked: string[], relevant: ReadonlySet<string>, k: number): number {
  if (relevant.size === 0 || k <= 0) return 0;
  return new Set(ranked.slice(0, k).filter(item => relevant.has(item))).size / relevant.size;
}
export function ndcgAtK(ranked: string[], gains: ReadonlyMap<string, number>, k: number): number {
  if (k <= 0) return 0;
  const discount = (gain: number, i: number): number => gain / Math.log2(i + 2);
  const ideal = [...gains.values()].sort((a, b) => b - a).slice(0, k).reduce((sum, gain, i) => sum + discount(gain, i), 0);
  if (ideal === 0) return 0;
  const seen = new Set<string>();
  const actual = ranked.slice(0, k).reduce((sum, item, i) => {
    if (seen.has(item)) return sum;
    seen.add(item);
    return sum + discount(gains.get(item) ?? 0, i);
  }, 0);
  return actual / ideal;
}

export function jensenShannon(a: Record<string, number>, b: Record<string, number>): number {
  const totalA = Object.values(a).reduce((sum, n) => sum + n, 0);
  const totalB = Object.values(b).reduce((sum, n) => sum + n, 0);
  if (totalA === 0 || totalB === 0) return 0;
  let result = 0;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = (a[key] ?? 0) / totalA;
    const q = (b[key] ?? 0) / totalB;
    const m = (p + q) / 2;
    if (p > 0) result += p * Math.log2(p / m) / 2;
    if (q > 0) result += q * Math.log2(q / m) / 2;
  }
  return Math.max(0, Math.min(1, result));
}

export interface Stratum { aHits: number; aTotal: number; bHits: number; bTotal: number }

// Complementary error function approximation, with absolute error below 1.3e-7.
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const value = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? value : 2 - value;
}

export function mantelHaenszel(strata: Stratum[]): { riskDifference: number | null; pValue: number | null; usedSessions: number } {
  let weightedDifference = 0;
  let weights = 0;
  let deviation = 0;
  let variance = 0;
  let usedSessions = 0;
  for (const s of strata) {
    if (s.aTotal === 0 || s.bTotal === 0) continue;
    const n = s.aTotal + s.bTotal;
    const hits = s.aHits + s.bHits;
    const weight = s.aTotal * s.bTotal / n;
    weights += weight;
    weightedDifference += weight * (s.bHits / s.bTotal - s.aHits / s.aTotal);
    deviation += s.bHits - s.bTotal * hits / n;
    variance += s.aTotal * s.bTotal * hits * (n - hits) / (n * n * (n - 1));
    usedSessions += n;
  }
  return { riskDifference: weights ? weightedDifference / weights : null, pValue: variance > 0 ? erfc(Math.max(0, Math.abs(deviation) - 0.5) / Math.sqrt(2 * variance)) : weights ? 1 : null, usedSessions };
}

export function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
export function rate(r: Rate): number | null { return r.total ? r.hits / r.total : null; }

export function compareRates(a: Rate, b: Rate, opts: { minPerSide?: number; pValue?: number; targetRelativeChange?: number } = {}): EvidenceCheck {
  const rateA = rate(a);
  const rateB = rate(b);
  const difference = rateA === null || rateB === null ? null : rateB - rateA;
  const needed = rateA ? sessionsNeeded(rateA, rateA * (1 - (opts.targetRelativeChange ?? 0.5))) : null;
  const pValue = rateA === null || rateB === null ? null : opts.pValue ?? fisherExact(a.hits, a.total, b.hits, b.total);
  let status: EvidenceCheck['status'] = 'not-enough-evidence';
  if (a.total >= (opts.minPerSide ?? 10) && b.total >= (opts.minPerSide ?? 10)) {
    if (pValue !== null && pValue < 0.05) status = 'supported';
    else if (needed !== null && a.total >= needed && b.total >= needed) status = 'no-difference';
  }
  const counts = `${a.hits}/${a.total} in the first group and ${b.hits}/${b.total} in the second group`;
  const reason = status === 'supported' ? `A difference is supported (${counts}).` : status === 'no-difference' ? `No difference detected at the target size (${counts}).` : `Not enough evidence yet (${counts})${needed === null ? '.' : `; ${needed} sessions per side are needed for the target change.`}`;
  return { status, a, b, difference, pValue, sessionsNeededPerSide: needed, reason };
}
