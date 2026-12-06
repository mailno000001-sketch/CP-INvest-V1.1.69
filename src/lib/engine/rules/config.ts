export const RULE_ENGINE_VERSION = "2.6.1";

export interface CoffeeCanRuleConfig {
  minRevenueGrowthPct: number;
  minRocePct: number;

  fullWindowYears: number;

  nearPassYears: number;

  minTestableYears: number;
}

export interface CompounderRuleConfig {
  minRevenueCagr10yPct: number;
  minEpsCagr10yPct: number;
  minFcfConversion: number;
  maxDebtToEquity: number;
  minRocePct: number;

  minMarginRetention: number;

  minImpliedGrowthPct: number;
}

export interface FinancialStrengthConfig {
  minCurrentRatio: number;
  minQuickRatio: number;
  maxDebtToEquity: number;
  maxNetDebtToEbitda: number;
  minInterestCoverage: number;

  maxDebtToFcf: number;

  minCfoToDebt: number;
}

export interface EarningsQualityConfig {
  minCfoPat: number;
  minFcfPat: number;

  maxReceivablesGrowthExcessPp: number;
  maxInventoryGrowthExcessPp: number;

  maxSharesCagrPct: number;

  maxOtherIncomePct: number;

  maxExceptionalPct: number;
}

export interface ProfitabilityConfig {
  minRoePct: number;
  minRocePct: number;
  minRoicPct: number;
  minRoaPct: number;

  minRoaPctLender: number;

  minMarginStabilityFactor: number;
}

export interface GrowthConfig {
  minRevenueCagr10yPct: number;
  minEpsCagr10yPct: number;
  minPatCagr10yPct: number;

  minConsistencyPct: number;
}

export interface ValuationRuleConfig {
  maxPe: number;
  maxPePbProduct: number;
  minEarningsYieldPct: number;
  minFcfYieldPct: number;

  maxPeVs5yPremiumPct: number;

  maxPeVsSectorPremiumPct: number;
}

export interface ManagementConfig {

  maxSharesCagrPct: number;

  maxPromoterPledgePct: number;

  maxPromoterHoldingDropPct: number;

  maxRelatedPartySharePct: number;

  minDividendYears: number;

  maxDividendPayoutPct: number;

  minImpliedGrowthPct: number;
}

export interface CompetitiveAdvantageConfig {

  minRoceAvg10yPct: number;

  minRoceYearsAbovePct: number;

  waccPct: number;

  minRoicSpreadPp: number;

  minGrossMarginStability: number;

  minMoatScore: number;
}

export interface CashFlowConfig {

  minFcfPositiveYearsPct: number;

  minFcfCagr5yPct: number;

  minFcfMarginPct: number;

  minCfoPatAvg5y: number;

  fcfVsPatCagrTolerancePp: number;
}

export interface MarginOfSafetyConfig {

  minMosBasePct: number;

  minMosConservativePct: number;

  minEarningsYieldMultipleOfGsec: number;

  gsecYieldPct: number;

  maxPeVs5yPremiumPct: number;
}

export interface RiskConfig {

  criticalCfoPatAvg3y: number;
  criticalReceivablesExcessPp: number;
  criticalOtherIncomePct: number;

  criticalDebtToEquity: number;
  criticalNetDebtToEbitda: number;
  minInterestCoverage: number;

  criticalFcfNegativeYearsOf5: number;

  criticalPledgePct: number;
  criticalRelatedPartySharePct: number;

  epsDeclineYears: number;
  epsDeclineDepthRatio: number;

  marginCollapseFromAvg: number;
}

export interface StrictModeConfig {

  defensiveRequireFullPass: boolean;

  coffeeCanRequireAllYears: boolean;

  qcMinRocePct: number;
  qcMinFcfConversion: number;
  qcMinRevenueCagr5yPct: number;
  qcMaxDebtToEquity: number;
  qcMinMarginStability: number;
  qcMaxDilutionPct: number;

  vqMinRuleModeScorePct: number;
  vqMaxPe: number;
  vqMinMosConservativePct: number;
}

export interface RankingWeightsConfig {
  businessQuality: number;
  growth: number;
  roceRoic: number;
  financialStrength: number;
  cashFlow: number;
  management: number;
  valuation: number;
}

export interface ValuationStageConfig {

  cheapNetVote: number;

  reasonableNetVote: number;

  fullyValuedNetVote: number;

  expensiveNetVote: number;

  disagreementSpread: number;

  minMethodsForVerdict: number;
}

export interface BankEngineConfig {
  minRoaPct: number;
  minRoePct: number;
  minNimPct: number;
  maxGnpaPct: number;
  maxNnpaPct: number;
  maxCreditCostPct: number;
  minCrarPct: number;
  minLoanGrowthPct: number;
  minDepositGrowthPct: number;
  minCasaPct: number;
  minProvisionCoveragePct: number;
}

export interface NbfcEngineConfig {
  minRoaPct: number;
  minRoePct: number;
  minNimPct: number;
  maxCostOfFundsPct: number;
  maxGnpaPct: number;
  maxNnpaPct: number;
  maxCreditCostPct: number;
  minCrarPct: number;
  minAumGrowthPct: number;
}

export interface InsuranceEngineConfig {
  minSolvencyRatio: number;
  maxCombinedRatio: number;
  minPremiumGrowthPct: number;

  minVnbMarginPct: number;

  weakVnbMarginPct: number;
}

export interface ManufacturingEngineConfig {
  minRocePct: number;
  minRoicPct: number;
  minAssetTurnoverRetention: number;
  maxDebtToEquity: number;
  minCurrentRatio: number;
  minFcfPositiveYears: number;
}

export interface ItEngineConfig {
  minRevenueCagr5yPct: number;
  minEbitMarginPct: number;
  minRoicPct: number;
  maxClientTopPct: number;
  maxEmployeeCostPct: number;
  minCfoToPat: number;
  minFcfPositiveYearsPct: number;
}

export interface ConsumerEngineConfig {
  minRevenueCagr10yPct: number;
  minMarginStability: number;
  minRocePct: number;
  minFcfConversion: number;
  minMoatScore: number;
}

export interface OrderSignificanceConfig {

  verySignificantPctOfRevenue: number;
  significantPctOfRevenue: number;
  moderatePctOfRevenue: number;

  verySignificantPctOfMcap: number;
}

export interface GrowthPotentialConfig {
  maxHistoricalRevenueCagr: number;
  maxHistoricalEpsCagr: number;
  maxOrderBookGrowth: number;
  maxOrderBookToRevenue: number;
  maxCapacityExpansion: number;
  maxNewContracts: number;
  maxIndustryGrowth: number;
  maxMarketOpportunity: number;
  maxMarginPotential: number;
  maxDebtCapacity: number;
  maxGovernmentSpendingRelevance: number;

  maxManagementGuidance: number;

  maxCapexPipeline: number;

  fullPointsRevenueCagrPct: number;
  fullPointsEpsCagrPct: number;

  fullPointsObGrowthPct: number;

  fullPointsObToRevenueX: number;

  fullPointsCapexPipelinePct: number;

  governmentLinkedSectors: string[];
}

export interface ScenarioConfig {

  fallbackBandFraction: number;

  maxBullMultipleOfMedian: number;

  horizon3mYears: number;
  horizon6mYears: number;
}

export interface RuleEngineConfig {
  coffeeCan: CoffeeCanRuleConfig;
  compounder: CompounderRuleConfig;
  financialStrength: FinancialStrengthConfig;
  earningsQuality: EarningsQualityConfig;
  profitability: ProfitabilityConfig;
  growth: GrowthConfig;
  valuation: ValuationRuleConfig;

  management: ManagementConfig;
  competitiveAdvantage: CompetitiveAdvantageConfig;
  cashFlow: CashFlowConfig;
  marginOfSafety: MarginOfSafetyConfig;
  risk: RiskConfig;
  strictModes: StrictModeConfig;
  weights: RankingWeightsConfig;
  valuationStage: ValuationStageConfig;
  bank: BankEngineConfig;
  nbfc: NbfcEngineConfig;
  insurance: InsuranceEngineConfig;
  manufacturing: ManufacturingEngineConfig;
  it: ItEngineConfig;
  consumer: ConsumerEngineConfig;

  orderSignificance: OrderSignificanceConfig;
  growthPotential: GrowthPotentialConfig;
  scenario: ScenarioConfig;
}

const LENDER_ROA_FLOOR_PCT = 1;

export const DEFAULT_RULE_CONFIG: RuleEngineConfig = {
  coffeeCan: {
    minRevenueGrowthPct: 10,
    minRocePct: 15,
    fullWindowYears: 10,
    nearPassYears: 7,
    minTestableYears: 5,
  },
  compounder: {
    minRevenueCagr10yPct: 10,
    minEpsCagr10yPct: 8,
    minFcfConversion: 0.5,
    maxDebtToEquity: 0.5,
    minRocePct: 15,
    minMarginRetention: 0.8,
    minImpliedGrowthPct: 8,
  },
  financialStrength: {
    minCurrentRatio: 1.5,
    minQuickRatio: 1.0,
    maxDebtToEquity: 1.0,
    maxNetDebtToEbitda: 3.0,
    minInterestCoverage: 3.0,
    maxDebtToFcf: 10,
    minCfoToDebt: 0.2,
  },
  earningsQuality: {
    minCfoPat: 0.8,
    minFcfPat: 0.5,
    maxReceivablesGrowthExcessPp: 5,
    maxInventoryGrowthExcessPp: 10,
    maxSharesCagrPct: 2,
    maxOtherIncomePct: 15,
    maxExceptionalPct: 10,
  },
  profitability: {
    minRoePct: 15,
    minRocePct: 15,
    minRoicPct: 12,
    minRoaPct: 6,

    minRoaPctLender: LENDER_ROA_FLOOR_PCT,
    minMarginStabilityFactor: 0.8,
  },
  growth: {
    minRevenueCagr10yPct: 10,
    minEpsCagr10yPct: 8,
    minPatCagr10yPct: 8,
    minConsistencyPct: 70,
  },
  valuation: {
    maxPe: 25,
    maxPePbProduct: 22.5,
    minEarningsYieldPct: 4,
    minFcfYieldPct: 3,
    maxPeVs5yPremiumPct: 25,
    maxPeVsSectorPremiumPct: 25,
  },

  management: {

    maxSharesCagrPct: 2,

    maxPromoterPledgePct: 5,

    maxPromoterHoldingDropPct: 3,

    maxRelatedPartySharePct: 5,
    minDividendYears: 8,

    maxDividendPayoutPct: 60,

    minImpliedGrowthPct: 8,
  },
  competitiveAdvantage: {
    minRoceAvg10yPct: 15,

    minRoceYearsAbovePct: 60,

    waccPct: 12,

    minRoicSpreadPp: 3,

    minGrossMarginStability: 0.75,

    minMoatScore: 6,
  },
  cashFlow: {

    minFcfPositiveYearsPct: 70,
    minFcfCagr5yPct: 0,
    minFcfMarginPct: 3,
    minCfoPatAvg5y: 0.8,

    fcfVsPatCagrTolerancePp: 5,
  },
  marginOfSafety: {

    minMosBasePct: 15,
    minMosConservativePct: 0,

    minEarningsYieldMultipleOfGsec: 1.5,

    gsecYieldPct: 7.1,
    maxPeVs5yPremiumPct: 25,
  },
  risk: {
    criticalCfoPatAvg3y: 0.5,
    criticalReceivablesExcessPp: 15,
    criticalOtherIncomePct: 25,
    criticalDebtToEquity: 2.5,
    criticalNetDebtToEbitda: 5,
    minInterestCoverage: 1.5,
    criticalFcfNegativeYearsOf5: 4,
    criticalPledgePct: 25,
    criticalRelatedPartySharePct: 10,
    epsDeclineYears: 2,
    epsDeclineDepthRatio: 0.8,
    marginCollapseFromAvg: 0.6,
  },
  strictModes: {
    defensiveRequireFullPass: true,
    coffeeCanRequireAllYears: true,
    qcMinRocePct: 18,
    qcMinFcfConversion: 0.7,
    qcMinRevenueCagr5yPct: 12,
    qcMaxDebtToEquity: 0.5,
    qcMinMarginStability: 0.85,
    qcMaxDilutionPct: 2,
    vqMinRuleModeScorePct: 60,
    vqMaxPe: 25,
    vqMinMosConservativePct: 10,
  },
  weights: {

    businessQuality: 20,
    growth: 15,
    roceRoic: 15,
    financialStrength: 15,
    cashFlow: 10,
    management: 10,
    valuation: 15,
  },
  valuationStage: {

    cheapNetVote: 4,
    reasonableNetVote: 1.5,
    fullyValuedNetVote: -1.5,
    expensiveNetVote: -4,

    disagreementSpread: 4,
    minMethodsForVerdict: 2,
  },
  bank: {

    minRoaPct: LENDER_ROA_FLOOR_PCT,
    minRoePct: 14,
    minNimPct: 3,
    maxGnpaPct: 3,
    maxNnpaPct: 1,
    maxCreditCostPct: 1.5,
    minCrarPct: 14,
    minLoanGrowthPct: 10,
    minDepositGrowthPct: 10,
    minCasaPct: 35,
    minProvisionCoveragePct: 60,
  },
  nbfc: {
    minRoaPct: 1.5,
    minRoePct: 15,

    minNimPct: 5,
    maxCostOfFundsPct: 9,
    maxGnpaPct: 2,
    maxNnpaPct: 1,
    maxCreditCostPct: 2,
    minCrarPct: 15,
    minAumGrowthPct: 15,
  },
  insurance: {

    minSolvencyRatio: 1.8,
    maxCombinedRatio: 100,
    minPremiumGrowthPct: 10,

    minVnbMarginPct: 20,
    weakVnbMarginPct: 10,
  },
  manufacturing: {
    minRocePct: 15,
    minRoicPct: 12,
    minAssetTurnoverRetention: 0.9,
    maxDebtToEquity: 1,
    minCurrentRatio: 1.2,
    minFcfPositiveYears: 7,
  },
  it: {
    minRevenueCagr5yPct: 8,
    minEbitMarginPct: 15,

    minRoicPct: 25,
    maxClientTopPct: 12,
    maxEmployeeCostPct: 62,
    minCfoToPat: 0.9,
    minFcfPositiveYearsPct: 90,
  },
  consumer: {
    minRevenueCagr10yPct: 10,
    minMarginStability: 0.8,

    minRocePct: 20,
    minFcfConversion: 0.6,

    minMoatScore: 7,
  },

  orderSignificance: {
    verySignificantPctOfRevenue: 20,
    significantPctOfRevenue: 10,
    moderatePctOfRevenue: 3,
    verySignificantPctOfMcap: 10,
  },
  growthPotential: {
    maxHistoricalRevenueCagr: 15,
    maxHistoricalEpsCagr: 15,
    maxOrderBookGrowth: 10,
    maxOrderBookToRevenue: 10,
    maxCapacityExpansion: 10,
    maxNewContracts: 10,
    maxIndustryGrowth: 10,
    maxMarketOpportunity: 5,
    maxMarginPotential: 5,
    maxDebtCapacity: 5,
    maxGovernmentSpendingRelevance: 5,
    maxManagementGuidance: 5,

    maxCapexPipeline: 5,
    fullPointsRevenueCagrPct: 15,
    fullPointsEpsCagrPct: 15,
    fullPointsObGrowthPct: 20,
    fullPointsObToRevenueX: 3,

    fullPointsCapexPipelinePct: 25,
    governmentLinkedSectors: [
      "Defence",
      "Railways",
      "Infrastructure",
      "Power",
      "Oil & Gas",
      "PSU",
    ],
  },
  scenario: {
    fallbackBandFraction: 0.25,
    maxBullMultipleOfMedian: 2.0,
    horizon3mYears: 0.25,
    horizon6mYears: 0.5,
  },
};

export function withRuleConfigOverrides(overrides?: Record<string, unknown>): RuleEngineConfig {
  if (!overrides) return DEFAULT_RULE_CONFIG;
  const isPlain = (x: unknown): x is Record<string, unknown> =>
    typeof x === "object" && x !== null && !Array.isArray(x);
  const merge = (base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(over)) {
      if (isPlain(v) && isPlain(base[k])) out[k] = merge(base[k], v);
      else if (typeof v === typeof base[k]) out[k] = v;
    }
    return out;
  };
  return merge(
    DEFAULT_RULE_CONFIG as unknown as Record<string, unknown>,
    overrides
  ) as unknown as RuleEngineConfig;
}
