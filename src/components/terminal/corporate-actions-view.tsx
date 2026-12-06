"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { fmtCr } from "@/lib/format";
import { Building2, RefreshCw, ExternalLink, TrendingUp, ArrowUpNarrowWide, ArrowDownNarrowWide, History } from "lucide-react";
import { SkeletonRows, Stat, Badge, fmtSweep, fmtDay, fmtSourceDomain, useTrackerSweep } from "./ui-bits";
import { ViewHeader } from "./view-header";

interface CorpAction {
  id: string;
  ticker: string | null;
  companyName: string;
  kind: string;
  dateKey: string;
  occurredAt: string;
  valueCr: number | null;
  ratio: string | null;
  title: string;
  snippet: string | null;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  impact: { significance: string; note: string } | null;
}

interface CorpResponse {
  actions?: CorpAction[];
  stats?: { total: number; byKind?: Record<string, number>; last7d: number };
  lastSweepAt?: string | null;
  schedule?: { dailyPass?: string };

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

const KIND_CHIPS: { key: string; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "BUYBACK", label: "Buyback" },
  { key: "DIVIDEND", label: "Dividend" },
  { key: "BONUS", label: "Bonus" },
  { key: "SPLIT", label: "Split" },
  { key: "RIGHTS", label: "Rights" },
  { key: "DELISTING", label: "Delisting" },
  { key: "NAME-CHANGE", label: "Name change" },
  { key: "AGM", label: "AGM" },
  { key: "ACQUISITION", label: "Acquisition" },
  { key: "DIVESTMENT", label: "Divestment" },
];

function kindLabel(kind: string | null | undefined): string {
  if (!kind) return "—";
  return KIND_CHIPS.find((k) => k.key === kind.toUpperCase())?.label ?? kind;
}

const KIND_TONE: Record<string, string> = {
  BUYBACK: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  DIVIDEND: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  BONUS: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  SPLIT: "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  RIGHTS: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  DELISTING: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "NAME-CHANGE": "border-term-border-strong bg-term-inset text-term-muted",
  AGM: "border-term-border-strong/80 bg-term-inset/60 text-term-muted",
  ACQUISITION: "border-violet-500/40 bg-violet-500/15 text-violet-700 dark:text-violet-300",
  DIVESTMENT: "border-violet-600/50 bg-violet-500/10 text-violet-700 dark:text-violet-300",
};

const IMPACT_TONE: Record<string, string> = {
  MATERIAL: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  NOTABLE: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

type ActionSortKey = "date" | "value" | "kind" | "company" | "impact";
type ActionSortDir = "asc" | "desc";

const ACTION_SORTS: { key: ActionSortKey; label: string; defDir: ActionSortDir; hint: string }[] = [
  { key: "date", label: "Date", defDir: "desc", hint: "Newest actions first (default feed order)" },
  { key: "value", label: "Value", defDir: "desc", hint: "₹ value — undisclosed values always sort last, never treated as small" },
  { key: "impact", label: "Impact", defDir: "desc", hint: "How big the action is versus the company's size (Material first, then Notable)" },
  { key: "kind", label: "Kind", defDir: "asc", hint: "Value actions → capital-structure → lifecycle/governance → M&A; other kinds after, alphabetically" },
  { key: "company", label: "Company", defDir: "asc", hint: "Company name A→Z" },
];

const KIND_GROUP: Record<string, number> = {
  BUYBACK: 0, DIVIDEND: 1, BONUS: 2, SPLIT: 3, RIGHTS: 4, DELISTING: 5,
  "NAME-CHANGE": 6, AGM: 7, ACQUISITION: 8, DIVESTMENT: 9,
};

function actionTime(a: CorpAction): number {
  const t = new Date(a.occurredAt).getTime();
  if (!Number.isNaN(t)) return t;
  const d = new Date(a.dateKey).getTime();
  return Number.isNaN(d) ? 0 : d;
}

function sortCorpActions(rows: CorpAction[], key: ActionSortKey, dir: ActionSortDir): CorpAction[] {
  if (key === "date" && dir === "desc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let d: number;
    const sigRank = (x: CorpAction): number =>
      x.impact?.significance === "MATERIAL" ? 0 : x.impact?.significance === "NOTABLE" ? 1 : 2;
    if (key === "value") {
      if (a.valueCr == null && b.valueCr == null) d = 0;
      else if (a.valueCr == null) d = 1;
      else if (b.valueCr == null) d = -1;
      else d = (a.valueCr - b.valueCr) * sign;
    } else if (key === "impact") d = (sigRank(a) - sigRank(b)) * sign;
    else if (key === "company") d = a.companyName.localeCompare(b.companyName, "en") * sign;
    else if (key === "kind") {
      const ka = a.kind?.toUpperCase() ?? "";
      const kb = b.kind?.toUpperCase() ?? "";

      const ga = KIND_GROUP[ka] ?? 99;
      const gb = KIND_GROUP[kb] ?? 99;
      d = ga !== gb ? (ga - gb) * sign : ka.localeCompare(kb, "en") * sign;
    } else d = (actionTime(a) - actionTime(b)) * sign;
    if (d !== 0) return d;
    const dt = actionTime(b) - actionTime(a);
    if (dt !== 0) return dt;
    const tickCmp = (a.ticker ?? "\uFFFF").localeCompare(b.ticker ?? "\uFFFF", "en");
    return tickCmp !== 0 ? tickCmp : a.id.localeCompare(b.id);
  });
}

export function CorporateActionsView({
  onOpenTicker,
  dataVersion,
  onMethodology,
}: {
  onOpenTicker: (ticker: string) => void;
  dataVersion: number;
  onMethodology?: () => void;
}) {
  const [data, setData] = React.useState<CorpResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [kind, setKind] = React.useState<string>("ALL");
  const [actionSortKey, setActionSortKey] = React.useState<ActionSortKey>("date");
  const [actionSortDir, setActionSortDir] = React.useState<ActionSortDir>("desc");

  const loadReqRef = React.useRef(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    const req = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);

    fetch(`/api/corporate-actions?days=365`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: CorpResponse) => {
        if (req !== loadReqRef.current) return;
        setData(d);
      })
      .catch((e: Error) => {
        if (req !== loadReqRef.current) return;
        setData({ actions: [], stats: { total: 0, last7d: 0 } });
        setLoadError(e.message?.slice(0, 120) || "fetch failed");
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false);
      });
  }, []);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load, dataVersion]);

  const { sweeping, sweepNote, sweep } = useTrackerSweep(
    "/api/corporate-actions",
    "Checking the latest corporate actions…",
    load,
  );

  const stats = data?.stats;
  const byKind = stats?.byKind ?? {};
  const pickActionSort = (k: ActionSortKey) => {
    if (k === actionSortKey) {
      setActionSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setActionSortKey(k);
    setActionSortDir(ACTION_SORTS.find((s) => s.key === k)?.defDir ?? "desc");
  };
  const actions = React.useMemo(
    () => (data?.actions ?? []).filter((a) => (kind === "ALL" ? true : a.kind?.toUpperCase() === kind)),
    [data, kind],
  );

  const sortedActions = React.useMemo(
    () => sortCorpActions(actions, actionSortKey, actionSortDir),
    [actions, actionSortKey, actionSortDir],
  );

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Building2 className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Dividends, buybacks, bonuses, splits and deals, with dates — the events that change what your shares are worth."
        title="Corporate Actions"
        subtitle="Buybacks, bonuses, splits, dividends, rights, delistings, name changes, AGMs and M&A — collected automatically every day at 18:45 IST, with impact measured against company size."
        help="Corporate actions mean different things: rights issues raise fresh capital (dilution risk); bonuses and splits are cosmetic (share-count changes, value-neutral); buybacks and dividends return value — meaningful only as a share of the company's size; delisting is an exit event; name changes and AGMs are identity/governance; acquisitions and divestments depend on the price paid and the use of proceeds. Every action carries an impact note + source link."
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
              title="Read the latest corporate-action news now"
            >
              {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Building2 className="h-4 w-4" />}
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
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Actions (1 year)" value={stats.total.toLocaleString("en-IN")} sub={`${stats.last7d} in the last 7 days`} />
          <Stat label="Buybacks" value={(byKind["BUYBACK"] ?? 0).toLocaleString("en-IN")} sub="value returned" />
          <Stat label="Bonus / splits" value={`${(byKind["BONUS"] ?? 0) + (byKind["SPLIT"] ?? 0)}`} sub="cosmetic — value-neutral" />
          <Stat label="Rights / dividends" value={`${(byKind["RIGHTS"] ?? 0) + (byKind["DIVIDEND"] ?? 0)}`} sub="capital raised / paid out" />
          <Stat
            label="Delisting / M&A / other"
            value={`${(byKind["DELISTING"] ?? 0) + (byKind["ACQUISITION"] ?? 0) + (byKind["DIVESTMENT"] ?? 0) + (byKind["NAME-CHANGE"] ?? 0) + (byKind["AGM"] ?? 0)}`}
            sub="lifecycle · governance · M&A"
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Action kind">
          {KIND_CHIPS.map((k) => {
            const on = kind === k.key;
            const n = k.key === "ALL" ? stats?.total ?? 0 : byKind[k.key] ?? 0;
            return (
              <button
                key={k.key}
                type="button"
                onClick={() => setKind(k.key)}
                aria-pressed={on}
                title={k.key === "ALL" ? "Every corporate action" : `Only ${k.label.toLowerCase()} actions`}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  on ? KIND_TONE[k.key] ?? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-subtle hover:text-term-fg",
                )}
              >
                {k.label}
                {n > 0 && <span className="ml-1 opacity-70 tabular-nums">{n}</span>}
              </button>
            );
          })}
        </div>
        <div
          className="flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
          role="group"
          aria-label="Sort corporate actions"
        >
          <span className="ml-1 text-12 font-medium text-term-faint" aria-hidden>
            Sort by
          </span>
          {ACTION_SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => pickActionSort(s.key)}
              aria-pressed={actionSortKey === s.key}
              title={s.hint}
              className={cn(
                "min-h-8 rounded-md px-2 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                actionSortKey === s.key
                  ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                  : "text-term-subtle hover:text-term-fg",
              )}
            >
              {s.label}
              {actionSortKey === s.key && (actionSortDir === "asc" ? " ↑" : " ↓")}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setActionSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            aria-label={actionSortDir === "asc" ? "Sort direction ascending — switch to descending" : "Sort direction descending — switch to ascending"}
            title={actionSortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {actionSortDir === "asc" ? (
              <ArrowUpNarrowWide className="h-4 w-4" aria-hidden />
            ) : (
              <ArrowDownNarrowWide className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
      </div>

      <div className="min-w-0">
        {loading || data == null ? (
          <SkeletonRows rows={6} ariaLabel="Reading the corporate actions tracker" />
        ) : loadError ? (
          <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the corporate-actions tracker</p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              The request failed ({loadError}). Saved actions are untouched — this is a reading problem, not a data problem.
            </p>
            <button
              type="button"
              onClick={() => load()}
              className="mt-4 inline-flex h-9 items-center rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            >
              Retry
            </button>
          </div>
        ) : actions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
            <Building2 className="mx-auto h-8 w-8 text-term-faint" />
            <p className="mt-3 text-sm font-medium text-term-muted">No corporate actions in this filter yet</p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              The tracker reads corporate-action news automatically every day (18:45 IST) — or press “Sweep now”. An
              action that can't be recognised shows as “Other” — never a guess.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
            <ul className="max-h-168 divide-y divide-term-border/60 overflow-y-auto scrollbar">
              {sortedActions.map((a) => {
                const sig = a.impact?.significance;
                return (
                  <li key={a.id} className="px-3 py-3 transition-colors hover:bg-term-inset/40">
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-1 inline-flex shrink-0 items-center rounded-md border px-2 py-1 text-13 font-bold",
                          KIND_TONE[a.kind?.toUpperCase()] ?? "border-term-border-strong bg-term-inset text-term-muted",
                        )}
                        title={a.kind}
                      >
                        {kindLabel(a.kind)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <button
                            type="button"
                            onClick={() => a.ticker && onOpenTicker(a.ticker)}
                            disabled={!a.ticker}
                            className={cn(
                              "text-xs font-semibold underline decoration-dotted decoration-term-faint underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                              a.ticker ? "text-term-fg hover:text-teal-600 dark:hover:text-teal-300" : "cursor-default text-term-muted no-underline",
                            )}
                            title={a.ticker ? `Open ${a.companyName} dossier` : "Company not resolved to the research universe"}
                          >
                            {a.companyName}
                          </button>
                          {a.ticker ? (
                            <span className="font-mono text-12 text-term-faint">{a.ticker}</span>
                          ) : (
                            <span className="rounded-md border border-term-border-strong px-1 text-12 text-term-faint" title="Could not be matched to a listed company">
                              unresolved
                            </span>
                          )}
                          <span className="text-13 text-term-faint">{fmtDay(a.dateKey, a.occurredAt)}</span>
                          {a.valueCr != null && (
                            <span className="font-mono text-13 font-semibold text-term-fg">{fmtCr(a.valueCr, { compact: true })}</span>
                          )}
                          {a.ratio && <span className="font-mono text-13 text-term-faint">{a.ratio}</span>}
                          {sig === "MATERIAL" || sig === "NOTABLE" ? (
                            <Badge className={IMPACT_TONE[sig]} title={a.impact?.note}>
                              {sig === "MATERIAL" ? "Material" : "Notable"}
                            </Badge>
                          ) : (

                            <span
                              className="cursor-help text-12 text-term-faint underline decoration-dotted underline-offset-2"
                              title={a.impact?.note ?? "Impact not assessable yet — read the filing"}
                            >
                              impact —
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-13 text-term-muted">{a.title}</p>
                        <p className="mt-1 line-clamp-2 text-13 leading-relaxed text-term-faint">{a.snippet}</p>
                        <p className="mt-1 text-13 text-term-faint" title={a.source}>
                          Source: {fmtSourceDomain(a.source)}
                          {a.sourceUrl && (
                            <>
                              {" · "}
                              <a
                                href={safeExternalHref(a.sourceUrl)}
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
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-term-border bg-term-inset/30 px-3 py-2">
              <span className="text-13 text-term-faint">
                {actions.length.toLocaleString("en-IN")} actions shown{stats ? ` · ${stats.total.toLocaleString("en-IN")} in total` : ""}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
