import type { AccuracyLedger, MethodLeagueRow } from "@/lib/engine/prediction-accuracy";
import type { SkillScoreResult, GrinoldPanel } from "@/lib/engine/skill-score";
import type { ErrorTaxonomyTag } from "@/lib/engine/error-taxonomy";
import type { CrossSectionAudit } from "@/lib/engine/cross-sectional-audit";
import type { SprtResult } from "@/lib/engine/sprt-monitor";

export interface LiveCall {
  ticker: string;
  dateKey: string;
  createdAt: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  refused: boolean;
  realizedPct12m: number | null;
  realizedPct36m: number | null;
  realizedPct60m: number | null;
}

export type LeagueRowX = MethodLeagueRow & {
  skill?: SkillScoreResult | null;
  skillNote?: string | null;
  mincerZarnowitz?: LeagueMz | null;
};

export interface LeagueMz {
  n: number;
  alpha: number;
  beta: number;
  jointP: number;
  verdict: "UNBIASED" | "BIASED" | "INSUFFICIENT";
}

export interface LeagueDm {
  methodA: string;
  methodB: string;
  n: number;
  meanDiff: number;
  verdict: "A_BETTER" | "B_BETTER" | "NO_SIGNIFICANT_DIFFERENCE" | "INSUFFICIENT";
  pValue: number;
  note: string;
}

export interface EvidenceResult {
  n: number;
  decileSpreadPct: number;
  rankIc: number;
  rankIcCI: { lo: number; hi: number; n: number; note: string } | null;
  topDecileMedianPct: number;
  bottomDecileMedianPct: number;
  topVsBottomWinRate: number;
  note: string;
}

export interface IcTermStructure {
  points: Array<{ horizonMonths: number; rankIc: number; n: number }>;
  horizonsMeasured: number;
  bestHorizonMonths: number | null;
  worstHorizonMonths: number | null;
  shape: "DECAYING" | "FLAT" | "RISING" | "INCONSISTENT";
  icSpread: number | null;
  note: string;
}

export interface EvidenceResponse {
  perMaster?: Array<{ master: string; label: string; evidence: Record<string, EvidenceResult | null> }>;
  consensus?: Record<string, EvidenceResult | null>;

  termStructure?: {
    consensus: IcTermStructure | null;
    perMaster: Array<{ master: string; label: string; term: IcTermStructure | null }>;
  };

  headline?: Array<{ key: string; label: string; id: string; evidence: Record<string, EvidenceResult | null> }>;
  calibration?: Array<{ key: string; label: string; bands: Array<{ lo: number; hi: number; n: number; medianReturnPct: number | null; meanReturnPct: number | null; positiveShare: number | null }>; note: string }>;
  overlap?: { avgAbsCorrelation: number | null; effectiveCount: number | null; deflation: number | null; nCompanies: number; note: string } | null;
  capStudy?: { rows: Array<{ level: number; aboveN: number; belowN: number; aboveMedianPct: number | null; belowMedianPct: number | null; separationPp: number | null }>; note: string } | null;
  coverage?: { n: number; coveragePct: number | null; impliedWidthPct: number | null; verdict: string; note: string } | null;
  read?: { rowsRead: number; readCap: number; distinctTickers: number; note: string };
  caveats?: string[];
  note?: string;
  error?: string;
}

export interface AccuracyResponse {
  ledger: AccuracyLedger;
  liveCalls: LiveCall[];
  latestCloses: Record<string, number | null>;
  taxonomyCounts?: Partial<Record<ErrorTaxonomyTag, number>> | null;
  crossSection?: (CrossSectionAudit & { anchorSource: string }) | null;
  weights: {
    current: {
      version: number;
      weights: Record<string, number>;
      updatedAt: string;
      stats: { evaluatedSnapshots: number; factorsAdjusted: number };
    } | null;
    lastLog: { toVersion: number; summary: string; createdAt: string } | null;
  };

  confidenceBlendStore?: {
    version: number;
    buckets: Array<{ sector: string | null; sizeBucket: string | null; hitRatePct: number; n: number }>;
    updatedAt: string;
    stats: { evaluatedSnapshots: number; bucketsWritten: number; signal: string };
  } | null;

  bandCalibrationStore?: {
    version: number;
    tiers: Array<{ tier: "HIGH" | "MEDIUM" | "LOW"; coveragePct: number; n: number; multiplier: number }>;
    updatedAt: string;
    stats: { evaluatedSnapshots: number; tiersLearned: number };
  } | null;

  reliability?: {
    n: number;
    ece: number | null;
    overallBiasPp: number | null;
    buckets: Array<{ band: string; n: number; meanPredictedPUp: number | null; observedUpRate: number | null; gapPp: number | null }>;
    verdict: string;
    recalibrationNote: string | null;
  } | null;

  termStructure?: {
    horizons: Array<{ checkpointMonths: number; n: number; directionHitRatePct: number | null; bandCoveragePct: number | null; dispersionRatio: number | null }>;
    verdict: string;
    scalingDeparture: boolean;
  } | null;

  regimeSkill?: {
    rows: Array<{ regime: string; n: number; directionHitRatePct: number | null; excessN: number; excessHitRatePct: number | null }>;
    unclassified: number;
    regimeDependent: boolean;
    verdict: string;
  } | null;

  regimeCalibration?: {
    rows: Array<{ regime: string; n: number; meanImpliedPUp: number; observedUpRate: number; gapPp: number; brierScore: number; verdict: string }>;
    unclassified: number;
    verdict: string;
  } | null;

  leagueDm?: LeagueDm[] | null;

  grinold?: {
    n: number;
    ic: number | null;
    icCI: { lo: number; hi: number; n: number; note: string } | null;
    breadth: number | null;
    distinctYears: number;
    panel: GrinoldPanel | null;
  } | null;

  sprt?: SprtResult | null;
  read: { rowsRead: number; readCap: number; distinctTickers: number; note: string };
  error?: string;
}

export type CallStatusCode = "MATURED-HIT" | "MATURED-MISS" | "MATURING" | "UNRESOLVABLE" | "REFUSED";
