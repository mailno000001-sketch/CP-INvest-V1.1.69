import { linregTrend, sampleStdev } from "./math";

export const KALMAN_PROCESS_VAR_RATIO = 0.25;

export const KALMAN_FALLBACK_OBS_VARIANCE = 1;

export const CONSENSUS_MIN_SNAPSHOTS = 3;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function finiteList(values: Array<number | null | undefined>): number[] {
  return values.filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
}

export function kalmanFilter1D(
  observations: Array<number | null | undefined>,
  opts?: { obsVariance?: number | null; processVariance?: number | null }
): { filtered: number[]; forecast: number; forecastStdev: number; gains: number[]; finalStdev: number } | null {
  const obs = finiteList(observations);
  if (obs.length < 2) return null;

  const obsVarOpt = opts ? finiteOrNull(opts.obsVariance) : null;
  let r: number;
  if (obsVarOpt !== null && obsVarOpt > 0) {
    r = obsVarOpt;
  } else {
    const sd = sampleStdev(obs);
    r = sd !== null && sd > 0 ? sd * sd : KALMAN_FALLBACK_OBS_VARIANCE;
  }

  const procVarOpt = opts ? finiteOrNull(opts.processVariance) : null;
  const q = procVarOpt !== null && procVarOpt > 0 ? procVarOpt : r * KALMAN_PROCESS_VAR_RATIO;

  let x = obs[0];
  let p = r;
  const filtered: number[] = [x];
  const gains: number[] = [1];

  for (let i = 1; i < obs.length; i++) {

    const pPred = p + q;

    const k = pPred / (pPred + r);
    x = x + k * (obs[i] - x);
    p = (1 - k) * pPred;
    filtered.push(x);
    gains.push(k);
  }

  const finalStdev = Math.sqrt(p);
  return {
    filtered,
    forecast: x,
    forecastStdev: finalStdev,
    gains,
    finalStdev,
  };
}

export function smoothConsensusTrajectory(
  snapshots: Array<{ dateMs: number | null; value: number | null }>
): { smoothedLatest: number; trendPerPeriod: number; forecastNext: number; uncertaintyStdev: number; n: number } | null {
  const usable = snapshots
    .map((s) => ({ dateMs: finiteOrNull(s.dateMs), value: finiteOrNull(s.value) }))
    .filter((s): s is { dateMs: number; value: number } => s.dateMs !== null && s.value !== null)
    .sort((a, b) => a.dateMs - b.dateMs);
  if (usable.length < CONSENSUS_MIN_SNAPSHOTS) return null;

  const kf = kalmanFilter1D(usable.map((s) => s.value));
  if (kf === null) return null;

  const trend = linregTrend(kf.filtered.map((y, x) => ({ x, y })));
  if (trend === null) return null;

  return {
    smoothedLatest: kf.filtered[kf.filtered.length - 1],
    trendPerPeriod: trend.slope,
    forecastNext: kf.filtered[kf.filtered.length - 1] + trend.slope,
    uncertaintyStdev: kf.forecastStdev,
    n: usable.length,
  };
}
