"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtNum, fmtPct, fmtPrice, fmtCr } from "@/lib/format";
import type { StockDetail } from "@/lib/engine/types";
import type { TechnicalReadout } from "@/lib/engine/technical-analysis";
import { SectionCard, Stat } from "@/components/terminal/ui-bits";
import { useChartPalette } from "@/components/terminal/charts";
import { PriceChart } from "@/components/terminal/live-price-chart";
import { StockDetailView } from "@/components/terminal/stock-detail-view";
import {
  ArrowLeft,
  BarChart3,
  Briefcase,
  CalendarClock,
  Coins,
  ExternalLink,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  Landmark,
  Loader2,
  Newspaper,
  Package,
  Pause,
  Play,
  RefreshCw,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { ExportButton } from "./export-buttons";
import { PredictionButton } from "./prediction-dialog";
import { ViewHeader } from "./view-header";
import { exportLiveDossierPdf } from "@/lib/export/export-utils";
import { PulseOnChange, FlashDirection, TabIndicator } from "./motion-bits";

interface TableData {
  headers: string[];
  rows: { label: string; values: (number | null)[] }[];
}
interface NewsItem {
  title: string;
  url: string;
  source: string;
  date: string | null;
  snippet: string;
  category: string;
}
interface Dossier {
  ticker: string;
  name: string;
  yahooSymbol: string;
  sector: string | null;
  industry: string | null;
  about: string | null;
  website: string | null;
  exchange: string;
  quote: {
    price: number | null;
    change: number | null;
    changePct: number | null;
    dayHigh: number | null;
    dayLow: number | null;
    prevClose: number | null;
    volume: number | null;
    marketCapCr: number | null;
    week52High: number | null;
    week52Low: number | null;
    marketState: string | null;
    lastUpdated: string | null;

    priceSource?: "live" | "screener" | "db-stale";
    lastKnownAt?: string | null;
  };
  valuation: Record<string, number | null>;
  financials: Record<string, number | null>;
  analyst: {
    targetMean: number | null;
    targetHigh: number | null;
    targetLow: number | null;
    targetMedian: number | null;
    recommendation: string | null;
    numberOfAnalysts: number | null;
  };
  chart: { range: string; points: { date: string; close: number }[] };
  screener: {
    available: boolean;
    note: string | null;
    url: string | null;
    ratios: { marketCapCr: number | null; rocePct: number | null; roePct: number | null; stockPE: number | null; bookValue: number | null; high52: number | null; low52: number | null; dividendYieldPct: number | null; faceValue: number | null } | null;
    quarterly: TableData | null;
    profitLoss: TableData | null;
    balanceSheet: TableData | null;
    cashFlow: TableData | null;
    ratiosTable: TableData | null;
    shareholding: { periods: string[]; promoter: (number | null)[]; fii: (number | null)[]; dii: (number | null)[]; mutualFunds?: (number | null)[]; publicPct: (number | null)[] } | null;
    peers: { ticker: string; name: string }[];
    documents: { title: string; url: string }[];
  };
  intelligence: {
    orders: { summary: string; items: NewsItem[] };
    plans: { summary: string; items: NewsItem[] };
    future: { outlook: string; growthDrivers: string[]; risks: string[]; analystView: string | null };
    latestNews: NewsItem[];
  } | null;
  sources: { name: string; status: string }[];
}

const TABS = [
  { id: "live", label: "Live", icon: <Gauge className="h-4 w-4" /> },
  { id: "engine", label: "Engine dossier", icon: <FlaskConical className="h-4 w-4" /> },
  { id: "statements", label: "10Y statements", icon: <BarChart3 className="h-4 w-4" /> },
  { id: "quarterly", label: "Quarterly", icon: <CalendarClock className="h-4 w-4" /> },
  { id: "shareholding", label: "Shareholding", icon: <Users className="h-4 w-4" /> },
  { id: "orders", label: "Orders & plans", icon: <Package className="h-4 w-4" /> },
  { id: "future", label: "Future outlook", icon: <Target className="h-4 w-4" /> },
  { id: "news", label: "News", icon: <Newspaper className="h-4 w-4" /> },
  { id: "filings", label: "Filings & peers", icon: <FileText className="h-4 w-4" /> },
] as const;
type TabId = (typeof TABS)[number]["id"];

function TechnicalsStrip({ ticker, price }: { ticker: string; price: number | null }) {
  const [t, setT] = React.useState<TechnicalReadout | null>(null);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    setErr(null);
    fetch(`/api/risk?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<{ technicals?: TechnicalReadout }>;
      })
      .then((d) => {
        if (!ac.signal.aborted) setT(d.technicals ?? null);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
        setErr((e as Error)?.message || "request failed");
      });
    return () => ac.abort();
  }, [ticker]);

  const usable = t != null && t.usable;
  const trendTone =
    t?.trend === "UP" ? "text-emerald-700 dark:text-emerald-300" : t?.trend === "DOWN" ? "text-rose-700 dark:text-rose-300" : "text-term-fg";

  const chip = (label: string, value: string, tone?: string, title?: string) => (
    <div className="min-w-23 flex-1 rounded-md border border-term-border bg-term-inset px-3 py-2" title={title}>
      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">{label}</div>
      <div className={cn("mt-1 font-mono text-13 font-semibold tabular-nums", tone ?? "text-term-fg")}>{value}</div>
    </div>
  );

  return (
    <SectionCard num={null} title="Technicals — entry timing" subtitle="Trend · momentum · levels from stored daily closes (conditions, not signals)">
      {err !== null && <p className="text-13 text-term-subtle">Technical conditions unavailable — {err}. Nothing is guessed.</p>}
      {err === null && t === null && (
        <div className="flex items-center gap-2 py-2 text-13 text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading stored price history…
        </div>
      )}
      {err === null && t != null && !usable && (
        <p className="text-13 leading-relaxed text-term-subtle">
          {t.notes[0] ?? "Not enough stored closes yet — conditions appear once the price history exists."} The price-history backfill in Settings can fetch real exchange history now.
        </p>
      )}
      {err === null && usable && t != null && (
        <>
          <div className="flex flex-wrap gap-2">
            {chip("Trend", t.trend === "UP" ? "Up" : t.trend === "DOWN" ? "Down" : (t.trend ?? "—"), trendTone, t.trendBasis ?? undefined)}
            {chip("RSI-14", t.rsi14 != null ? fmtNum(t.rsi14, 0) : "—", t.rsiZone === "OVERBOUGHT" ? "text-rose-700 dark:text-rose-300" : t.rsiZone === "OVERSOLD" ? "text-amber-700 dark:text-amber-300" : undefined, t.rsiZone != null ? `zone: ${t.rsiZone.toLowerCase()}` : undefined)}
            {chip("vs 50-day", fmtPct(t.priceVsSma50Pct, 1, true), t.priceVsSma50Pct != null && (t.priceVsSma50Pct > 15 || t.priceVsSma50Pct < -15) ? "text-amber-700 dark:text-amber-300" : undefined, "distance of price from its 50-day average")}
            {chip("52-week position", t.w52PositionPct != null ? `${t.w52PositionPct.toFixed(0)}%` : "—", undefined, "0 = at the 52-week low · 100 = at the 52-week high")}
            {chip("MACD", t.macd ? (t.macd.histogram > 0 ? "Bullish" : t.macd.histogram < 0 ? "Bearish" : "Flat") : "—", t.macd ? (t.macd.histogram > 0 ? "text-emerald-700 dark:text-emerald-300" : t.macd.histogram < 0 ? "text-rose-700 dark:text-rose-300" : undefined) : undefined, t.macdState ?? undefined)}
            {chip("Support", t.support != null ? fmtPrice(t.support) : "—", undefined, t.supportBasis ?? undefined)}
            {chip("Resistance", t.resistance != null ? fmtPrice(t.resistance) : "—", undefined, t.resistanceBasis ?? undefined)}
          </div>
          {t.summary.length > 0 && (
            <p className="mt-2 text-13 leading-relaxed text-term-fg/90">{t.summary.slice(0, 3).join(" ")}</p>
          )}
          <p className="mt-2 text-12 leading-relaxed text-term-faint">
            {price != null ? `Live price ₹${fmtNum(price, 2)} · ` : ""}{t.points} stored closes · full detail in the engine dossier's Technical Analysis section. The terminal describes conditions — it never says buy or sell.
          </p>
        </>
      )}
    </SectionCard>
  );
}

const changeTone = (v: number | null) =>
  v == null ? "text-term-subtle" : v > 0 ? "text-emerald-700 dark:text-emerald-300" : v < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-muted";

const RANGES = ["1mo", "3mo", "6mo", "1y", "2y", "5y", "max"] as const;
const RANGE_LABELS: Record<(typeof RANGES)[number], string> = {
  "1mo": "last month",
  "3mo": "last 3 months",
  "6mo": "last 6 months",
  "1y": "last year",
  "2y": "last 2 years",
  "5y": "last 5 years",
  max: "full listing history",
};

const RANGE_SHORT: Record<(typeof RANGES)[number], string> = {
  "1mo": "1M",
  "3mo": "3M",
  "6mo": "6M",
  "1y": "1Y",
  "2y": "2Y",
  "5y": "5Y",
  max: "Max",
};

export function LiveStockView({ ticker, onBack, onPaperTrade }: { ticker: string; onBack: () => void; onPaperTrade?: (ticker: string, price: number | null) => void }) {
  const [dossier, setDossier] = React.useState<Dossier | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<TabId>("live");
  const [range, setRange] = React.useState<(typeof RANGES)[number]>("1y");
  const [auto, setAuto] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [engineDetail, setEngineDetail] = React.useState<StockDetail | null>(null);
  const [engineLoading, setEngineLoading] = React.useState(false);
  const [engineError, setEngineError] = React.useState<string | null>(null);

  const abortRef = React.useRef<AbortController | null>(null);

  const busyRef = React.useRef(false);

  const load = React.useCallback(
    async (opts?: { hard?: boolean; range?: string }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      busyRef.current = true;
      if (opts?.hard) setRefreshing(true);
      try {
        const p = new URLSearchParams({ ticker });
        if (opts?.range && opts.range !== range) p.set("range", opts.range);
        else p.set("range", range);

        const res = await fetch(`/api/live/stock?${p.toString()}`, { signal: ctrl.signal });
        const json = (await res.json()) as { ok: boolean; dossier?: Dossier; error?: string };
        if (!json.ok || !json.dossier) throw new Error(json.error ?? "fetch failed");
        if (!ctrl.signal.aborted) {
          setDossier(json.dossier);
          setError(null);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {

        if (abortRef.current === ctrl) busyRef.current = false;
        if (!ctrl.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [ticker, range],
  );

  React.useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const [engineAttempt, setEngineAttempt] = React.useState(0);
  const [engineErrorStatus, setEngineErrorStatus] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (tab !== "engine" || engineDetail) return;
    let cancelled = false;
    setEngineLoading(true);
    setEngineError(null);
    setEngineErrorStatus(null);
    fetch(`/api/live/analysis?ticker=${encodeURIComponent(ticker)}`)
      .then(async (r) => {
        const json = (await r.json()) as StockDetail & { error?: string };
        if (!r.ok || json.error) {
          if (!cancelled) setEngineErrorStatus(r.status);
          throw new Error(json.error ?? `analysis failed (${r.status})`);
        }
        return json;
      })
      .then((d) => {
        if (!cancelled) setEngineDetail(d);
      })
      .catch((e: Error) => {
        if (!cancelled) setEngineError(e.message);
      })
      .finally(() => {
        if (!cancelled) setEngineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, ticker, engineDetail, engineAttempt]);

  React.useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (busyRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void load();
    }, 30_000);
    return () => clearInterval(id);
  }, [auto, load]);

  if (tab === "engine") {
    if (engineLoading) {
      return (
        <div className="flex h-64 flex-col items-center justify-center gap-3 text-term-subtle">
          <Loader2 className="h-6 w-6 animate-spin text-teal-500" />
          <p className="text-xs">
            Importing live financials for <span className="font-mono font-semibold text-term-fg">{ticker}</span> and
            running the full engine — Saurabh Mukherjea, scores, DCF, red flags…
          </p>
        </div>
      );
    }
    if (engineError && !engineDetail) {
      return (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setTab("live")}
            className="inline-flex items-center gap-1 rounded-sm text-xs text-term-subtle hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ArrowLeft className="h-4 w-4" /> Back to live dossier
          </button>
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-700 dark:text-amber-300">
            <p>
              Engine analysis unavailable for {ticker}: {engineError}.{" "}
              {engineErrorStatus === 503
                ? "screener.in is throttling this server's live-import traffic — wait a few minutes and retry; the data will come back."
                : engineErrorStatus === 404
                  ? "This listing has no screener.in statements page (ETFs, bonds, or unlisted) — there is nothing to analyse."
                  : "The engine could not build the analysis from live data right now — retry in a moment; if it keeps failing, check Settings → Self-heal for logged problems."}
            </p>
            <button
              type="button"
              onClick={() => setEngineAttempt((n) => n + 1)}
              className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-1 text-13 text-amber-700 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          </div>
        </div>
      );
    }
    if (engineDetail) {
      return <StockDetailView detail={engineDetail} onBack={() => setTab("live")} backLabel="Back to live dossier" />;
    }
  }

  const D = dossier;

  if (loading && !D) {

    return (
      <div className="space-y-4" role="status" aria-label={`Assembling live dossier for ${ticker}`}>
        <div className="flex items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface px-4 py-3">
          <Loader2 className="h-4 w-4 animate-spin text-teal-500" aria-hidden />
          <p className="text-13 text-term-subtle">
            Assembling the live dossier for <span className="font-mono font-semibold text-term-fg">{ticker}</span> — price, 10-year statements, orders &amp; plans…
          </p>
        </div>
        <div className="h-55 animate-pulse rounded-lg border border-term-border bg-term-inset/40" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-hidden>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-13 animate-pulse rounded-md border border-term-border bg-term-inset/40" />
          ))}
        </div>
        <div className="h-16 animate-pulse rounded-lg border border-term-border bg-term-inset/40" aria-hidden />
        <div className="grid gap-4 lg:grid-cols-2" aria-hidden>
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-lg border border-term-border bg-term-inset/40" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !D) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-sm text-xs text-term-subtle hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Live Market
        </button>
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}
          <button className="ml-2 rounded-sm underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => void load()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={
          <button
            type="button"
            onClick={onBack}
            title="Back to Live Market"
            className="mt-1 inline-flex h-9 items-center gap-1 rounded-md border border-term-border px-2 text-13 text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ArrowLeft className="h-3 w-3" /> Market
          </button>
        }
        plain="One company, every source: live price and chart, the engine's fundamental verdict, and technical conditions for entry timing."        title={D?.name ?? ticker}
        subtitle={
          <span className="font-mono">
            {ticker}
            {D?.exchange ? ` · ${D.exchange}` : ""}
            {D?.sector ? ` · ${D.sector}` : ""}
            {D?.industry ? ` · ${D.industry}` : ""}
          </span>
        }
        help="Live dossier — this company's live price, 52-week position, valuation metrics and 10 years of statements together. If the company's engine financials have been imported, the Engine Dossier tab shows the full research dossier (scores, Saurabh Mukherjea, red flags). Live 30-second auto-refresh is on."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {D && (
              <div className="text-right">
                <PulseOnChange pulseKey={D.quote.price ?? 0} className="block font-mono text-20 font-semibold tabular-nums text-term-fg">{fmtPrice(D.quote.price)}</PulseOnChange>
                <div className={cn("font-mono text-xs font-semibold tabular-nums", changeTone(D.quote.changePct))}>
                  <FlashDirection direction={D.quote.changePct != null ? (D.quote.changePct > 0 ? "up" : D.quote.changePct < 0 ? "down" : null) : null} flashKey={`${ticker}-${D.quote.price}-${D.quote.changePct}`}>
                    {D.quote.change != null ? `${D.quote.change > 0 ? "+" : ""}${fmtNum(D.quote.change, 2)}` : "—"}{" "}
                    ({fmtPct(D.quote.changePct, 2, true)})
                  </FlashDirection>
                </div>
                <div className="font-mono text-13 text-term-faint">
                  {D.quote.priceSource === "db-stale" ? (
                    <span
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-12 font-semibold text-amber-700 dark:text-amber-300"
                      title={`Live quote unavailable — this is the last known price from the local database (recorded ${D.quote.lastKnownAt?.slice(0, 10) ?? "earlier"}). It refreshes when live sources are reachable again.`}
                    >
                      Last known price{D.quote.lastKnownAt ? ` · ${D.quote.lastKnownAt.slice(0, 10)}` : ""}
                    </span>
                  ) : (
                    <>
                      {[
                        D.quote.marketState === "REGULAR"
                          ? "market open"
                          : D.quote.marketState === "PRE"
                            ? "pre-market"
                            : D.quote.marketState === "POST"
                              ? "post-market"
                              : D.quote.marketState === "POSTPOST"
                                ? "post-market (extended)"
                                : D.quote.marketState === "CLOSED"
                                  ? "market closed"
                                  : D.quote.marketState
                                    ? D.quote.marketState.toLowerCase()
                                    : null,
                        D.quote.lastUpdated
                          ? `${new Date(D.quote.lastUpdated).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </>
                  )}
                </div>
              </div>
            )}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <PredictionButton ticker={ticker} name={D?.name ?? ticker} compact />
              {onPaperTrade ? (
                <button
                  type="button"
                  onClick={() => onPaperTrade(ticker, D?.quote.price ?? null)}
                  className="inline-flex h-9 items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                  title={`Paper-trade ${D?.name ?? ticker} at its live price — virtual money, the real market price, exactly like live trading`}
                >
                  <Coins className="h-3.5 w-3.5" aria-hidden /> Paper trade
                </button>
              ) : null}
            </div>
            <ExportButton
              kind="pdf"
              label="PDF"
              title="Export a light one-page live dossier PDF — price, day stats, live valuation metrics and financial health"
              run={() =>
                D
                  ? exportLiveDossierPdf({
                      ticker: D.ticker,
                      name: D.name,
                      exchange: D.exchange,
                      sector: D.sector,
                      industry: D.industry,
                      price: D.quote.price,
                      change: D.quote.change,
                      changePct: D.quote.changePct,
                      marketCapCr: D.quote.marketCapCr,
                      dayHigh: D.quote.dayHigh,
                      dayLow: D.quote.dayLow,
                      prevClose: D.quote.prevClose,
                      volume: D.quote.volume,
                      week52High: D.quote.week52High,
                      week52Low: D.quote.week52Low,
                      valuation: D.valuation,
                      financials: D.financials,
                      analyst: D.analyst,
                    })
                  : Promise.resolve(null)
              }
              message={(res) => `Live dossier exported — 1 page (${res.filename})`}
            />
            <button
              type="button"
              onClick={() => setAuto((a) => !a)}
              className={cn(
                "inline-flex h-9 items-center gap-1 rounded-md border px-2 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                auto ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-term-border text-term-subtle hover:text-term-fg",
              )}
              aria-pressed={auto}
              title={auto ? "Price auto-refreshes every 30 seconds — click to pause" : "Auto-refresh paused — click to resume"}
            >
              {auto ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {auto ? "Live 30s" : "Paused"}
            </button>
            <button
              type="button"
              onClick={() => void load({ hard: true })}
              disabled={refreshing}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border px-2 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              title="Fetch fresh data now"
            >
              <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} /> Sync
            </button>
          </div>
          </div>
        }
      />

      {error && D && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-13 text-amber-700 dark:text-amber-300">
          Partial refresh failed: {error} — showing last good data.
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-term-border pb-px" role="tablist" aria-label="Dossier sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-2 rounded-t border-x border-t px-3 py-2 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
              tab === t.id
                ? "border-term-border bg-term-surface text-term-fg"
                : "border-transparent text-term-subtle hover:text-term-fg",
            )}
          >
            {t.icon} {t.label}
            {tab === t.id && <TabIndicator layoutId="dossier-tabs" />}
          </button>
        ))}
      </div>

      {tab === "live" && D && (
        <div className="space-y-4">
          <SectionCard num={null} title="Price history" subtitle="Yahoo Finance · daily closes">
            <div className="mb-2 flex flex-wrap gap-1">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  aria-pressed={range === r}
                  title={`Chart range — ${RANGE_LABELS[r] ?? ""}`}
                  className={cn(
                    "h-7 min-w-11 rounded-md px-3 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    range === r ? "bg-term-sel/70 text-term-fg" : "text-term-subtle hover:text-term-fg",
                  )}
                >
                  {RANGE_SHORT[r] ?? r}
                </button>
              ))}
            </div>
            {D.chart.points.length > 1 ? (
              <PriceChart points={D.chart.points} height={220} />
            ) : (
              <p className="py-8 text-center text-xs text-term-subtle">No chart data for this range.</p>
            )}
          </SectionCard>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Size (₹ cr)" value={fmtCr(D.quote.marketCapCr, { compact: true })} />
            <Stat label="Day range" value={D.quote.dayLow != null && D.quote.dayHigh != null ? `${fmtNum(D.quote.dayLow, 1)}–${fmtNum(D.quote.dayHigh, 1)}` : "—"} />
            <Stat label="Previous close" value={fmtPrice(D.quote.prevClose)} />
            <Stat label="Volume" value={D.quote.volume != null ? fmtNum(D.quote.volume, 0) : "—"} />
            <Stat label="52-week high" value={fmtPrice(D.quote.week52High)} />
            <Stat label="52-week low" value={fmtPrice(D.quote.week52Low)} />
          </div>

          <TechnicalsStrip ticker={D.ticker} price={D.quote.price} />

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard num={null} title="Valuation (live)" subtitle="Screener.in-first · Yahoo fills live-only fields">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat label="Trailing P/E" value={fmtNum(D.valuation.trailingPE, 1)} />
                <Stat label="Forward P/E" value={fmtNum(D.valuation.forwardPE, 1)} />
                <Stat label="P/B" value={fmtNum(D.valuation.priceToBook, 1)} />
                <Stat label="Dividend yield" value={fmtPct(D.valuation.dividendYieldPct, 2)} />
                <Stat label="EPS (12 months)" value={fmtNum(D.valuation.epsTrailing, 1)} />
                <Stat label="Book value" value={fmtNum(D.valuation.bookValue, 0)} />
              </div>
            </SectionCard>
            <SectionCard num={null} title="Financial health (live)" subtitle="Screener.in ROE · Yahoo margins">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat label="ROE" value={fmtPct(D.financials.returnOnEquityPct, 1)} />
                <Stat label="Operating margin" value={fmtPct(D.financials.operatingMarginsPct, 1)} />
                <Stat label="Revenue growth" value={fmtPct(D.financials.revenueGrowthPct, 1, true)} tone={changeTone(D.financials.revenueGrowthPct)} />
                <Stat label="Total debt" value={fmtCr(D.financials.totalDebtCr, { compact: true })} />
                <Stat label="Free cash flow" value={fmtCr(D.financials.freeCashflowCr, { compact: true })} />
                <Stat label="Debt/Equity" value={D.financials.debtToEquity != null ? `${fmtNum(D.financials.debtToEquity, 2)}×` : "—"} />
              </div>
            </SectionCard>
          </div>

          <SectionCard num={null} title="Analyst consensus (12-month)" subtitle="Wall Street / brokerage consensus via Yahoo">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Stat label="Mean target" value={fmtPrice(D.analyst.targetMean)} tone="text-teal-700 dark:text-teal-300" />
              <Stat label="Median" value={fmtPrice(D.analyst.targetMedian)} />
              <Stat label="High" value={fmtPrice(D.analyst.targetHigh)} />
              <Stat label="Low" value={fmtPrice(D.analyst.targetLow)} />
              <Stat label="Analysts" value={D.analyst.numberOfAnalysts != null ? fmtNum(D.analyst.numberOfAnalysts, 0) : "—"} />
            </div>
            {D.analyst.recommendation && (
              <p className="mt-3 text-13 text-term-muted">
                Consensus:{" "}
                <span className="font-semibold capitalize text-term-fg">{D.analyst.recommendation.replace(/_/g, " ")}</span>
                {D.quote.price != null && D.quote.price > 0 && D.analyst.targetMean != null && (
                  <span className={cn("ml-2 font-mono", changeTone(D.analyst.targetMean - D.quote.price))} title="How far the mean analyst target is from the current price">
                    {fmtPct(((D.analyst.targetMean - D.quote.price) / D.quote.price) * 100, 1, true)} vs price
                  </span>
                )}
              </p>
            )}
          </SectionCard>

          {D.screener.ratios && (
            <SectionCard num={null} title="Screener.in key ratios" subtitle="Live from screener.in">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <Stat label="ROCE" value={fmtPct(D.screener.ratios.rocePct, 2)} />
                <Stat label="ROE" value={fmtPct(D.screener.ratios.roePct, 2)} />
                <Stat label="Stock P/E" value={fmtNum(D.screener.ratios.stockPE, 1)} />
                <Stat label="Dividend yield" value={fmtPct(D.screener.ratios.dividendYieldPct, 2)} />
                <Stat label="Book value" value={fmtNum(D.screener.ratios.bookValue, 0)} />
                <Stat label="Face value" value={fmtNum(D.screener.ratios.faceValue, 1)} />
              </div>
            </SectionCard>
          )}

          <div className="flex flex-wrap items-center gap-2 text-13 text-term-faint">
            <Globe className="h-3 w-3" />
            {D.sources.map((s) => (
              <span
                key={s.name}
                className={cn(
                  "rounded-md border px-2 py-1",
                  s.status === "ok" ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300" : s.status === "partial" ? "border-amber-500/30 text-amber-700 dark:text-amber-300" : "border-term-border text-term-faint",
                )}
              >
                {s.name}
              </span>
            ))}
            {D.website && (
              <a href={D.website} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 rounded-md underline hover:text-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                company site <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {D.screener.url && (
              <a href={D.screener.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-md underline hover:text-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                screener.in <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {tab === "statements" && D && (
        <div className="space-y-4">
          {!D.screener.available ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-4 text-13 leading-relaxed text-amber-700 dark:text-amber-300">
              10-year statements are not available for this symbol from Screener.in.
              <details className="mt-2">
                <summary className="cursor-pointer select-none rounded-sm text-12 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Why, and what still works</summary>
                <p className="mt-1">
                  {D.screener.note ? `${D.screener.note}. ` : ""}The company may be BSE-only, newly listed or renamed. If Yahoo
                  Finance publishes annual statements for it, the deep-history engine fills them into the local database
                  automatically (the price-history backfill in Settings can run a batch immediately). Live valuation remains
                  available.
                </p>
              </details>
            </div>
          ) : (
            <>
              <StatementTable title="Profit & Loss (₹ Cr)" data={D.screener.profitLoss} note="Screener.in consolidated · 10 years + TTM" />
              <StatementTable title="Balance Sheet (₹ Cr)" data={D.screener.balanceSheet} note="Screener.in consolidated" />
              <StatementTable title="Cash Flow (₹ Cr)" data={D.screener.cashFlow} note="Screener.in consolidated" />
              <StatementTable title="Ratios by year" data={D.screener.ratiosTable} note="Screener.in — ROCE, ROE, days, turnover" />
            </>
          )}
        </div>
      )}

      {tab === "quarterly" && D && (
        <div className="space-y-4">
          {D.screener.quarterly && D.screener.quarterly.rows.length ? (
            <StatementTable title="Quarterly Results (₹ Cr)" data={D.screener.quarterly} note="Screener.in — last 10+ quarters, live" />
          ) : (
            <p className="rounded-md border border-term-border p-4 text-13 text-term-subtle">Quarterly results unavailable for this symbol.</p>
          )}
        </div>
      )}

      {tab === "shareholding" && D && (
        <div className="space-y-4">
          {D.screener.shareholding ? (
            <SectionCard num={null} title="Shareholding pattern" subtitle="Screener.in · quarterly series">
              <ShareholdingChart sh={D.screener.shareholding} />
            </SectionCard>
          ) : (
            <p className="rounded-md border border-term-border p-4 text-13 text-term-subtle">Shareholding data unavailable for this symbol.</p>
          )}
        </div>
      )}

      {tab === "orders" && D && <OrdersPlansView intel={D.intelligence} />}

      {tab === "future" && D && <FutureView intel={D.intelligence} analyst={D.analyst} price={D.quote.price} />}

      {tab === "news" && D && (
        <div className="space-y-4">
          {D.intelligence && D.intelligence.latestNews.length ? (
            <div className="space-y-2">
              {D.intelligence.latestNews.map((n) => (
                <NewsCard key={n.url} n={n} />
              ))}
            </div>
          ) : (
            <p className="rounded-md border border-term-border p-4 text-13 text-term-subtle">No live news found — press the Sync button to retry.</p>
          )}
        </div>
      )}

      {tab === "filings" && D && (
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard num={null} title="Exchange filings & documents" subtitle="Annual reports, concalls, credit ratings — via Screener.in">
            {D.screener.documents.length ? (
              <ul className="max-h-96 space-y-1 overflow-y-auto pr-1">
                {D.screener.documents.map((doc) => (
                  <li key={doc.url}>
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={doc.title}
                      className="flex items-center gap-2 rounded-md px-2 py-2 text-13 text-term-muted transition-colors hover:bg-term-wash/10 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-term-faint" />
                      <span className="truncate">{doc.title}</span>
                      <ExternalLink className="ml-auto h-3 w-3 shrink-0 text-term-faint" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-13 text-term-subtle">No documents listed.</p>
            )}
          </SectionCard>
          <SectionCard num={null} title="Sector peers" subtitle="Same-sector companies in the universe">
            <div className="flex flex-wrap gap-2">
              {D.screener.peers.length ? (
                D.screener.peers.map((p) => (
                  <span key={p.ticker} title={`${p.name} (${p.ticker})`} className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-inset px-2 py-1 text-13 text-term-muted">
                    <Briefcase className="h-3 w-3 text-term-faint" />
                    <span className="font-mono font-semibold text-term-fg">{p.ticker}</span>
                    <span className="max-w-35 truncate sm:max-w-55">{p.name}</span>
                  </span>
                ))
              ) : (
                <p className="text-13 text-term-subtle">No sector peers in universe.</p>
              )}
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}

function StatementTable({ title, data, note }: { title: string; data: TableData | null; note?: string }) {
  if (!data || !data.rows.length) return null;
  const last = 12;
  const headers = data.headers.slice(-last);
  const skip = Math.max(0, data.headers.length - last);
  return (
    <SectionCard num={null} title={title} subtitle={note}>
      <div className="max-h-104 overflow-auto rounded-md border border-term-border" style={{ scrollbarWidth: "thin" }}>
        <table className="w-full border-collapse text-13">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 border-b border-term-border bg-term-surface px-3 py-3 text-left text-12 font-semibold text-term-faint">
                Particulars
              </th>
              {headers.map((h) => (
                <th key={h} className="whitespace-nowrap border-b border-term-border bg-term-surface px-3 py-3 text-right text-12 font-semibold text-term-faint">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.label} className="border-b border-term-border/50 hover:bg-term-wash/5">
                <td className="sticky left-0 z-10 bg-term-surface px-3 py-3 font-medium text-term-muted">{r.label}</td>
                {r.values.slice(skip).map((v, i) => (
                  <td key={i} className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums text-term-fg">
                    {v == null ? <span className="text-term-faint">—</span> : v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function ShareholdingChart({ sh }: { sh: NonNullable<Dossier["screener"]["shareholding"]> }) {
  const p = useChartPalette();
  const n = Math.min(sh.periods.length, 12);
  const periods = sh.periods.slice(-n);
  const slice = (arr: (number | null)[]) => arr.slice(-n);
  const series: { label: string; color: string; values: (number | null)[] }[] = [
    { label: "Promoters", color: p.teal, values: slice(sh.promoter) },
    { label: "FII", color: p.amber, values: slice(sh.fii) },
    { label: "DII", color: p.emerald, values: slice(sh.dii) },

    ...(sh.mutualFunds?.some((v) => v != null)
      ? [{ label: "Mutual Funds", color: p.sky, values: slice(sh.mutualFunds) }]
      : []),
    { label: "Public", color: p.slate, values: slice(sh.publicPct) },
  ];
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-140 items-end gap-3">
        {periods.map((p, i) => (
          <div key={p + i} className="flex flex-1 flex-col items-center gap-1">
            <div className="flex h-36 w-full flex-col justify-end overflow-hidden rounded-t border border-term-border">
              {series.map((s) => {
                const v = s.values[i];
                return (
                  <div
                    key={s.label}
                    className="w-full transition-[height]"
                    style={{ height: `${v ?? 0}%`, backgroundColor: s.color, opacity: v == null ? 0.15 : 0.85 }}
                    title={`${s.label}: ${v != null ? `${v.toFixed(2)}%` : "—"}`}
                  />
                );
              })}
            </div>
            <span className="whitespace-nowrap font-mono text-12 text-term-faint">{p}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {series.map((s) => {
          const latest = s.values[s.values.length - 1];
          return (
            <span key={s.label} className="inline-flex items-center gap-2 text-12 text-term-muted">
              <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: s.color }} />
              {s.label} <span className="font-mono font-semibold text-term-fg">{latest != null ? `${latest.toFixed(1)}%` : "—"}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function NewsCard({ n }: { n: NewsItem }) {
  const catBadge: Record<string, { label: string; cls: string }> = {
    order: { label: "Order", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" },
    plan: { label: "Plan", cls: "border-teal-500/40 text-teal-700 dark:text-teal-300" },
    outlook: { label: "Outlook", cls: "border-amber-500/40 text-amber-700 dark:text-amber-300" },
    result: { label: "Result", cls: "border-teal-500/40 text-teal-700 dark:text-teal-300" },
    regulatory: { label: "Regulatory", cls: "border-rose-500/40 text-rose-700 dark:text-rose-300" },
    news: { label: "News", cls: "border-term-border text-term-subtle" },
  };
  const badge = catBadge[n.category] ?? catBadge.news;
  return (
    <a
      href={n.url}
      target="_blank"
      rel="noopener noreferrer"
      className="block rounded-lg border border-term-border bg-term-surface p-3 transition-colors hover:border-term-border-strong hover:bg-term-wash/5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex items-center gap-2">
        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold", badge.cls)}>{badge.label}</span>
        <span className="text-13 text-term-faint">{n.source}</span>
        {n.date && <span className="ml-auto whitespace-nowrap text-13 text-term-faint">{n.date}</span>}
      </div>
      <p className="mt-2 text-13 font-medium leading-snug text-term-fg">{n.title}</p>
      {n.snippet && <p className="mt-1 line-clamp-2 text-13 leading-relaxed text-term-subtle">{n.snippet}</p>}
    </a>
  );
}

function OrdersPlansView({ intel }: { intel: Dossier["intelligence"] }) {
  if (!intel) {
    return (
      <div className="rounded-md border border-term-border p-6 text-center text-13 text-term-subtle">
        Live intelligence unavailable — press <span className="font-semibold text-term-fg">Sync</span> to retry, or the search service is rate-limited (wait ~1 min).
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <SectionCard num={null} title="Order wins & contracts" subtitle="Live web intelligence — 6 months window">
        <p className="text-13 leading-relaxed text-term-muted">{intel.orders.summary}</p>
        {intel.orders.items.length > 0 && (
          <div className="mt-3 space-y-2">
            {intel.orders.items.slice(0, 6).map((n) => (
              <NewsCard key={n.url} n={n} />
            ))}
          </div>
        )}
      </SectionCard>
      <SectionCard num={null} title="Corporate plans — capex, expansion, M&A" subtitle="Live web intelligence">
        <p className="text-13 leading-relaxed text-term-muted">{intel.plans.summary}</p>
        {intel.plans.items.length > 0 && (
          <div className="mt-3 space-y-2">
            {intel.plans.items.slice(0, 6).map((n) => (
              <NewsCard key={n.url} n={n} />
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function FutureView({
  intel,
  analyst,
  price,
}: {
  intel: Dossier["intelligence"];
  analyst: Dossier["analyst"];
  price: number | null;
}) {
  return (
    <div className="space-y-4">
      <SectionCard num={null} title="Future outlook" subtitle="Synthesized strictly from live search results — no invented facts">
        {intel ? (
          <>
            <p className="text-13 leading-relaxed text-term-muted">{intel.future.outlook}</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3">
                <div className="mb-2 flex items-center gap-2 text-13 font-semibold text-emerald-700 dark:text-emerald-300">
                  <TrendingUp className="h-4 w-4" /> Growth drivers
                </div>
                <ul className="space-y-2">
                  {intel.future.growthDrivers.length ? (
                    intel.future.growthDrivers.map((d, i) => (
                      <li key={i} className="flex gap-2 text-13 leading-snug text-term-muted">
                        <span className="text-emerald-500">▸</span> {d}
                      </li>
                    ))
                  ) : (
                    <li className="text-13 text-term-subtle">No drivers surfaced in live search.</li>
                  )}
                </ul>
              </div>
              <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3">
                <div className="mb-2 flex items-center gap-2 text-13 font-semibold text-rose-700 dark:text-rose-300">
                  <Gauge className="h-4 w-4" /> Key risks
                </div>
                <ul className="space-y-2">
                  {intel.future.risks.length ? (
                    intel.future.risks.map((d, i) => (
                      <li key={i} className="flex gap-2 text-13 leading-snug text-term-muted">
                        <span className="text-rose-500">▸</span> {d}
                      </li>
                    ))
                  ) : (
                    <li className="text-13 text-term-subtle">No risks surfaced in live search.</li>
                  )}
                </ul>
              </div>
            </div>
            {intel.future.analystView && (
              <p className="mt-3 rounded-md border border-term-border bg-term-inset p-3 text-13 leading-relaxed text-term-muted">
                <Landmark className="mr-1 inline h-3 w-3 text-term-faint" />
                {intel.future.analystView}
              </p>
            )}
          </>
        ) : (
          <p className="text-13 text-term-subtle">Live intelligence unavailable — press Sync to retry.</p>
        )}
      </SectionCard>

      {analyst.targetMean != null && (
        <SectionCard num={null} title="Analyst target vs live price" subtitle="Yahoo consensus">
          <div className="flex items-end gap-4">
            <div>
              <div className="text-11 uppercase tracking-wider text-term-faint">Price</div>
              <div className="font-mono text-xl font-semibold tabular-nums text-term-fg">{fmtPrice(price)}</div>
            </div>
            <div className="h-8 w-px bg-term-border" />
            <div>
              <div className="text-11 uppercase tracking-wider text-term-faint">Mean target</div>
              <div className="font-mono text-xl font-semibold tabular-nums text-teal-700 dark:text-teal-300">{fmtPrice(analyst.targetMean)}</div>
            </div>
            {price != null && (
              <div className="ml-auto text-right">
                <div className="text-11 uppercase tracking-wider text-term-faint">Implied</div>
                <div className={cn("font-mono text-xl font-semibold tabular-nums", changeTone(analyst.targetMean - price))}>
                  {fmtPct(((analyst.targetMean - price) / price) * 100, 1, true)}
                </div>
              </div>
            )}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
