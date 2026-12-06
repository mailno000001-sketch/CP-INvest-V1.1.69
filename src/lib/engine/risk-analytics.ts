import {
  annualizedVolPct,
  beta as betaKernel,
  cagr,
  downsideDeviation,
  ema,
  linregTrend,
  logReturns,
  maxDrawdownPct,
  mean,
  pctChange,
  rangePositionPct as rangePositionPctKernel,
  rsi,
  sharpe as sharpeKernel,
  sampleStdev,
  sma,
  sortino as sortinoKernel,
} from "@/lib/engine/math";

export interface RiskPoint {
  dateKey: string;
  close: number;
  adjustedClose?: number | null;
}

export interface RiskAnalytics {

  usable: boolean;
  points: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  days: number | null;

  absReturnPct: number | null;

  cagrPct: number | null;

  annualVolPct: number | null;

  annualVolAcPct: number | null;

  volLag1Autocorr: number | null;

  maxDrawdownPct: number | null;

  sharpe: number | null;

  sortino: number | null;

  rsi14: number | null;

  sma50Last: number | null;

  ema20Last: number | null;

  trendSlopeMonthlyPct: number | null;

  trendR2: number | null;

  rangePositionPct: number | null;
  w52High: number | null;
  w52Low: number | null;
  latestClose: number | null;

  beta: number | null;

  betaBenchmark: string | null;

  notes: string[];
}

export const RISK_ENGINE_DISCLAIMER =
  "Statistics computed from real daily closes stored locally — a mix of the terminal's own day-by-day recordings and genuine exchange history backfilled from Yahoo Finance. Nothing is estimated or guessed.";

export interface RiskAnalyticsOptions {

  currentPrice?: number | null;

  w52High?: number | null;
  w52Low?: number | null;

  benchmark?: RiskPoint[];

  benchmarkLabel?: string | null;

  riskFreeAnnualPct?: number;

  riskFreeSourceLabel?: string | null;
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const MIN_BETA_POINTS = 250;

function finite(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function positiveFinite(x: number | null | undefined): number | null {
  const v = finite(x);
  return v !== null && v > 0 ? v : null;
}

interface CleanPoint {
  dateKey: string;

  close: number;

  adj: number;
}

function sanitize(points: RiskPoint[] | null | undefined): CleanPoint[] {
  if (!points || !Array.isArray(points)) return [];
  const byDate = new Map<string, CleanPoint>();
  for (const p of points) {
    if (!p || typeof p.dateKey !== "string" || !DATE_KEY_RE.test(p.dateKey)) continue;
    if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close <= 0) continue;

    const adj = typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : p.close;
    byDate.set(p.dateKey, { dateKey: p.dateKey, close: p.close, adj });
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dateKey, cp]) => ({ dateKey, close: cp.close, adj: cp.adj }));
}

function dayDiff(firstKey: string, lastKey: string): number {
  return Math.round((Date.parse(`${lastKey}T00:00:00Z`) - Date.parse(`${firstKey}T00:00:00Z`)) / 86_400_000);
}

function lastNonNull(series: (number | null)[]): number | null {
  let out: number | null = null;
  for (const v of series) if (v !== null) out = v;
  return out;
}

export const VOL_AC_FACTOR_MIN = 0.5;
const VOL_AC_FACTOR_MAX = 3.0;

const VOL_AC_MIN_RETURNS = 20;

export interface AutocorrelationCorrection {

  factor: number;

  rho1: number;

  clamped: boolean;
}

export function autocorrelationCorrection(dailyReturnPcts: number[]): AutocorrelationCorrection | null {
  if (!Array.isArray(dailyReturnPcts)) return null;
  const r = dailyReturnPcts.filter((x) => typeof x === "number" && Number.isFinite(x));
  if (r.length < VOL_AC_MIN_RETURNS) return null;
  const n = r.length;
  const mu = r.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const d = r[i] - mu;
    den += d * d;
    if (i > 0) num += d * (r[i - 1] - mu);
  }
  if (!(den > 0)) return null;
  const rho1 = num / den;
  if (!Number.isFinite(rho1)) return null;

  const sqrtArg = 1 + 2 * rho1;
  if (sqrtArg <= 0) {
    return { factor: VOL_AC_FACTOR_MIN, rho1, clamped: true };
  }
  const raw = Math.sqrt(sqrtArg);
  if (!Number.isFinite(raw)) return null;
  const clamped = raw < VOL_AC_FACTOR_MIN || raw > VOL_AC_FACTOR_MAX;
  const factor = Math.min(VOL_AC_FACTOR_MAX, Math.max(VOL_AC_FACTOR_MIN, raw));
  return { factor, rho1, clamped };
}

export function computeRiskAnalytics(points: RiskPoint[], opts?: RiskAnalyticsOptions): RiskAnalytics {
  const clean = sanitize(points);

  const closes = clean.map((p) => p.adj);
  const first = clean.length > 0 ? clean[0] : null;
  const last = clean.length > 0 ? clean[clean.length - 1] : null;
  const days = clean.length >= 2 && first && last ? dayDiff(first.dateKey, last.dateKey) : null;

  const absReturnPct = clean.length >= 2 && first && last ? pctChange(first.adj, last.adj) : null;
  const cagrPct =
    clean.length >= 2 && days !== null && days >= 30 && first && last
      ? cagr(first.adj, last.adj, days / 365.25)
      : null;

  const rets = logReturns(closes);
  const retsPct = rets.map((r) => r * 100);

  const enoughHistory = days !== null && days >= 30;
  const annualVolPct = enoughHistory ? annualizedVolPct(sampleStdev(rets)) : null;

  const volAc = enoughHistory ? autocorrelationCorrection(retsPct) : null;
  const annualVolAcPct = annualVolPct !== null && volAc !== null ? annualVolPct * volAc.factor : null;
  const volLag1Autocorr = volAc !== null ? volAc.rho1 : null;
  const drawdown = maxDrawdownPct(closes);
  const riskFreeAnnualPct = Number.isFinite(opts?.riskFreeAnnualPct) ? (opts!.riskFreeAnnualPct as number) : 7;

  const rfPerDayPct = riskFreeAnnualPct / 252;
  const meanRetsPct = mean(retsPct);
  const stdevRetsPct = sampleStdev(retsPct);
  const sharpe =
    !enoughHistory || meanRetsPct === null || stdevRetsPct === null
      ? null
      : sharpeKernel(meanRetsPct, rfPerDayPct, stdevRetsPct, 252);
  const downDevPct = retsPct.length >= 2 ? downsideDeviation(retsPct) : null;
  const sortino =
    !enoughHistory || meanRetsPct === null || downDevPct === null
      ? null
      : sortinoKernel(meanRetsPct, rfPerDayPct, downDevPct, 252);

  const rsi14 = rsi(closes, 14);
  const sma50Last = lastNonNull(sma(closes, 50));
  const ema20Last = lastNonNull(ema(closes, 20));

  const trend = clean.length >= 2 ? linregTrend(clean.map((_, i) => ({ x: i, y: closes[i] }))) : null;
  const meanClose = mean(closes);
  const trendSlopeMonthlyPct =
    trend !== null && meanClose !== null && meanClose > 0
      ? ((trend.slope * 30.44) / meanClose) * 100
      : null;
  const trendR2 = trend !== null ? trend.r2 : null;

  const w52High = positiveFinite(opts?.w52High);
  const w52Low = positiveFinite(opts?.w52Low);
  const latestClose = last !== null ? last.close : null;
  const currentPrice = positiveFinite(opts?.currentPrice);
  const posPrice = currentPrice !== null ? currentPrice : latestClose;
  const rangePosition = rangePositionPctKernel(posPrice, w52Low, w52High);

  const bench = sanitize(opts?.benchmark);
  const benchLabel =
    typeof opts?.benchmarkLabel === "string" && opts.benchmarkLabel.trim().length > 0 ? opts.benchmarkLabel : null;
  let betaValue: number | null = null;
  let betaBenchmark: string | null = null;
  let commonCount = 0;
  if (bench.length >= MIN_BETA_POINTS) {
    betaBenchmark = benchLabel;

    const benchByDate = new Map(bench.map((b) => [b.dateKey, b.adj]));
    const closeByDate = new Map(clean.map((p) => [p.dateKey, p.adj]));
    const commonDates = clean.map((p) => p.dateKey).filter((d) => benchByDate.has(d));
    commonCount = commonDates.length;
    if (commonDates.length >= MIN_BETA_POINTS) {
      const stockRetsPct = logReturns(commonDates.map((d) => closeByDate.get(d) as number)).map((r) => r * 100);
      const benchRetsPct = logReturns(commonDates.map((d) => benchByDate.get(d) as number)).map((r) => r * 100);
      betaValue = betaKernel(stockRetsPct, benchRetsPct);
    }
  }

  const notes: string[] = [];
  if (first !== null) {
    notes.push(`Real closes stored locally since ${first.dateKey} — ${clean.length} days of history`);
  }
  if (clean.length < 2) {
    notes.push("Statistics appear from the 2nd recorded close");
  }
  if (days !== null && days < 30) {

    notes.push("Under 30 tracked days — annualised figures (CAGR/Sharpe/vol) are withheld until 30 tracked days; absolute return and the trend line are shown meanwhile");
  }

  notes.push(
    typeof opts?.riskFreeSourceLabel === "string" && opts.riskFreeSourceLabel.trim().length > 0
      ? `Sharpe/Sortino risk-free rate: ${opts.riskFreeSourceLabel}`
      : `Sharpe/Sortino risk-free rate: ${riskFreeAnnualPct}%/yr (the terminal's documented standard assumption)`,
  );

  if (volAc !== null && annualVolAcPct !== null && annualVolPct !== null) {
    const pctDelta = annualVolPct > 0 ? ((annualVolAcPct / annualVolPct - 1) * 100) : 0;
    notes.push(
      `Volatility autocorrelation: lag-1 ρ = ${volAc.rho1.toFixed(3)} → the corrected vol ${annualVolAcPct.toFixed(1)}% is ${Math.abs(pctDelta) < 1 ? "essentially the same as" : pctDelta > 0 ? `${pctDelta.toFixed(0)}% ABOVE` : `${Math.abs(pctDelta).toFixed(0)}% below`} the daily figure (consecutive returns ${volAc.rho1 >= 0 ? "follow through — daily σ understates true risk" : "alternate — daily σ overstates it"}${volAc.clamped ? "; the √(1+2ρ) correction was clamped to its honest [0.5, 3.0] bounds" : ""})`,
    );
  } else if (enoughHistory && volAc === null && retsPct.length >= 2) {
    notes.push(`Volatility autocorrelation: not measurable yet (needs ≥ ${VOL_AC_MIN_RETURNS} daily returns; has ${retsPct.length}) — the corrected vol figure appears as history accumulates`);
  }
  if (bench.length < MIN_BETA_POINTS) {
    notes.push("Beta unavailable — the market benchmark does not have enough stored history yet (needs ≥ 250 common tracked dates ≈ one trading year; accumulates daily / via backfill)");
  } else if (commonCount < MIN_BETA_POINTS) {
    notes.push(
      `Beta unavailable — only ${commonCount} common tracked dates with the benchmark (needs ≥ ${MIN_BETA_POINTS} ≈ one trading year; history accumulates daily)`,
    );
  }

  return {
    usable: clean.length >= 2,
    points: clean.length,
    firstDateKey: first !== null ? first.dateKey : null,
    lastDateKey: last !== null ? last.dateKey : null,
    days,
    absReturnPct,
    cagrPct,
    annualVolPct,
    annualVolAcPct,
    volLag1Autocorr,
    maxDrawdownPct: drawdown,
    sharpe,
    sortino,
    rsi14,
    sma50Last,
    ema20Last,
    trendSlopeMonthlyPct,
    trendR2,
    rangePositionPct: rangePosition,
    w52High,
    w52Low,
    latestClose,
    beta: betaValue,
    betaBenchmark,
    notes,
  };
}
