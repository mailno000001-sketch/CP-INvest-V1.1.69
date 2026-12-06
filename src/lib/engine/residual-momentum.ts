import { beta, clamp, roundTo, sampleStdev, sumDefined } from "./math";

export const RESIDUAL_MOM_MIN_MONTHS = 36;

export const RESIDUAL_MOM_WINDOW = 12;

export const RESIDUAL_MOM_SKIP = 1;

const RESIDUAL_MOM_SCORE_MID = 50;

const RESIDUAL_MOM_SCORE_GAIN = 25;

export const RESIDUAL_MOM_POSITIVE_MIN = 70;
export const RESIDUAL_MOM_NEGATIVE_MAX = 30;

const RESIDUAL_VOL_DUST = 1e-9;

const RESIDUAL_INDEX_FLAT_TOL = 1e-12;

export type ResidualMomentumVerdict = "POSITIVE_RESIDUAL_MOMENTUM" | "NEGATIVE" | "NEUTRAL";

export interface ResidualMomentumResult {

  beta: number;

  residualSum12m1: number;

  residualVol: number;

  volScaled: number;

  score: number;

  verdict: ResidualMomentumVerdict;

  nMonths: number;

  note: string;
}

const finiteOrNull = (v: number | null | undefined): number | null =>
  v === null || v === undefined || !Number.isFinite(v) ? null : v;

export function residualMomentum(
  monthlyReturnsPct: Array<number | null>,
  indexMonthlyReturnsPct: Array<number | null>
): ResidualMomentumResult | null {
  const stock = Array.isArray(monthlyReturnsPct) ? monthlyReturnsPct : [];
  const mkt = Array.isArray(indexMonthlyReturnsPct) ? indexMonthlyReturnsPct : [];

  const n0 = Math.min(stock.length, mkt.length);
  const stockAligned: number[] = [];
  const mktAligned: number[] = [];
  for (let i = 0; i < n0; i++) {
    const s = finiteOrNull(stock[i]);
    const m = finiteOrNull(mkt[i]);
    if (s !== null && m !== null) {
      stockAligned.push(s);
      mktAligned.push(m);
    }
  }
  const n = stockAligned.length;
  if (n < RESIDUAL_MOM_MIN_MONTHS) return null;

  let betaHat = beta(stockAligned, mktAligned);
  let degenerateIndex = false;
  if (betaHat === null) {

    if (mktAligned.every((m) => Math.abs(m) <= RESIDUAL_INDEX_FLAT_TOL)) {
      betaHat = 0;
      degenerateIndex = true;
    } else {
      return null;
    }
  }

  const residuals = stockAligned.map((s, i) => s - betaHat * mktAligned[i]);

  const window = residuals.slice(n - RESIDUAL_MOM_WINDOW - RESIDUAL_MOM_SKIP, n - RESIDUAL_MOM_SKIP);
  const residualSum12m1 = sumDefined(window) ?? 0;
  const residualVol = sampleStdev(window) ?? 0;

  let volScaled: number;
  let flatWindow = false;
  if (residualVol < RESIDUAL_VOL_DUST) {
    volScaled = 0;
    flatWindow = true;
  } else {
    volScaled = residualSum12m1 / (residualVol * Math.sqrt(RESIDUAL_MOM_WINDOW));
  }

  const score = roundTo(clamp(RESIDUAL_MOM_SCORE_MID + RESIDUAL_MOM_SCORE_GAIN * volScaled, 0, 100), 2) ?? 0;
  const verdict: ResidualMomentumVerdict =
    score >= RESIDUAL_MOM_POSITIVE_MIN
      ? "POSITIVE_RESIDUAL_MOMENTUM"
      : score <= RESIDUAL_MOM_NEGATIVE_MAX
        ? "NEGATIVE"
        : "NEUTRAL";

  const noteParts: string[] = [];
  noteParts.push(
    `Blitz residual momentum over ${n} aligned months: β̂ ${betaHat.toFixed(4)} vs the index, idiosyncratic 12−1 drift ` +
      `${residualSum12m1 >= 0 ? "+" : ""}${residualSum12m1.toFixed(2)}pp at ${residualVol.toFixed(2)}pp monthly vol → volScaled ${volScaled.toFixed(4)}, score ${score}/100. ` +
      "The signal is the residual stream — the market-timing bet raw momentum never meant to make is stripped out, which is where roughly half its crash risk went."
  );
  noteParts.push(
    "Window: the most recent month is SKIPPED (momentum's short-term reversal) and the 12 before it are summed."
  );
  if (degenerateIndex) {
    noteParts.push(
      "The index series is identically ≈ 0 — the slope is unidentified, but r − β̂·0 = r for every β̂, so β̂ := 0 by the minimum-norm convention and the residuals are exact."
    );
  }
  if (flatWindow) {
    noteParts.push(
      "The 12-residual window is numerically flat (vol below 1e-9 — exact-arithmetic dust): read as ZERO idiosyncratic momentum by convention, never a dust-over-dust ratio."
    );
  }
  const note = noteParts.join(" ");

  return {
    beta: betaHat,
    residualSum12m1,
    residualVol,
    volScaled,
    score,
    verdict,
    nMonths: n,
    note,
  };
}
