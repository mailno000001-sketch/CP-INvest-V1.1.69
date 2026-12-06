import { mean, roundTo, sampleStdev } from "./math";
import { normalCdf } from "./skill-score";
import { expectedCalibrationError } from "./signal-statistics";
import { bandHalfWidthAnnual } from "./forward-prediction";

import { reliabilityHalfWidthOfBand } from "./probability-calibration";
import { istDateKey } from "./order-tracking";

export interface AccuracyRow {
  ticker: string;
  createdAt: Date | string;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;

  refused?: boolean;
  realizedPct3m?: number | null;
  realizedPct6m?: number | null;
  realizedPct12m?: number | null;

  realizedPct24m?: number | null;

  realizedPct36m?: number | null;
  realizedPct60m?: number | null;

  benchmarkPct3m?: number | null;
  benchmarkPct6m?: number | null;
  benchmarkPct12m?: number | null;

  benchmarkPct24m?: number | null;
  benchmarkPct36m?: number | null;
  benchmarkPct60m?: number | null;
}

export type CheckpointMonths = 3 | 6 | 12 | 24;

export const CHECKPOINT_MONTHS: CheckpointMonths[] = [3, 6, 12, 24];

export type LeagueCheckpointMonths = 12 | 36 | 60;

export const LEAGUE_CHECKPOINT_MONTHS: readonly LeagueCheckpointMonths[] = [12, 36, 60];

export const CHECKPOINT_MONTH_MS = 30.44 * 86_400_000;

export function checkpointDate(createdAt: Date | string, months: number): Date {
  const t = typeof createdAt === "string" ? new Date(createdAt).getTime() : createdAt.getTime();
  return new Date(t + months * CHECKPOINT_MONTH_MS);
}

export function resolveNearestCloseMove(input: {
  points: ReadonlyArray<{ dateKey: string; close: number }>;
  priceAtPrediction: number | null;
  dateKey: string;
  createdAt: Date;
  months: number;
}): number | null {
  const { points, priceAtPrediction, dateKey, createdAt, months } = input;
  if (priceAtPrediction == null || !(priceAtPrediction > 0)) return null;
  if (!points || points.length === 0) return null;
  const checkpointKey = istDateKey(checkpointDate(createdAt, months).getTime());
  const minKey = istDateKey(Date.parse(`${dateKey}T00:00:00Z`) + 10 * DAY_MS);
  let best: { dateKey: string; close: number } | null = null;
  for (const p of points) {
    if (p.dateKey > checkpointKey) break;
    if (p.dateKey < minKey) continue;
    if (best === null || p.dateKey > best.dateKey) best = p;
  }
  if (best === null) return null;
  return (best.close / priceAtPrediction - 1) * 100;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const DAY_MS = 86_400_000;

export const LEAGUE_EXCLUDED_METHOD = "forward-prediction-refused";

const isRefused = (r: AccuracyRow): boolean =>
  r.refused === true || r.method === LEAGUE_EXCLUDED_METHOD;

export interface CheckpointStats {
  checkpointMonths: CheckpointMonths;

  evaluated: number;
  hitCount: number;

  directionHitRatePct: number | null;

  excessEvaluated: number;
  excessHitCount: number;

  excessHitRatePct: number | null;

  meanAbsErrorPct: number | null;

  bandEvaluated: number;
  bandCoveredCount: number;

  bandCoveragePct: number | null;

  pending: number;

  unresolvable: number;
}

export interface ConfidenceBreakdown {
  confidence: string;

  totalSnapshots: number;
  checkpoints: CheckpointStats[];

  directionHitRatePctAll: number | null;

  excessHitRatePctAll: number | null;
}

export interface RefusalStats {
  count: number;

  ratePct: number | null;

  latestReasons: string[];
}

export interface MethodLeagueCheckpoint {
  months: LeagueCheckpointMonths;
  evaluated: number;
  hitCount: number;
  directionHitRatePct: number | null;

  excessEvaluated: number;
  excessHitCount: number;
  excessHitRatePct: number | null;
  meanAbsErrorPct: number | null;
  pending: number;
  unresolvable: number;
}

export interface MethodLeagueRow {
  method: string;
  label: string;
  snapshots: number;

  checkpoints: MethodLeagueCheckpoint[];

  overallHitRatePct: number | null;

  overallExcessHitRatePct: number | null;

  verdictLine: string;

  pit?: PitResult | null;

  logScore?: LogScoreResult | null;
}

export interface CalibrationDecile {

  decile: number;

  n: number;
  predictedMeanPct: number | null;
  realizedMeanPct: number | null;

  hitRatePct: number | null;

  meanErrorPct: number | null;
}

export interface CalibrationCurve {

  deciles: CalibrationDecile[];

  tierTable: {
    confidence: string;
    evaluated: number;
    hitRatePct: number | null;

    excessEvaluated: number;
    excessHitRatePct: number | null;
  }[];

  space: "excess" | "absolute";

  spaceNote: string;

  slopeNote: string;

  verdict: string;
}

export interface AccuracyLedger {
  totalSnapshots: number;
  empty: boolean;

  checkpoints: CheckpointStats[];

  byConfidence: ConfidenceBreakdown[];

  refusals: RefusalStats;

  league: MethodLeagueRow[];

  calibration: CalibrationCurve | null;

  brierSkillScore: BrierSkillResult | null;

  crps?: CrpsSummary | null;

  pit?: PitResult | null;

  logScore?: LogScoreResult | null;

  calibrationByHorizon?: HorizonCalibrationEntry[] | null;

  overallVerdict: string;

  notes: string[];

  nextCheckpointAt: string | null;
}

export interface AssessPredictionAccuracyOptions extends BenchmarkOptions {
  refusalReasons?: string[];
}

export interface BenchmarkOptions {
  benchmarkTicker?: string;
}

function emptyStats(months: CheckpointMonths): CheckpointStats {
  return {
    checkpointMonths: months,
    evaluated: 0,
    hitCount: 0,
    directionHitRatePct: null,
    excessEvaluated: 0,
    excessHitCount: 0,
    excessHitRatePct: null,
    meanAbsErrorPct: null,
    bandEvaluated: 0,
    bandCoveredCount: 0,
    bandCoveragePct: null,
    pending: 0,
    unresolvable: 0,
  };
}

const pct = (x: number): string => `${(Math.round(x * 10) / 10).toFixed(1)}%`;

export function coinFlipBandPct(n: number): number | null {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 1) return null;
  return roundTo(1.96 * Math.sqrt(0.25 / n) * 100, 1);
}

export function distinguishableFromCoinFlip(ratePct: number, n: number): boolean {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 1) return false;
  if (typeof ratePct !== "number" || !Number.isFinite(ratePct)) return false;
  return Math.abs(ratePct - 50) > 1.96 * Math.sqrt(0.25 / n) * 100;
}

export interface BrierSkillRow {
  bearPct: number | null;
  bullPct: number | null;
  realizedPct: number | null;
}

export interface BrierSkillResult {

  n: number;

  brier: number;

  skillScore: number;

  note: string;
}

export function bandImpliedPUp(bearPct: number | null, bullPct: number | null): number | null {
  if (!isNum(bearPct) || !isNum(bullPct)) return null;
  const bear = bearPct as number;
  const bull = bullPct as number;
  if (!(bull > bear)) return null;
  if (bear >= 0) return 0.9;
  if (bull <= 0) return 0.1;
  return Math.min(0.95, Math.max(0.05, bull / (bull - bear)));
}

export function brierSkillScore(rows: BrierSkillRow[]): BrierSkillResult | null {
  const safeRows = Array.isArray(rows) ? rows : [];
  const usable = safeRows.filter(
    (r) =>
      r != null &&
      isNum(r.bearPct) &&
      isNum(r.bullPct) &&
      isNum(r.realizedPct) &&
      (r.bullPct as number) > (r.bearPct as number),
  );
  if (usable.length === 0) return null;
  let brierSum = 0;
  for (const r of usable) {

    const p = bandImpliedPUp(r.bearPct, r.bullPct) as number;
    const o = (r.realizedPct as number) > 0 ? 1 : 0;
    brierSum += (p - o) * (p - o);
  }
  const n = usable.length;
  const brier = brierSum / n;
  const skillScore = 1 - brier / 0.25;
  const dp3 = (x: number): string => (Math.round(x * 1000) / 1000).toFixed(3);
  const excluded = safeRows.length - n;
  const note =
    `Brier skill score ${dp3(skillScore)} over ${n} matured banded call${n === 1 ? "" : "s"} — the stored band's implied up-probability vs what actually happened; 0 = exactly the coin flip, positive = better than the coin, negative = worse` +
    (excluded > 0 ? ` · ${excluded} row${excluded === 1 ? "" : "s"} without both bands or a realized move excluded (n names what counted, never guessed)` : "");
  return { n, brier, skillScore, note };
}

export interface SpearmanICCI {
  lo: number;
  hi: number;
  n: number;

  note: string;
}

export function spearmanICConfidenceInterval(ic: number, n: number): SpearmanICCI | null {
  if (typeof ic !== "number" || !Number.isFinite(ic)) return null;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 4) return null;
  if (Math.abs(ic) >= 1) return null;
  const z = Math.atanh(ic);
  const half = 1.96 / Math.sqrt(n - 3);
  const lo = Math.tanh(z - half);
  const hi = Math.tanh(z + half);
  const significant = lo > 0 || hi < 0;
  const dp3 = (x: number): string => (Math.round(x * 1000) / 1000).toFixed(3);
  const note = significant
    ? `95% CI ${dp3(lo)} to ${dp3(hi)} (n=${n}, Fisher z) — the interval excludes 0, so this IC is statistically distinguishable from zero`
    : `95% CI ${dp3(lo)} to ${dp3(hi)} (n=${n}, Fisher z) — the interval includes 0, so this IC is not distinguishable from zero at this sample size`;
  return { lo, hi, n, note };
}

export const realizedFor = (r: AccuracyRow, months: CheckpointMonths): number | null | undefined =>
  months === 3
    ? r.realizedPct3m
    : months === 6
      ? r.realizedPct6m
      : months === 12
        ? r.realizedPct12m
        : r.realizedPct24m;

const benchmarkFor = (r: AccuracyRow, months: number): number | null | undefined =>
  months === 3
    ? r.benchmarkPct3m
    : months === 6
      ? r.benchmarkPct6m
      : months === 12
        ? r.benchmarkPct12m
        : months === 24
          ? r.benchmarkPct24m
          : months === 36
            ? r.benchmarkPct36m
            : r.benchmarkPct60m;

const benchmarkName = (options?: BenchmarkOptions): string =>
  typeof options?.benchmarkTicker === "string" && options.benchmarkTicker.length > 0
    ? options.benchmarkTicker
    : "the market";

const METHOD_LEAGUE_LABELS: Record<string, string> = {
  "forward-prediction": "12-month engine call",
  "long-horizon": "3–20 year business-first",
  "what-if-saved": "owner's saved what-if scenarios",
};

const LEAGUE_METHOD_ORDER = ["forward-prediction", "long-horizon", "what-if-saved"];

export function buildMethodLeague(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
  options?: BenchmarkOptions,
): MethodLeagueRow[] {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => !isRefused(r));
  const benchName = benchmarkName(options);

  const byMethod = new Map<string, AccuracyRow[]>();
  for (const r of safeRows) {
    if (!byMethod.has(r.method)) byMethod.set(r.method, []);
    byMethod.get(r.method)!.push(r);
  }

  const methods = [...byMethod.keys()].sort((a, b) => {
    const ai = LEAGUE_METHOD_ORDER.indexOf(a);
    const bi = LEAGUE_METHOD_ORDER.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });

  const out: MethodLeagueRow[] = [];
  for (const method of methods) {
    const subset = byMethod.get(method)!;
    const checkpoints: MethodLeagueCheckpoint[] = LEAGUE_CHECKPOINT_MONTHS.map((months) => {
      let evaluated = 0;
      let hitCount = 0;
      let excessEvaluated = 0;
      let excessHitCount = 0;
      let pending = 0;
      let unresolvable = 0;
      const absErrors: number[] = [];
      for (const r of subset) {
        const realized =
          months === 12 ? r.realizedPct12m : months === 36 ? r.realizedPct36m : r.realizedPct60m;
        const matured = nowMs >= checkpointDate(r.createdAt, months).getTime();
        if (!matured) {
          pending += 1;
          continue;
        }
        if (!isNum(realized)) {
          unresolvable += 1;
          continue;
        }
        if (!isNum(r.basePct)) continue;
        evaluated += 1;
        if (Math.sign(realized) === Math.sign(r.basePct)) hitCount += 1;
        absErrors.push(Math.abs(realized - r.basePct));

        const benchmark = benchmarkFor(r, months);
        if (isNum(benchmark)) {
          excessEvaluated += 1;
          if (realized > benchmark) excessHitCount += 1;
        }
      }
      return {
        months,
        evaluated,
        hitCount,
        directionHitRatePct: evaluated > 0 ? (hitCount / evaluated) * 100 : null,
        excessEvaluated,
        excessHitCount,
        excessHitRatePct: excessEvaluated > 0 ? (excessHitCount / excessEvaluated) * 100 : null,
        meanAbsErrorPct: evaluated > 0 ? absErrors.reduce((s, x) => s + x, 0) / absErrors.length : null,
        pending,
        unresolvable,
      };
    });

    const evaluatedAll = checkpoints.reduce((s, c) => s + c.evaluated, 0);
    const hitsAll = checkpoints.reduce((s, c) => s + c.hitCount, 0);
    const excessEvaluatedAll = checkpoints.reduce((s, c) => s + c.excessEvaluated, 0);
    const excessHitsAll = checkpoints.reduce((s, c) => s + c.excessHitCount, 0);

    let verdictLine: string;
    const scored = checkpoints.filter((c) => c.evaluated > 0);
    if (scored.length === 0) {

      let earliestFuture: { months: LeagueCheckpointMonths; at: number } | null = null;
      for (const c of checkpoints) {
        if (c.pending === 0) continue;
        const at = Math.min(
          ...subset.map((r) => checkpointDate(r.createdAt, c.months).getTime()).filter((t) => t > nowMs),
        );
        if (!Number.isFinite(at)) continue;
        if (earliestFuture === null || at < earliestFuture.at) earliestFuture = { months: c.months, at };
      }
      verdictLine =
        earliestFuture === null
          ? "no matured checkpoints yet — nothing to rank, honestly"
          : `no matured checkpoints yet — nothing to rank, honestly (the first ${earliestFuture.months}-month checkpoint matures in ${new Date(earliestFuture.at).getUTCFullYear()})`;
    } else {

      const lead = [...scored].sort((a, b) => a.months - b.months)[0];
      const leadLine =
        lead.excessEvaluated > 0
          ? `beat the market (${benchName}) in ${lead.excessHitCount} of ${lead.excessEvaluated} matured ${lead.months}-month call${lead.excessEvaluated === 1 ? "" : "s"} (a coin flip is 50%) · absolute direction ${lead.hitCount} of ${lead.evaluated}`
          : `${lead.hitCount} of ${lead.evaluated} matured ${lead.months}-month call${lead.evaluated === 1 ? "" : "s"} called direction correctly (a coin flip is 50%)`;
      const parts: string[] = [leadLine];
      const futureMonths = checkpoints.filter((c) => c.pending > 0).map((c) => c.months).sort((a, b) => a - b);
      if (futureMonths.length > 0) {
        let earliest = Infinity;
        for (const r of subset) {
          for (const m of futureMonths) {
            const t = checkpointDate(r.createdAt, m).getTime();
            if (t > nowMs && t < earliest) earliest = t;
          }
        }
        if (Number.isFinite(earliest)) {
          parts.push(`${futureMonths.join("/")}-month checkpoints start maturing in ${new Date(earliest).getUTCFullYear()}`);
        }
      }
      const unresolvableAll = checkpoints.reduce((s, c) => s + c.unresolvable, 0);
      if (unresolvableAll > 0) {
        parts.push(`${unresolvableAll} matured checkpoint${unresolvableAll === 1 ? "" : "s"} had no resolvable stored price (counted, never guessed)`);
      }
      verdictLine = parts.join("; ");
    }

    const pitObservations: Array<{ point: number; realized: number; bandHalfWidth: number | null }> = [];
    const logOutcomes: Array<{ hit: boolean; probability: number }> = [];
    let logPairsWithoutProbability = 0;
    for (const r of subset) {
      if (!isNum(r.basePct)) continue;
      for (const months of LEAGUE_CHECKPOINT_MONTHS) {
        const realized = months === 12 ? r.realizedPct12m : months === 36 ? r.realizedPct36m : r.realizedPct60m;
        if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
        if (!isNum(realized)) continue;
        const halfWidth = bandHalfWidthPct(r);
        if (halfWidth !== null) {
          pitObservations.push({ point: r.basePct as number, realized: realized as number, bandHalfWidth: halfWidth });
        }
        const p = bandImpliedPUp(r.bearPct, r.bullPct);
        if (p !== null) logOutcomes.push({ hit: (realized as number) > 0, probability: p });
        else logPairsWithoutProbability += 1;
      }
    }
    const leaguePit = pitUniformity(pitObservations);
    const leagueLogScore = logScoreSummary(logOutcomes, logPairsWithoutProbability);

    out.push({
      method,
      label: METHOD_LEAGUE_LABELS[method] ?? method,
      snapshots: subset.length,
      checkpoints,
      overallHitRatePct: evaluatedAll > 0 ? (hitsAll / evaluatedAll) * 100 : null,
      overallExcessHitRatePct: excessEvaluatedAll > 0 ? (excessHitsAll / excessEvaluatedAll) * 100 : null,
      verdictLine,

      pit: leaguePit,
      logScore: leagueLogScore,
    });
  }
  return out;
}

export function buildCalibrationCurve(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
  options?: BenchmarkOptions,
): CalibrationCurve | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => !isRefused(r));
  const benchName = benchmarkName(options);

  const pooled: { predicted: number; realized: number; benchmark: number | null }[] = [];
  for (const r of safeRows) {
    if (!isNum(r.basePct)) continue;
    for (const months of CHECKPOINT_MONTHS) {
      if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
      const realized = realizedFor(r, months);
      if (!isNum(realized)) continue;
      const benchmark = benchmarkFor(r, months);
      pooled.push({ predicted: r.basePct, realized, benchmark: isNum(benchmark) ? benchmark : null });
    }
  }
  if (pooled.length === 0) return null;

  const excessPairs = pooled.filter((p) => p.benchmark !== null);
  const useExcess = excessPairs.length > 0;
  const pairs: { predicted: number; realized: number }[] = useExcess
    ? excessPairs.map((p) => ({ predicted: p.predicted - (p.benchmark as number), realized: p.realized - (p.benchmark as number) }))
    : pooled.map(({ predicted, realized }) => ({ predicted, realized }));
  const excludedPairs = pooled.length - excessPairs.length;

  pairs.sort((a, b) => (a.predicted === b.predicted ? a.realized - b.realized : a.predicted - b.predicted));

  const N = pairs.length;
  const deciles: CalibrationDecile[] = [];
  for (let j = 0; j < 10; j++) {
    let lo: number;
    let hi: number;
    if (N >= 10) {
      lo = Math.floor((j * N) / 10);
      hi = Math.floor(((j + 1) * N) / 10);
    } else {
      lo = j < N ? j : N;
      hi = j < N ? j + 1 : N;
    }
    const bucket = pairs.slice(lo, Math.max(lo, hi));
    if (bucket.length === 0) {
      deciles.push({ decile: j + 1, n: 0, predictedMeanPct: null, realizedMeanPct: null, hitRatePct: null, meanErrorPct: null });
      continue;
    }
    const predictedMean = bucket.reduce((s, p) => s + p.predicted, 0) / bucket.length;
    const realizedMean = bucket.reduce((s, p) => s + p.realized, 0) / bucket.length;
    const hits = bucket.filter((p) => Math.sign(p.realized) === Math.sign(p.predicted)).length;
    deciles.push({
      decile: j + 1,
      n: bucket.length,
      predictedMeanPct: predictedMean,
      realizedMeanPct: realizedMean,
      hitRatePct: (hits / bucket.length) * 100,
      meanErrorPct: bucket.reduce((s, p) => s + (p.realized - p.predicted), 0) / bucket.length,
    });
  }

  const order = ["HIGH", "MEDIUM", "LOW"];
  const tiers = new Map<string, AccuracyRow[]>();
  for (const r of safeRows) {
    const key = order.includes(r.confidence) ? r.confidence : "OTHER";
    if (!tiers.has(key)) tiers.set(key, []);
    tiers.get(key)!.push(r);
  }
  const tierTable: CalibrationCurve["tierTable"] = [];
  const tierKeys = [...tiers.keys()].sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  for (const key of tierKeys) {
    let evaluated = 0;
    let hits = 0;
    let excessEvaluated = 0;
    let excessHits = 0;
    for (const r of tiers.get(key)!) {
      if (!isNum(r.basePct)) continue;
      for (const months of CHECKPOINT_MONTHS) {
        if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
        const realized = realizedFor(r, months);
        if (!isNum(realized)) continue;
        evaluated += 1;
        if (Math.sign(realized) === Math.sign(r.basePct)) hits += 1;
        const benchmark = benchmarkFor(r, months);
        if (isNum(benchmark)) {
          excessEvaluated += 1;
          if (realized > benchmark) excessHits += 1;
        }
      }
    }
    tierTable.push({
      confidence: key,
      evaluated,
      hitRatePct: evaluated > 0 ? (hits / evaluated) * 100 : null,
      excessEvaluated,
      excessHitRatePct: excessEvaluated > 0 ? (excessHits / excessEvaluated) * 100 : null,
    });
  }

  const populated = deciles.filter((d) => d.n > 0);
  const bias = populated.reduce((s, d) => s + (d.realizedMeanPct! - d.predictedMeanPct!), 0) / populated.length;
  let verdict: string;
  if (Math.abs(bias) < 2) {
    verdict = `no systematic bias detected across ${N} scored call${N === 1 ? "" : "s"} (mean realized−predicted ${bias >= 0 ? "+" : ""}${(Math.round(bias * 10) / 10).toFixed(1)}pp — inside the ±2pp honesty band)`;
  } else if (bias < 0) {
    verdict = `systematic over-optimism: realized averages ${(Math.round(-bias * 10) / 10).toFixed(1)}pp below predicted across ${N} scored call${N === 1 ? "" : "s"}`;
  } else {
    verdict = `systematic under-optimism: realized averages ${(Math.round(bias * 10) / 10).toFixed(1)}pp above predicted across ${N} scored call${N === 1 ? "" : "s"}`;
  }

  const spaceNote = useExcess
    ? `deciles built in EXCESS space vs ${benchName} — predicted and realized are each measured net of the benchmark's own move over the same window${excludedPairs > 0 ? `; ${excludedPairs} pooled pair${excludedPairs === 1 ? "" : "s"} without a resolved benchmark leg excluded (counted, never guessed)` : ""}`
    : "deciles built in ABSOLUTE space — no benchmark leg resolved for any pooled pair, so the beat-the-market view is unavailable (named, never silently mixed)";
  const slopeNote = useExcess
    ? "the steepness of predicted-vs-realized EXCESS is the honesty of the machine — a 45° line is a calibrated system"
    : "the steepness of predicted-vs-realized is the honesty of the machine — a 45° line is a calibrated system";

  return {
    deciles,
    tierTable,
    space: useExcess ? "excess" : "absolute",
    spaceNote,
    slopeNote,
    verdict,
  };
}

export const RELIABILITY_MIN_ROWS = 10;

const RELIABILITY_BAND_EDGES = [0, 0.2, 0.4, 0.6, 0.8, 1] as const;

export interface ReliabilityBucket {

  band: string;
  n: number;
  meanPredictedPUp: number | null;
  observedUpRate: number | null;

  gapPp: number | null;
}

export interface ProbabilityReliabilityResult {

  n: number;

  ece: number | null;

  overallBiasPp: number | null;
  buckets: ReliabilityBucket[];
  verdict: string;

  recalibrationNote: string | null;
}

export function reliabilityHalfWidthPct(r: AccuracyRow): number | null {
  return reliabilityHalfWidthOfBand(r.bullPct, r.bearPct, r.confidence);
}

export function buildProbabilityReliability(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
): ProbabilityReliabilityResult | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => !isRefused(r));

  const pairs: Array<{ pUp: number; outcome: number }> = [];
  for (const r of safeRows) {
    if (!isNum(r.basePct)) continue;
    const halfWidthPct = reliabilityHalfWidthPct(r);
    if (!isNum(halfWidthPct) || halfWidthPct <= 0) continue;
    for (const months of CHECKPOINT_MONTHS) {
      if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
      const realized = realizedFor(r, months);
      if (!isNum(realized)) continue;
      const pUp = normalCdf((r.basePct as number) / halfWidthPct);
      if (!Number.isFinite(pUp)) continue;
      pairs.push({ pUp, outcome: (realized as number) > 0 ? 1 : 0 });
    }
  }
  if (pairs.length < RELIABILITY_MIN_ROWS) return null;

  const buckets: ReliabilityBucket[] = [];
  for (let b = 0; b < RELIABILITY_BAND_EDGES.length - 1; b++) {
    const lo = RELIABILITY_BAND_EDGES[b];
    const hi = RELIABILITY_BAND_EDGES[b + 1];
    const inBand = pairs.filter((p) => p.pUp >= lo && (p.pUp < hi || (hi === 1 && p.pUp === 1)));
    const n = inBand.length;
    if (n === 0) {
      buckets.push({ band: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`, n: 0, meanPredictedPUp: null, observedUpRate: null, gapPp: null });
      continue;
    }
    const meanPred = inBand.reduce((s, p) => s + p.pUp, 0) / n;
    const observed = inBand.reduce((s, p) => s + p.outcome, 0) / n;
    buckets.push({
      band: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`,
      n,
      meanPredictedPUp: meanPred,
      observedUpRate: observed,
      gapPp: (observed - meanPred) * 100,
    });
  }

  const ece = expectedCalibrationError(
    buckets.map((b) => ({ predictedP: b.meanPredictedPUp, empiricalP: b.observedUpRate, n: b.n })),
  );
  const overallBiasPp = (pairs.reduce((s, p) => s + p.outcome - p.pUp, 0) / pairs.length) * 100;

  const populated = buckets.filter((b) => b.n > 0 && b.gapPp !== null);
  const worst = populated.length > 0
    ? populated.reduce((a, b) => (Math.abs(b.gapPp as number) > Math.abs(a.gapPp as number) ? b : a))
    : null;
  const recalibrationNote =
    worst !== null
      ? `the biggest reliability gap sits in the ${worst.band} band — predicted ${((worst.meanPredictedPUp as number) * 100).toFixed(1)}% up, observed ${((worst.observedUpRate as number) * 100).toFixed(1)}% over n=${worst.n} (a ${(worst.gapPp as number) >= 0 ? "+" : ""}${(worst.gapPp as number).toFixed(1)}pp gap): read calls in that band as if their up-probability were shifted by that gap — REPORTED, never silently applied to the live predictions`
      : null;

  const dp1 = (x: number): string => `${Math.round(x * 1000) / 1000}`;
  const verdict =
    ece === null
      ? `no reliability measurable yet over ${pairs.length} pair${pairs.length === 1 ? "" : "s"}`
      : ece < 0.05
        ? `well-calibrated probabilities — ECE ${dp1(ece)} over ${pairs.length} matured pair${pairs.length === 1 ? "" : "s"} (0 = perfectly reliable; the stated up-probabilities mean what they say)`
        : ece < 0.15
          ? `moderately miscalibrated — ECE ${dp1(ece)} over ${pairs.length} matured pair${pairs.length === 1 ? "" : "s"} (treat stated probabilities as roughly honest, with the named band gaps in mind)`
          : `miscalibrated probabilities — ECE ${dp1(ece)} over ${pairs.length} matured pair${pairs.length === 1 ? "" : "s"} (the stated up-probabilities do NOT yet mean what they say; read the recalibration note before trusting any single probability)`;

  return { n: pairs.length, ece, overallBiasPp, buckets, verdict, recalibrationNote };
}

export const TERM_STRUCTURE_MIN_ROWS = 5;

export const TERM_STRUCTURE_DEAD_BAND = 0.25;

export interface TermStructureHorizon {
  checkpointMonths: CheckpointMonths;
  n: number;

  directionHitRatePct: number | null;

  bandCoveragePct: number | null;

  dispersionRatio: number | null;
}

export interface TermStructureAuditResult {
  horizons: TermStructureHorizon[];

  verdict: string;

  scalingDeparture: boolean;
}

export function auditTermStructureConsistency(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
): TermStructureAuditResult | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => !isRefused(r));

  const horizons: TermStructureHorizon[] = [];
  for (const months of CHECKPOINT_MONTHS) {
    let n = 0;
    let hits = 0;
    let covered = 0;
    let coverable = 0;
    const realizedMoves: number[] = [];
    for (const r of safeRows) {
      if (!isNum(r.basePct)) continue;
      if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
      const realized = realizedFor(r, months);
      if (!isNum(realized)) continue;
      n += 1;
      realizedMoves.push(realized as number);
      if (Math.sign(realized as number) === Math.sign(r.basePct as number)) hits += 1;

      const hwPct = bandHalfWidthAnnual(confidenceOf(r.confidence)) * 100 * Math.sqrt(months / 12);
      const lo = (r.basePct as number) - hwPct;
      const hi = (r.basePct as number) + hwPct;
      coverable += 1;
      if ((realized as number) >= lo && (realized as number) <= hi) covered += 1;
    }
    const sigma = realizedMoves.length >= TERM_STRUCTURE_MIN_ROWS ? sampleStdev(realizedMoves) : null;

    let meanImplied = 0;
    let impliedCount = 0;
    for (const r of safeRows) {
      if (!isNum(r.basePct)) continue;
      if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
      const realized = realizedFor(r, months);
      if (!isNum(realized)) continue;
      meanImplied += bandHalfWidthAnnual(confidenceOf(r.confidence)) * 100 * Math.sqrt(months / 12);
      impliedCount += 1;
    }
    const meanImpliedPct = impliedCount > 0 ? meanImplied / impliedCount : null;
    horizons.push({
      checkpointMonths: months,
      n,
      directionHitRatePct: n > 0 ? (hits / n) * 100 : null,
      bandCoveragePct: coverable > 0 ? (covered / coverable) * 100 : null,
      dispersionRatio: sigma !== null && meanImpliedPct !== null && meanImpliedPct > 0 ? sigma / meanImpliedPct : null,
    });
  }

  const measurable = horizons.filter((h) => h.dispersionRatio !== null);
  if (measurable.length === 0) return null;

  const r3 = horizons.find((h) => h.checkpointMonths === 3)?.dispersionRatio ?? null;
  const r6 = horizons.find((h) => h.checkpointMonths === 6)?.dispersionRatio ?? null;
  const r12 = horizons.find((h) => h.checkpointMonths === 12)?.dispersionRatio ?? null;

  let verdict: string;
  let scalingDeparture = false;
  if (r3 === null) {
    verdict = `only ${measurable.length} horizon${measurable.length === 1 ? "" : "s"} measurable — the 3-month anchor is still below the ${TERM_STRUCTURE_MIN_ROWS}-row floor, so no √time comparison exists yet (honest pending, never guessed)`;
  } else {
    const d63 = r6 !== null ? r6 - r3 : null;
    const d123 = r12 !== null ? r12 - r3 : null;
    const worst = Math.max(Math.abs(d63 ?? 0), Math.abs(d123 ?? 0));
    if (worst <= TERM_STRUCTURE_DEAD_BAND) {
      verdict = `√time consistent — the realized dispersion scales with the square root of time across the measurable horizons (ratios ${fmtRatio(r3)}${r6 !== null ? ` / ${fmtRatio(r6)}` : ""}${r12 !== null ? ` / ${fmtRatio(r12)}` : ""} at 3/6/12m, inside the ±${TERM_STRUCTURE_DEAD_BAND} dead band): the band system's √time scaling is MEASURED, not just assumed`;
    } else if ((d123 ?? 0) > TERM_STRUCTURE_DEAD_BAND || (d63 ?? 0) > TERM_STRUCTURE_DEAD_BAND) {
      scalingDeparture = true;
      verdict = `dispersion grows FASTER than √time (ratios ${fmtRatio(r3)}${r6 !== null ? ` / ${fmtRatio(r6)}` : ""}${r12 !== null ? ` / ${fmtRatio(r12)}` : ""} at 3/6/12m, beyond the ±${TERM_STRUCTURE_DEAD_BAND} dead band) — the longer bands are TOO NARROW for the tails the market delivered: treat long-horizon P(inside band) as overstated and P(loss) at the edges as understated`;
    } else {
      scalingDeparture = true;
      verdict = `dispersion grows SLOWER than √time (ratios ${fmtRatio(r3)}${r6 !== null ? ` / ${fmtRatio(r6)}` : ""}${r12 !== null ? ` / ${fmtRatio(r12)}` : ""} at 3/6/12m, beyond the ±${TERM_STRUCTURE_DEAD_BAND} dead band) — the longer bands OVER-widen (conservative, not dangerous; the near bands carry the information)`;
    }
  }

  return { horizons, verdict, scalingDeparture };
}

function fmtRatio(x: number | null): string {
  return x === null ? "—" : (Math.round(x * 100) / 100).toFixed(2);
}

function confidenceOf(stored: string): "HIGH" | "MEDIUM" | "LOW" {
  return stored === "HIGH" ? "HIGH" : stored === "LOW" ? "LOW" : "MEDIUM";
}

export const REGIME_SKILL_MIN_SAMPLES = 5;

export const REGIME_SKILL_SPREAD_THRESHOLD_PP = 25;

export interface RegimeSkillRow {

  regime: string;
  n: number;
  directionHitRatePct: number | null;
  excessN: number;
  excessHitRatePct: number | null;
}

export interface RegimeSkillAttribution {
  rows: RegimeSkillRow[];

  unclassified: number;

  regimeDependent: boolean;
  verdict: string;
}

export function attributeSkillByRegime(
  samples: Array<{
    regime: string | null;
    directionHit: boolean | null;
    excessHit: boolean | null;
  }>,
): RegimeSkillAttribution | null {
  const safe = Array.isArray(samples) ? samples : [];
  const usable = safe.filter((s) => s != null && typeof s.regime === "string" && s.regime.length > 0 && typeof s.directionHit === "boolean");
  if (usable.length === 0) return null;
  const unclassified = safe.length - usable.length;

  const byRegime = new Map<string, { hits: number; n: number; excessHits: number; excessN: number }>();
  for (const s of usable) {
    const agg = byRegime.get(s.regime as string) ?? { hits: 0, n: 0, excessHits: 0, excessN: 0 };
    agg.n += 1;
    if (s.directionHit === true) agg.hits += 1;
    if (s.excessHit === true) agg.excessHits += 1;
    if (s.excessHit !== null) agg.excessN += 1;
    byRegime.set(s.regime as string, agg);
  }
  const rows: RegimeSkillRow[] = [...byRegime.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([regime, agg]) => ({
      regime,
      n: agg.n,
      directionHitRatePct: agg.n > 0 ? (agg.hits / agg.n) * 100 : null,
      excessN: agg.excessN,
      excessHitRatePct: agg.excessN > 0 ? (agg.excessHits / agg.excessN) * 100 : null,
    }));

  const measured = rows.filter((r) => r.n >= REGIME_SKILL_MIN_SAMPLES && r.directionHitRatePct !== null);
  let regimeDependent = false;
  if (measured.length >= 2) {
    const rates = measured.map((r) => r.directionHitRatePct as number);
    const spread = Math.max(...rates) - Math.min(...rates);
    regimeDependent = spread > REGIME_SKILL_SPREAD_THRESHOLD_PP;
  }

  const best = measured.length > 0 ? measured.reduce((a, b) => ((b.directionHitRatePct as number) > (a.directionHitRatePct as number) ? b : a)) : null;
  const worst = measured.length > 0 ? measured.reduce((a, b) => ((b.directionHitRatePct as number) < (a.directionHitRatePct as number) ? b : a)) : null;
  const dp = (x: number): string => `${Math.round(x * 10) / 10}%`;
  const verdict =
    measured.length < 2
      ? `only ${measured.length} regime cell${measured.length === 1 ? "" : "s"} has the ${REGIME_SKILL_MIN_SAMPLES}-sample floor — no regime comparison exists yet (honest pending)`
      : regimeDependent
        ? `REGIME-DEPENDENT skill: ${best?.regime} ${dp(best?.directionHitRatePct ?? 0)} vs ${worst?.regime} ${dp(worst?.directionHitRatePct ?? 0)} — a spread beyond ${REGIME_SKILL_SPREAD_THRESHOLD_PP}pp means the calls only work in some regimes; read the pooled hit rate as an average over regimes you may not be in`
        : `regime-stable skill: ${best?.regime} ${dp(best?.directionHitRatePct ?? 0)} vs ${worst?.regime} ${dp(worst?.directionHitRatePct ?? 0)} — the hit rate does not depend materially on the regime the call was made in (spread within ${REGIME_SKILL_SPREAD_THRESHOLD_PP}pp)`;

  return { rows, unclassified, regimeDependent, verdict };
}

export const REGIME_CALIBRATION_MIN_SAMPLES = 10;

export const REGIME_CALIBRATION_GAP_PP = 8;

export type RegimeCalibrationVerdict = "IMMATURE" | "CALIBRATED" | "OPTIMISTIC" | "PESSIMISTIC";

export interface RegimeCalibrationRow {
  regime: string;
  n: number;

  meanImpliedPUp: number;
  observedUpRate: number;

  gapPp: number;

  brierScore: number;
  verdict: RegimeCalibrationVerdict;
}

export interface RegimeCalibration {
  rows: RegimeCalibrationRow[];

  unclassified: number;
  verdict: string;
}

export function calibrationByRegime(
  samples: Array<{ regime: string | null; pUp: number; outcome: 0 | 1 }>,
): RegimeCalibration | null {
  const safe = Array.isArray(samples) ? samples : [];
  const usable = safe.filter(
    (s) => s != null && typeof s.regime === "string" && s.regime.length > 0 && Number.isFinite(s.pUp) && (s.outcome === 0 || s.outcome === 1),
  );
  if (usable.length === 0) return null;
  const unclassified = safe.length - usable.length;

  const byRegime = new Map<string, { sumP: number; n: number; ups: number; brier: number }>();
  for (const s of usable) {
    const agg = byRegime.get(s.regime as string) ?? { sumP: 0, n: 0, ups: 0, brier: 0 };
    agg.n += 1;
    agg.sumP += s.pUp;
    agg.ups += s.outcome;
    agg.brier += (s.pUp - s.outcome) ** 2;
    byRegime.set(s.regime as string, agg);
  }
  const rows: RegimeCalibrationRow[] = [...byRegime.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([regime, agg]) => {
      const meanP = agg.sumP / agg.n;
      const observed = agg.ups / agg.n;
      const gapPp = (meanP - observed) * 100;
      const verdict: RegimeCalibrationVerdict =
        agg.n < REGIME_CALIBRATION_MIN_SAMPLES
          ? "IMMATURE"
          : Math.abs(gapPp) <= REGIME_CALIBRATION_GAP_PP
            ? "CALIBRATED"
            : gapPp > 0
              ? "OPTIMISTIC"
              : "PESSIMISTIC";
      return { regime, n: agg.n, meanImpliedPUp: meanP, observedUpRate: observed, gapPp, brierScore: agg.brier / agg.n, verdict };
    });

  const graded = rows.filter((r) => r.verdict !== "IMMATURE");
  const worst = graded.length > 0 ? graded.reduce((a, b) => (Math.abs(b.gapPp) > Math.abs(a.gapPp) ? b : a)) : null;
  const pct = (x: number): string => `${Math.round(x * 1000) / 10}%`;
  const verdict =
    graded.length === 0
      ? `every regime bucket is below the ${REGIME_CALIBRATION_MIN_SAMPLES}-pair floor — honestly IMMATURE until pairs mature (a 65% bull-regime up-rate and a 40% bear-regime up-rate would be ONE miscalibrated pooled number; this table separates them the day a floor is crossed)`
      : worst!.verdict === "CALIBRATED"
        ? `regime-conditional calibration: every matured bucket sits within ±${REGIME_CALIBRATION_GAP_PP}pp of its implied up-probability (${graded
            .map((r) => `${r.regime} ${pct(r.meanImpliedPUp)}→${pct(r.observedUpRate)}`)
            .join(", ")}) — the probabilities are honest PER REGIME, not just pooled`
        : `regime-conditional calibration: the ${worst!.regime} bucket is ${worst!.verdict} — implied ${pct(worst!.meanImpliedPUp)} vs observed ${pct(
            worst!.observedUpRate,
          )} (${worst!.gapPp >= 0 ? "+" : ""}${Math.round(worst!.gapPp * 10) / 10}pp); the pooled number hides exactly this`;
  return { rows, unclassified, verdict };
}

export const CRPS_SCENARIO_WEIGHTS = [0.25, 0.5, 0.25] as const;

export const CRPS_MIN_ROWS = 10;

export function crpsBandPct(
  bearPct: number | null,
  basePct: number | null,
  bullPct: number | null,
  realizedPct: number | null,
): number | null {
  const x0 = isNum(bearPct) ? (bearPct as number) : null;
  const x1 = isNum(basePct) ? (basePct as number) : null;
  const x2 = isNum(bullPct) ? (bullPct as number) : null;
  const y = isNum(realizedPct) ? (realizedPct as number) : null;
  if (x0 === null || x1 === null || x2 === null || y === null) return null;
  const w = CRPS_SCENARIO_WEIGHTS;
  const x = [x0, x1, x2];
  let firstTerm = 0;
  for (let i = 0; i < 3; i++) firstTerm += w[i] * Math.abs(x[i] - y);
  let spreadTerm = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      spreadTerm += w[i] * w[j] * Math.abs(x[i] - x[j]);
    }
  }
  return firstTerm - 0.5 * spreadTerm;
}

export interface CrpsSummary {

  n: number;

  meanCrps: number;

  skillScore: number | null;
}

export function crpsSummary(
  rows: Array<{
    bearPct: number | null;
    basePct: number | null;
    bullPct: number | null;
    realizedPct: number | null;
  }>,
): CrpsSummary | null {
  const safe = Array.isArray(rows) ? rows : [];
  const crpsValues: number[] = [];
  const naiveValues: number[] = [];
  for (const r of safe) {
    if (r == null) continue;
    const c = crpsBandPct(r.bearPct, r.basePct, r.bullPct, r.realizedPct);
    if (c === null) continue;
    crpsValues.push(c);

    naiveValues.push(Math.abs((r.basePct as number) - (r.realizedPct as number)));
  }
  const n = crpsValues.length;
  if (n < CRPS_MIN_ROWS) return null;
  const meanCrps = mean(crpsValues);
  const meanNaive = mean(naiveValues);
  if (meanCrps === null) return null;
  const skillScore =
    meanNaive !== null && Number.isFinite(meanNaive) && meanNaive > 0
      ? 1 - meanCrps / meanNaive
      : null;
  return { n, meanCrps, skillScore };
}

export const PIT_MIN_OBSERVATIONS = 50;

export const PIT_SHAPE_EXCESS_PCT = 25;

export const PIT_SKEW_TOLERANCE = 0.08;

export interface PitDecile {

  lo: number;

  hi: number;

  count: number;

  expected: number;
}

export type PitShape =
  | "UNIFORM_OK"
  | "U_SHAPED_OVERCONFIDENT"
  | "HUMPED_UNDERCONFIDENT"
  | "SKEWED_HIGH"
  | "SKEWED_LOW"

  | "INSUFFICIENT";

export interface PitResult {

  deciles: PitDecile[];

  n: number;

  meanU: number;

  maxDeviationPct: number;
  shape: PitShape;

  note: string;
}

export function pitUniformity(
  observations: Array<{ point: number; realized: number; bandHalfWidth: number | null }>,
): PitResult | null {
  const safe = Array.isArray(observations) ? observations : [];
  const us: number[] = [];
  let excluded = 0;
  for (const o of safe) {
    if (o == null) {
      excluded += 1;
      continue;
    }

    if (!isNum(o.bandHalfWidth) || (o.bandHalfWidth as number) <= 0) {
      excluded += 1;
      continue;
    }
    if (!isNum(o.point) || !isNum(o.realized)) {
      excluded += 1;
      continue;
    }
    const z = ((o.realized as number) - (o.point as number)) / (o.bandHalfWidth as number);
    const u = normalCdf(z);
    if (!Number.isFinite(u)) {
      excluded += 1;
      continue;
    }
    us.push(u);
  }
  const n = us.length;
  if (n < PIT_MIN_OBSERVATIONS) return null;

  const expected = n / 10;
  const deciles: PitDecile[] = [];
  for (let j = 0; j < 10; j++) {
    const lo = j / 10;
    const hi = (j + 1) / 10;
    const count = us.filter((u) => u >= lo && (u < hi || (j === 9 && u <= 1))).length;
    deciles.push({ lo, hi, count, expected });
  }

  const meanU = mean(us) as number;
  const maxDeviationPct = Math.max(
    ...deciles.map((d) => (Math.abs(d.count - d.expected) / d.expected) * 100),
  );

  const edgeCount = deciles[0].count + deciles[1].count + deciles[8].count + deciles[9].count;
  const edgeExpected = (4 * n) / 10;
  const middleCount = deciles[3].count + deciles[4].count + deciles[5].count + deciles[6].count;
  const middleExpected = (4 * n) / 10;
  const excessFactor = PIT_SHAPE_EXCESS_PCT / 100;
  const dev = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);
  const meanUDp = (Math.round(meanU * 1000) / 1000).toFixed(3);

  let shape: PitShape;
  let reading: string;
  if (edgeCount - edgeExpected > excessFactor * edgeExpected && middleCount < middleExpected) {
    shape = "U_SHAPED_OVERCONFIDENT";
    reading = `U-shaped PIT — realizations pile at the band EDGES (edge deciles 1-2+9-10: ${edgeCount} vs ${edgeExpected} expected, +${dev(((edgeCount - edgeExpected) / edgeExpected) * 100)}%; middle deciles 4-7: ${middleCount} vs ${middleExpected}): the bands are TOO NARROW — treat the stated confidence as overconfidence (a stated 90% band is covering like a 70% one)`;
  } else if (middleCount - middleExpected > excessFactor * middleExpected && edgeCount < edgeExpected) {
    shape = "HUMPED_UNDERCONFIDENT";
    reading = `Humped PIT — realizations pile at the CENTER (middle deciles 4-7: ${middleCount} vs ${middleExpected} expected, +${dev(((middleCount - middleExpected) / middleExpected) * 100)}%; edges: ${edgeCount} vs ${edgeExpected}): the bands are TOO WIDE — the model hedges more than the market demands (tighten, or say less with more confidence)`;
  } else if (meanU - 0.5 > PIT_SKEW_TOLERANCE) {
    shape = "SKEWED_HIGH";
    reading = `Skewed-HIGH PIT (mean u ${meanUDp} > 0.5 by more than ${PIT_SKEW_TOLERANCE}) — realizations land systematically ABOVE the forecast center: the forecasts are TOO LOW`;
  } else if (0.5 - meanU > PIT_SKEW_TOLERANCE) {
    shape = "SKEWED_LOW";
    reading = `Skewed-LOW PIT (mean u ${meanUDp} < 0.5 by more than ${PIT_SKEW_TOLERANCE}) — realizations land systematically BELOW the forecast center: the forecasts are TOO HIGH`;
  } else {
    shape = "UNIFORM_OK";
    reading = `PIT uniform over ${n} graded call${n === 1 ? "" : "s"} — the bands' shape matches what the market delivered (max decile deviation ${dev(maxDeviationPct)}% vs ${expected} expected per decile; mean u ${meanUDp} — no location bias). A U-shape would mean too-narrow bands, a hump too-wide, a one-sided pile a location bias`;
  }
  const exclusionLine =
    excluded > 0
      ? ` · ${excluded} of ${safe.length} observation${safe.length === 1 ? "" : "s"} excluded (no usable band half-width, or non-finite point/realized — n names what counted, never guessed)`
      : "";
  const note =
    `PIT (Rosenblatt 1952; Diebold/Günther/Tay 1998) over ${n} graded call${n === 1 ? "" : "s"}: u = Φ((realized − point)/σ) with σ = the stored band's half-width (the Gaussian-band assumption); mean u ${meanUDp}; worst decile ${dev(maxDeviationPct)}% off the ${expected} expected. ` +
    reading +
    `.${exclusionLine}`;
  return { deciles, n, meanU, maxDeviationPct, shape, note };
}

export const LOG_SCORE_MIN_OUTCOMES = 10;

export const LOG_PROBABILITY_FLOOR = 1e-6;

export interface LogScoreResult {

  meanLogScore: number;

  n: number;

  note: string;
}

export function meanLogScoreBinary(
  outcomes: Array<{ hit: boolean; probability: number }>,
): number | null {
  const safe = Array.isArray(outcomes) ? outcomes : [];
  const usable = safe.filter(
    (o) => o != null && typeof o.hit === "boolean" && isNum(o.probability),
  );
  const n = usable.length;
  if (n < LOG_SCORE_MIN_OUTCOMES) return null;
  let sum = 0;
  for (const o of usable) {
    const p = Math.min(1 - LOG_PROBABILITY_FLOOR, Math.max(LOG_PROBABILITY_FLOOR, o.probability as number));
    const y = o.hit ? 1 : 0;
    sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return sum / n;
}

function bandHalfWidthPct(r: { bearPct: number | null; bullPct: number | null }): number | null {
  if (!isNum(r.bearPct) || !isNum(r.bullPct)) return null;
  const bear = r.bearPct as number;
  const bull = r.bullPct as number;
  if (!(bull > bear)) return null;
  return (bull - bear) / 2;
}

function logScoreSummary(
  outcomes: Array<{ hit: boolean; probability: number }>,
  pairsWithoutProbability: number,
): LogScoreResult | null {
  const usable = (Array.isArray(outcomes) ? outcomes : []).filter(
    (o) => o != null && typeof o.hit === "boolean" && isNum(o.probability),
  );
  const m = meanLogScoreBinary(usable);
  if (m === null) return null;
  const n = usable.length;
  const dp4 = (x: number): string => (Math.round(x * 10000) / 10000).toFixed(4);
  const exclusions =
    pairsWithoutProbability > 0
      ? ` · ${pairsWithoutProbability} matured pair${pairsWithoutProbability === 1 ? "" : "s"} without a usable band excluded (no stated probability — never guessed)`
      : "";
  return {
    meanLogScore: m,
    n,
    note:
      `Mean log score ${dp4(m)} over ${n} matured banded outcome${n === 1 ? "" : "s"} — the STRICTEST proper scoring rule: the same band-implied up-probability the Brier grades (bull/(bull−bear), poles 0.9/0.1, clamped [0.05, 0.95] — bandImpliedPUp, the ONE definition), scored as −[y·ln p + (1−y)·ln(1−p)]. ln 2 = 0.6931 is the coin flip; a confident miss bleeds exponentially (−ln(0.05) = 2.9957 per miss at this convention's knife edge)${exclusions}`,
  };
}

export type HorizonBucket = "1Y" | "2Y" | "3Y+" | "MIXED";

export interface HorizonCalibrationEntry {
  horizonBucket: HorizonBucket;

  rows: number;

  curve: CalibrationCurve | null;

  note: string;
}

export function horizonBucketOf(horizonMonths: number): HorizonBucket {
  if (typeof horizonMonths !== "number" || !Number.isFinite(horizonMonths)) return "MIXED";
  if (horizonMonths >= 10 && horizonMonths <= 14) return "1Y";
  if (horizonMonths >= 22 && horizonMonths <= 26) return "2Y";
  if (horizonMonths >= 36) return "3Y+";
  return "MIXED";
}

export function calibrationByHorizon(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
  options?: BenchmarkOptions,
): HorizonCalibrationEntry[] | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => !isRefused(r));
  if (safeRows.length === 0) return null;

  const buckets = new Map<HorizonBucket, AccuracyRow[]>();
  for (const r of safeRows) {
    const key = horizonBucketOf(r.horizonMonths);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(r);
  }

  const order: HorizonBucket[] = ["1Y", "2Y", "3Y+", "MIXED"];
  const out: HorizonCalibrationEntry[] = [];
  for (const key of order) {
    const subset = buckets.get(key);
    if (!subset || subset.length === 0) continue;
    const curve = buildCalibrationCurve(subset, nowMs, options);
    const pairs = curve !== null ? curve.deciles.reduce((s, d) => s + d.n, 0) : 0;
    const note =
      curve !== null
        ? `${key} bucket (${subset.length} row${subset.length === 1 ? "" : "s"} of stored horizon ${bucketRuleText(key)}): the curve below pools its matured (prediction, checkpoint) pairs through the SAME decile machinery as the pooled curve — ${pairs} pair${pairs === 1 ? "" : "s"} scored`
        : `${key} bucket (${subset.length} row${subset.length === 1 ? "" : "s"} of stored horizon ${bucketRuleText(key)}): ZERO evaluated (prediction, checkpoint) pairs — below the curve's own floor, honestly null (the bucket exists, the curve does not)`;
    out.push({ horizonBucket: key, rows: subset.length, curve, note });
  }
  return out;
}

function bucketRuleText(bucket: HorizonBucket): string {
  switch (bucket) {
    case "1Y":
      return "10–14 months";
    case "2Y":
      return "22–26 months";
    case "3Y+":
      return "36+ months";
    case "MIXED":
      return "outside 10–14 / 22–26 / 36+ (or unbucketable)";
  }
}

export function assessPredictionAccuracy(
  rows: AccuracyRow[],
  nowMs: number = Date.now(),
  options?: AssessPredictionAccuracyOptions,
): AccuracyLedger {
  const benchName = benchmarkName(options);
  const notes: string[] = [
    `Beat-the-market (excess) hit rate is the PRIMARY number: the share of scored cases where the stock's realized move beat ${benchName} over the same window — the value-added test. A +10% call in a +20% market is a miss; a −5% call in a −20% market is a win. Cases without a resolved benchmark leg are excluded from the excess count, never guessed.`,
    "Direction hit rate counts SIGN agreement — a +1% call met by a +0.2% reality is a hit (the coin-flip baseline is 50%).",
    "Every hit rate rides its sample size: over n scored cases a coin flip lands anywhere inside the 95% band of 50% ± the binomial noise band (±21.9pp at n=20, ±9.8pp at n=100) — 60% over 20 cases is not yet skill.",
    "Band coverage: the share of scored cases where the actual move landed inside the predicted bear–bull band.",
    "A matured checkpoint with no resolvable stored price (thin price history) counts as unresolvable — it is never scored and never silently dropped.",
    "The realized move is measured from the price stored AT prediction time to the stored close nearest the checkpoint — the same local price series the predictions were built on.",
    "Refused predictions (no defensible growth base) are counted in the refusal share but never scored — an honest refusal made no call to grade.",
    `The method league judges every stored method at 12/36/60-month checkpoints with the same math; the calibration curve pools all scored calls into predicted-vs-realized deciles (in excess space vs ${benchName} whenever benchmark legs resolved).`,
  ];

  const safeRows = Array.isArray(rows) ? rows : [];
  const totalSnapshots = safeRows.length;

  const refusedRows = safeRows.filter(isRefused);
  const scoredRows = safeRows.filter((r) => !isRefused(r));
  const refusalReasonsIn = Array.isArray(options?.refusalReasons) ? options!.refusalReasons! : [];
  const latestReasons: string[] = [];
  for (const reason of refusalReasonsIn) {
    if (typeof reason !== "string" || reason.length === 0) continue;
    if (!latestReasons.includes(reason)) latestReasons.push(reason);
    if (latestReasons.length >= 3) break;
  }
  const refusals: RefusalStats = {
    count: refusedRows.length,
    ratePct: totalSnapshots > 0 ? (refusedRows.length / totalSnapshots) * 100 : null,
    latestReasons,
  };

  const buildStats = (subset: AccuracyRow[]): CheckpointStats[] =>
    CHECKPOINT_MONTHS.map((months) => {
      const st = emptyStats(months);
      const absErrors: number[] = [];
      for (const r of subset) {
        const realized = realizedFor(r, months);
        const matured = nowMs >= checkpointDate(r.createdAt, months).getTime();
        if (!matured) {
          st.pending += 1;
          continue;
        }
        if (!isNum(realized)) {
          st.unresolvable += 1;
          continue;
        }
        if (!isNum(r.basePct)) continue;
        st.evaluated += 1;
        if (Math.sign(realized) === Math.sign(r.basePct)) st.hitCount += 1;
        absErrors.push(Math.abs(realized - r.basePct));
        if (isNum(r.bearPct) && isNum(r.bullPct)) {
          st.bandEvaluated += 1;
          if (r.bearPct <= realized && realized <= r.bullPct) st.bandCoveredCount += 1;
        }

        const benchmark = benchmarkFor(r, months);
        if (isNum(benchmark)) {
          st.excessEvaluated += 1;
          if (realized > benchmark) st.excessHitCount += 1;
        }
      }
      if (st.evaluated > 0) {
        st.directionHitRatePct = (st.hitCount / st.evaluated) * 100;
        st.meanAbsErrorPct = absErrors.reduce((s, x) => s + x, 0) / absErrors.length;
      }
      if (st.excessEvaluated > 0) st.excessHitRatePct = (st.excessHitCount / st.excessEvaluated) * 100;
      if (st.bandEvaluated > 0) st.bandCoveragePct = (st.bandCoveredCount / st.bandEvaluated) * 100;
      return st;
    });

  const checkpoints = buildStats(scoredRows);

  const order = ["HIGH", "MEDIUM", "LOW"];
  const tiers = new Map<string, AccuracyRow[]>();
  for (const r of scoredRows) {
    const key = order.includes(r.confidence) ? r.confidence : "OTHER";
    if (!tiers.has(key)) tiers.set(key, []);
    tiers.get(key)!.push(r);
  }
  const byConfidence: ConfidenceBreakdown[] = [];
  const tierKeys = [...tiers.keys()].sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  for (const key of tierKeys) {
    const subset = tiers.get(key)!;
    const cps = buildStats(subset);
    const evaluatedAll = cps.reduce((s, c) => s + c.evaluated, 0);
    const hitsAll = cps.reduce((s, c) => s + c.hitCount, 0);
    const excessEvaluatedAll = cps.reduce((s, c) => s + c.excessEvaluated, 0);
    const excessHitsAll = cps.reduce((s, c) => s + c.excessHitCount, 0);
    byConfidence.push({
      confidence: key,
      totalSnapshots: subset.length,
      checkpoints: cps,
      directionHitRatePctAll: evaluatedAll > 0 ? (hitsAll / evaluatedAll) * 100 : null,
      excessHitRatePctAll: excessEvaluatedAll > 0 ? (excessHitsAll / excessEvaluatedAll) * 100 : null,
    });
  }

  let nextCheckpointAt: string | null = null;
  if (scoredRows.length > 0) {
    let earliestFuture: number | null = null;
    for (const r of scoredRows) {
      for (const m of CHECKPOINT_MONTHS) {
        const cp = checkpointDate(r.createdAt, m).getTime();
        if (cp > nowMs && (earliestFuture === null || cp < earliestFuture)) earliestFuture = cp;
      }
    }
    if (earliestFuture !== null) nextCheckpointAt = new Date(earliestFuture).toISOString();
  }

  const league = buildMethodLeague(safeRows, nowMs, options);
  const calibration = buildCalibrationCurve(safeRows, nowMs, options);

  const brierRows: BrierSkillRow[] = [];

  const crpsRows: Array<{ bearPct: number | null; basePct: number | null; bullPct: number | null; realizedPct: number | null }> = [];

  const pitObservations: Array<{ point: number; realized: number; bandHalfWidth: number | null }> = [];
  const logOutcomes: Array<{ hit: boolean; probability: number }> = [];
  let logPairsWithoutProbability = 0;
  for (const r of scoredRows) {
    if (!isNum(r.basePct)) continue;
    for (const months of CHECKPOINT_MONTHS) {
      if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
      const realized = realizedFor(r, months);
      if (!isNum(realized)) continue;
      brierRows.push({ bearPct: r.bearPct, bullPct: r.bullPct, realizedPct: realized });
      crpsRows.push({ bearPct: r.bearPct, basePct: r.basePct, bullPct: r.bullPct, realizedPct: realized });

      const halfWidth = bandHalfWidthPct(r);
      if (halfWidth !== null) {
        pitObservations.push({ point: r.basePct as number, realized: realized as number, bandHalfWidth: halfWidth });
      }
      const p = bandImpliedPUp(r.bearPct, r.bullPct);
      if (p !== null) logOutcomes.push({ hit: (realized as number) > 0, probability: p });
      else logPairsWithoutProbability += 1;
    }
  }
  const brier = brierSkillScore(brierRows);
  const crps = crpsSummary(crpsRows);
  const pit = pitUniformity(pitObservations);
  const logScore = logScoreSummary(logOutcomes, logPairsWithoutProbability);

  const horizonCalibration = calibrationByHorizon(safeRows, nowMs, options);

  const evaluatedTotal = checkpoints.reduce((s, c) => s + c.evaluated, 0);
  const excessEvaluatedTotal = checkpoints.reduce((s, c) => s + c.excessEvaluated, 0);
  let overallVerdict: string;
  if (totalSnapshots === 0) {
    overallVerdict =
      "The accuracy ledger is empty — the ledger starts filling as predictions mature: every PREDICT 12M run stores a dated snapshot, and the first 3-month checkpoint lands 3 months after the first stored prediction.";
  } else if (evaluatedTotal === 0) {
    const pending = checkpoints.reduce((s, c) => s + c.pending, 0);
    overallVerdict = nextCheckpointAt
      ? `${totalSnapshots} prediction snapshot${totalSnapshots === 1 ? "" : "s"} stored, ${pending} checkpoint${pending === 1 ? "" : "s"} still maturing — nothing is scoreable yet (the first verdict lands ${new Date(nextCheckpointAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}). An unscored ledger is an honest ledger; no number is invented to fill the table.`
      : `${totalSnapshots} prediction snapshot${totalSnapshots === 1 ? "" : "s"} stored but none could be scored — the stored price history is too thin to resolve the realized moves. The snapshots stay; the scoring waits for data.`;
  } else {

    const lead = [...checkpoints].sort((a, b) => b.checkpointMonths - a.checkpointMonths).find((c) => c.evaluated > 0)!;
    const missLine = `average miss ${pct(lead.meanAbsErrorPct ?? 0)}, bear–bull band covered the actual move ${lead.bandCoveragePct !== null ? pct(lead.bandCoveragePct) : "n/a (no bands stored)"}`;
    const parts: string[] =
      lead.excessEvaluated > 0
        ? [
            `${lead.checkpointMonths}-month checks: beat the market in ${lead.excessHitCount} of ${lead.excessEvaluated} matured case${lead.excessEvaluated === 1 ? "" : "s"} (a coin flip is 50%) — graded against ${benchName}; absolute direction ${pct(lead.directionHitRatePct ?? 0)} of ${lead.evaluated} (a +10% call in a +20% market is a miss on the beat-market test), ${missLine}.`,
          ]
        : [
            `${lead.checkpointMonths}-month checks: direction called correctly in ${pct(lead.directionHitRatePct ?? 0)} of ${lead.evaluated} matured case${lead.evaluated === 1 ? "" : "s"} (a coin flip is 50%), ${missLine}. No benchmark legs resolved — the beat-the-market verdict needs the benchmark's stored price history.`,
          ];

    const leadRate = lead.excessEvaluated > 0 ? lead.excessHitRatePct : lead.directionHitRatePct;
    const leadN = lead.excessEvaluated > 0 ? lead.excessEvaluated : lead.evaluated;
    if (leadRate != null && leadN > 0) {
      const band = coinFlipBandPct(leadN);
      if (band != null) {
        parts.push(
          distinguishableFromCoinFlip(leadRate, leadN)
            ? `At n=${leadN} this hit rate sits OUTSIDE the ±${band}pp coin-flip band — it is statistically distinguishable from a coin.`
            : `At n=${leadN} a coin flip would land anywhere inside ±${band}pp of 50% — this hit rate is not yet distinguishable from a coin.`,
        );
      }
    }
    const calib = byConfidence
      .filter((t) => t.directionHitRatePctAll !== null || t.excessHitRatePctAll !== null)
      .map((t) => {
        const n = t.checkpoints.reduce((s, c) => s + c.evaluated, 0);
        return t.excessHitRatePctAll !== null
          ? `${t.confidence} ${pct(t.excessHitRatePctAll)} beat-mkt (${pct(t.directionHitRatePctAll ?? 0)} abs) of ${n}`
          : `${t.confidence} ${pct(t.directionHitRatePctAll ?? 0)} of ${n}`;
      });
    if (calib.length > 1) {
      parts.push(`Confidence calibration across all checkpoints: ${calib.join(" · ")} — the tiers should separate (HIGH above LOW); if they do not, the confidence labels are over-claiming.`);
    }
    if (brier !== null) {
      parts.push(`Brier skill score ${brier.skillScore >= 0 ? "+" : ""}${(Math.round(brier.skillScore * 1000) / 1000).toFixed(3)} over ${brier.n} matured banded call${brier.n === 1 ? "" : "s"} — 0 is exactly the coin flip, positive is skill, negative is worse than the coin.`);
    }
    const pending = checkpoints.reduce((s, c) => s + c.pending, 0);
    if (pending > 0) parts.push(`${pending} checkpoint${pending === 1 ? "" : "s"} still maturing — this ledger grows with time, not with optimism.`);
    if (refusals.count > 0) {
      parts.push(`${refusals.count} refusal${refusals.count === 1 ? "" : "s"} recorded (${refusals.ratePct !== null ? pct(refusals.ratePct) : "n/a"} of all stored calls) — counted, never hidden.`);
    }
    overallVerdict = parts.join(" ");

    if (excessEvaluatedTotal === 0) {
      notes.push(`No benchmark legs resolved across ${evaluatedTotal} scored case${evaluatedTotal === 1 ? "" : "s"} — the beat-the-market (excess) verdicts are unavailable this pass and absolute direction stands alone.`);
    }
  }

  return {
    totalSnapshots,
    empty: totalSnapshots === 0,
    checkpoints,
    byConfidence,
    refusals,
    league,
    calibration,
    brierSkillScore: brier,

    crps,

    pit,
    logScore,
    calibrationByHorizon: horizonCalibration,
    overallVerdict,
    notes,
    nextCheckpointAt,
  };
}

export type SizeBucket = "large" | "mid" | "small" | "micro";

export interface SizeMatchedRow {

  realizedPct: number;

  benchmarkPct: number;

  bucket: SizeBucket | null;
}

export interface SizeMatchedBucketStat {
  bucket: SizeBucket;
  n: number;

  medianExcessPp: number | null;

  beatRate: number | null;
}

export interface SizeMatchedBenchmarkRead {
  buckets: SizeMatchedBucketStat[];

  sizeGapPp: number | null;
  nGraded: number;
  nUnbucketed: number;
  note: string;
}

export const SIZE_MATCHED_MIN_ROWS = 5;

export function sizeMatchedBenchmarkRead(rows: ReadonlyArray<SizeMatchedRow>): SizeMatchedBenchmarkRead {
  const usable = (Array.isArray(rows) ? rows : []).filter(
    (r) =>
      r != null &&
      typeof r.realizedPct === "number" && Number.isFinite(r.realizedPct) &&
      typeof r.benchmarkPct === "number" && Number.isFinite(r.benchmarkPct),
  );
  const bucketed = usable.filter((r) => r.bucket !== null) as Array<{ realizedPct: number; benchmarkPct: number; bucket: SizeBucket }>;
  const nUnbucketed = usable.length - bucketed.length;
  const order: SizeBucket[] = ["large", "mid", "small", "micro"];
  const stats: SizeMatchedBucketStat[] = order.map((b) => {
    const inBucket = bucketed.filter((r) => r.bucket === b);
    const excesses = inBucket.map((r) => r.realizedPct - r.benchmarkPct).sort((x, y) => x - y);
    if (inBucket.length < SIZE_MATCHED_MIN_ROWS) {
      return { bucket: b, n: inBucket.length, medianExcessPp: null, beatRate: null };
    }
    const median = excesses.length % 2 === 1
      ? excesses[(excesses.length - 1) / 2]!
      : (excesses[excesses.length / 2 - 1]! + excesses[excesses.length / 2]!) / 2;
    return {
      bucket: b,
      n: inBucket.length,
      medianExcessPp: Math.round(median * 100) / 100,
      beatRate: Math.round((excesses.filter((x) => x > 0).length / excesses.length) * 1000) / 1000,
    };
  });
  const large = stats.find((s) => s.bucket === "large")!;
  const smallish = ["small", "micro"]
    .map((b) => stats.find((s) => s.bucket === b)!)
    .filter((s) => s.medianExcessPp !== null);
  const smallishN = smallish.reduce((acc, s) => acc + s.n, 0);
  const smallishMedian =
    smallishN > 0 ? smallish.reduce((acc, s) => acc + (s.medianExcessPp as number) * s.n, 0) / smallishN : null;
  const sizeGapPp =
    smallishMedian !== null && large.medianExcessPp !== null
      ? Math.round((smallishMedian - large.medianExcessPp) * 100) / 100
      : null;
  const parts = stats
    .filter((s) => s.n > 0)
    .map((s) => `${s.bucket} n=${s.n}${s.medianExcessPp !== null ? ` median excess ${s.medianExcessPp >= 0 ? "+" : ""}${s.medianExcessPp}pp` : " (below the floor)"}`);
  const note =
    `every name is graded against the ONE stored benchmark series (a large-cap proxy — no smallcap TRI series is stored yet, plan 2.12); the size decomposition makes the mismatch visible: ${parts.join(" · ")}${nUnbucketed > 0 ? ` · ${nUnbucketed} unbucketed (excluded, never guessed)` : ""}${
      sizeGapPp !== null
        ? ` — the small/micro crowd's n-weighted mean of bucket medians sits ${sizeGapPp >= 0 ? "+" : ""}${sizeGapPp}pp vs the large-cap crowd's median: the size gap the proxy cannot carry, NAMED (plan 4.8; v1.1.6: labelled as the pooled mean of the small/micro bucket medians, not a pooled median — the per-row excesses are not retained here)`
        : " — the size gap stays unsaid until both sides carry the floor"
    }`;
  return { buckets: stats, sizeGapPp, nGraded: usable.length, nUnbucketed, note };
}
