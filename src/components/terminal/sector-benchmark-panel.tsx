"use client";

import * as React from "react";
import { SectionCard, WhyExpander, TileSkeleton } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtX } from "@/lib/format";
import { Users, TrendingUp, TrendingDown, Minus, Camera } from "lucide-react";
import type { SectorMetricBenchmark } from "@/lib/engine/sector-benchmark";
import type { DriftSummary } from "@/lib/engine/peer-benchmark-history";

interface PeerBenchmarkResponse {
  status: string;
  ticker: string;
  name?: string;
  sector?: string;
  peerCount?: number;
  minimumPeers?: number;
  message?: string;
  returnLens?: "ROCE" | "ROE";
  metrics?: SectorMetricBenchmark[];
  overallPercentile?: number | null;
  metricsAvailable?: number;
  beats?: { above: number; below: number; atMedian: number; unavailable: number };
  summary?: string;
  why?: string;
  error?: string;
}

interface PeerBenchmarkHistoryResponse {
  status: "ok" | "no-history" | "not-found";
  ticker: string;
  weeksStored: number;
  latestWeek: string | null;
  latestPeerCount: number | null;
  drift: DriftSummary;
  passRunning?: boolean;
  error?: string;
}

const fmtMetric = (v: number | null, unit: "pct" | "x"): string =>
  v === null ? "—" : unit === "pct" ? fmtPct(v, 1) : fmtX(v, 2);

function valueToneClass(m: SectorMetricBenchmark): string {
  if (m.verdict === "AT MEDIAN") return "text-teal-700 dark:text-teal-300";
  if (m.verdict === "DATA UNAVAILABLE") return "text-term-subtle";
  const strong = m.verdict === "ABOVE" ? !m.lowerIsBetter : m.lowerIsBetter;
  return strong ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300";
}

function verdictWord(m: SectorMetricBenchmark): string {
  switch (m.verdict) {
    case "ABOVE":
      return "ABOVE";
    case "BELOW":
      return "BELOW";
    case "AT MEDIAN":
      return "AT MEDIAN";
    default:
      return "N/A";
  }
}

function percentileTone(p: number | null): string {
  if (p === null) return "border-term-border-strong bg-term-inset text-term-subtle";
  if (p >= 60) return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (p >= 40) return "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
}

function BenchmarkBar({ m }: { m: SectorMetricBenchmark }) {

  const companyValue = m.companyValue;
  const peerMin = m.peerMin;
  const peerMax = m.peerMax;
  const sectorMedian = m.sectorMedian;
  if (m.verdict === "DATA UNAVAILABLE" || companyValue === null || peerMin === null || peerMax === null) {
    return (
      <div className="h-2 rounded-full border border-dashed border-term-border bg-term-inset/40" aria-hidden />
    );
  }
  const span = peerMax - peerMin;
  const pos = (v: number): number => {
    if (span <= 0) return 50;
    return Math.min(98, Math.max(2, ((v - peerMin) / span) * 100));
  };
  const companyPos = pos(companyValue);
  const medianPos = sectorMedian !== null ? pos(sectorMedian) : null;
  const strong =
    m.verdict === "AT MEDIAN" ? "teal" : m.verdict === "ABOVE" ? (!m.lowerIsBetter ? "emerald" : "amber") : m.lowerIsBetter ? "emerald" : "amber";
  return (
    <div className="relative h-2 rounded-full border border-term-border bg-term-inset" title={`Peer range ${fmtMetric(peerMin, m.unit)} – ${fmtMetric(peerMax, m.unit)}${medianPos !== null ? ` · sector median ${fmtMetric(sectorMedian, m.unit)}` : ""}`}>
      {medianPos !== null && (
        <span
          className="absolute top-[-3px] h-[calc(100%+6px)] w-0.5 rounded-md bg-teal-600/70 dark:bg-teal-400/70"
          style={{ left: `${medianPos}%`, transform: "translateX(-50%)" }}
          aria-hidden
        />
      )}
      <span
        className={cn(
          "absolute top-[-3px] h-[calc(100%+6px)] w-2 rounded-md",
          strong === "emerald" ? "bg-emerald-600 dark:bg-emerald-400" : strong === "teal" ? "bg-teal-600 dark:bg-teal-400" : "bg-amber-500 dark:bg-amber-400"
        )}
        style={{ left: `${companyPos}%`, transform: "translateX(-50%)" }}
        aria-hidden
      />
    </div>
  );
}

function MetricRow({ m }: { m: SectorMetricBenchmark }) {
  const unavailable = m.verdict === "DATA UNAVAILABLE";
  return (
    <div className="rounded-md border border-term-border bg-term-inset px-3 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-13 font-medium text-term-fg">{m.label}</span>
        <span
          className={cn("font-mono text-12 font-semibold tabular-nums", unavailable ? "text-term-subtle" : percentileTone(m.percentile))}
          title={m.percentile !== null ? `${m.percentile} — percentile rank vs ${m.peersWithData} peers with data (beats ${m.percentile}% of them)` : "Percentile not computable"}
        >
          {m.percentile !== null ? `P${m.percentile}` : "—"}
        </span>
      </div>
      <div className="mt-2">
        <BenchmarkBar m={m} />
      </div>
      {unavailable ? (
        <p className="mt-2 text-12 leading-tight text-term-faint">
          Data unavailable ({m.peersWithData} {m.peersWithData === 1 ? "peer" : "peers"} with data){m.companyValue === null ? " · company value also missing" : ""}
        </p>
      ) : (
        <p className="mt-2 font-mono text-12 leading-tight text-term-muted">
          <span className={cn("font-semibold", valueToneClass(m))}>
            {fmtMetric(m.companyValue, m.unit)}
          </span>
          {" "}({verdictWord(m)}) · median {fmtMetric(m.sectorMedian, m.unit)} · range {fmtMetric(m.peerMin, m.unit)}–{fmtMetric(m.peerMax, m.unit)}
          <span className="text-term-faint"> · {m.peersWithData} {m.peersWithData === 1 ? "peer" : "peers"} with data</span>
        </p>
      )}
      {m.lowerIsBetter && !unavailable && (
        <p className="mt-1 text-13 leading-tight text-term-faint">
          {m.key === "leverage"
            ? "Lower is the strong side — below-median leverage vs peers."
            : "Lower P/E = cheaper than peers — positional fact, not automatically better."}
        </p>
      )}
    </div>
  );
}

function DriftSparkline({ points }: { points: { weekKey: string; overall: number | null }[] }) {
  if (points.length < 2) return null;
  const W = 320;
  const H = 44;
  const padY = 4;
  const x = (i: number): number => (points.length <= 1 ? 0 : (i / (points.length - 1)) * W);
  const y = (v: number): number => H - padY - (Math.min(100, Math.max(0, v)) / 100) * (H - 2 * padY);

  const segments: string[] = [];
  let current: string[] = [];
  points.forEach((p, i) => {
    if (p.overall === null) {
      if (current.length > 1) segments.push(current.join(" "));
      current = [];
    } else {
      current.push(`${x(i).toFixed(1)},${y(p.overall).toFixed(1)}`);
    }
  });
  if (current.length > 1) segments.push(current.join(" "));
  let lastIdx = -1;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].overall !== null) {
      lastIdx = i;
      break;
    }
  }
  const lastPoint = lastIdx >= 0 ? { i: lastIdx, v: points[lastIdx].overall as number } : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-11 w-full" role="img" aria-label="Weekly sector percentile sparkline">
      <line x1="0" y1={y(50)} x2={W} y2={y(50)} className="stroke-term-border-strong" strokeDasharray="3 3" strokeWidth="1" />
      {segments.map((seg, i) => (
        <polyline key={i} points={seg} fill="none" className="stroke-chart-1" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {points.map((p, i) =>
        p.overall === null ? (
          <line key={i} x1={x(i) - 2} y1={H / 2 - 3} x2={x(i) + 2} y2={H / 2 + 3} className="stroke-term-border-strong" strokeWidth="1.5" />
        ) : null,
      )}
      {lastPoint && (
        <circle cx={x(lastPoint.i)} cy={y(lastPoint.v)} r="3" className="fill-chart-1" />
      )}
    </svg>
  );
}

const driftDirectionClass = (d: string | null): string => {
  if (d === "IMPROVING") return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (d === "DECLINING") return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300";
};

const deltaClass = (d: number | null): string => {
  if (d === null) return "text-term-subtle";
  return d > 0 ? "text-emerald-700 dark:text-emerald-300" : d < 0 ? "text-amber-700 dark:text-amber-300" : "text-teal-700 dark:text-teal-300";
};

const fmtDelta = (d: number | null): string => (d === null ? "—" : `${d > 0 ? "+" : ""}${d} pts`);

function DriftSection({ ticker }: { ticker: string }) {
  const [hist, setHist] = React.useState<PeerBenchmarkHistoryResponse | null>(null);
  const [running, setRunning] = React.useState(false);

  const load = React.useCallback((ac: AbortController) => {
    fetch(`/api/peer-benchmark/history?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as PeerBenchmarkHistoryResponse;
        if (!r.ok || body.error) throw new Error(body.error ?? `HTTP ${r.status}`);
        return body;
      })
      .then((d) => setHist(d))
      .catch((e: unknown) => {
        if ((e as Error)?.name === "AbortError") return;
      });
  }, [ticker]);

  React.useEffect(() => {
    const ac = new AbortController();
    setHist(null);
    load(ac);
    return () => ac.abort();
  }, [load]);

  const runSnapshotNow = async () => {
    setRunning(true);
    try {
      await fetch(`/api/peer-benchmark/history`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run" }),
      });
      const ac = new AbortController();
      load(ac);
    } catch {
    } finally {
      setRunning(false);
    }
  };

  if (hist === null) return null;

  const drift = hist.drift;
  const stored = hist.weeksStored > 0;

  return (
    <div className="mt-4 rounded-md border border-term-border bg-term-inset px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-2 text-13 font-semibold text-term-fg">
          {drift.direction === "IMPROVING" ? (
            <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
          ) : drift.direction === "DECLINING" ? (
            <TrendingDown className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
          ) : (
            <Minus className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
          )}
          Weekly drift vs its own industry
        </span>
        {drift.direction && (
          <span className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold", driftDirectionClass(drift.direction))}>
            {drift.direction}
          </span>
        )}
      </div>

      {stored ? (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-12 tabular-nums text-term-muted">
            <span>
              now <span className={cn("font-semibold", percentileTone(drift.latestOverall))}>P{drift.latestOverall ?? "—"}</span>
            </span>
            <span>
              4w <span className={cn("font-semibold", deltaClass(drift.delta4w))}>{fmtDelta(drift.delta4w)}</span>
            </span>
            <span>
              12w <span className={cn("font-semibold", deltaClass(drift.delta12w))}>{fmtDelta(drift.delta12w)}</span>
            </span>
            <span className="text-term-faint">{hist.weeksStored} weekly snapshot{hist.weeksStored === 1 ? "" : "s"} · {drift.firstWeek} → {drift.latestWeek}</span>
          </div>
          <DriftSparkline points={drift.sparkline} />
          <p className="mt-1 text-12 leading-tight text-term-muted">{drift.summary}</p>
        </>
      ) : (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-[70%] text-12 leading-tight text-term-faint">{drift.summary}</p>
          <button
            type="button"
            onClick={runSnapshotNow}
            disabled={running}
            className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-13 font-semibold text-teal-800 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
          >
            <Camera className="h-3 w-3" aria-hidden />
            {running ? "Snapshotting…" : "Snapshot now"}
          </button>
        </div>
      )}
    </div>
  );
}

export function SectorBenchmarkPanel({ ticker }: { ticker: string }) {
  const [data, setData] = React.useState<PeerBenchmarkResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    fetch(`/api/peer-benchmark?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as PeerBenchmarkResponse;
        if (!r.ok || body.error) {
          throw new Error(body.error ?? body.message ?? `HTTP ${r.status}`);
        }
        return body;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setData(d);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
        setError((e as Error)?.message || "request failed");
        setLoading(false);
      });
    return () => ac.abort();
  }, [ticker]);

  const ok = data?.status === "ok" && Array.isArray(data.metrics);
  const insufficient = data?.status === "insufficient-peers";

  return (
    <SectionCard
      num={null}
      id="sector-benchmark"
      title="Sector Peer Benchmark"
      subtitle="Is this company good FOR ITS INDUSTRY? — median · percentile · verdict per metric vs its OWN listed sector peers"
    >
      {loading && <TileSkeleton gridClass="grid grid-cols-1 md:grid-cols-2" tiles={6} tileClass="h-23" />}

      {!loading && error !== null && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          Sector peer benchmark unavailable — {error}. Nothing is guessed; the card will populate once sector peer data exists.
        </p>
      )}

      {!loading && error === null && insufficient && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          Sector benchmark withheld — {data?.message ?? `only ${data?.peerCount ?? 0} same-sector peers on record`}. A benchmark needs an industry crowd; nothing is approximated.
        </p>
      )}

      {!loading && error === null && !insufficient && ok && data && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-teal-500/30 bg-teal-500/10 px-3 py-2">
            <span className="inline-flex items-center gap-2 font-mono text-12 font-semibold text-teal-800 dark:text-teal-300">
              <Users className="h-4 w-4" aria-hidden />
              {data.peerCount} same-sector peers · {data.sector} · {data.returnLens} lens
            </span>
            {data.overallPercentile != null && (
              <span
                className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold tabular-nums", percentileTone(data.overallPercentile))}
                title={`Mean percentile across the ${data.metricsAvailable} measurable metrics — vs this company's own listed sector peers only`}
              >
                SECTOR PERCENTILE {data.overallPercentile}/100
              </span>
            )}
            {data.beats && (
              <span className="font-mono text-12 text-teal-700 dark:text-teal-300">
                above {data.beats.above} · at {data.beats.atMedian} · below {data.beats.below}
                {data.beats.unavailable ? ` · ${data.beats.unavailable} unavailable` : ""}
              </span>
            )}
          </div>

          <p className="mb-3 text-xs leading-relaxed text-term-muted">{data.summary}</p>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {data.metrics!.map((m) => (
              <MetricRow key={m.key} m={m} />
            ))}
          </div>

          <DriftSection ticker={ticker} />

          <WhyExpander why={data.why ?? ""} />
        </>
      )}
    </SectionCard>
  );
}
