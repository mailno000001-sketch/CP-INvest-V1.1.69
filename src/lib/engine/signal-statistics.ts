import { mean, sampleStdev } from "./math";

export const NW_DEFAULT_MAX_LAG = 5;

export const BH_DEFAULT_Q = 0.1;

const ESS_MIN_N = 10;

const NW_MIN_N = 8;

const PAIRED_T_MIN_N = 5;

const ESS_RHO_BAR_CLAMP = 0.99;

const NW_S_RELATIVE_EPSILON = 1e-12;

const AS_P = 0.3275911;
const AS_A1 = 0.254829592;
const AS_A2 = -0.284496736;
const AS_A3 = 1.421413741;
const AS_A4 = -1.453152027;
const AS_A5 = 1.061405429;

const BINOMIAL_MIN_N = 10;

function fin(x: number | null | undefined): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function finiteValues(values: Array<number | null | undefined>): number[] {
  const out: number[] = [];
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  }
  return out;
}

function populationLagCovariance(x: number[], l: number, xBar: number): number {
  let sum = 0;
  for (let t = l; t < x.length; t++) {
    sum += (x[t] - xBar) * (x[t - l] - xBar);
  }
  return sum / (x.length - l);
}

export function effectiveSampleSize(
  values: Array<number | null | undefined>,
  maxLag = NW_DEFAULT_MAX_LAG,
): number | null {
  const x = finiteValues(values);
  const n = x.length;
  if (n < ESS_MIN_N) return null;
  if (!Number.isFinite(maxLag) || maxLag < 1) return null;
  const lagLimit = Math.min(Math.floor(maxLag), n - 1);

  const xBar = x.reduce((s, v) => s + v, 0) / n;
  const gamma0 = x.reduce((s, v) => s + (v - xBar) * (v - xBar), 0) / n;
  if (gamma0 <= 0) return null;

  let rhoSum = 0;
  let lagCount = 0;
  for (let l = 1; l <= lagLimit; l++) {
    rhoSum += populationLagCovariance(x, l, xBar) / gamma0;
    lagCount++;
  }
  if (lagCount === 0) return null;
  const rhoBar = Math.max(-ESS_RHO_BAR_CLAMP, Math.min(ESS_RHO_BAR_CLAMP, rhoSum / lagCount));

  return (n * (1 - rhoBar)) / (1 + rhoBar);
}

export function neweyWestTStat(
  icSeries: Array<number | null | undefined>,
  maxLag?: number,
): {
  tStat: number;
  se: number;
  nEff: number;
  meanIc: number;
  n: number;
} | null {
  const x = finiteValues(icSeries);
  const n = x.length;
  if (n < NW_MIN_N) return null;

  let L: number;
  if (maxLag === undefined) {
    L = Math.max(1, Math.floor(4 * Math.pow(n / 100, 2 / 9)));
  } else {
    if (!Number.isFinite(maxLag) || maxLag < 1) return null;
    L = Math.floor(maxLag);
  }
  L = Math.min(L, n - 1);

  const xBar = x.reduce((s, v) => s + v, 0) / n;
  const gamma0 = x.reduce((s, v) => s + (v - xBar) * (v - xBar), 0) / n;
  if (gamma0 <= 0) return null;

  let S = gamma0;
  for (let l = 1; l <= L; l++) {
    const w = 1 - l / (L + 1);
    S += 2 * w * populationLagCovariance(x, l, xBar);
  }
  if (S <= 0 || S < gamma0 * NW_S_RELATIVE_EPSILON) return null;

  const se = Math.sqrt(S / n);
  const t = xBar / se;
  const nEff = effectiveSampleSize(x, L) ?? n;

  return { tStat: t, se, nEff, meanIc: xBar, n };
}

export function benjaminiHochberg(input: {
  pValues: Array<number | null | undefined>;
  q?: number;
}): {
  rejected: boolean[];
  threshold: number | null;
  anyRejected: boolean;
  m: number;
} | null {

  let q: number;
  if (input.q === undefined || input.q === null) {
    q = BH_DEFAULT_Q;
  } else {
    if (!Number.isFinite(input.q) || input.q <= 0 || input.q >= 1) return null;
    q = input.q;
  }

  const valid: Array<{ p: number; index: number }> = [];
  for (let i = 0; i < input.pValues.length; i++) {
    const p = fin(input.pValues[i]);
    if (p !== null && p >= 0 && p <= 1) valid.push({ p, index: i });
  }
  const m = valid.length;
  if (m === 0) return null;

  const sorted = [...valid].sort((a, b) => a.p - b.p || a.index - b.index);

  let bestI = 0;
  for (let i = 1; i <= m; i++) {
    if (sorted[i - 1].p <= (i / m) * q) bestI = i;
  }

  const rejected = new Array<boolean>(input.pValues.length).fill(false);
  let threshold: number | null = null;
  if (bestI > 0) {
    threshold = sorted[bestI - 1].p;
    for (const v of valid) {
      if (v.p <= threshold) rejected[v.index] = true;
    }
  }

  return {
    rejected,
    threshold,
    anyRejected: rejected.some((r) => r),
    m,
  };
}

export function expectedCalibrationError(
  bins: Array<{ predictedP: number | null; empiricalP: number | null; n: number | null }>,
): number | null {
  const valid: Array<{ predicted: number; empirical: number; n: number }> = [];
  for (const bin of bins) {
    const predicted = fin(bin.predictedP);
    const empirical = fin(bin.empiricalP);
    const n = fin(bin.n);
    if (predicted === null || empirical === null || n === null) continue;
    if (n < 0) continue;
    valid.push({
      predicted: Math.max(0, Math.min(1, predicted)),
      empirical: Math.max(0, Math.min(1, empirical)),
      n,
    });
  }
  const N = valid.reduce((s, b) => s + b.n, 0);
  if (N <= 0) return null;
  return valid.reduce((s, b) => s + (b.n / N) * Math.abs(b.predicted - b.empirical), 0);
}

export function pairedTTest(differences: Array<number | null | undefined>): {
  t: number;
  df: number;
  meanDiff: number;
  se: number;
} | null {
  const x = finiteValues(differences);
  const n = x.length;
  if (n < PAIRED_T_MIN_N) return null;
  const m = mean(x);
  const s = sampleStdev(x);
  if (m === null || s === null || s <= 0) return null;
  const se = s / Math.sqrt(n);
  return { t: m / se, df: n - 1, meanDiff: m, se };
}

export function normalCdf(x: number): number {

  const u = x / Math.SQRT2;
  const sign = u < 0 ? -1 : 1;
  const au = Math.abs(u);
  const t = 1 / (1 + AS_P * au);
  const poly = ((((AS_A5 * t + AS_A4) * t + AS_A3) * t + AS_A2) * t + AS_A1) * t;
  const erf = sign * (1 - poly * Math.exp(-au * au));
  return 0.5 * (1 + erf);
}

export function twoSidedPValueFromT(tStat: number): number {
  const p = 2 * (1 - normalCdf(Math.abs(tStat)));
  return Math.max(0, Math.min(1, p));
}

export function binomialZTest(input: {
  hits: number;
  n: number;
  p0?: number;
}): {
  z: number;
  pValue: number;
  hitRate: number;
} | null {
  const hits = fin(input.hits);
  const n = fin(input.n);
  const p0 = fin(input.p0 ?? 0.5);
  if (hits === null || n === null || p0 === null) return null;
  if (n < BINOMIAL_MIN_N) return null;
  if (hits < 0 || hits > n) return null;
  if (p0 <= 0 || p0 >= 1) return null;

  const pHat = hits / n;
  const step = 1 / (2 * n);
  const pHatCorrected = pHat > p0 ? pHat - step : pHat < p0 ? pHat + step : pHat;
  const se = Math.sqrt((p0 * (1 - p0)) / n);
  const z = (pHatCorrected - p0) / se;
  return { z, pValue: twoSidedPValueFromT(z), hitRate: pHat };
}
