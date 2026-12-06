"use client";

import * as React from "react";
import type { StockDetail } from "@/lib/engine/types";
import { SectionCard, Badge, WhyExpander, MetricTile, TileSkeleton } from "./ui-bits";
import { fmtPct, fmtNum, fmtPrice, saurabhMukherjeaTone, scoreBg, classificationTone } from "@/lib/format";
import { type RiskAnalytics } from "@/lib/engine/risk-analytics";
import { TECHNICAL_ENGINE_DISCLAIMER, type TechnicalReadout } from "@/lib/engine/technical-analysis";
import { cn } from "@/lib/utils";
import { Gauge, ShieldAlert, TrendingUp, TrendingDown, Minus, Activity, Crosshair, BarChart3 } from "lucide-react";
import { CC_STATUS_LABEL, STAGE_LABEL, CORE_OPEN_IDS, rsiTone, fmtEstimateRs, recommendationLabel } from "./stock-detail-view-helpers";
import { type EstimateHistoryPayload } from "./stock-detail-view-types";

export function DossierSection({
  jump,
  expandAll,
  collapseAll,
  ...rest
}: {
  jump: { id: string; token: number } | null;
  expandAll: number;
  collapseAll: number;
} & Omit<React.ComponentProps<typeof SectionCard>, "openSignal" | "closeSignal">) {
  const id = rest.id;
  return (
    <SectionCard
      collapsible
      defaultOpen={id ? CORE_OPEN_IDS.has(id) : false}
      openSignal={Math.max(jump != null && jump.id === id ? jump.token : 0, expandAll)}
      closeSignal={collapseAll}
      {...rest}
    />
  );
}

export function TechnicalRiskPanel({ ticker }: { ticker: string }) {
  const [analytics, setAnalytics] = React.useState<RiskAnalytics | null>(null);
  const [technicals, setTechnicals] = React.useState<TechnicalReadout | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setAnalytics(null);
    setTechnicals(null);
    fetch(`/api/risk?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<{ analytics: RiskAnalytics; technicals?: TechnicalReadout }>;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setAnalytics(d.analytics);
        setTechnicals(d.technicals ?? null);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
        setError((e as Error)?.message || "request failed");
        setLoading(false);
      });
    return () => ac.abort();
  }, [ticker]);

  const a = analytics;
  const t = technicals;

  const trendTone =
    t?.trend === "UP"
      ? "text-emerald-700 dark:text-emerald-300"
      : t?.trend === "DOWN"
        ? "text-rose-700 dark:text-rose-300"
        : undefined;

  return (
    <SectionCard
      num={null}
      id="technical-analysis"
      title="Technical Analysis & Risk"
      subtitle="Entry-timing conditions — trend · momentum · extension · support/resistance — plus risk statistics, over real stored daily closes"
    >
      <p className="mb-2 text-12 leading-relaxed text-term-faint">{TECHNICAL_ENGINE_DISCLAIMER}</p>
      {loading && <TileSkeleton gridClass="grid grid-cols-2 md:grid-cols-4" tiles={8} tileClass="h-18.5" />}
      {!loading && error !== null && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          Technical analysis unavailable — {error}. Nothing is guessed; the section will populate once stored closes exist (the price-history backfill in Settings can fetch them now).
        </p>
      )}
      {!loading && error === null && a !== null && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-teal-500/30 bg-teal-500/10 px-3 py-2">
            <span className="inline-flex items-center gap-2 font-mono text-12 font-semibold text-teal-800 dark:text-teal-300">
              <Gauge className="h-4 w-4" aria-hidden />
              {t?.points ?? a.points} stored closes{t?.firstDateKey || a.firstDateKey ? ` · ${t?.firstDateKey ?? a.firstDateKey} → ${t?.lastDateKey ?? a.lastDateKey}` : ""}
            </span>
            {a.absReturnPct != null && (
              <span
                className={cn(
                  "font-mono text-12 font-semibold tabular-nums",
                  a.absReturnPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300",
                )}
                title="(last stored close / first stored close − 1) — over the stored window, not the full listing history"
              >
                {fmtPct(a.absReturnPct, 1, true)} over the window
              </span>
            )}
            {a.cagrPct != null && (
              <span className="font-mono text-12 font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                CAGR {fmtPct(a.cagrPct, 1, true)}
              </span>
            )}
          </div>

          {t && t.usable && t.summary.length > 0 && (
            <div className="mt-3 rounded-md border border-term-border bg-term-inset/60 px-3 py-3">
              <div className="mb-1 flex items-center gap-2 text-12 font-semibold text-term-faint">
                <Activity className="h-4 w-4" aria-hidden /> What the chart is saying now
              </div>
              <ul className="space-y-1">
                {t.summary.map((s, i) => (
                  <li key={i} className="text-13 leading-relaxed text-term-fg/90">
                    · {s}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                Conditions, not instructions — the terminal never says buy or sell; it shows where price, momentum and risk stand so you can time your own entry.
              </p>
            </div>
          )}

          <div className="mt-3 mb-2 flex items-center gap-2 text-12 font-semibold text-term-faint">
            <TrendingUp className="h-4 w-4" aria-hidden /> Trend &amp; momentum
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricTile
              label="Trend structure"
              value={t?.trend ?? "—"}
              tone={trendTone}
              sub={t?.trendBasis ?? (t && !t.usable ? `needs ≥ 20 stored closes (${t.points} so far)` : undefined) ?? (a.sma50Last == null ? "needs ≥ 50 closes" : undefined)}
            >
              {t?.crossEvent != null && t.crossDaysAgo != null && (
                <div className={cn("mt-1 font-mono text-12 leading-tight", t.crossEvent === "GOLDEN CROSS" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")} title={t.crossEvent === "GOLDEN CROSS" ? "Golden cross — the 50-day average crossed above the 200-day" : "Death cross — the 50-day average crossed below the 200-day"}>
                  {t.crossEvent} · {t.crossDaysAgo}d ago
                </div>
              )}
              {t?.sma50Last != null && t.sma200Last != null && (
                <div className="mt-1 font-mono text-12 leading-tight text-term-faint">
                  50d {fmtPrice(t.sma50Last)} vs 200d {fmtPrice(t.sma200Last)} ({fmtPct(t.sma50Vs200Pct, 1, true)})
                </div>
              )}
            </MetricTile>
            <MetricTile
              label="RSI-14"
              value={t?.rsi14 != null ? fmtNum(t.rsi14, 1) : fmtNum(a.rsi14, 1)}
              tone={rsiTone(t?.rsi14 ?? a.rsi14 ?? null)}
              sub={(t?.rsiZone ?? null) === "OVERBOUGHT" ? "overbought zone (> 70)" : (t?.rsiZone ?? null) === "OVERSOLD" ? "oversold zone (< 30)" : (t?.rsiZone ?? null) === "NEUTRAL" ? "neutral (30–70)" : "needs ≥ 15 closes"}
            />
            <MetricTile
              label="MACD (12,26,9)"
              value={t?.macd ? fmtNum(t.macd.histogram, 2) : "—"}
              tone={t?.macd ? (t.macd.histogram > 0 ? "text-emerald-700 dark:text-emerald-300" : t.macd.histogram < 0 ? "text-rose-700 dark:text-rose-300" : undefined) : undefined}
              sub={t?.macdState ?? "needs ≥ 35 closes"}
            />
            <MetricTile
              label="Stochastic %K-14"
              value={t?.stochasticK14 != null ? fmtNum(t.stochasticK14, 0) : "—"}
              sub={t?.stochasticK14 != null ? (t.stochasticK14 > 80 ? "near the 14-day top (> 80)" : t.stochasticK14 < 20 ? "near the 14-day bottom (< 20)" : "close-based %K (mid-range)") : "needs ≥ 14 closes"}
            />
            <MetricTile label="ROC-12 (momentum)" value={fmtPct(t?.roc12Pct ?? null, 1, true)} sub={t?.roc12Pct != null ? "12-close rate of change" : "needs ≥ 13 closes"} />
            <MetricTile label="7-day change" value={fmtPct(t?.chg7dPct ?? null, 1, true)} sub={t?.chg7dPct != null ? "last 7 stored closes" : "needs > 7 closes"} />
            <MetricTile label="30-day change" value={fmtPct(t?.chg30dPct ?? null, 1, true)} sub={t?.chg30dPct != null ? "last 30 stored closes" : "needs > 30 closes"} />
            <MetricTile label="Typical daily move (ATR-14)" value={fmtPct(t?.atr14Pct ?? null, 1)} sub={t?.atr14Pct != null ? "close-to-close range as % of price" : "needs ≥ 15 closes"} />
          </div>

          <div className="mt-4 mb-2 flex items-center gap-2 text-12 font-semibold text-term-faint">
            <Crosshair className="h-4 w-4" aria-hidden /> Positioning &amp; levels
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricTile
              label="Price vs 50-day avg"
              value={fmtPct(t?.priceVsSma50Pct ?? null, 1, true)}
              tone={t?.priceVsSma50Pct != null && t.priceVsSma50Pct > 15 ? "text-amber-700 dark:text-amber-300" : undefined}
              sub={t?.priceVsSma50Pct != null ? (t.priceVsSma50Pct > 15 ? "extended above the average" : t.priceVsSma50Pct < -15 ? "deep below the average" : "near the average") : "needs ≥ 50 closes"}
            >
              {t?.sma20Last != null && (
                <div className="mt-1 font-mono text-12 leading-tight text-term-faint">SMA-20 {fmtPrice(t.sma20Last)}{t.priceVsSma200Pct != null ? ` · vs 200d ${fmtPct(t.priceVsSma200Pct, 1, true)}` : ""}</div>
              )}
            </MetricTile>
            <MetricTile
              label="Bollinger %B (20, 2σ)"
              value={t?.bollingerPercentB != null ? fmtNum(t.bollingerPercentB, 0) : "—"}
              tone={t?.bollingerPercentB != null && (t.bollingerPercentB > 100 || t.bollingerPercentB < 0) ? "text-amber-700 dark:text-amber-300" : undefined}
              sub={t?.bollinger != null ? `lower ${fmtPrice(t.bollinger.lower)} · upper ${fmtPrice(t.bollinger.upper)}` : "needs ≥ 20 closes"}
            />
            <MetricTile
              label="52-week position"
              value={fmtPct(a.rangePositionPct, 0)}
              sub={a.rangePositionPct == null ? "52-week range not collected" : `low ${fmtPrice(a.w52Low)} · high ${fmtPrice(a.w52High)}${t?.from52wHighPct != null ? ` · ${fmtPct(t.from52wHighPct, 0, true)} from high` : ""}`}
            >
              {a.rangePositionPct != null && (
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-term-bg" title="position inside the 52-week range">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-chart-1 to-chart-2"
                    style={{ width: `${Math.max(0, Math.min(100, a.rangePositionPct))}%` }}
                  />
                </div>
              )}
            </MetricTile>
            <MetricTile
              label="Nearest support"
              value={t?.support != null ? fmtPrice(t.support) : "—"}
              sub={t?.supportBasis ?? undefined}
            />
            <MetricTile
              label="Nearest resistance"
              value={t?.resistance != null ? fmtPrice(t.resistance) : "—"}
              sub={t?.resistanceBasis ?? undefined}
            />
            <MetricTile label="EMA-20" value={fmtPrice(a.ema20Last)} sub={a.ema20Last == null ? "needs ≥ 1 close" : "α = 2/21, seeded at first close"} />
            <MetricTile label="SMA-50" value={fmtPrice(a.sma50Last)} sub={a.sma50Last == null ? "needs ≥ 50 closes" : "50-close simple mean"} />
            <MetricTile label="SMA-200" value={fmtPrice(t?.sma200Last ?? null)} sub={t?.sma200Last == null ? "needs ≥ 200 stored closes" : "long-trend reference"} />
          </div>

          <div className="mt-4 mb-2 flex items-center gap-2 text-12 font-semibold text-term-faint">
            <BarChart3 className="h-4 w-4" aria-hidden /> Risk statistics
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricTile label="Annual volatility" value={fmtPct(a.annualVolPct)} sub={a.annualVolPct == null ? "needs ≥ 2 closes" : "stdev of daily log returns × √252"} />
            <MetricTile
              label="Max drawdown"
              value={fmtPct(a.maxDrawdownPct)}
              tone={a.maxDrawdownPct != null && a.maxDrawdownPct <= -20 ? "text-rose-700 dark:text-rose-300" : undefined}
              sub={a.maxDrawdownPct == null ? "needs ≥ 2 closes" : "peak-to-trough over stored closes"}
            />
            <MetricTile label="Sharpe (annualised)" value={fmtNum(a.sharpe, 2)} sub={a.sharpe == null ? "needs ≥ 2 closes" : "daily log returns · risk-free 7% assumed"} />
            <MetricTile label="Sortino (annualised)" value={fmtNum(a.sortino, 2)} sub={a.sortino == null ? "needs downside deviation" : "downside-only volatility"} />
            <MetricTile
              label="Beta vs benchmark"
              value={fmtNum(a.beta, 2)}
              sub={a.beta == null ? "needs ≥ 30 common dates" : a.betaBenchmark ?? undefined}
              tone={a.beta != null && a.beta > 1.25 ? "text-amber-700 dark:text-amber-300" : undefined}
            >
              {a.betaBenchmark != null && a.beta == null && (
                <div className="mt-1 text-12 leading-tight text-term-faint">{a.betaBenchmark} — history accumulating</div>
              )}
            </MetricTile>
            <MetricTile label="Trend r²" value={fmtNum(a.trendR2, 2)} sub={a.trendR2 == null ? "needs ≥ 2 closes" : "fit of the (day, close) trend line"} />
          </div>

          {(a.notes.length > 0 || (t?.notes.length ?? 0) > 0) && (
            <ul className="mt-3 space-y-1 text-12 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
              {a.notes.map((n, i) => (
                <li key={`a${i}`}>· {n}</li>
              ))}
              {t?.notes.map((n, i) => (
                <li key={`t${i}`}>· {n}</li>
              ))}
            </ul>
          )}

          <WhyExpander
            label="How these numbers are computed"
            why="Every figure comes from real stored daily closes — one point per ticker per IST day, written by the live-sync pass, plus genuine exchange history backfilled from Yahoo Finance when the app needed more depth (row-level source stored per point). Technicals: trend is the ordering of price vs the 50-day and 200-day simple averages (a golden cross is the 50-day crossing above the 200-day); RSI is Wilder's 14-period; MACD is the 12/26 exponential difference with a 9-period signal; stochastic %K and support/resistance are close-based (the terminal stores closes, not intraday highs/lows); Bollinger bands are the 20-day mean ± 2σ (population); ATR is the close-to-close true range, Wilder-smoothed. Risk: volatility is the sample stdev of daily log returns × √252; Sharpe/Sortino annualise against a 7%/yr risk-free rate; beta aligns with the tracked NIFTYBEES benchmark on common dates only (≥ 30 needed); drawdown is peak-to-trough. Every indicator states the window it needs; anything that needs more closes than exist is shown as unavailable — nothing is estimated, and volume-based confirmation is honestly not part of the readout."
          />
        </>
      )}
    </SectionCard>
  );
}

export function EstimateHistoryCard({ ticker, companyName }: { ticker: string; companyName?: string }) {
  const [data, setData] = React.useState<EstimateHistoryPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/estimates?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<EstimateHistoryPayload>;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setData(d);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
        setError((e as Error)?.message || "request failed");
        setLoading(false);
      });
    return () => ac.abort();
  }, [ticker]);

  const l = data?.latest ?? null;
  const pts = data?.sparkline ?? [];
  const trend = data?.revisionTrend ?? null;
  const nFirst = data?.nextEps.first ?? null;
  const nLast = data?.nextEps.last ?? null;
  const drift = data?.nextEps.driftPct ?? null;
  const snapCount = data?.history.length ?? 0;

  const w = 64;
  const h = 20;
  let path = "";
  if (pts.length >= 2) {
    const min = Math.min(...pts.map((p) => p.value));
    const max = Math.max(...pts.map((p) => p.value));
    const span = max - min || 1;
    path = pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 2 - ((p.value - min) / span) * (h - 4);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }

  const trendTone =
    trend === "UP"
      ? "text-emerald-700 dark:text-emerald-300"
      : trend === "DOWN"
        ? "text-rose-700 dark:text-rose-300"
        : "text-term-faint";
  const TrendIcon = trend === "UP" ? TrendingUp : trend === "DOWN" ? TrendingDown : Minus;

  return (
    <SectionCard
      title="Analyst Estimates — History & Revisions"
      subtitle={
        companyName
          ? `${companyName} (${ticker}) — the street's consensus, tracked one snapshot per day`
          : `${ticker} — the street's consensus, tracked one snapshot per day`
      }
    >
      {loading ? (
        <TileSkeleton gridClass="grid grid-cols-2 sm:grid-cols-4" tiles={4} tileClass="h-18.5" />
      ) : error !== null ? (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          Estimate history unavailable — {error}. Nothing is guessed; the card populates once snapshots exist (the manual analyst sweep / FETCH ALL DATA captures the first row).
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricTile
              compact
              label="Mean target"
              value={fmtEstimateRs(l?.targetMeanPrice ?? null)}
              sub={
                l?.targetLowPrice != null && l?.targetHighPrice != null
                  ? `${fmtEstimateRs(l.targetLowPrice)} – ${fmtEstimateRs(l.targetHighPrice)}`
                  : "range not stored"
              }
            />
            <MetricTile
              compact
              label="Consensus EPS — cur / next FY"
              value={`${fmtEstimateRs(l?.epsCurrentYear ?? null)} / ${fmtEstimateRs(l?.epsNextYear ?? null)}`}
              sub={l?.growthNextYearPct != null ? `next FY ${fmtPct(l.growthNextYearPct, 1, true)}` : "growth not stored"}
            />
            <MetricTile
              compact
              label="Recommendation"
              value={recommendationLabel(l?.recommendationKey ?? null)}
              sub={
                l?.numAnalysts != null
                  ? `${l.numAnalysts} analysts${l.recommendationMean != null ? ` · mean ${fmtNum(l.recommendationMean, 2)}` : ""}`
                  : "coverage not stored"
              }
            />
            <MetricTile
              compact
              label="30-day revisions"
              value={
                l?.epsUp30d != null || l?.epsDown30d != null ? (
                  <>
                    <span className="text-emerald-700 dark:text-emerald-300">{l?.epsUp30d ?? "—"} ↑</span>
                    <span className="text-term-faint"> / </span>
                    <span className="text-rose-700 dark:text-rose-300">{l?.epsDown30d ?? "—"} ↓</span>
                  </>
                ) : (
                  "—"
                )
              }
              sub={
                l?.epsUp7d != null || l?.epsDown7d != null
                  ? `7d: ${l?.epsUp7d ?? "—"} ↑ / ${l?.epsDown7d ?? "—"} ↓`
                  : "counts not stored"
              }
            />
          </div>

          <div
            className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-term-border bg-term-inset/60 px-3 py-2"
            title={data?.revisionTrendWhy}
          >
            <span className="text-12 font-semibold uppercase tracking-wider text-term-faint">Next-FY EPS trend</span>
            {data && data.nextEps.points >= 2 && nFirst && nLast ? (
              <>
                <TrendIcon className={cn("h-4 w-4", trendTone)} aria-hidden />
                <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" aria-hidden focusable="false">
                  <path d={path} fill="none" strokeWidth="1.5" className={trend === "DOWN" ? "stroke-chart-4/70" : "stroke-chart-1/70"} />
                </svg>
                <span className={cn("font-mono text-13 font-semibold tabular-nums", trendTone)}>
                  {fmtEstimateRs(nFirst.value)} → {fmtEstimateRs(nLast.value)} ({fmtPct(drift, 1, true)})
                </span>
                <span className="text-12 text-term-faint">
                  across {data.nextEps.points} snapshot{data.nextEps.points === 1 ? "" : "s"} — {trend != null ? trend.toLowerCase() : "—"}
                </span>
              </>
            ) : (
              <span className="text-13 italic text-term-faint">
                — history builds as daily sweeps run ({snapCount} snapshot{snapCount === 1 ? "" : "s"} stored)
              </span>
            )}
          </div>

          <p className="mt-2 text-12 leading-relaxed text-term-faint">— {data?.note}</p>
        </>
      )}
    </SectionCard>
  );
}

export function HeaderBadges({ detail, cc }: { detail: StockDetail; cc: StockDetail["coffeeCan"] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <span
        className={cn("rounded-md border px-2 py-1 text-13 font-semibold", saurabhMukherjeaTone(cc.status))}
        title={`The strict Saurabh Mukherjea checklist (10% revenue growth + 15% ROCE every single year) — ${cc.yearsPassed}/${cc.yearsTested} years passed (verdict: ${cc.status})`}
      >
        {CC_STATUS_LABEL[cc.status] ?? cc.status}
      </span>
      <span
        className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.intelligentInvestor.total))}
        title="II = Defensive Strength score (the terminal's own 0–100 composite), 0–100"
      >
        II {detail.intelligentInvestor.total}
      </span>
      <span
        className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.businessQuality.total))}
        title="BQ = Business Quality score, 0–100"
      >
        BQ {detail.businessQuality.total}
      </span>
      {detail.compounder && (
        <span
          className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.compounder.total))}
          title="CMPD = long-term Compounder score, 0–100 — how well the business compounds your money"
        >
          CMPD {detail.compounder.total}
        </span>
      )}
      {detail.lynchRules && (
        <span
          className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.lynchRules.score))}
          title={`LYNCH = Peter Lynch's growth tests, 0–100 — ${detail.lynchRules.verdict}`}
        >
          LYNCH {detail.lynchRules.score ?? "—"}
        </span>
      )}
      {detail.investorRules && (
        <span
          className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.scoringHonesty?.capApplied ? detail.scoringHonesty.cappedConsensusScore : detail.investorRules.combinedScore))}
          title={`MASTERS = the combined score of the book masters' own rule sets, 0–100 — ${detail.investorRules.combinedVerdict}${
            detail.scoringHonesty?.capApplied
              ? ` · ${detail.scoringHonesty.capReason} (raw average ${detail.investorRules.combinedScore})`
              : ""
          }`}
        >
          {detail.scoringHonesty?.capApplied && <ShieldAlert className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden />}
          MASTERS{" "}
          {detail.scoringHonesty?.capApplied
            ? detail.scoringHonesty.cappedConsensusScore
            : (detail.investorRules.combinedScore ?? "—")}
        </span>
      )}
      {detail.scoringHonesty && (
        <span
          className={cn(
            "rounded-md border px-2 py-1 text-13 font-semibold",
            detail.scoringHonesty.confidenceGrade === "A"
              ? "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300"
              : detail.scoringHonesty.confidenceGrade === "B"
                ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-term-border-strong bg-term-inset text-term-faint"
          )}
          title={`DATA grade ${detail.scoringHonesty.confidenceGrade} — the data the scores rest on:\n${detail.scoringHonesty.confidenceReasons.join("\n")}`}
        >
          DATA {detail.scoringHonesty.confidenceGrade}
        </span>
      )}
      {detail.compositeRead && (
        <span
          className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.compositeRead.combined))}
          title={detail.compositeRead.note}
        >
          COMPOSITE {detail.compositeRead.combined}±{detail.compositeRead.halfWidth.toFixed(1)}
        </span>
      )}
      {detail.finalReport && (
        <span
          className={cn("rounded-md border px-2 py-1 text-13 font-semibold", classificationTone(detail.finalReport.classification))}
          title="The final report's growth classification"
        >
          {detail.finalReport.classification}
        </span>
      )}
      {detail.valuationStage && (
        <span className={cn(
          "rounded-md border px-2 py-1 text-13 font-semibold",
          detail.valuationStage.stage === "CHEAP"
            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            : detail.valuationStage.stage === "REASONABLE"
              ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
              : detail.valuationStage.stage === "FULLY VALUED"
                ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : detail.valuationStage.stage === "EXPENSIVE" || detail.valuationStage.stage === "EXTREMELY EXPENSIVE"
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  : "border-term-border-strong bg-term-inset text-term-muted"
        )}
          title={`The five-stage valuation ladder's verdict — ${detail.valuationStage.why} (verdict: ${detail.valuationStage.stage})`}
        >
          {STAGE_LABEL[detail.valuationStage.stage] ?? detail.valuationStage.stage}
        </span>
      )}
      {detail.ranker && detail.ranker.longTermInvestmentScore !== null && (
        <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold", scoreBg(detail.ranker.longTermInvestmentScore), detail.ranker.gated && "line-through opacity-70")} title={`LTIS = Long-Term Investment Score (weighted rule results)${detail.ranker.gated ? " — GATED: hard gates override it" : ""}`}>
          LTIS {detail.ranker.longTermInvestmentScore}
        </span>
      )}
      {detail.redFlags.highCount > 0 && (
        <Badge className="border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" title="High-severity risk patterns flagged by the engine — read the Red flags section before acting">
          {detail.redFlags.highCount} high-severity flag{detail.redFlags.highCount > 1 ? "s" : ""}
        </Badge>
      )}
      {detail.valuation.verdict !== "Cannot assess" && (
        <Badge className={cn(
          detail.valuation.verdict === "Potentially undervalued" && "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
          detail.valuation.verdict === "Reasonably valued" && "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
          detail.valuation.verdict === "Richly valued" && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
        )} title={`The Part-1 valuation engine's verdict — ${detail.valuation.why}`}>
          {detail.valuation.verdict}
        </Badge>
      )}
    </div>
  );
}
