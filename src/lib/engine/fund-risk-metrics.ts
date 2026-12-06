import {
  annualizedVolPct,
  beta as olsBeta,
  cagr,
  maxDrawdownPct,
  mean,
  pctChange,
  roundTo,
  safeDiv,
  sampleStdev,
  stdev,
  trackingError,
  downsideDeviation,
} from "./math";

export interface FundRiskMetricsInput {

  fundNav: { dateKey: string; nav: number }[];

  bench: { dateKey: string; close: number }[];

  riskFreePct?: number | null;
}

export interface FundRiskMetricsCoverage {

  fundPoints: number;

  benchPoints: number;

  commonPoints: number;

  windowYears: number | null;
}

export interface FundRiskMetricsResult {
  coverage: FundRiskMetricsCoverage;

  totalReturnPct: number | null;

  cagrPct: number | null;

  volPct: number | null;

  sharpe: number | null;

  sortino: number | null;

  maxDrawdownPct: number | null;

  alphaPct: number | null;

  betaPct: number | null;

  trackingErrorPct: number | null;

  trackingDifferencePct: number | null;

  informationRatio: number | null;

  monthsUnderwater: number | null;

  downsideCapturePct: number | null;

  upsideCapturePct: number | null;

  notes: string[];
}

const FUND_RISK_MIN_COMMON_POINTS = 250;

const FUND_RISK_MIN_CAPTURE_DAYS = 30;

const FUND_RISK_PERIODS_PER_YEAR = 252;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanSeries<T extends { dateKey: string }>(rows: readonly T[], valueKey: keyof T): Array<{ dateKey: string; value: number }> {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (typeof row.dateKey !== "string" || !DATE_KEY_RE.test(row.dateKey)) continue;
    const raw = row[valueKey];
    const v = typeof raw === "number" ? raw : Number.NaN;
    if (!Number.isFinite(v) || v <= 0) continue;
    byDate.set(row.dateKey, v);
  }
  return [...byDate.entries()].map(([dateKey, value]) => ({ dateKey, value })).sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
}

function seriesFromCycle(startDateKey: string, start: number, cycle: readonly number[]): Array<{ dateKey: string; value: number }> {
  const out: Array<{ dateKey: string; value: number }> = [];
  const t0 = Date.parse(`${startDateKey}T00:00:00Z`);
  let v = start;
  out.push({ dateKey: startDateKey, value: v });
  for (let i = 0; i < cycle.length; i++) {
    v = v * (1 + cycle[i % cycle.length]!);
    out.push({ dateKey: new Date(t0 + (i + 1) * 86_400_000).toISOString().slice(0, 10), value: v });
  }
  return out;
}

export function monthsUnderwaterOf(
  fundNav: ReadonlyArray<{ dateKey: string; nav?: number | null }>,
): number | null {
  try {
    const rows = (Array.isArray(fundNav) ? fundNav : []) as Array<{ dateKey: string; nav?: number | null }>;
    const byDate = new Map<string, number>();
    for (const row of rows) {
      if (typeof row?.dateKey !== "string" || !DATE_KEY_RE.test(row.dateKey)) continue;
      const v = typeof row.nav === "number" ? row.nav : Number.NaN;
      if (!Number.isFinite(v) || v <= 0) continue;
      byDate.set(row.dateKey, v);
    }
    const clean = [...byDate.entries()].map(([dateKey, value]) => ({ dateKey, value })).sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
    if (clean.length === 0) return null;

    const byMonth = new Map<string, number>();
    for (const p of clean) byMonth.set(p.dateKey.slice(0, 7), p.value);
    const marks = [...byMonth.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (marks.length < 2) return null;
    let peak = -Infinity;
    const states: boolean[] = [];
    for (const [, mark] of marks) {
      if (mark > peak) peak = mark;
      states.push(mark < peak);
    }
    let underwater = 0;
    for (let i = states.length - 1; i >= 0; i--) {
      if (!states[i]!) break;
      underwater++;
    }
    return underwater;
  } catch {
    return null;
  }
}

export function computeFundRiskMetrics(input: FundRiskMetricsInput): FundRiskMetricsResult {
  const notes: string[] = [];
  const fund = cleanSeries(input.fundNav ?? [], "nav");
  const bench = cleanSeries(input.bench ?? [], "close");
  const rfProvided = input.riskFreePct != null && Number.isFinite(input.riskFreePct);
  const rfPct = rfProvided ? (input.riskFreePct as number) : null;

  const benchByDate = new Map(bench.map((p) => [p.dateKey, p.value]));
  const joined = fund
    .filter((p) => benchByDate.has(p.dateKey))
    .map((p) => ({ dateKey: p.dateKey, nav: p.value, bench: benchByDate.get(p.dateKey)! }));

  let yearsRaw: number | null = null;
  if (joined.length >= 2) {
    const a = Date.parse(`${joined[0]!.dateKey}T00:00:00Z`);
    const b = Date.parse(`${joined[joined.length - 1]!.dateKey}T00:00:00Z`);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) yearsRaw = (b - a) / (86_400_000 * 365.25);
  }

  const coverage: FundRiskMetricsCoverage = {
    fundPoints: fund.length,
    benchPoints: bench.length,
    commonPoints: joined.length,
    windowYears: yearsRaw == null ? null : roundTo(yearsRaw, 2),
  };

  const empty: FundRiskMetricsResult = {
    coverage,
    totalReturnPct: null,
    cagrPct: null,
    volPct: null,
    sharpe: null,
    sortino: null,
    maxDrawdownPct: null,
    alphaPct: null,
    betaPct: null,
    trackingErrorPct: null,
    trackingDifferencePct: null,
    informationRatio: null,
    monthsUnderwater: monthsUnderwaterOf(input.fundNav ?? []),
    downsideCapturePct: null,
    upsideCapturePct: null,
    notes,
  };

  if (fund.length === 0) notes.push("no usable fund NAV points were supplied (need positive NAVs on YYYY-MM-DD dates) — every metric abstains");
  if (bench.length === 0) notes.push("no usable benchmark points were supplied — every metric abstains");
  if (fund.length > 0 && bench.length > 0 && joined.length === 0) notes.push("the fund NAV dates and the benchmark dates do not overlap — no joined window, every metric abstains");
  if (joined.length > 0 && joined.length < FUND_RISK_MIN_COMMON_POINTS) {
    notes.push(`only ${joined.length} common fund↔benchmark points (needs ≥ ${FUND_RISK_MIN_COMMON_POINTS}, ≈ 1 trading year) — too short to annualise honestly, every metric abstains`);
  }
  if (joined.length < FUND_RISK_MIN_COMMON_POINTS) return empty;
  if (yearsRaw == null || yearsRaw <= 0) {
    notes.push("the joined window's calendar span could not be measured — annualised metrics abstain");
    return empty;
  }

  const fundR: number[] = [];
  const benchR: number[] = [];
  for (let i = 1; i < joined.length; i++) {
    fundR.push(joined[i]!.nav / joined[i - 1]!.nav - 1);
    benchR.push(joined[i]!.bench / joined[i - 1]!.bench - 1);
  }
  if (fundR.length < 2) {
    notes.push("the joined window produced fewer than 2 daily returns — nothing to measure");
    return empty;
  }

  const first = joined[0]!;
  const last = joined[joined.length - 1]!;

  const totalReturnPct = pctChange(first.nav, last.nav);
  const cagrPct = cagr(first.nav, last.nav, yearsRaw);
  const volPct = annualizedVolPct(sampleStdev(fundR));
  const mddPct = maxDrawdownPct(joined.map((p) => p.nav));

  let sharpe: number | null = null;
  if (!rfProvided) {
    notes.push("risk-free rate not provided — Sharpe abstains (the G-sec 10Y yield is the terminal's rf source)");
  } else if (cagrPct == null) {
    notes.push("fund CAGR undefined over the window — Sharpe abstains");
  } else if (volPct == null) {
    notes.push("volatility undefined — Sharpe abstains");
  } else if (Math.abs(volPct) < 1e-9) {
    notes.push("zero volatility over the window (a flat NAV path) — Sharpe is 0/0 and abstains");
  } else {
    sharpe = safeDiv(cagrPct - rfPct!, volPct);
    if (sharpe == null) notes.push("Sharpe abstained on a degenerate division");
  }

  let sortino: number | null = null;
  {
    const marAnnualPct = rfProvided ? rfPct! : 0;
    const marDailyPct = marAnnualPct / FUND_RISK_PERIODS_PER_YEAR;
    const ddDailyPct = downsideDeviation(fundR.map((r) => r * 100), marDailyPct);
    if (cagrPct == null) {
      notes.push("fund CAGR undefined over the window — Sortino abstains");
    } else if (ddDailyPct == null) {
      notes.push("downside deviation undefined — Sortino abstains");
    } else if (Math.abs(ddDailyPct) < 1e-9) {
      notes.push("zero downside deviation over the window (no day closed below the MAR) — Sortino is x/0 and abstains");
    } else {
      const ddAnnualPct = ddDailyPct * Math.sqrt(FUND_RISK_PERIODS_PER_YEAR);
      sortino = safeDiv(cagrPct - marAnnualPct, ddAnnualPct);
      if (sortino == null) notes.push("Sortino abstained on a degenerate division");
    }
    if (!rfProvided) notes.push("risk-free rate not provided — Sortino measured against a 0% MAR (the documented fallback, stated not guessed)");
  }

  const benchCagrPct = cagr(first.bench, last.bench, yearsRaw);
  const benchVar = stdev(benchR);
  const benchMoved = benchVar != null && benchVar > 1e-12;

  const fundOnDown: number[] = [];
  const benchOnDown: number[] = [];
  const fundOnUp: number[] = [];
  const benchOnUp: number[] = [];
  for (let i = 0; i < benchR.length; i++) {
    if (benchR[i]! < 0) {
      fundOnDown.push(fundR[i]!);
      benchOnDown.push(benchR[i]!);
    } else if (benchR[i]! > 0) {
      fundOnUp.push(fundR[i]!);
      benchOnUp.push(benchR[i]!);
    }
  }

  let alphaPct: number | null = null;
  let betaPct: number | null = null;
  if (!benchMoved) {
    notes.push("the benchmark was flat over the joined window (zero variance) — the OLS slope is undefined, alpha and beta abstain");
  } else if (benchOnDown.length < FUND_RISK_MIN_CAPTURE_DAYS) {
    notes.push(
      `only ${benchOnDown.length} benchmark-down days (needs ≥ ${FUND_RISK_MIN_CAPTURE_DAYS}) — alpha and beta abstain ` +
        "(a window in which the benchmark rarely fell gives no honest downside co-movement to measure a slope against)",
    );
  } else {
    const betaValue = olsBeta(fundR, benchR);
    const meanFund = mean(fundR);
    const meanBench = mean(benchR);
    if (betaValue == null || meanFund == null || meanBench == null) {
      notes.push("the OLS fit vs the benchmark did not resolve — alpha and beta abstain");
    } else {
      betaPct = roundTo(betaValue * 100, 2);
      alphaPct = roundTo((meanFund - betaValue * meanBench) * FUND_RISK_PERIODS_PER_YEAR * 100, 2);
    }
  }

  let trackingErrorPct: number | null = null;
  const teDaily = trackingError(fundR, benchR);
  if (teDaily != null) trackingErrorPct = roundTo(annualizedVolPct(teDaily), 2);
  if (trackingErrorPct == null) notes.push("tracking error undefined over the joined window (needs ≥ 2 aligned active returns)");

  let trackingDifferencePct: number | null = null;
  if (cagrPct == null || benchCagrPct == null) {
    notes.push("fund or benchmark CAGR undefined over the common window — tracking difference abstains");
  } else {
    trackingDifferencePct = roundTo(cagrPct - benchCagrPct, 2);
  }

  let informationRatio: number | null = null;
  {
    const meanFundR = mean(fundR);
    const meanBenchR = mean(benchR);
    if (trackingErrorPct == null) {
      notes.push("tracking error undefined — the information ratio abstains with it");
    } else if (Math.abs(trackingErrorPct) < 1e-9) {
      notes.push("zero tracking error over the window (the fund IS the benchmark) — the information ratio is x/0 and abstains");
    } else if (meanFundR == null || meanBenchR == null) {
      notes.push("active-return means undefined — the information ratio abstains");
    } else {
      const annualActivePct = (meanFundR - meanBenchR) * FUND_RISK_PERIODS_PER_YEAR * 100;
      informationRatio = safeDiv(annualActivePct, trackingErrorPct);
      if (informationRatio == null) notes.push("information ratio abstained on a degenerate division");
    }
  }

  let downsideCapturePct: number | null = null;
  let upsideCapturePct: number | null = null;
  {
    if (benchOnDown.length < FUND_RISK_MIN_CAPTURE_DAYS) {
      notes.push(`only ${benchOnDown.length} benchmark-down days (needs ≥ ${FUND_RISK_MIN_CAPTURE_DAYS}) — downside capture abstains`);
    } else {
      const ratio = safeDiv(mean(fundOnDown), mean(benchOnDown));
      downsideCapturePct = ratio == null ? null : roundTo(ratio * 100, 1);
      if (downsideCapturePct == null) notes.push("downside capture abstained on a degenerate benchmark-down mean");
    }
    if (benchOnUp.length < FUND_RISK_MIN_CAPTURE_DAYS) {
      notes.push(`only ${benchOnUp.length} benchmark-up days (needs ≥ ${FUND_RISK_MIN_CAPTURE_DAYS}) — upside capture abstains`);
    } else {
      const ratio = safeDiv(mean(fundOnUp), mean(benchOnUp));
      upsideCapturePct = ratio == null ? null : roundTo(ratio * 100, 1);
      if (upsideCapturePct == null) notes.push("upside capture abstained on a degenerate benchmark-up mean");
    }
  }

  return {
    coverage,
    totalReturnPct: totalReturnPct == null ? null : roundTo(totalReturnPct, 2),
    cagrPct: cagrPct == null ? null : roundTo(cagrPct, 2),
    volPct: volPct == null ? null : roundTo(volPct, 2),
    sharpe: sharpe == null ? null : roundTo(sharpe, 2),
    sortino: sortino == null ? null : roundTo(sortino, 2),
    maxDrawdownPct: mddPct == null ? null : roundTo(mddPct, 2),
    alphaPct,
    betaPct,
    trackingErrorPct,
    trackingDifferencePct,
    informationRatio: informationRatio == null ? null : roundTo(informationRatio, 2),
    monthsUnderwater: monthsUnderwaterOf(input.fundNav ?? []),
    downsideCapturePct,
    upsideCapturePct,
    notes,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function fundRiskMetricsSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  {
    const dates = seriesFromCycle("2023-01-01", 10, Array<number>(299).fill(0));
    const fund = dates.map((d) => ({ dateKey: d.dateKey, nav: d.value }));
    const bench = dates.map((d) => ({ dateKey: d.dateKey, close: 1000 }));
    const r = computeFundRiskMetrics({ fundNav: fund, bench, riskFreePct: 6.5 });
    checks.push(c("flat-vol-0", "stdev of 299 zero returns = 0 → vol 0%", "flat NAV + flat bench", 0, r.volPct, 0.001));
    checks.push(c("flat-cagr-0", "10 → 10 over any span", "flat NAV", 0, r.cagrPct, 0.001));
    checks.push(c("flat-beta-null", "bench variance 0 → slope undefined ⇒ null", "flat bench", null, r.betaPct as unknown as number));
    checks.push(c("flat-alpha-null", "no slope ⇒ no intercept ⇒ null + note", "flat bench", null, r.alphaPct as unknown as number));
    checks.push(c("flat-te-0", "active returns all 0 → TE 0%", "flat vs flat", 0, r.trackingErrorPct, 0.001));
    checks.push(c("flat-td-0", "0 − 0", "flat vs flat", 0, r.trackingDifferencePct, 0.001));
    checks.push(c("flat-sharpe-null", "vol 0 → (0 − 6.5)/0 ⇒ null + note", "flat NAV", null, r.sharpe as unknown as number));
    checks.push(c("flat-captures-null", "0 bench-down and 0 bench-up days ⇒ both null + notes", "flat bench", null, r.downsideCapturePct as unknown as number));
    checks.push(c("flat-upside-null", "same gate on the up side", "flat bench", null, r.upsideCapturePct as unknown as number));
    checks.push(c("flat-notes-carry-reasons", "every abstention explained", "flat case", 1, r.notes.length >= 4 ? 1 : 0, 0.001));
  }

  {
    const dailyStep = Math.pow(2, 1 / 365) - 1;
    const fund = seriesFromCycle("2023-01-01", 100, Array<number>(365).fill(dailyStep)).map((d) => ({ dateKey: d.dateKey, nav: d.value }));
    const bench = fund.map((d) => ({ dateKey: d.dateKey, close: 2000 }));
    const r = computeFundRiskMetrics({ fundNav: fund, bench, riskFreePct: null });
    checks.push(c("double-total-100", "100 → 200 ⇒ +100%", "365 constant steps", 100, r.totalReturnPct, 0.01));

    checks.push(c("double-cagr-≈100", "2^(365.25/365) − 1", "365-day span", 100.09, r.cagrPct!, 0.02));
    checks.push(c("double-vol-0", "constant daily growth ⇒ stdev 0", "smooth doubling", 0, r.volPct, 0.001));
    checks.push(c("double-capture-null", "flat bench ⇒ 0 up/down days ⇒ captures null", "flat bench", null, r.upsideCapturePct as unknown as number));
    checks.push(c("double-sharpe-null-no-rf", "rf not provided ⇒ Sharpe null + note", "rf null", null, r.sharpe as unknown as number));
    checks.push(c("double-td-≈cagr", "bench CAGR 0 ⇒ TD = fund CAGR", "flat bench", 100.09, r.trackingDifferencePct!, 0.02));
  }

  {
    const benchCycle = [0.01, -0.01, 0];
    const fundCycle = [0.02, -0.005, -0.006];
    const benchSeries: { dateKey: string; close: number }[] = [];
    const fundSeries: { dateKey: string; nav: number }[] = [];
    const t0 = Date.parse("2023-01-01T00:00:00Z");
    let bv = 1000;
    let fv = 100;
    benchSeries.push({ dateKey: "2023-01-01", close: bv });
    fundSeries.push({ dateKey: "2023-01-01", nav: fv });
    for (let i = 0; i < 300; i++) {
      bv = bv * (1 + benchCycle[i % 3]!);
      fv = fv * (1 + fundCycle[i % 3]!);
      const dk = new Date(t0 + (i + 1) * 86_400_000).toISOString().slice(0, 10);
      benchSeries.push({ dateKey: dk, close: bv });
      fundSeries.push({ dateKey: dk, nav: fv });
    }
    const r = computeFundRiskMetrics({ fundNav: fundSeries, bench: benchSeries, riskFreePct: 6.5 });
    const yearsRaw = 300 / 365.25;
    const fundGrowth = Math.pow(1.02 * 0.995 * 0.994, 100);
    const benchGrowth = Math.pow(1.01 * 0.99 * 1.0, 100);
    const fundCagrExpected = (Math.pow(fundGrowth, 1 / yearsRaw) - 1) * 100;
    const benchCagrExpected = (Math.pow(benchGrowth, 1 / yearsRaw) - 1) * 100;
    const volExpected = Math.sqrt(434 / 299) * Math.sqrt(252);
    const teExpected = Math.sqrt(134 / 299) * Math.sqrt(252);

    checks.push(c("cycle-beta-125", "cov/var = (2.5/3)/(2/3) = 1.25 → 125", "the 3-day cycle", 125, r.betaPct!, 0.01));
    checks.push(c("cycle-alpha-75.6", "intercept 0.3%/day × 252", "the 3-day cycle", 75.6, r.alphaPct!, 0.01));
    checks.push(c("cycle-down-capture-50", "mean(−0.5)/mean(−1) × 100", "the 3-day cycle", 50, r.downsideCapturePct!, 0.01));
    checks.push(c("cycle-up-capture-200", "mean(2)/mean(1) × 100", "the 3-day cycle", 200, r.upsideCapturePct!, 0.01));
    checks.push(c("cycle-te", "√(134/299) × √252 (annualised n−1 stdev of active)", "the 3-day cycle", Math.round(teExpected * 100) / 100, r.trackingErrorPct!, 0.01));
    checks.push(c("cycle-vol", "√(434/299) × √252", "the 3-day cycle", Math.round(volExpected * 100) / 100, r.volPct!, 0.01));
    checks.push(c("cycle-total-return", "(1.02·0.995·0.994)^100 − 1", "the 3-day cycle", Math.round((fundGrowth - 1) * 10000) / 100, r.totalReturnPct!, 0.01));
    checks.push(c("cycle-td", "fund CAGR − bench CAGR over the same window", "the 3-day cycle", Math.round((fundCagrExpected - benchCagrExpected) * 100) / 100, r.trackingDifferencePct!, 0.02));
    checks.push(c("cycle-sharpe", "(CAGR − 6.5)/vol", "rf 6.5%", Math.round(((fundCagrExpected - 6.5) / volExpected) * 100) / 100, r.sharpe!, 0.02));

    const marDailyPct = 6.5 / 252;
    const lpm = (Math.pow(-0.5 - marDailyPct, 2) + Math.pow(-0.6 - marDailyPct, 2) + 0) / 3;
    const ddAnnualPct = Math.sqrt(lpm) * Math.sqrt(252);
    const sortinoExpected = (fundCagrExpected - 6.5) / ddAnnualPct;
    checks.push(c("cycle-sortino", "(CAGR − 6.5)/annualised LPM₂ vs MAR", "rf 6.5%", Math.round(sortinoExpected * 100) / 100, r.sortino!, 0.02));
    checks.push(c("cycle-coverage-301", "301 joined points, 300/365.25 = 0.82y", "the 3-day cycle", 301, r.coverage.commonPoints, 0.001));
    checks.push(c("cycle-window-years", "round(300/365.25, 2)", "the 3-day cycle", 0.82, r.coverage.windowYears!, 0.001));
    checks.push(c("cycle-no-unexplained-nulls", "everything computable computed ⇒ no notes", "the 3-day cycle", 1, r.notes.length === 0 ? 1 : 0, 0.001));
  }

  {
    const dates = seriesFromCycle("2023-01-01", 10, Array<number>(99).fill(0));
    const r = computeFundRiskMetrics({ fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })), bench: dates.map((d) => ({ dateKey: d.dateKey, close: 100 })) });
    checks.push(c("short-all-null", "100 < 250 common points ⇒ every metric null", "the 100-point gate", 1,
      [r.totalReturnPct, r.cagrPct, r.volPct, r.sharpe, r.sortino, r.maxDrawdownPct, r.alphaPct, r.betaPct, r.trackingErrorPct, r.trackingDifferencePct, r.downsideCapturePct, r.upsideCapturePct].every((v) => v === null) ? 1 : 0, 0.001));
    checks.push(c("short-note-present", "the reason names the 250-point bar", "the 100-point gate", 1, r.notes.some((n) => n.includes("250")) ? 1 : 0, 0.001));
  }

  {
    const dates = seriesFromCycle("2023-01-01", 10, Array<number>(300).fill(0.001));
    const r = computeFundRiskMetrics({ fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })), bench: [] });
    checks.push(c("no-bench-nulls", "empty bench ⇒ all null + note", "missing bench", 1,
      r.coverage.commonPoints === 0 && r.coverage.benchPoints === 0 && r.cagrPct === null && r.notes.some((n) => n.includes("benchmark")) ? 1 : 0, 0.001));
  }

  {

    const t0 = Date.parse("2023-01-01T00:00:00Z");
    const fund: { dateKey: string; nav: number }[] = [{ dateKey: "2023-01-01", nav: 100 }];
    const bench: { dateKey: string; close: number }[] = [{ dateKey: "2023-01-01", close: 1000 }];
    for (let i = 0; i < 300; i++) {
      const down = i % 15 === 14;
      const dk = new Date(t0 + (i + 1) * 86_400_000).toISOString().slice(0, 10);
      fund.push({ dateKey: dk, nav: fund[fund.length - 1]!.nav * (1 + (down ? -0.005 : 0.005)) });
      bench.push({ dateKey: dk, close: bench[bench.length - 1]!.close * (1 + (down ? -0.01 : 0.01)) });
    }
    const r = computeFundRiskMetrics({ fundNav: fund, bench, riskFreePct: 6.5 });
    checks.push(c("slope-gate-beta-null", "20 < 30 bench-down days ⇒ no honest slope to measure", "the 15-day cycle", null, r.betaPct as unknown as number));
    checks.push(c("slope-gate-alpha-null", "same gate, the intercept with it", "the 15-day cycle", null, r.alphaPct as unknown as number));
    checks.push(c("slope-gate-note", "the reason names the alpha/beta abstention", "the 15-day cycle", 1, r.notes.some((n) => n.includes("alpha and beta abstain")) ? 1 : 0, 0.001));
    checks.push(c("slope-gate-down-null", "the down capture abstains too (same 20 days)", "the 15-day cycle", null, r.downsideCapturePct as unknown as number));
    checks.push(c("slope-gate-upside-ok", "the up side still computes: 0.5/1.0 × 100", "the 15-day cycle", 50, r.upsideCapturePct!, 0.01));
  }

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
