"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";
import { ViewHeader } from "./view-header";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { PredictionAccuracyPanel } from "./prediction-accuracy-panel";
import { StrategyMetricsPanel } from "./strategy-metrics-panel";
import { OutlookPanel } from "./outlook-panel";
import { TerminalTable, useTerminalSort, type TerminalColumn } from "./terminal-table";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ExportButton } from "./export-buttons";
import { exportTableExcel } from "@/lib/export/export-utils";

import { checkpointDate } from "@/lib/engine/prediction-accuracy";
import type { View } from "./app-shell";
import { BrainCircuit, ArrowUpRight, ArrowDownRight, Minus, ChevronDown, ChevronRight, Microscope } from "lucide-react";

interface SnapshotRow {
  ticker: string;
  dateKey: string;
  createdAt: string;
  priceAtPrediction: number | null;
  horizonMonths: number | null;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string | null;
  method: string;
  realizedPct3m: number | null;
  realizedPct6m: number | null;
  realizedPct12m: number | null;
  realizedPct24m: number | null;
  marketReturnPct: number | null;
  beatMarket: boolean | null;
  totalReturnPct: number | null;
  beatMarketTotal: boolean | null;
  dividendsAddedPct: number | null;
  taxonomy: string | null;
}

interface EngineEntryLite {
  id: string;
  name: string;
  category: string;
  purpose: string;
  entryPoints: string[];
  auto: boolean;
}

interface EnginesResponse {
  version: string;
  count: number;
  categories: Array<{ key: string; label: string; blurb: string }>;
  engines: EngineEntryLite[];
}

interface StackSurface {
  weights: {
    current: {
      version: number;
      weights: Record<string, number>;
      updatedAt: string;
      stats: { evaluatedSnapshots: number; factorsAdjusted: number };
    } | null;
    lastLog: { toVersion: number; summary: string; createdAt: string } | null;
  };
  confidenceBlendStore?: { version: number; updatedAt: string } | null;
  bandCalibrationStore?: { version: number; updatedAt: string } | null;
}

function methodLabel(m: string): string {
  if (m === "forward-prediction") return "12M ENGINE";
  if (m === "fund-long-projection" || m === "long-horizon") return "3–20Y FUND";
  if (m === "what-if" || m === "what-if-saved") return "WHAT-IF";
  if (m === "reconstructed") return "RECONSTRUCTED";
  if (m === "forward-prediction-refused" || m === "refused") return "REFUSED";
  return m;
}

function realizedAt(s: SnapshotRow): { label: string; pct: number | null } {
  const h = s.horizonMonths ?? 12;
  if (h <= 4) return { label: "3m", pct: s.realizedPct3m };
  if (h <= 8) return { label: "6m", pct: s.realizedPct6m };
  if (h <= 18) return { label: "12m", pct: s.realizedPct12m };
  return { label: "24m", pct: s.realizedPct24m };
}

type VerdictCode = "BEAT" | "MISSED" | "MATURING" | "UNRESOLVABLE" | "REFUSED";

function verdictOf(s: SnapshotRow): VerdictCode {
  if (s.method === "forward-prediction-refused" || s.method === "refused") return "REFUSED";
  const beat = s.beatMarket ?? s.beatMarketTotal;
  if (beat === true) return "BEAT";
  if (beat === false) return "MISSED";
  const h = s.horizonMonths ?? 12;
  const matured = Date.now() >= checkpointDate(s.createdAt, h).getTime();
  return matured ? "UNRESOLVABLE" : "MATURING";
}

const VERDICT_CHIP: Record<VerdictCode, { label: string; className: string; title: string }> = {
  BEAT: {
    label: "BEAT",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    title: "Graded beat-market: the realized move beat the market's own return over the same window.",
  },
  MISSED: {
    label: "MISSED",
    className: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    title: "Graded miss: the market's own return beat the realized move over the same window.",
  },
  MATURING: {
    label: "MATURING",

    className: "border-term-border-strong bg-term-inset text-term-muted",
    title: "The call's checkpoint date has not arrived yet — no verdict exists, and none is invented.",
  },
  UNRESOLVABLE: {
    label: "UNRESOLVABLE",
    className: "border-term-border-strong bg-term-inset text-term-muted",
    title: "Matured but no stored price could resolve the outcome — counted, never guessed.",
  },
  REFUSED: {
    label: "REFUSED",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    title: "The engine honestly refused to project — counted, never scored.",
  },
};

function truncateText(s: string, n = 230): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > n * 0.6 ? cut.slice(0, lastSpace) : cut}…`;
}

function promoteVerdictOf(summary: string): "PROMOTED" | "HELD" | null {
  if (summary.includes("decision: PROMOTED")) return "PROMOTED";
  if (summary.includes("decision: HELD")) return "HELD";
  return null;
}

const istDate = (iso: string): string => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

function FamilyEngineRow({ e }: { e: EngineEntryLite }) {
  const [open, setOpen] = React.useState(false);
  return (
    <li className={cn("rounded-md border p-2.5 transition-colors", open ? "border-teal-500/40" : "border-term-border/60")}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className={cn(
            "flex w-full items-start gap-2 rounded-sm text-left transition-colors hover:bg-term-inset/50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          )}
          aria-expanded={open}
          title={open ? "Close the technical detail" : "Open the full technical detail"}
        >
          <ChevronDownIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-term-faint transition-transform", !open && "-rotate-90")} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">{e.id}</span>
              <Badge
                className="border-term-border bg-term-inset px-2 py-1 font-mono text-11 text-term-muted"
                title={e.auto ? "Runs automatically on a schedule or inside another pass" : "Runs on user input — never scheduled on its own"}
              >
                {e.auto ? "auto" : "on demand"}
              </Badge>
            </span>
            <span className="mt-1 block text-13 font-medium leading-snug text-term-fg">{e.name}</span>
            <span className="mt-1 block text-12 leading-relaxed text-term-subtle">{truncateText(e.purpose, 150)}</span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t border-term-border/60 px-1 pt-2">
            <p className="text-12 leading-relaxed text-term-muted" title={e.purpose}>
              {e.purpose}
            </p>
            {e.entryPoints.length > 0 && (
              <p className="mt-1 font-mono text-11 leading-relaxed text-term-faint" title={e.entryPoints.join("\n")}>
                {e.entryPoints.join(" · ")}
              </p>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

function ChevronDownIcon({ className, ...rest }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} {...rest} aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ModelRegistryCard() {
  const [engines, setEngines] = React.useState<EnginesResponse | null>(null);
  const [enginesFailed, setEnginesFailed] = React.useState(false);
  const [stack, setStack] = React.useState<StackSurface | null>(null);
  const [stackFailed, setStackFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;

    fetch("/api/engines")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("engines"))))
      .then((d: EnginesResponse) => {
        if (!cancelled && d && Array.isArray(d.engines)) setEngines(d);
        else if (!cancelled) setEnginesFailed(true);
      })
      .catch(() => {
        if (!cancelled) setEnginesFailed(true);
      });

    fetch("/api/prediction-accuracy", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("weights"))))
      .then((d: StackSurface) => {
        if (!cancelled && d && d.weights) setStack(d);
        else if (!cancelled) setStackFailed(true);
      })
      .catch(() => {
        if (!cancelled) setStackFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const family = React.useMemo(() => {
    const kw = /predict|calibrat|isotonic|ensemble|weight|band/i;
    const notStack = new Set(["composite-weight-fit", "score-ensemble", "pooled-score-calibration"]);
    return (engines?.engines ?? []).filter((e) => kw.test(e.id) && !notStack.has(e.id));
  }, [engines]);

  const w = stack?.weights.current ?? null;
  const lastLog = stack?.weights.lastLog ?? null;
  const promote = lastLog ? promoteVerdictOf(lastLog.summary) : null;

  return (
    <SectionCard
      title="Model registry — the prediction stack, inspectable"
      subtitle="every engine the prediction system runs on, one dropdown row each, plus the live model stack's own read"
    >
      {enginesFailed ? (
        <p className="text-13 leading-relaxed text-term-faint">
          The engine registry could not be read right now — nothing was fabricated to fill it; the active model stack
          below still loads from its own read.
        </p>
      ) : engines == null ? (
        <SkeletonRows rows={3} ariaLabel="Reading the engine registry" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-mono text-13 font-semibold tabular-nums text-term-fg">{engines.count} engines</span>
            <span className="font-mono text-13 tabular-nums text-term-fg">{engines.categories.length} categories</span>
            <span className="text-12 text-term-faint">registry v{engines.version}</span>
          </div>
          <p className="mt-1 text-12 leading-relaxed text-term-faint">
            {family.length} prediction-family engines shown — filtered by id (prediction · calibration · weights ·
            ensembles · isotonic · bands); the scorecard family that matches the keywords by name is excluded, named
            here. Categories: {engines.categories.map((c) => c.label).join(" · ")}.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {family.map((e) => (
              <FamilyEngineRow key={e.id} e={e} />
            ))}
          </ul>
        </>
      )}

      <div className="mt-4 rounded-md border border-term-border/60 bg-term-inset/20 p-3">
        <h4 className="text-12 font-semibold uppercase tracking-wider text-term-faint">The active model stack</h4>
        {stackFailed ? (
          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            The weight stores could not be read right now — the stack line stays unsaid rather than guessed.
          </p>
        ) : stack == null ? (
          <SkeletonRows rows={2} ariaLabel="Reading the weight stores" />
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {w ? (
                <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">
                  Weights v{w.version} — {w.stats.factorsAdjusted} factor(s) adjusted
                </Badge>
              ) : (
                <Badge className="border-term-border-strong bg-term-inset text-term-muted" title="No learn pass has been promoted yet — an honest empty, never a fabricated v1.">
                  Weights — unweighted
                </Badge>
              )}
              {w && (
                <span className="text-12 text-term-faint">
                  learned from {w.stats.evaluatedSnapshots} evaluated snapshot(s) · updated {istDate(w.updatedAt)}
                </span>
              )}
              {lastLog ? (
                <Badge
                  className={cn(
                    promote === "PROMOTED"
                      ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                      : promote === "HELD"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : "border-term-border-strong bg-term-inset text-term-muted",
                  )}
                  title={lastLog.summary}
                >
                  Last learn {istDate(lastLog.createdAt)} · {promote ?? "—"}
                </Badge>
              ) : (
                <span className="text-12 text-term-faint">Last learn — (no learn log recorded yet)</span>
              )}
            </div>
            <p className="mt-2 text-13 leading-relaxed text-term-muted">
              Live stack: the forward-prediction engine —{" "}
              {w
                ? `learned weights v${w.version} (promoted only when the 70/30 train/hold-out gate agreed)`
                : "the unweighted factor stack (no learn pass has been promoted yet — “—”, never a fabricated v1)"}
              , per-stock isotonic recalibration (applied only where ≥ 25 of that stock's own calls have matured)
              {stack.confidenceBlendStore
                ? `, ledger-blended confidence (v${stack.confidenceBlendStore.version})`
                : ", the engine's own confidence tiers (no confidence blend learned yet)"}
              {stack.bandCalibrationStore
                ? `, empirically calibrated band widths (v${stack.bandCalibrationStore.version})`
                : ", the base band tiers (no band calibration learned yet)"}
              .
            </p>
            <p className="mt-1 text-12 leading-relaxed text-term-faint">
              The promote gate: 70% train / 30% hold-out — a weight set goes live only when the untouched hold-out leg
              agrees. The gate's own verdict, never a curve fit.
              {lastLog ? ` Last learn ran ${istDate(lastLog.createdAt)} (log v${lastLog.toVersion}).` : ""}
            </p>
          </>
        )}
      </div>
    </SectionCard>
  );
}

function EvidenceClassLegend() {
  const items: Array<{ chip: string; className: string; line: string }> = [
    {
      chip: "LIVE",
      className: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
      line: "recorded the day the call was made, graded against what actually happened",
    },
    {
      chip: "RECONSTRUCTED — OOS",
      className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      line: "walk-forward backdated month-end calls, PIT-disciplined, graded identically",
    },
    {
      chip: "TRAINED",
      className: "border-term-border-strong bg-term-inset text-term-muted",
      line: "the 70/30 ledger-learning gate's train leg",
    },
    {
      chip: "HOLD-OUT",
      className: "border-term-border-strong bg-term-inset text-term-muted",
      line: "the same gate's untouched 30% leg",
    },
  ];
  return (
    <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {items.map((it) => (
          <p key={it.chip} className="flex items-baseline gap-2">
            <span className={cn("shrink-0 rounded-md border px-2 py-1 font-mono text-11 font-semibold", it.className)}>
              {it.chip}
            </span>
            <span className="text-12 leading-snug text-term-faint">{it.line}</span>
          </p>
        ))}
      </div>
      <p className="mt-2 text-12 leading-snug text-term-faint">
        Classes are never blended into one accuracy number — each table labels its class.
      </p>
    </div>
  );
}

export function PredictionsView({ onGo, onOpenTicker }: { onGo: (v: View) => void; onOpenTicker?: (ticker: string) => void }) {
  const [snapshots, setSnapshots] = React.useState<SnapshotRow[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  const [methodF, setMethodF] = React.useState("ALL");
  const [verdictF, setVerdictF] = React.useState("ALL");
  const [query, setQuery] = React.useState("");

  React.useEffect(() => {
    fetch("/api/prediction-accuracy", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("accuracy"))))
      .then((d: { recentSnapshots?: SnapshotRow[] }) => setSnapshots(d.recentSnapshots ?? []))
      .catch(() => setFailed(true));
  }, []);

  const methods = React.useMemo(
    () => (snapshots ? Array.from(new Set(snapshots.map((s) => s.method))).sort() : []),
    [snapshots],
  );
  const verdicts = React.useMemo(
    () => (snapshots ? Array.from(new Set(snapshots.map((s) => verdictOf(s)))) : []),
    [snapshots],
  );

  const filtered = React.useMemo(() => {
    if (!snapshots) return [];
    const q = query.trim().toLowerCase();
    return snapshots.filter((s) => {
      if (methodF !== "ALL" && s.method !== methodF) return false;
      if (verdictF !== "ALL" && verdictOf(s) !== verdictF) return false;
      if (q && !s.ticker.toLowerCase().includes(q) && !s.method.toLowerCase().includes(q) && !methodLabel(s.method).toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [snapshots, methodF, verdictF, query]);

  const getRowKey = React.useCallback((s: SnapshotRow) => `${s.ticker}|${s.dateKey}|${s.method}`, []);

  const columns = React.useMemo<TerminalColumn<SnapshotRow>[]>(
    () => [
      {
        key: "date",
        label: "Date",
        align: "left",
        sortable: true,
        sortType: "text",
        headerTitle: "The IST day the call was stored — an immutable record, never rewritten.",
        sortValue: (s) => s.dateKey,
        render: (s) => <span className="font-mono text-term-subtle">{s.dateKey}</span>,
      },
      {
        key: "ticker",
        label: "Ticker",
        align: "left",
        sortable: true,
        sortType: "text",
        headerTitle: "The stored call's company.",
        sortValue: (s) => s.ticker,
        render: (s) => <span className="font-mono font-semibold text-term-fg">{s.ticker}</span>,
      },
      {
        key: "method",
        label: "Method",
        align: "left",
        sortable: true,
        sortType: "text",
        headerTitle: "The stored method — every method is labelled; reconstructed rows carry their own class.",
        sortValue: (s) => s.method,
        render: (s) => (
          <Badge
            className={cn(
              "border px-2 py-1 font-mono text-11",
              s.method === "reconstructed"
                ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-term-border bg-term-inset text-term-muted",
            )}
            title={s.method}
          >
            {methodLabel(s.method)}
          </Badge>
        ),
      },
      {
        key: "price",
        label: "Price then",
        align: "right",
        sortable: true,
        headerTitle: "The stored close on the day the call was made.",
        sortValue: (s) => s.priceAtPrediction,
        render: (s) => (
          <span className="text-term-subtle">{s.priceAtPrediction != null ? `₹${s.priceAtPrediction.toFixed(0)}` : "—"}</span>
        ),
      },
      {
        key: "base",
        label: "Base %",
        align: "right",
        sortable: true,
        headerTitle: "The engine's base-case annualised move.",
        sortValue: (s) => s.basePct,
        render: (s) => (
          <span
            className={cn(
              "font-semibold",
              s.basePct == null ? "text-term-faint" : s.basePct >= 0 ? "text-teal-700 dark:text-teal-300" : "text-rose-700 dark:text-rose-300",
            )}
          >
            {fmtPct(s.basePct, 1, true)}
          </span>
        ),
      },
      {
        key: "band",
        label: "Bear–Bull band",
        align: "right",
        sortable: true,
        headerTitle: "The stored bear–bull band.",
        sortValue: (s) => (s.bearPct != null && s.bullPct != null ? s.bearPct : null),
        render: (s) => (
          <span className="text-term-faint">
            {s.bearPct != null && s.bullPct != null ? `${s.bearPct.toFixed(0)}–${s.bullPct.toFixed(0)}%` : "—"}
          </span>
        ),
      },
      {
        key: "conf",
        label: "Conf.",
        align: "left",
        headerTitle: "The stored confidence tier.",
        render: (s) => (
          <span
            className={cn(
              "rounded-md border px-1.5 py-0.5 font-mono text-11 font-semibold",
              s.confidence === "HIGH"
                ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                : s.confidence === "MEDIUM"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-term-border bg-term-inset text-term-faint",
            )}
          >
            {s.confidence ?? "—"}
          </span>
        ),
      },
      {
        key: "realized",
        label: "Realized",
        align: "right",
        sortable: true,
        headerTitle: "What actually happened at the nearest checkpoint.",
        sortValue: (s) => realizedAt(s).pct,
        render: (s) => {
          const rz = realizedAt(s);
          if (rz.pct == null) {
            const matured = Date.now() >= checkpointDate(s.createdAt, s.horizonMonths ?? 12).getTime();
            return (
              <span
                className="italic text-term-faint"
                title={matured ? "Matured but no stored price could resolve the outcome — counted, never guessed." : "Not matured yet — the checkpoint date hasn't arrived."}
              >
                {matured ? "no price" : "maturing"}
              </span>
            );
          }
          return (
            <span className={cn("font-semibold", rz.pct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
              {fmtPct(rz.pct, 1, true)} <span className="font-normal text-term-faint">({rz.label})</span>
            </span>
          );
        },
      },
      {
        key: "market",
        label: "Market",
        align: "right",
        sortable: true,
        headerTitle: "The market's own return over the same window.",
        sortValue: (s) => s.marketReturnPct,
        render: (s) => <span className="text-term-subtle">{fmtPct(s.marketReturnPct, 1, true)}</span>,
      },
      {
        key: "verdict",
        label: "Verdict",
        align: "right",
        sortable: true,
        headerTitle: "Did the call beat the market (excess return > 0)? Honest states otherwise — never guessed.",
        sortValue: (s) => verdictOf(s),
        render: (s) => {
          const code = verdictOf(s);
          const chip = VERDICT_CHIP[code];
          return (
            <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-11 font-semibold", chip.className)} title={chip.title}>
              {code === "BEAT" ? <ArrowUpRight className="h-3 w-3" aria-hidden /> : null}
              {code === "MISSED" ? <ArrowDownRight className="h-3 w-3" aria-hidden /> : null}
              {code === "UNRESOLVABLE" ? <Minus className="h-3 w-3" aria-hidden /> : null}
              {chip.label}
            </span>
          );
        },
      },
    ],
    [],
  );

  const sortCtl = useTerminalSort(columns, getRowKey, "date", "desc");
  const viewRows = sortCtl.sorted(filtered);

  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<BrainCircuit className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        title="Predictions"
        plain="The simple answer first — which stocks and funds could gain or lose how much over the next 6 months, 1 year, 3 years and 5 years, ranked. The full audit evidence folds away below it."
        help="THE SIMPLE OUTLOOK (top) is the plain-English ranked answer from the stored data and the stored news — nothing guessed. Need the deep audit? Open ADVANCED — AUDIT & EVIDENCE below it: the model registry (every engine in the prediction stack), the evidence-class legend, the graded ledger of past calls, the strategy metrics and the full scoreboard (hit rates, calibration, method league)."
        onMethodology={() => onGo("screener")}
      />

      <OutlookPanel onOpenTicker={onOpenTicker} />

      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <div className="rounded-lg border border-term-border bg-term-surface">
          <CollapsibleTrigger className="flex w-full items-center gap-2 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {advancedOpen ? <ChevronDown className="h-4 w-4 text-term-subtle" aria-hidden /> : <ChevronRight className="h-4 w-4 text-term-subtle" aria-hidden />}
            <Microscope className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
            <span className="text-sm font-semibold text-term-fg">Advanced — audit &amp; evidence</span>
            <span className="text-12 text-term-faint">
              {advancedOpen ? "the model registry, evidence classes, the graded ledger, strategy metrics and the scoreboard" : "for the deep audit: how the models are built and how past calls were graded — closed so the simple outlook stays the answer"}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-4 border-t border-term-border px-4 pb-4 pt-4">
              <ModelRegistryCard />

              <EvidenceClassLegend />

      <SectionCard
        title="The prediction ledger — the latest 20 stored calls, outcome-graded"
        subtitle="Every stored prediction with the realized move at its nearest checkpoint · immutable records, never rewritten"
      >
        {failed ? (
          <p className="text-13 text-term-faint">The ledger could not be read right now — the scoreboard below may still load.</p>
        ) : snapshots == null ? (
          <SkeletonRows rows={5} ariaLabel="Reading the prediction ledger" />
        ) : snapshots.length === 0 ? (
          <p className="text-13 leading-relaxed text-term-faint">
            No predictions stored yet — the engine writes its first records the next time you run a prediction from a
            company dossier or the fund drawer.
          </p>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="ledger-method" className="mb-1 block text-11 font-medium text-term-faint">
                  Method
                </label>
                <select
                  id="ledger-method"
                  value={methodF}
                  onChange={(e) => setMethodF(e.target.value)}
                  className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="ALL">All methods</option>
                  {methods.map((m) => (
                    <option key={m} value={m} title={m}>
                      {methodLabel(m)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ledger-verdict" className="mb-1 block text-11 font-medium text-term-faint">
                  Verdict
                </label>
                <select
                  id="ledger-verdict"
                  value={verdictF}
                  onChange={(e) => setVerdictF(e.target.value)}
                  className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="ALL">All verdicts</option>
                  {verdicts.map((v) => (
                    <option key={v} value={v} title={VERDICT_CHIP[v].title}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grow">
                <label htmlFor="ledger-search" className="mb-1 block text-11 font-medium text-term-faint">
                  Search
                </label>
                <input
                  id="ledger-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ticker or method"
                  className="h-9 w-full max-w-56 rounded-md border border-input bg-term-surface px-3 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </div>
            </div>
            <TerminalTable
              columns={columns}
              rows={viewRows}
              getRowKey={getRowKey}
              sortKey={sortCtl.sortKey}
              sortDir={sortCtl.sortDir}
              onSort={sortCtl.onSort}
              minWidth="1080px"
              ariaLabel="The prediction ledger — the latest 20 stored calls, outcome-graded"
              emptyState="No stored calls match the current filters — clear a filter or search less narrowly. Nothing was fabricated to fill this table."
              footerNote={`${viewRows.length} of ${snapshots.length} stored call(s) on screen — the export below carries exactly these rows.`}
              exportSlot={
                <ExportButton
                  kind="excel"
                  label="EXCEL"
                  title="Export the on-screen ledger rows to Excel"
                  run={async () =>
                    exportTableExcel({
                      filename: "prediction-ledger",
                      sheetName: "Ledger",
                      headers: [
                        "Date",
                        "Ticker",
                        "Method",
                        "Price then",
                        "Base %",
                        "Bear %",
                        "Bull %",
                        "Confidence",
                        "Realized checkpoint",
                        "Realized %",
                        "Market %",
                        "Verdict",
                      ],
                      rows: viewRows.map((s) => {
                        const rz = realizedAt(s);
                        return [
                          s.dateKey,
                          s.ticker,
                          s.method,
                          s.priceAtPrediction != null ? Math.round(s.priceAtPrediction) : null,
                          s.basePct != null ? Number(s.basePct.toFixed(2)) : null,
                          s.bearPct != null ? Number(s.bearPct.toFixed(2)) : null,
                          s.bullPct != null ? Number(s.bullPct.toFixed(2)) : null,
                          s.confidence ?? "",
                          rz.pct != null ? rz.label : "",
                          rz.pct != null ? Number(rz.pct.toFixed(2)) : null,
                          s.marketReturnPct != null ? Number(s.marketReturnPct.toFixed(2)) : null,
                          verdictOf(s),
                        ];
                      }),
                    })
                  }
                  message={(r) => `Excel exported — ${r.rows} ledger row(s)`}
                />
              }
            />
          </>
        )}
        <p className="mt-2 text-12 leading-snug text-term-faint">
          The full graded history (every checkpoint, every method) lives in the LEDGER section of the scoreboard below.
        </p>
      </SectionCard>

      <StrategyMetricsPanel />

      <PredictionAccuracyPanel />
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}
