"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";
import { SectionCard } from "./ui-bits";
import { TerminalTable, useTerminalSort, type TerminalColumn } from "./terminal-table";

interface PerfRow {
  strategy: string;
  n: number;
  basisWindow: "12m" | "6m" | "3m" | "none";
  winRatePct: number | null;
  avgRealizedPct: number | null;
  avgExcessPct: number | null;
  coinNoisePct: number | null;
}

interface BacktestRow {
  strategy: string;
  strategyLabel: string;
  years: number;
  universeSize: number;
  summary: {
    winRate: number | null;
    medianCagr: number | null;
    entryCount: number;
    universeMedianCagr?: number | null;
  };
  risk: { n: number; sharpe: number } | null;
  dsr: {
    verdict: "SIGNIFICANT" | "NOT_SIGNIFICANT" | "INSUFFICIENT";
    dsrPValue: number;
    nTrials: number;
    note: string;
  } | null;
  honestyNote: string;
}

interface TsMetrics {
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

interface CorpusPortfolio {
  months: number;
  returnsLinked: number;
  returnsSkipped: number;
  metrics: TsMetrics | null;
  triMetrics: TsMetrics | null;
  sharedMonths: number;
  note: string;
}

type LegState = "loading" | "ok" | "failed";

function shortStrategyLabel(label: string): string {
  const cut = label.split("(")[0]!.split("—")[0]!.trim();
  return cut.length > 0 ? cut : label;
}

function rateTone(v: number | null): string {
  if (v == null) return "text-term-faint";
  if (v >= 55) return "text-emerald-700 dark:text-emerald-300";
  if (v < 45) return "text-rose-700 dark:text-rose-300";
  return "text-term-fg";
}

function signTone(v: number | null | undefined): string {
  if (v == null) return "text-term-faint";
  return v >= 0 ? "text-teal-700 dark:text-teal-300" : "text-rose-700 dark:text-rose-300";
}

function coinTitle(ratePct: number | null, n: number, bandPct: number | null): string | undefined {
  if (ratePct == null) return undefined;
  if (bandPct == null || !Number.isFinite(bandPct)) return `${Math.round(ratePct)}% (n=${n}) — the coin band needs a graded window, never a guessed one.`;
  const lo = Math.max(0, Math.round(50 - bandPct));
  const hi = Math.min(100, Math.round(50 + bandPct));
  return `${Math.round(ratePct)}% (n=${n} — a coin flip would land anywhere in ${lo}–${hi}% at this sample size)`;
}

function FamilyHeader({
  chip,
  chipClass,
  title,
  right,
}: {
  chip: string;
  chipClass: string;
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h4 className="flex flex-wrap items-baseline gap-2">
        <span className={cn("shrink-0 rounded-md border px-2 py-1 font-mono text-11 font-semibold", chipClass)}>{chip}</span>
        <span className="text-13 font-semibold text-term-fg">{title}</span>
      </h4>
      {right && <span className="text-12 text-term-faint">{right}</span>}
    </div>
  );
}

const CHIP_LIVE = "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
const CHIP_BACKTEST = "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
const CHIP_CORPUS = "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";

export function StrategyMetricsPanel() {
  const [live, setLive] = React.useState<{ state: LegState; rows: PerfRow[] }>({ state: "loading", rows: [] });
  const [bt, setBt] = React.useState<{ state: LegState; rows: Array<{ strategy: string; ok: BacktestRow | null }> }>({
    state: "loading",
    rows: [],
  });
  const [corpus, setCorpus] = React.useState<{ state: LegState; read: CorpusPortfolio | null }>({
    state: "loading",
    read: null,
  });

  React.useEffect(() => {
    let cancelled = false;

    fetch("/api/signals/ledger?limit=1")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("signals"))))
      .then((j: { stats?: { performance?: PerfRow[] } }) => {
        if (cancelled) return;
        const rows = Array.isArray(j?.stats?.performance) ? j.stats.performance : [];
        setLive({ state: "ok", rows });
      })
      .catch(() => {
        if (!cancelled) setLive({ state: "failed", rows: [] });
      });

    const strategies = ["saurabh-mukherjea", "quality"] as const;
    Promise.allSettled(
      strategies.map((s) =>
        fetch(`/api/backtest?strategy=${s}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`backtest ${s}`))))
          .then((j: BacktestRow) => {
            if (j && typeof j.strategy === "string") return j;
            throw new Error(`backtest ${s}: unreadable`);
          }),
      ),
    ).then((res) => {
      if (cancelled) return;
      const rows = res.map((r, i) => ({ strategy: strategies[i], ok: r.status === "fulfilled" ? r.value : null }));
      const anyOk = rows.some((r) => r.ok != null);
      setBt({ state: anyOk ? "ok" : "failed", rows });
    });

    fetch("/api/truth-archive")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("truth-archive"))))
      .then((j: { portfolio?: CorpusPortfolio }) => {
        if (cancelled) return;
        setCorpus({ state: "ok", read: j?.portfolio ?? null });
      })
      .catch(() => {
        if (!cancelled) setCorpus({ state: "failed", read: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const liveKey = React.useCallback((p: PerfRow) => p.strategy, []);
  const liveColumns = React.useMemo<TerminalColumn<PerfRow>[]>(
    () => [
      {
        key: "strategy",
        label: "Strategy",
        align: "left",
        sortable: true,
        sortType: "text",
        headerTitle: "The signal-ledger strategy (its reads are recorded evidence, graded as windows mature — Rule 9: never advice).",
        sortValue: (p) => p.strategy,
        render: (p) => <span className="text-term-fg">{p.strategy}</span>,
      },
      {
        key: "n",
        label: "n (window)",
        align: "right",
        sortable: true,
        headerTitle: "Signals with a graded window — prefers 12m, falls back to 6m, then 3m; the basis is stated, never silently mixed.",
        sortValue: (p) => p.n,
        render: (p) => (
          <span className="text-term-muted">
            {p.n} <span className="text-term-faint">· {p.basisWindow}</span>
          </span>
        ),
      },
      {
        key: "winRate",
        label: "Win rate ± coin band",
        align: "right",
        sortable: true,
        headerTitle: "Share of graded windows with realized > 0, with the coin-flip noise band ±1.96·√(0.25/n).",
        sortValue: (p) => p.winRatePct,
        render: (p) => {
          if (p.winRatePct == null || p.n === 0) {
            return (
              <span className="text-term-faint" title="No graded windows yet — a rate from zero windows would be fabricated.">
                — no graded windows yet
              </span>
            );
          }
          return (
            <span className={cn("font-semibold", rateTone(p.winRatePct))} title={coinTitle(p.winRatePct, p.n, p.coinNoisePct)}>
              {p.winRatePct.toFixed(0)}%
              {p.coinNoisePct != null && Number.isFinite(p.coinNoisePct) ? (
                <>
                  {" "}
                  <span className="font-normal text-term-faint">±{p.coinNoisePct.toFixed(0)}pp</span>
                </>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "avgRealized",
        label: "Avg realized",
        align: "right",
        sortable: true,
        headerTitle: "Mean realized move of the graded windows.",
        sortValue: (p) => p.avgRealizedPct,
        render: (p) => (
          <span className={cn(p.avgRealizedPct == null ? "text-term-faint" : signTone(p.avgRealizedPct))}>
            {fmtPct(p.avgRealizedPct, 1, true)}
          </span>
        ),
      },
      {
        key: "avgExcess",
        label: "Avg excess",
        align: "right",
        sortable: true,
        headerTitle: "Mean realized move vs the NIFTY 50 TRI proxy over the same window.",
        sortValue: (p) => p.avgExcessPct,
        render: (p) => (
          <span className={cn(p.avgExcessPct == null ? "text-term-faint" : signTone(p.avgExcessPct))}>
            {fmtPct(p.avgExcessPct, 1, true)}
          </span>
        ),
      },
    ],
    [],
  );
  const liveSort = useTerminalSort(liveColumns, liveKey, "winRate", "desc");
  const liveRows = liveSort.sorted(live.rows);

  interface BtCell {
    strategy: string;
    ok: BacktestRow | null;
  }
  const btKey = React.useCallback((c: BtCell) => c.strategy, []);
  const btColumns = React.useMemo<TerminalColumn<BtCell>[]>(
    () => [
      {
        key: "strategy",
        label: "Strategy",
        align: "left",
        sortable: true,
        sortType: "text",
        headerTitle: "The discipline backtest's own served label (hover for the full rule).",
        sortValue: (c) => c.ok?.strategy ?? c.strategy,
        render: (c) =>
          c.ok ? (
            <span className="text-term-fg" title={c.ok.strategyLabel}>
              {shortStrategyLabel(c.ok.strategyLabel)}
            </span>
          ) : (
            <span className="text-term-faint" title="This strategy's read failed — never fabricated.">
              {c.strategy} — read failed
            </span>
          ),
      },
      {
        key: "window",
        label: "Window",
        align: "right",
        sortable: true,
        headerTitle: "Entry FY-end close → latest FY-end close, in fiscal years.",
        sortValue: (c) => c.ok?.years ?? null,
        render: (c) => (c.ok ? <span className="text-term-muted">{c.ok.years}y</span> : <span className="text-term-faint">—</span>),
      },
      {
        key: "names",
        label: "Names",
        align: "right",
        sortable: true,
        headerTitle: "Entries with a computable entry+exit pair at the same window (survivors only — today's listed companies).",
        sortValue: (c) => c.ok?.summary.entryCount ?? null,
        render: (c) => (c.ok ? <span className="text-term-muted">{c.ok.summary.entryCount}</span> : <span className="text-term-faint">—</span>),
      },
      {
        key: "winRate",
        label: "Win rate",
        align: "right",
        sortable: true,
        headerTitle: "Share of entries with a positive CAGR over the window.",
        sortValue: (c) => c.ok?.summary.winRate ?? null,
        render: (c) => {
          if (!c.ok || c.ok.summary.winRate == null) return <span className="text-term-faint">—</span>;
          return (
            <span className={cn("font-semibold", rateTone(c.ok.summary.winRate))} title={`${c.ok.summary.winRate.toFixed(0)}% of ${c.ok.summary.entryCount} entries`}>
              {c.ok.summary.winRate.toFixed(0)}%
            </span>
          );
        },
      },
      {
        key: "cagr",
        label: "Median CAGR",
        align: "right",
        sortable: true,
        headerTitle: "Median per-name CAGR over the window (FY-end closes, price-only).",
        sortValue: (c) => c.ok?.summary.medianCagr ?? null,
        render: (c) => {
          if (!c.ok || c.ok.summary.medianCagr == null) return <span className="text-term-faint">—</span>;
          const uni = c.ok.summary.universeMedianCagr;
          return (
            <span
              className={cn("font-semibold", signTone(c.ok.summary.medianCagr))}
              title={`median ${c.ok.summary.medianCagr.toFixed(1)}%/yr${uni != null ? ` · universe median ${uni.toFixed(1)}%/yr` : ""} (price-only)`}
            >
              {fmtPct(c.ok.summary.medianCagr, 1, true)}
            </span>
          );
        },
      },
      {
        key: "sharpe",
        label: "Sharpe",
        align: "right",
        sortable: true,
        headerTitle: "The CROSS-SECTIONAL Sharpe — mean/σ of the per-entry spreads vs the universe median. NOT a time-series Sharpe; named honestly.",
        sortValue: (c) => (c.ok && c.ok.risk ? c.ok.risk.sharpe : null),
        render: (c) =>
          c.ok && c.ok.risk ? (
            <span className="text-term-fg" title={`cross-sectional Sharpe ${c.ok.risk.sharpe.toFixed(2)} over n=${c.ok.risk.n} spreads`}>
              {c.ok.risk.sharpe.toFixed(2)}
            </span>
          ) : (
            <span className="text-term-faint">—</span>
          ),
      },
      {
        key: "dsr",
        label: "Deflated Sharpe",
        align: "right",
        sortable: true,
        headerTitle: "The deflated-Sharpe verdict — does the edge survive the multiple-testing deflation of the trials ledger's honest count?",
        sortValue: (c) => c.ok?.dsr?.verdict ?? null,
        render: (c) => {
          if (!c.ok || !c.ok.dsr) {
            return (
              <span className="text-term-faint" title="The deflated Sharpe needs the trials ledger's honest count — never a fake hurdle.">
                —
              </span>
            );
          }
          if (c.ok.dsr.verdict === "INSUFFICIENT") {
            return (
              <span className="text-term-faint" title={c.ok.dsr.note}>
                — insufficient trials
              </span>
            );
          }
          return (
            <span
              className={cn(
                "rounded-md border px-2 py-1 font-mono text-11 font-semibold",
                c.ok.dsr.verdict === "SIGNIFICANT"
                  ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
              title={c.ok.dsr.note}
            >
              {c.ok.dsr.verdict === "SIGNIFICANT" ? "SIGNIFICANT" : "NOT SIGNIFICANT"}
            </span>
          );
        },
      },
    ],
    [],
  );
  const btSort = useTerminalSort(btColumns, btKey, "winRate", "desc");
  const btRows = btSort.sorted(bt.rows);

  const cm = corpus.read?.metrics ?? null;
  const tri = corpus.read?.triMetrics ?? null;
  const tiles: Array<{ label: string; value: string; tone: string; title: string }> = [
    {
      label: "CAGR",
      value: fmtPct(cm?.cagrPct, 1, true),
      tone: signTone(cm?.cagrPct ?? null),
      title: "The corpus's flow-adjusted monthly TWR compounded — the annualized figure (needs ≥ 2 linked returns).",
    },
    {
      label: "Sharpe",
      value: cm?.sharpe != null ? cm.sharpe.toFixed(2) : "—",
      tone: "text-term-fg",
      title: "Annualized Sharpe at risk-free 0 over the linked monthly returns (the kernel's one definition).",
    },
    {
      label: "Sortino",
      value: cm?.sortino != null ? cm.sortino.toFixed(2) : "—",
      tone: "text-term-fg",
      title: "Annualized Sortino at risk-free 0 (the LPM₂ denominator).",
    },
    {
      label: "Max DD",
      value: cm?.maxDrawdownPct != null ? fmtPct(cm.maxDrawdownPct, 1, true) : "—",
      tone: "text-term-fg",
      title: "The worst peak-to-trough drawdown of the compounded wealth path (negative; 0 = never fell).",
    },
    {
      label: "Calmar",
      value: cm?.calmar != null ? cm.calmar.toFixed(2) : "—",
      tone: "text-term-fg",
      title: "CAGR / |maxDD| — undefined when the path never drew down (an honest null, never ±∞).",
    },
    {
      label: "Total return",
      value: fmtPct(cm?.totalReturnPct, 1, true),
      tone: signTone(cm?.totalReturnPct ?? null),
      title: "The compounded holding return over the whole linked series.",
    },
  ];

  return (
    <SectionCard
      title="Strategy metrics — three evidence families, never blended"
      subtitle="graded live reads · historical FY-end-close backtests · your own corpus path — different windows, different disciplines"
    >
      <div>
        <FamilyHeader
          chip="LIVE"
          chipClass={CHIP_LIVE}
          title="Live signals (graded)"
          right="the signal ledger's own graded windows — recorded reads, never advice (Rule 9)"
        />
        {live.state === "loading" ? (
          <p className="text-13 text-term-faint">Reading the signal ledger…</p>
        ) : live.state === "failed" ? (
          <p className="text-13 leading-relaxed text-term-faint">
            The signal-ledger read could not be completed right now — this family stays empty, nothing is fabricated.
          </p>
        ) : (
          <TerminalTable
            columns={liveColumns}
            rows={liveRows}
            getRowKey={liveKey}
            sortKey={liveSort.sortKey}
            sortDir={liveSort.sortDir}
            onSort={liveSort.onSort}
            minWidth="720px"
            ariaLabel="Live signal strategies — graded win rates with coin bands"
            emptyState="No strategies in the signal ledger yet — the engines write their first records as they compute reads."
          />
        )}
      </div>

      <div className="mt-5">
        <FamilyHeader
          chip="BACKTEST"
          chipClass={CHIP_BACKTEST}
          title="Historical backtests (FY-end closes)"
          right="a thinking aid about discipline, not a performance promise"
        />
        {bt.state === "loading" ? (
          <p className="text-13 text-term-faint">Running the discipline backtests…</p>
        ) : bt.state === "failed" ? (
          <p className="text-13 leading-relaxed text-term-faint">
            The backtest read could not be completed right now — this family stays empty, nothing is fabricated.
          </p>
        ) : (
          <>
            <TerminalTable
              columns={btColumns}
              rows={btRows}
              getRowKey={btKey}
              sortKey={btSort.sortKey}
              sortDir={btSort.sortDir}
              onSort={btSort.onSort}
              minWidth="820px"
              ariaLabel="Discipline backtests over FY-end closes"
              emptyState="No backtest rows served — nothing was fabricated to fill the table."
            />
            {btRows.map((c) =>
              c.ok ? (
                <p key={`why-${c.strategy}`} className="mt-2 text-12 leading-snug text-term-faint">
                  {c.ok.strategyLabel}: {c.ok.honestyNote}
                </p>
              ) : null,
            )}
          </>
        )}
      </div>

      <div className="mt-5">
        <FamilyHeader
          chip="CORPUS"
          chipClass={CHIP_CORPUS}
          title="Your corpus (flow-adjusted TWR)"
          right="the goal corpus ledger's own path — the realest evidence, and the only one that can't be selected"
        />
        {corpus.state === "loading" ? (
          <p className="text-13 text-term-faint">Reading the truth archive…</p>
        ) : corpus.state === "failed" ? (
          <p className="text-13 leading-relaxed text-term-faint">
            The truth-archive read could not be completed right now — this family stays empty, nothing is fabricated.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {tiles.map((t) => (
                <div key={t.label} className="rounded-md border border-term-border/60 bg-term-inset/20 px-3 py-2" title={t.title}>
                  <p className="text-11 font-medium uppercase tracking-wider text-term-faint">{t.label}</p>
                  <p className={cn("mt-1 font-mono text-13 font-semibold tabular-nums", t.tone)}>{t.value}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              vs NIFTY 50 TRI (same window):{" "}
              {cm?.cagrPct != null && tri?.cagrPct != null ? (
                <>
                  corpus {fmtPct(cm.cagrPct, 1, true)} vs TRI {fmtPct(tri.cagrPct, 1, true)}
                  {corpus.read?.sharedMonths ? ` over ${corpus.read.sharedMonths} shared month(s)` : ""}
                  {cm.cagrPct >= tri.cagrPct ? (
                    <span className="font-medium text-teal-700 dark:text-teal-300"> — ahead of the index</span>
                  ) : (
                    <span className="font-medium text-rose-700 dark:text-rose-300"> — behind the index</span>
                  )}
                </>
              ) : (
                <span title="The comparison needs both sides' metrics over the shared months — never guessed.">— (one or both sides have no metrics yet)</span>
              )}
            </p>
            <p className="mt-1 text-12 leading-relaxed text-term-faint">
              {corpus.read
                ? `${corpus.read.months} monthly observation(s) · ${corpus.read.returnsLinked} flow-adjusted return(s) linked · ${corpus.read.returnsSkipped} skipped. ${corpus.read.note}`
                : "—"}
            </p>
          </>
        )}
      </div>

      <p className="mt-4 border-t border-term-border/60 pt-3 text-12 leading-relaxed text-term-faint">
        Three evidence families, side by side and never blended: graded live reads vs historical backtests vs your
        actual corpus path. Different windows, different disciplines — compare within a family, not across.
      </p>
    </SectionCard>
  );
}
