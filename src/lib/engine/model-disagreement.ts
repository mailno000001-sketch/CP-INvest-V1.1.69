import { clamp, mean, sampleStdev } from "./math";

export const DISAGREEMENT_MIN_METHODS = 3;

export const DISAGREEMENT_MAX_WIDENING = 0.5;

export interface MethodForecast {

  method: string;

  point: number;

  historicalSigma?: number | null;
}

export interface ForecastDisagreement {

  spread: number;

  crossSigma: number;

  meanPoint: number;

  disagreementIndex: number | null;

  uncertaintyMultiplier: number | null;

  methodCount: number;

  note: string;
}

export function forecastDisagreement(
  forecasts: MethodForecast[],
): ForecastDisagreement | null {
  if (!Array.isArray(forecasts)) return null;

  for (const entry of forecasts) {
    if (entry == null || typeof entry !== "object") continue;
    const sigma = (entry as MethodForecast).historicalSigma;
    if (sigma === undefined || sigma === null) continue;
    if (typeof sigma !== "number" || !Number.isFinite(sigma) || sigma <= 0) return null;
  }

  const points: number[] = [];
  const sigmas: number[] = [];
  for (const entry of forecasts) {
    if (entry == null || typeof entry !== "object") continue;
    const point = (entry as MethodForecast).point;
    if (typeof point !== "number" || !Number.isFinite(point)) continue;
    points.push(point);
    const sigma = (entry as MethodForecast).historicalSigma;
    if (typeof sigma === "number" && Number.isFinite(sigma) && sigma > 0) sigmas.push(sigma);
  }

  const methodCount = points.length;
  if (methodCount < DISAGREEMENT_MIN_METHODS) return null;

  let lo = points[0];
  let hi = points[0];
  for (const p of points) {
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  const spread = hi - lo;
  const crossSigma = sampleStdev(points);
  const meanPoint = mean(points);
  if (crossSigma === null || meanPoint === null) return null;

  let disagreementIndex: number | null = null;
  const meanSigma = sigmas.length > 0 ? mean(sigmas) : null;
  if (meanSigma !== null && meanSigma > 0) {
    disagreementIndex = crossSigma / meanSigma;
  }

  const capped = disagreementIndex !== null && disagreementIndex > 1;
  const uncertaintyMultiplier =
    disagreementIndex === null
      ? null
      : 1 + clamp(disagreementIndex, 0, 1) * DISAGREEMENT_MAX_WIDENING;

  const note =
    `Cross-method disagreement (Diether, Malloy & Scherbina 2002 — dispersion of opinion predicts lower future accuracy): ` +
    `${methodCount} methods, mean point ${meanPoint.toFixed(4)}, spread ${spread.toFixed(4)} (max − min), cross-σ ${crossSigma.toFixed(4)} (sample stdev). ` +
    (disagreementIndex === null
      ? `Disagreement index D is null — no method supplied a usable historical σ, and there is no honest scale to divide the spread by (no multiplier computed).`
      : `D = cross-σ ${crossSigma.toFixed(4)} ÷ mean historical σ ${meanSigma!.toFixed(4)} = ${disagreementIndex.toFixed(4)} (scale from ${sigmas.length} of ${methodCount} methods); ` +
        `uncertainty multiplier ${uncertaintyMultiplier!.toFixed(4)} = 1 + ${clamp(disagreementIndex, 0, 1).toFixed(4)} × ${DISAGREEMENT_MAX_WIDENING}` +
        (capped
          ? ` — D exceeds 1, the multiplier is CAPPED at ${(1 + DISAGREEMENT_MAX_WIDENING).toFixed(2)} (a pathological disagreement must not explode the band; the raw D above is the truth of its size).`
          : `.`));

  return {
    spread,
    crossSigma,
    meanPoint,
    disagreementIndex,
    uncertaintyMultiplier,
    methodCount,
    note,
  };
}
