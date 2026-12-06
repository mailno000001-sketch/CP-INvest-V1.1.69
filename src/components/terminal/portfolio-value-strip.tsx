"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr as fmtCrRaw, fmtPct, fmtINR } from "@/lib/format";
import { Stat, TileSkeleton, PnlValue } from "./ui-bits";

import { DrawdownChart } from "./charts";
import {
  TrendingDown,
} from "lucide-react";

function fmtCr(v: number | null | undefined): string {
  return fmtCrRaw(v == null || !Number.isFinite(v) ? v : v / 1e7);
}

function drawdownSeries(pts: Array<{ asOfKey: string; corpus: number }>): number[] {
  let peak = -Infinity;
  const out: number[] = [];
  for (const p of pts) {
    if (p.corpus != null && p.corpus > 0) peak = Math.max(peak, p.corpus);
    out.push(peak > 0 && p.corpus != null ? (p.corpus / peak - 1) * 100 : 0);
  }
  return out;
}

function DrawdownPanel({ history }: { history: Array<{ asOfKey: string; corpus: number | null }> }) {
  const pts = history.filter((h): h is { asOfKey: string; corpus: number } => h.corpus != null && h.corpus > 0).slice().reverse();
  const emptyNote = "The drawdown curve needs ≥3 daily snapshots — it draws itself as the daily ledger fills.";
  if (pts.length < 3) {
    return (
      <div className="flex h-33 items-center justify-center rounded-md border border-dashed border-term-border bg-term-inset/20 px-4 text-center">
        <p className="text-12 leading-relaxed text-term-faint">{emptyNote}</p>
      </div>
    );
  }

  const dd = drawdownSeries(pts);
  let maxDd = 0;
  for (const v of dd) if (v < maxDd) maxDd = v;
  return (
    <div>
      <DrawdownChart
        data={pts.map((p, i) => ({ key: p.asOfKey, dd: dd[i] }))}
        xKey="key"
        ddKey="dd"
        height={132}
        emptyNote={emptyNote}
      />
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-12 text-term-faint">
        <span>{pts[0]!.asOfKey} → {pts[pts.length - 1]!.asOfKey} · from running peak</span>
        <span>worst {maxDd.toFixed(1)}% · now {dd[dd.length - 1]!.toFixed(1)}%</span>
      </div>
    </div>
  );
}

interface OverviewAllocLite {
  allocation: {
    stocksValueRs: number | null;
    investedRs: number | null;
    cashNow: number;
    valuedHoldings: number;
    unvaluedHoldings: number;
    sectors: Array<{ sector: string; valueRs: number; weightPct: number; holdings: number }>;
  };

  funds?: {
    valueRs: number | null;
    investedRs: number | null;
    openPositions: number;
    unvaluedPositions: number;
    navAsOfKey: string | null;
    note: string;
  } | null;
}

interface GoalLite {
  valuation: { dividends: number | null };
  xirrOverallPct: number | null;
  xirrNetOfCostPct: number | null;
  triCagrOverallPct: number | null;
  xirrExcessOverallPct: number | null;
}

interface RiskLite {
  concentration: { hhi: number | null; effectiveNames: number | null; largest: Array<{ ticker: string; weightPct: number }> } | null;
  correlation: { avgRho: number | null } | null;
  varCvar: { var95Pct: number | null; cvar95Pct: number | null; observations: number } | null;
  realizedThisFY: { fyLabel: string; realizedTotalRupees: number; realizedLtcgRupees: number; salesCount: number } | null;
  drawdown: { currentDdPct: number | null; worstDdPct: number | null } | null;
}

export function PortfolioValueStrip() {
  const [overview, setOverview] = React.useState<OverviewAllocLite | null>(null);
  const [goal, setGoal] = React.useState<GoalLite | null>(null);
  const [history, setHistory] = React.useState<Array<{ asOfKey: string; corpus: number | null }>>([]);
  const [risk, setRisk] = React.useState<RiskLite | null>(null);

  React.useEffect(() => {
    fetch("/api/overview", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("overview"))))
      .then((d: OverviewAllocLite) => setOverview(d))
      .catch(() => setOverview(null));
    fetch("/api/goal", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { goal?: GoalLite; history?: Array<{ asOfKey: string; corpus: number | null }> }) => {
        if (d.goal) setGoal(d.goal);
        setHistory(d.history ?? []);
      })
      .catch(() => {});

    fetch("/api/risk/portfolio", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("risk"))))
      .then((d: RiskLite) => setRisk(d))
      .catch(() => setRisk(null));
  }, []);

  const a = overview?.allocation ?? null;
  const corpus = a?.stocksValueRs ?? null;
  const invested = a?.investedRs ?? null;
  const funds = overview?.funds ?? null;
  const fundsValue = funds != null && (funds.openPositions ?? 0) > 0 ? funds.valueRs : null;
  const dividends = goal?.valuation?.dividends ?? null;
  const unrealized = corpus != null && invested != null ? corpus - invested : null;
  const totalPnl = unrealized != null ? unrealized + (dividends ?? 0) : null;
  const pnlPct = totalPnl != null && invested != null && invested > 0 ? (totalPnl / invested) * 100 : null;
  const realizedFY = risk?.realizedThisFY ?? null;
  const hasHoldings = (a?.valuedHoldings ?? 0) > 0;
  const showFundsTile = (funds?.openPositions ?? 0) > 0;

  if (overview == null && goal == null) {
    return <TileSkeleton gridClass="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" tiles={6} tileClass="h-19" />;
  }

  if (!hasHoldings && (a?.cashNow ?? 0) === 0) {
    return null;
  }

  const sectors = a?.sectors ?? [];

  return (
    <section className="space-y-3" aria-label="Portfolio value and allocation">
      <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", showFundsTile || realizedFY ? "lg:grid-cols-4 xl:grid-cols-8" : "lg:grid-cols-6")}>
        <Stat label="Portfolio value" value={<span className="text-15">{fmtINR(corpus)}</span>} sub={a ? `${a.valuedHoldings} valued${a.unvaluedHoldings ? ` · ${a.unvaluedHoldings} unvalued` : ""}` : undefined} tone="text-teal-700 dark:text-teal-300" />
        <Stat label="Invested" value={<span className="text-15">{fmtINR(invested)}</span>} sub="quantity × cost" />
        <Stat label="Cash sleeve" value={<span className="text-15">{fmtINR(a?.cashNow ?? 0)}</span>} sub="outside the portfolio" tone="text-amber-700 dark:text-amber-300" />
        {showFundsTile && (
          <Stat
            label="Mutual funds"
            value={<span className="text-15">{fundsValue != null ? fmtINR(fundsValue) : "unvalued"}</span>}
            sub={funds?.navAsOfKey ? `${funds.openPositions} scheme(s) · NAV ${funds.navAsOfKey}` : `${funds?.openPositions ?? 0} scheme(s)`}
            tone="text-teal-700 dark:text-teal-300"
          />
        )}
        {realizedFY && realizedFY.salesCount > 0 && (
          <Stat
            label={`Realized ${realizedFY.fyLabel}`}
            value={
              <span className={cn("text-15 font-semibold", realizedFY.realizedTotalRupees >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                {(realizedFY.realizedTotalRupees >= 0 ? "+₹" : "−₹") + Math.abs(Math.round(realizedFY.realizedTotalRupees)).toLocaleString("en-IN")}
              </span>
            }
            sub={`${realizedFY.salesCount} sale(s) · FIFO ledger`}
          />
        )}
        <Stat label="Total P&L" value={<span className="text-15"><PnlValue v={totalPnl} pct={pnlPct} /></span>} sub="unrealized + dividends" />
        <Stat label="Unrealized" value={<span className="text-15"><PnlValue v={unrealized} /></span>} sub="price moves only" />
        <Stat
          label="XIRR vs NIFTY 50 TRI"
          value={
            <span className="text-15">
              {goal ? (
                <span className="inline-flex items-baseline gap-2">
                  <span>{fmtPct(goal.xirrOverallPct, 1, true)}</span>
                  <span className={cn("text-13 font-semibold", goal.xirrExcessOverallPct == null ? "text-term-faint" : goal.xirrExcessOverallPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                    {goal.xirrExcessOverallPct == null ? "vs TRI —" : `${goal.xirrExcessOverallPct >= 0 ? "+" : "−"}${Math.abs(goal.xirrExcessOverallPct).toFixed(1)}pp vs TRI`}
                  </span>
                </span>
              ) : (
                "—"
              )}
            </span>
          }
          sub={goal?.xirrNetOfCostPct != null ? `net of costs ${goal.xirrNetOfCostPct.toFixed(1)}% (D14 legs priced)` : "money-weighted, same-window"}
          tone={goal?.xirrExcessOverallPct != null && goal.xirrExcessOverallPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : undefined}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-term-border bg-term-surface p-3">
          <h3 className="text-13 font-semibold text-term-fg">Allocation</h3>
          <p className="mb-2 text-12 text-term-faint">stocks vs the cash sleeve</p>
          {corpus == null && (a?.cashNow ?? 0) === 0 ? (
            <p className="text-12 text-term-faint">No valued holdings yet.</p>
          ) : (
            <div className="flex items-center gap-4">
              <svg viewBox="0 0 120 120" className="h-30 w-30 shrink-0" role="img" aria-label="Allocation donut">
                {(() => {
                  const s = corpus ?? 0;
                  const c = a?.cashNow ?? 0;
                  const total = s + c;
                  const R = 44;
                  const C = 2 * Math.PI * R;
                  const frac = total > 0 ? s / total : 0;
                  return (
                    <>
                      <circle cx="60" cy="60" r={R} fill="none" stroke="var(--term-inset)" strokeWidth="13" />
                      <circle cx="60" cy="60" r={R} fill="none" stroke="var(--chart-1)" strokeWidth="13" strokeDasharray={`${(frac * C).toFixed(1)} ${C}`} transform="rotate(-90 60 60)" />
                      <text x="60" y="58" textAnchor="middle" className="fill-term-fg font-mono text-13 font-bold">{(frac * 100).toFixed(0)}%</text>
                      <text x="60" y="71" textAnchor="middle" className="fill-term-faint font-sans text-10">stocks</text>
                    </>
                  );
                })()}
              </svg>
              <ul className="min-w-0 space-y-2 text-13">
                <li className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-sm" style={{ background: "var(--chart-1)" }} aria-hidden />
                  <span className="text-term-muted">Stocks</span>
                  <span className="ml-auto font-mono font-semibold text-term-fg">{fmtCr(corpus)}</span>
                </li>
                {showFundsTile && (
                  <li className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-sm" style={{ background: "var(--chart-2)" }} aria-hidden />
                    <span className="text-term-muted">Mutual funds</span>
                    <span className="ml-auto font-mono font-semibold text-term-fg">{fundsValue != null ? fmtCr(fundsValue) : "—"}</span>
                  </li>
                )}
                <li className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-sm" style={{ background: "var(--term-inset)" }} aria-hidden />
                  <span className="text-term-muted">Cash</span>
                  <span className="ml-auto font-mono font-semibold text-term-fg">{fmtCr(a?.cashNow ?? 0)}</span>
                </li>
                {showFundsTile && funds && (
                  <li className="pt-1 text-11 leading-snug text-term-faint">{funds.note}</li>
                )}
              </ul>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-term-border bg-term-surface p-3">
          <h3 className="text-13 font-semibold text-term-fg">Sector exposure</h3>
          <p className="mb-2 text-12 text-term-faint">₹ by sector — the 40% guardrail at a glance</p>
          {sectors.length === 0 ? (
            <p className="text-12 text-term-faint">No valued holdings yet.</p>
          ) : (
            <ul className="max-h-33 space-y-2 overflow-y-auto scrollbar pr-1">
              {sectors.slice(0, 6).map((s, i) => (
                <li key={s.sector}>
                  <div className="flex items-baseline justify-between gap-2 text-12">
                    <span className="min-w-0 truncate text-term-muted">{s.sector}</span>
                    <span className="shrink-0 font-mono tabular-nums text-term-fg">
                      {fmtCr(s.valueRs)} · <span className={cn(s.weightPct > 40 ? "font-semibold text-amber-700 dark:text-amber-300" : "text-term-muted")}>{s.weightPct.toFixed(0)}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-term-inset">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(s.weightPct, 1)}%`, background: ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"][Math.min(i, 4)] }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-term-border bg-term-surface p-3">
          <h3 className="flex items-center gap-2 text-13 font-semibold text-term-fg">
            <TrendingDown className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden /> Drawdown
          </h3>
          <p className="mb-2 text-12 text-term-faint">the portfolio from its running peak (daily ledger)</p>
          <DrawdownPanel history={history} />
        </div>
      </div>

      <div className="rounded-lg border border-term-border bg-term-surface p-3">
        <h3 className="text-13 font-semibold text-term-fg">Risk (measured)</h3>
        <p className="mb-2 text-12 text-term-faint">concentration · correlation · VaR/CVaR · realized this FY — from the portfolio risk read</p>
        {risk == null ? (
          <p className="text-12 text-term-faint">The risk read is unavailable or the book has no valued holdings — every number here reads absent rather than guessed.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-2">
              <p className="text-11 uppercase tracking-wider text-term-faint">Effective names</p>
              <p className="font-mono text-14 font-semibold text-term-fg">{risk.concentration?.effectiveNames ?? "—"}</p>
              <p className="text-11 text-term-faint">HHI {risk.concentration?.hhi != null ? risk.concentration.hhi.toFixed(3) : "—"}</p>
            </div>
            <div className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-2">
              <p className="text-11 uppercase tracking-wider text-term-faint">Avg pairwise ρ</p>
              <p className="font-mono text-14 font-semibold text-term-fg">{risk.correlation?.avgRho != null ? risk.correlation.avgRho.toFixed(2) : "—"}</p>
              <p className="text-11 text-term-faint">200d log returns</p>
            </div>
            <div className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-2">
              <p className="text-11 uppercase tracking-wider text-term-faint">1-day VaR 95</p>
              <p className="font-mono text-14 font-semibold text-rose-700 dark:text-rose-300">{risk.varCvar?.var95Pct != null ? `${risk.varCvar.var95Pct.toFixed(1)}%` : "—"}</p>
              <p className="text-11 text-term-faint">CVaR {risk.varCvar?.cvar95Pct != null ? `${risk.varCvar.cvar95Pct.toFixed(1)}%` : "—"} · n {risk.varCvar?.observations ?? 0}</p>
            </div>
            <div className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-2">
              <p className="text-11 uppercase tracking-wider text-term-faint">Realized {risk.realizedThisFY?.fyLabel ?? "this FY"}</p>
              <p className={cn("font-mono text-14 font-semibold", (risk.realizedThisFY?.realizedTotalRupees ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                {risk.realizedThisFY ? `${(v0 => v0 >= 0 ? "+" : "−")(risk.realizedThisFY.realizedTotalRupees)}₹${Math.abs(Math.round(risk.realizedThisFY.realizedTotalRupees)).toLocaleString("en-IN")}` : "—"}
              </p>
              <p className="text-11 text-term-faint">{risk.realizedThisFY ? `${risk.realizedThisFY.salesCount} sale(s) · LTCG ₹${Math.round(risk.realizedThisFY.realizedLtcgRupees).toLocaleString("en-IN")}` : "no sales recorded"}</p>
            </div>
          </div>
        )}
      </div>
</section>
  );
}
