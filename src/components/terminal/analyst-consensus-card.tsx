"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { cn } from "@/lib/utils";
import { ArrowDownRight, ArrowUpRight, Minus, Target, Users } from "lucide-react";

interface ConsensusYear {
  horizon: string;
  eps: number | null;
  growthPct: number | null;
  source: string | null;
}

interface EarningsSurprise {
  fy: number;
  quarter: number;
  periodLabel: string;
  periodEndKey: string;
  announcementDate: string;
  actualEps: number;
  consensusEps: number;
  consensusDateKey: string;
  surpriseEps: number;
  surprisePct: number | null;
  sueZ: number | null;
  dispersionPct: number | null;
  provenanceNote: string;
}

interface ConsensusResponse {
  ticker: string;
  dateKey: string;
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
  numAnalysts: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  revenueCurrentYearCr: number | null;
  revenueNextYearCr: number | null;
  epsUp7d: number | null;
  epsDown7d: number | null;
  epsUp30d: number | null;
  epsDown30d: number | null;

  epsCurrentQuarter: number | null;
  epsNextQuarter: number | null;

  surprise: EarningsSurprise | null;
  years: ConsensusYear[];
  provenance: { y0y1: string; y2y3: string; surprise: string };
  note: string;
  error?: string;
}

const fmtRs = (v: number | null | undefined): string =>
  v != null && Number.isFinite(v) ? `₹${v.toFixed(2)}` : "—";

const fmtPct = (v: number | null | undefined): string =>
  v != null && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—";

function GrowthArrow({ v }: { v: number | null }) {
  if (v == null) return <Minus className="h-4 w-4 text-term-faint" aria-label="no growth data" />;
  if (v >= 0) return <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-label="growth" />;
  return <ArrowDownRight className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-label="decline" />;
}

function SourceBadge({ source }: { source: string | null }) {
  if (source == null) {
    return <span className="text-13 italic text-term-faint">no coverage</span>;
  }
  const isAi = source.startsWith("AI:");
  return (
    <Badge
      className={cn(
        isAi
          ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
          : "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
      )}
    >
      {isAi ? "AI: Trendlyne-style consensus" : "Yahoo"}
    </Badge>
  );
}

export function AnalystConsensusCard({ ticker, companyName }: { ticker: string; companyName?: string }) {
  const [data, setData] = React.useState<ConsensusResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/analyst-consensus?ticker=${encodeURIComponent(ticker)}`);
        const json = (await res.json()) as ConsensusResponse;
        if (cancelled) return;
        if (!res.ok) {
          setError(json.error ?? "The stored consensus could not be read.");
          return;
        }
        setData(json);
      } catch {
        if (!cancelled) setError("The stored consensus could not be read — the local read failed. Try again in a moment.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  return (
    <SectionCard
      title="Analyst Consensus — 4-Year EPS View"
      subtitle={
        companyName
          ? `${companyName} (${ticker}) — current FY through FY+3, with provenance`
          : `${ticker} — current FY through FY+3, with provenance`
      }
    >
      {loading ? (
        <SkeletonRows rows={5} ariaLabel="Loading analyst consensus" />
      ) : error || !data ? (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-12 leading-relaxed text-rose-700 dark:text-rose-300">
          {error ?? "No consensus stored for this ticker yet."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
              <div className="flex items-center gap-1 text-13 uppercase tracking-wider text-term-faint">
                <Target className="h-3 w-3" aria-hidden /> Mean target
              </div>
              <div className="font-mono text-sm tabular-nums text-term-fg">{fmtRs(data.targetMeanPrice)}</div>
              <div className="text-13 text-term-faint">
                {data.targetLowPrice != null && data.targetHighPrice != null
                  ? `${fmtRs(data.targetLowPrice)} – ${fmtRs(data.targetHighPrice)}`
                  : "range not stored"}
              </div>
            </div>
            <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
              <div className="flex items-center gap-1 text-13 uppercase tracking-wider text-term-faint">
                <Users className="h-3 w-3" aria-hidden /> Analysts
              </div>
              <div className="font-mono text-sm tabular-nums text-term-fg">{data.numAnalysts ?? "—"}</div>
              <div className="text-13 text-term-faint">
                {data.recommendationKey ? `consensus: ${data.recommendationKey.replace(/_/g, " ")}` : "rating not stored"}
              </div>
            </div>
            <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
              <div className="text-13 uppercase tracking-wider text-term-faint">EPS revisions 7d</div>
              <div className="font-mono text-sm tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">▲ {data.epsUp7d ?? "—"}</span>{" "}
                <span className="text-rose-600 dark:text-rose-400">▼ {data.epsDown7d ?? "—"}</span>
              </div>
              <div className="text-13 text-term-faint">
                30d: ▲ {data.epsUp30d ?? "—"} ▼ {data.epsDown30d ?? "—"}
              </div>
            </div>
            <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
              <div className="text-13 uppercase tracking-wider text-term-faint">Revenue consensus</div>
              <div className="font-mono text-sm tabular-nums text-term-fg">
                {data.revenueCurrentYearCr != null ? `₹${Math.round(data.revenueCurrentYearCr).toLocaleString("en-IN")} cr` : "—"}
              </div>
              <div className="text-13 text-term-faint">
                next FY {data.revenueNextYearCr != null ? `₹${Math.round(data.revenueNextYearCr).toLocaleString("en-IN")} cr` : "—"}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-13 uppercase tracking-wider text-term-faint">
              Earnings surprise (actual vs street)
            </div>
            {data.surprise ? (
              <>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-sm tabular-nums text-term-fg">
                  <span>
                    {fmtRs(data.surprise.actualEps)} vs {fmtRs(data.surprise.consensusEps)} street
                  </span>
                  <span
                    className={
                      data.surprise.surpriseEps >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }
                  >
                    {data.surprise.surprisePct != null
                      ? `${data.surprise.surprisePct >= 0 ? "+" : ""}${data.surprise.surprisePct.toFixed(2)}%`
                      : "—"}
                  </span>
                  <span>
                    SUE-z{" "}
                    {data.surprise.sueZ != null
                      ? `${data.surprise.sueZ > 0 ? "+" : ""}${data.surprise.sueZ.toFixed(2)}σ`
                      : "—"}
                  </span>
                  <span>
                    street dispersion{" "}
                    {data.surprise.dispersionPct != null
                      ? `${data.surprise.dispersionPct.toFixed(2)}%`
                      : "—"}
                  </span>
                </div>
                <div className="mt-1 text-13 leading-relaxed text-term-faint">
                  {data.surprise.periodLabel} (announced {data.surprise.announcementDate}) · consensus snapshot{" "}
                  {data.surprise.consensusDateKey} — the latest stored STRICTLY BEFORE the announcement, never same-day.{" "}
                  {data.surprise.provenanceNote}
                </div>
              </>
            ) : (
              <div className="mt-1 font-mono text-sm tabular-nums text-term-fg">—</div>
            )}
            <div className="mt-1 text-13 leading-relaxed text-term-faint">
              σ convention: SUE-z = surprise ÷ σ, σ = (target high − low)/4 (range→σ approximation — ~95% of analyst
              targets sit within ±2σ, so the half-range ≈ 2σ; needs a mean target + ≥3 analysts), else the stock&apos;s
              trailing surprise σ; z reads "—" when neither exists (refused, never faked). {data.provenance.surprise}
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-130 text-xs">
              <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="px-2 py-3 font-medium">Horizon</th>
                  <th className="px-2 py-3 text-right font-medium">Consensus EPS</th>
                  <th className="px-2 py-3 text-right font-medium">Growth</th>
                  <th className="px-2 py-3 font-medium">Source</th>
                </tr>
              </thead>
              <tbody>
                {data.years.map((y) => (
                  <tr key={y.horizon} className="border-t border-term-border/60">
                    <td className="px-2 py-3 text-term-muted">{y.horizon}</td>
                    <td
                      className={cn(
                        "px-2 py-3 text-right font-mono tabular-nums",
                        y.eps != null ? "text-term-fg" : "italic text-term-faint",
                      )}
                    >
                      {y.eps != null ? fmtRs(y.eps) : "—"}
                    </td>
                    <td className="px-2 py-3 text-right">
                      <span className="inline-flex items-center justify-end gap-1 font-mono tabular-nums text-term-muted">
                        <GrowthArrow v={y.growthPct} />
                        {y.growthPct != null ? fmtPct(y.growthPct) : ""}
                      </span>
                    </td>
                    <td className="px-2 py-3">
                      <SourceBadge source={y.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="mt-3 space-y-1 text-13 leading-relaxed text-term-faint">
            <li>— {data.provenance.y0y1}</li>
            <li>— {data.provenance.y2y3}</li>
            <li>— Snapshot date {data.dateKey} (IST). This view refreshes with the MANUAL analyst sweep — never automatically.</li>
          </ul>
        </>
      )}
    </SectionCard>
  );
}
