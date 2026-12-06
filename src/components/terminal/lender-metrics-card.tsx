"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { safeExternalHref } from "@/lib/safe-url";
import { cn } from "@/lib/utils";
import { ArrowUpRight, Database, Landmark, RefreshCw } from "lucide-react";

interface SnapshotRow {
  quarterLabel: string;
  nimPct: number | null;
  casaPct: number | null;
  crarPct: number | null;
  provisionCoveragePct: number | null;
  costOfFundsPct: number | null;
  creditCostPct: number | null;
  loanBookCr: number | null;
  aumCr: number | null;
  depositCr: number | null;
  embeddedValueCr: number | null;
  vnbMarginPct: number | null;
  combinedRatioPct: number | null;
  solvencyRatioPct: number | null;
  sourceUrl: string | null;
  capturedAt: string;
}

interface LenderRead {
  ticker: string;
  latest: SnapshotRow | null;
  history: SnapshotRow[];
  note?: string;
  error?: string;
}

interface SweepResponse {
  started?: boolean;
  processed?: number;
  written?: number;
  rejected?: number;
  remaining?: number;
  note?: string;
  error?: string;
}

const METRIC_ROWS: Array<{ label: string; key: keyof SnapshotRow; fmt: (v: number) => string }> = [
  { label: "Net interest margin (NIM)", key: "nimPct", fmt: (v) => `${v.toFixed(2)}%` },
  { label: "CASA ratio", key: "casaPct", fmt: (v) => `${v.toFixed(1)}%` },
  { label: "Capital adequacy (CRAR)", key: "crarPct", fmt: (v) => `${v.toFixed(1)}%` },
  { label: "Provision coverage", key: "provisionCoveragePct", fmt: (v) => `${v.toFixed(0)}%` },
  { label: "Cost of funds", key: "costOfFundsPct", fmt: (v) => `${v.toFixed(2)}%` },
  { label: "Credit cost", key: "creditCostPct", fmt: (v) => `${v.toFixed(2)}%` },
  { label: "Loan book", key: "loanBookCr", fmt: (v) => `₹${Math.round(v).toLocaleString("en-IN")} cr` },
  { label: "AUM", key: "aumCr", fmt: (v) => `₹${Math.round(v).toLocaleString("en-IN")} cr` },
  { label: "Deposits", key: "depositCr", fmt: (v) => `₹${Math.round(v).toLocaleString("en-IN")} cr` },
  { label: "Embedded value (life)", key: "embeddedValueCr", fmt: (v) => `₹${Math.round(v).toLocaleString("en-IN")} cr` },
  { label: "VNB margin (life)", key: "vnbMarginPct", fmt: (v) => `${v.toFixed(1)}%` },
  { label: "Combined ratio (general)", key: "combinedRatioPct", fmt: (v) => `${v.toFixed(1)}%` },
  { label: "Solvency ratio", key: "solvencyRatioPct", fmt: (v) => `${v.toFixed(0)}%` },
];

const fmtCaptured = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "unknown date" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

export function LenderMetricsCard({ ticker, companyName }: { ticker: string; companyName?: string }) {
  const [data, setData] = React.useState<LenderRead | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [fetching, setFetching] = React.useState(false);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/lender-metrics?ticker=${encodeURIComponent(ticker)}`);
      const json = (await res.json()) as LenderRead;
      if (!res.ok) {
        setError(json.error ?? "The stored lender metrics could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The stored lender metrics could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [ticker]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const fetchOne = React.useCallback(async () => {
    setFetching(true);
    setError(null);
    try {
      const res = await fetch("/api/lender-metrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      const json = (await res.json()) as { result?: { note?: string }; read?: LenderRead; error?: string };
      if (!res.ok) {
        setError(json.error ?? "The fetch failed — no data was written.");
        return;
      }
      if (json.read) setData(json.read);
      if (json.result?.note) setSweepNote(json.result.note);
    } catch {
      setError("The fetch failed — the network/AI request did not complete. No data was written.");
    } finally {
      setFetching(false);
    }
  }, [ticker]);

  const sweepAll = React.useCallback(async () => {
    setSweeping(true);
    setError(null);
    setSweepNote(null);
    try {
      const res = await fetch("/api/lender-metrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sweep: true }),
      });
      const json = (await res.json()) as SweepResponse;
      if (!res.ok) {
        setError(json.error ?? "The sweep failed — see the server log.");
        return;
      }
      setSweepNote(
        (json.note ?? "The wave completed.") +
          (json.remaining != null ? ` (Remaining lenders/insurers: ${json.remaining})` : ""),
      );
      await load();
    } catch {
      setError("The sweep failed — the request did not complete (a full wave can take a while; try again).");
    } finally {
      setSweeping(false);
    }
  }, [load]);

  const latest = data?.latest ?? null;

  return (
    <SectionCard
      title="Lender Metrics — Quarterly Results"
      subtitle={
        companyName
          ? `${companyName} (${ticker}) — banks, NBFCs and insurers on their own metrics`
          : `${ticker} — banks, NBFCs and insurers on their own metrics`
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void fetchOne()}
          disabled={fetching || sweeping}
          className={cn(
            "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition-colors",
            "border-term-border-strong bg-term-surface text-term-fg hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          <RefreshCw className={cn("h-4 w-4", fetching && "animate-spin")} aria-hidden />
          {fetching ? "FETCHING…" : "FETCH METRICS"}
        </button>
        <button
          type="button"
          onClick={() => void sweepAll()}
          disabled={fetching || sweeping}
          className={cn(
            "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition-colors",
            "border-term-border-strong bg-term-surface text-term-fg hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          <Landmark className={cn("h-4 w-4", sweeping && "animate-pulse")} aria-hidden />
          {sweeping ? "SWEEPING A WAVE (THIS TAKES A WHILE)…" : "SWEEP ALL LENDERS"}
        </button>
        <span className="text-13 leading-tight text-term-faint">
          Manual triggers only — nothing on this card ever fetches by itself.
        </span>
      </div>

      {sweepNote && (
        <p className="mt-2 rounded-md border border-term-border bg-term-inset px-3 py-2 text-12 leading-relaxed text-term-muted">
          {sweepNote}
        </p>
      )}
      {error && (
        <p className="mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-12 leading-relaxed text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}

      {loading ? (
        <div className="mt-3">
          <SkeletonRows rows={5} ariaLabel="Loading lender metrics" />
        </div>
      ) : latest ? (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300">
              {latest.quarterLabel}
            </Badge>
            <span className="inline-flex items-center gap-1 text-13 text-term-faint">
              <Database className="h-3 w-3" aria-hidden /> captured {fmtCaptured(latest.capturedAt)}
            </span>
            {latest.sourceUrl && (
              <a
                href={safeExternalHref(latest.sourceUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-sm text-13 text-term-muted underline decoration-dotted underline-offset-2 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ArrowUpRight className="h-3 w-3" aria-hidden /> source (AI-extracted)
              </a>
            )}
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-115 text-xs">
              <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="px-2 py-3 font-medium">Metric</th>
                  <th className="px-2 py-3 text-right font-medium">Latest quarter</th>
                </tr>
              </thead>
              <tbody>
                {METRIC_ROWS.map((m) => {
                  const v = latest[m.key];
                  const isNum = typeof v === "number";
                  return (
                    <tr key={m.key} className="border-t border-term-border/60">
                      <td className="px-2 py-3 text-term-muted">{m.label}</td>
                      <td
                        className={cn(
                          "px-2 py-3 text-right font-mono tabular-nums",
                          isNum ? "text-term-fg" : "italic text-term-faint",
                        )}
                      >
                        {isNum ? m.fmt(v as number) : "not disclosed"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            AI-extracted from public quarterly-results coverage with sanity bands — out-of-band values are rejected to the
            data-verification log and never shown. Metrics the coverage did not disclose stay honestly absent.
          </p>
        </div>
      ) : (
        <p className="mt-3 rounded-md border border-term-border bg-term-inset px-3 py-2 text-12 leading-relaxed text-term-muted">
          No lender-metrics snapshot captured for {ticker} yet. Click FETCH METRICS to search this company&apos;s latest
          quarterly results (one search + one AI extraction), or SWEEP ALL LENDERS for the polite wave across every
          financial company.
        </p>
      )}

      {data && data.history.length > 1 && (
        <div className="mt-3">
          <h4 className="text-12 font-semibold uppercase tracking-wider text-term-faint">Captured history</h4>
          <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto pr-1">
            {data.history.slice(0, 12).map((h) => (
              <li key={`${h.quarterLabel}-${h.capturedAt}`} className="flex items-center justify-between gap-2 border-b border-term-border/40 pb-1 text-12">
                <span className="text-term-muted">{h.quarterLabel}</span>
                <span className="truncate text-right font-mono text-13 text-term-faint">
                  {[
                    h.nimPct != null ? `NIM ${h.nimPct.toFixed(2)}%` : null,
                    h.crarPct != null ? `CRAR ${h.crarPct.toFixed(1)}%` : null,
                    h.casaPct != null ? `CASA ${h.casaPct.toFixed(1)}%` : null,
                    h.embeddedValueCr != null ? `EV ₹${Math.round(h.embeddedValueCr).toLocaleString("en-IN")} cr` : null,
                    h.solvencyRatioPct != null ? `solv ${h.solvencyRatioPct.toFixed(0)}%` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "metrics not disclosed"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SectionCard>
  );
}
