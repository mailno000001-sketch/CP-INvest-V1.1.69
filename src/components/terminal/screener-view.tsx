"use client";

import * as React from "react";
import type { ScreenFilters, ScreenerRow, FrameworkSelection } from "@/lib/engine/types";
import { FilterGroup, RangeInput, MetricCell } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, fmtX, fmtScore, saurabhMukherjeaTone, scoreTone, pctTone, classificationTone } from "@/lib/format";
import { Search, RotateCcw, ArrowUpDown, ArrowUp, ArrowDown, Loader2, Star, LineChart, ChevronDown, Sparkles, Sliders } from "lucide-react";
import { SECTOR_VALUATION_THIN_SAMPLE } from "@/lib/engine/sector-valuation";
import { ExportButton } from "./export-buttons";
import { exportTablePdf, exportTableExcel, type TableColumn } from "@/lib/export/export-utils";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { NlScreenerView } from "./nl-screener-view";
import { RuleBuilderView } from "./rule-builder-view";
import { CointegrationPairsPanel } from "./wave-a-panels";

const pdfCr = (v: number | null | undefined): string => fmtCr(v, { compact: true }).replace("₹", "Rs ");

const classChipLabel = (c: string | null | undefined): string => {
  switch (c) {
    case "Exceptional Compounder":
      return "Exceptional";
    case "Quality at Reasonable Price":
      return "QRP";
    case "Quality Compounder":
      return "Quality";
    case "Saurabh Mukherjea Candidate":
      return "CC candidate";
    case "Value Opportunity":
      return "Value";
    case "Watchlist":
      return "Watchlist";
    case "High Risk":
      return "High risk";
    case "Insufficient Data":
      return "No data";
    default:
      return "—";
  }
};

type SortKey = keyof ScreenerRow;

const TABLE_COLS: { key: SortKey; label: string; hint?: string; w?: string; render: (r: ScreenerRow, ctx?: { watched?: boolean; onToggleWatch?: (ticker: string, name?: string) => void }) => React.ReactNode; align?: string }[] = [
  {
    key: "name",
    label: "Company",
    hint: "Click any row for the full company page. ★ adds the company to your watchlist.",
    render: (r, ctx) => (
      <div className="flex min-w-37.5 items-start gap-2">
        {ctx?.onToggleWatch && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              ctx.onToggleWatch?.(r.ticker, r.name);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                ctx.onToggleWatch?.(r.ticker, r.name);
              }
            }}
            aria-label={ctx?.watched ? `Remove ${r.name} from watchlist` : `Add ${r.name} to watchlist`}
            title={ctx?.watched ? `Remove ${r.name} from the watchlist` : `Track ${r.name} on the watchlist (kept fresh by the daily pass + news sweep)`}
            className="mt-1 shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Star
              className={cn(
                "h-4 w-4 transition-colors",
                ctx?.watched ? "fill-amber-400 text-amber-500" : "text-term-faint hover:text-amber-500",
              )}
            />
          </button>
        )}
        <div className="min-w-0">
          <div className="font-semibold text-term-fg">{r.name}</div>
          <div className="text-12 text-term-faint">
            <span className="font-mono">{r.ticker}</span> · {r.depth === "snapshot" ? (r.industry !== "—" ? r.industry : "basic study") : r.industry}
            {r.companyType === "financial" ? " · lender" : ""}{" "}
            <span
              className={cn(
                "ml-1 rounded-md border px-2 py-0.5 text-12 font-semibold",
                r.depth === "snapshot"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
              )}
              title={
                r.depth === "snapshot"
                  ? "Basic study — live numbers only; this company's full statements are not imported yet. Click to open the live page."
                  : "Full study — statements imported; every engine verdict is computed. Click to open the full dossier."
              }
            >
              {r.depth === "snapshot" ? "Basic" : "Full study"}
            </span>
            {r.fatalFlaw?.capApplied && (
              <span
                className="ml-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-12 font-semibold text-rose-700 dark:text-rose-300"
                title={r.fatalFlaw.reason ?? "FATAL-FLAW CAP — the master consensus is capped; read the dossier's risk notes before trusting any score on this row."}
              >
                ⚠ capped
              </span>
            )}
          </div>
        </div>
      </div>
    ),
  },
  { key: "marketCapCr", label: "Size (₹ Cr)", hint: "Market value of the whole company, in crore rupees", render: (r) => <MetricCell v={r.marketCapCr}>{fmtCr(r.marketCapCr, { compact: true })}</MetricCell> },
  { key: "revenueCagr10y", label: "Revenue growth (10y)", hint: "Compound annual growth rate of sales over 10 years", render: (r) => <MetricCell v={r.revenueCagr10y}><span className={pctTone(r.revenueCagr10y)}>{fmtPct(r.revenueCagr10y)}</span></MetricCell> },
  { key: "revenueCagr5y", label: "Revenue growth (5y)", hint: "Compound annual growth rate of sales over 5 years", render: (r) => <MetricCell v={r.revenueCagr5y}><span className={pctTone(r.revenueCagr5y)}>{fmtPct(r.revenueCagr5y)}</span></MetricCell> },
  { key: "epsCagr5y", label: "EPS growth (5y)", hint: "Compound annual growth rate of earnings per share over 5 years", render: (r) => <MetricCell v={r.epsCagr5y}><span className={pctTone(r.epsCagr5y)}>{fmtPct(r.epsCagr5y)}</span></MetricCell> },
  { key: "roce", label: "ROCE", hint: "Return on capital employed — the profit earned on all the money in the business", render: (r) => <MetricCell v={r.roce}><span className={pctTone(r.roce)}>{fmtPct(r.roce)}</span></MetricCell> },
  { key: "roe", label: "ROE", hint: "Return on equity — the profit earned on shareholders' money", render: (r) => <MetricCell v={r.roe}><span className={pctTone(r.roe)}>{fmtPct(r.roe)}</span></MetricCell> },
  { key: "ebitdaMargin", label: "EBITDA margin", hint: "Operating profit as a share of sales", render: (r) => <MetricCell v={r.ebitdaMargin}>{fmtPct(r.ebitdaMargin)}</MetricCell> },
  { key: "cfoToPat", label: "Cash conversion", hint: "Operating cash flow ÷ net profit (CFO/PAT) — how much of the booked profit arrived as real cash. Above 0.8× is healthy.", render: (r) => <MetricCell v={r.cfoToPat}><span className={r.cfoToPat != null && r.cfoToPat < 0.8 ? "text-amber-700 dark:text-amber-300" : "text-term-muted"}>{fmtX(r.cfoToPat, 2)}</span></MetricCell> },
  { key: "debtToEquity", label: "Debt / equity", hint: "Borrowings ÷ shareholders' funds — lower is safer", render: (r) => <MetricCell v={r.debtToEquity}><span className={r.debtToEquity != null && r.debtToEquity > 1 ? "text-rose-700 dark:text-rose-300" : "text-term-muted"}>{fmtX(r.debtToEquity, 2)}</span></MetricCell> },
  { key: "interestCoverage", label: "Interest coverage", hint: "Operating profit ÷ interest bill — how easily the company pays its interest", render: (r) => <MetricCell v={r.interestCoverage}>{fmtX(r.interestCoverage)}</MetricCell> },
  { key: "promoterHolding", label: "Promoter %", hint: "Share of the company held by its promoters", render: (r) => <MetricCell v={r.promoterHolding}>{fmtPct(r.promoterHolding, 0)}</MetricCell> },
  { key: "pe", label: "P/E", hint: "Price to earnings — what you pay for ₹1 of yearly profit", render: (r) => <MetricCell v={r.pe}>{fmtX(r.pe, 0)}</MetricCell> },
  { key: "evEbitda", label: "EV/EBITDA", hint: "Whole-company value ÷ operating profit", render: (r) => <MetricCell v={r.evEbitda}>{fmtX(r.evEbitda, 0)}</MetricCell> },
  { key: "fcfYield", label: "Free cash flow yield", hint: "Free cash flow ÷ share price — the yearly cash the business throws off as a share of its price", render: (r) => <MetricCell v={r.fcfYield}>{fmtPct(r.fcfYield)}</MetricCell> },
  {
    key: "defensiveVerdict",
    label: "Defensive Strength",
    hint: "The 0–100 Defensive Strength composite's verdict (PASS ≥ 70 · NEAR PASS ≥ 55)",
    render: (r) => {
      const v = r.defensiveVerdict ?? null;
      const tone =
        v === "PASS"
          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
          : v === "NEAR PASS"
            ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
            : v === "FAIL"
              ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
              : "border-term-border-strong bg-term-inset text-term-subtle";
      return (
        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold whitespace-nowrap", tone)} title={`Defensive Strength verdict: ${v ?? "unavailable"}`}>
          {v === "PASS" ? "Pass" : v === "NEAR PASS" ? "Near" : v === "FAIL" ? "Fail" : v === "DATA GAP" ? "Gap" : "—"}
        </span>
      );
    },
  },
  { key: "iiScore", label: "Defensive Strength", hint: "Defensive Strength composite score, 0–100", render: (r) => <span className={cn("font-mono font-semibold tabular-nums", scoreTone(r.iiScore))}>{fmtScore(r.iiScore)}</span> },
  {
    key: "iiScoreFloor",
    label: "II floor",
    hint: "v1.0.1: the CONSERVATIVE Defensive Strength number — the confidence interval's lower bound (score − halfWidth). Missing components, stale statements and correlated pillars each widen the interval; sort by this to rank companies by what their evidence can actually defend. It can only be gamed by gathering more evidence.",
    render: (r) => {
      const floor = r.iiScoreFloor ?? null;
      const gap = r.iiScore !== null && floor !== null ? Math.round(r.iiScore - floor) : null;
      return (
        <span
          className="font-mono font-semibold tabular-nums text-term-muted"
          title={
            gap !== null && gap > 0
              ? `II ${fmtScore(r.iiScore)} − ${gap} (the confidence interval's lower bound — missing evidence, stale statements or correlated pillars cost ${gap} points of trust)`
              : "The II score with full evidence coverage — the interval's floor equals the score itself"
          }
        >
          {fmtScore(floor)}
          {gap !== null && gap > 0 ? <span className="ml-1 text-11 font-normal text-amber-600 dark:text-amber-400">−{gap}</span> : null}
        </span>
      );
    },
  },
  { key: "bqScore", label: "Business Quality", hint: "Business Quality score, 0–100", render: (r) => <span className={cn("font-mono font-semibold tabular-nums", scoreTone(r.bqScore))}>{fmtScore(r.bqScore)}</span> },
  { key: "compounderScore", label: "Compounder", hint: "Long-Term Compounder score, 0–100", render: (r) => <span className={cn("font-mono font-semibold tabular-nums", scoreTone(r.compounderScore))} title="Long-Term Compounder Score">{fmtScore(r.compounderScore)}</span> },
  {
    key: "investorConsensus",
    label: "Masters",
    hint: "What the masters' rules agree on (Saurabh Mukherjea, Peter Lynch, Joel Greenblatt consensus — 0–100)",
    render: (r) => {

      const v = r.investorConsensus ?? null;
      return (
        <span
          className={cn("font-mono font-semibold tabular-nums", scoreTone(v))}
          title={`Investor-rules consensus (Saurabh Mukherjea, Peter Lynch, Joel Greenblatt): ${v == null ? "fewer than 2 masters could score — honest null" : `${v}/100`}`}
        >
          {v == null ? "—" : v}
        </span>
      );
    },
  },
  {
    key: "marginOfSafetyPct",
    label: "Margin of safety",
    hint: "How far below the engine's fair-value estimate the price is — positive is cheaper",
    render: (r) => <MetricCell v={r.marginOfSafetyPct}><span className={(r.marginOfSafetyPct ?? 0) >= 15 ? "text-emerald-700 dark:text-emerald-300" : (r.marginOfSafetyPct ?? 0) >= -10 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"}>{fmtPct(r.marginOfSafetyPct, 0, true)}</span></MetricCell>,
  },
  { key: "orderBookCr", label: "Order book (₹)", hint: "Value of orders the company has won but not yet executed — revenue visibility, not profit", render: (r) => <MetricCell v={r.orderBookCr}><span title={`Latest order book: ${r.orderBookCr !== null && r.orderBookCr !== undefined ? `₹${r.orderBookCr.toLocaleString("en-IN")} cr` : "data unavailable"}`}>{fmtCr(r.orderBookCr, { compact: true })}</span></MetricCell> },
  { key: "growthPotential", label: "Growth potential", hint: "Growth-potential score, 0–100, across 12 labelled factors — measured, estimated, qualitative or no data", render: (r) => <MetricCell v={r.growthPotential}><span className={cn("font-mono font-semibold tabular-nums", scoreTone(r.growthPotential))} title="Growth potential score (0–100 across 12 labelled factors — measured / estimated / qualitative / data unavailable)">{fmtScore(r.growthPotential)}</span></MetricCell> },
  {
    key: "classification",
    label: "Class",
    hint: "The 8-class ladder verdict — one colour per class, identical in every view",
    render: (r) => {

      if (r.depth === "snapshot") {
        return (
          <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-12 font-semibold whitespace-nowrap text-amber-700 dark:text-amber-300" title={`Basic-study verdict (live metrics only — no fabricated engine verdict): ${r.snapshotVerdict ?? "unavailable"}`}>
            Basic
          </span>
        );
      }
      const c = r.classification ?? null;
      return (
        <span
          className={cn(
            "rounded-md border px-2 py-1 text-12 font-semibold whitespace-nowrap",
            classificationTone(c),

            !c && "border-term-border text-term-faint",
          )}
          title={`${c ?? "Classification unavailable"} — one color per class, identical in every view`}
        >
          {classChipLabel(c)}
        </span>
      );
    },
  },
  {
    key: "longTermScore",
    label: "Long-term score",
    hint: "Long-Term Investment Score — weighted rule results, 0–100",
    render: (r) => {
      const v = r.longTermScore ?? null;
      return (
        <span
          className={cn("font-mono font-semibold tabular-nums", scoreTone(v), (r.hardGateCount ?? 0) > 0 && "line-through opacity-70")}
          title={`Long-Term Investment Score (weighted rule results): ${v ?? "n/a"}${(r.hardGateCount ?? 0) > 0 ? " — blocked by a hard gate: a serious failure means this score cannot qualify the stock (struck through on purpose)" : ""}`}
        >
          {fmtScore(v)}
        </span>
      );
    },
  },
  {
    key: "valuationStage",
    label: "Valuation stage",
    hint: "Five-stage valuation verdict — from cheap to extremely expensive",
    render: (r) => {
      const s = r.valuationStage ?? null;
      const tone =
        s === "CHEAP"
          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
          : s === "REASONABLE"
            ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
            : s === "FULLY VALUED"
              ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
              : s === "EXPENSIVE" || s === "EXTREMELY EXPENSIVE"
                ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                : "border-term-border-strong bg-term-inset text-term-subtle";
      const short =
        s === "CHEAP" ? "Cheap" : s === "REASONABLE" ? "Reasonable" : s === "EXPENSIVE" ? "Expensive" : s === "FULLY VALUED" ? "Full" : s === "EXTREMELY EXPENSIVE" ? "Extreme" : s === "CANNOT ASSESS" ? "N/A" : s;
      return (
        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold whitespace-nowrap", s ? tone : "border-term-border text-term-faint")} title={`Five-stage valuation verdict (P/E, EV/EBITDA, free cash flow yield, history, peers, DCF, reverse DCF): ${s ?? "unavailable"}`}>
          {short ?? "—"}
        </span>
      );
    },
  },
  {
    key: "coffeeCan",
    label: "Mukherjea CC",
    hint: "Saurabh Mukherjea's twin-filter test (from the book Coffee Can Investing) — 10% revenue growth + 15% ROCE, every year for 10 years",
    render: (r) => (
      <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold tabular-nums whitespace-nowrap", saurabhMukherjeaTone(r.coffeeCan))} title={`${r.coffeeCanYearsPassed}/${r.coffeeCanYearsTested} years passed`}>
        {r.coffeeCan === "SAURABH MUKHERJEA PASS" ? "Pass" : r.coffeeCan === "NEAR PASS" ? "Near" : r.coffeeCan === "FAIL" ? "Fail" : "N/A"}
        <span className="ml-1 opacity-60">{r.coffeeCanYearsPassed ?? "—"}/{r.coffeeCanYearsTested ?? "—"}</span>
      </span>
    ),
  },
  {
    key: "redFlagHigh",
    label: "Red flags",
    hint: "Serious warnings (H) out of all warnings raised — fewer is better",
    render: (r) => (
      <span className={cn("font-mono tabular-nums", r.redFlagHigh > 0 ? "text-rose-700 dark:text-rose-300" : r.redFlagTotal > 0 ? "text-amber-700 dark:text-amber-300" : "text-term-faint")}>
        {r.redFlagHigh > 0 ? `${r.redFlagHigh}H` : "0H"}
        {r.redFlagTotal > 0 ? `/${r.redFlagTotal}` : ""}
      </span>
    ),
  },
];

export function ScreenerView({
  rows,
  loading,
  filters,
  setFilters,
  sectors,
  matched,
  totalUniverse,
  appliedSummary,
  onSelect,
  onOpenCompany,
  watchTickers,
  onToggleWatch,
  askSeed,
}: {
  rows: ScreenerRow[];
  loading: boolean;
  filters: ScreenFilters;
  setFilters: (f: ScreenFilters | ((prev: ScreenFilters) => ScreenFilters)) => void;
  sectors: string[];
  matched: number;
  totalUniverse: number;
  appliedSummary: string[];
  onSelect: (id: string) => void;

  onOpenCompany: (id: string) => void;

  watchTickers?: Set<string>;
  onToggleWatch?: (ticker: string, name?: string) => void;

  askSeed?: number;
}) {

  const [tab, setTab] = React.useState<"screen" | "ask" | "advanced">("screen");
  React.useEffect(() => {
    if (askSeed && askSeed > 0) setTab("ask");
  }, [askSeed]);
  const [sortKey, setSortKey] = React.useState<SortKey>("iiScore");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("desc");
  const [query, setQuery] = React.useState(filters.search ?? "");

  const [depthFilter, setDepthFilter] = React.useState<"all" | "deep" | "snapshot">("all");

  React.useEffect(() => {

    const t = setTimeout(
      () => setFilters((prev) => (prev.search === (query || undefined) ? prev : { ...prev, search: query || undefined })),
      350,
    );
    return () => clearTimeout(t);
  }, [query]);

  const [sv, setSv] = React.useState<{ fy: number | null; rows: Array<{ sector: string; medianPe: number | null; medianPb: number | null; companies: number }> } | null>(null);
  const [svFailed, setSvFailed] = React.useState(false);
  const [svOpen, setSvOpen] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    fetch("/api/sector-valuation")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`http ${res.status}`))))
      .then((d: { fy?: number | null; rows?: Array<{ sector: string; medianPe: number | null; medianPb: number | null; companies: number }> }) => {
        if (!alive) return;
        setSv({ fy: d.fy ?? null, rows: Array.isArray(d.rows) ? d.rows : [] });
      })
      .catch(() => {
        if (alive) setSvFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const sorted = React.useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const depthFiltered = depthFilter === "all" ? rows : rows.filter((r) => (depthFilter === "deep" ? r.depth !== "snapshot" : r.depth === "snapshot"));
    return [...depthFiltered].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];

      const aNull = av == null;
      const bNull = bv == null;
      if (aNull || bNull) {
        if (aNull && bNull) return a.ticker.localeCompare(b.ticker);
        return aNull ? 1 : -1;
      }
      const an = typeof av === "number" ? av : String(av);
      const bn = typeof bv === "number" ? bv : String(bv);
      if (an < bn) return -1 * dir;
      if (an > bn) return 1 * dir;
      return a.ticker.localeCompare(b.ticker);
    });
  }, [rows, sortKey, sortDir, depthFilter]);

  const PAGE_ROWS = 200;
  const [showRows, setShowRows] = React.useState(PAGE_ROWS);
  React.useEffect(() => {
    setShowRows(PAGE_ROWS);
  }, [filters, sortKey, sortDir, depthFilter]);
  const visible = React.useMemo(() => sorted.slice(0, showRows), [sorted, showRows]);

  const exportColumns: TableColumn<ScreenerRow>[] = [
    { header: "Company", value: (r) => r.name },
    { header: "Ticker", value: (r) => r.ticker },
    { header: "Sector", value: (r) => r.sector },
    { header: "Study depth", value: (r) => (r.depth === "snapshot" ? "Basic" : "Full study") },
    { header: "Size (₹ Cr)", value: (r) => pdfCr(r.marketCapCr) },
    { header: "P/E", value: (r) => fmtX(r.pe, 0) },
    { header: "ROE", value: (r) => fmtPct(r.roe) },
    { header: "ROCE", value: (r) => fmtPct(r.roce) },
    { header: "Revenue growth (5y)", value: (r) => fmtPct(r.revenueCagr5y) },
    { header: "EPS growth (5y)", value: (r) => fmtPct(r.epsCagr5y) },
    { header: "Debt / equity", value: (r) => fmtX(r.debtToEquity, 2) },
    { header: "Defensive Strength score", value: (r) => fmtScore(r.iiScore) },
    { header: "Business Quality score", value: (r) => fmtScore(r.bqScore) },
    { header: "Compounder score", value: (r) => fmtScore(r.compounderScore) },
    { header: "Long-term score", value: (r) => fmtScore(r.longTermScore) },
    {
      header: "Classification",
      value: (r) => (r.depth === "snapshot" ? (r.snapshotVerdict ?? "—") : (r.classification ?? "—")),
    },
    { header: "Valuation stage", value: (r) => r.valuationStage ?? "—" },
  ];

  const exportSubtitle = () =>
    `${matched} of ${totalUniverse} companies · sorted by ${TABLE_COLS.find((c) => c.key === sortKey)?.label ?? String(sortKey)} (${sortDir})${
      filterCount > 0 ? ` · ${filterCount} filters active` : ""
    }`;

  const exportScreenerPdf = () =>
    exportTablePdf<ScreenerRow>({
      title: "Screener Results",
      subtitle: exportSubtitle(),
      filename: "screener",
      columns: exportColumns,
      rows: sorted,
    });

  const exportScreenerExcel = () =>
    exportTableExcel({
      filename: "screener",
      sheetName: "Screener",
      headers: [
        "Company",
        "Ticker",
        "Sector",
        "Study depth",
        "Size (₹ Cr)",
        "P/E",
        "ROE %",
        "ROCE %",
        "Revenue growth (5y) %",
        "EPS growth (5y) %",
        "Debt / equity",
        "Defensive Strength score",
        "Business Quality score",
        "Compounder score",
        "Long-term score",
        "Classification",
        "Valuation stage",
      ],
      rows: sorted.map((r) => [
        r.name,
        r.ticker,
        r.sector,
        r.depth === "snapshot" ? "Basic" : "Full study",
        r.marketCapCr ?? "",
        r.pe ?? "",
        r.roe ?? "",
        r.roce ?? "",
        r.revenueCagr5y ?? "",
        r.epsCagr5y ?? "",
        r.debtToEquity ?? "",
        r.iiScore ?? "",
        r.bqScore ?? "",
        r.compounderScore ?? "",
        r.longTermScore ?? "",
        r.depth === "snapshot" ? (r.snapshotVerdict ?? "") : (r.classification ?? ""),
        r.valuationStage ?? "",
      ]),
    });

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("desc");
    }
  };

  const setNum = (key: keyof ScreenFilters, side: "min" | "max") => (v: number | undefined) => {
    const cur = (filters[key] as { min?: number; max?: number } | undefined) ?? {};
    const next = { ...cur, [side]: v };
    const has = next.min !== undefined || next.max !== undefined;
    setFilters({ ...filters, [key]: has ? next : undefined });
  };

  const val = (key: keyof ScreenFilters, side: "min" | "max") => {
    const cur = filters[key] as { min?: number; max?: number } | undefined;
    return cur?.[side];
  };

  const activeSector = (s: string) => filters.sectors?.includes(s) ?? false;
  const toggleSector = (s: string) => {
    const cur = filters.sectors ?? [];
    setFilters({ ...filters, sectors: cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s] });
  };

  const reset = () => {
    setQuery("");
    setFilters({});
  };

  const filterCount =
    (filters.search ? 1 : 0) +
    (filters.sectors?.length ? 1 : 0) +
    (filters.companyType ? 1 : 0) +
    (filters.classification?.length ? 1 : 0) +
    (filters.framework && filters.framework !== "ANY" ? 1 : 0) +
    (filters.coffeeCanPassOnly ? 1 : 0) +
    (filters.maxRedFlagHigh !== undefined ? 1 : 0) +
    (filters.strictMode ? 1 : 0) +
    Object.entries(filters).filter(([k, v]) => {
      if (["search", "sectors", "companyType", "coffeeCanPassOnly", "maxRedFlagHigh", "industries", "classification", "framework", "strictMode"].includes(k)) return false;
      const f = v as { min?: number; max?: number };
      return f && (f.min !== undefined || f.max !== undefined);
    }).length;

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={(v) => setTab(v as "screen" | "ask" | "advanced")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="h-11 bg-transparent p-0">
            <TabsTrigger
              value="screen"
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300",
              )}
              title="The classic filter rail + results table"
            >
              <LineChart className="h-4 w-4" aria-hidden="true" /> Filter rail
            </TabsTrigger>
            <TabsTrigger
              value="ask"
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300",
              )}
              title="Describe what you want in plain English"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" /> Ask in English
            </TabsTrigger>
            <TabsTrigger
              value="advanced"
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300",
              )}
              title="Build your own filter with ALL / ANY / NOT combinations"
            >
              <Sliders className="h-4 w-4" aria-hidden="true" /> Advanced rules
            </TabsTrigger>
          </TabsList>
          <span className="hidden text-12 text-term-faint sm:inline" title="Three ways to filter the same market — every result opens the company report">
            Three ways to filter the same market — every result opens the company report
          </span>
        </div>

        <TabsContent value="screen" className="focus-visible:outline-none">
        <div className="flex flex-col lg:flex-row gap-4">
      <aside className="w-full shrink-0 lg:w-72 rounded-lg border border-term-border bg-term-surface p-3 lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto">
        <div className="flex items-center justify-between gap-2 px-1 pb-3">
          <h2 className="text-14 font-semibold text-term-muted">Filters</h2>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-13 text-term-subtle hover:border-rose-500/50 hover:text-rose-700 dark:hover:text-rose-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        </div>

        <div className="relative px-1 pb-3">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or ticker…"
            aria-label="Search companies"
            className="h-9 w-full rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>

        <FilterGroup title="Which companies" defaultOpen>
          <div className="mb-2 flex flex-wrap gap-1 px-1">
            {([
              ["all", "All"],
              ["deep", "Full study"],
              ["snapshot", "Basic"],
            ] as ["all" | "deep" | "snapshot", string][]).map(([v, l]) => {
              const on = depthFilter === v;
              const n = v === "all" ? rows.length : rows.filter((r) => (v === "deep" ? r.depth !== "snapshot" : r.depth === "snapshot")).length;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => setDepthFilter(v)}
                  aria-pressed={on}
                  title={v === "deep" ? "Companies whose statements are imported — every engine verdict is computed" : v === "snapshot" ? "Basic study — live numbers only (full statements not imported yet)" : "Every listed company (full study + basic)"}
                  className={cn(
                    "rounded-md border px-2 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    on ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-subtle hover:text-term-fg",
                  )}
                >
                  {l} <span className="opacity-60">{n}</span>
                </button>
              );
            })}
          </div>
          <div className="max-h-56 space-y-2 overflow-y-auto px-1 pr-2">
            {sectors.map((s) => (
              <label key={s} className="flex cursor-pointer items-center gap-2 text-13 text-term-muted">
                <input
                  type="checkbox"
                  checked={activeSector(s)}
                  onChange={() => toggleSector(s)}
                  className="h-4 w-4 accent-primary"
                />
                {s}
              </label>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1 px-1">
            {[
              { v: undefined, l: "All" },
              { v: "industrial" as const, l: "Industrial" },
              { v: "financial" as const, l: "Financial" },
            ].map((o) => (
              <button
                key={o.l}
                type="button"
                onClick={() => setFilters({ ...filters, companyType: o.v })}
                className={cn(
                  "rounded-md border px-2 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  filters.companyType === o.v
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border-strong text-term-subtle hover:text-term-fg"
                )}
              >
                {o.l}
              </button>
            ))}
          </div>
        </FilterGroup>

        <FilterGroup title="Growth (per year, %)">
          <RangeInput label="Revenue growth (3y)" min={val("revenueCagr3y", "min")} max={val("revenueCagr3y", "max")} onMin={setNum("revenueCagr3y", "min")} onMax={setNum("revenueCagr3y", "max")} />
          <RangeInput label="Revenue growth (5y)" min={val("revenueCagr5y", "min")} max={val("revenueCagr5y", "max")} onMin={setNum("revenueCagr5y", "min")} onMax={setNum("revenueCagr5y", "max")} />
          <RangeInput label="Revenue growth (10y)" min={val("revenueCagr10y", "min")} max={val("revenueCagr10y", "max")} onMin={setNum("revenueCagr10y", "min")} onMax={setNum("revenueCagr10y", "max")} />
          <RangeInput label="EPS growth (3y)" min={val("epsCagr3y", "min")} max={val("epsCagr3y", "max")} onMin={setNum("epsCagr3y", "min")} onMax={setNum("epsCagr3y", "max")} />
          <RangeInput label="EPS growth (5y)" min={val("epsCagr5y", "min")} max={val("epsCagr5y", "max")} onMin={setNum("epsCagr5y", "min")} onMax={setNum("epsCagr5y", "max")} />
          <RangeInput label="EPS growth (10y)" min={val("epsCagr10y", "min")} max={val("epsCagr10y", "max")} onMin={setNum("epsCagr10y", "min")} onMax={setNum("epsCagr10y", "max")} />
          <RangeInput label="Profit growth (5y)" min={val("patCagr5y", "min")} max={val("patCagr5y", "max")} onMin={setNum("patCagr5y", "min")} onMax={setNum("patCagr5y", "max")} />
          <RangeInput label="Profit growth (10y)" min={val("patCagr10y", "min")} max={val("patCagr10y", "max")} onMin={setNum("patCagr10y", "min")} onMax={setNum("patCagr10y", "max")} />
          <RangeInput label="Free cash flow growth (5y)" min={val("fcfCagr5y", "min")} max={val("fcfCagr5y", "max")} onMin={setNum("fcfCagr5y", "min")} onMax={setNum("fcfCagr5y", "max")} />
        </FilterGroup>

        <FilterGroup title="Returns & margins (%)">
          <RangeInput label="ROE" min={val("roe", "min")} max={val("roe", "max")} onMin={setNum("roe", "min")} onMax={setNum("roe", "max")} />
          <RangeInput label="ROCE" min={val("roce", "min")} max={val("roce", "max")} onMin={setNum("roce", "min")} onMax={setNum("roce", "max")} />
          <RangeInput label="ROIC" min={val("roic", "min")} max={val("roic", "max")} onMin={setNum("roic", "min")} onMax={setNum("roic", "max")} />
          <RangeInput label="EBITDA margin" min={val("ebitdaMargin", "min")} max={val("ebitdaMargin", "max")} onMin={setNum("ebitdaMargin", "min")} onMax={setNum("ebitdaMargin", "max")} />
          <RangeInput label="EBIT margin" min={val("ebitMargin", "min")} max={val("ebitMargin", "max")} onMin={setNum("ebitMargin", "min")} onMax={setNum("ebitMargin", "max")} />
        </FilterGroup>

        <FilterGroup title="Cash & debt (×)">
          <RangeInput label="Cash conversion (CFO/PAT)" min={val("cfoToPat", "min")} max={val("cfoToPat", "max")} onMin={setNum("cfoToPat", "min")} onMax={setNum("cfoToPat", "max")} placeholder={["e.g. 0.8", "e.g. 1.2"]} />
          <RangeInput label="Debt / equity" min={val("debtToEquity", "min")} max={val("debtToEquity", "max")} onMin={setNum("debtToEquity", "min")} onMax={setNum("debtToEquity", "max")} placeholder={["e.g. 0", "e.g. 1"]} />
          <RangeInput label="Net debt / EBITDA" min={val("netDebtToEbitda", "min")} max={val("netDebtToEbitda", "max")} onMin={setNum("netDebtToEbitda", "min")} onMax={setNum("netDebtToEbitda", "max")} />
          <RangeInput label="Interest coverage" min={val("interestCoverage", "min")} max={val("interestCoverage", "max")} onMin={setNum("interestCoverage", "min")} onMax={setNum("interestCoverage", "max")} placeholder={["e.g. 3", ""]} />
        </FilterGroup>

        <FilterGroup title="Promoter shareholding (%)">
          <RangeInput label="Promoter holding" min={val("promoterHolding", "min")} max={val("promoterHolding", "max")} onMin={setNum("promoterHolding", "min")} onMax={setNum("promoterHolding", "max")} />
          <RangeInput label="Promoter pledge" min={val("promoterPledge", "min")} max={val("promoterPledge", "max")} onMin={setNum("promoterPledge", "min")} onMax={setNum("promoterPledge", "max")} placeholder={["e.g. 0", "e.g. 10"]} />
        </FilterGroup>

        <FilterGroup title="Valuation">
          <RangeInput label="P/E" min={val("pe", "min")} max={val("pe", "max")} onMin={setNum("pe", "min")} onMax={setNum("pe", "max")} placeholder={["e.g. 0", "e.g. 30"]} />
          <RangeInput label="EV/EBITDA" min={val("evEbitda", "min")} max={val("evEbitda", "max")} onMin={setNum("evEbitda", "min")} onMax={setNum("evEbitda", "max")} />
          <RangeInput label="P/FCF" min={val("pFcf", "min")} max={val("pFcf", "max")} onMin={setNum("pFcf", "min")} onMax={setNum("pFcf", "max")} />
          <RangeInput label="Free cash flow yield (%)" min={val("fcfYield", "min")} max={val("fcfYield", "max")} onMin={setNum("fcfYield", "min")} onMax={setNum("fcfYield", "max")} />
          <RangeInput label="Size (₹ cr)" min={val("marketCapCr", "min")} max={val("marketCapCr", "max")} onMin={setNum("marketCapCr", "min")} onMax={setNum("marketCapCr", "max")} placeholder={["e.g. 10000", ""]} />
          <RangeInput label="Margin of safety (%)" min={val("marginOfSafetyPct", "min")} max={val("marginOfSafetyPct", "max")} onMin={setNum("marginOfSafetyPct", "min")} onMax={setNum("marginOfSafetyPct", "max")} placeholder={["e.g. 15", ""]} />
          <RangeInput label="P/E vs own 5-year median (%)" min={val("peVs5yPct", "min")} max={val("peVs5yPct", "max")} onMin={setNum("peVs5yPct", "min")} onMax={setNum("peVs5yPct", "max")} placeholder={["", "e.g. -10 (cheaper than usual)"]} />
          <RangeInput label="P/B vs own 5-year median — lenders (%)" min={val("pbVs5yPct", "min")} max={val("pbVs5yPct", "max")} onMin={setNum("pbVs5yPct", "min")} onMax={setNum("pbVs5yPct", "max")} placeholder={["", "e.g. -15 (book cheaper than usual)"]} />
        </FilterGroup>

        <FilterGroup title="Engine verdicts">
          <div className="px-1">
            <p className="text-13 font-medium text-term-muted">Defensive Strength + Mukherjea CC</p>
            <p className="mb-2 text-12 leading-relaxed text-term-faint" title="PASS or NEAR PASS counts as satisfying an engine; INSUFFICIENT DATA / DATA GAP never passes">
              II+CC runs BOTH engines — a company must satisfy both.
            </p>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Framework selection">
              {([
                ["II", "II only", "Only the Defensive Strength verdict must be PASS / NEAR PASS"],
                ["CC", "CC only", "Only the Saurabh Mukherjea verdict must be PASS / NEAR PASS"],
                ["II+CC", "II+CC", "Both engines must be satisfied — a company must pass Defensive Strength AND Saurabh Mukherjea"],
                ["EITHER", "Either", "At least one engine satisfied (II OR CC)"],
                ["ANY", "Any", "No framework constraint"],
              ] as [FrameworkSelection, string, string][]).map(([v, l, hint]) => {
                const on = (filters.framework ?? "ANY") === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setFilters({ ...filters, framework: v === "ANY" ? undefined : v })}
                    aria-pressed={on}
                    title={hint}
                    className={cn(
                      "rounded-md border px-2 py-1 text-12 font-semibold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-subtle hover:text-term-fg"
                    )}
                  >
                    {l}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setTab("advanced")}
              className="mt-2 text-12 text-teal-600 underline decoration-dotted underline-offset-2 hover:text-teal-700 dark:text-teal-300 dark:hover:text-teal-400 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md"
              title="Open the custom rule builder — build your own filter with ALL / ANY / NOT combinations"
            >
              Custom combination → Advanced rules
            </button>
          </div>
          <div className="mt-2 border-t border-term-border/60" />
          <RangeInput label="Defensive Strength score" min={val("iiScore", "min")} max={val("iiScore", "max")} onMin={setNum("iiScore", "min")} onMax={setNum("iiScore", "max")} placeholder={["e.g. 60", ""]} />
          <RangeInput label="Business Quality score" min={val("bqScore", "min")} max={val("bqScore", "max")} onMin={setNum("bqScore", "min")} onMax={setNum("bqScore", "max")} placeholder={["e.g. 70", ""]} />
          <RangeInput label="Compounder score" min={val("compounderScore", "min")} max={val("compounderScore", "max")} onMin={setNum("compounderScore", "min")} onMax={setNum("compounderScore", "max")} placeholder={["e.g. 60", ""]} />
          <RangeInput label="Long-term score" min={val("longTermScore", "min")} max={val("longTermScore", "max")} onMin={setNum("longTermScore", "min")} onMax={setNum("longTermScore", "max")} placeholder={["e.g. 60", ""]} />
          <div className="px-1">
            <p className="mb-1 text-13 font-medium text-term-muted">Classification (8-class ladder)</p>
            <div className="flex flex-wrap gap-1">
              {[
                ["Exceptional Compounder", "Exceptional"],
                ["Quality at Reasonable Price", "QRP"],
                ["Quality Compounder", "Quality"],
                ["Saurabh Mukherjea Candidate", "CC Candidate"],
                ["Value Opportunity", "Value"],
                ["Watchlist", "Watchlist"],
                ["High Risk", "High Risk"],
                ["Insufficient Data", "No Data"],
              ].map(([c, l]) => {
                const on = filters.classification?.includes(c) ?? false;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      const cur = filters.classification ?? [];
                      setFilters({ ...filters, classification: on ? cur.filter((x) => x !== c) : [...cur, c] });
                    }}
                    aria-pressed={on}
                    className={cn(
                      "rounded-md border px-2 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-subtle hover:text-term-fg"
                    )}
                  >
                    {l}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="mt-1 flex cursor-pointer items-center gap-2 px-1 text-13 text-term-muted">
            <input
              type="checkbox"
              checked={filters.coffeeCanPassOnly ?? false}
              onChange={(e) => setFilters({ ...filters, coffeeCanPassOnly: e.target.checked || undefined })}
              className="h-4 w-4 accent-primary"
            />
            Saurabh Mukherjea pass or near-pass only
          </label>
          <RangeInput label="Serious red flags (max)" min={undefined} max={filters.maxRedFlagHigh} onMin={() => {}} onMax={(v) => setFilters({ ...filters, maxRedFlagHigh: v })} placeholder={["", "e.g. 1"]} />
        </FilterGroup>

        <FilterGroup title="Strict disciplines">
          <div className="px-1">
            <div className="flex flex-wrap gap-1">
              {([
                ["STRICT DEFENSIVE", "Strict Defensive", "Full pass on every configured Defensive Strength rule"],
                ["STRICT SAURABH MUKHERJEA", "Strict Saurabh Mukherjea", "Every testable year: revenue ≥10% AND ROCE ≥15%"],
                ["QUALITY COMPOUNDER", "Quality compounder", "High ROCE/ROIC + strong FCF + growth + low debt + stable margins + low dilution"],
                ["VALUE + QUALITY", "Value + quality", "Strong fundamentals AND reasonable valuation AND margin of safety — never P/E alone"],
              ] as const).map(([mode, label, title]) => {
                const on = filters.strictMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={on}
                    title={title}
                    onClick={() => setFilters({ ...filters, strictMode: on ? undefined : mode })}
                    className={cn(
                      "rounded-md border px-2 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      on
                        ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                        : "border-term-border-strong text-term-subtle hover:text-term-fg"
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 text-13 text-term-muted" title="Hard gates: severe accounting warning, unsustainable debt, persistent negative cash flow, major governance warning, severe earnings deterioration. A triggered gate bars 'best stock' status regardless of score.">
            <input
              type="checkbox"
              checked={filters.noHardGates ?? false}
              onChange={(e) => setFilters({ ...filters, noHardGates: e.target.checked || undefined })}
              className="h-4 w-4 accent-primary"
            />
            No serious failures (hard gates)
          </label>
          <div className="mt-1 grid grid-cols-3 gap-1 px-1">
            {(["ALL", "NSE", "BSE"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setFilters({ ...filters, market: m })}
                className={cn(
                  "rounded-md border px-2 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  (filters.market ?? "ALL") === m
                    ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-term-border-strong text-term-subtle hover:text-term-fg"
                )}
              >
                {m === "ALL" ? "All markets" : m}
              </button>
            ))}
          </div>
          <RangeInput label="Minimum history (years)" min={filters.minHistoryYears} max={undefined} onMin={(v) => setFilters({ ...filters, minHistoryYears: v })} onMax={() => {}} placeholder={["e.g. 10", ""]} />
        </FilterGroup>

        <p className="mt-3 px-1 text-13 leading-relaxed text-term-faint">
          A company missing a number is left out while that filter is on — nothing is guessed. All filters work together.
        </p>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-13 text-term-subtle">
          {loading ? (
            <span className="inline-flex items-center gap-2 text-teal-700 dark:text-teal-300">
              <Loader2 className="h-4 w-4 animate-spin" /> finding companies…
            </span>
          ) : (
            <span>
              <span className="font-mono font-semibold text-term-fg">{matched}</span> of {totalUniverse} companies
              {filterCount > 0 && <span className="text-term-faint"> · {filterCount} filters active</span>}
            </span>
          )}
          {appliedSummary.length > 0 && (
            <span className="hidden text-13 text-term-faint xl:inline">
              {appliedSummary.join(" · ")}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <ExportButton
              kind="pdf"
              label="PDF"
              title="Save the current filtered + sorted rows (all of them, not just the visible ones) as a PDF"
              run={exportScreenerPdf}
              message={(res) => `PDF exported — ${res.rows.toLocaleString("en-IN")} rows (${res.filename})`}
            />
            <ExportButton
              kind="excel"
              label="Excel"
              title="Save the current filtered + sorted rows (all of them) as an Excel workbook"
              run={exportScreenerExcel}
              message={(res) => `Excel exported — ${res.rows.toLocaleString("en-IN")} rows (${res.filename})`}
            />
          </div>
        </div>

        <div className="mb-2 rounded-lg border border-term-border bg-term-surface">
          <button
            type="button"
            onClick={() => setSvOpen((o) => !o)}
            aria-expanded={svOpen}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
          >
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", !svOpen && "-rotate-90")} />
            <span className="text-13 font-semibold text-term-muted">
              Sector medians{sv?.fy != null ? ` (FY ${sv.fy})` : ""}
            </span>
            <span className="ml-auto text-12 text-term-faint">
              {svFailed ? "unavailable" : sv == null ? "…" : sv.rows.length === 0 ? "—" : `${sv.rows.length} sectors · median P/E / P/B`}
            </span>
          </button>
          {svOpen && (
            <div className="border-t border-term-border">
              {sv != null && sv.rows.length > 0 ? (
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-13">
                    <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-3 py-3">Sector</th>
                        <th className="px-3 py-3 text-right" title="Median trailing P/E at that fiscal-year end, over the sector's companies with a stored mark">Median P/E</th>
                        <th className="px-3 py-3 text-right" title="Median P/B at that fiscal-year end, over the sector's companies with a stored mark">Median P/B</th>
                        <th className="px-3 py-3 text-right" title="Companies behind the medians (any stored P/E or P/B mark)">n</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sv.rows.map((r) => (
                        <tr key={r.sector} className="border-t border-term-border/60">
                          <td className="px-3 py-3 text-term-fg">{r.sector}</td>
                          <td className="px-3 py-3 text-right tabular-nums text-term-muted">{fmtX(r.medianPe, 1)}</td>
                          <td className="px-3 py-3 text-right tabular-nums text-term-muted">{fmtX(r.medianPb, 1)}</td>
                          <td className="px-3 py-3 text-right tabular-nums text-term-muted">
                            <span className="mr-2">{r.companies}</span>
                            {r.companies > 0 && r.companies < SECTOR_VALUATION_THIN_SAMPLE && (
                              <span
                                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-11 font-semibold text-amber-700 dark:text-amber-300"
                                title="Fewer than 5 companies with stored marks behind this median — treat the sector number as indicative only"
                              >
                                thin sample
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col gap-1 px-3 py-3">
                  <p className="text-13 font-medium text-term-muted">—</p>
                  <p className="text-12 leading-relaxed text-term-faint">
                    {svFailed
                      ? "Sector medians are unavailable right now — the local computation could not be read."
                      : "Computed from stored fundamentals (FY-end P/E / P/B marks) — none are stored yet, so there is nothing to show."}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
          <table className="w-full min-w-332.5 text-13">
            <thead className="bg-term-surface">
              <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                {TABLE_COLS.map((c) => (
                  <th
                    key={String(c.key)}
                    className={cn(
                      "cursor-pointer select-none px-3 py-3 whitespace-nowrap hover:text-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                      c.key === "name" ? "" : "text-right",
                    )}
                    onClick={() => toggleSort(c.key)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleSort(c.key);
                      }
                    }}
                    tabIndex={0}
                    aria-sort={sortKey === c.key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title={c.hint ? `${c.hint} — click to sort.` : "Click to sort."}
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      {sortKey === c.key ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="h-3 w-3 text-teal-700 dark:text-teal-300" />
                        ) : (
                          <ArrowDown className="h-3 w-3 text-teal-700 dark:text-teal-300" />
                        )
                      ) : (
                        <ArrowUpDown className="h-3 w-3 text-term-faint" />
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => onSelect(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(r.id);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open ${r.name} detail`}
                  className={cn(
                    "cursor-pointer border-t border-term-border/60 hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                    watchTickers?.has(r.ticker) && "bg-amber-500/[0.06]",
                  )}
                >
                  {TABLE_COLS.map((c) => (
                    <td key={String(c.key)} className={cn("px-3 py-3 whitespace-nowrap", c.key === "name" ? "" : "text-right tabular-nums")}>
                      {c.render(r, { watched: watchTickers?.has(r.ticker), onToggleWatch })}
                    </td>
                  ))}
                </tr>
              ))}
              {visible.length === 0 && !loading && (
                <tr>
                  <td colSpan={TABLE_COLS.length} className="px-4 py-10">
                    <div className="flex flex-col items-center gap-2 text-center">
                      <LineChart className="h-7 w-7 text-term-faint" />
                      <p className="text-14 font-medium text-term-muted">No companies match these filters.</p>
                      <p className="max-w-md text-13 leading-relaxed text-term-faint">
                        Try loosening a number — or press Reset on the left. A company without a value for a filtered
                        number is left out, never guessed.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {sorted.length > visible.length && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-term-border bg-term-inset/30 px-3 py-2">
              <span className="text-13 text-term-faint">
                Showing {visible.length.toLocaleString("en-IN")} of {sorted.length.toLocaleString("en-IN")} companies
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRows((n) => n + PAGE_ROWS)}
                  className="rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-1 text-13 font-medium text-teal-700 transition-colors hover:bg-teal-500/20 dark:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Show {Math.min(PAGE_ROWS, sorted.length - visible.length).toLocaleString("en-IN")} more
                </button>
                <button
                  type="button"
                  onClick={() => setShowRows(sorted.length)}
                  className="rounded-md border border-term-border-strong px-3 py-1 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Show all ({sorted.length.toLocaleString("en-IN")})
                </button>
              </div>
            </div>
          )}
        </div>

        <CointegrationPairsPanel className="mt-4" />
      </div>
      </div>
        </TabsContent>

        <TabsContent value="ask" className="focus-visible:outline-none">
          <NlScreenerView onSelect={onOpenCompany} />
        </TabsContent>

        <TabsContent value="advanced" className="focus-visible:outline-none">
          <RuleBuilderView sectors={sectors} onSelect={onOpenCompany} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
