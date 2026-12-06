"use client";

import * as React from "react";
import type {
  BestStockRow,
  BestStocksQuery,
  RankingList,
  RankerWeights,
  StrictMode,
  StockDetail,
  CategoryPass,
} from "@/lib/engine/types";
import { RuleEnginePanel } from "./rule-engine-panel";
import { TimeMachinePanel } from "./time-machine-panel";
import { BrainCircuit, ArrowRight } from "lucide-react";
import { FactorExposureCard } from "./wave-b-panels";
import { ScoringV2Card } from "./wave-f-panels";
import { ViewHeader } from "./view-header";
import { LtAiCrosscheckCard } from "./lt-ai-card";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, classificationTone } from "@/lib/format";
import {
  Trophy,
  Loader2,
  RotateCcw,
  X,
  AlertOctagon,
  ExternalLink,
  Sliders,
  ListOrdered,
  Scale,
  ListChecks,
  ArrowUpNarrowWide,
  ArrowDownNarrowWide,
  RefreshCw,
} from "lucide-react";

interface FinderResult {
  rows: BestStockRow[];
  totalUniverse: number;
  matched: number;
  returned: number;
  mode: "RULE" | "RANKING";
  riskLevel: string;
  ranking: string;
  weightsUsed: RankerWeights;
  filterSummary: string[];
  note: string;
  error?: string;
}

const RANKING_LISTS: { v: RankingList | "ANY"; l: string; hint: string }[] = [
  { v: "ANY", l: "Any (classic mode)", hint: "The classic finder: constraints + rule / ranking modes, no list constraint" },
  { v: "BEST DEFENSIVE STRENGTH", l: "Best Defensive Strength", hint: "Defensive Strength verdict PASS / NEAR PASS, ordered by Defensive Strength score" },
  { v: "BEST SAURABH MUKHERJEA", l: "Best Saurabh Mukherjea", hint: "Saurabh Mukherjea's twin-filter test (from his book Coffee Can Investing) — PASS / NEAR PASS, ordered by years cleared (10% growth + 15% ROCE)" },
  { v: "PASSING BOTH", l: "Passing Both", hint: "Companies satisfying BOTH engines (Defensive Strength AND Saurabh Mukherjea's twin filter)" },
  { v: "BEST QUALITY + VALUE", l: "Best Quality + Value", hint: "VALUE + QUALITY discipline satisfied — strong fundamentals AND reasonable valuation" },
  { v: "BEST ORDER-BOOK OPPORTUNITIES", l: "Best Order-Book Opportunities", hint: "Order-driven companies, ordered on order-book coverage, growth and recent intake" },
  { v: "BEST GROWTH OPPORTUNITIES", l: "Best Growth Opportunities", hint: "Ordered by the growth-potential score (0–100, every factor labelled by basis)" },
  { v: "BEST UNDERVALUED COMPOUNDERS", l: "Best Undervalued Compounders", hint: "Compounder score ≥ 55 with positive margin of safety or CHEAP / REASONABLE stage" },
  { v: "SANKALP GOALFIT", l: "Sankalp GoalFit", hint: "The mission-ranked list — P(keeping pace with the goal) from each name's stored Monte-Carlo distribution; hard-gated names rank below clean names, always" },
  { v: "REQUIRING FURTHER RESEARCH", l: "Requiring Further Research", hint: "Near-misses, data gaps and hard-gated names — surfaced for investigation, never hidden" },
];

const SPEC_WEIGHTS: RankerWeights = {
  businessQuality: 20,
  growth: 15,
  roceRoic: 15,
  financialStrength: 15,
  cashFlow: 10,
  management: 10,
  valuation: 15,
};

const WEIGHT_LABELS: { key: keyof RankerWeights; label: string }[] = [
  { key: "businessQuality", label: "Business Quality" },
  { key: "growth", label: "Growth" },
  { key: "roceRoic", label: "ROCE / ROIC" },
  { key: "financialStrength", label: "Financial Strength" },
  { key: "cashFlow", label: "Cash Flow" },
  { key: "management", label: "Management" },
  { key: "valuation", label: "Valuation" },
];

const STYLES: { v: StrictMode | "ANY"; l: string; hint: string }[] = [
  { v: "ANY", l: "Any", hint: "No style constraint — all rules still run" },
  { v: "STRICT DEFENSIVE", l: "Strict Defensive", hint: "Only companies passing every configured Defensive Strength rule" },
  { v: "STRICT SAURABH MUKHERJEA", l: "Strict Saurabh Mukherjea", hint: "Saurabh Mukherjea's strict 10-year test (from the book) — revenue growth ≥10% AND ROCE ≥15% in every year" },
  { v: "QUALITY COMPOUNDER", l: "Quality Compounder", hint: "High ROCE/ROIC, strong FCF, growth, low debt, stable margins, low dilution" },
  { v: "VALUE + QUALITY", l: "Value + Quality", hint: "Strong fundamentals AND reasonable valuation AND margin of safety — never P/E alone" },
];

const RISK_LEVELS: { v: "LOW" | "MODERATE" | "HIGH"; l: string; hint: string }[] = [
  { v: "LOW", l: "Low", hint: "No hard gates AND no high-severity red flags" },
  { v: "MODERATE", l: "Moderate", hint: "No hard gates triggered" },
  { v: "HIGH", l: "High", hint: "Hard-gated stocks remain visible — flagged GATED, sorted last" },
];

function stageTone(stage: string): string {
  switch (stage) {
    case "CHEAP":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "REASONABLE":
      return "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300";
    case "FULLY VALUED":
      return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "EXPENSIVE":
    case "EXTREMELY EXPENSIVE":
      return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
    default:
      return "border-term-border-strong bg-term-inset text-term-subtle";
  }
}

function stageShort(stage: string | null | undefined): string {
  switch (stage) {
    case "CHEAP":
      return "Cheap";
    case "REASONABLE":
      return "Reasonable";
    case "FULLY VALUED":
      return "Fully valued";
    case "EXPENSIVE":
      return "Expensive";
    case "EXTREMELY EXPENSIVE":
      return "Very expensive";
    case "CANNOT ASSESS":
      return "N/A";
    default:
      return "—";
  }
}

function scoreTone(v: number | null): string {
  if (v === null) return "text-term-faint";
  if (v >= 75) return "text-emerald-700 dark:text-emerald-300";
  if (v >= 55) return "text-teal-700 dark:text-teal-300";
  if (v >= 40) return "text-amber-700 dark:text-amber-300";
  return "text-rose-700 dark:text-rose-300";
}

type BestSortKey = "rank" | "sector" | "name" | "price" | "score" | "mos" | "growth" | "ob" | "pace" | "geo";
type BestSortDir = "asc" | "desc";

const BEST_SORTS: { key: BestSortKey; label: string; defDir: BestSortDir; hint: string }[] = [
  { key: "rank", label: "Rank", defDir: "asc", hint: "Engine order — the finder's own ranking (default)" },
  { key: "score", label: "Score", defDir: "desc", hint: "Final score (rule-mode pass% or long-term score /100) — undisclosed always last" },
  { key: "pace", label: "P(pace)", defDir: "desc", hint: "Sankalp GoalFit — probability of compounding ≥ the goal's required pace; names without a stored distribution sort last" },
  { key: "geo", label: "Geometric pace", defDir: "desc", hint: "The median compound pace (the variance-dragged p50 view — Law 1); names without a stored distribution sort last" },
  { key: "sector", label: "Sector", defDir: "asc", hint: "Sector A→Z — engine rank breaks ties" },
  { key: "name", label: "Name", defDir: "asc", hint: "Company name A→Z — engine rank breaks ties" },
  { key: "price", label: "Price", defDir: "desc", hint: "Live price — undisclosed prices always sort last" },
  { key: "mos", label: "Margin of safety", defDir: "desc", hint: "Margin of safety % — undisclosed always last" },
  { key: "growth", label: "Growth", defDir: "desc", hint: "Growth-potential score — undisclosed always last" },
  { key: "ob", label: "Order book", defDir: "desc", hint: "Order book ₹ cr — undisclosed always last" },
];

function sortBestRows(rows: BestStockRow[], key: BestSortKey, dir: BestSortDir): BestStockRow[] {
  if (key === "rank" && dir === "asc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let d: number;

    const num = (va: number | null | undefined, vb: number | null | undefined): number => {
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * sign;
    };
    if (key === "sector") d = a.sector.localeCompare(b.sector, "en") * sign;
    else if (key === "name") d = a.name.localeCompare(b.name, "en") * sign;
    else if (key === "price") d = num(a.price, b.price);
    else if (key === "score") d = num(a.finalScore, b.finalScore);
    else if (key === "mos") d = num(a.marginOfSafetyPct, b.marginOfSafetyPct);
    else if (key === "growth") d = num(a.growthPotential, b.growthPotential);
    else if (key === "ob") d = num(a.orderBookCr, b.orderBookCr);
    else if (key === "pace") d = num(a.goalFit?.probPacePct ?? null, b.goalFit?.probPacePct ?? null);
    else if (key === "geo") d = num(a.goalFit?.paceEstimatePct ?? null, b.goalFit?.paceEstimatePct ?? null);
    else d = (a.rank - b.rank) * sign;
    if (d !== 0) return d;
    return a.rank - b.rank || a.ticker.localeCompare(b.ticker, "en");
  });
}

function WhyModal({
  row,
  detail,
  loading,
  onClose,
  onOpenDossier,
}: {
  row: BestStockRow;
  detail: StockDetail | null;
  loading: boolean;
  onClose: () => void;
  onOpenDossier: (id: string) => void;
}) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const restoreFocusRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {

    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) {
      const first = panel.querySelector<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex=\"-1\"])");
      (first ?? panel).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const p = panelRef.current;
      if (!p) return;
      const focusables = Array.from(
        p.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex=\"-1\"])"),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !p.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !p.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      restoreFocusRef.current?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-term-bg/80 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-label={`Why ${row.name} ranked #${row.rank}`}>
      <div ref={panelRef} tabIndex={-1} className="my-4 w-full max-w-5xl rounded-lg border border-term-border-strong bg-term-surface shadow-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b border-term-border bg-term-surface px-4 py-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-teal-700 dark:text-teal-300" />
            <h3 className="text-15 font-semibold text-term-fg">
              Why did {row.name} rank #{row.rank}?
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenDossier(row.id)}
              className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 py-1 text-13 font-medium text-teal-700 dark:text-teal-300 hover:border-teal-500/50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <ExternalLink className="h-3 w-3" /> Full dossier
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close why-this-rank audit"
              className="rounded-md border border-term-border p-1 text-term-subtle hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-4 p-4">
          {loading ? (
            <div className="flex min-h-60 flex-col items-center justify-center gap-3 text-term-faint">
              <Loader2 className="h-6 w-6 animate-spin text-teal-700 dark:text-teal-300" />
              <p className="text-13">Loading every rule that judged this company…</p>
            </div>
          ) : detail ? (
            <>
              <div className="rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Scale className="h-4 w-4 text-teal-700 dark:text-teal-300" />
                    <h4 className="text-14 font-semibold text-term-fg">
                      Final score decomposition ({"ranking mode: weighted pillars"})
                    </h4>
                  </div>
                  <span className={cn("font-mono text-lg font-bold", scoreTone(row.finalScore))}>
                    {row.finalScore ?? "—"}
                    <span className="text-12 text-term-faint"> /100</span>
                  </span>
                </div>
                <table className="mt-2 w-full border-collapse text-13">
                  <thead>
                    <tr className="border-b border-term-border/60 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <th className="py-1 pr-2 font-medium">Pillar</th>
                      <th className="py-1 pr-2 text-right font-medium">Weight</th>
                      <th className="py-1 pr-2 text-right font-medium">Pillar score</th>
                      <th className="py-1 pr-2 text-right font-medium">Contribution</th>
                      <th className="hidden py-1 font-medium sm:table-cell">How it is computed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.pillars.map((p) => (
                      <tr key={p.key} className="border-b border-term-border/40">
                        <td className="py-3 pr-2 font-medium text-term-fg">{p.label}</td>
                        <td className="py-3 pr-2 text-right font-mono tabular-nums text-term-muted">{p.weightPct.toFixed(0)}%</td>
                        <td className={cn("py-3 pr-2 text-right font-mono tabular-nums font-semibold", scoreTone(p.pillarScore))}>
                          {p.pillarScore ?? "n/a"}
                        </td>
                        <td className="py-3 pr-2 text-right font-mono tabular-nums text-term-muted">
                          {p.contribution !== null ? `${(p.contribution).toFixed(1)}` : "—"}
                        </td>
                        <td className="hidden py-3 text-term-subtle sm:table-cell">{p.how}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  The weights are re-balanced to add up to 100 automatically. A pillar that cannot be measured on this
                  record (e.g. lender cash-flow rules abstain) is marked n/a and its weight redistributes — it is never
                  counted as zero.
                </p>
              </div>

              <div className={cn("rounded-md border p-3", row.gated ? "border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/15" : "border-term-border bg-term-inset/40")}>
                <div className="flex items-center gap-2">
                  <AlertOctagon className={cn("h-4 w-4", row.gated ? "text-rose-700 dark:text-rose-300" : "text-term-faint")} />
                  <h4 className="text-14 font-semibold text-term-fg">Hard gates (they outrank the score)</h4>
                </div>
                <ul className="mt-2 space-y-1">
                  {(detail.ranker?.gates.gates ?? []).map((g) => (
                    <li key={g.key} className="flex items-start gap-2 text-13 leading-relaxed">
                      <span className={cn("mt-1 rounded-md border px-2 py-1 text-12 font-semibold", g.triggered ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}>
                        {g.triggered ? "Triggered" : "Clear"}
                      </span>
                      <span className="min-w-0">
                        <span className="font-medium text-term-fg">{g.name}</span>
                        <span className="text-term-subtle"> — {g.formula}</span>
                        <span className="block text-12 text-term-faint">{g.evidence.join(" · ")}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{detail.ranker?.gates.effect}</p>
              </div>

              <div className="rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="flex items-center gap-2">
                  <ListOrdered className="h-4 w-4 text-teal-700 dark:text-teal-300" />
                  <h4 className="text-14 font-semibold text-term-fg">The 14 rule categories (A–N)</h4>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {row.categoryPasses.map((c: CategoryPass) => (
                    <div key={c.key} className="rounded-md border border-term-border/70 bg-term-surface px-2 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-13 font-medium text-term-fg">
                          <span className="font-mono text-term-faint">{c.letter}.</span> {c.title}
                        </span>
                        <span className="font-mono text-12 font-semibold text-term-muted">
                          {c.passPct !== null ? `${c.passPct}%` : "n/a"}{" "}
                          <span className="text-term-faint">({c.passed}/{c.testable})</span>
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-term-inset">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            (c.passPct ?? 0) >= 70 ? "bg-emerald-500" : (c.passPct ?? 0) >= 45 ? "bg-teal-500" : (c.passPct ?? 0) >= 0 && c.passPct !== null ? "bg-amber-500" : "bg-term-border-strong"
                          )}
                          style={{ width: `${c.passPct ?? 0}%` }}
                          role="progressbar"
                          aria-valuenow={c.passPct ?? undefined}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${c.title} pass rate`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-14 font-semibold text-term-fg">
                  Every rule that judged {row.name} — {detail.ruleReport?.summary.totalRules ?? "—"} rules
                </h4>
                {detail.ruleReport ? <RuleEnginePanel report={detail.ruleReport} /> : null}
              </div>
            </>
          ) : (
            <p className="py-8 text-center text-13 text-term-faint">Could not load the rule report for {row.ticker}.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function BestStocksView({
  sectors,
  onSelect,
  onGoPredictions,
}: {
  sectors: string[];
  onSelect: (id: string) => void;

  onGoPredictions?: () => void;
}) {
  const [market, setMarket] = React.useState<"ALL" | "NSE" | "BSE">("ALL");
  const [sector, setSector] = React.useState<string>("ALL");
  const [minMarketCap, setMinMarketCap] = React.useState<string>("");
  const [minHistory, setMinHistory] = React.useState<string>("");
  const [style, setStyle] = React.useState<StrictMode | "ANY">("ANY");
  const [riskLevel, setRiskLevel] = React.useState<"LOW" | "MODERATE" | "HIGH">("MODERATE");
  const [ranking, setRanking] = React.useState<RankingList | "ANY">("ANY");
  const [weights, setWeights] = React.useState<RankerWeights>(SPEC_WEIGHTS);
  const [result, setResult] = React.useState<FinderResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [whyRow, setWhyRow] = React.useState<BestStockRow | null>(null);
  const [whyDetail, setWhyDetail] = React.useState<StockDetail | null>(null);
  const [whyLoading, setWhyLoading] = React.useState(false);
  const [bestSortKey, setBestSortKey] = React.useState<BestSortKey>("rank");
  const [bestSortDir, setBestSortDir] = React.useState<BestSortDir>("asc");
  const detailCache = React.useRef<Map<string, StockDetail>>(new Map());

  const whyReqId = React.useRef(0);

  const runReqIdRef = React.useRef(0);

  const weightSum = React.useMemo(() => Object.values(weights).reduce((s, v) => s + v, 0), [weights]);

  const buildQuery = React.useCallback(
    (r: RankingList | "ANY" = ranking): BestStocksQuery => ({
      market,
      sector,
      minMarketCapCr: minMarketCap ? Number(minMarketCap) : undefined,
      minHistoryYears: minHistory ? Number(minHistory) : undefined,
      style,
      riskLevel,

      mode: "RANKING",
      weights,
      ranking: r,
      limit: 10,
    }),
    [market, sector, minMarketCap, minHistory, style, riskLevel, ranking, weights]
  );

  const run = React.useCallback(
    (r: RankingList | "ANY" = ranking) => {

      const myId = ++runReqIdRef.current;
      setLoading(true);
      setError(null);
      fetch("/api/best-stocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildQuery(r)),
      })
        .then((r2) => r2.json())
        .then((d: FinderResult) => {
          if (runReqIdRef.current !== myId) return;
          if (d.error) setError(d.error);
          else setResult(d);
        })
        .catch(() => {
          if (runReqIdRef.current !== myId) return;
          setError("Could not reach the best-stocks engine.");
        })
        .finally(() => {

          if (runReqIdRef.current !== myId) return;
          setLoading(false);
        });
    },
    [buildQuery, ranking]
  );

  React.useEffect(() => {
    run("ANY");
  }, []);

  const pickBestSort = (k: BestSortKey) => {
    if (k === bestSortKey) {
      setBestSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setBestSortKey(k);
    setBestSortDir(BEST_SORTS.find((s) => s.key === k)?.defDir ?? "asc");
  };

  const sortedBestRows = React.useMemo(
    () => sortBestRows(result?.rows ?? [], bestSortKey, bestSortDir),
    [result, bestSortKey, bestSortDir],
  );

  const openWhy = (row: BestStockRow) => {
    setWhyRow(row);
    setWhyDetail(null);
    setWhyLoading(true);
    const cached = detailCache.current.get(row.id);
    if (cached) {
      setWhyDetail(cached);
      setWhyLoading(false);
      return;
    }

    const reqId = ++whyReqId.current;
    fetch(`/api/companies/${encodeURIComponent(row.id)}`)
      .then((r) => {
        if (!r.ok) throw new Error("not found");
        return r.json();
      })
      .then((d: StockDetail) => {
        if (reqId !== whyReqId.current) return;
        detailCache.current.set(row.id, d);
        setWhyDetail(d);
      })
      .catch(() => {
        if (reqId !== whyReqId.current) return;
        setWhyDetail(null);
      })
      .finally(() => {
        if (reqId !== whyReqId.current) return;
        setWhyLoading(false);
      });
  };

  const select = (sel: string, value: string, setter: (v: string) => void, label: string, options: { v: string; l: string; hint?: string }[]) => (
    <label className="flex min-w-32.5 flex-1 flex-col gap-1">
      <span className="text-13 font-medium text-term-faint">{label}</span>
      <select
        value={value}
        onChange={(e) => setter(e.target.value)}
        aria-label={label}
        className="rounded-md border border-input bg-term-surface px-2 py-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {options.map((o) => (
          <option key={o.v} value={o.v} title={o.hint}>
            {o.l}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Trophy className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="The engine's shortlist — companies that pass the quality, growth and value rules at the same time."
        title="Best Stocks"
        subtitle="Ranks the universe on RULE RESULTS, never popularity — every formula, actual value and threshold one click away."
        help="Pick your constraints and press Find best stocks — every rule runs and the companies are ranked. Popularity plays no part; these are rule results. Press “Why this rank?” to see every formula, the actual value and the threshold it was tested against. Hard gates (accounting warnings, unsustainable debt, negative cash flow, governance failures) can never be outranked by a score."
      />

      <LtAiCrosscheckCard limit={6} />

      <details className="rounded-lg border border-term-border/70 bg-term-surface/60">
        <summary className="cursor-pointer select-none rounded-lg px-4 py-3 text-13 font-medium text-term-subtle hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
          Extra tools — time machine &amp; prediction accuracy
          <span className="ml-2 text-12 font-normal text-term-faint">(optional)</span>
        </summary>
        <div className="grid gap-3 border-t border-term-border/60 p-3 pt-3 xl:grid-cols-2">
          <TimeMachinePanel />
          <div className="flex flex-col items-start justify-center gap-2 rounded-lg border border-teal-500/30 bg-teal-500/5 px-4 py-5">
            <p className="flex items-center gap-2 text-14 font-semibold text-term-fg">
              <BrainCircuit className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
              Prediction accuracy lives in its own view now
            </p>
            <p className="text-13 leading-relaxed text-term-muted">
              The full scoreboard — the graded ledger, the method league, calibration, degradation watches and the honesty
              audits — moved from this drawer to a first-class screen (with the new per-call outcome table).
            </p>
            <button
              type="button"
              onClick={onGoPredictions}
              className="mt-1 inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            >
              Open Predictions <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </details>

      <div className="rounded-lg border border-teal-500/40 bg-term-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-14 font-semibold text-term-fg">
            <ListChecks className="h-4 w-4 text-teal-700 dark:text-teal-300" /> Ranking list
          </span>
          <span className="text-13 text-term-faint">separate from the filters below</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Ranking list selection">
          {RANKING_LISTS.map((l) => {
            const on = ranking === l.v;
            return (
              <button
                key={l.v}
                type="button"
                onClick={() => {
                  setRanking(l.v);
                  run(l.v);
                }}
                disabled={loading}
                aria-pressed={on}
                title={l.hint}
                className={cn(
                  "rounded-md border px-2 py-1 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
                  on
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border-strong text-term-subtle hover:border-term-border-strong hover:text-term-fg"
                )}
              >
                {l.l}
              </button>
            );
          })}
        </div>
        {ranking !== "ANY" && (
          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            {RANKING_LISTS.find((l) => l.v === ranking)?.hint}. Every row below shows why it is on this list — and
            the rules it failed (never hidden).
          </p>
        )}
      </div>

      <div className="rounded-lg border border-term-border bg-term-surface p-4">
        <div className="flex flex-wrap items-end gap-3">
          {select(market, market, (v) => setMarket(v as "ALL" | "NSE" | "BSE"), "Market", [
            { v: "ALL", l: "All markets" },
            { v: "NSE", l: "NSE" },
            { v: "BSE", l: "BSE" },
          ])}
          {select(sector, sector, setSector, "Sector", [
            { v: "ALL", l: "All sectors" },
            ...sectors.map((s) => ({ v: s, l: s })),
          ])}
          <label className="flex min-w-32.5 flex-1 flex-col gap-1">
            <span className="text-13 font-medium text-term-faint">Minimum size (₹ cr)</span>
            <input
              type="number"
              min={0}
              step={1000}
              value={minMarketCap}
              onChange={(e) => setMinMarketCap(e.target.value)}
              placeholder="e.g. 10000"
              aria-label="Minimum market cap in crore rupees"
              className="rounded-md border border-input bg-term-surface px-2 py-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <label className="flex min-w-27.5 flex-1 flex-col gap-1">
            <span className="text-13 font-medium text-term-faint">Minimum history (years)</span>
            <input
              type="number"
              min={0}
              max={11}
              value={minHistory}
              onChange={(e) => setMinHistory(e.target.value)}
              placeholder="e.g. 10"
              aria-label="Minimum years of financial history"
              className="rounded-md border border-input bg-term-surface px-2 py-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          {select(style, style, (v) => setStyle(v as StrictMode | "ANY"), "Investment style", STYLES.map((s) => ({ v: s.v, l: s.l, hint: s.hint })))}
          {select(riskLevel, riskLevel, (v) => setRiskLevel(v as "LOW" | "MODERATE" | "HIGH"), "Risk level", RISK_LEVELS.map((r) => ({ v: r.v, l: r.l, hint: r.hint })))}
          <button
            type="button"
            onClick={() => run()}
            disabled={loading}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/20 px-4 text-14 font-bold text-teal-700 dark:text-teal-300 hover:bg-teal-500/30 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trophy className="h-4 w-4" />}
            {loading ? "Running every rule…" : "Find best stocks"}
          </button>
        </div>

        <div className="mt-3 rounded-md border border-term-border bg-term-inset/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-teal-700 dark:text-teal-300" />
              <h3 className="text-14 font-semibold text-term-fg">Ranking weights <span className="font-normal text-term-faint">(you can change them)</span></h3>
              <span className={cn("text-13 tabular-nums", weightSum === 100 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")} title="The weights are always re-balanced to add up to 100 automatically.">
                Total {weightSum}%{weightSum !== 100 && " (auto-balanced)"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setWeights(SPEC_WEIGHTS)}
              className="inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-13 font-medium text-term-subtle hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <RotateCcw className="h-3 w-3" /> Back to defaults
            </button>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            {WEIGHT_LABELS.map(({ key, label }) => (
              <label key={key} className="flex items-center gap-2">
                <span className="w-27.5 shrink-0 text-13 text-term-muted">{label}</span>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={5}
                  value={weights[key]}
                  onChange={(e) => setWeights((w) => ({ ...w, [key]: Number(e.target.value) }))}
                  aria-label={`${label} weight percent`}

                  className="h-2 min-w-0 flex-1 accent-primary"
                />
                <span className="w-9 shrink-0 text-right font-mono text-13 tabular-nums text-term-fg">{weights[key]}%</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300" role="alert">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => run()}
            disabled={loading}
            className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
            title="Try the engine again — transient connection drops (server busy/restarting) are the usual cause."
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} Retry
          </button>
        </div>
      )}

      {result && !error && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-13 text-term-subtle">
          <span className="font-mono font-semibold text-term-fg">{result.matched}</span> of {result.totalUniverse} companies qualify
          <span className="text-term-faint">· top {result.returned} shown</span>
          <span className="hidden font-mono text-12 text-term-faint md:inline">{result.filterSummary.join(" · ")}</span>
          {result.rows.length > 1 && (
            <div
              className="ml-auto flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
              role="group"
              aria-label="Sort results"
            >
              <span className="ml-1 text-12 font-medium text-term-faint" aria-hidden>
                Sort by
              </span>
              {BEST_SORTS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => pickBestSort(s.key)}
                  aria-pressed={bestSortKey === s.key}
                  title={s.hint}
                  className={cn(
                    "rounded-md px-2 py-1 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    bestSortKey === s.key
                      ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                      : "text-term-subtle hover:text-term-fg",
                  )}
                >
                  {s.label}
                  {bestSortKey === s.key && (bestSortDir === "asc" ? " ↑" : " ↓")}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBestSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                aria-label={bestSortDir === "asc" ? "Sort direction ascending — switch to descending" : "Sort direction descending — switch to ascending"}
                title={bestSortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
                className="rounded-md px-2 py-1 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {bestSortDir === "asc" ? (
                  <ArrowUpNarrowWide className="h-4 w-4" aria-hidden />
                ) : (
                  <ArrowDownNarrowWide className="h-4 w-4" aria-hidden />
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {result && ranking !== "ANY" && !error && (
        <div className="rounded-lg border border-teal-500/30 bg-term-surface p-3">
          <h2 className="text-15 font-bold text-teal-700 dark:text-teal-300">
            {RANKING_LISTS.find((l) => l.v === ranking)?.l ?? ranking}
          </h2>
          <p className="mt-1 text-13 leading-relaxed text-term-subtle">{result.note}</p>
        </div>
      )}

      {result && result.rows.length === 0 && !loading && (
        <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
          <Trophy className="mx-auto h-8 w-8 text-amber-500/70" />
          <p className="mt-3 text-14 font-medium text-term-muted">No company passes every rule with these choices</p>
          <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
            That is an honest answer — nothing was relaxed just to fill the list. Try a lighter style, a higher risk
            level or fewer years of history, then run again.
          </p>
        </div>
      )}

      {result && result.rows.length > 0 && (
        <div className="space-y-3">
          {sortedBestRows.map((r) => (
            <article key={r.id} className={cn("rounded-lg border bg-term-surface p-4", r.gated ? "border-rose-500/40" : "border-term-border")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className={cn("mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold", r.rank === 1 ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300" : "border-term-border-strong bg-term-inset text-term-muted")}>
                    {r.rank}
                  </span>
                  <div>
                    <button
                      type="button"
                      onClick={() => onSelect(r.id)}
                      className="text-left text-sm font-semibold text-term-fg hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      {r.name}
                    </button>
                    <div className="font-mono text-12 text-term-faint">
                      {r.ticker} · {r.sector} · ₹{r.price ? r.price.toLocaleString("en-IN") : "—"}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {r.strictModesPassed.map((m) => (
                        <span key={m} className="rounded-md border border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 px-2 py-1 text-12 font-semibold text-teal-700 dark:text-teal-300" title={STYLES.find((s) => s.v === m)?.hint ?? "Strict discipline satisfied — a named strategy this company fully passed"}>
                          {STYLES.find((s) => s.v === m)?.l ?? m}
                        </span>
                      ))}
                      {r.gated && (
                        <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-12 font-bold text-rose-700 dark:text-rose-300" title={r.gates.join("; ")}>
                          Blocked — {r.gates.length} hard gate{r.gates.length === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <div className={cn("font-mono text-15 font-bold leading-none tabular-nums", scoreTone(r.finalScore), r.gated && "line-through opacity-60")}>
                      {r.finalScore ?? "—"}
                    </div>
                    <div className="text-12 text-term-faint">
                      {"long-term score /100"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openWhy(r)}
                    className="inline-flex items-center gap-2 rounded-md border border-term-border-strong bg-term-wash/15 px-3 py-2 text-13 font-semibold text-term-fg hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Why this rank?
                  </button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-13">
                {[
                  { l: "Defensive", v: r.defensive },
                  { l: "Saurabh Mukherjea", v: r.coffeeCan },
                  { l: "Quality", v: r.quality },
                  { l: "Fin. strength", v: r.financialStrength },
                  { l: "Margin of safety", v: r.marginOfSafetyPct !== null ? `${r.marginOfSafetyPct >= 0 ? "+" : ""}${r.marginOfSafetyPct.toFixed(0)}%` : "—" },
                ].map((x) => (
                  <div key={x.l} className="flex items-center gap-2">
                    <span className="text-term-faint">{x.l}</span>
                    <span className="font-mono font-semibold text-term-fg">{x.v}</span>
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <span className="text-term-faint">Valuation</span>
                  <span
                    className={cn("rounded-md border px-2 py-1 text-12 font-semibold", stageTone(r.valuationStage))}
                    title={`Five-stage valuation verdict — from cheap to extremely expensive: ${r.valuationStage ?? "unavailable"}`}
                  >
                    {stageShort(r.valuationStage)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-term-faint">Class</span>
                  <span
                    className={cn("rounded-md border px-2 py-1 text-12 font-semibold", classificationTone(r.classification))}
                    title={`${r.classification ?? "Classification unavailable"} — one of the 8 ladder classes, same colour in every view`}
                  >
                    {r.classification ?? "—"}
                  </span>
                </div>
              </div>

              {(r.orderBookCr !== null || r.obToRevenuePct !== null || r.growthPotential !== null) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.orderBookCr !== null && (
                    <div className="min-w-27.5 rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Order book</div>
                      <div className="font-mono text-sm font-semibold text-term-fg">{fmtCr(r.orderBookCr, { compact: true })}</div>
                      <div className="text-12 text-term-faint">revenue visibility, not profit</div>
                    </div>
                  )}
                  {r.obToRevenuePct !== null && (
                    <div className="min-w-27.5 rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Order book ÷ revenue</div>
                      <div className="font-mono text-sm font-semibold text-term-fg">{fmtPct(r.obToRevenuePct, 0)}</div>
                      <div className="text-12 text-term-faint">how many years of sales are already booked</div>
                    </div>
                  )}
                  {r.growthPotential !== null && (
                    <div className="min-w-27.5 rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Growth potential</div>
                      <div className={cn("font-mono text-sm font-semibold", scoreTone(r.growthPotential))}>{Math.round(r.growthPotential)}/100</div>
                      <div className="text-12 text-term-faint">12 labelled factors</div>
                    </div>
                  )}
                </div>
              )}

              {r.goalFit && (
                <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="text-12 font-semibold text-amber-700 dark:text-amber-300">Sankalp GoalFit</span>
                    {r.goalFit.requiredPacePct !== null && (
                      <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint" title="The goal's required pace (the Sankalp view's own number) — the band is required ± 4pp">
                        required {r.goalFit.requiredPacePct.toFixed(2)}%/yr ± 4pp
                      </span>
                    )}
                    {r.goalFit.mcAsOfKey && (
                      <span className="ml-auto font-mono text-11 text-term-faint" title="The IST day the stored Monte-Carlo distribution was computed for (the daily MC pass)">
                        MC as of {r.goalFit.mcAsOfKey}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">P(pace)</div>
                      <div className={cn("font-mono text-sm font-semibold", scoreTone(r.goalFit.probPacePct))}>
                        {r.goalFit.probPacePct !== null ? `${r.goalFit.probPacePct.toFixed(1)}%` : "—"}
                        {r.goalFit.probPaceMethod === "survivor-extrap" && <span className="ml-1 text-10 font-normal text-amber-600 dark:text-amber-400" title="Extrapolated beyond the stored distribution's support — a rough edge estimate">extrap</span>}
                      </div>
                      <div className="text-12 text-term-faint">P(compound ≥ required pace)</div>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Pace band</div>
                      <div className={cn("font-mono text-sm font-semibold", r.goalFit.inPaceBand ? "text-emerald-700 dark:text-emerald-300" : "text-term-fg")}>
                        {r.goalFit.paceBand ? r.goalFit.paceBand.replace("_", " ") : "—"}
                      </div>
                      <div className="text-12 text-term-faint">
                        {r.goalFit.paceEstimatePct !== null ? `${r.goalFit.paceEstimatePct.toFixed(1)}%/yr expected (${r.goalFit.paceEstimateBasis})` : "expected pace unsaid"}
                      </div>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Variance drag</div>
                      <div className="font-mono text-sm font-semibold text-term-fg">
                        {r.goalFit.varianceDragPct !== null ? `${r.goalFit.varianceDragPct.toFixed(1)}pp` : "—"}
                      </div>
                      <div className="text-12 text-term-faint">arithmetic drift − median compound</div>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">After-tax pace</div>
                      <div className="font-mono text-sm font-semibold text-term-fg">
                        {r.goalFit.afterTaxAnnualPct !== null ? `${r.goalFit.afterTaxAnnualPct.toFixed(1)}%/yr` : "—"}
                      </div>
                      <div className="text-12 text-term-faint" title="12.5% LTCG on gains at exit; no ₹1.25L/FY exemption assumed — conservative">12.5% LTCG, no exemption</div>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Capacity</div>
                      <div className={cn("font-mono text-sm font-semibold", r.goalFit.capacityFlag === "OK" ? "text-emerald-700 dark:text-emerald-300" : r.goalFit.capacityFlag === "UNKNOWN" ? "text-term-faint" : "text-amber-700 dark:text-amber-300")}>
                        {r.goalFit.capacityFlag}
                      </div>
                      <div className="text-12 text-term-faint" title={r.goalFit.capacityNote}>
                        {r.goalFit.advRupeesCr !== null ? `ADV ₹${r.goalFit.advRupeesCr.toFixed(0)}cr · 5% cap` : "no stored volume history"}
                      </div>
                    </div>
                  </div>
                  {r.goalFit.lossProbPct !== null && (
                    <p className="mt-2 text-12 leading-relaxed text-term-faint">
                      P(loss over the Monte-Carlo horizon): <span className="font-mono font-semibold">{r.goalFit.lossProbPct.toFixed(0)}%</span>
                      {r.gated && <span className="ml-2 font-semibold text-rose-700 dark:text-rose-300">Hard gates triggered — this name ranks below every clean name on this list, always.</span>}
                    </p>
                  )}
                </div>
              )}

              <div className="mt-3 border-t border-term-border/60 pt-2">
                <p className="text-13 leading-relaxed text-teal-700 dark:text-teal-300">
                  <span className="font-semibold">Why on this list:</span> {r.listReason}
                </p>
                <p className="mt-1 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
                  <span className="font-semibold">Failed rules (not hidden):</span> {r.failNote}
                </p>
                {r.fatalFlaw?.capApplied && (
                  <p
                    className="mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-13 font-semibold leading-relaxed text-rose-700 dark:text-rose-300"
                    title={r.fatalFlaw.reason ?? "FATAL-FLAW CAP — the master consensus is capped into the danger/warning band."}
                  >
                    ⚠ FATAL-FLAW CAP active — the master consensus is capped{r.fatalFlaw.cappedScore != null ? ` at ${r.fatalFlaw.cappedScore}` : ""}; the composite scores on this card are NOT risk-adjusted. Read the dossier's risk notes before acting.
                  </p>
                )}
              </div>

              {r.majorRisks.length > 0 && (
                <div className="mt-3 border-t border-term-border/60 pt-2">
                  <p className="text-13 font-semibold text-term-faint">Major risks</p>
                  <ul className="mt-1 space-y-1">
                    {r.majorRisks.map((risk, i) => (
                      <li key={i} className="text-13 leading-relaxed text-term-subtle">· {risk}</li>
                    ))}
                  </ul>
                </div>
              )}

              {r.gated && (
                <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/15 px-3 py-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
                  Hard gates triggered: {r.gates.join("; ")}. The score is shown for honesty, but this stock cannot
                  qualify as a “best” candidate — a serious failure always beats the arithmetic.
                </p>
              )}
            </article>
          ))}

          {ranking === "ANY" && <p className="text-12 leading-relaxed text-term-faint">{result.note}</p>}
        </div>
      )}

      {loading && !result && (
        <div className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface text-term-faint">
          <Loader2 className="h-6 w-6 animate-spin text-teal-700 dark:text-teal-300" />
          <p className="text-13">Running every rule on every company…</p>
        </div>
      )}

      <FactorExposureCard />

      <ScoringV2Card className="mt-4" />

      {whyRow && (
        <WhyModal
          row={whyRow}
          detail={whyDetail}
          loading={whyLoading}
          onClose={() => {
            setWhyRow(null);
            setWhyDetail(null);
          }}
          onOpenDossier={(id) => {
            setWhyRow(null);
            setWhyDetail(null);
            onSelect(id);
          }}
        />
      )}
    </div>
  );
}
