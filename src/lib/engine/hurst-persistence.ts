import { clamp, linregTrend, mean, stdev, variance } from "./math";

export const HURST_MIN_POINTS = 64;

export interface HurstFit {
  hurst: number;
  nWindows: number;
  logLogSlope: number;
  r2: number;
  n: number;
}

const MIN_WINDOW = 8;

const VR_Z_CRITICAL = 1.96;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

export function hurstExponent(logPrices: Array<number | null | undefined>): HurstFit | null {

  const xs: number[] = [];
  for (const v of logPrices) {
    const x = finiteOrNull(v);
    if (x !== null) xs.push(x);
  }
  const n = xs.length;
  if (n < HURST_MIN_POINTS) return null;

  let minV = xs[0];
  let maxV = xs[0];
  for (const x of xs) {
    if (x < minV) minV = x;
    if (x > maxV) maxV = x;
  }
  if (minV === maxV) return null;

  const points: Array<{ x: number; y: number }> = [];
  for (let size = MIN_WINDOW; size <= n / 2; size *= 2) {
    const nBlocks = Math.floor(n / size);
    const rsValues: number[] = [];
    for (let b = 0; b < nBlocks; b++) {
      const block = xs.slice(b * size, (b + 1) * size);
      const blockMean = mean(block);
      if (blockMean === null) continue;
      const s = stdev(block);
      if (s === null || s <= 0) continue;

      let z = 0;
      let zMin = 0;
      let zMax = 0;
      for (const x of block) {
        z += x - blockMean;
        if (z < zMin) zMin = z;
        if (z > zMax) zMax = z;
      }
      const r = zMax - zMin;
      rsValues.push(r / s);
    }
    const meanRs = mean(rsValues);
    if (meanRs === null || meanRs <= 0) continue;
    points.push({ x: Math.log(size), y: Math.log(meanRs) });
  }

  if (points.length < 3) return null;

  const fit = linregTrend(points);
  if (fit === null) return null;

  return {
    hurst: clamp(fit.slope, 0.05, 0.95),
    logLogSlope: fit.slope,
    nWindows: points.length,
    r2: fit.r2,
    n,
  };
}

export function varianceRatioTest(
  logPrices: Array<number | null | undefined>,
  q = 4,
): { vr: number; zStat: number; significant: boolean } | null {

  const returns: number[] = [];
  for (let i = 0; i < logPrices.length - 1; i++) {
    const a = finiteOrNull(logPrices[i]);
    const b = finiteOrNull(logPrices[i + 1]);
    if (a === null || b === null) continue;
    returns.push(b - a);
  }

  if (!Number.isFinite(q) || Math.floor(q) !== q || q < 2 || q > 32) return null;
  const n = returns.length;
  if (n < 4 * q) return null;

  const var1 = variance(returns);
  if (var1 === null || var1 <= 0) return null;

  const qSums: number[] = [];
  for (let i = 0; i + q <= n; i++) {
    let s = 0;
    for (let j = 0; j < q; j++) s += returns[i + j];
    qSums.push(s);
  }
  const varQ = variance(qSums);
  if (varQ === null || varQ < 0) return null;

  const vr = varQ / (q * var1);

  const zVariance = (2 * (2 * q - 1) * (q - 1)) / (3 * q * n);
  const zStat = (vr - 1) / Math.sqrt(zVariance);

  return { vr, zStat, significant: Math.abs(zStat) > VR_Z_CRITICAL };
}

export function persistenceVerdict(
  hurst: number | null | undefined,
): "TRENDING" | "MEAN-REVERTING" | "RANDOM-WALK-ISH" | null {
  const h = finiteOrNull(hurst);
  if (h === null) return null;
  if (h > 0.55) return "TRENDING";
  if (h < 0.45) return "MEAN-REVERTING";
  return "RANDOM-WALK-ISH";
}
