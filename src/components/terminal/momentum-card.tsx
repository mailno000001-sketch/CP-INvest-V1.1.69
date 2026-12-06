"use client";

import type { MomentumResult, MomentumVerdict } from "@/lib/engine/momentum-score";
import { SectionCard, Stat, Badge } from "./ui-bits";
import { cn } from "@/lib/utils";

const VERDICT_TONE: Record<MomentumVerdict, string> = {
  STRONG: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  BUILDING: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  NEUTRAL: "border-term-border-strong bg-term-surface text-term-muted",
  WEAK: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  NEGATIVE: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

function fmtPct(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

export function MomentumCard({ result, ticker }: { result: MomentumResult; ticker?: string }) {
  const usable = result.usable && result.score != null;
  return (
    <SectionCard
      title="Momentum Score"
      subtitle={
        ticker
          ? `Classic 12−1 momentum as a scored pillar — ${ticker}`
          : "Classic 12−1 momentum as a scored pillar"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {usable ? (
          <>
            <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold tabular-nums", VERDICT_TONE[result.verdict!])}>
              {result.score!.toFixed(0)}/100
            </span>
            <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold", VERDICT_TONE[result.verdict!])}>
              {result.verdict}
            </span>
          </>
        ) : (
          <Badge className="border-term-border bg-term-inset text-term-faint italic">NOT COMPUTABLE — needs 253 stored closes</Badge>
        )}
        {usable && (
          <span className="font-mono text-12 text-term-faint">
            max achievable with today&apos;s data {result.scoreBreakdown.maxAchievable}/100
          </span>
        )}
      </div>

      {usable && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="12−1 momentum" value={fmtPct(result.mom12_1Pct)} sub={`→ ${result.scoreBreakdown.momentumPts.toFixed(1)} of 60 pts`} />
          <Stat
            label="Relative strength"
            value={result.relStrengthPct != null ? fmtPct(result.relStrengthPct) : "not stored"}
            sub={`→ ${result.scoreBreakdown.relativeStrengthPts.toFixed(1)} of 20 pts`}
            tone={result.relStrengthPct == null ? "text-term-faint" : undefined}
          />
          <Stat label="Distance from 52w high" value={fmtPct(result.near52wHighPct)} sub={`→ ${result.scoreBreakdown.near52wHighPts.toFixed(1)} of 10 pts`} />
          <Stat
            label="Volume confirmation"
            value={
              result.volumeTrendPct != null
                ? `${result.volumeTrendPct >= 0 ? "+" : ""}${result.volumeTrendPct.toFixed(1)}%`
                : "not stored"
            }
            sub={`→ ${result.scoreBreakdown.volumeConfirmPts >= 0 ? "+" : ""}${result.scoreBreakdown.volumeConfirmPts.toFixed(1)} of ±10 pts`}
            tone={result.volumeTrendPct == null ? "text-term-faint" : undefined}
          />
        </div>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-130 text-xs">
          <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-2 py-3 font-medium">Leg</th>
              <th className="px-2 py-3 text-right font-medium">Value</th>
              <th className="px-2 py-3 font-medium">What it means</th>
            </tr>
          </thead>
          <tbody>
            {result.components.map((c) => (
              <tr key={c.key} className="border-t border-term-border/60">
                <td className="px-2 py-3 text-term-muted">{c.label}</td>
                <td className={cn("px-2 py-3 text-right font-mono tabular-nums", c.value == null ? "text-term-faint italic" : "text-term-fg")}>
                  {c.value == null ? "n/a" : fmtPct(c.value)}
                </td>
                <td className="px-2 py-3 text-term-subtle">{c.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.honestyNotes.length > 0 && (
        <ul className="mt-3 space-y-1">
          {result.honestyNotes.map((n) => (
            <li key={n} className="text-12 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
              — {n}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-12 leading-relaxed text-term-faint">
        Momentum is a measurement of the price trend, not a recommendation — the terminal never issues buy or sell
        instructions. Score bands are documented in the engine header and re-derived from the displayed legs.
      </p>
    </SectionCard>
  );
}
