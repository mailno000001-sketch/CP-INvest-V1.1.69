"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr, fmtNum, fmtPrice, scoreTone, classificationTextTone, isClassification } from "@/lib/format";
import { SectionCard } from "@/components/terminal/ui-bits";
import { ViewHeader } from "./view-header";
import { ExportButton } from "./export-buttons";
import { exportTablePdf, exportTableExcel, type TableColumn } from "@/lib/export/export-utils";
import {
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Search,
  TrendingUp,
} from "lucide-react";
import type { ResearchEngineStatus, ResearchDaySummary, ResearchRowLite, AutoPhaseStatus } from "@/lib/research/daily-engine";

const pdfMoney = (s: string): string => s.replace("₹", "Rs ");

export interface MoverLite {
  ticker: string;
  name: string;
  depth: string;
  price: number | null;
  prevPrice: number | null;
  changePct: number | null;
  pe: number | null;
  prevPe: number | null;
  epsChangePct: number | null;
  verdict: string | null;
  prevVerdict: string | null;
  marketCapCr: number | null;
  flags: string[];

  queued?: boolean;
}

interface RowsResponse {
  rows: ResearchRowLite[];
  total: number;
  page: number;
  pageSize: number;
}

type QuickFilter = "all" | "changed" | "earnings" | "new" | "52w";

const FLAG_TONES: Record<string, string> = {
  "EARNINGS▲": "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  "EARNINGS▼": "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  "LOSS→PROFIT": "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "PROFIT→LOSS": "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  NEW: "border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  "PRICE▲": "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
  "PRICE▼": "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300",
  "52W-LOW": "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  "52W-HIGH": "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  "MCAP▲": "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  "MCAP▼": "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

const FLAG_LABEL: Record<string, string> = {
  "EARNINGS▲": "Earnings ▲",
  "EARNINGS▼": "Earnings ▼",
  "LOSS→PROFIT": "Loss → profit",
  "PROFIT→LOSS": "Profit → loss",
  NEW: "New",
  "PRICE▲": "Price ▲",
  "PRICE▼": "Price ▼",
  "52W-LOW": "52-week low",
  "52W-HIGH": "52-week high",
  "MCAP▲": "Size ▲",
  "MCAP▼": "Size ▼",
};

function FlagBadge({ flag }: { flag: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-1 text-12 leading-none whitespace-nowrap",
        FLAG_TONES[flag] ?? "border-term-border bg-term-surface text-term-subtle",
      )}
      title={flagTitle(flag)}
    >
      {FLAG_LABEL[flag] ?? flag}
    </span>
  );
}

function flagTitle(flag: string): string {
  switch (flag) {
    case "EARNINGS▲":
    case "EARNINGS▼":
      return "Trailing earnings re-based vs price — the source site updated its numbers (results posted).";
    case "LOSS→PROFIT":
      return "Trailing P/E flipped positive — the company turned profitable on trailing numbers.";
    case "PROFIT→LOSS":
      return "Trailing P/E flipped negative — the company slipped into a trailing loss.";
    case "NEW":
      return "First time seen by the daily research engine (new listing or first run).";
    case "52W-LOW":
      return "Price at a fresh 52-week low.";
    case "52W-HIGH":
      return "Price at a fresh 52-week high.";
    case "MCAP▲":
    case "MCAP▼":
      return "Market cap jumped > 10% vs yesterday — corporate action or a very large re-rating.";
    default:
      return "Day-over-day change detected by the daily research engine.";
  }
}

export function DailyResearchView({
  status,
  today,
  days,
  onRefreshStatus,
  onOpen,
  onGoEngines,
}: {
  status: ResearchEngineStatus;
  today: ResearchDaySummary | null;
  days: ResearchDaySummary[];
  onRefreshStatus: () => void;
  onOpen: (ticker: string) => void;
  onGoEngines?: () => void;
}) {

  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [searchInput, setSearchInput] = React.useState("");
  const [quick, setQuickState] = React.useState<QuickFilter>("all");
  const [depth, setDepthState] = React.useState<"" | "deep" | "snapshot">("");
  const [sort, setSortState] = React.useState<"mcap" | "changed" | "pe" | "dy" | "name" | "price" | "score" | "verdict" | "change" | "w52">("mcap");

  const setQuick = (v: QuickFilter) => {
    setQuickState(v);
    setPage(1);
  };
  const setDepth = (v: "" | "deep" | "snapshot") => {
    setDepthState(v);
    setPage(1);
  };
  const setSort = (v: "mcap" | "changed" | "pe" | "dy" | "name" | "price" | "score" | "verdict" | "change" | "w52") => {
    setSortState(v);
    setPage(1);
  };

  const [sortDir, setSortDir] = React.useState<"" | "asc" | "desc">("");
  const [rows, setRows] = React.useState<ResearchRowLite[]>([]);
  const [rowsError, setRowsError] = React.useState<string | null>(null);
  const [total, setTotal] = React.useState(0);
  const [loadingRows, setLoadingRows] = React.useState(false);
  const [running, setRunning] = React.useState(false);

  React.useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const flagsParam =
    quick === "earnings" ? "EARNINGS" : quick === "new" ? "NEW" : quick === "52w" ? "52W" : undefined;

  React.useEffect(() => {
    let stop = false;
    setLoadingRows(true);
    setRowsError(null);
    const params = new URLSearchParams({
      view: "rows",
      page: String(page),
      pageSize: "50",
      sort,
    });
    if (sortDir) params.set("dir", sortDir);
    if (search) params.set("search", search);
    if (depth) params.set("depth", depth);
    if (quick === "changed" || flagsParam) params.set("changedOnly", "1");
    if (flagsParam) params.set("flags", flagsParam);
    fetch(`/api/research?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: RowsResponse & { error?: string }) => {
        if (stop) return;
        if (!d.error) {
          setRows(d.rows ?? []);
          setTotal(d.total ?? 0);
        } else {
          setRowsError(d.error.slice(0, 120));
        }
      })
      .catch((e: Error) => {

        if (!stop) setRowsError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (!stop) setLoadingRows(false);
      });
    return () => {
      stop = true;
    };
  }, [page, search, depth, quick, sort, sortDir, status.lastRunAt]);

  const runNow = async () => {
    if (running || status.running) return;
    setRunning(true);
    try {
      await fetch("/api/research", { method: "POST" });
      onRefreshStatus();
    } catch (e) {
      setRowsError((e as Error).message?.slice(0, 120) || "research run failed");
    } finally {
      setRunning(false);
    }
  };

  const fetchAllRows = React.useCallback(async (): Promise<ResearchRowLite[]> => {
    const params = new URLSearchParams({
      view: "rows",
      page: "1",
      pageSize: "500",
      sort,
    });
    if (search) params.set("search", search);
    if (depth) params.set("depth", depth);
    if (quick === "changed" || flagsParam) params.set("changedOnly", "1");
    if (flagsParam) params.set("flags", flagsParam);
    const all: ResearchRowLite[] = [];
    let total = Infinity;

    for (let page = 1; page <= 30 && all.length < total; page++) {
      params.set("page", String(page));
      const res = await fetch(`/api/research?${params.toString()}`);
      const d = (await res.json()) as RowsResponse & { error?: string };
      if (!res.ok || d.error || !d.rows) break;
      total = d.total ?? 0;
      all.push(...d.rows);
      if (d.rows.length < 500) break;
    }
    return all;
  }, [search, depth, quick, flagsParam, sort]);

  const exportFilterNote = (): string => {
    const bits: string[] = [];
    if (search) bits.push(`search "${search}"`);
    if (depth) bits.push(depth === "deep" ? "full-study rows only" : "basic rows only");
    if (quick !== "all") bits.push(quick === "changed" ? "changed today" : quick === "earnings" ? "earnings shifts" : quick === "new" ? "new listings" : "52-week extremes");
    bits.push(`sorted by ${sort}`);
    return bits.join(" · ");
  };

  const researchPdfColumns: TableColumn<ResearchRowLite>[] = [
    { header: "Ticker", value: (r) => r.ticker },
    { header: "Company", value: (r) => r.name },
    { header: "Sector", value: (r) => r.sector ?? "—" },
    { header: "Exchange", value: (r) => r.exchange },
    { header: "Depth", value: (r) => (r.depth === "deep" ? "Full study" : "Basic") },
    { header: "Price", value: (r) => pdfMoney(fmtPrice(r.price)) },
    { header: "M-Cap", value: (r) => pdfMoney(fmtCr(r.marketCapCr, { compact: true })) },
    { header: "P/E", value: (r) => (r.pe == null ? "—" : r.pe < 0 ? "loss" : fmtNum(r.pe, 1)) },
    { header: "Div Yield", value: (r) => (r.divYieldPct != null && r.divYieldPct > 0 ? fmtNum(r.divYieldPct, 1) : "—") },
    { header: "52W Pos", value: (r) => (r.week52PosPct != null ? `${fmtNum(r.week52PosPct, 0)}%` : "—") },
    { header: "Verdict", value: (r) => r.verdict ?? "—" },
    { header: "Score", value: (r) => (r.score != null ? String(Math.round(r.score)) : "—") },
    { header: "Flags", value: (r) => (r.flags.length > 0 ? r.flags.join(", ") : "—") },
  ];

  const exportResearchPdf = async () => {
    const all = await fetchAllRows();
    return exportTablePdf<ResearchRowLite>({
      title: "Daily Research — Whole Market",
      subtitle: `${all.length.toLocaleString("en-IN")} companies · ${exportFilterNote()}`,
      filename: "daily-research",
      columns: researchPdfColumns,
      rows: all,
    });
  };

  const exportResearchExcel = async () => {
    const all = await fetchAllRows();
    return exportTableExcel({
      filename: "daily-research",
      sheetName: "Research Results",
      headers: [
        "Ticker",
        "Company",
        "Sector",
        "Exchange",
        "Depth",
        "Price (₹)",
        "Market cap (₹ cr)",
        "P/E (negative = trailing loss)",
        "Dividend yield %",
        "52W position %",
        "Verdict",
        "Score",
        "Flags",
      ],
      rows: all.map((r) => [
        r.ticker,
        r.name,
        r.sector ?? "",
        r.exchange,
        r.depth === "deep" ? "Full study" : "Basic",
        r.price ?? "",
        r.marketCapCr ?? "",
        r.pe ?? "",
        r.divYieldPct ?? "",
        r.week52PosPct ?? "",
        r.verdict ?? "",
        r.score ?? "",
        r.flags.length > 0 ? r.flags.join(", ") : "",
      ]),
    });
  };

  const busy = status.running || running;
  const totalPages = Math.max(1, Math.ceil(total / 50));
  const report = today?.report ?? null;

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<CalendarClock className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Today's automatic read of the whole market — what changed, what moved, and what the engines found. It runs by itself."
        title="Daily Research"
        subtitle="Every evening at 18:45 IST the terminal reads the whole listed market once, compares it with yesterday, and saves what changed — all of it automatic, every result stored locally."
        help="This is the terminal's heart: every day at 18:45 IST the entire listed market (NSE+BSE, ~6,500 companies) is read once, compared against yesterday, and only the research results are saved. The automatic phases list shows that the order/insider/corporate-action/alerts/score-snapshot/PDF/IPO/mutual-fund/self-heal engines all run by themselves (the self-heal phase repairs problems and logs every change). “Full study” rows open the complete company dossier; “Basic” rows open the live dossier until the automatic rollout upgrades them."
        onMethodology={onGoEngines}
      />

      <SectionCard
        title="Daily research engine"
        subtitle="Reads every listed company once a day and saves what changed — full statements are re-read only when the numbers move"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <StatusTile label="Companies" value={status.universeCount ? fmtNum(status.universeCount, 0) : "—"} hint="every listed NSE + BSE company" />
          <StatusTile
            label="Fully researched"
            value={status.universeCount ? `${fmtNum(status.deepCount, 0)}` : "—"}
            hint={`${status.deepCoveragePct}% of the market · saved & instant`}
          />
          <StatusTile
            label="Waiting"
            value={fmtNum(status.deepPending, 0)}
            hint={status.deepPending > 0 ? "the automatic rollout is working through them" : "whole market fully researched"}
          />
          <StatusTile
            label="New IPOs studied"
            value={status.newTodayDeep > 0 ? `${fmtNum(status.newTodayDeep, 0)} of ${fmtNum(status.newToday, 0)}` : fmtNum(status.newToday, 0)}
            hint={status.newTodayQueued > 0 ? `${status.newTodayQueued} queued — studied the day they list` : "new listings are studied automatically"}
          />
          <StatusTile
            label="Last run"
            value={status.lastRunAt ? new Date(status.lastRunAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) + " IST" : "never"}
            hint={status.lastRunDateKey ?? "first run seeds on boot"}
          />
          <StatusTile
            label="Next run"
            value={status.nextRunAt ? new Date(status.nextRunAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) + " IST" : "…"}
            hint={status.nextRunLocalTime}
          />
          <StatusTile label="Changed today" value={fmtNum(status.changedToday, 0)} hint={`${status.newToday} new · ${status.earningsToday} earnings · ${status.deepQueued} re-reads queued`} />
          <StatusTile
            label="Engine"
            value={busy ? (status.phase ?? "running") : status.lastError ? (status.lastError.startsWith("universe snapshot failed:") ? "degraded" : "error") : "armed"}
            hint={busy ? (status.progress ?? "working…") : status.lastError?.startsWith("universe snapshot failed:") ? "sweeps ran · price diff retrying (all data sites were busy at once — rare)" : "automatic · daily"}
          />
        </div>

        <PhaseChecklist phases={status.phases} onGoEngines={onGoEngines} />

        <div className="mt-3">
          <div className="flex items-center justify-between text-13 text-term-faint">
            <span>Full-study coverage — every listed company gets the complete analysis (statements → scores → verdicts), saved locally</span>
            <span className="shrink-0 pl-2 tabular-nums text-term-subtle">
              {fmtNum(status.deepCount, 0)} of {fmtNum(status.universeCount, 0)} · {status.deepCoveragePct}%
            </span>
          </div>
          <div
            className="mt-1 h-2 overflow-hidden rounded-md border border-term-border bg-term-surface"
            role="progressbar"
            aria-label="Deep research coverage"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={status.deepCoveragePct}
          >
            <div className="h-full bg-teal-500 transition-[width] duration-350" style={{ width: `${Math.min(100, Math.max(0, status.deepCoveragePct))}%` }} />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={runNow}
            disabled={busy}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              busy
                ? "cursor-not-allowed border-term-border bg-term-surface text-term-faint"
                : "border-teal-500/40 bg-teal-500/10 text-teal-700 hover:bg-teal-500/20 dark:text-teal-300",
            )}
            title="Run the daily research pass now: read the whole market from the source websites, compare with yesterday, update the research results. It also runs automatically every day at 18:45 IST."
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {busy ? "Reading the market…" : "Run research now"}
          </button>
          <span className="text-13 leading-snug text-term-faint">
            <CalendarClock className="mr-1 inline h-4 w-4" />
            One pass reads every listed company · the full-study rollout continues automatically · new IPOs are studied the day they list · only changed numbers are re-read (~100× less traffic)
          </span>
        </div>

        {status.lastError && (
          <p
            className={
              status.lastError.startsWith("universe snapshot failed:")
                ? "mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-13 text-amber-700 dark:text-amber-300"
                : "mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-13 text-rose-700 dark:text-rose-300"
            }
            role="alert"
          >
            {status.lastError.startsWith("universe snapshot failed:")
              ? `Self-healing: ${status.lastError.replace(/^universe snapshot failed:\s*/, "")}`
              : `Last problem: ${status.lastError}`}
          </p>
        )}
      </SectionCard>

      {report && (
        <SectionCard
          title={`Today's research update${today?.dateKey ? ` · ${today.dateKey}` : ""}`}
          subtitle={`${today?.companiesChecked ?? 0} companies checked · ${today?.companiesChanged ?? 0} changed · ${today?.verdictChanges ?? 0} verdict changes${today?.firstRun ? " · first run (baseline saved)" : ""}`}
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <ReportList
              title="Earnings shifts — results posted or re-based"
              icon={<TrendingUp className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />}
              empty="no earnings shifts today"
              items={(report.earningsShifts ?? []).map((m) => (
                <MoverRow
                  key={m.ticker}
                  m={m}
                  onOpen={onOpen}
                  right={
                    <span className="font-mono text-12">
                      <span className="text-term-faint">P/E </span>
                      {m.prevPe != null && m.prevPe > 0 ? fmtNum(m.prevPe, 1) : "—"}
                      <span className="text-term-faint"> → </span>
                      {m.pe != null && m.pe > 0 ? fmtNum(m.pe, 1) : m.pe != null ? "loss" : "—"}
                      {m.epsChangePct != null && (
                        <span className={cn("ml-2", m.epsChangePct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                          EPS {m.epsChangePct >= 0 ? "+" : ""}{fmtNum(m.epsChangePct, 1)}%
                        </span>
                      )}
                    </span>
                  }
                />
              ))}
            />
            <ReportList
              title="New listings — studied automatically"
              icon={<CalendarClock className="h-4 w-4 text-amber-700 dark:text-amber-300" />}
              empty="No new companies added today — every new listing is studied automatically the day it appears."
              items={(report.newListings ?? []).map((m) => (
                <MoverRow
                  key={m.ticker}
                  m={m}
                  onOpen={onOpen}
                  right={
                    <span className="font-mono text-12 text-term-subtle">
                      {m.marketCapCr != null ? fmtCr(m.marketCapCr, { compact: true }) : "size —"}
                      {m.pe != null && m.pe > 0 && <span className="ml-2 text-term-faint">P/E {fmtNum(m.pe, 1)}</span>}
                    </span>
                  }
                />
              ))}
            />
            <ReportList
              title="Biggest moves today"
              icon={<TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-300" />}
              empty="No significant moves today"
              items={(report.topMovers ?? []).map((m) => (
                <MoverRow
                  key={m.ticker}
                  m={m}
                  onOpen={onOpen}
                  right={
                    <span className={cn("font-mono text-12", (m.changePct ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                      {m.changePct != null ? `${m.changePct >= 0 ? "+" : ""}${fmtNum(m.changePct, 1)}%` : "—"}
                      <span className="ml-2 text-term-faint">{fmtPrice(m.price)}</span>
                    </span>
                  }
                />
              ))}
            />
            <ReportList
              title="Verdict changes — research re-classified"
              icon={<RefreshCw className="h-4 w-4 text-teal-700 dark:text-teal-300" />}
              empty="No verdict changes today"
              items={(report.verdictChanges ?? []).map((m) => (
                <MoverRow
                  key={m.ticker}
                  m={m}
                  onOpen={onOpen}
                  right={
                    <span className="font-mono text-12 text-term-subtle">
                      {m.prevVerdict} <span className="text-term-faint">→</span> {m.verdict}
                    </span>
                  }
                />
              ))}
            />
          </div>
        </SectionCard>
      )}

      {days.length > 1 && (
        <SectionCard title="Recent research days" subtitle="One automatic pass per day — the engine has been running itself">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-13">
              <thead>
                <tr className="border-b border-term-border text-12 text-term-faint">
                  <th className="py-3 pr-3 font-medium">Date</th>
                  <th className="py-3 pr-3 text-right font-medium">Checked</th>
                  <th className="py-3 pr-3 text-right font-medium">Changed</th>
                  <th className="py-3 pr-3 text-right font-medium">New</th>
                  <th className="py-3 pr-3 text-right font-medium">Earnings</th>
                  <th className="py-3 pr-3 text-right font-medium" title="Companies queued for the full study on that day">Full studies queued</th>
                  <th className="py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.dateKey} className="border-b border-term-border/50 font-mono text-13">
                    <td className="py-3 pr-3 text-term-fg">{d.dateKey}</td>
                    <td className="py-3 pr-3 text-right text-term-subtle">{d.companiesChecked}</td>
                    <td className="py-3 pr-3 text-right text-term-subtle">{d.companiesChanged}</td>
                    <td className="py-3 pr-3 text-right text-amber-700 dark:text-amber-300">{d.newCompanies}</td>
                    <td className="py-3 pr-3 text-right text-emerald-700 dark:text-emerald-300">{d.earningsShifts}</td>
                    <td className="py-3 pr-3 text-right text-teal-700 dark:text-teal-300">{d.deepReimportsQueued}</td>
                    <td className="py-3">
                      <span
                        className={cn(
                          "rounded-md border px-2 py-1 text-12",
                          d.status === "done"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : d.status === "degraded"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : d.status === "failed"
                                ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                : "border-term-border bg-term-surface text-term-subtle",
                        )}
                        title={d.status === "degraded" ? "Tracker sweeps ran, but that day every data site in the circle (Yahoo → NSE bhavcopy → stored rows) was unavailable at once — the price diff retried automatically" : d.lastError ?? undefined}
                      >
                        {d.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Whole-market research results"
        subtitle={`${total.toLocaleString("en-IN")} companies · full study covers ${fmtNum(status.deepCount, 0)} of ${fmtNum(status.universeCount, 0)} (${status.deepCoveragePct}%) · fully-studied rows show ROE / growth / leverage · click a row for its report`}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Ticker or name…"
              aria-label="Search companies"
              className="h-9 w-44 rounded-md border border-input bg-term-bg pl-7 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Quick filters">
            {(
              [
                { k: "all", label: "All" },
                { k: "changed", label: "Changed today" },
                { k: "earnings", label: "Earnings shifts" },
                { k: "new", label: "New" },
                { k: "52w", label: "52-week extremes" },
              ] as { k: QuickFilter; label: string }[]
            ).map((q) => (
              <button
                key={q.k}
                type="button"
                onClick={() => setQuick(q.k)}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  quick === q.k
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border text-term-subtle hover:border-term-border-strong hover:text-term-fg",
                )}
              >
                {q.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1" role="group" aria-label="Depth filter">
            {(
              [
                { k: "" as const, label: "All" },
                { k: "deep" as const, label: "Full study" },
                { k: "snapshot" as const, label: "Basic" },
              ] as { k: "" | "deep" | "snapshot"; label: string }[]
            ).map((d) => (
              <button
                key={d.k || "all"}
                type="button"
                onClick={() => setDepth(d.k)}
                title={d.k === "deep" ? "Companies whose full statements have been imported and fully scored" : d.k === "snapshot" ? "Companies read from live site numbers only — the automatic rollout upgrades them" : "All companies"}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  depth === d.k
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border text-term-subtle hover:border-term-border-strong hover:text-term-fg",
                )}
              >
                {d.label}
              </button>
            ))}
          </div>
          <label className="ml-auto flex items-center gap-2 text-13 text-term-subtle">
            Sort by
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as typeof sort);
                setSortDir("");
              }}
              className="h-9 rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label="Sort rows"
            >
              <option value="mcap">market cap</option>
              <option value="changed">recently changed</option>
              <option value="pe">P/E (low first)</option>
              <option value="dy">dividend yield</option>
              <option value="price">price</option>
              <option value="score">research score</option>
              <option value="verdict">verdict A-Z</option>
              <option value="change">day change %</option>
              <option value="w52">52-week position</option>
              <option value="name">ticker</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === "" ? "asc" : d === "asc" ? "desc" : ""))}
              title={sortDir === "" ? "Natural direction — click for ascending" : sortDir === "asc" ? "Ascending — click for descending" : "Descending — click for natural"}
              className="inline-flex h-9 items-center rounded-md border border-term-border bg-term-bg px-2 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label={`Sort direction: ${sortDir === "" ? "natural" : sortDir}`}
            >
              {sortDir === "" ? "Auto" : sortDir === "asc" ? "Asc ↑" : "Desc ↓"}
            </button>
          </label>
          <div className="flex items-center gap-2">
            <ExportButton
              kind="pdf"
              label="PDF"
              title="Export every company matching the current research filters (re-fetches all pages, not just this page) as a PDF"
              run={() => exportResearchPdf()}
              message={(res) => `PDF exported — ${res.rows.toLocaleString("en-IN")} companies (${res.filename})`}
            />
            <ExportButton
              kind="excel"
              label="Excel"
              title="Export every company matching the current research filters (re-fetches all pages) as an Excel workbook"
              run={() => exportResearchExcel()}
              message={(res) => `Excel exported — ${res.rows.toLocaleString("en-IN")} companies (${res.filename})`}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-13">
            <thead>
              <tr className="border-b border-term-border text-12 text-term-faint">
                <th className="py-3 pr-2 font-medium">Ticker</th>
                <th className="hidden py-3 pr-2 font-medium md:table-cell">Name</th>
                <th className="py-3 pr-2 font-medium" title="Full study = complete statements imported and scored; Basic = live site numbers only">Depth</th>
                <th className="py-3 pr-2 text-right font-medium">Price</th>
                <th className="hidden py-3 pr-2 text-right font-medium sm:table-cell" title="Market cap in crore rupees">Size (₹ cr)</th>
                <th className="py-3 pr-2 text-right font-medium" title="Price-to-earnings ratio — price divided by the last 12 months' profit per share">P/E</th>
                <th className="hidden py-3 pr-2 text-right font-medium md:table-cell" title="Return on equity — the profit earned on shareholders' money">ROE %</th>
                <th className="hidden py-3 pr-2 text-right font-medium lg:table-cell" title="Revenue growth per year over the last 5 years">Revenue 5-yr %</th>
                <th className="hidden py-3 pr-2 text-right font-medium lg:table-cell" title="Debt divided by equity — lower is safer">D/E</th>
                <th className="hidden py-3 pr-2 text-right font-medium sm:table-cell" title="Dividend yield — the cash dividend paid per year as a share of price">Div. yield %</th>
                <th className="hidden py-3 pr-2 text-right font-medium lg:table-cell" title="Where the price sits between the 52-week low and high">52-week position</th>
                <th className="hidden py-3 pr-2 font-medium lg:table-cell">Verdict</th>
                <th className="py-3 font-medium">Today</th>
              </tr>
            </thead>
            <tbody>
              {loadingRows && rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="py-8 text-center text-term-faint">
                    <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                  </td>
                </tr>
              )}
              {!loadingRows && rowsError && (
                <tr>
                  <td colSpan={13} className="py-8 text-center text-13 text-rose-700 dark:text-rose-300" role="alert">
                    Could not load the research rows ({rowsError}) — saved research is untouched. Adjust or re-apply a filter to retry.
                  </td>
                </tr>
              )}
              {!loadingRows && !rowsError && rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="py-8 text-center text-13 text-term-faint">
                    No companies match — {total === 0 && status.universeCount === 0
                      ? "the research engine hasn't run yet (press “Run research now” above to seed it)."
                      : "try clearing the filters."}
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr
                  key={r.ticker}
                  onClick={() => onOpen(r.ticker)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onOpen(r.ticker);
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open ${r.ticker} research row`}
                  className="cursor-pointer border-b border-term-border/40 transition-colors hover:bg-teal-500/5 focus:bg-teal-500/5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <td className="py-3 pr-2 font-mono text-13 font-semibold text-teal-700 dark:text-teal-300">
                    {r.ticker}
                  </td>
                  <td className="hidden max-w-55 truncate py-3 pr-2 text-term-muted md:table-cell" title={r.name}>
                    {r.name}
                  </td>
                  <td className="py-3 pr-2">
                    <span
                      className={cn(
                        "rounded-md border px-2 py-1 text-12 font-semibold",
                        r.depth === "deep"
                          ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                      )}
                      title={
                        r.depth === "deep"
                          ? "Full study done — complete statements imported, the full analysis computed and saved (scores, checks, verdicts); only changes refresh it now."
                          : "Basic — read from live site numbers only. The automatic rollout will upgrade this row. Click for the live report."
                      }
                    >
                      {r.depth === "deep" ? "Full study" : "Basic"}
                    </span>
                  </td>
                  <td className="py-3 pr-2 text-right font-mono text-13 text-term-fg">
                    {fmtPrice(r.price)}
                  </td>
                  <td className="hidden py-3 pr-2 text-right font-mono text-13 text-term-subtle sm:table-cell">
                    {r.marketCapCr != null ? fmtCr(r.marketCapCr, { compact: true }) : "—"}
                  </td>
                  <td
                    className={cn(
                      "py-3 pr-2 text-right font-mono text-13",
                      r.pe == null || r.pe < 0 ? "text-rose-700/80 dark:text-rose-300/80" : "text-term-fg",
                    )}
                    title={r.pe != null && r.pe < 0 ? "trailing loss" : undefined}
                  >
                    {r.pe == null ? "—" : r.pe < 0 ? "loss" : fmtNum(r.pe, 1)}
                  </td>
                  <td
                    className="hidden py-2 pr-2 text-right font-mono text-13 md:table-cell"
                    title={r.deep ? `Saved full study · computed ${new Date(r.deep.computedAt).toLocaleDateString("en-IN")}` : "awaiting the full study (automatic rollout)"}
                  >
                    {r.deep?.roe != null ? (
                      <span className={r.deep.roe >= 15 ? "text-emerald-700 dark:text-emerald-300" : r.deep.roe < 8 ? "text-amber-700 dark:text-amber-300" : "text-term-subtle"}>
                        {fmtNum(r.deep.roe, 1)}
                      </span>
                    ) : (
                      <span className="text-term-faint">—</span>
                    )}
                  </td>
                  <td className="hidden py-3 pr-2 text-right font-mono text-13 lg:table-cell">
                    {r.deep?.revenueCagr5y != null ? (
                      <span className={r.deep.revenueCagr5y >= 10 ? "text-emerald-700 dark:text-emerald-300" : r.deep.revenueCagr5y < 0 ? "text-rose-700/80 dark:text-rose-300/80" : "text-term-subtle"}>
                        {fmtNum(r.deep.revenueCagr5y, 1)}
                      </span>
                    ) : (
                      <span className="text-term-faint">—</span>
                    )}
                  </td>
                  <td className="hidden py-3 pr-2 text-right font-mono text-13 lg:table-cell">
                    {r.deep?.debtToEquity != null ? (
                      <span className={r.deep.debtToEquity > 1 ? "text-amber-700 dark:text-amber-300" : "text-term-subtle"}>
                        {fmtNum(r.deep.debtToEquity, 2)}
                      </span>
                    ) : (
                      <span className="text-term-faint">—</span>
                    )}
                  </td>
                  <td className="hidden py-3 pr-2 text-right font-mono text-13 text-term-subtle sm:table-cell">
                    {r.divYieldPct != null && r.divYieldPct > 0 ? fmtNum(r.divYieldPct, 1) : "—"}
                  </td>
                  <td className="hidden py-3 pr-2 text-right font-mono text-13 text-term-subtle lg:table-cell">
                    {r.week52PosPct != null ? `${fmtNum(r.week52PosPct, 0)}%` : "—"}
                  </td>
                  <td className="hidden max-w-65 truncate py-3 pr-2 text-13 lg:table-cell" title={r.verdict ?? undefined}>
                    {r.depth === "deep" && r.score != null && (
                      <span className={cn("mr-1 font-mono text-12 font-semibold", scoreTone(r.score))}>[{r.score}]</span>
                    )}
                    <span className={isClassification(r.verdict) ? classificationTextTone(r.verdict) : "text-term-muted"}>
                      {r.verdict ?? "—"}
                    </span>
                    {r.deep?.valuationVerdict && r.deep.valuationVerdict !== "Cannot assess" && (
                      <span className="ml-1 text-12 text-term-faint">· {r.deep.valuationVerdict}</span>
                    )}
                    {(r.deep?.redFlagHigh ?? 0) > 0 && (
                      <span className="ml-1 text-12 text-rose-700/80 dark:text-rose-300/80" title={`${r.deep?.redFlagHigh} high-severity potential risks — see the report's red-flag list`}>
                        ⚑{r.deep?.redFlagHigh}
                      </span>
                    )}
                  </td>
                  <td className="py-3">
                    <span className="flex max-w-32.5 flex-wrap gap-1">
                      {r.flags.slice(0, 3).map((f) => (
                        <FlagBadge key={f} flag={f} />
                      ))}
                      {r.flags.length > 3 && (
                        <span className="text-12 text-term-faint">+{r.flags.length - 3}</span>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-13 tabular-nums text-term-faint">
            {total ? `${(page - 1) * 50 + 1}–${Math.min(page * 50, total)} of ${total}` : "0 rows"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border bg-term-surface px-3 text-13 text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" /> Previous
            </button>
            <span className="text-13 tabular-nums text-term-subtle">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border bg-term-surface px-3 text-13 text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label="Next page"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

function PhaseChecklist({
  phases,
  onGoEngines,
}: {
  phases?: AutoPhaseStatus[];
  onGoEngines?: () => void;
}) {
  if (!phases || phases.length === 0) return null;
  const done = phases.filter((p) => p.lastRunAt != null).length;
  return (
    <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-2 text-13 font-medium text-term-faint">
          <CalendarClock className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
          Automatic phases — {done} of {phases.length} have run
        </span>
        {onGoEngines && (
          <button
            type="button"
            onClick={onGoEngines}
            className="ml-auto inline-flex h-9 items-center gap-1 rounded-md border border-term-border-strong bg-term-surface px-2 text-13 font-semibold text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
            title="The engine registry — every engine listed and explained (methodology panel)"
          >
            <Layers className="h-4 w-4" /> Engine registry →
          </button>
        )}
      </div>
      <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {phases.map((p) => (
          <li key={p.id} className="flex min-w-0 items-baseline gap-2 text-13">
            {p.lastRunAt != null ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 translate-y-0.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            ) : (
              <Circle className="h-4 w-4 shrink-0 translate-y-0.5 text-term-faint" aria-hidden />
            )}
            <span className={cn("min-w-0", p.lastRunAt != null ? "text-term-subtle" : "text-term-faint")} title={p.lastError ?? `${p.name} — last run ${p.lastRunAt ? new Date(p.lastRunAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) + " IST" : "pending"}`}>
              {p.name}
              {p.lastRunAt != null && <span className="ml-1 tabular-nums text-emerald-700/80 dark:text-emerald-300/80">· {p.lastCount}</span>}
              {p.lastRunAt != null && (
                <span className="ml-1 text-term-faint">
                  {new Date(p.lastRunAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusTile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-md border border-term-border bg-term-bg px-3 py-2">
      <div className="text-13 font-medium text-term-faint">{label}</div>
      <div className="mt-1 font-mono text-sm font-semibold text-term-fg">{value}</div>
      <div className="mt-1 line-clamp-2 text-12 leading-snug text-term-faint" title={hint}>
        {hint}
      </div>
    </div>
  );
}

function ReportList({
  title,
  icon,
  items,
  empty,
}: {
  title: string;
  icon: React.ReactNode;
  items: React.ReactNode[];
  empty: string;
}) {
  return (
    <div className="rounded-md border border-term-border/60 bg-term-bg/50 p-3">
      <div className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        {icon}
        {title}
      </div>
      {items.length === 0 ? (
        <p className="py-3 text-center text-13 text-term-faint">{empty}</p>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">{items}</ul>
      )}
    </div>
  );
}

function MoverRow({ m, onOpen, right }: { m: MoverLite; onOpen: (t: string) => void; right: React.ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(m.ticker)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-teal-500/10 focus-visible:outline-none focus-visible:bg-teal-500/10 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="w-24 shrink-0 truncate font-mono text-13 font-semibold text-teal-700 dark:text-teal-300" title={m.ticker}>
          {m.ticker}
        </span>
        <span className="hidden w-32 shrink-0 truncate text-13 text-term-muted sm:inline" title={m.name}>
          {m.name}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap gap-1">
            {m.depth === "deep" && (
              <span className="rounded-md border border-teal-500/30 bg-teal-500/10 px-1.5 py-0.5 text-12 font-semibold text-teal-700 dark:text-teal-300" title="Full study done — complete statements imported and scored">Full study</span>
            )}
            {m.queued && (
              <span
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-12 font-semibold text-amber-700 dark:text-amber-300"
                title="Waiting for its full study — the automatic rollout imports its statements and computes the saved analysis"
              >
                Full study queued
              </span>
            )}
            {m.flags.slice(0, 3).map((f) => (
              <FlagBadge key={f} flag={f} />
            ))}
          </span>
        </span>
        <span className="shrink-0 text-right">{right}</span>
      </button>
    </li>
  );
}
