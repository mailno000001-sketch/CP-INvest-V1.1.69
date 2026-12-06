"use client";

import * as React from "react";
import { Clock, Loader2, Play, ShieldAlert } from "lucide-react";
import { SectionCard, Stat, Badge } from "./ui-bits";

interface ReplayAvailableResponse {
  availableFys?: number[];
  priceCoverage?: { from: string | null; to: string | null };
  note?: string;
  universeNote?: string;
  error?: string;
}

interface NotableRow {
  ticker: string;
  name: string;
  saurabhMukherjeaStatus: string;
  priceAtFyEnd: number | null;
  peAtFyEnd: number | null;
}

interface ReplayRunResponse {
  fy?: number;
  fyEndDate?: string;
  companiesScored?: number;
  companiesWithPrice?: number;
  saurabhMukherjea?: { pass: number; nearPass: number; fail: number; insufficient: number };
  notable?: NotableRow[];
  computeMs?: number;
  universeNote?: string;
  note?: string;
  error?: string;
}

const statusTone = (status: string): string =>
  status === "SAURABH MUKHERJEA PASS"
    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    : status === "NEAR PASS"
      ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
      : status === "FAIL"
        ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
        : "border-term-border bg-term-inset text-term-faint";

const fmtPe = (pe: number | null): string => (pe == null ? "—" : `${pe.toFixed(1)}×`);
const fmtPrice = (p: number | null): string => (p == null ? "—" : `₹${p.toLocaleString("en-IN", { maximumFractionDigits: 1 })}`);

export function TimeMachinePanel({ className }: { className?: string }) {
  const [available, setAvailable] = React.useState<ReplayAvailableResponse | null>(null);
  const [fy, setFy] = React.useState<string>("");
  const [run, setRun] = React.useState<ReplayRunResponse | null>(null);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    fetch("/api/replay", { signal: ac.signal })
      .then((r) => r.json())
      .then((d: ReplayAvailableResponse) => {
        if (!ac.signal.aborted) {
          setAvailable(d);
          if (d.availableFys?.length) setFy(String(d.availableFys[d.availableFys.length - 1]));
        }
      })
      .catch(() => {});
    return () => ac.abort();
  }, []);

  const replay = React.useCallback(() => {
    if (!fy) return;
    setRunning(true);
    setError(null);
    fetch(`/api/replay?fy=${encodeURIComponent(fy)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: ReplayRunResponse) => {
        if (d.error) throw new Error(d.error);
        setRun(d);
      })
      .catch((e: Error) => setError(e.message || "Replay failed"))
      .finally(() => setRunning(false));
  }, [fy]);

  const fys = available?.availableFys ?? [];
  const cc = run?.saurabhMukherjea;

  return (
    <SectionCard
      title="Time Machine — Point-in-Time Replay"
      subtitle="Re-run the Mukherjea twin-filter screen on the stored history as of a past fiscal-year end"
      className={className}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="font-mono text-13 font-medium uppercase tracking-wider text-term-faint">Fiscal year (ends Mar 31)</span>
          <select
            value={fy}
            onChange={(e) => setFy(e.target.value)}
            disabled={fys.length === 0 || running}
            className="min-h-9 rounded-md border border-input bg-term-inset px-2 py-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            aria-label="Fiscal year to replay"
          >
            {fys.length === 0 && <option value="">no replayable years stored</option>}
            {fys.map((y) => (
              <option key={y} value={y}>
                FY{y - 1}-{String(y).slice(2)} ({y})
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={replay}
          disabled={!fy || running}
          className="inline-flex min-h-9 items-center gap-2 rounded-md border border-teal-500/30 bg-teal-500/5 px-3 py-2 font-mono text-13 font-semibold uppercase tracking-wider text-teal-700 transition-colors hover:bg-teal-500/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
          title="Run the replay for the chosen fiscal year (pure local compute — nothing is fetched)"
        >
          {running ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Play className="h-3 w-3" aria-hidden />}
          {running ? "REPLAYING…" : "RUN REPLAY"}
        </button>
        {run?.computeMs != null && (
          <span className="font-mono text-13 text-term-faint" title="pure local compute time">
            {run.computeMs} ms
          </span>
        )}
      </div>

      {available?.note && !run && (
        <p className="mt-2 text-12 leading-relaxed text-term-faint">{available.note}</p>
      )}
      {error && (
        <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-2 py-2 text-12 leading-snug text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      {run && !error && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Companies scored" value={run.companiesScored ?? 0} sub={`with a stored price at FY-end: ${run.companiesWithPrice ?? 0}`} />
            <Stat label="Mukherjea PASS" value={cc?.pass ?? 0} sub={`near pass ${cc?.nearPass ?? 0} · fail ${cc?.fail ?? 0}`} tone={(cc?.pass ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : undefined} />
            <Stat label="Insufficient data" value={cc?.insufficient ?? 0} sub="short stored history for that date" tone={(cc?.insufficient ?? 0) > 0 ? "text-amber-700 dark:text-amber-300" : undefined} />
          </div>

          <div className="mt-3 max-h-96 overflow-auto scrollbar">
            <table className="w-full min-w-160 text-left text-xs" aria-label={`Top companies at FY${run.fy} end`}>
              <thead>
                <tr className="border-b border-term-border text-13 uppercase tracking-wider text-term-faint">
                  <th className="py-3 pr-3 font-medium">Company</th>
                  <th className="py-3 pr-3 font-medium">Mukherjea</th>
                  <th className="py-3 pr-3 text-right font-medium">Price at FY-end</th>
                  <th className="py-3 text-right font-medium">P/E at FY-end</th>
                </tr>
              </thead>
              <tbody>
                {(run.notable ?? []).map((n) => (
                  <tr key={n.ticker} className="border-b border-term-border/40">
                    <td className="py-3 pr-3">
                      <span className="font-medium text-term-fg">{n.name}</span>
                      <span className="ml-2 font-mono text-12 text-term-faint">{n.ticker}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <Badge className={statusTone(n.saurabhMukherjeaStatus)}>{n.saurabhMukherjeaStatus}</Badge>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-12 tabular-nums text-term-subtle">{fmtPrice(n.priceAtFyEnd)}</td>
                    <td className="py-3 text-right font-mono text-12 tabular-nums text-term-subtle">{fmtPe(n.peAtFyEnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-2 text-13 leading-relaxed text-term-faint">{run.note}</p>

          <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2">
            <p className="flex items-start gap-2 text-12 leading-relaxed text-amber-800 dark:text-amber-200">
              <ShieldAlert className="mt-1 h-3 w-3 shrink-0" aria-hidden />
              {run.universeNote}
            </p>
          </div>
        </>
      )}

      <p className="mt-3 flex items-start gap-2 text-12 leading-relaxed text-term-faint">
        <Clock className="mt-1 h-3 w-3 shrink-0" aria-hidden />
        The replay reads only what the terminal has stored: financials are sliced to the chosen fiscal year (later rows
        never leak into a past view), the price is the last stored close on or before that March 31, and every count is
        honest — a company without stored history for that date is unassessable, not silently dropped or guessed.
      </p>
    </SectionCard>
  );
}
