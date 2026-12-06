import { clamp, roundTo, safeDiv, weightedAvg } from "./math";

import { applyLearnedWeights, shortFactorLabel, weightForFactor, CONFIDENCE_BLEND_MIN_SAMPLES } from "./self-learning-weights";
import { SIGNAL_HALF_LIFE_DEFAULT_MONTHS, decayContribution } from "./signal-decay";

import { computeBandHalfWidth, BAND_HARD_CAP_PCT, type BandMultiplier } from "./band-calibration";

import { SCORE_CI_PRICE_FRESH_DAYS } from "./score-confidence";

import { calibrateEventTilt, type EventTiltCalibrationRow } from "./event-tilt-calibration";

import { decomposeExpectedReturn, decomposeBandEdge, type ReturnDecomposition, type BandEdgeDecomposition } from "./decomposition";
import { roundTripRatePct } from "./trade-cost";
import { computeCyclePosition, type CyclePositionResult } from "./cycle-normalization";
import {
  computeExpectationsGap,
  EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT,
  type ExpectationsGapResult,
} from "./expectations-gap";
import { computePeadEffect, type PeadEventRiskResult } from "./pead-event-risk";

import { ouReversionFraction } from "./ou-mean-reversion";
import { persistenceVerdict } from "./hurst-persistence";
import { simulateForwardPaths } from "./monte-carlo-bands";

import { applyIsotonic, ISOTONIC_MIN_SAMPLES, ISOTONIC_SHRINK_K, type IsotonicFit } from "./isotonic-calibration";

import {
  residualMomentum as computeResidualMomentum,
  type ResidualMomentumResult,
} from "./residual-momentum";

const FORWARD_PREDICTION_DISCLAIMER =
  "Model estimate from the terminal's own engines — not investment advice, not a NAV/price guarantee.";

export interface DriverOverrides {

  fundamentalsRatePct?: number | null;

  exitPe?: number | null;
}

export interface ForwardPredictionInput {
  ticker: string; name: string;
  price: number | null;

  priceAsOfKey?: string | null;

  priceAgeDays?: number | null;

  priceStaleNote?: string | null;
  earningsCagrPct: number | null;
  revenueCagrPct: number | null;
  rocePct: number | null;
  pe: number | null;
  sectorMedianPe: number | null;
  pb?: number | null;
  sectorMedianPb?: number | null;
  companyType?: string | null;
  iiScore: number | null;
  qualityScore: number | null;
  orderMomentumPct: number | null;
  orderWins12m: number | null;
  scoreTrendPct: number | null;
  technicalMomentumPct?: number | null;
  insiderNetPct?: number | null;
  corporateActionTiltPct?: number | null;

  blockDealTiltPct?: number | null;
  ratingMomentumTiltPct?: number | null;
  recTrendBreadthTiltPct?: number | null;
  regulatorDemandTiltPct?: number | null;

  guidanceTiltPct?: number | null;

  fpiSectorTiltPct?: number | null;

  retailInterestTiltPct?: number | null;

  bearEvidence?: {
    shortInterestRisingPct: number | null;
    shortPctOfEquity: number | null;
    slbUtilizationPct: number | null;
    subsidiaryStressScore: number | null;
    legalProceedingsActiveCount?: number | null;
    note: string;
  } | null;

  storedNewsNote?: string | null;

  marketContextNote?: string | null;

  segmentGrowthNote?: string | null;

  ohlcVolPct?: number | null;
  investorConsensusScore?: number | null;

  revisionTiltPct?: number | null;
  regimeTiltPct?: number | null;

  frothRegimeTiltPct?: number | null;
  surveillanceTiltPct?: number | null;
  surveillanceStage?: string | null;

  consensusForwardGrowthPct?: number | null;

  growthPosterior?: {
    meanPct: number;
    sdPct: number | null;
    weights: { stock: number; sector: number; market: number };
  } | null;

  regimeState?: "BULL" | "SIDEWAYS" | "BEAR" | null;

  regimeMultipliers?: { momentum: number; valuation: number; technical: number; quality: number } | null;

  regimeMultiplierNs?: { momentum: number; valuation: number; technical: number; quality: number } | null;

  regimePromotionNote?: string | null;

  condVolTermPp?: number | null;

  condVolNote?: string | null;

  momentumScore?: number | null;

  sentimentScorePct?: number | null;

  consensusGrowthY2Pct?: number | null;

  institutionalTrendPp?: number | null;

  creditRatingTiltPct?: number | null;

  nextResultsInDays?: number | null;

  driverOverrides?: DriverOverrides;

  learnedWeights?: Record<string, number>;

  fastSignalHalfLives?: Record<string, number> | null;

  tripwireTriggeredCount?: number | null;

  tripwirePledgeTriggered?: boolean | null;

  honestyGrade?: "A" | "B" | "C" | null;

  disagreementVerdict?: string | null;

  earningsVolatilityPct?: number | null;

  niftyRealizedVolPct?: number | null;

  liquidityTier?: "large" | "mid" | "small" | "micro" | "illiquid" | null;

  daysToNextResults?: number | null;

  eventBaseRates?: {
    insiderBuy?: { medianExcess90dPct: number; n: number } | null;
    insiderSell?: { medianExcess90dPct: number; n: number } | null;
    orderWin?: { medianExcess90dPct: number; n: number } | null;
    corporateAction?: { medianExcess90dPct: number; n: number } | null;
  } | null;

  impliedGrowthPct?: number | null;

  peadLastSueZ?: number | null;

  consensusSueZ?: number | null;

  marginHistoryPct?: number[] | null;

  biasOffsetPct?: number | null;

  consensusTiltSuppressed?: boolean | null;

  dividendYieldPct?: number | null;

  insiderSignalQuality?: number | null;

  sectorMedianGrowthPct?: number | null;

  gsecYieldPct?: number | null;

  confidenceBlend?: { bucket: string; hitRatePct: number; n: number } | null;

  bandEmpiricalMultiplier?: number | null;

  bandLedgerContext?: {
    gradedRows: number;
    pooledRmsePct?: number | null;
    currentRegime?: string | null;
    regimeBlocks?: Array<{ regime: string; n: number; rmsePct?: number | null }>;
  } | null;

  kalmanConsensusGrowthPct?: number | null;

  ouHalfLifeYears?: number | null;

  garchVolPct?: number | null;

  markovRegimeExpectedTiltPct?: number | null;

  hurstExponent?: number | null;

  monteCarloEnabled?: boolean | null;

  mcInputUncertainty?: boolean | null;

  drawdownCohortP90Pct?: number | null;

  isotonicRecalibration?: { knots: number[]; values: number[]; n: number } | null;

  residualMomentumMonthly?: {
    stockMonthlyReturnsPct: Array<number | null>;
    indexMonthlyReturnsPct: Array<number | null>;
  } | null;

  disagreementBandMultiplier?: number | null;

  stackedLevelCorrectionPct?: number | null;

  regimeConditionalShrinkPct?: number | null;

  vixRegime?: { zone: string | null; percentilePct: number | null } | null;

  deliveryRegime?: { verdict: string | null; percentilePct: number | null } | null;

  seasonalityTiltPct?: number | null;

  crossSectionalCenter?: {
    marketMedianPct: number;
    marketAnchorPct: number;
    n: number;
  } | null;

  curveSectorTiltPct?: number | null;

  measuredTiltCorrelations?: Array<{ pair: [string, string]; rho: number }> | null;

  analystDispersion?: { dispersionPct: number; numAnalysts: number | null } | null;

  garchVolMethod?: string | null;

  ouHalfLifeSource?: string | null;

  peadSueHistory?: number[] | null;

  peadAbsorption?: { share30Of90Pct: number | null; n: number } | null;
}

export interface MonthPoint { month: 1|2|3|4|5|6|7|8|9|10|11|12; bearPct: number; basePct: number; bullPct: number; priceBear: number|null; priceBase: number|null; priceBull: number|null }

export interface SwingSignal {
  horizonMonths: number;
  direction: "bullish"|"bearish"|"neutral";
  expectedMovePct: number|null;
  rangeLowPct: number; rangeHighPct: number;
  confidence: "LOW"|"MEDIUM"|"HIGH";
  rationale: string[];
  entryZone: [number, number]|null;
  targetPrice: number|null; stopPrice: number|null;
  riskRewardRatio: number|null;
}

export interface FactorContribution {
  factor: string;
  source: string;

  contributionPct: number | null;
  note: string;
}

export interface ForwardPrediction {
  ticker: string; generatedAt: string; usable: boolean; insufficientReason: string|null;
  confidence: "LOW"|"MEDIUM"|"HIGH";
  assumptions: string[];
  fundamentalsRatePct: number|null;
  valuationGapPct: number|null;

  factorContributions: FactorContribution[];
  months: MonthPoint[];
  swing: SwingSignal|null;
  disclaimer: string;

  tripwireLock?: TripwireLock;

  bandComposition?: BandComposition;

  liquidityTier?: "large" | "mid" | "small" | "micro" | "illiquid";

  eventTiltCalibration?: EventTiltCalibrationRow[];

  expectationsGap?: ExpectationsGapResult;

  peadEffect?: PeadEventRiskResult;

  decomposition?: ReturnDecomposition;

  cycleWarning?: CyclePositionResult;

  biasAppliedPct?: number;

  stackedAppliedPct?: number;

  regimeShrinkAppliedPct?: number;

  crossSectional?: CrossSectionalEcho;

  confidenceBlend?: ConfidenceBlendEcho;

  monteCarlo?: MonteCarloDetail;

  drawdownLine?: DrawdownLineDetail;

  conditionalScenarios?: ConditionalScenariosDetail;

  isotonicRecalibration?: IsotonicRecalibrationEcho;

  totalDriftGovernor?: TotalDriftGovernorEcho;

  netOfCost?: NetOfCostDetail;

  dividendBasis?: DividendBasisEcho;
}

export interface NetOfCostDetail {

  roundTripCostPct: number;

  net12mBasePct: number | null;

  netSwingMovePct: number | null;

  netSwingRiskReward: number | null;

  swingEdgeBelowCost: boolean;
  note: string;
}

export interface DividendBasisEcho {

  dividendYieldPct: number | null;

  expectedTotalReturn12mBasePct: number | null;
  note: string;
}

export interface TripwireLock {
  locked: boolean;

  triggeredCount: number;
  reason: string;
}

export interface BandComposition {
  baseHalfWidthPct: number;
  effectiveConfidence: "HIGH" | "MEDIUM" | "LOW";
  multipliers: BandMultiplier[];
  finalHalfWidthPct: number;
}

export interface ConfidenceBlendEcho {

  applied: boolean;

  from: "HIGH" | "MEDIUM" | "LOW";

  to: "HIGH" | "MEDIUM" | "LOW";

  bucket: string;

  hitRatePct: number;

  n: number;

  note: string;
}

export interface IsotonicRecalibrationEcho {

  rawPct: number;

  calibratedPct: number;

  adjustmentPct: number;

  n: number;
}

export interface TotalDriftGovernorEcho {

  rawPct: number;

  governedPct: number;

  deltaPct: number;

  bound: "cap" | "floor";
}

export interface CrossSectionalEcho {

  marketMedianPct: number;

  marketAnchorPct: number;

  n: number;

  shrinkWeight: number;

  appliedPct: number;

  ownDriftPct: number;

  relativeToMarketPp: number;
}

export interface MonteCarloDetail {

  driftAnnualPct: number;

  volPct: number;

  volSource: "garch11" | "band-half-width";

  seed: number;

  paths: number;

  months: number;

  p10Pct: number;

  p25Pct: number;

  p50Pct: number;

  p75Pct: number;

  p90Pct: number;

  pLoss: number;

  skewness: number;

  excessKurtosis: number;
}

export interface DrawdownLineDetail {

  p90DrawdownPct: number;

  source: "monte-carlo-p10" | "analogue-cohort-p90" | "vol-anchored";

  linePcts: number[];

  linePrices: Array<number | null>;

  note: string;
}

export interface ConditionalScenariosDetail {
  bear: BandEdgeDecomposition;
  bull: BandEdgeDecomposition;
}

export interface FundProjectionInput {
  fundName: string; category: string;
  expenseRatioPct: number|null;
  holdings: Array<{ name: string; ticker: string|null; weightPct: number; expectedReturnPct: number|null; valuationVerdict: string|null }>;

  consensusTiltPct?: number|null;

  regimeBandHalfWidthPct?: number|null;
}

export interface FundMonthPoint { month: MonthPoint["month"]; bearPct: number; basePct: number; bullPct: number }

export interface FundProjection {
  fundName: string; generatedAt: string; usable: boolean; insufficientReason: string|null;
  coveragePct: number;
  conviction: "LOW"|"MEDIUM"|"HIGH";
  assumptions: string[];
  months: FundMonthPoint[];
  disclaimer: string;
}

export type Confidence = "LOW" | "MEDIUM" | "HIGH";

const MONTH_INDEXES: readonly MonthPoint["month"][] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const FUND_REGIME_HALF_WIDTH_MIN_PCT = 2;

const FUND_REGIME_HALF_WIDTH_MAX_PCT = 25;

export const FAST_SIGNAL_GROUP_FACTORS: readonly string[] = [
  "Momentum — 12-1 + relative strength + 52w-high + volume",
  "Residual momentum — the momentum qualifier (Blitz)",
  "Technicals — price vs 50-day SMA",
  "Score trend — improving vs deteriorating",
  "Analyst revisions — estimate momentum",
  "Insiders — promoter net buying",
  "Corporate actions — recent buybacks/dividends vs size",
  "Post-earnings drift (PEAD)",

  "Delivery % — took-delivery reading (NSE)",
  "Seasonality — calendar month pattern (FDR-gated)",

  "Analyst dispersion — target disagreement (Diether)",
];

const FAST_SIGNAL_GROUP_CAP_PCT = 8;

export { SIGNAL_HALF_LIFE_DEFAULT_MONTHS as FAST_SIGNAL_HALF_LIFE_MONTHS } from "./signal-decay";

const HURST_MOMENTUM_DAMP = 0.75;

export const TILT_VIX_COOLING_ELEVATED = 0.75;

export const TILT_VIX_COOLING_PANIC = 1.5;

export const VIX_BAND_MULT_ELEVATED = 1.15;

export const VIX_BAND_MULT_PANIC = 1.3;

export const TILT_DELIVERY_ACCUMULATION = 1.0;

export const TILT_DELIVERY_DISTRIBUTION = -1.0;

export const TILT_DELIVERY_FROTH = -1.5;

export const SEASONALITY_TILT_MAX = 1.0;

export const CURVE_SECTOR_TILT_MAX = 0.75;

const ANALYST_DISPERSION_FLOOR_PCT = 25;

const ANALYST_DISPERSION_SPAN_PCT = 50;

const ANALYST_DISPERSION_TILT_MAX = 1.5;

export const CROSS_SECTIONAL_MIN_NAMES = 20;

export const CROSS_SECTIONAL_SHRINK_K = 20;

export const CROSS_SECTIONAL_MAX_PP = 3;

export const TOTAL_DRIFT_GOVERNOR_CAP_PCT = 40;

export const TOTAL_DRIFT_GOVERNOR_FLOOR_PCT = -60;

const DRAWDOWN_P90_VOL_FALLBACK_Z = 1.28;

const BAND_VOL_SKEW_REFERENCE_PCT = 30;

const BAND_VOL_SKEW_MAX = 0.25;

export type TiltFamily = "price" | "fundamental" | "flow" | "macro" | "expectations";

export const TILT_INTRA_CATEGORY_CORR = 0.5;
export const TILT_CROSS_CATEGORY_CORR = 0.15;

export const TILT_STACK_ENGAGE_THRESHOLD_PCT = 20;

export const TILT_CATEGORY: Record<string, TiltFamily> = {

  "Technicals — price vs 50-day SMA": "price",
  "Momentum — 12-1 + relative strength + 52w-high + volume": "price",
  "Residual momentum — the momentum qualifier (Blitz)": "price",
  "Post-earnings drift (PEAD)": "price",

  "Quality — Defensive Strength score": "fundamental",
  "Quality — business quality score": "fundamental",
  "Orders — tracked order wins": "fundamental",
  "Score trend — improving vs deteriorating": "fundamental",
  "Expectations gap (reverse-DCF)": "fundamental",
  "Investor-rules consensus": "fundamental",
  "Analyst revisions — estimate momentum": "fundamental",

  "Insiders — promoter net buying": "flow",
  "Corporate actions — recent buybacks/dividends vs size": "flow",
  "News — announcements & intelligence": "flow",
  "Ownership — institutional (FII+DII) trend": "flow",
  "Credit rating — agency action": "flow",
  "Exchange surveillance — ASM/GSM stage": "flow",

  "Delivery % — took-delivery reading (NSE)": "flow",

  "Market regime — FII/DII flows + 10Y G-sec": "macro",
  "Market froth gauge": "macro",

  "India VIX regime — variance drain": "macro",
  "2s10s G-sec curve — sector NIM cycle": "macro",

  "Seasonality — calendar month pattern (FDR-gated)": "price",

  "Analyst dispersion — target disagreement (Diether)": "expectations",

  "Management guidance (concall)": "fundamental",
  "FPI sector flows (persistence)": "flow",
  "Retail attention (Google Trends)": "flow",
};

export interface TiltCovarianceInput {
  tilts: { key: string; valuePct: number; category: TiltFamily }[];

  measured?: Array<{ pair: [string, string]; rho: number }> | null;
}

export interface TiltCovarianceCapResult {

  rawSumPct: number;

  capPct: number;

  nEff: number;

  deflator: number;
  engaged: boolean;
  note: string;
}

export function tiltCovarianceCap(input: TiltCovarianceInput): TiltCovarianceCapResult {
  const tilts = (Array.isArray(input?.tilts) ? input.tilts : []).filter(
    (t) => t != null && typeof t.valuePct === "number" && Number.isFinite(t.valuePct) && t.valuePct !== 0,
  );

  const measured = new Map<string, number>();
  if (Array.isArray(input?.measured)) {
    for (const m of input.measured) {
      if (m == null || !Array.isArray(m.pair) || m.pair.length !== 2) continue;
      const [a, b] = m.pair as [string, string];
      if (typeof a !== "string" || typeof b !== "string" || a === b) continue;
      if (typeof m.rho !== "number" || !Number.isFinite(m.rho) || m.rho < -1 || m.rho > 1) continue;
      const k = `${a}\u0000${b}`;
      if (!measured.has(k)) measured.set(k, m.rho);
    }
  }
  const measuredRho = (a: string, b: string): number | null =>
    measured.get(`${a}\u0000${b}`) ?? measured.get(`${b}\u0000${a}`) ?? null;
  let measuredPairsUsed = 0;
  const rawSum = tilts.reduce((s, t) => s + t.valuePct, 0);
  if (tilts.length === 0 || rawSum === 0) {
    return { rawSumPct: rawSum, capPct: rawSum, nEff: 0, deflator: 1, engaged: false, note: "no active tilts — nothing to cap" };
  }
  const n = tilts.length;
  const w = tilts.map((t) => Math.abs(t.valuePct));
  const sumW = w.reduce((s, x) => s + x, 0);
  let denom = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const rho =
        i === j
          ? 1
          : measuredRho(tilts[i].key, tilts[j].key) ??
            (tilts[i].category === tilts[j].category ? TILT_INTRA_CATEGORY_CORR : TILT_CROSS_CATEGORY_CORR);
      if (i !== j && i < j && measuredRho(tilts[i].key, tilts[j].key) !== null) measuredPairsUsed += 1;
      denom += w[i] * w[j] * rho;
    }
  }
  const nEff = denom > 1e-12 ? (sumW * sumW) / denom : n;
  const deflator = Math.min(1, Math.sqrt(Math.max(1, nEff) / n));
  let cap = rawSum * deflator;

  const largest = Math.max(...w);
  if (Math.abs(cap) < largest) cap = rawSum > 0 ? largest : -largest;
  const engaged = Math.abs(rawSum) > TILT_STACK_ENGAGE_THRESHOLD_PCT && Math.abs(cap) < Math.abs(rawSum) - 1e-9;
  const corrNote =
    measuredPairsUsed > 0
      ? `${measuredPairsUsed} of the ${tilts.length} factor pairs priced with MEASURED Ledoit–Wolf-shrunk correlations from the stored prediction cross-section, the rest with the documented conservative priors`
      : `correlation ${TILT_INTRA_CATEGORY_CORR} inside families / ${TILT_CROSS_CATEGORY_CORR} across (documented conservative priors until the prediction ledger can measure them)`;
  const note = engaged
    ? `tilt stack ${fmt(rawSum, 1)}%/yr capped to ${fmt(cap, 1)}%/yr — ${n} overlapping evidence rows counted with ${corrNote} (effective independent tilts ${fmt(nEff, 1)} of ${n})`
    : "tilt stack inside the honest cap — no compression";
  return { rawSumPct: rawSum, capPct: cap, nEff, deflator, engaged, note };
}

function capFastSignalGroup(rows: FactorContribution[]): {
  rows: FactorContribution[];

  rawTotalPct: number;

  cappedTotalPct: number;

  scale: number;
  applied: boolean;
} {
  const members = rows.filter(
    (r) => FAST_SIGNAL_GROUP_FACTORS.includes(r.factor) && r.contributionPct !== null,
  );
  const rawTotal = members.reduce((s, r) => s + (r.contributionPct as number), 0);
  if (members.length === 0 || Math.abs(rawTotal) <= FAST_SIGNAL_GROUP_CAP_PCT) {
    return { rows, rawTotalPct: rawTotal, cappedTotalPct: rawTotal, scale: 1, applied: false };
  }
  const target = rawTotal > 0 ? FAST_SIGNAL_GROUP_CAP_PCT : -FAST_SIGNAL_GROUP_CAP_PCT;
  const scale = target / rawTotal;
  const memberSet = new Set(members);
  const rescaled: FactorContribution[] = rows.map((r) => {
    if (!memberSet.has(r) || r.contributionPct === null) return r;
    return {
      ...r,
      contributionPct: (r.contributionPct as number) * scale,
      note: `${r.note} · group-capped ×${fmt(scale, 2)}`,
    };
  });
  rescaled.push({
    factor: "Fast-signal group cap",
    source:
      "Correlation guard (this engine) — momentum + technical + score trend + revisions + insiders + corporate actions + PEAD lean with the same tide",
    contributionPct: null,
    note: `group ${pct(rawTotal)}%/yr → ×${fmt(scale, 2)} → exactly ${pct(target)}%/yr — fast signals (momentum/technical/revision/insider/event) capped as a GROUP at ±8%/yr — they lean with the same tide and must not stack`,
  });
  return { rows: rescaled, rawTotalPct: rawTotal, cappedTotalPct: target, scale, applied: true };
}

export function bandHalfWidthAnnual(confidence: Confidence): number {
  return confidence === "LOW" ? 0.24 : confidence === "MEDIUM" ? 0.18 : 0.15;
}

export function monthlyDrift(annualPct: number): number {
  const guarded = clamp(annualPct, -99.9, 1e6);
  return Math.pow(1 + guarded / 100, 1 / 12) - 1;
}

function tickerSeedOf(ticker: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < ticker.length; i++) {
    h ^= ticker.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function nn(x: number | null): number | null {
  return x === null || !Number.isFinite(x) ? null : x;
}

function dampRealizedGrowthPct(realized: number, sectorMedianGrowthPct: number | null): number {
  if (sectorMedianGrowthPct === null || !Number.isFinite(sectorMedianGrowthPct)) return realized;
  const dist = Math.abs(realized - sectorMedianGrowthPct);
  const damp = dist <= 10 ? 0.75 : dist >= 20 ? 0.6 : clamp(0.75 - (0.15 * (dist - 10)) / 10, 0.6, 0.75);
  return sectorMedianGrowthPct + (realized - sectorMedianGrowthPct) * damp;
}

export function consensusAnchorOf(y1: number | null, y2: number | null): number | null {
  const a = y1 === null || !Number.isFinite(y1) ? null : clamp(y1, -60, 80);
  const b = y2 === null || !Number.isFinite(y2) ? null : clamp(y2, -60, 80);
  return a === null ? null : b === null ? a : (a + b) / 2;
}

export function blendGrowthBase(
  earningsCagrPct: number | null,
  revenueCagrPct: number | null,
  consensusForwardGrowthPct: number | null,
  sectorMedianGrowthPct?: number | null
): number | null {
  const median = sectorMedianGrowthPct ?? null;
  const histItems: Array<{ w: number; v: number }> = [];
  if (earningsCagrPct !== null) histItems.push({ w: 60, v: dampRealizedGrowthPct(earningsCagrPct, median) });
  if (revenueCagrPct !== null) histItems.push({ w: 40, v: dampRealizedGrowthPct(revenueCagrPct, median) });
  const histBlend = weightedAvg(histItems);
  const parts: Array<{ w: number; v: number }> = [];
  if (histBlend !== null) parts.push({ w: 60, v: histBlend });
  if (consensusForwardGrowthPct !== null) parts.push({ w: 40, v: consensusForwardGrowthPct });
  return weightedAvg(parts);
}

function fmt(x: number | null | undefined, dp = 1): string {
  const r = roundTo(x, dp);
  return r === null ? "—" : `${r}`;
}

function pct(x: number | null | undefined, dp = 1): string {
  if (x === null || x === undefined) return "—";
  const r = roundTo(x, dp);
  return r === null ? "—" : `${x > 0 ? "+" : ""}${r}`;
}

export function predictForward(input: ForwardPredictionInput): ForwardPrediction {

  const price0 = nn(input.price);
  const price = price0 !== null && price0 > 0 ? price0 : null;
  const earnings = nn(input.earningsCagrPct);
  const revenue = nn(input.revenueCagrPct);
  const pe = nn(input.pe);
  const sectorMedianPe = nn(input.sectorMedianPe);
  const pb = nn(input.pb ?? null);
  const sectorMedianPb = nn(input.sectorMedianPb ?? null);
  const isFinancial = input.companyType === "financial";
  const iiScore = nn(input.iiScore);
  const qualityScore = nn(input.qualityScore);
  const orderMomentumPct = nn(input.orderMomentumPct);
  const orderWins12m = nn(input.orderWins12m);
  const scoreTrendPct = nn(input.scoreTrendPct);
  const rocePct = nn(input.rocePct);
  const technicalMomentumPct = nn(input.technicalMomentumPct ?? null);
  const insiderNetPct = nn(input.insiderNetPct ?? null);

  const insiderSignalQuality = nn(input.insiderSignalQuality ?? null);
  const corporateActionTiltPct = nn(input.corporateActionTiltPct ?? null);

  const blockDealTiltPct = nn(input.blockDealTiltPct ?? null);
  const ratingMomentumTiltPct = nn(input.ratingMomentumTiltPct ?? null);
  const recTrendBreadthTiltPct = nn(input.recTrendBreadthTiltPct ?? null);
  const regulatorDemandTiltPct = nn(input.regulatorDemandTiltPct ?? null);

  const guidanceTiltPct = nn(input.guidanceTiltPct ?? null);
  const fpiSectorTiltPct = nn(input.fpiSectorTiltPct ?? null);
  const retailInterestTiltPct = nn(input.retailInterestTiltPct ?? null);
  const bearEvidenceInput =
    input.bearEvidence != null && typeof input.bearEvidence === "object" ? input.bearEvidence : null;

  const displayNoteOf = (v: unknown, cap: number): string | null =>
    typeof v === "string" && v.trim().length > 0 ? v.slice(0, cap) : null;
  const storedNewsNote = displayNoteOf(input.storedNewsNote, 240);
  const marketContextNote = displayNoteOf(input.marketContextNote, 400);
  const segmentGrowthNote = (input.segmentGrowthNote ?? "").toString().slice(0, 240) || null;
  const investorConsensusScore = nn(input.investorConsensusScore ?? null);
  const revisionTiltPct = nn(input.revisionTiltPct ?? null);
  const regimeTiltPct = nn(input.regimeTiltPct ?? null);

  const frothRegimeTiltPct = nn(input.frothRegimeTiltPct ?? null);
  const surveillanceTiltPctRaw = nn(input.surveillanceTiltPct ?? null);
  const surveillanceStage = (input.surveillanceStage ?? "").toString().slice(0, 60) || null;

  const consensusFwdRaw = nn(input.consensusForwardGrowthPct ?? null);
  const consensus = consensusFwdRaw === null ? null : clamp(consensusFwdRaw, -60, 80);

  const consensusY2Raw = nn(input.consensusGrowthY2Pct ?? null);
  const consensusY2 = consensusY2Raw === null ? null : clamp(consensusY2Raw, -60, 80);

  const kalmanConsensusGrowthPct = nn(input.kalmanConsensusGrowthPct ?? null);

  const growthPosteriorRaw = input.growthPosterior ?? null;
  const growthPosterior =
    growthPosteriorRaw !== null && typeof growthPosteriorRaw === "object" && Number.isFinite(growthPosteriorRaw.meanPct)
      ? {
          meanPct: growthPosteriorRaw.meanPct,
          sdPct:
            growthPosteriorRaw.sdPct !== null && growthPosteriorRaw.sdPct !== undefined && Number.isFinite(growthPosteriorRaw.sdPct)
              ? growthPosteriorRaw.sdPct
              : null,
          weights: growthPosteriorRaw.weights ?? { stock: 1, sector: 0, market: 0 },
        }
      : null;

  const consensusAnchorY1 =
    growthPosterior !== null ? growthPosterior.meanPct : (kalmanConsensusGrowthPct ?? consensusFwdRaw);
  const consensusAnchor = consensusAnchorOf(consensusAnchorY1, consensusY2Raw);

  const sectorMedianGrowth = nn(input.sectorMedianGrowthPct ?? null);

  const gsecYieldPct = nn(input.gsecYieldPct ?? null);

  const ouHalfLifeYears = nn(input.ouHalfLifeYears ?? null);

  const garchVolPct = nn(input.garchVolPct ?? null);

  const markovRegimeExpectedTiltPct = nn(input.markovRegimeExpectedTiltPct ?? null);

  const stackedLevelCorrectionRaw = nn(input.stackedLevelCorrectionPct ?? null);
  const STACKED_APPLY_MAX_PP = 5;
  const stackedLevelCorrectionPct =
    stackedLevelCorrectionRaw !== null
      ? Math.max(-STACKED_APPLY_MAX_PP, Math.min(STACKED_APPLY_MAX_PP, stackedLevelCorrectionRaw))
      : null;
  const REGIME_SHRINK_MAX = 0.25;
  const regimeConditionalShrinkRaw = nn(input.regimeConditionalShrinkPct ?? null);
  const regimeConditionalShrinkPct =
    regimeConditionalShrinkRaw !== null && regimeConditionalShrinkRaw > 0
      ? Math.min(REGIME_SHRINK_MAX, regimeConditionalShrinkRaw)
      : null;

  const VIX_ZONES: readonly string[] = ["CALM", "NORMAL", "ELEVATED", "PANIC"];
  const vixRegimeRaw = input.vixRegime ?? null;
  const vixRegime =
    vixRegimeRaw !== null &&
    typeof vixRegimeRaw === "object" &&
    typeof vixRegimeRaw.zone === "string" &&
    VIX_ZONES.includes(vixRegimeRaw.zone)
      ? { zone: vixRegimeRaw.zone, percentilePct: nn(vixRegimeRaw.percentilePct ?? null) }
      : null;
  const VIX_COOLING_CLAMP = 2;
  const vixCoolingTiltPct =
    vixRegime !== null
      ? vixRegime.zone === "PANIC"
        ? -Math.min(TILT_VIX_COOLING_PANIC, VIX_COOLING_CLAMP)
        : vixRegime.zone === "ELEVATED"
          ? -Math.min(TILT_VIX_COOLING_ELEVATED, VIX_COOLING_CLAMP)
          : 0
      : null;
  const vixBandMultiplier =
    vixRegime !== null
      ? vixRegime.zone === "PANIC"
        ? VIX_BAND_MULT_PANIC
        : vixRegime.zone === "ELEVATED"
          ? VIX_BAND_MULT_ELEVATED
          : null
      : null;

  const DELIVERY_VERDICTS: readonly string[] = [
    "ACCUMULATION-LEANING",
    "DISTRIBUTION-LEANING",
    "NEUTRAL",
    "FROTH",
  ];
  const deliveryRegimeRaw = input.deliveryRegime ?? null;
  const deliveryRegime =
    deliveryRegimeRaw !== null &&
    typeof deliveryRegimeRaw === "object" &&
    typeof deliveryRegimeRaw.verdict === "string" &&
    DELIVERY_VERDICTS.includes(deliveryRegimeRaw.verdict)
      ? { verdict: deliveryRegimeRaw.verdict, percentilePct: nn(deliveryRegimeRaw.percentilePct ?? null) }
      : null;
  const deliveryTiltPct =
    deliveryRegime !== null
      ? deliveryRegime.verdict === "ACCUMULATION-LEANING"
        ? clamp(TILT_DELIVERY_ACCUMULATION, -1.5, 1.0)
        : deliveryRegime.verdict === "DISTRIBUTION-LEANING"
          ? clamp(TILT_DELIVERY_DISTRIBUTION, -1.5, 1.0)
          : deliveryRegime.verdict === "FROTH"
            ? clamp(TILT_DELIVERY_FROTH, -1.5, 1.0)
            : null
      : null;

  const seasonalityTiltRaw = nn(input.seasonalityTiltPct ?? null);
  const seasonalityTiltPct =
    seasonalityTiltRaw !== null
      ? clamp(seasonalityTiltRaw, -SEASONALITY_TILT_MAX, SEASONALITY_TILT_MAX)
      : null;

  const curveSectorTiltRaw = nn(input.curveSectorTiltPct ?? null);
  const curveSectorTiltPct =
    curveSectorTiltRaw !== null
      ? clamp(curveSectorTiltRaw, -CURVE_SECTOR_TILT_MAX, CURVE_SECTOR_TILT_MAX)
      : null;

  const analystDispersionRaw = input.analystDispersion ?? null;
  const analystDispersionNumOk =
    analystDispersionRaw !== null &&
    typeof analystDispersionRaw === "object" &&
    typeof analystDispersionRaw.dispersionPct === "number" &&
    Number.isFinite(analystDispersionRaw.dispersionPct) &&
    (analystDispersionRaw.numAnalysts == null ||
      (typeof analystDispersionRaw.numAnalysts === "number" &&
        Number.isFinite(analystDispersionRaw.numAnalysts)));
  const analystDispersionCountOk =
    analystDispersionNumOk &&
    (analystDispersionRaw!.numAnalysts == null || (analystDispersionRaw!.numAnalysts as number) >= 3);
  const analystDispersion =
    analystDispersionCountOk && analystDispersionRaw!.dispersionPct >= ANALYST_DISPERSION_FLOOR_PCT
      ? {
          dispersionPct: analystDispersionRaw!.dispersionPct as number,
          numAnalysts: (analystDispersionRaw!.numAnalysts as number | null) ?? null,
        }
      : null;

  const garchVolMethod =
    typeof input.garchVolMethod === "string" && input.garchVolMethod.length > 0 ? input.garchVolMethod : null;
  const ouHalfLifeSource =
    typeof input.ouHalfLifeSource === "string" && input.ouHalfLifeSource.length > 0 ? input.ouHalfLifeSource : null;

  const peadSueHistory =
    Array.isArray(input.peadSueHistory)
      ? (input.peadSueHistory as unknown[])
          .filter((z): z is number => typeof z === "number" && Number.isFinite(z))
          .slice(0, 4)
      : null;
  const peadAbsorptionRaw = input.peadAbsorption ?? null;
  const peadAbsorption =
    peadAbsorptionRaw !== null &&
    typeof peadAbsorptionRaw === "object" &&
    Number.isFinite(peadAbsorptionRaw.n) &&
    peadAbsorptionRaw.n > 0 &&
    (peadAbsorptionRaw.share30Of90Pct == null ||
      (typeof peadAbsorptionRaw.share30Of90Pct === "number" &&
        Number.isFinite(peadAbsorptionRaw.share30Of90Pct) &&
        peadAbsorptionRaw.share30Of90Pct >= 0))
      ? {
          share30Of90Pct:
            typeof peadAbsorptionRaw.share30Of90Pct === "number" && Number.isFinite(peadAbsorptionRaw.share30Of90Pct)
              ? (peadAbsorptionRaw.share30Of90Pct as number)
              : null,
          n: peadAbsorptionRaw.n as number,
        }
      : null;

  const crossSectionalRaw = input.crossSectionalCenter ?? null;
  const crossSectionalCenter =
    crossSectionalRaw !== null &&
    typeof crossSectionalRaw === "object" &&
    Number.isFinite(crossSectionalRaw.marketMedianPct) &&
    Number.isFinite(crossSectionalRaw.marketAnchorPct) &&
    Number.isFinite(crossSectionalRaw.n) &&
    crossSectionalRaw.n >= CROSS_SECTIONAL_MIN_NAMES
      ? {
          marketMedianPct: crossSectionalRaw.marketMedianPct as number,
          marketAnchorPct: crossSectionalRaw.marketAnchorPct as number,
          n: crossSectionalRaw.n as number,
        }
      : null;

  const hurstExponent = nn(input.hurstExponent ?? null);

  const monteCarloEnabled = input.monteCarloEnabled === true;

  const drawdownCohortP90PctRaw = nn(input.drawdownCohortP90Pct ?? null);
  const drawdownCohortP90Pct =
    drawdownCohortP90PctRaw !== null && drawdownCohortP90PctRaw > 0 ? drawdownCohortP90PctRaw : null;

  const isotonicRawEcho = input.isotonicRecalibration ?? null;
  const isotonicKnotsOk =
    Array.isArray(isotonicRawEcho?.knots) &&
    (isotonicRawEcho!.knots as unknown[]).every((v) => typeof v === "number" && Number.isFinite(v));
  const isotonicValuesOk =
    Array.isArray(isotonicRawEcho?.values) &&
    (isotonicRawEcho!.values as unknown[]).every((v) => typeof v === "number" && Number.isFinite(v));
  const isotonicEchoFit: IsotonicFit | null =
    isotonicRawEcho !== null &&
    isotonicKnotsOk &&
    isotonicValuesOk &&
    (isotonicRawEcho!.knots as number[]).length >= 2 &&
    (isotonicRawEcho!.knots as number[]).length === (isotonicRawEcho!.values as number[]).length &&
    (isotonicRawEcho!.knots as number[]).every((k, i) => i === 0 || k >= (isotonicRawEcho!.knots as number[])[i - 1]!) &&
    (isotonicRawEcho!.values as number[]).every((v, i) => i === 0 || v >= (isotonicRawEcho!.values as number[])[i - 1]!) &&
    typeof isotonicRawEcho!.n === "number" &&
    Number.isFinite(isotonicRawEcho!.n) &&
    isotonicRawEcho!.n >= ISOTONIC_MIN_SAMPLES
      ? {
          n: isotonicRawEcho!.n,
          knots: isotonicRawEcho!.knots as number[],
          values: isotonicRawEcho!.values as number[],
          shrinkWeight: isotonicRawEcho!.n / (isotonicRawEcho!.n + ISOTONIC_SHRINK_K),
          factors: [],
        }
      : null;

  const momentumScore = nn(input.momentumScore ?? null);
  const sentimentScorePct = nn(input.sentimentScorePct ?? null);

  const residualMomentumRaw = input.residualMomentumMonthly ?? null;
  const residualMomentumMonthly =
    residualMomentumRaw !== null &&
    typeof residualMomentumRaw === "object" &&
    Array.isArray(residualMomentumRaw.stockMonthlyReturnsPct) &&
    Array.isArray(residualMomentumRaw.indexMonthlyReturnsPct)
      ? residualMomentumRaw
      : null;

  const disagreementBandMultiplierRaw = nn(input.disagreementBandMultiplier ?? null);
  const disagreementBandMultiplier =
    disagreementBandMultiplierRaw !== null && disagreementBandMultiplierRaw > 1 + 1e-9
      ? disagreementBandMultiplierRaw
      : null;

  const institutionalTrendPp = nn(input.institutionalTrendPp ?? null);
  const creditRatingTiltPct = nn(input.creditRatingTiltPct ?? null);
  const nextResultsInDays = nn(input.nextResultsInDays ?? null);

  const tripwireTriggeredCount = nn(input.tripwireTriggeredCount ?? null);
  const tripwirePledgeTriggered = input.tripwirePledgeTriggered === true;
  const tripwireInputsPresent =
    tripwireTriggeredCount !== null || input.tripwirePledgeTriggered != null;
  const honestyGrade = input.honestyGrade ?? null;
  const disagreementVerdict =
    typeof input.disagreementVerdict === "string" ? input.disagreementVerdict : null;
  const earningsVolatilityPct = nn(input.earningsVolatilityPct ?? null);
  const niftyRealizedVolPct = nn(input.niftyRealizedVolPct ?? null);
  const liquidityTier = input.liquidityTier ?? null;
  const daysToNextResults = nn(input.daysToNextResults ?? null);

  const confidenceBlendRaw = input.confidenceBlend ?? null;
  const confidenceBlend =
    confidenceBlendRaw !== null && typeof confidenceBlendRaw === "object"
      ? {
          bucket:
            typeof confidenceBlendRaw.bucket === "string" && confidenceBlendRaw.bucket.length > 0
              ? confidenceBlendRaw.bucket.slice(0, 80)
              : "",
          hitRatePct: nn(confidenceBlendRaw.hitRatePct),
          n: nn(confidenceBlendRaw.n),
        }
      : null;

  const bandEmpiricalMultiplier = nn(input.bandEmpiricalMultiplier ?? null);
  const bandEmpiricalEngaged =
    bandEmpiricalMultiplier !== null && Math.abs(bandEmpiricalMultiplier - 1) > 1e-9;

  const bandLedgerContextRaw = input.bandLedgerContext ?? null;
  const bandLedgerContext =
    bandLedgerContextRaw !== null &&
    typeof bandLedgerContextRaw === "object" &&
    Number.isFinite(bandLedgerContextRaw.gradedRows) &&
    bandLedgerContextRaw.gradedRows >= 0
      ? {
          gradedRows: Math.floor(bandLedgerContextRaw.gradedRows),
          pooledRmsePct: nn(bandLedgerContextRaw.pooledRmsePct ?? null),
          currentRegime:
            typeof bandLedgerContextRaw.currentRegime === "string" && bandLedgerContextRaw.currentRegime.length > 0
              ? bandLedgerContextRaw.currentRegime
              : null,
          regimeBlocks: Array.isArray(bandLedgerContextRaw.regimeBlocks)
            ? bandLedgerContextRaw.regimeBlocks
                .filter(
                  (b): b is { regime: string; n: number; rmsePct: number | null } =>
                    b !== null && typeof b === "object" && typeof (b as { regime?: unknown }).regime === "string",
                )
                .map((b) => ({
                  regime: b.regime,
                  n: Number.isFinite(b.n) ? Math.floor(b.n) : 0,
                  rmsePct: nn(b.rmsePct ?? null),
                }))
            : [],
        }
      : null;
  const bandInputsPresent =
    honestyGrade !== null ||
    disagreementVerdict !== null ||
    earningsVolatilityPct !== null ||
    niftyRealizedVolPct !== null ||
    liquidityTier !== null ||
    daysToNextResults !== null ||

    bandEmpiricalEngaged ||

    garchVolPct !== null ||

    disagreementBandMultiplier !== null ||

    bandLedgerContext !== null;

  const eventBaseRatesRaw = input.eventBaseRates ?? null;
  const eventBaseRates =
    eventBaseRatesRaw !== null && typeof eventBaseRatesRaw === "object" ? eventBaseRatesRaw : null;
  const rateOf = (
    r?: { medianExcess90dPct: number; n: number } | null,
  ): { medianExcess90dPct: number; n: number } | null =>
    r != null && Number.isFinite(r.medianExcess90dPct) && Number.isFinite(r.n) && r.n > 0 ? r : null;
  const insiderBuyRate = rateOf(eventBaseRates?.insiderBuy);
  const insiderSellRate = rateOf(eventBaseRates?.insiderSell);
  const orderWinRate = rateOf(eventBaseRates?.orderWin);
  const corporateActionRate = rateOf(eventBaseRates?.corporateAction);
  const impliedGrowthPct = nn(input.impliedGrowthPct ?? null);
  const peadLastSueZ = nn(input.peadLastSueZ ?? null);

  const consensusSueZ = nn(input.consensusSueZ ?? null);

  const marginHistoryList = Array.isArray(input.marginHistoryPct)
    ? input.marginHistoryPct.filter((m) => typeof m === "number" && Number.isFinite(m))
    : [];
  const marginHistoryPct = marginHistoryList.length > 0 ? marginHistoryList : null;
  const biasOffsetPct = nn(input.biasOffsetPct ?? null);
  const consensusTiltSuppressed = input.consensusTiltSuppressed === true;
  const dividendYieldPct = nn(input.dividendYieldPct ?? null);

  const growthOverrideRaw = input.driverOverrides?.fundamentalsRatePct ?? null;
  const growthOverride =
    growthOverrideRaw !== null && Number.isFinite(growthOverrideRaw) ? growthOverrideRaw : null;
  const exitPeOverrideRaw = input.driverOverrides?.exitPe ?? null;
  const exitPeOverride =
    exitPeOverrideRaw !== null && Number.isFinite(exitPeOverrideRaw) && exitPeOverrideRaw > 0
      ? exitPeOverrideRaw
      : null;

  const assumptions: string[] = [];

  const peForGap = exitPeOverride !== null ? exitPeOverride : pe;
  const gapBasis: "pb" | "pe" | null =
    isFinancial && pb !== null && sectorMedianPb !== null && pb > 0 && sectorMedianPb > 0 && exitPeOverride === null
      ? "pb"
      : peForGap !== null && sectorMedianPe !== null && peForGap > 0 && sectorMedianPe > 0
        ? "pe"
        : null;
  const gapRaw =
    gapBasis === "pb"
      ? safeDiv(sectorMedianPb! - pb!, pb!)
      : gapBasis === "pe"
        ? safeDiv(sectorMedianPe! - peForGap!, peForGap!)
        : null;
  const valuationGapPct = gapRaw === null ? null : gapRaw * 100;

  const earningsDamped = earnings === null ? null : dampRealizedGrowthPct(earnings, sectorMedianGrowth);
  const revenueDamped = revenue === null ? null : dampRealizedGrowthPct(revenue, sectorMedianGrowth);
  const growthItems: Array<{ w: number; v: number }> = [];
  if (earningsDamped !== null) growthItems.push({ w: 60, v: earningsDamped });
  if (revenueDamped !== null) growthItems.push({ w: 40, v: revenueDamped });
  const histBlend = weightedAvg(growthItems);

  if (histBlend === null && consensus === null && growthOverride === null) {
    return {
      ticker: input.ticker,
      generatedAt: "",
      usable: false,
      insufficientReason:
        "Earnings CAGR, revenue CAGR and the analyst consensus forward growth are all unavailable — no fundamentals-driven forward path can be computed (never fabricated).",
      confidence: "LOW",
      assumptions: [
        "Projection refused: earnings CAGR, revenue CAGR and analyst consensus growth all missing — there is no defensible growth base to compound (the terminal never fabricates a drift).",
        ...(valuationGapPct !== null
          ? [`P/E vs sector median gap ${pct(valuationGapPct)}% observed — but a valuation gap alone cannot drive a 12-month path.`]
          : []),
      ],
      fundamentalsRatePct: null,
      valuationGapPct,
      factorContributions: [],
      months: [],
      swing: null,
      disclaimer: FORWARD_PREDICTION_DISCLAIMER,
    };
  }

  const consensusBlendWeight = 40;
  const historyBlendWeight = 60;
  const growthBaseParts: Array<{ w: number; v: number }> = [];
  if (histBlend !== null) growthBaseParts.push({ w: historyBlendWeight, v: histBlend });
  if (consensusAnchor !== null) growthBaseParts.push({ w: consensusBlendWeight, v: consensusAnchor });
  const rawBlend = weightedAvg(growthBaseParts) as number;

  const fundamentalsRatePct =
    growthOverride !== null ? clamp(growthOverride, -25, 35) : clamp(rawBlend, -25, 35);
  if (growthOverride !== null) {
    assumptions.push(
      `WHAT-IF: growth base overridden to ${pct(fundamentalsRatePct)}%/yr (engine blend would be ${pct(rawBlend)}%/yr)${
        fundamentalsRatePct !== growthOverride
          ? ` — override ${pct(growthOverride)}% clamped to [−25, +35]`
          : ""
      } — this is the user's scenario, not the engine's call; it is not stored unless SAVED deliberately`,
    );
  }
  assumptions.push(
    earnings !== null
      ? `Earnings CAGR ${pct(earnings)}%/yr — 60% weight in the growth blend, compounded monthly`
      : `Earnings CAGR unavailable — growth blend runs on revenue alone (100% weight, single-input estimate)`,
    revenue !== null
      ? `Revenue CAGR ${pct(revenue)}%/yr — 40% weight in the growth blend`
      : `Revenue CAGR unavailable — growth blend runs on earnings alone (100% weight, single-input estimate)`,
  );
  if (consensusAnchor !== null) {
    assumptions.push(
      histBlend === null
        ? `Analyst consensus forward growth ${pct(consensusAnchor)}%/yr${consensusY2 !== null ? " (two-year anchor: next-FY + FY+2 consensus averaged)" : " (next-FY EPS, latest snapshot)"} — carries the growth base ALONE (no CAGR history stored; single forward estimate, LOW confidence)`
        : `Analyst consensus forward growth ${pct(consensusAnchor)}%/yr${consensusY2 !== null ? " (two-year anchor: next-FY + FY+2 consensus averaged)" : " (next-FY EPS, latest snapshot)"} — ${fmt(consensusBlendWeight, 0)}% weight in the growth blend (the forward-looking anchor: analysts project the next 12 months, realized CAGR anchors the long run)`,
    );

    if (growthPosterior !== null) {
      const w = growthPosterior.weights;
      assumptions.push(
        `HIERARCHICAL GROWTH POSTERIOR: the consensus anchor is shrunk market → sector → stock (${Math.round(w.stock * 100)}% stock · ${Math.round(w.sector * 100)}% sector · ${Math.round(w.market * 100)}% market weights — thin analyst coverage leans on the sector crowd, a thin sector on the market)${consensusFwdRaw !== null && growthPosterior.meanPct !== consensusFwdRaw ? `: the raw next-FY consensus ${pct(consensusFwdRaw)}%/yr → the posterior anchor ${pct(growthPosterior.meanPct)}%/yr` : ""}${growthPosterior.sdPct !== null ? ` — anchor uncertainty ±${fmt(growthPosterior.sdPct, 1)}%/yr widens the readout's band` : " (no spread measured yet — no band widening)"}`,
      );
    }
    if (consensusAnchor !== consensusAnchorY1) {
      assumptions.push(
        consensusY2 !== null
          ? `Consensus forward growth ${pct(consensusAnchorY1)}%${kalmanConsensusGrowthPct !== null ? " (the Kalman-smoothed Y1 leg)" : ""} averaged with FY+2 ${pct(consensusY2)}% → anchor ${pct(consensusAnchor)}% (each year clamped to [−60, +80]% — single-year estimates beyond the band are junk-grade for a 12-month drift, never compounded raw)`
          : `Consensus forward growth ${pct(consensusAnchorY1)}% clamped to ${pct(consensusAnchor)}% — a single-year estimate beyond [−60, +80]% is junk-grade for a 12-month drift, never compounded raw`,
      );
    }
  }

  if (kalmanConsensusGrowthPct !== null) {
    assumptions.push(
      consensusFwdRaw !== null
        ? `KALMAN-SMOOTHED CONSENSUS: the raw latest snapshot reads ${pct(consensusFwdRaw)}%/yr; the Kalman-filtered trajectory estimate is ${pct(kalmanConsensusGrowthPct)}%/yr (the minimum-variance posterior over ≥ 3 analyst snapshots — revisions are signal + noise, the filter separates them: a one-shot spike barely moves it, a 3-snapshot trend moves it decisively) — the smoothed estimate replaces the raw snapshot as the forward anchor's Y1 leg inside the SAME 40% growth-base blend`
        : `KALMAN-SMOOTHED CONSENSUS: the Kalman-filtered trajectory estimate is ${pct(kalmanConsensusGrowthPct)}%/yr (the minimum-variance posterior over ≥ 3 analyst snapshots — revisions are signal + noise, the filter separates them) — it carries the forward anchor's Y1 leg (no raw latest snapshot quoted)`,
    );
  }

  const dampedGrowthLegs = [
    earnings !== null && earningsDamped !== earnings
      ? `earnings ${pct(earnings)}% → ${pct(earningsDamped)}%`
      : null,
    revenue !== null && revenueDamped !== revenue
      ? `revenue ${pct(revenue)}% → ${pct(revenueDamped)}%`
      : null,
  ].filter((s): s is string => s !== null);
  if (sectorMedianGrowth !== null && dampedGrowthLegs.length > 0) {
    assumptions.push(
      `GROWTH MEAN-REVERSION (Chan-Karceski-Lakonishok): sector median growth ${fmt(sectorMedianGrowth)}%/yr — ${dampedGrowthLegs.join(", ")} before the blend (extremes damped toward the sector's typical growth: ×0.75 of the deviation within 10pp, ×0.60 beyond 20pp — the future is never kind to extrapolation; the raw numbers stay visible here)`,
    );
  }
  if (fundamentalsRatePct !== rawBlend && growthOverride === null) {
    assumptions.push(
      `Growth blend ${pct(rawBlend)}%/yr clamped to ${pct(fundamentalsRatePct)}%/yr — extrapolating beyond [−25, +35]/yr is not defensible`
    );
  }

  const cyclePosition =
    marginHistoryPct !== null
      ? computeCyclePosition({
          marginHistoryPct,
          growthBasePct: fundamentalsRatePct,
          throughCycleGrowthPct: null,
        })
      : null;
  const cyclePulled =
    cyclePosition !== null &&
    cyclePosition.peakAssumption &&
    growthOverride === null &&
    cyclePosition.adjustedGrowthBasePct !== fundamentalsRatePct;
  const growthBaseEffective = cyclePulled ? cyclePosition.adjustedGrowthBasePct : fundamentalsRatePct;
  if (cyclePulled) {
    assumptions.push(
      `CYCLE NORMALIZATION: ${cyclePosition!.warning} — growth base ${pct(fundamentalsRatePct)}%/yr → ${pct(growthBaseEffective)}%/yr (peak-cycle earnings carried the blend; pulled half the distance, never all of it — the cycle could be structural this time, both numbers stay visible)`,
    );
  } else if (cyclePosition !== null && cyclePosition.peakAssumption && growthOverride !== null) {
    assumptions.push(
      `CYCLE NORMALIZATION: ${cyclePosition.warning} — the WHAT-IF growth override stands; the engine's cycle pull is shown for context only (the user's scenario is never silently re-written)`,
    );
  }

  const clampScale =
    growthOverride === null && fundamentalsRatePct !== rawBlend && rawBlend !== 0
      ? fundamentalsRatePct / rawBlend
      : 1;

  const cycleScale =
    cyclePulled && fundamentalsRatePct !== 0 ? growthBaseEffective / fundamentalsRatePct : 1;
  const partScale = clampScale * cycleScale;

  const histWeightFraction = historyBlendWeight / 100;
  const consWeightFraction = consensusBlendWeight / 100;
  const histPart =
    growthOverride !== null
      ? fundamentalsRatePct
      : histBlend === null
        ? null
        : consensusAnchor === null
          ? growthBaseEffective
          : roundTo(histBlend * histWeightFraction * partScale, 2);
  const consPart =
    growthOverride !== null
      ? null
      : consensusAnchor === null
        ? null
        : histBlend === null
          ? growthBaseEffective
          : roundTo(consensusAnchor * consWeightFraction * partScale, 2);

  const expectationsGap =
    impliedGrowthPct !== null && consensusAnchor !== null
      ? computeExpectationsGap({ impliedGrowthPct, consensusGrowthPct: consensusAnchor })
      : null;
  const expectationsGapTilt = expectationsGap === null ? 0 : expectationsGap.tiltPct;
  if (expectationsGap !== null && Math.abs(expectationsGap.gapPct) >= EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT) {
    assumptions.push(
      `EXPECTATIONS GAP ${pct(expectationsGap.gapPct)}pp: the price already assumes ${fmt(impliedGrowthPct)}%/yr growth (reverse-DCF) vs the analyst consensus ${fmt(consensusAnchor)}%/yr — ${expectationsGap.label} → ${pct(expectationsGap.tiltPct)}%/yr tilt (−gap × 0.25, capped ±6%/yr)`
    );
  }

  const regimeMult = input.regimeMultipliers ?? null;
  const iiClamped = iiScore === null ? null : clamp(iiScore, 0, 100);
  const qualityClamped = qualityScore === null ? null : clamp(qualityScore, 0, 100);
  const iiTilt =
    iiClamped === null ? 0 : ((iiClamped - 50) / 50) * 6 * (regimeMult ? regimeMult.quality : 1);
  const qualityTilt =
    qualityClamped === null ? 0 : ((qualityClamped - 50) / 50) * 4 * (regimeMult ? regimeMult.quality : 1);
  if (iiClamped !== null) {
    assumptions.push(
      `Defensive Strength score ${fmt(iiClamped, 0)}/100 → ${pct(iiTilt)}%/yr quality tilt ((score−50)/50 × 6)`
    );
  }
  if (qualityClamped !== null) {
    assumptions.push(
      `Business quality score ${fmt(qualityClamped, 0)}/100 → ${pct(qualityTilt)}%/yr tilt ((score−50)/50 × 4)`
    );
  }

  const orderCalibration =
    orderMomentumPct === null
      ? null
      : calibrateEventTilt({
          kind: "order-win",
          priorPct: 0.5,
          medianExcess90dPct: orderWinRate?.medianExcess90dPct ?? null,
          n: orderWinRate?.n ?? null,
        });
  const orderCoefficient = orderCalibration?.tiltPct ?? 0.5;
  const orderTerm = orderMomentumPct === null ? 0 : clamp(orderMomentumPct * orderCoefficient, -10, 15);
  if (orderMomentumPct !== null) {
    assumptions.push(
      `Order momentum: ${orderWins12m !== null ? `${fmt(orderWins12m, 0)} wins tracked in 12m, ` : ""}estimated ${pct(orderMomentumPct)}%/yr revenue uplift × ${fmt(orderCoefficient, 2)} weight → ${pct(orderTerm)}%/yr (order wins are lumpy — never full weight, capped [−10, +15])${orderCalibration !== null ? ` — coefficient calibrated: ${orderCalibration.note}` : ""}`
    );
  }

  const trendTerm = scoreTrendPct === null ? 0 : clamp(scoreTrendPct * 0.1, -5, 5);
  if (scoreTrendPct !== null) {
    assumptions.push(
      `II-score trend ${pct(scoreTrendPct)}% vs ~1y-old snapshot × 0.1 → ${pct(trendTerm)}%/yr (capped ±5%/yr)`
    );
  }

  const earningsYieldPct = peForGap !== null && peForGap > 0 ? 100 / peForGap : null;
  const riskFreeSpreadPp =
    earningsYieldPct !== null && gsecYieldPct !== null ? earningsYieldPct - gsecYieldPct : null;
  const valuationLensMultiplier =
    riskFreeSpreadPp === null
      ? 1
      : riskFreeSpreadPp < 0
        ? 1.25
        : riskFreeSpreadPp >= 5
          ? 0.85
          : 1;

  const ouReversionFractionOfInput =
    ouHalfLifeYears === null ? null : ouReversionFraction(ouHalfLifeYears, 1);
  const valuationReversionFraction = ouReversionFractionOfInput ?? 0.5;
  const valuationTermRaw =
    valuationGapPct === null ? 0 : clamp(valuationGapPct * valuationReversionFraction * valuationLensMultiplier, -12, 12);

  const valuationTerm = valuationTermRaw * (regimeMult ? regimeMult.valuation : 1);

  const reversionPhrase =
    ouReversionFractionOfInput !== null
      ? `mean-reversion at the measured OU speed (half-life ${fmt(ouHalfLifeYears)}y → ${fmt(valuationReversionFraction * 100, 2)}% of the gap closes in 12m${ouHalfLifeSource !== null ? ` · ${ouHalfLifeSource}` : ""})`
      : "linear mean-reversion over 24m";
  const valuationLensEngaged = valuationGapPct !== null && valuationLensMultiplier !== 1;
  if (valuationGapPct !== null) {
    assumptions.push(
      exitPeOverride !== null
        ? `WHAT-IF exit P/E ${fmt(exitPeOverride)} vs sector median ${fmt(sectorMedianPe)} → gap ${pct(valuationGapPct)}% → ${pct(valuationTerm)}%/yr valuation ${valuationTerm >= 0 ? "tailwind" : "headwind"} (live P/E ${fmt(pe)} not used — the user's exit multiple is; ${reversionPhrase}, capped ±12%/yr${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)}` : ""})`
        : gapBasis === "pb"
          ? `P/B ${fmt(pb)} vs sector median ${fmt(sectorMedianPb)} → gap ${pct(valuationGapPct)}% → ${pct(valuationTerm)}%/yr valuation ${valuationTerm >= 0 ? "tailwind" : "headwind"} (the lender lens: financial companies are valued on P/B, so the mean-reversion runs on the book multiple; ${reversionPhrase}, capped ±12%/yr${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)}` : ""})`
          : `P/E ${fmt(pe)} vs sector median ${fmt(sectorMedianPe)} → gap ${pct(valuationGapPct)}% → ${pct(valuationTerm)}%/yr valuation ${valuationTerm >= 0 ? "tailwind" : "headwind"} (${reversionPhrase}, capped ±12%/yr${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)}` : ""})`
    );
  } else if (exitPeOverride !== null && sectorMedianPe === null) {
    assumptions.push(
      `WHAT-IF exit P/E ${fmt(exitPeOverride)} overridden — but no sector median stored, so the valuation term stays absent (the gap needs both legs; the override alone cannot drive it)`
    );
  } else if (pe !== null || sectorMedianPe !== null) {
    assumptions.push(
      "P/E or sector median unavailable — no valuation mean-reversion term (the estimate stays valuation-blind)"
    );
  }

  if (valuationLensEngaged) {
    assumptions.push(
      `RISK-FREE LENS (cross-asset sanity): earnings yield ${fmt(earningsYieldPct)}% (P/E ${fmt(peForGap)}) vs the 10Y G-sec ${fmt(gsecYieldPct)}% → spread ${pct(riskFreeSpreadPp)}pp — ${riskFreeSpreadPp! < 0 ? "equities competing-and-losing: the valuation mean-reversion pull STRENGTHENED ×1.25 (a price that loses the cross-asset contest must close its gap to fair value faster)" : "equities comfortably out-earn bonds: the pull RELAXED ×0.85 (the market is paying you to wait for the reversion)"} (the ±12%/yr cap stays the outer bound)`
    );
  }

  if (ouHalfLifeYears !== null) {
    assumptions.push(
      `OU reversion speed: the stock's own yearly P/E history (AR(1) fit — the Ornstein–Uhlenbeck twin) says the valuation gap's half-life is ${fmt(ouHalfLifeYears)}y — ${fmt(valuationReversionFraction * 100, 2)}% of the gap closes in 12 months (1 − 2^(−1/HL): the historical 50%/yr constant was exactly the HL = 1y special case; half-life 6m → 87% closed, half-life 3y → 21% — mean-reversion speed is the difference between cigar butts and compounders, and it is a MEASUREMENT, not an opinion)`,
    );
  }

  if (rocePct !== null) {
    assumptions.push(`Latest ROCE ${fmt(rocePct)}% — capital-efficiency context (shown, not a drift term)`);
  }

  const hurstMeanReverting = persistenceVerdict(hurstExponent) === "MEAN-REVERTING";
  const hurstDamp = hurstMeanReverting ? HURST_MOMENTUM_DAMP : 1;

  const technicalTilt =
    technicalMomentumPct === null
      ? 0
      : clamp(technicalMomentumPct, -5, 5) * hurstDamp * (regimeMult ? regimeMult.technical : 1);
  if (technicalMomentumPct !== null) {
    assumptions.push(
      `Technical momentum ${pct(technicalMomentumPct)}% (price vs 50-day SMA from stored closes) → ${pct(technicalTilt)}%/yr tilt (clamped ±5%/yr before any regime-conditional multiplier — technicals time entries, they never dominate fundamentals)${hurstMeanReverting ? ` · Hurst-damped ×${fmt(HURST_MOMENTUM_DAMP, 2)}` : ""}`
    );
  }

  const insiderQualityTilt =
    insiderSignalQuality === null ? null : clamp(insiderSignalQuality * 1.5, -4, 4);
  const insiderCalibration =
    insiderQualityTilt !== null || insiderNetPct === null
      ? null
      : calibrateEventTilt({
          kind: insiderNetPct >= 0 ? "insider-buy" : "insider-sell",
          priorPct: insiderNetPct >= 0 ? 4 : -4,
          medianExcess90dPct: (insiderNetPct >= 0 ? insiderBuyRate : insiderSellRate)?.medianExcess90dPct ?? null,
          n: (insiderNetPct >= 0 ? insiderBuyRate : insiderSellRate)?.n ?? null,
        });
  let insiderTilt: number;
  if (insiderQualityTilt !== null) {
    insiderTilt = insiderQualityTilt;
  } else if (insiderNetPct === null) {
    insiderTilt = 0;
  } else if (insiderCalibration === null) {
    insiderTilt = clamp(insiderNetPct, -4, 4);
  } else {
    const v = insiderCalibration.tiltPct;
    const sameDirection = (insiderNetPct >= 0 && v >= 0) || (insiderNetPct < 0 && v <= 0);
    insiderTilt = sameDirection
      ? insiderNetPct >= 0
        ? Math.min(insiderNetPct, v)
        : Math.max(insiderNetPct, v)
      : v;
  }
  if (insiderQualityTilt !== null) {
    assumptions.push(
      `Insider signal quality ${insiderSignalQuality! > 0 ? "+" : ""}${insiderSignalQuality!.toFixed(2)} of ±3 (each SAST trade graded STRONG/MODERATE/ROUTINE/WARNING by size vs the company + cluster buying — the insider-signal-quality engine) → ${pct(insiderTilt)}%/yr tilt (quality × 1.5, capped ±4%/yr — insider quality-weighted: a routine ESOP sell no longer outweighs a large promoter buy)`
    );
  } else if (insiderNetPct !== null) {
    assumptions.push(
      `Promoter/insider net ${insiderNetPct >= 0 ? "buying" : "selling"} ${pct(insiderNetPct)}% of the company (SAST-tracked) → ${pct(insiderTilt)}%/yr tilt (capped ±${fmt(insiderCalibration !== null ? Math.abs(insiderCalibration.tiltPct) : 4)}%/yr — insiders signal, they don't set returns)${insiderCalibration !== null ? ` — ${insiderCalibration.note}` : ""}`
    );
  }

  const blockDealTerm = blockDealTiltPct === null ? 0 : blockDealTiltPct;
  const ratingMomentumTerm = ratingMomentumTiltPct === null ? 0 : ratingMomentumTiltPct;
  const recTrendTerm = recTrendBreadthTiltPct === null ? 0 : recTrendBreadthTiltPct;
  const regulatorDemandTerm = regulatorDemandTiltPct === null ? 0 : regulatorDemandTiltPct;

  const guidanceTerm = guidanceTiltPct === null ? 0 : guidanceTiltPct;
  const fpiSectorTerm = fpiSectorTiltPct === null ? 0 : fpiSectorTiltPct;
  const retailInterestTerm = retailInterestTiltPct === null ? 0 : retailInterestTiltPct;
  if (blockDealTiltPct !== null)
    assumptions.push(
      `Block-deal evidence ${pct(blockDealTiltPct)}%/yr (120-day window: deal premium/discount vs the day close + serial-buyer accumulation + the largest print's direction — the block-deal-tilt engine; negotiated crosses can mislead, cap ±1)`,
    );
  if (ratingMomentumTiltPct !== null)
    assumptions.push(
      `Credit-rating momentum ${pct(ratingMomentumTiltPct)}%/yr (365-day agency actions, recency-weighted streaks, multi-agency conflicts halved — the rating-momentum engine; ratings lag fundamentals, cap ±1)`,
    );
  if (recTrendBreadthTiltPct !== null)
    assumptions.push(
      `Analyst recommendation breadth ${pct(recTrendBreadthTiltPct)}%/yr (latest-vs-prior buy/hold/sell net from Yahoo recommendationTrend — the Round-2 Wave-5 column, cap ±1)`,
    );
  if (regulatorDemandTiltPct !== null)
    assumptions.push(
      `Sector demand (Granger-gated) ${pct(regulatorDemandTiltPct)}%/yr (the stored regulator series earn a tilt ONLY when they statistically lead market returns at p ≤ 0.10 — the regulator-tilts engine, cap ±1.5)`,
    );

  if (guidanceTiltPct !== null)
    assumptions.push(
      `Management guidance (concall) ${pct(guidanceTiltPct)}%/yr (the LATEST dated verified transcript's named-pattern classification — the concall-guidance engine over stored ConcallTranscript rows; management's own claim, not a forecast, cap ±0.75)`,
    );
  if (fpiSectorTiltPct !== null)
    assumptions.push(
      `FPI sector-flow persistence ${pct(fpiSectorTiltPct)}%/yr (NSDL's official fortnightly sector flows, sign-persistence over the last ~6 fortnights — the fpi-flow-tilt engine; positioning, not fundamentals, cap ±1)`,
    );
  if (retailInterestTiltPct !== null)
    assumptions.push(
      `Retail attention (Google Trends) ${pct(retailInterestTiltPct)}%/yr (India's stored daily trending lists — rising vs fading presence over 30d halves; froth-adjacent, cap ±0.75 — the google-trends-tilt engine)`,
    );

  const investorConsensusClamped = investorConsensusScore === null ? null : clamp(investorConsensusScore, 0, 100);
  const investorTiltRaw = investorConsensusClamped === null ? 0 : ((investorConsensusClamped - 50) / 50) * 5;
  const consensusSuppressed = consensusTiltSuppressed && investorConsensusClamped !== null;
  const investorTilt = consensusSuppressed ? 0 : investorTiltRaw;
  if (consensusSuppressed) {
    assumptions.push(
      `Investor-rules consensus ${fmt(investorConsensusClamped as number, 0)}/100 would tilt ${pct(investorTiltRaw)}%/yr — consensus tilt suppressed — masters HARD TO JUDGE (high disagreement): the equal-weight average of widely-split masters is a number about nothing, this prediction refuses to tilt on it`,
    );
  } else if (investorConsensusClamped !== null) {
    assumptions.push(
      `Investor-rules consensus ${fmt(investorConsensusClamped, 0)}/100 (Lynch + Mukherjea, rule-count + evidence-weighted, Bayesian-shrunk) → ${pct(investorTilt)}%/yr tilt ((score−50)/50 × 5)`
    );
  }

  const corporateActionCalibration =
    corporateActionTiltPct === null
      ? null
      : calibrateEventTilt({
          kind: "corporate-action",
          priorPct: corporateActionTiltPct >= 0 ? 2 : -2,
          medianExcess90dPct: corporateActionRate?.medianExcess90dPct ?? null,
          n: corporateActionRate?.n ?? null,
        });
  let corporateActionTilt: number;
  if (corporateActionTiltPct === null) {
    corporateActionTilt = 0;
  } else if (corporateActionCalibration === null) {
    corporateActionTilt = clamp(corporateActionTiltPct, -2, 2);
  } else {
    const v = corporateActionCalibration.tiltPct;
    const sameDirection = (corporateActionTiltPct >= 0 && v >= 0) || (corporateActionTiltPct < 0 && v <= 0);
    corporateActionTilt = sameDirection
      ? corporateActionTiltPct >= 0
        ? Math.min(corporateActionTiltPct, v)
        : Math.max(corporateActionTiltPct, v)
      : v;
  }
  if (corporateActionTiltPct !== null) {
    assumptions.push(
      `Corporate actions ${corporateActionTiltPct >= 0 ? "net RETURNING" : "net RAISING"} capital — buybacks/dividends vs rights ≈ ${pct(corporateActionTiltPct)}% of market cap (last ~6m, corporate-actions tracker) → ${pct(corporateActionTilt)}%/yr tilt (capped ±${fmt(corporateActionCalibration !== null ? Math.abs(corporateActionCalibration.tiltPct) : 2)}%/yr — capital-allocation signal, not a return driver)${corporateActionCalibration !== null ? ` — ${corporateActionCalibration.note}` : ""}`
    );
  }

  const eventTiltCalibration: EventTiltCalibrationRow[] = [];
  if (orderCalibration !== null) {
    eventTiltCalibration.push({ kind: "order-win", priorPct: 0.5, tiltPct: orderCalibration.tiltPct, n: orderCalibration.n, weight: orderCalibration.weight, note: orderCalibration.note });
  }
  if (insiderCalibration !== null) {
    eventTiltCalibration.push({
      kind: (insiderNetPct as number) >= 0 ? "insider-buy" : "insider-sell",
      priorPct: (insiderNetPct as number) >= 0 ? 4 : -4,
      tiltPct: insiderCalibration.tiltPct,
      n: insiderCalibration.n,
      weight: insiderCalibration.weight,
      note: insiderCalibration.note,
    });
  }
  if (corporateActionCalibration !== null) {
    eventTiltCalibration.push({
      kind: "corporate-action",
      priorPct: (corporateActionTiltPct as number) >= 0 ? 2 : -2,
      tiltPct: corporateActionCalibration.tiltPct,
      n: corporateActionCalibration.n,
      weight: corporateActionCalibration.weight,
      note: corporateActionCalibration.note,
    });
  }

  const revisionTilt = revisionTiltPct === null ? 0 : clamp(revisionTiltPct, -2, 2);
  if (revisionTiltPct !== null) {
    assumptions.push(
      `Analyst revisions: ${revisionTilt >= 0 ? "net UPGRADING" : "net DOWNGRADING"} consensus (estimate history) → ${pct(revisionTilt)}%/yr tilt (capped ±2%/yr — "fundamental momentum", works on 1–6m horizons)`
    );
  }

  const regimeTiltRaw = regimeTiltPct === null ? 0 : clamp(regimeTiltPct, -3, 3);
  const regimeTilt =
    markovRegimeExpectedTiltPct === null ? regimeTiltRaw : clamp(markovRegimeExpectedTiltPct, -3, 3);
  if (regimeTiltPct !== null) {
    assumptions.push(
      `Market regime: ${regimeTilt >= 0 ? "supportive" : "adverse"} — FII/DII cash-market window + 10Y G-sec direction → ${pct(regimeTilt)}%/yr tilt (capped ±3%/yr — the market tide, never the stock's own drift${markovRegimeExpectedTiltPct !== null ? "; the expected-over-the-horizon (Markov) value is what drives the drift" : ""})`
    );
  }

  if (regimeTiltPct !== null && markovRegimeExpectedTiltPct !== null) {
    assumptions.push(
      `MARKOV REGIME EXPECTED TILT: today's tilt ${pct(regimeTiltPct)}%/yr fades to ${pct(regimeTilt)}%/yr expected over the horizon (Markov) — the NIFTYBEES 200-SMA regime history's own two-state transition matrix, propagated 12 monthly steps: the expected occupancy of the current state prices how LONG the regime lasts, not just where it is today (a flippy regime fades its tilt honestly; an entrenched one keeps it — the transition matrix IS the forecast)`,
    );
  }

  const frothTilt = frothRegimeTiltPct === null ? 0 : clamp(frothRegimeTiltPct, -3, 0);
  if (frothRegimeTiltPct !== null) {
    assumptions.push(
      `Market froth gauge → ${pct(frothTilt)}%/yr tilt (0…−3, one-sided — froth cools an overheated market, never adds heat; the cycle temperature from 52-week highs/lows breadth, sector concentration and the smallcap−Nifty spread)`
    );
  }

  const vixTilt = vixCoolingTiltPct === null ? 0 : clamp(vixCoolingTiltPct, -VIX_COOLING_CLAMP, 0);
  if (vixCoolingTiltPct !== null) {
    assumptions.push(
      `INDIA VIX ${vixRegime!.zone}${vixRegime!.percentilePct !== null ? ` (${vixRegime!.percentilePct.toFixed(1)}th percentile of its own stored history)` : ""} → ${pct(vixTilt)}%/yr variance-drain cooling (one-sided 0…−1.5: a high-VIX tape raises the σ that drags the geometric path, g ≈ μ − σ²/2; a calm tape is not a tailwind${vixBandMultiplier !== null ? `; the readout's band also widens ×${fmt(vixBandMultiplier, 2)}` : ""})`,
    );
  }

  const curveTilt = curveSectorTiltPct === null ? 0 : clamp(curveSectorTiltPct, -CURVE_SECTOR_TILT_MAX, CURVE_SECTOR_TILT_MAX);
  if (curveSectorTiltPct !== null) {
    assumptions.push(
      `2s10s G-sec curve → ${pct(curveTilt)}%/yr NIM-cycle tilt (capped ±${fmt(CURVE_SECTOR_TILT_MAX, 2)}: the stored 10Y−2Y spread mapped through this name's sector — a steep curve opens the fund-short/lend-long margin, a flat one squeezes it; a slow cycle term for financial names only)`
    );
  }

  const surveillanceTilt = surveillanceTiltPctRaw === null ? 0 : clamp(surveillanceTiltPctRaw, -3, 0);
  if (surveillanceTiltPctRaw !== null) {
    assumptions.push(
      `UNDER EXCHANGE SURVEILLANCE${surveillanceStage ? ` (${surveillanceStage})` : ""} → ${pct(surveillanceTilt)}%/yr penalty (capped [−3, 0] — margin/liquidity restrictions mechanically damp returns; check position limits before acting)`
    );
  }

  const deliveryTilt = deliveryTiltPct === null ? 0 : clamp(deliveryTiltPct, -1.5, 1.0);
  if (deliveryTiltPct !== null) {
    assumptions.push(
      `Delivery % ${deliveryRegime!.verdict}${deliveryRegime!.percentilePct !== null ? ` (${deliveryRegime!.percentilePct.toFixed(0)}th percentile of its own stored delivery history)` : ""} → ${pct(deliveryTilt)}%/yr tilt (capped [−1.5, +1.0] — the NSE took-delivery signal read against the ticker's own history; a fast-flow term inside the ±8%/yr group cap)`
    );
  }

  const seasonalityTilt = seasonalityTiltPct === null ? 0 : seasonalityTiltPct;
  if (seasonalityTiltPct !== null) {
    assumptions.push(
      `Seasonality → ${pct(seasonalityTilt)}%/yr tilt (capped ±${fmt(SEASONALITY_TILT_MAX, 2)} — the current calendar month's own measured mean, halved, from the FDR-gated seasonality atlas over this stock's monthly returns; the weakest signal in the stack, inside the ±8%/yr fast-signal group cap — never a promise, the gate only says the pattern is not noise)`
    );
  }

  const dispersionTilt =
    analystDispersion === null
      ? 0
      : -Math.min(
          (analystDispersion.dispersionPct - ANALYST_DISPERSION_FLOOR_PCT) / ANALYST_DISPERSION_SPAN_PCT,
          1,
        ) * ANALYST_DISPERSION_TILT_MAX;
  if (analystDispersion !== null) {
    assumptions.push(
      `Analyst target dispersion → ${pct(dispersionTilt)}%/yr tilt (the Diether effect: analyst targets span ${fmt(analystDispersion.dispersionPct, 1)}% of their mean${analystDispersion.numAnalysts !== null ? ` across ${Math.round(analystDispersion.numAnalysts)} analysts` : ""} — high disagreement is a measured NEGATIVE forward-return signal; one-sided 0…−${fmt(ANALYST_DISPERSION_TILT_MAX, 2)}, the floor ${ANALYST_DISPERSION_FLOOR_PCT}% and the full tilt at ${ANALYST_DISPERSION_FLOOR_PCT + ANALYST_DISPERSION_SPAN_PCT}% — tight agreement is not a boost; a fast-signal group member)`
    );
  }

  const momentumTiltRaw =
    momentumScore === null ? 0 : clamp(((momentumScore - 50) / 50) * 4, -4, 4) * hurstDamp;

  const momentumTilt = momentumTiltRaw * (regimeMult ? regimeMult.momentum : 1);
  if (momentumScore !== null) {
    assumptions.push(
      `Momentum score ${Math.round(momentumScore)}/100 (12-1 momentum + relative strength + 52-week-high proximity + volume confirmation, from stored closes) → ${pct(momentumTilt)}%/yr tilt (clamped ±4%/yr before any regime-conditional multiplier — the strongest proven India factor, priced as a drift term that never dominates fundamentals)${hurstMeanReverting ? ` · Hurst-damped ×${fmt(HURST_MOMENTUM_DAMP, 2)}` : ""}`,
    );
  }

  if (hurstMeanReverting) {
    assumptions.push(
      `HURST PERSISTENCE: H = ${fmt(hurstExponent, 2)} (< 0.45 — MEAN-REVERTING series, R/S analysis over the stored closes) → the momentum + technical contributions damped ×${fmt(HURST_MOMENTUM_DAMP, 2)} (penalty-first: momentum works BECAUSE prices trend, and a series measured NOT to trend is not traded as if it does — that is a measurement, not a factor opinion; H never boosts a term)`,
    );
  }

  const residualMomentumFit: ResidualMomentumResult | null =
    residualMomentumMonthly === null
      ? null
      : computeResidualMomentum(
          residualMomentumMonthly.stockMonthlyReturnsPct,
          residualMomentumMonthly.indexMonthlyReturnsPct,
        );
  const residualMomentumTilt =
    residualMomentumFit === null || momentumScore === null
      ? 0
      : clamp(residualMomentumFit.volScaled, -1, 1) * 2 * hurstDamp;
  if (residualMomentumFit !== null && momentumScore !== null) {
    assumptions.push(
      `RESIDUAL MOMENTUM (Blitz/Huij/Martens): β̂ ${fmt(residualMomentumFit.beta, 2)} vs the index over ${Math.round(residualMomentumFit.nMonths)} aligned months, idiosyncratic 12−1 drift ${residualMomentumFit.residualSum12m1 >= 0 ? "+" : ""}${fmt(residualMomentumFit.residualSum12m1, 2)}pp at ${fmt(residualMomentumFit.residualVol, 2)}pp monthly vol → volScaled ${fmt(residualMomentumFit.volScaled, 4)} → ${pct(residualMomentumTilt)}%/yr qualifier on the momentum factor (clamp(volScaled, −1, 1) × 2, Hurst-damped with the momentum family${hurstMeanReverting ? ` ×${fmt(HURST_MOMENTUM_DAMP, 2)}` : ""} — the residual stream keeps ~ the momentum premium at roughly half its crash risk: positive idiosyncratic drift CONFIRMS the momentum tilt, negative DAMPENS it; the market-timing bet raw momentum never meant to make is stripped out)`,
    );
  }

  const sentimentTilt =
    sentimentScorePct === null ? 0 : clamp((sentimentScorePct / 100) * 3, -3, 3);
  if (sentimentScorePct !== null) {
    assumptions.push(
      `News sentiment ${Math.round(sentimentScorePct)}/100 (AI-scored stored announcements, fresh snapshot) → ${pct(sentimentTilt)}%/yr tilt (capped ±3%/yr — an ESTIMATE from LLM news scoring, never a fundamentals substitute)`,
    );
  }

  const institutionalTilt =
    institutionalTrendPp === null ? 0 : clamp(institutionalTrendPp, -2, 2);
  if (institutionalTrendPp !== null) {
    assumptions.push(
      `Institutional ownership ${institutionalTrendPp >= 0 ? "ACCUMULATING" : "REDUCING"} — FII+DII holding ${fmt(institutionalTrendPp, 1)}pp over the latest quarterly filings → ${pct(institutionalTilt)}%/yr tilt (capped ±2%/yr — big-money conviction from the mandatory shareholding disclosures)`,
    );
  }

  const creditRatingTilt =
    creditRatingTiltPct === null ? 0 : clamp(creditRatingTiltPct, -2, 1);
  if (creditRatingTiltPct !== null) {
    assumptions.push(
      `Credit-rating action: recent ${creditRatingTiltPct < 0 ? "DOWNGRADE" : "UPGRADE"} on the rating-agency watch → ${pct(creditRatingTilt)}%/yr tilt (capped [−2, +1] — penalty-first: downgrades are the documented stronger signal)`,
    );
  }

  if (nextResultsInDays !== null && nextResultsInDays >= 0) {
    assumptions.push(
      `EVENT RISK: results expected within ${Math.round(nextResultsInDays)} day(s) (stored earnings calendar) — near-term bands carry event risk until the results are out`,
    );
  }

  const peadEffect =
    daysToNextResults !== null || peadLastSueZ !== null || (peadSueHistory !== null && peadSueHistory.length > 0)
      ? computePeadEffect({
          daysToNextResults,
          lastSueZ: peadLastSueZ,

          ...(peadSueHistory !== null && peadSueHistory.length > 0 ? { sueHistory: peadSueHistory } : {}),
          ...(peadAbsorption !== null ? { absorption: peadAbsorption } : {}),

          ...(consensusSueZ !== null ? { sueZConsensus: consensusSueZ } : {}),
        })
      : null;
  const peadEffectiveZ = peadEffect === null ? null : (peadEffect.effectiveSueZ ?? null);
  const peadTilt =
    peadEffect === null || (peadLastSueZ === null && peadEffectiveZ === null)
      ? 0
      : peadEffect.driftTiltPct;
  if (peadEffect !== null) {
    for (const peadNote of peadEffect.notes) assumptions.push(peadNote);
  }

  const peadAbsorptionScale = peadEffect !== null ? (peadEffect.absorptionScale ?? null) : null;
  const peadRowZ = peadLastSueZ ?? peadEffectiveZ;
  const peadRowContribution =
    peadEffect !== null && peadRowZ !== null ? peadEffect.driftTiltPct : null;
  const peadRowNote =
    peadEffect === null || peadRowZ === null
      ? "no stored quarterly SUE yet — event-risk bands only (the drift term starts once a quarterly surprise is measured)"
      : peadSueHistory !== null && peadSueHistory.length > 1 && peadEffectiveZ !== null
        ? `SUE-z trend (last ${peadSueHistory.length} surprises, newest-heaviest 3/2/1 weights → effective ${peadEffectiveZ > 0 ? "+" : ""}${fmt(peadEffectiveZ, 2)}σ${peadAbsorptionScale !== null ? `, absorption-scaled ×${fmt(peadAbsorptionScale, 2)}` : ""}) → ${pct(peadEffect.driftTiltPct)}%/yr (× 0.5 per effective σ, capped ±2 — prices under-react to earnings surprises and drift in the surprise's direction; the drift persists when surprises REPEAT)`
        : `last quarterly surprise ${peadRowZ > 0 ? "+" : ""}${fmt(peadRowZ, 1)}σ → ${pct(peadEffect.driftTiltPct)}%/yr (× 0.5 per σ, capped ±2 — prices under-react to earnings surprises and drift in the surprise's direction)`;

  const factorContributionsBase: FactorContribution[] = [
    {
      factor:
        growthOverride !== null
          ? "Growth base — WHAT-IF override (user's assumption)"
          : "Growth base — earnings + revenue CAGR (realized history)",
      source:
        growthOverride !== null
          ? "WHAT-IF driver override (not the engine's measurement)"
          : "Annual statements (screener.in + deep history)",
      contributionPct: histPart,
      note:
        growthOverride !== null
          ? `growth base set to ${pct(fundamentalsRatePct)}%/yr by the user (engine blend would be ${pct(rawBlend)}%/yr; override clamped to [−25, +35]) — a scenario, not the engine's call`
          : histBlend === null
            ? "no CAGR history stored — the growth base runs on the analyst consensus alone"
            : `Earnings ${pct(earnings)}%/yr (60%) · revenue ${pct(revenue)}%/yr (40%)${consensus !== null ? ` · history keeps ${fmt(historyBlendWeight, 0)}% of the growth base (the consensus takes ${fmt(consensusBlendWeight, 0)}%)` : ""}${
                sectorMedianGrowth !== null && dampedGrowthLegs.length > 0
                  ? ` · CKL-damped toward the sector median growth ${fmt(sectorMedianGrowth)}%/yr (${dampedGrowthLegs.join(", ")} before the blend)`
                  : ""
              }, blend clamped to [−25, +35]/yr${
                cyclePulled
                  ? ` · cycle-normalized ${pct(fundamentalsRatePct)} → ${pct(growthBaseEffective)}%/yr (peak margins — pulled 50% toward the through-cycle rate)`
                  : ""
              }`,
    },
    {
      factor: "Growth base — analyst consensus forward growth",
      source: "Analyst-estimates engine (Yahoo consensus snapshot, latest fetch)",
      contributionPct: consPart,
      note:
        growthOverride !== null
          ? "not used — the WHAT-IF override replaces the engine's entire growth base"
          : consensus === null
            ? "no consensus snapshot stored — realized history alone carries the growth base"
            : histBlend === null
              ? `next-FY EPS growth ${pct(consensus)}%/yr — carries the growth base ALONE (single forward estimate${consensus !== consensusFwdRaw ? `; raw ${pct(consensusFwdRaw)}% clamped to [−60, +80]` : ""})`
              : `next-FY EPS growth ${pct(consensus)}%/yr × ${fmt(consensusBlendWeight, 0)}% weight — the forward-looking anchor${consensus !== consensusFwdRaw ? ` (raw ${pct(consensusFwdRaw)}% clamped to [−60, +80])` : ""}${kalmanConsensusGrowthPct !== null ? ` · Kalman-smoothed: the raw snapshot ${pct(consensusFwdRaw)}%/yr → the filtered trajectory ${pct(kalmanConsensusGrowthPct)}%/yr (the smoothed estimate carries the Y1 leg)` : ""}`,
    },

    ...(impliedGrowthPct !== null
      ? [
          {
            factor: "Expectations gap (reverse-DCF)",
            source: "Reverse-DCF solver (dcf.ts buildReverseDcf g*) vs the analyst-consensus anchor (10-b A3)",
            contributionPct: expectationsGap === null ? null : expectationsGap.tiltPct,
            note:
              expectationsGap === null
                ? `implied growth ${fmt(impliedGrowthPct)}%/yr available but no consensus anchor stored — the gap needs both legs (no term)`
                : `price implies ${fmt(impliedGrowthPct)}%/yr vs consensus ${fmt(consensusAnchor)}%/yr → gap ${pct(expectationsGap.gapPct)}pp (${expectationsGap.label}) → ${pct(expectationsGap.tiltPct)}%/yr (−gap × 0.25, capped ±6)`,
          } as FactorContribution,
        ]
      : []),
    {
      factor: "Quality — Defensive Strength score",
      source: "II-score engine (financial strength, earnings stability, cash, valuation, dividends)",
      contributionPct: iiClamped === null ? null : iiTilt,
      note: iiClamped === null ? "score unavailable — no tilt" : `score ${fmt(iiClamped, 0)}/100 → (score−50)/50 × 6`,
    },
    {
      factor: "Quality — business quality score",
      source: "BQ engine (growth, ROCE/ROIC, cash, margins, moat, management)",
      contributionPct: qualityClamped === null ? null : qualityTilt,
      note: qualityClamped === null ? "score unavailable — no tilt" : `score ${fmt(qualityClamped, 0)}/100 → (score−50)/50 × 4`,
    },

    {
      factor: "Orders — tracked order wins",
      source: "Order-tracker engine (announcements, verified extractions)",
      contributionPct: orderMomentumPct === null ? null : orderTerm,
      note: orderMomentumPct === null ? "no order wins tracked in 12m — no term" : `${fmt(orderWins12m, 0)} wins · est. ${pct(orderMomentumPct)}%/yr uplift × ${fmt(orderCoefficient, 2)} (lumpy — never full weight, capped [−10, +15])${orderCalibration !== null ? ` — calibrated: ${orderCalibration.note}` : ""}`,
    },
    {
      factor: "Score trend — improving vs deteriorating",
      source: "Score-snapshot history (stored daily)",
      contributionPct: scoreTrendPct === null ? null : trendTerm,
      note: scoreTrendPct === null ? "fewer than 2 snapshots — no trend" : `II-score ${pct(scoreTrendPct)}% vs ~1y ago × 0.1 (capped ±5)`,
    },
    {
      factor:
        exitPeOverride !== null
          ? "Valuation — WHAT-IF exit P/E vs sector median"
          : "Valuation — P/E vs sector median",
      source:
        exitPeOverride !== null
          ? "WHAT-IF driver override (not the live quote)"
          : gapBasis === "pb" ? "Live quote P/B + sector medians (the lender lens)" : "Live quote P/E + sector medians",
      contributionPct: valuationGapPct === null ? null : valuationTerm,
      note:
        valuationGapPct === null
          ? exitPeOverride !== null
            ? `exit P/E ${fmt(exitPeOverride)} overridden — but no sector median stored, the gap needs both legs (valuation stays blind)`
            : "P/E or sector median unavailable — valuation-blind"
          : exitPeOverride !== null
            ? `exit P/E ${fmt(exitPeOverride)} (user) vs sector ${fmt(sectorMedianPe)} → gap ${pct(valuationGapPct)}% × ${fmt(valuationReversionFraction, 2)} mean-reversion${ouReversionFractionOfInput !== null ? ` (OU half-life ${fmt(ouHalfLifeYears)}y — the stock's own measured reversion speed)` : ""} (capped ±12)${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)} (earnings yield ${fmt(earningsYieldPct)}% vs G-sec ${fmt(gsecYieldPct)}%)` : ""} — live P/E ${fmt(pe)} not used`
            : gapBasis === "pb"
              ? `P/B ${fmt(pb)} vs sector ${fmt(sectorMedianPb)} → gap ${pct(valuationGapPct)}% × ${fmt(valuationReversionFraction, 2)} mean-reversion${ouReversionFractionOfInput !== null ? ` (OU half-life ${fmt(ouHalfLifeYears)}y — the stock's own measured reversion speed)` : ""} (capped ±12) — the lender lens (financial companies revalue on the book multiple, F7)${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)} (earnings yield ${fmt(earningsYieldPct)}% vs G-sec ${fmt(gsecYieldPct)}%)` : ""}`
              : `P/E ${fmt(pe)} vs sector ${fmt(sectorMedianPe)} → gap ${pct(valuationGapPct)}% × ${fmt(valuationReversionFraction, 2)} mean-reversion${ouReversionFractionOfInput !== null ? ` (OU half-life ${fmt(ouHalfLifeYears)}y — the stock's own measured reversion speed)` : ""} (capped ±12)${valuationLensEngaged ? ` · risk-free lens ×${fmt(valuationLensMultiplier, 2)} (earnings yield ${fmt(earningsYieldPct)}% vs G-sec ${fmt(gsecYieldPct)}%)` : ""}`,
    },
    {
      factor: "Technicals — price vs 50-day SMA",
      source: "Stored daily closes (price-history engine)",
      contributionPct: technicalMomentumPct === null ? null : technicalTilt,
      note: technicalMomentumPct === null ? "not enough stored closes — no technical term" : `momentum ${pct(technicalMomentumPct)}% (capped ±5)${hurstMeanReverting ? ` · Hurst-damped ×${fmt(HURST_MOMENTUM_DAMP, 2)} (H = ${fmt(hurstExponent, 2)}, MEAN-REVERTING)` : ""} — entry timing only, never the thesis`,
    },
    {
      factor: "Insiders — promoter net buying",
      source: "SAST insider-trade tracker",
      contributionPct: insiderQualityTilt !== null ? insiderTilt : insiderNetPct === null ? null : insiderTilt,
      note:
        insiderQualityTilt !== null
          ?

            `signal quality ${insiderSignalQuality!.toFixed(2)} of ±3 → × 1.5 (capped ±4) — insider quality-weighted: each trade graded STRONG/MODERATE/ROUTINE/WARNING by size vs the company + cluster buying`
          : insiderNetPct === null
            ? "no insider trades on record — no term"
            : `net ${insiderNetPct >= 0 ? "buying" : "selling"} ${pct(insiderNetPct)}% (capped ±${fmt(insiderCalibration !== null ? Math.abs(insiderCalibration.tiltPct) : 4)})${insiderCalibration !== null ? ` — calibrated: ${insiderCalibration.note}` : ""}`,
    },
    {
      factor: "Corporate actions — recent buybacks/dividends vs size",
      source: "Corporate-actions tracker",
      contributionPct: corporateActionTiltPct === null ? null : corporateActionTilt,
      note:
        corporateActionTiltPct === null
          ? "no tracked corporate actions in the last ~6 months — no term"
          : `buybacks/dividends vs rights ≈ ${pct(corporateActionTiltPct)}% of mcap (capped ±${fmt(corporateActionCalibration !== null ? Math.abs(corporateActionCalibration.tiltPct) : 2)}) — capital-allocation signal${corporateActionCalibration !== null ? ` — calibrated: ${corporateActionCalibration.note}` : ""}`,
    },
    {
      factor: "Investor-rules consensus",
      source: "Lynch + Mukherjea engines",
      contributionPct: investorConsensusClamped === null ? null : investorTilt,
      note:
        investorConsensusClamped === null
          ? "consensus not computable — no tilt"
          : consensusSuppressed
            ? `consensus ${fmt(investorConsensusClamped, 0)}/100 → (score−50)/50 × 5 = ${pct(investorTiltRaw)}%/yr — consensus tilt suppressed — masters HARD TO JUDGE (high disagreement): the term is scored as 0, never silently dropped`
            : `consensus ${fmt(investorConsensusClamped, 0)}/100 → (score−50)/50 × 5`,
    },
    {
      factor: "Analyst revisions — estimate momentum",
      source: "Analyst-estimates history (Yahoo consensus snapshots, stored daily)",
      contributionPct: revisionTiltPct === null ? null : revisionTilt,
      note: revisionTiltPct === null ? "no estimate snapshots stored yet — no term (the tracker builds history from its first sweep)" : `net up−down revisions → ${pct(revisionTilt)}%/yr (capped ±2)`,
    },
    {
      factor: "Market regime — FII/DII flows + 10Y G-sec",
      source: "Market-flow + market-indicator history (Moneycontrol / TradingEconomics, stored daily)",
      contributionPct: regimeTiltPct === null ? null : regimeTilt,
      note: regimeTiltPct === null ? "no market-flow history stored yet — no term (the sweep accumulates it)" : `flow window + rate direction → ${pct(regimeTilt)}%/yr (capped ±3)${markovRegimeExpectedTiltPct !== null ? " · expected over the horizon (Markov) — today's tilt faded by the transition matrix's expected occupancy" : ""}`,
    },

    ...(frothRegimeTiltPct !== null
      ? [
          {
            factor: "Market froth gauge",
            source: "Froth-gauge engine #101 — 52w highs/lows breadth + top-3 sector concentration + smallcap−Nifty 90d spread (10-f)",
            contributionPct: frothTilt,
            note: `cycle temperature → ${pct(frothTilt)}%/yr (one-sided 0…−3 — froth cools, never heats)`,
          } as FactorContribution,
        ]
      : []),

    ...(vixCoolingTiltPct !== null
      ? [
          {
            factor: "India VIX regime — variance drain",
            source: "India-VIX percentile engine over the stored ^INDIAVIX history (plan 1.7, Rule 8.3)",
            contributionPct: vixTilt,
            note: `${vixRegime!.zone}${vixRegime!.percentilePct !== null ? ` at the ${vixRegime!.percentilePct.toFixed(1)}th percentile of its own stored history` : ""} → ${pct(vixTilt)}%/yr (one-sided 0…−${fmt(TILT_VIX_COOLING_PANIC, 2)} — ELEVATED/PANIC cools via g ≈ μ − σ²/2, a calm tape is not a tailwind${vixBandMultiplier !== null ? `; the band widens ×${fmt(vixBandMultiplier, 2)}` : ""})`,
          } as FactorContribution,
        ]
      : []),

    ...(curveSectorTiltPct !== null
      ? [
          {
            factor: "2s10s G-sec curve — sector NIM cycle",
            source: "GSEC_10Y + GSEC_2Y stored legs, mapped through the name's sector (plan 4.6)",
            contributionPct: curveTilt,
            note: `the stored 10Y−2Y spread vs this name's funding-lending sensitivity → ${pct(curveTilt)}%/yr (capped ±${fmt(CURVE_SECTOR_TILT_MAX, 2)} — steep opens the margin, flat squeezes it; a slow cycle term)`,
          } as FactorContribution,
        ]
      : []),

    ...(deliveryTiltPct !== null
      ? [
          {
            factor: "Delivery % — took-delivery reading (NSE)",
            source: "Delivery-analysis engine over the stored NSE bhavcopy delivery legs (plan 1.8)",
            contributionPct: deliveryTilt,
            note: `${deliveryRegime!.verdict}${deliveryRegime!.percentilePct !== null ? ` at the ${deliveryRegime!.percentilePct.toFixed(0)}th percentile of its own history` : ""} → ${pct(deliveryTilt)}%/yr (capped [−1.5, +1.0] — genuine accumulation vs distribution vs churn; a fast-flow term inside the ±8%/yr group cap)`,
          } as FactorContribution,
        ]
      : []),

    ...(seasonalityTiltPct !== null
      ? [
          {
            factor: "Seasonality — calendar month pattern (FDR-gated)",
            source: "Seasonality atlas over the stock's own monthly returns (Benjamini–Hochberg q = 0.10, plan 1.9)",
            contributionPct: seasonalityTilt,
            note: `the current month's measured mean, halved → ${pct(seasonalityTilt)}%/yr (capped ±${fmt(SEASONALITY_TILT_MAX, 2)} — the multiple-testing gate says the pattern is not noise, never that it must repeat; inside the ±8%/yr fast-signal group cap)`,
          } as FactorContribution,
        ]
      : []),

    ...(analystDispersion !== null
      ? [
          {
            factor: "Analyst dispersion — target disagreement (Diether)",
            source: "Latest stored analyst-consensus snapshot (targetHigh vs targetLow vs targetMean, Yahoo earningsTrend, plan 4.9)",
            contributionPct: dispersionTilt,
            note: `targets span ${fmt(analystDispersion.dispersionPct, 1)}% of their mean${analystDispersion.numAnalysts !== null ? ` (${Math.round(analystDispersion.numAnalysts)} analysts)` : ""} → ${pct(dispersionTilt)}%/yr (one-sided 0…−${fmt(ANALYST_DISPERSION_TILT_MAX, 2)}, ramped from the ${ANALYST_DISPERSION_FLOOR_PCT}% floor — high disagreement among analysts is a known NEGATIVE forward-return signal: the crowd that cannot agree is the crowd that overprices; tight agreement is not a boost; inside the ±8%/yr fast-signal group cap)`,
          } as FactorContribution,
        ]
      : []),
    {
      factor: "Exchange surveillance — ASM/GSM stage",
      source: "Surveillance-flag sweep (NSE ASM/GSM lists, replaced per sweep)",
      contributionPct: surveillanceTiltPctRaw === null ? null : surveillanceTilt,
      note: surveillanceTiltPctRaw === null ? "not under surveillance — no penalty" : `${surveillanceStage ?? "flagged"} → ${pct(surveillanceTilt)}%/yr (capped [−3, 0])`,
    },
    {
      factor: "Momentum — 12-1 + relative strength + 52w-high + volume",
      source: "Momentum-score engine over stored daily closes + NIFTY benchmark (v4.21.0)",
      contributionPct: momentumScore === null ? null : momentumTilt,
      note: momentumScore === null ? "not enough stored closes for the momentum engine — no term" : `score ${Math.round(momentumScore)}/100 → (score−50)/50 × 4 (capped ±4)${hurstMeanReverting ? ` · Hurst-damped ×${fmt(HURST_MOMENTUM_DAMP, 2)} (H = ${fmt(hurstExponent, 2)}, MEAN-REVERTING)` : ""} — the strongest proven India factor, a drift term that never dominates fundamentals`,
    },

    ...(residualMomentumFit !== null && momentumScore !== null
      ? [
          {
            factor: "Residual momentum — the momentum qualifier (Blitz)",
            source: "Residual-momentum engine (R5-1d) over the stored monthly closes + the NIFTYBEES benchmark",
            contributionPct: residualMomentumTilt,
            note: `idiosyncratic 12−1 drift ${residualMomentumFit.residualSum12m1 >= 0 ? "+" : ""}${fmt(residualMomentumFit.residualSum12m1, 2)}pp at ${fmt(residualMomentumFit.residualVol, 2)}pp monthly vol (β̂ ${fmt(residualMomentumFit.beta, 2)} vs the index, ${Math.round(residualMomentumFit.nMonths)} months, most-recent month skipped) → volScaled ${fmt(residualMomentumFit.volScaled, 4)} → clamp(±1) × 2${hurstMeanReverting ? ` · Hurst-damped ×${fmt(HURST_MOMENTUM_DAMP, 2)}` : ""} — QUALIFIES the momentum row above: positive idiosyncratic drift confirms it, negative dampens it (the market-timing bet raw momentum never meant to make is stripped out)`,
          } as FactorContribution,
        ]
      : []),
    {
      factor: "News — announcements & intelligence",
      source: "Announcements feed + AI intelligence dossier",
      contributionPct: sentimentScorePct === null ? null : sentimentTilt,
      note:
        sentimentScorePct === null
          ? "no fresh sentiment snapshot stored (run SCORE NOW on the dossier's Sentiment card) — not numerically scored; news is still shown in the dossier and can invalidate any thesis manually"
          : `stored-news sentiment ${Math.round(sentimentScorePct)}/100 (fresh snapshot, AI-scored) → ${pct(sentimentTilt)}%/yr (capped ±3 — an ESTIMATE from LLM news scoring)`,
    },
    {
      factor: "Ownership — institutional (FII+DII) trend",
      source: "Quarterly shareholding-pattern filings (ShareholdingSnapshot, v4.22.0)",
      contributionPct: institutionalTrendPp === null ? null : institutionalTilt,
      note:
        institutionalTrendPp === null
          ? "fewer than 2 disclosing quarterly filings stored (run the dossier's Ownership card fetch) — no term"
          : `FII+DII ${fmt(institutionalTrendPp, 1)}pp over the latest filings (capped ±2) — big-money conviction from the mandatory disclosures`,
    },
    {
      factor: "Credit rating — agency action",
      source: "Credit-rating watch (CRISIL/ICRA/CARE, CreditRatingSnapshot, v4.22.0)",
      contributionPct: creditRatingTiltPct === null ? null : creditRatingTilt,
      note:
        creditRatingTiltPct === null
          ? "no rating action on record in the last year (or only REAFFIRM/ASSIGN/WATCH — no information) — no term"
          : `recent ${creditRatingTiltPct < 0 ? "DOWNGRADE" : "UPGRADE"} → ${pct(creditRatingTilt)}%/yr (capped [−2, +1] — penalty-first)`,
    },
    {
      factor: "Event risk — upcoming results",
      source: "Earnings calendar (EarningsDate / next-results date, v4.22.0)",
      contributionPct: null,
      note:
        nextResultsInDays === null
          ? "no stored expected-results date within the next 21 days — no event note"
          : `results expected in ~${Math.round(nextResultsInDays)} day(s) — SHOWN, NOT SCORED: a calendar date widens near-term uncertainty (event risk), it is not a return driver; the PEAD engine anchors the post-results drift`,
    },

    ...(peadEffect !== null
      ? [
          {
            factor: "Post-earnings drift (PEAD)",
            source: "PEAD engine quarterly SUE-lite + the earnings calendar (10-b A4)",
            contributionPct: peadRowContribution,
            note: peadRowNote,
          } as FactorContribution,
        ]
      : []),

    {
      factor: "Block-deal evidence (120d)",
      source: "BulkBlockDeal rows + day closes (block-deal-tilt engine, Wave 2 B1)",
      contributionPct: blockDealTiltPct === null ? null : blockDealTerm,
      note:
        blockDealTiltPct === null
          ? "no block deals in the last 120 days (or none with a usable close) — no term"
          : `premium/discount + serial-buyer evidence → ${pct(blockDealTerm)}%/yr (cap ±1; negotiated crosses can mislead — evidence, not conviction)`,
    },
    {
      factor: "Credit-rating momentum (365d)",
      source: "RatingActionRow feed (rating-momentum engine, Wave 2 B2)",
      contributionPct: ratingMomentumTiltPct === null ? null : ratingMomentumTerm,
      note:
        ratingMomentumTiltPct === null
          ? "no rating actions on record in the last year — no term"
          : `recency-weighted action streaks → ${pct(ratingMomentumTerm)}%/yr (cap ±1; ratings confirm, they do not lead)`,
    },
    {
      factor: "Analyst recommendation breadth",
      source: "AnalystEstimateSnapshot recommendationTrend (Wave 5 A2)",
      contributionPct: recTrendBreadthTiltPct === null ? null : recTrendTerm,
      note:
        recTrendBreadthTiltPct === null
          ? "no stored buy/hold/sell trend snapshots to compare — no term"
          : `latest-vs-prior net breadth delta → ${pct(recTrendTerm)}%/yr (cap ±1)`,
    },
    {
      factor: "Sector demand (Granger-gated)",
      source: "RegulatorDataPoint series vs NIFTY_50 (regulator-tilts engine, Wave 2 B7)",
      contributionPct: regulatorDemandTiltPct === null ? null : regulatorDemandTerm,
      note:
        regulatorDemandTiltPct === null
          ? "the regulator series fail to Granger-lead market returns (or too short to test) — no tilt is ever earned without lead"
          : `a leading regulator series' recent momentum → ${pct(regulatorDemandTerm)}%/yr (cap ±1.5; Granger is a necessary condition, not causation)`,
    },

    {
      factor: "Management guidance (concall)",
      source: "ConcallTranscript rows (concall-guidance engine, Wave 4 B)",
      contributionPct: guidanceTiltPct === null ? null : guidanceTerm,
      note:
        guidanceTiltPct === null
          ? "no stored verified concall transcript in the ~15-month window (or the latest read is NEUTRAL) — no guidance signal, never a fake zero"
          : `the latest dated verified transcript's named-pattern classification → ${pct(guidanceTerm)}%/yr (cap ±0.75; management's own claim, not a forecast — a quarter's guidance supersedes the prior one's)`,
    },
    {
      factor: "FPI sector flows (persistence)",
      source: "FpiSectorFlowDay rows, NSDL fortnightly (fpi-flow-tilt engine, Wave 4 C)",
      contributionPct: fpiSectorTiltPct === null ? null : fpiSectorTerm,
      note:
        fpiSectorTiltPct === null
          ? "no persistent FPI direction in the stock's sector over the last ~6 fortnights (or the sector maps to no NSDL bucket) — no flow lean claimed"
          : `sign-persistence of the sector's fortnightly net FPI flows → ${pct(fpiSectorTerm)}%/yr (cap ±1; positioning, not fundamentals — foreign money chases and reverses)`,
    },
    {
      factor: "Retail attention (Google Trends)",
      source: "GoogleTrendRow daily India lists (google-trends-tilt engine, Wave 4 D)",
      contributionPct: retailInterestTiltPct === null ? null : retailInterestTerm,
      note:
        retailInterestTiltPct === null
          ? "the company is absent from India's stored trending searches (presence floor 2 days/60) — no attention story to read"
          : `rising vs fading trending-search presence → ${pct(retailInterestTerm)}%/yr (cap ±0.75; froth-adjacent — attention feeds momentum short-term and exits fast)`,
    },
    ...(bearEvidenceInput !== null
      ? [
          {
            factor: "Bear evidence (short interest + SLB + subsidiaries)",
            source: "ShortInterestRow + SlbBhavcopyRow + SubsidiaryFinancial (bear-evidence engine, Wave 4 E)",
            contributionPct: null,
            note: `${bearEvidenceInput.note} — SHOWN, NOT SCORED: the short-interest and SLB histories are young with no measured base rates; the reader weighs the legs`,
          } as FactorContribution,
        ]
      : []),
    ...(storedNewsNote !== null
      ? [
          {
            factor: "Stored company news (display only)",
            source: "Announcement news rows — the Google-News-RSS stored lane (Wave 4 A)",
            contributionPct: null,
            note: `${storedNewsNote} — SHOWN, NOT SCORED: presence is context (the AI sentiment lane scores content separately, when fresh)`,
          } as FactorContribution,
        ]
      : []),
    ...(marketContextNote !== null
      ? [
          {
            factor: "Market context (regime v2, display only)",
            source: "assessMarketRegime + the v2 legs — VIX/breadth/delivery/seasonality/curve/froth (Wave 4 I)",
            contributionPct: null,
            note: `${marketContextNote} — SHOWN, NOT SCORED: the market-wide context block, each leg already priced in its own factor row`,
          } as FactorContribution,
        ]
      : []),
    ...(segmentGrowthNote !== null
      ? [
          {
            factor: "Segment growth (display only)",
            source: "SegmentResult rows (segment-growth engine, Wave 2 B10)",
            contributionPct: null,
            note: `${segmentGrowthNote} — SHOWN, NOT SCORED: segment mix informs the growth judgement, it is not an independent return driver`,
          } as FactorContribution,
        ]
      : []),
  ];

  const learnedWeightsRaw = input.learnedWeights ?? null;
  const learnedWeights =
    learnedWeightsRaw !== null && typeof learnedWeightsRaw === "object" ? learnedWeightsRaw : null;
  let factorContributions: FactorContribution[];
  let annualRatePct: number;
  let fastGroupCap: ReturnType<typeof capFastSignalGroup> | null = null;
  if (learnedWeights !== null) {
    const weightedRows = applyLearnedWeights(factorContributionsBase, learnedWeights);
    const capped = capFastSignalGroup(weightedRows);
    fastGroupCap = capped.applied ? capped : null;
    factorContributions = capped.rows;

    annualRatePct =
      factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0) +
      (typeof input.condVolTermPp === "number" && Number.isFinite(input.condVolTermPp) ? input.condVolTermPp : 0);
  } else {
    const capped = capFastSignalGroup(factorContributionsBase);
    fastGroupCap = capped.applied ? capped : null;
    factorContributions = capped.rows;
    annualRatePct =
      growthBaseEffective + iiTilt + qualityTilt + orderTerm + trendTerm + valuationTerm +
      technicalTilt + insiderTilt + corporateActionTilt + investorTilt +
      revisionTilt + regimeTilt + surveillanceTilt + momentumTilt + sentimentTilt +
      institutionalTilt + creditRatingTilt +

      blockDealTerm + ratingMomentumTerm + recTrendTerm + regulatorDemandTerm +

      guidanceTerm + fpiSectorTerm + retailInterestTerm +

      expectationsGapTilt + peadTilt + frothTilt +

      residualMomentumTilt +

      vixTilt + curveTilt + deliveryTilt + seasonalityTilt + dispersionTilt -

      (capped.applied ? capped.rawTotalPct - capped.cappedTotalPct : 0) +

      (typeof input.condVolTermPp === "number" && Number.isFinite(input.condVolTermPp) ? input.condVolTermPp : 0);
  }

  if (regimeMult != null) {
    const parts: string[] = [];
    if (regimeMult.momentum !== 1) parts.push(`momentum ×${fmt(regimeMult.momentum, 3)}`);
    if (regimeMult.valuation !== 1) parts.push(`valuation ×${fmt(regimeMult.valuation, 3)}`);
    if (regimeMult.technical !== 1) parts.push(`technical ×${fmt(regimeMult.technical, 3)}`);
    if (regimeMult.quality !== 1) parts.push(`quality ×${fmt(regimeMult.quality, 3)}`);

    const ns = input.regimeMultiplierNs ?? null;
    const nClause =
      ns !== null
        ? ` · evidence n: momentum ${ns.momentum} · valuation ${ns.valuation} · technical ${ns.technical} · quality ${ns.quality} rows in this regime's matured windows (below the 30-row floor a family keeps ×1.000 — the thin-sample guard)`
        : "";
    assumptions.push(
      `REGIME-CONDITIONAL WEIGHTS (${input.regimeState ?? "state unlabelled"}): ${parts.length ? parts.join(" · ") : "every family ×1.000"} — measured per-regime factor ICs re-emphasize the families inside the [0.50, 1.50] rails (the regime-conditional-prediction engine; a regime the ledger has not measured keeps ×1.000, named)${nClause}`,
    );

    const promotionNote = displayNoteOf(input.regimePromotionNote, 400);
    if (promotionNote !== null) {
      assumptions.push(`REGIME PROMOTION (OD1, owner-approved): ${promotionNote} — the prediction above is regime-conditional (the drift's family terms carry the multipliers; a low-confidence state or a thin history would have left it untouched)`);
    }
  }
  if (typeof input.condVolTermPp === "number" && Number.isFinite(input.condVolTermPp) && input.condVolTermPp !== 0) {
    assumptions.push(
      `CONDITIONAL-VOLATILITY TERM: ${pct(input.condVolTermPp)}pp/yr ${input.condVolNote ?? ""}`.trim() +
        " (the volatility risk premium vs the stock's own stored vol median — a TERM inside the drift, capped ±1.5pp/yr, not a strategy)",
    );
  }
  if (fastGroupCap !== null) {
    assumptions.push(
      `FAST-SIGNAL GROUP CAP: the fast signals summed ${pct(fastGroupCap.rawTotalPct)}%/yr → rescaled ×${fmt(fastGroupCap.scale, 2)} to exactly ${pct(fastGroupCap.cappedTotalPct)}%/yr — fast signals (momentum/technical/revision/insider/event) capped as a GROUP at ±8%/yr — they lean with the same tide and must not stack (the slow legs — growth, valuation, expectations, regime — are never capped)`,
    );
  }

  const tiltCovRows = factorContributions.filter(
    (r) =>
      r.contributionPct !== null &&
      !r.factor.startsWith("Growth base —") &&
      r.factor !== "Fast-signal group cap" &&
      r.factor !== "Tilt covariance cap (overlap-priced)",
  );

  const measuredTiltCorrelations =
    Array.isArray(input.measuredTiltCorrelations) && input.measuredTiltCorrelations.length > 0
      ? input.measuredTiltCorrelations
      : null;
  const tiltCap = tiltCovarianceCap({
    tilts: tiltCovRows.map((r) => ({
      key: r.factor,
      valuePct: r.contributionPct as number,
      category: TILT_CATEGORY[r.factor] ?? "fundamental",
    })),
    ...(measuredTiltCorrelations !== null ? { measured: measuredTiltCorrelations } : {}),
  });
  if (tiltCap.engaged) {
    const excess = tiltCap.rawSumPct - tiltCap.capPct;
    annualRatePct -= excess;
    factorContributions = [
      ...factorContributions,
      {
        factor: "Tilt covariance cap (overlap-priced)",
        source: "Tilt-covariance cap (T6.1 / plan B8 — the ~20 drift ingredients' overlap, ONE overall cap)",
        contributionPct: -excess,
        note: tiltCap.note,
      } as FactorContribution,
    ];
    assumptions.push(
      `TILT COVARIANCE CAP: ${tiltCap.note} — the stack's overlapping evidence cannot compound into a runaway drift; the growth base and every individual row stay untouched (the excess ${pct(excess)}%/yr is removed as ONE visible row, never silently)`,
    );
  }

  const fastSignalMembers = factorContributions.filter(
    (r) => FAST_SIGNAL_GROUP_FACTORS.includes(r.factor) && r.contributionPct !== null,
  );
  const fastSignalDriftPct = fastSignalMembers.reduce(
    (s, r) => s + (r.contributionPct as number),
    0,
  );

  const fastHlMap =
    input.fastSignalHalfLives != null && typeof input.fastSignalHalfLives === "object"
      ? (input.fastSignalHalfLives as Record<string, unknown>)
      : null;
  const hlOf = (factor: string): number | null => {
    const measured = fastHlMap?.[factor];
    return typeof measured === "number" && Number.isFinite(measured) && measured > 0 ? measured : null;
  };
  const measuredHlEntries: Array<{ factor: string; hl: number }> = [];
  for (const r of fastSignalMembers) {
    const hl = hlOf(r.factor);
    if (hl !== null && !measuredHlEntries.some((e) => e.factor === r.factor)) {
      measuredHlEntries.push({ factor: r.factor, hl });
    }
  }

  const measuredHlEngaged = measuredHlEntries.some(
    (e) => e.hl !== SIGNAL_HALF_LIFE_DEFAULT_MONTHS,
  );

  let isotonicEcho: IsotonicRecalibrationEcho | null = null;
  if (isotonicEchoFit !== null && growthOverride === null) {
    const rawPct = growthBaseEffective;
    const mappedPct = applyIsotonic(isotonicEchoFit, rawPct);

    const calibratedPct = clamp(mappedPct, -25, 35);
    const adjustmentPct = calibratedPct - rawPct;
    annualRatePct = annualRatePct + adjustmentPct;
    factorContributions = [
      ...factorContributions,
      {
        factor: `Isotonic recalibration — level correction from the matured ledger (${isotonicEchoFit.n} rows)`,
        source: "Isotonic (PAVA) recalibration engine over the stock's matured predictions (R4-1b)",
        contributionPct: adjustmentPct,
        note: `growth base ${pct(rawPct)}%/yr → ${pct(calibratedPct)}%/yr through the ledger's monotone forecast→realized map (${pct(adjustmentPct)}pp${calibratedPct !== mappedPct ? ` — the map's ${pct(mappedPct)}% clamped to the engine's own [−25, +35]/yr growth-base band` : ""}; n = ${isotonicEchoFit.n} matured pairs, flat extrapolation outside the fitted range — a LEVEL correction, the call's direction is untouched)`,
      },
    ];
    assumptions.push(
      `ISOTONIC RECALIBRATION: the matured ledger's monotone forecast→realized map corrects the growth base ${pct(rawPct)}%/yr → ${pct(calibratedPct)}%/yr (${pct(adjustmentPct)}pp)${calibratedPct !== mappedPct ? ` — the map's ${pct(mappedPct)}% clamped to the engine's own [−25, +35]/yr growth-base band` : ""} (${isotonicEchoFit.n} matured pairs behind the fit; a LEVEL correction from the ledger's own measured optimism, the call's direction is untouched and the tripwire lock still applies after it)`,
    );
    isotonicEcho = { rawPct, calibratedPct, adjustmentPct, n: isotonicEchoFit.n };
  }

  const growthBaseForDrift = isotonicEcho !== null ? isotonicEcho.calibratedPct : growthBaseEffective;

  const biasAppliedPct = biasOffsetPct !== null ? clamp(biasOffsetPct, -5, 5) : null;
  if (biasAppliedPct !== null) {
    annualRatePct = annualRatePct + biasAppliedPct;
    assumptions.push(
      `Learned bias correction ${pct(biasAppliedPct)}%/yr added to the drift (the ledger's measured sector/size error for calls like this one, clamped ±5%/yr — a labelled adjustment line the reader and the scoreboard can audit, never a hidden factor row)`,
    );
  }

  const stackedAppliedPct = stackedLevelCorrectionPct;
  if (stackedAppliedPct !== null) {
    annualRatePct = annualRatePct + stackedAppliedPct;
    assumptions.push(
      `Stacked-ensemble correction ${pct(stackedAppliedPct)}%/yr added to the drift (the NNLS method stack's crowd blend vs this engine's own call over the matured ledger, quarter-weighted and clamped ±5%/yr — a labelled adjustment line the reader and the scoreboard can audit, never a hidden factor row)`,
    );
  }

  let crossSectionalEcho: CrossSectionalEcho | null = null;
  if (crossSectionalCenter !== null) {
    const ownDriftPct = annualRatePct;
    const systematicOptimismPp = crossSectionalCenter.marketMedianPct - crossSectionalCenter.marketAnchorPct;
    const shrinkWeight = crossSectionalCenter.n / (crossSectionalCenter.n + CROSS_SECTIONAL_SHRINK_K);
    const appliedPct = clamp(-systematicOptimismPp * shrinkWeight, -CROSS_SECTIONAL_MAX_PP, CROSS_SECTIONAL_MAX_PP);
    annualRatePct = annualRatePct + appliedPct;
    crossSectionalEcho = {
      marketMedianPct: crossSectionalCenter.marketMedianPct,
      marketAnchorPct: crossSectionalCenter.marketAnchorPct,
      n: crossSectionalCenter.n,
      shrinkWeight,
      appliedPct,
      ownDriftPct,
      relativeToMarketPp: ownDriftPct - crossSectionalCenter.marketMedianPct,
    };
    assumptions.push(
      `Cross-sectional centering ${pct(appliedPct)}pp added to the drift (the terminal's whole open cross-section of ${crossSectionalCenter.n} calls expects a median ${pct(crossSectionalCenter.marketMedianPct)}%/yr vs the ${pct(crossSectionalCenter.marketAnchorPct)}%/yr long-run market line — a ${pct(systematicOptimismPp)}pp systematic tilt of the whole machine, removed EB-shrunk n/(n+${CROSS_SECTIONAL_SHRINK_K}) = ${Math.round(shrinkWeight * 1000) / 1000} and clamped ±${CROSS_SECTIONAL_MAX_PP}pp; this stock's own call reads ${pct(ownDriftPct)}%/yr = ${pct(ownDriftPct - crossSectionalCenter.marketMedianPct)}pp RELATIVE to the market's own expectation — a labelled adjustment line, never a hidden factor row)`,
    );
  }

  const regimeShrinkAppliedPct = regimeConditionalShrinkPct;
  if (regimeShrinkAppliedPct !== null) {
    const driftBeforeShrink = annualRatePct;
    annualRatePct = annualRatePct * (1 - regimeShrinkAppliedPct);
    const shrinkDeltaPct = annualRatePct - driftBeforeShrink;
    factorContributions = [
      ...factorContributions,
      {
        factor: "Regime-conditional shrink — the ledger's measured hit-rate in the current regime",
        source: "prediction-accuracy regime-skill attribution (plan 1.6, 2026-10-22)",
        contributionPct: shrinkDeltaPct,
        note: `the drift × ${(1 - regimeShrinkAppliedPct).toFixed(3)} (${(regimeShrinkAppliedPct * 100).toFixed(1)}% conviction haircut — the ledger's matured direction hit-rate for predictions made in the CURRENT regime ran below coin-flip at the sample floor; penalty-only, never a boost, clamped ≤ 25%)`,
      },
    ];
    assumptions.push(
      `REGIME-CONDITIONAL SHRINK: ${(regimeShrinkAppliedPct * 100).toFixed(1)}% conviction haircut on the drift (${pct(shrinkDeltaPct)}pp) — the ledger's measured hit-rate in the current market regime; penalty-only, clamped ≤ 25%, the call's direction is untouched`,
    );
  }

  const tripwireEffectiveCount =
    (tripwireTriggeredCount ?? 0) + (tripwirePledgeTriggered ? 1 : 0);
  const tripwireLocked =
    (tripwireTriggeredCount !== null && tripwireTriggeredCount >= 2) || tripwirePledgeTriggered;
  const tripwireLockReason = tripwireLocked
    ? `TRIPWIRE LOCK: ${tripwireEffectiveCount} triggered thesis breakers (pledge counts double) — upside capped at 0%; capital-protection mode`
    : `${tripwireEffectiveCount} triggered thesis breaker${tripwireEffectiveCount === 1 ? "" : "s"} — below the 2-breaker lock threshold (a triggered promoter pledge counts double and locks alone), the upside stays uncapped`;
  if (tripwireLocked) {
    annualRatePct = Math.min(annualRatePct, 0);
    assumptions.push(tripwireLockReason);
  }

  const driftBeforeGovernor = annualRatePct;
  let totalDriftGovernorEcho: TotalDriftGovernorEcho | null = null;
  if (
    driftBeforeGovernor > TOTAL_DRIFT_GOVERNOR_CAP_PCT ||
    driftBeforeGovernor < TOTAL_DRIFT_GOVERNOR_FLOOR_PCT
  ) {
    const bound: "cap" | "floor" =
      driftBeforeGovernor > TOTAL_DRIFT_GOVERNOR_CAP_PCT ? "cap" : "floor";
    const governedPct =
      bound === "cap" ? TOTAL_DRIFT_GOVERNOR_CAP_PCT : TOTAL_DRIFT_GOVERNOR_FLOOR_PCT;
    const deltaPct = Math.round((governedPct - driftBeforeGovernor) * 1e6) / 1e6;
    annualRatePct = governedPct;
    totalDriftGovernorEcho = { rawPct: driftBeforeGovernor, governedPct, deltaPct, bound };
    factorContributions = [
      ...factorContributions,
      {
        factor: `Total-drift governor — the additive stack clamped at ${bound === "cap" ? "+" : ""}${governedPct}%/yr`,
        source:
          "investor-review fix G1 (2026-11-05): the structural backstop on the ~30-term additive drift stack (this engine)",
        contributionPct: deltaPct,
        note:
          `the stack assembled ${pct(driftBeforeGovernor)}%/yr — beyond the ${bound === "cap" ? `+${TOTAL_DRIFT_GOVERNOR_CAP_PCT}` : String(TOTAL_DRIFT_GOVERNOR_FLOOR_PCT)}%/yr structural bound — the drift is governed to exactly ${pct(governedPct)}%/yr (${pct(deltaPct)}pp removed as a stack artifact, not a forecast)` +
          (growthOverride !== null
            ? ` · a WHAT-IF growth override stands: the override rewrote the growth BASE (itself clamped [−25, +35]); the governor binds the TOTAL exactly like the tripwire lock does — never silently`
            : ""),
      },
    ];
    assumptions.push(
      `TOTAL-DRIFT GOVERNOR: the drift's additive stack assembled ${pct(driftBeforeGovernor)}%/yr — beyond the [${TOTAL_DRIFT_GOVERNOR_FLOOR_PCT}, +${TOTAL_DRIFT_GOVERNOR_CAP_PCT}]/yr structural bounds (the growth base is itself capped +35; the slow legs stack on top WITHOUT bound) — the final drift is governed to exactly ${pct(governedPct)}%/yr (${pct(deltaPct)}pp removed as a stack artifact, a visible labelled factor row + this line — never a silent rewrite; the bands + the Monte Carlo carry the uncertainty the median path no longer prices)`,
    );
  }

  const exitPeForDecomposition =
    exitPeOverride !== null
      ? exitPeOverride
      : pe !== null && pe > 0 && valuationGapPct !== null
        ? pe * (1 + valuationTerm / 100)
        : null;
  const decomposition = decomposeExpectedReturn({
    growthBasePct: growthBaseForDrift,
    currentPe: pe,
    exitPeAssumption: exitPeForDecomposition,
    dividendYieldPct,
    totalExpectedPct: annualRatePct,
    horizonMonths: 12,
  });

  const m = monthlyDrift(annualRatePct);

  const driverFlags = [
    earnings !== null,
    revenue !== null,
    consensus !== null,
    (pe !== null && sectorMedianPe !== null) || (pb !== null && sectorMedianPb !== null),
    iiScore !== null,
    qualityScore !== null,
    orderMomentumPct !== null,
    technicalMomentumPct !== null,
    insiderNetPct !== null,
    corporateActionTiltPct !== null,
    investorConsensusScore !== null,
    revisionTiltPct !== null,
    regimeTiltPct !== null,
    frothRegimeTiltPct !== null,
    momentumScore !== null,
    sentimentScorePct !== null,
    institutionalTrendPp !== null,
    creditRatingTiltPct !== null,
  ];
  const driverCount = driverFlags.filter((f) => f).length;
  const growthContradictory =
    earnings !== null &&
    revenue !== null &&
    ((earnings >= 5 && revenue <= -5) || (earnings <= -5 && revenue >= 5));

  const consensusContradictory =
    consensus !== null &&
    earnings !== null &&
    ((earnings >= 5 && consensus <= -5) || (earnings <= -5 && consensus >= 5));
  let confidence: Confidence =
    driverCount >= 5 && !growthContradictory && !consensusContradictory
      ? "HIGH"
      : driverCount >= 3
        ? "MEDIUM"
        : "LOW";

  if (tripwireLocked) confidence = "LOW";

  let confidenceBlendEcho: ConfidenceBlendEcho | null = null;
  if (confidenceBlend !== null) {
    const from = confidence;
    let to = confidence;
    let note: string;
    if (tripwireLocked) {
      note = `Ledger confidence: the ${confidenceBlend.bucket} bucket's own measured rate is ${fmt(confidenceBlend.hitRatePct, 0)}% over ${fmt(confidenceBlend.n, 0)} matured calls — but the TRIPWIRE LOCK keeps the tier LOW; the ledger never unlocks capital-protection mode.`;
    } else if (
      confidenceBlend.n == null ||
      confidenceBlend.n < CONFIDENCE_BLEND_MIN_SAMPLES ||
      confidenceBlend.hitRatePct == null
    ) {
      note = `Ledger confidence: the ${confidenceBlend.bucket} bucket has only ${fmt(confidenceBlend.n, 0)} matured call${confidenceBlend.n === 1 ? "" : "s"} — below the ${CONFIDENCE_BLEND_MIN_SAMPLES}-call honesty floor, the driver-count tier stands.`;
    } else if (confidenceBlend.hitRatePct >= 65 && confidence !== "HIGH") {
      to = confidence === "MEDIUM" ? "HIGH" : "MEDIUM";
      note = `Confidence upgraded by the ledger: this sector×size bucket's own measured beat-market rate is ${fmt(confidenceBlend.hitRatePct, 0)}% over ${fmt(confidenceBlend.n, 0)} matured calls — the driver-count tier is the start, the ledger has the last word.`;
    } else if (confidenceBlend.hitRatePct <= 35 && confidence !== "LOW") {
      to = confidence === "HIGH" ? "MEDIUM" : "LOW";
      note = `Confidence downgraded by the ledger: this sector×size bucket's own measured beat-market rate is only ${fmt(confidenceBlend.hitRatePct, 0)}% over ${fmt(confidenceBlend.n, 0)} matured calls — the driver-count tier is the start, the ledger has the last word.`;
    } else {
      note =
        confidenceBlend.hitRatePct >= 65 || confidenceBlend.hitRatePct <= 35
          ? `Ledger confidence: the ${confidenceBlend.bucket} bucket's measured rate ${fmt(confidenceBlend.hitRatePct, 0)}% over ${fmt(confidenceBlend.n, 0)} matured calls points ${confidenceBlend.hitRatePct >= 65 ? "up" : "down"}, but the tier is already ${confidence} — one notch is all the ledger ever moves.`
          : `Ledger confidence: the ${confidenceBlend.bucket} bucket's measured rate ${fmt(confidenceBlend.hitRatePct, 0)}% over ${fmt(confidenceBlend.n, 0)} matured calls sits inside the neutral 35–65% band — the driver-count tier stands.`;
    }
    confidence = to;
    confidenceBlendEcho = {
      applied: to !== from,
      from,
      to,
      bucket: confidenceBlend.bucket,
      hitRatePct: confidenceBlend.hitRatePct ?? 50,
      n: confidenceBlend.n ?? 0,
      note,
    };
    assumptions.push(note);
  }

  if (input.priceAgeDays != null && Number.isFinite(input.priceAgeDays) && input.priceAgeDays > SCORE_CI_PRICE_FRESH_DAYS) {
    const from = confidence;
    confidence = confidence === "HIGH" ? "MEDIUM" : "LOW";
    if (confidence !== from) {
      const note = `Confidence stepped down by price staleness: the base price is ${Math.floor(input.priceAgeDays)} day(s) old (as of ${input.priceAsOfKey ?? "an unstamped source"}) — beyond the ${SCORE_CI_PRICE_FRESH_DAYS}-day freshness window; ${from} → ${confidence}.`;
      assumptions.push(note);
    }
  }

  let halfWidthAnnual: number;
  let bandComposition: BandComposition | null = null;
  let bandNotes: string[] = [];
  let confidenceDowngradedFrom: Confidence | null = null;
  if (bandInputsPresent) {
    const calibration = computeBandHalfWidth({
      confidence,
      honestyGrade,
      disagreementVerdict,
      earningsVolatilityPct,
      niftyRealizedVolPct,
      liquidityTier,
      daysToNextResults,

      empiricalMultiplier: bandEmpiricalMultiplier,

      garchVolPct,

      garchVolMethod,

      ohlcVolPct: input.ohlcVolPct ?? null,

      bandLedger: bandLedgerContext,
    });
    if (calibration.effectiveConfidence !== confidence) {
      confidenceDowngradedFrom = confidence;
    }
    confidence = calibration.effectiveConfidence;

    if (disagreementBandMultiplier !== null) {
      const disagreementWidenedPct = Math.min(
        calibration.halfWidthAnnualPct * disagreementBandMultiplier,
        BAND_HARD_CAP_PCT,
      );
      const disagreementCapped = calibration.halfWidthAnnualPct * disagreementBandMultiplier > BAND_HARD_CAP_PCT;
      halfWidthAnnual = disagreementWidenedPct / 100;
      bandComposition = {
        baseHalfWidthPct: calibration.baseHalfWidthAnnualPct,
        effectiveConfidence: calibration.effectiveConfidence,
        multipliers: [
          ...calibration.multipliers,
          {
            reason: "Cross-method disagreement (Diether/Malloy/Scherbina)",
            factor: disagreementBandMultiplier,
          },
        ],
        finalHalfWidthPct: disagreementWidenedPct,
      };
      bandNotes = [
        ...calibration.notes,
        `Cross-method disagreement ×${disagreementBandMultiplier.toFixed(2)} — the terminal's live 12-month method forecasts for this name disagree (dispersion of opinion predicts larger forecast error; Diether, Malloy & Scherbina 2002), so the honest range widens${disagreementCapped ? ` — CAPPED at the ${BAND_HARD_CAP_PCT}%/yr hard ceiling (the raw widening would have gone past it)` : ""}.`,
      ];
      assumptions.push(
        `METHOD DISAGREEMENT: the terminal's live 12-month method forecasts for this name disagree — the readout's band widens ×${fmt(disagreementBandMultiplier, 2)} (${fmt(calibration.halfWidthAnnualPct)} → ${fmt(disagreementWidenedPct)}%/yr half-width${disagreementCapped ? `, capped at the ${BAND_HARD_CAP_PCT}%/yr hard ceiling` : ""}) — dispersion of opinion is a documented predictor of LOWER forecast accuracy (Diether, Malloy & Scherbina 2002), so the honest range widens exactly when the methods the call rests on cannot agree (the drift itself is NOT moved — uncertainty widened, not the call re-made; the model-disagreement engine caps the multiplier at ×1.5)`,
      );
    } else {
      halfWidthAnnual = calibration.halfWidthAnnualPct / 100;
      bandComposition = {
        baseHalfWidthPct: calibration.baseHalfWidthAnnualPct,
        effectiveConfidence: calibration.effectiveConfidence,
        multipliers: calibration.multipliers,
        finalHalfWidthPct: calibration.halfWidthAnnualPct,
      };
      bandNotes = calibration.notes;
    }

    const growthPosteriorBandMultiplier =
      growthPosterior !== null && growthPosterior.sdPct !== null && growthPosterior.sdPct > 0
        ? Math.min(1.5, 1 + growthPosterior.sdPct / 15)
        : null;
    if (growthPosteriorBandMultiplier !== null && growthPosteriorBandMultiplier > 1 + 1e-9 && bandComposition !== null) {
      const beforePct = halfWidthAnnual * 100;
      const widenedPct = Math.min(beforePct * growthPosteriorBandMultiplier, BAND_HARD_CAP_PCT);
      const sdCapped = beforePct * growthPosteriorBandMultiplier > BAND_HARD_CAP_PCT;
      halfWidthAnnual = widenedPct / 100;
      bandComposition = {
        ...bandComposition,
        multipliers: [
          ...bandComposition.multipliers,
          {
            reason: "Hierarchical growth-posterior uncertainty (T4.1)",
            factor: growthPosteriorBandMultiplier,
          },
        ],
        finalHalfWidthPct: widenedPct,
      };
      bandNotes = [
        ...bandNotes,
        `Growth-anchor uncertainty ×${growthPosteriorBandMultiplier.toFixed(2)} — the shrunk consensus's own spread (±${fmt(growthPosterior!.sdPct!, 1)}%/yr from analyst disagreement + the sector cross-section) widens the honest range${sdCapped ? ` — CAPPED at the ${BAND_HARD_CAP_PCT}%/yr hard ceiling` : ""}.`,
      ];
      assumptions.push(
        `POSTERIOR UNCERTAINTY: the growth anchor's own spread (±${fmt(growthPosterior!.sdPct!, 1)}%/yr, from the hierarchical posterior) widens the band ×${fmt(growthPosteriorBandMultiplier, 2)} (${fmt(beforePct)} → ${fmt(widenedPct)}%/yr half-width${sdCapped ? `, capped at the ${BAND_HARD_CAP_PCT}%/yr hard ceiling` : ""}) — the uncertainty feeds forward, not just the point (the drift itself is NOT moved)`,
      );
    }

    if (vixBandMultiplier !== null && vixBandMultiplier > 1 + 1e-9 && bandComposition !== null) {
      const beforePct = halfWidthAnnual * 100;
      const widenedPct = Math.min(beforePct * vixBandMultiplier, BAND_HARD_CAP_PCT);
      const vixCapped = beforePct * vixBandMultiplier > BAND_HARD_CAP_PCT;
      halfWidthAnnual = widenedPct / 100;
      bandComposition = {
        ...bandComposition,
        multipliers: [
          ...bandComposition.multipliers,
          {
            reason: `India VIX ${vixRegime!.zone} — variance drain (W1 plan 1.7)`,
            factor: vixBandMultiplier,
          },
        ],
        finalHalfWidthPct: widenedPct,
      };
      bandNotes = [
        ...bandNotes,
        `India VIX ${vixRegime!.zone}${vixRegime!.percentilePct !== null ? ` (${vixRegime!.percentilePct.toFixed(1)}th pct of its own history)` : ""} ×${vixBandMultiplier.toFixed(2)} — an elevated-volatility tape is a wider-outcome tape${vixCapped ? ` — CAPPED at the ${BAND_HARD_CAP_PCT}%/yr hard ceiling` : ""}.`,
      ];
    }
  } else {
    halfWidthAnnual = bandHalfWidthAnnual(confidence);
  }

  const missing: string[] = [];
  if (consensus === null) missing.push("analyst consensus forward growth");
  if (iiScore === null) missing.push("Defensive Strength score");
  if (qualityScore === null) missing.push("business quality score");
  if (orderMomentumPct === null) missing.push("order momentum");
  if (momentumScore === null) missing.push("momentum score (needs ~1y stored closes)");
  if (sentimentScorePct === null) missing.push("news sentiment (run SCORE NOW on the Sentiment card to build it)");
  if (institutionalTrendPp === null) missing.push("institutional ownership trend (needs ≥2 quarterly shareholding filings — the dossier's Ownership card fetches them)");
  if (creditRatingTiltPct === null) missing.push("credit-rating action (the dossier's Credit Rating card fetches the agency watch)");
  if (scoreTrendPct === null) missing.push("II-score trend");
  if (valuationGapPct === null) missing.push("P/E vs sector median");

  if (input.priceStaleNote != null) missing.push(input.priceStaleNote);
  else if (price === null) missing.push("current price (return % path still computed; price levels are not)");
  if (missing.length > 0) {
    assumptions.push(`Missing inputs (estimate degraded, confidence lowered): ${missing.join(", ")}`);
  }

  const slowDriftPct = annualRatePct - fastSignalDriftPct;

  const bandSkewVolPct =
    garchVolPct !== null && garchVolPct > 0
      ? garchVolPct
      : niftyRealizedVolPct !== null && niftyRealizedVolPct > 0
        ? niftyRealizedVolPct
        : null;
  const bandSkew =
    bandSkewVolPct === null
      ? 0
      : clamp(
          (bandSkewVolPct - BAND_VOL_SKEW_REFERENCE_PCT) / 100,
          0,
          BAND_VOL_SKEW_MAX,
        );
  const monthPointOf = (i: MonthPoint["month"], basePct: number): MonthPoint => {
    const hw = halfWidthAnnual * Math.sqrt(i / 12) * 100;

    const bearPct = bandSkew > 0 ? basePct - hw * (1 + bandSkew) : basePct - hw;
    const bullPct = bandSkew > 0 ? basePct + hw * (1 - bandSkew) : basePct + hw;
    return {
      month: i,
      bearPct,
      basePct,
      bullPct,
      priceBear: price === null ? null : price * (1 + bearPct / 100),
      priceBase: price === null ? null : price * (1 + basePct / 100),
      priceBull: price === null ? null : price * (1 + bullPct / 100),
    };
  };
  const months: MonthPoint[] =
    fastSignalDriftPct === 0
      ? MONTH_INDEXES.map((i) => monthPointOf(i, (Math.pow(1 + m, i) - 1) * 100))
      : !measuredHlEngaged
        ? (() => {

            let cumulative = 1;
            const pts: MonthPoint[] = [];
            for (const i of MONTH_INDEXES) {
              const monthAnnualPct =
                slowDriftPct + fastSignalDriftPct * Math.pow(0.5, i / SIGNAL_HALF_LIFE_DEFAULT_MONTHS);
              cumulative *= 1 + monthlyDrift(monthAnnualPct);
              pts.push(monthPointOf(i, (cumulative - 1) * 100));
            }
            return pts;
          })()
        : (() => {

            let cumulative = 1;
            const pts: MonthPoint[] = [];
            for (const i of MONTH_INDEXES) {
              let monthAnnualPct = slowDriftPct;
              for (const r of fastSignalMembers) {
                monthAnnualPct += decayContribution(
                  r.contributionPct as number,
                  i,
                  hlOf(r.factor) ?? SIGNAL_HALF_LIFE_DEFAULT_MONTHS,
                );
              }
              cumulative *= 1 + monthlyDrift(monthAnnualPct);
              pts.push(monthPointOf(i, (cumulative - 1) * 100));
            }
            return pts;
          })();

  assumptions.push(
    `Net annual drift ${pct(annualRatePct, 2)}%/yr → monthly compounding ${pct(m * 100, 2)}%/mo ((1+annual)^(1/12)−1)`,

    ...(fastSignalDriftPct !== 0
      ? [
          `FAST-SIGNAL DECAY: ${pct(fastSignalDriftPct)}%/yr of the drift is fast signals (momentum/technical/score-trend/revision/insider/event, after any group cap) — ${
            measuredHlEngaged
              ? "each factor's pull decays at its own ledger-measured half-life (see MEASURED HALF-LIVES below)"
              : `their pull halves every 6 months, so month 1 compounds ${pct(slowDriftPct + fastSignalDriftPct * Math.pow(0.5, 1 / SIGNAL_HALF_LIFE_DEFAULT_MONTHS), 2)}%/yr-equivalent and month 12 only ${pct(slowDriftPct + fastSignalDriftPct * Math.pow(0.5, 12 / SIGNAL_HALF_LIFE_DEFAULT_MONTHS), 2)}%/yr-equivalent`
          }; the slow legs (${pct(slowDriftPct, 2)}%/yr — growth, valuation, quality, expectations) stay constant for all 12 months (theses, not signals)`,
        ]
      : []),

    ...(measuredHlEngaged
      ? [
          `MEASURED HALF-LIVES: ${measuredHlEntries
            .map((e) => `${shortFactorLabel(e.factor)} HL ${e.hl}mo`)
            .join(", ")} — each measured fast factor's pull now halves at its OWN ledger-measured speed (per-factor agreement decay fitted across the 3/6/12-month checkpoints, clamped 2–24 months; every unmeasured fast factor keeps the default 6-month half-life)`,
        ]
      : []),
    `Confidence ${confidence}: ${driverCount}/${driverFlags.length} driver inputs present${
      growthContradictory || consensusContradictory ? " — growth inputs point in opposite directions, HIGH is not defensible" : ""
    }${

      tripwireLocked ? " — TRIPWIRE LOCK: the thesis is broken, confidence forced LOW" : ""
    }${
      confidenceDowngradedFrom !== null
        ? ` — downgraded from ${confidenceDowngradedFrom} by the honesty overlays (see the band notes below)`
        : ""
    } → bands ±${fmt(halfWidthAnnual * 100)}%/yr half-width (√time scaled)`,
    `Month-12 path: base ${pct(months[11].basePct)}%, bear ${pct(months[11].bearPct)}%, bull ${pct(months[11].bullPct)}%${price !== null ? ` (₹${fmt(price, 2)} → ₹${fmt(months[11].priceBase, 2)} base)` : ""}`
  );

  if (bandComposition !== null) {
    const multList = bandComposition.multipliers
      .map((x) => `${x.reason} ×${x.factor.toFixed(2)}`)
      .join(" · ");
    assumptions.push(
      `Band composition: base ±${fmt(bandComposition.baseHalfWidthPct)}%/yr (${bandComposition.effectiveConfidence} tier)${
        multList ? ` · ${multList}` : " · no widening multipliers applied"
      } → final ±${fmt(bandComposition.finalHalfWidthPct)}%/yr half-width`,
    );
    for (const note of bandNotes) assumptions.push(note);
  }

  const garchBandRow =
    bandComposition?.multipliers.find((m) => m.reason.includes("forecast volatility")) ?? null;
  if (garchBandRow !== null && garchVolPct !== null) {
    assumptions.push(
      `GARCH VOLATILITY FORECAST ${fmt(garchVolPct)}%/yr (${garchVolMethod !== null ? garchVolMethod : "GARCH(1,1)"} over the stored daily closes — the stock's own conditional vol: volatility CLUSTERS, so today's vol forecasts tomorrow's far better than the trailing average) — the forward-looking stock-specific leg widens the honest band ×${fmt(garchBandRow.factor, 2)} beside the trailing earnings/market legs (reference 30%/yr, capped ×1.4; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules)`,
    );
  }

  if (bandSkew > 0 && bandSkewVolPct !== null) {
    assumptions.push(
      `BAND SKEW (high-vol honesty): the resolved forward vol reads ${fmt(bandSkewVolPct)}%/yr (${garchVolPct !== null && garchVolPct > 0 ? "the GARCH(1,1) forecast" : "the NIFTY benchmark's realized vol — the stock's own forecast is absent, the market leg stands in"}) → skew ${fmt(bandSkew, 2)} — the BEAR leg widens ×${fmt(1 + bandSkew, 2)} and the BULL leg narrows ×${fmt(1 - bandSkew, 2)} (bear = base − width×(1+skew), bull = base + width×(1−skew); log-space honesty: at high volatility the downside compounds harder than the upside — a −50% fall needs +100% to recover; a name at/below ${BAND_VOL_SKEW_REFERENCE_PCT}%/yr keeps the symmetric band, and the skew never exceeds ${BAND_VOL_SKEW_MAX})`,
    );
  }

  if (liquidityTier === "micro" || liquidityTier === "illiquid") {
    assumptions.push(
      `Liquidity tier ${liquidityTier.toUpperCase()} — wide bands; size any position small`,
    );
  }

  if (learnedWeights !== null) {
    const adjustedList = factorContributionsBase
      .filter((r) => r.contributionPct != null && Math.abs(weightForFactor(learnedWeights, r.factor) - 1) > 1e-9)
      .map((r) => `${shortFactorLabel(r.factor)} ×${weightForFactor(learnedWeights, r.factor).toFixed(2)}`);
    assumptions.push(
      adjustedList.length > 0
        ? `Learned weights applied — each driver's yearly contribution is scaled by its learned weight (${adjustedList.join(", ")}); every weight is capped inside [0.50, 1.50] by the learning step and the full history is versioned in the Prediction Scoreboard`
        : "Learned weight set applied — no driver's weight currently differs from 1.0 (the ledger has not earned an adjustment yet); this call is identical to the unweighted engine",
    );
  }

  const horizonMonths: 2 | 3 = confidence === "LOW" ? 3 : 2;
  const hm = months[horizonMonths - 1];
  const monthlyHwPct = halfWidthAnnual * Math.sqrt(1 / 12) * 100;
  const direction: SwingSignal["direction"] =
    hm.basePct >= 4 ? "bullish" : hm.basePct <= -4 ? "bearish" : "neutral";

  let swing: SwingSignal | null = null;
  if (!(direction === "neutral" && price === null)) {
    const rationale: string[] = [
      `Base drift ${pct(hm.basePct)}% over ${horizonMonths} months (net annual drift ${pct(annualRatePct)}%/yr) — ${direction === "bullish" ? "at/above the +4% swing threshold" : direction === "bearish" ? "at/below the −4% swing threshold" : "inside the ±4% neutral band: no swing edge"}`,
      `Horizon range ${pct(hm.bearPct)}% … ${pct(hm.bullPct)}% (±${fmt(halfWidthAnnual * 100)}%/yr bands, √time scaled over ${horizonMonths}m)`,
      `Confidence ${confidence} — ${driverCount}/${driverFlags.length} driver inputs${growthContradictory || consensusContradictory ? " (growth inputs contradictory)" : ""}`,
    ];
    let entryZone: [number, number] | null = null;
    let targetPrice: number | null = null;
    let stopPrice: number | null = null;
    let riskRewardRatio: number | null = null;

    if (direction === "neutral") {
      rationale.push(
        "No entry zone / target / stop — a neutral signal carries no trade parameters (the terminal never dresses up a no-edge signal)"
      );
    } else if (price === null) {
      rationale.push(
        "Current price unavailable — entry zone, target, stop and risk/reward are not computed (never fabricated)"
      );
    } else {
      const bandMult = (1.5 * monthlyHwPct) / 100;
      entryZone = [price * (1 - bandMult), price * (1 + bandMult)];
      targetPrice = price * (1 + hm.basePct / 100);
      const stopDistPct = Math.max(5, 2 * monthlyHwPct);
      stopPrice =
        direction === "bullish" ? price * (1 - stopDistPct / 100) : price * (1 + stopDistPct / 100);

      riskRewardRatio = (targetPrice - price) / (price - stopPrice);
      rationale.push(
        `Entry zone ₹${fmt(entryZone[0], 2)} – ₹${fmt(entryZone[1], 2)} (±${fmt(1.5 * monthlyHwPct)}% = 1.5× monthly half-width ${fmt(monthlyHwPct)}% around ₹${fmt(price, 2)})`,
        `Target ₹${fmt(targetPrice, 2)} = ₹${fmt(price, 2)} × (1 ${hm.basePct >= 0 ? "+" : ""}${fmt(hm.basePct)}%)`,
        `Stop ₹${fmt(stopPrice, 2)} = ${fmt(stopDistPct)}% ${direction === "bullish" ? "below" : "above"} entry (2× monthly half-width, 5% floor)`,
        `Risk/reward ${fmt(riskRewardRatio, 2)} = (₹${fmt(targetPrice, 2)} − ₹${fmt(price, 2)}) / (₹${fmt(price, 2)} − ₹${fmt(stopPrice, 2)})`
      );
    }

    swing = {
      horizonMonths,
      direction,
      expectedMovePct: hm.basePct,
      rangeLowPct: hm.bearPct,
      rangeHighPct: hm.bullPct,
      confidence,
      rationale,
      entryZone,
      targetPrice,
      stopPrice,
      riskRewardRatio,
    };
  }

  let monteCarloDetail: MonteCarloDetail | null = null;
  if (monteCarloEnabled) {
    const garchDrivesVol = garchVolPct !== null && garchVolPct > 0;
    const mcVolPct = garchDrivesVol ? garchVolPct : halfWidthAnnual * 100;
    const mcSeed = tickerSeedOf(input.ticker);

    const mcUncertainty =
      input.mcInputUncertainty === true
        ? { driftSigmaAnnualPct: (halfWidthAnnual * 100) / 2 }
        : null;
    const mc = simulateForwardPaths({
      driftAnnualPct: annualRatePct,
      volAnnualPct: mcVolPct,
      months: 12,
      paths: 10000,
      dof: 5,
      jumps: null,
      ...(mcUncertainty !== null ? { inputUncertainty: mcUncertainty } : {}),
      seed: mcSeed,
    });
    if (mc !== null) {
      monteCarloDetail = {
        driftAnnualPct: annualRatePct,
        volPct: mcVolPct,
        volSource: garchDrivesVol ? "garch11" : "band-half-width",
        seed: mcSeed,
        paths: mc.paths,
        months: 12,
        p10Pct: mc.p10Pct,
        p25Pct: mc.p25Pct,
        p50Pct: mc.p50Pct,
        p75Pct: mc.p75Pct,
        p90Pct: mc.p90Pct,
        pLoss: mc.pLoss,
        skewness: mc.skewness,
        excessKurtosis: mc.excessKurtosis,

        ...(mc.paramVarianceSharePct != null
          ? { paramVarianceSharePct: mc.paramVarianceSharePct }
          : {}),
      };
      assumptions.push(
        `MONTE CARLO DISTRIBUTION (10,000 fat-tailed paths, Student-t ν=5, deterministic per-ticker seed): p10 ${pct(mc.p10Pct)}% · p25 ${pct(mc.p25Pct)}% · p50 ${pct(mc.p50Pct)}% · p75 ${pct(mc.p75Pct)}% · p90 ${pct(mc.p90Pct)}% · P(loss) ${(mc.pLoss * 100).toFixed(1)}% — the honest DISTRIBUTION beside the deterministic band, never a silent replacement (drift ${pct(annualRatePct, 2)}%/yr at ${fmt(mcVolPct)}%/yr vol from ${garchDrivesVol ? "the GARCH(1,1) forecast" : "the band half-width proxy — no GARCH forecast threaded"}; fat tails on purpose: the normal curve's thin tails make routine disasters look impossible)`,
      );

      if (mc.paramVarianceSharePct != null) {
        assumptions.push(
          `INPUT-UNCERTAINTY PROPAGATION: the drift was simulated as an ESTIMATE, not a fact — 20 parameter blocks each drew their own drift (1σ = ${(mc.inputUncertainty?.driftSigmaAnnualPct ?? 0).toFixed(1)}pp/yr, the band's own half-width read as a ~±2σ range); ${(mc.paramVarianceSharePct).toFixed(1)}% of the distribution's variance is uncertainty about the inputs, the rest is market noise (the vol channel stays off until the GARCH engine exposes its own standard error — named, never guessed)`,
        );
      }
    }
  }

  let drawdownLine: DrawdownLineDetail | null = null;
  {
    const mcP90 =
      monteCarloDetail !== null && monteCarloDetail.p10Pct < 0 ? -monteCarloDetail.p10Pct : null;
    const volP90 =
      bandSkewVolPct !== null
        ? Math.min(DRAWDOWN_P90_VOL_FALLBACK_Z * bandSkewVolPct, 100)
        : null;
    const source: DrawdownLineDetail["source"] | null =
      mcP90 !== null ? "monte-carlo-p10" : drawdownCohortP90Pct !== null ? "analogue-cohort-p90" : volP90 !== null ? "vol-anchored" : null;
    const p90 = mcP90 ?? drawdownCohortP90Pct ?? volP90;
    if (source !== null && p90 !== null && Number.isFinite(p90) && p90 > 0 && months.length === 12) {
      const linePcts = months.map(
        (mp) => ((1 + mp.basePct / 100) * (1 - p90 / 100) - 1) * 100,
      );
      const linePrices = months.map((mp) =>
        mp.priceBase === null ? null : mp.priceBase * (1 - p90 / 100),
      );
      const note =
        source === "monte-carlo-p10"
          ? `EXPECTED DRAWDOWN (p90): −${fmt(p90)}% — the Monte Carlo distribution's own left tail (the worst decile of the 10,000 simulated 12-month OUTCOMES ends ${pct(-p90)}%). A terminal outcome, honestly labelled: an intra-path peak-to-trough fall can be DEEPER than the ending. The dashed amber line is a MODEL line, not a floor — each month's base path scaled by (1 − ${fmt(p90)}%).`
          : source === "analogue-cohort-p90"
            ? `EXPECTED DRAWDOWN (p90): −${fmt(p90)}% — the analogue cohort's own worst-decile max drawdown (the drawdown-expectation engine over the historical companies most like this one — a MEASURED base rate, not a simulation). The dashed amber line is a MODEL line, not a floor — each month's base path scaled by (1 − ${fmt(p90)}%).`
            : `EXPECTED DRAWDOWN (p90): −${fmt(p90)}% — the vol-anchored FALLBACK (${DRAWDOWN_P90_VOL_FALLBACK_Z} × the resolved forward vol ${fmt(bandSkewVolPct)}%/yr${p90 >= 100 ? ", capped at 100% — a total loss is the deepest possible fall" : ""}; no Monte Carlo and no analogue cohort were available — a normal-approximation floor, the honest minimum rather than a measured tail). The dashed amber line is a MODEL line, not a floor — each month's base path scaled by (1 − ${fmt(p90)}%).`;
      drawdownLine = { p90DrawdownPct: p90, source, linePcts, linePrices, note };
      assumptions.push(
        `EXPECTED DRAWDOWN LINE (p90): −${fmt(p90)}% — ${source === "monte-carlo-p10" ? "the Monte Carlo left tail" : source === "analogue-cohort-p90" ? "the analogue cohort's own worst-decile fall" : "the vol-anchored fallback (1.28 × the resolved forward vol — the honest floor when neither a simulation nor a cohort exists)"}; the line on the chart is each month's base path × (1 − ${fmt(p90)}/100), a MODEL line, not a floor and never a stop-loss`,
      );
    }
  }

  const conditionalScenarios: ConditionalScenariosDetail | null =
    months.length === 12 && months[11] !== undefined
      ? (() => {

          const bearEdge = decomposeBandEdge({
            edge: "bear",
            edgeTotalPct: months[11].bearPct,
            growthBasePct: growthBaseForDrift,
            currentPe: pe,
            exitPeAssumption: exitPeForDecomposition,
            dividendYieldPct,
            horizonMonths: 12,
          });
          const bullEdge = decomposeBandEdge({
            edge: "bull",
            edgeTotalPct: months[11].bullPct,
            growthBasePct: growthBaseForDrift,
            currentPe: pe,
            exitPeAssumption: exitPeForDecomposition,
            dividendYieldPct,
            horizonMonths: 12,
          });
          return bearEdge !== null && bullEdge !== null ? { bear: bearEdge, bull: bullEdge } : null;
        })()
      : null;

  const rtCostPct = roundTripRatePct();
  const base12m = months.length >= 12 && Number.isFinite(months[11].basePct) ? months[11].basePct : null;
  const net12mBasePct = base12m !== null ? Math.round((base12m - rtCostPct) * 1000) / 1000 : null;
  const netSwingMovePct =
    swing !== null && swing.expectedMovePct !== null && Number.isFinite(swing.expectedMovePct)
      ? Math.round((swing.expectedMovePct - rtCostPct) * 1000) / 1000
      : null;
  const netSwingRiskReward =
    swing !== null &&
    swing.riskRewardRatio !== null &&
    Number.isFinite(swing.riskRewardRatio as number) &&
    swing.targetPrice !== null &&
    swing.stopPrice !== null &&
    price !== null &&
    Number.isFinite(price)
      ? Math.round(
          (((swing.targetPrice - price - (rtCostPct / 100) * ((price + swing.targetPrice) / 2)) /
            (price - swing.stopPrice + (rtCostPct / 100) * ((price + swing.stopPrice) / 2))) +
            Number.EPSILON) *
            100,
        ) / 100
      : null;
  const swingEdgeBelowCost =
    swing !== null &&
    swing.expectedMovePct !== null &&
    Number.isFinite(swing.expectedMovePct as number) &&
    Math.abs(swing.expectedMovePct as number) < rtCostPct;
  const netOfCost: NetOfCostDetail = {
    roundTripCostPct: Math.round(rtCostPct * 100000) / 100000,
    net12mBasePct,
    netSwingMovePct,
    netSwingRiskReward,
    swingEdgeBelowCost,
    note:
      `the cost line on this call: one full round trip costs ≈${fmt(rtCostPct, 3)}% (the D14 Indian delivery model — brokerage, STT, stamp, exchange, SEBI, GST, 0.10% slippage a side)` +
      (net12mBasePct !== null ? ` · the 12-month base ${pct(base12m as number)}% is ${pct(net12mBasePct)}% after it` : "") +
      (swing !== null && netSwingMovePct !== null
        ? ` · the swing's ${pct(swing.expectedMovePct as number)}% edge is ${pct(netSwingMovePct)}% after it${swingEdgeBelowCost ? " — THE GROSS EDGE IS SMALLER THAN THE ROUND TRIP ITSELF: the swing does not clear its own cost" : ""}`
        : ""),
  };
  const dividendBasis: DividendBasisEcho = {
    dividendYieldPct,
    expectedTotalReturn12mBasePct:
      dividendYieldPct !== null && Number.isFinite(dividendYieldPct) && base12m !== null
        ? Math.round((base12m + dividendYieldPct) * 1000) / 1000
        : null,
    note:
      dividendYieldPct !== null && Number.isFinite(dividendYieldPct)
        ? `the path is a PRICE-return expectation; dividends (the ${fmt(dividendYieldPct)}% yield input) arrive separately — the total-return counterpart of the 12-month base is ${
            base12m !== null ? pct(base12m + dividendYieldPct) : "—"
          }%. The ledger grades total return, so the like-for-like comparison reads this number, never the bare price path`
        : "no dividend-yield input was provided — the path is price-only and the comparison against the ledger's total-return grading carries that asymmetry, now named rather than silent",
  };

  return {
    ticker: input.ticker,
    generatedAt: "",
    usable: true,
    insufficientReason: null,
    confidence,
    assumptions,

    fundamentalsRatePct: growthBaseForDrift,
    valuationGapPct,
    factorContributions,
    months,
    swing,
    disclaimer: FORWARD_PREDICTION_DISCLAIMER,

    ...(tripwireInputsPresent
      ? { tripwireLock: { locked: tripwireLocked, triggeredCount: tripwireEffectiveCount, reason: tripwireLockReason } }
      : {}),
    ...(bandComposition !== null ? { bandComposition } : {}),
    ...(liquidityTier !== null ? { liquidityTier } : {}),

    ...(eventTiltCalibration.length > 0 ? { eventTiltCalibration } : {}),
    ...(expectationsGap !== null ? { expectationsGap } : {}),
    ...(peadEffect !== null ? { peadEffect } : {}),

    ...(decomposition !== null ? { decomposition } : {}),
    ...(cyclePosition !== null ? { cycleWarning: cyclePosition } : {}),
    ...(biasAppliedPct !== null ? { biasAppliedPct } : {}),

    ...(stackedAppliedPct !== null ? { stackedAppliedPct } : {}),
    ...(regimeShrinkAppliedPct !== null ? { regimeShrinkAppliedPct } : {}),

    ...(crossSectionalEcho !== null ? { crossSectional: crossSectionalEcho } : {}),

    ...(isotonicEcho !== null ? { isotonicRecalibration: isotonicEcho } : {}),

    ...(totalDriftGovernorEcho !== null ? { totalDriftGovernor: totalDriftGovernorEcho } : {}),

    ...(confidenceBlendEcho !== null ? { confidenceBlend: confidenceBlendEcho } : {}),

    ...(monteCarloDetail !== null ? { monteCarlo: monteCarloDetail } : {}),

    ...(drawdownLine !== null ? { drawdownLine } : {}),
    ...(conditionalScenarios !== null ? { conditionalScenarios } : {}),

    netOfCost,
    dividendBasis,
  };
}

export function projectFundForward(input: FundProjectionInput): FundProjection {
  const expense0 = nn(input.expenseRatioPct);
  const expense = expense0 === null ? 0 : Math.max(0, expense0);

  const pos: Array<{ name: string; weight: number; ret: number | null; verdict: string | null }> = [];
  for (const h of input.holdings) {
    const w = nn(h.weightPct);
    if (w === null || w <= 0) continue;
    pos.push({ name: h.name, weight: w, ret: nn(h.expectedReturnPct), verdict: h.valuationVerdict });
  }

  const totalWeight = pos.reduce((s, h) => s + h.weight, 0);
  const knownItems: Array<{ w: number; v: number; name: string; verdict: string | null }> = [];
  for (const h of pos) {
    if (h.ret !== null) knownItems.push({ w: h.weight, v: h.ret, name: h.name, verdict: h.verdict });
  }
  const knownWeight = knownItems.reduce((s, k) => s + k.w, 0);
  const covRaw = safeDiv(knownWeight, totalWeight);
  const coveragePct = covRaw === null ? 0 : covRaw * 100;

  const conviction: Confidence = coveragePct >= 70 ? "HIGH" : coveragePct >= 30 ? "MEDIUM" : "LOW";

  const coverageLine = `Per-stock coverage: ${fmt(coveragePct)}% of portfolio weight has linked per-stock expected returns (${knownItems.length} of ${pos.length} holdings analysed, ${fmt(knownWeight)} of ${fmt(totalWeight)} weight)`;

  const unusable = (reason: string): FundProjection => ({
    fundName: input.fundName,
    generatedAt: "",
    usable: false,
    insufficientReason: reason,
    coveragePct,
    conviction,
    assumptions: [coverageLine, reason],
    months: [],
    disclaimer: FORWARD_PREDICTION_DISCLAIMER,
  });

  if (input.holdings.length === 0) {
    return unusable("No holdings tracked for this fund yet — nothing to project (never fabricated).");
  }
  if (totalWeight <= 0) {
    return unusable("Holdings carry no positive weight — 0% of portfolio weight is analysable (never fabricated).");
  }
  if (coveragePct < 20) {
    return unusable(
      `Only ${fmt(coveragePct)}% of portfolio weight has linked per-stock analysis — below the 20% honesty floor, no forward path is projected (never fabricated).`
    );
  }

  const gross = weightedAvg(knownItems.map((k) => ({ w: k.w, v: k.v })));
  if (gross === null) {

    return unusable("No analysed holdings with positive weight — 0% coverage (never fabricated).");
  }

  const consensusTilt = input.consensusTiltPct == null ? 0 : clamp(input.consensusTiltPct, -5, 5) / 2;

  const annualRatePct = gross - expense + consensusTilt;

  const regimeHalfWidth =
    input.regimeBandHalfWidthPct != null && Number.isFinite(input.regimeBandHalfWidthPct)
      ? Math.min(FUND_REGIME_HALF_WIDTH_MAX_PCT, Math.max(FUND_REGIME_HALF_WIDTH_MIN_PCT, input.regimeBandHalfWidthPct))
      : null;
  const halfWidthAnnualPct = regimeHalfWidth ?? 10 + 12 * (1 - coveragePct / 100);
  const halfWidthAnnual = halfWidthAnnualPct / 100;
  const m = monthlyDrift(annualRatePct);

  const months: FundMonthPoint[] = MONTH_INDEXES.map((i) => {
    const basePct = (Math.pow(1 + m, i) - 1) * 100;
    const hw = halfWidthAnnual * Math.sqrt(i / 12) * 100;
    return { month: i, bearPct: basePct - hw, basePct, bullPct: basePct + hw };
  });

  const assumptions: string[] = [
    `${input.fundName} (${input.category}) — projected from the terminal's OWN per-stock analyses of its holdings, not from NAV history`,
    coverageLine,
  ];
  const byWeight = [...knownItems].sort((a, b) => b.w - a.w);
  for (const h of byWeight.slice(0, 5)) {
    assumptions.push(
      `${h.name}${h.verdict ? ` [${h.verdict}]` : ""} — ${fmt(h.w)}% weight → ${pct(h.v)}%/yr expected return`
    );
  }
  if (byWeight.length > 5) assumptions.push(`… plus ${byWeight.length - 5} more analysed holdings`);

  const unknownShare = 100 - coveragePct;
  if (unknownShare > 0) {
    const unknownNames = pos
      .filter((h) => h.ret === null)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map((h) => `${h.name} ${fmt(h.weight)}%`);
    assumptions.push(
      `${fmt(unknownShare)}% of weight has NO per-stock analysis${unknownNames.length ? ` (largest: ${unknownNames.join(", ")})` : ""} — ${
        regimeHalfWidth != null
          ? "the regime-MC half-width below covers this unknown share in one measured band (Wave K7)"
          : "bands widened for the unknown share"
      }`
    );
  }
  assumptions.push(
    `Weighted expected return ${pct(gross)}%/yr over the analysed ${fmt(coveragePct)}% of weight${expense > 0 ? ` − expense drag ${fmt(expense)}%/yr` : " − expense ratio unavailable, 0 drag assumed (stated, never guessed silently)"} → net drift ${pct(annualRatePct)}%/yr`,
  );
  if (input.consensusTiltPct != null) {
    assumptions.push(
      `Investor-rules consensus (fund master: Monika Halan — the sole whitelisted Funds author; her fund-hygiene score from mf-investor-scores) → ${pct(consensusTilt)}%/yr tilt (fund-master tilt halved — each holding's own prediction already carries its own consensus tilt; input (score−50)/50 × 5 clamped ±5, then × 0.5 → capped ±2.5%/yr — the master colours the drift once, never twice)`,
    );
  }
  assumptions.push(
    regimeHalfWidth != null
      ? `Bands ±${fmt(halfWidthAnnualPct)}%/yr half-width = the fund's own stored regime-switching Monte-Carlo 1-year dispersion (${fmt(input.regimeBandHalfWidthPct ?? 0)}% raw, clamped to [${FUND_REGIME_HALF_WIDTH_MIN_PCT}, ${FUND_REGIME_HALF_WIDTH_MAX_PCT}]; Wave K7, 2026-10-28, owner-approved 40yr-investor plan — REPLACING the flat 10% base + 12% × ${fmt(unknownShare)}% unknown-share formula; √time scaled); conviction ${conviction} mirrors coverage (≥70 HIGH, ≥30 MEDIUM, else LOW)`
      : `Bands ±${fmt(halfWidthAnnualPct)}%/yr half-width = 10% base + 12% × ${fmt(unknownShare)}% unknown share (√time scaled); conviction ${conviction} mirrors coverage (≥70 HIGH, ≥30 MEDIUM, else LOW)`,
    `Month-12 path: base ${pct(months[11].basePct)}%, bear ${pct(months[11].bearPct)}%, bull ${pct(months[11].bullPct)}%`,
  );

  return {
    fundName: input.fundName,
    generatedAt: "",
    usable: true,
    insufficientReason: null,
    coveragePct,
    conviction,
    assumptions,
    months,
    disclaimer: FORWARD_PREDICTION_DISCLAIMER,
  };
}
