"use client";

import * as React from "react";
import type { CalibrationCurve, MethodLeagueRow } from "@/lib/engine/prediction-accuracy";
import { SectionCard, Badge } from "./ui-bits";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Trophy, Loader2, FlaskConical, AlertCircle, History } from "lucide-react";
import type { AccuracyResponse, EvidenceResponse, EvidenceResult, LeagueRowX } from "./prediction-accuracy-types";
import {
  fmtPct,
  fmtRate,
  coinBandNote,
  leagueClassOf,
  methodChip,
  callStatus,
  ageLabel,
  pitShapeChip,
  mzBiasRead,
} from "./prediction-accuracy-helpers";

function CalibrationSvg({ deciles }: { deciles: CalibrationCurve["deciles"] }) {
  const populated = deciles.filter((d) => d.n > 0 && d.predictedMeanPct != null && d.realizedMeanPct != null);
  if (populated.length === 0) return null;
  const values = populated.flatMap((d) => [d.predictedMeanPct!, d.realizedMeanPct!]);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < 1) {
    const mid = (max + min) / 2;
    min = mid - 0.5;
    max = mid + 0.5;
  }
  const pad = (max - min) * 0.1;
  min -= pad;
  max += pad;

  const W = 360;
  const H = 210;
  const L = 46;
  const R = 14;
  const T = 12;
  const B = 34;
  const px = (v: number): number => L + ((v - min) / (max - min)) * (W - L - R);
  const py = (v: number): number => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const tick = (v: number): string => `${Math.round(v)}%`;
  const mid = (min + max) / 2;
  const ticks: Array<{ x: number; y: number; label: string; axis: "x" | "y" }> = [
    { x: px(min), y: H - B + 12, label: tick(min), axis: "x" },
    { x: px(mid), y: H - B + 12, label: tick(mid), axis: "x" },
    { x: px(max), y: H - B + 12, label: tick(max), axis: "x" },
    { x: L - 6, y: py(min), label: tick(min), axis: "y" },
    { x: L - 6, y: py(mid), label: tick(mid), axis: "y" },
    { x: L - 6, y: py(max), label: tick(max), axis: "y" },
  ];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Calibration curve: predicted mean versus realized mean per decile, with the 45-degree reference line"
      className="w-full max-w-105 text-term-faint"
    >
      <line x1={px(min)} y1={py(min)} x2={px(max)} y2={py(max)} stroke="currentColor" strokeWidth={1} strokeDasharray="4 4" />
      <line x1={L} y1={T} x2={L} y2={H - B} stroke="currentColor" strokeWidth={1} />
      <line x1={L} y1={H - B} x2={W - R} y2={H - B} stroke="currentColor" strokeWidth={1} />
      {ticks.map((t, i) => (
        <text
          key={i}
          x={t.x}
          y={t.y}
          fontSize={9}
          textAnchor={t.axis === "x" ? "middle" : "end"}
          dominantBaseline={t.axis === "y" ? "middle" : "hanging"}
          fill="currentColor"
        >
          {t.label}
        </text>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} fontSize={9.5} textAnchor="middle" fill="currentColor">predicted mean %</text>
      <text x={10} y={(T + H - B) / 2} fontSize={9.5} textAnchor="middle" transform={`rotate(-90 10 ${(T + H - B) / 2})`} fill="currentColor">realized mean %</text>
      {populated.map((d) => (
        <circle key={d.decile} cx={px(d.predictedMeanPct!)} cy={py(d.realizedMeanPct!)} r={3.5} className="fill-chart-1">
          <title>{`decile ${d.decile}: predicted ${d.predictedMeanPct!.toFixed(1)}% · realized ${d.realizedMeanPct!.toFixed(1)}% · n=${d.n}`}</title>
        </circle>
      ))}
    </svg>
  );
}

export function LiveCallsSection({ data, nowMs }: { data: AccuracyResponse; nowMs: number }) {
  return (
            <SectionCard
              title="Live calls"
              subtitle={`the latest stored snapshot per ticker and method — ${data.liveCalls.length} live call(s), realized moves fill in as checkpoints mature`}
            >
              <div className="max-h-96 overflow-auto scrollbar">
                <table className="w-full min-w-190 text-xs">
                  <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                    <tr>
                      <th className="px-2 py-3 font-medium">Ticker</th>
                      <th className="px-2 py-3 font-medium">Method</th>
                      <th className="px-2 py-3 font-medium">Stored</th>
                      <th className="px-2 py-3 text-right font-medium">Age</th>
                      <th className="px-2 py-3 text-right font-medium">Price then ₹</th>
                      <th className="px-2 py-3 text-right font-medium">Predicted base</th>
                      <th className="px-2 py-3 text-right font-medium" title="The latest close stored locally for this ticker.">Latest close ₹</th>
                      <th className="px-2 py-3 text-right font-medium" title="Realized 12-month move when the checkpoint matured; otherwise the move so far (latest stored close vs the price at prediction).">Now vs predicted</th>
                      <th className="px-2 py-3 font-medium">12m verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.liveCalls.map((s) => {
                      const chip = methodChip(s.method);
                      const status = callStatus(s, nowMs);
                      const latestClose = data.latestCloses?.[s.ticker] ?? null;
                      const soFar =
                        !s.refused && latestClose != null && s.priceAtPrediction != null && s.priceAtPrediction > 0
                          ? (latestClose / s.priceAtPrediction - 1) * 100
                          : null;
                      return (
                        <tr key={`${s.ticker}-${s.method}`} className="border-t border-term-border/60">
                          <td className="px-2 py-3 font-mono text-term-fg">{s.ticker}</td>
                          <td className="px-2 py-3">
                            <Badge className={chip.className}>{chip.label}</Badge>
                          </td>
                          <td className="px-2 py-3 font-mono text-term-muted">{s.dateKey}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-faint">{ageLabel(s.createdAt, nowMs)}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">
                            {s.refused ? "—" : s.priceAtPrediction != null ? s.priceAtPrediction.toFixed(1) : "—"}
                          </td>
                          <td className={cn("px-2 py-3 text-right font-mono tabular-nums", (s.basePct ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                            {s.refused ? "no call" : fmtPct(s.basePct)}
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">
                            {latestClose != null ? latestClose.toFixed(1) : "—"}
                          </td>
                          <td className={cn("px-2 py-3 text-right font-mono tabular-nums", s.realizedPct12m != null ? (s.realizedPct12m >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300") : "text-term-faint")}>
                            {s.refused
                              ? "—"
                              : s.realizedPct12m != null
                                ? fmtPct(s.realizedPct12m)
                                : soFar != null
                                  ? `so far ${fmtPct(soFar)}`
                                  : "pending"}
                          </td>
                          <td className="px-2 py-3">
                            <Badge className={status.className} title="Direction verdict at the 12-month checkpoint (sign agreement; honest pending/unresolvable states — never guessed).">
                              {status.code}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                One row per ticker per method (re-runs on the same day update the same stored snapshot). &ldquo;So far&rdquo;
                is the latest stored close vs the price at prediction — an honest interim read, not a verdict; the verdict
                lands when the 12-month checkpoint matures.
              </p>
            </SectionCard>
  );
}

export function LeagueSection({ data }: { data: AccuracyResponse }) {
  return (
          <SectionCard
            title="Method league"
            subtitle="every stored method judged at 12/36/60-month checkpoints — the long checkpoints stay honestly pending for years"
          >
            {data.ledger.league.length === 0 ? (
              <p className="text-13 leading-relaxed text-term-muted">
                No scored methods yet — the league starts with the first stored prediction. Refused calls never enter the
                league (they made no call to rank).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-180 text-xs">
                  <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                    <tr>
                      <th className="px-2 py-3 font-medium">Method</th>
                      <th className="px-2 py-3 font-medium" title="U5: the evidence class this method's rows belong to — LIVE records vs the walk-forward reconstruction's out-of-sample backfill. Labelled per row, never blended.">Class</th>
                      <th className="px-2 py-3 text-right font-medium">Calls</th>
                      <th className="px-2 py-3 text-right font-medium"><span title="PRIMARY: the beat-market (excess) hit rate at the 12-month checkpoint — the share of matured calls whose realized move beat NIFTYBEES over the same window; the absolute direction rate rides beside it. Hover for the coin-flip noise band.">12m beat-mkt</span></th>
                      <th className="px-2 py-3 text-right font-medium"><span title="Beat-market hit rate at the 36-month checkpoint (the league's long legs mature over years).">36m</span></th>
                      <th className="px-2 py-3 text-right font-medium"><span title="Beat-market hit rate at the 60-month checkpoint.">60m</span></th>
                      <th className="px-2 py-3 text-right font-medium"><span title="Beat-market hit rate across all league checkpoints combined; the absolute direction rate rides beside it.">Overall</span></th>
                      <th className="px-2 py-3 text-right font-medium"><span title="Skill score 0–100: Brier (confidence-weighted direction) + band coverage + sharpness. Hover a value for the components.">Skill</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.ledger.league.map((mRaw: MethodLeagueRow) => {
                      const m = mRaw as LeagueRowX;
                      const cell = (months: 12 | 36 | 60) => {
                        const c = m.checkpoints.find((x) => x.months === months);
                        if (!c) return <span className="text-term-faint">—</span>;
                        if (c.excessHitRatePct != null) {
                          return (
                            <span
                              className={cn("font-mono tabular-nums", c.excessHitRatePct >= 55 ? "text-emerald-700 dark:text-emerald-300" : c.excessHitRatePct < 45 ? "text-rose-700 dark:text-rose-300" : "text-term-fg")}
                              title={coinBandNote(c.excessHitRatePct, c.excessEvaluated) ?? undefined}
                            >
                              {fmtRate(c.excessHitRatePct)} ({c.excessHitCount}/{c.excessEvaluated})
                              <span className="text-term-faint"> · abs {fmtRate(c.directionHitRatePct ?? 0)}</span>
                            </span>
                          );
                        }
                        if (c.directionHitRatePct != null) {
                          return (
                            <span
                              className={cn("font-mono tabular-nums", c.directionHitRatePct >= 55 ? "text-emerald-700 dark:text-emerald-300" : c.directionHitRatePct < 45 ? "text-rose-700 dark:text-rose-300" : "text-term-fg")}
                              title={coinBandNote(c.directionHitRatePct, c.evaluated) ?? undefined}
                            >
                              {fmtRate(c.directionHitRatePct)} ({c.hitCount}/{c.evaluated})
                              <span className="text-term-faint"> · no benchmark</span>
                            </span>
                          );
                        }
                        if (c.pending > 0) return <span className="text-term-faint italic">maturing</span>;
                        if (c.unresolvable > 0) return <span className="text-term-faint italic">no price</span>;
                        return <span className="text-term-faint">—</span>;
                      };
                      const overallBandNote = coinBandNote(m.overallExcessHitRatePct, m.checkpoints.reduce((s, c) => s + c.excessEvaluated, 0));
                      return (
                        <React.Fragment key={m.method}>
                          <tr className="border-t border-term-border/60">
                            <td className="px-2 py-3 text-term-fg">{m.label}</td>
                            <td className="px-2 py-3">
                              {(() => {
                                const cls = leagueClassOf(m.method);
                                return (
                                  <span className={cn("rounded-md border px-2 py-1 font-mono text-11 font-semibold", cls.className)} title={cls.title}>
                                    {cls.label}
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{m.snapshots}</td>
                            <td className="px-2 py-3 text-right">{cell(12)}</td>
                            <td className="px-2 py-3 text-right">{cell(36)}</td>
                            <td className="px-2 py-3 text-right">{cell(60)}</td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg" title={overallBandNote ?? undefined}>
                              {m.overallExcessHitRatePct != null
                                ? `${fmtRate(m.overallExcessHitRatePct)} · abs ${fmtRate(m.overallHitRatePct)}`
                                : m.overallHitRatePct != null
                                  ? `${fmtRate(m.overallHitRatePct)} (no benchmark)`
                                  : "—"}
                            </td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums">
                              {m.skill != null ? (
                                <span
                                  className={cn(m.skill.compositeSkill >= 60 ? "text-emerald-700 dark:text-emerald-300" : m.skill.compositeSkill < 40 ? "text-rose-700 dark:text-rose-300" : "text-term-fg")}
                                  title={`Brier ${(m.skill.brierScore ?? 0).toFixed(3)} · coverage ${(m.skill.bandCoverage * 100).toFixed(0)}% · sharpness ${(m.skill.sharpnessPct ?? 0).toFixed(1)}%/yr — ${m.skillNote ?? ""}`}
                                >
                                  {m.skill.compositeSkill}
                                </span>
                              ) : (
                                <span className="text-term-faint" title="Needs ≥5 matured calls for this method — never a score from noise.">—</span>
                              )}
                            </td>
                          </tr>
                          <tr className="border-t border-term-border/30">
                            <td colSpan={8} className="px-2 py-3 text-12 leading-relaxed text-term-faint">
                              <span className="inline-flex items-center gap-1"><Trophy className="h-3 w-3" /> {m.verdictLine}</span>
                              {m.mincerZarnowitz != null && (
                                <span className="mt-1 flex flex-wrap items-center gap-2">
                                  <span
                                    className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                                    title="Mincer–Zarnowitz intercept α — the joint-0 leg of the unbiasedness test (a non-zero α is a systematic level error before any scaling error is considered)."
                                  >
                                    MZ α {m.mincerZarnowitz.alpha >= 0 ? "+" : ""}{m.mincerZarnowitz.alpha.toFixed(2)}
                                  </span>
                                  <span
                                    className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                                    title="Mincer–Zarnowitz slope β — the exchange rate between promised and delivered returns (β = 1 is calibrated; β = 0.5 means every call should be shrunk toward zero by half)."
                                  >
                                    β {m.mincerZarnowitz.beta.toFixed(2)}
                                  </span>
                                  <span
                                    className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                                    title="The joint Wald test p-value of (α, β) = (0, 1) — χ²(2), the closed-form survival. p < 0.05 → BIASED."
                                  >
                                    p {m.mincerZarnowitz.jointP < 1e-4 && m.mincerZarnowitz.jointP > 0 ? m.mincerZarnowitz.jointP.toExponential(1) : m.mincerZarnowitz.jointP.toFixed(3)}
                                  </span>
                                  <Badge
                                    className={cn(
                                      m.mincerZarnowitz.verdict === "BIASED"
                                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                        : "border-term-border-strong bg-term-inset text-term-muted",
                                    )}
                                    title={`Mincer–Zarnowitz over n=${m.mincerZarnowitz.n} of this method's matured 12-month calls: realized = α + β·forecast, joint test (α=0 ∧ β=1). UNBIASED = the calls are calibrated in level AND scale; BIASED = the joint null is rejected at the 5% level.`}
                                  >
                                    {m.mincerZarnowitz.verdict}
                                    {mzBiasRead(m.mincerZarnowitz) != null ? ` — ${mzBiasRead(m.mincerZarnowitz)}` : ""}
                                  </Badge>
                                </span>
                              )}
                              {(m.pit != null || m.logScore != null) && (
                                <span className="mt-1 flex flex-wrap items-center gap-2">
                                  {m.pit != null &&
                                    (() => {
                                      const chip = pitShapeChip(m.pit!.shape);
                                      return (
                                        <Badge
                                          className={cn(chip.className)}
                                          title={`PIT (probability integral transform) over n=${m.pit!.n} of this method's graded league pairs: u = Φ((realized − point)/σ) with σ = the stored band's half-width. Under a correct predictive distribution the u's are Uniform(0,1) — the 10-decile histogram of the u's audits the whole distribution's SHAPE (a U-shape means the bands are too narrow, a hump too wide, a one-sided pile a location bias).`}
                                        >
                                          {chip.label}
                                        </Badge>
                                      );
                                    })()}
                                  {m.pit != null && (
                                    <span
                                      className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                                      title="The worst decile's departure from its uniform expectation (|count − expected|/expected × 100) — the SIZE of the shape verdict beside it, plus the mean u (0.500 is an unbiased location)."
                                    >
                                      max dev {m.pit.maxDeviationPct.toFixed(0)}% · mean u {m.pit.meanU.toFixed(3)}
                                    </span>
                                  )}
                                  {m.logScore != null && (
                                    <span
                                      className="rounded-md border border-term-border-strong bg-term-bg px-2 py-1 font-mono text-11 tabular-nums text-term-muted"
                                      title="This method's mean log score over its matured banded league pairs — the same band-implied up-probability the Brier grades, through the strictest proper scoring rule (lower is better; ln 2 ≈ 0.6931 is the coin flip)."
                                    >
                                      log score {m.logScore.meanLogScore.toFixed(4)} (n={m.logScore.n})
                                    </span>
                                  )}
                                </span>
                              )}
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {data.ledger.league.length > 0 && (
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                The league ranks every stored method side by side — LIVE records (made the day they are dated) and, once
                the walk-forward reconstruction has run, its{" "}
                <span className="font-mono">reconstructed</span> rows (backdated month-end calls, PIT-disciplined,
                graded identically). Each row carries its evidence class; the classes are labelled, never blended into
                one accuracy number.
              </p>
            )}

            {data.leagueDm != null && data.leagueDm.length > 0 && (
              <div className="mt-3 rounded-md border border-term-border bg-term-inset p-3">
                <p className="text-12 font-medium uppercase tracking-wider text-term-faint">Head-to-head (Diebold–Mariano)</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {data.leagueDm.map((dm) => {
                    const labelA = data.ledger.league.find((x) => x.method === dm.methodA)?.label ?? dm.methodA;
                    const labelB = data.ledger.league.find((x) => x.method === dm.methodB)?.label ?? dm.methodB;
                    const pRead =
                      dm.pValue > 0 && dm.pValue < 1e-4 ? dm.pValue.toExponential(1) : dm.pValue.toFixed(3);
                    return (
                      <Badge
                        key={`${dm.methodA}|${dm.methodB}`}
                        className={cn(
                          dm.verdict === "A_BETTER"
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : dm.verdict === "B_BETTER"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-term-border-strong bg-term-bg text-term-muted",
                        )}
                        title={dm.note}
                      >
                        {labelA} vs {labelB}:{" "}
                        {dm.verdict === "A_BETTER"
                          ? `${labelA} better (p=${pRead})`
                          : dm.verdict === "B_BETTER"
                            ? `${labelB} better (p=${pRead})`
                            : "no significant difference"}
                        <span className="ml-1 text-term-faint">n={dm.n}</span>
                      </Badge>
                    );
                  })}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  Squared-error losses on the SAME matured calls (the same ticker and date made by both methods), Newey–West
                  HAC standard errors for the 12-month overlapping horizon — a league gap that is not distinguishable from
                  zero at the 5% level is noise at this sample size, not a ranking.
                </p>
              </div>
            )}

            <div className="mt-3 rounded-md border border-term-border bg-term-inset p-3">
              <p className="text-13 leading-relaxed text-term-muted">
                Refusals recorded: {data.ledger.refusals.count}
                {data.ledger.refusals.ratePct != null && (
                  <span> ({data.ledger.refusals.ratePct.toFixed(1)}% of all stored calls)</span>
                )}
                {" — honest refusals are counted, never hidden."}
                {data.ledger.refusals.count > 0 && " A refused call made no prediction, so it is never scored or ranked."}
              </p>
              {data.ledger.refusals.latestReasons.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {data.ledger.refusals.latestReasons.map((reason, i) => (
                    <li key={i} className="text-12 leading-relaxed text-term-faint">
                      — latest refusal: {reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SectionCard>
  );
}

export function CalibrationSection({ data }: { data: AccuracyResponse }) {
  return (
          <SectionCard
            title="Calibration"
            subtitle={
              data.ledger.calibration?.space === "excess"
                ? "all scored calls pooled into predicted-vs-realized deciles, graded in EXCESS space vs NIFTYBEES — a calibrated system hugs the 45° line"
                : "all scored calls pooled into predicted-vs-realized deciles (absolute space — no benchmark legs resolved) — a calibrated system hugs the 45° line"
            }
          >
            {data.ledger.calibration == null ? (
              <p className="text-13 leading-relaxed text-term-muted">
                Nothing to calibrate yet — the curve needs scored checkpoints (a matured prediction with a resolvable
                realized move). It fills as the ledger matures; no number is invented to draw a line early.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-start gap-4">
                  <CalibrationSvg deciles={data.ledger.calibration.deciles} />
                  <div className="min-w-75 flex-1">
                    <table className="w-full text-xs">
                      <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                        <tr>
                          <th className="px-2 py-3 font-medium">Decile</th>
                          <th className="px-2 py-3 text-right font-medium">n</th>
                          <th className="px-2 py-3 text-right font-medium" title="Mean predicted % inside the bucket (net of the benchmark when the curve is in excess space).">Predicted</th>
                          <th className="px-2 py-3 text-right font-medium" title="Mean realized move % inside the bucket (net of the benchmark when the curve is in excess space).">Realized</th>
                          <th className="px-2 py-3 text-right font-medium" title="Direction hit rate inside the bucket — in excess space, the sign agreement of the two excesses. Hover for the coin-flip noise band.">Hit rate</th>
                          <th className="px-2 py-3 text-right font-medium" title="Mean signed error realized − predicted, percentage points.">Mean err</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.ledger.calibration.deciles.map((d) => (
                          <tr key={d.decile} className="border-t border-term-border/60">
                            <td className="px-2 py-3 font-mono text-term-muted">{d.decile}</td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{d.n}</td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{d.predictedMeanPct == null ? "—" : fmtPct(d.predictedMeanPct)}</td>
                            <td className={cn("px-2 py-3 text-right font-mono tabular-nums", (d.realizedMeanPct ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                              {d.realizedMeanPct == null ? "—" : fmtPct(d.realizedMeanPct)}
                            </td>
                            <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg" title={coinBandNote(d.hitRatePct, d.n) ?? undefined}>{fmtRate(d.hitRatePct)}</td>
                            <td className={cn("px-2 py-3 text-right font-mono tabular-nums", (d.meanErrorPct ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                              {d.meanErrorPct == null ? "—" : `${d.meanErrorPct >= 0 ? "+" : ""}${d.meanErrorPct.toFixed(1)}pp`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {data.ledger.calibration.tierTable.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {data.ledger.calibration.tierTable.map((t) => {
                      const tierBandNote = coinBandNote(t.excessHitRatePct, t.excessEvaluated);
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
                          title={tierBandNote ?? undefined}
                        >
                          {t.confidence}:{" "}
                          {t.excessHitRatePct != null
                            ? `beat-mkt ${fmtRate(t.excessHitRatePct)} (${t.excessEvaluated}) · abs ${fmtRate(t.hitRatePct ?? 0)} of ${t.evaluated}`
                            : t.hitRatePct == null
                              ? "not scoreable yet"
                              : `${fmtRate(t.hitRatePct)} of ${t.evaluated} (no benchmark)`}
                        </Badge>
                      );
                    })}
                  </div>
                )}

                <p className="mt-3 text-13 leading-relaxed text-term-muted">{data.ledger.calibration.verdict}</p>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">
                  {data.ledger.calibration.spaceNote}. {data.ledger.calibration.slopeNote}. Decile 1 = the lowest predicted calls, decile 10 the highest;
                  a bucket with n=0 is honest (fewer scored pairs than deciles).
                </p>
              </>
            )}
          </SectionCard>
  );
}

export function HonestySection({ data }: { data: AccuracyResponse }) {
  return (
          <SectionCard
            title="Prediction honesty"
            subtitle="three self-audits of the prediction stack: do the stated PROBABILITIES mean what they say (reliability), does the band system's √time scaling hold (term structure), and does the skill depend on the regime it was made in (regime attribution)"
          >
            <h4 className="text-12 font-semibold uppercase tracking-wider text-term-faint">Probability reliability</h4>
            {data.reliability == null ? (
              <p className="text-13 leading-relaxed text-term-muted">
                Not measurable yet — the reliability diagram needs 10+ matured band-and-realized pairs. The stated
                up-probabilities cannot be graded before that; no number is invented.
              </p>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge className={cn(data.reliability.ece != null && data.reliability.ece < 0.05 ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : data.reliability.ece != null && data.reliability.ece < 0.15 ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300")}>
                    ECE {data.reliability.ece == null ? "—" : data.reliability.ece.toFixed(3)} over {data.reliability.n} pairs
                  </Badge>
                  {data.reliability.overallBiasPp != null && (
                    <Badge className="border-term-border-strong bg-term-inset text-term-muted">
                      overall bias {data.reliability.overallBiasPp >= 0 ? "+" : ""}{data.reliability.overallBiasPp.toFixed(1)}pp
                    </Badge>
                  )}
                </div>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-2 py-3 font-medium">p(up) band</th>
                        <th className="px-2 py-3 text-right font-medium">n</th>
                        <th className="px-2 py-3 text-right font-medium" title="The mean stated up-probability inside the band (the base case as a z-score inside the call's own band).">Stated</th>
                        <th className="px-2 py-3 text-right font-medium" title="The share that actually went up inside the band.">Observed</th>
                        <th className="px-2 py-3 text-right font-medium" title="Observed − stated, probability percentage points — negative = over-confident.">Gap</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reliability.buckets.map((b) => (
                        <tr key={b.band} className="border-t border-term-border/60">
                          <td className="px-2 py-3 font-mono text-term-muted">{b.band}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{b.n}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{b.meanPredictedPUp == null ? "—" : `${(b.meanPredictedPUp * 100).toFixed(1)}%`}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{b.observedUpRate == null ? "—" : `${(b.observedUpRate * 100).toFixed(1)}%`}</td>
                          <td className={cn("px-2 py-3 text-right font-mono tabular-nums", (b.gapPp ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                            {b.gapPp == null ? "—" : `${b.gapPp >= 0 ? "+" : ""}${b.gapPp.toFixed(1)}pp`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-13 leading-relaxed text-term-muted">{data.reliability.verdict}</p>
                {data.reliability.recalibrationNote && (
                  <p className="mt-1 text-12 leading-relaxed text-term-faint">{data.reliability.recalibrationNote}</p>
                )}
              </>
            )}

            <h4 className="mt-4 text-12 font-semibold uppercase tracking-wider text-term-faint">Term structure (√time audit)</h4>
            {data.termStructure == null ? (
              <p className="text-13 leading-relaxed text-term-muted">
                Not measurable yet — the √time audit needs 5+ matured realized moves at a checkpoint horizon.
              </p>
            ) : (
              <>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-2 py-3 font-medium">Horizon</th>
                        <th className="px-2 py-3 text-right font-medium">n</th>
                        <th className="px-2 py-3 text-right font-medium" title="Direction hit rate at this horizon.">Direction</th>
                        <th className="px-2 py-3 text-right font-medium" title="Share of realized moves inside the √time-scaled nominal tier band [base ± hw·√(h/12)].">Band cov.</th>
                        <th className="px-2 py-3 text-right font-medium" title="σ(realized) / the implied √time width — equal ratios across horizons = √time consistent.">Dispersion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.termStructure.horizons.map((h) => (
                        <tr key={h.checkpointMonths} className="border-t border-term-border/60">
                          <td className="px-2 py-3 font-mono text-term-muted">{h.checkpointMonths}m</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{h.n}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmtRate(h.directionHitRatePct)}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{fmtRate(h.bandCoveragePct)}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{h.dispersionRatio == null ? "—" : h.dispersionRatio.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={cn("mt-2 text-13 leading-relaxed", data.termStructure.scalingDeparture ? "font-medium text-rose-700 dark:text-rose-300" : "text-term-muted")}>
                  {data.termStructure.verdict}
                </p>
              </>
            )}

            <h4 className="mt-4 text-12 font-semibold uppercase tracking-wider text-term-faint">Skill by regime</h4>
            {data.regimeSkill == null ? (
              <p className="text-13 leading-relaxed text-term-muted">
                Not measurable yet — the attribution needs matured calls whose prediction-time market regime could be
                classified from the stored FII/DII flow history.
              </p>
            ) : (
              <>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-2 py-3 font-medium">Regime at call</th>
                        <th className="px-2 py-3 text-right font-medium">n</th>
                        <th className="px-2 py-3 text-right font-medium" title="Direction hit rate for calls made in this regime.">Direction</th>
                        <th className="px-2 py-3 text-right font-medium" title="Beat-the-market hit rate for calls made in this regime (where the benchmark leg resolved).">vs market</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.regimeSkill.rows.map((r) => (
                        <tr key={r.regime} className="border-t border-term-border/60">
                          <td className="px-2 py-3 font-mono text-term-muted">{r.regime}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{r.n}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg" title={coinBandNote(r.directionHitRatePct, r.n) ?? undefined}>{fmtRate(r.directionHitRatePct)}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{r.excessHitRatePct == null ? `— (${r.excessN})` : `${fmtRate(r.excessHitRatePct)} (${r.excessN})`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={cn("mt-2 text-13 leading-relaxed", data.regimeSkill.regimeDependent ? "font-medium text-amber-700 dark:text-amber-300" : "text-term-muted")}>
                  {data.regimeSkill.verdict}
                </p>
              </>
            )}

            <h4 className="mt-4 text-12 font-semibold uppercase tracking-wider text-term-faint">Calibration by regime</h4>
            <p className="mt-1 text-13 leading-relaxed text-term-subtle">
              The probabilities made regime-aware, as a reading: each bucket's implied P(up) — the same p_up the pooled
              reliability grades — against what that regime actually delivered. A bucket below 10 pairs is honestly IMMATURE,
              never graded; nothing here is ever applied to live predictions.
            </p>
            {data.regimeCalibration == null ? (
              <p className="mt-2 text-13 leading-relaxed text-term-muted">
                Not measurable yet — the calibration needs matured banded calls whose prediction-time regime could be
                classified from the stored flow history.
              </p>
            ) : (
              <>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-2 py-3 font-medium">Regime at call</th>
                        <th className="px-2 py-3 text-right font-medium">n</th>
                        <th className="px-2 py-3 text-right font-medium" title="The bucket's mean implied P(up) from the stored bands (the pooled reliability's own definition).">Implied P(up)</th>
                        <th className="px-2 py-3 text-right font-medium" title="The share of matured calls in this regime that actually went up.">Observed up</th>
                        <th className="px-2 py-3 text-right font-medium" title="Implied minus observed, in percentage points — positive means the book was OPTIMISTIC in this regime.">Gap</th>
                        <th className="px-2 py-3 text-right font-medium" title="The bucket's mean Brier score (lower is better; 0.25 is a coin flip).">Brier</th>
                        <th className="px-2 py-3 text-right font-medium">Verdict</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.regimeCalibration.rows.map((r) => (
                        <tr key={r.regime} className="border-t border-term-border/60">
                          <td className="px-2 py-3 font-mono text-term-muted">{r.regime}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{r.n}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{(r.meanImpliedPUp * 100).toFixed(1)}%</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-fg">{(r.observedUpRate * 100).toFixed(1)}%</td>
                          <td className={cn("px-2 py-3 text-right font-mono tabular-nums", r.verdict === "IMMATURE" ? "text-term-faint" : r.gapPp > 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
                            {r.gapPp >= 0 ? "+" : ""}{r.gapPp.toFixed(1)}pp
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-term-muted">{r.brierScore.toFixed(3)}</td>
                          <td className={cn("px-2 py-3 text-right font-mono", r.verdict === "OPTIMISTIC" || r.verdict === "PESSIMISTIC" ? "font-medium text-amber-700 dark:text-amber-300" : r.verdict === "CALIBRATED" ? "text-emerald-700 dark:text-emerald-300" : "text-term-faint")}>
                            {r.verdict}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.regimeCalibration.unclassified > 0 && (
                  <p className="mt-1 text-12 text-term-faint">{data.regimeCalibration.unclassified} matured pair(s) had no regime label — counted, never binned.</p>
                )}
                <p className="mt-2 text-13 leading-relaxed text-term-muted">{data.regimeCalibration.verdict}</p>
              </>
            )}
          </SectionCard>
  );
}

export function EvidenceSection({ evidence, evidenceNote, learningEvidence, learnEvidence }: { evidence: EvidenceResponse | null; evidenceNote: string | null; learningEvidence: boolean; learnEvidence: () => Promise<void> }) {
  return (
          <SectionCard
            title="Evidence — do the master scores rank futures?"
            subtitle="per master and for the consensus: the top score decile vs the bottom, measured against what actually happened over the next 6 and 12 months"
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void learnEvidence()}
                disabled={learningEvidence}
                className="inline-flex items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 py-2 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
              >
                {learningEvidence ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FlaskConical className="h-4 w-4" aria-hidden />}
                {learningEvidence ? "Learning evidence…" : "Learn evidence — weight the masters by their record"}
              </button>
              {evidence?.read && (
                <span className="text-12 text-term-faint">
                  {evidence.read.rowsRead} matured score snapshot{evidence.read.rowsRead === 1 ? "" : "s"} ·{" "}
                  {evidence.read.distinctTickers} ticker{evidence.read.distinctTickers === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              The button writes each master&rsquo;s measured record (top-beats-bottom win rate + sample count) into the
              master-evidence store the consensus reads — masters that actually rank futures earn up to 1.5× weight,
              masters that point the wrong way drop toward 0.5×, and thin samples shrink toward neutral. Below the
              honesty floor (8 usable rows) a master is not written at all.
            </p>
            {evidenceNote && (
              <p className="mt-2 flex items-start gap-2 text-12 leading-relaxed text-amber-700 dark:text-amber-300">
                <AlertCircle className="mt-1 h-4 w-4 shrink-0" aria-hidden /> {evidenceNote}
              </p>
            )}
            {evidence?.perMaster || evidence?.consensus ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-140 border-collapse text-13">
                  <thead>
                    <tr className="border-b border-term-border text-left text-12 uppercase tracking-wider text-term-faint">
                      <th scope="col" className="py-3 pr-3 font-semibold">Master</th>
                      <th scope="col" className="py-3 pr-3 font-semibold">Horizon</th>
                      <th scope="col" className="py-3 pr-3 text-right font-semibold">n</th>
                      <th scope="col" className="py-3 pr-3 text-right font-semibold">Top − bottom</th>
                      <th scope="col" className="py-3 pr-3 text-right font-semibold" title="The Spearman rank correlation between score and forward return, with its 95% Fisher-z confidence interval — an IC whose interval includes 0 is not distinguishable from zero at that sample size.">Rank IC (95% CI)</th>
                      <th scope="col" className="py-3 pr-3 text-right font-semibold">Top beats bottom</th>
                      <th scope="col" className="py-3 text-right font-semibold">Read</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ...(evidence.perMaster ?? []),
                      { master: "mastersConsensus", label: "Masters consensus", evidence: evidence.consensus ?? {} },
                    ].map((m) => {
                      const e12 = m.evidence["12m"] ?? null;
                      const e6 = m.evidence["6m"] ?? null;
                      const e3 = m.evidence["3m"] ?? null;
                      const rows: Array<{ horizon: string; e: EvidenceResult | null }> = [
                        { horizon: "12m", e: e12 },
                        { horizon: "6m", e: e6 },

                        { horizon: "3m", e: e3 },
                      ];
                      return rows.map(({ horizon, e }, ri) => {
                        const winPct = e ? Math.round(e.topVsBottomWinRate * 1000) / 10 : null;
                        const ic = e ? e.rankIc : null;
                        const icCI = e ? e.rankIcCI : null;
                        const reading =
                          e == null
                            ? "not enough matured rows"
                            : icCI == null
                              ? ic != null && ic > 0.05
                                ? "ranks futures (perfect IC — no finite CI)"
                                : "no clear power yet"
                              : ic != null && ic > 0.05 && icCI.lo > 0
                                ? "ranks futures"
                                : ic != null && ic < -0.05 && icCI.hi < 0
                                  ? "points the wrong way"
                                  : ic != null && ic > 0.05
                                    ? "positive but CI spans 0"
                                    : "no clear power yet";
                        return (
                          <tr
                            key={`${m.master}-${horizon}`}
                            className={cn(
                              "border-b border-term-border/60",
                              m.master === "mastersConsensus" && "bg-term-inset/40 font-semibold",
                            )}
                          >
                            <td className="py-3 pr-3 text-term-fg">{ri === 0 ? m.label : ""}</td>
                            <td className="py-3 pr-3 font-mono text-term-muted">{horizon}</td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-muted">{e ? e.n : "—"}</td>
                            <td
                              className={cn(
                                "py-2 pr-3 text-right font-mono tabular-nums",
                                e && e.decileSpreadPct > 0 ? "text-emerald-700 dark:text-emerald-300" : e && e.decileSpreadPct < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-muted",
                              )}
                            >
                              {e ? `${fmtPct(e.decileSpreadPct)}pp` : "—"}
                            </td>
                            <td
                              className={cn(
                                "py-2 pr-3 text-right font-mono tabular-nums",
                                ic != null && ic > 0.05 ? "text-emerald-700 dark:text-emerald-300" : ic != null && ic < -0.05 ? "text-rose-700 dark:text-rose-300" : "text-term-muted",
                              )}
                              title={icCI != null ? `${icCI.note} — IC ${ic != null ? ic.toFixed(3) : "—"}, n=${icCI.n}` : ic != null ? `IC ${ic.toFixed(3)} — a perfect rank correlation has no finite Fisher-z interval (said honestly)` : undefined}
                            >
                              {ic != null ? (
                                <span>
                                  {ic.toFixed(3)}
                                  {icCI != null && (
                                    <span className="text-term-faint"> (95% CI {icCI.lo.toFixed(2)} to {icCI.hi.toFixed(2)}{icCI.lo > 0 || icCI.hi < 0 ? " — excludes 0" : " — not distinguishable from zero"})</span>
                                  )}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td
                              className={cn(
                                "py-2 pr-3 text-right font-mono tabular-nums",
                                winPct != null && winPct > 55 ? "text-emerald-700 dark:text-emerald-300" : winPct != null && winPct < 45 ? "text-rose-700 dark:text-rose-300" : "text-term-muted",
                              )}
                              title={e != null ? (coinBandNote(winPct, e.n) ?? undefined) : undefined}
                            >
                              {winPct != null ? `${winPct.toFixed(1)}%` : "—"}
                            </td>
                            <td className="py-3 text-right text-12 text-term-faint">{reading}</td>
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              !evidenceNote && (
                <p className="mt-3 text-13 leading-relaxed text-term-muted">
                  No evidence yet — the study needs matured score snapshots (8+ rows with a 6-month-old score and a
                  resolvable forward return). Reconstruct or let the daily passes accumulate history first.
                </p>
              )
            )}
            {evidence?.termStructure?.consensus != null && (
              <div className="mt-3 rounded-md border border-term-border/60 bg-term-inset/30 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-12 font-semibold uppercase tracking-wider text-term-faint">IC term structure — masters consensus</span>
                  <Badge
                    className={cn(
                      evidence.termStructure.consensus.shape === "RISING"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : evidence.termStructure.consensus.shape === "INCONSISTENT"
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
                    )}
                  >
                    {evidence.termStructure.consensus.shape}
                  </Badge>
                  {evidence.termStructure.consensus.icSpread != null && (
                    <span className="font-mono text-12 tabular-nums text-term-muted">
                      3m→12m IC {(evidence.termStructure.consensus.icSpread >= 0 ? "+" : "") + evidence.termStructure.consensus.icSpread.toFixed(3)}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-muted">{evidence.termStructure.consensus.note}</p>
                {evidence.termStructure.perMaster?.filter((m) => m.term != null).length ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-12 text-term-faint">per-master term structures</summary>
                    <ul className="mt-1 space-y-1">
                      {evidence.termStructure.perMaster
                        .filter((m) => m.term != null)
                        .map((m) => (
                          <li key={m.master} className="text-12 leading-relaxed text-term-faint">
                            <span className="font-medium text-term-muted">{m.label}:</span> {m.term!.shape} — {m.term!.points.map((p) => `${p.horizonMonths}m ${p.rankIc.toFixed(3)}`).join(" · ")}
                          </li>
                        ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            )}
            {(evidence?.headline?.length ?? 0) > 0 && (
              <div className="mt-3 rounded-md border border-term-border/60 bg-term-inset/30 p-3">
                <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">
                  Headline-score evidence — the 4 scores every card shows, measured like the masters
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {evidence!.headline!.map((h) => {
                    const e12 = h.evidence?.["12m"] ?? null;
                    return (
                      <div key={h.key} className="rounded-md border border-term-border/50 bg-term-surface px-2 py-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <span className="text-12 font-medium text-term-fg">{h.label}</span>
                          {e12 != null ? (
                            <span className="font-mono text-11 tabular-nums text-term-muted">
                              12m IC {e12.rankIc >= 0 ? "+" : ""}{e12.rankIc.toFixed(3)} · top-vs-bottom {Math.round((e12.topVsBottomWinRate ?? 0) * 100)}% · n={e12.n}
                            </span>
                          ) : (
                            <span className="text-11 text-term-faint">below the honesty floor — unsaid</span>
                          )}
                        </div>
                        {e12 != null && (
                          <p className="mt-1 text-11 leading-snug text-term-faint">
                            decile spread {(e12.decileSpreadPct ?? 0) >= 0 ? "+" : ""}{(e12.decileSpreadPct ?? 0).toFixed(1)}pp — every number is a measured realized outcome, never a promise
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {evidence?.overlap != null && evidence.overlap.effectiveCount != null && (
                  <p className="mt-2 text-12 leading-relaxed text-term-muted">
                    <span className="font-semibold text-term-fg">Composite overlap:</span> {evidence.overlap.note}
                  </p>
                )}
                {(evidence?.calibration ?? []).some((c) => c.bands.some((b) => b.medianReturnPct != null)) && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-12 text-term-faint">
                      the published score→return calibration (12m, per band)
                    </summary>
                    <div className="mt-1 max-h-56 space-y-2 overflow-y-auto">
                      {evidence!.calibration!.map((c) => (
                        <div key={c.key}>
                          <p className="text-12 font-medium text-term-muted">{c.label}</p>
                          <p className="font-mono text-11 leading-relaxed text-term-faint">
                            {c.bands
                              .map((b) => `${b.lo}–${b.hi === 101 ? 100 : b.hi - 1}: ${b.medianReturnPct != null ? `${b.medianReturnPct >= 0 ? "+" : ""}${b.medianReturnPct.toFixed(1)}% (n=${b.n})` : `— (n=${b.n})`}`)
                              .join(" · ")}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                {evidence?.capStudy != null && evidence.capStudy.rows.some((r) => r.separationPp != null) && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-12 text-term-faint">
                      the cap-sensitivity study — do the 70/45 discipline lines sit where the evidence breaks?
                    </summary>
                    <p className="mt-1 text-11 leading-relaxed text-term-faint">{evidence.capStudy.note}</p>
                    <p className="mt-1 font-mono text-11 leading-relaxed text-term-faint">
                      {evidence.capStudy.rows
                        .filter((r) => r.separationPp != null)
                        .map((r) => `≥${r.level}: +${r.separationPp!.toFixed(1)}pp (above ${(r.aboveMedianPct ?? 0) >= 0 ? "+" : ""}${(r.aboveMedianPct ?? 0).toFixed(1)}% vs below ${(r.belowMedianPct ?? 0) >= 0 ? "+" : ""}${(r.belowMedianPct ?? 0).toFixed(1)}%, n ${r.aboveN}/${r.belowN})`)
                        .join(" · ")}
                    </p>
                  </details>
                )}
                {evidence?.coverage != null && evidence.coverage.coveragePct != null && (
                  <p className="mt-2 text-12 leading-relaxed text-term-muted">
                    <span className="font-semibold text-term-fg">Interval coverage:</span> {evidence.coverage.note}
                  </p>
                )}
              </div>
            )}
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              {(evidence?.caveats ?? []).join(" · ")}
            </p>
          </SectionCard>
  );
}

export function WalkForwardSection({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = React.useState<{
    progress?: { monthsDone?: string[]; rowsWritten?: number; skipped?: number; lastRunAt?: string | null } | null;
    defaults?: { months?: number } | null;
    note?: string;
    caveats?: string[];
    error?: string;
  } | null>(null);
  const [running, setRunning] = React.useState(false);

  const loadStatus = React.useCallback(async () => {
    try {
      const res = await fetch("/api/walk-forward");
      const json = await res.json();
      setStatus(res.ok ? json : { error: json.error ?? "status unreadable" });
    } catch {
      setStatus({ error: "The reconstruction status could not be read." });
    }
  }, []);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const reconstruct = React.useCallback(async () => {
    setRunning(true);
    try {
      const res = await fetch("/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct" }),
      });
      const json = (await res.json()) as { written?: number; skipped?: number; error?: string; summary?: string };
      if (!res.ok) {
        toast.error(json.error ?? "The reconstruction failed — try again in a moment.");
      } else {
        toast.success(
          `Reconstruction complete — ${json.written ?? 0} snapshot(s) written, ${json.skipped ?? 0} skipped. The league, calibration and learn buttons now see them.`,
        );
      }
      await loadStatus();
      onDone();
    } catch {
      toast.error("The reconstruction failed — the local write did not complete.");
    } finally {
      setRunning(false);
    }
  }, [loadStatus, onDone]);

  const done = status?.progress?.monthsDone?.length ?? 0;
  const target = status?.defaults?.months ?? 24;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <History className="mr-1 h-3 w-3" aria-hidden />
          {done} of {target} month-ends reconstructed
          {(status?.progress?.rowsWritten ?? 0) > 0 && ` · ${status?.progress?.rowsWritten} snapshot(s)`}
        </Badge>
        <button
          type="button"
          onClick={() => void reconstruct()}
          disabled={running}
          className="flex h-9 items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-amber-300"
        >
          {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
          {running ? "Reconstructing…" : "Reconstruct the ledger"}
        </button>
      </div>
      <p className="text-12 leading-relaxed text-term-faint">
        Each past month-end: only the fiscal years and prices KNOWN at that date feed the engine (analyst consensus,
        sentiment and surveillance legs honestly absent — every snapshot carries its own as-of driver count). Rows persist
        as the <span className="font-mono">reconstructed</span> method and join the league, the calibration curve and the
        learn pass immediately.
      </p>
      {status?.note && <p className="text-12 leading-relaxed text-term-faint">{status.note}</p>}
      {(status?.caveats ?? []).map((c, i) => (
        <p key={i} className="text-12 leading-relaxed text-term-faint">
          — {c}
        </p>
      ))}
    </div>
  );
}
