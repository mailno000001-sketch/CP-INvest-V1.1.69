import { db } from "@/lib/db";
import { getStockDetail, getSectorCtxBySector } from "@/lib/analytics-service";
import type { StockDetail, YearlyFinancials } from "@/lib/engine/types";
import { pctChange, median, clamp, sampleStdev } from "@/lib/engine/math";
import { madScale } from "@/lib/engine/robust-statistics";
import { hierarchicalGrowthPosterior } from "@/lib/engine/bayesian-updates";

import {
  CONFIDENCE_BLEND_MIN_SAMPLES,
  PREDICTION_CONFIDENCE_BLEND_SETTING_KEY,
  confidenceBucketLabel,
  parseConfidenceBlendStore,
} from "@/lib/engine/self-learning-weights";
import {
  EMPIRICAL_BAND_MIN_SAMPLES,
  PREDICTION_BAND_CALIBRATION_SETTING_KEY,
  parseBandCalibrationStore,
} from "@/lib/engine/band-calibration";

import { fieldCagr } from "@/lib/engine/metrics";
import { canonicalSector } from "@/lib/engine/industry";

import { assessAnalystRevisions, type EstimateSnapshot } from "@/lib/engine/analyst-revision";
import { blockDealTilt } from "@/lib/engine/block-deal-tilt";
import { ratingMomentum } from "@/lib/engine/rating-momentum";
import { regulatorTilt } from "@/lib/engine/regulator-tilts";

import { concallGuidance } from "@/lib/engine/concall-guidance";
import { fpiFlowTilt, FPI_WINDOW_FORTNIGHTS } from "@/lib/engine/fpi-flow-tilt";
import { googleTrendsTilt, TRENDS_WINDOW_DAYS } from "@/lib/engine/google-trends-tilt";
import { bearEvidence } from "@/lib/engine/bear-evidence";

import { conditionalVolTerm } from "@/lib/engine/regime-conditional-prediction";
import { segmentRead } from "@/lib/engine/segment-growth";
import { ohlcVolEnsemble } from "@/lib/engine/ohlc-volatility";
import { recommendationTrendNet } from "@/lib/market-data/analyst-estimates";
import { assessMarketRegime, regimeLabelOf, type MarketFlowRow, type IndicatorRow, type MacroSeriesInput, type RegimeV2ExtraLegs } from "@/lib/engine/market-regime";
import { computeMomentumScore } from "@/lib/engine/momentum-score";

const sectorGrowthMemo = new Map<string, { at: number; value: number | null }>();
const SECTOR_GROWTH_MEMO_TTL_MS = 10 * 60_000;

import { smoothConsensusTrajectory } from "@/lib/engine/kalman-consensus";
import { fitOuFromSeries } from "@/lib/engine/ou-mean-reversion";
import { garchForecastVolPct } from "@/lib/engine/garch-volatility";
import { hurstExponent } from "@/lib/engine/hurst-persistence";
import {
  estimateTwoStateTransition,
  expectedRegimeTilt,
  regimeSeriesFromCloses,
} from "@/lib/engine/markov-regime";
import { isSentimentFresh } from "@/lib/market-data/sentiment";

import { computeEarningsSurprise } from "@/lib/engine/sue-engine";
import { firstCloseOnOrAfter, type QuarterlyPeadWindow } from "@/lib/engine/pead";
import { istDateKey } from "@/lib/market-data/market-indicators";
import type { ForwardPredictionInput } from "@/lib/engine/forward-prediction";

import { vixPercentile } from "@/lib/engine/india-vix";
import { deliveryReading } from "@/lib/engine/delivery-analysis";
import { buildSeasonalityAtlas } from "@/lib/engine/seasonality";

import { getIndiaVixSeries } from "@/lib/market-data/market-indicators";
import { computeMarketBreadth, getLatestBreadth } from "@/lib/market-data/breadth-compute";
import { getUniverseDeliveryRead, loadDeliveryPctSeries } from "@/lib/market-data/bhavcopy-delivery";
import { getStoredPcrSeries } from "@/lib/market-data/options-oi";

import {
  aggregateEventImpacts,
  computeEventImpact,
  type EventForImpact,
  type EventKind,
  type PricePointLite,
} from "@/lib/engine/event-price-impact";

import { gradeInsiderTrades } from "@/lib/engine/insider-signal-quality";

import { CROSS_SECTIONAL_MIN_NAMES } from "@/lib/engine/forward-prediction";

import { checkpointDate, CHECKPOINT_MONTH_MS, resolveNearestCloseMove } from "@/lib/engine/prediction-accuracy";
import {
  bandImpliedPUpPct,
  fitProbabilityCalibration,
  type ProbabilityPair,
  type ProbabilityCalibrationFit,
} from "@/lib/engine/probability-calibration";
import { MARKET_ANCHOR_FALLBACK_PCT } from "@/lib/engine/cross-sectional-audit";

const PREDICTION_PRICE_MAX_AGE_DAYS = 14;

function populationStdev(values: number[]): number | null {
  if (values.length === 0) return null;
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  const variance = values.reduce((s, x) => s + (x - mean) * (x - mean), 0) / values.length;
  return Math.sqrt(variance);
}

const NSDL_SECTOR_SYNONYMS: Record<string, string[]> = {
  "information technology": ["information technology", "it services"],
  it: ["information technology"],
  "financial services": ["financial services", "banking and finance"],
  banks: ["financial services", "banking and finance"],
  banking: ["financial services", "banking and finance"],
  bank: ["financial services", "banking and finance"],
  nbfc: ["financial services"],
  "housing finance": ["financial services"],
  automobile: ["automobile", "auto components", "automobile and auto components"],
  auto: ["automobile", "auto components", "automobile and auto components"],
  "auto ancillary": ["auto components", "automobile and auto components"],
  healthcare: ["healthcare", "pharmaceuticals", "health care"],
  pharma: ["pharmaceuticals", "healthcare"],
  pharmaceuticals: ["pharmaceuticals", "healthcare"],
  consumer: ["consumer goods", "fast moving consumer goods", "consumer discretionary"],
  fmcg: ["fast moving consumer goods", "consumer goods"],
  metals: ["metals and mining", "metals", "mining"],
  metal: ["metals and mining", "metals"],
  mining: ["metals and mining", "mining"],
  energy: ["oil gas and consumable fuels", "energy", "oil and gas"],
  "oil and gas": ["oil gas and consumable fuels", "oil and gas"],
  power: ["power", "utilities"],
  utilities: ["power", "utilities"],
  telecom: ["telecommunication", "telecom"],
  "capital goods": ["capital goods", "industrials"],
  industrials: ["industrials", "capital goods"],
  chemicals: ["chemicals"],
  cement: ["cement and cement products", "cement"],
  construction: ["construction", "realty"],
  realty: ["realty", "real estate"],
  "real estate": ["realty", "real estate"],
  infrastructure: ["construction", "infrastructure"],
  media: ["media", "media entertainment and publication"],
  textiles: ["textiles", "textile"],
  aviation: ["services", "aviation"],
  defence: ["defence", "aerospace and defence"],
  "aerospace and defence": ["defence", "aerospace and defence"],
};

function sectorNorm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

export function matchNsdlSector(companySector: string, nsdlSectors: string[]): string | null {
  if (typeof companySector !== "string" || companySector.trim() === "" || !Array.isArray(nsdlSectors) || nsdlSectors.length === 0) {
    return null;
  }
  const sorted = [...nsdlSectors].filter((s) => typeof s === "string" && s.trim() !== "").sort();
  if (sorted.length === 0) return null;
  const cs = sectorNorm(companySector);

  const exact = sorted.find((s) => sectorNorm(s) === cs);
  if (exact !== undefined) return exact;

  const synonyms = NSDL_SECTOR_SYNONYMS[cs] ?? [];
  for (const syn of synonyms) {
    const hit = sorted.find((s) => {
      const ns = sectorNorm(s);
      return ns === syn || ns.includes(syn) || syn.includes(ns);
    });
    if (hit !== undefined) return hit;
  }

  for (const s of sorted) {
    const ns = sectorNorm(s);
    const shorter = ns.length < cs.length ? ns : cs;
    if (shorter.length >= 5 && (ns.includes(cs) || cs.includes(ns))) return s;
  }
  return null;
}

export async function buildStockInput(
  ticker: string,
  detail?: StockDetail | null
): Promise<ForwardPredictionInput> {
  const company = await db.company.findUnique({
    where: { ticker },
    include: { financials: { orderBy: { year: "asc" } } },
  });
  const live = await db.liveStock.findUnique({ where: { ticker } });
  const research = await db.researchResult.findUnique({ where: { ticker } });

  const name = company?.name ?? live?.name ?? research?.name ?? ticker;
  const price = company?.price ?? live?.price ?? null;

  const priceFromLive = company?.price == null && live?.price != null;
  let priceAsOfKey: string | null = null;
  try {
    if (priceFromLive && live?.updatedAt != null) {
      priceAsOfKey = new Date(live.updatedAt.getTime() + (5 * 60 + 30) * 60 * 1000).toISOString().slice(0, 10);
    } else if (price != null) {
      const newest = await db.stockPricePoint.findFirst({
        where: { ticker },
        orderBy: { dateKey: "desc" },
        select: { dateKey: true },
      });
      priceAsOfKey = newest?.dateKey ?? null;
    }
  } catch {
    priceAsOfKey = null;
  }
  let priceAgeDays: number | null = null;
  if (priceAsOfKey != null) {
    const ageMs = Date.now() - Date.parse(`${priceAsOfKey}T00:00:00Z`);
    if (Number.isFinite(ageMs)) priceAgeDays = Math.floor(ageMs / 86_400_000);
  }
  const priceStale = price != null && priceAgeDays != null && priceAgeDays > PREDICTION_PRICE_MAX_AGE_DAYS;
  const priceStaleNote = priceStale
    ? `current price REFUSED as stale — the ${priceFromLive ? "live quote" : "research-base price"} is as of ${priceAsOfKey} (${priceAgeDays} days old${priceFromLive ? "" : "; the proxy stamp is the tracked price history's newest day, the research row itself carries no timestamp"}) — the return-% path still computes, the ₹ price levels are withheld until a fresh quote lands (run FETCH ALL or the live sweep)`
    : null;
  const gatedPrice = priceStale ? null : price;

  let earningsCagrPct: number | null = null;
  let revenueCagrPct: number | null = null;
  let rocePct: number | null = null;
  let iiScore: number | null = null;
  let qualityScore: number | null = null;
  let latestRevenue: number | null = null;
  let investorConsensusScore: number | null = null;

  let honestyGrade: "A" | "B" | "C" | null = null;
  let disagreementVerdict: string | null = null;
  let tripwireTriggeredCount: number | null = null;
  let tripwirePledgeTriggered: boolean | null = null;

  let impliedGrowthPct: number | null = null;
  let peadLastSueZ: number | null = null;
  let peadSueHistory: number[] | null = null;
  let peadWindowsForAbsorption: QuarterlyPeadWindow[] = [];

  let consensusSueZ: number | null = null;
  try {
    const lastAnnounced = await db.quarterlyResult.findFirst({
      where: { ticker, eps: { not: null }, announcementDate: { not: null } },
      orderBy: [{ announcementDate: "desc" }, { periodEndKey: "desc" }],
      select: { eps: true, announcementDate: true },
    });
    const actualEps = lastAnnounced?.eps ?? null;
    const annDate = lastAnnounced?.announcementDate ?? null;
    if (lastAnnounced != null && actualEps != null && annDate != null) {

      const annDayKey = istDateKey(annDate);
      const preSnap = await db.analystEstimateSnapshot.findFirst({
        where: { ticker, dateKey: { lt: annDayKey } },
        orderBy: { dateKey: "desc" },
      });
      const consensusEps = preSnap?.epsCurrentQuarter ?? null;
      if (preSnap != null && consensusEps != null) {
        const reading = computeEarningsSurprise({
          actualEps,
          consensusEps,
          consensusTargetHigh: preSnap.targetHighPrice,
          consensusTargetLow: preSnap.targetLowPrice,
          consensusTargetMean: preSnap.targetMeanPrice,
          numAnalysts: preSnap.numAnalysts,
        });
        consensusSueZ = reading?.sueZ ?? null;
      }
    }
  } catch (k2Err) {
    console.debug("[prediction-inputs] K2 consensus-SUE join degraded:", k2Err);
  }

  let pb: number | null = null;
  let companyType: string | null = null;

  if (company) {
    companyType = company.companyType ?? null;

    const stockDetail: StockDetail | null =
      detail === undefined ? await getStockDetail(company.id) : detail;
    if (stockDetail) {
      earningsCagrPct = stockDetail.growth.patCagr5y ?? stockDetail.growth.patCagr3y ?? null;
      revenueCagrPct = stockDetail.growth.revenueCagr5y ?? stockDetail.growth.revenueCagr3y ?? null;
      const last = stockDetail.computed[stockDetail.computed.length - 1];
      rocePct = last?.rocePct ?? null;
      iiScore = stockDetail.intelligentInvestor.total ?? null;
      qualityScore = stockDetail.businessQuality.total ?? null;
      latestRevenue = stockDetail.growth.latestRevenue ?? null;

      investorConsensusScore =
        stockDetail.scoringHonesty?.cappedConsensusScore ?? stockDetail.investorRules?.combinedScore ?? null;

      honestyGrade = stockDetail.scoringHonesty?.confidenceGrade ?? null;
      disagreementVerdict = stockDetail.scoringHonesty?.disagreement?.verdict ?? null;

      const breakers = stockDetail.thesisBreakers?.breakers ?? [];
      if (breakers.length > 0) {
        tripwireTriggeredCount = breakers.filter((b) => b.status === "TRIGGERED").length;
        tripwirePledgeTriggered = breakers.some(
          (b) => b.ruleId === "TB-6" && b.status === "TRIGGERED",
        );
      }

      impliedGrowthPct = stockDetail.reverseDcf?.requiredGrowthPct ?? null;

      if (company?.companyType === "financial") {
        const pbMultiple = stockDetail.valuation?.multiples?.find((m) => m.name === "P/B");
        pb = pbMultiple?.value ?? null;
      }

      const peadWindows = stockDetail.pead?.quarterly?.windows ?? [];
      const peadSueVals: number[] = [];
      for (let i = peadWindows.length - 1; i >= 0 && peadSueVals.length < 3; i--) {
        const w = peadWindows[i];
        if (w && w.sueLite != null && Number.isFinite(w.sueLite)) {
          peadSueVals.push(w.sueLite);
        }
      }
      peadSueHistory = peadSueVals.length >= 2 ? peadSueVals : null;
      peadLastSueZ = peadSueVals.length > 0 ? peadSueVals[0] ?? null : null;
      peadWindowsForAbsorption = peadWindows;
    }
  }

  const pe = live?.pe ?? null;
  const sector = company?.sector ?? live?.sector ?? research?.sector ?? null;
  let sectorMedianPe: number | null = null;
  let sectorMedianPb: number | null = null;
  if (sector) {
    try {
      const sctx = await getSectorCtxBySector(sector);
      sectorMedianPe = sctx.pe ?? null;
      sectorMedianPb = sctx.pb ?? sctx.medianPb ?? null;
    } catch {
    }
  }

  let sectorMedianGrowthPct: number | null = null;
  if (sector) {
    try {
      const sectorKey = canonicalSector(sector);
      const memoHit = sectorGrowthMemo.get(sectorKey);
      if (memoHit && Date.now() - memoHit.at < SECTOR_GROWTH_MEMO_TTL_MS) {
        sectorMedianGrowthPct = memoHit.value;
      } else {
      const companyRowsLite = await db.company.findMany({
        select: { id: true, sector: true },
      });
      const sectorIds = companyRowsLite
        .filter((c) => c && typeof c.sector === "string" && canonicalSector(c.sector) === sectorKey)
        .map((c) => c.id);
      const sectorIdSet = new Set(sectorIds);
      if (sectorIds.length > 0) {
        const fyRows = await db.financialYear.findMany({
          where: { companyId: { in: sectorIds } },
          orderBy: { year: "asc" },
          select: { companyId: true, year: true, pat: true },
        });
        const byCompany = new Map<string, Array<{ year: number; pat: number | null }>>();
        for (const r of fyRows) {

          if (r == null || typeof r.companyId !== "string" || !sectorIdSet.has(r.companyId)) continue;
          const list = byCompany.get(r.companyId) ?? [];
          list.push({ year: r.year, pat: r.pat });
          byCompany.set(r.companyId, list);
        }
        const cagrs: number[] = [];
        for (const rowsOfOne of byCompany.values()) {
          const cagr = fieldCagr(rowsOfOne as YearlyFinancials[], "pat", 5);
          if (cagr !== null && Number.isFinite(cagr)) cagrs.push(cagr);
        }
        if (cagrs.length > 0) {

          sectorMedianGrowthPct = median(cagrs);
        }
      }
      sectorGrowthMemo.set(sectorKey, { at: Date.now(), value: sectorMedianGrowthPct });
      }
    } catch {
      sectorMedianGrowthPct = null;
    }
  }

  const since = new Date(Date.now() - 365 * 86_400_000);
  const wins = await db.orderWin.findMany({
    where: { ticker, occurredAt: { gte: since } },
    select: { valueCr: true, executionMonths: true },
  });
  const orderWins12m = wins.length;
  let orderMomentumPct: number | null = null;
  if (latestRevenue && latestRevenue > 0 && wins.some((w) => w.valueCr != null)) {
    const annualisedCr = wins.reduce(
      (s, w) => s + (w.valueCr ?? 0) / Math.max(1, (w.executionMonths ?? 12) / 12),
      0,
    );
    orderMomentumPct = (annualisedCr / latestRevenue) * 100;
  }

  const latestSnap = await db.scoreSnapshotRow.findFirst({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    select: { iiScore: true },
  });
  const yearAgoKey = istDateKey(new Date(Date.now() - 365 * 86_400_000));
  const oldSnap = await db.scoreSnapshotRow.findFirst({
    where: { ticker, dateKey: { lte: yearAgoKey } },
    orderBy: { dateKey: "desc" },
    select: { iiScore: true },
  });
  const scoreTrendPct = pctChange(oldSnap?.iiScore ?? null, latestSnap?.iiScore ?? null);

  let technicalMomentumPct: number | null = null;
  const tickerCloseRows = await db.stockPricePoint.findMany({
    where: { ticker },
    orderBy: { dateKey: "asc" },

    select: { dateKey: true, close: true, adjustedClose: true },
  });

  const adjOf = (p: { close: number; adjustedClose?: number | null }): number =>
    typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : p.close;
  {
    const closes = tickerCloseRows;
    const refPrice = price;
    if (refPrice !== null && refPrice > 0 && closes.length >= 55) {
      const last50 = closes.map((c) => adjOf(c)).slice(-50);
      const sma = last50.reduce((s, c) => s + c, 0) / last50.length;
      if (sma > 0) technicalMomentumPct = ((refPrice - sma) / sma) * 100;
    }
  }

  let peadAbsorption: { share30Of90Pct: number | null; n: number } | null = null;
  {
    try {
      const closesAsc = tickerCloseRows
        .map((p) => ({ dateKey: p.dateKey, close: adjOf(p) }))
        .filter((p) => Number.isFinite(p.close) && p.close > 0);
      if (closesAsc.length > 0 && peadWindowsForAbsorption.length > 0) {
        const keyPlusDays = (k: string, days: number): string =>
          new Date(Date.parse(`${k}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
        const shares: number[] = [];
        for (const w of peadWindowsForAbsorption.slice(-12)) {
          const annKey =
            typeof w.announcementDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.announcementDate)
              ? w.announcementDate
              : null;
          if (annKey == null) continue;
          const c0 = firstCloseOnOrAfter(annKey, closesAsc);
          const c30 = firstCloseOnOrAfter(keyPlusDays(annKey, 30), closesAsc);
          const c90 = firstCloseOnOrAfter(keyPlusDays(annKey, 90), closesAsc);
          if (c0 == null || c0 <= 0 || c30 == null || c90 == null) continue;
          const m30 = c30 / c0 - 1;
          const m90 = c90 / c0 - 1;
          if (Math.abs(m90) < 0.02) continue;
          if (Math.sign(m30) !== Math.sign(m90)) continue;
          shares.push((m30 / m90) * 100);
        }
        if (shares.length > 0) {
          const med = median(shares);
          if (med != null && Number.isFinite(med)) {
            peadAbsorption = { share30Of90Pct: Math.round(med * 10) / 10, n: shares.length };
          }
        }
      }
    } catch {
      peadAbsorption = null;
    }
  }

  let insiderNetPct: number | null = null;
  let insiderSignalQuality: number | null = null;
  {
    const mcap = company?.marketCapCr ?? live?.marketCapCr ?? null;
    const since6m = new Date(Date.now() - 183 * 86_400_000);
    const deals = await db.sastTrade.findMany({
      where: { ticker, occurredAt: { gte: since6m } },
      select: { type: true, valueCr: true, person: true, occurredAt: true },
    });
    if (mcap !== null && mcap > 0 && deals.some((d) => d.valueCr != null)) {
      const buyCr = deals.filter((d) => d.type === "BUY").reduce((s, d) => s + (d.valueCr ?? 0), 0);
      const sellCr = deals.filter((d) => d.type === "SELL").reduce((s, d) => s + (d.valueCr ?? 0), 0);
      insiderNetPct = ((buyCr - sellCr) / mcap) * 100;
    }
    if (deals.length > 0) {
      const graded = gradeInsiderTrades(
        deals.map((d) => ({
          person: d.person,
          type: d.type,
          valueCr: d.valueCr,
          occurredAt: d.occurredAt,
        })),
        { mcapCr: mcap !== null && mcap > 0 ? mcap : null },
      );
      insiderSignalQuality = graded?.netQualityScore ?? null;
    }
  }

  let corporateActionTiltPct: number | null = null;
  {
    const mcap = company?.marketCapCr ?? live?.marketCapCr ?? null;
    const since6m = new Date(Date.now() - 183 * 86_400_000);
    const actions = await db.corporateActionRow.findMany({
      where: { ticker, occurredAt: { gte: since6m } },
      select: { kind: true, valueCr: true },
    });
    if (mcap !== null && mcap > 0 && actions.some((a) => a.valueCr != null)) {
      const scoredCr = actions.reduce((s, a) => {
        const v = a.valueCr ?? 0;
        if (a.kind === "BUYBACK") return s + v;
        if (a.kind === "DIVIDEND") return s + 0.5 * v;
        if (a.kind === "RIGHTS") return s - 0.5 * v;
        return s;
      }, 0);
      corporateActionTiltPct = (scoredCr / mcap) * 100;
    }
  }

  let blockDealTiltPct: number | null = null;
  let ratingMomentumTiltPct: number | null = null;
  let recTrendBreadthTiltPct: number | null = null;
  let regulatorDemandTiltPct: number | null = null;
  let segmentGrowthNote: string | null = null;
  let ohlcVolPct: number | null = null;
  const evidenceAsOfKey = istDateKey(new Date());
  try {

    const cutoff120 = istDateKey(new Date(Date.now() - 120 * 86_400_000));
    const dealRows = await db.bulkBlockDeal.findMany({
      where: { ticker, dateKey: { gte: cutoff120 } },
      select: { dateKey: true, buyerName: true, sellerName: true, quantity: true, priceRupees: true, valueCr: true },
      take: 200,
    });
    if (dealRows.length > 0) {
      const dealDates = [...new Set(dealRows.map((d) => d.dateKey))];
      const closeRows = await db.stockPricePoint.findMany({
        where: { ticker, dateKey: { in: dealDates } },
        select: { dateKey: true, close: true },
      });
      const closeByDate = new Map(closeRows.map((c) => [c.dateKey, c.close]));
      const read = blockDealTilt(
        dealRows.map((d) => ({
          dateKey: d.dateKey,
          buyerName: d.buyerName ?? "",
          sellerName: d.sellerName ?? "",
          qty: Number(d.quantity ?? 0),
          price: d.priceRupees ?? 0,
          valueCr: d.valueCr ?? 0,
          dayClose: closeByDate.get(d.dateKey) ?? null,
        })),
        evidenceAsOfKey,
      );
      if (read.tilt !== null) blockDealTiltPct = clamp(read.tilt * 0.75, -1, 1);
    }
  } catch {
    blockDealTiltPct = null;
  }
  try {

    const cutoff365 = istDateKey(new Date(Date.now() - 365 * 86_400_000));
    const ratingRows = await db.ratingActionRow.findMany({
      where: { ticker, dateKey: { gte: cutoff365 } },
      select: { dateKey: true, agency: true, action: true, rating: true, outlook: true },
      take: 100,
    });
    if (ratingRows.length > 0) {
      const read = ratingMomentum(
        ratingRows.map((r) => ({
          dateKey: r.dateKey,
          agency: r.agency,
          action: r.action,
          grade: r.rating,
          outlook: r.outlook,
        })),
        evidenceAsOfKey,
      );
      if (read.tilt !== null) ratingMomentumTiltPct = clamp(read.tilt * 0.75, -1, 1);
    }
  } catch {
    ratingMomentumTiltPct = null;
  }
  try {

    const snaps = await db.analystEstimateSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },
      take: 2,
      select: { recStrongBuy: true, recBuy: true, recHold: true, recSell: true, recStrongSell: true },
    });
    if (snaps.length === 2) {
      const netLatest = recommendationTrendNet(snaps[0]);
      const netPrior = recommendationTrendNet(snaps[1]);
      if (netLatest !== null && netPrior !== null) {
        recTrendBreadthTiltPct = clamp((netLatest - netPrior) * 0.15, -1, 1);
      }
    }
  } catch {
    recTrendBreadthTiltPct = null;
  }
  try {

    const niftyRows = await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "desc" },
      take: 900,
      select: { dateKey: true, value: true },
    });
    if (niftyRows.length >= 24) {

      const byMonth = new Map<string, { dateKey: string; value: number }>();
      for (const row of niftyRows.slice().reverse()) {
        byMonth.set(row.dateKey.slice(0, 7), { dateKey: row.dateKey.slice(0, 7), value: row.value });
      }
      const target = [...byMonth.values()];

      const families: Array<{ family: string; regulator: string; metricKey: string; positiveIsBullish: boolean }> = [
        { family: "SIAM", regulator: "SIAM", metricKey: "PASSENGER_VEHICLES_DISPATCHES", positiveIsBullish: true },
        { family: "NPCI", regulator: "NPCI", metricKey: "UPI_VOLUME_CR", positiveIsBullish: true },
        { family: "TRAI", regulator: "TRAI", metricKey: "WIRELESS_VLR_SUBSCRIBERS", positiveIsBullish: true },
        { family: "IRDAI", regulator: "IRDAI", metricKey: "PREMIUM_GROWTH_PCT", positiveIsBullish: true },
        { family: "CEA", regulator: "CEA", metricKey: "POWER_PLF_PCT", positiveIsBullish: true },
        { family: "PPAC", regulator: "PPAC", metricKey: "PETROL_DELHI", positiveIsBullish: false },
        { family: "USFDA", regulator: "USFDA", metricKey: "FDA_483_OBSERVATIONS_INDIA", positiveIsBullish: false },
        { family: "GSTN", regulator: "GSTN", metricKey: "GST_EWAY_BILLS_CR", positiveIsBullish: true },
        { family: "GSTN", regulator: "GSTN", metricKey: "GST_EWAY_VALUE_CR", positiveIsBullish: true },
        { family: "NSDL", regulator: "NSDL", metricKey: "NSDL_DEMAT_ACCOUNTS_CR", positiveIsBullish: true },
        { family: "CDSL", regulator: "CDSL", metricKey: "CDSL_DEMAT_ACCOUNTS_CR", positiveIsBullish: true },
        { family: "AMFI", regulator: "AMFI", metricKey: "MONTHLY_SIP_CR", positiveIsBullish: true },
        { family: "AMFI", regulator: "AMFI", metricKey: "MONTHLY_NETFLOW_CR", positiveIsBullish: true },
        { family: "IMD", regulator: "IMD", metricKey: "MONSOON_ALLINDIA_RAIN_MM", positiveIsBullish: true },
      ];
      let bestTilt: number | null = null;
      for (const fam of families) {
        const pts = await db.regulatorDataPoint.findMany({
          where: { regulator: fam.regulator, metricKey: fam.metricKey },
          orderBy: { periodLabel: "asc" },
          take: 400,
          select: { periodLabel: true, value: true },
        });

        const monthly = new Map<string, number>();
        const weekAcc = new Map<string, number[]>();
        let skipped = 0;
        for (const p of pts) {
          if (/^(\d{4})-(\d{2})$/.test(p.periodLabel)) {
            monthly.set(p.periodLabel, p.value);
          } else {
            const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(p.periodLabel);
            if (m) monthly.set(`${m[1]}-${m[2]}`, p.value);
            else {
              const w = /^(\d{4})-W(\d{2})$/.exec(p.periodLabel);
              if (w) {

                const jan4 = new Date(Date.UTC(Number(w[1]), 0, 4));
                const week1Thu = new Date(jan4);
                week1Thu.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 3);
                const thu = new Date(week1Thu);
                thu.setUTCDate(week1Thu.getUTCDate() + 7 * (Number(w[2]) - 1));
                const key = `${thu.getUTCFullYear()}-${String(thu.getUTCMonth() + 1).padStart(2, "0")}`;
                const list = weekAcc.get(key) ?? [];
                list.push(p.value);
                weekAcc.set(key, list);
              } else skipped++;
            }
          }
        }
        for (const [key, vals] of weekAcc) {
          monthly.set(key, vals.reduce((s, v) => s + v, 0) / vals.length);
        }
        if (skipped > 0 && monthly.size === 0) continue;
        const series = [...monthly.entries()]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([dateKey, value]) => ({ dateKey, value }));
        const read = regulatorTilt({ family: fam.family, series, target, positiveIsBullish: fam.positiveIsBullish });
        if (read.grangerPass === true && read.tilt !== null) {
          const cand = clamp(read.tilt, -1.5, 1.5);
          if (bestTilt === null || Math.abs(cand) > Math.abs(bestTilt)) bestTilt = cand;
        }
      }
      if (bestTilt !== null) regulatorDemandTiltPct = bestTilt;
    }
  } catch {
    regulatorDemandTiltPct = null;
  }
  try {

    const segRows = await db.segmentResult.findMany({
      where: { ticker },
      orderBy: { periodEndKey: "desc" },
      take: 120,
      select: { segmentName: true, periodEndKey: true, revenueCr: true, patCr: true, opmPct: true },
    });
    if (segRows.length > 0) {
      const read = segmentRead(
        segRows.map((s) => ({
          segmentName: s.segmentName,
          periodKey: s.periodEndKey,
          revenueCr: s.revenueCr,
          patCr: s.patCr,
          opmPct: s.opmPct,
        })),
      );
      if (read.fastestGrowing !== null && read.fastestGrowing.revenueCagrPct !== null) {
        segmentGrowthNote = `Segment growth: fastest = ${read.fastestGrowing.name} at ${read.fastestGrowing.revenueCagrPct.toFixed(1)}% revenue CAGR, ${
          read.growthQualityNote.includes("single-segment") ? "single-segment driven" : "broad-based"
        } (${read.segmentCount} segments measured)`;
      }
    }
  } catch {
    segmentGrowthNote = null;
  }
  try {

    const ohlcRows = await db.bhavcopyArchiveRow.findMany({
      where: { symbol: ticker, series: "EQ" },
      orderBy: { dateKey: "desc" },
      take: 120,
      select: { dateKey: true, open: true, high: true, low: true, close: true },
    });
    const bhavByDate = new Set(ohlcRows.map((b) => b.dateKey));
    const bhavBars = ohlcRows
      .slice()
      .reverse()
      .flatMap((b) =>
        b.open != null && b.high != null && b.low != null && b.close != null &&
        b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0
          ? [{ dateKey: b.dateKey, o: b.open, h: b.high, l: b.low, c: b.close }]
          : [],
      );

    const storeRows = await db.stockPricePoint.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },
      take: 260,
      select: { dateKey: true, open: true, high: true, low: true, close: true },
    });
    const storeBars = storeRows
      .filter((p) => !bhavByDate.has(p.dateKey) && p.open != null && p.high != null && p.low != null)
      .map((p) => ({ dateKey: p.dateKey, o: p.open as number, h: p.high as number, l: p.low as number, c: p.close }))
      .reverse();
    const bars = [...bhavBars, ...storeBars]
      .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0))
      .slice(-120)
      .flatMap((b) => (b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0 ? [{ o: b.o, h: b.h, l: b.l, c: b.c }] : []));
    if (bars.length >= 20) {
      const vol = ohlcVolEnsemble(bars);
      if (vol.annualPct !== null && Number.isFinite(vol.annualPct) && vol.annualPct > 0) {
        ohlcVolPct = vol.annualPct;
      }
    }
  } catch {
    ohlcVolPct = null;
  }

  let guidanceTiltPct: number | null = null;
  let fpiSectorTiltPct: number | null = null;
  let retailInterestTiltPct: number | null = null;
  let bearEvidenceInput: ForwardPredictionInput["bearEvidence"] = null;
  let storedNewsNote: string | null = null;
  try {

    const concallRows = await db.concallTranscript.findMany({
      where: { ticker, verified: true },
      orderBy: { heldOnKey: "desc" },
      take: 12,
      select: { ticker: true, quarterLabel: true, heldOnKey: true, summary: true, toneNote: true, sourceName: true },
    });
    if (concallRows.length > 0) {
      const read = concallGuidance(
        concallRows.map((r) => ({
          ticker: r.ticker,
          quarterLabel: r.quarterLabel,
          heldOnKey: r.heldOnKey,
          summary: r.summary,
          toneNote: r.toneNote,
          sourceName: r.sourceName,
        })),
        evidenceAsOfKey,
      );
      if (read.tilt !== null) guidanceTiltPct = clamp(read.tilt, -1, 1);
    }
  } catch {
    guidanceTiltPct = null;
  }
  try {

    if (sector != null) {
      const fpiCutoff = istDateKey(new Date(Date.now() - (FPI_WINDOW_FORTNIGHTS * 15 + 45) * 86_400_000));
      const flowRows = await db.fpiSectorFlowDay.findMany({
        where: { dateKey: { gte: fpiCutoff } },
        orderBy: { dateKey: "desc" },
        take: 1200,
        select: { dateKey: true, sector: true, equityNetCr: true, aucEquityCr: true },
      });
      if (flowRows.length > 0) {
        const nsdlSector = matchNsdlSector(sector, [...new Set(flowRows.map((r) => r.sector))]);
        if (nsdlSector !== null) {
          const read = fpiFlowTilt(
            nsdlSector,
            flowRows
              .filter((r) => r.sector === nsdlSector)
              .map((r) => ({ dateKey: r.dateKey, equityNetCr: r.equityNetCr, aucEquityCr: r.aucEquityCr })),
            evidenceAsOfKey,
          );
          if (read.tilt !== null) fpiSectorTiltPct = clamp(read.tilt, -1, 1);
        }
      }
    }
  } catch {
    fpiSectorTiltPct = null;
  }
  try {

    const trendsCutoff = istDateKey(new Date(Date.now() - (TRENDS_WINDOW_DAYS + 5) * 86_400_000));
    const trendRows = await db.googleTrendRow.findMany({
      where: { dateKey: { gte: trendsCutoff } },
      orderBy: { dateKey: "desc" },
      take: 1600,
      select: { dateKey: true, query: true, rank: true },
    });
    if (trendRows.length > 0) {
      const byDay = new Map<string, string[]>();
      for (const r of trendRows) {
        const list = byDay.get(r.dateKey) ?? [];
        list.push(r.query);
        byDay.set(r.dateKey, list);
      }
      const read = googleTrendsTilt(
        name,
        [...byDay.entries()].map(([dateKey, queries]) => ({ dateKey, queries })),
        evidenceAsOfKey,
      );
      if (read.tilt !== null) retailInterestTiltPct = clamp(read.tilt, -1, 1);
    }
  } catch {
    retailInterestTiltPct = null;
  }
  try {

    const bearCutoff = istDateKey(new Date(Date.now() - 75 * 86_400_000));

    const legalCutoff = istDateKey(new Date(Date.now() - 395 * 86_400_000));
    const [shortRows, slbRows, subRows, legalRows] = await Promise.all([
      db.shortInterestRow.findMany({
        where: { symbol: ticker, dateKey: { gte: bearCutoff } },
        orderBy: { dateKey: "desc" },
        take: 80,
        select: { dateKey: true, shortQty: true, pctOfEquity: true, shortValueCr: true },
      }),
      db.slbBhavcopyRow.findMany({
        where: { symbol: ticker },
        orderBy: { dateKey: "desc" },
        take: 15,
        select: { dateKey: true, lendableQty: true, borrowedQty: true, lendingFeePct: true },
      }),
      db.subsidiaryFinancial.findMany({
        where: { parentTicker: ticker },
        orderBy: { createdAt: "desc" },
        take: 40,
        select: { subsidiaryName: true, patCr: true, revenueCr: true, ownershipPct: true },
      }),

      db.legalProceedingRow.findMany({
        where: { ticker, dateKey: { gte: legalCutoff } },
        orderBy: { dateKey: "desc" },
        take: 40,
        select: { dateKey: true, body: true, stage: true },
      }),
    ]);
    const latestFy = (company?.financials ?? []).filter((f) => f.pat != null || f.revenue != null).slice(-1)[0] ?? null;
    const read = bearEvidence({
      companyName: name,
      shortInterest: shortRows.map((r) => ({
        dateKey: r.dateKey,
        shortQty: Number(r.shortQty),
        pctOfEquity: r.pctOfEquity,
        shortValueCr: r.shortValueCr,
      })),
      slb: slbRows.map((r) => ({
        dateKey: r.dateKey,
        lendableQty: r.lendableQty == null ? null : Number(r.lendableQty),
        borrowedQty: r.borrowedQty == null ? null : Number(r.borrowedQty),
        lendingFeePct: r.lendingFeePct,
      })),
      consolidated: { pat: latestFy?.pat ?? null, revenue: latestFy?.revenue ?? null },
      subsidiaries: subRows.map((r) => ({
        subsidiaryName: r.subsidiaryName,
        patCr: r.patCr,
        revenueCr: r.revenueCr,
        ownershipPct: r.ownershipPct,
      })),
      legal: legalRows.map((r) => ({ dateKey: r.dateKey, forum: r.body, label: r.stage })),
      asOfKey: evidenceAsOfKey,
    });
    bearEvidenceInput = {
      shortInterestRisingPct: read.shortInterest.risingPct,
      shortPctOfEquity: read.shortInterest.pctOfEquity,
      slbUtilizationPct: read.slb.utilizationPct,
      subsidiaryStressScore: read.subsidiary.stressScore,
      legalProceedingsActiveCount: read.legal.activeCount,
      note: read.verdict,
    };
  } catch {
    bearEvidenceInput = null;
  }
  try {

    const newsCutoff = istDateKey(new Date(Date.now() - 30 * 86_400_000));
    const newsRows = await db.announcement.findMany({
      where: { ticker, category: "news", dateKey: { gte: newsCutoff } },
      orderBy: { dateKey: "desc" },
      take: 60,
      select: { source: true, title: true, dateKey: true },
    });
    if (newsRows.length > 0) {
      const bySource = new Map<string, number>();
      for (const r of newsRows) bySource.set(r.source, (bySource.get(r.source) ?? 0) + 1);
      const sourceBits = [...bySource.entries()].map(([s, n]) => `${n} ${s}`).join(", ");
      storedNewsNote = `${newsRows.length} stored news headline(s) in the last 30 days (${sourceBits}) — e.g. "${newsRows[0]!.title.slice(0, 90)}"`;
    }
  } catch {
    storedNewsNote = null;
  }

  let revisionTiltPct: number | null = null;

  let analystDispersion: { dispersionPct: number; numAnalysts: number | null } | null = null;
  let consensusForwardGrowthPct: number | null = null;
  let consensusGrowthY2Pct: number | null = null;
  {
    const snaps = await db.analystEstimateSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "asc" },
    });
    if (snaps.length > 0) {
      const estimateSnapshots: EstimateSnapshot[] = snaps.map((s) => ({
        dateKey: s.dateKey,
        targetMeanPrice: s.targetMeanPrice,
        epsCurrentYear: s.epsCurrentYear,
        epsNextYear: s.epsNextYear,
        growthNextYearPct: s.growthNextYearPct,
        recommendationKey: s.recommendationKey,
        recommendationMean: s.recommendationMean,
        numAnalysts: s.numAnalysts,
        epsUp7d: s.epsUp7d,
        epsDown7d: s.epsDown7d,
        epsUp30d: s.epsUp30d,
        epsDown30d: s.epsDown30d,
      }));
      const revisions = assessAnalystRevisions({ ticker, price, snapshots: estimateSnapshots });
      revisionTiltPct = revisions.tiltPct;

      const latest = snaps[snaps.length - 1]!;
      const tm = latest.targetMeanPrice;
      if (
        typeof tm === "number" && Number.isFinite(tm) && tm > 0 &&
        typeof latest.targetHighPrice === "number" && Number.isFinite(latest.targetHighPrice) &&
        typeof latest.targetLowPrice === "number" && Number.isFinite(latest.targetLowPrice) &&
        (latest.numAnalysts ?? 0) >= 3
      ) {
        const dispersionPct = ((latest.targetHighPrice - latest.targetLowPrice) / tm) * 100;
        if (Number.isFinite(dispersionPct) && dispersionPct >= 0) {
          analystDispersion = { dispersionPct: Math.round(dispersionPct * 100) / 100, numAnalysts: latest.numAnalysts };
        }
      }

      consensusForwardGrowthPct = revisions.growthNextYearPct;

      consensusGrowthY2Pct = snaps[snaps.length - 1].growthYear2Pct;
    }
  }

  let growthPosterior: {
    meanPct: number;
    sdPct: number | null;
    weights: { stock: number; sector: number; market: number };
  } | null = null;
  if (consensusForwardGrowthPct !== null) {
    try {

      const rows = await db.analystEstimateSnapshot.findMany({
        orderBy: { dateKey: "desc" },
        take: 600,
        select: { ticker: true, growthNextYearPct: true, numAnalysts: true },
      });
      const latestByTicker = new Map<string, { growth: number; n: number | null }>();
      for (const r of rows) {
        if (latestByTicker.has(r.ticker)) continue;
        if (r.growthNextYearPct != null && Number.isFinite(r.growthNextYearPct)) {
          latestByTicker.set(r.ticker, {
            growth: r.growthNextYearPct,
            n: r.numAnalysts != null && Number.isFinite(Number(r.numAnalysts)) ? Number(r.numAnalysts) : null,
          });
        }
      }
      const own = latestByTicker.get(ticker) ?? null;
      const ownN = own?.n ?? null;
      const companyRows = await db.company.findMany({ select: { ticker: true, sector: true } });
      const sectorByTicker = new Map(companyRows.map((c) => [c.ticker, c.sector ?? null]));
      const allGrowth = [...latestByTicker.values()].map((v) => v.growth);
      const ownSector = sector ?? sectorByTicker.get(ticker) ?? null;
      const sectorGrowth = ownSector !== null
        ? [...latestByTicker.entries()]
            .filter(([t]) => sectorByTicker.get(t) === ownSector && t !== ticker)
            .map(([, v]) => v.growth)
        : [];
      const marketMedian = allGrowth.length > 0 ? median(allGrowth) : null;
      const marketSpread = allGrowth.length >= 8 ? madScale(allGrowth) : null;
      const sectorMedian = sectorGrowth.length > 0 ? median(sectorGrowth) : null;
      const sectorSpread = sectorGrowth.length >= 5 ? madScale(sectorGrowth) : null;
      const posterior = hierarchicalGrowthPosterior({
        stockEstimatePct: consensusForwardGrowthPct,
        stockNEstimators: ownN,
        sectorMedianPct: sectorMedian,
        sectorCompanyCount: sectorGrowth.length > 0 ? sectorGrowth.length + 1 : null,
        marketMedianPct: marketMedian,
        marketCompanyCount: allGrowth.length > 0 ? allGrowth.length : null,
        sectorSpreadPct: sectorSpread,
        marketSpreadPct: marketSpread,
      });
      if (posterior !== null) {
        growthPosterior = {
          meanPct: posterior.posteriorMeanPct,
          sdPct: posterior.posteriorSdPct,
          weights: posterior.weights,
        };
      }
    } catch {
      growthPosterior = null;
    }
  }

  let regimeTiltPct: number | null = null;

  let regimeLabel: string | null = null;

  let gsecYieldPct: number | null = null;
  {
    const flowsRaw = await db.marketFlowDay.findMany({
      orderBy: { dateKey: "desc" },
      take: 45,
    });
    const gsecRaw = await db.marketIndicatorPoint.findMany({
      where: { name: "GSEC_10Y" },
      orderBy: { dateKey: "desc" },
      take: 45,
    });
    const latestGsec = gsecRaw[0];
    if (latestGsec != null && Number.isFinite(latestGsec.value)) {
      gsecYieldPct = latestGsec.value;
    }
    if (flowsRaw.length > 0) {
      const flows: MarketFlowRow[] = flowsRaw
        .map((f) => ({
          dateKey: f.dateKey,
          fiiNetCr: f.fiiNetCr,
          diiNetCr: f.diiNetCr,
          niftyClose: f.niftyClose,
        }))
        .reverse();
      const gsec: IndicatorRow[] = gsecRaw
        .map((g) => ({ dateKey: g.dateKey, value: g.value }))
        .reverse();

      const readSeries = async (name: string): Promise<IndicatorRow[]> => {
        const rows = await db.marketIndicatorPoint.findMany({
          where: { name },
          orderBy: { dateKey: "desc" },
          take: 45,
        });
        return rows.map((g) => ({ dateKey: g.dateKey, value: g.value })).reverse();
      };
      const macro: MacroSeriesInput = {
        repoRate: await readSeries("REPO_RATE"),
        cpiYoy: await readSeries("CPI_YOY"),
        brentCrude: await readSeries("BRENT_CRUDE"),
        usdInr: await readSeries("USDINR"),

        spx: await readSeries("SPX"),
        gsec2y: await readSeries("GSEC_2Y"),
      };

      let regimeV2Legs: RegimeV2ExtraLegs | null = null;
      try {
        const vixSeries = await getIndiaVixSeries();
        const vixLatest = vixSeries.length ? vixSeries[vixSeries.length - 1]! : null;
        const vixRead = vixLatest
          ? vixPercentile(vixLatest.value, vixSeries.map((v) => v.value))
          : ({ percentilePct: null, zone: null, note: "" } as ReturnType<typeof vixPercentile>);
        let breadthLeg: RegimeV2ExtraLegs["breadth"] = null;
        try {
          await computeMarketBreadth();
          const breadth = await getLatestBreadth();
          if (breadth) {
            breadthLeg = {
              compositePct: breadth.compositePct,
              zone: breadth.zone,
              universeCount: breadth.universeCount,
              asOfKey: breadth.asOfKey,
            };
          }
        } catch {
          breadthLeg = null;
        }
        let deliveryLeg: RegimeV2ExtraLegs["delivery"] = null;
        try {
          const delivery = await getUniverseDeliveryRead();
          if (delivery.asOfKey !== null) {
            deliveryLeg = {
              universeMedianPercentilePct: delivery.universeMedianPercentilePct,
              asOfKey: delivery.asOfKey,
            };
          }
        } catch {
          deliveryLeg = null;
        }
        let pcrLeg: RegimeV2ExtraLegs["optionsPcr"] = null;
        try {
          const pcrSeries = await getStoredPcrSeries("NIFTY", 1);
          const pcrLatest = pcrSeries.length ? pcrSeries[pcrSeries.length - 1]! : null;
          if (pcrLatest) pcrLeg = { latest: pcrLatest.value, asOfKey: pcrLatest.dateKey };
        } catch {
          pcrLeg = null;
        }

        let participantOiLeg: RegimeV2ExtraLegs["participantOi"] = null;
        try {
          const fiiRows = await db.participantOiRow.findMany({
            where: { clientType: "FII/FPI" },
            orderBy: { dateKey: "desc" },
            take: 8,
            select: { dateKey: true, indexFutLong: true, indexFutShort: true, stockFutLong: true, stockFutShort: true },
          });
          const usable = fiiRows.filter(
            (r) => r.indexFutLong != null && r.indexFutShort != null && r.stockFutLong != null && r.stockFutShort != null,
          );
          if (usable.length >= 2) {
            const netOf = (r: (typeof usable)[number]) =>
              (r.indexFutLong! - r.indexFutShort!) + (r.stockFutLong! - r.stockFutShort!);
            participantOiLeg = {
              fiiFuturesNetChange5dContracts: netOf(usable[0]!) - netOf(usable[usable.length - 1]!),
              asOfKey: usable[0]!.dateKey,
            };
          }
        } catch {
          participantOiLeg = null;
        }
        let futuresBasisLeg: RegimeV2ExtraLegs["futuresBasis"] = null;
        try {
          const latestFo = await db.foBhavcopyRow.findMany({
            orderBy: { dateKey: "desc" },
            take: 1,
            select: { dateKey: true },
          });
          const foKey = latestFo[0]?.dateKey ?? null;
          if (foKey) {
            const niftyFuts = await db.foBhavcopyRow.findMany({
              where: { dateKey: foKey, instrument: "FUTIDX", symbol: "NIFTY" },
              orderBy: { expiryDateKey: "asc" },
              take: 1,
              select: { settlePrice: true, closePrice: true },
            });
            const fut = niftyFuts[0]?.settlePrice ?? niftyFuts[0]?.closePrice ?? null;
            const spotRow = await db.marketIndicatorPoint.findFirst({
              where: { name: "NIFTY_50", dateKey: foKey },
              select: { value: true },
            });
            const spot = spotRow?.value ?? null;
            if (fut != null && fut > 0 && spot != null && spot > 0) {
              futuresBasisLeg = { nearMonthBasisPct: ((fut - spot) / spot) * 100, asOfKey: foKey };
            }
          }
        } catch {
          futuresBasisLeg = null;
        }
        regimeV2Legs = {
          vix: vixLatest
            ? { latestPct: vixLatest.value, percentilePct: vixRead.percentilePct, zone: vixRead.zone }
            : null,
          breadth: breadthLeg,
          delivery: deliveryLeg,
          optionsPcr: pcrLeg,
          participantOi: participantOiLeg,
          futuresBasis: futuresBasisLeg,
        };
      } catch {
        regimeV2Legs = null;
      }
      const regimeResult = assessMarketRegime(flows, gsec, undefined, macro, undefined, regimeV2Legs);
      regimeTiltPct = regimeResult.regimeTiltPct;
      regimeLabel = regimeLabelOf(regimeResult);
    }
  }

  let regimeConditionalShrinkPct: number | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: "prediction-regime-skill" } });
    if (row && regimeLabel !== null) {
      const parsed = JSON.parse(row.value) as {
        version?: number;
        regimes?: Record<string, { hitRatePct?: unknown; n?: unknown; shrinkPct?: unknown } | undefined>;
      } | null;
      const entry = parsed?.regimes?.[regimeLabel];
      const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const n = num(entry?.n);
      const shrinkPct = num(entry?.shrinkPct);
      if (n !== null && n >= 5 && shrinkPct !== null && shrinkPct > 0) {
        regimeConditionalShrinkPct = Math.min(0.25, shrinkPct);
      }
    }
  } catch {
    regimeConditionalShrinkPct = null;
  }

  let vixRegime: ForwardPredictionInput["vixRegime"] = null;
  try {
    const vixRows = await db.marketIndicatorPoint.findMany({
      where: { name: "INDIA_VIX" },
      orderBy: { dateKey: "desc" },
      take: 1300,
      select: { value: true },
    });
    if (vixRows.length > 0) {
      const history = vixRows.map((r) => r.value).filter((v) => Number.isFinite(v) && v > 0);
      const latest = history.length > 0 ? history[0] : null;
      if (latest !== null) {
        const reading = vixPercentile(latest, history);
        if (reading.zone !== null) {
          vixRegime = { zone: reading.zone, percentilePct: reading.percentilePct };
        }
      }
    }
  } catch {
    vixRegime = null;
  }

  let deliveryRegime: ForwardPredictionInput["deliveryRegime"] = null;
  try {

    const delivRows = await loadDeliveryPctSeries(ticker, 90);
    const valid = delivRows.filter((r) => r.deliveryPct != null && Number.isFinite(r.deliveryPct));
    if (valid.length > 0) {
      const priceChangePct =
        tickerCloseRows.length >= 2
          ? ((adjOf(tickerCloseRows[tickerCloseRows.length - 1]!) - adjOf(tickerCloseRows[tickerCloseRows.length - 2]!)) /
              adjOf(tickerCloseRows[tickerCloseRows.length - 2]!)) *
            100
          : null;
      const reading = deliveryReading({
        latestPct: valid[0]!.deliveryPct as number,
        history: valid.map((r) => r.deliveryPct as number),
        priceChangePct,
      });
      if (reading.verdict !== null) {
        deliveryRegime = { verdict: reading.verdict, percentilePct: reading.percentilePct };
      }
    }
  } catch {
    deliveryRegime = null;
  }

  let curveSectorTiltPct: number | null = null;
  try {
    const ownSector = (sector ?? company?.sector ?? "").toLowerCase();
    const isFinancial = /bank|financial|nbfc|housing fin/i.test(ownSector);
    if (isFinancial) {
      const gsec2yRows = await db.marketIndicatorPoint.findMany({
        where: { name: "GSEC_2Y" },
        orderBy: { dateKey: "desc" },
        take: 5,
        select: { value: true },
      });
      const y10 = gsecYieldPct;
      const y2 = gsec2yRows.find((r) => Number.isFinite(r.value))?.value ?? null;
      if (y10 != null && y2 != null) {
        const spreadPp = y10 - y2;

        if (spreadPp >= 1.0) curveSectorTiltPct = 0.5;
        else if (spreadPp <= 0.25) curveSectorTiltPct = -0.5;
      }
    }
  } catch {
    curveSectorTiltPct = null;
  }

  let seasonalityTiltPct: number | null = null;
  try {
    if (tickerCloseRows.length >= 24) {

      const monthLast = new Map<string, number>();
      for (const p of tickerCloseRows) {
        monthLast.set(p.dateKey.slice(0, 7), adjOf(p));
      }
      const months = [...monthLast.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const monthlyReturns: Array<{ yearMonth: string; returnPct: number }> = [];
      for (let i = 1; i < months.length; i++) {
        const prev = months[i - 1]![1];
        const cur = months[i]![1];
        if (prev > 0 && cur > 0) {
          monthlyReturns.push({ yearMonth: months[i]![0], returnPct: (cur / prev - 1) * 100 });
        }
      }
      const atlas = buildSeasonalityAtlas(monthlyReturns);
      const currentMonth = Number(istDateKey(new Date()).slice(5, 7));
      const row = atlas.months.find((m) => m.month === currentMonth);
      if (row != null && row.significant && row.meanPct != null) {
        seasonalityTiltPct = Math.max(-1, Math.min(1, row.meanPct / 2));
      }
    }
  } catch {
    seasonalityTiltPct = null;
  }

  let frothRegimeTiltPct: number | null = null;
  {
    try {
      const { computeFrothGaugeSection } = await import("@/lib/market-data/froth-compute");
      const section = await computeFrothGaugeSection();
      frothRegimeTiltPct = section.gauge?.regimeTiltPct ?? null;
    } catch {
      frothRegimeTiltPct = null;
    }
  }

  let momentumScore: number | null = null;
  {

    const rows = (
      await db.stockPricePoint.findMany({
        where: { ticker },
        orderBy: { dateKey: "desc" },

        select: { close: true, adjustedClose: true, volume: true },
        take: 400,
      })
    ).reverse();
    if (rows.length >= 100) {
      const benchRaw = await db.marketIndicatorPoint.findMany({
        where: { name: "NIFTY_50" },
        orderBy: { dateKey: "desc" },
        take: 400,
        select: { dateKey: true, value: true },
      });
      const benchmarkCloses = benchRaw.map((b) => b.value).reverse();
      const result = computeMomentumScore({
        closes: rows.map((r) => r.close),
        adjustedCloses: rows.map((r) => r.adjustedClose),
        volumes: rows.map((r) => (r.volume == null ? null : Number(r.volume))),
        benchmarkCloses: benchmarkCloses.length >= 253 ? benchmarkCloses : undefined,
        price,
      });
      momentumScore = result.score;
    }
  }

  let sentimentScorePct: number | null = null;
  try {
    const latest = await db.sentimentSnapshot.findFirst({
      where: { ticker },
      orderBy: { asOfDate: "desc" },
    });
    if (latest && isSentimentFresh(latest)) {
      sentimentScorePct = latest.scorePct;
    }
  } catch {
    sentimentScorePct = null;
  }

  let surveillanceTiltPct: number | null = null;
  let surveillanceStage: string | null = null;
  {
    const flags = await db.surveillanceFlag.findMany({
      where: { ticker },
      orderBy: { updatedAt: "desc" },
    });
    if (flags.length > 0) {
      surveillanceStage = flags.map((f) => `${f.framework} ${f.stage}`.trim()).join("; ").slice(0, 60) || null;

      const penaltyOf = (framework: string, stage: string): number => {
        const s = `${framework} ${stage}`;
        if (/LTASM/i.test(s)) return -2.5;

        if (/GSM/i.test(framework) && /-\s*(?:III|II|IV|VI|V)\b/i.test(stage)) return -2.5;
        if (/STASM/i.test(s)) return -1;
        return -0.5;
      };
      surveillanceTiltPct = Math.min(...flags.map((f) => penaltyOf(f.framework, f.stage)));
    }
  }

  let institutionalTrendPp: number | null = null;
  try {
    const raw = await db.shareholdingSnapshot.findMany({
      where: { ticker },
      orderBy: { capturedAt: "desc" },
      take: 5,
      select: { fiiPct: true, diiPct: true, capturedAt: true },
    });

    const snaps = raw
      .filter((s) => s.fiiPct != null && s.diiPct != null)
      .map((s) => ({ inst: (s.fiiPct as number) + (s.diiPct as number), at: s.capturedAt }))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    if (snaps.length >= 2) {
      institutionalTrendPp = snaps[snaps.length - 1].inst - snaps[0].inst;
    }
  } catch {
    institutionalTrendPp = null;
  }

  let creditRatingTiltPct: number | null = null;
  try {
    const since1y = new Date(Date.now() - 365 * 86_400_000);
    const latest = await db.creditRatingSnapshot.findFirst({
      where: { ticker, ratingDate: { gte: since1y } },
      orderBy: { ratingDate: "desc" },
      select: { action: true },
    });
    if (latest) {
      if (latest.action === "DOWNGRADE") creditRatingTiltPct = -2;
      else if (latest.action === "UPGRADE") creditRatingTiltPct = 1;

    }
  } catch {
    creditRatingTiltPct = null;
  }

  let nextResultsInDays: number | null = null;
  try {
    const nowMs = Date.now();
    const soonMs = nowMs + 21 * 86_400_000;
    const next = await db.earningsDate.findFirst({
      where: { ticker, expectedDate: { gte: new Date(nowMs), lte: new Date(soonMs) } },
      orderBy: { expectedDate: "asc" },
      select: { expectedDate: true },
    });

    const companyNext = company?.nextResultsDate ?? null;
    const fromCompany =
      companyNext && companyNext.getTime() >= nowMs && companyNext.getTime() <= soonMs
        ? companyNext.getTime()
        : null;
    const ms = next?.expectedDate ? next.expectedDate.getTime() : fromCompany;
    if (ms != null) nextResultsInDays = Math.max(0, Math.round((ms - nowMs) / 86_400_000));
  } catch {
    nextResultsInDays = null;
  }

  let earningsVolatilityPct: number | null = null;
  {
    const patRows = (company?.financials ?? [])
      .filter((f) => f.pat != null && Number.isFinite(f.pat) && (f.pat as number) > 0)
      .slice()
      .sort((a, b) => a.year - b.year);
    if (patRows.length >= 4) {
      const yoyGrowths: number[] = [];
      for (let i = 1; i < patRows.length; i++) {
        if (patRows[i].year - patRows[i - 1].year !== 1) continue;
        yoyGrowths.push((patRows[i].pat! / patRows[i - 1].pat! - 1) * 100);
      }
      earningsVolatilityPct = populationStdev(yoyGrowths);
    }
  }

  let niftyRealizedVolPct: number | null = null;
  let benchmarkSeries: PricePointLite[] = [];
  try {
    const benchRows = await db.stockPricePoint.findMany({
      where: { ticker: "NIFTYBEES" },
      orderBy: { dateKey: "asc" },

      select: { dateKey: true, close: true, adjustedClose: true },
    });
    benchmarkSeries = benchRows.map((p) => ({ dateKey: p.dateKey, close: adjOf(p) }));
    const closes = benchmarkSeries.slice(-90).map((p) => p.close);
    if (closes.length >= 30) {
      const dailyReturns: number[] = [];
      for (let i = 1; i < closes.length; i++) {
        if (closes[i - 1] > 0) dailyReturns.push(closes[i] / closes[i - 1] - 1);
      }
      const sd = populationStdev(dailyReturns);
      if (sd !== null) niftyRealizedVolPct = sd * Math.sqrt(252) * 100;
    }
  } catch {
    niftyRealizedVolPct = null;
  }

  let liquidityTier: "large" | "mid" | "small" | "micro" | "illiquid" | null = null;
  try {
    const mcap = company?.marketCapCr ?? live?.marketCapCr ?? null;
    if (mcap !== null && mcap > 0) {
      let tier: "large" | "mid" | "small" | "micro" | "illiquid" =
        mcap >= 100_000 ? "large" : mcap >= 25_000 ? "mid" : mcap >= 5_000 ? "small" : "micro";
      if (tier === "micro") {
        const rows = await db.stockPricePoint.findMany({
          where: { ticker },
          orderBy: { dateKey: "desc" },
          take: 30,
          select: { close: true, volume: true },
        });
        const withVolume = rows.filter(
          (r) => r.volume != null && r.close != null && r.close > 0,
        );
        if (withVolume.length >= 20) {
          const advCr =
            withVolume.reduce((s, r) => s + (Number(r.volume) * (r.close as number)) / 1e7, 0) /
            withVolume.length;
          if (advCr < 1) tier = "illiquid";
        }
      }
      liquidityTier = tier;
    }
  } catch {
    liquidityTier = null;
  }

  const daysToNextResults: number | null = nextResultsInDays;

  let marginHistoryPct: number[] | null = null;
  {
    const rows = (company?.financials ?? [])
      .filter((f) => f.revenue != null && Number.isFinite(f.revenue) && (f.revenue as number) > 0)
      .slice()
      .sort((a, b) => a.year - b.year);
    const opmSeries = rows
      .filter((f) => f.ebit != null && Number.isFinite(f.ebit))
      .map((f) => ((f.ebit as number) / (f.revenue as number)) * 100);
    if (opmSeries.length >= 4) {
      marginHistoryPct = opmSeries;
    } else {
      const npmSeries = rows
        .filter((f) => f.pat != null && Number.isFinite(f.pat))
        .map((f) => ((f.pat as number) / (f.revenue as number)) * 100);
      if (npmSeries.length >= 4) marginHistoryPct = npmSeries;
    }
  }

  let biasOffsetPct: number | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: "prediction-bias-offsets" } });
    if (row) {
      const parsed = JSON.parse(row.value) as {
        sectors?: Record<string, unknown>;
        sizeBuckets?: Record<string, unknown>;
      } | null;
      const numFrom = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? v : null;
      const sectorKey = sector ?? null;
      const sectorOff = sectorKey != null ? numFrom(parsed?.sectors?.[sectorKey]) : null;

      const tierOff = liquidityTier != null ? numFrom(parsed?.sizeBuckets?.[liquidityTier]) : null;
      if (sectorOff !== null || tierOff !== null) {
        const raw = (sectorOff ?? 0) + (tierOff ?? 0);
        biasOffsetPct = Math.max(-5, Math.min(5, raw));
      }
    }
  } catch {
    biasOffsetPct = null;
  }

  let confidenceBlend: ForwardPredictionInput["confidenceBlend"] = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_CONFIDENCE_BLEND_SETTING_KEY } });
    if (row) {
      const parsed = parseConfidenceBlendStore(row.value);
      if (parsed && sector != null && liquidityTier != null) {
        const match = parsed.buckets.find(
          (b) => b.sector === sector && b.sizeBucket === liquidityTier,
        );

        if (match && match.n >= CONFIDENCE_BLEND_MIN_SAMPLES) {
          confidenceBlend = {
            bucket: confidenceBucketLabel(match.sector, match.sizeBucket),
            hitRatePct: match.hitRatePct,
            n: match.n,
          };
        }
      }
    }
  } catch {
    confidenceBlend = null;
  }

  let bandEmpiricalMultiplier: number | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: PREDICTION_BAND_CALIBRATION_SETTING_KEY } });
    if (row) {
      const parsed = parseBandCalibrationStore(row.value);
      if (parsed) {
        const lastCall = await db.predictionSnapshot.findFirst({
          where: { ticker, method: "forward-prediction" },
          orderBy: { createdAt: "desc" },
          select: { confidence: true },
        });
        const tier = lastCall?.confidence;
        if (tier === "HIGH" || tier === "MEDIUM" || tier === "LOW") {
          const match = parsed.tiers.find((t) => t.tier === tier);

          if (match && match.n >= EMPIRICAL_BAND_MIN_SAMPLES && Math.abs(match.multiplier - 1) > 1e-9) {
            bandEmpiricalMultiplier = match.multiplier;
          }
        }
      }
    }
  } catch {
    bandEmpiricalMultiplier = null;
  }

  const consensusTiltSuppressed: boolean | null =
    disagreementVerdict != null ? disagreementVerdict === "HARD TO JUDGE" : null;

  const dividendYieldPct: number | null = research?.divYieldPct ?? null;

  let eventBaseRates: NonNullable<ForwardPredictionInput["eventBaseRates"]> | null = null;
  try {
    const EVENT_STUDY_LIMIT = 120;
    const [orders, trades, actions] = await Promise.all([
      db.orderWin.findMany({
        where: { ticker },
        orderBy: { occurredAt: "desc" },
        take: EVENT_STUDY_LIMIT,
        select: { id: true, title: true, occurredAt: true, url: true },
      }),
      db.sastTrade.findMany({
        where: { ticker },
        orderBy: { occurredAt: "desc" },
        take: EVENT_STUDY_LIMIT,
        select: { id: true, title: true, occurredAt: true, sourceUrl: true, type: true },
      }),
      db.corporateActionRow.findMany({
        where: { ticker },
        orderBy: { occurredAt: "desc" },
        take: EVENT_STUDY_LIMIT,
        select: { id: true, title: true, occurredAt: true, sourceUrl: true, kind: true },
      }),
    ]);
    const events: EventForImpact[] = [
      ...orders.map((o) => ({
        kind: "order" as EventKind,
        ticker,
        eventMs: o.occurredAt.getTime(),
        label: o.title.slice(0, 200),
        url: o.url,
        id: `order:${o.id}`,
      })),
      ...trades.map((t) => ({
        kind: (t.type === "SELL" ? "insider-sell" : "insider-buy") as EventKind,
        ticker,
        eventMs: t.occurredAt.getTime(),
        label: t.title.slice(0, 200),
        url: t.sourceUrl,
        id: `sast:${t.id}`,
      })),
      ...actions.map((a) => ({
        kind: "corporate-action" as EventKind,
        ticker,
        eventMs: a.occurredAt.getTime(),
        label: `${a.kind}: ${a.title}`.slice(0, 200),
        url: a.sourceUrl,
        id: `ca:${a.id}`,
      })),
    ].sort((a, b) => b.eventMs - a.eventMs);
    if (events.length > 0) {

      const series: PricePointLite[] = tickerCloseRows.map((p) => ({ dateKey: p.dateKey, close: adjOf(p) }));
      const impacts = events.map((e) => computeEventImpact(e, series, benchmarkSeries));
      const rates = aggregateEventImpacts(
        impacts.filter((i) => i.baseClose != null),
        {},
      );

      const legAt90 = (kind: EventKind) => {
        const h = rates.find((r) => r.kind === kind)?.horizons.find((x) => x.days === 90) ?? null;
        return h !== null && h.samples > 0 && h.medianExcessPct != null
          ? { medianExcess90dPct: h.medianExcessPct, n: h.samples }
          : null;
      };
      const insiderBuy = legAt90("insider-buy");
      const insiderSell = legAt90("insider-sell");
      const orderWin = legAt90("order");
      const corporateAction = legAt90("corporate-action");
      if (insiderBuy || insiderSell || orderWin || corporateAction) {
        eventBaseRates = {
          ...(insiderBuy ? { insiderBuy } : {}),
          ...(insiderSell ? { insiderSell } : {}),
          ...(orderWin ? { orderWin } : {}),
          ...(corporateAction ? { corporateAction } : {}),
        };
      }
    }
  } catch {
    eventBaseRates = null;
  }

  let kalmanConsensusGrowthPct: number | null = null;
  let ouHalfLifeYears: number | null = null;
  let garchVolPct: number | null = null;
  let garchVolMethod: string | null = null;
  let ouHalfLifeSource: string | null = null;
  let hurstExponentInput: number | null = null;
  let markovRegimeExpectedTiltPct: number | null = null;
  try {

    const kalmanRows = await db.analystEstimateSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, growthNextYearPct: true },
    });
    const kalman = smoothConsensusTrajectory(
      kalmanRows.map((s) => ({ dateMs: Date.parse(s.dateKey), value: s.growthNextYearPct })),
    );
    if (kalman !== null) kalmanConsensusGrowthPct = kalman.smoothedLatest;

    const fys = company?.financials ?? [];
    const peSeries: number[] = [];
    {
      let ci = 0;
      for (const fy of fys) {
        const eps = fy.eps;
        if (eps == null || !(eps > 0)) continue;
        const endKey = `${String(fy.year).padStart(4, "0")}-03-31`;
        while (ci < tickerCloseRows.length && tickerCloseRows[ci].dateKey <= endKey) ci++;
        const close = ci > 0 ? tickerCloseRows[ci - 1].close : null;
        if (close != null && close > 0) peSeries.push(close / eps);
      }
    }
    const ou = fitOuFromSeries(peSeries, 1);
    if (ou !== null) {
      ouHalfLifeYears = ou.halfLifeYears;
      ouHalfLifeSource = "OU AR(1) fit on FY-end P/E (stored FY-end closes ÷ FY EPS)";
    }

    const closesAll = tickerCloseRows
      .map((c) => adjOf(c))
      .filter((c): c is number => c != null && c > 0);
    const dailyReturnsPct: number[] = [];
    for (let i = 1; i < closesAll.length; i++) {
      dailyReturnsPct.push((closesAll[i] / closesAll[i - 1] - 1) * 100);
    }
    const garch = garchForecastVolPct(dailyReturnsPct);
    if (garch !== null) {
      garchVolPct = garch.nextVolPct;
      garchVolMethod = "GJR-GARCH(1,1,1) grid fit on stored daily closes";
    }
    const hurstFit = hurstExponent(closesAll.map((c) => Math.log(c)));
    if (hurstFit !== null) hurstExponentInput = hurstFit.hurst;

    if (regimeTiltPct !== null) {

      const monthly: number[] = [];
      {
        let lastMonth = "";
        for (const p of benchmarkSeries) {
          const month = p.dateKey.slice(0, 7);
          if (month !== lastMonth) {
            lastMonth = month;
            monthly.push(p.close);
          } else {
            monthly[monthly.length - 1] = p.close;
          }
        }
      }
      const regime = regimeSeriesFromCloses(monthly, 10);
      if (regime !== null && regime.length > 0) {
        const fit = estimateTwoStateTransition(regime);
        if (fit !== null) {
          const exp = expectedRegimeTilt({
            tiltCurrentPct: regimeTiltPct,
            currentState: regime[regime.length - 1] === 1 ? 1 : 0,
            p00: fit.p00,
            p11: fit.p11,
            horizonPeriods: 12,
          });
          if (exp !== null) markovRegimeExpectedTiltPct = exp.expectedTiltPct;
        }
      }
    }
  } catch {
    kalmanConsensusGrowthPct = null;
    ouHalfLifeYears = null;
    garchVolPct = null;
    garchVolMethod = null;
    ouHalfLifeSource = null;
    hurstExponentInput = null;
    markovRegimeExpectedTiltPct = null;
  }

  let condVolTermPp: number | null = null;
  let condVolNote: string | null = null;
  try {
    const closesAll = tickerCloseRows
      .map((c) => adjOf(c))
      .filter((c): c is number => c != null && c > 0);
    if (garchVolPct !== null && closesAll.length >= 60) {

      const volHistory: number[] = [];
      for (let end = 60; end <= closesAll.length; end += 10) {
        const window = closesAll.slice(end - 60, end);
        const rets: number[] = [];
        for (let i = 1; i < window.length; i++) rets.push(window[i]! / window[i - 1]! - 1);
        const sd = populationStdev(rets);
        if (sd !== null && sd > 0) volHistory.push(sd * Math.sqrt(252) * 100);
      }
      const volTerm = conditionalVolTerm({ volNowPct: garchVolPct, volHistoryPct: volHistory });
      if (volTerm.termPp !== 0) {
        condVolTermPp = volTerm.termPp;
        condVolNote = volTerm.note;
      }
    }
  } catch {
    condVolTermPp = null;
    condVolNote = null;
  }

  let marketContextNote: string | null = null;
  try {
    const bits: string[] = [];
    if (regimeTiltPct !== null) {

      bits.push(`regime ${regimeLabel ?? "unlabelled"} (tilt ${regimeTiltPct >= 0 ? "+" : ""}${regimeTiltPct.toFixed(2)}%/yr, FII/DII flows + 10Y G-sec + macro legs + the v2 legs: India-VIX zone + market breadth + universe delivery percentile + index-level NIFTY PCR)`);
    }
    if (vixRegime !== null) {
      bits.push(`India VIX ${vixRegime.zone ?? "unreadable"} (percentile ${vixRegime.percentilePct != null ? vixRegime.percentilePct.toFixed(0) : "?"} of own history)`);
    }
    try {
      const { getLatestBreadth } = await import("@/lib/market-data/breadth-compute");
      const breadth = await getLatestBreadth();
      if (breadth != null) {
        bits.push(`breadth ${breadth.zone} (composite ${breadth.compositePct != null ? breadth.compositePct.toFixed(0) : "?"}%, ${breadth.universeCount} names, ${breadth.asOfKey})`);
      }
    } catch {
    }
    if (deliveryRegime !== null) {
      bits.push(`delivery ${deliveryRegime.verdict ?? "unreadable"} (percentile ${deliveryRegime.percentilePct != null ? deliveryRegime.percentilePct.toFixed(0) : "?"})`);
    }
    if (seasonalityTiltPct !== null) {
      bits.push(`seasonality tilt ${seasonalityTiltPct >= 0 ? "+" : ""}${seasonalityTiltPct.toFixed(2)}%/yr (FDR-gated month pattern)`);
    }
    if (curveSectorTiltPct !== null) {
      bits.push(`2s10s curve tilt ${curveSectorTiltPct >= 0 ? "+" : ""}${curveSectorTiltPct.toFixed(2)}%/yr (bank-NIM cycle)`);
    }
    if (frothRegimeTiltPct !== null && frothRegimeTiltPct !== 0) {
      bits.push(`froth gauge ${frothRegimeTiltPct.toFixed(2)}%/yr cooling`);
    }
    if (bits.length > 0) {
      marketContextNote = `Market context (regime v2 legs): ${bits.join(" · ")}`;
    }
  } catch {
    marketContextNote = null;
  }

  return {
    ticker,
    name,

    price: gatedPrice,
    priceAsOfKey,
    priceAgeDays,
    priceStaleNote,
    earningsCagrPct,
    revenueCagrPct,
    rocePct,
    pe,
    sectorMedianPe,
    pb,
    sectorMedianPb,
    companyType,
    iiScore,
    qualityScore,
    orderMomentumPct,
    orderWins12m,
    scoreTrendPct,
    technicalMomentumPct,
    insiderNetPct,
    corporateActionTiltPct,

    blockDealTiltPct,
    ratingMomentumTiltPct,
    recTrendBreadthTiltPct,
    regulatorDemandTiltPct,
    segmentGrowthNote,
    ohlcVolPct,

    guidanceTiltPct,
    fpiSectorTiltPct,
    retailInterestTiltPct,
    bearEvidence: bearEvidenceInput,
    storedNewsNote,
    marketContextNote,

    condVolTermPp,
    condVolNote,
    investorConsensusScore,
    revisionTiltPct,

    analystDispersion,
    regimeTiltPct,

    regimeConditionalShrinkPct,

    vixRegime,
    deliveryRegime,
    seasonalityTiltPct,
    curveSectorTiltPct,
    frothRegimeTiltPct,
    surveillanceTiltPct,
    surveillanceStage,
    consensusForwardGrowthPct,
    consensusGrowthY2Pct,

    growthPosterior,
    momentumScore,
    sentimentScorePct,
    institutionalTrendPp,
    creditRatingTiltPct,
    nextResultsInDays,

    tripwireTriggeredCount,
    tripwirePledgeTriggered,
    honestyGrade,
    disagreementVerdict,
    earningsVolatilityPct,
    niftyRealizedVolPct,
    liquidityTier,
    daysToNextResults,

    eventBaseRates,
    impliedGrowthPct,
    peadLastSueZ,
    peadSueHistory,
    peadAbsorption,

    consensusSueZ,

    marginHistoryPct,
    biasOffsetPct,
    consensusTiltSuppressed,
    dividendYieldPct,

    insiderSignalQuality,

    sectorMedianGrowthPct,

    gsecYieldPct,

    confidenceBlend,

    bandEmpiricalMultiplier,

    kalmanConsensusGrowthPct,
    ouHalfLifeYears,
    ouHalfLifeSource,
    garchVolPct,
    garchVolMethod,
    hurstExponent: hurstExponentInput,
    markovRegimeExpectedTiltPct,
  };
}

const CROSS_SECTION_READ_CAP = 1000;

const CROSS_SECTION_YEAR_MS = 365 * 86_400_000;

export async function buildCrossSectionalCenterInput(
  nowMs: number = Date.now(),
): Promise<ForwardPredictionInput["crossSectionalCenter"]> {
  try {
    const rows = (await db.predictionSnapshot.findMany({
      where: { method: "forward-prediction", basePct: { not: null }, horizonMonths: 12 },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: CROSS_SECTION_READ_CAP,
      select: { ticker: true, basePct: true, createdAt: true },
    })) as Array<{ ticker: string; basePct: number | null; createdAt: Date | string }>;

    const latestByTicker = new Map<string, number>();
    for (const r of rows) {
      if (latestByTicker.has(r.ticker)) continue;
      const createdAt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      const createdAtMs = createdAt.getTime();
      if (!Number.isFinite(createdAtMs)) continue;

      if (createdAtMs < nowMs - CROSS_SECTION_YEAR_MS) continue;
      if (nowMs >= checkpointDate(createdAt, 12).getTime()) continue;
      const base = r.basePct;
      if (typeof base !== "number" || !Number.isFinite(base)) continue;
      latestByTicker.set(r.ticker, base);
    }
    if (latestByTicker.size < CROSS_SECTIONAL_MIN_NAMES) return null;
    const medianPct = median([...latestByTicker.values()]);
    if (typeof medianPct !== "number" || !Number.isFinite(medianPct)) return null;
    return {
      marketMedianPct: medianPct,
      marketAnchorPct: MARKET_ANCHOR_FALLBACK_PCT,
      n: latestByTicker.size,
    };
  } catch {
    return null;
  }
}

const BAND_LEDGER_READ_CAP = 2000;

const BAND_LEDGER_REGIME_FLOW_ROWS = 1500;

export async function buildBandLedgerContext(): Promise<ForwardPredictionInput["bandLedgerContext"]> {
  try {
    const nowMs = Date.now();
    const maturedCutoff = new Date(nowMs - 366 * 86_400_000);
    const rows = (await db.predictionSnapshot.findMany({
      where: {
        method: "forward-prediction",
        horizonMonths: 12,
        basePct: { not: null },
        createdAt: { lte: maturedCutoff },
      },
      orderBy: { createdAt: "desc" },
      take: BAND_LEDGER_READ_CAP,
      select: { ticker: true, dateKey: true, createdAt: true, priceAtPrediction: true, basePct: true },
    })) as Array<{
      ticker: string;
      dateKey: string;
      createdAt: Date | string;
      priceAtPrediction: number | null;
      basePct: number | null;
    }>;
    if (rows.length === 0) return null;

    const tickers = [...new Set(rows.map((r) => r.ticker))];
    const pointsByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
    for (const t of tickers) {
      try {
        const pts = await db.stockPricePoint.findMany({
          where: { ticker: t },
          orderBy: { dateKey: "asc" },
          select: { dateKey: true, close: true, adjustedClose: true },
        });
        pointsByTicker.set(
          t,
          pts
            .map((p) => ({ dateKey: p.dateKey, close: p.adjustedClose ?? p.close }))
            .filter((p) => Number.isFinite(p.close) && p.close > 0),
        );
      } catch {
        pointsByTicker.set(t, []);
      }
    }

    const [flowsRaw, gsecRaw] = await Promise.all([
      db.marketFlowDay.findMany({ orderBy: { dateKey: "desc" }, take: BAND_LEDGER_REGIME_FLOW_ROWS }),
      db.marketIndicatorPoint.findMany({
        where: { name: "GSEC_10Y" },
        orderBy: { dateKey: "desc" },
        take: BAND_LEDGER_REGIME_FLOW_ROWS,
      }),
    ]);
    const flowsAll: MarketFlowRow[] = flowsRaw
      .slice()
      .reverse()
      .map((f) => ({ dateKey: f.dateKey, fiiNetCr: f.fiiNetCr, diiNetCr: f.diiNetCr, niftyClose: f.niftyClose }));
    const gsecAll: IndicatorRow[] = gsecRaw
      .slice()
      .reverse()
      .map((g) => ({ dateKey: g.dateKey, value: g.value }));
    const regimeByMonth = new Map<string, string>();
    const regimeFor = (dateKey: string): string => {
      const mk = dateKey.slice(0, 7);
      const cached = regimeByMonth.get(mk);
      if (cached !== undefined) return cached;
      const flowsToDate = flowsAll.filter((f) => f.dateKey <= dateKey);
      const label =
        flowsToDate.length > 0
          ? regimeLabelOf(
              assessMarketRegime(
                flowsToDate,
                gsecAll.filter((g) => g.dateKey <= dateKey),
                { windowDays: 30 },
              ),
            ) ?? ""
          : "";
      regimeByMonth.set(mk, label);
      return label;
    };

    const errors: number[] = [];
    const errorsByRegime = new Map<string, number[]>();
    for (const r of rows) {
      const created = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      const realized = resolveNearestCloseMove({
        points: pointsByTicker.get(r.ticker) ?? [],
        priceAtPrediction: r.priceAtPrediction,
        dateKey: r.dateKey,
        createdAt: Number.isFinite(created.getTime()) ? created : new Date(),
        months: 12,
      });
      const base = r.basePct;
      if (realized == null || base == null || !Number.isFinite(base)) continue;
      const err = base - realized;
      errors.push(err);
      const label = regimeFor(r.dateKey);
      if (label.length > 0) {
        const list = errorsByRegime.get(label) ?? [];
        list.push(err);
        errorsByRegime.set(label, list);
      }
    }
    if (errors.length === 0) return null;
    const rmse = (errs: number[]): number =>
      Math.round(Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length) * 10) / 10;
    const currentRegime =
      flowsAll.length > 0
        ? regimeLabelOf(assessMarketRegime(flowsAll, gsecAll, { windowDays: 30 })) ?? null
        : null;
    const regimeBlocks = [...errorsByRegime.entries()]
      .map(([regime, errs]) => ({ regime, n: errs.length, rmsePct: rmse(errs) }))
      .sort((a, b) => b.n - a.n);
    return {
      gradedRows: errors.length,
      pooledRmsePct: rmse(errors),
      currentRegime,
      regimeBlocks,
    };
  } catch {
    return null;
  }
}

export const MEASURED_TILT_ECHO_DRIVERS: ReadonlyArray<{ echoKey: string; factorRow: string }> = [
  { echoKey: "iiScore", factorRow: "Quality — Defensive Strength score" },
  { echoKey: "qualityScore", factorRow: "Quality — business quality score" },
  { echoKey: "orderMomentumPct", factorRow: "Orders — tracked order wins" },
  { echoKey: "scoreTrendPct", factorRow: "Score trend — improving vs deteriorating" },
  { echoKey: "technicalMomentumPct", factorRow: "Technicals — price vs 50-day SMA" },
  { echoKey: "momentumScore", factorRow: "Momentum — 12-1 + relative strength + 52w-high + volume" },
  { echoKey: "insiderNetPct", factorRow: "Insiders — promoter net buying" },
  { echoKey: "corporateActionTiltPct", factorRow: "Corporate actions — recent buybacks/dividends vs size" },
  { echoKey: "investorConsensusScore", factorRow: "Investor-rules consensus" },
  { echoKey: "revisionTiltPct", factorRow: "Analyst revisions — estimate momentum" },
  { echoKey: "regimeTiltPct", factorRow: "Market regime — FII/DII flows + 10Y G-sec" },
  { echoKey: "frothRegimeTiltPct", factorRow: "Market froth gauge" },
  { echoKey: "surveillanceTiltPct", factorRow: "Exchange surveillance — ASM/GSM stage" },
  { echoKey: "sentimentScorePct", factorRow: "News — announcements & intelligence" },
  { echoKey: "institutionalTrendPp", factorRow: "Ownership — institutional (FII+DII) trend" },
  { echoKey: "creditRatingTiltPct", factorRow: "Credit rating — agency action" },
];

export async function buildMeasuredTiltCorrelations(
  nowMs: number = Date.now(),
): Promise<Array<{ pair: [string, string]; rho: number }> | null> {
  try {
    const { ledoitWolfShrinkage, LW_MIN_T, LW_MIN_N } = await import("@/lib/engine/correlation-cleansing");
    const rows = (await db.predictionSnapshot.findMany({
      where: { method: "forward-prediction", basePct: { not: null }, horizonMonths: 12 },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: CROSS_SECTION_READ_CAP,
      select: { ticker: true, driversJson: true, createdAt: true },
    })) as Array<{ ticker: string; driversJson: string; createdAt: Date | string }>;

    const latestByTicker = new Map<string, Record<string, unknown>>();
    for (const r of rows) {
      if (latestByTicker.has(r.ticker)) continue;
      const createdAt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      const createdAtMs = createdAt.getTime();
      if (!Number.isFinite(createdAtMs)) continue;
      if (createdAtMs < nowMs - CROSS_SECTION_YEAR_MS) continue;
      if (nowMs >= checkpointDate(createdAt, 12).getTime()) continue;
      try {
        const parsed = JSON.parse(r.driversJson || "{}") as Record<string, unknown>;
        if (parsed != null && typeof parsed === "object") latestByTicker.set(r.ticker, parsed);
      } catch {
      }
    }
    if (latestByTicker.size < LW_MIN_T) return null;

    const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
    const completePanel = (
      cols: ReadonlyArray<{ echoKey: string; factorRow: string }>,
    ): number[][] => {
      const out: number[][] = [];
      for (const drivers of latestByTicker.values()) {
        const row: number[] = [];
        let ok = true;
        for (const c of cols) {
          const v = drivers[c.echoKey];
          if (!isNum(v)) {
            ok = false;
            break;
          }
          row.push(v);
        }
        if (ok) out.push(row);
      }
      return out;
    };
    let cols = [...MEASURED_TILT_ECHO_DRIVERS];
    let panel = completePanel(cols);
    for (;;) {
      if (panel.length >= LW_MIN_T && cols.length >= LW_MIN_N) {

        let constantIdx = -1;
        for (let j = 0; j < cols.length && constantIdx === -1; j++) {
          const column = panel.map((r) => r[j]!);
          const sd = sampleStdev(column);
          if (sd === null || sd <= 0) constantIdx = j;
        }
        if (constantIdx === -1) break;
        cols = cols.filter((_, i) => i !== constantIdx);
        panel = completePanel(cols);
        continue;
      }
      if (cols.length <= LW_MIN_N) break;

      let worst = -1;
      let worstMissing = -1;
      cols.forEach((c, idx) => {
        let missing = 0;
        for (const drivers of latestByTicker.values()) if (!isNum(drivers[c.echoKey])) missing++;
        if (missing > worstMissing) {
          worstMissing = missing;
          worst = idx;
        }
      });
      if (worst === -1 || worstMissing <= 0) break;
      cols = cols.filter((_, i) => i !== worst);
      panel = completePanel(cols);
    }
    if (panel.length < LW_MIN_T || cols.length < LW_MIN_N) return null;

    const lw = ledoitWolfShrinkage(panel);
    if (lw === null) return null;
    const out: Array<{ pair: [string, string]; rho: number }> = [];
    for (let i = 0; i < cols.length; i++) {
      for (let j = i + 1; j < cols.length; j++) {
        const rho = lw.shrunk[i]?.[j];
        if (typeof rho === "number" && Number.isFinite(rho) && rho >= -1 && rho <= 1) {
          out.push({ pair: [cols[i]!.factorRow, cols[j]!.factorRow], rho });
        }
      }
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

const PROB_POOL_ROW_CAP = 1200;

const PROB_POOL_MAX_TICKERS = 120;

export interface PooledProbabilityRead {

  market: ProbabilityCalibrationFit | null;

  sector: ProbabilityCalibrationFit | null;

  own: ProbabilityCalibrationFit | null;

  sectorLabel: string | null;

  pairsFound: { market: number; sector: number; own: number };
}

export async function buildPooledProbabilityCalibration(
  ticker: string,
  nowMs: number = Date.now(),
): Promise<PooledProbabilityRead | null> {
  try {
    const key = ticker.trim().toUpperCase();
    if (!key) return null;

    const ownCompany = await db.company.findUnique({
      where: { ticker: key },
      select: { sector: true },
    });
    const ownSector =
      typeof ownCompany?.sector === "string" && ownCompany.sector.trim() !== "" ? ownCompany.sector : null;
    const ownSectorKey = ownSector !== null ? canonicalSector(ownSector) : null;

    const cutoff = new Date(nowMs - 12 * CHECKPOINT_MONTH_MS);
    const rows = (await db.predictionSnapshot.findMany({
      where: {
        method: "forward-prediction",
        horizonMonths: 12,
        basePct: { not: null },
        createdAt: { lte: cutoff },
      },
      orderBy: { createdAt: "desc" },
      take: PROB_POOL_ROW_CAP,
      select: {
        ticker: true,
        dateKey: true,
        createdAt: true,
        basePct: true,
        bearPct: true,
        bullPct: true,
        confidence: true,
        priceAtPrediction: true,
      },
    })) as Array<{
      ticker: string;
      dateKey: string;
      createdAt: Date | string;
      basePct: number | null;
      bearPct: number | null;
      bullPct: number | null;
      confidence: string | null;
      priceAtPrediction: number | null;
    }>;
    if (rows.length === 0) return null;

    const rowsByTicker = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = rowsByTicker.get(r.ticker);
      if (list) list.push(r);
      else rowsByTicker.set(r.ticker, [r]);
    }
    const orderedTickers = [...rowsByTicker.keys()].sort((a, b) => {
      if (a === key) return -1;
      if (b === key) return 1;
      const la = rowsByTicker.get(a)!.length;
      const lb = rowsByTicker.get(b)!.length;
      if (la !== lb) return lb - la;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    const tickers = orderedTickers.slice(0, PROB_POOL_MAX_TICKERS);

    const sectorByTicker = new Map<string, string>();
    if (tickers.length > 0) {
      const profileRows = (await db.company.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, sector: true },
      })) as Array<{ ticker: string; sector: string | null }>;
      for (const p of profileRows) {
        if (typeof p.sector === "string" && p.sector.trim() !== "") {
          sectorByTicker.set(p.ticker, canonicalSector(p.sector));
        }
      }
    }

    const ownPairs: ProbabilityPair[] = [];
    const sectorPairs: ProbabilityPair[] = [];
    const marketPairs: ProbabilityPair[] = [];
    for (const t of tickers) {
      const tRows = rowsByTicker.get(t) ?? [];
      const earliestKey = tRows.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
      const points = (await db.stockPricePoint.findMany({
        where: { ticker: t, dateKey: { gte: earliestKey } },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      })) as Array<{ dateKey: string; close: number }>;
      for (const r of tRows) {
        const base = r.basePct;
        if (typeof base !== "number" || !Number.isFinite(base)) continue;

        const pUpPct = bandImpliedPUpPct({
          basePct: base,
          bullPct: r.bullPct,
          bearPct: r.bearPct,
          confidence: r.confidence,
        });
        if (pUpPct === null) continue;
        const createdAt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
        if (!Number.isFinite(createdAt.getTime())) continue;
        const realized = resolveNearestCloseMove({
          points,
          priceAtPrediction: r.priceAtPrediction,
          dateKey: r.dateKey,
          createdAt,
          months: 12,
        });
        if (realized === null) continue;
        const pair: ProbabilityPair = { pUp: pUpPct / 100, outcome: realized > 0 ? 1 : 0 };
        marketPairs.push(pair);
        if (t === key) ownPairs.push(pair);
        if (ownSectorKey !== null && sectorByTicker.get(t) === ownSectorKey) sectorPairs.push(pair);
      }
    }

    return {
      market: fitProbabilityCalibration(marketPairs),
      sector: fitProbabilityCalibration(sectorPairs),
      own: fitProbabilityCalibration(ownPairs),
      sectorLabel: ownSector,
      pairsFound: { market: marketPairs.length, sector: sectorPairs.length, own: ownPairs.length },
    };
  } catch {
    return null;
  }
}

export const REGIME_PROMOTE_MIN_PROB = 0.6;

export const REGIME_PROMOTE_MIN_CLOSES = 400;

const REGIME_PROMOTE_BULL_RET_PCT = 15;
const REGIME_PROMOTE_BEAR_RET_PCT = -15;

const REGIME_PROMOTE_ROW_CAP = 1200;
const REGIME_PROMOTE_MAX_TICKERS = 120;

export interface RegimeFamilyIc {
  family: "momentum" | "valuation" | "quality" | "technical";
  regime: "BULL" | "SIDEWAYS" | "BEAR";
  ic: number | null;
  n: number;
}

export interface RegimeConditionalPromotion {
  regimeState: "BULL" | "SIDEWAYS" | "BEAR";
  regimeMultipliers: { momentum: number; valuation: number; technical: number; quality: number };
  regimeMultiplierNs: { momentum: number; valuation: number; technical: number; quality: number };

  currentStateProb: number;
  note: string;

  familyIcs?: RegimeFamilyIc[];
}

function regimeOfWindow(
  startKey: string,
  endKey: string,
  benchByDate: Map<string, number>,
  benchKeys: string[],
): "BULL" | "SIDEWAYS" | "BEAR" | null {
  const nearest = (dk: string): number | null => {
    const exact = benchByDate.get(dk);
    if (exact != null) return exact;
    let best: { gap: number; close: number } | null = null;
    for (const k of benchKeys) {
      const gap = Math.abs(Date.parse(k) - Date.parse(dk));
      if (best == null || gap < best.gap) best = { gap, close: benchByDate.get(k)! };
      if (best.gap === 0) break;
    }
    return best != null && best.gap <= 45 * 86_400_000 ? best.close : null;
  };
  const a = nearest(startKey);
  const b = nearest(endKey);
  if (a == null || b == null || a <= 0) return null;
  const ret = (b / a - 1) * 100;
  if (ret > REGIME_PROMOTE_BULL_RET_PCT) return "BULL";
  if (ret < REGIME_PROMOTE_BEAR_RET_PCT) return "BEAR";
  return "SIDEWAYS";
}

export async function buildRegimeConditionalInput(
  nowMs: number = Date.now(),
): Promise<RegimeConditionalPromotion | null> {
  try {
    const { regime3States } = await import("@/lib/engine/regime-3state");
    const { regimeConditionalWeights, regimeMultiplierOf, REGIME_COND_MIN_ROWS } = await import(
      "@/lib/engine/regime-conditional-prediction"
    );
    const { spearman } = await import("@/lib/engine/pillar-evidence");

    const niftyRows = (
      await db.marketIndicatorPoint.findMany({
        where: { name: "NIFTY_50" },
        orderBy: { dateKey: "desc" },
        select: { dateKey: true, value: true },
        take: 1600,
      })
    ).reverse();
    const closes = niftyRows.filter(
      (r) => typeof r.value === "number" && Number.isFinite(r.value) && r.value > 0,
    );
    if (closes.length < REGIME_PROMOTE_MIN_CLOSES) return null;
    const dailyReturns: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      dailyReturns.push(closes[i]!.value / closes[i - 1]!.value - 1);
    }
    const fit = regime3States(dailyReturns);
    if (fit.currentState === null || fit.currentStateProbs === null) return null;

    const PROB_OF_LABEL: Record<string, number> = {
      bull: fit.currentStateProbs[0]!,
      sideways: fit.currentStateProbs[1]!,
      bear: fit.currentStateProbs[2]!,
    };
    const currentProb = PROB_OF_LABEL[fit.currentState];
    if (!(currentProb >= REGIME_PROMOTE_MIN_PROB)) {
      return null;
    }

    const cutoff = new Date(nowMs - 12 * CHECKPOINT_MONTH_MS);
    const rows = (await db.predictionSnapshot.findMany({
      where: { method: "forward-prediction", horizonMonths: 12, basePct: { not: null }, createdAt: { lte: cutoff } },
      orderBy: { createdAt: "desc" },
      take: REGIME_PROMOTE_ROW_CAP,
      select: { ticker: true, dateKey: true, createdAt: true, basePct: true, priceAtPrediction: true, driversJson: true },
    })) as Array<{ ticker: string; dateKey: string; createdAt: Date | string; basePct: number | null; priceAtPrediction: number | null; driversJson: string | null }>;
    if (rows.length === 0) return null;

    const benchByDate = new Map<string, number>(closes.map((r) => [r.dateKey, r.value]));
    const benchKeys = [...benchByDate.keys()];
    const rowsByTicker = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = rowsByTicker.get(r.ticker);
      if (list) list.push(r);
      else rowsByTicker.set(r.ticker, [r]);
    }
    const tickers = [...rowsByTicker.keys()]
      .sort((a, b) => (rowsByTicker.get(b)!.length - rowsByTicker.get(a)!.length) || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, REGIME_PROMOTE_MAX_TICKERS);

    const FAM_KEYS = ["momentum", "valuation", "quality", "technical"] as const;
    type FamKey = (typeof FAM_KEYS)[number];
    const byRegime: Record<"BULL" | "SIDEWAYS" | "BEAR", Record<FamKey, Array<{ x: number; y: number }>>> = {
      BULL: { momentum: [], valuation: [], quality: [], technical: [] },
      SIDEWAYS: { momentum: [], valuation: [], quality: [], technical: [] },
      BEAR: { momentum: [], valuation: [], quality: [], technical: [] },
    };
    for (const t of tickers) {
      const tRows = rowsByTicker.get(t) ?? [];
      const earliestKey = tRows.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
      const points = (await db.stockPricePoint.findMany({
        where: { ticker: t, dateKey: { gte: earliestKey } },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true, adjustedClose: true },
      })) as Array<{ dateKey: string; close: number; adjustedClose: number | null }>;
      for (const r of tRows) {
        if (typeof r.basePct !== "number" || !Number.isFinite(r.basePct)) continue;
        let drivers: Record<string, unknown> = {};
        try {
          drivers = JSON.parse(r.driversJson || "{}") as Record<string, unknown>;
        } catch {
          drivers = {};
        }
        const createdAt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
        if (!Number.isFinite(createdAt.getTime())) continue;
        const realized = resolveNearestCloseMove({
          points: points.map((p) => ({ dateKey: p.dateKey, close: p.adjustedClose ?? p.close })),

          priceAtPrediction: typeof r.priceAtPrediction === "number" && Number.isFinite(r.priceAtPrediction) ? r.priceAtPrediction : null,
          dateKey: r.dateKey,
          createdAt,
          months: 12,
        });
        if (realized === null) continue;
        const endMs = createdAt.getTime() + 12 * CHECKPOINT_MONTH_MS;
        const regime = regimeOfWindow(r.dateKey, new Date(endMs).toISOString().slice(0, 10), benchByDate, benchKeys);
        if (regime === null) continue;
        const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
        const pe = num(drivers.pe);
        const xs: Record<FamKey, number | null> = {
          momentum: num(drivers.momentumScore),
          valuation: pe != null && pe > 0 ? -pe : null,
          quality: num(drivers.qualityScore),
          technical: num(drivers.technicalMomentumPct),
        };
        for (const fam of FAM_KEYS) {
          const x = xs[fam];
          if (x != null) byRegime[regime][fam].push({ x, y: realized });
        }
      }
    }

    const ics: Array<{ family: FamKey; regime: "BULL" | "SIDEWAYS" | "BEAR"; ic: number | null; n: number }> = [];
    for (const regime of ["BULL", "SIDEWAYS", "BEAR"] as const) {
      for (const fam of FAM_KEYS) {
        const col = byRegime[regime][fam];
        ics.push({
          family: fam,
          regime,
          ic: col.length >= 10 ? spearman(col.map((p) => p.x), col.map((p) => p.y)) : null,
          n: col.length,
        });
      }
    }

    const STATE_OF: Record<string, "BULL" | "SIDEWAYS" | "BEAR"> = {
      bull: "BULL",
      sideways: "SIDEWAYS",
      bear: "BEAR",
    };
    const state = fit.currentState != null ? STATE_OF[fit.currentState] : null;
    if (state === null) return null;
    const weights = regimeConditionalWeights(ics);
    const multipliers = {
      momentum: regimeMultiplierOf(weights, "momentum", state),
      valuation: regimeMultiplierOf(weights, "valuation", state),
      technical: regimeMultiplierOf(weights, "technical", state),
      quality: regimeMultiplierOf(weights, "quality", state),
    };
    const ns = {
      momentum: ics.find((e) => e.family === "momentum" && e.regime === state)?.n ?? 0,
      valuation: ics.find((e) => e.family === "valuation" && e.regime === state)?.n ?? 0,
      technical: ics.find((e) => e.family === "technical" && e.regime === state)?.n ?? 0,
      quality: ics.find((e) => e.family === "quality" && e.regime === state)?.n ?? 0,
    };
    const anyMeasured = Object.values(multipliers).some((m) => m !== 1);
    const note = anyMeasured
      ? `3-state HMM on ${closes.length} stored NIFTY_50 closes → ${state} at ${(currentProb * 100).toFixed(0)}% filtered confidence (gate ≥ ${REGIME_PROMOTE_MIN_PROB * 100}%); the G1 multipliers measured on THIS regime's own matured windows (evidence n per family in the assumption line; below the engine's ${REGIME_COND_MIN_ROWS}-row floor a family keeps ×1.000 — the thin-sample guard)`
      : `3-state HMM on ${closes.length} stored NIFTY_50 closes → ${state} at ${(currentProb * 100).toFixed(0)}% filtered confidence, but no (family, regime) cell carries the ${REGIME_COND_MIN_ROWS}-row measured evidence yet — every family keeps ×1.000 (the promotion is threaded, the multipliers honestly withheld)`;

    return {
      regimeState: state,
      regimeMultipliers: multipliers,
      regimeMultiplierNs: ns,
      currentStateProb: Number(currentProb.toFixed(4)),
      note,
      familyIcs: ics,
    };
  } catch {
    return null;
  }
}
