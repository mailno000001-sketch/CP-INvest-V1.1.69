import type { FundStyleSnapshotLite, FundStyleWatch } from "@/lib/engine/fund-style-drift";

export interface FundRow {
  id: string;
  schemeName: string;
  amfiCode: string | null;
  fundHouse: string | null;
  category: string | null;
  tier: string;
  nav: number | null;
  navDate: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  fundScore: number | null;
  analysisAt: string | null;
  lastSweptAt: string | null;

  sources?: FundSourceSummaryLite[] | null;
}

export interface FundSourceSummaryLite {
  sourceId: string;
  label: string;
  fields: number;
  complete: boolean;
  lastServedAt: string;
  lastFailedAt: string | null;
  evictions: number;
  missing: string[];
}

export interface RegistryStatsLite {
  kind: string;
  entities: number;
  completeEntities: number;

  fundsWithGaps: number;
  flags: number;
  evictions: number;
  perSource: Array<{
    sourceId: string;
    label: string;
    site: string;
    entities: number;
    completeEntities: number;
    fieldsServed: number;
    failures: number;
    evictions: number;
    structured: boolean;
  }>;
  missingFieldCounts: Array<{ field: string; entities: number }>;
}

export interface FundSourceDetailLite {
  sourceId: string;
  label: string;
  fields: string[];
  missing: string[];
  complete: boolean;
  sourceUrl: string | null;
  lastServedAt: string;
  lastFailedAt: string | null;
  failCount: number;
  evictions: number;
}

export interface Pillar {
  label: string;
  score: number | null;
  max: number;
  why: string;
}

export interface FundAnalysisJson {
  pillars: Pillar[];
  holdingsQuality: {
    analysedCount: number;
    unresolvedCount: number;
    weightedIi: number | null;
    weightedCompounder: number | null;
    weightedGrowth: number | null;
  };
  prediction: {
    label: string;
    conviction: string;
    weightedGrowth: number | null;
    valuationMix: { cheap: number; fair: number; rich: number } | null;
    thesis: string;
  };

  investorScores?: MfInvestorScoresJson | null;

  scoreCoverage?: number;
  sourceUrls?: string[];
}

export interface MfInvestorScoreRowJson {
  id: string;
  investor: string;
  approach: string;
  book: string;
  score: number | null;
  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
  rulesMeasured: number | null;
  rulesPassed: number | null;
}

export interface MfInvestorScoresJson {
  rows: MfInvestorScoreRowJson[];
  combinedScore: number | null;

  combinedScoreRaw?: number | null;
  combinedVerdict: string;
  combinedKind: "good" | "warn" | "bad" | "neutral";
  investorsScored: number;
  why: string;
  disclaimer: string;
}

export interface FundListResponse {
  rows?: Array<FundRow & { analysis: FundAnalysisJson | null; holdings: Array<{ stockName: string; ticker: string | null; weightPct: number }> | null }>;
  stats?: {
    total: number;
    deepCount: number;
    byCategory: Array<{ category: string | null; count: number; median3y: number | null }>;
    medianExpenseRatio: number | null;
    topFund: FundRow | null;
  };
  total?: number;
  page?: number;
  pageSize?: number;
  categories?: string[];
  categoryCounts?: Array<{ category: string; count: number }>;
  tierCounts?: { all: number; deep: number; listed: number };
  median3yDeep?: number | null;
  lastSweepAt?: string | null;
  schedule?: { dailyPass?: string; inFlight?: boolean; amfiImportInFlight?: boolean };

  sourceMap?: RegistryStatsLite | null;

  universeChanges?: {
    dateKey: string;
    added: Array<{ schemeName: string; amfiCode: string | null }>;
    removed: Array<{ schemeName: string; amfiCode: string | null }>;
  } | null;
  error?: string;
}

export interface HoldingDetail {
  stockName: string;
  ticker: string | null;
  weightPct: number;
  stockAnalysis: {
    ticker: string;
    companyName: string;
    iiScore: number | null;
    compounderScore: number | null;
    growthPotentialScore: number | null;
    verdict: string | null;
    valuationVerdict: string | null;
  } | null;
}

export interface NavPoint {
  dateKey: string;
  nav: number;
}

export interface NavStats {
  points: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  days: number | null;
  absReturnPct: number | null;
  cagrPct: number | null;
  minNav: number | null;
  maxNav: number | null;
}

export interface ReturnBasis {
  basis: "total-return" | "raw-nav";
  reinvestedPayouts: number;
  note: string;
}

export interface FundDetailResponse {
  fund: FundRow & { analysis: FundAnalysisJson | null; holdings: Array<{ stockName: string; ticker: string | null; weightPct: number }> | null };
  holdings: HoldingDetail[];
  navHistory: NavPoint[];
  navStats: NavStats;

  returnBasis?: ReturnBasis | null;
  categoryMedian: { category: string | null; return3y: number | null; return5y: number | null; deepCount: number } | null;

  sourceFlags?: FundSourceDetailLite[];

  styleHistory?: FundStyleSnapshotLite[];
  styleWatch?: FundStyleWatch | null;

  holdingSectors?: FundHoldingSectorSlice[] | null;

  holdingsChecks?: Array<{
    checkedAt: string;
    sourceName: string;
    holdingsAsOfKey: string | null;
    holdingsCountA: number | null;
    holdingsCountB: number | null;
    weightMatchedPct: number | null;
    verdict: string;
    note: string | null;
  }>;
  error?: string;
}

export interface FundSweepResultLite {
  ok?: boolean;
  candidates?: number;
  deepened?: number;
  holdingsPersisted?: number;
  holdingsUnresolved?: number;
  searches?: number;
  llm?: string;
  growwSourced?: number;
  llmSourced?: number;
  aiSearches?: number;
  aiLlmCalls?: number;
  searchesSaved?: number;
  fetchesSkipped?: number;
  completeFlags?: number;
  fundsWithGaps?: number;
  sourcesServed?: Array<{ sourceId: string; funds: number }>;
  fundName?: string | null;
  fundScore?: number | null;
  predictionLabel?: string;
  stillMissing?: string[];
  error?: string;
}

export interface FundSweepResponse {
  action?: string;
  fund?: FundSweepResultLite;
  error?: string;
}

export interface FundHoldingSectorSlice {
  sector: string;
  weightPct: number;
  linked: number;
  unlinked: number;
}

export interface FundLotLite {
  id: string;
  units: number;
  navRs: number;
  feesInr: number;
  dateKey: string;
}

export interface FundPositionLite {
  id: string;
  amfiCode: string;
  schemeName: string;
  note: string | null;
  archived: boolean;
  units: number;
  avgCostRs: number | null;
  investedRs: number | null;
  navRs: number | null;
  navDateKey: string | null;
  valueRs: number | null;
  unrealizedPnlRs: number | null;
  realizedPnlRs: number;
  lots: FundLotLite[];
}

export interface FundSaleLite {
  id: string;
  schemeName: string;
  amfiCode: string;
  units: number;
  navRs: number;
  feesInr: number;
  realizedPnlInr: number;
  taxLabel: string;
  dateKey: string;
}

export interface FundPositionsResponse {
  positions: FundPositionLite[];
  openPositions: number;
  unitsTotal: number;
  investedRs: number;
  valueRs: number | null;
  unvaluedPositions: number;
  unrealizedPnlRs: number | null;
  realizedTotalRs: number;
  navAsOfKey: string | null;
  note: string;
  recentSales: FundSaleLite[];
  error?: string;
}

export interface FundSellResultLite {
  ok?: boolean;
  positionId: string;
  schemeName: string;
  soldUnits: number;
  proceedsRupees: number;
  realizedPnlRupees: number;
  byTax: { STCG: number; LTCG: number };
  remainingUnits: number;
  archived: boolean;
  note?: string;
  error?: string;
}

export interface FundBuyResultLite {
  ok?: boolean;
  positionId: string;
  unitsAfter: number;
  note?: string;
  error?: string;
}

export type Tier = "all" | "deep" | "listed";

export interface ScenarioOutcomeLite {
  horizonYears: number;
  mode: "LUMPSUM" | "SIP";
  p10FinalPct: number | null;
  p50FinalPct: number | null;
  p90FinalPct: number | null;
  successProbPct: number | null;
}

export interface FundScenariosResponse {
  fundKey: string;
  asOfKey: string | null;
  method: string | null;
  outcomes: ScenarioOutcomeLite[];
}

export interface FundToolsResponse {
  fundId: string;
  schemeName: string;

  terms: {
    exitLoadNote: string | null;

    exitLoadSuggestedPct: number | null;
    benchmarkLabel: string | null;
    sourceUrl: string | null;
    updatedAt: string | null;
    note: string;
  };
  navPoints: number;
  persistence: {
    usable: boolean;
    reason: string | null;
    rows: Array<{ quintile: number; windows: number; medianTrailingPct: number | null; medianForwardPct: number | null }>;
    correlation: number | null;
    topMinusBottomPp: number | null;
    note: string;
  };
  managerEffects: Array<{
    changeDateKey: string;
    fromManager: string | null;
    toManager: string | null;
    beforeMonths: number;
    afterMonths: number;
    beforeCagrPct: number | null;
    afterCagrPct: number | null;
    deltaPp: number | null;
    note: string;
  }>;
  planType: { type: string; note: string };
  note: string;
}

export interface FundOverlapResponse {
  fundA: string;
  fundB: string;
  overlap: {
    positionsCountA: number;
    positionsCountB: number;
    common: Array<{ key: string; byTicker: boolean; weightPctA: number; weightPctB: number }>;
    overlapCoefficient: number;
    verdict: string;
    uniqueToA: string[];
    uniqueToB: string[];
    note: string;
  } | null;
  note: string;
  error?: string;
}

export interface FundRiskMetricsResponse {
  ok: boolean;
  metrics: {
    coverage: { fundPoints: number; benchPoints: number; commonPoints: number; windowYears: number | null };
    totalReturnPct: number | null;
    cagrPct: number | null;
    volPct: number | null;
    sharpe: number | null;
    sortino: number | null;
    maxDrawdownPct: number | null;
    alphaPct: number | null;
    betaPct: number | null;
    trackingErrorPct: number | null;
    trackingDifferencePct: number | null;

    informationRatio: number | null;
    monthsUnderwater: number | null;
    downsideCapturePct: number | null;
    upsideCapturePct: number | null;
    notes: string[];
  };
  coverage: FundRiskMetricsResponse["metrics"]["coverage"];
  benchmarkLabel: string;
  riskFreePct: number | null;
  error?: string;
}

export interface FundOverlapMultiResponse {
  ok: boolean;
  mode: "multi";
  funds: Array<{ id: string; schemeName: string; holdingsCount: number }>;
  pairs: Array<{
    aId: string;
    bId: string;
    aIndex: number;
    bIndex: number;
    coefficient: number | null;
    verdict: string | null;
    commonCount: number | null;
    note?: string;
  }>;
  aggregate: { overlapCoefficient: number | null; avgPairwise: number | null; verdict: string | null; note: string };
  combinedTopHoldings: Array<{ key: string; byTicker: boolean; combinedWeightPct: number; heldByCount: number }> | null;
  combinedSectors: Array<{ sector: string; weightPct: number }> | null;
  resolvedSharePct?: number | null;
  sectorNote: string;
  note: string;
  error?: string;
}
