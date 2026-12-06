"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { RefreshCw, Search, ChevronLeft, ChevronRight, ExternalLink, Megaphone, ArrowUpNarrowWide, ArrowDownNarrowWide } from "lucide-react";
import { SkeletonRows, fmtSourceDomain } from "./ui-bits";
import { ViewHeader } from "./view-header";

interface AnnouncementRow {
  id: string;
  ticker: string;
  companyName: string;
  dateKey: string;
  occurredAt: string;
  category: string;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
}

const CATEGORIES: { key: string; label: string; tone: string }[] = [
  { key: "all", label: "All", tone: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" },
  { key: "result", label: "Results", tone: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" },
  { key: "order", label: "Order wins", tone: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  { key: "insider", label: "Insider trades", tone: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  { key: "voting", label: "AGM/EGM votes", tone: "border-violet-500/40 bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  { key: "corporate-action", label: "Corporate actions", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  { key: "ipo", label: "IPOs", tone: "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300" },
  { key: "move", label: "Big moves", tone: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  { key: "52w", label: "52-week", tone: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" },
  { key: "plan", label: "Plans", tone: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300" },
  { key: "regulatory", label: "Regulatory", tone: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300" },
  { key: "news", label: "News", tone: "border-term-border-strong bg-term-inset text-term-subtle" },
];

const CAT_TONE: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.tone]));
const CAT_LABEL: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));

type AnnSortKey = "date" | "company" | "category" | "title" | "ticker";
type AnnSortDir = "asc" | "desc";

const ANN_SORTS: { key: AnnSortKey; label: string; defDir: AnnSortDir; hint: string }[] = [
  { key: "date", label: "Date", defDir: "desc", hint: "Newest announcements first (default feed order)" },
  { key: "company", label: "Company", defDir: "asc", hint: "Company name A→Z" },
  { key: "ticker", label: "Ticker", defDir: "asc", hint: "Exchange ticker A→Z" },
  { key: "category", label: "Category", defDir: "asc", hint: "Category groups — results → orders → insider → AGM/EGM votes → corp actions → plans → regulatory → IPOs → moves → 52-week → news; newest within each" },
  { key: "title", label: "Title", defDir: "asc", hint: "Headline A→Z" },
];

const CAT_GROUP: Record<string, number> = {
  result: 0,
  order: 1,
  insider: 2,
  voting: 3,
  "corporate-action": 4,
  plan: 5,
  regulatory: 6,
  ipo: 7,
  move: 8,
  "52w": 9,
  news: 10,
};

function annTime(a: AnnouncementRow): number {
  const t = new Date(a.occurredAt).getTime();
  if (!Number.isNaN(t)) return t;
  const d = new Date(a.dateKey).getTime();
  return Number.isNaN(d) ? 0 : d;
}

function sortAnnouncements(rows: AnnouncementRow[], key: AnnSortKey, dir: AnnSortDir): AnnouncementRow[] {
  if (key === "date" && dir === "desc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "company") d = a.companyName.localeCompare(b.companyName, "en") * sign;
    else if (key === "ticker") d = a.ticker.localeCompare(b.ticker, "en") * sign;
    else if (key === "title") d = a.title.localeCompare(b.title, "en") * sign;
    else if (key === "category") d = ((CAT_GROUP[a.category] ?? 10) - (CAT_GROUP[b.category] ?? 10)) * sign;
    else d = (annTime(a) - annTime(b)) * sign;
    if (d !== 0) return d;
    const dt = annTime(b) - annTime(a);
    if (dt !== 0) return dt;
    return a.ticker.localeCompare(b.ticker, "en") || a.id.localeCompare(b.id);
  });
}

function fmtDay(dateKey: string, occurredAt: string): string {
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
}

export function AnnouncementsView({ onOpen }: { onOpen: (ticker: string) => void }) {
  const [rows, setRows] = React.useState<AnnouncementRow[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [todayCount, setTodayCount] = React.useState(0);
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  const [category, setCategory] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [annSortKey, setAnnSortKey] = React.useState<AnnSortKey>("date");
  const [annSortDir, setAnnSortDir] = React.useState<AnnSortDir>("desc");

  const loadReqRef = React.useRef(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const pageSize = 50;

  const load = React.useCallback(() => {
    const req = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);
    const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (category !== "all") qs.set("category", category);
    if (search.trim()) qs.set("search", search.trim());
    fetch(`/api/announcements?${qs.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: { rows?: AnnouncementRow[]; total?: number; todayCount?: number; categoryCounts?: Record<string, number> }) => {
        if (req !== loadReqRef.current) return;
        setRows(d.rows ?? []);
        setTotal(d.total ?? 0);
        setTodayCount(d.todayCount ?? 0);
        setCounts(d.categoryCounts ?? {});
      })
      .catch((e: Error) => {
        if (req !== loadReqRef.current) return;
        setRows([]);
        setLoadError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false);
      });
  }, [category, search, page]);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  React.useEffect(() => setPage(1), [category, search]);

  const pickAnnSort = (k: AnnSortKey) => {
    if (k === annSortKey) {
      setAnnSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setAnnSortKey(k);
    setAnnSortDir(ANN_SORTS.find((s) => s.key === k)?.defDir ?? "desc");
  };

  const sortedRows = React.useMemo(
    () => sortAnnouncements(rows ?? [], annSortKey, annSortDir),
    [rows, annSortKey, annSortDir],
  );

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Megaphone className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Important company announcements — results, big orders, buybacks, regulator filings — found automatically every day."
        title="Announcements"
        subtitle="The market-wide feed: results posted, IPO listings, order wins, insider deals, corporate actions, 52-week extremes and big moves — with a source link on every row."
        help="This feed fills from the daily research pass (18:45 IST): earnings shifts, IPOs, 52-week extremes and big moves across the whole market, plus news on the companies you watch (orders, plans, regulatory items, insider buying-selling, corporate actions). Every row carries a source + link; clicking a company opens its report."
        actions={
          <>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search company / title…"
                aria-label="Search announcements"
                className="h-9 w-44 rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-48"
              />
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              title="Reload the feed"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <span
          className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 py-2 text-13 text-term-subtle"
          title="Announcements saved by today's daily pass"
        >
          <Megaphone className="h-4 w-4 text-teal-700 dark:text-teal-500" />
          {todayCount} today · {total.toLocaleString("en-IN")} in total
        </span>
        {CATEGORIES.map((c) => {
          const on = category === c.key;
          const n = c.key === "all" ? total : (counts[c.key] ?? 0);
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setCategory(c.key)}
              aria-pressed={on}
              title={c.key === "all" ? "Every announcement" : `Only ${c.label.toLowerCase()} announcements`}
              className={cn(
                "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                on ? c.tone : "border-term-border-strong text-term-subtle hover:text-term-fg",
              )}
            >
              {c.label}{n > 0 ? <span className="ml-1 opacity-70 tabular-nums">{n}</span> : ""}
            </button>
          );
        })}
        <div
          className="flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
          role="group"
          aria-label="Sort announcements"
        >
          <span className="ml-1 text-12 font-medium text-term-faint" aria-hidden>
            Sort by
          </span>
          {ANN_SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => pickAnnSort(s.key)}
              aria-pressed={annSortKey === s.key}
              title={s.hint}
              className={cn(
                "min-h-8 rounded-md px-2 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                annSortKey === s.key
                  ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                  : "text-term-subtle hover:text-term-fg",
              )}
            >
              {s.label}
              {annSortKey === s.key && (annSortDir === "asc" ? " ↑" : " ↓")}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setAnnSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            aria-label={annSortDir === "asc" ? "Sort direction ascending — switch to descending" : "Sort direction descending — switch to ascending"}
            title={annSortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {annSortDir === "asc" ? (
              <ArrowUpNarrowWide className="h-4 w-4" aria-hidden />
            ) : (
              <ArrowDownNarrowWide className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {rows == null || loading ? (
        <SkeletonRows rows={5} ariaLabel="Reading today's announcement feed" />
      ) : loadError ? (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
          <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the announcement feed</p>
          <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
            The request failed ({loadError}). The announcements already saved in the app are untouched — this is a
            reading problem, not a data problem.
          </p>
          <button
            type="button"
            onClick={() => load()}
            className="mt-4 inline-flex h-9 items-center rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
          >
            Retry
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
          <Megaphone className="mx-auto h-8 w-8 text-term-faint" />
          <p className="mt-3 text-sm font-medium text-term-muted">No announcements in this filter yet</p>
          <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
            The feed fills automatically every day (the daily research pass at 18:45 IST): earnings shifts, IPO listings,
            52-week extremes and big moves market-wide — plus order wins, plans and regulatory news for the companies
            you watch.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
          <ul className="divide-y divide-term-border/60">
            {sortedRows.map((a) => (
              <li
                key={a.id}
                className="flex items-start gap-3 px-3 py-3 transition-colors hover:bg-term-inset/40"
              >
                <span className={cn("mt-1 shrink-0 rounded-md border px-2 py-1 text-13 font-semibold", CAT_TONE[a.category] ?? CAT_TONE.news)} title={CAT_LABEL[a.category] ?? a.category}>
                  {CAT_LABEL[a.category] ?? a.category}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <button
                      type="button"
                      onClick={() => onOpen(a.ticker)}
                      className="font-semibold text-term-fg underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                      title={`Open ${a.companyName} report`}
                    >
                      {a.companyName}
                    </button>
                    <span className="font-mono text-12 text-term-faint">{a.ticker}</span>
                    <span className="text-13 text-term-faint">{fmtDay(a.dateKey, a.occurredAt)}</span>
                  </div>
                  <p className="mt-1 text-13 text-term-muted">{a.title}</p>
                  {a.snippet && <p className="mt-1 line-clamp-2 text-13 leading-relaxed text-term-faint">{a.snippet}</p>}
                  <p className="mt-1 text-13 text-term-faint" title={a.source}>
                    Source: {fmtSourceDomain(a.source)}
                    {a.url && (
                      <>
                        {" · "}
                        <a
                          href={a.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-md text-teal-600 underline decoration-dotted underline-offset-2 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                        >
                          link <ExternalLink className="h-3 w-3" />
                        </a>
                      </>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-term-border bg-term-inset/30 px-3 py-2">
            <span className="text-13 tabular-nums text-term-faint">
              Page {page} of {pages} · {total.toLocaleString("en-IN")} announcements
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-term-border-strong text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                disabled={page >= pages}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-term-border-strong text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
