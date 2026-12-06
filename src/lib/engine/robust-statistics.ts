import { clamp, mean, median, percentile, stdev } from "./math";

export const MAD_CONSISTENCY_CONSTANT = 1.4826;

export const HUBER_K_DEFAULT = 1.345;

export const HUBER_MAX_ITER = 20;

export const HUBER_CONVERGENCE = 1e-9;

export const TUKEY_K_DEFAULT = 1.5;

export const TRIM_MAX_PCT = 45;

const MIN_FINITE_N = 3;

function finiteList(values: Array<number | null | undefined>): number[] {
  return values.filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
}

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

export function winsorize(
  values: Array<number | null | undefined>,
  loPct = 5,
  hiPct = 95
): number[] {
  const v = finiteList(values);
  if (v.length < MIN_FINITE_N) return [];

  const lo = Math.min(clamp(loPct, 0, 100), clamp(hiPct, 0, 100));
  const hi = Math.max(clamp(loPct, 0, 100), clamp(hiPct, 0, 100));
  const loBound = percentile(v, lo);
  const hiBound = percentile(v, hi);
  if (loBound === null || hiBound === null) return [];
  return v.map((x) => clamp(x, loBound, hiBound));
}

export function tukeyFences(
  values: Array<number | null | undefined>,
  k = TUKEY_K_DEFAULT
): { lo: number; hi: number } | null {
  const v = finiteList(values);
  if (v.length < 4) return null;
  const q1 = percentile(v, 25);
  const q3 = percentile(v, 75);
  if (q1 === null || q3 === null) return null;
  const iqr = q3 - q1;

  const kk = finiteOrNull(k) !== null && k > 0 ? k : TUKEY_K_DEFAULT;
  return { lo: q1 - kk * iqr, hi: q3 + kk * iqr };
}

export function trimmedMean(
  values: Array<number | null | undefined>,
  trimPct = 10
): number | null {
  const v = finiteList(values);
  if (v.length < MIN_FINITE_N) return null;
  const pct = clamp(finiteOrNull(trimPct) ?? 0, 0, TRIM_MAX_PCT);
  const s = [...v].sort((a, b) => a - b);
  const cut = Math.floor((s.length * pct) / 100);
  const kept = s.slice(cut, s.length - cut);
  if (kept.length === 0) return null;
  return mean(kept);
}

export function madScale(values: Array<number | null | undefined>): number | null {
  const v = finiteList(values);
  if (v.length < MIN_FINITE_N) return null;
  const med = median(v);
  if (med === null) return null;
  const devs = v.map((x) => Math.abs(x - med));
  const mad = median(devs);
  if (mad === null || mad <= 0) return null;
  return MAD_CONSISTENCY_CONSTANT * mad;
}

export function huberLocation(
  values: Array<number | null | undefined>,
  k = HUBER_K_DEFAULT,
  maxIter = HUBER_MAX_ITER
): number | null {
  const v = finiteList(values);
  if (v.length < MIN_FINITE_N) return null;
  const kk = finiteOrNull(k) !== null && k > 0 ? k : HUBER_K_DEFAULT;
  const iters = Number.isFinite(maxIter) && maxIter >= 1 ? Math.floor(maxIter) : HUBER_MAX_ITER;

  let mu = median(v);
  if (mu === null) return null;
  let s = madScale(v);
  if (s === null) {

    s = stdev(v);
  }
  if (s === null || s <= 0) return null;

  for (let t = 0; t < iters; t++) {
    let sumWx = 0;
    let sumW = 0;
    for (const x of v) {
      const z = (x - mu) / s;
      const w = Math.abs(z) <= kk ? 1 : kk / Math.abs(z);
      sumWx += w * x;
      sumW += w;
    }
    if (sumW <= 0) return null;
    const next = sumWx / sumW;
    const delta = Math.abs(next - mu);
    mu = next;
    if (delta < HUBER_CONVERGENCE) break;
  }
  return mu;
}

export function decayWeights(
  agesDays: Array<number | null | undefined>,
  halfLifeDays: number
): number[] {
  const useDecay = finiteOrNull(halfLifeDays) !== null && halfLifeDays > 0;
  return agesDays.map((age) => {
    if (!useDecay) return 1;
    const a = finiteOrNull(age);
    if (a === null || a <= 0) return 1;
    return clamp(Math.pow(2, -a / halfLifeDays), 0, 1);
  });
}

export function decayWeightedMean(
  values: Array<number | null | undefined>,
  agesDays: Array<number | null | undefined>,
  halfLifeDays: number
): number | null {
  if (values.length !== agesDays.length) return null;
  const weights = decayWeights(agesDays, halfLifeDays);
  let sumWx = 0;
  let sumW = 0;
  for (let i = 0; i < values.length; i++) {
    const x = finiteOrNull(values[i]);
    const age = finiteOrNull(agesDays[i]);
    if (x === null || age === null) continue;
    const w = weights[i];
    sumWx += w * x;
    sumW += w;
  }
  if (sumW <= 0) return null;
  return sumWx / sumW;
}

export function robustZ(
  value: number | null | undefined,
  values: Array<number | null | undefined>
): number | null {
  const x = finiteOrNull(value);
  const v = finiteList(values);
  if (x === null || v.length < MIN_FINITE_N) return null;
  const med = median(v);
  const s = madScale(v);
  if (med === null || s === null || s <= 0) return null;
  return (x - med) / s;
}
