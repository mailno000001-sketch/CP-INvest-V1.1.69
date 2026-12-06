"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { fmtCr } from "@/lib/format";
import { Users, RefreshCw, ExternalLink, TrendingUp, ArrowUpRight, Info, ArrowUpNarrowWide, ArrowDownNarrowWide, History } from "lucide-react";
import { SkeletonRows, Stat, Badge, fmtSweep, fmtDay, fmtSourceDomain, useTrackerSweep } from "./ui-bits";
import { ViewHeader } from "./view-header";

interface InsiderTrade {
  id: string;
  ticker: string | null;
  companyName: string;
  person: string;
  role: string | null;
  type: string;
  valueCr: number | null;
  sharesLakh: number | null;
  dateKey: string;
  occurredAt: string;
  title: string;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  significance: string;

  grade?: "STRONG" | "MODERATE" | "ROUTINE" | "WARNING" | "UNKNOWN";
  gradeWeight?: number;
  gradeReasons?: string[];
}

interface CompanyQuality {
  ticker: string | null;
  companyName: string;
  netQualityScore: number | null;
  summary: string;
}

interface NetScore {
  ticker: string;
  companyName: string;
  trades: number;
  buys: number;
  sells: number;
  score: number;
  label: string;
  why: string;

  seniorityScore?: number;
  seniorityLabel?: string;
  seniorityWhy?: string;
}

interface InsiderResponse {
  trades?: InsiderTrade[];
  stats?: { total: number; buys: number; sells: number; netValueCr: number | null; last7d: number };
  netScores?: NetScore[];

  quality?: CompanyQuality[];
  lastSweepAt?: string | null;
  sweepStale?: boolean;
  schedule?: { dailyPass?: string; rateLimitMs?: number; lastSweepAt?: string | null; inFlight?: boolean };

  backfill?: {
    doneMonths: number;
    pendingMonths: number;
    oldestPending: string | null;
    newestPending: string | null;
    lastRunAt: string;
    persistedTotal: number;
  };
  error?: string;
}

const DAY_CHIPS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
  { days: 1095, label: "3 years" },
];

const TYPE_TONE: Record<string, string> = {
  BUY: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  SELL: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

const SIG_TONE: Record<string, string> = {
  MATERIAL: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  NOTABLE: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

const GRADE_TONE: Record<string, string> = {
  STRONG: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  MODERATE: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  ROUTINE: "border-term-border bg-term-inset text-term-faint",
  WARNING: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  UNKNOWN: "border-term-border-strong bg-term-inset text-term-faint",
};

type TradeSortKey = "date" | "value" | "company" | "direction" | "person" | "shares" | "significance";
type TradeSortDir = "asc" | "desc";

const TRADE_SORTS: { key: TradeSortKey; label: string; defDir: TradeSortDir; hint: string }[] = [
  { key: "date", label: "Date", defDir: "desc", hint: "Newest disclosures first (default feed order)" },
  { key: "value", label: "Value", defDir: "desc", hint: "₹ value disclosed — undisclosed deals always sort last, never treated as small" },
  { key: "shares", label: "Shares", defDir: "desc", hint: "Quantity in lakh shares — undisclosed always sorts last" },
  { key: "significance", label: "Signal", defDir: "desc", hint: "How big the trade is versus the company's size (Material first, then Notable)" },
  { key: "company", label: "Company", defDir: "asc", hint: "Company name A→Z" },
  { key: "direction", label: "Type", defDir: "asc", hint: "Buys first, then sells" },
  { key: "person", label: "Person", defDir: "asc", hint: "Insider / promoter name A→Z" },
];

function tradeTime(t: InsiderTrade): number {
  const ts = new Date(t.occurredAt).getTime();
  if (!Number.isNaN(ts)) return ts;
  const dk = new Date(t.dateKey).getTime();
  return Number.isNaN(dk) ? 0 : dk;
}

function sortInsiderTrades(rows: InsiderTrade[], key: TradeSortKey, dir: TradeSortDir): InsiderTrade[] {
  if (key === "date" && dir === "desc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  const buyRank = (t: InsiderTrade): number => {
    const u = t.type?.toUpperCase() ?? "";
    return u === "BUY" ? 0 : u === "SELL" ? 1 : 2;
  };
  const sigRank = (t: InsiderTrade): number => (t.significance === "MATERIAL" ? 0 : t.significance === "NOTABLE" ? 1 : 2);
  const cmpNumNullsLast = (a: number | null, b: number | null): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "value") d = cmpNumNullsLast(a.valueCr, b.valueCr);
    else if (key === "shares") d = cmpNumNullsLast(a.sharesLakh, b.sharesLakh);
    else if (key === "significance") d = (sigRank(a) - sigRank(b)) * sign;
    else if (key === "company") d = a.companyName.localeCompare(b.companyName, "en") * sign;
    else if (key === "person") d = a.person.localeCompare(b.person, "en") * sign;
    else if (key === "direction") d = (buyRank(a) - buyRank(b)) * sign;
    else d = (tradeTime(a) - tradeTime(b)) * sign;
    if (d !== 0) return d;
    const dt = tradeTime(b) - tradeTime(a);
    if (dt !== 0) return dt;
    const tickCmp = (a.ticker ?? "\uFFFF").localeCompare(b.ticker ?? "\uFFFF", "en");
    return tickCmp !== 0 ? tickCmp : a.id.localeCompare(b.id);
  });
}

function ConvictionBar({ score }: { score: number }) {
  const clamped = Math.max(-100, Math.min(100, score));
  const width = Math.abs(clamped) / 2;
  const positive = clamped >= 0;
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-term-inset" role="presentation">
      <div className="absolute left-1/2 top-0 h-full w-px bg-term-border-strong" aria-hidden />
      <div
        className={cn("absolute top-0 h-full rounded-full", positive ? "bg-emerald-500/80" : "bg-rose-500/80")}
        style={positive ? { left: "50%", width: `${width}%` } : { right: "50%", width: `${width}%` }}
      />
    </div>
  );
}

export function InsiderTradesView({
  onOpenTicker,
  dataVersion,
  onMethodology,
}: {
  onOpenTicker: (ticker: string) => void;
  dataVersion: number;
  onMethodology?: () => void;
}) {
  const [data, setData] = React.useState<InsiderResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [days, setDays] = React.useState(90);
  const [typeFilter, setTypeFilter] = React.useState<"" | "BUY" | "SELL">("");
  const [tradeSortKey, setTradeSortKey] = React.useState<TradeSortKey>("date");
  const [tradeSortDir, setTradeSortDir] = React.useState<TradeSortDir>("desc");

  const loadReqRef = React.useRef(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    const req = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);

    fetch(`/api/insider?days=${days}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: InsiderResponse) => {
        if (req !== loadReqRef.current) return;
        setData(d);
      })
      .catch((e: Error) => {
        if (req !== loadReqRef.current) return;
        setData({ trades: [], stats: { total: 0, buys: 0, sells: 0, netValueCr: null, last7d: 0 }, netScores: [] });
        setLoadError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false);
      });
  }, [days]);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load, dataVersion]);

  const { sweeping, sweepNote, sweep } = useTrackerSweep(
    "/api/insider",
    "Checking the latest insider disclosures…",
    load,
  );

  const stats = data?.stats;
  const pickTradeSort = (k: TradeSortKey) => {
    if (k === tradeSortKey) {
      setTradeSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setTradeSortKey(k);
    setTradeSortDir(TRADE_SORTS.find((s) => s.key === k)?.defDir ?? "desc");
  };
  const trades = React.useMemo(
    () => (data?.trades ?? []).filter((t) => (typeFilter ? t.type === typeFilter : true)),
    [data, typeFilter],
  );

  const sortedTrades = React.useMemo(
    () => sortInsiderTrades(trades, tradeSortKey, tradeSortDir),
    [trades, tradeSortKey, tradeSortDir],
  );
  const netScores = data?.netScores ?? [];

  const qualityByTicker = React.useMemo(() => {
    const m = new Map<string, CompanyQuality>();
    for (const q of data?.quality ?? []) {
      if (q.ticker) m.set(q.ticker, q);
    }
    return m;
  }, [data]);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Users className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Promoters buying or selling their own company's shares — a hint of confidence from the people who know it best."
        title="Insider Trades"
        subtitle="Promoter and insider buying and selling (the regulatory share-dealing disclosures), collected automatically every day at 18:45 IST."
        help="A genuine open-market purchase by a promoter is read as a management confidence signal; selling is NOT automatically negative (tax, ESOP and estate reasons exist) — read the filing before concluding. Net conviction = value-weighted buying minus selling (−100 to +100). Every trade carries a source link."
        onMethodology={onMethodology}
        actions={
          <>
            <span
              className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 py-2 text-13 text-term-subtle"
              title="The automatic check runs daily at 18:45 IST — the stamp shows the last completed one"
            >
              <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-500" />
              Checked daily 18:45 IST · last sweep {fmtSweep(data?.lastSweepAt ?? null)}
            </span>
            <button
              type="button"
              onClick={sweep}
              disabled={sweeping}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Read the latest insider disclosures now"
            >
              {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
              {sweeping ? "Sweeping…" : "Sweep now"}
            </button>
          </>
        }
      />

      {sweepNote && (
        <p className="rounded-md border border-term-border bg-term-inset/60 px-3 py-2 text-13 text-term-subtle" role="status">
          {sweepNote}
        </p>
      )}

      {data?.backfill && (
        <p
          className={cn(
            "rounded-md border px-3 py-2 text-13",
            data.backfill.pendingMonths > 0
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
          )}
          title="One SWEEP NOW click drains ALL pending history months — each month is searched once, never repeated"
        >
          <History className="mr-1 inline h-4 w-4" aria-hidden />
          History backfill (3-year window):{" "}
          {data.backfill.pendingMonths > 0
            ? `${data.backfill.doneMonths} month(s) fetched · ${data.backfill.pendingMonths} still pending (${data.backfill.oldestPending} → ${data.backfill.newestPending}) — press “Sweep now” to fetch them`
            : `${data.backfill.doneMonths} month(s) fetched — full window covered${data.backfill.persistedTotal > 0 ? ` · ${data.backfill.persistedTotal} historical row(s) landed via the backfill` : ""}`}
        </p>
      )}

      {stats && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={`Trades (${days} days)`} value={stats.total.toLocaleString("en-IN")} sub={`${stats.last7d} in the last 7 days`} />
          <Stat label="Buys vs sells" value={`${stats.buys} / ${stats.sells}`} sub="disclosed deals" />
          <Stat
            label="Net value"
            value={stats.netValueCr != null ? fmtCr(stats.netValueCr, { compact: true }) : "—"}
            sub={
              stats.netValueCr != null
                ? "buys − sells (₹ cr, disclosed)"
                : stats.total > 0
                  ? "some deals don't disclose ₹ — the net stays honest"
                  : "no trades in this window"
            }
          />
          <Stat label="Net conviction" value={netScores.length.toLocaleString("en-IN")} sub="companies with the strongest scores (top 20)" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Window">
          {DAY_CHIPS.map((c) => (
            <button
              key={c.days}
              type="button"
              onClick={() => setDays(c.days)}
              aria-pressed={days === c.days}
              className={cn(
                "min-h-9 rounded-md px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                days === c.days ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "text-term-subtle hover:text-term-fg",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Trade type">
          {([["", "All"], ["BUY", "Buy"], ["SELL", "Sell"]] as const).map(([k, label]) => (
            <button
              key={k || "all"}
              type="button"
              onClick={() => setTypeFilter(k as "" | "BUY" | "SELL")}
              aria-pressed={typeFilter === k}
              className={cn(
                "min-h-9 rounded-md px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                typeFilter === k
                  ? k === "BUY"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : k === "SELL"
                      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      : "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                  : "text-term-subtle hover:text-term-fg",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
          role="group"
          aria-label="Sort insider trades"
        >
          <span className="ml-1 text-12 font-medium text-term-faint" aria-hidden>
            Sort by
          </span>
          {TRADE_SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => pickTradeSort(s.key)}
              aria-pressed={tradeSortKey === s.key}
              title={s.hint}
              className={cn(
                "min-h-9 rounded-md px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                tradeSortKey === s.key
                  ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                  : "text-term-subtle hover:text-term-fg",
              )}
            >
              {s.label}
              {tradeSortKey === s.key && (tradeSortDir === "asc" ? " ↑" : " ↓")}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setTradeSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            aria-label={tradeSortDir === "asc" ? "Sort direction ascending — switch to descending" : "Sort direction descending — switch to ascending"}
            title={tradeSortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
            className="inline-flex min-h-9 items-center rounded-md px-3 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {tradeSortDir === "asc" ? (
              <ArrowUpNarrowWide className="h-4 w-4" aria-hidden />
            ) : (
              <ArrowDownNarrowWide className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          {loading || data == null ? (
            <SkeletonRows rows={6} ariaLabel="Reading the insider trades tracker" />
          ) : loadError ? (
            <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the insider tracker</p>
              <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
                The request failed ({loadError}). Saved trades are untouched — this is a reading problem, not a data problem.
              </p>
              <button
                type="button"
                onClick={() => load()}
                className="mt-4 inline-flex h-9 items-center rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              >
                Retry
              </button>
            </div>
          ) : trades.length === 0 ? (
            <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
              <Users className="mx-auto h-8 w-8 text-term-faint" />
              <p className="mt-3 text-sm font-medium text-term-muted">No insider trades in this window yet</p>
              <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
                The tracker reads insider disclosures automatically every day (18:45 IST) — or press “Sweep now”. Companies
                that could not be matched to a listed company appear with an “unresolved” marker — never a fabrication.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <ul className="max-h-168 divide-y divide-term-border/60 overflow-y-auto scrollbar">
                {sortedTrades.map((t) => (
                  <li key={t.id} className="px-3 py-3 transition-colors hover:bg-term-inset/40">
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-1 inline-flex shrink-0 items-center rounded-md border px-2 py-1 text-13 font-bold",
                          TYPE_TONE[t.type?.toUpperCase()] ?? "border-term-border-strong bg-term-inset text-term-muted",
                        )}
                        title={`${t.type === "BUY" ? "Purchase" : t.type === "SELL" ? "Sale" : t.type} — exactly as disclosed in the insider filing`}
                      >
                        {t.type === "BUY" ? "Buy" : t.type === "SELL" ? "Sell" : t.type}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <button
                            type="button"
                            onClick={() => t.ticker && onOpenTicker(t.ticker)}
                            disabled={!t.ticker}
                            className={cn(
                              "text-xs font-semibold underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                              t.ticker ? "text-term-fg hover:text-teal-600 dark:hover:text-teal-300" : "cursor-default text-term-muted no-underline",
                            )}
                            title={t.ticker ? `Open ${t.companyName} dossier` : "Company not resolved to the research universe"}
                          >
                            {t.companyName}
                          </button>
                          {t.ticker ? (
                            <span className="font-mono text-12 text-term-faint">{t.ticker}</span>
                          ) : (
                            <span className="rounded-md border border-term-border-strong px-1 text-12 text-term-faint" title="Could not be matched to a listed company">
                              unresolved
                            </span>
                          )}
                          <span className="text-13 text-term-faint">{fmtDay(t.dateKey, t.occurredAt)}</span>
                          {t.grade ? (
                            <Badge
                              className={GRADE_TONE[t.grade] ?? GRADE_TONE.UNKNOWN}
                              title={`${t.grade} (weight ${t.gradeWeight ?? 0} in the graded net) — ${t.gradeReasons?.join(" · ") || "inside the size bands"}. Graded by the insider-signal-quality engine: buys count more when large vs the company's size, small routine sells count less, and 2+ insiders buying within 30 days (cluster) count extra.`}
                            >
                              {t.grade.charAt(0) + t.grade.slice(1).toLowerCase()}
                            </Badge>
                          ) : null}
                          {t.significance === "MATERIAL" || t.significance === "NOTABLE" ? (
                            <Badge className={SIG_TONE[t.significance]} title={`How big the trade is versus the company's size: ${t.significance === "MATERIAL" ? "material" : "notable"}`}>
                              {t.significance === "MATERIAL" ? "Material" : "Notable"}
                            </Badge>
                          ) : (
                            <span className="text-12 text-term-faint" title="Signal not assessable yet — the company's size is not on file">
                              signal —
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-13 text-term-muted">
                          {t.person}
                          {t.role ? <span className="text-term-faint"> · {t.role}</span> : null}
                          {t.sharesLakh != null && (
                            <span className="font-mono text-13 text-term-faint"> · {t.sharesLakh} lakh shares</span>
                          )}
                          {t.valueCr != null && (
                            <span className="font-mono text-13 font-semibold text-term-fg"> · {fmtCr(t.valueCr, { compact: true })}</span>
                          )}
                        </p>
                        <p className="mt-1 text-13 text-term-faint" title={t.source}>
                          Source: {fmtSourceDomain(t.source)}
                          {t.sourceUrl && (
                            <>
                              {" · "}
                              <a
                                href={safeExternalHref(t.sourceUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 dark:text-teal-300 dark:hover:text-teal-400"
                              >
                                link <ExternalLink className="h-3 w-3" />
                              </a>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="border-t border-term-border bg-term-inset/30 px-3 py-2">
                <span className="text-13 text-term-faint">
                  {trades.length.toLocaleString("en-IN")} trades shown{stats ? ` · ${stats.total.toLocaleString("en-IN")} in window` : ""}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
            <div className="flex items-center gap-2 border-b border-term-border px-3 py-2">
              <TrendingUp className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              <h2 className="text-13 font-semibold text-term-subtle">Net conviction ({days} days)</h2>
              <span
                className="ml-auto inline-flex items-center gap-1 text-12 text-term-faint"
                title={`Score = value-weighted insider buying minus selling over the last ${days} days (−100 = all selling, +100 = all buying). S = the same window seniority-weighted — promoter trades count full weight, directors 0.75, officers 0.5, others 0.25.`}
              >
                <Info className="h-3 w-3" /> −100 to +100
              </span>
            </div>
            <p className="border-b border-term-border px-3 py-2 text-13 leading-snug text-term-faint">
              Buying minus selling by value — above the middle line means insiders are net buyers. The S chip is the
              seniority-weighted reading of the same window (promoter trades count full weight).
            </p>
            {loading ? (
              <div className="space-y-3 p-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-4 animate-pulse rounded-md bg-term-inset" style={{ animationDelay: `${-i * 150}ms` }} />
                ))}
              </div>
            ) : netScores.length === 0 ? (
              <p className="px-3 py-6 text-center text-13 text-term-faint">No conviction scores yet — the daily check builds them.</p>
            ) : (
              <ul className="max-h-168 divide-y divide-term-border/60 overflow-y-auto scrollbar">
                {netScores.map((n) => {
                  const q = qualityByTicker.get(n.ticker);
                  return (
                  <li key={n.ticker} className="px-3 py-3 transition-colors hover:bg-term-inset/40">
                    <div className="flex items-baseline gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenTicker(n.ticker)}
                        className="min-w-0 flex-1 truncate text-left text-13 font-semibold text-term-fg underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                        title={`Open ${n.companyName} report`}
                      >
                        {n.companyName}
                      </button>
                      <span className="shrink-0 font-mono text-12 text-term-faint">{n.ticker}</span>
                      {q && q.netQualityScore !== null && (
                        <span
                          className={cn(
                            "shrink-0 rounded-md border px-1 py-1 font-mono text-12 font-semibold tabular-nums",
                            q.netQualityScore >= 1
                              ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : q.netQualityScore <= -1
                                ? "border-rose-600/50 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                : "border-term-border bg-term-inset text-term-faint",
                          )}
                          title={`Graded net quality ${q.netQualityScore > 0 ? "+" : ""}${q.netQualityScore.toFixed(2)} of ±3 — ${q.summary}. This is the exact number the 12-month prediction's insider term reads (each trade graded by size vs the company + cluster buying, not raw ₹ value).`}
                        >
                          Q {q.netQualityScore > 0 ? "+" : ""}{q.netQualityScore.toFixed(1)}
                        </span>
                      )}
                      {n.seniorityScore != null && (
                        <span
                          className={cn(
                            "shrink-0 rounded-md border px-1 py-1 font-mono text-12 font-semibold tabular-nums",
                            n.seniorityScore >= 30
                              ? "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                              : n.seniorityScore <= -30
                                ? "border-orange-600/50 bg-orange-500/10 text-orange-700 dark:text-orange-300"
                                : "border-term-border bg-term-inset text-term-faint",
                          )}
                          title={`Seniority-weighted net score ${n.seniorityScore > 0 ? "+" : ""}${n.seniorityScore} of −100..+100 — the same insider window weighted by WHO traded: promoter trades count full weight, directors 0.75, officers 0.5, others 0.25. ${n.seniorityLabel ?? ""}. ${n.seniorityWhy ?? ""}`}
                        >
                          S {n.seniorityScore > 0 ? "+" : ""}{n.seniorityScore}
                        </span>
                      )}
                      <span
                        className={cn(
                          "shrink-0 font-mono text-13 font-bold tabular-nums",
                          n.score >= 30 ? "text-emerald-700 dark:text-emerald-300" : n.score <= -30 ? "text-rose-700 dark:text-rose-300" : "text-term-subtle",
                        )}
                        title={n.why}
                      >
                        {n.score > 0 ? "+" : ""}{n.score}
                      </span>
                    </div>
                    <div className="mt-2">
                      <ConvictionBar score={n.score} />
                    </div>
                    <p className="mt-1 text-12 text-term-faint">
                      {n.label} · {n.buys} buys / {n.sells} sells
                      <button
                        type="button"
                        onClick={() => onOpenTicker(n.ticker)}
                        className="ml-1 inline-flex items-center gap-1 rounded-md text-teal-700 transition-colors hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                        title="Open report"
                        aria-label={`Open the report for ${n.companyName}`}
                      >
                        <ArrowUpRight className="h-3 w-3" aria-hidden />
                      </button>
                    </p>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>
          <p className="mt-2 px-1 text-12 leading-relaxed text-term-faint">
            This is one conviction signal — never the only reason. Selling can be for tax, ESOP or estate reasons; see
            the full reasoning in the info tooltip on each score.
          </p>
        </div>
      </div>
    </div>
  );
}
