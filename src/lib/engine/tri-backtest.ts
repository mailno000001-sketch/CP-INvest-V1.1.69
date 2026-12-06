export interface DividendLeg {

  amount: number;

  priceOnExDate: number | null;
}

export interface DividendFactorResult {

  factor: number;

  counted: number;

  skipped: number;
}

export function dividendReinvestmentFactor(divs: readonly DividendLeg[]): DividendFactorResult {
  let factor = 1;
  let counted = 0;
  let skipped = 0;
  for (const d of Array.isArray(divs) ? divs : []) {
    if (d == null || typeof d.amount !== "number" || !Number.isFinite(d.amount) || d.amount <= 0) {
      if (d != null) skipped += 1;
      continue;
    }
    if (typeof d.priceOnExDate !== "number" || !Number.isFinite(d.priceOnExDate) || d.priceOnExDate <= 0) {
      skipped += 1;
      continue;
    }
    factor *= 1 + d.amount / d.priceOnExDate;
    counted += 1;
  }
  return { factor, counted, skipped };
}

export function totalReturnCagrPct(
  entryPrice: number,
  exitPrice: number,
  yearsHeld: number,
  factor: number,
): number | null {
  if (
    !(entryPrice > 0) || !(exitPrice > 0) || !(yearsHeld > 0) ||
    !Number.isFinite(factor) || !(factor > 0)
  ) return null;
  return (Math.pow((exitPrice / entryPrice) * factor, 1 / yearsHeld) - 1) * 100;
}

export interface SeriesPoint {
  dateKey: string;
  value: number;
}

export interface BenchmarkWindowCagr {

  fromKey: string | null;
  toKey: string | null;
  fromValue: number | null;
  toValue: number | null;

  years: number | null;
  cagrPct: number | null;
}

export function benchmarkCagrBetween(
  points: readonly SeriesPoint[],
  fromKey: string,
  toKey: string,
): BenchmarkWindowCagr {
  const clean = (Array.isArray(points) ? points : [])
    .filter((p) => p != null && typeof p.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) &&
      typeof p.value === "number" && Number.isFinite(p.value) && p.value > 0)
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
  const out: BenchmarkWindowCagr = { fromKey: null, toKey: null, fromValue: null, toValue: null, years: null, cagrPct: null };
  if (clean.length === 0 || !(fromKey < toKey)) return out;
  let from: SeriesPoint | null = null;
  let to: SeriesPoint | null = null;
  for (const p of clean) {
    if (p.dateKey <= fromKey) from = p;
    if (p.dateKey <= toKey) to = p;
  }
  if (from == null || to == null) return out;
  const msPerDay = 86_400_000;
  const years = (Date.parse(`${to.dateKey}T00:00:00Z`) - Date.parse(`${from.dateKey}T00:00:00Z`)) / (msPerDay * 365.25);
  out.fromKey = from.dateKey;
  out.toKey = to.dateKey;
  out.fromValue = from.value;
  out.toValue = to.value;
  out.years = years;
  if (years > 0) out.cagrPct = (Math.pow(to.value / from.value, 1 / years) - 1) * 100;
  return out;
}

export interface BenchmarkComparisonInput {
  pricePoints: readonly SeriesPoint[];
  triPoints: readonly SeriesPoint[];
  fromKey: string;
  toKey: string;

  strategyMedianCagrPct: number | null;
}

export interface BenchmarkComparison {
  fromKey: string;
  toKey: string;
  priceCagrPct: number | null;
  triCagrPct: number | null;

  dividendGapPp: number | null;

  strategyVsPricePp: number | null;

  strategyVsTriPp: number | null;
  note: string;
}

export function buildBenchmarkComparison(input: BenchmarkComparisonInput): BenchmarkComparison {
  const price = benchmarkCagrBetween(input.pricePoints ?? [], input.fromKey, input.toKey);
  const tri = benchmarkCagrBetween(input.triPoints ?? [], input.fromKey, input.toKey);
  const strat = typeof input.strategyMedianCagrPct === "number" && Number.isFinite(input.strategyMedianCagrPct)
    ? input.strategyMedianCagrPct
    : null;
  const dividendGapPp = price.cagrPct != null && tri.cagrPct != null ? tri.cagrPct - price.cagrPct : null;
  const strategyVsPricePp = strat != null && price.cagrPct != null ? strat - price.cagrPct : null;
  const strategyVsTriPp = strat != null && tri.cagrPct != null ? strat - tri.cagrPct : null;

  const missing: string[] = [];
  if (price.cagrPct == null) missing.push("the NIFTY 50 price series (MarketIndicatorPoint NIFTY_50 — FETCH ALL's market stage stores it)");
  if (tri.cagrPct == null) missing.push("the NIFTY 50 TRI series (BenchmarkRow NIFTY_50_TRI — the NIFTYBEES adjusted-close proxy)");
  const parts: string[] = [];
  if (price.cagrPct != null && tri.cagrPct != null) {
    parts.push(
      `over ${input.fromKey} → ${input.toKey}: price index ${price.cagrPct.toFixed(2)}%/yr vs TRI ${tri.cagrPct.toFixed(2)}%/yr — the dividend gap is ${(dividendGapPp ?? 0).toFixed(2)}pp/yr (the price index quietly deducts it)`,
    );
    if (strat != null) {
      parts.push(
        `the strategy's median reads ${strategyVsPricePp != null ? (strategyVsPricePp >= 0 ? "+" : "") + strategyVsPricePp.toFixed(2) : "?"}pp vs the PRICE index but ${strategyVsTriPp != null ? (strategyVsTriPp >= 0 ? "+" : "") + strategyVsTriPp.toFixed(2) : "?"}pp vs the TRI — the honest comparison is the TRI one`,
      );
    }
  }
  if (missing.length > 0) parts.push(`not yet measurable: ${missing.join(" and ")} — the comparison abstains on the missing leg(s), never guesses`);
  if (parts.length === 0) parts.push("no strategy median was supplied — the benchmark legs stand alone");

  return {
    fromKey: input.fromKey,
    toKey: input.toKey,
    priceCagrPct: price.cagrPct != null ? Math.round(price.cagrPct * 100) / 100 : null,
    triCagrPct: tri.cagrPct != null ? Math.round(tri.cagrPct * 100) / 100 : null,
    dividendGapPp: dividendGapPp != null ? Math.round(dividendGapPp * 100) / 100 : null,
    strategyVsPricePp: strategyVsPricePp != null ? Math.round(strategyVsPricePp * 100) / 100 : null,
    strategyVsTriPp: strategyVsTriPp != null ? Math.round(strategyVsTriPp * 100) / 100 : null,
    note: parts.join(" · "),
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function triBacktestSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const f = dividendReinvestmentFactor([
    { amount: 10, priceOnExDate: 100 },
    { amount: 11, priceOnExDate: 121 },
  ]);
  checks.push(c("factor-two-divs", "Π(1+a/p): 1.1 × 12/11 = 1.2 exactly", "10@100, 11@121", 1.2, f.factor, 0.0001));
  checks.push(c("factor-counted", "both dividends counted", "2 legs", 2, f.counted, 0.001));
  checks.push(c("factor-none", "no dividends ⇒ factor 1, nothing skipped", "[]", 1, dividendReinvestmentFactor([]).factor, 0.0001));
  const skip = dividendReinvestmentFactor([
    { amount: 10, priceOnExDate: 100 },
    { amount: 5, priceOnExDate: null },
    { amount: 0, priceOnExDate: 200 },
    { amount: -3, priceOnExDate: 200 },
  ]);
  checks.push(c("factor-skips", "the one good leg survives: factor 1.1, the rest skipped", "4 legs, 1 good", 1.1, skip.factor, 0.0001));
  checks.push(c("factor-skip-count", "3 skipped, 1 counted", "4 legs, 1 good", 3, skip.skipped, 0.001));

  const tr = totalReturnCagrPct(100, 200, 4, 1.2);
  checks.push(c("tr-cagr", "(2 × 1.2)^(1/4) − 1", "100→200, 4y, ×1.2", 24.4665, tr, 0.001));

  checks.push(c("tr-cagr-factor-1", "factor 1 ⇒ the price CAGR 2^(1/4) − 1", "100→200, 4y", 18.9207, totalReturnCagrPct(100, 200, 4, 1), 0.001));
  checks.push(c("tr-cagr-null", "non-positive price ⇒ null", "entry 0", null, totalReturnCagrPct(0, 200, 4, 1)));
  checks.push(c("tr-cagr-null-years", "years ≤ 0 ⇒ null", "0y", null, totalReturnCagrPct(100, 200, 0, 1)));

  const series: SeriesPoint[] = [
    { dateKey: "2022-01-01", value: 100 },
    { dateKey: "2023-01-01", value: 110 },
    { dateKey: "2026-01-01", value: 207.36 },
  ];

  const w = benchmarkCagrBetween(series, "2022-01-01", "2026-01-01");
  checks.push(c("bench-cagr-exact", "1.2^4 over 4y ⇒ exactly 20%/yr", "100 → 207.36", 20, w.cagrPct, 0.001));
  checks.push(c("bench-years", "the span is 4 years", "2022 → 2026", 4, w.years, 0.001));

  const asOf = benchmarkCagrBetween(series, "2022-06-01", "2026-01-01");
  checks.push(c("bench-asof-from", "fromKey 2022-06-01 ⇒ the 2022-01-01 point", "as-of", 1, asOf.fromKey === "2022-01-01" ? 1 : 0, 0.001));

  const early = benchmarkCagrBetween(series, "2021-01-01", "2026-01-01");
  checks.push(c("bench-early-null", "fromKey before the first point ⇒ cagr null", "2021-01-01", null, early.cagrPct));

  checks.push(c("bench-to-early-null", "toKey before the series ⇒ null", "to 2021-01-01", null, benchmarkCagrBetween(series, "2020-01-01", "2021-01-01").cagrPct));

  const onPoint = benchmarkCagrBetween(series, "2022-01-01", "2023-01-01");

  checks.push(c("bench-inclusive", "toKey ON the point ⇒ that point, 365d/365.25y ⇒ 10.0072%", "100 → 110, 365d", 10.0072, onPoint.cagrPct, 0.001));

  const cmp = buildBenchmarkComparison({
    pricePoints: [
      { dateKey: "2022-01-01", value: 100 },
      { dateKey: "2026-01-01", value: 146.41 },
    ],
    triPoints: [
      { dateKey: "2022-01-01", value: 100 },
      { dateKey: "2026-01-01", value: 207.36 },
    ],
    fromKey: "2022-01-01",
    toKey: "2026-01-01",
    strategyMedianCagrPct: 25,
  });
  checks.push(c("cmp-price", "1.1^4 over 4y ⇒ 10%/yr", "price leg", 10, cmp.priceCagrPct, 0.001));
  checks.push(c("cmp-tri", "1.2^4 over 4y ⇒ 20%/yr", "TRI leg", 20, cmp.triCagrPct, 0.001));
  checks.push(c("cmp-gap", "TRI − price = 10pp (the hidden dividend yield)", "the gap", 10, cmp.dividendGapPp, 0.001));
  checks.push(c("cmp-vs-price", "25 − 10 = +15pp (the flattered read)", "vs price", 15, cmp.strategyVsPricePp, 0.001));
  checks.push(c("cmp-vs-tri", "25 − 20 = +5pp (THE HONEST read)", "vs TRI", 5, cmp.strategyVsTriPp, 0.001));
  checks.push(c("cmp-note-honest", "the note names the TRI comparison as the honest one", "the note", 1, cmp.note.includes("honest") ? 1 : 0, 0.001));

  const noTri = buildBenchmarkComparison({
    pricePoints: [
      { dateKey: "2022-01-01", value: 100 },
      { dateKey: "2026-01-01", value: 146.41 },
    ],
    triPoints: [],
    fromKey: "2022-01-01",
    toKey: "2026-01-01",
    strategyMedianCagrPct: 25,
  });
  checks.push(c("cmp-missing-tri-gap", "no TRI ⇒ gap null", "empty TRI", null, noTri.dividendGapPp));
  checks.push(c("cmp-missing-tri-vs", "no TRI ⇒ vs-TRI null (never vs the price proxy)", "empty TRI", null, noTri.strategyVsTriPp));
  checks.push(c("cmp-missing-note", "the note names the TRI series and its FETCH ALL home", "empty TRI", 1, noTri.note.includes("NIFTY_50_TRI") ? 1 : 0, 0.001));

  const noStrat = buildBenchmarkComparison({
    pricePoints: [
      { dateKey: "2022-01-01", value: 100 },
      { dateKey: "2026-01-01", value: 146.41 },
    ],
    triPoints: [
      { dateKey: "2022-01-01", value: 100 },
      { dateKey: "2026-01-01", value: 207.36 },
    ],
    fromKey: "2022-01-01",
    toKey: "2026-01-01",
    strategyMedianCagrPct: null,
  });
  checks.push(c("cmp-no-strategy", "no strategy ⇒ spreads null, gap stands", "null median", null, noStrat.strategyVsTriPp));
  checks.push(c("cmp-no-strategy-gap", "the gap does not need the strategy", "null median", 10, noStrat.dividendGapPp, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
