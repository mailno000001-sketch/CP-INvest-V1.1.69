export const OHLC_VOL_PERIODS_PER_YEAR = 252;

export const RANGE_VOL_MIN_OBS = 20;

export const YANG_ZHANG_DEFAULT_WINDOW = 20;

const LN2 = Math.log(2);

export interface HighLowBar {
  h: number;
  l: number;
}

export interface OhlcBar {
  o: number;
  h: number;
  l: number;
  c: number;
}

function usableHighLow(bar: HighLowBar): boolean {
  return (
    Number.isFinite(bar.h) &&
    Number.isFinite(bar.l) &&
    bar.h > 0 &&
    bar.l > 0 &&
    bar.h >= bar.l
  );
}

function usableOhlc(bar: OhlcBar): boolean {
  return (
    usableHighLow(bar) &&
    Number.isFinite(bar.o) &&
    Number.isFinite(bar.c) &&
    bar.o > 0 &&
    bar.c > 0 &&
    bar.o >= bar.l &&
    bar.o <= bar.h &&
    bar.c >= bar.l &&
    bar.c <= bar.h
  );
}

function annualisedSigma(periodVariance: number, periodsPerYear: number): number | null {
  if (!Number.isFinite(periodVariance) || periodVariance < 0) return null;
  const sigma = Math.sqrt(periodVariance) * Math.sqrt(periodsPerYear);
  return Number.isFinite(sigma) ? sigma : null;
}

export function parkinsonVolatility(
  hl: ReadonlyArray<HighLowBar>,
  periodsPerYear: number = OHLC_VOL_PERIODS_PER_YEAR,
): number | null {
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  let sumLogRangeSq = 0;
  let n = 0;
  for (const bar of hl) {
    if (!usableHighLow(bar)) continue;
    const logRange = Math.log(bar.h / bar.l);
    if (!Number.isFinite(logRange)) continue;
    sumLogRangeSq += logRange * logRange;
    n += 1;
  }
  if (n < RANGE_VOL_MIN_OBS) return null;
  return annualisedSigma(sumLogRangeSq / (4 * n * LN2), periodsPerYear);
}

export function garmanKlassVolatility(
  ohl: ReadonlyArray<OhlcBar>,
  periodsPerYear: number = OHLC_VOL_PERIODS_PER_YEAR,
): number | null {
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  let sumHlSq = 0;
  let sumCoSq = 0;
  let n = 0;
  for (const bar of ohl) {
    if (!usableOhlc(bar)) continue;
    const hl = Math.log(bar.h / bar.l);
    const co = Math.log(bar.c / bar.o);
    if (!Number.isFinite(hl) || !Number.isFinite(co)) continue;
    sumHlSq += hl * hl;
    sumCoSq += co * co;
    n += 1;
  }
  if (n < RANGE_VOL_MIN_OBS) return null;
  const variance = (0.5 * sumHlSq - (2 * LN2 - 1) * sumCoSq) / n;
  return annualisedSigma(variance, periodsPerYear);
}

export function yangZhangVolatility(
  ohl: ReadonlyArray<OhlcBar>,
  window: number = YANG_ZHANG_DEFAULT_WINDOW,
  periodsPerYear: number = OHLC_VOL_PERIODS_PER_YEAR,
): number | null {
  if (!Number.isFinite(window) || !Number.isInteger(window) || window < 2) {
    return null;
  }
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;

  const usable: OhlcBar[] = [];
  for (const bar of ohl) {
    if (usableOhlc(bar)) usable.push(bar);
  }
  const total = usable.length;
  if (total < 2 * window) return null;

  const m = window;
  const overnight: number[] = [];
  const openToClose: number[] = [];
  let rsSum = 0;
  for (let i = total - m; i < total; i++) {
    const bar = usable[i];
    const prev = usable[i - 1];
    if (bar === undefined || prev === undefined) return null;
    overnight.push(Math.log(bar.o / prev.c));
    openToClose.push(Math.log(bar.c / bar.o));
    rsSum +=
      Math.log(bar.h / bar.c) * Math.log(bar.h / bar.o) +
      Math.log(bar.l / bar.c) * Math.log(bar.l / bar.o);
  }

  let oMean = 0;
  let cMean = 0;
  for (const u of overnight) oMean += u;
  for (const v of openToClose) cMean += v;
  oMean /= m;
  cMean /= m;
  let oSq = 0;
  let cSq = 0;
  for (const u of overnight) oSq += (u - oMean) * (u - oMean);
  for (const v of openToClose) cSq += (v - cMean) * (v - cMean);

  const varOvernight = oSq / (m - 1);
  const varOpenToClose = cSq / (m - 1);
  const varRs = rsSum / m;
  const k = 0.34 / (1.34 + (m + 1) / (m - 1));
  const variance = varOvernight + k * varOpenToClose + (1 - k) * varRs;
  return annualisedSigma(variance, periodsPerYear);
}

export interface OhlcVolEnsemble {

  annualPct: number | null;

  estimator: "parkinson" | "garman-klass" | "yang-zhang" | "median" | null;

  closeVolPct: number | null;

  note: string;
}

type EstimatorName = "parkinson" | "garman-klass" | "yang-zhang";

const ALL_ESTIMATORS: readonly EstimatorName[] = ["parkinson", "garman-klass", "yang-zhang"];

const GAP_CAVEAT =
  "Honest interpretation: range-based estimators typically read BELOW close-to-close volatility in gap-heavy series — an overnight gap is invisible to the intraday high–low range, so a low range-vol must not be read as a low total vol (compare closeVolPct before tightening any prediction band).";

interface Estimate {
  name: EstimatorName;
  vol: number;
}

function medianHeadline(
  sorted: ReadonlyArray<Estimate>,
): { annualPct: number; estimator: EstimatorName | "median" } | null {
  if (sorted.length === 1) {
    const only = sorted[0];
    if (only === undefined) return null;
    return { annualPct: only.vol * 100, estimator: only.name };
  }
  if (sorted.length === 2) {
    const a = sorted[0];
    const b = sorted[1];
    if (a === undefined || b === undefined) return null;
    return { annualPct: ((a.vol + b.vol) / 2) * 100, estimator: "median" };
  }
  if (sorted.length >= 3) {
    const mid = sorted[1];
    if (mid === undefined) return null;
    return { annualPct: mid.vol * 100, estimator: mid.name };
  }
  return null;
}

function closeToCloseVolPct(returns: ReadonlyArray<number>): number | null {
  const usable: number[] = [];
  for (const r of returns) {
    if (Number.isFinite(r)) usable.push(r);
  }
  const n = usable.length;
  if (n < 2) return null;
  let mean = 0;
  for (const r of usable) mean += r;
  mean /= n;
  let ss = 0;
  for (const r of usable) ss += (r - mean) * (r - mean);
  const variance = ss / (n - 1);
  if (!Number.isFinite(variance) || variance < 0) return null;
  const sigmaPct = Math.sqrt(variance) * Math.sqrt(OHLC_VOL_PERIODS_PER_YEAR) * 100;
  return Number.isFinite(sigmaPct) ? sigmaPct : null;
}

export function ohlcVolEnsemble(
  bars: ReadonlyArray<OhlcBar>,
  closeReturns?: ReadonlyArray<number>,
): OhlcVolEnsemble {
  try {
    const parts: Estimate[] = [];
    const park = parkinsonVolatility(bars);
    if (park !== null) parts.push({ name: "parkinson", vol: park });
    const gk = garmanKlassVolatility(bars);
    if (gk !== null) parts.push({ name: "garman-klass", vol: gk });
    const yz = yangZhangVolatility(bars);
    if (yz !== null) parts.push({ name: "yang-zhang", vol: yz });

    const closeVolPct =
      closeReturns === undefined ? null : closeToCloseVolPct(closeReturns);

    const sorted = [...parts].sort((a, b) => a.vol - b.vol);
    const headline = medianHeadline(sorted);

    const participated = parts.map((x) => x.name);
    const missing = ALL_ESTIMATORS.filter((nm) => !participated.includes(nm));

    const closeSentence =
      closeVolPct !== null
        ? " The supplied close-to-close returns give closeVolPct (sample std × √252 × 100) — shown for comparison, never mixed into the median."
        : closeReturns !== undefined
          ? " Close-to-close returns were supplied but fewer than 2 were usable — no standard deviation, closeVolPct null."
          : "";

    let annualPct: number | null = null;
    let estimator: OhlcVolEnsemble["estimator"] = null;
    let note: string;

    if (headline === null) {
      note =
        `Abstaining — no range-based volatility median could be computed from these bars: parkinson and garman-klass each need ≥ ${RANGE_VOL_MIN_OBS} usable bars, yang-zhang needs ≥ ${2 * YANG_ZHANG_DEFAULT_WINDOW} at its default ${YANG_ZHANG_DEFAULT_WINDOW}-bar window (a bar is usable only when its prices are finite, positive and internally consistent). annualPct is null — thin or contradictory data is never dressed up as a number.` +
        closeSentence;
    } else {
      annualPct = headline.annualPct;
      estimator = headline.estimator;
      if (parts.length === 1) {
        note =
          `Only ${participated.join("")} had enough usable bars (${missing.join(", ")} abstained) — the headline is a single estimator, not a consensus. Annualised ×√252, in percent. ` +
          GAP_CAVEAT +
          closeSentence;
      } else if (parts.length === 2) {
        note =
          `Median of ${participated.join(" and ")} (${missing.join(", ")} abstained — not enough usable bars for it). With two estimators the median is their mid-point, so the headline is honestly labelled "median" rather than any single estimator. Annualised ×√252, in percent. ` +
          GAP_CAVEAT +
          closeSentence;
      } else {
        note =
          `Median of parkinson, garman-klass and yang-zhang — all three range estimators had enough usable bars; the headline is the middle value (${estimator}), annualised ×√252, in percent. ` +
          GAP_CAVEAT +
          closeSentence;
      }
    }

    return { annualPct, estimator, closeVolPct, note };
  } catch {
    return {
      annualPct: null,
      estimator: null,
      closeVolPct: null,
      note: "Abstaining — an unexpected internal error occurred while computing the volatility ensemble; nothing is fabricated.",
    };
  }
}
