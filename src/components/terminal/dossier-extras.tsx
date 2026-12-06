"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtPct, fmtNum } from "@/lib/format";
import type { PeadResult } from "@/lib/engine/types";
import type { AnalystRevisionResult } from "@/lib/engine/analyst-revision";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, TrendingUp, TrendingDown, Minus, Sprout, AlertTriangle, Gauge } from "lucide-react";

interface ScoreHistory {
  ticker: string;
  snapshots: { dateKey: string; iiScore: number | null }[];
  trend: { direction: "UP" | "DOWN" | "FLAT" | "UNKNOWN" | string; deltaIi: number | null; why: string };
  sparkline: { dateKey: string; value: number }[];
}

export function ScoreSparkline({ ticker }: { ticker: string }) {
  const [hist, setHist] = React.useState<ScoreHistory | null>(null);
  React.useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/score-history?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((d: ScoreHistory) => {
        if (!ac.signal.aborted) setHist(d);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [ticker]);

  const pts = hist?.sparkline ?? [];

  if (!hist || pts.length < 2) return null;
  const dir = hist.trend.direction;
  const w = 64;
  const h = 20;
  const min = Math.min(...pts.map((p) => p.value));
  const max = Math.max(...pts.map((p) => p.value));
  const span = max - min || 1;
  const path = pts
    .map((p, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - 2 - ((p.value - min) / span) * (h - 4);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const tone = dir === "UP" ? "text-emerald-600 dark:text-emerald-400" : dir === "DOWN" ? "text-rose-600 dark:text-rose-400" : "text-term-faint";
  const Icon = dir === "UP" ? TrendingUp : dir === "DOWN" ? TrendingDown : Minus;
  const delta = hist.trend.deltaIi;

  return (
    <div
      className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-inset/60 px-2 py-1"
      title={`II score trend — ${hist.trend.why}`}
    >
      <Icon className={cn("h-3 w-3", tone)} aria-hidden />
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" aria-hidden focusable="false">
        <path d={path} fill="none" strokeWidth="1.5" className={dir === "DOWN" ? "stroke-chart-4/70" : "stroke-chart-1/70"} />
      </svg>
      <span className={cn("font-mono text-12 font-semibold tabular-nums", tone)}>
        {delta != null ? `${delta >= 0 ? "+" : ""}${delta}` : dir.toLowerCase()}
      </span>
      <span className="font-mono text-12 text-term-faint">{pts.length}d</span>
    </div>
  );
}

interface GrowwProfile {
  ticker: string;
  growwId: string | null;
  about: string | null;
  sector: string | null;
  analystRatings: { buy: number | null; hold: number | null; sell: number | null; targetPrice: number | null } | null;
  peers: string[] | null;
  marketCapCr: number | null;
  pe: number | null;
  source: string;
  fetchedAt: string;
  degraded: string | null;
}

export function GrowwStrip({ ticker }: { ticker: string }) {
  const [g, setG] = React.useState<GrowwProfile | null>(null);
  React.useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/groww?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((d: GrowwProfile) => {
        if (!ac.signal.aborted) setG(d);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [ticker]);

  if (!g || (g.pe == null && !g.sector && !(g.peers ?? []).length && g.growwId == null)) return null;
  const ar = g.analystRatings;
  const hasRatings = ar && (ar.buy != null || ar.hold != null || ar.sell != null);
  return (
    <div
      className="inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-term-border bg-term-surface px-3 py-1"
      title={`Groww profile — fetched ${new Date(g.fetchedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST${g.degraded ? ` · degraded: ${g.degraded}` : ""}`}
    >
      <span className="inline-flex items-center gap-1 font-mono text-12 font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300">
        <Sprout className="h-3 w-3" aria-hidden /> Groww
      </span>
      {g.pe != null && (
        <span className="font-mono text-12 text-term-muted">
          P/E <span className="font-semibold text-term-fg">{fmtNum(g.pe, 2)}</span>
        </span>
      )}
      {g.sector && (
        <span className="truncate font-mono text-12 text-term-faint" title={g.sector}>
          {g.sector}
        </span>
      )}
      {(g.peers ?? []).length > 0 && (
        <span className="font-mono text-12 text-term-faint" title={(g.peers ?? []).join(" · ")}>
          {(g.peers ?? []).length} peers
        </span>
      )}
      {hasRatings && (
        <span className="inline-flex items-center gap-1 font-mono text-12">
          <span className="text-term-faint">analysts</span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">{ar?.buy ?? 0}B</span>
          <span className="font-semibold text-amber-700 dark:text-amber-300">{ar?.hold ?? 0}H</span>
          <span className="font-semibold text-rose-700 dark:text-rose-300">{ar?.sell ?? 0}S</span>
          {ar?.targetPrice != null && <span className="text-term-faint">· target ₹{ar.targetPrice}</span>}
        </span>
      )}
    </div>
  );
}

export function PeadStrip({ pead }: { pead: PeadResult }) {
  const [open, setOpen] = React.useState(false);

  const q = pead.quarterly ?? null;
  const qWindows = q?.windows ?? [];
  if (!pead || ((pead.windows ?? []).length === 0 && qWindows.length === 0)) return null;
  const hit = pead.hitRatePct;
  const avg = pead.avgDriftPct;
  const uni = pead.universeMedianDriftPct;
  const qHit = q?.hitRatePct ?? null;
  const qAvg = q?.avgDriftPct ?? null;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="rounded-lg border border-term-border bg-term-surface">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-lg"
            aria-expanded={open}
            title={`${pead.label} — post-result drift study over ${pead.windows.length} annual window(s)${qWindows.length ? ` + ${qWindows.length} quarterly window(s)` : ""}`}
          >
            <span className="font-mono text-xs text-teal-600/90 dark:text-teal-400/90">PEAD</span>
            <span className="min-w-0 flex-1 truncate text-12 text-term-subtle">
              post-result drift:
              {hit != null && (
                <span className={cn("ml-2 font-mono font-semibold", hit >= 60 ? "text-emerald-700 dark:text-emerald-300" : hit >= 45 ? "text-teal-700 dark:text-teal-300" : "text-term-muted")}>
                  {hit.toFixed(1)}% hit
                </span>
              )}
              {avg != null && (
                <span className={cn("ml-2 font-mono font-semibold", avg >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                  avg {fmtPct(avg)}
                </span>
              )}
              {uni != null && <span className="ml-2 font-mono text-term-faint">vs univ {fmtPct(uni)}</span>}
              {qWindows.length > 0 && (
                <span className="ml-2 font-mono text-teal-600/80 dark:text-teal-400/80" title={`Quarterly windows (quarter-end closes): ${q?.windowsWithDrift ?? 0} drift window(s)`}>
                  ·{qWindows.length}Q{qHit != null ? ` ${qHit.toFixed(0)}%` : ""}
                </span>
              )}
              <span className="ml-2 text-12 text-term-faint">
                {qWindows.length > 0 ? "(quarterly + FY-end approximation)" : "(FY-end approximation)"}
              </span>
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", open && "rotate-180")} aria-hidden />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t border-term-border px-3 py-3">
            <p className="mb-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 font-mono text-12 leading-snug text-amber-800 dark:text-amber-200">
              {pead.label}
            </p>
            {(pead.windows ?? []).length > 0 ? (
              <div className="overflow-x-auto scrollbar">
                <table className="w-full min-w-105 text-left text-xs">
                  <caption className="sr-only">Post-annual-result 12M drift windows (FY-end close approximation)</caption>
                  <thead>
                    <tr className="border-b border-term-border text-12 uppercase tracking-wider text-term-faint">
                      <th className="py-1 pr-3 font-medium">Result FY</th>
                      <th className="py-1 pr-3 text-right font-medium">Close at result ₹</th>
                      <th className="py-1 pr-3 text-right font-medium">Next FY close ₹</th>
                      <th className="py-1 pr-3 text-right font-medium">12M drift</th>
                      <th className="py-1 text-right font-medium">vs universe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pead.windows.map((w) => (
                      <tr key={w.fy} className="border-b border-term-border/40 font-mono text-12">
                        <td className="py-1 pr-3 text-term-fg">{w.fy}</td>
                        <td className="py-1 pr-3 text-right tabular-nums text-term-subtle">{w.closeAtResult != null ? w.closeAtResult.toFixed(1) : "—"}</td>
                        <td className="py-1 pr-3 text-right tabular-nums text-term-subtle">{w.closeNext != null ? w.closeNext.toFixed(1) : "—"}</td>
                        <td
                          className={cn(
                            "py-1 pr-3 text-right font-semibold tabular-nums",
                            w.driftPct == null ? "text-term-faint" : w.driftPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300",
                          )}
                        >
                          {fmtPct(w.driftPct)}
                        </td>
                        <td
                          className={cn(
                            "py-1 text-right tabular-nums",
                            w.vsUniversePct == null ? "text-term-faint" : w.vsUniversePct >= 0 ? "text-emerald-700/80 dark:text-emerald-300/80" : "text-rose-700/80 dark:text-rose-300/80",
                          )}
                        >
                          {fmtPct(w.vsUniversePct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mb-2 text-12 leading-relaxed text-term-faint">
                No annual windows — the FY-end approximation needs historical P/E or P/B marks this company does not
                have yet{qWindows.length > 0 ? "; the quarterly study below stands on its own." : "."}
              </p>
            )}
            <p className="mt-2 text-12 leading-relaxed text-term-faint">{pead.why}</p>

            {q && qWindows.length > 0 ? (
              <div className="mt-3 rounded-md border border-teal-500/30 bg-teal-500/5 px-3 py-2">
                <p className="mb-2 font-mono text-12 leading-snug text-teal-800 dark:text-teal-200">{q.label}</p>
                <div className="overflow-x-auto scrollbar">
                  <table className="w-full min-w-155 text-left text-xs">
                    <caption className="sr-only">Quarterly windows — drift measured from quarter-end closes, with PAT YoY and SUE-lite surprise</caption>
                    <thead>
                      <tr className="border-b border-term-border text-12 uppercase tracking-wider text-term-faint">
                        <th className="py-1 pr-3 font-medium">Quarter</th>
                        <th className="py-1 pr-3 text-right font-medium">Q-end close ₹</th>
                        <th className="py-1 pr-3 text-right font-medium">Next Q-end ₹</th>
                        <th className="py-1 pr-3 text-right font-medium">Drift</th>
                        <th className="py-1 pr-3 text-right font-medium">PAT YoY</th>
                        <th className="py-1 text-right font-medium">SUE-lite</th>
                      </tr>
                    </thead>
                    <tbody>
                      {qWindows.map((w) => (
                        <tr key={w.periodEndKey} className="border-b border-term-border/40 font-mono text-12">
                          <td className="py-1 pr-3 text-term-fg">
                            {w.periodLabel || w.periodEndKey}
                            <span className="ml-2 text-12 text-term-faint">FY{w.fy} Q{w.quarter}</span>
                          </td>
                          <td className="py-1 pr-3 text-right tabular-nums text-term-subtle">{w.closeAtResult != null ? w.closeAtResult.toFixed(1) : "—"}</td>
                          <td className="py-1 pr-3 text-right tabular-nums text-term-subtle">{w.closeNext != null ? w.closeNext.toFixed(1) : "—"}</td>
                          <td
                            className={cn(
                              "py-1 pr-3 text-right font-semibold tabular-nums",
                              w.driftPct == null ? "text-term-faint" : w.driftPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300",
                            )}
                          >
                            {fmtPct(w.driftPct)}
                          </td>
                          <td className={cn("py-1 pr-3 text-right tabular-nums", w.patYoyPct == null ? "text-term-faint" : w.patYoyPct >= 0 ? "text-term-subtle" : "text-rose-700/80 dark:text-rose-300/80")}>
                            {fmtPct(w.patYoyPct)}
                          </td>
                          <td className={cn("py-1 text-right tabular-nums", w.sueLite == null ? "text-term-faint" : w.sueLite >= 0 ? "text-emerald-700/80 dark:text-emerald-300/80" : "text-rose-700/80 dark:text-rose-300/80")}>
                            {w.sueLite != null ? w.sueLite.toFixed(2) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  {q.why}
                  {qHit != null && qAvg != null
                    ? ` Quarterly hit rate ${qHit.toFixed(1)}%, average drift ${qAvg.toFixed(2)}%.`
                    : ""}
                </p>
              </div>
            ) : (
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                No quarterly results stored for this company yet — run a live import (FETCH ALL DATA / REBUILD) to
                capture the screener QUARTERS table; until then only the annual approximation above is available.
              </p>
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

interface StockContextResponse {
  ticker: string;
  computedAt: string;
  revision: AnalystRevisionResult | null;
  surveillance: {
    framework: string;
    stage: string | null;
    direction: string | null;
    effectiveDate: string | null;
    updatedAt: string;
  }[];

  surveillanceHistory: {
    framework: string;
    stage: string;
    firstSeenKey: string;
    lastSeenKey: string;
    timesSeen: number;
  }[];
  regimeTiltPct: number | null;
  note: string;
}

function revisionBadge(v: string | null | undefined): { label: string; cls: string } {
  const s = v ?? "";
  if (s.includes("STRONG UPGRADE")) return { label: "STRONG UPGRADE", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (s.includes("UPGRADE")) return { label: "Upgrade", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (s.includes("STRONG DOWNGRADE")) return { label: "Strong downgrade", cls: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" };
  if (s.includes("DOWNGRADE")) return { label: "Downgrade", cls: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" };
  if (s === "NO DATA" || !s) return { label: "No data", cls: "border-term-border bg-term-inset text-term-subtle" };
  return { label: "Neutral", cls: "border-term-border bg-term-inset text-term-muted" };
}

const signedIntTone = (v: number | null) =>
  v == null
    ? "text-term-faint"
    : v > 0
      ? "text-emerald-700 dark:text-emerald-300"
      : v < 0
        ? "text-rose-700 dark:text-rose-300"
        : "text-term-muted";

export function StockContextStrip({ ticker }: { ticker: string }) {
  const [ctx, setCtx] = React.useState<StockContextResponse | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    setCtx(null);
    fetch(`/api/stock-context?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: StockContextResponse) => {
        if (!ac.signal.aborted) setCtx(d);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [ticker]);

  if (!ctx) return null;

  const rev = ctx.revision;
  const flags = Array.isArray(ctx.surveillance) ? ctx.surveillance : [];
  const tilt = ctx.regimeTiltPct;
  const badge = revisionBadge(rev?.revisionVerdict);
  const net = rev?.revisionNet30d ?? rev?.revisionNet7d ?? null;
  const netBasis = rev?.revisionNet30d != null ? "30d" : rev?.revisionNet7d != null ? "7d" : null;

  return (
    <div
      className="rounded-lg border border-term-border bg-term-surface"
      aria-label="Stock context — analyst revisions, exchange surveillance and market regime"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2">
        <span className="shrink-0 font-mono text-12 font-semibold uppercase tracking-wider text-term-faint" title={rev?.why ?? "Analyst revision momentum — upgrades start with estimate revisions"}>
          Analyst revisions
        </span>
        {rev ? (
          <>
            <span
              className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold whitespace-nowrap", badge.cls)}
              title={rev.revisionVerdict}
              aria-label={`Analyst revision verdict: ${rev.revisionVerdict}`}
            >
              {badge.label}
            </span>
            {rev.revisionScore != null && (
              <span className="font-mono text-12 text-term-muted">
                score <span className="font-semibold text-term-fg">{Math.round(rev.revisionScore)}/100</span>
              </span>
            )}
            {net != null && netBasis && (
              <span className="font-mono text-12 text-term-muted">
                net {netBasis} <span className={cn("font-semibold tabular-nums", signedIntTone(net))}>{net > 0 ? `+${net}` : net < 0 ? `−${Math.abs(net)}` : "0"}</span>
              </span>
            )}
            {rev.targetMeanPrice != null && (
              <span className="font-mono text-12 text-term-muted">
                target <span className="font-semibold text-term-fg">₹{fmtNum(rev.targetMeanPrice, 1)}</span>
                {rev.targetUpsidePct != null && (
                  <span className={cn("ml-1 font-semibold tabular-nums", rev.targetUpsidePct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                    {fmtPct(rev.targetUpsidePct, 1, true)}
                  </span>
                )}
              </span>
            )}
            {(rev.recommendationKey || rev.numAnalysts != null) && (
              <span className="font-mono text-12 text-term-muted">
                {rev.recommendationKey ?? "—"}
                {rev.numAnalysts != null ? ` · ${rev.numAnalysts} analyst${rev.numAnalysts === 1 ? "" : "s"}` : ""}
              </span>
            )}
            <span className="font-mono text-12 text-term-faint">
              {rev.snapshotCount} snapshot{rev.snapshotCount === 1 ? "" : "s"} · {rev.windowDays ?? 0}-day window
            </span>
          </>
        ) : (
          <span className="text-12 leading-snug text-term-faint">
            No analyst-estimate history yet — the sweep builds one snapshot per day from its first run (FETCH ALL DATA or the engine-refresh pass).
          </span>
        )}
      </div>

      <div className="border-t border-term-border/60 px-3 py-2">
        {flags.length > 0 ? (
          <div className="flex w-full items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-2" role="alert">
            <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <span className="min-w-0 flex-1 font-mono text-12 leading-snug text-amber-800 dark:text-amber-200">
              <span className="font-semibold uppercase tracking-wider">Under exchange surveillance — ASM/GSM.</span>{" "}
              {flags
                .map((f) =>
                  `${f.framework}${f.stage ? ` ${f.stage}` : ""}${f.direction ? ` (${f.direction.toLowerCase()})` : ""}${f.effectiveDate ? ` from ${f.effectiveDate}` : ""}`.trim(),
                )
                .join(" · ")}
              . Surveillance stages carry 100% margin / trade-to-trade / price bands — margin and position restrictions mechanically damp returns; check position limits before acting.
            </span>
          </div>
        ) : (
          <p className="font-mono text-12 text-term-faint">
            <span className="text-term-faint">Surveillance:</span> not under exchange surveillance (ASM/GSM lists are swept per pass).
          </p>
        )}
        {(() => {

          const hist = ctx.surveillanceHistory ?? [];
          if (!hist.length) return null;
          return (
            <p className="mt-1 font-mono text-12 leading-snug text-term-faint" title="6-month surveillance archive — every flag this stock was observed under, kept even after the flag leaves the current list">
              <span className="text-term-faint">6-month archive:</span>{" "}
              {hist
                .slice(0, 4)
                .map((h) => `${h.framework} ${h.stage} (seen ${h.firstSeenKey} → ${h.lastSeenKey}, ${h.timesSeen}×)`)
                .join(" · ")}
              {hist.length > 4 ? ` · +${hist.length - 4} more` : ""}
            </p>
          );
        })()}
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-term-border/60 px-3 py-2">
        <Gauge className="h-3 w-3 shrink-0 text-term-faint" aria-hidden />
        <span className="shrink-0 text-12 font-medium text-term-faint" title="Market regime — the market-wide tilt the forward prediction applies">
          Market regime
        </span>
        {tilt != null ? (
          <>
            <span
              className={cn("font-mono text-12 font-semibold tabular-nums", signedIntTone(tilt))}
              aria-label={`Market regime tilt ${fmtPct(tilt, 2, true)}`}
            >
              {fmtPct(tilt, 2, true)}
            </span>
            <span className="text-12 text-term-faint">the market-wide tilt the prediction applies (FII/DII flows + 10Y G-sec, bounded ±3%)</span>
          </>
        ) : (
          <span className="text-12 text-term-faint">no market-flow history stored yet — no regime tilt applied.</span>
        )}
      </div>
    </div>
  );
}
