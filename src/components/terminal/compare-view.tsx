"use client";

import * as React from "react";
import type { ComparisonResult } from "@/lib/engine/types";
import { Badge, MetricCell } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtX, fmtCr, scoreTone } from "@/lib/format";
import { X, Plus, Loader2, GitCompare, Search, Zap, Scale } from "lucide-react";
import { ViewHeader } from "./view-header";

interface CompanyLite {
  id: string;
  ticker: string;
  name: string;
  sector: string;
}

const EXAMPLES: string[][] = [
  ["ASIANPAINT", "PIDILITIND", "PAGEIND"],
  ["HDFCBANK", "BAJFINANCE", "YESBANK"],
  ["INFY", "TCS", "HINDUNILVR"],
];

export function CompareView({
  companies,
  onSelect,
  refreshKey,
}: {
  companies: CompanyLite[];
  onSelect: (id: string) => void;
  refreshKey?: number;
}) {
  const [selected, setSelected] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState("");
  const [result, setResult] = React.useState<ComparisonResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reqId = React.useRef(0);

  const run = React.useCallback(async (ids: string[]) => {
    if (ids.length < 2) {
      setResult(null);
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      if (id !== reqId.current) return;
      setResult(data as ComparisonResult);
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e instanceof Error ? e.message : "Comparison failed");
      setResult(null);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  const toggle = (id: string) => {

    const next = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : selected.length >= 5
        ? selected
        : [...selected, id];
    if (next === selected) return;
    setSelected(next);
    void run(next);
  };

  const lastRefreshKey = React.useRef<number>(refreshKey ?? 0);
  React.useEffect(() => {
    if ((refreshKey ?? 0) === lastRefreshKey.current) return;
    lastRefreshKey.current = refreshKey ?? 0;
    if (selected.length >= 2) void run(selected);
  }, [refreshKey, selected, run]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return companies.slice(0, 12);
    return companies.filter((c) => c.name.toLowerCase().includes(q) || c.ticker.toLowerCase().includes(q)).slice(0, 12);
  }, [companies, query]);

  const selectedMeta = selected.map((id) => companies.find((c) => c.id === id)).filter(Boolean) as CompanyLite[];

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<GitCompare className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Line up 2–4 companies side by side — the best number in every row is highlighted."
        title="Compare"
        subtitle="Up to 5 companies · same metrics, same engine, same conventions — then an explicit WHY for the verdict."
        help="Pick companies from the list (or tap a quick set) and they line up side by side — same metrics, same engine. In every row the best company is highlighted in teal, and the closing verdict explains the reasoning in plain words. The comparison always uses the same data and the same conventions — so it stays a true apple-to-apple view."
        actions={<span className="text-13 text-term-faint">{selected.length}/5 selected</span>}
      />

      <div className="rounded-lg border border-term-border bg-term-surface p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          {selectedMeta.map((c) => (
            <span key={c.id} className="inline-flex max-w-65 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-13 font-medium text-teal-700 dark:text-teal-300" title={c.name}>
              <span className="truncate">{c.name}</span>
              <button type="button" onClick={() => { const next = selected.filter((x) => x !== c.id); setSelected(next); void run(next); }} aria-label={`Remove ${c.name}`} className="rounded-full transition-colors hover:text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-300">
                <X className="h-4 w-4" />
              </button>
            </span>
          ))}
          {selected.length < 5 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-term-border-strong px-2 py-1 text-13 text-term-faint">
              <Plus className="h-4 w-4" /> pick below
            </span>
          )}
        </div>
        <div className="relative mt-3">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companies to add…"
            aria-label="Search companies to compare"
            className="h-9 w-full rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {filtered.map((c) => {
            const isSel = selected.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c.id)}
                disabled={!isSel && selected.length >= 5}
                title={c.name}
                className={cn(
                  "max-w-55 truncate rounded-md border px-2 py-1 text-13 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  isSel ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-muted hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-200"
                )}
              >
                {c.name}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-term-border pt-3">
          <span className="text-13 font-medium text-term-faint">Try a quick set:</span>
          {EXAMPLES.map((set, i) => {
            const names = set.map((t) => companies.find((c) => c.ticker === t)?.name ?? t);
            const label = names.length > 2 ? `${names.slice(0, 2).join(" · ")} · +${names.length - 2} more` : names.join(" · ");
            return (
              <button
                key={i}
                type="button"
                onClick={() => {
                  const ids = set.map((t) => companies.find((c) => c.ticker === t)?.id).filter(Boolean) as string[];
                  setSelected(ids);
                  void run(ids);
                }}
                className="inline-flex max-w-75 items-center gap-1 rounded-md border border-dashed border-term-border-strong bg-term-inset/50 px-2 py-1 text-13 text-term-subtle transition-colors hover:border-teal-500/50 hover:bg-teal-500/10 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                title={`Compare ${names.join(" · ")}`}
              >
                <Zap className="h-3 w-3 shrink-0 text-teal-600/70 dark:text-teal-400/70" aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-term-border bg-term-surface py-10 text-13 text-term-faint">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-300" /> Comparing {selected.length} companies…
        </div>
      )}

      {result && !loading && (
        <>
          <div className="rounded-lg border border-term-border bg-term-surface p-4">
            <div className="flex items-start gap-3">
              <GitCompare className="mt-1 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-300" />
              <p className="text-14 font-medium leading-relaxed text-term-fg">{result.headline}</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
            <table className="w-full min-w-175 text-13">
              <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="px-3 py-3 font-medium">Metric</th>
                  {result.companies.map((c) => (
                    <th key={c.id} className="px-3 py-3 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        className="rounded-sm text-term-fg transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                        title={`Open ${c.name} dossier`}
                      >
                        {c.name}
                      </button>
                      <div className="text-12 font-normal text-term-faint">{c.sector}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => {
                  const numeric = row.values.map((v) => (typeof v === "number" ? v : null));
                  const nums = numeric.filter((v) => v !== null) as number[];
                  const hasNums = nums.length > 0;

                  const bestVal =
                    !hasNums
                      ? null
                      : row.better === "high"
                        ? Math.max(...nums)
                        : row.better === "low"
                          ? Math.min(...nums)
                          : null;
                  return (
                    <tr key={row.key} className="border-t border-term-border/60 hover:bg-term-inset/30">
                      <td className="px-3 py-3 text-term-muted">
                        {row.metric}
                        {row.better && <span className="ml-2 text-12 text-term-faint">{row.better === "high" ? "↑ better" : "↓ better"}</span>}
                      </td>
                      {row.values.map((v, i) => {
                        const isBest = bestVal !== null && v === bestVal && nums.length > 1;

                        const isScore = (row.key === "ii" || row.key === "compounder") && typeof v === "number";
                        return (
                          <td key={i} className={cn("px-3 py-3 text-right font-mono tabular-nums", isBest ? "font-semibold text-emerald-700 dark:text-emerald-300" : isScore ? scoreTone(typeof v === "number" ? v : null) : "text-term-fg")}>
                            {typeof v === "number" ? formatMetric(row.key, v) : v === null ? <MetricCell v={null}>—</MetricCell> : String(v)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-teal-500/25 bg-term-surface p-4">
            <p className="text-14 font-semibold text-teal-700 dark:text-teal-300">Which is stronger — and why</p>
            <div className="mt-2 space-y-3">
              {result.narrative.map((n, i) => (
                <p key={i} className="text-13 leading-relaxed text-term-muted">
                  {n}
                </p>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {result.notes.map((n, i) => (
                <Badge key={i} className="text-12">{n}</Badge>
              ))}
            </div>
          </div>

          <ComparePortfolioMathSections result={result} />
        </>
      )}

      {!result && !loading && selected.length < 2 && (
        <div className="rounded-lg border border-dashed border-term-border bg-term-surface/40 py-10 text-center">
          <GitCompare className="mx-auto h-8 w-8 text-term-faint" aria-hidden />
          <p className="mt-3 text-14 font-medium text-term-subtle">Pick two companies to compare — the comparison starts automatically.</p>
          <p className="mx-auto mt-2 max-w-md text-13 leading-relaxed text-term-faint">
            Choose names from the list above, or tap a quick set. Quality, growth, price and red flags line up side by
            side, and the best number in each row glows.
          </p>
        </div>
      )}
    </div>
  );
}

function ComparePortfolioMathSections({ result }: { result: ComparisonResult }) {
  const rb = result.rebalancingBonus ?? null;
  if (rb == null) return null;
  return (
    <section className="rounded-lg border border-term-border bg-term-surface p-4" aria-labelledby="cmp-rb">
        <h3 className="flex flex-wrap items-center gap-2 text-14 font-semibold text-term-fg">
          <Scale className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
          <span id="cmp-rb">Rebalancing bonus — diversification return on the same book</span>
          <span className="rounded-md border border-term-border-strong bg-term-inset/60 px-2 py-1 font-mono text-12 font-medium text-term-faint">
            +{rb.result.bonusBps.toFixed(0)} bps/yr
          </span>
        </h3>
        <p className="mt-2 text-13 leading-relaxed text-term-faint">
          The log-space diversification return a fixed-weight book harvests: ½·(Σᵢwᵢσᵢ² − wᵀΣw) over the same cap
          weights, vols and correlation window as the comparison above. The Herfindahl effective asset count is{" "}
          {rb.result.herfindahlEffectiveN.toFixed(2)} — the book behaves like {rb.result.herfindahlEffectiveN.toFixed(1)}{" "}
          independent bets.
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          {rb.result.perAssetContribution.map((c) => (
            <span key={c.name} className="font-mono text-12 text-term-muted">
              {c.name}: <span className="font-semibold text-term-fg">{c.bonusPct.toFixed(2)}%/yr</span>
            </span>
          ))}
        </div>
          <p className="mt-2 border-t border-term-border/60 pt-2 text-12 leading-relaxed text-term-faint">{rb.result.note}</p>
    </section>
  );
}

function formatMetric(key: string, v: number): string {
  if (key.includes("cagr") || key === "roce" || key === "roic" || key === "ebitda-margin" || key === "fcf-yield" || key === "promoter" || key === "pledge" || key === "mos" || key === "pe-vs-history")
    return fmtPct(v, 1);
  if (key === "de" || key === "nd-ebitda" || key === "pe" || key === "cfo-pat") return fmtX(v, 2);
  if (key === "fcf") return fmtCr(v, { compact: true });
  if (key === "ii" || key === "compounder") return String(Math.round(v));
  if (key === "flags") return String(Math.round(v));
  return String(Math.round(v * 10) / 10);
}
