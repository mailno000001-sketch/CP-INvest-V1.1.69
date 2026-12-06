import { roundTo } from "./math";
import { fitOuFromSeries } from "./ou-mean-reversion";

import { solveLinearSystem } from "./granger";

export const COINT_MIN_OBS = 60;

const CRIT_5 = -3.34;
const CRIT_1 = -3.90;

const TRADING_DAYS_PER_YEAR = 252;

const DELIVERY_CONSTRAINT =
  "Delivery-based pairs: both legs are real demat shares — no shorting leg; this engine READS the pair, and the swing takes the LAGGING side only, with the leader as the reference.";

export interface CointResult {
  n: number;
  hedgeRatio: number | null;
  alpha: number | null;
  adfStat: number | null;
  crit5: number;
  crit1: number;
  cointegrated: boolean | null;
  halfLifeDays: number | null;
  lastSpread: number | null;
  spreadZ: number | null;
  note: string;
}

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

const fx = (v: number | null, d: number): string => (v === null ? "n/a" : v.toFixed(d));

function abstention(n: number, note: string): CointResult {
  return {
    n,
    hedgeRatio: null,
    alpha: null,
    adfStat: null,
    crit5: CRIT_5,
    crit1: CRIT_1,
    cointegrated: null,
    halfLifeDays: null,
    lastSpread: null,
    spreadZ: null,
    note,
  };
}

export function engleGranger(
  yLogPrices: number[],
  xLogPrices: number[],
  opts?: { adfLag?: number },
): CointResult {
  const yArr = Array.isArray(yLogPrices) ? yLogPrices : [];
  const xArr = Array.isArray(xLogPrices) ? xLogPrices : [];

  const rawLag = opts?.adfLag;
  const L = rawLag === undefined ? 1 : Number.isFinite(rawLag) ? Math.floor(rawLag) : -1;
  if (L < 0) {
    return abstention(
      0,
      `Engle-Granger refused: adfLag ${rawLag} is not a usable augmentation lag (a whole number ≥ 0) — never silently repaired into the default 1. ${DELIVERY_CONSTRAINT}`,
    );
  }

  if (yArr.length !== xArr.length) {
    return abstention(
      0,
      `Engle-Granger refused: the y series (${yArr.length} points) and the x series (${xArr.length} points) differ in length — no aligned (y, x) pairs exist to regress. ${DELIVERY_CONSTRAINT}`,
    );
  }
  const n = yArr.length;

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(xArr[i])) {
      return abstention(
        0,
        `Engle-Granger refused: non-finite value at index ${i} of the X (reference) series — not a measurement; the pair fails honestly rather than dropping or bridging the entry. ${DELIVERY_CONSTRAINT}`,
      );
    }
    if (!Number.isFinite(yArr[i])) {
      return abstention(
        0,
        `Engle-Granger refused: non-finite value at index ${i} of the Y (fitted) series — not a measurement; the pair fails honestly rather than dropping or bridging the entry. ${DELIVERY_CONSTRAINT}`,
      );
    }
  }

  if (n < COINT_MIN_OBS) {
    return abstention(
      n,
      `Engle-Granger abstained: ${n} aligned finite pairs sit below COINT_MIN_OBS (${COINT_MIN_OBS}) — below that floor the ADF t-statistic's small-sample tails are noise dressed as evidence against the asymptotic MacKinnon rails. ${DELIVERY_CONSTRAINT}`,
    );
  }

  let sx = 0;
  let sxx = 0;
  let sy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xArr[i];
    sxx += xArr[i] * xArr[i];
    sy += yArr[i];
    sxy += xArr[i] * yArr[i];
  }
  const ols = solveLinearSystem(
    [
      [n, sx],
      [sx, sxx],
    ],
    [sy, sxy],
  );
  if (ols === null || !Number.isFinite(ols[0]) || !Number.isFinite(ols[1])) {
    return abstention(
      n,
      `Engle-Granger refused: the cointegrating regression's 2×2 normal system is singular (the X log-price series is constant — no hedge ratio is identifiable from a leg that never moves). ${DELIVERY_CONSTRAINT}`,
    );
  }
  const alphaRaw = ols[0];
  const betaRaw = ols[1];
  const hedgeRatio = roundTo(betaRaw, 6);
  const alpha = roundTo(alphaRaw, 6);

  const resid: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) resid[i] = yArr[i] - (alphaRaw + betaRaw * xArr[i]);
  const lastSpread = resid[n - 1];

  let eBar = 0;
  for (let i = 0; i < n; i++) eBar += resid[i];
  eBar /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (resid[i] - eBar) * (resid[i] - eBar);
  const sd = ss > 0 ? Math.sqrt(ss / (n - 1)) : 0;
  const spreadZ = sd > 0 ? roundTo(lastSpread / sd, 3) : null;

  const ouFit = fitOuFromSeries(resid, TRADING_DAYS_PER_YEAR);
  const halfLifeDays = finiteOrNull(
    ouFit === null ? null : ouFit.halfLifeYears * TRADING_DAYS_PER_YEAR,
  );

  const K = L + 2;
  const m = Math.max(0, n - 1 - L);
  const df = m - K;
  let adfStat: number | null = null;
  let adfAbstain: string | null = null;
  if (df <= 0) {
    adfAbstain = `the ADF abstains — lag ${L} leaves ${m} design rows against ${K} parameters (no residual degrees of freedom); use a smaller adfLag`;
  } else {

    const XtX: number[][] = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const Xty: number[] = new Array<number>(K).fill(0);
    const deps: number[] = [];
    const rows: number[][] = [];
    for (let t = L + 1; t < n; t++) {
      const row: number[] = [1, resid[t - 1]];
      for (let l = 1; l <= L; l++) row.push(resid[t - l] - resid[t - l - 1]);
      const dep = resid[t] - resid[t - 1];
      for (let a = 0; a < K; a++) {
        Xty[a] += row[a] * dep;
        for (let b = a; b < K; b++) {
          const v = row[a] * row[b];
          XtX[a][b] += v;
          if (b !== a) XtX[b][a] += v;
        }
      }
      deps.push(dep);
      rows.push(row);
    }
    const adfBeta = solveLinearSystem(XtX, Xty);
    if (adfBeta === null) {
      adfAbstain = `the ADF abstains — its design is singular to the pivot tolerance (collinear or degenerate lag columns at lag ${L})`;
    } else {

      let rss = 0;
      for (let i = 0; i < rows.length; i++) {
        let pred = 0;
        for (let a = 0; a < K; a++) pred += adfBeta[a] * rows[i][a];
        const err = deps[i] - pred;
        rss += err * err;
      }
      const sigma2 = rss / df;
      const unit = new Array<number>(K).fill(0);
      unit[1] = 1;
      const invDiag = solveLinearSystem(XtX, unit);
      if (!(sigma2 > 0)) {
        adfAbstain =
          "the ADF abstains — the spread has zero variance left for the design to explain (the ADF has no denominator)";
      } else if (invDiag === null || !(invDiag[1] > 0)) {
        adfAbstain =
          "the ADF abstains — the standard error of the eₜ₋₁ coefficient did not come out positive (degenerate design)";
      } else {
        const se = Math.sqrt(sigma2 * invDiag[1]);
        const stat = adfBeta[1] / se;
        adfStat = Number.isFinite(stat) ? roundTo(stat, 4) : null;
        if (adfStat === null) {
          adfAbstain = "the ADF abstains — the t-statistic did not come out finite";
        }
      }
    }
  }

  const cointegrated = adfStat === null ? null : adfStat < CRIT_5;

  const fitText = `log-y on log-x regresses to hedge ratio ${fx(hedgeRatio, 6)} (intercept ${fx(alpha, 6)})`;
  let head: string;
  if (adfStat === null) {
    head = `Engle-Granger (n = ${n} aligned pairs, adfLag ${L}): ${fitText}; ${adfAbstain}`;
  } else if (cointegrated) {
    const onePct = adfStat < CRIT_1 ? `, and below the 1% rail ${CRIT_1}` : "";
    head =
      `Engle-Granger (n = ${n} aligned pairs, adfLag ${L}): ${fitText}; the spread's ADF t-statistic ${fx(adfStat, 4)} sits BELOW the MacKinnon asymptotic 5% rail ${CRIT_5}${onePct} — ` +
      `COINTEGRATED at 5%: the spread is a rubber band, not a pair of scissors (asymptotic rails — the small-sample MacKinnon correction is not applied in v1)`;
  } else {
    head =
      `Engle-Granger (n = ${n} aligned pairs, adfLag ${L}): ${fitText}; the spread's ADF t-statistic ${fx(adfStat, 4)} sits at or above the MacKinnon asymptotic 5% rail ${CRIT_5} — ` +
      `NOT cointegrated at 5%: the spread wanders (a scissors pair, not a rubber band) — no pair trade on these two`;
  }
  const hlText =
    halfLifeDays === null
      ? "not measurable (the spread's own AR(1) slope sits outside (0, 1) — the OU fitter's honest refusals; a random-walk spread has no half-life)"
      : `≈ ${halfLifeDays.toFixed(1)} trading days`;
  const zText = spreadZ === null ? "undefined (the spread never moved — sd 0)" : fx(spreadZ, 3);
  const stretch =
    spreadZ !== null && Math.abs(spreadZ) >= 2
      ? ` The spread now stands at z = ${zText} of its own sd — STRETCHED: the LAGGARD is the high-conviction swing candidate, the leader the reference (which leg lags is the caller's reading of the two prices, never this engine's guess).`
      : ` The spread now stands at z = ${zText} of its own sd.`;

  return {
    n,
    hedgeRatio,
    alpha,
    adfStat,
    crit5: CRIT_5,
    crit1: CRIT_1,
    cointegrated,
    halfLifeDays,
    lastSpread,
    spreadZ,
    note: `${head}; spread half-life ${hlText}.${stretch} ${DELIVERY_CONSTRAINT}`,
  };
}
