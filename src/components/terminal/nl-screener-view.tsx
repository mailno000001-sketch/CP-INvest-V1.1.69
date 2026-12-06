"use client";

import * as React from "react";
import type { ScreenFilters, ScreenerRow } from "@/lib/engine/types";
import { Badge, MetricCell } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtX, saurabhMukherjeaTone, scoreTone } from "@/lib/format";
import { Sparkles, Loader2, Send, ChevronRight, ArrowUp, ArrowDown } from "lucide-react";
import { ViewHeader } from "./view-header";

interface NlResponse {
  filters: ScreenFilters;
  interpretation: string;
  interpretedBy: "llm" | "fallback";
  appliedFilterSummary: string[];
  rows: ScreenerRow[];
  matched: number;
  totalUniverse: number;
  error?: string;
}

const EXAMPLES = [
  "Find Indian companies with 10 years of revenue growth above 10%, ROCE above 15%, low debt and reasonable valuation.",
  "Find quality companies that are currently cheap.",
  "Find Saurabh Mukherjea candidates.",
  "Find high ROCE businesses with strong free cash flow.",
  "Find great businesses whose valuation has fallen.",
];

function FilterChips({ filters, summary }: { filters: ScreenFilters; summary: string[] }) {
  const chips: { label: string; cls: string }[] = [];
  const numeric: [keyof ScreenFilters, string][] = [
    ["revenueCagr10y", "Revenue growth (10y)"], ["revenueCagr5y", "Revenue growth (5y)"], ["revenueCagr3y", "Revenue growth (3y)"],
    ["epsCagr10y", "EPS growth (10y)"], ["epsCagr5y", "EPS growth (5y)"], ["epsCagr3y", "EPS growth (3y)"],
    ["patCagr10y", "Profit growth (10y)"], ["patCagr5y", "Profit growth (5y)"],
    ["fcfCagr5y", "Free cash flow growth (5y)"], ["fcfCagr3y", "Free cash flow growth (3y)"],
    ["roe", "ROE"], ["roce", "ROCE"], ["roic", "ROIC"], ["ebitdaMargin", "EBITDA margin"], ["ebitMargin", "EBIT margin"],
    ["cfoToPat", "Cash conversion (CFO/PAT)"], ["debtToEquity", "Debt / equity"], ["netDebtToEbitda", "Net debt / EBITDA"],
    ["interestCoverage", "Interest coverage"], ["promoterHolding", "Promoter holding"], ["promoterPledge", "Pledge"],
    ["pe", "P/E"], ["evEbitda", "EV/EBITDA"], ["pFcf", "P/FCF"], ["fcfYield", "Free cash flow yield"],
    ["marketCapCr", "Size (₹ cr)"], ["iiScore", "Defensive Strength score"], ["bqScore", "Business Quality score"],
    ["compounderScore", "Compounder score"], ["marginOfSafetyPct", "Margin of safety"], ["peVs5yPct", "P/E vs own 5-year median"],
  ];
  for (const [k, label] of numeric) {
    const f = filters[k] as { min?: number; max?: number } | undefined;
    if (!f) continue;
    const txt = f.min !== undefined && f.max !== undefined ? `${f.min}–${f.max}` : f.min !== undefined ? `≥ ${f.min}` : `≤ ${f.max}`;
    chips.push({ label: `${label} ${txt}`, cls: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" });
  }
  if (filters.coffeeCanPassOnly) chips.push({ label: "Saurabh Mukherjea: Pass or Near pass only", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" });
  for (const c of filters.classification ?? []) chips.push({ label: `Classification: ${c}`, cls: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" });
  for (const s of filters.sectors ?? []) chips.push({ label: `Sector: ${s}`, cls: "border-term-border-strong bg-term-inset text-term-muted" });
  if (filters.companyType) chips.push({ label: `Type: ${filters.companyType}`, cls: "border-term-border-strong bg-term-inset text-term-muted" });
  if (filters.maxRedFlagHigh !== undefined) chips.push({ label: `Serious red flags at most ${filters.maxRedFlagHigh}`, cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" });
  if (filters.search) chips.push({ label: `Search: "${filters.search}"`, cls: "border-term-border-strong bg-term-inset text-term-muted" });

  if (chips.length === 0 && summary.length === 0) {
    return <p className="text-13 text-term-faint">No filters were interpreted — the full company list is shown.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((c, i) => (
        <Badge key={i} className={cn("text-13", c.cls)}>
          {c.label}
        </Badge>
      ))}
    </div>
  );
}

type NlSortKey =
  | "name" | "revenueCagr10y" | "roce" | "debtToEquity" | "pe"
  | "marginOfSafetyPct" | "iiScore" | "bqScore" | "compounderScore";
type NlSortDir = "asc" | "desc";

function sortNlRows(rows: ScreenerRow[], key: NlSortKey, dir: NlSortDir): ScreenerRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const num = (a: number | null | undefined, b: number | null | undefined): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "name") d = a.name.localeCompare(b.name, "en") * sign;
    else if (key === "revenueCagr10y") d = num(a.revenueCagr10y, b.revenueCagr10y);
    else if (key === "roce") d = num(a.roce, b.roce);
    else if (key === "debtToEquity") d = num(a.debtToEquity, b.debtToEquity);
    else if (key === "pe") d = num(a.pe, b.pe);
    else if (key === "marginOfSafetyPct") d = num(a.marginOfSafetyPct, b.marginOfSafetyPct);
    else if (key === "iiScore") d = num(a.iiScore, b.iiScore);
    else if (key === "bqScore") d = num(a.bqScore, b.bqScore);
    else d = num(a.compounderScore, b.compounderScore);
    if (d !== 0) return d;
    return a.ticker.localeCompare(b.ticker, "en");
  });
}

export function NlScreenerView({ onSelect }: { onSelect: (id: string) => void }) {
  const [query, setQuery] = React.useState("");
  const [result, setResult] = React.useState<NlResponse | null>(null);
  const [nlSortKey, setNlSortKey] = React.useState<NlSortKey>("iiScore");
  const [nlSortDir, setNlSortDir] = React.useState<NlSortDir>("desc");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reqId = React.useRef(0);

  const run = async (q: string) => {
    if (!q.trim()) return;
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/nl-screener", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      if (id !== reqId.current) return;
      setResult(data as NlResponse);
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e instanceof Error ? e.message : "Interpretation failed");
      setResult(null);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Sparkles className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Write what you want in plain English — you will see the exact filters before anything runs."
        title="Ask in English"
        subtitle="Your request is translated into measurable filters and shown to you BEFORE anything is screened — interpret, verify, then trust."
        help="Write in plain English (e.g. “companies with 10 years of revenue growth above 10%, ROCE above 15% and low debt”) — the engine translates it into measurable filters and shows them to you before the screen runs. If a translation looks wrong, change the words and ask again. This path also opens from the top-bar search."
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(query);
        }}
        className="rounded-lg border border-term-border bg-term-surface p-3 sm:p-4"
      >
        <label htmlFor="nl-query" className="sr-only">
          Describe the companies you are looking for
        </label>
        <textarea
          id="nl-query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          rows={3}
          placeholder={'e.g. "Companies with 10 years of revenue growth above 10%, ROCE above 15% and low debt."'}
          className="w-full rounded-md border border-input bg-term-bg p-3 text-13 leading-relaxed text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          maxLength={600}
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-12 tabular-nums text-term-faint">{query.length}/600</span>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            title="Your sentence is translated into filters first — you see them before the list runs"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-4 text-13 font-semibold text-teal-700 dark:text-teal-300 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {loading ? "Reading your request…" : "Find companies"}
          </button>
        </div>
      </form>

      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((ex, i) => (
          <button
            key={i}
            type="button"
            onClick={() => {
              setQuery(ex);
              void run(ex);
            }}
            disabled={loading}
            className="max-w-110 rounded-md border border-term-border-strong px-2 py-1 text-left text-13 leading-snug text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            title={ex}
          >
            {ex}
          </button>
        ))}
      </div>

      {error && (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      {!result && !loading && !error && (
        <div className="grid gap-3 rounded-lg border border-dashed border-term-border bg-term-surface/40 p-4 md:grid-cols-3">
          {[
            { n: 1, t: "Write it in English", d: "One plain sentence — the numbers you want, in words you actually use. The example chips below are ready to run in one click." },
            { n: 2, t: "See the exact filters", d: "The engine shows the filters it translated your sentence into — before anything runs. Wrong translation? Change the words and ask again." },
            { n: 3, t: "Get the matching list", d: "Every matching company with its real numbers. A company missing a number you asked for is left out — never guessed through." },
          ].map((s) => (
            <div key={s.n} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-teal-500/40 bg-teal-500/10 text-13 font-semibold text-teal-700 dark:text-teal-300">
                {s.n}
              </span>
              <div className="min-w-0">
                <p className="text-14 font-semibold text-term-fg">{s.t}</p>
                <p className="mt-1 text-13 leading-relaxed text-term-subtle">{s.d}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {result && (
        <>
          <div className="rounded-lg border border-teal-500/30 bg-term-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-14 font-semibold text-teal-700 dark:text-teal-300">Interpreted filters (applied exactly as shown)</p>
              <Badge className={result.interpretedBy === "llm" ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"} title={result.interpretedBy === "llm" ? "The sentence was translated by the AI service" : "The AI service was unavailable, so a simple word-match translation was used"}>
                {result.interpretedBy === "llm" ? "Translated by AI" : "Simple translation (AI unavailable)"}
              </Badge>
            </div>
            <p className="mt-2 text-13 leading-relaxed text-term-muted">{result.interpretation}</p>
            <div className="mt-3">
              <FilterChips filters={result.filters} summary={result.appliedFilterSummary} />
            </div>
            <p className="mt-2 flex items-start gap-2 text-13 leading-relaxed text-term-faint">
              <ChevronRight className="mt-1 h-3 w-3 shrink-0" />
              Check each filter before trusting the list — everyday words can hide assumptions (“low debt” became
              “debt/equity at most 0.5×”). A company without a value for a filtered number is left out, never guessed.
            </p>
          </div>

          <div className="mb-1 text-13 text-term-subtle">
            <span className="font-mono font-semibold text-term-fg">{result.matched}</span> of {result.totalUniverse} companies match
          </div>
          <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
            <table className="w-full min-w-220 text-13">
              <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  {(() => {

                    const toggle = (key: NlSortKey) => {
                      if (nlSortKey === key) setNlSortDir((d) => (d === "asc" ? "desc" : "asc"));
                      else {
                        setNlSortKey(key);
                        setNlSortDir(key === "name" ? "asc" : "desc");
                      }
                    };
                    const h = (label: string, key: NlSortKey, cls = "", hint = "") => (
                      <th
                        key={key}
                        className={`cursor-pointer select-none px-3 py-3 font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 ${cls}`}
                        onClick={() => toggle(key)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggle(key);
                          }
                        }}
                        tabIndex={0}
                        aria-sort={nlSortKey === key ? (nlSortDir === "asc" ? "ascending" : "descending") : undefined}
                        title={hint || `Sort by ${label}`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {label}
                          {nlSortKey === key && (nlSortDir === "asc" ? <ArrowUp className="h-3 w-3 text-teal-500" /> : <ArrowDown className="h-3 w-3 text-teal-500" />)}
                        </span>
                      </th>
                    );
                    return (
                      <>
                        {h("Company", "name", "", "Click any row for the full company page")}
                        {h("Revenue growth (10y)", "revenueCagr10y", "text-right", "Compound annual growth rate of sales over 10 years")}
                        {h("ROCE", "roce", "text-right", "Return on capital employed — profit earned on all the money in the business")}
                        {h("Debt / equity", "debtToEquity", "text-right", "Borrowings ÷ shareholders' funds — lower is safer")}
                        {h("P/E", "pe", "text-right", "Price to earnings — what you pay for ₹1 of yearly profit")}
                        {h("Margin of safety", "marginOfSafetyPct", "text-right", "How far below the engine's fair-value estimate the price is")}
                        {h("Defensive Strength", "iiScore", "text-right", "Defensive Strength score, 0–100")}
                        {h("Business Quality", "bqScore", "text-right", "Business Quality score, 0–100")}
                        {h("Compounder", "compounderScore", "text-right", "Long-Term Compounder score, 0–100")}
                        <th className="px-3 py-3 text-right font-medium" title="The Saurabh Mukherjea test — steady growth and high returns for many years in a row">Saurabh Mukherjea</th>
                      </>
                    );
                  })()}
                </tr>
              </thead>
              <tbody>
                {sortNlRows(result.rows, nlSortKey, nlSortDir).map((r) => (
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
                    className="cursor-pointer border-t border-term-border/60 hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                  >
                    <td className="px-3 py-3">
                      <div className="font-semibold text-term-fg">{r.name}</div>
                      <div className="text-12 text-term-faint"><span className="font-mono">{r.ticker}</span> · {r.industry}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums"><MetricCell v={r.revenueCagr10y}>{fmtPct(r.revenueCagr10y)}</MetricCell></td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums"><MetricCell v={r.roce}>{fmtPct(r.roce)}</MetricCell></td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums"><MetricCell v={r.debtToEquity}>{fmtX(r.debtToEquity, 2)}</MetricCell></td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums"><MetricCell v={r.pe}>{fmtX(r.pe, 0)}</MetricCell></td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      <MetricCell v={r.marginOfSafetyPct}>
                        <span className={(r.marginOfSafetyPct ?? 0) >= 15 ? "text-emerald-700 dark:text-emerald-300" : (r.marginOfSafetyPct ?? 0) >= -10 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"}>
                          {fmtPct(r.marginOfSafetyPct, 0, true)}
                        </span>
                      </MetricCell>
                    </td>
                    <td className={cn("px-3 py-3 text-right font-mono font-semibold", scoreTone(r.iiScore))}>{r.iiScore ?? "—"}</td>
                    <td className={cn("px-3 py-3 text-right font-mono font-semibold", scoreTone(r.bqScore))}>{r.bqScore ?? "—"}</td>
                    <td className={cn("px-3 py-3 text-right font-mono font-semibold", scoreTone(r.compounderScore))}>{r.compounderScore ?? "—"}</td>
                    <td className="px-3 py-3 text-right">
                      <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold tabular-nums whitespace-nowrap", saurabhMukherjeaTone(r.coffeeCan))} title={`${r.coffeeCanYearsPassed ?? "—"}/${r.coffeeCanYearsTested ?? "—"} years passed`}>
                        {r.coffeeCan === "SAURABH MUKHERJEA PASS" ? "Pass" : r.coffeeCan === "NEAR PASS" ? "Near" : r.coffeeCan === "FAIL" ? "Fail" : "N/A"}
                      </span>
                    </td>
                  </tr>
                ))}
                {result.rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-13 text-term-faint">
                      No companies match. Try asking with looser numbers — or treat the empty result as your answer.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
