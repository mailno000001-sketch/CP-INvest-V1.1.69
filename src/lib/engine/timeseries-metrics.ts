import { calmarRatio, downsideDeviation, maxDrawdownPct, sharpe, sortino, stdev } from "./math";

export interface TwrObservation {

  periodKey: string;

  value: number | null;

  investedToDate: number | null;
}

export interface FlowAdjustedSeries {

  returns: Array<{ periodKey: string; returnPct: number }>;

  skipped: number;
  note: string;
}

export function flowAdjustedReturns(observations: readonly TwrObservation[]): FlowAdjustedSeries {
  const obs = (Array.isArray(observations) ? observations : [])
    .filter((o) => o != null && typeof o.periodKey === "string" && o.periodKey.length > 0)
    .slice()
    .sort((a, b) => (a.periodKey < b.periodKey ? -1 : a.periodKey > b.periodKey ? 1 : 0));
  const returns: Array<{ periodKey: string; returnPct: number }> = [];
  let skipped = 0;
  for (let i = 1; i < obs.length; i++) {
    const prev = obs[i - 1]!;
    const cur = obs[i]!;
    if (
      prev.value == null || !(prev.value > 0) ||
      cur.value == null || !(cur.value >= 0) ||
      prev.investedToDate == null || cur.investedToDate == null
    ) {
      skipped += 1;
      continue;
    }
    const netFlow = cur.investedToDate - prev.investedToDate;
    if (!Number.isFinite(netFlow)) {
      skipped += 1;
      continue;
    }
    const r = (cur.value - netFlow) / prev.value - 1;
    if (!Number.isFinite(r)) {
      skipped += 1;
      continue;
    }
    returns.push({ periodKey: cur.periodKey, returnPct: r * 100 });
  }
  return {
    returns,
    skipped,
    note:
      returns.length === 0
        ? "no linkable period pair yet — the corpus ledger needs ≥ 2 valued observations with the invested leg (the reading abstains, never guesses)"
        : `${returns.length} flow-adjusted period return(s)${skipped > 0 ? `, ${skipped} period(s) skipped for missing value/invested legs` : ""} — flows assumed at period-end (the monthly-TWR convention, stated)`,
  };
}

export interface TimeSeriesRiskMetrics {

  n: number;

  totalReturnPct: number | null;

  cagrPct: number | null;

  volPct: number | null;

  sharpe: number | null;

  sortino: number | null;

  maxDrawdownPct: number | null;

  calmar: number | null;
  note: string;
}

export function timeSeriesRiskMetrics(returnsPct: readonly number[], periodsPerYear: number): TimeSeriesRiskMetrics {
  const r = (Array.isArray(returnsPct) ? returnsPct : []).filter(
    (x) => typeof x === "number" && Number.isFinite(x) && x > -100,
  );
  const n = r.length;
  const base: TimeSeriesRiskMetrics = {
    n,
    totalReturnPct: null,
    cagrPct: null,
    volPct: null,
    sharpe: null,
    sortino: null,
    maxDrawdownPct: null,
    calmar: null,
    note: "",
  };
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0 || n < 2) {
    return {
      ...base,
      note: `${n} return(s) — the time-series metrics need ≥ 2 (stdev and the drawdown path both do); the reading abstains`,
    };
  }

  const wealth: number[] = [100];
  let growth = 1;
  for (const x of r) {
    growth *= 1 + x / 100;
    wealth.push(100 * growth);
  }
  const totalReturnPct = (growth - 1) * 100;
  const cagrPct = (Math.pow(growth, periodsPerYear / n) - 1) * 100;
  const sd = stdev(r);
  const volPct = sd != null ? sd * Math.sqrt(periodsPerYear) : null;
  const meanPct = r.reduce((s, x) => s + x, 0) / n;
  const dd = downsideDeviation(r, 0);
  const mdd = maxDrawdownPct(wealth);
  const sharpeRatio = sharpe(meanPct, 0, sd, periodsPerYear);
  const sortinoRatio = sortino(meanPct, 0, dd, periodsPerYear);
  const calmar = calmarRatio(cagrPct, mdd);
  return {
    n,
    totalReturnPct,
    cagrPct,
    volPct,
    sharpe: sharpeRatio,
    sortino: sortinoRatio,
    maxDrawdownPct: mdd,
    calmar,
    note: `${n} period(s) at ${periodsPerYear}/yr: CAGR ${cagrPct.toFixed(2)}%, vol ${volPct != null ? volPct.toFixed(2) : "?"}%, maxDD ${mdd != null ? mdd.toFixed(2) : "?"}% — Sharpe/Sortino at risk-free 0 (stated; the risk-free series is an extension, never a guess), drawdown on the compounded wealth path`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function timeseriesSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const s = flowAdjustedReturns([
    { periodKey: "2026-01", value: 100, investedToDate: 0 },
    { periodKey: "2026-02", value: 120, investedToDate: 20 },
    { periodKey: "2026-03", value: 132, investedToDate: 20 },
  ]);
  checks.push(c("twr-first", "(120 − 20)/100 − 1 = 0% (the SIP earns nothing its arrival month)", "V100→120, I0→20", 0, s.returns[0]?.returnPct, 0.0001));
  checks.push(c("twr-second", "(132 − 0)/120 − 1 = +10%", "V120→132, I flat", 10, s.returns[1]?.returnPct, 0.0001));
  checks.push(c("twr-count", "two links from three observations", "3 obs", 2, s.returns.length, 0.001));

  const wd = flowAdjustedReturns([
    { periodKey: "2026-01", value: 200, investedToDate: 50 },
    { periodKey: "2026-02", value: 190, investedToDate: 40 },
  ]);
  checks.push(c("twr-withdrawal", "(190 + 10)/200 − 1 = 0% — a ₹10 withdrawal is not a loss", "V200→190, I50→40", 0, wd.returns[0]?.returnPct, 0.0001));

  const gap = flowAdjustedReturns([
    { periodKey: "2026-01", value: 100, investedToDate: 0 },
    { periodKey: "2026-02", value: null, investedToDate: 10 },
    { periodKey: "2026-03", value: 130, investedToDate: 10 },
  ]);
  checks.push(c("twr-skip", "the unvalued middle month breaks BOTH links (0 returns survive)", "null middle", 0, gap.returns.length, 0.001));
  checks.push(c("twr-skip-count", "skipped = 2", "null middle", 2, gap.skipped, 0.001));

  const unsorted = flowAdjustedReturns([
    { periodKey: "2026-03", value: 132, investedToDate: 20 },
    { periodKey: "2026-01", value: 100, investedToDate: 0 },
    { periodKey: "2026-02", value: 120, investedToDate: 20 },
  ]);
  checks.push(c("twr-sorted", "input order does not matter (sorted by periodKey)", "shuffled 3 obs", 10, unsorted.returns[1]?.returnPct, 0.0001));

  const flat = timeSeriesRiskMetrics([10, 10], 1);
  checks.push(c("ts-total-flat", "1.1 × 1.1 − 1 = 21%", "[10,10]", 21, flat.totalReturnPct, 0.0001));
  checks.push(c("ts-cagr-flat", "(1.21)^(1/2) − 1 = 10% exactly", "[10,10] at 1/yr", 10, flat.cagrPct, 0.0001));
  checks.push(c("ts-sharpe-null", "zero variance ⇒ Sharpe null (undefined, never ∞)", "[10,10]", null, flat.sharpe));
  checks.push(c("ts-sortino-null", "no downside ⇒ Sortino null", "[10,10]", null, flat.sortino));
  checks.push(c("ts-calmar-null", "no drawdown ⇒ Calmar null", "[10,10]", null, flat.calmar));
  checks.push(c("ts-maxdd-flat", "an all-rising path ⇒ maxDD 0 (never positive)", "[10,10]", 0, flat.maxDrawdownPct, 0.0001));

  const alt = timeSeriesRiskMetrics([10, -10, 10, -10], 2);
  checks.push(c("ts-total-alt", "1.1×0.9×1.1×0.9 − 1 = −1.99%", "[10,−10,10,−10]", -1.99, alt.totalReturnPct, 0.0001));
  checks.push(c("ts-cagr-alt", "(0.9801)^(2/4) − 1 = −1% exactly", "4 periods at 2/yr", -1, alt.cagrPct, 0.0001));
  checks.push(c("ts-maxdd-alt", "trough 98.01 from peak 110 ⇒ −10.9%", "the wealth path", -10.9, alt.maxDrawdownPct, 0.0001));
  checks.push(c("ts-calmar-alt", "−1 / 10.9 = −0.091743…", "CAGR/maxDD", -0.091743, alt.calmar, 0.0001));

  checks.push(c("ts-vol-alt", "stdev 10 × √2 = 14.1421%", "4 periods at 2/yr", 14.1421, alt.volPct, 0.001));

  checks.push(c("ts-sharpe-zero-mean", "mean 0 with variance ⇒ Sharpe exactly 0", "[10,−10,10,−10]", 0, alt.sharpe, 0.0001));

  checks.push(c("ts-sortino-alt", "mean 0 ⇒ Sortino 0 (the LPM₂ denominator exists: √50)", "[10,−10,10,−10]", 0, alt.sortino, 0.0001));

  const monthly = timeSeriesRiskMetrics([3, -1, 3, -1, 3, -1, 3, -1, 3, -1, 3, -1], 12);
  checks.push(c("ts-sharpe-monthly", "mean 1 / stdev 2 × √12 = 1.7321", "12 months", 1.7321, monthly.sharpe, 0.001));

  const thin = timeSeriesRiskMetrics([5], 12);
  checks.push(c("ts-thin-null", "< 2 returns ⇒ all metrics null", "[5]", null, thin.cagrPct));
  checks.push(c("ts-thin-note", "the note names the floor", "[5]", 1, thin.note.includes("≥ 2") ? 1 : 0, 0.001));

  const wipe = timeSeriesRiskMetrics([-100, 10], 1);
  checks.push(c("ts-wipeout-guard", "a −100% leg is excluded (the growth path cannot cross zero)", "[−100,10]", 1, wipe.n, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
