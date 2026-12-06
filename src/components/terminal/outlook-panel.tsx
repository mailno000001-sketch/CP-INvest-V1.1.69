"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";
import { SectionCard, Badge } from "./ui-bits";
import { BrainCircuit, Newspaper, TrendingUp, Info } from "lucide-react";


interface StockOutlookRow {
  ticker: string;
  name: string | null;
  sector: string | null;
  price: number | null;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProb1yPct: number | null;
  m6BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y1BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y3BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y5BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  newsTilt: { label: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null; scorePct: number | null; items: number } | null;
}

interface FundOutlookRow {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  fundScore: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  volPct: number | null;
  outlookLabel: string | null;
  baseAnnualPct: number | null;
  bearAnnualPct: number | null;
  bullAnnualPct: number | null;
  y3BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y5BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
}

interface OutlookResponse {
  ok: boolean;
  error?: string;
  stocks: { rows: StockOutlookRow[]; note: string; asOfKeys: string[] };
  funds: { rows: FundOutlookRow[]; note: string };
  disclaimer: string;
}

const pctTone = (v: number | null): string =>
  v == null ? "text-term-faint" : v > 0 ? "text-emerald-700 dark:text-emerald-300" : v < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg";

const bandText = (bear: number | null, bull: number | null): string => {
  if (bear == null || bull == null) return "—";
  return `${fmtPct(bear, 0, true)} to ${fmtPct(bull, 0, true)}`;
};

const halfYear = (annualPct: number | null): number | null => {
  if (annualPct == null || !Number.isFinite(annualPct)) return null;
  return (Math.pow(1 + annualPct / 100, 0.5) - 1) * 100;
};

const TILT_CHIP: Record<string, string> = {
  POSITIVE: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  NEUTRAL: "border-term-border-strong bg-term-inset text-term-muted",
  NEGATIVE: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

function RankBadge({ i, tone }: { i: number; tone: string }) {
  return (
    <span
      className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border font-mono text-11 font-bold", tone)}
      title={`Ranked #${i + 1}`}
    >
      {i + 1}
    </span>
  );
}

const RANK_TONE =
  "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";

export function OutlookPanel({ onOpenTicker }: { onOpenTicker?: (ticker: string) => void }) {
  const [data, setData] = React.useState<OutlookResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    fetch("/api/prediction/outlook", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : r.json().then((b) => Promise.reject(new Error((b as { error?: string }).error ?? `HTTP ${r.status}`)))))
      .then((d: OutlookResponse) => {
        if (!cancelled) {
          setData(d);
          setLoading(false);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "outlook read failed");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <SectionCard title="What could gain or lose — the simple outlook" subtitle="Reading the stored distributions and the news tilt…">
        <div className="flex items-center gap-2 px-1 py-6 text-13 text-term-subtle">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-term-border-strong border-t-teal-500" aria-hidden /> Ranking the outlook…
        </div>
      </SectionCard>
    );
  }
  if (error !== null || data == null || data.ok !== true) {
    return (
      <SectionCard title="What could gain or lose — the simple outlook">
        <p className="text-13 leading-relaxed text-amber-800 dark:text-amber-200">
          The outlook could not be read right now — {error ?? "no computable result"}. The detailed ledger below may still load.
        </p>
      </SectionCard>
    );
  }

  const stocks = data.stocks.rows;
  const funds = data.funds.rows;

  return (
    <SectionCard
      title="What could gain or lose — the simple outlook"
      subtitle="Stocks and mutual funds ranked by expected pace — how much each could gain or lose over the next 6 months, 1 year, 3 years and 5 years, from the stored data and the news"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" title={data.disclaimer}>
          <BrainCircuit className="mr-1 h-3 w-3" aria-hidden /> Ranked by expected pace · basis
        </Badge>
        <span className="text-11 text-term-faint">
          Gain = expected rise · Loss = expected fall. The band is the honest range (bear to bull), not a promise — read every number as a scenario, never a certainty.
        </span>
      </div>

      <div className="mt-4 grid gap-5 xl:grid-cols-2">
        {}
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-13 font-semibold text-term-fg">
            <TrendingUp className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden /> Stocks — ranked by expected pace
          </p>
          {stocks.length === 0 ? (
            <p className="text-13 leading-relaxed text-term-faint">{data.stocks.note}</p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-term-border">
              <table className="w-full min-w-130 text-xs">
                <thead>
                  <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                    <th className="px-3 py-2.5 font-medium">Rank · Stock</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="6 months out — the annual pace compounded half a year">Next 6M</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="The next 12 months — bear (p10) to bull (p90) expected total return">Next 1Y</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="3 years out — the annual pace compounded">Next 3Y</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="5 years out — the annual pace compounded">Next 5Y</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="The engine's probability of a loss over the next 12 months">Loss risk</th>
                    <th className="px-3 py-2.5 text-right font-medium" title="The stored-news tilt from the last 90 days of announcements">News</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-term-border/60">
                  {stocks.map((r, i) => (
                    <tr key={r.ticker} className="transition-colors hover:bg-term-inset/40">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <RankBadge i={i} tone={RANK_TONE} />
                          <div className="min-w-0">
                            {onOpenTicker ? (
                              <button
                                type="button"
                                onClick={() => onOpenTicker(r.ticker)}
                                className="font-mono text-13 font-semibold text-term-fg underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                                title={`Open ${r.name ?? r.ticker}'s dossier`}
                              >
                                {r.ticker}
                              </button>
                            ) : (
                              <span className="font-mono text-13 font-semibold text-term-fg">{r.ticker}</span>
                            )}
                            <span className="block truncate text-11 text-term-faint" title={r.name ?? r.ticker}>
                              {r.name ?? "—"}
                              {r.sector ? ` · ${r.sector}` : ""}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(r.m6BandPct?.base ?? null))}>
                        <span title={`6 months out: bear ${fmtPct(r.m6BandPct?.bear ?? null, 1, true)} · base ${fmtPct(r.m6BandPct?.base ?? null, 1, true)} · bull ${fmtPct(r.m6BandPct?.bull ?? null, 1, true)} — the same annual pace compounded half a year`}>
                          {r.m6BandPct ? bandText(r.m6BandPct.bear, r.m6BandPct.bull) : "—"}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 font-semibold tabular-nums", pctTone(r.p50AnnualPct))}>
                        <span title={`Bear ${fmtPct(r.p10AnnualPct, 1, true)} · base ${fmtPct(r.p50AnnualPct, 1, true)} · bull ${fmtPct(r.p90AnnualPct, 1, true)} — the stored 12-month distribution (annualised paces)`}>
                          {bandText(r.p10AnnualPct, r.p90AnnualPct)}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(r.y3BandPct?.base ?? null))}>
                        <span title={`3 years out: bear ${fmtPct(r.y3BandPct?.bear ?? null, 1, true)} · base ${fmtPct(r.y3BandPct?.base ?? null, 1, true)} · bull ${fmtPct(r.y3BandPct?.bull ?? null, 1, true)} — the same annual pace compounded 3×`}>
                          {r.y3BandPct ? bandText(r.y3BandPct.bear, r.y3BandPct.bull) : "—"}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(r.y5BandPct?.base ?? null))}>
                        <span title={`5 years out: bear ${fmtPct(r.y5BandPct?.bear ?? null, 1, true)} · base ${fmtPct(r.y5BandPct?.base ?? null, 1, true)} · bull ${fmtPct(r.y5BandPct?.bull ?? null, 1, true)} — the same annual pace compounded 5×`}>
                          {r.y5BandPct ? bandText(r.y5BandPct.bear, r.y5BandPct.bull) : "—"}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-13 tabular-nums">
                        <span
                          className={cn(
                            "rounded-md border px-1.5 py-0.5 font-semibold",
                            r.lossProb1yPct == null
                              ? "border-term-border bg-term-inset text-term-faint"
                              : r.lossProb1yPct <= 30
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : r.lossProb1yPct <= 50
                                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                  : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                          )}
                          title="The engine's probability of a LOSS over the next 12 months (from the same 10,000-path distribution)"
                        >
                          {r.lossProb1yPct == null ? "—" : `${Math.round(r.lossProb1yPct)}%`}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {r.newsTilt?.label ? (
                          <span
                            className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-11 font-semibold", TILT_CHIP[r.newsTilt.label])}
                            title={`Stored-news tilt (${r.newsTilt.items} announcements, last 90 days): ${r.newsTilt.label}${r.newsTilt.scorePct != null ? ` · sentiment ${Math.round(r.newsTilt.scorePct)}%` : ""}`}
                          >
                            <Newspaper className="h-3 w-3" aria-hidden />
                            {r.newsTilt.label === "POSITIVE" ? "+News" : r.newsTilt.label === "NEGATIVE" ? "−News" : "Neutral"}
                          </span>
                        ) : (
                          <span className="text-11 text-term-faint" title="No stored announcements in the last 90 days — no tilt, never a guess">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-1.5 text-11 leading-snug text-term-faint">{data.stocks.note}</p>
        </div>

        {}
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-13 font-semibold text-term-fg">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden /> Mutual funds — ranked by expected pace
          </p>
          {funds.length === 0 ? (
            <p className="text-13 leading-relaxed text-term-faint">{data.funds.note}</p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-term-border">
              <table className="w-full min-w-130 text-xs">
                <thead>
                  <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                    <th className="px-3 py-2.5 font-medium">Rank · Fund</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="6 months out — the annual pace compounded half a year">Next 6M</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="The expected annual pace — bear to bull">Pace / year</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="3 years out — the annual pace compounded">Next 3Y</th>
                    <th className="px-2 py-2.5 text-right font-medium" title="5 years out — the annual pace compounded">Next 5Y</th>
                    <th className="px-3 py-2.5 text-right font-medium" title="The engine's own fund score (0–100)">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-term-border/60">
                  {funds.map((r, i) => (
                    <tr key={r.id} className="transition-colors hover:bg-term-inset/40">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <RankBadge i={i} tone="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" />
                          <div className="min-w-0">
                            <span className="block truncate text-13 font-semibold text-term-fg" title={r.schemeName}>
                              {r.schemeName}
                            </span>
                            <span className="block truncate text-11 text-term-faint" title={`${r.fundHouse ?? "—"}${r.category ? ` · ${r.category}` : ""}`}>
                              {r.fundHouse ?? "—"}
                              {r.category ? ` · ${r.category}` : ""}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(halfYear(r.baseAnnualPct) ?? null))}>
                        <span title={`6 months out: bear ${fmtPct(halfYear(r.bearAnnualPct), 1, true)} · base ${fmtPct(halfYear(r.baseAnnualPct), 1, true)} · bull ${fmtPct(halfYear(r.bullAnnualPct), 1, true)} — the same annual pace compounded half a year`}>
                          {r.bearAnnualPct != null && r.bullAnnualPct != null ? bandText(halfYear(r.bearAnnualPct), halfYear(r.bullAnnualPct)) : "—"}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 font-semibold tabular-nums", pctTone(r.baseAnnualPct))}>
                        <span title={`Expected annual pace: bear ${fmtPct(r.bearAnnualPct, 1, true)} · base ${fmtPct(r.baseAnnualPct, 1, true)} · bull ${fmtPct(r.bullAnnualPct, 1, true)} — the realized 3y CAGR shrunk halfway toward the category median, banded by the fund's own volatility`}>
                          {bandText(r.bearAnnualPct, r.bullAnnualPct)}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(r.y3BandPct?.base ?? null))}>
                        <span title={`3 years out: bear ${fmtPct(r.y3BandPct?.bear ?? null, 1, true)} · base ${fmtPct(r.y3BandPct?.base ?? null, 1, true)} · bull ${fmtPct(r.y3BandPct?.bull ?? null, 1, true)}`}>
                          {r.y3BandPct ? bandText(r.y3BandPct.bear, r.y3BandPct.bull) : "—"}
                        </span>
                      </td>
                      <td className={cn("px-2 py-2.5 text-right font-mono text-13 tabular-nums", pctTone(r.y5BandPct?.base ?? null))}>
                        <span title={`5 years out: bear ${fmtPct(r.y5BandPct?.bear ?? null, 1, true)} · base ${fmtPct(r.y5BandPct?.base ?? null, 1, true)} · bull ${fmtPct(r.y5BandPct?.bull ?? null, 1, true)}`}>
                          {r.y5BandPct ? bandText(r.y5BandPct.bear, r.y5BandPct.bull) : "—"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-13 font-bold tabular-nums text-term-fg" title="The engine's fund score (0–100) — the four-pillar study">
                        {r.fundScore != null ? Math.round(r.fundScore) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-1.5 text-11 leading-snug text-term-faint">{data.funds.note}</p>
        </div>
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
        <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {data.disclaimer}
      </p>
    </SectionCard>
  );
}
