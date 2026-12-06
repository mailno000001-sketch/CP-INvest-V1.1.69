"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { fmtCr, fmtX, fmtPct, fmtPrice } from "@/lib/format";
import { Rocket, RefreshCw, ExternalLink, TrendingUp, Search, ArrowUpDown, BadgeCheck } from "lucide-react";
import { Badge, ScoreBar, SkeletonRows, Stat, WhyExpander, fmtSweep, fmtSourceDomain } from "./ui-bits";
import { ViewHeader } from "./view-header";

interface IpoLifecycleOut {
  status: "UPCOMING" | "OPEN" | "CLOSED·AWAITING LISTING" | "LISTED" | "UNKNOWN";
  openInDays: number | null;
  listsInDays: number | null;
  daysSinceListing: number | null;
}

interface IpoScorePillarOut {
  label: string;
  score: number | null;
  max: number;
  why: string;
}

interface IpoRow {
  id: string;
  rank: number;
  companyName: string;
  ticker: string | null;
  status: string;
  lifecycle: IpoLifecycleOut;
  score: number | null;
  pillars: IpoScorePillarOut[];
  announcedDateKey: string | null;
  openDateKey: string | null;
  closeDateKey: string | null;
  listingDateKey: string | null;
  allotmentDateKey: string | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  priceBandLow: number | null;
  priceBandHigh: number | null;
  lotSize: number | null;
  subscriptionX: number | null;
  gmpRs: number | null;
  listingGainPct: number | null;
  cutoffPrice: number | null;
  listingClose: number | null;
  ipoScore: number | null;
  category: string | null;
  sector: string | null;
  exchange: string | null;
  notes: string | null;
  source: string;
  sourceUrl: string | null;
  deepQueued: boolean;
  lastSweptAt: string | null;
}

interface IpoStatsOut {
  total: number;
  openNow: number;
  upcoming: number;
  listedThisMonth: number;
  avgSubscriptionX: number | null;
  medianListingGainPct: number | null;
  bestListing: { companyName: string; listingGainPct: number | null } | null;
  worstListing: { companyName: string; listingGainPct: number | null } | null;
  byCategory: Array<{ category: string; count: number }>;
}

interface IpoResponse {
  rows?: IpoRow[];
  stats?: IpoStatsOut;
  lastSweepAt?: string | null;
  sweepStale?: boolean;
  schedule?: { armed?: boolean; slots?: string[]; nextRunAt?: string | null; inFlight?: boolean };
  error?: string;
}

type StatusFilter = "" | "upcoming" | "open" | "closed" | "listed";
type CategoryFilter = "" | "mainboard" | "sme";

const STATUS_CHIPS: Array<{ key: StatusFilter; label: string }> = [
  { key: "", label: "All" },
  { key: "upcoming", label: "Upcoming" },
  { key: "open", label: "Open" },
  { key: "closed", label: "Awaiting listing" },
  { key: "listed", label: "Listed" },
];

const CATEGORY_CHIPS: Array<{ key: CategoryFilter; label: string }> = [
  { key: "", label: "All" },
  { key: "mainboard", label: "Mainboard" },
  { key: "sme", label: "SME" },
];

function lifecycleLabel(status: string): string {
  if (status === "UPCOMING") return "Upcoming";
  if (status === "OPEN") return "Open";
  if (status === "CLOSED·AWAITING LISTING") return "Awaiting listing";
  if (status === "LISTED") return "Listed";
  return status;
}

const SORT_OPTIONS: Array<{ key: string; label: string }> = [
  { key: "date", label: "Milestone date" },
  { key: "score", label: "IPO score" },
  { key: "subscription", label: "Subscription ×" },
  { key: "gmp", label: "GMP ₹" },
  { key: "listingGain", label: "Listing gain %" },
  { key: "size", label: "Issue size ₹" },
  { key: "company", label: "Company A-Z" },
  { key: "sector", label: "Sector A-Z" },
  { key: "category", label: "Category (mainboard/SME)" },
];

const LIFECYCLE_TONE: Record<string, string> = {
  UPCOMING: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  OPEN: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "CLOSED·AWAITING LISTING": "border-term-border-strong bg-term-inset text-term-muted",
  LISTED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  UNKNOWN: "border-term-border-strong bg-term-inset text-term-faint",
};

function fmtKey(key: string | null): string {
  if (!key) return "—";
  const d = Date.parse(`${key}T00:00:00Z`);
  if (Number.isNaN(d)) return key;
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

function countdown(r: IpoRow): string | null {
  const lc = r.lifecycle;
  if (lc.status === "UPCOMING") {
    if (lc.openInDays != null) return lc.openInDays <= 1 ? "opens tomorrow" : `opens in ${lc.openInDays}d`;
    if (lc.listsInDays != null) return lc.listsInDays <= 1 ? "lists tomorrow" : `lists in ${lc.listsInDays}d`;
    return "announced — dates awaited";
  }
  if (lc.status === "OPEN") {
    if (lc.listsInDays != null) return `closes soon · lists in ${lc.listsInDays}d`;
    return "subscription open";
  }
  if (lc.status === "CLOSED·AWAITING LISTING") {
    if (lc.listsInDays != null) return lc.listsInDays <= 1 ? "lists tomorrow" : `lists in ${lc.listsInDays}d`;
    return "closed · listing date awaited";
  }
  if (lc.status === "LISTED") {
    if (lc.daysSinceListing != null) return lc.daysSinceListing <= 0 ? "listed today" : `listed ${lc.daysSinceListing}d ago`;
    return "listed";
  }
  return null;
}

function scoreBarTone(score: number | null): string {
  if (score == null) return "bg-term-border-strong";
  if (score >= 70) return "bg-emerald-500";
  if (score >= 50) return "bg-teal-500";
  if (score >= 35) return "bg-amber-500";
  return "bg-rose-500";
}

export function IpoView({ onOpen, onMethodology }: { onOpen: (ticker: string) => void; onMethodology?: () => void }) {
  const [rows, setRows] = React.useState<IpoRow[] | null>(null);
  const [stats, setStats] = React.useState<IpoStatsOut | null>(null);
  const [lastSweepAt, setLastSweepAt] = React.useState<string | null>(null);
  const [schedule, setSchedule] = React.useState<{ armed?: boolean; slots?: string[]; nextRunAt?: string | null } | null>(null);
  const [status, setStatus] = React.useState<StatusFilter>("");
  const [category, setCategory] = React.useState<CategoryFilter>("");
  const [search, setSearch] = React.useState("");
  const [sort, setSort] = React.useState("date");
  const [dir, setDir] = React.useState<"asc" | "desc">("desc");
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);

  const loadReqRef = React.useRef(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    const req = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);

    const qs = new URLSearchParams({ sort, dir, limit: "250" });
    if (status) qs.set("status", status);
    if (category) qs.set("category", category);
    if (search.trim()) qs.set("search", search.trim());
    fetch(`/api/ipo?${qs.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: IpoResponse) => {
        if (req !== loadReqRef.current) return;
        setRows(d.rows ?? []);
        setStats(d.stats ?? null);
        setLastSweepAt(d.lastSweepAt ?? null);
        setSchedule(d.schedule ?? null);
      })
      .catch((e: Error) => {
        if (req !== loadReqRef.current) return;
        setRows([]);
        setLoadError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false);
      });
  }, [status, category, search, sort, dir]);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const sweep = React.useCallback(() => {
    if (sweeping) return;
    setSweeping(true);
    setSweepNote("Sweeping the live IPO news flow…");
    fetch("/api/ipo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    })
      .then((r) => r.json())
      .then(
        (d: {
          searches?: number;
          candidates?: number;
          created?: number;
          updated?: number;
          listedToday?: number;
          deepQueued?: number;
          llm?: string;
          error?: string;
          rateLimited?: boolean;
        }) => {
          if (d.error && !d.rateLimited) setSweepNote(`Sweep failed — ${d.error}`);
          else if (d.rateLimited) setSweepNote("Sweep rate-limited (1-hour interval) — try again in a little while.");
          else
            setSweepNote(
              `${d.searches ?? 0} searches · ${d.created ?? 0} new · ${d.updated ?? 0} updated · ${d.listedToday ?? 0} newly listed · ${d.deepQueued ?? 0} queued for full analysis`,
            );
          load();
        },
      )
      .catch(() => setSweepNote("Sweep failed — network error"))
      .finally(() => setSweeping(false));
  }, [sweeping, load]);

  const s = stats;
  const scheduleLabel = schedule?.slots?.join(" + ") || "20:00 IST";

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Rocket className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="New companies entering the market, scored on 4 pillars — each gets the full research automatically once it lists."
        title="IPO Tracker"
        subtitle="New mainboard and SME IPOs, discovered automatically every day at 20:00 IST — lifecycle, disclosed facts, the 4-pillar IPO score and the ranking; listed companies get the full engine analysis automatically."
        help="New IPOs are found automatically — announced → open → listed. Once listed, the company's full engine analysis (ranking and full study) becomes available. Subscription, grey premium and listing gain are all based on disclosed data; undisclosed values show as “—”, never a guess."
        onMethodology={onMethodology}
        actions={
          <>
            <span
              className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 py-2 text-13 text-term-subtle"
              title="The automatic check runs daily at 20:00 IST — the stamp shows the last completed one"
            >
              <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-500" />
              Checked daily {scheduleLabel} · last sweep {fmtSweep(lastSweepAt)}
            </span>
            <button
              type="button"
              onClick={sweep}
              disabled={sweeping}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Read the live IPO news now (the automatic check runs daily at 20:00 IST)"
            >
              {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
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

      {s && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="IPOs tracked" value={s.total.toLocaleString("en-IN")} sub={`${s.upcoming} upcoming`} />
          <Stat label="Open now" value={String(s.openNow)} sub="subscription live" />
          <Stat label="Upcoming" value={String(s.upcoming)} sub="announced · not yet open" />
          <Stat label="Listed this month" value={String(s.listedThisMonth)} sub="IST calendar month" />
          <Stat
            label="Avg subscription"
            value={fmtX(s.avgSubscriptionX)}
            sub={s.avgSubscriptionX != null ? "disclosed rows only" : "no data yet"}
          />
          <Stat
            label="Median listing gain"
            value={fmtPct(s.medianListingGainPct, 1, true)}
            sub={
              s.bestListing?.companyName
                ? `best: ${s.bestListing.companyName.length > 18 ? `${s.bestListing.companyName.slice(0, 18)}…` : s.bestListing.companyName}`
                : "listed rows only"
            }
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lifecycle status filter">
          {STATUS_CHIPS.map((c) => {
            const on = status === c.key;
            const n =
              c.key === "" ? s?.total ?? 0 : c.key === "open" ? s?.openNow ?? 0 : c.key === "upcoming" ? s?.upcoming ?? 0 : null;
            return (
              <button
                key={c.key || "all"}
                type="button"
                onClick={() => setStatus(c.key)}
                aria-pressed={on}
                title={
                  c.key === "closed"
                    ? "Closed subscription, listing date awaited"
                    : c.key === "listed"
                      ? "Listing day passed"
                      : undefined
                }
                className={cn(
                  "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  on
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border-strong text-term-subtle hover:text-term-fg",
                )}
              >
                {c.label}
                {n != null && n > 0 && <span className="ml-1 opacity-70">{n}</span>}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Category filter">
          {CATEGORY_CHIPS.map((c) => {
            const on = category === c.key;
            return (
              <button
                key={c.key || "all"}
                type="button"
                onClick={() => setCategory(c.key)}
                aria-pressed={on}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  on
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border-strong text-term-subtle hover:text-term-fg",
                )}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Sort key">
          <ArrowUpDown className="ml-1 h-3 w-3 text-term-faint" aria-hidden />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort IPOs by"
            className="h-9 rounded-md border-0 bg-term-bg px-2 text-13 text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setDir((d) => (d === "asc" ? "desc" : "asc"))}
            title={dir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
            aria-label={`Sort direction: ${dir}`}
            className="rounded-md px-2 py-1 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {dir === "asc" ? "Asc ↑" : "Desc ↓"}
          </button>
        </div>

        <div className="relative min-w-0 flex-1 sm:max-w-56">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Company / notes…"
            aria-label="Search IPOs"
            className="h-9 w-full rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
      </div>

      <div className="min-w-0">
        {loading || rows == null ? (
          <SkeletonRows rows={6} ariaLabel="Reading the IPO tracker" />
        ) : loadError ? (
          <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the IPO tracker</p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              The request failed ({loadError}). Saved IPO rows are untouched — this is a reading problem, not a data problem.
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
            <Rocket className="mx-auto h-8 w-8 text-term-faint" />
            <p className="mt-3 text-sm font-medium text-term-muted">No IPOs in this filter yet</p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              The tracker reads the live IPO news automatically every day (20:00 IST) — or press “Sweep now” to read it
              immediately. Undisclosed fields show “—”, never guesses. After the first sweep, announced → open → listed
              IPOs appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
            <div className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1.05fr)_92px_minmax(0,1.6fr)] gap-2 border-b border-term-border bg-term-inset/40 px-3 py-2 text-12 font-semibold text-term-faint md:grid">
              <span>Company</span>
              <span>Dates</span>
              <span>Price band · Size</span>
              <span title="Subscription = how many times the IPO was applied for; grey premium = the unofficial market price before listing">Subscription · Grey premium</span>
              <span title="The first-day gain or loss versus the issue price — only known after listing">Listing gain</span>
              <span title="The engine's own 0-100 score across 4 pillars, and the rank among all tracked IPOs">IPO score /100 · Rank</span>
            </div>
            <ul className="max-h-[65vh] divide-y divide-term-border/60 overflow-y-auto scrollbar">
              {rows.map((r) => (
                <li key={r.id} className="transition-colors hover:bg-term-inset/40">
                  <IpoRowCard r={r} onOpen={onOpen} />
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-term-border bg-term-inset/30 px-3 py-2">
              <span className="text-13 text-term-faint">
                {rows.length.toLocaleString("en-IN")} IPOs shown · rank = position among all tracked IPOs (fresh score; ones without enough data last)
              </span>
              <span className="text-12 text-term-faint" title="Last completed sweep + next automatic slot (IST)">
                last sweep {fmtSweep(lastSweepAt)}
                {schedule?.nextRunAt ? ` · next auto ${fmtSweep(schedule.nextRunAt)}` : ""}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function IpoRowCard({ r, onOpen }: { r: IpoRow; onOpen: (ticker: string) => void }) {
  const lc = r.lifecycle;
  const cd = countdown(r);
  const scoredPillars = r.pillars.filter((p) => p.score != null);
  const missingPillars = r.pillars.filter((p) => p.score == null);

  return (
    <div className="grid gap-x-2 gap-y-1.5 px-3 py-3 md:grid-cols-[minmax(0,2.4fr)_minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1.05fr)_92px_minmax(0,1.6fr)] md:items-start">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-md border px-2 py-1 text-12 font-bold",
              LIFECYCLE_TONE[lc.status] ?? LIFECYCLE_TONE.UNKNOWN,
            )}
            title={lc.status}
          >
            {lifecycleLabel(lc.status)}
          </span>
          <button
            type="button"
            onClick={() => r.ticker && onOpen(r.ticker)}
            disabled={!r.ticker}
            className={cn(
              "text-xs font-semibold underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              r.ticker
                ? "text-term-fg hover:text-teal-600 dark:hover:text-teal-300"
                : "cursor-default text-term-muted no-underline",
            )}
            title={r.ticker ? `Open ${r.companyName} dossier` : "Company not yet listed / ticker unknown"}
          >
            {r.companyName}
          </button>
          {r.ticker ? (
            <span className="font-mono text-12 text-term-faint">{r.ticker}</span>
          ) : (
            <span className="rounded-md border border-term-border-strong px-1 text-12 text-term-faint" title="Ticker not known yet — it appears at listing">
              no ticker yet
            </span>
          )}
          {r.category && (
            <Badge
              className={cn(
                r.category === "sme"
                  ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-term-border-strong bg-term-inset text-term-muted",
              )}
              title={r.category === "sme" ? "Listed on the SME exchange" : "Mainboard IPO"}
            >
              {r.category === "sme" ? "SME" : r.category === "mainboard" ? "Mainboard" : r.category}
            </Badge>
          )}
          {r.exchange && <span className="text-13 text-term-faint">{r.exchange}</span>}
          {r.deepQueued && (
            <span
              className="inline-flex items-center gap-1 text-13 text-teal-700 dark:text-teal-300"
              title="Listed — the full analysis and ranking will run automatically"
            >
              <BadgeCheck className="h-4 w-4" aria-hidden />
              full analysis queued
            </span>
          )}
        </div>
        {r.ticker && (
          <button
            type="button"
            onClick={() => onOpen(r.ticker as string)}
            className="mt-1 inline-flex min-h-9 items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            title="Open the full research report"
          >
            Open research
          </button>
        )}
        {cd && <p className="mt-1 text-13 text-term-subtle">{cd}</p>}
      </div>

      <div className="min-w-0 space-y-1 text-13">
        <DateLine label="Opens" keyv={r.openDateKey} />
        <DateLine label="Closes" keyv={r.closeDateKey} />
        <DateLine label="Lists" keyv={r.listingDateKey} />
        <DateLine label="Allotment" keyv={r.allotmentDateKey} dim />
      </div>

      <div className="min-w-0 space-y-1 text-13">
        <p className="text-term-muted">
          <span className="text-term-faint">Price band </span>
          {r.priceBandLow != null && r.priceBandHigh != null ? (
            <span className="font-mono text-term-fg">
              ₹{r.priceBandLow.toLocaleString("en-IN")}–{r.priceBandHigh.toLocaleString("en-IN")}
            </span>
          ) : r.cutoffPrice != null ? (
            <span className="font-mono text-term-fg">cutoff {fmtPrice(r.cutoffPrice)}</span>
          ) : (
            <span className="text-term-faint" title="Price band not disclosed">
              —
            </span>
          )}
        </p>
        <p className="text-term-muted">
          <span className="text-term-faint">Size </span>
          <span className="font-mono text-term-fg">{fmtCr(r.issueSizeCr, { compact: true })}</span>
          {r.freshIssueCr != null && <span className="font-mono text-term-faint"> · fresh {fmtCr(r.freshIssueCr, { compact: true })}</span>}
        </p>
        {r.lotSize != null && (
          <p className="text-term-muted">
            <span className="text-term-faint">Lot </span>
            <span className="font-mono">{r.lotSize.toLocaleString("en-IN")}</span>
          </p>
        )}
        {r.sector && (
          <p className="truncate text-term-faint" title={r.sector}>
            {r.sector}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-1 text-13">
        <p className="text-term-muted" title="How many times the IPO was applied for">
          <span className="text-term-faint">Subscription </span>
          {r.subscriptionX != null ? (
            <span className="font-mono font-semibold text-term-fg">{fmtX(r.subscriptionX)}</span>
          ) : (
            <span className="text-term-faint" title="Subscription not disclosed yet">
              —
            </span>
          )}
        </p>
        <p className="text-term-muted" title="Grey premium — the unofficial market price before listing">
          <span className="text-term-faint">Grey premium </span>
          {r.gmpRs != null ? (
            <span className={cn("font-mono font-semibold", r.gmpRs < 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
              ₹{r.gmpRs.toLocaleString("en-IN")}
            </span>
          ) : (
            <span className="text-term-faint" title="Grey-market premium not reported">
              —
            </span>
          )}
        </p>
      </div>

      <div className="min-w-0 text-13">
        {r.listingGainPct != null ? (
          <span className={cn("font-mono font-semibold", r.listingGainPct < 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
            {fmtPct(r.listingGainPct, 1, true)}
          </span>
        ) : (
          <span className="text-term-faint" title="Only scored after the listing">
            —
          </span>
        )}
      </div>

      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-13 font-semibold text-term-fg" title={`Saved sweep score: ${r.ipoScore ?? "—"} (recomputed on every touch)`}>
            {r.score != null ? `${r.score}/100` : "—"}
          </span>
          <span className="text-12 text-term-faint" title="Rank among all tracked IPOs (fresh score; ones without enough data last)">
            #{r.rank}
          </span>
        </div>
        <ScoreBar score={r.score ?? 0} max={100} toneClass={scoreBarTone(r.score)} />
        <WhyExpander
          label="Why?"
          why={`Score = ${scoredPillars.length}/4 disclosed pillars rescaled to /100 (missing pillars are never guessed — ${
            r.score != null ? "honest partial score" : "insufficient data → no score"
          }). Each pillar is 0-25 and cites its own numbers:`}
          evidence={scoredPillars.map((p) => `${p.label} ${p.score}/${p.max} — ${p.why}`)}
          missing={missingPillars.map((p) => `${p.label} (${p.why.replace(/—.*/, "").trim()})`)}
        />
        {r.notes && (
          <p className="mt-1 line-clamp-2 text-13 leading-relaxed text-term-faint" title={r.notes}>
            {r.notes}
          </p>
        )}
        <p className="mt-1 text-12 text-term-faint" title={`${r.source} · swept ${fmtSweep(r.lastSweptAt)}`}>
          Source: {fmtSourceDomain(r.source)}
          {r.sourceUrl && (
            <>
              {" · "}
              <a
                href={safeExternalHref(r.sourceUrl)}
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
  );
}

function DateLine({ label, keyv, dim }: { label: string; keyv: string | null; dim?: boolean }) {
  return (
    <p className={cn("text-term-muted", dim && "text-term-faint")}>
      <span className={cn("text-term-faint", dim && "text-term-faint")}>{label} </span>
      {keyv ? <span className="font-mono tabular-nums">{fmtKey(keyv)}</span> : <span className="text-term-faint">—</span>}
    </p>
  );
}
