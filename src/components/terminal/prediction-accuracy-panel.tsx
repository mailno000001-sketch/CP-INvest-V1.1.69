"use client";

import * as React from "react";
import { coinFlipBandPct } from "@/lib/engine/prediction-accuracy";
import type { ErrorTaxonomyTag } from "@/lib/engine/error-taxonomy";
import { confidenceBucketLabel } from "@/lib/engine/self-learning-weights";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { FeatureDriftCard } from "./wave-b-panels";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  AlertCircle,
  RefreshCw,
  Target,
  ShieldCheck,
  Crosshair,
  GraduationCap,
  Loader2,
  Scale,
  ListChecks,
} from "lucide-react";
import type { AccuracyResponse, EvidenceResponse } from "./prediction-accuracy-types";
import { fmtPct, fmtRate, coinBandNote, learnVerdictOf } from "./prediction-accuracy-helpers";
import {
  LiveCallsSection,
  LeagueSection,
  CalibrationSection,
  HonestySection,
  EvidenceSection,
  WalkForwardSection,
} from "./prediction-accuracy-sections";

export function PredictionAccuracyPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<AccuracyResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [learning, setLearning] = React.useState(false);

  const [evidence, setEvidence] = React.useState<EvidenceResponse | null>(null);
  const [evidenceNote, setEvidenceNote] = React.useState<string | null>(null);
  const [learningEvidence, setLearningEvidence] = React.useState(false);

  const [learningConfidence, setLearningConfidence] = React.useState(false);
  const [learningBands, setLearningBands] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setEvidenceNote(null);
    try {

      const [res, evRes] = await Promise.all([
        fetch("/api/prediction-accuracy"),
        fetch("/api/score-evidence").catch(() => null),
      ]);
      const json = (await res.json()) as AccuracyResponse;
      if (!res.ok) {
        setError(json.error ?? "The accuracy ledger could not be read.");
        return;
      }
      setData(json);
      if (evRes != null && evRes.ok) {
        try {
          setEvidence((await evRes.json()) as EvidenceResponse);
        } catch {
          setEvidence(null);
          setEvidenceNote("The score-evidence study could not be parsed — the scoreboard above is unaffected.");
        }
      } else {
        setEvidence(null);
        setEvidenceNote("The score-evidence study could not be read right now — the scoreboard above is unaffected.");
      }
    } catch {
      setError("The accuracy ledger could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const learn = React.useCallback(async () => {
    setLearning(true);
    try {
      const res = await fetch("/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn" }),
      });
      const json = (await res.json()) as {
        learned?: boolean;
        reason?: string;
        error?: string;
        summary?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "The learn pass failed — try again in a moment.");
      } else if (json.learned) {
        toast.success(json.summary ?? "Lesson applied.");
      } else {
        toast(json.reason ?? "Nothing to learn from yet.");
      }
      await load();
    } catch {
      toast.error("The learn pass could not run — the local request failed. Try again in a moment.");
    } finally {
      setLearning(false);
    }
  }, [load]);

  const learnEvidence = React.useCallback(async () => {
    setLearningEvidence(true);
    try {
      const res = await fetch("/api/score-evidence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn" }),
      });
      const json = (await res.json()) as {
        learned?: boolean;
        reason?: string;
        error?: string;
        summary?: string;
        mastersWritten?: number;
      };
      if (!res.ok) {
        toast.error(json.error ?? "The evidence learn pass failed — try again in a moment.");
      } else if (json.learned) {
        toast.success(
          json.summary ??
            `Master evidence written for ${json.mastersWritten ?? 0} master(s) — the evidence-weighted consensus is live.`,
        );
      } else {
        toast(json.reason ?? "Nothing to learn from yet — the score snapshots need matured evidence first.");
      }
      await load();
    } catch {
      toast.error("The evidence learn pass could not run — the local request failed. Try again in a moment.");
    } finally {
      setLearningEvidence(false);
    }
  }, [load]);

  const learnConfidence = React.useCallback(async () => {
    setLearningConfidence(true);
    try {
      const res = await fetch("/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-confidence" }),
      });
      const json = (await res.json()) as {
        learned?: boolean;
        reason?: string;
        error?: string;
        summary?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "The confidence learn pass failed — try again in a moment.");
      } else if (json.learned) {
        toast.success(json.summary ?? "Confidence blend written.");
      } else {
        toast(json.reason ?? "Nothing to learn from yet — the buckets need matured calls first.");
      }
      await load();
    } catch {
      toast.error("The confidence learn pass could not run — the local request failed. Try again in a moment.");
    } finally {
      setLearningConfidence(false);
    }
  }, [load]);

  const learnBands = React.useCallback(async () => {
    setLearningBands(true);
    try {
      const res = await fetch("/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bands" }),
      });
      const json = (await res.json()) as {
        learned?: boolean;
        reason?: string;
        error?: string;
        summary?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "The band learn pass failed — try again in a moment.");
      } else if (json.learned) {
        toast.success(json.summary ?? "Band calibration written.");
      } else {
        toast(json.reason ?? "Nothing to calibrate yet — the tiers need matured bands first.");
      }
      await load();
    } catch {
      toast.error("The band learn pass could not run — the local request failed. Try again in a moment.");
    } finally {
      setLearningBands(false);
    }
  }, [load]);

  const nowMs = Date.now();

  return (
    <div className={cn("space-y-4", className)}>
      <SectionCard
        title="Prediction Scoreboard — every live call, measured"
        subtitle="the terminal's own predictions, scored against what actually happened — stored locally, nothing fetched"
        num={null}
      >
        {loading && <SkeletonRows rows={4} ariaLabel="Loading the prediction scoreboard" />}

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

        {!loading && !error && data && (
          <>
            {data.ledger.empty ? (
              <div className="rounded-md border border-term-border bg-term-inset p-4">
                <p className="text-13 leading-relaxed text-term-muted">
                  The ledger is empty right now. It starts filling as predictions mature — every PREDICT 12M run stores a
                  dated snapshot of its base/bear/bull call, and the first 3-month checkpoint lands 3 months after the
                  first stored prediction. Until then there is honestly nothing to score, and no number is invented to
                  fill this table.
                </p>
              </div>
            ) : (
              <p className="text-13 leading-relaxed text-term-muted">{data.ledger.overallVerdict}</p>
            )}

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-160 text-xs">
                <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                  <tr>
                    <th className="px-2 py-3 font-medium">Checkpoint</th>
                    <th className="px-2 py-3 text-right font-medium">Scored</th>
                    <th className="px-2 py-3 text-right font-medium"><span title="PRIMARY: the share of scored cases where the stock's realized move beat the market (NIFTYBEES) over the same window — the value-added test (a +10% call in a +20% market is a miss). The absolute direction rate rides beside it; hover for the coin-flip noise band.">Beat market</span></th>
                    <th className="px-2 py-3 text-right font-medium"><span title="Average size of the miss: mean |realized − predicted| in percentage points.">Avg miss</span></th>
                    <th className="px-2 py-3 text-right font-medium"><span title="Share of scored cases where the actual move landed inside the predicted bear–bull band.">Band coverage</span></th>
                    <th className="px-2 py-3 text-right font-medium">Maturing</th>
                    <th className="px-2 py-3 text-right font-medium">No price</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ledger.checkpoints.map((c) => {
                    const excessBandNote = coinBandNote(c.excessHitRatePct, c.excessEvaluated);
                    const absBandNote = coinBandNote(c.directionHitRatePct, c.evaluated);
                    return (
                      <tr key={c.checkpointMonths} className="border-t border-term-border/60">
                        <td className="px-2 py-3 font-mono text-term-muted">{c.checkpointMonths} months</td>
                        <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{c.evaluated}</td>
                        <td className={cn("px-2 py-3 text-right font-mono tabular-nums", c.excessHitRatePct == null ? "text-term-faint" : c.excessHitRatePct >= 55 ? "text-emerald-700 dark:text-emerald-300" : c.excessHitRatePct < 45 ? "text-rose-700 dark:text-rose-300" : "text-term-fg")}>
                          {c.excessHitRatePct != null ? (
                            <span title={excessBandNote ?? undefined}>
                              {fmtRate(c.excessHitRatePct)} ({c.excessHitCount}/{c.excessEvaluated})
                              <span className="text-term-faint"> · abs {fmtRate(c.directionHitRatePct ?? 0)} ({c.hitCount}/{c.evaluated})</span>
                            </span>
                          ) : c.directionHitRatePct != null ? (
                            <span title={absBandNote ?? undefined}>
                              {fmtRate(c.directionHitRatePct)} ({c.hitCount}/{c.evaluated})
                              <span className="text-term-faint"> · no benchmark</span>
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">
                          {c.meanAbsErrorPct == null ? "—" : `${c.meanAbsErrorPct.toFixed(1)}pp`}
                        </td>
                        <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmtRate(c.bandCoveragePct)}</td>
                        <td className="px-2 py-3 text-right font-mono tabular-nums text-term-faint">{c.pending}</td>
                        <td className="px-2 py-3 text-right font-mono tabular-nums text-term-faint" title="Matured checkpoints with no resolvable stored price — counted, never guessed.">
                          {c.unresolvable}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-12 text-term-faint">
              <span className="flex items-center gap-1"><Target className="h-4 w-4" /> beat-market = realized beat NIFTYBEES over the same window (the primary verdict)</span>
              <span className="flex items-center gap-1"><Crosshair className="h-4 w-4" /> band = realized inside bear–bull</span>
              <span className="flex items-center gap-1"><ShieldCheck className="h-4 w-4" /> {data.read.note}</span>
            </div>
            {data.ledger.checkpoints.some((c) => c.evaluated > 0) && (
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                Coin-flip 95% noise bands:{" "}
                {data.ledger.checkpoints
                  .filter((c) => c.evaluated > 0)
                  .map((c) => {
                    const band = coinFlipBandPct(c.evaluated);
                    return `${c.checkpointMonths}m ±${band != null ? band.toFixed(1) : "—"}pp (n=${c.evaluated})`;
                  })
                  .join(" · ")}{" "}
                — 60% over n=20 is not yet skill.
              </p>
            )}
            {data.ledger.brierSkillScore != null && (
              <p className="mt-1 text-12 leading-relaxed text-term-faint">{data.ledger.brierSkillScore.note}</p>
            )}
            {data.ledger.logScore != null && (
              <p
                className="mt-1 text-12 leading-relaxed text-term-faint"
                title="The mean log score — −[y·ln p + (1−y)·ln(1−p)] averaged over the matured banded outcomes, the only strictly proper LOCAL scoring rule: confident wrongness is punished exponentially, not quadratically. Lower is better; ln 2 ≈ 0.6931 is the always-0.5 coin."
              >
                Log score {data.ledger.logScore.meanLogScore.toFixed(4)} over n={data.ledger.logScore.n} matured banded
                outcome{data.ledger.logScore.n === 1 ? "" : "s"} — ln 2 = 0.6931 is the coin flip; lower is better.
              </p>
            )}
            {data.sprt != null && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded-md border px-2 py-1 font-mono text-11 font-semibold tabular-nums",
                    data.sprt.state === "REJECT_H0"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : data.sprt.state === "ACCEPT_H0"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  )}
                  title={data.sprt.note}
                >
                  SPRT {data.sprt.state === "REJECT_H0" ? "league degraded — recalibrate" : data.sprt.state === "ACCEPT_H0" ? "healthy" : "monitoring continues"}
                </span>
                <span
                  className="font-mono text-11 tabular-nums text-term-muted"
                  title={`Wald's sequential probability ratio test on the overall direction-hit sequence (every matured evaluated checkpoint pair): LLR = ${data.sprt.logLikelihoodRatio.toFixed(4)} against the boundaries [${data.sprt.lowerBoundary.toFixed(4)}, ${data.sprt.upperBoundary.toFixed(4)}] — the miss evidence accumulates toward REJECT, the hit evidence toward ACCEPT.`}
                >
                  {data.sprt.hits}/{data.sprt.n} hits · LLR {data.sprt.logLikelihoodRatio.toFixed(3)}
                </span>
              </div>
            )}
            {data.ledger.crps != null && (
              <p
                className="mt-1 text-12 leading-relaxed text-term-faint"
                title="CRPS — the continuously ranked probability score of the stored bear/base/bull band read as a weighted (25/50/25%) empirical distribution against the realized move. Lower is better; the skill score compares it with the always-base point forecast (0 = the band added nothing beyond the point call, positive = the distributional shape helped)."
              >
                CRPS {data.ledger.crps.meanCrps.toFixed(1)}
                {data.ledger.crps.skillScore != null
                  ? ` (skill vs always-base: ${(data.ledger.crps.skillScore * 100).toFixed(0)}%)`
                  : " (skill vs always-base: n/a — the naive benchmark was already perfect)"}{" "}
                over n={data.ledger.crps.n} banded matured pair{data.ledger.crps.n === 1 ? "" : "s"} — v1.9.4 (Round-4 R4-2d).
              </p>
            )}

            {data.ledger.byConfidence.length > 0 && (
              <div className="mt-4">
                <h4 className="text-12 font-medium uppercase tracking-wider text-term-faint">Confidence calibration (all checkpoints combined)</h4>
                <div className="mt-2 flex flex-wrap gap-2">
                  {data.ledger.byConfidence.map((t) => {
                    const tierExcessN = t.checkpoints.reduce((s, c) => s + c.excessEvaluated, 0);
                    const tierBandNote = coinBandNote(t.excessHitRatePctAll, tierExcessN);
                    return (
                      <Badge
                        key={t.confidence}
                        className={cn(
                          t.confidence === "HIGH"
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : t.confidence === "MEDIUM"
                              ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                              : "border-term-border-strong bg-term-inset text-term-muted",
                        )}
                        title={`${tierBandNote ?? "no excess verdict yet for this tier"} · ${t.totalSnapshots} stored snapshots of this tier`}
                      >
                        {t.confidence}:{" "}
                        {t.excessHitRatePctAll != null
                          ? `beat-mkt ${fmtRate(t.excessHitRatePctAll)} · abs ${fmtRate(t.directionHitRatePctAll ?? 0)}`
                          : t.directionHitRatePctAll == null
                            ? "not scoreable yet"
                            : `abs ${fmtRate(t.directionHitRatePctAll)} (no benchmark)`}{" "}
                        · {t.totalSnapshots} stored
                      </Badge>
                    );
                  })}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  The tiers should separate — HIGH above LOW. If they do not, the confidence labels are over-claiming and
                  the prediction stack needs recalibration.
                </p>
              </div>
            )}

            {data.ledger.notes.length > 0 && (
              <ul className="mt-3 max-h-44 space-y-1 overflow-y-auto">
                {data.ledger.notes.map((n) => (
                  <li key={n} className="text-12 leading-relaxed text-term-faint">
                    — {n}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </SectionCard>

      {!loading && !error && data && (
        <>
          {data.liveCalls.length > 0 && (
            <LiveCallsSection data={data} nowMs={nowMs} />
          )}

          <LeagueSection data={data} />

          {data.grinold?.panel != null && (
            <SectionCard
              title="Grinold — IC × √breadth"
              subtitle="the fundamental law of active management: expected information ratio = information coefficient × √(independent calls per year)"
            >
              <div className="flex flex-wrap gap-2">
                <Badge
                  className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                  title={`The Spearman rank correlation of forecast (the stored base %) vs realized (the 12-month verdict) over the pooled matured scored calls of every league method — n=${data.grinold.n}.`}
                >
                  IC {data.grinold.ic != null ? data.grinold.ic.toFixed(3) : "—"}
                </Badge>
                <Badge
                  className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                  title={`Matured scored 12-month calls per calendar year — n=${data.grinold.n} over ${data.grinold.distinctYears} distinct call year${data.grinold.distinctYears === 1 ? "" : "s"}. The law rewards INDEPENDENT judgments only: correlated calls shrink the effective breadth.`}
                >
                  breadth {data.grinold.breadth != null ? data.grinold.breadth.toFixed(1) : "—"}/yr
                </Badge>
                <Badge
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  title="IC × √breadth — the law's expected information ratio (the active return the IC and the call rate justify)."
                >
                  expected IR {data.grinold.panel.expectedIr.toFixed(2)}
                </Badge>
              </div>
              <p className="mt-2 text-13 leading-relaxed text-term-muted">{data.grinold.panel.interpretation}</p>
              {data.grinold.icCI != null && (
                <p className="mt-1 text-12 leading-relaxed text-term-faint">{data.grinold.icCI.note}</p>
              )}
            </SectionCard>
          )}

          <CalibrationSection data={data} />

          <HonestySection data={data} />

          <SectionCard
            title="Learned weights"
            subtitle="the ledger's verdicts adjust each factor's emphasis — every weight capped inside [0.50, 1.50], versioned, logged, never silent"
          >
            <div className="flex flex-wrap items-center gap-3">
              {data.weights.current ? (
                <>
                  <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">
                    Weights v{data.weights.current.version} — {data.weights.current.stats.factorsAdjusted} factor(s) adjusted
                  </Badge>
                  <span className="text-12 text-term-faint">
                    learned from {data.weights.current.stats.evaluatedSnapshots} evaluated snapshot(s) · updated{" "}
                    {new Date(data.weights.current.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                </>
              ) : (
                <span className="text-13 leading-relaxed text-term-muted">
                  No learned weights yet — the ledger needs matured checkpoints before the first lesson.
                </span>
              )}
              <button
                type="button"
                onClick={() => void learn()}
                disabled={learning}
                className="ml-auto flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-xs font-semibold text-teal-700 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
              >
                {learning ? <Loader2 className="h-4 w-4 animate-spin" /> : <GraduationCap className="h-4 w-4" />}
                {learning ? "Learning…" : "Learn from ledger"}
              </button>
            </div>
            <p className="mt-2 text-13 leading-relaxed text-term-muted">
              Weight learning: <span className="font-semibold">70% train / 30% hold-out promote gate</span> — a weight set
              is promoted only when the hold-out leg agrees. The gate&rsquo;s own verdict, not a curve fit.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {data.weights.lastLog ? (
                <>
                  {(() => {
                    const verdict = learnVerdictOf(data.weights.lastLog.summary);
                    return (
                      <span
                        className={cn(
                          "rounded-md border px-2 py-1 font-mono text-11 font-semibold",
                          verdict === "PROMOTED"
                            ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                            : verdict === "HELD"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : "border-term-border-strong bg-term-inset text-term-muted",
                        )}
                        title={data.weights.lastLog.summary}
                      >
                        Last learn {new Date(data.weights.lastLog.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {verdict ?? "—"}
                      </span>
                    );
                  })()}
                  <span className="text-12 text-term-faint">
                    ran {new Date(data.weights.lastLog.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (log
                    v{data.weights.lastLog.toVersion}) — verdict parsed from the log&rsquo;s own decision line; “—” when it carries none
                  </span>
                </>
              ) : (
                <span className="text-12 text-term-faint">
                  Last learn — (no learn log recorded yet; the promote verdict is never guessed)
                </span>
              )}
            </div>
            {data.weights.lastLog && (
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                Last lesson (v{data.weights.lastLog.toVersion},{" "}
                {new Date(data.weights.lastLog.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                ): {data.weights.lastLog.summary}
              </p>
            )}
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              Each pass re-derives every stored call&rsquo;s factor table from its saved driver echo, measures each
              factor&rsquo;s direction agreement with the realized 12-month move, and nudges that factor&rsquo;s weight by
              its agreement rate — never more than ±0.25 per pass and always inside [0.50, 1.50]. Predictions apply the
              current weight set automatically once one exists; every pass is kept in the learn log.
            </p>
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              v4.26.0: the learn pass now proves itself BEFORE going live — weights are trained on the older 70% of
              matured calls and must hold up on the newer 30% hold-out; a lesson that does not beat the unlearned
              baseline on the hold-out is recorded but NOT promoted.
            </p>
          </SectionCard>

          <SectionCard
            title="Learned calibration — confidence from the ledger, bands from the coverage"
            subtitle="the ledger's own measurements grade the confidence tier and re-learn the band widths — every rate and multiplier carries its sample count, nothing moves below the floors"
          >
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void learnConfidence()}
                disabled={learningConfidence}
                className="flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-xs font-semibold text-teal-700 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
              >
                {learningConfidence ? <Loader2 className="h-4 w-4 animate-spin" /> : <Target className="h-4 w-4" />}
                {learningConfidence ? "Learning confidence…" : "Learn confidence"}
              </button>
              <button
                type="button"
                onClick={() => void learnBands()}
                disabled={learningBands}
                className="flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-xs font-semibold text-teal-700 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
              >
                {learningBands ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crosshair className="h-4 w-4" />}
                {learningBands ? "Learning bands…" : "Learn bands"}
              </button>
            </div>

            {data.confidenceBlendStore && data.confidenceBlendStore.buckets.length > 0 ? (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">
                    Confidence blend v{data.confidenceBlendStore.version} — {data.confidenceBlendStore.stats.bucketsWritten} bucket rate{data.confidenceBlendStore.stats.bucketsWritten === 1 ? "" : "s"}
                  </Badge>
                  <span className="text-12 text-term-faint">
                    measured from {data.confidenceBlendStore.stats.evaluatedSnapshots} matured call{data.confidenceBlendStore.stats.evaluatedSnapshots === 1 ? "" : "s"} · signal {data.confidenceBlendStore.stats.signal} · updated{" "}
                    {new Date(data.confidenceBlendStore.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.confidenceBlendStore.buckets.map((b) => {
                    const label = confidenceBucketLabel(b.sector, b.sizeBucket);
                    const strong = b.hitRatePct >= 65;
                    const weak = b.hitRatePct <= 35;
                    return (
                      <Badge
                        key={label}
                        className={cn(
                          strong
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : weak
                              ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                              : "border-term-border-strong bg-term-inset text-term-muted",
                        )}
                        title={`${label}: the bucket's own measured beat-market rate, shrunk toward the 50% coin by n/(n+20) — ≥ 65% upgrades a prediction's confidence tier one notch, ≤ 35% downgrades it (n ≥ 10 before anything moves)`}
                      >
                        {label}: {fmtRate(b.hitRatePct)} (n={b.n})
                      </Badge>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-13 leading-relaxed text-term-muted">
                No confidence blend yet — the ledger needs 10+ matured calls in one sector×size bucket before any rate
                exists. Until then the driver-count tier alone sets HIGH/MEDIUM/LOW, honestly.
              </p>
            )}

            {data.bandCalibrationStore && data.bandCalibrationStore.tiers.some((t) => t.n > 0) ? (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">
                    Band calibration v{data.bandCalibrationStore.version} — {data.bandCalibrationStore.stats.tiersLearned} of 3 tier{data.bandCalibrationStore.stats.tiersLearned === 1 ? "" : "s"} learned
                  </Badge>
                  <span className="text-12 text-term-faint">
                    from {data.bandCalibrationStore.stats.evaluatedSnapshots} matured band{data.bandCalibrationStore.stats.evaluatedSnapshots === 1 ? "" : "s"} · target 66.7% coverage · updated{" "}
                    {new Date(data.bandCalibrationStore.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.bandCalibrationStore.tiers.map((t) => (
                    <Badge
                      key={t.tier}
                      className={cn(
                        t.multiplier > 1
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : t.multiplier < 1
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-term-border-strong bg-term-inset text-term-muted",
                      )}
                      title={`${t.tier} tier: covered ${t.coveragePct.toFixed(1)}% of its ${t.n} matured bands vs the 2/3 target — learned multiplier ×${t.multiplier.toFixed(2)} on the base half-width (a tier needs 10+ matured bands; the 60%/yr hard cap still rules)`}
                    >
                      {t.tier}: ×{t.multiplier.toFixed(2)} ({t.coveragePct.toFixed(0)}% of {t.n})
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-13 leading-relaxed text-term-muted">
                No band calibration yet — a confidence tier needs 10+ matured bands before its base half-width is
                re-learned. Until then the fixed 15/18/24 tiers stand, honestly.
              </p>
            )}

            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              Learn confidence measures each sector×size bucket&rsquo;s own beat-market rate (excess, with the absolute
              direction fallback named) and shrinks it toward the 50% coin by n/(n+20) — a bucket at ≥ 65% upgrades a
              prediction&rsquo;s confidence tier ONE notch, ≤ 35% downgrades it; the tripwire lock is never unlocked, and
              the driver-count tier is the start, the ledger has the last word. Learn bands measures each tier&rsquo;s
              actual band coverage (bear ≤ realized ≤ bull) and scales the base half-width by
              clamp(√(66.7/coverage), 0.75, 1.35) — the widths become learned, not assumed.
            </p>
          </SectionCard>

          <SectionCard
            title="When we miss, why — the error taxonomy"
            subtitle="every graded call tagged with its failure mode: right business/wrong stock shows up here, not in the hit rate"
          >
            {data.taxonomyCounts && Object.keys(data.taxonomyCounts).length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["ON_TARGET", "On target", "the realized move landed inside the honest band"],
                    ["WRONG_DIRECTION", "Wrong direction", "the call pointed the wrong way from the start"],
                    ["EARNINGS_MISS", "Earnings miss", "the business leg carried the call and the business disappointed"],
                    ["MULTIPLE_DERATE", "Multiple de-rate", "the business was fine — the multiple collapsed (right company, wrong stock)"],
                    ["BAND_BREACH_UP", "Breach ↑", "the upside outran even the bull band"],
                    ["BAND_BREACH_DOWN", "Breach ↓", "the downside broke the bear band"],
                    ["NO_BASIS", "No basis", "no band was stored to judge against"],
                  ] as [ErrorTaxonomyTag, string, string][]
                )
                  .filter(([tag]) => (data.taxonomyCounts?.[tag] ?? 0) > 0)
                  .map(([tag, label, meaning]) => (
                    <div key={tag} className="flex items-start gap-2 rounded-md border border-term-border bg-term-inset p-3">
                      <ListChecks className="mt-1 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
                      <div className="min-w-0">
                        <p className="text-13 font-semibold text-term-fg">
                          {label} <span className="font-mono tabular-nums text-term-muted">× {data.taxonomyCounts?.[tag]}</span>
                        </p>
                        <p className="text-12 leading-relaxed text-term-faint">{meaning}</p>
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-13 leading-relaxed text-term-muted">
                No graded calls yet — the taxonomy fills as predictions mature. Each miss gets its failure mode, so the
                pattern (not just the count) becomes visible.
              </p>
            )}
          </SectionCard>

          <SectionCard
            title="Is the whole book optimistic? — the cross-sectional audit"
            subtitle="the market-level question per-stock grading can never ask: does the average open call sit far above the market's own expectation?"
          >
            {data.crossSection ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    className={
                      data.crossSection.flag
                        ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    }
                  >
                    <Scale className="mr-1 h-3 w-3" aria-hidden />
                    {data.crossSection.verdict}
                  </Badge>
                  <span className="text-13 text-term-muted">
                    {data.crossSection.count} open call(s) · mean base{" "}
                    <span className="font-mono tabular-nums text-term-fg">{fmtPct(data.crossSection.meanBasePct)}</span> vs
                    anchor <span className="font-mono tabular-nums text-term-fg">{fmtPct(data.crossSection.anchorPct)}</span> —
                    excess <span className={cn("font-mono tabular-nums", data.crossSection.flag ? "text-rose-700 dark:text-rose-300" : "text-term-fg")}>{fmtPct(data.crossSection.excessPp)}pp</span>
                  </span>
                </div>
                <p className="text-12 leading-relaxed text-term-faint">
                  Median {fmtPct(data.crossSection.medianBasePct)} · 90th percentile {fmtPct(data.crossSection.p90BasePct)} ·
                  anchor source: {data.crossSection.anchorSource}. {data.crossSection.note}
                </p>
              </div>
            ) : (
              <p className="text-13 leading-relaxed text-term-muted">
                No open 12-month calls right now — the audit runs whenever live calls are awaiting their verdict.
              </p>
            )}
          </SectionCard>

          <EvidenceSection
            evidence={evidence}
            evidenceNote={evidenceNote}
            learningEvidence={learningEvidence}
            learnEvidence={learnEvidence}
          />

          <SectionCard
            title="Walk-forward reconstruction — unlock the ledger today"
            subtitle="instead of waiting a year for live calls to mature, rebuild what the engine WOULD have said at each past month-end, using only data knowable then"
          >
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-11 font-semibold text-amber-700 dark:text-amber-300">
                RECONSTRUCTED — OUT-OF-SAMPLE
              </span>
              <span className="text-12 text-term-faint">
                PIT-disciplined (45-day SEBI lag) · restated-fundamentals caveats apply
              </span>
            </div>
            <WalkForwardSection onDone={load} />
          </SectionCard>

          <FeatureDriftCard />
        </>
      )}
    </div>
  );
}
