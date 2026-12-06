"use client";

import type { GrowthFactor, GrowthPotentialResult } from "@/lib/engine/types";
import { SectionCard, ScoreBar, WhyExpander, Badge } from "./ui-bits";
import { cn } from "@/lib/utils";

const GRADE_TONES: Record<GrowthPotentialResult["grade"], string> = {
  Strong: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  Solid: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  Moderate: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Limited: "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300",
  Poor: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

const GRADE_BAR: Record<GrowthPotentialResult["grade"], string> = {
  Strong: "bg-emerald-500",
  Solid: "bg-teal-500",
  Moderate: "bg-amber-500",
  Limited: "bg-orange-500",
  Poor: "bg-rose-500",
};

const BASIS_TONES: Record<GrowthFactor["basis"], string> = {
  MEASURED: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  ESTIMATE: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "QUALITATIVE INPUT": "border-term-border-strong bg-term-surface text-term-muted",
  "DATA UNAVAILABLE": "border-term-border bg-term-inset text-term-faint italic",
};

function fmtFactorScore(v: number | null): string {

  if (v == null || !Number.isFinite(v)) return "—";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function GrowthPotentialPanel({ gp }: { gp: GrowthPotentialResult }) {
  return (
    <SectionCard
      num="§12"
      id="growth-potential"
      title="Growth Potential — Evidence-Weighted Score"
      subtitle="0–100 from measured history, disclosed orders, sector context and labelled qualitative inputs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold tabular-nums", GRADE_TONES[gp.grade])}>
          {gp.total != null && Number.isFinite(gp.total) ? gp.total : "—"}/{gp.max}
        </span>
        <span className="font-mono text-13 text-term-subtle">{gp.grade}</span>
        <span className="font-mono text-12 text-term-faint">
          {gp.factors.length} factors · {gp.unavailableFactors.length} with no data
        </span>
      </div>
      <div className="mt-2 max-w-md">
        <ScoreBar score={gp.total != null && Number.isFinite(gp.total) ? gp.total : 0} max={gp.max} toneClass={GRADE_BAR[gp.grade]} />
      </div>
      <p className="mt-2 text-13 leading-relaxed text-term-muted">{gp.summary}</p>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-170 text-xs">
          <caption className="sr-only">Growth potential factors with basis, score, reasoning and evidence</caption>
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">Factor</th>
              <th className="px-3 py-3 font-medium">Basis</th>
              <th className="px-3 py-3 font-medium">Score</th>
              <th className="px-3 py-3 font-medium">Why (auditable)</th>
              <th className="hidden px-3 py-3 font-medium sm:table-cell">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {gp.factors.map((f) => {
              const ratio = f.max > 0 ? Math.min(1, f.score / f.max) : 0;
              const barTone = f.basis === "DATA UNAVAILABLE"
                ? "bg-term-faintest"
                : ratio >= 0.7 ? "bg-emerald-500" : ratio >= 0.4 ? "bg-teal-500" : f.score > 0 ? "bg-amber-500" : "bg-term-faintest";
              return (
                <tr key={f.key} className="border-t border-term-border/60">
                  <td className="px-3 py-3 font-medium text-term-fg">{f.label}</td>
                  <td className="px-3 py-3">
                    <span className={cn("inline-block whitespace-nowrap rounded-md border px-2 py-1 font-mono text-12 font-bold tracking-wide", BASIS_TONES[f.basis])} title={`How this factor was sourced: ${f.basis}`}>
                      {f.basis}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    {f.basis === "DATA UNAVAILABLE" ? (
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-13 text-term-faint">0/{f.max}</span>
                        <span className="font-mono text-12 italic text-term-faint">not scored</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-13 tabular-nums text-term-fg">
                          {fmtFactorScore(f.score)}/{f.max}
                        </span>
                        <div className="w-14">
                          <ScoreBar score={f.score} max={f.max} toneClass={barTone} />
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="min-w-65 px-3 py-3 text-13 leading-relaxed text-term-subtle">{f.why}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {f.evidence.length > 0 ? (
                        f.evidence.map((e, i) => (
                          <Badge key={i} className="font-mono text-12 normal-case">{e}</Badge>
                        ))
                      ) : (
                        <span className="text-12 text-term-faint">—</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {gp.unavailableFactors.length > 0 && (
        <div className="mt-3 rounded-md border border-term-border bg-term-bg/40 p-3">
          <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">
            Not scored — never guessed ({gp.unavailableFactors.length})
          </p>
          <ul className="mt-2 space-y-1 text-13 text-term-subtle">
            {gp.unavailableFactors.map((f) => (
              <li key={f}>· {f}</li>
            ))}
          </ul>
          <p className="mt-2 text-12 leading-relaxed text-term-faint">
            These factors could not be measured from available data, so they score zero and are listed
            rather than estimated — a low total may reflect missing data, not weak fundamentals.
          </p>
        </div>
      )}

      <p className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-12 leading-relaxed text-amber-800/80 dark:text-amber-200/80">
        {gp.note}
      </p>

      <WhyExpander
        label="How the score is built"
        why="Factor maxima are version-controlled in the rule-engine config and sum to exactly 100. MEASURED factors come from filed financials and disclosed order books; ESTIMATE factors (capacity expansion from capex trends) are labelled because capacity converting into revenue is an assumption; QUALITATIVE INPUT factors (moat, government-spending relevance) are documented opinions, not numbers, and are shown as such; DATA UNAVAILABLE factors score zero and are listed. The engine's opinion, not a forecast — high scores do not guarantee growth."
        evidence={["Full points are version-controlled per factor (e.g. 15% revenue CAGR = full credit)", "Scores use linear ramps, never step functions", "12th factor (management guidance) is always DATA UNAVAILABLE in this dataset — guidance is a promise, not data"]}
      />
    </SectionCard>
  );
}
