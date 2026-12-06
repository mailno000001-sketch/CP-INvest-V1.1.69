"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct } from "@/lib/format";
import {
  PackageCheck,
  RefreshCw,
  Search,
  ExternalLink,
  TrendingUp,
  Crown,
  Filter,
  CalendarClock,
  AlertTriangle,
  BarChart3,
  Gauge,
  ArrowUpRight,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  History,
  FileSearch,
} from "lucide-react";
import { SkeletonRows, Stat, Badge, DetailMetric, fmtSweep, fmtDay, fmtSourceDomain } from "./ui-bits";
import { ViewHeader } from "./view-header";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

interface EventImpactHorizonDto {
  days: number;
  close: number | null;
  pctChange: number | null;
  benchmarkPctChange: number | null;
  excessPct: number | null;
}

interface EventImpactStudyDto {
  ok: boolean;
  impacts?: Array<{
    event: { kind: string; id: string; label: string };
    baseDateKey: string | null;
    baseClose: number | null;
    horizons: EventImpactHorizonDto[];
    note: string | null;
  }>;
  baseRates?: Array<{
    kind: string;
    events: number;
    horizons: Array<{ days: number; samples: number; medianExcessPct: number | null; hitRateExcess: number | null }>;
  }>;
  error?: string;
}

function PriceAfterSection({ win }: { win: OrderWinRow }) {
  const [study, setStudy] = React.useState<EventImpactStudyDto | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const winId = win.id;
  const ticker = win.ticker;

  const reqIdRef = React.useRef(0);

  React.useEffect(() => {
    const my = ++reqIdRef.current;
    if (!ticker) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    fetch(`/api/event-impact?ticker=${encodeURIComponent(ticker)}`)
      .then((r) => r.json())
      .then((d: EventImpactStudyDto) => {
        if (reqIdRef.current !== my) return;
        if (d.error) setError(d.error);
        else setStudy(d);
      })
      .catch(() => {
        if (reqIdRef.current !== my) return;
        setError("Event study failed — network error");
      })
      .finally(() => {
        if (reqIdRef.current === my) setLoading(false);
      });
  }, [ticker, winId]);

  const mine = study?.impacts?.find((i) => i.event.id === `order:${winId}`) ?? null;

  return (
    <section aria-labelledby="imp-price-after">
      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="imp-price-after">Price after the order (event study)</span>
      </h3>
      <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
        {!ticker ? (
          <p className="text-13 leading-relaxed text-term-faint">
            This order's company is not resolved to the live universe yet — the next sweep's heal pass re-resolves stored rows
            (SWEEP NOW runs it). Without a ticker there is no price series to study — never guessed.
          </p>
        ) : loading ? (
          <p className="text-13 text-term-faint">Studying the price after the order…</p>
        ) : error ? (
          <p className="text-13 text-rose-600 dark:text-rose-400">{error}</p>
        ) : !mine || mine.baseClose == null ? (
          <p className="text-13 leading-relaxed text-term-faint">
            {mine?.note ?? "No stored price history for this company yet — open the company once (or run FETCH ALL DATA) and the study fills."}
          </p>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {mine.horizons.map((h) => (
                <DetailMetric
                  key={h.days}
                  label={`+${h.days}d`}
                  value={h.pctChange != null ? `${h.pctChange > 0 ? "+" : ""}${h.pctChange.toFixed(1)}%` : "—"}
                  sub={
                    h.excessPct != null
                      ? `vs Nifty ${h.excessPct > 0 ? "+" : ""}${h.excessPct.toFixed(1)}%`
                      : h.pctChange != null
                        ? "no benchmark window"
                        : "in the future"
                  }
                  tone={
                    h.pctChange == null
                      ? undefined
                      : h.pctChange > 0
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-700 dark:text-rose-300"
                  }
                />
              ))}
            </div>
            <p className="text-12 text-term-faint">
              Base close ₹{mine.baseClose.toFixed(1)} on {mine.baseDateKey} (the last close on or before the order date).
              Horizons in the future stay — (never extrapolated).
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

interface OrderWinRow {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  occurredAt: string;

  importedAt?: string | null;
  valueCr: number | null;
  clientName: string | null;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  valueToMcapPct: number | null;

  executionMonths: number | null;
  dueOn: string | null;
  monthsRemaining: number | null;
  status: string;

  completedAt?: string | null;
  completionNote?: string | null;
  completionSourceUrl?: string | null;
}

interface TopCompany {
  ticker: string | null;
  companyName: string;
  sector: string | null;
  marketCapCr: number | null;
  totalValueCr: number;
  count: number;
  lastDateKey: string;
  totalVsMcapPct: number | null;
}

interface TrackerStats {
  count: number;
  totalValueCr: number;
  todayCount: number;
  largestCr: number | null;
  largestTitle: string | null;
  unresolvedCount: number;
  byDay: Array<{ dateKey: string; totalCr: number; count: number }>;
  topCompanies: TopCompany[];
  topSectors: Array<{ sector: string; totalValueCr: number; count: number }>;
  statusCounts: { executing: number; dueSoon: number; overdue: number; periodUnknown: number; completed?: number };
}

interface CompanyTimeline {
  wins: number;
  completed: number;
  totalValueCr: number | null;
  firstDate: string | null;
  lastDate: string | null;
  received: string | null;
  clients: string[];
  latestCompletion: { dateKey: string; note: string } | null;
}

interface TrackerResponse {
  rows?: OrderWinRow[];
  stats?: TrackerStats;
  sectors?: string[];
  lastSweepAt?: string | null;
  sweepStale?: boolean;
  schedule?: { armed?: boolean; slots?: string[]; nextRunAt?: string | null };
  timeline?: CompanyTimeline | null;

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

interface ImpactTimeline {
  receivedOn: string;
  dueOn: string | null;
  monthsTotal: number | null;
  monthsElapsed: number | null;
  monthsRemaining: number | null;
  status: string;
  statusWhy: string;
}

interface ImpactBefore {
  latestFiscalYear: string | null;
  revenueLatestCr: number | null;
  patLatestCr: number | null;
  netMarginPct: number | null;
  ebitdaMargin5yPct: number | null;
  revenueCagr3yPct: number | null;
  revenueCagr5yPct: number | null;
  patCagr3yPct: number | null;
  roceLatestPct: number | null;
  debtEquity: number | null;
  dsoDays: number | null;
  growthTrend: string;
  growthTrendWhy: string;
  fiscalYearsAvailable: number;
}

interface ImpactSize {
  orderValueCr: number | null;
  orderToRevenuePct: number | null;
  orderToMcapPct: number | null;
  significance: string;
  significanceWhy: string;
}

interface ImpactEstimate {
  executionYears: number | null;
  annualRevenueFromOrderCr: number | null;
  annualRevenueUpliftPct: number | null;
  estimatedAnnualPatCr: number | null;
  estimatedPatUpliftPct: number | null;
  cumulativePatCr: number | null;
  note: string;
}

interface GrowthYear {
  yearOffset: number;
  revenueWithoutOrderCr: number | null;
  revenueWithOrderCr: number | null;
  upliftPct: number | null;
}

interface GrowthScenario {
  name: string;
  assumptions: string[];
  years: GrowthYear[];
}

interface ImpactGrowth {
  baseCagrPct: number | null;
  scenarios: GrowthScenario[];
  verdict: string;
  honesty: string[];
}

interface ImpactResult {
  companyName: string;
  ticker: string | null;
  clientName: string | null;
  timeline: ImpactTimeline;
  before: ImpactBefore | null;
  beforeWhy: string;
  size: ImpactSize;
  impact: ImpactEstimate;
  growth: ImpactGrowth;
  riskNotes: string[];
  honestyNotes: string[];
  verdict: string;
}

interface ImpactResponse {
  impact?: ImpactResult;
  concentration?: { topClients?: { name: string; share: number }[]; hhi?: number | null; note?: string } | null;
  order?: {
    id: string;
    title: string;
    snippet: string | null;
    url: string | null;
    source: string;
    dateKey: string;
    valueCr: number | null;
    clientName: string | null;
  };
  company?: { name: string; sector: string | null; industry: string | null; exchanges: string | null; description: string | null; hasFundamentals: boolean } | null;
  live?: { price: number | null; marketCapCr: number | null };
  error?: string;
}

const RANGES: { days: number; label: string }[] = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
  { days: 1095, label: "3 years" },
];

type SortKey = "date" | "value" | "ratio" | "completion" | "due" | "company" | "status" | "client" | "sector";
type SortDir = "asc" | "desc";

const SORT_OPTIONS: { key: SortKey; label: string; natural: SortDir }[] = [
  { key: "date", label: "Order date (newest)", natural: "desc" },
  { key: "value", label: "Order size ₹", natural: "desc" },
  { key: "ratio", label: "Order size % of m-cap", natural: "desc" },
  { key: "completion", label: "Completion date", natural: "desc" },
  { key: "due", label: "Due date", natural: "desc" },
  { key: "company", label: "Company A→Z", natural: "asc" },
  { key: "client", label: "Client A→Z", natural: "asc" },
  { key: "sector", label: "Sector A→Z", natural: "asc" },
  { key: "status", label: "Status", natural: "asc" },
];

function importedDayDiff(occurredAt: string, importedAt?: string | null): number | null {
  if (!importedAt) return null;
  const a = new Date(occurredAt).getTime();
  const b = new Date(importedAt).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor(b / 86_400_000) - Math.floor(a / 86_400_000);
}

function statusBadge(status: string): { label: string; cls: string; icon: typeof CalendarClock; title: string } {
  switch (status) {
    case "COMPLETED":
      return { label: "Completed", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", icon: PackageCheck, title: "The company disclosed that the order is complete" };
    case "EXECUTING":
      return { label: "Executing", cls: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300", icon: CalendarClock, title: "Inside the disclosed execution window" };
    case "DUE SOON":
      return { label: "Due soon", cls: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300", icon: AlertTriangle, title: "The disclosed deadline is close" };
    case "OVERDUE":
      return { label: "Overdue", cls: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300", icon: AlertTriangle, title: "Past the disclosed deadline" };
    default:
      return { label: "Period unknown", cls: "border-term-border-strong bg-term-inset text-term-faint", icon: CalendarClock, title: "The company did not disclose how long the order takes to execute — no deadline can be derived (never guessed)" };
  }
}

function significanceBadge(significance: string): { label: string; cls: string } {
  if (significance === "VERY SIGNIFICANT") return { label: "Very significant", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (significance === "SIGNIFICANT") return { label: "Significant", cls: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" };
  if (significance === "MODERATE") return { label: "Moderate", cls: "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  return { label: significance, cls: "border-term-border-strong bg-term-inset text-term-faint" };
}

function ratioBadge(pct: number | null): { label: string; cls: string; title: string } | null {
  if (pct == null) return null;
  const t = "Order value ÷ market cap — how big the order is next to the whole company";
  if (pct >= 20) return { label: `${fmtPct(pct, 0)} of m-cap`, cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", title: t };
  if (pct >= 5) return { label: `${fmtPct(pct, 0)} of m-cap`, cls: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300", title: t };
  if (pct >= 1) return { label: `${fmtPct(pct, 0)} of m-cap`, cls: "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300", title: t };
  return { label: fmtPct(pct, 1), cls: "border-term-border-strong bg-term-inset text-term-subtle", title: t };
}

function valueTone(v: number | null): string {
  if (v == null) return "border-term-border-strong bg-term-inset text-term-faint";
  if (v >= 1000) return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (v >= 100) return "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300";
  return "border-term-border-strong bg-term-inset text-term-muted";
}

function fmtIsoDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function TrendBars({ byDay }: { byDay: TrackerStats["byDay"] }) {
  const days = byDay.slice(-30);
  if (days.length === 0) return null;
  const max = Math.max(...days.map((d) => d.totalCr), 1);
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-3">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-13 font-medium text-term-faint">Daily order value (₹ cr)</span>
        <span className="text-13 tabular-nums text-term-subtle">last {days.length} active days</span>
      </div>
      <div className="flex h-16 items-end gap-1" role="img" aria-label="Daily order win value in crore rupees">
        {days.map((d) => (
          <div
            key={d.dateKey}
            title={`${d.dateKey}: ${fmtCr(d.totalCr)} across ${d.count} win${d.count === 1 ? "" : "s"}`}
            className={cn(
              "min-w-0 flex-1 rounded-t transition-colors",
              d.totalCr > 0 ? "bg-teal-600/70 hover:bg-teal-500 dark:bg-teal-500/60 dark:hover:bg-teal-400" : "bg-term-border/60",
            )}
            style={{ height: `${Math.max(3, Math.round((d.totalCr / max) * 100))}%` }}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-12 tabular-nums text-term-faint">
        <span>{days[0]?.dateKey}</span>
        <span>peak {fmtCr(max, { compact: true })}</span>
        <span>{days[days.length - 1]?.dateKey}</span>
      </div>
    </div>
  );
}

function LifecycleStrip({ counts }: { counts: TrackerStats["statusCounts"] }) {
  const total = counts.executing + counts.dueSoon + counts.overdue + counts.periodUnknown + (counts.completed ?? 0);
  if (total === 0) return null;
  const segs = [
    { n: counts.completed ?? 0, cls: "bg-emerald-600/70 dark:bg-emerald-500/60", label: `Completed ${counts.completed ?? 0}`, title: "The company disclosed the order is complete" },
    { n: counts.executing, cls: "bg-teal-600/70 dark:bg-teal-500/60", label: `Executing ${counts.executing}`, title: "Inside the disclosed execution window" },
    { n: counts.dueSoon, cls: "bg-amber-500/70 dark:bg-amber-500/60", label: `Due soon ${counts.dueSoon}`, title: "The disclosed deadline is close" },
    { n: counts.overdue, cls: "bg-rose-600/70 dark:bg-rose-500/60", label: `Overdue ${counts.overdue}`, title: "Past the disclosed deadline" },
    { n: counts.periodUnknown, cls: "bg-term-border/70", label: `Period unknown ${counts.periodUnknown}`, title: "No execution period disclosed — no deadline can be derived (never guessed)" },
  ];
  return (
    <div className="rounded-lg border border-term-border bg-term-surface px-3 py-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-13 font-medium text-term-faint">
          <Gauge className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
          Order lifecycle ({total})
        </span>
        <span className="hidden text-12 text-term-faint sm:inline" title="Completion is only recorded when the company or news discloses it">completion is tracked only from disclosures</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-term-inset" role="presentation">
        {segs.map((s, i) =>
          s.n > 0 ? (
            <div key={i} className={cn("h-full", s.cls)} style={{ width: `${(s.n / total) * 100}%` }} title={`${s.label} — ${s.title}`} />
          ) : null,
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-13">
        {segs.map((s, i) => (
          <span key={i} className="text-term-faint" title={s.title}>
            <span className={cn("mr-1 inline-block h-2 w-2 rounded-full align-middle", s.cls)} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function CompanyTimelineCard({ t, ticker, onClose, onOpen }: { t: CompanyTimeline; ticker: string; onClose: () => void; onOpen: (ticker: string) => void }) {
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <History className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <h3 className="text-13 font-semibold text-term-fg">Order history — this company</h3>
        <button
          type="button"
          onClick={() => onOpen(ticker)}
          className="inline-flex items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
          title="Open the company's research report"
        >
          {ticker} <ArrowUpRight className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto inline-flex h-9 items-center rounded-md border border-term-border-strong px-3 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          title="Back to the full market feed"
        >
          ✕ Clear
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <DetailMetric label="Wins tracked" value={t.wins.toLocaleString("en-IN")} sub={`${t.completed} completed (disclosed)`} />
        <DetailMetric label="Total value" value={t.totalValueCr != null ? fmtCr(t.totalValueCr, { compact: true }) : "—"} sub="disclosed values only" />
        <DetailMetric label="First → last" value={`${fmtIsoDate(t.firstDate).replace(/ \d{4}$/, "")} → ${fmtIsoDate(t.lastDate).replace(/ \d{4}$/, "")}`} sub={t.received ? `first received ${fmtIsoDate(t.received)}` : "—"} />
        <DetailMetric label="Clients seen" value={t.clients.length ? String(t.clients.length) : "—"} sub={t.clients.slice(0, 3).join(", ") || "no named clients"} />
      </div>
      {t.latestCompletion && (
        <p className="mt-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-12 leading-relaxed text-emerald-800 dark:text-emerald-200">
          Latest completion: {t.latestCompletion.dateKey} — {t.latestCompletion.note}
        </p>
      )}
    </div>
  );
}

function TimelineBar({ t }: { t: ImpactTimeline }) {
  if (t.monthsTotal == null) {
    return (
      <p className="font-mono text-12 text-term-faint">
        Execution period undisclosed in the source — no deadline can be derived (never guessed).
      </p>
    );
  }
  const elapsedPct = Math.min(100, Math.max(0, ((t.monthsElapsed ?? 0) / t.monthsTotal) * 100));
  const overdue = t.status === "OVERDUE";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 font-mono text-12">
        <span className="text-term-faint">
          received {fmtIsoDate(t.receivedOn)} · due {fmtIsoDate(t.dueOn)}
        </span>
        <span className={cn("font-semibold tabular-nums", overdue ? "text-rose-700 dark:text-rose-300" : "text-term-subtle")}>
          {t.monthsRemaining != null && t.monthsRemaining > 0
            ? `${Math.round(t.monthsRemaining)} mo left`
            : overdue
              ? "past due"
              : "at deadline"}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-term-inset"
        role="progressbar"
        aria-valuenow={Math.round(elapsedPct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Order execution progress: ${Math.round(elapsedPct)}% of ${t.monthsTotal} months elapsed`}
      >
        <div
          className={cn(
            "h-full rounded-full",
            overdue ? "bg-rose-600/80 dark:bg-rose-500/70" : elapsedPct >= 100 ? "bg-amber-600/80 dark:bg-amber-500/70" : "bg-teal-600/70 dark:bg-teal-500/60",
          )}
          style={{ width: `${Math.max(2, elapsedPct)}%` }}
        />
      </div>
      <div className="mt-1 font-mono text-12 text-term-faint">
        {Math.round(t.monthsElapsed ?? 0)} of {t.monthsTotal} months elapsed · status computed fresh on every read
      </div>
    </div>
  );
}

function ScenarioCard({ s }: { s: GrowthScenario }) {
  const label = s.name === "BEAR" ? "Bear case" : s.name === "BASE" ? "Base case" : s.name === "BULL" ? "Bull case" : s.name;
  const tone =
    s.name === "BEAR"
      ? "text-rose-700 dark:text-rose-300"
      : s.name === "BASE"
        ? "text-teal-700 dark:text-teal-300"
        : "text-emerald-700 dark:text-emerald-300";
  const border =
    s.name === "BEAR"
      ? "border-rose-500/40"
      : s.name === "BASE"
        ? "border-teal-500/40"
        : "border-emerald-500/40";
  return (
    <div className={cn("rounded-lg border bg-term-surface p-3", border)}>
      <div className={cn("text-13 font-bold", tone)}>{label}</div>
      <ul className="mt-2 space-y-1">
        {s.assumptions.map((a, i) => (
          <li key={i} className="text-12 leading-snug text-term-faint">
            · {a}
          </li>
        ))}
      </ul>
      <div className="mt-2 space-y-1">
        {s.years.map((y) => (
          <div key={y.yearOffset} className="flex items-baseline justify-between gap-2 border-t border-term-border/60 pt-1 font-mono text-12">
            <span className="text-term-faint">Y{y.yearOffset}</span>
            <span className="text-term-subtle tabular-nums">
              {y.revenueWithoutOrderCr != null ? fmtCr(y.revenueWithoutOrderCr, { compact: true }) : "—"}
            </span>
            <span className="text-term-faint">→</span>
            <span className="font-semibold text-term-fg tabular-nums">
              {y.revenueWithOrderCr != null ? fmtCr(y.revenueWithOrderCr, { compact: true }) : "—"}
            </span>
            <span
              className={cn(
                "tabular-nums",
                y.upliftPct == null ? "text-term-faint" : y.upliftPct >= 10 ? "text-emerald-700 dark:text-emerald-300" : "text-teal-700 dark:text-teal-300",
              )}
              title="Revenue WITH the order vs WITHOUT it (the order's own contribution)"
            >
              {y.upliftPct != null ? `+${y.upliftPct.toFixed(1)}%` : "—"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ImpactDrawer({
  win,
  onClose,
  onOpen,
}: {
  win: OrderWinRow | null;
  onClose: () => void;
  onOpen: (ticker: string) => void;
}) {
  const [data, setData] = React.useState<ImpactResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const winId = win?.id;

  const reqIdRef = React.useRef(0);

  React.useEffect(() => {
    const my = ++reqIdRef.current;
    if (!winId) {
      setData(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    fetch(`/api/orders/impact?id=${encodeURIComponent(winId)}`)
      .then((r) => r.json())
      .then((d: ImpactResponse) => {
        if (reqIdRef.current !== my) return;
        if (d.error) setError(d.error);
        else setData(d);
      })
      .catch(() => {
        if (reqIdRef.current !== my) return;
        setError("Impact analysis failed — network error");
      })
      .finally(() => {
        if (reqIdRef.current === my) setLoading(false);
      });
  }, [winId]);

  const imp = data?.impact;
  const sb = imp ? statusBadge(imp.timeline.status) : null;
  const sig = imp ? significanceBadge(imp.size.significance) : null;

  return (
    <Dialog open={!!win} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-4xl">
        <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 backdrop-blur">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-15 font-semibold text-term-fg">
            <BarChart3 className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
            Order Impact Analysis
            {imp?.ticker && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpen(imp.ticker as string);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 font-mono text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                title="Open the company's research dossier"
              >
                {imp.ticker} <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </DialogTitle>
          <DialogDescription className="mt-1 text-13 text-term-subtle">
            {win?.title}
          </DialogDescription>
        </DialogHeader>

        <div className="px-4 pb-6 pt-3">
          {loading && <SkeletonRows rows={6} ariaLabel="Computing the order impact analysis" />}
          {error && (
            <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</p>
          )}
          {imp && (
            <div className="space-y-4">
              <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 px-3 py-3">
                <p className="text-xs leading-relaxed text-term-fg">{imp.verdict}</p>
                {imp.companyName && (
                  <p className="mt-1 font-mono text-12 text-term-faint">
                    {imp.companyName}
                    {data?.company?.industry ? ` · ${data.company.industry}` : data?.company?.sector ? ` · ${data.company.sector}` : ""}
                    {data?.company?.hasFundamentals ? " · deep-research fundamentals on file" : " · no deep fundamentals on file"}
                  </p>
                )}
              </div>

              <section aria-labelledby="imp-timeline">
                <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                  <CalendarClock className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span id="imp-timeline">When received · when due</span>
                </h3>
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  {sb && (
                    <div className="mb-2 flex items-center gap-2">
                      <Badge className={sb.cls} title={sb.title}>{sb.label}</Badge>
                      {imp.timeline.monthsTotal != null && (
                        <span className="text-13 text-term-faint">{imp.timeline.monthsTotal}-month disclosed window</span>
                      )}
                    </div>
                  )}
                  <TimelineBar t={imp.timeline} />
                  <p className="mt-2 text-13 leading-snug text-term-faint">{imp.timeline.statusWhy}</p>
                </div>
              </section>

              {win && <PriceAfterSection win={win} />}

              <section aria-labelledby="imp-before">
                <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                  <History className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span id="imp-before">The company before the order</span>
                </h3>
                {imp.before ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <DetailMetric label="Revenue" value={fmtCr(imp.before.revenueLatestCr, { compact: true })} sub={imp.before.latestFiscalYear ?? "—"} />
                      <DetailMetric label="Profit (PAT)" value={fmtCr(imp.before.patLatestCr, { compact: true })} sub={imp.before.netMarginPct != null ? `net margin ${fmtPct(imp.before.netMarginPct)}` : "margin —"} />
                      <DetailMetric label="3-yr growth" value={fmtPct(imp.before.revenueCagr3yPct, 1, true)} sub={imp.before.revenueCagr5yPct != null ? `5-yr ${fmtPct(imp.before.revenueCagr5yPct, 1, true)}` : "5-yr —"} tone="text-teal-700 dark:text-teal-300" />
                      <span title="ROCE — return on capital employed, the profit earned on all the money in the business">
                        <DetailMetric label="ROCE" value={fmtPct(imp.before.roceLatestPct)} sub={imp.before.debtEquity != null ? `D/E ${imp.before.debtEquity.toFixed(2)}×` : "D/E —"} />
                      </span>
                    </div>
                    <div className="rounded-lg border border-term-border bg-term-surface px-3 py-2">
                      <span className="text-13 font-semibold text-term-subtle">{imp.before.growthTrend}</span>
                      <p className="mt-1 text-13 leading-snug text-term-faint">{imp.before.growthTrendWhy}</p>
                      <p className="mt-1 text-12 text-term-faint">{imp.beforeWhy}</p>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-3 py-3 text-13 leading-relaxed text-term-faint">
                    {imp.beforeWhy}
                  </p>
                )}
              </section>

              <section aria-labelledby="imp-size">
                <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                  <Gauge className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span id="imp-size">Size of the prize</span>
                </h3>
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {sig && <Badge className={sig.cls}>{sig.label}</Badge>}
                    {imp.clientName && (
                      <span className="text-13 text-term-faint">
                        client: <span className="text-term-subtle">{imp.clientName}</span>
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <DetailMetric label="Order value" value={fmtCr(imp.size.orderValueCr, { compact: true })} sub="as disclosed" />
                    <DetailMetric label="vs annual revenue" value={fmtPct(imp.size.orderToRevenuePct)} sub="of one full year" />
                    <DetailMetric label="vs market cap" value={fmtPct(imp.size.orderToMcapPct)} sub={data?.live?.marketCapCr != null ? "live market cap" : "latest market cap"} />
                  </div>
                  <p className="mt-2 text-13 leading-snug text-term-faint">{imp.size.significanceWhy}</p>
                </div>
              </section>

              {data?.concentration && (data.concentration.topClients?.length ?? 0) > 0 && (
                <section aria-labelledby="imp-conc">
                  <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                    <Crown className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
                    <span id="imp-conc">Client concentration</span>
                  </h3>
                  <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      {data.concentration.hhi != null && (
                        <span
                          className={cn(
                            "rounded-md border px-2 py-1 text-13 font-semibold tabular-nums",
                            data.concentration.hhi >= 5000
                              ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
                          )}
                          title="How spread the company's clients are: 0 = perfectly spread, 10,000 = everything from one single client"
                        >
                          spread score {data.concentration.hhi.toLocaleString("en-IN")}
                        </span>
                      )}
                      {(data.concentration.topClients ?? []).slice(0, 3).map((c) => (
                        <span key={c.name} className="text-13 text-term-subtle">
                          {c.name} <span className="font-mono font-semibold text-term-fg">{c.share.toFixed(0)}%</span>
                        </span>
                      ))}
                    </div>
                    {data.concentration.note && (
                      <p className="mt-2 text-13 leading-snug text-term-faint">{data.concentration.note}</p>
                    )}
                  </div>
                </section>
              )}

              <section aria-labelledby="imp-impact">
                <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                  <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span id="imp-impact">What the order changes (estimate)</span>
                </h3>
                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <DetailMetric label="Execution" value={imp.impact.executionYears != null ? `${imp.impact.executionYears.toFixed(1)} yr` : "—"} sub="disclosed period" />
                    <DetailMetric label="₹/yr from order" value={fmtCr(imp.impact.annualRevenueFromOrderCr, { compact: true })} sub="even recognition" />
                    <DetailMetric label="Revenue uplift" value={fmtPct(imp.impact.annualRevenueUpliftPct, 1, true)} sub="per execution yr" tone="text-teal-700 dark:text-teal-300" />
                    <DetailMetric label="Profit uplift" value={fmtPct(imp.impact.estimatedPatUpliftPct, 1, true)} sub={fmtCr(imp.impact.estimatedAnnualPatCr, { compact: true }) + "/yr est."} tone="text-emerald-700 dark:text-emerald-300" />
                  </div>
                  {imp.impact.cumulativePatCr != null && (
                    <p className="mt-2 text-13 text-term-subtle">
                      whole-order profit at the company's own net margin: {fmtCr(imp.impact.cumulativePatCr)} <span className="text-term-faint">(estimate)</span>
                    </p>
                  )}
                  <p className="mt-2 text-13 leading-snug text-term-faint italic">{imp.impact.note}</p>
                </div>
              </section>

              <section aria-labelledby="imp-growth">
                <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                  <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span id="imp-growth">How growth can run from here</span>
                </h3>
                {imp.growth.scenarios.length > 0 ? (
                  <div className="space-y-2">
                    <div className="grid gap-2 sm:grid-cols-3">
                      {imp.growth.scenarios.map((s) => (
                        <ScenarioCard key={s.name} s={s} />
                      ))}
                    </div>
                    <p className="rounded-lg border border-term-border bg-term-surface px-3 py-2 text-13 leading-relaxed text-term-fg">{imp.growth.verdict}</p>
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-3 py-3 text-13 leading-relaxed text-term-faint">
                    {imp.growth.verdict}
                  </p>
                )}
              </section>

              {imp.riskNotes.length > 0 && (
                <section aria-labelledby="imp-risks">
                  <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
                    <span id="imp-risks">Execution risks to watch</span>
                  </h3>
                  <ul className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-3">
                    {imp.riskNotes.map((r, i) => (
                      <li key={i} className="text-13 leading-relaxed text-term-muted">
                        · {r}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <footer className="border-t border-term-border pt-2">
                <ul className="space-y-1">
                  {imp.honestyNotes.map((h, i) => (
                    <li key={i} className="font-mono text-12 leading-snug text-term-faint">
                      · {h}
                    </li>
                  ))}
                </ul>
                {data?.order?.url && (
                  <a
                    href={data.order.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 rounded-md text-13 text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                    title={data.order.source}
                  >
                    Source: {fmtSourceDomain(data.order.source)} <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </footer>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function OrderTrackingView({ onOpen, onMethodology }: { onOpen: (ticker: string) => void; onMethodology?: () => void }) {
  const [rows, setRows] = React.useState<OrderWinRow[] | null>(null);
  const [stats, setStats] = React.useState<TrackerStats | null>(null);
  const [sectors, setSectors] = React.useState<string[]>([]);
  const [lastSweepAt, setLastSweepAt] = React.useState<string | null>(null);
  const [schedule, setSchedule] = React.useState<{ armed?: boolean; slots?: string[]; nextRunAt?: string | null } | null>(null);
  const [days, setDays] = React.useState(30);
  const [sort, setSort] = React.useState<SortKey>("date");
  const [dir, setDir] = React.useState<SortDir>("desc");
  const [minCr, setMinCr] = React.useState("");
  const [sector, setSector] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const [backfill, setBackfill] = React.useState<TrackerResponse["backfill"] | null>(null);
  const [impactWin, setImpactWin] = React.useState<OrderWinRow | null>(null);

  const [companyTicker, setCompanyTicker] = React.useState<string | null>(null);
  const [timeline, setTimeline] = React.useState<CompanyTimeline | null>(null);

  const loadReqRef = React.useRef(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    const req = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);

    const qs = new URLSearchParams({ days: String(days), sort, dir });
    if (minCr.trim() && Number(minCr) > 0) qs.set("minCr", minCr.trim());
    if (sector) qs.set("sector", sector);
    if (search.trim()) qs.set("search", search.trim());
    if (companyTicker) qs.set("ticker", companyTicker);
    fetch(`/api/orders?${qs.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: TrackerResponse) => {
        if (req !== loadReqRef.current) return;
        setRows(d.rows ?? []);
        setStats(d.stats ?? null);
        setSectors(d.sectors ?? []);
        setLastSweepAt(d.lastSweepAt ?? null);
        setSchedule(d.schedule ?? null);
        setTimeline(d.timeline ?? null);
        setBackfill(d.backfill ?? null);
      })
      .catch((e: Error) => {
        if (req !== loadReqRef.current) return;
        setRows([]);
        setLoadError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false);
      });
  }, [days, sort, dir, minCr, sector, search, companyTicker]);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const sweep = React.useCallback(() => {
    if (sweeping) return;
    setSweeping(true);

    setSweepNote("Sweeping the live order-win news flow… (also fetching pending history months on the first run — this can take a few minutes)");
    fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true, backfill: true }),
    })
      .then((r) => r.json())
      .then((d: { searches?: number; candidates?: number; persisted?: number; llm?: string; completions?: number; backfill?: { months: number; searches: number; hits: number } | null; error?: string }) => {
        if (d.error) setSweepNote(`Sweep failed — ${d.error}`);
        else
          setSweepNote(
            `${d.searches ?? 0} searches · ${d.candidates ?? 0} candidates read · ${d.persisted ?? 0} new wins saved` +
              (d.completions ? ` · ${d.completions} completion(s) matched` : "") +
              (d.backfill ? ` · history backfill: ${d.backfill.months} month(s) searched, ${d.backfill.hits} period articles read` : ""),
          );
        load();
      })
      .catch(() => setSweepNote("Sweep failed — network error"))
      .finally(() => setSweeping(false));
  }, [sweeping, load]);

  const s = stats;
  const scheduleLabel = schedule?.slots?.join(" + ") || "09:30 + 19:30 IST";

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<PackageCheck className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Big order wins across the market — an order that is large next to the company's size can change its future."
        title="Order Tracker"
        subtitle="Market-wide big order wins, tracked automatically every day (09:30 + 19:30 IST). Each win carries its lifecycle (received → disclosed window → due) and the value ÷ market-cap lens."
        help="Large order wins are collected automatically every day. Each win's lifecycle is stated — received → disclosed window → due soon / overdue / completed. Press “Impact” for the real analysis: how the company looked before the order, what the order changes (estimate), and how growth could run from here (bear / base / bull). Undisclosed values show as “—”, never an estimate. The order date is the date the company received the order; when our tracker captured it later, a small “imported” note appears. Re-order with the sort dropdown — order date, order size ₹, size % of market cap, completion date, due date, company, status — and flip direction with the ↑/↓ toggle (undisclosed entries always sort last)."
        onMethodology={onMethodology}
        actions={
          <>
            <span
              className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 py-2 text-13 text-term-subtle"
              title="The automatic sweeps run at 09:30 and 19:30 IST — the stamp shows the last completed sweep"
            >
              <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-500" />
              Checks daily {scheduleLabel} · last sweep {fmtSweep(lastSweepAt)}
            </span>
            <button
              type="button"
              onClick={sweep}
              disabled={sweeping}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Read the live order-win news now (the automatic sweeps run 09:30 + 19:30 IST)"
            >
              {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
              {sweeping ? "Sweeping…" : "Sweep now"}
            </button>
          </>
        }
      />

      {sweepNote && (
        <p className="rounded-md border border-term-border bg-term-inset/60 px-3 py-2 text-13 text-term-subtle">{sweepNote}</p>
      )}

      {backfill && (
        <p
          className={cn(
            "rounded-md border px-3 py-2 text-13",
            backfill.pendingMonths > 0
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
          )}
          title="One SWEEP NOW click drains ALL pending history months — each month is searched once, never repeated"
        >
          <History className="mr-1 inline h-4 w-4" aria-hidden />
          History backfill (3-year window):{" "}
          {backfill.pendingMonths > 0
            ? `${backfill.doneMonths} month(s) fetched · ${backfill.pendingMonths} still pending (${backfill.oldestPending} → ${backfill.newestPending}) — press “Sweep now” to fetch them`
            : `${backfill.doneMonths} month(s) fetched — full window covered${backfill.persistedTotal > 0 ? ` · ${backfill.persistedTotal} historical row(s) landed via the backfill` : ""}`}
        </p>
      )}

      {s && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={`Order wins (${days} days)`} value={s.count.toLocaleString("en-IN")} sub={`${s.todayCount} today`} />
          <Stat label={`Order value (${days} days)`} value={fmtCr(s.totalValueCr, { compact: true })} sub="disclosed values only" />
          <Stat
            label="Largest win"
            value={s.largestCr != null ? fmtCr(s.largestCr, { compact: true }) : "—"}
            sub={s.largestTitle ? (s.largestTitle.length > 64 ? `${s.largestTitle.slice(0, 64)}…` : s.largestTitle) : "no value disclosed yet"}
          />
          <Stat
            label="Due within 90 days"
            value={s.statusCounts ? String(s.statusCounts.dueSoon) : "—"}
            sub={s.statusCounts ? `${s.statusCounts.overdue} overdue · ${s.statusCounts.executing} executing` : "—"}
          />
        </div>
      )}

      {companyTicker && timeline && (
        <CompanyTimelineCard t={timeline} ticker={companyTicker} onClose={() => setCompanyTicker(null)} onOpen={onOpen} />
      )}
      {s && s.statusCounts && <LifecycleStrip counts={s.statusCounts} />}
      {s && s.byDay.some((d) => d.totalCr > 0) && <TrendBars byDay={s.byDay} />}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-term-border bg-term-surface p-2">
        <div className="inline-flex items-center gap-2" role="group" aria-label="Window">
          <span className="hidden text-12 text-term-faint lg:inline">Show</span>
          <span className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-inset p-1">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                onClick={() => setDays(r.days)}
                aria-pressed={days === r.days}
                className={cn(
                  "min-h-8 rounded-md px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  days === r.days ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "text-term-subtle hover:text-term-fg",
                )}
              >
                {r.label}
              </button>
            ))}
          </span>
        </div>

        <div className="inline-flex items-center gap-2" role="group" aria-label="Sort">
          <span className="hidden text-12 text-term-faint lg:inline">Sort</span>
          <span className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-inset p-1">
            <Filter className="ml-1 h-3 w-3 text-term-faint" aria-hidden />
            <select
              value={sort}
              onChange={(e) => {
                const key = e.target.value as SortKey;
                setSort(key);

                setDir(SORT_OPTIONS.find((o) => o.key === key)?.natural ?? "desc");
              }}
              aria-label="Sort order wins by"
              title="Sort key — the date sort uses the ORDER date (from the source), never our import date"
              className="h-9 max-w-48 rounded-md bg-term-bg px-2 text-13 text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
              aria-label={dir === "asc" ? "Sorting ascending — switch to descending" : "Sorting descending — switch to ascending"}
              aria-pressed={dir === "desc"}
              title={dir === "asc" ? "Ascending (oldest / smallest first; undisclosed still last)" : "Descending (newest / biggest first; undisclosed still last)"}
              className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {dir === "asc" ? <ArrowUpNarrowWide className="h-4 w-4" aria-hidden /> : <ArrowDownWideNarrow className="h-4 w-4" aria-hidden />}
              {dir === "asc" ? "Asc" : "Desc"}
            </button>
          </span>
        </div>

        <span className="inline-flex items-center gap-2">
          <span className="hidden text-12 text-term-faint lg:inline" title="Only show order wins at or above this value">Minimum</span>
          <input
            type="number"
            min={0}
            value={minCr}
            onChange={(e) => setMinCr(e.target.value)}
            placeholder="₹ cr"
            aria-label="Minimum order value in crore rupees"
            className="h-9 w-24 rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </span>

        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          aria-label="Filter by sector"

          className="h-9 w-full min-w-0 max-w-44 flex-1 truncate rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <option value="">All sectors</option>
          {sectors.map((sec) => (
            <option key={sec} value={sec}>
              {sec}
            </option>
          ))}
        </select>

        <div className="relative min-w-0 flex-1 sm:max-w-56">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Company / client / title…"
            aria-label="Search order wins"
            className="h-9 w-full rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          {rows == null || loading ? (
            <SkeletonRows rows={6} ariaLabel="Reading the order-win tracker" />
          ) : loadError ? (
            <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the order-win tracker</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-term-faint">
                The request failed ({loadError}). Saved order wins are untouched — this is a reading problem, not a data problem.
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
              <PackageCheck className="mx-auto h-8 w-8 text-term-faint" />
              <p className="mt-3 text-sm font-medium text-term-muted">No order wins in this filter yet</p>
              <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
                The tracker reads the live order-win news automatically every day ({scheduleLabel}) — or press “Sweep now” to
                read it immediately. Companies with undisclosed values appear with “—”, never guesses.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <ul className="divide-y divide-term-border/60">
                {rows.map((w) => {
                  const rb = ratioBadge(w.valueToMcapPct);
                  const sb = statusBadge(w.status);

                  const impDiff = importedDayDiff(w.occurredAt, w.importedAt);
                  const showImported = impDiff != null && Math.abs(impDiff) > 1;
                  return (
                    <li key={w.id} className="px-3 py-3 transition-colors hover:bg-term-inset/40">
                      <div className="flex items-start gap-3">
                        <div className="w-20 shrink-0 text-right">
                          <span
                            className={cn("inline-flex rounded-md border px-2 py-1 font-mono text-12 font-semibold tabular-nums", valueTone(w.valueCr))}
                            title={w.valueCr != null ? "Order value (₹ crore)" : "Value not disclosed in the source"}
                          >
                            {w.valueCr != null ? fmtCr(w.valueCr, { compact: true }).replace(" cr", "") : "—"}
                          </span>
                          <div className="mt-1 font-mono text-12 text-term-faint">₹ cr</div>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <button
                              type="button"
                              onClick={() => w.ticker && onOpen(w.ticker)}
                              disabled={!w.ticker}
                              className={cn(
                                "font-semibold underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                w.ticker
                                  ? "text-term-fg hover:text-teal-600 dark:hover:text-teal-300"
                                  : "cursor-default text-term-muted no-underline",
                              )}
                              title={w.ticker ? `Open ${w.companyName} dossier` : "Company not resolved to the NSE/BSE research universe"}
                            >
                              {w.companyName}
                            </button>
                            {w.ticker ? (
                              <span className="font-mono text-12 text-term-faint">{w.ticker}</span>
                            ) : (
                              <span
                                className="rounded-md border border-term-border-strong px-1 text-12 text-term-faint"
                                title="Could not be matched to a listed company — shown exactly as the news reported it"
                              >
                                unresolved
                              </span>
                            )}
                            {w.sector && <span className="hidden text-13 text-term-faint sm:inline" title="The company's sector">{w.sector}</span>}
                            <span
                              className="text-13 text-term-faint"
                              title={showImported ? "Order date (from the source) — the captured date is shown beside it" : "Order date — the date the order was won or announced"}
                            >
                              {fmtDay(w.dateKey, w.occurredAt)}
                            </span>
                            {showImported && w.importedAt && (
                              <span
                                className="text-12 text-term-faint"
                                title="Captured date — when the tracker read this item (kept separate from the order date; when no source date exists both are the capture time)"
                              >
                                captured {fmtDay("", w.importedAt)}
                              </span>
                            )}
                            {rb && (
                              <Badge className={rb.cls} title={rb.title}>
                                {rb.label}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 text-13 text-term-muted">
                            {w.title}
                            {w.completedAt && (
                              <span
                                className="ml-2 inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-12 font-semibold text-emerald-700 dark:text-emerald-300 align-middle"
                                title={w.completionNote ?? "Completed per company or news disclosure"}
                              >
                                Completed {fmtIsoDate(w.completedAt).replace(/ \d{4}$/, "")}
                              </span>
                            )}
                          </p>
                          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                            {w.clientName && (
                              <p className="text-13 text-term-faint">
                                client: <span className="text-term-subtle">{w.clientName}</span>
                              </p>
                            )}
                            <span className="inline-flex items-center gap-1 text-13 text-term-faint" title={sb.title}>
                              <sb.icon className={cn("h-4 w-4", w.status === "OVERDUE" ? "text-rose-600 dark:text-rose-400" : w.status === "DUE SOON" ? "text-amber-600 dark:text-amber-400" : "text-teal-700 dark:text-teal-500")} aria-hidden />
                              {w.dueOn ? (
                                <>
                                  due {fmtIsoDate(w.dueOn).replace(/ \d{4}$/, "")}
                                  {w.monthsRemaining != null && w.monthsRemaining > 0 ? ` · ${Math.round(w.monthsRemaining)} months left` : ""}
                                </>
                              ) : w.executionMonths != null ? (
                                `${w.executionMonths}-month window`
                              ) : (
                                "period unknown"
                              )}
                            </span>
                          </div>
                          <p className="mt-1 text-13 text-term-faint" title={w.source}>
                            Source: {fmtSourceDomain(w.source)}
                            {w.url && (
                              <>
                                {" · "}
                                <a
                                  href={w.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                                >
                                  link <ExternalLink className="h-3 w-3" />
                                </a>
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-col gap-1 self-center">
                          <button
                            type="button"
                            onClick={() => setImpactWin(w)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                            title="Open the full order impact analysis — timeline, company before, impact estimate, growth scenarios"
                          >
                            <FileSearch className="h-4 w-4" aria-hidden />
                            Impact
                          </button>
                          {w.ticker && (
                            <button
                              type="button"
                              onClick={() => {
                                setCompanyTicker(w.ticker);
                                setSearch("");
                                setSector("");
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                              className={cn(
                                "inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                companyTicker === w.ticker
                                  ? "border-teal-500/40 bg-teal-500/20 text-teal-700 dark:text-teal-300"
                                  : "border-term-border-strong bg-term-surface text-term-subtle hover:text-term-fg",
                              )}
                              title={`View only ${w.companyName} — order history + timeline`}
                              aria-pressed={companyTicker === w.ticker}
                            >
                              <History className="h-4 w-4" aria-hidden />
                              History
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="border-t border-term-border bg-term-inset/30 px-3 py-2">
                <span className="text-13 text-term-faint">
                  {rows.length.toLocaleString("en-IN")} wins shown{s ? ` · ${s.count.toLocaleString("en-IN")} in window` : ""}
                  {s && s.unresolvedCount > 0 ? ` · ${s.unresolvedCount} not matched to a listed company` : ""}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          {s && s.topCompanies.length > 0 && (
            <div className="rounded-lg border border-term-border bg-term-surface">
              <div className="flex items-center gap-2 border-b border-term-border px-3 py-2">
                <Crown className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
                <h2 className="text-13 font-semibold text-term-subtle">Top order winners</h2>
                <span className="ml-auto text-13 tabular-nums text-term-faint">{days} days</span>
              </div>
              <ul className="max-h-96 divide-y divide-term-border/60 overflow-y-auto">
                {s.topCompanies.map((c, i) => (
                  <li key={`${c.ticker ?? "unres"}-${c.companyName}`} className="px-3 py-2 transition-colors hover:bg-term-inset/40">
                    <div className="flex items-baseline gap-2">
                      <span className="w-4 shrink-0 font-mono text-12 text-term-faint tabular-nums">{i + 1}</span>
                      <button
                        type="button"
                        onClick={() => c.ticker && onOpen(c.ticker)}
                        disabled={!c.ticker}
                        className={cn(
                          "min-w-0 flex-1 truncate text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                          c.ticker ? "text-term-fg hover:text-teal-600 dark:hover:text-teal-300" : "cursor-default text-term-muted",
                        )}
                        title={c.ticker ? `Open ${c.companyName} dossier` : "Unresolved company"}
                      >
                        {c.companyName}
                      </button>
                      <span className="shrink-0 font-mono text-xs font-semibold text-term-fg tabular-nums">
                        {fmtCr(c.totalValueCr, { compact: true })}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 pl-6">
                      <span className="text-13 text-term-faint">
                        {c.count} win{c.count === 1 ? "" : "s"}
                      </span>
                      {c.totalVsMcapPct != null && (
                        <Badge
                          className={cn(
                            c.totalVsMcapPct >= 20
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : c.totalVsMcapPct >= 5
                                ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                                : "border-term-border-strong bg-term-inset text-term-subtle",
                          )}
                          title="Total order value ÷ market cap"
                        >
                          {fmtPct(c.totalVsMcapPct, 0)} of m-cap
                        </Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {s && s.topSectors.length > 0 && (
            <div className="rounded-lg border border-term-border bg-term-surface">
              <div className="flex items-center gap-2 border-b border-term-border px-3 py-2">
                <TrendingUp className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
                <h2 className="text-13 font-semibold text-term-subtle">Sectors winning orders</h2>
              </div>
              <ul className="divide-y divide-term-border/60">
                {s.topSectors.map((sec) => {
                  const max = s.topSectors[0]?.totalValueCr ?? 1;
                  const pct = Math.max(4, Math.round((sec.totalValueCr / Math.max(max, 1)) * 100));
                  return (
                    <li key={sec.sector} className="px-3 py-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-medium text-term-fg" title={sec.sector}>
                          {sec.sector}
                        </span>
                        <span className="shrink-0 font-mono text-12 text-term-subtle tabular-nums">
                          {fmtCr(sec.totalValueCr, { compact: true })}
                        </span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-md bg-term-inset" role="presentation">
                        <div className="h-full rounded-md bg-teal-600/60 dark:bg-teal-500/50" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-1 font-mono text-12 text-term-faint">{sec.count} wins</div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>

      <ImpactDrawer win={impactWin} onClose={() => setImpactWin(null)} onOpen={onOpen} />
    </div>
  );
}
