export const CONFORMAL_MIN_CALIBRATION = 30;

export const CONFORMAL_RANK_FLOAT_GUARD = 1e-12;

export interface ConformalCalibration {

  predicted: number;

  realized: number;
}

export interface ConformalHalfWidth {

  halfWidth: number;

  epsilon: number;

  coverageTarget: number;

  nCalibration: number;

  quantileRank: number;

  note: string;
}

export function splitConformalHalfWidth(
  calibration: ConformalCalibration[],
  epsilon: number,
): ConformalHalfWidth | null {
  if (!Array.isArray(calibration)) return null;
  if (typeof epsilon !== "number" || !Number.isFinite(epsilon)) return null;
  if (epsilon <= 0 || epsilon >= 1) return null;

  const residuals: number[] = [];
  for (const entry of calibration) {
    if (entry == null || typeof entry !== "object") continue;
    const { predicted, realized } = entry as ConformalCalibration;
    if (typeof predicted !== "number" || !Number.isFinite(predicted)) continue;
    if (typeof realized !== "number" || !Number.isFinite(realized)) continue;
    residuals.push(Math.abs(realized - predicted));
  }

  const n = residuals.length;
  if (n < CONFORMAL_MIN_CALIBRATION) return null;

  const rawRank = (n + 1) * (1 - epsilon);
  const k = Math.ceil(rawRank - Math.abs(rawRank) * CONFORMAL_RANK_FLOAT_GUARD);
  if (!Number.isFinite(k) || k < 1 || k > n) {

    return null;
  }

  const sorted = [...residuals].sort((x, y) => x - y);
  const halfWidth = sorted[k - 1];

  const coverageTarget = 1 - epsilon;
  const note =
    `Split conformal (Vovk et al. 2005; Lei & Wasserman 2014): under exchangeability of the calibration errors and the next one, ` +
    `a future realization falls within point ± ${halfWidth} with probability at least ${(coverageTarget * 100).toFixed(1)}% — ` +
    `distribution-free, finite-sample, no model assumed. ` +
    `halfWidth is the rank-${k} of ${n} sorted |realized − predicted| (an order statistic, never interpolated); ` +
    `the guarantee expires if the error regime shifts (exchangeability breaks).`;

  return {
    halfWidth,
    epsilon,
    coverageTarget,
    nCalibration: n,
    quantileRank: k,
    note,
  };
}

export function conformalBand(
  point: number,
  halfWidth: number,
): { lower: number; upper: number } {
  return { lower: point - halfWidth, upper: point + halfWidth };
}

export interface ConformalCalibrationSelection {

  set: ConformalCalibration[];

  basis: "live" | "live+reconstructed";

  liveN: number;

  reconstructedN: number;

  note: string;
}

export function conformalCalibrationSelection(
  live: ConformalCalibration[] | null | undefined,
  reconstructed: ConformalCalibration[] | null | undefined,
): ConformalCalibrationSelection {
  const livePairs = Array.isArray(live)
    ? live.filter(
        (p) =>
          p != null &&
          typeof p.predicted === "number" &&
          Number.isFinite(p.predicted) &&
          typeof p.realized === "number" &&
          Number.isFinite(p.realized),
      )
    : [];
  const reconPairs = Array.isArray(reconstructed)
    ? reconstructed.filter(
        (p) =>
          p != null &&
          typeof p.predicted === "number" &&
          Number.isFinite(p.predicted) &&
          typeof p.realized === "number" &&
          Number.isFinite(p.realized),
      )
    : [];
  if (livePairs.length >= CONFORMAL_MIN_CALIBRATION) {
    return {
      set: livePairs,
      basis: "live",
      liveN: livePairs.length,
      reconstructedN: 0,
      note: `Calibrated on ${livePairs.length} matured live calls of this engine (the cleanest track record — the next error exchanges with the same serving path).`,
    };
  }
  const union = [...livePairs, ...reconPairs];
  if (union.length === 0) {
    return {
      set: [],
      basis: "live",
      liveN: 0,
      reconstructedN: 0,
      note: "No matured calibration pairs yet — no band can be drawn (never fabricated).",
    };
  }
  return {
    set: union,
    basis: "live+reconstructed",
    liveN: livePairs.length,
    reconstructedN: reconPairs.length,
    note:
      `Calibrated on ${union.length} matured pairs (${livePairs.length} live + ${reconPairs.length} walk-forward-reconstructed; ` +
      `reconstructions are PIT-bounded by the 45-day publication window, so their exchangeability claim is one step weaker than live calls' — stated here so the card never overclaims).`,
  };
}
