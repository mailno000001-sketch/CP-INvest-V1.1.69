"use client";

import * as React from "react";
import type { ScoreResult } from "@/lib/engine/types";
import { ScoreBar, WhyExpander } from "./ui-bits";
import { cn } from "@/lib/utils";
import { scoreBg, scoreTone } from "@/lib/format";

function barTone(ratio: number): string {
  if (ratio >= 0.85) return "bg-emerald-400";
  if (ratio >= 0.7) return "bg-teal-400";
  if (ratio >= 0.55) return "bg-amber-400";
  if (ratio >= 0.4) return "bg-orange-400";
  return "bg-rose-400";
}

function ConfidenceBadge({ confidence }: { confidence: NonNullable<ScoreResult["confidence"]> }) {
  const tone =
    confidence.tier === "HIGH"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : confidence.tier === "MEDIUM"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  return (
    <span
      className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold", tone)}
      title={[
        `Reliability ${confidence.tier} — the score deserves to be read as ${confidence.lower}–${confidence.upper}.`,
        `Evidence coverage: ${confidence.coveragePct !== null ? `${confidence.coveragePct}%` : "—"}.`,
        "Why the interval is this wide:",
        ...confidence.factors.map((f) => `· ${f}`),
        "The conservative floor (lower bound) is what a careful ranking sorts by — it can only be gamed by gathering more evidence.",
      ].join("\n")}
    >
      ±{confidence.halfWidth} {confidence.tier}
    </span>
  );
}

export function Scorecard({
  title,
  score,
  accent,
  totalLabel = "/100",
}: {
  title: string;
  score: ScoreResult;
  accent: string;
  totalLabel?: string;
}) {
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-term-fg">{title}</h3>
          <div className="mt-1 flex items-baseline gap-2">
            <span className={cn("font-mono text-18 font-bold tabular-nums", scoreTone(score.total))}>
              {score.total}
            </span>
            <span className="text-sm text-term-faint">{totalLabel}</span>
            <span className={cn("rounded-md border px-2 py-1 text-13 font-medium", scoreBg(score.total))}>
              {score.grade}
            </span>
            {score.confidence && <ConfidenceBadge confidence={score.confidence} />}
          </div>
          {score.confidence && (
            <div className="mt-1 text-12 text-term-faint">
              read as {score.confidence.lower}–{score.confidence.upper} · conservative floor {score.confidence.lower}
            </div>
          )}
        </div>
        <div className={cn("rounded-md border px-3 py-2 text-13 font-mono", accent)}>
          {title === "Defensive Strength Score"
            ? "Defensive-strength lens: safety first, price second"
            : "Business quality, independent of price"}
        </div>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-term-muted">{score.summary}</p>

      <div className="mt-4 space-y-3">
        {score.components.map((c) => {
          const ratio = c.max > 0 ? c.score / c.max : 0;
          return (
            <div key={c.key} className="rounded-md border border-term-border/80 bg-term-bg/50 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-term-fg">{c.label}</span>
                <span className="font-mono text-xs tabular-nums text-term-muted">
                  {c.max > 0 ? (
                    <>
                      <span className={cn(ratio >= 0.55 ? "text-term-fg" : "text-amber-700 dark:text-amber-300")}>{c.score}</span>
                      <span className="text-term-faint"> / {c.max}</span>
                    </>
                  ) : (
                    <span className="text-term-faint">not applicable</span>
                  )}
                </span>
              </div>
              {c.max > 0 && (
                <div className="mt-2">
                  <ScoreBar score={c.score} max={c.max} toneClass={barTone(ratio)} />
                </div>
              )}
              <WhyExpander why={c.why} evidence={c.evidence} missing={c.missing} />
            </div>
          );
        })}
      </div>

      {score.missingData.length > 0 && (
        <p className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-13 leading-relaxed text-amber-800/90 dark:text-amber-200/90">
          Data gaps affected scoring: {score.missingData.join(" · ")}. Weights were renormalised over available
          metrics — nothing was estimated.
        </p>
      )}
    </div>
  );
}
