import { clamp, linregTrend } from "./math";

export const OU_MIN_OBS = 8;

export interface OuFit {
  halfLifeYears: number;
  thetaPerYear: number;
  arCoef: number;
  arIntercept: number;
  r2: number;
  n: number;
}

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

export function fitOuFromSeries(
  series: Array<number | null | undefined>,
  periodsPerYear: number,
): OuFit | null {

  const pairs: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < series.length - 1; i++) {
    const x = finiteOrNull(series[i]);
    const y = finiteOrNull(series[i + 1]);
    if (x === null || y === null) continue;
    pairs.push({ x, y });
  }
  if (pairs.length < OU_MIN_OBS) return null;

  const ppy = finiteOrNull(periodsPerYear);
  if (ppy === null || ppy <= 0) return null;

  const fit = linregTrend(pairs);
  if (fit === null) return null;

  const b = fit.slope;
  if (b <= 0) return null;
  if (b >= 1) return null;

  const lnB = Math.log(b);
  const halfLifePeriods = Math.log(0.5) / lnB;
  const halfLifeYears = halfLifePeriods / ppy;
  const thetaPerYear = -lnB * ppy;

  return {
    halfLifeYears,
    thetaPerYear,
    arCoef: b,
    arIntercept: fit.intercept,
    r2: fit.r2,
    n: pairs.length,
  };
}

export function ouReversionFraction(
  halfLifeYears: number | null | undefined,
  horizonYears: number,
): number | null {
  const hl = finiteOrNull(halfLifeYears);
  const h = finiteOrNull(horizonYears);
  if (hl === null || hl <= 0) return null;
  if (h === null || h <= 0) return null;
  const fraction = 1 - Math.pow(2, -h / hl);
  return clamp(fraction, 0, 1);
}

export function halfLifeLabel(
  halfLifeYears: number | null | undefined,
): "SLOW" | "MODERATE" | "FAST" | null {
  const hl = finiteOrNull(halfLifeYears);
  if (hl === null || hl <= 0) return null;
  if (hl >= 3) return "SLOW";
  if (hl >= 1) return "MODERATE";
  return "FAST";
}
