import { excessKurtosis, mean, percentile, skewness, stdev } from "./math";
import { inverseNormalCdf } from "./skill-score";

export const EVT_MIN_TAIL_OBS = 20;

const EVT_MIN_RETURNS_TOTAL = 40;

const EVT_MAX_THRESHOLD_PCT = 50;

const EVT_XI_MAX = 0.5;

const EVT_XI_MIN = -0.2;

const EVT_XI_ZERO_TOLERANCE = 1e-12;

const EVT_MIN_MOMENT_OBS = 20;

const EVT_CF_MIN_CONFIDENCE_PCT = 90;
const EVT_CF_MAX_CONFIDENCE_PCT = 99.9;

const EVT_CF_MAX_ABS_SKEW = 5;
const EVT_CF_MAX_ABS_KURTOSIS = 30;

const EVT_ES_MIN_CONFIDENCE_PCT = 50;
const EVT_ES_MAX_CONFIDENCE_PCT = 99.9;

export interface GpdTailFit {

  xi: number;

  beta: number;

  tailP90Pct: number;

  tailP99Pct: number;

  nExceedances: number;

  thresholdPct: number;

  method: "gpd-pot";
}

function finiteSeries(values: Array<number | null | undefined>): number[] {
  return (values ?? []).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
}

export function fitGpdTail(
  returnsPct: Array<number | null | undefined>,
  thresholdPct = 10,
): GpdTailFit | null {
  const thr = typeof thresholdPct === "number" && Number.isFinite(thresholdPct) ? thresholdPct : null;
  if (thr === null || thr <= 0 || thr > EVT_MAX_THRESHOLD_PCT) return null;

  const v = finiteSeries(returnsPct);
  const n = v.length;
  if (n < EVT_MIN_RETURNS_TOTAL) return null;

  const exceedances: number[] = [];
  for (const r of v) {
    const loss = -r;
    if (loss > thr) exceedances.push(loss - thr);
  }
  const ne = exceedances.length;
  if (ne < EVT_MIN_TAIL_OBS) return null;

  const m = mean(exceedances);
  const s = stdev(exceedances);

  if (m === null || m <= 0 || s === null || s <= 0) return null;
  const s2 = s * s;

  const xiRaw = 0.5 * (1 - (m * m) / s2);
  const xi = Math.min(EVT_XI_MAX, Math.max(EVT_XI_MIN, xiRaw));
  const beta = m * (1 - xi);

  const potLevel = (q: number): number => {
    const z = (n / ne) * (1 - q);
    const excess =
      Math.abs(xi) < EVT_XI_ZERO_TOLERANCE
        ? -beta * Math.log(z)
        : (beta / xi) * (Math.pow(z, -xi) - 1);
    return thr + excess;
  };

  return {
    xi,
    beta,
    tailP90Pct: -potLevel(0.9),
    tailP99Pct: -potLevel(0.99),
    nExceedances: ne,
    thresholdPct: thr,
    method: "gpd-pot",
  };
}

export function hillEstimator(losses: Array<number | null | undefined>, k?: number): number | null {
  const v = finiteSeries(losses);
  const n = v.length;
  if (n < 2) return null;
  for (const x of v) {
    if (x <= 0) return null;
  }
  let kk: number;
  if (typeof k === "number" && Number.isFinite(k)) {
    if (!Number.isInteger(k)) return null;
    kk = k;
  } else {
    kk = Math.floor(n / 10);
  }
  if (kk < 10 || kk >= n) return null;

  const s = [...v].sort((a, b) => b - a);
  const xk1 = s[kk];
  let sum = 0;
  for (let i = 0; i < kk; i++) sum += Math.log(s[i] / xk1);
  return sum / kk;
}

export function cornishFisherVaRPct(
  returnsPct: Array<number | null | undefined>,
  confidencePct = 99,
): number | null {
  const conf = typeof confidencePct === "number" && Number.isFinite(confidencePct) ? confidencePct : null;
  if (conf === null) return null;
  if (conf <= EVT_CF_MIN_CONFIDENCE_PCT || conf > EVT_CF_MAX_CONFIDENCE_PCT) return null;

  const v = finiteSeries(returnsPct);
  if (v.length < EVT_MIN_MOMENT_OBS) return null;

  const mu = mean(v);
  const sigma = stdev(v);
  const S = skewness(v);
  const K = excessKurtosis(v);
  if (mu === null || sigma === null || S === null || K === null) return null;
  if (Math.abs(S) > EVT_CF_MAX_ABS_SKEW || Math.abs(K) > EVT_CF_MAX_ABS_KURTOSIS) return null;

  const alpha = 1 - conf / 100;
  const z = inverseNormalCdf(alpha);
  const zCf =
    z +
    ((z * z - 1) * S) / 6 +
    ((z * z * z - 3 * z) * K) / 24 -
    ((2 * z * z * z - 5 * z) * S * S) / 36;
  return mu + zCf * sigma;
}

export function expectedShortfallPct(
  returnsPct: Array<number | null | undefined>,
  confidencePct = 97.5,
): number | null {
  const conf = typeof confidencePct === "number" && Number.isFinite(confidencePct) ? confidencePct : null;
  if (conf === null) return null;
  if (conf <= EVT_ES_MIN_CONFIDENCE_PCT || conf > EVT_ES_MAX_CONFIDENCE_PCT) return null;

  const v = finiteSeries(returnsPct);
  if (v.length < EVT_MIN_MOMENT_OBS) return null;

  const q = percentile(v, 100 - conf);
  if (q === null) return null;
  const below: number[] = [];
  for (const x of v) {
    if (x < q) below.push(x);
  }
  if (below.length === 0) return null;
  const es = mean(below);
  if (es === null) return null;
  return es;
}
