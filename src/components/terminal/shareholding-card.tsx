"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { cn } from "@/lib/utils";
import { AlertCircle, ArrowDownRight, ArrowRight, ArrowUpRight, RefreshCw } from "lucide-react";

interface ShareholdingRow {
  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;
  govtPct: number | null;
  publicPct: number | null;
  pledgePct: number | null;
  shareholdersCount: number | null;
  sourceUrl: string | null;
  capturedAt: string;
}

interface ShareholdingResponse {
  ticker: string;
  companyName?: string;
  history: ShareholdingRow[];
  latest: ShareholdingRow | null;
  deltas: Record<string, number | null> | null;
  quartersCompared: number | null;
  note?: string | null;
  fetch?: { ok: boolean; reason?: string | null; quartersOnPage?: number; written?: number; updated?: number } | null;
  error?: string;
}

function fmt(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(dp);
}

function fmtCount(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1_00_000) return `${(v / 1_00_000).toFixed(1)}L`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(Math.round(v));
}

function Trend({ delta }: { delta: number | null | undefined }) {
  if (delta == null || !Number.isFinite(delta)) {
    return <span className="text-term-faint" title="Not enough stored quarters to compare">—</span>;
  }
  const up = delta > 0.005;
  const down = delta < -0.005;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : ArrowRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-mono text-xs tabular-nums",
        up ? "text-emerald-600 dark:text-emerald-400" : down ? "text-rose-600 dark:text-rose-400" : "text-term-faint",
      )}
    >
      <Icon className="h-3 w-3" />
      {delta > 0 ? "+" : ""}
      {delta.toFixed(2)}
    </span>
  );
}

function pledgeBadge(pledge: number | null | undefined) {
  if (pledge == null || !Number.isFinite(pledge)) {
    return (
      <Badge className="border-term-border bg-term-inset text-term-faint" title="screener.in's current pages do not publish promoter pledge — never guessed">
        PLEDGE: no pledge data
      </Badge>
    );
  }
  if (pledge <= 0.005) {
    return (
      <Badge className="border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" title="Promoter holding fully unpledged">
        PLEDGE: 0%
      </Badge>
    );
  }
  if (pledge < 10) {
    return (
      <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300" title="Promoter pledge below the 10% watch line">
        PLEDGE: {pledge.toFixed(2)}%
      </Badge>
    );
  }
  return (
    <Badge className="border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" title="Promoter pledge ≥ 10% — a governance red flag the scoring engines track">
      PLEDGE: {pledge.toFixed(2)}%
    </Badge>
  );
}

export function ShareholdingCard({ ticker, className }: { ticker: string; className?: string }) {
  const [data, setData] = React.useState<ShareholdingResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [refreshNote, setRefreshNote] = React.useState<string | null>(null);

  const loadAcRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    loadAcRef.current?.abort();
    const ac = new AbortController();
    loadAcRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/shareholding?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal });
      const json = (await res.json()) as ShareholdingResponse;
      if (ac.signal.aborted) return;
      if (!res.ok) {
        setError(json.error ?? "The shareholding pattern could not be read.");
        return;
      }
      setData(json);
    } catch (e) {
      if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
      setError("The shareholding pattern could not be read — the local read failed. Try again in a moment.");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [ticker]);

  React.useEffect(() => {
    void load();
    return () => loadAcRef.current?.abort();
  }, [load]);

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    setRefreshNote(null);
    try {
      const res = await fetch("/api/shareholding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      const json = (await res.json()) as ShareholdingResponse;
      if (!res.ok) {
        setRefreshNote(json.error ?? "The refresh failed.");
        return;
      }
      setData(json);
      const f = json.fetch;
      setRefreshNote(
        f?.ok
          ? `Refreshed from screener.in — ${f.quartersOnPage ?? 0} quarters on the page, ${f.written ?? 0} new, ${f.updated ?? 0} updated.`
          : (f?.reason ?? "The page served no shareholding table this pass — nothing changed."),
      );
    } catch {
      setRefreshNote("The refresh failed — screener.in could not be reached. Try again in a moment.");
    } finally {
      setRefreshing(false);
    }
  }, [ticker]);

  const latest = data?.latest ?? null;
  const last8 = data ? data.history.slice(-8) : [];

  return (
    <SectionCard
      title="Shareholding Pattern"
      subtitle={`Quarterly promoter / FII / DII mix — ${data?.companyName ?? ticker}`}
      className={className}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {latest && pledgeBadge(latest.pledgePct)}
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          className="ml-auto flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-bg px-3 text-xs font-semibold text-term-muted hover:border-teal-500/50 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          {refreshing ? "Refreshing…" : "REFRESH"}
        </button>
      </div>

      {loading && <SkeletonRows rows={4} ariaLabel="Loading the shareholding pattern" />}

      {!loading && error && (
        <div className="flex flex-wrap items-start gap-2">
          <p className="flex items-start gap-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
            <AlertCircle className="mt-1 h-4 w-4 shrink-0" />
            {error}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-bg px-3 text-xs font-semibold text-term-muted hover:border-teal-500/50 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </div>
      )}

      {!loading && !error && !latest && (
        <div className="rounded-md border border-dashed border-term-border-strong bg-term-inset px-4 py-5 text-center">
          <p className="text-13 text-term-muted">
            No shareholding quarters stored for {ticker} yet.
          </p>
          <p className="mt-1 text-12 text-term-faint">
            Click REFRESH to fetch this company&apos;s screener.in shareholding pattern (one page fetch, manual only) — or run
            FETCH ALL DATA, which now stores the pattern for every company it imports.
          </p>
          {refreshNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{refreshNote}</p>}
        </div>
      )}

      {!loading && !error && latest && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {(
              [
                ["Promoters", "promoterPct"],
                ["FIIs", "fiiPct"],
                ["DIIs", "diiPct"],
                ["Government", "govtPct"],
                ["Public", "publicPct"],
              ] as const
            ).map(([label, key]) => (
              <div key={key} className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                <div className="text-13 font-medium uppercase tracking-wider text-term-faint">{label}</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-term-fg">
                  {fmt(latest[key])}%
                </div>
                <div className="mt-1">
                  <Trend delta={data?.deltas?.[key] ?? null} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-13 text-term-faint">
            {data?.quartersCompared
              ? `Trend = latest quarter vs ${data.quartersCompared} quarter${data.quartersCompared === 1 ? "" : "s"} earlier.`
              : "Trend needs at least two stored quarters."}
          </p>

          <div className="mt-3 max-h-96 overflow-auto scrollbar">
            <table className="w-full min-w-140 text-xs">
              <thead className="sticky top-0 bg-term-surface text-left text-13 uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="px-2 py-3 font-medium">Quarter</th>
                  <th className="px-2 py-3 text-right font-medium">Promoter</th>
                  <th className="px-2 py-3 text-right font-medium">FII</th>
                  <th className="px-2 py-3 text-right font-medium">DII</th>
                  <th className="px-2 py-3 text-right font-medium">Govt</th>
                  <th className="px-2 py-3 text-right font-medium">Public</th>
                  <th className="px-2 py-3 text-right font-medium">Shareholders</th>
                </tr>
              </thead>
              <tbody>
                {last8.map((r) => (
                  <tr key={r.quarterLabel} className="border-t border-term-border/60">
                    <td className="px-2 py-3 font-medium text-term-muted">{r.quarterLabel}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmt(r.promoterPct)}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmt(r.fiiPct)}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmt(r.diiPct)}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmt(r.govtPct)}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmt(r.publicPct)}</td>
                    <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{fmtCount(r.shareholdersCount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            Source: screener.in shareholding pattern (percentages of shares outstanding; shareholders count absolute).
            {latest.sourceUrl && (
              <>
                {" "}
                <a href={latest.sourceUrl} target="_blank" rel="noreferrer" className="rounded-sm underline decoration-dotted hover:text-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  source page
                </a>
              </>
            )}
            . Pledge is not published by the current screener.in pages — shown only when a real value is stored, never guessed.
          </p>
          {refreshNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{refreshNote}</p>}
        </>
      )}
    </SectionCard>
  );
}
