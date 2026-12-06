"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Beaker, Play, ArrowUpRight, Info } from "lucide-react";
import { Stat, Badge, SkeletonRows } from "./ui-bits";
import { ViewHeader } from "./view-header";

interface BacktestEntry {
  ticker: string;
  name: string;
  entryFy: string;
  exitFy: string;
  yearsHeld: number;
  entryPrice: number;
  exitPrice: number;
  cagrPct: number;

  trCagrPct?: number | null;
  vsUniversePct: number | null;
  beatUniverse: boolean | null;
}

interface BacktestSummary {
  winRate: number | null;
  medianCagr: number | null;
  universeMedianCagr: number | null;
  p25: number | null;
  p75: number | null;
  entryCount: number;
  skippedInputs: number;
  medianSpread: number | null;
}

interface BacktestResponse {
  strategy: string;
  strategyLabel: string;
  strategyWhy: string;
  years: number;
  universeSize: number;
  summary: BacktestSummary;
  entries: BacktestEntry[];
  honestyNote: string;

  thesisSurvival?: {
    episodes: number;
    cohorts: Array<{
      cohort: string;
      n: number;
      curve: {
        n: number;
        events: number;
        censored: number;
        maxObservedMonths: number;
        medianSurvivalMonths: number | null;
        points: Array<{ months: number; survival: number }>;
      } | null;
    }> | null;
    pooled: {
      n: number;
      events: number;
      censored: number;
      maxObservedMonths: number;
      medianSurvivalMonths: number | null;
      points: Array<{ months: number; survival: number }>;
    } | null;
    note: string;
  } | null;

  risk?: {
    n: number;
    sharpe: number;
    downsideDevPp: number;
    skewness: number;
    excessKurtosis: number;
    sr0: number;
    trialsCount: number;
    deflatedSharpeP: number;
    verdict: string;

    sortinoRatio?: number | null;
    calmarRatio?: number | null;
    omegaRatio?: number | null;
  } | null;

  costs?: {
    buyRatePct: number;
    sellRatePct: number;
    roundTripPct: number;
    n: number;
    medianGrossCagrPct: number | null;
    medianNetCagrPct: number | null;
    medianDragPp: number | null;
    turnoverPctPerYear: number | null;
    winRateAfterCostsPct: number | null;
  } | null;

  trialsLedgerCount?: number;

  dsr?: {
    nTrials: number;
    expectedMaxSharpe: number;
    srThreshold: number;
    dsrPValue: number;
    verdict: "SIGNIFICANT" | "NOT_SIGNIFICANT" | "INSUFFICIENT";
    note: string;
    ledgerCount: number;
    trialSharpeStdev: number | null;
  } | null;

  pbo?: {
    result: {
      pbo: number;
      nTrials: number;
      nCombinations: number;
      nPartitions: number;
      verdict: "LOW_OVERFITTING" | "SUSPECT" | "LIKELY_SELECTION_LUCK";
      note: string;
    } | null;
    ledgerTrials: number;
    note: string;
  } | null;

  tri?: {
    windowFromKey: string | null;
    windowToKey: string | null;
    benchmark: {
      priceCagrPct: number | null;
      triCagrPct: number | null;
      dividendGapPp: number | null;
      strategyVsPricePp: number | null;
      strategyVsTriPp: number | null;
      note: string;
    } | null;
    dividends: {
      entriesWithDividends: number;
      entriesWithoutDividends: number;
      medianPriceCagrPct: number | null;
      medianTotalReturnCagrPct: number | null;
      medianDividendBoostPp: number | null;
      dividendsCounted: number;
      dividendsSkippedNoPrice: number;
      note: string;
    } | null;
  } | null;

  survivorship?: {
    pitFreezeCount: number;
    pitFirstFreezeKey: string | null;
    pitLatestFreezeKey: string | null;
    pitAttritionSummary: { disappeared: number; firstCount: number; disappearedSharePct: number | null } | null;
    archiveFirstDay: string | null;
    archiveLastDay: string | null;
    archiveDayCount: number;
    preArchiveNote: string;
    note: string;
  } | null;

  tripleBarrier?: {
    n: number;
    wins: number;
    losses: number;
    times: number;
    open: number;
    winRatePct: number | null;
    avgBarsHeld: number | null;
    avgWinRetPct: number | null;
    avgLossRetPct: number | null;
    note: string;
  } | null;
  error?: string;
}

const STRATEGIES = [
  { key: "saurabh-mukherjea", label: "Saurabh Mukherjea 10y", hint: "Saurabh Mukherjea's book strategy — companies that grew steadily for 10 years — at least 10% sales growth and 15% ROCE, year after year" },
  { key: "quality", label: "Quality ≥70", hint: "Companies scoring 70 or more on the Business Quality score" },
] as const;

type BtSortKey = "cagr" | "vs" | "held" | "company";
const BT_SORTS: { key: BtSortKey; label: string; defDir: "asc" | "desc" }[] = [
  { key: "cagr", label: "CAGR", defDir: "desc" },
  { key: "vs", label: "vs market", defDir: "desc" },
  { key: "held", label: "Years held", defDir: "desc" },
  { key: "company", label: "Company", defDir: "asc" },
];
function sortBtEntries(rows: BacktestEntry[], key: BtSortKey, dir: "asc" | "desc"): BacktestEntry[] {
  const sign = dir === "asc" ? 1 : -1;
  const num = (a: number | null, b: number | null): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "company") d = a.name.localeCompare(b.name, "en") * sign;
    else if (key === "vs") d = num(a.vsUniversePct, b.vsUniversePct);
    else if (key === "held") d = (a.yearsHeld - b.yearsHeld) * sign;
    else d = (a.cagrPct - b.cagrPct) * sign;
    if (d !== 0) return d;
    return a.ticker.localeCompare(b.ticker, "en");
  });
}

const YEARS = [5, 7, 10] as const;

function fmtPct(v: number | null, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";

  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function BacktestLabView({
  onOpenTicker,
  onMethodology,
}: {
  onOpenTicker: (ticker: string) => void;
  onMethodology?: () => void;
}) {
  const [strategy, setStrategy] = React.useState<(typeof STRATEGIES)[number]["key"]>("quality");
  const [years, setYears] = React.useState<(typeof YEARS)[number]>(5);
  const [data, setData] = React.useState<BacktestResponse | null>(null);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [hasRun, setHasRun] = React.useState(false);

  const [btSortKey, setBtSortKey] = React.useState<BtSortKey>("cagr");
  const [btSortDir, setBtSortDir] = React.useState<"asc" | "desc">("desc");

  const run = React.useCallback(() => {
    setRunning(true);
    setError(null);
    fetch(`/api/backtest?strategy=${strategy}&years=${years}`)
      .then((r) => r.json())
      .then((d: BacktestResponse) => {
        if (d.error) setError(d.error);
        else {
          setData(d);
          setHasRun(true);
        }
      })
      .catch(() => setError("Backtest failed — network error"))
      .finally(() => setRunning(false));
  }, [strategy, years]);

  const s = data?.summary;
  const entries = data?.entries ?? [];

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Beaker className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Test a rule on real history: see which companies passed it years ago and what their price did since."
        title="Backtest Lab"
        subtitle="Do these strategies actually work? — the SAME engine data, honest windows, no cost assumptions."
        help="Choose a strategy, choose the test period, press Run. Win rate = how many picks beat the market's middle performer; median CAGR = the group's typical yearly growth. The honesty that matters: year-end prices are used (not in-between days), brokerage costs and dividends are not counted, and only today's listed companies are included — so results are an upper bound, never a promise."
        onMethodology={onMethodology}
      />

      <div className="rounded-lg border border-term-border bg-term-surface p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <p className="mb-2 text-13 font-medium text-term-faint">Strategy</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Strategy">
              {STRATEGIES.map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setStrategy(st.key)}
                  aria-pressed={strategy === st.key}
                  title={st.hint}
                  className={cn(
                    "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    strategy === st.key
                      ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                      : "border-term-border-strong text-term-subtle hover:text-term-fg",
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-12 leading-snug text-term-faint" title={STRATEGIES.find((st) => st.key === strategy)?.hint}>
              {STRATEGIES.find((st) => st.key === strategy)?.hint}
            </p>
          </div>
          <div>
            <p className="mb-2 text-13 font-medium text-term-faint">Test period</p>
            <div className="flex gap-2" role="group" aria-label="Years">
              {YEARS.map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setYears(y)}
                  aria-pressed={years === y}
                  title={`${y}-year test window`}
                  className={cn(
                    "min-h-9 min-w-11 rounded-md border px-3 font-mono text-13 font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    years === y
                      ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                      : "border-term-border-strong text-term-subtle hover:text-term-fg",
                  )}
                >
                  {y}Y
                </button>
              ))}
            </div>
            <p
              className="mt-2 text-12 leading-snug text-term-faint"
              title="Only companies with a saved price at the start AND the end of the window, plus enough years of saved history, are included."
            >
              Only companies with start and end prices and enough saved history qualify.
            </p>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={run}
              disabled={running}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/20 px-4 text-14 font-bold text-teal-700 transition-colors hover:bg-teal-500/30 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300 sm:w-auto"
              title="Run the test on the engine's saved financial history"
            >
              <Play className="h-4 w-4" />
              {running ? "Running…" : "Run backtest"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      {!hasRun && !running && !error && (
        <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
          <Beaker className="mx-auto h-8 w-8 text-term-faint" />
          <p className="mt-3 text-14 font-medium text-term-muted">Choose a strategy and press “Run backtest”</p>
          <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
            The lab replays each strategy on the saved financial history and shows every limitation honestly.
          </p>
        </div>
      )}

      {running && <SkeletonRows rows={5} ariaLabel="Running the backtest" />}

      {hasRun && data && !running && (
        <>
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-3">
            <Info className="mt-1 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <p className="text-12 leading-relaxed text-amber-800 dark:text-amber-200">{data.honestyNote}</p>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label="Win rate"
              value={s?.winRate != null ? `${s.winRate.toFixed(1)}%` : "—"}
              sub="picks beating the market's middle performer"
            />
            <div title="Compound annual growth rate — the typical yearly gain of the picks">
              <Stat
                label="Median CAGR"
                value={fmtPct(s?.medianCagr ?? null)}
                sub={`vs market ${fmtPct(s?.universeMedianCagr ?? null)}`}
                tone={s?.medianCagr != null && s?.universeMedianCagr != null && s.medianCagr >= s.universeMedianCagr ? "text-emerald-700 dark:text-emerald-300" : undefined}
              />
            </div>
            <Stat label="Spread p25–p75" value={s ? `${fmtPct(s.p25)} · ${fmtPct(s.p75)}` : "—"} sub="a quarter of picks on each side" />
            <Stat
              label="Market"
              value={(data.universeSize ?? 0).toLocaleString("en-IN")}
              sub={`${s?.entryCount ?? 0} picks · ${s?.skippedInputs ?? 0} skipped for missing data`}
            />
          </div>

          <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
            <p className="text-13 leading-relaxed text-term-muted">
              <span className="font-semibold text-term-fg">{data.strategyLabel}</span> — {data.strategyWhy}
            </p>
          </div>

          {(data.risk != null || data.costs != null || data.tripleBarrier != null) && (
            <div className="grid gap-3 md:grid-cols-2">
              {data.risk != null && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Risk — deflated Sharpe</p>
                    <span
                      className={`rounded-md border px-2 py-1 font-mono text-11 tabular-nums ${
                        data.risk.deflatedSharpeP >= 0.95
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : data.risk.deflatedSharpeP >= 0.5
                            ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                            : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      }`}
                      title="The probability the edge survives the selection bias of every strategy tried in this lab (Bailey & López de Prado's deflated Sharpe ratio — the trials ledger is the honest count of tried strategies)."
                    >
                      DSR {data.risk.deflatedSharpeP.toFixed(3)}
                    </span>
                  </div>
                  <p className="mt-2 text-13 leading-relaxed text-term-muted">{data.risk.verdict}</p>
                  <p className="mt-1 font-mono text-11 tabular-nums text-term-faint">
                    Sharpe {data.risk.sharpe.toFixed(2)} · downside σ {data.risk.downsideDevPp.toFixed(1)}pp · skew {data.risk.skewness.toFixed(2)} · xkurt {data.risk.excessKurtosis.toFixed(2)} · SR₀ {data.risk.sr0.toFixed(2)} over {data.risk.trialsCount} trial{data.risk.trialsCount === 1 ? "" : "s"}
                  </p>
                  {(data.risk.sortinoRatio != null || data.risk.omegaRatio != null || data.risk.calmarRatio != null) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {data.risk.sortinoRatio != null && (
                        <span
                          className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                          title="Cross-sectional Sortino — the same mean spread the Sharpe uses, divided by the below-zero semi-deviation (MAR = 0, un-annualized). Null when every entry beat the universe median: with no downside there is nothing to divide by, and +∞ is not a number this terminal prints."
                        >
                          Sortino {data.risk.sortinoRatio.toFixed(2)}
                        </span>
                      )}
                      {data.risk.calmarRatio != null && (
                        <span
                          className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                          title="Calmar — annual return ÷ max drawdown; needs a periodic return path the one-shot cross-sectional design does not produce."
                        >
                          Calmar {data.risk.calmarRatio.toFixed(2)}
                        </span>
                      )}
                      {data.risk.omegaRatio != null && (
                        <span
                          className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                          title="Cross-sectional Omega at θ = 0 (Shadwick & Keating) — the sum of positive spreads over the sum of |negative spreads|. Null when the losses pool is empty (all gains: the ratio is unbounded)."
                        >
                          Omega {data.risk.omegaRatio.toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}
                  {data.dsr != null && (
                    <div className="mt-2 rounded-md border border-term-border bg-term-bg px-2 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "rounded-md border px-2 py-1 font-mono text-11 font-semibold tabular-nums",
                            data.dsr.verdict === "SIGNIFICANT"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                          )}
                          title="Bailey & López de Prado's Deflated Sharpe Ratio: the observed Sharpe graded against the expected maximum of N independent trials (the luck bar). SIGNIFICANT = the edge survives the multiple-testing haircut at the 95% discipline."
                        >
                          Deflated Sharpe {data.dsr.verdict}
                        </span>
                        {Number.isFinite(data.dsr.dsrPValue) && (
                          <span
                            className="font-mono text-11 tabular-nums text-term-muted"
                            title="E[max SR] = the expected maximum Sharpe across the N ledgered trials under the luck-only null — the hurdle selection bias alone builds. Survival = Φ((SR − E[max])/σ(SR)) = 1 − p, the probability the observed Sharpe clears the luck bar."
                          >
                            E[max SR] {data.dsr.expectedMaxSharpe.toFixed(3)} over {data.dsr.nTrials} trial{data.dsr.nTrials === 1 ? "" : "s"} · survival {(1 - data.dsr.dsrPValue).toFixed(3)} · p(luck) {data.dsr.dsrPValue.toFixed(3)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-11 leading-relaxed text-term-faint">{data.dsr.note}</p>
                    </div>
                  )}
                  {data.pbo?.result != null && (
                    <div className="mt-2 rounded-md border border-term-border bg-term-bg px-2 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "rounded-md border px-2 py-1 font-mono text-11 font-semibold tabular-nums",
                            data.pbo.result.verdict === "LOW_OVERFITTING"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : data.pbo.result.verdict === "SUSPECT"
                                ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                          )}
                          title="Bailey/Borwein/López de Prado/Zhu (2017), combinatorially symmetric cross-validation: the trials' return series are split every symmetric way into a search half and a test half; PBO = the share of splits where the in-sample champion fell to the bottom half out-of-sample. Above 50% the 'best' backtest is more likely selection luck than skill."
                        >
                          PBO {data.pbo.result.verdict === "LOW_OVERFITTING" ? "low" : data.pbo.result.verdict === "SUSPECT" ? "suspect" : "likely selection luck"}
                        </span>
                        <span
                          className="font-mono text-11 tabular-nums text-term-muted"
                          title={`${data.pbo.result.nPartitions} equal blocks × C(${data.pbo.result.nPartitions}, ${data.pbo.result.nPartitions / 2}) symmetric splits over ${data.pbo.result.nTrials} trials.`}
                        >
                          {(data.pbo.result.pbo * 100).toFixed(1)}% · {data.pbo.result.nCombinations} CSCV splits · {data.pbo.result.nTrials} trials
                        </span>
                      </div>
                      <p className="mt-1 text-11 leading-relaxed text-term-faint">{data.pbo.result.note}</p>
                    </div>
                  )}
                </div>
              )}
              {data.costs != null && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Costs — net of charges</p>
                    <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 tabular-nums text-term-muted">
                      round trip {data.costs.roundTripPct.toFixed(3)}%
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3 text-13">
                    <div>
                      <p className="text-term-faint">Gross median CAGR</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.costs.medianGrossCagrPct)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Net median CAGR</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.costs.medianNetCagrPct)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Cost drag</p>
                      <p className="font-mono tabular-nums text-rose-700 dark:text-rose-300">{data.costs.medianDragPp != null ? `−${data.costs.medianDragPp.toFixed(2)}pp/yr` : "—"}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Win rate after costs</p>
                      <p className="font-mono tabular-nums text-term-fg">{data.costs.winRateAfterCostsPct != null ? `${data.costs.winRateAfterCostsPct.toFixed(1)}%` : "—"}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-11 leading-relaxed text-term-faint">
                    Indian delivery charges — buy {data.costs.buyRatePct.toFixed(3)}% (brokerage + stamp + exchange + SEBI + GST + slippage), sell {data.costs.sellRatePct.toFixed(3)}% (STT replaces stamp); turnover {data.costs.turnoverPctPerYear != null ? `${data.costs.turnoverPctPerYear.toFixed(0)}%/yr` : "—"}.
                  </p>
                </div>
              )}
              {data.tri?.benchmark != null && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Price-only vs TRI — the same window</p>
                    {data.tri.windowFromKey != null && data.tri.windowToKey != null && (
                      <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 tabular-nums text-term-muted">
                        {data.tri.windowFromKey} → {data.tri.windowToKey}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3 text-13 sm:grid-cols-4">
                    <div>
                      <p className="text-term-faint">NIFTY 50 price</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.tri.benchmark.priceCagrPct, 2)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">NIFTY 50 TRI</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.tri.benchmark.triCagrPct, 2)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Dividend gap</p>
                      <p className="font-mono tabular-nums text-amber-700 dark:text-amber-300">{data.tri.benchmark.dividendGapPp != null ? `+${data.tri.benchmark.dividendGapPp.toFixed(2)}pp/yr` : "—"}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Strategy vs TRI</p>
                      <p className={cn("font-mono tabular-nums", (data.tri.benchmark.strategyVsTriPp ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                        {data.tri.benchmark.strategyVsTriPp != null ? `${data.tri.benchmark.strategyVsTriPp >= 0 ? "+" : "−"}${Math.abs(data.tri.benchmark.strategyVsTriPp).toFixed(2)}pp` : "—"}
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.tri.benchmark.note}</p>
                </div>
              )}
              {data.tri?.dividends != null && data.tri.dividends.entriesWithDividends > 0 && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Dividends — the strategy's own hidden yield</p>
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-11 tabular-nums text-amber-700 dark:text-amber-300">
                      +{data.tri.dividends.medianDividendBoostPp?.toFixed(2) ?? "?"}pp/yr median
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3 text-13 sm:grid-cols-3">
                    <div>
                      <p className="text-term-faint">Median price-only CAGR</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.tri.dividends.medianPriceCagrPct, 2)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Median dividend-inclusive</p>
                      <p className="font-mono tabular-nums text-term-fg">{fmtPct(data.tri.dividends.medianTotalReturnCagrPct, 2)}</p>
                    </div>
                    <div>
                      <p className="text-term-faint">Entries with payouts</p>
                      <p className="font-mono tabular-nums text-term-fg">{data.tri.dividends.entriesWithDividends} of {data.tri.dividends.entriesWithDividends + data.tri.dividends.entriesWithoutDividends}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.tri.dividends.note}</p>
                </div>
              )}
              {data.survivorship != null && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Survivorship — the honest ledger</p>
                    {data.survivorship.pitAttritionSummary != null && (
                      <span className={cn("rounded-md border px-2 py-1 font-mono text-11 tabular-nums font-semibold", data.survivorship.pitAttritionSummary.disappeared > 0 ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-term-border-strong bg-term-inset text-term-muted")}>
                        {data.survivorship.pitAttritionSummary.disappeared} of {data.survivorship.pitAttritionSummary.firstCount} frozen companies gone
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-12 leading-relaxed text-term-muted">{data.survivorship.note}</p>
                  <p className="mt-1 text-11 leading-relaxed text-term-faint">{data.survivorship.preArchiveNote}</p>
                </div>
              )}
              {data.thesisSurvival != null && data.thesisSurvival.episodes > 0 && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className="text-12 font-semibold uppercase tracking-wider text-term-faint"
                      title="Kaplan–Meier over the decision journal: every BUY runs until the first later SELL/REDUCE on the same ticker (a thesis death) or is censored alive at today. The curve is the probability a thesis is still alive at month t."
                    >
                      Thesis survival — how long theses live (Kaplan–Meier)
                    </p>
                    <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 font-semibold tabular-nums text-term-muted">
                      {data.thesisSurvival.episodes} episode(s)
                    </span>
                  </div>
                  {data.thesisSurvival.pooled != null && (
                    <div className="mt-2">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-12 text-term-muted">
                        <span>
                          Pooled: <span className="font-mono font-semibold text-term-fg">{data.thesisSurvival.pooled.n}</span> theses ·{" "}
                          <span className="font-mono font-semibold text-rose-700 dark:text-rose-300">{data.thesisSurvival.pooled.events}</span> died ·{" "}
                          <span className="font-mono">{data.thesisSurvival.pooled.censored}</span> still alive
                        </span>
                        <span>
                          median survival{" "}
                          <span className="font-mono font-semibold text-term-fg">
                            {data.thesisSurvival.pooled.medianSurvivalMonths != null ? `${data.thesisSurvival.pooled.medianSurvivalMonths} mo` : "— more than half outlived the window"}
                          </span>
                        </span>
                      </div>
                      <svg viewBox="0 0 520 96" className="mt-2 h-24 w-full" role="img" aria-label="Pooled Kaplan–Meier thesis survival curve">
                        {(() => {
                          const pts = data.thesisSurvival!.pooled!.points;
                          if (!pts || pts.length < 2) return null;
                          const W = 520, H = 96, PAD = 6;
                          const maxT = Math.max(...pts.map((p) => p.months), 1);
                          const x = (t: number) => PAD + (t / maxT) * (W - 2 * PAD);
                          const y = (s: number) => H - PAD - s * (H - 2 * PAD);
                          const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.months).toFixed(1)},${y(p.survival).toFixed(1)}`).join(" ");
                          return (
                            <>
                              <line x1={PAD} y1={y(1)} x2={W - PAD} y2={y(1)} className="stroke-term-border" strokeWidth="1" strokeDasharray="3 3" />
                              <line x1={PAD} y1={y(0.5)} x2={W - PAD} y2={y(0.5)} className="stroke-amber-500/40" strokeWidth="1" strokeDasharray="2 4" />
                              <path d={path} fill="none" stroke="var(--chart-1)" strokeWidth="1.8" />
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                  )}
                  {data.thesisSurvival.cohorts != null && data.thesisSurvival.cohorts.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {data.thesisSurvival.cohorts.map((c) => (
                        <li key={c.cohort} className="flex flex-wrap items-baseline gap-x-2 text-12">
                          <span className="font-medium text-term-fg">{c.cohort}</span>
                          <span className="text-term-faint">n={c.n}</span>
                          <span className="ml-auto font-mono tabular-nums text-term-muted">
                            {c.curve != null
                              ? `median ${c.curve.medianSurvivalMonths != null ? `${c.curve.medianSurvivalMonths} mo` : "—"} · ${c.curve.events}/${c.curve.n} died`
                              : "curve needs more observations"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.thesisSurvival.note}</p>
                </div>
              )}
              {data.tripleBarrier != null && (
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className="text-12 font-semibold uppercase tracking-wider text-term-faint"
                      title="A barrier label grades an entry point by which barrier it touched first: +1 = profit target first, −1 = stop first, 0 = time limit — the honest shape of a swing trade, better than pretending every hold is the same length."
                    >
                      Triple-barrier outcomes
                    </p>
                    {data.tripleBarrier.winRatePct != null ? (
                      <span
                        className={cn(
                          "rounded-md border px-2 py-1 font-mono text-11 font-semibold tabular-nums",
                          data.tripleBarrier.winRatePct >= 50
                            ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                            : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                        )}
                        title="Win rate = entry points that touched the +10% profit target first ÷ those that touched either price barrier (target or stop). Time-limited and still-open entries stay out of the denominator — the honest ratio, never padded."
                      >
                        {data.tripleBarrier.winRatePct.toFixed(1)}% target-first
                      </span>
                    ) : (
                      <span
                        className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                        title="No entry point has touched either price barrier yet, so there is no win rate to state — never a fabricated 0%."
                      >
                        no barrier touched yet
                      </span>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3 text-13 sm:grid-cols-4">
                    <div>
                      <p className="text-term-faint">Target first</p>
                      <p className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300" title="+1 — the upper barrier (a +10% profit target) was touched before the stop or the clock.">
                        {data.tripleBarrier.wins}
                      </p>
                    </div>
                    <div>
                      <p className="text-term-faint">Stop first</p>
                      <p className="font-mono tabular-nums text-rose-700 dark:text-rose-300" title="−1 — the lower barrier (a −8% stop) was touched before the target or the clock.">
                        {data.tripleBarrier.losses}
                      </p>
                    </div>
                    <div>
                      <p className="text-term-faint">Time limit</p>
                      <p className="font-mono tabular-nums text-term-fg" title="0 — neither barrier was touched before the 60-bar time limit ran out; the exit is whatever the price printed when the clock expired.">
                        {data.tripleBarrier.times}
                      </p>
                    </div>
                    <div>
                      <p className="text-term-faint">Still open</p>
                      <p className="font-mono tabular-nums text-term-muted" title="Entry points that touched neither barrier inside the observed window — the walk has not decided yet, so they are counted open, never guessed.">
                        {data.tripleBarrier.open}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-3 text-13">
                    <div>
                      <p className="text-term-faint">Avg win</p>
                      <p className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300" title="Mean realised return of the +1 exits (profit-target touches); — when nothing has touched the target yet.">
                        {fmtPct(data.tripleBarrier.avgWinRetPct)}
                      </p>
                    </div>
                    <div>
                      <p className="text-term-faint">Avg loss</p>
                      <p className="font-mono tabular-nums text-rose-700 dark:text-rose-300" title="Mean realised return of the −1 exits (stop touches); — when nothing has touched the stop yet.">
                        {fmtPct(data.tripleBarrier.avgLossRetPct)}
                      </p>
                    </div>
                    <div>
                      <p className="text-term-faint">Avg hold</p>
                      <p className="font-mono tabular-nums text-term-fg" title="Mean bars held across every closed entry (target, stop or time exit); — when nothing has closed yet.">
                        {data.tripleBarrier.avgBarsHeld != null ? `${data.tripleBarrier.avgBarsHeld.toFixed(1)} bars` : "—"}
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 text-11 leading-relaxed text-term-faint">
                    <span title="One label per bar of the strategy's own price path — overlapping entry points are the standard labelled-bar convention: every bar gets its own virtual trade.">
                      {data.tripleBarrier.n} entry point{data.tripleBarrier.n === 1 ? "" : "s"} labelled.
                    </span>{" "}
                    {data.tripleBarrier.note}
                  </p>
                </div>
              )}
            </div>
          )}

          {entries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-10 text-center">
              <p className="text-14 font-medium text-term-muted">No qualifying picks in this window</p>
              <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
                This window needs companies with enough years of saved history and usable start/end prices. More
                companies qualify as research deepens — try a shorter period meanwhile.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <div
                className="flex flex-wrap items-center gap-1 border-b border-term-border bg-term-inset/30 px-2 py-2"
                role="group"
                aria-label="Sort backtest entries"
              >
                <span className="px-1 text-12 font-semibold text-term-faint">Sort</span>
                {BT_SORTS.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => {
                      if (btSortKey === s.key) setBtSortDir((d) => (d === "asc" ? "desc" : "asc"));
                      else {
                        setBtSortKey(s.key);
                        setBtSortDir(s.defDir);
                      }
                    }}
                    aria-pressed={btSortKey === s.key}
                    title={`Sort by ${s.label}`}
                    className={cn(
                      "rounded-md px-2 py-1 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      btSortKey === s.key ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "text-term-subtle hover:text-term-fg",
                    )}
                  >
                    {s.label}
                    {btSortKey === s.key && (btSortDir === "asc" ? " ↑" : " ↓")}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto scrollbar">
                <table className="w-full min-w-140 text-left text-13">
                  <thead>
                    <tr className="border-b border-term-border text-13 text-term-faint">
                      <th className="px-3 py-3 font-medium">#</th>
                      <th className="px-3 py-3 font-medium">Company</th>
                      <th className="px-3 py-3 font-medium">Period</th>
                      <th className="px-3 py-3 text-right font-medium" title="Share price at the start of the window">Start ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="Share price at the end of the window">End ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="Compound annual growth rate — the average yearly gain">CAGR</th>
                      <th className="px-3 py-3 text-right font-medium" title="Sankalp W7.2: the dividend-inclusive CAGR — each payout reinvested at its own ex-date close (— = no resolvable dividend history)">CAGR + divs</th>
                      <th className="px-3 py-3 text-right font-medium" title="How much this pick beat or missed the market's middle performer by">vs market</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortBtEntries(entries, btSortKey, btSortDir).slice(0, 200).map((e, i) => (
                      <tr key={`${e.ticker}-${e.entryFy}`} className="border-b border-term-border/50 transition-colors hover:bg-term-inset/40">
                        <td className="px-3 py-3 font-mono text-12 text-term-faint tabular-nums">{i + 1}</td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => onOpenTicker(e.ticker)}
                            className="inline-flex items-center gap-1 rounded-sm font-semibold text-term-fg underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                            title={`Open ${e.name} dossier`}
                          >
                            {e.ticker}
                            <ArrowUpRight className="h-3 w-3 text-term-faint" aria-hidden />
                          </button>
                          <span className="ml-2 text-12 text-term-faint">{e.name}</span>
                        </td>
                        <td className="px-3 py-3 font-mono text-12 text-term-faint">
                          {e.entryFy} → {e.exitFy}
                          <span className="ml-1 text-term-faint">({e.yearsHeld}y)</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-12 tabular-nums text-term-subtle">{e.entryPrice.toFixed(0)}</td>
                        <td className="px-3 py-3 text-right font-mono text-12 tabular-nums text-term-subtle">{e.exitPrice.toFixed(0)}</td>
                        <td
                          className={cn(
                            "px-3 py-3 text-right font-mono text-12 font-semibold tabular-nums",
                            e.cagrPct >= 15 ? "text-emerald-700 dark:text-emerald-300" : e.cagrPct >= 0 ? "text-teal-700 dark:text-teal-300" : "text-rose-700 dark:text-rose-300",
                          )}
                        >
                          {e.cagrPct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-12 tabular-nums text-term-muted">
                          {e.trCagrPct != null ? (
                            <span title={`Dividend-inclusive: ${(e.trCagrPct - e.cagrPct).toFixed(2)}pp/yr of reinvested payouts`}>{e.trCagrPct.toFixed(1)}%</span>
                          ) : (
                            <span className="text-term-faint">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {e.beatUniverse === null || e.vsUniversePct == null ? (
                            <span className="font-mono text-12 text-term-faint">—</span>
                          ) : (
                            <Badge
                              className={cn(
                                e.beatUniverse
                                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
                              )}
                              title="This pick's yearly gain minus the market's middle performer, in percentage points"
                            >
                              {e.vsUniversePct >= 0 ? "+" : ""}{e.vsUniversePct.toFixed(1)}pp
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-term-border bg-term-inset/30 px-3 py-2">
                <span className="text-13 text-term-faint">
                  {entries.length.toLocaleString("en-IN")} picks (best growth first, top 200 shown) · {s?.entryCount ?? 0} total · {(data.universeSize ?? 0).toLocaleString("en-IN")} companies in the market
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
