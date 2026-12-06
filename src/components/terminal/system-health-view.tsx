"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtDataBytes } from "@/lib/format";
import { SectionCard, Stat, SkeletonRows, StatusPill } from "./ui-bits";
import { ViewHeader } from "./view-header";
import type { View } from "./app-shell";
import {
  HeartPulse,
  ShieldCheck,
  Clock,
  Wrench,
  Activity,
  CheckCircle2,
  AlertTriangle,
  Database,
  RotateCw,
} from "lucide-react";
import { AppLogPanel } from "./app-log-panel";
import { LogsDownloadButton, LogsDownloadHint } from "./logs-download-button";

interface SourceRow {
  sourceId: string;
  entityKind: string;
  entities: number;
  completeEntities: number;
  failingFlags: number;
  evictions: number;
  lastServedAt: string | null;
  lastFailedAt: string | null;
  status: string;
  note?: string | null;
}

interface ProblemRow {
  kind: string;
  where: string;
  detail: string | null;
  severity: string;
  status: string;
  createdAt: string;
  updatedAt: string | null;
}

interface HealRow {
  category: string;
  routine: string;
  action: string;
  rowsAffected: number;
  outcome: string;
  createdAt: string;
}

interface VerificationLite {
  total: number;
  verified: number;
  partial: number;
  rejected: number;
  unverified: number;
  byKind?: Array<{ entityKind: string; verified: number; partial: number; rejected: number; unverified: number }>;
  recentRejected?: Array<{ entityKind: string; entityKey: string; field: string | null; reason: string | null; createdAt: string }>;
}

interface DbHealth {
  dbFileBytes: number | null;
  tableCounts: Array<{ table: string; rows: number }> | null;
  lastBackupAt: string | null;
}

interface DuplicatesRead {
  companiesByTicker: number;
  fundsByAmfiCode: number;
  pricePointDuplicates: number;
  goalSnapshotDuplicates: number;
  note: string;
}

interface CoverageRead {
  stockPricePoints: { count: number; firstDateKey: string | null; lastDateKey: string | null } | null;
  goalSnapshots: { count: number; firstDateKey: string | null; lastDateKey: string | null } | null;
  fundNavPoints: { count: number; firstDateKey: string | null; lastDateKey: string | null } | null;
  researchResults: { count: number; firstAsOf: string | null; lastAsOf: string | null } | null;
  signalRecords: { count: number; firstAt: string | null; lastAt: string | null } | null;
  predictionSnapshots: { count: number; firstAt: string | null; lastAt: string | null } | null;
}

interface HealthResponse {
  asOf: string;
  overall: { label: string; note: string };
  sources: SourceRow[];
  verification: VerificationLite | null;
  problems: ProblemRow[];
  healLog: HealRow[];
  schedulers: {
    engineBase: number;
    researchLedger: number;
    researchDeep: number;
    lastAnnouncementDateKey: string | null;
    lastGoalSnapshotKey: string | null;
    lastPredictionAt: string | null;
  };
  dbHealth: DbHealth;
  duplicates: DuplicatesRead | null;
  coverage: CoverageRead | null;
  rateLimits: { count: number; recent: Array<{ when: string; detail: string }> } | null;
  syncJobs: Array<{ when: string; action: string; note: string }> | null;
}

interface WalkForwardStatus {
  progress: { lastRunAt: string; monthsDone: string[]; rowsWritten: number; skipped: number } | null;
  reconstructedTotal: number;
  universe: { companies: number; withAtLeastTwoFys: number; minFys: number; minCloses: number; note: string };
  defaults: { months: number; maxMonths: number; method: string };
  caveats: string[];
  note: string;
}

interface MathAuditStatus {
  allPass: boolean;
  formulas: number;
  passed: number;
  failed: number;
  enginesAudited: number;
  verdict: string;
}

interface LogTail {
  lines: string[];
  note: string;
}

function statusTone(s: string): { chip: string; dot: string } {
  switch (s) {
    case "HEALTHY":
      return { chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-500" };
    case "RECOVERED":
      return { chip: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300", dot: "bg-teal-500" };
    case "WARNING":
      return { chip: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300", dot: "bg-amber-500" };
    case "FALLBACK":
      return { chip: "border-amber-600/50 border-dashed bg-amber-500/10 text-amber-700 dark:text-amber-300", dot: "bg-amber-600" };
    case "FAILED":
      return { chip: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300", dot: "bg-rose-500" };
    case "STALE":
      return { chip: "border-term-border-strong bg-term-inset text-term-muted", dot: "bg-term-faint" };
    default:
      return { chip: "border-dashed border-term-border-strong bg-term-inset/50 text-term-faint", dot: "bg-term-faintest" };
  }
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago · ${d.toISOString().slice(0, 10)}`;
}

function severityTone(s: string): string {
  if (s === "high") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  if (s === "info") return "border-term-border bg-term-inset text-term-faint";
  return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
}

export function SystemHealthView({ onGo }: { onGo: (v: View) => void }) {
  const [data, setData] = React.useState<HealthResponse | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);

  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
  const [kindFilter, setKindFilter] = React.useState<string>("");
  const [walkForward, setWalkForward] = React.useState<WalkForwardStatus | null>(null);
  const [walkForwardFailed, setWalkForwardFailed] = React.useState(false);
  const [mathAudit, setMathAudit] = React.useState<MathAuditStatus | null>(null);
  const [mathAuditFailed, setMathAuditFailed] = React.useState(false);
  const [logTail, setLogTail] = React.useState<LogTail | null>(null);
  const [logTailFailed, setLogTailFailed] = React.useState(false);
  const [logsRefreshing, setLogsRefreshing] = React.useState(false);

  const loadHealth = React.useCallback(() => {
    setRefreshing(true);
    fetch("/api/system-health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("health"))))
      .then((d: HealthResponse) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => setRefreshing(false));
  }, []);

  const loadWalkForward = React.useCallback(() => {
    fetch("/api/walk-forward", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("walk-forward"))))
      .then((d: WalkForwardStatus) => {
        setWalkForward(d);
        setWalkForwardFailed(false);
      })
      .catch(() => setWalkForwardFailed(true));
  }, []);

  const loadMathAudit = React.useCallback(() => {
    fetch("/api/math-audit", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("math-audit"))))
      .then((d: MathAuditStatus) => {
        setMathAudit(d);
        setMathAuditFailed(false);
      })
      .catch(() => setMathAuditFailed(true));
  }, []);

  const loadLogs = React.useCallback(() => {
    setLogsRefreshing(true);
    fetch("/api/system-logs?lines=150", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("system-logs"))))
      .then((d: LogTail) => {
        setLogTail(d);
        setLogTailFailed(false);
      })
      .catch(() => setLogTailFailed(true))
      .finally(() => setLogsRefreshing(false));
  }, []);

  React.useEffect(() => {
    loadHealth();
  }, [loadHealth]);
  React.useEffect(() => {
    loadWalkForward();
  }, [loadWalkForward]);
  React.useEffect(() => {
    loadMathAudit();
  }, [loadMathAudit]);
  React.useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const refreshAll = React.useCallback(() => {
    loadHealth();
    loadWalkForward();
    loadMathAudit();
  }, [loadHealth, loadWalkForward, loadMathAudit]);

  const counts = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const s of data?.sources ?? []) m.set(s.status, (m.get(s.status) ?? 0) + 1);
    return m;
  }, [data]);

  const openProblems = (data?.problems ?? []).filter((p) => p.status === "open");

  const kindQuery = kindFilter.trim().toLowerCase();
  const visibleSources = React.useMemo(
    () => (statusFilter === "ALL" ? (data?.sources ?? []) : (data?.sources ?? []).filter((s) => s.status === statusFilter)),
    [data, statusFilter],
  );
  const visibleProblems = React.useMemo(
    () => (kindQuery === "" ? (data?.problems ?? []) : (data?.problems ?? []).filter((p) => p.kind.toLowerCase().includes(kindQuery))),
    [data, kindQuery],
  );

  const dup = data?.duplicates ?? null;
  const dupTotal = dup ? dup.companiesByTicker + dup.fundsByAmfiCode + dup.pricePointDuplicates + dup.goalSnapshotDuplicates : null;
  const cov = data?.coverage ?? null;
  const coverageRows: Array<{ dataset: string; count: number | null; first: string | null; last: string | null }> = cov
    ? [
        { dataset: "Stock price points", count: cov.stockPricePoints?.count ?? null, first: cov.stockPricePoints?.firstDateKey ?? null, last: cov.stockPricePoints?.lastDateKey ?? null },
        { dataset: "Goal snapshots", count: cov.goalSnapshots?.count ?? null, first: cov.goalSnapshots?.firstDateKey ?? null, last: cov.goalSnapshots?.lastDateKey ?? null },
        { dataset: "Fund NAV points", count: cov.fundNavPoints?.count ?? null, first: cov.fundNavPoints?.firstDateKey ?? null, last: cov.fundNavPoints?.lastDateKey ?? null },
        { dataset: "Research results", count: cov.researchResults?.count ?? null, first: cov.researchResults?.firstAsOf ?? null, last: cov.researchResults?.lastAsOf ?? null },
        { dataset: "Signal records", count: cov.signalRecords?.count ?? null, first: cov.signalRecords?.firstAt ?? null, last: cov.signalRecords?.lastAt ?? null },
        { dataset: "Prediction snapshots", count: cov.predictionSnapshots?.count ?? null, first: cov.predictionSnapshots?.firstAt ?? null, last: cov.predictionSnapshots?.lastAt ?? null },
      ]
    : [];

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<HeartPulse className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        title="System Health"
        plain="How reliable the terminal's data is right now — every source's runtime health, what was verified, what failed, and what the self-heal engine did about it."
        help="SOURCES shows every website the terminal reads with its RUNTIME record from the stored flag ledger — entities served, complete coverage, failures, evictions, and exact last-served / last-failed timestamps, classified HEALTHY · RECOVERED · WARNING · FALLBACK (blocked site, same dataset covered by another live source) · FAILED · STALE · UNVERIFIED (a source that has never served verified data is never labelled healthy). VERIFICATION is the crosscheck-before-implement engine: fetched numbers are cross-checked between sources before storage; REJECTED data is dropped and logged, never written to the research tables. SCHEDULED AGENTS shows the armed passes' stored footprints — evidence of the last run, not promises. PROBLEMS is the self-heal engine's intake (open first); the HEAL LOG records every change the engine actually made, with rows affected and outcome. DATABASE HEALTH, DUPLICATES, COVERAGE and RATE LIMITING read the local store directly (a check that cannot run stays empty with a reason — never green by default). The full formula audit stays in Settings → Health; the launch/error log lives at the bottom of this view."
        onMethodology={() => onGo("screener")}
      />


      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-term-border bg-term-surface px-3 py-2">
        <button
          type="button"
          onClick={refreshAll}
          disabled={refreshing}
          aria-label="Refresh the system health read"
          className="inline-flex items-center gap-2 rounded-md border border-term-border-strong bg-term-inset px-3 py-1 text-12 font-medium text-term-fg transition-colors hover:border-teal-500/50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <RotateCw className={cn("h-4 w-4", refreshing && "animate-spin")} aria-hidden />
          Refresh
        </button>
        {data && (
          <span className="font-mono text-12 text-term-faint" title={data.asOf}>
            as of {new Date(data.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label htmlFor="sh-status-filter" className="text-12 text-term-faint">
            Source status
          </label>
          <select
            id="sh-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter the data sources table by status"
            className="h-8 rounded-md border border-input bg-term-surface px-2 font-mono text-12 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="ALL">All statuses</option>
            {["HEALTHY", "RECOVERED", "WARNING", "FALLBACK", "FAILED", "STALE", "UNVERIFIED"].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <label htmlFor="sh-kind-filter" className="text-12 text-term-faint">
            Problem kind
          </label>
          <input
            id="sh-kind-filter"
            type="text"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            placeholder="e.g. rate-limit"
            autoComplete="off"
            aria-label="Filter the problems list by kind"
            className="h-8 w-36 rounded-md border border-input bg-term-surface px-2 font-mono text-12 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </span>
      </div>

      {failed ? (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          The health read could not be built — try again in a moment.
        </p>
      ) : data == null ? (
        <SkeletonRows rows={3} ariaLabel="Reading the system health" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-term-border bg-term-surface px-4 py-3">
            <span className={cn("inline-flex h-4 w-4 rounded-full", statusTone(data.overall.label).dot)} aria-hidden />
            <span className="text-15 font-bold tracking-tight text-term-fg">{data.overall.label}</span>
            <span className="text-13 text-term-muted">{data.overall.note}</span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {["HEALTHY", "RECOVERED", "WARNING", "FALLBACK", "FAILED", "STALE", "UNVERIFIED"].map(
                (s) => counts.get(s) ? (
                  <span key={s} className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold", statusTone(s).chip)}>
                    {s} {counts.get(s)}
                  </span>
                ) : null,
              )}
            </span>
          </div>

          <SectionCard title="Data sources — runtime health" subtitle="Every website the terminal reads, from the stored per-entity flag ledger">
            {data.sources.length === 0 ? (
              <p className="text-13 leading-relaxed text-term-faint">
                No source has served data yet — run a fetch (the auto-import pilot or any tracker view) and every source
                is verified here with its real record.
              </p>
            ) : visibleSources.length === 0 ? (
              <p className="text-13 leading-relaxed text-term-faint">
                No source row currently holds status {statusFilter} — switch the filter back to All statuses to see the
                full ledger ({data.sources.length} source row(s) on record).
              </p>
            ) : (
              <div className="max-h-104 overflow-auto scrollbar">
                {statusFilter !== "ALL" && (
                  <p className="mb-2 text-12 text-term-faint" role="status">
                    showing {visibleSources.length} of {data.sources.length} source row(s) with status {statusFilter}
                  </p>
                )}
                <table className="w-full min-w-170 text-left text-13">
                  <thead className="sticky top-0 bg-term-inset">
                    <tr className="border-b border-term-border text-12 text-term-faint">
                      <th className="py-3 pl-3 pr-3 font-medium">Source</th>
                      <th className="py-3 pr-3 font-medium">Kind</th>
                      <th className="py-3 pr-3 text-right font-medium" title="Entities this source has served (funds / companies)">Entities</th>
                      <th className="py-3 pr-3 text-right font-medium" title="Entities where this ONE source covers every required field">Complete</th>
                      <th className="py-3 pr-3 text-right font-medium" title="Flags with recorded failures">Failing</th>
                      <th className="py-3 pr-3 text-right font-medium" title="Cumulative stale-field evictions (data that disappeared from this source)">Evictions</th>
                      <th className="py-3 pr-3 font-medium">Last served</th>
                      <th className="py-3 pr-3 font-medium">Last failed</th>
                      <th className="py-3 pr-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-term-border/60">
                    {visibleSources.map((s) => (
                      <tr key={`${s.sourceId}-${s.entityKind}`} className="hover:bg-term-inset/30">
                        <td className="py-3 pl-3 pr-3 font-mono font-semibold text-term-fg">{s.sourceId}</td>
                        <td className="py-3 pr-3 text-term-muted">{s.entityKind}</td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-subtle">{s.entities}</td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-subtle">{s.completeEntities}</td>
                        <td className={cn("py-3 pr-3 text-right font-mono tabular-nums", s.failingFlags > 0 ? "font-semibold text-amber-700 dark:text-amber-300" : "text-term-faint")}>{s.failingFlags}</td>
                        <td className={cn("py-3 pr-3 text-right font-mono tabular-nums", s.evictions > 0 ? "text-term-muted" : "text-term-faint")}>{s.evictions}</td>
                        <td className="py-3 pr-3 font-mono text-12 text-term-subtle">{fmtWhen(s.lastServedAt)}</td>
                        <td className="py-3 pr-3 font-mono text-12 text-term-subtle">{fmtWhen(s.lastFailedAt)}</td>
                        <td className="py-3 pr-3">
                          <span
                            className={cn("inline-flex items-center gap-2 rounded-md border px-2 py-1 font-mono text-11 font-semibold", statusTone(s.status).chip)}
                            title={s.note ?? undefined}
                          >
                            <span className={cn("h-2 w-2 rounded-full", statusTone(s.status).dot)} aria-hidden />
                            {s.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-12 leading-snug text-term-faint">
              UNVERIFIED = this source has never served stored data. STALE = served once, nothing in 14 days. FALLBACK =
              the site is blocked or down right now, but another live source has served the same dataset within the
              last 7 days — the pipeline is covered (hover the chip for the note; it is not counted as a failure). The
              static directory of all 67 documented sources + priority chains lives in Settings → Websites.
            </p>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Database health" subtitle="The local SQLite store: file size, per-table row counts, last backup">
              <div className="space-y-3">
                <Stat
                  label="DATABASE FILE"
                  value={fmtDataBytes(data.dbHealth.dbFileBytes)}
                  sub={data.dbHealth.dbFileBytes == null ? "the runtime database file could not be read — nothing assumed" : "the live database on disk (next to it: backups/ and logs/)"}
                />
                <p className="flex flex-wrap items-baseline gap-x-2 text-12 text-term-faint">
                  <span className="font-medium text-term-muted">Last backup</span>
                  {data.dbHealth.lastBackupAt ? (
                    <span className="font-mono text-term-fg" title={data.dbHealth.lastBackupAt}>
                      {fmtWhen(data.dbHealth.lastBackupAt)}
                    </span>
                  ) : (
                    <span className="font-mono text-term-faint" title="no backup file found">
                      —
                    </span>
                  )}
                  <span className="text-12 text-term-faint">(newest file in db/backups)</span>
                </p>
                {data.dbHealth.tableCounts == null ? (
                  <p className="text-12 leading-relaxed text-term-faint">
                    Row counts could not be read right now — this stays empty rather than guessing.
                  </p>
                ) : (
                  <ul className="grid grid-cols-2 gap-x-5 gap-y-1" aria-label="Row counts per table">
                    {data.dbHealth.tableCounts.map((t) => (
                      <li key={t.table} className="flex items-baseline justify-between gap-2 border-b border-term-border/40 pb-1">
                        <span className="truncate font-mono text-12 text-term-muted" title={t.table}>
                          {t.table}
                        </span>
                        <span className="ml-auto font-mono tabular-nums text-12 text-term-fg">{t.rows.toLocaleString("en-IN")}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Duplicates — integrity check" subtitle="Unique-key groups holding more than one row (constraints should hold every one at 0)">
              {dup == null ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  The duplicate check could not run right now — this space stays empty rather than claiming clean.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat
                      label="COMPANY × TICKER"
                      value={dup.companiesByTicker.toLocaleString("en-IN")}
                      tone={dup.companiesByTicker > 0 ? "text-rose-700 dark:text-rose-300" : undefined}
                    />
                    <Stat
                      label="FUND × AMFI CODE"
                      value={dup.fundsByAmfiCode.toLocaleString("en-IN")}
                      tone={dup.fundsByAmfiCode > 0 ? "text-rose-700 dark:text-rose-300" : undefined}
                    />
                    <Stat
                      label="PRICE × TICKER+DAY"
                      value={dup.pricePointDuplicates.toLocaleString("en-IN")}
                      tone={dup.pricePointDuplicates > 0 ? "text-rose-700 dark:text-rose-300" : undefined}
                    />
                    <Stat
                      label="GOAL × DAY"
                      value={dup.goalSnapshotDuplicates.toLocaleString("en-IN")}
                      tone={dup.goalSnapshotDuplicates > 0 ? "text-rose-700 dark:text-rose-300" : undefined}
                    />
                  </div>
                  {dupTotal === 0 ? (
                    <p className="flex items-center gap-2 text-13 font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                      clean — every unique constraint holds
                    </p>
                  ) : (
                    <p className="flex items-start gap-2 text-13 font-medium text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
                      {dupTotal} duplicate-key group(s) above 0 — a real integrity finding, listed exactly.
                    </p>
                  )}
                  <p className="text-12 leading-snug text-term-faint">{dup.note}</p>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Historical coverage" subtitle="Stored rows and their first → last span per dataset — what the terminal actually holds">
              {cov == null ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  The coverage read could not be built right now — nothing assumed about what is stored.
                </p>
              ) : (
                <div className="overflow-x-auto scrollbar">
                  <table className="w-full min-w-100 text-left text-12">
                    <thead>
                      <tr className="border-b border-term-border text-11 text-term-faint">
                        <th className="py-3 pr-3 font-medium">Dataset</th>
                        <th className="py-3 pr-3 text-right font-medium">Rows</th>
                        <th className="py-3 pr-3 font-medium">First → last</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-term-border/60">
                      {coverageRows.map((r) => (
                        <tr key={r.dataset} className="hover:bg-term-inset/30">
                          <td className="py-3 pr-3 text-term-muted">{r.dataset}</td>
                          <td className={cn("py-3 pr-3 text-right font-mono tabular-nums", r.count == null ? "text-term-faint" : "text-term-subtle")}>
                            {r.count == null ? "—" : r.count.toLocaleString("en-IN")}
                          </td>
                          <td className="py-3 pr-3 font-mono text-11 text-term-subtle">
                            {r.count == null ? (
                              <span title="this dataset's read failed — nothing assumed">—</span>
                            ) : r.count === 0 ? (
                              <span className="text-term-faint" title="read succeeded, zero rows stored">
                                no rows yet
                              </span>
                            ) : r.first && r.last ? (
                              `${r.first} → ${r.last}`
                            ) : (
                              <span title="rows exist but carry no usable date stamp yet">dates not stamped</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Rate limiting — the polite fetcher's cost" subtitle="Every logged 429 / throttle / rate-limit event, from the problem ledger">
              {data.rateLimits == null ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  The rate-limit ledger could not be read right now — nothing assumed (an unreadable ledger is never
                  &quot;0 events&quot;).
                </p>
              ) : data.rateLimits.count === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">No rate-limit events logged.</p>
              ) : (
                <div className="space-y-3">
                  <Stat
                    label="RATE-LIMIT EVENTS"
                    value={data.rateLimits.count.toLocaleString("en-IN")}
                    sub="all time, from ProblemLog (kind or detail mentions rate / 429 / throttling)"
                    tone="text-amber-700 dark:text-amber-300"
                  />
                  {data.rateLimits.recent.length === 0 ? (
                    <p className="text-12 leading-snug text-term-faint">
                      the recent list came back empty — the count above is what the ledger holds.
                    </p>
                  ) : (
                    <ul className="max-h-40 divide-y divide-term-border/60 overflow-y-auto scrollbar rounded-md border border-term-border" aria-label="Recent rate-limit events">
                      {data.rateLimits.recent.map((r, i) => (
                        <li key={i} className="px-3 py-2">
                          <p className="font-mono text-11 text-term-faint" title={r.when}>
                            {fmtWhen(r.when)}
                          </p>
                          <p className="line-clamp-2 text-12 leading-snug text-term-muted" title={r.detail}>
                            {r.detail}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Data verification — crosscheck before implement" subtitle="Fetched numbers cross-checked between sources before storage; REJECTED data never enters the research tables">
              {data.verification == null || data.verification.total === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  No verification rows yet — the ledger fills as fetches run (every fetched quote, NAV and fund fact is
                  cross-checked before it is stored).
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="VERIFIED" value={data.verification.verified.toLocaleString("en-IN")} sub="cross-checked + applied" tone="text-emerald-700 dark:text-emerald-300" />
                    <Stat label="PARTIAL" value={data.verification.partial.toLocaleString("en-IN")} sub="price verified, rest single-source" tone="text-amber-700 dark:text-amber-300" />
                    <Stat label="REJECTED" value={data.verification.rejected.toLocaleString("en-IN")} sub="dropped, never stored" tone="text-rose-700 dark:text-rose-300" />
                    <Stat label="UNVERIFIED" value={data.verification.unverified.toLocaleString("en-IN")} sub="single-source, flagged" />
                  </div>
                  <details className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-2">
                    <summary className="cursor-pointer select-none text-13 font-medium text-term-subtle hover:text-term-fg">
                      Why rows land in PARTIAL / REJECTED / UNVERIFIED — the causes and what fixes them
                    </summary>
                    <ul className="mt-2 space-y-2 text-12 leading-relaxed text-term-faint">
                      <li>
                        <span className="font-semibold text-term-subtle">UNVERIFIED</span> — only one source could be
                        reached for the field (the crosscheck engine never marks a single-source number as verified).
                        Common cause: a secondary source is temporarily unreachable — a datacenter-walled site or a
                        cool-down after rate limiting. The number is still stored and flagged; the next sweep that
                        reaches the second source upgrades the row.
                      </li>
                      <li>
                        <span className="font-semibold text-term-subtle">PARTIAL</span> — the price cross-checked clean
                        between sources but a derived field (market cap, 52-week band) exists on only one side. This is
                        the normal state when the secondary lane serves quotes without fundamentals. Nothing is wrong;
                        the verdict is honest.
                      </li>
                      <li>
                        <span className="font-semibold text-term-subtle">REJECTED</span> — a hard guard tripped: two
                        sources disagreed beyond tolerance on the price itself, an order-win value does not appear in
                        its own text, or an extraction contradicts the headline. The row is dropped (never stored) and
                        the reason is kept for audit. A rejected row means the guard worked, not that data was lost.
                      </li>
                    </ul>
                  </details>
                  {(data.verification.byKind ?? []).length > 0 && (
                    <details className="rounded-md border border-term-border/60 px-3 py-2">
                      <summary className="cursor-pointer select-none text-13 font-medium text-term-subtle hover:text-term-fg">
                        Verdicts by data kind ({(data.verification.byKind ?? []).length} lanes)
                      </summary>
                      <div className="mt-2 max-h-48 overflow-auto scrollbar rounded-md border border-term-border">
                        <table className="w-full min-w-105 text-12">
                          <thead className="sticky top-0 bg-term-surface text-left text-11 uppercase tracking-wider text-term-faint">
                            <tr>
                              <th className="px-2 py-3 font-medium">Kind</th>
                              <th className="px-2 py-3 text-right font-medium">Verified</th>
                              <th className="px-2 py-3 text-right font-medium">Partial</th>
                              <th className="px-2 py-3 text-right font-medium">Rejected</th>
                              <th className="px-2 py-3 text-right font-medium">Unverified</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-term-border/60">
                            {(data.verification.byKind ?? []).map((k) => (
                              <tr key={k.entityKind}>
                                <td className="px-2 py-3 font-mono text-term-fg">{k.entityKind}</td>
                                <td className="px-2 py-3 text-right font-mono text-emerald-700 dark:text-emerald-300">{k.verified.toLocaleString("en-IN")}</td>
                                <td className="px-2 py-3 text-right font-mono text-amber-700 dark:text-amber-300">{k.partial.toLocaleString("en-IN")}</td>
                                <td className="px-2 py-3 text-right font-mono text-rose-700 dark:text-rose-300">{k.rejected.toLocaleString("en-IN")}</td>
                                <td className="px-2 py-3 text-right font-mono text-term-subtle">{k.unverified.toLocaleString("en-IN")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                  {(data.verification.recentRejected ?? []).length > 0 && (
                    <div>
                      <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-faint">Recent rejections — and why</p>
                      <ul className="max-h-40 divide-y divide-term-border/60 overflow-auto scrollbar rounded-md border border-term-border">
                        {(data.verification.recentRejected ?? []).slice(0, 8).map((r, i) => (
                          <li key={i} className="px-3 py-2">
                            <p className="flex flex-wrap items-baseline gap-x-2 text-12">
                              <span className="font-mono font-semibold text-term-fg">{r.entityKey}</span>
                              <span className="text-term-faint">{r.entityKind}{r.field ? ` · ${r.field}` : ""}</span>
                              <span className="ml-auto font-mono text-11 text-term-faint">{fmtWhen(r.createdAt)}</span>
                            </p>
                            {r.reason && <p className="truncate text-12 text-term-faint" title={r.reason}>{r.reason}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </SectionCard>

            <SectionCard title="Scheduled agents — stored footprints" subtitle="The armed passes' last-known evidence (not promises)">
              <ul className="space-y-2">
                {[
                  { icon: Database, label: "Daily research pass", value: `${data.schedulers.engineBase.toLocaleString("en-IN")} companies in the engine base · ${data.schedulers.researchLedger.toLocaleString("en-IN")} rows in the daily ledger`, when: null as string | null },
                  { icon: Activity, label: "Announcements feed", value: data.schedulers.lastAnnouncementDateKey ? `last announcement day ${data.schedulers.lastAnnouncementDateKey}` : "no announcement stored yet", when: null },
                  { icon: Clock, label: "Goal snapshot ledger", value: data.schedulers.lastGoalSnapshotKey ? `last daily snapshot ${data.schedulers.lastGoalSnapshotKey}` : "no snapshot written yet", when: null },
                  { icon: CheckCircle2, label: "Prediction ledger", value: data.schedulers.lastPredictionAt ? `last prediction written ${fmtWhen(data.schedulers.lastPredictionAt)}` : "no prediction stored yet", when: data.schedulers.lastPredictionAt },
                ].map((row) => (
                  <li key={row.label} className="flex items-start gap-3 rounded-md border border-term-border/60 px-3 py-2">
                    <row.icon className="mt-1 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-13 font-medium text-term-fg">{row.label}</span>
                      <span className="block text-12 text-term-faint">{row.value}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-12 leading-snug text-term-faint">
                The passes run 18:45–22:30 IST windows (auto-fetch gated). The full formula self-audit and the deep
                verification panel stay in Settings → Health.
              </p>
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="Problems — the self-heal engine's intake"
              subtitle={`${openProblems.length} open · exact timestamps, never hidden`}
              actions={
                <LogsDownloadButton
                  what="errors"
                  label="Download error logs"
                  title="Download the full problem ledger + log tails as a JSON file — every recorded error, exactly as stored"
                  variant="plain"
                />
              }
            >
              <LogsDownloadHint className="mb-2" />
              {data.problems.length === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  No problems logged — the ledger records fetch failures, engine errors, data gaps, stale data and
                  rate-limits as they happen.
                </p>
              ) : visibleProblems.length === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  No problems match kind &quot;{kindFilter.trim()}&quot; — clear the filter to see the full intake
                  ({data.problems.length} problem(s) on record).
                </p>
              ) : (
                <>
                  {kindQuery !== "" && (
                    <p className="mb-2 text-12 text-term-faint" role="status">
                      showing {visibleProblems.length} of {data.problems.length} problem(s) matching kind &quot;{kindFilter.trim()}&quot;
                    </p>
                  )}
                  <ul className="max-h-72 space-y-2 overflow-y-auto scrollbar pr-1">
                    {visibleProblems.slice(0, 12).map((p, i) => (
                      <li key={i} className={cn("rounded-md border px-3 py-2", p.status === "open" ? "border-term-border bg-term-inset/30" : "border-term-border/50 bg-term-surface opacity-70")}>
                        <p className="flex flex-wrap items-baseline gap-x-2 text-12">
                          <span className={cn("rounded-md border px-1 py-1 font-mono text-11 font-semibold uppercase", severityTone(p.severity))}>{p.kind}</span>
                          <span className="font-mono text-11 text-term-faint">{p.where}</span>
                          <span className="ml-auto font-mono text-11 text-term-faint">{fmtWhen(p.updatedAt ?? p.createdAt)}</span>
                          {p.status === "open" ? (
                            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-label="open" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-label={p.status} />
                          )}
                        </p>
                        {p.detail && <p className="mt-1 line-clamp-2 text-12 leading-snug text-term-faint" title={p.detail}>{p.detail}</p>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </SectionCard>

            <SectionCard
              title="Heal log — what the engine actually did"
              subtitle="Every change recorded: routine, rows affected, outcome"
              actions={
                <LogsDownloadButton
                  what="repair-targets"
                  label="Download repair targets"
                  title="Download the health engine's auto-repair targets — failing checks with their repair routines, open problems and the repair history — as a JSON file"
                  variant="plain"
                />
              }
            >
              {data.healLog.length === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  No heal actions yet — the engine logs every detect → repair → re-verify pass here, with rows affected.
                </p>
              ) : (
                <ul className="max-h-72 space-y-2 overflow-y-auto scrollbar pr-1">
                  {data.healLog.map((h, i) => (
                    <li key={i} className="rounded-md border border-term-border/60 px-3 py-2">
                      <p className="flex flex-wrap items-baseline gap-x-2 text-12">
                        <Wrench className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                        <span className="font-mono font-semibold text-term-fg">{h.routine}</span>
                        <span
                          className={cn(
                            "rounded-md border px-1 py-1 font-mono text-11 font-semibold",
                            h.outcome === "ok" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : h.outcome === "error" ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-term-border bg-term-inset text-term-faint",
                          )}
                        >
                          {h.outcome.toUpperCase()}
                        </span>
                        <span className="ml-auto font-mono text-11 text-term-faint">{fmtWhen(h.createdAt)}</span>
                      </p>
                      <p className="mt-1 text-12 leading-snug text-term-faint">{h.action} · {h.rowsAffected} row(s)</p>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Model pipeline" subtitle="The compute passes' stored evidence: scheduler stamps, walk-forward reconstruction, the formula audit">
              <div className="space-y-3">
                <ul className="space-y-2" aria-label="Scheduler stamps">
                  {[
                    { icon: Database, label: "Research base", value: `${data.schedulers.engineBase.toLocaleString("en-IN")} companies · ${data.schedulers.researchLedger.toLocaleString("en-IN")} daily-ledger rows` },
                    { icon: Activity, label: "Last announcement day", value: data.schedulers.lastAnnouncementDateKey ?? "— (none stored)" },
                    { icon: Clock, label: "Last goal snapshot", value: data.schedulers.lastGoalSnapshotKey ?? "— (none written)" },
                    { icon: CheckCircle2, label: "Last prediction", value: data.schedulers.lastPredictionAt ? fmtWhen(data.schedulers.lastPredictionAt) : "— (none stored)" },
                  ].map((row) => (
                    <li key={row.label} className="flex items-baseline gap-2 text-12">
                      <row.icon className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden />
                      <span className="text-term-muted">{row.label}</span>
                      <span className="ml-auto text-right font-mono text-12 text-term-subtle">{row.value}</span>
                    </li>
                  ))}
                </ul>

                <div className="rounded-md border border-term-border/60 px-3 py-2">
                  <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">Walk-forward reconstruction</p>
                  {walkForwardFailed ? (
                    <p className="text-12 leading-snug text-term-faint">
                      The walk-forward status could not be read — nothing assumed about the reconstruction.
                    </p>
                  ) : walkForward == null ? (
                    <p className="text-12 leading-snug text-term-faint">reading the stored progress…</p>
                  ) : walkForward.progress == null ? (
                    <p className="text-12 leading-snug text-term-faint">
                      never run yet — reconstruction is owner-triggered only (never auto-run);{" "}
                      {walkForward.universe.withAtLeastTwoFys.toLocaleString("en-IN")} of{" "}
                      {walkForward.universe.companies.toLocaleString("en-IN")} stored companies are reconstructable today.
                    </p>
                  ) : (
                    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-12 leading-snug">
                      <span className="font-mono text-13 font-semibold text-term-fg">
                        {walkForward.progress.monthsDone.length.toLocaleString("en-IN")} of {walkForward.defaults.months.toLocaleString("en-IN")}
                      </span>
                      <span className="text-term-muted">target month-ends reconstructed</span>
                      <span className="ml-auto font-mono text-12 text-term-faint">
                        {walkForward.progress.rowsWritten.toLocaleString("en-IN")} rows · {walkForward.progress.skipped.toLocaleString("en-IN")} skipped · last run {fmtWhen(walkForward.progress.lastRunAt)}
                      </span>
                    </p>
                  )}
                </div>

                <div className="rounded-md border border-term-border/60 px-3 py-2">
                  <p className="mb-2 flex flex-wrap items-center gap-x-2 text-12 font-semibold uppercase tracking-wider text-term-faint">
                    <span>Formula audit</span>
                    {mathAudit != null && <StatusPill status={mathAudit.allPass ? "HEALTHY" : "FAILED"} label={mathAudit.allPass ? "PASS" : "FAIL"} title={mathAudit.verdict} />}
                  </p>
                  {mathAuditFailed ? (
                    <p className="text-12 leading-snug text-term-faint">
                      The formula audit could not run — nothing assumed (never shown green without verification).
                    </p>
                  ) : mathAudit == null ? (
                    <p className="text-12 leading-snug text-term-faint">running the known-answer checks…</p>
                  ) : (
                    <p className="text-12 leading-snug text-term-muted">
                      <span className="font-mono font-semibold text-term-fg">{mathAudit.formulas.toLocaleString("en-IN")}-point</span> formula audit:{" "}
                      <span className={cn("font-mono font-semibold", mathAudit.allPass ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                        {mathAudit.allPass ? "PASS" : "FAIL"}
                      </span>{" "}
                      ({mathAudit.passed.toLocaleString("en-IN")}/{mathAudit.formulas.toLocaleString("en-IN")} checks ·{" "}
                      {mathAudit.enginesAudited.toLocaleString("en-IN")} engine groups)
                    </p>
                  )}
                </div>

                <div className="rounded-md border border-term-border/60 px-3 py-2">
                  <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">Sync jobs</p>
                  {data.syncJobs == null ? (
                    <p className="text-12 leading-snug text-term-faint">
                      No persisted sync-job ledger exists yet (the data-actions stage state is in-memory) — this stays
                      &quot;—&quot; rather than claiming no jobs ran.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {data.syncJobs.map((j, i) => (
                        <li key={i} className="text-12 leading-snug">
                          <span className="font-mono text-11 text-term-faint">{fmtWhen(j.when)}</span>{" "}
                          <span className="font-medium text-term-fg">{j.action}</span>{" "}
                          <span className="text-term-faint">{j.note}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </SectionCard>

            <SectionCard title="System log tail (dev)" subtitle="The sandbox dev server's own dev.log — last 150 lines, read-only">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadLogs}
                  disabled={logsRefreshing}
                  aria-label="Refresh the log tail"
                  className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-inset px-2 py-1 text-12 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  <RotateCw className={cn("h-3 w-3", logsRefreshing && "animate-spin")} aria-hidden />
                  Refresh logs
                </button>
                <span className="font-mono text-11 text-term-faint">{logTail ? `${logTail.lines.length} line(s)` : "—"}</span>
              </div>
              {logTailFailed ? (
                <p className="text-13 leading-relaxed text-term-faint">
                  The log tail could not be read — nothing fabricated here.
                </p>
              ) : logTail == null ? (
                <p className="text-13 leading-relaxed text-term-faint">reading dev.log…</p>
              ) : logTail.lines.length === 0 ? (
                <p className="text-13 leading-relaxed text-term-faint">{logTail.note}</p>
              ) : (
                <pre
                  className="max-h-64 overflow-y-auto scrollbar whitespace-pre-wrap break-all rounded-md border border-term-border bg-term-inset p-3 font-mono text-11 leading-relaxed text-term-subtle"
                  aria-label="dev.log tail (last 150 lines)"
                >
                  {logTail.lines.join("\n")}
                </pre>
              )}
              <p className="mt-2 text-12 leading-snug text-term-faint">
                Read-only observability aid — the dev server writes dev.log; this tail never filters or edits it. Newest
                lines at the bottom.
              </p>
            </SectionCard>
          </div>

          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-12 leading-relaxed text-term-faint">
            <ShieldCheck className="inline h-4 w-4" aria-hidden />
            <span>as of {new Date(data.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</span>
            <span>· a source is HEALTHY only when its stored flag ledger says so — never by default</span>
            <span>· rejected data never enters the research tables (crosscheck-before-implement)</span>
            <span>· a check that cannot run stays empty with its reason — never green by default</span>
          </p>
        </>
      )}

      <AppLogPanel />
    </div>
  );
}
