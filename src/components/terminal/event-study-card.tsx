"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { cn } from "@/lib/utils";
import { AlertCircle, ArrowDownRight, ArrowRight, ArrowUpRight, ExternalLink } from "lucide-react";

interface HorizonImpactDto {
  days: number;
  close: number | null;
  pctChange: number | null;
  benchmarkPctChange: number | null;
  excessPct: number | null;
}

interface ImpactDto {
  event: { kind: string; ticker: string; eventMs: number; label: string; url?: string | null; id: string };
  baseDateKey: string | null;
  baseClose: number | null;
  horizons: HorizonImpactDto[];
  note: string | null;
}

interface BaseRateDto {
  kind: string;
  events: number;
  skipped: number;
  horizons: Array<{
    days: number;
    samples: number;
    medianPctChange: number | null;
    medianExcessPct: number | null;
    hitRatePctChange: number | null;
    hitRateExcess: number | null;
  }>;
}

interface EventStudyResponse {
  ok: boolean;
  ticker?: string;
  events?: number;
  studied?: number;
  skipped?: number;
  pricePoints?: number;
  backfillNote?: string | null;
  impacts?: ImpactDto[];
  baseRates?: BaseRateDto[];
  error?: string;
}

const KIND_LABELS: Record<string, string> = {
  order: "Order wins",
  "insider-buy": "Insider BUY",
  "insider-sell": "Insider SELL",
  "corporate-action": "Corporate actions",
};

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function pctClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-term-faint";
  if (v > 0.05) return "text-emerald-600 dark:text-emerald-400";
  if (v < -0.05) return "text-rose-600 dark:text-rose-400";
  return "text-term-subtle";
}

function fmtDate(ms: number): string {
  return new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

export function EventStudyCard({ ticker, companyName }: { ticker: string; companyName?: string }) {
  const [data, setData] = React.useState<EventStudyResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const reqRef = React.useRef(0);

  const load = React.useCallback(() => {
    const myReq = ++reqRef.current;
    setLoading(true);
    setError(null);
    fetch(`/api/event-impact?ticker=${encodeURIComponent(ticker)}`)
      .then((r) => r.json())
      .then((d: EventStudyResponse) => {
        if (reqRef.current !== myReq) return;
        if (d.error) setError(d.error);
        else setData(d);
      })
      .catch(() => {
        if (reqRef.current !== myReq) return;
        setError("Could not load the event study");
      })
      .finally(() => {
        if (reqRef.current !== myReq) return;
        setLoading(false);
      });
  }, [ticker]);

  React.useEffect(() => {
    load();
  }, [load]);

  const studied = data?.studied ?? 0;
  const skipped = data?.skipped ?? 0;
  const total = data?.events ?? 0;
  const impacts = (data?.impacts ?? []).slice(0, 40);

  return (
    <SectionCard
      num={null}
      id="event-study"
      title="Event Study — What Did the Price Do Afterward?"
      subtitle="The terminal's OWN tracked events (orders, insider trades, corporate actions) vs the price's actual move at 7/30/90/180/365 days — absolute and vs Nifty (NIFTYBEES)"
    >
      {loading ? (
        <SkeletonRows rows={4} />
      ) : error ? (
        <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : total === 0 ? (
        <p className="text-sm text-term-muted">
          No tracked events for {companyName ?? ticker} yet. Order wins, insider trades and corporate actions land here as the
          trackers sweep (SWEEP NOW in the Trackers views also backfills 2024–2026 history).
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300">
              {total} tracked event{total === 1 ? "" : "s"}
            </Badge>
            <Badge className="border-term-border bg-term-inset text-term-subtle">{studied} studied</Badge>
            {skipped > 0 && (
              <Badge
                className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                title="Events without a stored base price (no price history, or history starts after the event) — never guessed"
              >
                {skipped} skipped (no price base)
              </Badge>
            )}
            {(data?.pricePoints ?? 0) > 0 && (
              <Badge className="border-term-border bg-term-inset text-term-faint" title="Stored daily closes behind this study">
                {(data?.pricePoints ?? 0).toLocaleString("en-IN")} price days
              </Badge>
            )}
          </div>
          {data?.backfillNote && <p className="text-xs text-term-muted">{data.backfillNote}</p>}

          {(data?.baseRates ?? []).length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-140 border-collapse text-xs">
                <thead>
                  <tr className="border-b border-term-border text-left text-term-faint">
                    <th className="py-3 pr-3 font-medium">Event kind</th>
                    <th className="px-2 py-3 font-medium">Horizon</th>
                    <th className="px-2 py-3 font-medium">Median move</th>
                    <th className="px-2 py-3 font-medium">Median vs Nifty</th>
                    <th className="px-2 py-3 font-medium">Beat Nifty</th>
                    <th className="py-3 pl-2 font-medium">Sample</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {(data?.baseRates ?? []).map((br) =>
                    br.horizons
                      .filter((h) => h.samples > 0)
                      .map((h) => (
                        <tr key={`${br.kind}-${h.days}`} className="border-b border-term-border/50">
                          <td className="py-3 pr-3 font-sans text-term-fg">{KIND_LABELS[br.kind] ?? br.kind}</td>
                          <td className="px-2 py-3 text-term-subtle">{h.days}d</td>
                          <td className={cn("px-2 py-3", pctClass(h.medianPctChange))}>{fmtPct(h.medianPctChange)}</td>
                          <td className={cn("px-2 py-3", pctClass(h.medianExcessPct))}>{fmtPct(h.medianExcessPct)}</td>
                          <td className={cn("px-2 py-3", pctClass(h.hitRateExcess != null ? h.hitRateExcess - 50 : null))}>
                            {h.hitRateExcess != null ? `${h.hitRateExcess.toFixed(0)}%` : "—"}
                          </td>
                          <td className="py-3 pl-2 text-term-faint">{h.samples}</td>
                        </tr>
                      )),
                  )}
                </tbody>
              </table>
              <p className="mt-2 text-11 leading-relaxed text-term-faint">
                Base rates from THIS terminal's own stored data — small samples are shown as-is, never dressed up as laws. Empty
                rows = no events with a computable return at that horizon yet.
              </p>
            </div>
          )}

          <div className="max-h-96 overflow-auto scrollbar pr-1">
            <table className="w-full min-w-155 border-collapse text-xs">
              <thead className="sticky top-0 bg-term-surface">
                <tr className="border-b border-term-border text-left text-term-faint">
                  <th className="py-3 pr-3 font-medium">Event</th>
                  <th className="px-2 py-3 font-medium">Base ₹</th>
                  <th className="px-2 py-3 font-medium">+30d</th>
                  <th className="px-2 py-3 font-medium">+90d</th>
                  <th className="px-2 py-3 font-medium">+180d</th>
                  <th className="py-3 pl-2 font-medium">+365d</th>
                </tr>
              </thead>
              <tbody>
                {impacts.map((i) => {
                  const h30 = i.horizons.find((h) => h.days === 30);
                  const h90 = i.horizons.find((h) => h.days === 90);
                  const h180 = i.horizons.find((h) => h.days === 180);
                  const h365 = i.horizons.find((h) => h.days === 365);
                  const Icon = (v: number | null | undefined) =>
                    v == null || !Number.isFinite(v) ? (
                      <span className="text-term-faint">—</span>
                    ) : v > 0.05 ? (
                      <ArrowUpRight className="h-3 w-3" />
                    ) : v < -0.05 ? (
                      <ArrowDownRight className="h-3 w-3" />
                    ) : (
                      <ArrowRight className="h-3 w-3" />
                    );
                  return (
                    <tr key={i.event.id} className="border-b border-term-border/50 align-top">
                      <td className="max-w-65 py-3 pr-3">
                        <div className="flex items-start gap-2">
                          <Badge className="shrink-0 border-term-border bg-term-inset text-term-faint">
                            {KIND_LABELS[i.event.kind] ?? i.event.kind}
                          </Badge>
                          <div className="min-w-0">
                            <p className="truncate font-sans text-term-fg" title={i.event.label}>
                              {i.event.label}
                            </p>
                            <p className="text-11 text-term-faint">
                              {fmtDate(i.event.eventMs)}
                              {i.baseClose != null ? ` · base ₹${i.baseClose.toFixed(1)}` : " · no price base"}
                              {i.event.url && (
                                <>
                                  {" · "}
                                  <a href={i.event.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-sm text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
                                    source <ExternalLink className="h-3 w-3" />
                                  </a>
                                </>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-3 font-mono text-term-subtle">{i.baseClose != null ? i.baseClose.toFixed(1) : "—"}</td>
                      {[h30, h90, h180, h365].map((h, idx) => (
                        <td key={idx} className="px-2 py-3">
                          {h?.pctChange == null ? (
                            <span className="text-term-faint" title={h && h.days > 0 && i.baseClose != null ? "Horizon in the future or no matching close — never extrapolated" : "No price base"}>
                              —
                            </span>
                          ) : (
                            <span
                              className={cn("inline-flex items-center gap-1 font-mono tabular-nums", pctClass(h.pctChange))}
                              title={
                                h.benchmarkPctChange != null
                                  ? `vs Nifty ${fmtPct(h.benchmarkPctChange)} → excess ${fmtPct(h.excessPct)}`
                                  : "absolute move (no benchmark for this window)"
                              }
                            >
                              {Icon(h.pctChange)}
                              {fmtPct(h.pctChange)}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
