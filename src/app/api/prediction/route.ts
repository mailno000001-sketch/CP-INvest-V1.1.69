import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { predictForward, projectFundForward } from "@/lib/engine/forward-prediction";
import type { FundLongProjection } from "@/lib/engine/fund-projection";
import { computeFundLongProjection, fundRegimeHalfWidthAnnualPctForProjection } from "@/lib/fund-projection-compute";
import { buildStockInput, buildCrossSectionalCenterInput, buildPooledProbabilityCalibration, buildRegimeConditionalInput, buildMeasuredTiltCorrelations, buildBandLedgerContext } from "@/lib/prediction-inputs";
import { getFundDetail } from "@/lib/market-data/mutual-fund-tracker";
import { istDateKey } from "@/lib/engine/order-tracking";
import { getStockDetail } from "@/lib/analytics-service";
import { computeAnalogueForTicker } from "@/lib/analogue-compute";
import { projectStockLongHorizon, crossHorizonDirectionFlag, crossHorizonGapCheck, type StockLongHorizonInput } from "@/lib/engine/long-horizon-projection";
import { diffPredictionSnapshots, type StoredPredictionEcho } from "@/lib/engine/prediction-diff";

import {
  PREDICTION_WEIGHTS_SETTING_KEY,
  countAdjustedFactors,
  parseWeightSet,
  type LearnedWeightSet,
} from "@/lib/engine/self-learning-weights";
import { SIGNAL_HALF_LIVES_SETTING_KEY, parseHalfLifeSet } from "@/lib/engine/signal-decay";

import { pavaIsotonic, type IsotonicPair } from "@/lib/engine/isotonic-calibration";
import { rankTornado, type PerturbationRow, type TornadoResult } from "@/lib/engine/sensitivity";
import { checkpointDate } from "@/lib/engine/prediction-accuracy";
import type { ForwardPredictionInput } from "@/lib/engine/forward-prediction";

import {
  splitConformalHalfWidth,
  conformalBand,
  conformalCalibrationSelection,
} from "@/lib/engine/conformal-prediction";
import {
  forecastDisagreement,
  type MethodForecast,
  type ForecastDisagreement,
} from "@/lib/engine/model-disagreement";
import { sampleStdev } from "@/lib/engine/math";
import {
  stackMethodWeights,
  type StackedMethodForecast,
} from "@/lib/engine/stacked-ensemble";
import {
  recencyEnsemble,
  type EnsembleObservation,
  type RecencyEnsembleResult,
} from "@/lib/engine/recency-ensemble";

import { getLatestMonteCarloOutcome, type MonteCarloOutcomeRead } from "@/lib/market-data/monte-carlo-outcome-service";

import {
  bandImpliedPUpPct,
  pooledProbabilityCalibration,
  type PooledProbabilityCalibration,
} from "@/lib/engine/probability-calibration";

export const dynamic = "force-dynamic";

async function loadLearnedWeightSet(): Promise<LearnedWeightSet | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } });
    if (!row) return null;
    return parseWeightSet(row.value);
  } catch {
    return null;
  }
}

async function loadHalfLifeSet(): Promise<Record<string, number> | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SIGNAL_HALF_LIVES_SETTING_KEY } });
    if (!row) return null;
    return parseHalfLifeSet(row.value);
  } catch {
    return null;
  }
}

const ISOTONIC_SNAPSHOT_READ_CAP = 1000;
const ISOTONIC_DAY_MS = 86_400_000;

const DISAGREEMENT_SIGMA_MIN_PAIRS = 10;

interface LedgerCrowdLeg {
  method: string;
  point: number;
  dateKey: string;
  horizonMonths: number;
}

interface DatedLedgerPair {
  dateKey: string;
  forecastPct: number;
  realizedPct: number;

  maturedAtMs: number;
}

async function resolvePredictionLedger(
  ticker: string,
): Promise<{
  isotonic: { fit: { knots: number[]; values: number[]; n: number } | null; pairsFound: number };
  forwardPairs: IsotonicPair[];

  reconstructedPairs: IsotonicPair[];
  crowd: LedgerCrowdLeg[];
  sigmaByMethod: Map<string, number>;

  datedPairsByMethod: Map<string, DatedLedgerPair[]>;
}> {
  try {
    const nowMs = Date.now();
    const rows = (await db.predictionSnapshot.findMany({
      where: { ticker, basePct: { not: null } },
      orderBy: { createdAt: "desc" },
      take: ISOTONIC_SNAPSHOT_READ_CAP,
    })) as Array<{
      createdAt: Date | string;
      dateKey: string;
      method: string;
      horizonMonths: number | null;
      basePct: number | null;
      priceAtPrediction: number | null;
    }>;
    if (rows.length === 0) {
      return {
        isotonic: { fit: null, pairsFound: 0 },
        forwardPairs: [],
        reconstructedPairs: [],
        crowd: [],
        sigmaByMethod: new Map(),
        datedPairsByMethod: new Map(),
      };
    }

    const ordered = [...rows].reverse();

    const earliestKey = ordered.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
    const points = (await db.stockPricePoint.findMany({
      where: { ticker, dateKey: { gte: earliestKey } },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    })) as Array<{ dateKey: string; close: number }>;

    const pairsByMethod = new Map<string, IsotonicPair[]>();
    const datedPairsByMethod = new Map<string, DatedLedgerPair[]>();
    const latestByMethod = new Map<string, LedgerCrowdLeg>();
    for (const row of ordered) {
      const forecast = row.basePct;
      if (forecast == null || !Number.isFinite(forecast)) continue;
      if (row.horizonMonths === 12 && Number.isFinite(forecast)) {
        const leg: LedgerCrowdLeg = {
          method: row.method,
          point: forecast,
          dateKey: row.dateKey,
          horizonMonths: 12,
        };
        const prev = latestByMethod.get(row.method);

        if (prev === undefined || leg.dateKey > prev.dateKey) {
          latestByMethod.set(row.method, leg);
        }
      }
      if (row.horizonMonths !== 12) continue;
      const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
      const checkpoint = checkpointDate(createdAt, 12);
      if (nowMs < checkpoint.getTime()) continue;
      const priceAt = row.priceAtPrediction;
      if (priceAt == null || !(priceAt > 0)) continue;
      const checkpointKey = istDateKey(checkpoint.getTime());
      const minKey = istDateKey(Date.parse(`${row.dateKey}T00:00:00Z`) + 10 * ISOTONIC_DAY_MS);
      let best: { dateKey: string; close: number } | null = null;
      for (const p of points) {
        if (p.dateKey > checkpointKey) break;
        if (p.dateKey < minKey) continue;
        if (best === null || p.dateKey > best.dateKey) best = p;
      }
      if (best === null) continue;
      const pair: IsotonicPair = {
        forecastPct: forecast,
        realizedPct: (best.close / priceAt - 1) * 100,
      };
      if (!pairsByMethod.has(row.method)) pairsByMethod.set(row.method, []);
      pairsByMethod.get(row.method)!.push(pair);

      if (!datedPairsByMethod.has(row.method)) datedPairsByMethod.set(row.method, []);
      datedPairsByMethod.get(row.method)!.push({
        dateKey: row.dateKey,
        forecastPct: pair.forecastPct,
        realizedPct: pair.realizedPct,
        maturedAtMs: checkpoint.getTime(),
      });
    }
    const forwardPairs = pairsByMethod.get("forward-prediction") ?? [];

    const reconstructedPairs = pairsByMethod.get("reconstructed") ?? [];
    const fit = pavaIsotonic(forwardPairs);

    const sigmaByMethod = new Map<string, number>();
    for (const [method, pairs] of pairsByMethod) {
      if (pairs.length < DISAGREEMENT_SIGMA_MIN_PAIRS) continue;
      const sigma = sampleStdev(pairs.map((p) => p.realizedPct - p.forecastPct));
      if (sigma !== null && Number.isFinite(sigma) && sigma > 0) {
        sigmaByMethod.set(method, sigma);
      }
    }
    return {
      isotonic: {
        fit: fit === null ? null : { knots: fit.knots, values: fit.values, n: fit.n },
        pairsFound: forwardPairs.length,
      },
      forwardPairs,
      reconstructedPairs,
      crowd: [...latestByMethod.values()],
      sigmaByMethod,
      datedPairsByMethod,
    };
  } catch {
    return {
      isotonic: { fit: null, pairsFound: 0 },
      forwardPairs: [],
      reconstructedPairs: [],
      crowd: [],
      sigmaByMethod: new Map(),
      datedPairsByMethod: new Map(),
    };
  }
}

const CONFORMAL_BAND_EPSILON = 0.2;

const RESIDUAL_MOM_CLOSE_READ = 800;

function nextMonthKey(month: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mm = Number(m[2]);
  if (mm < 1 || mm > 12) return null;
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
}

function monthlyReturnsOf(rows: Array<{ dateKey: string; close: number }>): Map<string, number | null> {
  const monthEnd = new Map<string, number>();
  for (const p of rows) {
    if (!(typeof p.close === "number" && Number.isFinite(p.close) && p.close > 0)) continue;
    monthEnd.set(p.dateKey.slice(0, 7), p.close);
  }
  const keys = [...monthEnd.keys()].sort();
  const out = new Map<string, number | null>();
  for (let i = 0; i < keys.length; i++) {
    if (i === 0) {
      out.set(keys[i], null);
      continue;
    }
    const prev = keys[i - 1];
    const consecutive = nextMonthKey(prev) === keys[i];
    out.set(
      keys[i],
      consecutive ? ((monthEnd.get(keys[i]) as number) / (monthEnd.get(prev) as number) - 1) * 100 : null,
    );
  }
  return out;
}

async function resolveResidualMomentumMonthly(
  ticker: string,
): Promise<{
  stockMonthlyReturnsPct: Array<number | null>;
  indexMonthlyReturnsPct: Array<number | null>;
} | null> {
  const readCloses = async (tkr: string): Promise<Array<{ dateKey: string; close: number }>> => {
    const rows = (await db.stockPricePoint.findMany({
      where: { ticker: tkr },
      orderBy: { dateKey: "desc" },
      take: RESIDUAL_MOM_CLOSE_READ,
      select: { dateKey: true, close: true },
    })) as Array<{ dateKey: string; close: number }>;
    return [...rows].reverse();
  };
  const [stockRows, indexRows] = await Promise.all([readCloses(ticker), readCloses("NIFTYBEES")]);
  const stockMonthly = monthlyReturnsOf(stockRows);
  const indexMonthly = monthlyReturnsOf(indexRows);
  const months = [...new Set([...stockMonthly.keys(), ...indexMonthly.keys()])].sort();
  if (months.length === 0) return null;
  return {
    stockMonthlyReturnsPct: months.map((m) => stockMonthly.get(m) ?? null),
    indexMonthlyReturnsPct: months.map((m) => indexMonthly.get(m) ?? null),
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    const fundId = (url.searchParams.get("fund") ?? "").trim();

    const learnedWeightSet = await loadLearnedWeightSet();
    const halfLifeSet = await loadHalfLifeSet();

    if (fundId) {

      if (url.searchParams.get("mode") === "long") {
        const result = await computeFundLongProjection(fundId);
        if (!result) {

          const stored = await db.fundProjection.findUnique({ where: { fundId } }).catch(() => null);

          let storedProjection: FundLongProjection | null = null;
          if (stored) {
            try {
              storedProjection = JSON.parse(stored.json) as FundLongProjection;
            } catch {
              storedProjection = null;
            }
          }
          if (stored && storedProjection) {
            const p = storedProjection;
            return NextResponse.json({
              fund: { schemeName: stored.schemeName, amfiCode: null, tier: "saved" },
              projection: p,
              holdingsLinked: p.coverage.readyCount,
              holdingsTotal: p.coverage.totalHoldings,
              flaggedCount: p.coverage.flaggedCount,
              unresolvedCount: p.coverage.unresolvedCount,
              stale: true,
              computedAt: stored.computedAt.toISOString(),
              note: "fresh computation is unavailable right now — this is the last SAVED projection (recompute when the fund's data is available)",
            });
          }
          return NextResponse.json({ ok: false, error: `Mutual fund not found: ${fundId}` }, { status: 404 });
        }
        return NextResponse.json({
          fund: { schemeName: result.schemeName, amfiCode: result.amfiCode, tier: result.tier },
          projection: result.projection,
          holdingsLinked: result.projection.coverage.readyCount,
          holdingsTotal: result.projection.coverage.totalHoldings,
          flaggedCount: result.projection.coverage.flaggedCount,
          unresolvedCount: result.projection.coverage.unresolvedCount,
        });
      }
      const detail = await getFundDetail(fundId);
      if (!detail) {
        return NextResponse.json({ ok: false, error: `Mutual fund not found: ${fundId}` }, { status: 404 });
      }

      const fundCrossSectionalCenter = await buildCrossSectionalCenterInput().catch(() => null);
      const holdings = await Promise.all(
        detail.holdings.map(async (h) => {
          let expectedReturnPct: number | null = null;
          if (h.ticker) {
            const holdingInput = await buildStockInput(h.ticker);
            const p = predictForward(
              learnedWeightSet || halfLifeSet || fundCrossSectionalCenter !== null
                ? {
                    ...holdingInput,
                    ...(learnedWeightSet ? { learnedWeights: learnedWeightSet.weights } : {}),
                    ...(halfLifeSet ? { fastSignalHalfLives: halfLifeSet } : {}),
                    ...(fundCrossSectionalCenter !== null ? { crossSectionalCenter: fundCrossSectionalCenter } : {}),
                  }
                : holdingInput,
            );
            expectedReturnPct = p.usable ? p.months[11]?.basePct ?? null : null;
          }
          return {
            name: h.stockName,
            ticker: h.ticker,
            weightPct: h.weightPct,
            expectedReturnPct,
            valuationVerdict: h.stockAnalysis?.valuationVerdict ?? null,
          };
        }),
      );

      const combinedConsensus = detail.fund.analysis?.investorScores?.combinedScore ?? null;
      const consensusTiltPct = combinedConsensus == null ? null : ((Math.max(0, Math.min(100, combinedConsensus)) - 50) / 50) * 5;

      const regimeHalfWidthPct = await fundRegimeHalfWidthAnnualPctForProjection(fundId).catch(() => null);
      const projection = projectFundForward({
        fundName: detail.fund.schemeName,
        category: detail.fund.category ?? "",
        expenseRatioPct: detail.fund.expenseRatioPct,
        holdings,
        consensusTiltPct,
        ...(regimeHalfWidthPct != null ? { regimeBandHalfWidthPct: regimeHalfWidthPct } : {}),
      });
      projection.generatedAt = new Date().toISOString();
      return NextResponse.json({
        fund: { schemeName: detail.fund.schemeName, amfiCode: detail.fund.amfiCode, tier: detail.fund.tier },
        projection,
        holdingsLinked: holdings.filter((h) => h.expectedReturnPct != null).length,
        holdingsTotal: holdings.length,
      });
    }

    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker or ?fund" }, { status: 400 });
    }

    const detail = await getStockDetail(ticker).catch(() => null);

    if (url.searchParams.get("mode") === "long") {
      const analogue = await computeAnalogueForTicker(ticker).catch(() => null);
      const input = await buildStockInput(ticker, detail);

      let eps: number | null = null;
      if (detail) {
        for (let i = detail.financials.length - 1; i >= 0; i--) {
          const f = detail.financials[i];
          if (f.eps != null && Number.isFinite(f.eps)) {
            eps = f.eps;
            break;
          }
        }
      }

      let dividendYieldPct: number | null = null;
      try {
        const research = await db.researchResult.findUnique({
          where: { ticker },
          select: { divYieldPct: true },
        });
        dividendYieldPct = research?.divYieldPct ?? null;
      } catch {
        dividendYieldPct = null;
      }
      if (
        dividendYieldPct == null &&
        detail &&
        input.price != null &&
        input.price > 0
      ) {
        let lastDps: number | null = null;
        for (let i = detail.financials.length - 1; i >= 0; i--) {
          const f = detail.financials[i];
          if (f.dividendPerShare != null && Number.isFinite(f.dividendPerShare)) {
            lastDps = f.dividendPerShare;
            break;
          }
        }
        if (lastDps != null) dividendYieldPct = (lastDps / input.price) * 100;
      }
      const longInput: StockLongHorizonInput = {
        ticker,
        name: input.name,
        price: input.price,
        eps,
        pe: input.pe,
        sectorMedianPe: input.sectorMedianPe,
        earningsCagrPct: input.earningsCagrPct,
        revenueCagrPct: input.revenueCagrPct,
        consensusGrowthPct: input.consensusForwardGrowthPct ?? null,

        consensusGrowthY2Pct: input.consensusGrowthY2Pct ?? null,
        rocePct: input.rocePct,
        dividendYieldPct,
        analogueMedianGrowthPct: analogue?.result.medianForwardEpsCagrPct ?? null,

        confidence: "MEDIUM",
        nowMs: Date.now(),
      };
      const longProjection = projectStockLongHorizon(longInput);

      try {
        if (longProjection.usable) {
          const h5 = longProjection.horizons.find((h) => h.years === 5);
          if (h5) {
            const dateKey = istDateKey(Date.now());
            await db.predictionSnapshot.upsert({
              where: { ticker_dateKey_method: { ticker, dateKey, method: "long-horizon" } },
              create: {
                ticker,
                dateKey,
                priceAtPrediction: input.price ?? null,
                horizonMonths: 60,
                basePct: h5.totalReturnCagrBasePct,
                bearPct: h5.totalReturnCagrBearPct,
                bullPct: h5.totalReturnCagrBullPct,
                confidence: "MEDIUM",
                method: "long-horizon",
                driversJson: JSON.stringify({
                  growthBase: longProjection.baseGrowthPct,
                  exitPe: longProjection.exitPe,
                  analogueN: analogue?.result.n ?? 0,
                  analogueMedianGrowth: analogue?.result.medianForwardEpsCagrPct ?? null,
                }),
              },
              update: {
                priceAtPrediction: input.price ?? null,
                horizonMonths: 60,
                basePct: h5.totalReturnCagrBasePct,
                bearPct: h5.totalReturnCagrBearPct,
                bullPct: h5.totalReturnCagrBullPct,
                confidence: "MEDIUM",
                driversJson: JSON.stringify({
                  growthBase: longProjection.baseGrowthPct,
                  exitPe: longProjection.exitPe,
                  analogueN: analogue?.result.n ?? 0,
                  analogueMedianGrowth: analogue?.result.medianForwardEpsCagrPct ?? null,
                }),
                createdAt: new Date(),
              },
            });
          }
        }
      } catch (persistErr) {
        console.error("[api/prediction] long-horizon snapshot persist failed (projection still served):", persistErr);
      }

      return NextResponse.json({
        ticker,
        longProjection,
        analogue: analogue ?? null,
        note: "A 20-year scenario, not a promise — growth and the exit multiple fade toward long-run means on purpose (a scenario, never a guarantee).",
      });
    }

    const input = await buildStockInput(ticker, detail);

    const analogueForDrawdown = await computeAnalogueForTicker(ticker).catch(() => null);
    const drawdownCohortP90Pct =
      analogueForDrawdown?.drawdownExpectation?.p90MaxDrawdownPct ?? null;

    const mcEnabled = url.searchParams.get("monteCarlo") === "1";

    const mcUncertaintyOn = url.searchParams.get("mcUncertainty") === "1";

    const ledger = await resolvePredictionLedger(ticker);
    const isotonic = ledger.isotonic;
    const residualMomentumMonthly = await resolveResidualMomentumMonthly(ticker).catch(() => null);

    const crossSectionalCenter = await buildCrossSectionalCenterInput().catch(() => null);

    const measuredTiltCorrelations = await buildMeasuredTiltCorrelations().catch(() => null);

    const regimeConditional = await buildRegimeConditionalInput().catch(() => null);
    const bandLedgerContext = await buildBandLedgerContext().catch(() => null);
    const coreRunInput = {
      ...input,
      ...(learnedWeightSet ? { learnedWeights: learnedWeightSet.weights } : {}),
      ...(halfLifeSet ? { fastSignalHalfLives: halfLifeSet } : {}),
      drawdownCohortP90Pct,
      ...(isotonic.fit ? { isotonicRecalibration: isotonic.fit } : {}),
      ...(residualMomentumMonthly ? { residualMomentumMonthly } : {}),
      ...(crossSectionalCenter !== null ? { crossSectionalCenter } : {}),
      ...(measuredTiltCorrelations !== null ? { measuredTiltCorrelations } : {}),
      ...(bandLedgerContext !== null ? { bandLedgerContext } : {}),
      ...(regimeConditional !== null
        ? {
            regimeState: regimeConditional.regimeState,
            regimeMultipliers: regimeConditional.regimeMultipliers,
            regimeMultiplierNs: regimeConditional.regimeMultiplierNs,

            regimePromotionNote: regimeConditional.note,
          }
        : {}),
    };
    const mcSwitches = {
      ...(mcEnabled ? { monteCarloEnabled: true } : {}),
      ...(mcEnabled && mcUncertaintyOn ? { mcInputUncertainty: true } : {}),
    };
    const basePrediction = predictForward({ ...coreRunInput, ...mcSwitches });

    const livePoint =
      basePrediction.usable && basePrediction.months.length >= 12
        ? basePrediction.months[11].basePct
        : null;
    const methodForecasts: MethodForecast[] = [];
    if (livePoint !== null) {
      methodForecasts.push({
        method: "forward-prediction",
        point: livePoint,
        historicalSigma: ledger.sigmaByMethod.get("forward-prediction") ?? null,
      });
    }
    for (const leg of ledger.crowd) {
      if (leg.method === "forward-prediction") {

        if (livePoint === null) {
          methodForecasts.push({
            method: leg.method,
            point: leg.point,
            historicalSigma: ledger.sigmaByMethod.get(leg.method) ?? null,
          });
        }
        continue;
      }
      methodForecasts.push({
        method: leg.method,
        point: leg.point,
        historicalSigma: ledger.sigmaByMethod.get(leg.method) ?? null,
      });
    }
    let disagreement: ForecastDisagreement | null = null;
    try {
      disagreement = forecastDisagreement(methodForecasts);
    } catch (disagreeErr) {
      console.warn("[api/prediction] disagreement block failed (the prediction itself is still served):", disagreeErr);
      disagreement = null;
    }
    const disagreementMultiplier = disagreement?.uncertaintyMultiplier ?? null;

    const STACK_APPLY_SHRINKAGE = 0.25;
    const STACK_APPLY_MAX_PP = 5;
    const stackLivePoints = new Map<string, number>();
    for (const mf of methodForecasts) stackLivePoints.set(mf.method, mf.point);
    let stackedEcho: {
      weights: Array<{ method: string; weight: number }>;
      blendedPct: number;
      ownCallPct: number;
      gapPct: number;
      correctionAppliedPct: number;
      nObservations: number;
      notes: string[];
    } | null = null;
    let stackedLevelCorrection: number | null = null;
    try {
      const stackMethods: string[] = [];
      const rowsByDate = new Map<string, { forecasts: Map<string, number>; realized: number | null }>();
      for (const [method, dated] of ledger.datedPairsByMethod) {
        if (!stackLivePoints.has(method)) continue;
        stackMethods.push(method);
        for (const p of dated) {
          const row = rowsByDate.get(p.dateKey) ?? { forecasts: new Map<string, number>(), realized: null };
          row.forecasts.set(method, p.forecastPct);

          if (row.realized === null) row.realized = p.realizedPct;
          rowsByDate.set(p.dateKey, row);
        }
      }
      if (stackMethods.length >= 2 && livePoint !== null) {
        const dateKeys = [...rowsByDate.keys()].sort();
        const methods: StackedMethodForecast[] = stackMethods.map((m) => ({
          name: m,
          forecasts: dateKeys.map((k) => rowsByDate.get(k)!.forecasts.get(m) ?? null),
        }));
        const realized = dateKeys.map((k) => rowsByDate.get(k)!.realized);
        const stack = stackMethodWeights(methods, realized);
        if (stack !== null) {
          let blendedPct = 0;
          for (const w of stack.weights) {
            const point = stackLivePoints.get(w.method);
            if (point != null && Number.isFinite(point)) blendedPct += w.weight * point;
          }
          const gapPct = blendedPct - livePoint;
          const correction = Math.max(-STACK_APPLY_MAX_PP, Math.min(STACK_APPLY_MAX_PP, STACK_APPLY_SHRINKAGE * gapPct));
          if (Math.abs(correction) >= 0.05) {
            stackedLevelCorrection = correction;
          }
          stackedEcho = {
            weights: stack.weights.map((w) => ({ method: w.method, weight: w.weight })),
            blendedPct,
            ownCallPct: livePoint,
            gapPct,
            correctionAppliedPct: stackedLevelCorrection ?? 0,
            nObservations: stack.nObservations,
            notes: [...stack.notes],
          };
        }
      }
    } catch (stackErr) {
      console.warn("[api/prediction] stacked-ensemble block failed (the prediction itself is still served):", stackErr);
      stackedEcho = null;
      stackedLevelCorrection = null;
    }

    let recencyEcho: RecencyEnsembleResult | null = null;
    try {
      const nowRecMs = Date.now();
      const observations: EnsembleObservation[] = [];
      for (const [method, dated] of ledger.datedPairsByMethod) {
        for (const p of dated) {
          const ageMonths = Math.max(0, (nowRecMs - p.maturedAtMs) / (30.44 * 86_400_000));
          observations.push({
            method,
            ageMonths,
            absErrorPp: Math.abs(p.realizedPct - p.forecastPct),
          });
        }
      }
      if (observations.length > 0) recencyEcho = recencyEnsemble(observations);
    } catch (recencyErr) {
      console.warn("[api/prediction] recency-ensemble block failed (the prediction itself is still served):", recencyErr);
      recencyEcho = null;
    }

    const disagreementActive = disagreementMultiplier !== null && Number.isFinite(disagreementMultiplier);
    const prediction =
      disagreementActive || stackedLevelCorrection !== null
        ? predictForward({
            ...coreRunInput,
            ...mcSwitches,
            ...(disagreementActive ? { disagreementBandMultiplier: disagreementMultiplier } : {}),
            ...(stackedLevelCorrection !== null ? { stackedLevelCorrectionPct: stackedLevelCorrection } : {}),
          })
        : basePrediction;
    prediction.generatedAt = new Date().toISOString();

    let conformalBandEcho: {
      lower: number;
      upper: number;
      halfWidth: number;
      epsilon: number;
      nCalibration: number;
      quantileRank: number;
      basis: "live" | "live+reconstructed";
      calibrationNote: string;
      note: string;
    } | null = null;
    let primaryBand: {
      basis: "conformal" | "heuristic";
      horizonMonths: 12;
      lower: number | null;
      upper: number | null;
      halfWidth: number | null;
      epsilon: number | null;
      coverageTargetPct: number | null;
      nCalibration: number | null;
      calibrationBasis: "live" | "live+reconstructed" | null;
      calibrationNote: string | null;
      reason: string | null;
    } = {
      basis: "heuristic",
      horizonMonths: 12,
      lower: null,
      upper: null,
      halfWidth: null,
      epsilon: null,
      coverageTargetPct: null,
      nCalibration: null,
      calibrationBasis: null,
      calibrationNote: null,
      reason: "the prediction was refused or not usable — no band stands on nothing",
    };
    if (prediction.usable && prediction.months.length >= 12) {
      const m12 = prediction.months[11];
      if (typeof m12.basePct === "number" && Number.isFinite(m12.basePct)) {
        primaryBand = {
          basis: "heuristic",
          horizonMonths: 12,
          lower: m12.bearPct,
          upper: m12.bullPct,
          halfWidth: null,
          epsilon: null,
          coverageTargetPct: null,
          nCalibration: null,
          calibrationBasis: null,
          calibrationNote: null,
          reason: null,
        };
      }
      try {
        const selection = conformalCalibrationSelection(
          ledger.forwardPairs.map((p) => ({ predicted: p.forecastPct, realized: p.realizedPct })),
          ledger.reconstructedPairs.map((p) => ({ predicted: p.forecastPct, realized: p.realizedPct })),
        );
        const conformalHalf = splitConformalHalfWidth(selection.set, CONFORMAL_BAND_EPSILON);
        if (conformalHalf !== null && typeof m12.basePct === "number" && Number.isFinite(m12.basePct)) {
          const bandEdges = conformalBand(m12.basePct, conformalHalf.halfWidth);
          conformalBandEcho = {
            lower: bandEdges.lower,
            upper: bandEdges.upper,
            halfWidth: conformalHalf.halfWidth,
            epsilon: conformalHalf.epsilon,
            nCalibration: conformalHalf.nCalibration,
            quantileRank: conformalHalf.quantileRank,
            basis: selection.basis,
            calibrationNote: selection.note,
            note: conformalHalf.note,
          };
          primaryBand = {
            basis: "conformal",
            horizonMonths: 12,
            lower: bandEdges.lower,
            upper: bandEdges.upper,
            halfWidth: conformalHalf.halfWidth,
            epsilon: conformalHalf.epsilon,
            coverageTargetPct: conformalHalf.coverageTarget * 100,
            nCalibration: conformalHalf.nCalibration,
            calibrationBasis: selection.basis,
            calibrationNote: selection.note,
            reason: null,
          };
        } else if (primaryBand.reason === null) {

          primaryBand.reason =
            selection.set.length < 30
              ? `no calibrated band yet — ${selection.set.length} matured calibration pair${selection.set.length === 1 ? "" : "s"} on record, the engine's floor is 30 (the model-scenario band below carries no coverage guarantee)`
              : "the calibration track record cannot guarantee the 80% coverage at this sample (k > n) — the model-scenario band below carries no coverage guarantee";
        }
      } catch (conformalErr) {
        console.warn("[api/prediction] conformal band failed (the prediction itself is still served):", conformalErr);
        conformalBandEcho = null;
        if (primaryBand.reason === null) {
          primaryBand.reason = "the conformal calibration block failed — the model-scenario band below carries no coverage guarantee";
        }
      }
    }

    const mcOutcomeRow = await getLatestMonteCarloOutcome(ticker).catch(() => null);
    let probabilityBlock: {
      rawPUpPct: number | null;
      source: "monte-carlo-row" | "band-implied" | null;
      mcRowAsOfKey: string | null;
      bandImpliedPUpPct: number | null;
      calibratedPUpPct: number | null;
      levels: Array<{ level: "market" | "sector" | "own"; n: number }>;
      weights: { market: number; sector: number; own: number } | null;
      pools: { market: number; sector: number; own: number; sectorLabel: string | null } | null;
      conformal: { lower: number; upper: number; halfWidth: number; nCalibration: number } | null;
      note: string | null;
      sourceNote: string;
    } | null = null;
    try {
      if (prediction.usable && prediction.months.length >= 12) {
        const m12 = prediction.months[11];
        const mcPUpPct =
          mcOutcomeRow != null &&
          typeof mcOutcomeRow.lossProbPct === "number" &&
          Number.isFinite(mcOutcomeRow.lossProbPct)
            ? 100 - mcOutcomeRow.lossProbPct
            : null;
        const bandPUpPct =
          typeof m12.basePct === "number" && Number.isFinite(m12.basePct)
            ? bandImpliedPUpPct({
                basePct: m12.basePct,
                bullPct: m12.bullPct ?? null,
                bearPct: m12.bearPct ?? null,
                confidence: prediction.confidence,
              })
            : null;
        const raw =
          mcPUpPct !== null && Number.isFinite(mcPUpPct)
            ? { pUpPct: mcPUpPct, source: "monte-carlo-row" as const, asOfKey: mcOutcomeRow!.asOfKey }
            : bandPUpPct !== null && Number.isFinite(bandPUpPct)
              ? { pUpPct: bandPUpPct, source: "band-implied" as const, asOfKey: null }
              : null;
        const pools = await buildPooledProbabilityCalibration(ticker).catch(() => null);
        const pooled: PooledProbabilityCalibration | null =
          raw !== null && pools !== null
            ? pooledProbabilityCalibration({
                pUp: raw.pUpPct / 100,
                market: pools.market,
                sector: pools.sector,
                own: pools.own,
              })
            : null;
        probabilityBlock = {
          rawPUpPct: raw !== null ? raw.pUpPct : null,
          source: raw !== null ? raw.source : null,
          mcRowAsOfKey: raw !== null ? raw.asOfKey : null,
          bandImpliedPUpPct: bandPUpPct,
          calibratedPUpPct: pooled !== null ? pooled.calibratedPUp * 100 : null,
          levels: pooled !== null ? pooled.levels : [],
          weights: pooled !== null ? pooled.weights : null,
          pools:
            pools !== null
              ? {
                  market: pools.pairsFound.market,
                  sector: pools.pairsFound.sector,
                  own: pools.pairsFound.own,
                  sectorLabel: pools.sectorLabel,
                }
              : null,
          conformal:
            conformalBandEcho !== null
              ? {
                  lower: conformalBandEcho.lower,
                  upper: conformalBandEcho.upper,
                  halfWidth: conformalBandEcho.halfWidth,
                  nCalibration: conformalBandEcho.nCalibration,
                }
              : null,
          note: pooled !== null ? pooled.note : null,
          sourceNote:
            raw === null
              ? "no probability stated: the stored Monte Carlo row and the band both refused — the honest abstain, never a guessed probability"
              : raw.source === "monte-carlo-row"
                ? `P(up) ${Math.round(raw.pUpPct * 10) / 10}% from the stored Monte Carlo distribution of ${mcOutcomeRow!.paths.toLocaleString("en-IN")} seeded paths (the daily pass's ${mcOutcomeRow!.asOfKey} row: 100 − ${Math.round((mcOutcomeRow!.lossProbPct as number) * 10) / 10}% P(loss)); the band-implied Φ(base ÷ half-width) read sits beside it as the honest fallback`
                : `P(up) ${Math.round(raw.pUpPct * 10) / 10}% from the call's own band (Φ(base ÷ half-width) — the reliability diagram's definition); no stored Monte Carlo distribution for this name yet`,
        };
      }
    } catch (probErr) {
      console.warn("[api/prediction] calibrated-probability block failed (the prediction itself is still served):", probErr);
      probabilityBlock = null;
    }

    let crossHorizon: {
      disagree: boolean;
      note: string;
      base12mPct: number;
      longHorizonCagrPct: number;
      source: "stored-snapshot";
      dateKey: string;
    } | null = null;
    try {
      const storedLong = await db.predictionSnapshot.findFirst({
        where: { ticker, method: "long-horizon" },
        orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
        select: { basePct: true, dateKey: true },
      });
      const base12mPct = prediction.usable
        ? prediction.months[11]?.basePct ?? null
        : null;
      if (
        storedLong &&
        storedLong.basePct != null &&
        Number.isFinite(storedLong.basePct) &&
        base12mPct !== null
      ) {
        const flag = crossHorizonDirectionFlag(base12mPct, storedLong.basePct);

        const gap = crossHorizonGapCheck(base12mPct, storedLong.basePct);
        if (flag !== null) {
          crossHorizon = {
            ...flag,
            ...(gap !== null ? { magnitudeGap: gap } : {}),
            base12mPct,
            longHorizonCagrPct: storedLong.basePct,
            source: "stored-snapshot",
            dateKey: storedLong.dateKey,
          };
        }
      }
    } catch {
      crossHorizon = null;
    }

    let sensitivity: TornadoResult | null = null;
    if (prediction.usable && prediction.months.length >= 12) {
      try {
        const baseResult = prediction.months[11].basePct;
        const run = (patch: Partial<ForwardPredictionInput>): number | null => {
          const p = predictForward({ ...coreRunInput, ...patch });
          return p.usable && p.months.length >= 12 ? p.months[11].basePct : null;
        };
        const finite = (x: number | null | undefined): x is number =>
          typeof x === "number" && Number.isFinite(x);
        const rows: PerturbationRow[] = [];
        if (finite(input.consensusForwardGrowthPct)) {
          const base = input.consensusForwardGrowthPct;
          rows.push({
            label: "Analyst consensus growth ±2pp",
            baseValue: base,
            lowValue: base - 2,
            highValue: base + 2,
            resultLow: run({ consensusForwardGrowthPct: base - 2 }),
            resultHigh: run({ consensusForwardGrowthPct: base + 2 }),
          });
        }
        if (finite(input.earningsCagrPct)) {
          const base = input.earningsCagrPct;
          rows.push({
            label: "Realized growth base ±20%",
            baseValue: base,
            lowValue: base * 0.8,
            highValue: base * 1.2,
            resultLow: run({ earningsCagrPct: base * 0.8 }),
            resultHigh: run({ earningsCagrPct: base * 1.2 }),
          });
        }
        if (finite(input.pe) && input.pe > 0 && finite(input.sectorMedianPe)) {
          const base = input.pe;
          rows.push({
            label: "P/E vs sector gap — P/E ±15%",
            baseValue: base,
            lowValue: base * 0.85,
            highValue: base * 1.15,
            resultLow: run({ pe: base * 0.85 }),
            resultHigh: run({ pe: base * 1.15 }),
          });
        }
        if (finite(input.iiScore)) {
          const base = input.iiScore;
          rows.push({
            label: "Defensive Strength score ±10",
            baseValue: base,
            lowValue: base - 10,
            highValue: base + 10,
            resultLow: run({ iiScore: base - 10 }),
            resultHigh: run({ iiScore: base + 10 }),
          });
        }
        if (finite(input.qualityScore)) {
          const base = input.qualityScore;
          rows.push({
            label: "Business quality score ±10",
            baseValue: base,
            lowValue: base - 10,
            highValue: base + 10,
            resultLow: run({ qualityScore: base - 10 }),
            resultHigh: run({ qualityScore: base + 10 }),
          });
        }
        if (finite(input.technicalMomentumPct)) {
          const base = input.technicalMomentumPct;
          rows.push({
            label: "Technical momentum ±3pp",
            baseValue: base,
            lowValue: base - 3,
            highValue: base + 3,
            resultLow: run({ technicalMomentumPct: base - 3 }),
            resultHigh: run({ technicalMomentumPct: base + 3 }),
          });
        }
        sensitivity = rows.length > 0 ? rankTornado(rows, baseResult) : null;
      } catch (sensErr) {
        console.warn("[api/prediction] sensitivity tornado failed (the prediction itself is still served):", sensErr);
        sensitivity = null;
      }
    }

    const driversEcho = {
      earningsCagrPct: input.earningsCagrPct ?? null,
      revenueCagrPct: input.revenueCagrPct ?? null,
      rocePct: input.rocePct ?? null,
      pe: input.pe ?? null,
      sectorMedianPe: input.sectorMedianPe ?? null,
      iiScore: input.iiScore ?? null,
      qualityScore: input.qualityScore ?? null,
      orderWins12m: input.orderWins12m ?? null,
      orderMomentumPct: input.orderMomentumPct ?? null,
      scoreTrendPct: input.scoreTrendPct ?? null,
      technicalMomentumPct: input.technicalMomentumPct ?? null,
      insiderNetPct: input.insiderNetPct ?? null,
      corporateActionTiltPct: input.corporateActionTiltPct ?? null,
      investorConsensusScore: input.investorConsensusScore ?? null,
      revisionTiltPct: input.revisionTiltPct ?? null,
      consensusForwardGrowthPct: input.consensusForwardGrowthPct ?? null,
      regimeTiltPct: input.regimeTiltPct ?? null,

      frothRegimeTiltPct: input.frothRegimeTiltPct ?? null,
      surveillanceTiltPct: input.surveillanceTiltPct ?? null,
      momentumScore: input.momentumScore ?? null,

      surveillanceStage: input.surveillanceStage ?? null,
      consensusGrowthY2Pct: input.consensusGrowthY2Pct ?? null,
      sentimentScorePct: input.sentimentScorePct ?? null,
      institutionalTrendPp: input.institutionalTrendPp ?? null,
      creditRatingTiltPct: input.creditRatingTiltPct ?? null,
      nextResultsInDays: input.nextResultsInDays ?? null,

      marginHistoryPct: input.marginHistoryPct ?? null,
      biasOffsetPct: input.biasOffsetPct ?? null,
      consensusTiltSuppressed: input.consensusTiltSuppressed ?? null,
      dividendYieldPct: input.dividendYieldPct ?? null,
      decomposition: prediction.decomposition ?? null,
      cycleWarning: prediction.cycleWarning ?? null,
      biasAppliedPct: prediction.biasAppliedPct ?? null,

      insiderSignalQuality: input.insiderSignalQuality ?? null,

      fundamentalsRatePct: prediction.fundamentalsRatePct ?? null,

      residualMomentumMonthly: residualMomentumMonthly ?? null,
    };
    const dateKey = istDateKey(Date.now());

    let prevEcho: StoredPredictionEcho | null = null;
    try {
      const prevRow = await db.predictionSnapshot.findFirst({
        where: { ticker, method: "forward-prediction", dateKey: { lt: dateKey } },
        orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      });
      if (prevRow) {
        let prevDrivers: Record<string, unknown> = {};
        try {
          prevDrivers = JSON.parse(prevRow.driversJson || "{}") as Record<string, unknown>;
        } catch {
          prevDrivers = {};
        }
        prevEcho = {
          dateKey: prevRow.dateKey,
          basePct: prevRow.basePct ?? null,
          bearPct: prevRow.bearPct ?? null,
          bullPct: prevRow.bullPct ?? null,
          confidence: prevRow.confidence,
          driversJson: prevDrivers,
        };
      }
    } catch (diffErr) {
      console.error("[api/prediction] previous-snapshot lookup failed (diff stays null):", diffErr);
    }

    try {
      if (prediction.usable && prediction.months.length >= 12) {
        const m12 = prediction.months[11];
        const drivers = JSON.stringify(driversEcho);
        await db.predictionSnapshot.upsert({
          where: { ticker_dateKey_method: { ticker, dateKey, method: "forward-prediction" } },
          create: {
            ticker,
            dateKey,
            priceAtPrediction: input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            method: "forward-prediction",
            driversJson: drivers,
          },
          update: {
            priceAtPrediction: input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            driversJson: drivers,
            createdAt: new Date(),
          },
        });
      } else {

        await db.predictionSnapshot.upsert({
          where: { ticker_dateKey_method: { ticker, dateKey, method: "forward-prediction-refused" } },
          create: {
            ticker,
            dateKey,
            priceAtPrediction: input.price ?? null,
            horizonMonths: 12,
            basePct: null,
            bearPct: null,
            bullPct: null,
            confidence: "REFUSED",
            method: "forward-prediction-refused",
            driversJson: JSON.stringify({ reason: prediction.insufficientReason ?? "unavailable", ticker }),
          },
          update: {
            priceAtPrediction: input.price ?? null,
            confidence: "REFUSED",
            driversJson: JSON.stringify({ reason: prediction.insufficientReason ?? "unavailable", ticker }),
            createdAt: new Date(),
          },
        });
      }
    } catch (persistErr) {
      console.error("[api/prediction] PredictionSnapshot persist failed (prediction still served):", persistErr);
    }

    let lastDiff: ReturnType<typeof diffPredictionSnapshots> = null;
    if (prevEcho) {
      lastDiff = diffPredictionSnapshots(prevEcho, {
        dateKey,
        basePct: prediction.months[11]?.basePct ?? null,
        bearPct: prediction.months[11]?.bearPct ?? null,
        bullPct: prediction.months[11]?.bullPct ?? null,
        confidence: prediction.confidence,
        driversJson: driversEcho as Record<string, unknown>,
      });
    }

    let tooLateMosPct: number | null = null;
    let tooLateWeek52PositionPct: number | null = null;
    let tooLateFrothLabel: string | null = null;
    try {
      tooLateMosPct = detail?.valuation?.marginOfSafetyPct ?? detail?.marginOfSafety?.mosBasePct ?? null;
      tooLateWeek52PositionPct = detail?.priceAnalysis?.positionIn52wkPct ?? null;
    } catch {
    }
    try {
      const { computeFrothGaugeSection } = await import("@/lib/market-data/froth-compute");
      const section = await computeFrothGaugeSection();
      tooLateFrothLabel = section.gauge?.label ?? null;
    } catch {
      tooLateFrothLabel = null;
    }
    const tooLate = {
      mosPct: typeof tooLateMosPct === "number" && Number.isFinite(tooLateMosPct) ? tooLateMosPct : null,
      week52PositionPct:
        typeof tooLateWeek52PositionPct === "number" && Number.isFinite(tooLateWeek52PositionPct) ? tooLateWeek52PositionPct : null,
      frothLabel: tooLateFrothLabel,
    };

    let distribution: MonteCarloOutcomeRead | null = null;
    if (url.searchParams.get("distribution") === "1") {
      distribution = mcOutcomeRow;
    }

    return NextResponse.json({
      ticker,
      prediction,
      inputs: {
        price: input.price,
        earningsCagrPct: input.earningsCagrPct,
        revenueCagrPct: input.revenueCagrPct,
        rocePct: input.rocePct,
        pe: input.pe,
        sectorMedianPe: input.sectorMedianPe,
        iiScore: input.iiScore,
        qualityScore: input.qualityScore,
        orderWins12m: input.orderWins12m,
        orderMomentumPct: input.orderMomentumPct,
        scoreTrendPct: input.scoreTrendPct,
        technicalMomentumPct: input.technicalMomentumPct,
        insiderNetPct: input.insiderNetPct,
        corporateActionTiltPct: input.corporateActionTiltPct,
        investorConsensusScore: input.investorConsensusScore,
        revisionTiltPct: input.revisionTiltPct,
        consensusForwardGrowthPct: input.consensusForwardGrowthPct,
        regimeTiltPct: input.regimeTiltPct,
        surveillanceTiltPct: input.surveillanceTiltPct,
        surveillanceStage: input.surveillanceStage,
        note: "Every input comes from local storage (imported financials, live quote snapshot, sector medians, tracked order wins, score history, stored closes, SAST insider deals, corporate-actions tracker, investor-rules engines + the analyst-estimate history, market flows/10Y G-sec and ASM/GSM surveillance sweeps) — no fetching, zero AI tokens.",
      },

      rawInput: {
        ...input,
        drawdownCohortP90Pct,
        ...(isotonic.fit ? { isotonicRecalibration: isotonic.fit } : {}),

        ...(crossSectionalCenter !== null ? { crossSectionalCenter } : {}),
        ...(measuredTiltCorrelations !== null ? { measuredTiltCorrelations } : {}),
        ...(residualMomentumMonthly ? { residualMomentumMonthly } : {}),
      },

      tripwires: detail?.thesisBreakers ?? null,

      lastDiff,

      weights: learnedWeightSet
        ? { version: learnedWeightSet.version, factorsAdjusted: countAdjustedFactors(learnedWeightSet.weights) }
        : null,

      tooLate,

      crossHorizon,

      recalibration: {
        used: prediction.isotonicRecalibration != null,
        n: isotonic.fit?.n ?? isotonic.pairsFound,
        knots: isotonic.fit?.knots ?? null,
        values: isotonic.fit?.values ?? null,
      },

      sensitivity,

      conformalBand: conformalBandEcho,

      primaryBand,

      disagreement,

      stackedEnsemble: stackedEcho,

      recencyEnsemble: recencyEcho,

      distribution,

      probability: probabilityBlock,
    });
  } catch (err) {
    console.error("[api/prediction] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Prediction failed — could not assemble the inputs. Try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{
      fund?: string;
      mode?: string;
      action?: string;
      ticker?: string;
      growthPct?: number | null;
      exitPe?: number | null;
    }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;

    if (body.action === "save-what-if") {
      const ticker = (body.ticker ?? "").trim().toUpperCase();
      const growthPct = typeof body.growthPct === "number" && Number.isFinite(body.growthPct) ? body.growthPct : null;
      const exitPe = typeof body.exitPe === "number" && Number.isFinite(body.exitPe) && body.exitPe > 0 ? body.exitPe : null;
      if (!ticker) {
        return NextResponse.json({ ok: false, error: 'Expected { action: "save-what-if", ticker, growthPct?, exitPe? }' }, { status: 400 });
      }
      if (growthPct === null && exitPe === null) {
        return NextResponse.json(
          { ok: false, error: "At least one override is needed (growthPct and/or a positive exitPe) — a what-if with no assumption is just the engine's own call." },
          { status: 400 },
        );
      }
      const detail = await getStockDetail(ticker).catch(() => null);
      const input = await buildStockInput(ticker, detail);

      const ledgerSave = await resolvePredictionLedger(ticker);
      const residualMomentumMonthlySave = await resolveResidualMomentumMonthly(ticker).catch(() => null);

      const crossSectionalCenterSave = await buildCrossSectionalCenterInput().catch(() => null);
      const prediction = predictForward({
        ...input,
        ...(ledgerSave.isotonic.fit ? { isotonicRecalibration: ledgerSave.isotonic.fit } : {}),
        ...(crossSectionalCenterSave !== null ? { crossSectionalCenter: crossSectionalCenterSave } : {}),
        ...(residualMomentumMonthlySave ? { residualMomentumMonthly: residualMomentumMonthlySave } : {}),
        driverOverrides: { fundamentalsRatePct: growthPct, exitPe },
      });
      prediction.generatedAt = new Date().toISOString();
      if (!prediction.usable || prediction.months.length < 12) {

        return NextResponse.json({
          saved: false,
          prediction,
          reason: prediction.insufficientReason ?? "the scenario could not be computed",
        });
      }
      const m12 = prediction.months[11];
      const dateKey = istDateKey(Date.now());
      const drivers = JSON.stringify({
        growthPct,
        exitPe,
        label: "manual what-if scenario",
      });
      try {
        await db.predictionSnapshot.upsert({
          where: { ticker_dateKey_method: { ticker, dateKey, method: "what-if-saved" } },
          create: {
            ticker,
            dateKey,
            priceAtPrediction: input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            method: "what-if-saved",
            driversJson: drivers,
          },
          update: {
            priceAtPrediction: input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            driversJson: drivers,
            createdAt: new Date(),
          },
        });
      } catch (persistErr) {
        console.error("[api/prediction] what-if-saved persist failed:", persistErr);
        return NextResponse.json({ saved: false, prediction, reason: "the ledger write failed — try again in a moment" });
      }
      return NextResponse.json({ saved: true, prediction });
    }

    const fundId = (body.fund ?? "").trim();
    if (!fundId || body.mode !== "long") {
      return NextResponse.json({ ok: false, error: 'Expected { fund: <id>, mode: "long" } or { action: "save-what-if", ticker, growthPct?, exitPe? }' }, { status: 400 });
    }
    const result = await computeFundLongProjection(fundId);
    if (!result) {
      return NextResponse.json({ ok: false, error: `Mutual fund not found: ${fundId}` }, { status: 404 });
    }
    const computedAt = new Date();
    await db.fundProjection.upsert({
      where: { fundId: result.fundId },
      create: {
        fundId: result.fundId,
        schemeName: result.schemeName,
        json: JSON.stringify(result.projection),
        computedAt,
      },
      update: {
        schemeName: result.schemeName,
        json: JSON.stringify(result.projection),
        computedAt,
      },
    });
    return NextResponse.json({
      ok: true,
      fund: { schemeName: result.schemeName, amfiCode: result.amfiCode, tier: result.tier },
      computedAt: computedAt.toISOString(),
      coverage: result.projection.coverage,
      basePct: result.projection.basePct,
    });
  } catch (err) {
    console.error("[api/prediction] POST failed:", err);
    return NextResponse.json({ ok: false, error: "Prediction failed — could not compute or store it. Try again in a moment." }, { status: 500 });
  }
}
