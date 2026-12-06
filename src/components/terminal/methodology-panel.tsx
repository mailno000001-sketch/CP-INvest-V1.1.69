"use client";

import * as React from "react";
import { ChevronDown, Database, FlaskConical, Scale, BookOpen, Cog, Trophy, Boxes, Filter, ArrowRight, Layers, Sigma } from "lucide-react";
import { cn } from "@/lib/utils";
import { DATA_SOURCE_HIERARCHY, IMPORT_PIPELINE_NOTE, type DataSourceDef } from "@/lib/engine/types";
import { ENGINES, ENGINE_CATEGORIES } from "@/lib/engine/registry";
import { FactorMathPanel } from "./wave-a-panels";

interface RuleEngineDoc {
  version: string;
  determinism: string;
  noRuleBending: string;
  engines: { key: string; title: string; rules: string; verdict?: string }[];
  thresholds: Record<string, Record<string, number>>;
}

interface MethodologyDoc {
  ruleEngine?: RuleEngineDoc;

  estimateFreeze?: Array<{ quarterKey: string; capturedAtKey: string; note: string }>;
  dataRules: Record<string, string>;
  formulas: { name: string; formula: string; notes: string }[];
  scores: Record<string, Record<string, string>>;
  industryAdjustments: { group: string; treatment: string }[];
  part2v2?: Record<string, string | Record<string, string>>;
}

interface MetaUniverse {
  companyCount: number;
  byCapBand: { band: string; count: number }[];
  newlyListedSince2020: number;
  companiesWithOrderData: number;
  psuOrGovernmentLinked: number;
  financialCompanies: number;
}

interface MetaDoc {
  universe?: MetaUniverse;
  importPipeline?: string;
  sourceHierarchy?: DataSourceDef[];
  sourceNote?: string;
  latestFy?: string | null;
  liveImported?: boolean;
  liveCompanies?: number;
  asOf?: string;
}

const GROWTH_FACTORS: { factor: string; max: number; basis: string }[] = [
  { factor: "Historical revenue CAGR", max: 15, basis: "MEASURED" },
  { factor: "Historical EPS CAGR", max: 15, basis: "MEASURED" },
  { factor: "Order-book growth", max: 10, basis: "MEASURED (where disclosed)" },
  { factor: "Order book ÷ revenue", max: 10, basis: "MEASURED (where disclosed)" },
  { factor: "Capacity expansion (capex trend)", max: 10, basis: "ESTIMATE" },
  { factor: "New contracts (12-mo announcements)", max: 10, basis: "MEASURED announcements" },
  { factor: "Industry growth (sector median)", max: 10, basis: "MEASURED" },
  { factor: "Market opportunity (moat input)", max: 5, basis: "QUALITATIVE INPUT" },
  { factor: "Margin potential", max: 5, basis: "MEASURED margin trend" },
  { factor: "Debt capacity (funding headroom)", max: 5, basis: "MEASURED" },
  { factor: "Government-spending relevance", max: 5, basis: "QUALITATIVE INPUT" },

  { factor: "Management guidance", max: 5, basis: "QUALITATIVE INPUT — AI-extracted when deep research surfaces it (a promise, not data); else DATA UNAVAILABLE" },
];

const MATH_KERNEL: { fn: string; formula: string; where: string; rule: string }[] = [
  {
    fn: "safeDiv(a, b)",
    formula: "a / b",
    where: "all ratio metrics (ROCE, margins, D/E…)",
    rule: "b ≈ 0 or any null input → null — a ratio never divides by zero and never shows 0",
  },
  {
    fn: "avg2(open, close)",
    formula: "(open + close) / 2",
    where: "balance-sheet averages for every ratio",
    rule: "single disclosed value → that value; both missing → null",
  },
  {
    fn: "cagr(start, end, years)",
    formula: "(end/start)^(1/years) − 1",
    where: "revenue/EPS/NAV multi-year growth",
    rule: "GEOMETRIC, never arithmetic; sign-change endpoints → null; years ≤ 0 → null",
  },
  {
    fn: "yoyGrowth(prev, curr)",
    formula: "(curr/prev − 1) × 100",
    where: "year-by-year tests (the Saurabh Mukherjea book screen…)",
    rule: "prevAdjacent() guards the gap: a 2-year-old row is NEVER treated as prior year",
  },
  {
    fn: "mean / median / stdev",
    formula: "arithmetic mean · middle value · population σ",
    where: "peer groups, category medians, price statistics",
    rule: "median over mean for skewed peer sets (fund categories); <2 points → null for σ",
  },
  {
    fn: "weightedAvg(items)",
    formula: "Σ(wᵢ·vᵢ) / Σwᵢ",
    where: "mutual-fund holdings quality · growth blend",
    rule: "wᵢ ≤ 0 ignored; Σwᵢ = 0 → null. Kernel stays UNROUNDED — callers round at REPORT time (1dp)",
  },
  {
    fn: "bandScore / inverseBandScore",
    formula: "clamp((x − low)/(high − low), 0, 1) × max",
    where: "every transparent score component (0–max anchors)",
    rule: "null propagates — an unscored component stays unscored; inverse variant flips the direction (lower is better)",
  },
  {
    fn: "navHistoryStats(points)",
    formula: "abs = (last/first − 1)×100 · cagr = (last/first)^(365.25/days) − 1",
    where: "tracked mutual-fund NAV history",
    rule: "points the TERMINAL recorded itself (never backfilled); annualised only when span ≥ 30 days; <2 points → all null",
  },
  {
    fn: "fundScore rescale",
    formula: "Σscored / ΣscoredMax × 100",
    where: "mutual-fund engine (4 pillars × 25)",
    rule: "MIN_SCORE_COVERAGE: ≥2 pillars AND ≥50/100 evidence — a single lonely pillar NEVER rescales to a publishable score; coverage is shown in the UI",
  },
  {
    fn: "pctChange(start, end)",
    formula: "(end/start − 1) × 100",
    where: "score-history trend, prediction inputs, any 'X% up/down'",
    rule: "ONE definition of percent change; start ≤ 0 → null (undefined change from zero)",
  },
  {
    fn: "geoMeanPct(rates)",
    formula: "((1+r₁/100)·…·(1+rₙ/100))^(1/n) − 1",
    where: "averaging multi-period growth rates",
    rule: "compounding average — arithmetic mean OVERSTATES growth; any rate ≤ −100% breaks the chain → null",
  },
  {
    fn: "percentile(values, p)",
    formula: "linear interpolation between closest ranks",
    where: "peer percentiles (median = p50 by definition)",
    rule: "nulls skipped, never zeroed; p clamped into [0, 100]",
  },
  {
    fn: "zscore(x, mean, σ)",
    formula: "(x − mean) / σ",
    where: "standardising metrics against a peer group",
    rule: "σ ≈ 0 (no dispersion) → null — a z-score is meaningless when everyone is identical",
  },
  {
    fn: "monthlyDrift(annualPct)",
    formula: "(1 + annual/100)^(1/12) − 1",
    where: "forward-prediction monthly compounding path",
    rule: "the honest month-by-month shape of an annual rate — never annual ÷ 12 (that understates compounding)",
  },
  {
    fn: "sampleStdev / variance",
    formula: "σ with (n−1) · population σ²",
    where: "risk analytics (returns dispersion)",
    rule: "<2 defined points → null; NaN/±Infinity inputs count as missing, never as data",
  },
  {
    fn: "covariance / correlation / beta",
    formula: "cov(x,y) = Σ(x−x̄)(y−ȳ)/n · ρ = cov/(σx·σy) · β = cov(x,y)/σ²market",
    where: "risk analytics — beta of a stock vs its tracked benchmark",
    rule: "series aligned pairwise by index (a missing side drops the pair, never re-pairs); <3 pairs or σ ≈ 0 → null",
  },
  {
    fn: "logReturns(prices)",
    formula: "ln(pₜ / pₜ₋₁)",
    where: "risk analytics volatility + Sharpe/Sortino inputs",
    rule: "consecutive defined prices only — a null day breaks the pair, never bridges it",
  },
  {
    fn: "annualizedVolPct(σ, periods)",
    formula: "σ × √periods × 100 (252 trading days default)",
    where: "risk analytics — annualised volatility",
    rule: "time-additive scaling for INDEPENDENT returns — the standard √time rule, documented in the panel",
  },
  {
    fn: "maxDrawdownPct(prices)",
    formula: "min over t of (pₜ − running max)/running max × 100",
    where: "risk analytics — worst peak-to-trough fall",
    rule: "never positive; an all-rising series returns exactly 0; nulls compacted before pairing",
  },
  {
    fn: "sma / ema(values, n)",
    formula: "trailing n-mean · exponential with α = 2/(n+1)",
    where: "risk analytics — SMA-50 / EMA-20 trend levels",
    rule: "SMA emits null until the full window exists; EMA seeds at the first defined value and pauses (never resets) on null days",
  },
  {
    fn: "rsi(prices, 14)",
    formula: "100 − 100/(1 + RS), Wilder-smoothed gains/losses",
    where: "risk analytics — momentum indicator",
    rule: "< period+1 defined prices → null; avgLoss ≈ 0 → 100 by definition (all gains)",
  },
  {
    fn: "linregTrend(points)",
    formula: "least squares slope/intercept + r² = 1 − SSE/SST",
    where: "risk analytics — trend quality of the tracked series",
    rule: "all-identical x or <2 points → null (a trend needs at least a slope to exist)",
  },
  {
    fn: "rangePositionPct(price, low, high)",
    formula: "(price − low)/(high − low) × 100, clamped [0, 100]",
    where: "52-week range position (stock dossier)",
    rule: "high ≤ low (bad row) → null — never an inverted position",
  },
  {
    fn: "sharpe / sortino(mean, rf, σ)",
    formula: "(mean − rf)/σ × √periods · downside σ uses only min(r − target, 0)",
    where: "risk analytics — annualised risk-adjusted return",
    rule: "σ ≈ 0 → null; Sortino punishes only downside — upside volatility is not risk",
  },
  {
    fn: "downsideDeviation(returns, target)",
    formula: "LPM₂: √E[min(rₜ − target, 0)²] over ALL returns",
    where: "Sortino input (risk analytics)",
    rule: "zeros count in the denominator — dropping them would understate the risk",
  },
  {
    fn: "xirr(cashflows)",
    formula: "the rate where Σ cfₜ/(1+r)^(t/365.25) = 0 (Newton + bisection fallback)",
    where: "money-weighted portfolio/SIP returns",
    rule: "needs both a negative and positive flow; no bracketed root → null — never a fabricated IRR",
  },
  {
    fn: "sipFutureValue / sipForGoal",
    formula: "annuity-due FV at r/12 monthly (optional annual step-up) · exact inverse for a target corpus",
    where: "Planner — SIP & GOAL PLANNER tab",
    rule: "annuity-due (investment at period START — the real SIP date); rate ≤ −100% or years ≤ 0 → null",
  },
  {
    fn: "doublingTimeYears(rate)",
    formula: "ln 2 / ln(1 + r)",
    where: "Planner, what-if tab",
    rule: "the honest Rule-of-72 — exact, not the 72 approximation; rate ≤ 0 → null",
  },
  {
    fn: "realReturnPct(nominal, inflation)",
    formula: "(1 + n)/(1 + i) − 1",
    where: "Planner — inflation-adjusted value lines",
    rule: "Fisher-style division, never nominal − inflation (that overstates real returns)",
  },
  {
    fn: "lumpsumFV / fixedRiskPosition",
    formula: "p(1 + r/100)^n · shares = risk₹/per-share-risk (capital-capped)",
    where: "Planner — WHAT-IF + POSITION SIZER tabs",
    rule: "stop on the WRONG side of entry → null + inline error, never silently inverted; capital cap reported honestly when it binds",
  },
  {
    fn: "treynorRatio(r, β, rf) · calmarRatio(r, maxDD)",
    formula: "(r − rf)/β · r/|maxDD|",
    where: "risk analytics — beta-normalised and drawdown-normalised returns",
    rule: "β ≤ 0 or |maxDD| ≈ 0 → null (undefined slope); maxDD handled via |·| so a positive DD input still works",
  },
  {
    fn: "jensenAlpha(rₚ, β, rₘ, rf) · informationRatio",
    formula: "rₚ − (rf + β(rₘ − rf)) · (rₚ − rₘ)/TE",
    where: "risk analytics — CAPM excess return · benchmark-relative skill",
    rule: "missing inputs or TE = 0 → null; alpha uses the same CAPM line as beta",
  },
  {
    fn: "trackingError(rₚ[], rₘ[])",
    formula: "sample σ of pairwise-aligned (rₚ − rₘ)",
    where: "risk analytics — how closely a stock tracks its benchmark",
    rule: "an index is dropped when EITHER side is missing (v4.2 pairwise convention); <2 pairs → null",
  },
  {
    fn: "historicalVaRPct / cvarPct(returns, conf)",
    formula: "the (100−conf)% percentile of returns · tail mean of returns ≤ VaR",
    where: "risk analytics — historical Value-at-Risk and expected shortfall",
    rule: "<5 clean returns → null; the LOSS number is returned (−2.1, never +2.1); confidence clamped [1, 99]",
  },
  {
    fn: "omegaRatio(returns, threshold)",
    formula: "Σ max(r−t, 0) / Σ max(t−r, 0)",
    where: "risk analytics — gain/loss probability-weighted ratio",
    rule: "denominator 0 (all gains) → null — 'unbounded' is reported honestly, never as a fake number",
  },
  {
    fn: "ulcerIndex(prices)",
    formula: "√(mean(dd²)) over running-max drawdowns",
    where: "risk analytics — depth AND duration of drawdowns",
    rule: "running max over the VALID series only; <2 valid prices → null",
  },
  {
    fn: "skewness / excessKurtosis(values)",
    formula: "sample g₁ · sample g₂ (Fisher–Pearson conventions)",
    where: "risk analytics — return-distribution shape",
    rule: "n < 3 / n < 4 or σ = 0 → null; symmetric-degenerate data is honestly null",
  },
  {
    fn: "macd(prices, 12, 26, 9)",
    formula: "EMA(fast) − EMA(slow), signal = EMA(macd)",
    where: "risk analytics — momentum crossover",
    rule: "EMA null-pause semantics (a missing day pauses the accumulator, never resets); < slow+signal prices → null",
  },
  {
    fn: "bollingerBands(prices, 20, 2)",
    formula: "SMA(n) ± k · population σ of the same window",
    where: "risk analytics — volatility envelope",
    rule: "the last n VALID closes form the window; σ = 0 (flat) → all three bands equal (defined, not null)",
  },
  {
    fn: "atr(closes, 14)",
    formula: "close-based TR, Wilder-smoothed (RMA)",
    where: "risk analytics — average true range",
    rule: "TR = |Δclose| (the terminal tracks daily closes, no intraday H/L — the honest variant, documented); first ATR seeded as the mean of the first n TRs",
  },
  {
    fn: "stochasticPctK(closes, 14)",
    formula: "(close − lowestLow)/(highestHigh − lowestLow) × 100",
    where: "risk analytics — overbought/oversold position",
    rule: "flat window (range ≈ 0) → null — an undefined position, never 0 or 100",
  },
  {
    fn: "rocPct(prices, n) · timeWeightedReturn(subPeriods)",
    formula: "(pₜ/pₜ₋ₙ − 1)×100 · ∏(1 + r/100) − 1 (chained)",
    where: "risk analytics momentum · portfolio TWR",
    rule: "nulls COMPACT before momentum (gaps don't count as bars); missing sub-periods are SKIPPED in the chain, never zeroed",
  },
  {
    fn: "ewmaVolPct(returns, λ)",
    formula: "σ²ᵢ = λσ²ᵢ₋₁ + (1−λ)r²ᵢ, √(σ²·252)×100",
    where: "risk analytics — RiskMetrics exponentially-weighted volatility",
    rule: "decimal returns (0.01 = 1%) — same unit contract as logReturns; λ ∈ (0,1) enforced",
  },
  {
    fn: "mathSelfTest()",
    formula: "every kernel formula vs hand-computed known-answer vectors",
    where: "runtime self-audit — Settings panel · Methodology · GET /api/math-audit",
    rule: "a future edit that changes any formula's behaviour flips its check to FAIL in the UI — wrong numbers become visible, never silently shipped",
  },
  {
    fn: "roundTo / clamp",
    formula: "round(x·10^dp)/10^dp · min(hi, max(lo,x))",
    where: "reporting boundaries everywhere",
    rule: "scores store 1dp; display uses fmtScore (integer) — never double-round before comparisons",
  },
];

function tierTone(tier: string): string {
  switch (tier) {
    case "EXCHANGE/REGULATOR":
      return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
    case "COMPANY PRIMARY":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "AGGREGATOR":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "PRESS":
      return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
    default:
      return "border-term-border-strong bg-term-inset text-term-subtle";
  }
}

const PIPELINE_STEPS: { label: string; desc: string }[] = [
  { label: "Import", desc: "Every company with reliable data is stored — nothing is rejected at import; gaps stay NULL." },
  { label: "Calculate", desc: "Rules, scores and verdicts are computed per company from the imported financials." },
  { label: "Filter", desc: "Screens apply AFTER calculation — companies missing a filtered metric are excluded, never guessed through." },
  { label: "Rank", desc: "Rankings run on rule results; hard gates always outrank arithmetic." },
];

export function MethodologyPanel({ requestOpen = 0 }: { requestOpen?: number }) {
  const [open, setOpen] = React.useState(false);
  const [doc, setDoc] = React.useState<MethodologyDoc | null>(null);
  const [docFailed, setDocFailed] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState<MetaDoc | null>(null);

  React.useEffect(() => {
    if (requestOpen > 0) setOpen(true);
  }, [requestOpen]);

  React.useEffect(() => {

    if (!open || doc || docFailed) return;
    fetch("/api/methodology")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: MethodologyDoc & { error?: string }) => {
        if (d && !d.error) setDoc(d);
        else setDocFailed(d?.error ?? "unexpected response");
      })
      .catch((err: unknown) => setDocFailed(err instanceof Error ? err.message : "network error"));
  }, [open, doc, docFailed]);

  React.useEffect(() => {
    if (!open || meta) return;
    fetch("/api/meta")
      .then((r) => r.json())
      .then((m: MetaDoc & { error?: string }) => {
        if (!m.error) setMeta(m);
      })
      .catch(() => setMeta(null));
  }, [open, meta]);

  const universe = meta?.universe;
  const importPipeline = meta?.importPipeline ?? IMPORT_PIPELINE_NOTE;
  const sourceHierarchy = meta?.sourceHierarchy ?? DATA_SOURCE_HIERARCHY;
  const sourceNote = meta?.sourceNote;

  return (
    <div className="rounded-lg border border-term-border bg-term-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="inline-flex items-center gap-2 text-14 font-semibold text-term-muted">
          <BookOpen className="h-4 w-4 text-teal-700 dark:text-teal-300" />
          How the research works — data rules, formulas, engines
        </span>
        <ChevronDown className={cn("h-4 w-4 text-term-faint transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-5 border-t border-term-border px-4 py-4">
          {!doc ? (
            docFailed != null ? (
              <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-3">
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                  Could not load the methodology document ({docFailed}). Nothing was changed.
                </p>
                <button
                  type="button"
                  onClick={() => setDocFailed(null)}
                  className="mt-2 text-13 font-semibold text-rose-700 underline decoration-dotted underline-offset-2 transition-colors hover:text-rose-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
                >
                  Try again
                </button>
              </div>
            ) : (
              <p className="text-xs text-term-faint">Loading the methodology…</p>
            )
          ) : (
            <>
              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <Database className="h-4 w-4" /> §1 Data import — import ALL first, then calculate, filter, rank
                </h4>
                <p className="mb-2 text-xs leading-relaxed text-term-muted">{importPipeline}</p>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {meta?.liveImported ? (
                    <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-12 font-semibold text-emerald-700 dark:text-emerald-300">
                      Live import · latest {meta.latestFy ?? "—"} · {meta.liveCompanies ?? 0}/{universe?.companyCount ?? "?"} companies · as of {meta.asOf ? new Date(meta.asOf).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—"}
                    </span>
                  ) : (
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-12 font-semibold text-amber-700 dark:text-amber-300">
                      Live import pending — showing the labelled seed record for now
                    </span>
                  )}
                </div>
                {universe ? (
                  <div className="mb-3 flex flex-wrap gap-2">
                    <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-12 font-semibold text-teal-700 dark:text-teal-300">
                      {universe.companyCount.toLocaleString("en-IN")} companies in the universe
                    </span>
                    <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-12 tabular-nums text-term-muted">
                      {universe.financialCompanies} financial companies
                    </span>
                    <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-12 tabular-nums text-term-muted">
                      {universe.companiesWithOrderData} with order data
                    </span>
                    <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-12 tabular-nums text-term-muted">
                      {universe.newlyListedSince2020} newly listed (2020+)
                    </span>
                    {universe.byCapBand.map((b) => (
                      <span key={b.band} className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-12 text-term-muted">
                        {b.band}: {b.count}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mb-3 text-13 text-term-faint">Universe statistics loading…</p>
                )}
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {PIPELINE_STEPS.map((s, i) => (
                    <div key={s.label} className="rounded-md border border-term-border bg-term-inset/50 p-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-12 font-bold text-teal-700 dark:text-teal-300">{i + 1}</span>
                        <span className="text-13 font-semibold text-term-fg">{s.label}</span>
                        {i < PIPELINE_STEPS.length - 1 && <ArrowRight className="ml-auto h-3 w-3 text-term-faint" />}
                      </div>
                      <p className="mt-1 text-13 leading-relaxed text-term-subtle">{s.desc}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h4 className="mb-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  §2 Source hierarchy — recorded per data point
                </h4>
                <div className="overflow-x-auto rounded-md border border-term-border">
                  <table className="w-full min-w-140 text-xs">
                    <thead>
                      <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <th className="px-3 py-3 font-medium">Priority</th>
                        <th className="px-3 py-3 font-medium">Source</th>
                        <th className="px-3 py-3 font-medium">What it provides</th>
                        <th className="px-3 py-3 font-medium">Tier</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sourceHierarchy.map((s) => (
                        <tr key={s.priority} className="border-b border-term-border/60 last:border-0">
                          <td className="px-3 py-3 font-mono text-term-muted">{s.priority}</td>
                          <td className="px-3 py-3 text-term-fg">{s.source}</td>
                          <td className="px-3 py-3 text-13 leading-snug text-term-subtle">{s.whatItProvides}</td>
                          <td className="px-3 py-3">
                            <span className={cn("rounded-md border px-2 py-1 font-mono text-12 font-bold tracking-wider whitespace-nowrap", tierTone(s.tier))}>
                              {s.tier}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {sourceNote && <p className="mt-2 text-12 leading-relaxed text-term-faint">{sourceNote}</p>}
              </section>

              {(doc.estimateFreeze ?? []).length > 0 && (
                <section>
                  <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                    <Cog className="h-4 w-4" /> Quarterly estimate freezes (the versioned weight/bias audit trail)
                  </h4>
                  <ul className="space-y-1">
                    {(doc.estimateFreeze ?? []).map((f) => (
                      <li key={f.quarterKey} className="text-13 leading-snug text-term-subtle">
                        <span className="font-mono font-semibold text-term-fg">{f.quarterKey}</span> (frozen {f.capturedAtKey}) — {f.note}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-12 leading-relaxed text-term-faint">
                    On the first day of each IST quarter the engine-refresh pass freezes the live prediction weights and the bias store exactly as they stood — this is that audit trail (latest 8 quarters).
                  </p>
                </section>
              )}

              {doc.ruleEngine && (
                <section>
                  <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                    <Cog className="h-4 w-4" /> Rule engine · v{doc.ruleEngine.version} (version-controlled thresholds)
                  </h4>
                  <p className="mb-2 text-xs leading-relaxed text-term-muted">{doc.ruleEngine.determinism}</p>
                  <p className="mb-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">{doc.ruleEngine.noRuleBending}</p>
                  <div className="mb-3 space-y-2">
                    {doc.ruleEngine.engines.map((e) => (
                      <div key={e.key} className="rounded-md border border-term-border bg-term-inset/50 p-3">
                        <div className="text-13 font-semibold text-term-fg">{e.title}</div>
                        <p className="mt-1 text-13 leading-relaxed text-term-subtle">{e.rules}</p>
                        {e.verdict && <p className="mt-1 text-13 leading-relaxed text-term-faint">Verdict: {e.verdict}</p>}
                      </div>
                    ))}
                  </div>
                  <details className="rounded-md border border-term-border">
                    <summary className="cursor-pointer px-3 py-2 text-13 font-medium text-teal-700 dark:text-teal-300">
                      Full threshold configuration ({Object.keys(doc.ruleEngine.thresholds).length} engines)
                    </summary>
                    <div className="space-y-2 border-t border-term-border/60 px-3 py-2">
                      {Object.entries(doc.ruleEngine.thresholds).map(([group, thresholds]) => (
                        <div key={group}>
                          <div className="font-mono text-12 text-term-faint">{group}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {Object.entries(thresholds).map(([k, v]) => (
                              <span key={k} className="rounded-md border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-subtle">
                                {k} = {String(v)}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                </section>
              )}

              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <Database className="h-4 w-4" /> Data rules
                </h4>
                <dl className="space-y-2 text-xs">
                  {Object.entries(doc.dataRules).map(([k, v]) => (
                    <div key={k} className="grid gap-1 sm:grid-cols-[180px_1fr]">
                      <dt className="font-mono text-12 text-term-faint">{k.replace(/([A-Z])/g, " $1")}</dt>
                      <dd className="leading-relaxed text-term-muted">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <FlaskConical className="h-4 w-4" /> Calculation engine — every formula
                </h4>
                <div className="overflow-x-auto rounded-md border border-term-border">
                  <table className="w-full min-w-140 text-xs">
                    <thead>
                      <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <th className="px-3 py-3 font-medium">Metric</th>
                        <th className="px-3 py-3 font-medium">Formula</th>
                        <th className="px-3 py-3 font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {doc.formulas.map((f) => (
                        <tr key={f.name} className="border-b border-term-border/60 last:border-0">
                          <td className="px-3 py-3 text-term-fg">{f.name}</td>
                          <td className="px-3 py-3 font-mono text-13 text-teal-700/90 dark:text-teal-200/90">{f.formula}</td>
                          <td className="px-3 py-3 text-13 leading-snug text-term-subtle">{f.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <Scale className="h-4 w-4" /> Score & test definitions
                </h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {Object.entries(doc.scores).map(([k, v]) => (
                    <div key={k} className="rounded-md border border-term-border bg-term-bg/50 p-3">
                      <div className="font-mono text-13 font-semibold text-term-fg">{k}</div>
                      <dl className="mt-2 space-y-1 text-13">
                        {Object.entries(v).map(([kk, vv]) => (
                          <div key={kk}>
                            <dt className="inline font-medium text-term-subtle">{kk}: </dt>
                            <dd className="inline leading-relaxed text-term-muted">{vv}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h4 className="mb-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  Industry adjustments — why the same metric is never applied blindly
                </h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {doc.industryAdjustments.map((a) => (
                    <div key={a.group} className="rounded-md border border-term-border bg-term-bg/50 p-3">
                      <div className="text-13 font-semibold text-amber-700/90 dark:text-amber-300/90">{a.group}</div>
                      <p className="mt-1 text-13 leading-relaxed text-term-muted">{a.treatment}</p>
                    </div>
                  ))}
                </div>
              </section>

              {doc.part2v2 && (
                <section>
                  <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                    <Trophy className="h-4 w-4" /> PART 2 v2 — advanced rule engine + stock ranker
                  </h4>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {Object.entries(doc.part2v2).map(([k, v]) =>
                      typeof v === "string" ? (
                        <div key={k} className="rounded-md border border-term-border bg-term-bg/50 p-3">
                          <div className="font-mono text-13 font-semibold text-term-fg">{k}</div>
                          <p className="mt-1 text-13 leading-relaxed text-term-muted">{v}</p>
                        </div>
                      ) : (
                        <div key={k} className="rounded-md border border-term-border bg-term-bg/50 p-3">
                          <div className="font-mono text-13 font-semibold text-term-fg">{k}</div>
                          <dl className="mt-2 space-y-1 text-13">
                            {Object.entries(v as Record<string, string>).map(([kk, vv]) => (
                              <div key={kk}>
                                <dt className="inline font-medium text-term-subtle">{kk}: </dt>
                                <dd className="inline leading-relaxed text-term-muted">{vv}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      )
                    )}
                  </div>
                </section>
              )}

              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <Boxes className="h-4 w-4" /> PART 3 engines — order book · growth potential · scenarios · custom rules
                </h4>

                <div className="rounded-md border border-term-border bg-term-bg/50 p-3">
                  <div className="text-13 font-semibold text-term-fg">Order size vs company size (§10)</div>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    For every announced order the engine computes{" "}
                    <span className="font-mono text-teal-700/90 dark:text-teal-200/90">order ÷ annual revenue</span>,{" "}
                    <span className="font-mono text-teal-700/90 dark:text-teal-200/90">order ÷ market cap</span> and{" "}
                    <span className="font-mono text-teal-700/90 dark:text-teal-200/90">order ÷ order book</span>, then
                    classifies significance:
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">≥ 20% of revenue — VERY SIGNIFICANT</span>
                    <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-12 font-semibold text-emerald-700 dark:text-emerald-300">≥ 10% — SIGNIFICANT</span>
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-12 font-semibold text-amber-700 dark:text-amber-300">≥ 3% — MODERATE</span>
                    <span className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-mono text-12 font-semibold text-rose-700 dark:text-rose-300">&lt; 3% — SMALL</span>
                  </div>
                  <p className="mt-2 text-13 leading-relaxed text-term-subtle">
                    An order ÷ market cap of ≥ 10% escalates a ≥ 10%-of-revenue order to VERY SIGNIFICANT. Missing
                    revenue shows DATA UNAVAILABLE — never guessed. An order is revenue, not profit: expected margin is
                    taken from the company&rsquo;s own recent EBITDA margin and labelled ESTIMATE.
                  </p>
                </div>

                <div className="mt-2 overflow-x-auto rounded-md border border-term-border">
                  <table className="w-full min-w-140 text-xs">
                    <thead>
                      <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <th className="px-3 py-3 font-medium">Growth potential factor (§12)</th>
                        <th className="px-3 py-3 text-right font-medium">Max points</th>
                        <th className="px-3 py-3 font-medium">Basis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {GROWTH_FACTORS.map((f) => (
                        <tr key={f.factor} className="border-b border-term-border/60 last:border-0">
                          <td className="px-3 py-3 text-term-fg">{f.factor}</td>
                          <td className="px-3 py-3 text-right font-mono text-term-muted">{f.max}</td>
                          <td className="px-3 py-3 font-mono text-12 text-term-subtle">{f.basis}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-term-border bg-term-inset/40">
                        <td className="px-3 py-3 font-semibold text-term-fg">Total</td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-term-fg">100</td>
                        <td className="px-3 py-3 text-12 text-term-faint">0–100, grade Strong / Solid / Moderate / Limited / Poor</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-13 leading-relaxed text-term-subtle">
                  Maxima sum to exactly 100 and are version-controlled in the rule config. Every factor carries a
                  MEASURED / ESTIMATE / QUALITATIVE INPUT / DATA UNAVAILABLE label; unavailable data reduces the
                  achievable score honestly and is listed — it is never padded.
                </p>

                <div className="mt-2 rounded-md border border-term-border bg-term-bg/50 p-3">
                  <div className="text-13 font-semibold text-term-fg">Model price scenarios (§14–§15)</div>
                  <p className="mt-1 font-mono text-13 text-teal-700/90 dark:text-teal-200/90">
                    Scenario Price = Expected EPS × Assumed P/E
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Expected EPS = current EPS grown at the assumed annual growth for the horizon (0.25 years for
                    3-month, 0.5 years for 6-month). Assumed P/Es come from the company&rsquo;s OWN 5-year historical
                    multiple band: Bear ≈ the band low, Base ≈ the 5-year median, Bull ≈ the band high (capped for
                    sanity). Every assumption is shown and editable; loss-makers or unusable multiple history return
                    CANNOT ASSESS rather than a fabricated scenario.
                  </p>
                  <p className="mt-1 text-13 font-semibold leading-relaxed text-amber-700 dark:text-amber-300">
                    MODEL SCENARIO — NOT A PREDICTION. It prices multiple re-rating and near-term earnings only; it
                    does not predict news, order wins, sentiment or flows.
                  </p>
                </div>

                <div className="mt-2 rounded-md border border-term-border bg-term-bg/50 p-3">
                  <div className="inline-flex items-center gap-2 text-13 font-semibold text-term-fg">
                    <Filter className="h-4 w-4 text-teal-700 dark:text-teal-300" /> Custom rules (§7)
                  </div>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    The rule builder computes user-defined AND / OR / NOT conditions over the SAME precomputed engine
                    values the screener uses. A custom rule can never modify a verdict — it only computes. Conditions
                    with unavailable data are shown as DATA UNAVAILABLE and never pass; a NOT over unavailable data is
                    treated conservatively as not-matched.
                  </p>
                </div>
              </section>

              <section>
                <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
                  <Sigma className="h-4 w-4" /> MATH ENGINE — one numeric kernel, every view · {MATH_KERNEL.length} formulas
                </h4>
                <p className="mb-3 text-xs leading-relaxed text-term-muted">
                  Every number comes from {" "}<span className="font-mono text-12 text-teal-700/90 dark:text-teal-200/90">src/lib/engine/math.ts</span>{" "}
                  (pure + unit-tested) and rendering from {" "}<span className="font-mono text-12 text-teal-700/90 dark:text-teal-200/90">src/lib/format.ts</span>{" "}
                  — SAME rounding, null → "—", tabular-nums. No view does ad-hoc math: null never becomes 0, division by
                  zero never happens, and a score is never published on insufficient evidence. The kernel also runs a{" "}
                  <span className="font-semibold">runtime self-audit</span> — every formula is checked against
                  hand-computed known answers (457 checks, see Settings or{" "}
                  <a href="/api/math-audit" target="_blank" rel="noreferrer" className="rounded-md text-teal-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
                    /api/math-audit
                  </a>
                  ), so a broken formula shows as a visible FAIL instead of silently wrong numbers.
                </p>
                <div className="overflow-x-auto rounded-md border border-term-border">
                  <table className="w-full min-w-170 text-xs">
                    <thead>
                      <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <th className="px-3 py-3 font-medium">Function</th>
                        <th className="px-3 py-3 font-medium">Formula</th>
                        <th className="px-3 py-3 font-medium">Used for</th>
                        <th className="px-3 py-3 font-medium">Null-honesty rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-term-border/60">
                      {MATH_KERNEL.map((m) => (
                        <tr key={m.fn} className="align-top transition-colors hover:bg-term-inset/40">
                          <td className="whitespace-nowrap px-3 py-3 font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">{m.fn}</td>
                          <td className="px-3 py-3 font-mono text-12 tabular-nums text-term-fg">{m.formula}</td>
                          <td className="px-3 py-3 text-13 leading-relaxed text-term-subtle">{m.where}</td>
                          <td className="px-3 py-3 text-13 leading-relaxed text-term-subtle">{m.rule}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <EngineRegistrySection />
            </>
          )}

          <ScoringOwnEvidenceSection />

          <FactorMathPanel />
        </div>
      )}
    </div>
  );
}

interface CompositeFitComponentDoc {
  component: string;
  label: string;
  ic: number | null;
  n: number;
  ciLow: number | null;
  ciHigh: number | null;
  pValue: number | null;
  fdrSurvivor: boolean;
  multiplier: number;
  capped: boolean;
  note: string;
}

interface CompositePromotionDoc {
  verdict: "PROMOTE" | "HOLD";
  payload: {
    multipliers: Array<{ component: string; multiplier: number }>;
    rowsComplete: number;
    survivors: number;
  } | null;
  note: string;
}

interface AppliedMultipliersDoc {
  ii: number;
  quality: number;
  compounder: number;
  ltis: number;
  appliedAtKey: string;
  reason: string;
}

interface CompositeFitDoc {
  fit: {
    usable: boolean;
    rowsRead: number;
    rowsComplete: number;
    components: CompositeFitComponentDoc[];
    fdrThreshold: number | null;
    note: string;
  } | null;
  promotion?: CompositePromotionDoc | null;
  appliedMultipliers?: AppliedMultipliersDoc | null;
  rowsRead?: number;
  rowsComplete?: number;
  note?: string;
  error?: string;
}

interface GradeBoundaryDoc {
  current: number;
  label: string;
  evidenceFor: boolean | null;
  nLow: number;
  nHigh: number;
  medianLow: number | null;
  medianHigh: number | null;
  pValue: number | null;
  note: string;
}

interface GradeThresholdsDoc {
  evidence: {
    bands: Array<{ label: string; lo: number | null; hi: number | null; n: number; medianReturnPct: number | null }>;
    boundaries: GradeBoundaryDoc[];
    isotonic: {
      fitted: boolean;
      n: number;
      knots: number;
      knotSpan: { lo: number; hi: number } | null;
      flat: boolean;
      measured: Array<{ boundary: number; label: string; measuredScore: number | null }>;
      note: string;
    };
    rowsUsable: number;
    note: string;
  } | null;
  GRADE_THRESHOLDS?: number[];
  rowsRead?: number;
  note?: string;
  error?: string;
}

function fmtDp(x: number | null | undefined, dp: number): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toFixed(dp);
}

function fmtSignedDp(x: number | null | undefined): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}`;
}

function ScoringOwnEvidenceSection() {
  const [open, setOpen] = React.useState(false);
  const [fitDoc, setFitDoc] = React.useState<CompositeFitDoc | null>(null);
  const [fitFailed, setFitFailed] = React.useState<string | null>(null);
  const [gradeDoc, setGradeDoc] = React.useState<GradeThresholdsDoc | null>(null);
  const [gradeFailed, setGradeFailed] = React.useState<string | null>(null);

  const [applyBusy, setApplyBusy] = React.useState(false);
  const [applyError, setApplyError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || fitDoc || fitFailed) return;
    fetch("/api/composite-fit")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: CompositeFitDoc) => {
        if (d && !d.error && d.fit) setFitDoc(d);
        else setFitFailed(d?.error ?? "unexpected response");
      })
      .catch((err: unknown) => setFitFailed(err instanceof Error ? err.message : "network error"));
  }, [open, fitDoc, fitFailed]);

  React.useEffect(() => {
    if (!open || gradeDoc || gradeFailed) return;
    fetch("/api/grade-thresholds")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: GradeThresholdsDoc) => {
        if (d && !d.error && d.evidence) setGradeDoc(d);
        else setGradeFailed(d?.error ?? "unexpected response");
      })
      .catch((err: unknown) => setGradeFailed(err instanceof Error ? err.message : "network error"));
  }, [open, gradeDoc, gradeFailed]);

  const fit = fitDoc?.fit ?? null;
  const evidence = gradeDoc?.evidence ?? null;

  const promotion = fitDoc?.promotion ?? null;
  const applied = fitDoc?.appliedMultipliers ?? null;

  const applyPromoted = async (multipliers: Array<{ component: string; multiplier: number }>) => {
    if (applyBusy) return;
    const detail = multipliers.map((m) => `${m.component} ×${m.multiplier.toFixed(3)}`).join(", ");
    if (
      !window.confirm(
        `Apply the promoted composite multipliers (${detail})?\n\n` +
          "This is YOUR explicit order — the terminal never applies weights on its own. " +
          "The served composite multiplies these from the next read, and the WeightLearnLog records the trail.",
      )
    ) {
      return;
    }
    setApplyBusy(true);
    setApplyError(null);
    try {
      const res = await fetch("/api/composite-fit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply",
          multipliers,
          reason: "owner applied from the methodology panel",
        }),
      });
      const d: { applied?: boolean; alreadyApplied?: boolean; error?: string } = await res.json();
      if (!res.ok || d.error) throw new Error(d.error ?? `HTTP ${res.status}`);

      setFitDoc(null);
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : "network error");
    } finally {
      setApplyBusy(false);
    }
  };

  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="inline-flex items-center gap-2 text-14 font-semibold text-term-muted">
          <Scale className="h-4 w-4 text-teal-700 dark:text-teal-300" />
          The scoring side&rsquo;s own evidence — fitted weights &amp; measured grade boundaries
        </span>
        <ChevronDown className={cn("h-4 w-4 text-term-faint transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="mt-3 space-y-4 border-t border-term-border/60 pt-3">
          <div>
            <div className="text-13 font-semibold text-term-fg">
              Fitted pillar weights — the challenger (rank ICs, BH-FDR gate at q = 0.10, the [0.50, 1.50] band)
            </div>
            {!fitDoc ? (
              fitFailed != null ? (
                <div role="alert" className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-3">
                  <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                    Could not load the weight-fit study ({fitFailed}). Nothing was changed — the hand-set weights stand.
                  </p>
                  <button
                    type="button"
                    onClick={() => setFitFailed(null)}
                    className="mt-2 text-13 font-semibold text-rose-700 underline decoration-dotted underline-offset-2 transition-colors hover:text-rose-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
                  >
                    Try again
                  </button>
                </div>
              ) : (
                <p className="mt-2 text-xs text-term-faint">Loading the weight-fit study…</p>
              )
            ) : fit && fit.usable ? (
              <>
                <div className="mt-2 overflow-x-auto rounded-md border border-term-border">
                  <table className="w-full min-w-140 text-xs">
                    <thead>
                      <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <th className="px-3 py-3 font-medium">Pillar</th>
                        <th className="px-3 py-3 font-medium">Rank IC</th>
                        <th className="px-3 py-3 font-medium">95% CI</th>
                        <th className="px-3 py-3 font-medium">FDR gate</th>
                        <th className="px-3 py-3 font-medium">Multiplier</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fit.components.map((c) => (
                        <tr key={c.component} className="border-b border-term-border/60 last:border-0">
                          <td className="px-3 py-3 text-term-fg">
                            <span className="font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">{c.component}</span>{" "}
                            <span className="text-13 text-term-subtle">{c.label}</span>
                          </td>
                          <td className="px-3 py-3 font-mono tabular-nums text-term-fg">{fmtDp(c.ic, 3)}</td>
                          <td className="px-3 py-3 font-mono tabular-nums text-term-muted">
                            {c.ciLow === null || c.ciHigh === null ? "— (perfect IC)" : `[${fmtDp(c.ciLow, 3)}, ${fmtDp(c.ciHigh, 3)}]`}
                          </td>
                          <td className="px-3 py-3">
                            {c.fdrSurvivor ? (
                              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-12 font-bold tracking-wider text-emerald-700 dark:text-emerald-300">SURVIVOR</span>
                            ) : (
                              <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-12 font-semibold text-term-muted">NOT DISTINGUISHABLE</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={cn(
                                "rounded-md border px-2 py-1 font-mono text-12 font-semibold tabular-nums",
                                c.multiplier > 1
                                  ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                                  : c.multiplier < 1
                                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                    : "border-term-border-strong bg-term-inset text-term-muted",
                              )}
                            >
                              ×{fmtDp(c.multiplier, 3)}
                            </span>
                            {c.capped && <span className="ml-1 text-12 text-term-faint">(rail)</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{fit.note}</p>

                {promotion && (
                  <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-13 font-semibold text-term-fg">Promotion gate (champion–challenger)</span>
                      {promotion.verdict === "PROMOTE" ? (
                        <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-12 font-bold tracking-wider text-emerald-700 dark:text-emerald-300">PROMOTE</span>
                      ) : (
                        <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-12 font-semibold text-amber-700 dark:text-amber-300">HOLD</span>
                      )}
                    </div>
                    <p className="mt-1 text-12 leading-relaxed text-term-faint">{promotion.note}</p>
                    {promotion.verdict === "PROMOTE" && promotion.payload && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {promotion.payload.multipliers.map((m) => (
                          <span key={m.component} className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-12 tabular-nums text-term-muted">
                            {m.component} ×{m.multiplier.toFixed(3)}
                          </span>
                        ))}
                      </div>
                    )}
                    {promotion.verdict === "PROMOTE" && promotion.payload && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={applyBusy}
                          onClick={() => applyPromoted(promotion.payload!.multipliers)}
                          className="rounded-md border border-teal-600/50 bg-teal-500/10 px-3 py-1 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
                        >
                          {applyBusy ? "Applying…" : "Apply promoted weights"}
                        </button>
                        <span className="text-12 leading-snug text-term-faint">
                          your explicit order only — the confirm dialog names the exact multipliers; the WeightLearnLog records the trail. EVIDENCE, never a silent change.
                        </span>
                      </div>
                    )}
                    {applyError && (
                      <p role="alert" className="mt-2 text-12 font-medium text-rose-700 dark:text-rose-300">
                        The apply order failed ({applyError}). Nothing was changed — the weights that stand, stand.
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-3">
                <p className="text-13 font-semibold text-amber-700 dark:text-amber-300">
                  the ledger needs matured 12-month outcomes first — status, not a bug
                </p>
                <p className="mt-1 text-13 leading-relaxed text-term-muted">
                  {fit ? fit.note : "the study is not available yet — the hand-set pillar weights stand."}
                </p>
              </div>
            )}

            {applied && (
              <div className="mt-2 rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
                <div className="text-13 font-semibold text-term-fg">
                  Composite multipliers applied (Wave K1, owner order)
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-12 tabular-nums text-teal-700 dark:text-teal-300">II ×{applied.ii.toFixed(3)}</span>
                  <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-12 tabular-nums text-teal-700 dark:text-teal-300">BQ ×{applied.quality.toFixed(3)}</span>
                  <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-12 tabular-nums text-teal-700 dark:text-teal-300">CMPD ×{applied.compounder.toFixed(3)}</span>
                  <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-12 tabular-nums text-teal-700 dark:text-teal-300">LTS ×{applied.ltis.toFixed(3)}</span>
                  <span className="font-mono text-12 text-term-faint">applied at {applied.appliedAtKey}</span>
                </div>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">
                  the served composite multiplies these from the next read (reason: {applied.reason}). The WeightLearnLog carries the trail of the apply order (trigger &quot;composite-promotion&quot;).
                </p>
              </div>
            )}
          </div>

          <div>
            <div className="text-13 font-semibold text-term-fg">
              Measured grade boundaries — do the realized returns separate at 85 / 70 / 55 / 40?
            </div>
            {!gradeDoc ? (
              gradeFailed != null ? (
                <div role="alert" className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-3">
                  <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                    Could not load the grade-boundary evidence ({gradeFailed}). Nothing was changed — the hand-set lines stand.
                  </p>
                  <button
                    type="button"
                    onClick={() => setGradeFailed(null)}
                    className="mt-2 text-13 font-semibold text-rose-700 underline decoration-dotted underline-offset-2 transition-colors hover:text-rose-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
                  >
                    Try again
                  </button>
                </div>
              ) : (
                <p className="mt-2 text-xs text-term-faint">Loading the grade-boundary evidence…</p>
              )
            ) : evidence ? (
              <>
                {evidence.rowsUsable === 0 ? (
                  <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-3">
                    <p className="text-13 font-semibold text-amber-700 dark:text-amber-300">
                      the ledger needs matured 12-month outcomes first — status, not a bug
                    </p>
                    <p className="mt-1 text-13 leading-relaxed text-term-muted">
                      no usable (score, realized 12-month return) pairs yet — the grade cutoffs stand as hand-set, their evidence unsaid.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="mt-2 overflow-x-auto rounded-md border border-term-border">
                      <table className="w-full min-w-140 text-xs">
                        <thead>
                          <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                            <th className="px-3 py-3 font-medium">Boundary</th>
                            <th className="px-3 py-3 font-medium">Median below the line</th>
                            <th className="px-3 py-3 font-medium">Median above the line</th>
                            <th className="px-3 py-3 font-medium">Separation (90% level)</th>
                            <th className="px-3 py-3 font-medium">n below / above</th>
                          </tr>
                        </thead>
                        <tbody>
                          {evidence.boundaries.map((b) => (
                            <tr key={b.current} className="border-b border-term-border/60 last:border-0">
                              <td className="px-3 py-3 text-term-fg">
                                <span className="font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">{b.current}</span>{" "}
                                <span className="text-13 text-term-subtle">{b.label}</span>
                              </td>
                              <td className="px-3 py-3 font-mono tabular-nums text-term-muted">{fmtSignedDp(b.medianLow)}%</td>
                              <td className="px-3 py-3 font-mono tabular-nums text-term-muted">{fmtSignedDp(b.medianHigh)}%</td>
                              <td className="px-3 py-3">
                                {b.evidenceFor === null ? (
                                  <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-12 font-semibold text-term-muted">ABSTAINS</span>
                                ) : b.evidenceFor ? (
                                  <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-12 font-bold tracking-wider text-emerald-700 dark:text-emerald-300">SEPARATES</span>
                                ) : (
                                  <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-12 font-semibold text-amber-700 dark:text-amber-300">NOT SEPARATED</span>
                                )}
                              </td>
                              <td className="px-3 py-3 font-mono tabular-nums text-term-subtle">
                                {b.nLow} / {b.nHigh}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2">
                      {evidence.bands.map((band) => (
                        <span key={band.label} className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-12 tabular-nums text-term-muted">
                          {band.label}: n={band.n}, median {fmtSignedDp(band.medianReturnPct)}%
                        </span>
                      ))}
                    </div>

                    <div className="mt-2 rounded-md border border-term-border bg-term-bg/50 p-3">
                      <div className="text-13 font-semibold text-term-fg">The monotone map&rsquo;s measured boundaries (PAVA)</div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {evidence.isotonic.measured.map((m) => (
                          <span key={m.boundary} className="rounded-md border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-muted">
                            {m.boundary} ({m.label}) → {m.measuredScore === null ? "—" : fmtDp(m.measuredScore, 1)}
                          </span>
                        ))}
                      </div>
                      <p className="mt-2 text-12 leading-relaxed text-term-faint">
                        {evidence.isotonic.fitted && !evidence.isotonic.flat
                          ? "the score at which the fitted return first exceeds each band-above's median — compare with the hand-set line, never a replacement"
                          : evidence.isotonic.note}
                      </p>
                    </div>
                  </>
                )}
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{evidence.note}</p>
              </>
            ) : null}
            {gradeDoc?.note && <p className="mt-1 text-12 leading-relaxed text-term-faint">{gradeDoc.note}</p>}
          </div>

          {fitDoc?.note && <p className="text-12 leading-relaxed text-term-faint">{fitDoc.note}</p>}
        </div>
      )}
    </section>
  );
}


interface EngineSpecLite {
  id: string;
  name: string;
  category: string;
  file: string;
  purpose: string;
  entryPoints: string[];
  testFile: string | null;
  auto: boolean;
  autoNote?: string;
  version: string;
}

function plainEngineSummary(purpose: string): string {
  const first = purpose.split(/(?<=[.!?])\s/)[0] ?? purpose;
  const clause = first.split(" — ")[0];
  const text = clause.length > 30 ? clause : first;
  if (text.length <= 165) return text;
  const cut = text.slice(0, 165);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > 100 ? cut.slice(0, lastSpace) : cut}…`;
}

function EngineRow({ e }: { e: EngineSpecLite }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border bg-term-inset/40 transition-colors",
        open ? "border-teal-500/40" : "border-term-border/70",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-term-inset/70 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        title={open ? "Close the technical detail" : "Open the full technical detail — purpose, entry points, schedule, test file"}
      >
        <ChevronDown className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-term-faint transition-transform", open ? "" : "-rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-13 font-semibold text-term-fg">{e.name}</span>
            <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-1.5 py-0.5 font-mono text-11 font-semibold text-teal-700 dark:text-teal-300">{e.id}</span>
            {e.auto ? (
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-11 font-bold tracking-wider text-emerald-700 dark:text-emerald-300" title="Runs automatically on its own schedule">AUTO</span>
            ) : (
              <span className="rounded-md border border-term-border-strong bg-term-inset px-1.5 py-0.5 font-mono text-11 text-term-muted" title="Runs on demand — when a view asks for it">On demand</span>
            )}
            <span className="ml-auto font-mono text-11 text-term-faint">v{e.version}</span>
          </span>
          <span className="mt-1 block text-12 leading-relaxed text-term-subtle">{plainEngineSummary(e.purpose)}</span>
        </span>
      </button>
      {open && (
        <div className="border-t border-term-border/70 px-2.5 py-2">
          <p className="text-12 leading-relaxed text-term-muted">{e.purpose}</p>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1">
            <span className="font-mono text-11 text-term-faint">module:</span>
            <span className="break-all rounded-md border border-term-border bg-term-inset px-1 py-0.5 font-mono text-11 text-term-muted" title="the engine's source module">{e.file}</span>
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
            <span className="font-mono text-11 text-term-faint">entry:</span>
            {e.entryPoints.map((fn) => (
              <span key={fn} className="break-all rounded-md border border-term-border bg-term-inset px-1 py-0.5 font-mono text-11 text-term-muted">{fn}()</span>
            ))}
          </div>
          {e.autoNote ? (
            <p className="mt-1.5 text-11 leading-relaxed text-term-faint">
              <span className="font-semibold text-term-subtle">Schedule:</span> {e.autoNote}
            </p>
          ) : null}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
            <span className="font-mono text-11 text-term-faint">test:</span>
            {e.testFile ? (
              <span className="break-all rounded-md border border-emerald-500/30 bg-emerald-500/5 px-1 py-0.5 font-mono text-11 text-term-muted" title="the engine's unit-test file">{e.testFile}</span>
            ) : (
              <span className="rounded-md border border-term-border bg-term-inset px-1 py-0.5 font-mono text-11 text-term-faint">pure types — no behaviour to test</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function EngineCategoryBlock({ cat, list, queryActive }: { cat: { key: string; label: string; blurb: string }; list: EngineSpecLite[]; queryActive: boolean }) {
  const [open, setOpen] = React.useState(false);
  const effectiveOpen = queryActive ? true : open;
  if (list.length === 0) return null;
  return (
    <div key={cat.key} className="rounded-md border border-term-border bg-term-bg/50 p-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={effectiveOpen}
        className="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronDown className={cn("self-center h-3.5 w-3.5 text-term-faint transition-transform", effectiveOpen ? "" : "-rotate-90")} aria-hidden />
        <span className="text-13 font-semibold text-amber-700/90 dark:text-amber-300/90">{cat.label}</span>
        <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-12 text-term-faint">{cat.key}</span>
        <span className="ml-auto font-mono text-12 text-term-faint">{list.length} engine{list.length === 1 ? "" : "s"}</span>
      </button>
      <p className="mt-1 text-13 leading-relaxed text-term-subtle">{cat.blurb}</p>
      {effectiveOpen && (
        <div className="mt-2 space-y-1.5">
          {list.map((e) => (
            <EngineRow key={e.id} e={e} />
          ))}
        </div>
      )}
    </div>
  );
}

function EngineRegistrySection() {
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();

  const engines = React.useMemo(
    () =>
      q
        ? (ENGINES as EngineSpecLite[]).filter(
            (e) =>
              e.id.toLowerCase().includes(q) ||
              e.name.toLowerCase().includes(q) ||
              e.purpose.toLowerCase().includes(q) ||
              e.file.toLowerCase().includes(q),
          )
        : (ENGINES as EngineSpecLite[]),
    [q],
  );

  const byCategory = React.useMemo(() => {
    const m = new Map<string, EngineSpecLite[]>();
    for (const e of engines) {
      if (!m.has(e.category)) m.set(e.category, []);
      m.get(e.category)!.push(e);
    }
    return m;
  }, [engines]);

  return (
    <section>
      <h4 className="mb-2 inline-flex items-center gap-2 text-14 font-semibold text-teal-700 dark:text-teal-300">
        <Layers className="h-4 w-4" /> ENGINE REGISTRY — {ENGINES.length} engines, one scannable row each
      </h4>
      <p className="mb-3 text-xs leading-relaxed text-term-muted">
        <span className="font-semibold text-term-fg">Start here:</span> an &ldquo;engine&rdquo; is just one calculation the app knows how to do — for example &ldquo;score this company against Saurabh Mukherjea&rsquo;s rules&rdquo;. Each one is listed below with ONE plain-language line: what it does, and whether it runs by itself (AUTO) or when you ask (On demand). Click any row for its technical detail — the exact source file, the entry functions, the schedule and the test that guards it. Engines are pure TypeScript — no database, no React, no network — so every number is auditable and unit-tested. The same registry is inspectable as JSON at{" "}
        <span className="font-mono text-12 text-teal-700/90 dark:text-teal-200/90">/api/engines</span>.
      </p>
      <label className="mb-3 block max-w-md">
        <span className="mb-1 block text-11 font-medium text-term-faint">Search engines — name, id, purpose or file</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. mukherjea, prediction, coffee-can, risk…"
          aria-label="Search the engine registry"
          className="h-9 w-full rounded-md border border-input bg-term-surface px-3 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </label>
      {q && (
        <p className="mb-2 text-12 text-term-faint">
          {engines.length} of {ENGINES.length} engines match &ldquo;{query.trim()}&rdquo;
          {engines.length === 0 ? " — try a shorter word (the search matches anywhere in the engine text)." : " — every category with a match is open below."}
        </p>
      )}
      <div className="space-y-2">
        {ENGINE_CATEGORIES.map((cat) => (
          <EngineCategoryBlock key={cat.key} cat={cat} list={byCategory.get(cat.key) ?? []} queryActive={Boolean(q)} />
        ))}
      </div>
    </section>
  );
}
