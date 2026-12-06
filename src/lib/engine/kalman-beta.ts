import { mean, roundTo } from "./math";

export const KALMAN_BETA_MIN_OBS = 30;

const DEFAULT_DELTA = 1e-4;

const DEFAULT_OBS_VAR = 1e-3;

export interface KalmanBetaResult {
  betaSeries: Array<number | null>;
  betaFinal: number | null;
  betaMean: number | null;
  innovationVar: number | null;
  alphaFinal: number | null;
  nUsed: number;
  note: string;
}

export function kalmanBeta(
  marketReturns: number[],
  stockReturns: number[],
  opts?: { delta?: number; obsVar?: number },
): KalmanBetaResult {

  const abstain = (note: string, len: number, used: number): KalmanBetaResult => ({
    betaSeries: new Array<number | null>(len).fill(null),
    betaFinal: null,
    betaMean: null,
    innovationVar: null,
    alphaFinal: null,
    nUsed: used,
    note,
  });

  if (!Array.isArray(marketReturns) || !Array.isArray(stockReturns)) {
    return abstain("abstained — both inputs must be arrays of aligned per-bar returns", 0, 0);
  }
  const n = marketReturns.length;
  if (n !== stockReturns.length) {
    return abstain(
      `abstained — length mismatch: ${n} market bars vs ${stockReturns.length} stock bars; unaligned bars cannot form (r_market, r_stock) pairs`,
      n,
      0,
    );
  }

  const delta = opts?.delta ?? DEFAULT_DELTA;
  const obsVar = opts?.obsVar ?? DEFAULT_OBS_VAR;
  if (!Number.isFinite(delta) || delta < 0 || !Number.isFinite(obsVar) || obsVar <= 0) {
    return abstain(
      `abstained — delta must be a finite number ≥ 0 and obsVar a finite number > 0 (got delta ${String(
        opts?.delta,
      )}, obsVar ${String(opts?.obsVar)})`,
      n,
      0,
    );
  }

  let finitePairs = 0;
  for (let t = 0; t < n; t++) {
    if (Number.isFinite(marketReturns[t]) && Number.isFinite(stockReturns[t])) finitePairs++;
  }
  if (finitePairs < KALMAN_BETA_MIN_OBS) {
    return abstain(
      `abstained — ${finitePairs} finite aligned pairs < KALMAN_BETA_MIN_OBS (${KALMAN_BETA_MIN_OBS}); a beta tracked on fewer than ${KALMAN_BETA_MIN_OBS} pairs is the prior wearing a filter's clothes`,
      n,
      finitePairs,
    );
  }

  let x0 = 0;
  let x1 = 1;
  let p00 = 0.1;
  let p01 = 0;
  let p11 = 0.1;
  const betaSeries: Array<number | null> = new Array<number | null>(n).fill(null);
  const innovations: number[] = [];
  let betaFinal: number | null = null;
  let alphaFinal: number | null = null;

  for (let t = 0; t < n; t++) {
    const rm = marketReturns[t];
    const rs = stockReturns[t];
    if (!Number.isFinite(rm) || !Number.isFinite(rs)) continue;

    const c00 = p00 + delta;
    const c01 = p01;
    const c11 = p11 + delta;

    const e = rs - (x0 + x1 * rm);
    const s = c00 + 2 * c01 * rm + c11 * rm * rm + obsVar;
    if (!Number.isFinite(s) || s <= 0) continue;

    const k0 = (c00 + c01 * rm) / s;
    const k1 = (c01 + c11 * rm) / s;
    const x0n = x0 + k0 * e;
    const x1n = x1 + k1 * e;

    const a00 = 1 - k0;
    const a01 = -k0 * rm;
    const a10 = -k1;
    const a11 = 1 - k1 * rm;
    const m00 = a00 * c00 + a01 * c01;
    const m01 = a00 * c01 + a01 * c11;
    const m10 = a10 * c00 + a11 * c01;
    const m11 = a10 * c01 + a11 * c11;
    const p00n = m00 * a00 + m01 * a01 + obsVar * k0 * k0;
    const p01n = m00 * a10 + m01 * a11 + obsVar * k0 * k1;
    const p11n = m10 * a10 + m11 * a11 + obsVar * k1 * k1;

    if (![x0n, x1n, p00n, p01n, p11n].every(Number.isFinite)) continue;

    x0 = x0n;
    x1 = x1n;
    p00 = p00n;
    p01 = p01n;
    p11 = p11n;

    betaSeries[t] = roundTo(x1, 6);
    betaFinal = betaSeries[t];
    alphaFinal = roundTo(x0, 6);
    innovations.push(e);
  }

  const used = innovations.length;
  if (used === 0) {

    return abstain("abstained — no usable update survived the pass (every finite pair degenerated)", n, 0);
  }

  const tail = innovations.slice(-100);
  const innovationVar = mean(tail.map((ei) => ei * ei));

  return {
    betaSeries,
    betaFinal,
    betaMean: roundTo(mean(betaSeries), 6),
    innovationVar,
    alphaFinal,
    nUsed: used,
    note: `ok — random-walk Kalman beta over ${used} finite pairs (${n - used} non-finite skipped); delta = ${delta}, obsVar = ${obsVar} — a fixed R is a documented modelling choice, judge it against innovationVar`,
  };
}
