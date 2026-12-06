import { db } from "@/lib/db";
import {
  resolveNearestCloseMove,
  checkpointDate,
  spearmanICConfidenceInterval,
  type AccuracyRow,
  type SpearmanICCI,
} from "@/lib/engine/prediction-accuracy";
import { istDateKey } from "@/lib/engine/order-tracking";
import {
  FAST_SIGNAL_GROUP_FACTORS,
  predictForward,
} from "@/lib/engine/forward-prediction";
import { SIGNAL_HALF_LIVES_SETTING_KEY, measureHalfLifeMonths } from "@/lib/engine/signal-decay";
import { purgedTrainTestSplit } from "@/lib/engine/walk-forward-backfill";
import {
  BIAS_OFFSET_MIN_SAMPLES,
  CONFIDENCE_BLEND_MIN_SAMPLES,
  PREDICTION_BIAS_OFFSETS_SETTING_KEY,
  PREDICTION_CONFIDENCE_BLEND_SETTING_KEY,
  PREDICTION_WEIGHTS_SETTING_KEY,
  computeBiasOffsets,
  computeConfidenceBlend,
  computeLearnedWeights,
  countAdjustedFactors,
  learnWeightsRidge,
  parseBiasOffsetStore,
  parseConfidenceBlendStore,
  parseWeightSet,
  rebuildPredictionInputFromEcho,
  shortFactorLabel as shortFastFactorLabel,
  type BiasLearnRow,
  type BiasOffsetStore,
  type ConfidenceBlendRow,
  type ConfidenceBlendStore,
  type LearnedWeightSet,
  type LearningFactorRow,
  type RidgeLearnRow,
} from "@/lib/engine/self-learning-weights";
import {
  EMPIRICAL_BAND_MIN_SAMPLES,
  PREDICTION_BAND_CALIBRATION_SETTING_KEY,
  computeEmpiricalBandMultipliers,
  parseBandCalibrationStore,
  type BandCalibrationStore,
  type EmpiricalBandTierCoverage,
} from "@/lib/engine/band-calibration";
import {
  assessMarketRegime,
  regimeLabelOf,
  type IndicatorRow,
  type MarketFlowRow,
} from "@/lib/engine/market-regime";

import { fitJointCoefficients, type JointCoefficientFitResult } from "@/lib/engine/joint-coefficient-fit";

import { challengeGate } from "@/lib/engine/champion-challenger";

import { SCORE_CI_HIGH_MAX, SCORE_CI_MEDIUM_MAX } from "@/lib/engine/score-confidence";
import {
  MASTER_EVIDENCE_SETTING_KEY,
  MASTER_RULE_ID_BY_COLUMN,

  HEADLINE_SCORE_COLUMNS,
  scoreBandCalibration,
  type ScoreBandCalibrationRow,
  compositeOverlap,
  capSensitivityStudy,
  intervalCoverageBacktest,
  deriveMasterEvidenceStore,
  icTermStructure,
  SCORE_EVIDENCE_MIN_ROWS,
  type ScoreEvidenceResult,
} from "@/lib/engine/score-ic-spreads";
import { resolveForwardReturn, buildScoreEvidenceByHorizon } from "@/lib/market-data/master-evidence-store";

export const DAY_MS = 86_400_000;

export const READ_CAP = 2000;

export const BENCHMARK_TICKER = "NIFTYBEES";

export interface SnapRow {
  ticker: string;
  createdAt: Date;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}

export interface AccuracyContext {
  snapRows: SnapRow[];
  tickers: string[];
  accuracyRows: AccuracyRow[];
  refusalReasons: string[];
  latestCloses: Record<string, number | null>;
  resolveRealized: (row: SnapRow, months: number) => number | null;

  market: MarketContext;
}

export interface MarketContext {
  benchPoints: Array<{ dateKey: string; close: number }>;
  resolveMarketReturn: (row: SnapRow, months: number) => number | null;
}

export interface DividendContext {
  dividendsByTicker: Map<string, Array<{ exDateKey: string; amount: number }>>;
  usable: boolean;
  note: string;
}

export async function loadAccuracyContext(): Promise<AccuracyContext> {
  const nowMs = Date.now();
  const market = await loadMarketContext();

  const twelveMonthCutoff = new Date(nowMs - 366 * DAY_MS);
  const maturedRows = (await db.predictionSnapshot.findMany({
    where: { createdAt: { lte: twelveMonthCutoff } },
    orderBy: { createdAt: "asc" },
    take: READ_CAP,
  })) as SnapRow[];
  const recentRows = (await db.predictionSnapshot.findMany({
    orderBy: { createdAt: "desc" },
    take: READ_CAP,
  })) as SnapRow[];

  const rowKey = (r: SnapRow): string =>
    `${(r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt)).getTime()}|${r.ticker}|${r.method}|${r.dateKey}`;
  const seen = new Set<string>();
  const snapRows: SnapRow[] = [];
  for (const r of recentRows) {
    const k = rowKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    snapRows.push(r);
  }
  for (const r of maturedRows) {
    const k = rowKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    snapRows.push(r);
  }

  snapRows.sort(
    (a, b) =>
      (b.createdAt instanceof Date ? b.createdAt : new Date(b.createdAt)).getTime() -
      (a.createdAt instanceof Date ? a.createdAt : new Date(a.createdAt)).getTime(),
  );

  const tickers = [...new Set(snapRows.map((r) => r.ticker))];
  const pointsByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
  for (const ticker of tickers) {
    const earliestKey = snapRows
      .filter((r) => r.ticker === ticker)
      .reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
    const pts = await db.stockPricePoint.findMany({
      where: { ticker, dateKey: { gte: earliestKey } },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    pointsByTicker.set(ticker, pts.map((p) => ({ dateKey: p.dateKey, close: p.close })));
  }

  const resolveRealized = (row: SnapRow, months: number): number | null =>
    resolveNearestCloseMove({
      points: pointsByTicker.get(row.ticker) ?? [],
      priceAtPrediction: row.priceAtPrediction,
      dateKey: row.dateKey,
      createdAt: row.createdAt,
      months,
    });

  const accuracyRows: AccuracyRow[] = snapRows.map((r) => ({
    ticker: r.ticker,
    createdAt: r.createdAt,
    dateKey: r.dateKey,
    priceAtPrediction: r.priceAtPrediction,
    horizonMonths: r.horizonMonths,
    basePct: r.basePct,
    bearPct: r.bearPct,
    bullPct: r.bullPct,
    confidence: r.confidence,
    method: r.method,
    refused: r.method === "forward-prediction-refused",
    realizedPct3m: resolveRealized(r, 3),
    realizedPct6m: resolveRealized(r, 6),
    realizedPct12m: resolveRealized(r, 12),

    realizedPct24m: resolveRealized(r, 24),
    realizedPct36m: resolveRealized(r, 36),
    realizedPct60m: resolveRealized(r, 60),

    benchmarkPct3m: market.resolveMarketReturn(r, 3),
    benchmarkPct6m: market.resolveMarketReturn(r, 6),
    benchmarkPct12m: market.resolveMarketReturn(r, 12),
    benchmarkPct24m: market.resolveMarketReturn(r, 24),
    benchmarkPct36m: market.resolveMarketReturn(r, 36),
    benchmarkPct60m: market.resolveMarketReturn(r, 60),
  }));

  const refusalReasons: string[] = [];
  for (const r of snapRows) {
    if (r.method !== "forward-prediction-refused") continue;
    try {
      const drivers = JSON.parse(r.driversJson || "{}") as { reason?: unknown };
      if (typeof drivers.reason === "string" && drivers.reason.length > 0) refusalReasons.push(drivers.reason);
    } catch (err) {
      console.warn("prediction refusal parse:", err);
    }
  }

  const latestCloses: Record<string, number | null> = {};
  for (const ticker of tickers) {
    const points = pointsByTicker.get(ticker) ?? [];
    latestCloses[ticker] = points.length > 0 ? points[points.length - 1].close : null;
  }

  return { snapRows, tickers, accuracyRows, refusalReasons, latestCloses, resolveRealized, market };
}

async function loadMarketContext(): Promise<MarketContext> {
  let benchPoints: Array<{ dateKey: string; close: number }> = [];
  try {
    const rows = await db.stockPricePoint.findMany({
      where: { ticker: BENCHMARK_TICKER },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    benchPoints = rows.map((p) => ({ dateKey: p.dateKey, close: p.close }));
  } catch {
    benchPoints = [];
  }
  const resolveMarketReturn = (row: SnapRow, months: number): number | null => {
    if (benchPoints.length === 0) return null;

    let base: { dateKey: string; close: number } | null = null;
    for (const p of benchPoints) {
      if (p.dateKey > row.dateKey) break;
      base = p;
    }
    if (base === null) return null;
    const checkpointKey = istDateKey(checkpointDate(row.createdAt, months).getTime());
    const minKey = istDateKey(Date.parse(`${row.dateKey}T00:00:00Z`) + 10 * DAY_MS);
    let end: { dateKey: string; close: number } | null = null;
    for (const p of benchPoints) {
      if (p.dateKey > checkpointKey) break;
      if (p.dateKey < minKey) continue;
      end = p;
    }
    if (end === null) return null;
    return (end.close / base.close - 1) * 100;
  };
  return { benchPoints, resolveMarketReturn };
}

export async function loadDividendContext(tickers: string[]): Promise<DividendContext> {
  const dividendsByTicker = new Map<string, Array<{ exDateKey: string; amount: number }>>();
  let usable = true;
  try {
    if (tickers.length > 0) {
      const rows = await db.dividendEvent.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, exDateKey: true, amount: true },
      });
      for (const r of rows) {
        if (!dividendsByTicker.has(r.ticker)) dividendsByTicker.set(r.ticker, []);
        dividendsByTicker.get(r.ticker)!.push({ exDateKey: r.exDateKey, amount: r.amount });
      }
    }
  } catch {
    usable = false;
  }
  return {
    dividendsByTicker,
    usable,
    note: usable
      ? "total return = price return + the declared dividends per share with ex-dates inside the window (DividendEvent, ₹/share)"
      : "dividends not added — the dividend store was unreadable; total return is the price return alone",
  };
}

export function parseEcho(driversJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(driversJson || "{}");
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function dividendAddPct(row: SnapRow, dividends: DividendContext): number | null {
  if (row.priceAtPrediction == null || row.priceAtPrediction <= 0 || !dividends.usable) return null;
  const checkpointKey = istDateKey(checkpointDate(row.createdAt, 12).getTime());
  const divs = (dividends.dividendsByTicker.get(row.ticker) ?? []).filter(
    (d) => d.exDateKey > row.dateKey && d.exDateKey <= checkpointKey,
  );
  if (divs.length === 0) return 0;
  return (divs.reduce((s, d) => s + d.amount, 0) / row.priceAtPrediction) * 100;
}

export async function sectorAndBucketByTicker(): Promise<{
  sectorByTicker: Map<string, string | null>;
  bucketByTicker: Map<string, string | null>;
}> {
  const sectorByTicker = new Map<string, string | null>();
  const bucketByTicker = new Map<string, string | null>();
  try {
    const companies = await db.company.findMany({
      select: { ticker: true, sector: true, marketCapCr: true },
    });
    for (const c of companies) {
      sectorByTicker.set(c.ticker, c.sector ?? null);
      const mcap = c.marketCapCr;
      bucketByTicker.set(
        c.ticker,
        typeof mcap === "number" && Number.isFinite(mcap) && mcap > 0
          ? mcap >= 100_000
            ? "large"
            : mcap >= 25_000
              ? "mid"
              : mcap >= 5_000
                ? "small"
                : "micro"
          : null,
      );
    }
  } catch {
  }
  return { sectorByTicker, bucketByTicker };
}

export type PredictionLearnAction = "learn" | "learn-bias" | "learn-confidence" | "learn-bands";

export const LEARNABLE_METHODS: ReadonlySet<string> = new Set(["forward-prediction", "reconstructed"]);

export interface PredictionLearnOutcome {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

const TRIGGER_BY_ACTION: Record<PredictionLearnAction, string> = {
  learn: "manual",
  "learn-bias": "bias-learn",
  "learn-confidence": "confidence-learn",
  "learn-bands": "band-calibration-learn",
};

export async function runPredictionLearn(action: PredictionLearnAction, opts?: { trigger?: string }): Promise<PredictionLearnOutcome> {
  const trigger = opts?.trigger ?? TRIGGER_BY_ACTION[action];
  if (action === "learn-bias") return await runLearnBiasPass(trigger);
  if (action === "learn-confidence") return await runLearnConfidencePass(trigger);
  if (action === "learn-bands") return await runLearnBandsPass(trigger);
  return await runLearnWeightsPass(trigger);
}

async function runLearnWeightsPass(trigger: string): Promise<PredictionLearnOutcome> {
  const { snapRows, resolveRealized, market, tickers } = await loadAccuracyContext();

  const dividends = await loadDividendContext(tickers);
  const nowMs = Date.now();

  interface EvaluableRow {
    row: SnapRow;
    realized: number;
    realizedExcess: number | null;
    echo: Record<string, unknown>;
  }
  const evaluable: EvaluableRow[] = [];
  for (const row of snapRows) {
    if (!LEARNABLE_METHODS.has(row.method)) continue;
    if (row.basePct == null) continue;
    if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
    const realized = resolveRealized(row, 12);
    if (realized == null) continue;
    const benchmark12 = market.resolveMarketReturn(row, 12);

    const divAdd = dividendAddPct(row, dividends);
    const realizedTotal = realized + (divAdd ?? 0);
    const realizedExcess = benchmark12 != null ? realizedTotal - benchmark12 : null;
    const echo = parseEcho(row.driversJson);

    const rebuilt = rebuildPredictionInputFromEcho(row.ticker, row.priceAtPrediction, echo);
    if (!predictForward(rebuilt).usable) continue;
    evaluable.push({ row, realized, realizedExcess, echo });
  }

  if (evaluable.length === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        learned: false,
        reason: "no matured checkpoints to learn from yet — the ledger needs realized outcomes first",
      },
    };
  }

  const ordered = [...evaluable].sort((a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime());
  const split = purgedTrainTestSplit(
    ordered.map((e) => ({ atMs: e.row.createdAt.getTime(), horizonMonths: 12 })),
  );
  const train = split !== null ? split.trainIdx.map((i) => ordered[i]) : [];
  const holdout = split !== null ? split.testIdx.map((i) => ordered[i]) : ordered.slice(0);
  const purgedFromTrain = split?.purgedFromTrain ?? 0;
  const embargoedFromTrain = split?.embargoedFromTrain ?? 0;

  interface Prepared {
    e: EvaluableRow;
    rebuilt: ReturnType<typeof rebuildPredictionInputFromEcho>;
    unlearned: ReturnType<typeof predictForward>;
  }
  const learningRows: LearningFactorRow[] = [];
  const trainPrepared: Prepared[] = [];
  for (const e of train) {
    const rebuilt = rebuildPredictionInputFromEcho(e.row.ticker, e.row.priceAtPrediction, e.echo);
    const unlearned = predictForward(rebuilt);
    if (!unlearned.usable) continue;
    trainPrepared.push({ e, rebuilt, unlearned });
    const snapshotKey = `${e.row.ticker}:${e.row.dateKey}`;
    for (const fc of unlearned.factorContributions) {
      learningRows.push({
        factor: fc.factor,
        contributionPct: fc.contributionPct,
        realizedPct: e.realized,

        realizedExcessPct: e.realizedExcess,
        snapshotKey,
      });
    }
  }

  let current: LearnedWeightSet | null = null;
  try {
    const stored = await db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } });
    if (stored) current = parseWeightSet(stored.value);
  } catch {
    current = null;
  }
  const fromVersion = current?.version ?? 0;
  const { next, changes, summary, signal } = computeLearnedWeights(current, learningRows, Date.now());

  const ridgeRows: RidgeLearnRow[] = [];
  for (const p of trainPrepared) {
    if (p.e.realizedExcess == null) continue;
    const contributions: Record<string, number> = {};
    for (const fc of p.unlearned.factorContributions) {
      if (fc.contributionPct !== null && Number.isFinite(fc.contributionPct)) {
        contributions[fc.factor] = fc.contributionPct;
      }
    }
    if (Object.keys(contributions).length === 0) continue;
    ridgeRows.push({ factorContributions: contributions, realizedExcessPct: p.e.realizedExcess });
  }
  const ridgeResult = ridgeRows.length >= 10 ? learnWeightsRidge(ridgeRows, current?.weights) : null;

  const jointResult: JointCoefficientFitResult | null =
    ridgeRows.length >= 10 ? fitJointCoefficients(ridgeRows, current?.weights) : null;

  const signHit = (prediction: { usable: boolean; months: Array<{ basePct: number }> }, realized: number): boolean | null => {
    if (!prediction.usable || prediction.months.length < 12) return null;
    const call = prediction.months[11].basePct;
    if (!Number.isFinite(call)) return null;
    return Math.sign(call) === Math.sign(realized);
  };
  const excessSignHit = (
    prediction: { usable: boolean; months: Array<{ basePct: number }> },
    realized: number,
    benchmark: number | null,
  ): boolean | null => {
    if (benchmark == null || !Number.isFinite(benchmark)) return null;
    if (!prediction.usable || prediction.months.length < 12) return null;
    const call = prediction.months[11].basePct;
    if (!Number.isFinite(call)) return null;
    return Math.sign(call - benchmark) === Math.sign(realized - benchmark);
  };
  const trainEvaluated = trainPrepared
    .map((p) => ({
      p,
      hit: signHit(predictForward({ ...p.rebuilt, learnedWeights: next.weights }), p.e.realized),
      excessHit: excessSignHit(predictForward({ ...p.rebuilt, learnedWeights: next.weights }), p.e.realized, p.e.realizedExcess != null ? p.e.realized - p.e.realizedExcess : null),
    }))
    .filter((x) => x.hit !== null);
  const trainHitRatePct = trainEvaluated.length > 0 ? (trainEvaluated.filter((x) => x.hit === true).length / trainEvaluated.length) * 100 : null;
  const trainExcessEvaluated = trainEvaluated.filter((x) => x.excessHit !== null);
  const trainExcessHitRatePct =
    trainExcessEvaluated.length > 0 ? (trainExcessEvaluated.filter((x) => x.excessHit === true).length / trainExcessEvaluated.length) * 100 : null;

  const holdoutEvaluated = holdout
    .map((e) => {
      const benchmark = e.realizedExcess != null ? e.realized - e.realizedExcess : null;
      const rebuilt = rebuildPredictionInputFromEcho(e.row.ticker, e.row.priceAtPrediction, e.echo);

      const predU = predictForward(rebuilt);
      const predL = predictForward({ ...rebuilt, learnedWeights: next.weights });

      const predR = ridgeResult !== null ? predictForward({ ...rebuilt, learnedWeights: ridgeResult.weights }) : null;

      const predJ = jointResult !== null ? predictForward({ ...rebuilt, learnedWeights: jointResult.weights }) : null;

      const lossOf = (pred: ReturnType<typeof predictForward>): number | null => {
        const call = pred?.usable && pred.months.length >= 12 ? pred.months[11]?.basePct : null;
        return typeof call === "number" && Number.isFinite(call) && Number.isFinite(e.realized) ? (call - e.realized) ** 2 : null;
      };
      return {
        unlearnedHit: signHit(predU, e.realized),
        learnedHit: signHit(predL, e.realized),
        unlearnedExcessHit: excessSignHit(predU, e.realized, benchmark),
        learnedExcessHit: excessSignHit(predL, e.realized, benchmark),
        unlearnedLoss: lossOf(predU),
        learnedLoss: lossOf(predL),
        ridgeHit: predR !== null ? signHit(predR, e.realized) : null,
        ridgeLoss: predR !== null ? lossOf(predR) : null,
        jointHit: predJ !== null ? signHit(predJ, e.realized) : null,
        jointLoss: predJ !== null ? lossOf(predJ) : null,
      };
    })
    .filter((x) => x.unlearnedHit !== null && x.learnedHit !== null);
  const unlearnedHitRatePct =
    holdoutEvaluated.length > 0 ? (holdoutEvaluated.filter((x) => x.unlearnedHit === true).length / holdoutEvaluated.length) * 100 : null;
  const learnedHitRatePct =
    holdoutEvaluated.length > 0 ? (holdoutEvaluated.filter((x) => x.learnedHit === true).length / holdoutEvaluated.length) * 100 : null;
  const holdoutExcessEvaluated = holdoutEvaluated.filter((x) => x.unlearnedExcessHit !== null && x.learnedExcessHit !== null);
  const unlearnedExcessHitRatePct =
    holdoutExcessEvaluated.length > 0
      ? (holdoutExcessEvaluated.filter((x) => x.unlearnedExcessHit === true).length / holdoutExcessEvaluated.length) * 100
      : null;
  const learnedExcessHitRatePct =
    holdoutExcessEvaluated.length > 0
      ? (holdoutExcessEvaluated.filter((x) => x.learnedExcessHit === true).length / holdoutExcessEvaluated.length) * 100
      : null;

  const hitGatePass =
    holdoutEvaluated.length > 0 &&
    learnedHitRatePct !== null &&
    unlearnedHitRatePct !== null &&
    learnedHitRatePct >= unlearnedHitRatePct;
  let learnAttemptsThisQuarter = 1;
  try {
    const since = new Date(Date.now() - 90 * 86_400_000);
    learnAttemptsThisQuarter = 1 + (await db.weightLearnLog.count({ where: { createdAt: { gte: since } } }));
  } catch {
    learnAttemptsThisQuarter = 1;
  }
  const challenge = challengeGate({
    championLosses: holdoutEvaluated.map((x) => x.unlearnedLoss ?? null),
    challengerLosses: holdoutEvaluated.map((x) => x.learnedLoss ?? null),
    championHitRatePct: unlearnedHitRatePct,
    challengerHitRatePct: learnedHitRatePct,
    trialsThisCycle: learnAttemptsThisQuarter,
    label: `learn v${fromVersion} → v${next.version}`,
  });

  const ridgeEvaluated = holdoutEvaluated.filter((x) => x.ridgeHit !== null);
  const ridgeHitRatePct =
    ridgeResult !== null && ridgeEvaluated.length > 0
      ? (ridgeEvaluated.filter((x) => x.ridgeHit === true).length / ridgeEvaluated.length) * 100
      : null;
  const ridgeGatePass =
    ridgeResult !== null &&
    ridgeHitRatePct !== null &&
    unlearnedHitRatePct !== null &&
    ridgeHitRatePct >= unlearnedHitRatePct;
  const ridgeChallenge =
    ridgeResult !== null
      ? challengeGate({
          championLosses: holdoutEvaluated.map((x) => x.unlearnedLoss ?? null),
          challengerLosses: holdoutEvaluated.map((x) => x.ridgeLoss ?? null),
          championHitRatePct: unlearnedHitRatePct,
          challengerHitRatePct: ridgeHitRatePct,
          trialsThisCycle: learnAttemptsThisQuarter,
          label: `learn-ridge v${fromVersion} → v${fromVersion + 1}`,
        })
      : null;
  const promotedNudge = hitGatePass && challenge.verdict === "PROMOTE";
  const promotedRidge = ridgeResult !== null && ridgeGatePass && ridgeChallenge !== null && ridgeChallenge.verdict === "PROMOTE";

  const jointEvaluated = holdoutEvaluated.filter((x) => x.jointHit !== null);
  const jointHitRatePct =
    jointResult !== null && jointEvaluated.length > 0
      ? (jointEvaluated.filter((x) => x.jointHit === true).length / jointEvaluated.length) * 100
      : null;
  const jointGatePass =
    jointResult !== null &&
    jointHitRatePct !== null &&
    unlearnedHitRatePct !== null &&
    jointHitRatePct >= unlearnedHitRatePct;
  const jointChallenge =
    jointResult !== null
      ? challengeGate({
          championLosses: holdoutEvaluated.map((x) => x.unlearnedLoss ?? null),
          challengerLosses: holdoutEvaluated.map((x) => x.jointLoss ?? null),
          championHitRatePct: unlearnedHitRatePct,
          challengerHitRatePct: jointHitRatePct,
          trialsThisCycle: learnAttemptsThisQuarter,
          label: `learn-joint v${fromVersion} → v${fromVersion + 1}`,
        })
      : null;
  const promotedJoint = jointResult !== null && jointGatePass && jointChallenge !== null && jointChallenge.verdict === "PROMOTE";

  const meanLossOf = (xs: Array<number | null>): number | null => {
    const vals = xs.filter((v): v is number => v != null && Number.isFinite(v));
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };
  const nudgeMeanLoss = meanLossOf(holdoutEvaluated.map((x) => x.learnedLoss ?? null));
  const ridgeMeanLoss = meanLossOf(holdoutEvaluated.map((x) => x.ridgeLoss ?? null));
  const jointMeanLoss = meanLossOf(holdoutEvaluated.map((x) => x.jointLoss ?? null));
  type ChallengerId = "nudge" | "ridge" | "joint";
  const challengersAll: Array<{ id: ChallengerId; meanLoss: number | null; promoted: boolean }> = [
    { id: "nudge", meanLoss: nudgeMeanLoss, promoted: promotedNudge },
    { id: "ridge", meanLoss: ridgeMeanLoss, promoted: promotedRidge },
    { id: "joint", meanLoss: jointMeanLoss, promoted: promotedJoint },
  ];
  const passers = challengersAll.filter((c) => c.promoted);
  let winner: ChallengerId | null = null;
  if (passers.length > 0) {
    let best: { id: ChallengerId; loss: number } | null = null;
    for (const c of passers) {
      if (c.meanLoss === null) continue;
      if (best === null || c.meanLoss < best.loss - 1e-12) best = { id: c.id, loss: c.meanLoss };
    }

    winner = best !== null ? best.id : (passers.find((c) => c.id === "nudge")?.id ?? passers[0]!.id);
  }
  const promoted = winner !== null;

  const dp = (x: number): string => `${Math.round(x * 10) / 10}%`;
  const holdoutLine =
    holdoutEvaluated.length === 0
      ? "the hold-out set had no evaluable rows — no out-of-sample proof exists, so nothing was promoted"
      : `hold-out: learned ${dp(learnedHitRatePct ?? 0)} vs unlearned ${dp(unlearnedHitRatePct ?? 0)} over ${holdoutEvaluated.length} row${holdoutEvaluated.length === 1 ? "" : "s"}${
          holdoutExcessEvaluated.length > 0
            ? ` (excess vs ${BENCHMARK_TICKER}: learned ${dp(learnedExcessHitRatePct ?? 0)} vs unlearned ${dp(unlearnedExcessHitRatePct ?? 0)} over ${holdoutExcessEvaluated.length})`
            : ""
        } — ${promotedNudge ? (learnedHitRatePct === unlearnedHitRatePct ? "a tie, promoted (never a regression)" : "learned is better, promoted") : "learned is WORSE out-of-sample — HELD, the live store is untouched"}`;
  const trainLine =
    trainHitRatePct !== null
      ? `train (in-sample): learned ${dp(trainHitRatePct)} over ${trainEvaluated.length} row${trainEvaluated.length === 1 ? "" : "s"}${trainExcessHitRatePct !== null ? ` (excess ${dp(trainExcessHitRatePct)} over ${trainExcessEvaluated.length})` : ""}`
      : "train (in-sample): no evaluable rows";
  const ridgeLine =
    ridgeResult === null
      ? `ridge challenger: not attempted (${ridgeRows.length} complete-case train row${ridgeRows.length === 1 ? "" : "s"} — the estimator's own 10-row floor stands, no benchmark-resolved excess target yet)`
      : `ridge challenger: λ=${ridgeResult.lambda} (GCV ${ridgeResult.gcv.toFixed(3)}), ${countAdjustedFactors(ridgeResult.weights)} factor${countAdjustedFactors(ridgeResult.weights) === 1 ? "" : "s"} adjusted, hold-out hit ${dp(ridgeHitRatePct ?? 0)} vs unlearned ${dp(unlearnedHitRatePct ?? 0)}${ridgeMeanLoss !== null ? `, mean loss ${ridgeMeanLoss.toFixed(1)}` : ""} — ${promotedRidge ? "PASSED its gate" : ridgeChallenge ? `HELD (${ridgeChallenge.verdict}: ${ridgeChallenge.reason})` : "HELD (below the hit-rate bar)"}`;

  const jointLine =
    jointResult === null
      ? `joint-coefficient challenger: not attempted (${ridgeRows.length} complete-case train row${ridgeRows.length === 1 ? "" : "s"} — the same 10-row floor stands)`
      : `joint-coefficient challenger: ${jointResult.perFactor.filter((f) => f.fdrVerdict === "SURVIVES").length} of ${jointResult.perFactor.length} fitted coefficient${jointResult.perFactor.length === 1 ? "" : "s"} survived the FDR gate (λ=${jointResult.lambda} by GCV, ${jointResult.n} rows, intercept ${jointResult.interceptPct.toFixed(2)}%/yr REPORTED — the market level is cross-sectional centering's job, plan 4.2), hold-out hit ${dp(jointHitRatePct ?? 0)} vs unlearned ${dp(unlearnedHitRatePct ?? 0)}${jointMeanLoss !== null ? `, mean loss ${jointMeanLoss.toFixed(1)}` : ""} — ${promotedJoint ? "PASSED its gate" : jointChallenge ? `HELD (${jointChallenge.verdict}: ${jointChallenge.reason})` : "HELD (below the hit-rate bar)"}`;
  const winnerLine = `winner: ${winner === null ? "NONE — the champion holds" : `${winner.toUpperCase()}${winner === "ridge" ? ` (mean hold-out loss ${ridgeMeanLoss?.toFixed(1) ?? "n/a"} vs nudge ${nudgeMeanLoss?.toFixed(1) ?? "n/a"})` : winner === "joint" ? ` (mean hold-out loss ${jointMeanLoss?.toFixed(1) ?? "n/a"} vs nudge ${nudgeMeanLoss?.toFixed(1) ?? "n/a"} · ridge ${ridgeMeanLoss?.toFixed(1) ?? "n/a"})` : passers.length > 1 ? " (all gates passed; the nudge keeps the tie-break)" : ""}`}`;
  const fullSummary = `${summary} · ${trainLine} · ${holdoutLine} · ${challenge.logLine} · ${ridgeLine} · ${jointLine} · ${winnerLine} · decision: ${promoted ? `PROMOTED to the live store (${winner})` : "HELD — the live store is NOT updated"}`;

  try {
    if (promoted) {

      const winnerSet: LearnedWeightSet =
        winner === "ridge" && ridgeResult !== null
          ? {
              version: fromVersion + 1,
              weights: ridgeResult.weights,
              updatedAt: new Date().toISOString(),
              stats: { evaluatedSnapshots: ridgeRows.length, factorsAdjusted: countAdjustedFactors(ridgeResult.weights) },
            }
          : winner === "joint" && jointResult !== null
            ? {
                version: fromVersion + 1,
                weights: jointResult.weights,
                updatedAt: new Date().toISOString(),
                stats: { evaluatedSnapshots: jointResult.n, factorsAdjusted: countAdjustedFactors(jointResult.weights) },
              }
            : next;
      const nextJson = JSON.stringify(winnerSet);
      await db.appSetting.upsert({
        where: { key: PREDICTION_WEIGHTS_SETTING_KEY },
        create: { key: PREDICTION_WEIGHTS_SETTING_KEY, value: nextJson },
        update: { value: nextJson },
      });
    }
    await db.weightLearnLog.create({
      data: {
        fromVersion,
        toVersion: promoted ? (winner === "ridge" || winner === "joint" ? fromVersion + 1 : next.version) : fromVersion,

        changesJson: JSON.stringify(
          winner === "ridge" && ridgeResult !== null
            ? {
                learner: "ridge",
                lambda: ridgeResult.lambda,
                gcv: ridgeResult.gcv,
                perFactor: ridgeResult.perFactor.map((f) => ({
                  factor: f.factor,
                  weight: f.weight,
                  capped: f.capped,
                  fdrVerdict: f.fdrVerdict,
                  samples: f.samples,
                })),
              }
            : winner === "joint" && jointResult !== null
              ? {
                  learner: "joint-coefficient",
                  lambda: jointResult.lambda,
                  gcv: jointResult.gcv,
                  interceptPct: jointResult.interceptPct,
                  note: "the intercept (the market-wide level the factors do not explain) is REPORTED ONLY — cross-sectional centering owns the level (plan 4.2)",
                  perFactor: jointResult.perFactor.map((f) => ({
                    factor: f.factor,
                    slope: f.slope,
                    weight: f.weight,
                    capped: f.capped,
                    fdrVerdict: f.fdrVerdict,
                    samples: f.samples,
                  })),
                }
              : changes,
        ),
        summary: fullSummary,

        trigger,
      },
    });
  } catch (persistErr) {
    console.error("[api/prediction-accuracy] learn persist failed:", persistErr);
    return {
      ok: false,
      status: 500,
      body: { learned: false, reason: "the lesson was computed but the store write failed — nothing was half-applied; try again in a moment" },
    };
  }

  let regimeSkillEcho: { stored: boolean; regimes: Array<{ label: string; hitRatePct: number; n: number; shrinkPct: number }>; note: string } = {
    stored: false,
    regimes: [],
    note: "no classified regime sample existed — the store is untouched",
  };
  try {
    const [flowsRawR, gsecRawR] = await Promise.all([
      db.marketFlowDay.findMany({ orderBy: { dateKey: "desc" }, take: 1500 }),
      db.marketIndicatorPoint.findMany({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, take: 1500 }),
    ]);
    const flowsAllR: MarketFlowRow[] = flowsRawR
      .slice()
      .reverse()
      .map((f) => ({ dateKey: f.dateKey, fiiNetCr: f.fiiNetCr, diiNetCr: f.diiNetCr, niftyClose: f.niftyClose }));
    const gsecAllR: IndicatorRow[] = gsecRawR
      .slice()
      .reverse()
      .map((g) => ({ dateKey: g.dateKey, value: g.value }));
    const regimeByMonthR = new Map<string, string>();
    const byRegime = new Map<string, { hits: number; n: number }>();
    for (const e of evaluable) {
      const mk = e.row.dateKey.slice(0, 7);
      if (!regimeByMonthR.has(mk)) {
        const flowsToDate = flowsAllR.filter((f) => f.dateKey <= e.row.dateKey);
        const label =
          flowsToDate.length > 0
            ? regimeLabelOf(
                assessMarketRegime(
                  flowsToDate,
                  gsecAllR.filter((g) => g.dateKey <= e.row.dateKey),
                  { windowDays: 30 },
                ),
              ) ?? ""
            : "";
        regimeByMonthR.set(mk, label);
      }
      const label = regimeByMonthR.get(mk) ?? "";
      if (label.length === 0) continue;
      const acc = byRegime.get(label) ?? { hits: 0, n: 0 };
      acc.n += 1;
      if (Math.sign((e.row.basePct ?? 0) as number) === Math.sign(e.realized)) acc.hits += 1;
      byRegime.set(label, acc);
    }
    if (byRegime.size > 0) {
      const regimes: Record<string, { hitRatePct: number; n: number; shrinkPct: number }> = {};
      for (const [label, acc] of byRegime) {
        const hitRatePct = (acc.hits / acc.n) * 100;

        const shrinkPct = Math.max(0, Math.min(0.25, (50 - hitRatePct) / 200));
        regimes[label] = {
          hitRatePct: Math.round(hitRatePct * 10) / 10,
          n: acc.n,
          shrinkPct: Math.round(shrinkPct * 10000) / 10000,
        };
      }
      const storeJson = JSON.stringify({ version: 1, computedAt: new Date().toISOString(), regimes });
      await db.appSetting.upsert({
        where: { key: "prediction-regime-skill" },
        create: { key: "prediction-regime-skill", value: storeJson },
        update: { value: storeJson },
      });
      regimeSkillEcho = {
        stored: true,
        regimes: Object.entries(regimes).map(([label, r]) => ({ label, ...r })),
        note: `regime-conditional skill stored: ${Object.entries(regimes)
          .map(
            ([l, r]) =>
              `${l} ${r.hitRatePct}% over ${r.n}${r.shrinkPct > 0 ? ` → shrink ${(r.shrinkPct * 100).toFixed(1)}% (penalty-only, applied only at the n ≥ 5 floor)` : " → no shrink (at/above coin-flip)"}`,
          )
          .join(" · ")}`,
      };
    }
  } catch (regimeErr) {
    console.error("[api/prediction-accuracy] regime-skill store failed:", regimeErr);
    regimeSkillEcho = {
      stored: false,
      regimes: [],
      note: "the regime-skill measurement failed to store — the shrink stays absent until the next learn pass",
    };
  }

  interface HlRow {
    factors: Array<{ factor: string; contributionPct: number }>;
    realizedByHorizon: Map<number, number>;
  }
  const hlRows: HlRow[] = [];
  for (const row of snapRows) {
    if (!LEARNABLE_METHODS.has(row.method) || row.basePct == null) continue;
    const realizedByHorizon = new Map<number, number>();
    for (const months of [3, 6, 12, 24] as const) {
      if (nowMs < checkpointDate(row.createdAt, months).getTime()) continue;
      const realized = resolveRealized(row, months);
      if (realized != null) realizedByHorizon.set(months, realized);
    }
    if (realizedByHorizon.size === 0) continue;
    const echo = parseEcho(row.driversJson);
    const rebuilt = rebuildPredictionInputFromEcho(row.ticker, row.priceAtPrediction, echo);
    const unlearned = predictForward(rebuilt);
    if (!unlearned.usable) continue;
    const factors = unlearned.factorContributions
      .filter(
        (fc) =>
          FAST_SIGNAL_GROUP_FACTORS.includes(fc.factor) &&
          fc.contributionPct !== null &&
          (fc.contributionPct as number) !== 0,
      )
      .map((fc) => ({ factor: fc.factor, contributionPct: fc.contributionPct as number }));
    if (factors.length === 0) continue;
    hlRows.push({ factors, realizedByHorizon });
  }
  const perFactor = new Map<string, Map<number, { agrees: number; n: number }>>();
  for (const r of hlRows) {
    for (const f of r.factors) {
      for (const [months, realized] of r.realizedByHorizon) {
        const byH = perFactor.get(f.factor) ?? new Map<number, { agrees: number; n: number }>();
        const agg = byH.get(months) ?? { agrees: 0, n: 0 };
        agg.n += 1;
        if (Math.sign(f.contributionPct) === Math.sign(realized)) agg.agrees += 1;
        byH.set(months, agg);
        perFactor.set(f.factor, byH);
      }
    }
  }
  const halfLifeMap: Record<string, number> = {};
  const halfLifeFits: Array<{ factor: string; label: string; halfLifeMonths: number; clamped: boolean }> = [];
  for (const [factor, byH] of perFactor) {
    const samples = [...byH.entries()].map(([horizonMonths, agg]) => ({
      horizonMonths,
      agreementRate: agg.agrees / agg.n,
      n: agg.n,
    }));
    const fit = measureHalfLifeMonths(samples);
    if (fit === null) continue;
    halfLifeMap[factor] = fit.halfLifeMonths;
    halfLifeFits.push({ factor, label: shortFastFactorLabel(factor), halfLifeMonths: fit.halfLifeMonths, clamped: fit.clamped });
  }
  let halfLivesPersisted = false;
  if (halfLifeFits.length > 0) {
    try {
      const hlJson = JSON.stringify(halfLifeMap);
      await db.appSetting.upsert({
        where: { key: SIGNAL_HALF_LIVES_SETTING_KEY },
        create: { key: SIGNAL_HALF_LIVES_SETTING_KEY, value: hlJson },
        update: { value: hlJson },
      });
      halfLivesPersisted = true;
    } catch (hlPersistErr) {
      console.error("[api/prediction-accuracy] half-life persist failed:", hlPersistErr);

    }
  }
  const halfLifeLine =
    halfLifeFits.length > 0
      ? ` · half-lives: ${halfLifeFits.length} fast factor${halfLifeFits.length === 1 ? "" : "s"} measured (${halfLifeFits
          .map((f) => `${f.label} ${f.halfLifeMonths}mo${f.clamped ? " (clamped)" : ""}`)
          .join(", ")}) over ${hlRows.length} rebuilt row${hlRows.length === 1 ? "" : "s"}${halfLivesPersisted ? " — LIVE on every new prediction" : " — persist FAILED, the 6-month defaults stay"}`
      : ` · half-lives: none measurable yet (a fit needs ≥ 3 matured horizons of ≥ 5 samples each with a decaying edge — every factor keeps the default 6 months)`;

  return {
    ok: true,
    status: 200,
    body: {
      learned: true,
      promoted,

      winner,
      fromVersion,
      toVersion: promoted ? (winner === "ridge" || winner === "joint" ? fromVersion + 1 : next.version) : fromVersion,

      signal,
      benchmarkTicker: BENCHMARK_TICKER,
      train: { n: trainEvaluated.length, hitRatePct: trainHitRatePct, excessN: trainExcessEvaluated.length, excessHitRatePct: trainExcessHitRatePct },
      holdout: {
        n: holdoutEvaluated.length,
        learnedHitRatePct,
        unlearnedHitRatePct,
        excessN: holdoutExcessEvaluated.length,
        learnedExcessHitRatePct,
        unlearnedExcessHitRatePct,
      },

      halfLives: {
        fitted: halfLifeFits.length,
        persisted: halfLivesPersisted,
        rowsRebuilt: hlRows.length,
        fits: halfLifeFits.map(({ label, halfLifeMonths, clamped }) => ({ label, halfLifeMonths, clamped })),
      },

      split: {
        trainN: train.length,
        holdoutN: holdout.length,
        purgedFromTrain,
        embargoedFromTrain,
        note:
          purgedFromTrain + embargoedFromTrain > 0
            ? `the D4 hold-out is PURGED: ${purgedFromTrain} train row${purgedFromTrain === 1 ? "" : "s"} whose 12-month outcome window overlapped the hold-out period and ${embargoedFromTrain} row${embargoedFromTrain === 1 ? "" : "s"} resolving inside the 1-month embargo gap were excluded — their labels share calendar time with the test outcomes (the walk-forward leak the purge removes)`
            : "the D4 hold-out needed no purge this pass (no train outcome window reached the hold-out period) — the split is already leak-free",
      },
      changes,

      ridge:
        ridgeResult === null
          ? { attempted: false, note: `not attempted — ${ridgeRows.length} complete-case train row(s), the estimator's 10-row floor stands` }
          : {
              attempted: true,
              lambda: ridgeResult.lambda,
              gcv: ridgeResult.gcv,
              holdoutHitRatePct: ridgeHitRatePct,
              meanHoldoutLoss: ridgeMeanLoss,
              gateVerdict: ridgeChallenge?.verdict ?? null,
              gateLogLine: ridgeChallenge?.logLine ?? null,
              promoted: promotedRidge,
              perFactor: ridgeResult.perFactor.map((f) => ({
                factor: f.factor,
                weight: f.weight,
                capped: f.capped,
                fdrVerdict: f.fdrVerdict,
                samples: f.samples,
              })),
              summary: ridgeResult.summary,
            },

      joint:
        jointResult === null
          ? { attempted: false, note: `not attempted — ${ridgeRows.length} complete-case train row(s), the same 10-row floor stands` }
          : {
              attempted: true,
              lambda: jointResult.lambda,
              gcv: jointResult.gcv,
              n: jointResult.n,
              interceptPct: jointResult.interceptPct,
              holdoutHitRatePct: jointHitRatePct,
              meanHoldoutLoss: jointMeanLoss,
              gateVerdict: jointChallenge?.verdict ?? null,
              gateLogLine: jointChallenge?.logLine ?? null,
              promoted: promotedJoint,
              perFactor: jointResult.perFactor.map((f) => ({
                factor: f.factor,
                slope: f.slope,
                weight: f.weight,
                capped: f.capped,
                fdrVerdict: f.fdrVerdict,
                samples: f.samples,
              })),
              summary: jointResult.summary,
            },

      regimeSkill: regimeSkillEcho,
      summary: fullSummary + halfLifeLine + ` · ${regimeSkillEcho.note}`,
    },
  };
}

async function runLearnBiasPass(trigger: string): Promise<PredictionLearnOutcome> {
  const { snapRows, resolveRealized } = await loadAccuracyContext();
  const nowMs = Date.now();

  const { sectorByTicker, bucketByTicker } = await sectorAndBucketByTicker();

  const rows: BiasLearnRow[] = [];
  for (const row of snapRows) {
    if (!LEARNABLE_METHODS.has(row.method)) continue;
    if (row.basePct == null) continue;
    if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
    const realized = resolveRealized(row, 12);
    if (realized == null) continue;
    rows.push({
      sector: sectorByTicker.get(row.ticker) ?? null,
      sizeBucket: bucketByTicker.get(row.ticker) ?? null,
      basePct: row.basePct,
      realizedPct: realized,
    });
  }

  if (rows.length === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        learned: false,
        reason: "no matured checkpoints to learn bias from yet — the ledger needs realized outcomes first",
      },
    };
  }

  let current: BiasOffsetStore | null = null;
  try {
    const stored = await db.appSetting.findUnique({ where: { key: PREDICTION_BIAS_OFFSETS_SETTING_KEY } });
    if (stored) current = parseBiasOffsetStore(stored.value);
  } catch {
    current = null;
  }
  const fromVersion = current?.version ?? 0;
  const { next, changes, summary } = computeBiasOffsets(current, rows, Date.now());

  try {
    const nextJson = JSON.stringify(next);
    await db.appSetting.upsert({
      where: { key: PREDICTION_BIAS_OFFSETS_SETTING_KEY },
      create: { key: PREDICTION_BIAS_OFFSETS_SETTING_KEY, value: nextJson },
      update: { value: nextJson },
    });
    await db.weightLearnLog.create({
      data: {
        fromVersion,
        toVersion: next.version,
        changesJson: JSON.stringify(changes),
        summary,

        trigger,
      },
    });
  } catch (persistErr) {
    console.error("[api/prediction-accuracy] learn-bias persist failed:", persistErr);
    return {
      ok: false,
      status: 500,
      body: { learned: false, reason: "the bias lesson was computed but the store write failed — nothing was half-applied; try again in a moment" },
    };
  }

  return {
    ok: true,
    status: 200,
    body: {
      learned: true,
      fromVersion,
      toVersion: next.version,
      store: next,
      changes,
      summary,
      note: `buckets ride the CURRENT stored sector + market-cap tier (the same vocabulary the prediction-inputs builder uses); a bucket needs ≥ ${BIAS_OFFSET_MIN_SAMPLES} matured samples and a ≥ 1pp mean error before any offset exists, and every offset is clamped ±5pp`,
    },
  };
}

async function runLearnConfidencePass(trigger: string): Promise<PredictionLearnOutcome> {
  const { snapRows, resolveRealized, market, tickers } = await loadAccuracyContext();

  const dividends = await loadDividendContext(tickers);
  const nowMs = Date.now();
  const { sectorByTicker, bucketByTicker } = await sectorAndBucketByTicker();

  const rows: ConfidenceBlendRow[] = [];
  for (const row of snapRows) {
    if (!LEARNABLE_METHODS.has(row.method)) continue;
    if (row.basePct == null) continue;
    if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
    const realized = resolveRealized(row, 12);
    if (realized == null) continue;
    const benchmark12 = market.resolveMarketReturn(row, 12);

    const divAdd = dividendAddPct(row, dividends);
    const realizedTotal = realized + (divAdd ?? 0);
    const hit =
      benchmark12 != null
        ? realizedTotal > benchmark12
        : Math.sign(realized) === Math.sign(row.basePct);
    rows.push({
      sector: sectorByTicker.get(row.ticker) ?? null,
      sizeBucket: bucketByTicker.get(row.ticker) ?? null,
      hit,
      signal: benchmark12 != null ? "excess" : "absolute",
      snapshotKey: `${row.ticker}:${row.dateKey}`,
    });
  }

  if (rows.length === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        learned: false,
        reason: "no matured checkpoints to learn confidence from yet — the ledger needs realized outcomes first",
      },
    };
  }

  let current: ConfidenceBlendStore | null = null;
  try {
    const stored = await db.appSetting.findUnique({ where: { key: PREDICTION_CONFIDENCE_BLEND_SETTING_KEY } });
    if (stored) current = parseConfidenceBlendStore(stored.value);
  } catch {
    current = null;
  }
  const fromVersion = current?.version ?? 0;
  const { next, changes, summary, signal } = computeConfidenceBlend(current, rows, Date.now());
  const bucketsWritten = next.stats.bucketsWritten;

  try {
    const nextJson = JSON.stringify(next);
    await db.appSetting.upsert({
      where: { key: PREDICTION_CONFIDENCE_BLEND_SETTING_KEY },
      create: { key: PREDICTION_CONFIDENCE_BLEND_SETTING_KEY, value: nextJson },
      update: { value: nextJson },
    });
    await db.weightLearnLog.create({
      data: {
        fromVersion,
        toVersion: next.version,
        changesJson: JSON.stringify(changes),
        summary,

        trigger,
      },
    });
  } catch (persistErr) {
    console.error("[api/prediction-accuracy] learn-confidence persist failed:", persistErr);
    return {
      ok: false,
      status: 500,
      body: { learned: false, reason: "the confidence lesson was computed but the store write failed — nothing was half-applied; try again in a moment" },
    };
  }

  return {
    ok: true,
    status: 200,
    body: {
      learned: bucketsWritten > 0,
      ...(bucketsWritten === 0
        ? {
            reason: `every sector×size bucket is below the ${CONFIDENCE_BLEND_MIN_SAMPLES}-call honesty floor — the driver-count confidence tier stands until a bucket has ${CONFIDENCE_BLEND_MIN_SAMPLES}+ matured calls`,
          }
        : {}),
      fromVersion,
      toVersion: next.version,
      store: next,
      changes,
      summary,
      signal,
      benchmarkTicker: BENCHMARK_TICKER,
      note: `buckets ride the CURRENT stored sector + market-cap tier (the same vocabulary the prediction-inputs builder uses); each bucket's rate is shrunk toward the 50% coin by n/(n+20) and needs ≥ ${CONFIDENCE_BLEND_MIN_SAMPLES} matured calls; a bucket at ≥ 65% moves the confidence tier one notch up, ≤ 35% one notch down — never more than one notch`,
    },
  };
}

async function runLearnBandsPass(trigger: string): Promise<PredictionLearnOutcome> {
  const { snapRows, resolveRealized } = await loadAccuracyContext();
  const nowMs = Date.now();

  const coveredByTier = new Map<"HIGH" | "MEDIUM" | "LOW", { covered: number; n: number }>();
  let unknownTierRows = 0;
  let evaluated = 0;
  for (const row of snapRows) {
    if (!LEARNABLE_METHODS.has(row.method)) continue;
    if (row.basePct == null || row.bearPct == null || row.bullPct == null) continue;
    if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
    const realized = resolveRealized(row, 12);
    if (realized == null) continue;
    evaluated += 1;
    const tier: "HIGH" | "MEDIUM" | "LOW" | null =
      row.confidence === "HIGH" || row.confidence === "MEDIUM" || row.confidence === "LOW"
        ? row.confidence
        : null;
    if (tier === null) {
      unknownTierRows += 1;
      continue;
    }
    const agg = coveredByTier.get(tier) ?? { covered: 0, n: 0 };
    agg.n += 1;
    if (row.bearPct <= realized && realized <= row.bullPct) agg.covered += 1;
    coveredByTier.set(tier, agg);
  }

  if (evaluated === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        learned: false,
        reason: "no matured banded checkpoints to calibrate bands from yet — the ledger needs realized outcomes first",
      },
    };
  }

  const coverage: EmpiricalBandTierCoverage[] = [...coveredByTier.entries()].map(([tier, agg]) => ({
    tier,
    coveragePct: (agg.covered / agg.n) * 100,
    n: agg.n,
  }));
  const calibration = computeEmpiricalBandMultipliers(coverage);

  let current: BandCalibrationStore | null = null;
  try {
    const stored = await db.appSetting.findUnique({ where: { key: PREDICTION_BAND_CALIBRATION_SETTING_KEY } });
    if (stored) current = parseBandCalibrationStore(stored.value);
  } catch {
    current = null;
  }
  const fromVersion = current?.version ?? 0;
  const tiersLearned = calibration.tiers.filter((t) => t.learned).length;
  const next: BandCalibrationStore = {
    version: fromVersion + 1,
    tiers: calibration.tiers.map((t) => ({
      tier: t.tier,
      coveragePct: Math.round(t.coveragePct * 100) / 100,
      n: t.n,
      multiplier: t.multiplier,
    })),
    updatedAt: new Date().toISOString(),
    stats: { evaluatedSnapshots: evaluated, tiersLearned },
  };
  const summaryParts: string[] = [
    `band calibration store v${next.version}: ${tiersLearned} of 3 tier multiplier${tiersLearned === 1 ? "" : "s"} learned from ${evaluated} matured band${evaluated === 1 ? "" : "s"}`,
  ];
  const learnedTiers = calibration.tiers.filter((t) => t.learned && t.multiplier !== 1);
  if (learnedTiers.length > 0) {
    summaryParts.push(
      `— ${learnedTiers.map((t) => `${t.tier} ×${t.multiplier.toFixed(2)}`).join(", ")} (a tier needs ≥ ${EMPIRICAL_BAND_MIN_SAMPLES} matured bands; every multiplier clamped inside [0.75, 1.35] and the 60%/yr hard cap still rules at apply time)`,
    );
  } else {
    summaryParts.push(
      `— no tier has ${EMPIRICAL_BAND_MIN_SAMPLES}+ matured bands away from the 66.7% coverage target; the base half-widths stand`,
    );
  }
  if (unknownTierRows > 0) {
    summaryParts.push(`${unknownTierRows} matured row${unknownTierRows === 1 ? "" : "s"} carried an unknown stored tier — counted, never guessed into a bucket`);
  }
  const summary = summaryParts.join(" ");

  try {
    const nextJson = JSON.stringify(next);
    await db.appSetting.upsert({
      where: { key: PREDICTION_BAND_CALIBRATION_SETTING_KEY },
      create: { key: PREDICTION_BAND_CALIBRATION_SETTING_KEY, value: nextJson },
      update: { value: nextJson },
    });
    await db.weightLearnLog.create({
      data: {
        fromVersion,
        toVersion: next.version,
        changesJson: JSON.stringify(calibration.tiers),
        summary,

        trigger,
      },
    });
  } catch (persistErr) {
    console.error("[api/prediction-accuracy] learn-bands persist failed:", persistErr);
    return {
      ok: false,
      status: 500,
      body: { learned: false, reason: "the band lesson was computed but the store write failed — nothing was half-applied; try again in a moment" },
    };
  }

  return {
    ok: true,
    status: 200,
    body: {
      learned: tiersLearned > 0,
      ...(tiersLearned === 0
        ? {
            reason: `every confidence tier is below the ${EMPIRICAL_BAND_MIN_SAMPLES}-band honesty floor — the base half-widths stand until a tier has ${EMPIRICAL_BAND_MIN_SAMPLES}+ matured bands`,
          }
        : {}),
      fromVersion,
      toVersion: next.version,
      store: next,
      changes: calibration.tiers,
      summary,
      note: "coverage = the share of a tier's matured 12-month bands that contained the realized move (bear ≤ realized ≤ bull), grouped by the row's stored confidence tier; per-tier multiplier = clamp(√(66.7 / coverage), 0.75, 1.35), applied at prediction time as the band system's last multiplier — the 60%/yr hard cap still rules",
    },
  };
}

const MONTH_MS = 30.44 * DAY_MS;

const SCORE_EVIDENCE_READ_CAP = 5000;

const CLOSE_TOLERANCE_DAYS = 45;

const MASTER_COLUMNS: Array<{ key: string; label: string; rowId: string }> = [
  { key: "lynchScore", label: "Peter Lynch", rowId: MASTER_RULE_ID_BY_COLUMN.lynchScore },
  { key: "mukherjeaScore", label: "Saurabh Mukherjea", rowId: MASTER_RULE_ID_BY_COLUMN.mukherjeaScore },
  { key: "greenblattScore", label: "Joel Greenblatt (Magic Formula)", rowId: MASTER_RULE_ID_BY_COLUMN.greenblattScore },
];

const HORIZONS: Array<{ months: 3 | 6 | 12; label: string }> = [

  { months: 3, label: "3m" },
  { months: 6, label: "6m" },
  { months: 12, label: "12m" },
];

interface SnapshotRow {
  ticker: string;
  dateKey: string;
  lynchScore: number | null;
  mukherjeaScore: number | null;
  greenblattScore: number | null;
  mastersConsensus: number | null;

  iiScore: number | null;
  qualityScore: number | null;
  compounderScore: number | null;
  ltis: number | null;
}

const dateKeyOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export interface EvidenceContext {
  perMaster: Array<{ master: string; label: string; rowId: string; evidence: Record<string, ScoreEvidenceWithCI | null>; scoreVariance?: number }>;
  consensus: Record<string, ScoreEvidenceWithCI | null>;

  termStructure: {
    consensus: ReturnType<typeof icTermStructure>;
    perMaster: Array<{ master: string; label: string; term: ReturnType<typeof icTermStructure> }>;
  };

  headline: Array<{ key: string; label: string; id: string; evidence: Record<string, ScoreEvidenceWithCI | null>; scoreVariance?: number }>;

  calibration: Array<{ key: string; label: string; bands: ScoreBandCalibrationRow[]; note: string }>;

  overlap: ReturnType<typeof compositeOverlap>;

  capStudy: ReturnType<typeof capSensitivityStudy>;

  coverage: ReturnType<typeof intervalCoverageBacktest>;
  read: { rowsRead: number; readCap: number; distinctTickers: number; note: string };
}

type ScoreEvidenceWithCI = ScoreEvidenceResult & { rankIcCI: SpearmanICCI | null };

const withICCI = (e: ScoreEvidenceResult | null): ScoreEvidenceWithCI | null =>
  e === null ? null : { ...e, rankIcCI: spearmanICConfidenceInterval(e.rankIc, e.n) };

export async function buildEvidenceContext(): Promise<EvidenceContext> {
  const nowMs = Date.now();

  const sixMonthCutoff = dateKeyOf(nowMs - (6 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS));
  const rows = (await db.scoreSnapshotRow.findMany({
    where: { dateKey: { lte: sixMonthCutoff } },
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: SCORE_EVIDENCE_READ_CAP,
  })) as SnapshotRow[];

  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const earliestKey = rows.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
  const closesByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
  for (const ticker of tickers) {
    try {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker, dateKey: { gte: dateKeyOf(Date.parse(`${earliestKey}T00:00:00Z`) - CLOSE_TOLERANCE_DAYS * DAY_MS) } },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      closesByTicker.set(ticker, pts.map((p) => ({ dateKey: p.dateKey, close: p.close })));
    } catch {
      closesByTicker.set(ticker, []);
    }
  }

  const forwardByHorizon = new Map<string, Map<string, number | null>>();
  for (const h of HORIZONS) {
    const perRow = new Map<string, number | null>();
    const horizonCutoffMs = nowMs - (h.months * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS);
    for (const r of rows) {
      if (Date.parse(`${r.dateKey}T00:00:00Z`) > horizonCutoffMs) {
        perRow.set(`${r.ticker}|${r.dateKey}`, null);
        continue;
      }
      perRow.set(`${r.ticker}|${r.dateKey}`, resolveForwardReturn(closesByTicker.get(r.ticker) ?? [], r.dateKey, h.months));
    }
    forwardByHorizon.set(h.label, perRow);
  }

  const buildEvidence = (scoreKey: keyof SnapshotRow): Record<string, ScoreEvidenceWithCI | null> => {
    const raw = buildScoreEvidenceByHorizon(rows, forwardByHorizon, HORIZONS, scoreKey as string);
    const out: Record<string, ScoreEvidenceWithCI | null> = {};
    for (const [label, e] of Object.entries(raw)) out[label] = withICCI(e);
    return out;
  };

  const perMaster = MASTER_COLUMNS.map((m) => {

    const scores = rows
      .map((r) => (typeof r[m.key as keyof SnapshotRow] === "number" ? (r[m.key as keyof SnapshotRow] as number) : null))
      .filter((x): x is number => x !== null && Number.isFinite(x));
    let scoreVariance: number | null = null;
    if (scores.length >= 2) {
      const mu = scores.reduce((s, x) => s + x, 0) / scores.length;
      scoreVariance = scores.reduce((s, x) => s + (x - mu) ** 2, 0) / (scores.length - 1);
    }
    return {
      master: m.key,
      label: m.label,
      rowId: m.rowId,
      evidence: buildEvidence(m.key as keyof SnapshotRow),
      ...(scoreVariance !== null && scoreVariance > 0 ? { scoreVariance } : {}),
    };
  });
  const consensus = buildEvidence("mastersConsensus");

  const pointsOf = (evidence: Record<string, ScoreEvidenceWithCI | null>): Array<{ horizonMonths: number; rankIc: number; n: number }> =>
    HORIZONS.flatMap((h) => {
      const e = evidence[h.label];
      return e !== null && e !== undefined ? [{ horizonMonths: h.months, rankIc: e.rankIc, n: e.n }] : [];
    });
  const termStructure = {
    consensus: icTermStructure(pointsOf(consensus)),
    perMaster: perMaster.map((m) => ({ master: m.master, label: m.label, term: icTermStructure(pointsOf(m.evidence)) })),
  };

  const headline = Object.entries(HEADLINE_SCORE_COLUMNS).map(([key, meta]) => {
    const scores = rows
      .map((r) => (typeof r[key as keyof SnapshotRow] === "number" ? (r[key as keyof SnapshotRow] as number) : null))
      .filter((x): x is number => x !== null && Number.isFinite(x));
    let scoreVariance: number | null = null;
    if (scores.length >= 2) {
      const mu = scores.reduce((s, x) => s + x, 0) / scores.length;
      scoreVariance = scores.reduce((s, x) => s + (x - mu) ** 2, 0) / (scores.length - 1);
    }
    return {
      key,
      label: meta.label,
      id: meta.id,
      evidence: buildEvidence(key as keyof SnapshotRow),
      ...(scoreVariance !== null && scoreVariance > 0 ? { scoreVariance } : {}),
    };
  });

  const CAL_BANDS = [
    { lo: 0, hi: 50, label: "0–49" },
    { lo: 50, hi: 60, label: "50–59" },
    { lo: 60, hi: 70, label: "60–69" },
    { lo: 70, hi: 80, label: "70–79" },
    { lo: 80, hi: 101, label: "80–100" },
  ];
  const forward12 = forwardByHorizon.get("12m")!;
  const calibration = [
    ...headline.map((h) => {
      const bandRows = rows.map((r) => ({
        score: typeof r[h.key as keyof SnapshotRow] === "number" ? (r[h.key as keyof SnapshotRow] as number) : null,
        realizedPct: forward12.get(`${r.ticker}|${r.dateKey}`) ?? null,
      }));
      const cal = scoreBandCalibration(bandRows, CAL_BANDS);
      return { key: h.key, label: h.label, bands: cal.rows, note: cal.note };
    }),
    (() => {
      const bandRows = rows.map((r) => ({ score: r.mastersConsensus, realizedPct: forward12.get(`${r.ticker}|${r.dateKey}`) ?? null }));
      const cal = scoreBandCalibration(bandRows, CAL_BANDS);
      return { key: "mastersConsensus", label: "Masters consensus", bands: cal.rows, note: cal.note };
    })(),
  ];

  const seen = new Set<string>();
  const newestCross = rows.filter((r) => {
    if (seen.has(r.ticker)) return false;
    seen.add(r.ticker);
    return true;
  });
  const overlap = compositeOverlap(
    newestCross.map((r) => ({ ii: r.iiScore, quality: r.qualityScore, compounder: r.compounderScore, ltis: r.ltis })),
  );

  const capStudy = capSensitivityStudy(
    rows.map((r) => ({ score: r.mastersConsensus, realizedPct: forward12.get(`${r.ticker}|${r.dateKey}`) ?? null })),
  );

  const iiByTicker = new Map<string, Array<{ dateKey: string; score: number }>>();
  for (const r of rows) {
    if (typeof r.iiScore === "number" && Number.isFinite(r.iiScore)) {
      const list = iiByTicker.get(r.ticker) ?? [];
      list.push({ dateKey: r.dateKey, score: r.iiScore });
      iiByTicker.set(r.ticker, list);
    }
  }
  const coverageRows: Array<{ moveAbsPct: number; halfWidthPct: number }> = [];
  for (const list of iiByTicker.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
    const move = Math.abs(sorted[sorted.length - 1]!.score - sorted[0]!.score);
    for (const hw of [SCORE_CI_HIGH_MAX, SCORE_CI_MEDIUM_MAX]) {
      coverageRows.push({ moveAbsPct: move, halfWidthPct: hw });
    }
  }
  const coverage = intervalCoverageBacktest(coverageRows);

  return {
    perMaster,
    consensus,

    termStructure,

    headline,
    calibration,
    overlap,
    capStudy,
    coverage,
    read: {
      rowsRead: rows.length,
      readCap: SCORE_EVIDENCE_READ_CAP,
      distinctTickers: tickers.length,
      note:
        rows.length >= SCORE_EVIDENCE_READ_CAP
          ? `Rolling recent-evidence window: the study covers the newest ${SCORE_EVIDENCE_READ_CAP} matured score snapshots (a guard, never a truncation of stored rows) — the older matured rows stay in the store untouched.`
          : "Every stored score snapshot with a mature 6-month window was read — pure local data, nothing fetched.",
    },
  };
}

export interface ScoreEvidenceLearnOutcome {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

export async function runScoreEvidenceLearn(opts?: { trigger?: string }): Promise<ScoreEvidenceLearnOutcome> {
  const trigger = opts?.trigger ?? "master-evidence-learn";
  const ctx = await buildEvidenceContext();

  interface Written {
    rowId: string;
    label: string;
    horizon: "3m" | "6m" | "12m";
    hitRate: number;
    n: number;
    rankIc: number;
    decileSpreadPct: number;

    rankIcCI: SpearmanICCI | null;
  }
  const written: Written[] = [];
  for (const m of ctx.perMaster) {
    const e12 = m.evidence["12m"] ?? null;
    const e6 = m.evidence["6m"] ?? null;
    const e3 = m.evidence["3m"] ?? null;
    const chosen = e12 ?? e6 ?? e3;
    if (!chosen) continue;
    written.push({
      rowId: m.rowId,
      label: m.label,
      horizon: e12 ? "12m" : e6 ? "6m" : "3m",
      hitRate: chosen.topVsBottomWinRate,
      n: chosen.n,
      rankIc: chosen.rankIc,
      decileSpreadPct: chosen.decileSpreadPct,
      rankIcCI: chosen.rankIcCI,
    });
  }

  if (written.length === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        learned: false,
        reason: `no master has ≥ ${SCORE_EVIDENCE_MIN_ROWS} usable matured rows yet — the evidence-weighted consensus stays on neutral weights (factor 1) until the score snapshots have matured`,
      },
    };
  }

  let existing: Record<string, { hitRate?: number; n?: number; scoreVariance?: number | null }> = {};
  try {
    const stored = await db.appSetting.findUnique({ where: { key: MASTER_EVIDENCE_SETTING_KEY } });
    if (stored?.value) {
      const parsed = JSON.parse(stored.value) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, { hitRate?: number; n?: number; scoreVariance?: number | null }>;
    }
  } catch {
    existing = {};
  }
  const derived = deriveMasterEvidenceStore(ctx.perMaster);

  const nextStore: Record<string, { hitRate: number; n: number; scoreVariance?: number }> = {};
  for (const [k, v] of Object.entries(existing)) {
    if (typeof v?.hitRate === "number" && Number.isFinite(v.hitRate) && typeof v?.n === "number" && Number.isFinite(v.n)) {
      nextStore[k] =
        typeof v.scoreVariance === "number" && Number.isFinite(v.scoreVariance) && v.scoreVariance > 0
          ? { hitRate: v.hitRate, n: v.n, scoreVariance: v.scoreVariance }
          : { hitRate: v.hitRate, n: v.n };
    }
  }
  for (const [rowId, rec] of Object.entries(derived)) {
    nextStore[rowId] =
      typeof rec.scoreVariance === "number" && Number.isFinite(rec.scoreVariance) && rec.scoreVariance > 0
          ? { hitRate: rec.hitRate, n: rec.n, scoreVariance: rec.scoreVariance }
          : { hitRate: rec.hitRate, n: rec.n };
  }

  const changes = written.map((w) => ({
    master: w.rowId,
    horizon: w.horizon,
    hitRate: Math.round(w.hitRate * 1000) / 1000,
    n: w.n,
    previousHitRate:
      typeof existing[w.rowId]?.hitRate === "number" ? Math.round((existing[w.rowId].hitRate as number) * 1000) / 1000 : null,
  }));
  const summary =
    `master evidence written for ${written.length} of ${ctx.perMaster.length} masters ` +
    `(${written.map((w) => `${w.rowId} ${(Math.round(w.hitRate * 1000) / 10)}% over n=${w.n}${w.horizon === "6m" ? " (6m)" : ""}`).join("; ")}) — ` +
    `hitRate is the top-beats-bottom win rate (0.5 = coin); the consensus weights shrink each effect by n/20 (investor-rules.masterEvidenceFactor)`;
  try {
    await db.appSetting.upsert({
      where: { key: MASTER_EVIDENCE_SETTING_KEY },
      create: { key: MASTER_EVIDENCE_SETTING_KEY, value: JSON.stringify(nextStore) },
      update: { value: JSON.stringify(nextStore) },
    });
    await db.weightLearnLog.create({
      data: {
        fromVersion: 0,
        toVersion: 0,
        changesJson: JSON.stringify(changes),
        summary,

        trigger,
      },
    });
  } catch (persistErr) {
    console.error("[api/score-evidence] learn persist failed:", persistErr);
    return {
      ok: false,
      status: 500,
      body: { learned: false, reason: "the evidence lesson was computed but the store write failed — nothing was half-applied; try again in a moment" },
    };
  }

  return {
    ok: true,
    status: 200,
    body: {
      learned: true,
      mastersWritten: written.length,
      mastersTotal: ctx.perMaster.length,
      store: nextStore,
      changes,
      summary,
      note: "the evidence-weighted master consensus is now live — the next dossier/consensus build reads these measured records (weights ride base × evidence factor, clamped [0.5, 1.5], shrunk by n/20)",
      read: ctx.read,
    },
  };
}
