import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import {
  assessPredictionAccuracy,
  attributeSkillByRegime,
  auditTermStructureConsistency,
  buildProbabilityReliability,
  calibrationByRegime,
  checkpointDate,
  realizedFor,
  reliabilityHalfWidthPct,
  spearmanICConfidenceInterval,
  CHECKPOINT_MONTHS,
  LEAGUE_EXCLUDED_METHOD,
} from "@/lib/engine/prediction-accuracy";
import { normalCdf, computeSkillScore, grinoldFundamentalLaw, type GrinoldPanel, type SkillScoreResult } from "@/lib/engine/skill-score";
import { sprtBernoulli, SPRT_MIN_N, type SprtResult } from "@/lib/engine/sprt-monitor";
import { mincerZarnowitz } from "@/lib/engine/mincer-zarnowitz";
import { dieboldMariano, DM_MIN_SAMPLES } from "@/lib/engine/diebold-mariano";
import { spearmanRank } from "@/lib/engine/factor-correlation";
import {
  assessMarketRegime,
  regimeLabelOf,
  type IndicatorRow,
  type MarketFlowRow,
} from "@/lib/engine/market-regime";
import { istDateKey } from "@/lib/engine/order-tracking";

import { sizeMatchedBenchmarkRead, type SizeMatchedRow } from "@/lib/engine/prediction-accuracy";
import { classifyMaturedPrediction, type ErrorTaxonomyTag } from "@/lib/engine/error-taxonomy";
import {
  PREDICTION_BAND_CALIBRATION_SETTING_KEY,
  parseBandCalibrationStore,
  type BandCalibrationStore,
} from "@/lib/engine/band-calibration";
import {
  PREDICTION_CONFIDENCE_BLEND_SETTING_KEY,
  PREDICTION_WEIGHTS_SETTING_KEY,
  parseConfidenceBlendStore,
  parseWeightSet,
  type ConfidenceBlendStore,
  type LearnedWeightSet,
} from "@/lib/engine/self-learning-weights";
import {
  auditOpenPredictions,
  MARKET_ANCHOR_FALLBACK_PCT,
} from "@/lib/engine/cross-sectional-audit";

import {
  runPredictionLearn,
  loadAccuracyContext,
  loadDividendContext,
  parseEcho,
  sectorAndBucketByTicker,
  BENCHMARK_TICKER,
  DAY_MS,
  READ_CAP,
  type DividendContext,
  type MarketContext,
  type SnapRow,
} from "@/lib/market-data/prediction-learn-service";

export const dynamic = "force-dynamic";

const LEDGER_HAC_LAG = 11;

const SPRT_P0_HEALTHY = 0.55;

const SPRT_P1_DEGRADED = 0.4;

interface LeagueMzRow {
  n: number;
  alpha: number;
  beta: number;
  jointP: number;
  verdict: "UNBIASED" | "BIASED" | "INSUFFICIENT";
}

interface LeagueDmPair {
  methodA: string;
  methodB: string;
  n: number;
  meanDiff: number;
  verdict: "A_BETTER" | "B_BETTER" | "NO_SIGNIFICANT_DIFFERENCE" | "INSUFFICIENT";
  pValue: number;
  note: string;
}

interface GrinoldEnvelope {

  n: number;

  ic: number | null;

  icCI: { lo: number; hi: number; n: number; note: string } | null;

  breadth: number | null;

  distinctYears: number;

  panel: GrinoldPanel | null;
}

interface RowGrading {
  marketReturnPct: number | null;
  beatMarket: boolean | null;
  totalReturnPct: number | null;
  beatMarketTotal: boolean | null;
  dividendsAddedPct: number | null;
  taxonomy: { tag: ErrorTaxonomyTag; reason: string } | null;
}

function marketAnchorFromBench(
  benchPoints: Array<{ dateKey: string; close: number }>,
  nowMs: number,
): { anchorPct: number; source: string } {
  if (benchPoints.length >= 2) {
    const yearAgoKey = istDateKey(nowMs - 365 * DAY_MS);
    let base: { dateKey: string; close: number } | null = null;
    let end: { dateKey: string; close: number } | null = null;
    for (const p of benchPoints) {
      if (p.dateKey <= yearAgoKey) base = p;
      end = p;
    }
    if (base !== null && end !== null && base.close > 0) {
      return {
        anchorPct: (end.close / base.close - 1) * 100,
        source: "the market's own 12m NIFTYBEES return from stored history",
      };
    }
  }
  return {
    anchorPct: MARKET_ANCHOR_FALLBACK_PCT,
    source: `fallback: the India long-run nominal ≈ ${MARKET_ANCHOR_FALLBACK_PCT}%/yr line (the market's own 12m base was not computable from stored NIFTYBEES history — NAMED, never passed off as measured)`,
  };
}

function gradeRow(
  row: SnapRow,
  realized: number,
  market: MarketContext,
  dividends: DividendContext,
): RowGrading {
  const marketReturnPct = market.resolveMarketReturn(row, 12);
  const beatMarket = marketReturnPct !== null ? realized > marketReturnPct : null;

  let dividendsAddedPct: number | null = null;
  if (row.priceAtPrediction != null && row.priceAtPrediction > 0 && dividends.usable) {
    const checkpointKey = istDateKey(checkpointDate(row.createdAt, 12).getTime());
    const divs = (dividends.dividendsByTicker.get(row.ticker) ?? []).filter(
      (d) => d.exDateKey > row.dateKey && d.exDateKey <= checkpointKey,
    );
    if (divs.length > 0) {
      const sum = divs.reduce((s, d) => s + d.amount, 0);
      dividendsAddedPct = (sum / row.priceAtPrediction) * 100;
    } else {
      dividendsAddedPct = 0;
    }
  }
  const totalReturnPct = realized + (dividendsAddedPct ?? 0);
  const beatMarketTotal = marketReturnPct !== null ? totalReturnPct > marketReturnPct : null;

  const echo = parseEcho(row.driversJson);
  const decomp = echo.decomposition as { earningsPct?: number | null; multiplePct?: number | null } | undefined;
  const taxonomy = classifyMaturedPrediction({
    basePct: row.basePct,
    realizedPct: realized,
    bearPct: row.bearPct,
    bullPct: row.bullPct,
    driversJsonEcho: decomp ?? null,
  });

  return { marketReturnPct, beatMarket, totalReturnPct, beatMarketTotal, dividendsAddedPct, taxonomy };
}

async function loadConfidenceBlendStore(): Promise<ConfidenceBlendStore | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_CONFIDENCE_BLEND_SETTING_KEY } });
    if (row) return parseConfidenceBlendStore(row.value);
  } catch (err) {
    console.debug("confidence blend load:", err);
  }
  return null;
}

async function loadBandCalibrationStore(): Promise<BandCalibrationStore | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_BAND_CALIBRATION_SETTING_KEY } });
    if (row) return parseBandCalibrationStore(row.value);
  } catch (err) {
    console.debug("band calibration load:", err);
  }
  return null;
}

async function loadWeightsSurface(): Promise<{
  current: LearnedWeightSet | null;
  lastLog: { toVersion: number; summary: string; createdAt: string } | null;
}> {
  let current: LearnedWeightSet | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } });
    if (row) current = parseWeightSet(row.value);
  } catch {
    current = null;
  }
  let lastLog: { toVersion: number; summary: string; createdAt: string } | null = null;
  try {
    const log = await db.weightLearnLog.findFirst({ orderBy: { createdAt: "desc" } });
    if (log) {
      lastLog = {
        toVersion: log.toVersion,
        summary: log.summary,
        createdAt: (log.createdAt instanceof Date ? log.createdAt : new Date(log.createdAt)).toISOString(),
      };
    }
  } catch {
    lastLog = null;
  }
  return { current, lastLog };
}

export async function GET() {
  try {
    const { snapRows, tickers, accuracyRows, refusalReasons, latestCloses, market } = await loadAccuracyContext();
    const dividends = await loadDividendContext(tickers);
    const nowMs = Date.now();

    const ledger = assessPredictionAccuracy(accuracyRows, nowMs, { refusalReasons, benchmarkTicker: BENCHMARK_TICKER });

    const gradingByTickerDate = new Map<string, RowGrading>();
    const taxonomyCounts: Partial<Record<ErrorTaxonomyTag, number>> = {};
    for (const row of snapRows) {
      if (row.method === "forward-prediction-refused") continue;
      if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
      if (row.basePct == null) continue;
      const realized = accuracyRows.find((a) => a.ticker === row.ticker && a.dateKey === row.dateKey && a.method === row.method)?.realizedPct12m ?? null;
      if (realized == null) continue;
      const grading = gradeRow(row, realized, market, dividends);
      gradingByTickerDate.set(`${row.ticker}|${row.dateKey}|${row.method}`, grading);
      if (grading.taxonomy) {
        taxonomyCounts[grading.taxonomy.tag] = (taxonomyCounts[grading.taxonomy.tag] ?? 0) + 1;
      }
    }

    const realized12ByKey = new Map<string, number | null>();
    for (const a of accuracyRows) {
      realized12ByKey.set(`${a.ticker}|${a.dateKey}|${a.method}`, a.realizedPct12m ?? null);
    }
    const realized12Of = (r: SnapRow): number | null =>
      realized12ByKey.get(`${r.ticker}|${r.dateKey}|${r.method}`) ?? null;
    const league = ledger.league.map((m) => {
      const methodRows = snapRows.filter(
        (r) =>
          r.method === m.method &&
          r.method !== "forward-prediction-refused" &&
          nowMs >= checkpointDate(r.createdAt, 12).getTime() &&
          r.basePct != null,
      );

      const skill: SkillScoreResult | null = computeSkillScore(
        methodRows.map((r) => ({
          basePct: r.basePct,
          bearPct: r.bearPct,
          bullPct: r.bullPct,
          realizedPct: realized12Of(r),
          matured: true,
        })),
      );

      const mz = mincerZarnowitz(
        methodRows.map((r) => ({ forecastPct: r.basePct, realizedPct: realized12Of(r) })),
        LEDGER_HAC_LAG,
      );
      const mincerZarnowitzRow: LeagueMzRow | null =
        mz === null
          ? null
          : { n: mz.n, alpha: mz.alpha, beta: mz.beta, jointP: mz.jointP, verdict: mz.verdict };
      return { ...m, skill, skillNote: skill?.note ?? null, mincerZarnowitz: mincerZarnowitzRow };
    });

    const scored12ByMethod = new Map<string, Map<string, { base: number; realized: number; year: number }>>();
    for (const m of league) {
      const byCall = new Map<string, { base: number; realized: number; year: number }>();
      for (const r of snapRows) {
        if (r.method !== m.method || r.method === "forward-prediction-refused") continue;
        if (nowMs < checkpointDate(r.createdAt, 12).getTime()) continue;
        if (r.basePct == null) continue;
        const realized = realized12Of(r);
        if (realized == null) continue;
        const year = Number.parseInt(r.dateKey.slice(0, 4), 10);
        if (!Number.isFinite(year)) continue;
        byCall.set(`${r.ticker}|${r.dateKey}`, { base: r.basePct, realized, year });
      }
      scored12ByMethod.set(m.method, byCall);
    }
    const dmCandidates: Array<[string, string]> = [];
    for (let i = 0; i + 1 < league.length; i++) dmCandidates.push([league[i].method, league[i + 1].method]);
    for (let j = 2; j < league.length; j++) dmCandidates.push([league[0].method, league[j].method]);
    for (let i = 0; i < league.length; i++) {
      for (let j = i + 2; j < league.length; j++) dmCandidates.push([league[i].method, league[j].method]);
    }
    const dmSeen = new Set<string>();
    const leagueDm: LeagueDmPair[] = [];
    for (const [methodA, methodB] of dmCandidates) {
      if (leagueDm.length >= 10) break;
      const pairKey = methodA < methodB ? `${methodA}|${methodB}` : `${methodB}|${methodA}`;
      if (dmSeen.has(pairKey)) continue;
      dmSeen.add(pairKey);
      const byCallA = scored12ByMethod.get(methodA);
      const byCallB = scored12ByMethod.get(methodB);
      if (byCallA == null || byCallB == null) continue;
      const losses: Array<{ lossA: number; lossB: number }> = [];
      for (const [callKey, a] of byCallA) {
        const b = byCallB.get(callKey);
        if (b == null) continue;
        losses.push({ lossA: (a.realized - a.base) ** 2, lossB: (b.realized - b.base) ** 2 });
      }
      if (losses.length < DM_MIN_SAMPLES) continue;

      const dm = dieboldMariano(losses, LEDGER_HAC_LAG, 12);
      if (dm === null) continue;
      leagueDm.push({ methodA, methodB, n: dm.n, meanDiff: dm.meanDiff, verdict: dm.verdict, pValue: dm.pValue, note: dm.note });
    }

    const grinoldPooled = [...scored12ByMethod.values()].flatMap((byCall) => [...byCall.values()]);
    const grinold: GrinoldEnvelope | null =
      grinoldPooled.length === 0
        ? null
        : (() => {
            const n = grinoldPooled.length;
            const ic = spearmanRank(
              grinoldPooled.map((p) => p.base),
              grinoldPooled.map((p) => p.realized),
            );
            const icCI = ic !== null ? spearmanICConfidenceInterval(ic, n) : null;
            const distinctYears = new Set(grinoldPooled.map((p) => p.year)).size;
            const breadth = distinctYears > 0 ? n / distinctYears : null;
            const panel = grinoldFundamentalLaw(ic, breadth);
            return { n, ic, icCI, breadth, distinctYears, panel };
          })();

    const sprtSequence: Array<{ atMs: number; madeAtMs: number; ticker: string; hit: 0 | 1 }> = [];
    for (const r of accuracyRows) {
      if (r.refused === true || r.method === LEAGUE_EXCLUDED_METHOD) continue;
      if (typeof r.basePct !== "number" || !Number.isFinite(r.basePct)) continue;
      const madeAtMs = typeof r.createdAt === "string" ? new Date(r.createdAt).getTime() : r.createdAt.getTime();
      for (const months of CHECKPOINT_MONTHS) {
        const atMs = checkpointDate(r.createdAt, months).getTime();
        if (nowMs < atMs) continue;
        const realized = months === 3 ? r.realizedPct3m : months === 6 ? r.realizedPct6m : months === 12 ? r.realizedPct12m : r.realizedPct24m;
        if (typeof realized !== "number" || !Number.isFinite(realized)) continue;
        sprtSequence.push({
          atMs,
          madeAtMs,
          ticker: r.ticker,
          hit: Math.sign(realized) === Math.sign(r.basePct) ? 1 : 0,
        });
      }
    }
    sprtSequence.sort((a, b) => a.atMs - b.atMs || a.madeAtMs - b.madeAtMs || a.ticker.localeCompare(b.ticker));
    const sprtRaw = sprtBernoulli(
      sprtSequence.map((o) => o.hit),
      SPRT_P0_HEALTHY,
      SPRT_P1_DEGRADED,
    );
    const sprt: SprtResult | null = sprtRaw !== null && sprtRaw.n >= SPRT_MIN_N ? sprtRaw : null;

    const openRows = snapRows.filter(
      (r) =>
        r.method === "forward-prediction" &&
        r.basePct != null &&
        r.createdAt.getTime() >= nowMs - 365 * DAY_MS &&
        nowMs < checkpointDate(r.createdAt, 12).getTime(),
    );
    const { anchorPct, source } = marketAnchorFromBench(market.benchPoints, nowMs);
    const crossSection = auditOpenPredictions({
      rows: openRows.map((r) => ({ ticker: r.ticker, basePct: r.basePct, createdAt: r.createdAt })),
      marketAnchorPct: anchorPct,
    });
    const crossSectionWithSource = crossSection !== null ? { ...crossSection, anchorSource: source } : null;

    const recentSnapshots = accuracyRows.slice(0, 20).map((r) => {
      const key = `${r.ticker}|${r.dateKey}|${r.method}`;
      const g = gradingByTickerDate.get(key) ?? null;
      return {
        ticker: r.ticker,
        dateKey: r.dateKey,
        createdAt: (typeof r.createdAt === "string" ? new Date(r.createdAt) : r.createdAt).toISOString(),
        priceAtPrediction: r.priceAtPrediction,
        horizonMonths: r.horizonMonths,
        basePct: r.basePct,
        bearPct: r.bearPct,
        bullPct: r.bullPct,
        confidence: r.confidence,
        method: r.method,
        realizedPct3m: r.realizedPct3m ?? null,
        realizedPct6m: r.realizedPct6m ?? null,
        realizedPct12m: r.realizedPct12m ?? null,
        realizedPct24m: r.realizedPct24m ?? null,
        marketReturnPct: g?.marketReturnPct ?? null,
        beatMarket: g?.beatMarket ?? null,
        totalReturnPct: g?.totalReturnPct ?? null,
        beatMarketTotal: g?.beatMarketTotal ?? null,
        dividendsAddedPct: g?.dividendsAddedPct ?? null,
        taxonomy: g?.taxonomy ?? null,
      };
    });

    const seenPairs = new Set<string>();
    const liveCalls = accuracyRows
      .filter((r) => {
        const key = `${r.ticker}|${r.method}`;
        if (seenPairs.has(key)) return false;
        seenPairs.add(key);
        return true;
      })
      .map((r) => {
        const g = gradingByTickerDate.get(`${r.ticker}|${r.dateKey}|${r.method}`) ?? null;
        return {
          ticker: r.ticker,
          dateKey: r.dateKey,
          createdAt: (typeof r.createdAt === "string" ? new Date(r.createdAt) : r.createdAt).toISOString(),
          priceAtPrediction: r.priceAtPrediction,
          horizonMonths: r.horizonMonths,
          basePct: r.basePct,
          bearPct: r.bearPct,
          bullPct: r.bullPct,
          confidence: r.confidence,
          method: r.method,
          refused: r.method === "forward-prediction-refused",
          realizedPct12m: r.realizedPct12m ?? null,
          realizedPct36m: r.realizedPct36m ?? null,
          realizedPct60m: r.realizedPct60m ?? null,
          marketReturnPct: g?.marketReturnPct ?? null,
          beatMarket: g?.beatMarket ?? null,
          totalReturnPct: g?.totalReturnPct ?? null,
          beatMarketTotal: g?.beatMarketTotal ?? null,
          taxonomy: g?.taxonomy ?? null,
        };
      });

    const weights = await loadWeightsSurface();

    const confidenceBlendStore = await loadConfidenceBlendStore();
    const bandCalibrationStore = await loadBandCalibrationStore();

    const reliability = buildProbabilityReliability(accuracyRows, nowMs);
    const termStructure = auditTermStructureConsistency(accuracyRows, nowMs);

    const [flowRowsRaw, gsecRowsRaw] = await Promise.all([
      db.marketFlowDay.findMany({ orderBy: { dateKey: "desc" }, take: 1500 }),
      db.marketIndicatorPoint.findMany({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, take: 1500 }),
    ]);
    const flowsAll: MarketFlowRow[] = flowRowsRaw
      .slice()
      .reverse()
      .map((f) => ({ dateKey: f.dateKey, fiiNetCr: f.fiiNetCr, diiNetCr: f.diiNetCr, niftyClose: f.niftyClose }));
    const gsecAll: IndicatorRow[] = gsecRowsRaw
      .slice()
      .reverse()
      .map((g) => ({ dateKey: g.dateKey, value: g.value }));
    const regimeByMonth = new Map<string, string>();
    for (const r of accuracyRows) {
      const monthKey = r.dateKey.slice(0, 7);
      if (regimeByMonth.has(monthKey)) continue;
      const flowsToDate = flowsAll.filter((f) => f.dateKey <= r.dateKey);
      if (flowsToDate.length === 0) {
        regimeByMonth.set(monthKey, "");
        continue;
      }
      const gsecToDate = gsecAll.filter((g) => g.dateKey <= r.dateKey);
      const readout = assessMarketRegime(flowsToDate, gsecToDate, { windowDays: 30 });
      regimeByMonth.set(monthKey, regimeLabelOf(readout) ?? "");
    }
    const regimeSamples: Array<{ regime: string | null; directionHit: boolean | null; excessHit: boolean | null }> = [];
    for (const r of accuracyRows) {
      if (r.method === "forward-prediction-refused" || r.refused === true || r.basePct == null) continue;
      const regime = regimeByMonth.get(r.dateKey.slice(0, 7)) ?? "";
      for (const months of [3, 6, 12, 24] as const) {
        if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
        const realized = months === 3 ? r.realizedPct3m : months === 6 ? r.realizedPct6m : months === 12 ? r.realizedPct12m : r.realizedPct24m;
        if (realized == null || !Number.isFinite(realized)) continue;
        const bench = months === 3 ? r.benchmarkPct3m : months === 6 ? r.benchmarkPct6m : months === 12 ? r.benchmarkPct12m : r.benchmarkPct24m;
        regimeSamples.push({
          regime: regime.length > 0 ? regime : null,
          directionHit: Math.sign(realized) === Math.sign(r.basePct as number),
          excessHit: bench != null && Number.isFinite(bench) ? realized > bench : null,
        });
      }
    }
    const regimeSkill = attributeSkillByRegime(regimeSamples);

    let sizeMatchedRead: ReturnType<typeof sizeMatchedBenchmarkRead> | null = null;
    try {
      const { bucketByTicker: sizeBuckets } = await sectorAndBucketByTicker();
      const sizeRows: SizeMatchedRow[] = [];
      for (const r of accuracyRows) {
        if (r.method === "forward-prediction-refused" || r.refused === true) continue;
        if (nowMs < checkpointDate(r.createdAt, 12).getTime()) continue;
        const realized = r.realizedPct12m;
        const bench = r.benchmarkPct12m;
        if (realized == null || !Number.isFinite(realized)) continue;
        if (bench == null || !Number.isFinite(bench)) continue;
        const rawBucket = sizeBuckets.get(r.ticker) ?? null;
        const bucket: SizeMatchedRow["bucket"] =
          rawBucket === "large" || rawBucket === "mid" || rawBucket === "small" || rawBucket === "micro" ? rawBucket : null;
        sizeRows.push({ realizedPct: realized, benchmarkPct: bench, bucket });
      }
      sizeMatchedRead = sizeRows.length > 0 ? sizeMatchedBenchmarkRead(sizeRows) : null;
    } catch {
      sizeMatchedRead = null;
    }

    const regimeCalPairs: Array<{ regime: string | null; pUp: number; outcome: 0 | 1 }> = [];
    for (const r of accuracyRows) {
      if (r.method === "forward-prediction-refused" || r.refused === true || r.basePct == null) continue;
      const halfWidthPct = reliabilityHalfWidthPct(r);
      if (halfWidthPct == null || !Number.isFinite(halfWidthPct) || halfWidthPct <= 0) continue;
      const pUp = normalCdf((r.basePct as number) / halfWidthPct);
      if (!Number.isFinite(pUp)) continue;
      const regime = regimeByMonth.get(r.dateKey.slice(0, 7)) ?? "";
      for (const months of CHECKPOINT_MONTHS) {
        if (nowMs < checkpointDate(r.createdAt, months).getTime()) continue;
        const realized = realizedFor(r, months) ?? null;
        if (realized == null || !Number.isFinite(realized)) continue;
        regimeCalPairs.push({ regime: regime.length > 0 ? regime : null, pUp, outcome: realized > 0 ? 1 : 0 });
      }
    }
    const regimeCalibration = calibrationByRegime(regimeCalPairs);

    return NextResponse.json({
      ledger: { ...ledger, league },
      recentSnapshots,
      liveCalls,
      latestCloses,
      weights,
      confidenceBlendStore,
      bandCalibrationStore,

      reliability,
      termStructure,
      regimeSkill,

      regimeCalibration,
      taxonomyCounts,
      crossSection: crossSectionWithSource,

      leagueDm: leagueDm.length > 0 ? leagueDm : null,
      grinold,

      sprt,
      vsMarket: {
        benchmarkTicker: BENCHMARK_TICKER,
        benchmarkPoints: market.benchPoints.length,

        sizeMatched: sizeMatchedRead,
        note: `the market leg rides the stored ${BENCHMARK_TICKER} series with the same nearest-close discipline as the stock leg; beat-market = the realized move beat the benchmark's own move over the same window`,
        dividendNote: dividends.note,
      },
      read: {
        rowsRead: snapRows.length,
        readCap: READ_CAP,
        distinctTickers: tickers.length,
        note:
          snapRows.length >= READ_CAP
            ? `Matured-first bounded read (v1.9.3): the matured history (12m+) and the newest rows are each capped at ${READ_CAP} — the grading/learn set can never be evicted by fresh writes. The guard protects the read path; it never deletes or rewrites stored rows.`
            : "Every stored prediction snapshot was read — pure local data, nothing fetched.",
      },
    });
  } catch (err) {
    console.error("[api/prediction-accuracy] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Accuracy ledger failed — could not read the stored snapshots. Try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const action = body?.action;
    if (
      action !== "learn" &&
      action !== "learn-bias" &&
      action !== "learn-confidence" &&
      action !== "learn-bands"
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Expected { action: "learn" } or { action: "learn-bias" } or { action: "learn-confidence" } or { action: "learn-bands" } — the only actions this route accepts.',
        },
        { status: 400 },
      );
    }

    const outcome = await runPredictionLearn(action);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err) {
    console.error("[api/prediction-accuracy] POST failed:", err);
    return NextResponse.json({ ok: false, error: "The learn pass failed — could not compute the lesson. Try again in a moment." }, { status: 500 });
  }
}
