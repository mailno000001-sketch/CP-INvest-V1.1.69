"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";

type LiveSortKey = "mcap" | "pe" | "change" | "price" | "name" | "sector" | "volume" | "w52pos";
import { SectionCard } from "@/components/terminal/ui-bits";
import { FpiSectorPanel, OfficialCrosscheckPanel } from "@/components/terminal/wave-e-panels";
import { ViewHeader } from "./view-header";
import { FadeIn } from "./motion-bits";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Coins,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from "lucide-react";

export interface UniverseRowLite {
  ticker: string;
  name: string;
  sector: string;
  type: "stock" | "etf";
  exchange: string | null;
  cap: "LARGE" | "MID" | "SMALL" | null;
  price: number | null;
  changePct: number | null;
  marketCapCr: number | null;
  pe: number | null;
  week52High: number | null;
  week52Low: number | null;
  volume: number | null;
  marketState: string | null;
  sme?: boolean;
  noFeed?: boolean;
  bseCode?: string;
}

interface SyncStatus {
  universeTotal: number;
  stocks: number;
  etfs: number;
  quotesLive: number;
  quotesAt: string | null;
  yahooResolved: number;
  yahooPhase: string;
  yahooProgress: { done: number; total: number };
  yahooInFlight: boolean;
  lastYahooAt: string | null;
  sectorsClassified: number;
  sectorInFlight: boolean;
  extendedMerging: boolean;
  extendedAt: string | null;
  liveQuoted: number;
  dormantListed: number;
  smeCount: number;
  lastError: string | null;
}

interface UniverseResponse {
  ok: boolean;
  rows: UniverseRowLite[];
  total: number;
  sectors: string[];
  fetchedAt: string;
  withQuotes: number;
  universeTotal: number;
  sync: SyncStatus;
  error?: string;
}

const PAGE_SIZE = 60;
const REFRESH_MS = 45_000;

type MoverFilter = "all" | "gainers" | "losers" | "active";
type TypeFilter = "" | "stock" | "etf";

function mcapStr(cr: number | null): string {
  if (cr == null) return "—";
  if (cr >= 100_000) return `₹${(cr / 100_000).toFixed(2)}L Cr`;
  if (cr >= 1_000) return `₹${(cr / 1_000).toFixed(1)}k Cr`;
  return `₹${cr.toFixed(0)} Cr`;
}

function rangePos(price: number | null, hi: number | null, lo: number | null): number | null {
  if (price == null || hi == null || lo == null || hi <= lo) return null;
  return Math.min(100, Math.max(0, ((price - lo) / (hi - lo)) * 100));
}

const changeTone = (v: number | null) =>
  v == null
    ? "text-term-subtle"
    : v > 0
      ? "text-emerald-700 dark:text-emerald-300"
      : v < 0
        ? "text-rose-700 dark:text-rose-300"
        : "text-term-muted";

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

export function LiveMarketView({ onOpenStock, onPaperTrade }: { onOpenStock: (ticker: string) => void; onPaperTrade?: (ticker: string, price: number | null) => void }) {
  const [data, setData] = React.useState<UniverseResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [sector, setSector] = React.useState("");
  const [cap, setCap] = React.useState<"" | "LARGE" | "MID" | "SMALL">("");
  const [movers, setMovers] = React.useState<MoverFilter>("all");
  const [typeF, setTypeF] = React.useState<TypeFilter>("stock");
  const [sort, setSort] = React.useState<LiveSortKey>("mcap");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(0);
  const [auto, setAuto] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [_now, setNow] = React.useState(Date.now());

  const abortRef = React.useRef<AbortController | null>(null);

  const query = React.useMemo(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (sector) p.set("sector", sector);
    if (cap) p.set("cap", cap);
    if (movers !== "all") p.set("movers", movers);
    if (typeF) p.set("type", typeF);
    p.set("sort", sort);
    p.set("dir", sortDir);
    p.set("limit", String(PAGE_SIZE));
    p.set("offset", String(page * PAGE_SIZE));
    return p.toString();
  }, [q, sector, cap, movers, typeF, sort, sortDir, page]);

  const load = React.useCallback(
    async (hard = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      if (hard) setRefreshing(true);
      try {
        const res = await fetch(`/api/live/universe?${query}${hard ? "&refresh=1" : ""}`, {
          signal: ctrl.signal,
        });
        const json = (await res.json()) as UniverseResponse;
        if (!json.ok) throw new Error(json.error ?? "fetch failed");
        setData(json);
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message || "Live data unavailable");
      } finally {

        if (!ctrl.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [query],
  );

  React.useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!auto) return;
    const syncing = data?.sync?.yahooInFlight;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void load();
    }, syncing ? 8_000 : REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, data?.sync?.yahooInFlight]);

  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const [qInput, setQInput] = React.useState("");
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput);
      setPage(0);
    }, 350);
    return () => clearTimeout(t);
  }, [qInput]);

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const sync = data?.sync;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  React.useEffect(() => {
    if (data != null && !loading && page > pageCount - 1) setPage(Math.max(0, pageCount - 1));
  }, [data, loading, page, pageCount]);

  const syncChip = React.useMemo(() => {
    if (!sync) return null;
    if (sync.extendedMerging) {
      return (
        <span
          className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-500/30 bg-teal-500/5 px-3 text-13 font-medium text-teal-700 dark:text-teal-300"
          title="Merging the full Yahoo screener (~8,467 instruments incl. NSE SME + BSE-only companies) and the Kite BSE scrip master into the universe — coverage grows as it lands."
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Syncing the full universe · {sync.universeTotal.toLocaleString("en-IN")} securities
        </span>
      );
    }
    if (sync.yahooInFlight) {
      const pct = sync.yahooProgress.total
        ? Math.min(100, Math.round((sync.yahooProgress.done / sync.yahooProgress.total) * 100))
        : 0;
      const label =
        sync.yahooPhase === "bo"
          ? "BSE pass"
          : sync.yahooPhase === "sm"
            ? "SME pass"
            : sync.yahooPhase === "ns"
              ? "NSE pass"
              : sync.yahooPhase === "refresh"
                ? "refreshing"
                : "sync";
      return (
        <span
          className="inline-flex h-9 items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 text-13 font-medium text-amber-700 dark:text-amber-300"
          title="Company basics (market cap, P/E, 52-week range) are still being read for every security — rows fill in progressively."
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Basics {sync.yahooResolved.toLocaleString("en-IN")} of {sync.universeTotal.toLocaleString("en-IN")} · {label} {pct}%
        </span>
      );
    }
    return null;
  }, [sync]);

  const gainers = React.useMemo(
    () => [...rows].filter((r) => (r.changePct ?? 0) > 0).sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0)).slice(0, 5),
    [rows],
  );
  const losers = React.useMemo(
    () => [...rows].filter((r) => (r.changePct ?? 0) < 0).sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0)).slice(0, 5),
    [rows],
  );

  const statusChip = React.useMemo(() => {
    if (!data) return null;
    const total = (sync ? sync.universeTotal : data.universeTotal).toLocaleString("en-IN");
    const detail = [
      sync ? `${sync.liveQuoted.toLocaleString("en-IN")} with live price feeds` : `${data.withQuotes.toLocaleString("en-IN")} with live price feeds`,
      sync && sync.dormantListed > 0 ? `${sync.dormantListed.toLocaleString("en-IN")} BSE-only companies (no live feed available)` : null,
      `${total} securities in total`,
      `last refreshed ${timeAgo(data.fetchedAt)}`,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <span
        className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-13 text-term-subtle"
        title={detail}
      >
        {total} securities · prices fresh {timeAgo(data.fetchedAt)}
      </span>
    );
  }, [data, sync]);

  const th = (label: string, key?: LiveSortKey, className?: string, term?: string) => (
    <th
      className={cn(
        "sticky top-0 z-10 whitespace-nowrap border-b border-term-border bg-term-surface px-3 py-3 text-left text-11 font-semibold uppercase tracking-wider text-term-faint",
        key && "cursor-pointer select-none hover:text-term-fg",
        className,
      )}
      onClick={
        key
          ? () => {

              if (sort === key) {
                setSortDir((d) => (d === "asc" ? "desc" : "asc"));
              } else {
                setSort(key);
                setSortDir(key === "name" || key === "sector" ? "asc" : key === "pe" ? "asc" : "desc");
              }
            }
          : undefined
      }
      aria-sort={key && sort === key ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
      title={key ? `${term ? `${term} — ` : ""}Sort by ${label}${sort === key ? ` (${sortDir === "asc" ? "ascending" : "descending"}) — click to flip` : ""}` : term}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {key && sort === key &&
          (sortDir === "asc" ? (
            <ArrowUp className="h-3 w-3 text-teal-500" />
          ) : (
            <ArrowDown className="h-3 w-3 text-teal-500" />
          ))}
      </span>
    </th>
  );

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={
          <span className="relative flex h-3 w-3">
            {auto && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />}
            <span className={cn("relative inline-flex h-3 w-3 rounded-full", auto ? "bg-emerald-500" : "bg-term-faint")} />
          </span>
        }
        plain="Every stock on the NSE and BSE with its live price and today's move — click a row for the full company report."
        title="Live Market"
        subtitle={
          "Covers every listed security on the NSE and BSE — most have live price feeds; BSE-only companies without a feed honestly show “—” instead of an estimate. Prices are as fresh as the last refresh; with auto-refresh on, the table updates itself every 45 seconds."
        }
        help="One table for the whole listed market — NSE mainboard, SME and BSE-only companies. Clicking a row opens that company's live report (the full research report when the engine's financials exist). Companies marked “No live feed” have no price source, so they show “—”, never a guess. The status chip next to the buttons shows how fresh the prices are."
        actions={
          <>
            {statusChip}
            {syncChip}
            <button
              type="button"
              onClick={() => setAuto((a) => !a)}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                auto
                  ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                  : "border-term-border text-term-subtle hover:border-term-border-strong hover:text-term-fg",
              )}
              aria-pressed={auto}
              title={auto ? "Auto-refresh is on — the table reloads every 45 seconds. Click to pause." : "Auto-refresh is paused. Click to reload the table every 45 seconds."}
            >
              {auto ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {auto ? "Auto-refresh every 45s" : "Auto-refresh paused"}
            </button>
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={refreshing}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              title="Reload the prices now"
            >
              <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
              Refresh
            </button>
          </>
        }
      />

      {(gainers.length > 0 || losers.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          <FadeIn delay={0.03} className="min-w-0 rounded-lg border border-term-border bg-term-surface p-4">
            <div className="mb-2 flex items-center gap-2 text-13 font-semibold text-emerald-700 dark:text-emerald-300">
              <TrendingUp className="h-4 w-4" /> Top gainers (this page)
            </div>
            <div className="space-y-1">
              {gainers.map((r) => (
                <MoverRow key={r.ticker} r={r} onOpen={onOpenStock} />
              ))}
            </div>
          </FadeIn>
          <FadeIn delay={0.09} className="min-w-0 rounded-lg border border-term-border bg-term-surface p-4">
            <div className="mb-2 flex items-center gap-2 text-13 font-semibold text-rose-700 dark:text-rose-300">
              <TrendingDown className="h-4 w-4" /> Top losers (this page)
            </div>
            <div className="space-y-1">
              {losers.map((r) => (
                <MoverRow key={r.ticker} r={r} onOpen={onOpenStock} />
              ))}
            </div>
          </FadeIn>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex h-9 min-w-45 flex-1 items-center sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-term-faint" />
          <input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search ticker or company…"
            className="h-9 w-full rounded-md border border-input bg-term-inset pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-label="Search stocks"
          />
        </label>
        <select
          value={sector}
          onChange={(e) => {
            setSector(e.target.value);
            setPage(0);
          }}

          className="h-9 w-full min-w-0 flex-1 truncate rounded-md border border-input bg-term-inset px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label="Filter by sector"
        >
          <option value="">All sectors</option>
          {(data?.sectors ?? []).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <span className="ml-auto text-13 tabular-nums text-term-subtle">
          {total.toLocaleString("en-IN")} matches
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-term-border bg-term-surface p-2">
        <div className="flex items-center rounded-md border border-term-border bg-term-inset p-1" role="group" aria-label="Company size filter">
          <span className="hidden px-2 text-12 text-term-faint lg:inline">Size</span>
          {(["", "LARGE", "MID", "SMALL"] as const).map((c) => (
            <button
              key={c || "all"}
              type="button"
              onClick={() => {
                setCap(c);
                setPage(0);
              }}
              className={cn(
                "min-h-8 rounded-md px-3 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                cap === c ? "bg-term-sel/70 text-term-fg" : "text-term-subtle hover:text-term-fg",
              )}
              aria-pressed={cap === c}
              title={c === "" ? "Companies of every size" : c === "LARGE" ? "Large companies only" : c === "MID" ? "Mid-size companies only" : "Small companies only"}
            >
              {c === "" ? "All" : c === "LARGE" ? "Large" : c === "MID" ? "Mid" : "Small"}
            </button>
          ))}
        </div>
        <div className="flex items-center rounded-md border border-term-border bg-term-inset p-1" role="group" aria-label="Security type filter">
          <span className="hidden px-2 text-12 text-term-faint lg:inline">Type</span>
          {([
            ["stock", "Stocks"],
            ["etf", "ETFs"],
            ["", "All"],
          ] as const).map(([m, label]) => (
            <button
              key={m || "all"}
              type="button"
              onClick={() => {
                setTypeF(m);
                setPage(0);
              }}
              className={cn(
                "min-h-8 rounded-md px-3 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                typeF === m ? "bg-term-sel/70 text-term-fg" : "text-term-subtle hover:text-term-fg",
              )}
              aria-pressed={typeF === m}
              title={
                m === "stock"
                  ? sync
                    ? `${sync.stocks.toLocaleString("en-IN")} listed stocks`
                    : "listed stocks"
                  : m === "etf"
                    ? sync
                      ? `${sync.etfs.toLocaleString("en-IN")} exchange-traded funds`
                      : "exchange-traded funds"
                    : "stocks + ETFs"
              }
            >
              {label}
              {sync ? (
                <span className="ml-1 text-term-faint tabular-nums">
                  {(m === "stock" ? sync.stocks : m === "etf" ? sync.etfs : sync.universeTotal).toLocaleString("en-IN")}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex items-center rounded-md border border-term-border bg-term-inset p-1" role="group" aria-label="Movers filter">
          <span className="hidden px-2 text-12 text-term-faint lg:inline">Show</span>
          {([
            ["all", "All"],
            ["gainers", "Gainers"],
            ["losers", "Losers"],
            ["active", "Most active"],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMovers(m);
                setPage(0);
              }}
              className={cn(
                "min-h-8 rounded-md px-3 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                movers === m ? "bg-term-sel/70 text-term-fg" : "text-term-subtle hover:text-term-fg",
              )}
              aria-pressed={movers === m}
              title={
                m === "all"
                  ? "Every security (no move filter)"
                  : m === "gainers"
                    ? "Only today's gainers"
                    : m === "losers"
                      ? "Only today's losers"
                      : "Only the most-traded securities"
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <SectionCard num={null} title="" className="!p-0 overflow-hidden">
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-13 text-rose-700 dark:text-rose-300">
            <span>Couldn't load live prices — the saved data is untouched.</span>
            <button
              className="inline-flex h-9 items-center rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              onClick={() => void load(true)}
            >
              Retry
            </button>
          </div>
        )}
        {loading && !data ? (
          <div className="flex h-40 items-center justify-center gap-2 text-13 text-term-subtle">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading live prices…
          </div>
        ) : (
          <div className="max-h-[65vh] overflow-auto" style={{ scrollbarWidth: "thin" }}>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  {th("Stock", "name")}
                  {th("Sector", "sector")}
                  {th("Price", "price", "text-right", "Last traded price")}
                  {th("Change", "change", "text-right", "Today's percentage move")}
                  {th("Size (₹ Cr)", "mcap", "text-right", "Market cap — the company's total value in crore rupees")}
                  {th("P/E", "pe", "text-right", "Price-to-earnings ratio — price divided by the last 12 months' profit per share")}
                  {th("52-week range", "w52pos", "hidden md:table-cell", "Where today's price sits between the 52-week low and high")}
                  {th("Volume", "volume", "hidden lg:table-cell text-right", "Shares traded today")}
                  {th("Paper", undefined, "text-right", "Paper-trade this stock at its live price — virtual money, real price")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const pos = rangePos(r.price, r.week52High, r.week52Low);
                  return (
                    <tr
                      key={r.ticker}
                      onClick={() => onOpenStock(r.ticker)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onOpenStock(r.ticker);
                      }}
                      tabIndex={0}
                      role="button"
                      aria-label={`Open live dossier for ${r.name}`}
                      className="cursor-pointer border-b border-term-border/60 transition-colors hover:bg-term-wash/5 focus:bg-term-wash/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-term-fg">{r.ticker}</span>
                          {r.exchange ? (
                            <span
                              className={cn(
                                "rounded-md px-1.5 py-0.5 text-12 font-semibold",
                                r.exchange === "BSE"
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                  : "bg-teal-500/15 text-teal-700 dark:text-teal-300",
                              )}
                              title={`${r.exchange} listing`}
                            >
                              {r.exchange}
                            </span>
                          ) : null}
                          {r.sme ? (
                            <span
                              className="rounded-md bg-orange-500/15 px-1.5 py-0.5 text-12 font-semibold text-orange-700 dark:text-orange-300"
                              title="Listed on the NSE Emerge (SME) segment — small and medium enterprises"
                            >
                              SME
                            </span>
                          ) : null}
                          {r.type === "etf" ? (
                            <span className="rounded-md bg-term-inset px-1.5 py-0.5 text-12 font-semibold text-term-subtle" title="Exchange-traded fund">
                              ETF
                            </span>
                          ) : null}
                          {r.noFeed ? (
                            <span
                              className="rounded-md border border-dashed border-term-faint px-1.5 py-0.5 text-12 font-semibold text-term-subtle"
                              title={`BSE-listed company${r.bseCode ? ` ${r.bseCode}` : ""} with no live price feed from any accessible source (NSE/BSE APIs are blocked from this server). Shown so every listed security stays visible — never an estimated price.`}
                            >
                              No live feed
                            </span>
                          ) : null}
                        </div>
                        <div className="max-w-55 truncate text-13 text-term-subtle" title={r.name}>
                          {r.name}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-term-muted">
                        <span className="hidden text-13 sm:inline">{r.sector === "Unclassified" ? "—" : r.sector}</span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">{fmtPrice(r.price)}</td>
                      <td className={cn("px-3 py-3 text-right font-mono tabular-nums font-semibold", changeTone(r.changePct))}>
                        {fmtPct(r.changePct, 2, true)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{mcapStr(r.marketCapCr)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">
                        {r.pe != null && r.pe > 0 ? fmtNum(r.pe, 1) : "—"}
                      </td>
                      <td className="hidden px-3 py-3 md:table-cell">
                        {pos != null ? (
                          <div className="flex items-center gap-2" title={`52-week range: ₹${fmtNum(r.week52Low)} – ₹${fmtNum(r.week52High)} — today's price sits ${Math.round(pos)}% of the way up`}>
                            <div className="relative h-2 w-16 overflow-hidden rounded-full bg-term-inset">
                              <div
                                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-rose-500/70 to-emerald-500/70"
                                style={{ width: `${Math.max(3, pos)}%` }}
                              />
                            </div>
                            <span className="text-12 tabular-nums text-term-subtle">{Math.round(pos)}%</span>
                          </div>
                        ) : (
                          <span className="text-term-faint">—</span>
                        )}
                      </td>
                      <td className="hidden px-3 py-3 text-right font-mono text-13 tabular-nums text-term-subtle lg:table-cell">
                        {r.volume != null ? fmtNum(r.volume, 0) : "—"}
                      </td>
                      <td className="px-2 py-3 text-right">
                        {onPaperTrade ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPaperTrade(r.ticker, r.price ?? null);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                            title={`Paper-trade ${r.name} at its live price — opens the Paper Trading ticket pre-filled with ₹${r.price ?? "—"}`}
                          >
                            <Coins className="h-3 w-3" aria-hidden /> Paper
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && !loading && (
                  <tr>
                    <td colSpan={8} className="px-3 py-8 text-center text-13 text-term-subtle">
                      {data && data.universeTotal === 0 ? (
                        <span className="inline-flex flex-col items-center gap-3">
                          <span>No stocks are saved yet.</span>
                          <span className="text-13 text-term-faint">Press Refresh to load them — or use the full data fetch in Settings.</span>
                          <button
                            type="button"
                            onClick={() => void load(true)}
                            disabled={refreshing}
                            className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
                          >
                            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} aria-hidden />
                            {refreshing ? "Loading…" : "Refresh now"}
                          </button>
                        </span>
                      ) : (
                        <>No stocks match these filters — try clearing the search or picking a different sector.</>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <FpiSectorPanel className="mt-4" />
      <OfficialCrosscheckPanel className="mt-4" />

      {pageCount > 1 && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border px-3 text-13 text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" /> Previous
          </button>
          <span className="text-13 tabular-nums text-term-subtle">
            Page {page + 1} of {pageCount}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            disabled={page >= pageCount - 1}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border px-3 text-13 text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            Next <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

function MoverRow({ r, onOpen }: { r: UniverseRowLite; onOpen: (t: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(r.ticker)}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-term-wash/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
    >
      <span className="w-20 shrink-0 truncate font-mono text-13 font-semibold text-term-fg">{r.ticker}</span>
      <span className={cn("w-16 shrink-0 text-right font-mono text-13 tabular-nums font-semibold", changeTone(r.changePct))}>
        {fmtPct(r.changePct, 2, true)}
      </span>
      <span className="min-w-0 flex-1 truncate text-12 text-term-subtle" title={r.name}>{r.name}</span>
    </button>
  );
}
