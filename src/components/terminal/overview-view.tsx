"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr as fmtCrRaw, fmtPct, fmtINR } from "@/lib/format";
import { SectionCard, Stat, Badge, TileSkeleton, TEAL_STAT, EMERALD_STAT, AMBER_STAT, ROSE_STAT, PnlValue, signalBadgeTone } from "./ui-bits";
import { ViewHeader } from "./view-header";
import { FreshnessStrip } from "./freshness-strip";
import type { View } from "./app-shell";
import {
  LayoutDashboard,
  AlertTriangle,
  Bell,
  CalendarClock,
  Activity,
  Target,
  LineChart,
  Flag,
  Radio,
} from "lucide-react";

interface OverviewAlloc {
  asOfKey: string;
  allocation: {
    stocksValueRs: number | null;
    investedRs: number | null;
    cashNow: number;
    corpusWithCash: number | null;
    valuedHoldings: number;
    unvaluedHoldings: number;
    holdingsTotal: number;
    sectors: Array<{ sector: string; valueRs: number; investedRs: number; weightPct: number; holdings: number }>;
    topHoldings: Array<{ ticker: string; name: string; sector: string; quantity: number; valueRs: number; weightPct: number; costRs: number; changePct: number | null }>;
  };

  funds?: {
    valueRs: number | null;
    investedRs: number | null;
    openPositions: number;
    unvaluedPositions: number;
    navAsOfKey: string | null;
    note: string;
  } | null;
  events: Array<{ dateKey: string; kind: "EARNINGS" | "CORP_ACTION"; ticker: string; name: string; detail: string }>;
  announcementsToday: number;
}

interface RiskPortfolioLite {
  concentration: { hhi: number | null; effectiveNames: number | null; largest: Array<{ ticker: string; weightPct: number }> } | null;
  correlation: { avgRho: number | null } | null;
  varCvar: { var95Pct: number | null; cvar95Pct: number | null; observations: number } | null;
  realizedThisFY: { fyLabel: string; realizedTotalRupees: number; salesCount: number } | null;
  drawdown: { currentDdPct: number | null; worstDdPct: number | null } | null;
}
interface LedgerPerfLite {
  performance: Array<{ strategy: string; n: number; basisWindow: string; winRatePct: number | null; avgRealizedPct: number | null; coinNoisePct: number | null }>;
  totals: { records: number; gradedOutcomes: number };
}

interface GoalStateLite {
  asOfKey: string;
  yearsElapsed: number;
  yearsRemaining: number;
  sipNow: number;
  profile: { label: string; targetCorpus: number; assumedCagrPct: number; monthlySip: number; horizonYears: number };
  valuation: {
    corpus: number | null;
    invested: number | null;
    dividends: number | null;
    cashNow: number;
    corpusWithCash: number | null;
    valuedHoldings: number;
    unvaluedHoldings: number;
    holdingsTotal: number;
  };
  xirrOverallPct: number | null;
  triCagrOverallPct: number | null;
  xirrExcessOverallPct: number | null;
  requiredCagrNowPct: number | null;
  pathPercentile: number | null;
  pGoalPct: number | null;

  pGoalPrimaryPct: number | null;
  pGoalPrimaryBasis: "REGIME_WALK" | "STATIC_LOGNORMAL";
  phaseLabel: string;
  alertFlags: string[];
}

interface GoalHistoryLite {
  asOfKey: string;
  corpus: number | null;
}

interface ExitSignalRowLite {
  kind: "HOLDING" | "WATCHLIST";
  ticker: string;
  name: string;
  signal: string;
  conviction: string;
  reasons: string[];
}

interface RegimeLite {
  asOfKey: string;
  vix: { latestPct: number | null; percentilePct: number | null; zone: string | null; note: string };
  breadth: { pctAbove50Dma: number | null; pctAbove200Dma: number | null; compositePct: number | null; zone: string } | null;
  regime: { verdict: string; why: string; regimeTiltPct: number; fiiVerdict: string; diiVerdict: string; gsecVerdict: string } | null;
  deploy: { usable: boolean; bias: string; trancheCount: number; policyNote: string };

  macroEvent?: {
    next: { kind: string; dateKey: string; daysAway: number; label: string } | null;
    upcoming: Array<{ kind: string; dateKey: string; daysAway: number; label: string }>;
    note: string;
  };
}

interface BrainLite {
  asOfKey: string;
  trancheRs: number | null;
  trancheBand: string;
  lines: Array<{ kind: "STOCK" | "FUND"; symbol: string; name: string; sleeve: string; weightPct: number; amountRs: number | null }>;
  swingBoard: Array<{ ticker?: string; setup?: string; quality?: string }>;
  refused: Array<{ symbol: string; why: string }>;
  blendedCagrPct: number | null;
  gaps: string[];
}

function fmtCr(v: number | null | undefined): string {
  return fmtCrRaw(v == null || !Number.isFinite(v) ? v : v / 1e7);
}

function CorpusAreaChart({ history, targetCorpus }: { history: GoalHistoryLite[]; targetCorpus: number }) {
  const pts = history.filter((h) => h.corpus != null && h.corpus > 0).slice().reverse();
  if (pts.length < 2) {
    return (
      <div className="flex h-42 items-center justify-center rounded-md border border-dashed border-term-border bg-term-inset/20 px-4 text-center">
        <p className="text-13 leading-relaxed text-term-faint">
          The value curve starts with the second daily snapshot — today&apos;s number is written, the trend follows from tomorrow.
        </p>
      </div>
    );
  }
  const W = 560;
  const H = 168;
  const PAD = 8;
  const maxV = Math.max(...pts.map((p) => p.corpus as number));
  const x = (i: number) => PAD + (i / (pts.length - 1)) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (Math.log10(v) / Math.log10(maxV)) * (H - 2 * PAD);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.corpus as number).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - PAD} L${x(0).toFixed(1)},${H - PAD} Z`;
  const last = pts[pts.length - 1]!;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-42 w-full" role="img" aria-label={`Program corpus over the last ${pts.length} daily snapshots, log scale`}>
        <path d={area} fill="var(--chart-1)" opacity="0.12" />
        <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" />
        <circle cx={x(pts.length - 1)} cy={y(last.corpus as number)} r="3.5" fill="var(--chart-1)" />
      </svg>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-12 text-term-faint">
        <span>{pts[0]!.asOfKey} → {last.asOfKey} · log scale</span>
        <span>now {fmtCr(last.corpus)} · target {fmtCr(targetCorpus)}</span>
      </div>
    </div>
  );
}

function AllocDonut({ stocks, cash }: { stocks: number | null; cash: number }) {
  const s = stocks ?? 0;
  const total = s + cash;
  if (total <= 0) {
    return (
      <div className="flex h-37.5 items-center justify-center rounded-md border border-dashed border-term-border bg-term-inset/20 px-4 text-center">
        <p className="text-13 leading-relaxed text-term-faint">No valued holdings yet — add holdings (with quantity) and the split appears here.</p>
      </div>
    );
  }
  const R = 56;
  const C = 2 * Math.PI * R;
  const stockFrac = s / total;
  return (
    <div className="flex items-center justify-center gap-5">
      <svg viewBox="0 0 150 150" className="h-37.5 w-37.5" role="img" aria-label={`Allocation: stocks ${(stockFrac * 100).toFixed(1)}%, cash ${(100 - stockFrac * 100).toFixed(1)}%`}>
        <circle cx="75" cy="75" r={R} fill="none" stroke="var(--term-inset)" strokeWidth="16" />
        <circle
          cx="75" cy="75" r={R} fill="none" stroke="var(--chart-1)" strokeWidth="16"
          strokeDasharray={`${(stockFrac * C).toFixed(1)} ${C}`}
          transform="rotate(-90 75 75)" strokeLinecap="butt"
        />
        <text x="75" y="72" textAnchor="middle" className="fill-term-fg font-mono text-15 font-bold">{(stockFrac * 100).toFixed(0)}%</text>
        <text x="75" y="88" textAnchor="middle" className="fill-term-faint font-sans text-10">stocks</text>
      </svg>
      <ul className="space-y-2 text-13">
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-sm" style={{ background: "var(--chart-1)" }} aria-hidden />
          <span className="text-term-muted">Stocks</span>
          <span className="ml-auto font-mono font-semibold text-term-fg">{fmtCr(s)}</span>
        </li>
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-sm" style={{ background: "var(--term-inset)" }} aria-hidden />
          <span className="text-term-muted">Cash sleeve</span>
          <span className="ml-auto font-mono font-semibold text-term-fg">{fmtCr(cash)}</span>
        </li>
      </ul>
    </div>
  );
}

function sectorBarTone(i: number): string {
  return ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"][Math.min(i, 4)] ?? "var(--chart-5)";
}

const SIGNAL_ORDER = ["EXIT REVIEW", "REVIEW SOON", "HOLD", "HOLD & ACCUMULATE"] as const;

export function OverviewView({
  onGo,
  onOpenTicker,
}: {
  onGo: (v: View) => void;
  onOpenTicker: (ticker: string) => void;
}) {
  const [overview, setOverview] = React.useState<OverviewAlloc | null>(null);
  const [overviewErr, setOverviewErr] = React.useState(false);
  const [goal, setGoal] = React.useState<GoalStateLite | null>(null);
  const [history, setHistory] = React.useState<GoalHistoryLite[]>([]);
  const [signals, setSignals] = React.useState<ExitSignalRowLite[] | null>(null);
  const [signalsErr, setSignalsErr] = React.useState(false);
  const [regime, setRegime] = React.useState<RegimeLite | null>(null);
  const [brain, setBrain] = React.useState<BrainLite | null>(null);

  const [risk, setRisk] = React.useState<RiskPortfolioLite | null>(null);
  const [ledgerPerf, setLedgerPerf] = React.useState<LedgerPerfLite | null>(null);

  React.useEffect(() => {
    let alive = true;
    const safe = <T,>(setter: React.Dispatch<React.SetStateAction<T>>) => (value: T) => {
      if (alive) setter(value);
    };
    fetch("/api/overview", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("overview"))))
      .then((d: OverviewAlloc) => safe(setOverview)(d))
      .catch(() => safe(setOverviewErr)(true));
    fetch("/api/goal", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { goal?: GoalStateLite; history?: GoalHistoryLite[] }) => {
        if (!alive) return;
        if (d.goal) setGoal(d.goal);
        setHistory(d.history ?? []);
      })
      .catch(() => {});
    fetch("/api/exit-signals", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { items?: ExitSignalRowLite[] }) => {
        safe(setSignals)(d.items ?? []);
        safe(setSignalsErr)(false);
      })
      .catch(() => {
        safe(setSignals)(null);
        safe(setSignalsErr)(true);
      });
    fetch("/api/regime-snapshot", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: RegimeLite) => safe(setRegime)(d))
      .catch(() => {});
    fetch("/api/brain", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: BrainLite) => safe(setBrain)(d))
      .catch(() => {});

    fetch("/api/risk/portfolio", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("risk"))))
      .then((d: RiskPortfolioLite) => safe(setRisk)(d))
      .catch(() => safe(setRisk)(null));
    fetch("/api/signals/ledger?limit=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("ledger"))))
      .then((d: { stats?: LedgerPerfLite }) => safe(setLedgerPerf)(d.stats ?? null))
      .catch(() => safe(setLedgerPerf)(null));
    return () => {
      alive = false;
    };
  }, []);

  const v = goal?.valuation ?? overview?.allocation ?? null;
  const corpus = v == null ? null : ("corpus" in v ? v.corpus : v.stocksValueRs) ?? null;
  const invested = v == null ? null : ("invested" in v ? v.invested : v.investedRs) ?? null;
  const dividends = goal?.valuation?.dividends ?? null;
  const cash = v?.cashNow ?? 0;
  const unrealized = corpus != null && invested != null ? corpus - invested : null;
  const totalPnl = unrealized != null ? unrealized + (dividends ?? 0) : null;
  const pnlPct = totalPnl != null && invested != null && invested > 0 ? (totalPnl / invested) * 100 : null;

  const holdingSignals = React.useMemo(
    () => (signals ?? []).filter((s) => s.kind === "HOLDING"),
    [signals],
  );
  const sigCounts = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const s of holdingSignals) m.set(s.signal, (m.get(s.signal) ?? 0) + 1);
    return m;
  }, [holdingSignals]);
  const urgent = holdingSignals
    .filter((s) => s.signal === "EXIT REVIEW" || s.signal === "REVIEW SOON")
    .sort((a, b) => (a.signal === "EXIT REVIEW" ? -1 : 1) - (b.signal === "EXIT REVIEW" ? -1 : 1))
    .slice(0, 3);

  const target = goal?.profile.targetCorpus ?? null;
  const progressPct = goal && target && goal.valuation.corpusWithCash ? Math.min(100, (goal.valuation.corpusWithCash / target) * 100) : null;

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<LayoutDashboard className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        title="Overview"
        plain="Your whole investment program on one screen — the money, the performance, the market, what needs attention, and where the goal stands."
        help="Every number on this screen is measured from your portfolios and the stored research — corpus is holdings × live price, P&L splits into unrealized (price moves) and dividends received, XIRR is your money-weighted return vs the NIFTY 50 TRI benchmark. The attention strip surfaces exit-review readings; the moves digest is the Brain's monthly deployment card. Nothing here is advice — every card links to the screen where the number lives."
        onMethodology={() => onGo("screener")}
      />

      <FreshnessStrip />

      {goal == null && overview == null ? (
        <TileSkeleton gridClass="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" tiles={6} tileClass="h-19" />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Portfolio value" value={fmtINR(corpus)} sub={`${v?.valuedHoldings ?? 0} valued holdings${v?.unvaluedHoldings ? ` · ${v.unvaluedHoldings} unvalued` : ""}`} tone={TEAL_STAT} />
          <Stat label="Invested capital" value={fmtINR(invested)} sub="quantity × purchase price" />
          <Stat label="Available cash" value={fmtINR(cash)} sub="the cash sleeve (goal profile)" tone={AMBER_STAT} />
          <Stat
            label="Total P&L"
            value={<PnlValue v={totalPnl} pct={pnlPct} />}
            sub="unrealized + dividends"
          />
          <Stat
            label="Unrealized P&L"
            value={<PnlValue v={unrealized} />}
            sub={corpus != null && invested != null && invested > 0 ? `corpus − cost · ${fmtPct(((corpus - invested) / invested) * 100, 1, true)}` : "price moves"}
          />
          <Stat
            label="Dividends received"
            value={<PnlValue v={dividends} />}
            sub="realized income (approx.)"
            tone={EMERALD_STAT}
          />
          {risk?.realizedThisFY && risk.realizedThisFY.salesCount > 0 && (
            <Stat
              label={`Realized ${risk.realizedThisFY.fyLabel}`}
              value={
                (risk.realizedThisFY.realizedTotalRupees >= 0 ? "+₹" : "−₹") + Math.abs(Math.round(risk.realizedThisFY.realizedTotalRupees)).toLocaleString("en-IN")
              }
              sub={`${risk.realizedThisFY.salesCount} sale(s) · FIFO ledger`}
              tone={risk.realizedThisFY.realizedTotalRupees >= 0 ? EMERALD_STAT : ROSE_STAT}
            />
          )}
          {overview?.funds != null && (overview.funds.openPositions ?? 0) > 0 && (
            <Stat
              label="Mutual funds"
              value={overview.funds.valueRs != null ? fmtINR(overview.funds.valueRs) : "unvalued"}
              sub={overview.funds.navAsOfKey ? `${overview.funds.openPositions} scheme(s) · NAV ${overview.funds.navAsOfKey}` : `${overview.funds.openPositions} scheme(s)`}
              tone={TEAL_STAT}
            />
          )}
        </div>
      )}

      <SectionCard title="What needs your attention" subtitle="The exit-signal engine's live read of every holding — most urgent first">
        {signals == null ? (
          <p className={cn("text-13", signalsErr ? "text-rose-600 dark:text-rose-400" : "text-term-faint")}>
            {signalsErr ? "Signals unavailable right now — the engine could not be reached. Review decisions remain yours." : "Reading every holding — prediction, technicals, valuation, alerts…"}
          </p>
        ) : holdingSignals.length === 0 ? (
          <p className="text-13 leading-relaxed text-term-faint">
            No holdings yet — add holdings with a written thesis and every one gets a live HOLD / REVIEW / EXIT-REVIEW reading.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {SIGNAL_ORDER.map((s) =>
                sigCounts.get(s) ? (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onGo("portfolio")}
                    className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", signalBadgeTone(s))}
                    title={`Open the Portfolio view — ${sigCounts.get(s)} holding(s) read ${s}`}
                  >
                    {s} · {sigCounts.get(s)}
                  </button>
                ) : null,
              )}
              <span className="ml-auto text-12 text-term-faint">{holdingSignals.length} holdings read · engine #55</span>
            </div>
            {urgent.length > 0 && (
              <ul className="divide-y divide-term-border/60 rounded-md border border-term-border">
                {urgent.map((u) => (
                  <li key={`${u.kind}-${u.ticker}`}>
                    <button
                      type="button"
                      onClick={() => onOpenTicker(u.ticker)}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      <AlertTriangle className={cn("h-4 w-4 shrink-0", u.signal === "EXIT REVIEW" ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400")} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-13 font-medium text-term-fg">
                          <span className="font-mono font-semibold">{u.ticker}</span> · {u.name}
                        </span>
                        <span className="block truncate text-12 text-term-faint">{u.reasons[0] ?? u.conviction}</span>
                      </span>
                      <span className={cn("shrink-0 rounded-md border px-2 py-1 font-mono text-12 font-semibold", signalBadgeTone(u.signal))}>{u.signal}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Portfolio value — the journey so far" subtitle="Daily program snapshots (holdings + cash), log scale">
          {goal == null ? (
            <div className="h-42 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
          ) : (
            <CorpusAreaChart history={history} targetCorpus={goal.profile.targetCorpus} />
          )}
          {goal != null && history.length > 1 && (
            <div className="mt-2 grid grid-cols-3 gap-3">
              <Stat label="XIRR (overall)" value={fmtPct(goal.xirrOverallPct, 1, true)} sub="money-weighted, all cashflows" tone={TEAL_STAT} />
              <Stat label="NIFTY 50 TRI" value={fmtPct(goal.triCagrOverallPct, 1)} sub="same-window benchmark" />
              <Stat
                label="Excess (α)"
                value={fmtPct(goal.xirrExcessOverallPct, 1, true)}
                sub={goal.xirrExcessOverallPct == null ? "needs TRI data" : goal.xirrExcessOverallPct >= 0 ? "beating the market" : "behind the market"}
                tone={goal.xirrExcessOverallPct == null ? undefined : goal.xirrExcessOverallPct >= 0 ? EMERALD_STAT : ROSE_STAT}
              />
            </div>
          )}
        </SectionCard>

        <SectionCard title="The goal — progress and odds" subtitle={goal ? `${goal.profile.label} · ${goal.phaseLabel}` : "…"} num={null}>
          {goal == null ? (
            <div className="h-42 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
          ) : (
            <div className="flex h-full flex-col gap-3">
              <div>
                <div className="flex items-baseline justify-between gap-2 text-13">
                  <span className="text-term-muted">Progress to {fmtCr(goal.profile.targetCorpus)}</span>
                  <span className="font-mono font-semibold text-term-fg">{progressPct != null ? `${progressPct.toFixed(2)}%` : "—"}</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-term-inset" role="progressbar" aria-valuenow={progressPct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label="Progress to the target corpus">
                  <div
                    className="h-full rounded-full bg-teal-600/80 dark:bg-teal-400/80"
                    style={{ width: `${Math.max(progressPct ?? 0, 0.5)}%` }}
                  />
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  {fmtINR(goal.valuation.corpusWithCash)} of {fmtCr(goal.profile.targetCorpus)} · {goal.yearsElapsed.toFixed(1)}y elapsed · {goal.yearsRemaining.toFixed(1)}y remain · SIP now {fmtINR(goal.sipNow)}/mo
                </p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="P(goal)" value={goal.pGoalPrimaryPct != null ? `${goal.pGoalPrimaryPct.toFixed(0)}%` : "—"} sub={goal.pGoalPrimaryBasis === "REGIME_WALK" ? "the honest odds — sequence-risk walk" : "the honest odds — static formula"} tone={goal.pGoalPrimaryPct != null && goal.pGoalPrimaryPct >= 50 ? EMERALD_STAT : AMBER_STAT} />
                <Stat label="Pace needed NOW" value={fmtPct(goal.requiredCagrNowPct, 1)} sub="CAGR incl. SIP" tone={TEAL_STAT} />
                <Stat label="Path percentile" value={goal.pathPercentile != null ? `p${goal.pathPercentile.toFixed(0)}` : "—"} sub="vs the glide path" />
              </div>
              <button
                type="button"
                onClick={() => onGo("sankalp")}
                className="mt-auto inline-flex h-9 items-center justify-center gap-2 self-start rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              >
                <Flag className="h-4 w-4" aria-hidden /> Open the full Sankalp command deck
              </button>
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Allocation" subtitle="Where the money sits right now">
          {overview == null ? (
            overviewErr ? (
              <p className="text-13 text-rose-600 dark:text-rose-400">Allocation unavailable right now — the overview engine could not be reached. Values refresh on the next load.</p>
            ) : (
              <div className="h-37.5 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
            )
          ) : (
            <div className="space-y-3">
              <AllocDonut stocks={overview.allocation.stocksValueRs} cash={overview.allocation.cashNow} />
              {overview.allocation.topHoldings.length > 0 && (
                <div>
                  <p className="mb-2 text-11 font-medium uppercase tracking-wider text-term-faint">Top holdings</p>
                  <ul className="divide-y divide-term-border/60 rounded-md border border-term-border">
                    {overview.allocation.topHoldings.map((h) => (
                      <li key={h.ticker}>
                        <button
                          type="button"
                          onClick={() => onOpenTicker(h.ticker)}
                          className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-13 font-medium text-term-fg">
                              <span className="font-mono font-semibold">{h.ticker}</span> <span className="text-term-faint">· {h.sector}</span>
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-13 tabular-nums text-term-muted">{fmtCr(h.valueRs)} · {h.weightPct.toFixed(1)}%</span>
                          <span className="w-17.5 shrink-0 text-right font-mono text-13 tabular-nums">
                            {h.changePct != null && Number.isFinite(h.changePct) ? (
                              <span className={cn(h.changePct > 0 ? "text-emerald-700 dark:text-emerald-300" : h.changePct < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-muted")}>
                                {fmtPct(h.changePct, 1, true)}
                              </span>
                            ) : (
                              <span className="text-term-faint">—</span>
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-12 leading-snug text-term-faint">
                {overview.funds?.openPositions
                  ? `Stocks vs the cash sleeve — mutual-fund units (${overview.funds.openPositions} scheme(s)) are valued separately from the terminal's tracked NAVs and shown in the strip above. `
                  : "Mutual-fund units can now be tracked (Mutual Funds view → My fund units) — until recorded, the split is stocks vs the cash sleeve. "}
                Valued at each company&apos;s live price; {overview.allocation.unvaluedHoldings > 0 ? `${overview.allocation.unvaluedHoldings} holding(s) lack quantity or price and are counted, not guessed.` : "all holdings valued."}
              </p>
            </div>
          )}
        </SectionCard>

        <SectionCard title="Sector exposure" subtitle="₹ value by sector — concentration risk at a glance">
          {overview == null ? (
            <div className="h-37.5 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
          ) : overview.allocation.sectors.length === 0 ? (
            <p className="text-13 leading-relaxed text-term-faint">No valued holdings yet — sectors appear once holdings carry quantity and a live price.</p>
          ) : (
            <ul className="space-y-3">
              {(overview.allocation.holdingsTotal >= 3 ? overview.allocation.sectors.slice(0, 8) : overview.allocation.sectors).map((s, i) => (
                <li key={s.sector}>
                  <div className="flex items-baseline justify-between gap-2 text-13">
                    <span className="min-w-0 truncate text-term-muted">
                      {s.sector} <span className="text-term-faint">· {s.holdings}</span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-term-fg">
                      {fmtCr(s.valueRs)} · <span className={cn(s.weightPct > 40 ? "font-semibold text-amber-700 dark:text-amber-300" : "text-term-muted")}>{s.weightPct.toFixed(1)}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-term-inset">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(s.weightPct, 1)}%`, background: sectorBarTone(i) }} />
                  </div>
                </li>
              ))}
              {overview.allocation.sectors.length > 8 && (
                <li className="text-12 text-term-faint">+ {overview.allocation.sectors.length - 8} more sectors</li>
              )}
              {overview.allocation.sectors[0] && overview.allocation.sectors[0].weightPct > 40 && (
                <li className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-13 leading-snug text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
                  Top sector is {overview.allocation.sectors[0].weightPct.toFixed(0)}% of the portfolio — above the constitution&apos;s 40% concentration guardrail.
                </li>
              )}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Strategy performance — graded against reality" subtitle={ledgerPerf ? `${ledgerPerf.totals.records} recorded read(s) · ${ledgerPerf.totals.gradedOutcomes} graded window(s)` : "the permanent signal ledger"}>
          {ledgerPerf == null ? (
            <p className="text-13 leading-relaxed text-rose-600 dark:text-rose-400">
              The signal ledger could not be read — this card stays absent rather than guessed. The full ledger lives in Signals → Ledger.
            </p>
          ) : ledgerPerf.totals.records === 0 ? (
            <p className="text-13 leading-relaxed text-term-faint">
              No signals recorded yet — the ledger fills as the engines run (exit reads with the 21:00 IST pass, swing setups when
              the Brain card computes). Win rates appear only after outcomes mature 3/6/12 months.
            </p>
          ) : (
            <ul className="space-y-2">
              {ledgerPerf.performance.map((p) => {
                const insideBand = p.winRatePct != null && p.coinNoisePct != null && Math.abs(p.winRatePct - 50) <= p.coinNoisePct;
                return (
                  <li key={p.strategy} className="flex items-baseline justify-between gap-2 text-13">
                    <span className="min-w-0 truncate font-mono text-term-muted" title={`${p.strategy} — ${p.basisWindow} basis`}>{p.strategy}</span>
                    <span className="shrink-0 text-right">
                      <span className="font-mono font-semibold text-term-fg">{p.winRatePct == null ? "—" : `${p.winRatePct.toFixed(0)}%`}</span>
                      <span className="ml-2 font-mono text-12 text-term-faint">
                        n={p.n}
                        {p.coinNoisePct != null ? ` ±${p.coinNoisePct.toFixed(0)}pp` : ""}
                      </span>
                      {p.winRatePct != null && (
                        <span className={cn("ml-2 text-11", insideBand ? "text-amber-700 dark:text-amber-300" : p.winRatePct > 50 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")} title={insideBand ? "Inside the coin-flip band — statistically indistinguishable from a coin" : "Outside the coin-flip band"}>
                          {insideBand ? "≈coin" : p.winRatePct > 50 ? "edge" : "below"}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
              <li className="pt-1 text-12 leading-snug text-term-faint">
                First graded window per read (3/6/12m as they mature) · a win-rate inside its ± coin band is a coin flip —
                the honesty line. <button type="button" onClick={() => onGo("signals")} className="text-teal-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">Full ledger →</button>
              </li>
            </ul>
          )}
        </SectionCard>

        <SectionCard title="Portfolio risk — measured" subtitle="the book-level read (HHI · ρ · VaR · drawdown)">
          {risk == null ? (
            <p className="text-13 leading-relaxed text-rose-600 dark:text-rose-400">
              The risk read is unavailable or the book has no valued holdings — every number here reads absent rather than guessed.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                <p className="text-11 font-medium uppercase tracking-wider text-term-faint">Effective names</p>
                <p className="font-mono text-14 font-semibold text-term-fg">{risk.concentration?.effectiveNames ?? "—"}</p>
                <p className="text-11 text-term-faint">HHI {risk.concentration?.hhi != null ? risk.concentration.hhi.toFixed(3) : "—"}</p>
              </div>
              <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                <p className="text-11 font-medium uppercase tracking-wider text-term-faint">Avg pairwise ρ</p>
                <p className="font-mono text-14 font-semibold text-term-fg">{risk.correlation?.avgRho != null ? risk.correlation.avgRho.toFixed(2) : "—"}</p>
                <p className="text-11 text-term-faint">200d log returns</p>
              </div>
              <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                <p className="text-11 font-medium uppercase tracking-wider text-term-faint">1-day VaR 95</p>
                <p className="font-mono text-14 font-semibold text-rose-700 dark:text-rose-300">{risk.varCvar?.var95Pct != null ? `${risk.varCvar.var95Pct.toFixed(1)}%` : "—"}</p>
                <p className="text-11 text-term-faint">CVaR {risk.varCvar?.cvar95Pct != null ? `${risk.varCvar.cvar95Pct.toFixed(1)}%` : "—"} · n {risk.varCvar?.observations ?? 0}</p>
              </div>
              <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                <p className="text-11 font-medium uppercase tracking-wider text-term-faint">Drawdown</p>
                <p className="font-mono text-14 font-semibold text-term-fg">{risk.drawdown?.currentDdPct != null ? `${risk.drawdown.currentDdPct.toFixed(1)}%` : "—"}</p>
                <p className="text-11 text-term-faint">worst {risk.drawdown?.worstDdPct != null ? `${risk.drawdown.worstDdPct.toFixed(1)}%` : "—"} from peak</p>
              </div>
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Market now" subtitle="The regime read — one glance before deploying">
          {regime == null ? (
            <div className="h-27.5 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={cn("min-w-0 max-w-full whitespace-normal text-left border px-2 py-1 font-mono text-13 font-semibold", regime.regime ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" : "border-term-border bg-term-inset text-term-muted")}>
                  <Radio className="h-4 w-4" aria-hidden />
                  {regime.regime?.verdict ?? "regime pending"}
                </Badge>
                {regime.vix.zone && (
                  <Badge className="border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-muted" title={regime.vix.note}>
                    VIX {regime.vix.latestPct != null ? regime.vix.latestPct.toFixed(1) : "—"} · {regime.vix.zone.toLowerCase()}
                  </Badge>
                )}
                {regime.breadth && (
                  <Badge className="border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-muted" title="Market breadth — % of the universe above its 50-day / 200-day average">
                    breadth {regime.breadth.zone.toLowerCase()} · {regime.breadth.pctAbove50Dma != null ? `${regime.breadth.pctAbove50Dma.toFixed(0)}% >50DMA` : "—"}
                  </Badge>
                )}
                {regime.regime && (
                  <Badge className="min-w-0 max-w-full whitespace-normal text-left border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-muted" title="Foreign + domestic institutional flows and the 10-year G-sec yield read">
                    FII {regime.regime.fiiVerdict.toLowerCase()} · DII {regime.regime.diiVerdict.toLowerCase()} · G-sec {regime.regime.gsecVerdict.toLowerCase()}
                  </Badge>
                )}
                {regime.macroEvent?.next && (
                  <Badge
                    className="border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-12 text-amber-700 dark:text-amber-300"
                    title={regime.macroEvent.note ?? "the static macro event calendar — conventions, never confirmed dates"}
                  >
                    <CalendarClock className="h-4 w-4" aria-hidden />
                    next macro: {regime.macroEvent.next.kind} {regime.macroEvent.next.daysAway === 0 ? "today" : `in ${regime.macroEvent.next.daysAway}d`}
                  </Badge>
                )}
              </div>
              {regime.regime?.why && <p className="text-13 leading-relaxed text-term-muted">{regime.regime.why}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-12 text-term-faint">
                  Deployment: {regime.deploy.usable ? `${regime.deploy.bias.toLowerCase()} · ${regime.deploy.trancheCount} tranche(s)` : regime.deploy.policyNote.slice(0, 80)}
                </p>
                <button
                  type="button"
                  onClick={() => onGo("sankalp")}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-13 font-semibold text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                >
                  <Activity className="h-4 w-4" aria-hidden /> Full regime in Sankalp
                </button>
              </div>
            </div>
          )}
        </SectionCard>

        <SectionCard title="This month's moves — the digest" subtitle="The Brain's deployment card, summarised">
          {brain == null ? (
            <div className="h-27.5 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="This month's tranche" value={brain.trancheRs != null ? fmtINR(brain.trancheRs) : "—"} sub={brain.trancheBand} tone={TEAL_STAT} />
                <Stat label="Stocks to buy" value={String(brain.lines.filter((l) => l.kind === "STOCK" && l.sleeve !== "SWING").length)} sub="constitution-weighted" />
                <Stat label="Funds to buy" value={String(brain.lines.filter((l) => l.kind === "FUND").length)} sub="the fund sleeve" />
                <Stat label="Swing reads" value={String(brain.swingBoard.length)} sub="levels, not orders" tone={AMBER_STAT} />
              </div>
              {brain.gaps.length > 0 ? (
                <p className="text-12 leading-relaxed text-term-faint">{brain.gaps[0]}{brain.gaps.length > 1 ? ` (+${brain.gaps.length - 1} more gap${brain.gaps.length > 2 ? "s" : ""})` : ""}</p>
              ) : (
                <p className="text-12 leading-relaxed text-term-faint">
                  {brain.blendedCagrPct != null ? `Blended expected pace ${fmtPct(brain.blendedCagrPct, 1)} · ` : ""}
                  {brain.refused.length > 0 ? `${brain.refused.length} candidate(s) refused this month — the engine names why in Sankalp.` : "Every line carries its why — open Sankalp for the full card."}
                </p>
              )}
              <button
                type="button"
                onClick={() => onGo("sankalp")}
                className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              >
                <Target className="h-4 w-4" aria-hidden /> See the full card — which stocks, which funds
              </button>
            </div>
          )}
        </SectionCard>
      </div>

      <SectionCard title="Upcoming — the next 14 days" subtitle="Earnings dates and corporate-action dates from the stored trackers">
        {overview == null ? (
          <div className="h-16 animate-pulse rounded-md border border-term-border bg-term-inset/40" aria-hidden />
        ) : overview.events.length === 0 ? (
          <p className="text-13 leading-relaxed text-term-faint">
            No dated events stored in the next 14 days — earnings dates and corporate actions land here as the trackers fetch them.
          </p>
        ) : (
          <ul className="divide-y divide-term-border/60 rounded-md border border-term-border">
            {overview.events.map((e, i) => (
              <li key={`${e.kind}-${e.ticker || e.name}-${i}`}>
                <button
                  type="button"
                  onClick={() => e.ticker && onOpenTicker(e.ticker)}
                  disabled={!e.ticker}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <CalendarClock className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                  <span className="w-22 shrink-0 font-mono text-13 tabular-nums text-term-muted">{e.dateKey.slice(5)}</span>
                  <span className="min-w-0 flex-1 truncate text-13 text-term-fg">
                    {e.ticker ? <span className="font-mono font-semibold">{e.ticker} · </span> : ""}{e.name}
                  </span>
                  <span className={cn("hidden shrink-0 rounded-md border px-2 py-1 font-mono text-12 font-semibold sm:inline-block", e.kind === "EARNINGS" ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300")}>
                    {e.kind === "EARNINGS" ? "RESULTS" : "ACTION"}
                  </span>
                  <span className="hidden max-w-55 shrink-0 truncate text-12 text-term-faint md:inline-block">{e.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {overview != null && overview.announcementsToday > 0 && (
          <p className="mt-2 text-12 text-term-faint">
            <Bell className="mr-1 inline h-4 w-4" aria-hidden />
            {overview.announcementsToday} announcement(s) from today&apos;s research pass —{" "}
            <button type="button" onClick={() => onGo("events")} className="rounded-sm font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
              open Events
            </button>
          </p>
        )}
      </SectionCard>

      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-12 leading-relaxed text-term-faint">
        <LineChart className="inline h-4 w-4" aria-hidden />
        <span>as of {goal?.asOfKey ?? overview?.asOfKey ?? "…"}</span>
        <span>· corpus = holdings × live price (goal-service discipline, never guessed)</span>
        <span>· XIRR vs NIFTY 50 TRI same-window</span>
        <span>· signals = engine #55 (HOLD / REVIEW / EXIT REVIEW — readings, never orders)</span>
        <button type="button" onClick={() => onGo("portfolio")} className="rounded-sm font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
          Portfolio →
        </button>
        <button type="button" onClick={() => onGo("live")} className="rounded-sm font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
          Live Market →
        </button>
      </p>
    </div>
  );
}
