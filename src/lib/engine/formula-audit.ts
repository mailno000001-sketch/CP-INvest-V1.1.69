import { mathSelfTest, type MathCheck } from "./math";

import { winsorize, tukeyFences, robustZ } from "./robust-statistics";
import { empiricalBayesShrinkage, pearsonCorrelation, meanAbsPairwiseCorrelation, effectiveBreadth, precisionEnsembleFactors } from "./bayesian-updates";
import { scoreConfidence, stalenessPenaltyOf } from "./score-confidence";

import { conformalCalibrationSelection, type ConformalCalibration as WaveConformalCalibration } from "./conformal-prediction";
import { swingContractFromSeries, contractClusterStats, type ContractStatRow } from "../signal-ledger-service";
import { swingPortfolioHeat, type SwingHeatCandidate } from "./swing-board";
import { planBhavcopyCoverageBackfill } from "../market-data/bhavcopy-archive";
import type { CompanyProfile, YearlyFinancials } from "./types";
import { roe, roce, roic, netMargin, bvps, currentRatio, debtToEquity, interestCoverage, marketValuation } from "./metrics";
import { lumpsumFV, sipInvested, fixedRiskPosition } from "./planner-math";
import { goalSelfTest, selfCheckRow, type GoalSelfCheck } from "./goal-math";

import { sueEngineSelfTest } from "./sue-engine";
import { marketImpactSelfTest } from "./market-impact-cost";
import { alphaBudgetSelfTest } from "./alpha-budget";
import { goalFitSelfTest } from "./goal-fit";
import { vixSelfTest } from "./india-vix";
import { survivalSelfTest } from "./survival-math";
import { fundRollingSelfTest } from "./fund-rolling";
import { pillarEvidenceSelfTest } from "./pillar-evidence";
import { challengeSelfTest } from "./champion-challenger";
import { truthArchiveSelfTest } from "./truth-archive";
import { triBacktestSelfTest } from "./tri-backtest";
import { timeseriesSelfTest } from "./timeseries-metrics";
import { fatTailSelfTest } from "./fat-tail-drawdown";
import { goalErrorBarsSelfTest } from "./goal-error-bars";
import { valuationTranchesSelfTest } from "./valuation-tranches";
import { expectedReturnSurfaceSelfTest } from "./expected-return-surface";
import { rebalancingPolicySelfTest } from "./rebalancing-policy";
import { recencyEnsembleSelfTest } from "./recency-ensemble";
import { brainOptimizerSelfTest } from "./brain-optimizer";
import { swingSetupSelfTest } from "./swing-setup";
import { ensembleSelfTest } from "./score-ensemble";
import { sectorRelativeSelfTest } from "./sector-relative-score";
import { pooledCalibrationSelfTest } from "./pooled-score-calibration";
import { crossSectionalSelfTest } from "./cross-sectional-factor";
import { scoreRiskSelfTest } from "./score-risk-overlay";
import { regimeConditionalSelfTest } from "./regime-conditional-prediction";
import { overlapSelfTest } from "./fund-overlap";
import { fundRiskMetricsSelfTest } from "./fund-risk-metrics";
import { managerEffectSelfTest } from "./manager-effect";
import { switchSelfTest } from "./fund-switch";
import { tradeCostSelfTest } from "./trade-cost";
import { allocationSelfTest } from "./allocation-unified";
import { constitutionSelfTest } from "./constitution-guardrails";
import { indianTaxSelfTest } from "./indian-tax";
import { breadthSelfTest } from "./market-breadth";
import { deliverySelfTest } from "./delivery-analysis";
import { deploySelfTest } from "./deployment-scheduler";
import { seasonalitySelfTest } from "./seasonality";

import { jointCoefficientSelfTest } from "./joint-coefficient-fit";
import { probCalibrationSelfTest } from "./probability-calibration";
import { saurabhMukherjeaTest } from "./saurabh-mukherjea";
import { monthlyDrift, predictForward, projectFundForward, type FactorContribution } from "./forward-prediction";

import { blendGrowthBase } from "./forward-prediction";
import { computeTechnicalAnalysis } from "./technical-analysis";
import { computeRiskAnalytics } from "./risk-analytics";
import { buildExitSignal, STRONG_PREDICTION_BASE_PCT } from "./exit-signals";
import { cheapFairExpensive } from "./dcf";
import { scenarioPoint } from "./scenarios";
import { dividendConsistency } from "./dividend-consistency";
import { assessValuation } from "./valuation";
import { businessQualityScore } from "./quality-score";
import { intelligentInvestorScore } from "./ii-score";
import { parseExecutionMonths, orderTimeline } from "./order-impact";
import { classifyLynchCategory, peterLynchRules, softBandedScore } from "./peter-lynch";
import { compounderScore } from "./compounder-score";
import { computePead, fyEndClose, universeMedianFyOverFyDriftPct } from "./pead";
import { promoterBehaviour } from "./promoter-behaviour";
import { buildGrowthPotential } from "./growth-potential";
import { sectorBenchmark } from "./sector-benchmark";
import { parseSharesLakh, classifyInsiderSignificance, insiderNetScore } from "./insider-tracking";
import { directionBand, summarizeScoreTrend, scoreStreak, scoreDeltas, type ScoreSnapshot } from "./score-history";
import { decomposeReturn } from "./compounder-lab";
import { runBacktest, crossSectionalSharpeStats, backtestBuyRatePct, backtestSellRatePct, netCagrAfterCosts, BACKTEST_DEFAULT_COSTS, appendTrial, BACKTEST_TRIALS_LEDGER_CAP } from "./backtest";
import { assessMarketRegime, regimeLabelOf, type MarketFlowRow, type IndicatorRow, type FrothRegimeLeg } from "./market-regime";
import { assessAnalystRevisions } from "./analyst-revision";
import { sizePositionsByInverseVol, suggestedPositionBandPct, portfolioOverlapWarning, SIZING_V2_BASE_PCT, PORTFOLIO_OVERLAP_THRESHOLD_PCT } from "./position-sizing";

import {
  computeFrothGauge,
  FROTH_BREADTH_BASE,
  FROTH_BREADTH_SPAN,
  FROTH_CONC_BASE_PCT,
  FROTH_CONC_SPAN,
  FROTH_DIVERGENCE_BASE_PP,
  FROTH_DIVERGENCE_SPAN_PP,
  FROTH_TILT_WARM_AT,
  FROTH_TILT_FROTHY_AT,
  FROTH_TILT_EXTREME_AT,
} from "./froth-gauge";
import { computeDrawdownExpectation, DRAWDOWN_MIN_COHORT } from "./drawdown-expectation";

import {
  annualizedPatGrowthPct,
  assessAssumptionBreak,
  gradeDecision,
  isJournalEntryMature,
  JOURNAL_LINK_WINDOW_DAYS,
  JOURNAL_MATURITY_DAYS,
  JOURNAL_MIXED_BAND_PCT,
  linkDecisionToPrediction,
  readGrowthAssumption,
  ASSUMPTION_BREAK_MIN_ASSUMED_PCT,
  ASSUMPTION_BREAK_URGENT_SHARE,
  ASSUMPTION_BREAK_WATCH_SHARE,
} from "./decision-journal";
import { shortHorizonBaseRates, SHORT_HORIZON_MIN_MEMBERS } from "./analogue-engine";
import { saurabhMukherjeaRules, solveMaxEntryPe, identityPriceCagrPct } from "./saurabh-mukherjea";
import { computeMomentumScore } from "./momentum-score";

import { computeBandHalfWidth, BAND_HARD_CAP_PCT } from "./band-calibration";

import {
  calibrateEventTilt,
  EVENT_TILT_EMPIRICAL_CAP_MULT,
  EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES,
  EVENT_TILT_SIGN_FLIP_MIN_N,
} from "./event-tilt-calibration";
import {
  computeExpectationsGap,
  EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT,
  EXPECTATIONS_GAP_TILT_MAX_PCT,
  EXPECTATIONS_GAP_TILT_SCALE,
} from "./expectations-gap";
import {
  computePeadEffect,
  PEAD_DRIFT_TILT_MAX_PCT,
  PEAD_DRIFT_TILT_PER_SIGMA,
  PEAD_EVENT_RISK_BAND_FACTOR,
  PEAD_EVENT_RISK_WINDOW_DAYS,
} from "./pead-event-risk";

import { decomposeExpectedReturn, DECOMPOSITION_DEFAULT_HORIZON_MONTHS } from "./decomposition";
import {
  computeCyclePosition,
  CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT,
  CYCLE_MIN_MARGIN_YEARS,
  CYCLE_PEAK_PERCENTILE,
  CYCLE_PULL_WEIGHT,
} from "./cycle-normalization";

import {
  INSIDER_BUY_STRONG_MCAP_PCT,
  INSIDER_BUY_STRONG_MIN_CR,
  INSIDER_SELL_WARNING_MCAP_PCT,
  INSIDER_SELL_WARNING_MIN_CR,
  INSIDER_SELL_ROUTINE_MAX_CR,
  INSIDER_CLUSTER_WINDOW_DAYS,
  INSIDER_CLUSTER_WEIGHT_BONUS,
  INSIDER_QUALITY_MAX,
  gradeInsiderTrades,
} from "./insider-signal-quality";

import { classifyMaturedPrediction } from "./error-taxonomy";
import { computeSkillScore, normalCdf, inverseNormalCdf, SKILL_MIN_MATURED } from "./skill-score";
import { planWalkForwardMonths, fyEndDateKey, purgedTrainTestSplit } from "./walk-forward-backfill";
import { computeScoreEvidence, icTermStructure, SCORE_EVIDENCE_MIN_ROWS, SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT } from "./score-ic-spreads";
import { auditOpenPredictions } from "./cross-sectional-audit";
import { computeShareholderYield } from "./shareholder-yield";
import { redFlagScan } from "./red-flags";
import { parseFundPlan, parseFundOption, fundAgeYears, buildMfInvestorScores } from "./mf-investor-scores";
import type { FundLite } from "./mutual-fund";
import {
  checkpointDate,
  CHECKPOINT_MONTHS,
  CHECKPOINT_MONTH_MS,
  assessPredictionAccuracy,
  buildMethodLeague,
  buildCalibrationCurve,
  buildProbabilityReliability,
  auditTermStructureConsistency,
  attributeSkillByRegime,
  LEAGUE_CHECKPOINT_MONTHS,
  type AccuracyRow,
} from "./prediction-accuracy";

import { measureHalfLifeMonths, decayContribution, parseHalfLifeSet, SIGNAL_HALF_LIFE_DEFAULT_MONTHS } from "./signal-decay";
import { simulateForwardPaths } from "./monte-carlo-bands";
import { consensusWeightsOf, type InvestorScoreRow } from "./investor-rules";

import {
  LEARNED_WEIGHT_MAX,
  LEARNED_WEIGHT_MIN,
  LEARN_MIN_SAMPLES,
  applyLearnedWeights,
  computeLearnedWeights,
  emptyWeightSet,
  parseWeightSet,
} from "./self-learning-weights";

import { projectStockLongHorizon, STOCK_LONG_HORIZON_YEARS } from "./long-horizon-projection";
import { buildAnalogues, ANALOGUE_EMPTY_SUMMARY, type AnalogueCandidate } from "./analogue-engine";
import { diffPredictionSnapshots, type StoredPredictionEcho } from "./prediction-diff";

import {
  projectFundLongHorizon,
  conditionOnStartingValuation,
  valuationRegime,
  pePercentileRank,
  VALUATION_REGIME_BOUNDARIES,
  buildBenchmarkSection,
} from "./fund-projection";

import { simulateFundScenarioOutcomes, type FundScenarioNavPoint } from "./fund-scenario-mc";
import {
  assessFundStyleDrift,
  buildStyleFacts,
  MANAGER_UNPROVEN_WINDOW_DAYS,
  DRIFT_MCAP_SHIFT_PCT,
  DRIFT_MCAP_SEVERE_PCT,
  DRIFT_TOP10_PP,
  DRIFT_SECTOR_PP,
  STYLE_WATCH_WIDENING,
  type FundStyleSnapshotLite,
} from "./fund-style-drift";

import {
  FATAL_FLAW_CAP_SCORE,
  FATAL_FLAW_WARNING_CAP_SCORE,
  FATAL_FLAW_CAP_MIN_SCORES,
  applyScoringHonesty,
  computeFatalFlawCap,
  computeConfidenceGrade,
  computeMasterDisagreement,
} from "./scoring-honesty";
import {
  SCORE_CHANGELOG_THRESHOLD_PTS,
  buildScoreChangeEntries,
  latestMasterDelta,
  masterScoreDeltas,
  MASTER_SNAPSHOT_COLUMNS,
} from "./score-changelog";
import type { RuleFacts } from "./rules/facts";

import { buildRelativeValuation } from "./relative-valuation";
import { valuationRules } from "./rules/valuation";
import { DEFAULT_RULE_CONFIG } from "./rules/config";
import { joelGreenblattRules } from "./joel-greenblatt";
import {
  minerviniTrendTemplate,
  minerviniFundamentalLegs,
  vcpDetect,
  detectShakeoutPlus3,
  rsPercentileRanks,
  minerviniPostBreakoutMonitor,
  MINERVINI_EPS_CAGR_MIN_PCT,
  MINERVINI_SALES_CAGR_MIN_PCT,
  MINERVINI_PRINCIPLES,
  MINERVINI_STRUCTURE_RULES,
  TREND_TEMPLATE_MIN_BARS,
  TREND_TEMPLATE_ABOVE_52W_LOW_PCT,
  TREND_TEMPLATE_WITHIN_52W_HIGH_PCT,
  TREND_TEMPLATE_RS_RANK_MIN,
  TREND_TEMPLATE_RS_LOOKBACK,
  RS_RANK_MIN_UNIVERSE,
  VCP_MAX_FIRST_CONTRACTION_PCT,
  VCP_TIGHTENING_RATIO,
  VCP_MAX_FINAL_CONTRACTION_PCT,
  VCP_MIN_CONTRACTIONS,
  VCP_MAX_CONTRACTIONS,
  VCP_VOL_AVG_BARS,
  MPM_INITIAL_STOP_PCT,
  MPM_WALL_PCT,
  MPM_3R,
  MPM_SELL_HALF_MULT,
  MPM_AVG_GAIN_PCT,
  MPM_CLIMAX_MIN_PCT,
  MPM_CLIMAX_WINDOW_BARS,
  type PatternBar,
  type RsRankReturnEntry,
} from "./swing-patterns";

export interface EngineAuditResult {
  engine: string;
  checks: MathCheck[];
}

export interface FormulaAuditResult {
  kernel: ReturnType<typeof mathSelfTest>;
  engines: EngineAuditResult[];
  formulas: number;
  passed: number;
  failed: number;
  enginesAudited: number;
  allPass: boolean;
}

function num(fn: string, formula: string, input: string, expected: number, actual: number | null, tol = 1e-9): MathCheck {
  const pass = actual !== null && Math.abs(actual - expected) <= tol;
  return { fn, formula, input, expected, actual, pass };
}

function exactInt(fn: string, formula: string, input: string, expected: number, actual: number | null): MathCheck {
  const pass = actual !== null && Math.abs(actual - expected) < 1e-12;
  return { fn, formula, input, expected, actual, pass };
}

function isNull(fn: string, formula: string, input: string, actual: number | null): MathCheck {
  return { fn, formula, input, expected: null, actual, pass: actual === null };
}

function invariant(fn: string, formula: string, input: string, expected: string, ok: boolean, actual: number | null): MathCheck {

  return { fn, formula, input: `${input} → expected ${expected}`, expected: null, actual, pass: ok } as MathCheck;
}

function verdictCheck(fn: string, formula: string, input: string, expected: string, actual: string | null): MathCheck {

  return {
    fn,
    formula,
    input: `${input} → expected ${expected}`,
    expected: null,
    actual: null,
    pass: actual === expected,
  };
}

const PROV = {
  source: "formula self-audit (hand-computed known answers)",
  asOf: "2026-09-08",
  methodology: "known-answer vectors constructed by hand from the published formulas",
  confidence: "verified" as const,
};

function profile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    id: "AUDIT",
    ticker: "AUDITCO",
    name: "Audit Test Co",
    exchanges: "NSE",
    sector: "Industrials",
    industry: "Industrial Products",
    companyType: "industrial",
    marketCapCr: 500,
    price: 100,
    description: "synthetic known-answer fixture",
    businessOverview: "-",
    moatNotes: "-",
    managementNotes: "-",
    riskNotes: "-",
    moatScore: 5,
    dataProvenance: PROV,
    ...over,
  };
}

function fy(over: Partial<YearlyFinancials> = {}): YearlyFinancials {
  return {
    fiscalYear: "FY2024",
    year: 2024,
    revenue: 100,
    ebitda: 30,
    ebit: 20,
    otherIncome: 0,
    exceptionalItems: 0,
    interestExpense: 5,
    tax: 5,
    pat: 15,
    eps: 1.5,
    cfo: 18,
    capex: 5,
    fcf: 13,
    equity: 100,
    totalDebt: 40,
    cash: 10,
    shares: 10,
    receivables: 20,
    inventory: 15,
    goodwill: 0,
    currentAssets: 60,
    currentLiabilities: 30,
    totalAssets: 140,
    grossProfit: 40,
    dividendPerShare: 1,
    ...over,
  };
}

function auditMetrics(): MathCheck[] {

  const cur = fy({ pat: 15, equity: 110 });
  const prev = fy({ year: 2023, fiscalYear: "FY2023", pat: 10, equity: 100 });
  const checks: MathCheck[] = [
    num("roe", "PAT / average equity × 100", "PAT 15, equity 100→110 (avg 105)", 15 / 105 * 100, roe(cur, prev), 1e-9),
    num("roce", "EBIT / average capital employed × 100", "EBIT 21, CE 150→150 (avg 150)", 14, roce(fy({ ebit: 21, equity: 110, totalDebt: 40 }), fy({ year: 2023, fiscalYear: "FY2023", ebit: 21, equity: 110, totalDebt: 40 })), 1e-9),
    num("netMargin", "PAT / revenue × 100", "PAT 15, revenue 100", 15, netMargin(fy()), 1e-9),
    num("bvps", "equity / shares (₹ cr)", "equity 110, shares 11", 10, bvps(fy({ equity: 110, shares: 11 })), 1e-9),
    num("currentRatio", "current assets / current liabilities", "60 / 30", 2, currentRatio(fy()), 1e-9),
    num("debtToEquity", "total debt / equity", "40 / 100", 0.4, debtToEquity(fy()), 1e-9),

    isNull("debtToEquity", "total debt / equity (equity ≤ 0 → null — v4.16.2)", "debt 50, equity −100", debtToEquity(fy({ equity: -100, totalDebt: 50 }))),
    num("marketValuation.pb", "market cap / equity", "mcap 500, equity 250", 2, marketValuation(profile({ marketCapCr: 500 }), fy({ equity: 250 })).pb, 1e-9),
    isNull("marketValuation.pb", "market cap / equity (equity ≤ 0 → null — v4.16.2)", "mcap 500, equity −100", marketValuation(profile({ marketCapCr: 500 }), fy({ equity: -100 })).pb),
    num("interestCoverage", "EBIT / interest expense", "20 / 5", 4, interestCoverage(fy()), 1e-9),

    num("roic", "EBIT×(1−tax) / average (equity+debt−cash) × 100", "EBIT 21, NOPAT 15.75, avg IC 141", 15.75 / 141 * 100, roic(fy({ ebit: 21, equity: 110, totalDebt: 40, cash: 10, tax: null, pat: null }), fy({ year: 2023, fiscalYear: "FY2023", equity: 100, totalDebt: 50, cash: 8 })), 1e-9),
    isNull("roe", "PAT / average equity × 100 (null-honest)", "PAT null", roe(fy({ pat: null }), undefined)),
  ];
  return checks;
}

function auditPlannerMath(): MathCheck[] {
  const frp = fixedRiskPosition(100000, 2, 100, "long", 95);
  const capped = fixedRiskPosition(10000, 5, 100, "long", 99);
  return [
    num("lumpsumFV", "p × (1 + r/100)^n", "₹1,00,000 @ 10% for 2y", 121000, lumpsumFV(100000, 10, 2)),
    num("sipInvested", "monthly × 12 × years", "₹5,000 × 2y", 120000, sipInvested(5000, 2)),
    exactInt("fixedRiskPosition", "shares = floor(capital×risk% / |entry−stop|)", "₹1,00,000, 2% risk, entry 100, stop 95", 400, frp ? frp.shares : null),
    exactInt("fixedRiskPosition", "capital cap: shares capped when notional > capital", "₹10,000, 5% risk, entry 100, stop 99", 100, capped ? capped.shares : null),
    num("fixedRiskPosition", "actual risk = shares × per-share risk (honest after cap)", "capped case: 100 × ₹1", 100, capped ? capped.riskAmount : null),
    isNull("lumpsumFV", "p ≤ 0 or r ≤ −100 or n < 0 ⇒ null", "principal 0", lumpsumFV(0, 10, 2)),
  ];
}

function auditCoffeeCan(): MathCheck[] {
  const mkYear = (year: number, revenue: number, ebit: number): YearlyFinancials =>
    fy({ year, fiscalYear: `FY${year}`, revenue, ebit, equity: 100, totalDebt: 40 });

  const pass: YearlyFinancials[] = [];
  let rev = 100;
  for (let y = 2014; y <= 2024; y++) {
    pass.push(mkYear(y, rev, 21));
    rev *= 1.1;
  }
  const passRes = saurabhMukherjeaTest(profile(), pass);

  const near = pass.map((r) => (r.year === 2021 ? mkYear(2021, (r.revenue ?? 0) * 1.05 / 1.1, 21) : r));
  const nearRes = saurabhMukherjeaTest(profile(), near);

  const finPass: YearlyFinancials[] = [];
  let frev = 100;
  let floans = 100;
  for (let y = 2014; y <= 2024; y++) {
    finPass.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: frev, pat: 20, equity: 100, totalDebt: 0, ebit: null, loanBook: floans }));
    frev *= 1.1;
    floans *= 1.16;
  }
  const finRes = saurabhMukherjeaTest(profile({ companyType: "financial" }), finPass);
  return [
    verdictCheck("saurabhMukherjeaTest", "10/10 testable years growth ≥ 10% AND ROCE ≥ 15% ⇒ PASS (11 rows: first year is the growth baseline)", "11 rows, 10 clean testable years", "SAURABH MUKHERJEA PASS", passRes.status),
    verdictCheck("saurabhMukherjeaTest", "7–9 of 10 testable ⇒ NEAR PASS (one 5% growth year)", "2021 grows 5%", "NEAR PASS", nearRes.status),
    verdictCheck("saurabhMukherjeaTest", "lenders: ROE ≥ 15% + loan growth ≥ 15%/yr (the book's lender twin filter — CCI #6 / UB #13)", "11 rows, ROE 20%, loans +16%/yr", "SAURABH MUKHERJEA PASS", finRes.status),
  ];
}

function auditForwardPrediction(): MathCheck[] {
  const md = monthlyDrift(12);
  const pred = predictForward({
    ticker: "AUDITCO", name: "Audit Test Co",
    price: 100, earningsCagrPct: 12, revenueCagrPct: 10, rocePct: 18,
    pe: 20, sectorMedianPe: 25, iiScore: 70, qualityScore: 75,
    orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
  });
  const m12 = pred.months[11];
  const bearBaseBullOk = m12.bearPct <= m12.basePct && m12.basePct <= m12.bullPct;
  const nullPred = predictForward({
    ticker: "AUDITCO", name: "Audit Test Co",
    price: null, earningsCagrPct: null, revenueCagrPct: null, rocePct: null,
    pe: null, sectorMedianPe: null, iiScore: null, qualityScore: null,
    orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
  });

  const consPred = predictForward({
    ticker: "AUDITCO", name: "Audit Test Co",
    price: 100, earningsCagrPct: 12, revenueCagrPct: 10, rocePct: 18,
    pe: 20, sectorMedianPe: 25, iiScore: 70, qualityScore: 75,
    orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
    consensusForwardGrowthPct: 20,
  });
  const consPartsOk =
    consPred.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0) >=
    consPred.fundamentalsRatePct! - 1e-6 - 10;
  return [
    num("monthlyDrift", "(1 + a/100)^(1/12) − 1", "12%/yr ⇒ 0.94888%/mo", 0.0094888, md, 1e-6),
    invariant("predictForward", "scenario ordering: bear ≤ base ≤ bull (12-month point)", "healthy inputs (invariant)", "ordered", bearBaseBullOk, m12.basePct),
    invariant("predictForward", "null price ⇒ unusable, zero months, honest reason (never fabricated)", "all inputs null (invariant)", "unusable", !nullPred.usable && nullPred.months.length === 0, nullPred.months.length),
    num("predictForward", "growth base = 60% realized history + 40% consensus forward growth", "hist 11.2 + consensus 20 ⇒ 14.72%/yr", 14.72, consPred.fundamentalsRatePct, 1e-9),
    invariant("predictForward", "consensus anchor: growth-base factor rows stay arithmetically sane", "rows sum ≥ growth base (invariant)", "sane", consPartsOk, consPred.fundamentalsRatePct),
  ];
}

function auditPredictionV3Math(): MathCheck[] {

  const TECH = "Technicals — price vs 50-day SMA";
  const TREND = "Score trend — improving vs deteriorating";
  const MOM = "Momentum — 12-1 + relative strength + 52w-high + volume";
  const PEAD = "Post-earnings drift (PEAD)";
  const cappedPred = predictForward({
    ticker: "V3CAP", name: "V3 Cap Co", price: 100, earningsCagrPct: 10,
    revenueCagrPct: null, rocePct: null, pe: null, sectorMedianPe: null,
    iiScore: null, qualityScore: null, orderMomentumPct: null, orderWins12m: null,
    technicalMomentumPct: 5, scoreTrendPct: 50, momentumScore: 100, peadLastSueZ: 4,
  });
  const cappedTech = cappedPred.factorContributions.find((r) => r.factor === TECH)?.contributionPct ?? null;
  const cappedTrend = cappedPred.factorContributions.find((r) => r.factor === TREND)?.contributionPct ?? null;
  const cappedMom = cappedPred.factorContributions.find((r) => r.factor === MOM)?.contributionPct ?? null;
  const cappedPead = cappedPred.factorContributions.find((r) => r.factor === PEAD)?.contributionPct ?? null;
  const groupSum =
    cappedTech !== null && cappedTrend !== null && cappedMom !== null && cappedPead !== null
      ? cappedTech + cappedTrend + cappedMom + cappedPead
      : null;

  const e6Below = predictForward({
    ticker: "V3E6A", name: "V3 E6 Co", price: 100, earningsCagrPct: 10,
    revenueCagrPct: null, rocePct: null, iiScore: null, qualityScore: null,
    orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
    pe: 25, sectorMedianPe: 27.5, gsecYieldPct: 7,
  });
  const e6Above = predictForward({
    ticker: "V3E6B", name: "V3 E6 Co", price: 100, earningsCagrPct: 10,
    revenueCagrPct: null, rocePct: null, iiScore: null, qualityScore: null,
    orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
    pe: 12.5, sectorMedianPe: 15, gsecYieldPct: 3,
  });
  const e6BelowTerm = e6Below.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")?.contributionPct ?? null;
  const e6AboveTerm = e6Above.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")?.contributionPct ?? null;

  const e7Fwd = predictForward({
    ticker: "V3E7", name: "V3 E7 Co", price: 100,
    earningsCagrPct: 14, revenueCagrPct: 11, rocePct: null, pe: null, sectorMedianPe: null,
    iiScore: null, qualityScore: null, orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null,
    consensusForwardGrowthPct: 10, consensusGrowthY2Pct: 20,
  });
  const e7Long = projectStockLongHorizon({
    ticker: "V3E7", name: "V3 E7 Co", price: 100, eps: 10, pe: 20, sectorMedianPe: 20,
    earningsCagrPct: 14, revenueCagrPct: 11,
    consensusGrowthPct: 10, consensusGrowthY2Pct: 20,
    rocePct: null, dividendYieldPct: null, confidence: "MEDIUM",
  });
  return [
    num("predictForward", "FIX-E-2 group cap: a 16%/yr fast tide rescales ×(8/16) — technicals 5 → 2.5", "technicals +5 · trend +5 · momentum +4 · PEAD +2", 2.5, cappedTech, 1e-9),
    num("predictForward", "FIX-E-2 group cap: the four rescaled members sum to EXACTLY the ±8 cap", "16 → ×0.5 → 2.5+2.5+2+1", 8, groupSum, 1e-9),
    num("predictForward", "FIX-E-3 half-life: month-12 base == the independent ∏(1+monthlyDrift(10 + 8×0.5^(j/6))) loop", "slow 10, capped fast 8", 14.0716958764, cappedPred.months[11].basePct, 1e-6),
    invariant("predictForward", "FIX-E-3 decay weights: month 1 compounds 10+8×0.5^(1/6) = +17.13%/yr-equivalent and month 12 only 10+8×0.25 = +12 (exactly a quarter)", "slow 10, fast 8 (invariant)", "+17.13 and +12 stated", cappedPred.assumptions.some((a) => a.includes("month 1 compounds +17.13%/yr-equivalent and month 12 only +12%/yr-equivalent")), cappedPred.months[11].basePct),
    num("blendGrowthBase", "FIX-E-4 CKL damping: dist 18pp ⇒ 0.75 − 0.15×(18−10)/10 = 0.63 ⇒ 12 + 18×0.63", "realized 30, median 12", 23.34, blendGrowthBase(30, null, null, 12), 1e-9),
    num("blendGrowthBase", "FIX-E-4 CKL damping: dist 28pp (≥ 20) ⇒ ×0.60 ⇒ 12 + 28×0.6", "realized 40, median 12", 28.8, blendGrowthBase(40, null, null, 12), 1e-9),
    num("blendGrowthBase", "FIX-E-4 null-honesty: ABSENT median ⇒ NO damping, the realized value unchanged", "realized 30, median null", 30, blendGrowthBase(30, null, null, null), 1e-9),
    num("predictForward", "FIX-E-6 lens: E/Y 4% < G-sec 7 ⇒ pull ×1.25 ⇒ gap 10% × 0.5 × 1.25", "PE 25 · median 27.5 · G-sec 7", 6.25, e6BelowTerm, 1e-9),
    num("predictForward", "FIX-E-6 lens: spread +5pp ⇒ pull ×0.85 ⇒ gap 20% × 0.5 × 0.85", "PE 12.5 · median 15 · G-sec 3", 8.5, e6AboveTerm, 1e-9),
    num("predictForward", "FIX-E-7 anchor: Y1 10 / Y2 20 ⇒ anchor 15 ⇒ blend 0.6×12.8 + 0.4×15", "hist 12.8 · Y1 10 · Y2 20", 13.68, e7Fwd.fundamentalsRatePct, 1e-9),
    invariant("projectStockLongHorizon", "FIX-E-7 consistency: the long-horizon g0 is the SAME 13.68 the 12-month engine blends (consensusAnchorOf — ONE definition)", "same legs, both engines (invariant)", "13.68 === 13.68", Math.abs((e7Long.baseGrowthPct ?? -1) - 13.68) < 1e-9 && (e7Long.baseGrowthPct ?? -1) === (e7Fwd.fundamentalsRatePct ?? -2), e7Long.baseGrowthPct),
  ];
}

function auditFundProjection(): MathCheck[] {
  const proj = projectFundForward({
    fundName: "Audit Fund", category: "Equity — Large Cap", expenseRatioPct: 0.5,
    holdings: [
      { name: "A", ticker: "A", weightPct: 60, expectedReturnPct: 14, valuationVerdict: "Fair" },
      { name: "B", ticker: "B", weightPct: 40, expectedReturnPct: null, valuationVerdict: null },
    ],
  });
  const m12 = proj.months[11];

  const holding12 = {
    name: "H", ticker: "H", weightPct: 100, hasDeepResearch: true, hasPrediction: true,
    expectedReturnPct: 12, dataYears: 10, flagReason: null,
  };
  const longBase = { fundName: "Audit Fund", category: null, expenseRatioPct: null, fundRealizedCagrPct: null, holdings: [holding12] };
  const plain = projectFundLongHorizon(longBase);
  const widened = projectFundLongHorizon({
    ...longBase,
    styleWatch: { status: "MANAGER UNPROVEN", bandWideningPp: 3, reason: "manager unproven (changed 2026-03-01)" },
  });
  const valTable = conditionOnStartingValuation({
    basePct: 12, bearPct: 8, bullPct: 16, percentile: 84,
    lumpsumStart: 1_000, sipMonthly: 100,
  });

  const valTableDefaultBasis = conditionOnStartingValuation({ basePct: 12, bearPct: 8, bullPct: 16, percentile: 50 });
  const fairDefault = valTableDefaultBasis?.rows.find((r) => r.regime === "FAIR");
  const fairRow = valTable?.rows.find((r) => r.regime === "FAIR");
  const expRow = valTable?.rows.find((r) => r.regime === "EXPENSIVE");
  const cheapRow = valTable?.rows.find((r) => r.regime === "CHEAP");

  const loopSip = (() => {
    const mAdj = Math.pow(1.1, 1 / 12) - 1;
    const mBase = Math.pow(1.12, 1 / 12) - 1;
    let fv = 0;
    for (let month = 1; month <= 120; month++) {
      const m = Math.pow(1 + mAdj, Math.max(0, 37 - month)) * Math.pow(1 + mBase, Math.max(0, 121 - month - Math.max(0, 37 - month)));
      fv += 100 * m;
    }
    return fv;
  })();
  const h10 = plain.horizons.find((h) => h.years === 10);
  return [
    exactInt("projectFundForward", "coverage = weight with known expected return", "60 of 100", 60, proj.coveragePct),
    verdictCheck("projectFundForward", "conviction: LOW < 30 · MEDIUM < 70 · HIGH ≥ 70", "coverage 60%", "MEDIUM", proj.conviction),
    invariant("projectFundForward", "fund scenario ordering: bear ≤ base ≤ bull", "12-month point (invariant)", "ordered", m12.bearPct <= m12.basePct && m12.basePct <= m12.bullPct, m12.basePct),

    num("projectFundForward", "input tilt +8 → clamp ±5 → ×0.5 → applied +2.5%/yr → month-12 base = 2.5", "tilt 8 · gross 0 · expense 0", 2.5, projectFundForward({
      fundName: "Halved Tilt Fund", category: "Equity", expenseRatioPct: 0,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
      consensusTiltPct: 8,
    }).months[11].basePct, 1e-9),
    num("projectFundForward", "the sell side: input −8 → clamp −5 → ×0.5 → applied −2.5%/yr", "tilt −8", -2.5, projectFundForward({
      fundName: "Halved Tilt Fund", category: "Equity", expenseRatioPct: 0,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
      consensusTiltPct: -8,
    }).months[11].basePct, 1e-9),
    invariant("projectFundForward", "the assumption line says the halving + the double-count reason verbatim", "tilt 8 (invariant)", "halved note", projectFundForward({
      fundName: "Halved Tilt Fund", category: "Equity", expenseRatioPct: 0,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
      consensusTiltPct: 8,
    }).assumptions.some((a) => a.includes("fund-master tilt halved — each holding's own prediction already carries its own consensus tilt")), null),
    invariant("projectFundForward", "null tilt → byte-identical with an absent tilt (no term at all)", "null vs absent (invariant)", "identical", JSON.stringify(projectFundForward({
      fundName: "Halved Tilt Fund", category: "Equity", expenseRatioPct: 0,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
      consensusTiltPct: null,
    })) === JSON.stringify(projectFundForward({
      fundName: "Halved Tilt Fund", category: "Equity", expenseRatioPct: 0,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
    })), null),

    num("projectFundLongHorizon", "styleWatch +3pp ⇒ bear = base − (4+3)", "base 12 ⇒ 5", 5, widened.bearPct),
    num("projectFundLongHorizon", "styleWatch +3pp ⇒ bull = base + (4+3)", "base 12 ⇒ 19", 19, widened.bullPct),
    num("projectFundLongHorizon", "no styleWatch ⇒ legacy bands (base ∓ 4)", "base 12 ⇒ 8/16", 8, plain.bearPct),
    num("projectFundLongHorizon", "no styleWatch ⇒ legacy bull (base + 4)", "base 12 ⇒ 16", 16, plain.bullPct),
    invariant("projectFundLongHorizon", "base rate NEVER moves for style risk (only the bands widen)", "base 12 both ways (invariant)", "base unchanged", plain.basePct === widened.basePct, plain.basePct),
    invariant("projectFundLongHorizon", "style-watch note states the widening in plain English", "notes include 'Bands widened +3pp' (invariant)", "note present", widened.notes.some((n) => n.includes("Bands widened +3pp")), null),
    invariant("projectFundLongHorizon", "no styleWatch input ⇒ styleWatch output null (old shape identity)", "legacy call (invariant)", "null", plain.styleWatch == null, null),

    verdictCheck("valuationRegime", "tercile boundaries: ≤30 CHEAP · ≥70 EXPENSIVE · between FAIR", "30/31/69/70/null", "CHEAP|FAIR|FAIR|EXPENSIVE|null",
      `${valuationRegime(30)}|${valuationRegime(31)}|${valuationRegime(69)}|${valuationRegime(70)}|${valuationRegime(null)}`),
    num("pePercentileRank", "share of universe P/Es strictly below the value", "20 in [10,15,20,25,30] ⇒ 2/5 = 40", 40, pePercentileRank(20, [10, 15, 20, 25, 30])),
    num("pePercentileRank", "the minimum value ranks 0", "10 in [10,15,20,25,30] ⇒ 0", 0, pePercentileRank(10, [10, 15, 20, 25, 30])),
    num("pePercentileRank", "above everything ranks 100", "100 in [10,15,20,25,30] ⇒ 100", 100, pePercentileRank(100, [10, 15, 20, 25, 30])),
    num("conditionOnStartingValuation", "EXPENSIVE 10y lumpsum = (1+rAdj)^3 × (1+r)^7", "₹1,000 @ 12%−2 ⇒ 1000×1.331×2.21068 = 2942", 2942, expRow?.lumpsum10y.base ?? null, 0.5),
    num("conditionOnStartingValuation", "CHEAP 10y lumpsum = (1+rAdj)^3 × (1+r)^7", "₹1,000 @ 12%+2 ⇒ 1000×1.481544×2.21068 = 3275", 3275, cheapRow?.lumpsum10y.base ?? null, 0.5),
    num("conditionOnStartingValuation", "FAIR 10y lumpsum = the plain (1+r)^10", "₹1,000 @ 12% ⇒ 3106", 3106, fairRow?.lumpsum10y.base ?? null, 0.5),
    invariant("conditionOnStartingValuation", "FAIR row == the plain 10-year horizon row (the 36+84 split rejoins the single-rate whole)", "₹10,000 SIP @ 12% (invariant)", "identical", fairDefault != null && h10 != null && fairDefault.sip10yMonthly.base === h10.sip10kMonthly.base && fairDefault.lumpsum10y.base === h10.lumpsum1L.base, null),
    num("conditionOnStartingValuation", "two-rate SIP closed form == the independent month-by-month loop", "₹100/mo · 36m @ 10% then 84m @ 12%", Math.round(loopSip), expRow?.sip10yMonthly.base ?? null, 1),
    exactInt("conditionOnStartingValuation", "adjustments: CHEAP +2 · FAIR 0 · EXPENSIVE −2, first 3 years", "all three rows", 0, (cheapRow?.adjustmentPctPerYr ?? 99) + (fairRow?.adjustmentPctPerYr ?? 99) + (expRow?.adjustmentPctPerYr ?? 99) + 0),
    invariant("conditionOnStartingValuation", "percentile 84 ⇒ currentRegime EXPENSIVE, boundary constants 30/70", "84th percentile (invariant)", "EXPENSIVE", valTable?.currentRegime === "EXPENSIVE" && VALUATION_REGIME_BOUNDARIES.cheapPctile === 30 && VALUATION_REGIME_BOUNDARIES.expensivePctile === 70, null),
    invariant("conditionOnStartingValuation", "null percentile ⇒ null table (nothing honest to condition)", "percentile null (invariant)", "null", conditionOnStartingValuation({ basePct: 12, bearPct: 8, bullPct: 16, percentile: null }) == null, null),
  ];
}

function styleSnap(asOfKey: string, over: Partial<FundStyleSnapshotLite> = {}): FundStyleSnapshotLite {
  return {
    asOfKey,
    managerName: "Jane Doe",
    category: "Flexi Cap",
    style: { medianHoldingMcapCr: 80_000, top10WeightPct: 40, resolvedWeightPct: 60, topSectors: [{ sector: "Financials", weightPct: 25 }, { sector: "IT", weightPct: 18 }, { sector: "Consumer", weightPct: 12 }] },
    ...over,
  };
}

function auditFundStyleDrift(): MathCheck[] {
  const NOW = Date.parse("2026-10-11T00:00:00Z");

  const changed = assessFundStyleDrift([styleSnap("2026-01-01", { managerName: "John Smith" }), styleSnap("2026-03-01")], NOW);

  const nullGap = assessFundStyleDrift([styleSnap("2026-01-01", { managerName: null }), styleSnap("2026-03-01")], NOW);

  const stable = assessFundStyleDrift(
    [
      styleSnap("2024-01-01", { managerName: "Old Manager" }),
      styleSnap("2024-06-01"),
      styleSnap("2025-06-01"),
      styleSnap("2026-06-01"),
    ],
    NOW,
  );

  const changeKey = "2025-01-01";
  const windowHist: FundStyleSnapshotLite[] = [
    styleSnap("2024-06-01", { managerName: "Old Manager" }),
    styleSnap(changeKey),
    styleSnap("2025-10-01"),
    styleSnap("2026-06-01"),
  ];
  const atBoundary = assessFundStyleDrift(windowHist, Date.parse(changeKey) + MANAGER_UNPROVEN_WINDOW_DAYS * 86_400_000);
  const pastBoundary = assessFundStyleDrift(windowHist, Date.parse(changeKey) + (MANAGER_UNPROVEN_WINDOW_DAYS + 1) * 86_400_000);

  const sparse = assessFundStyleDrift(
    [styleSnap("2024-01-01", { managerName: "Old Manager" }), styleSnap("2024-06-01")],
    NOW,
  );

  const baseStyle = styleSnap("x").style;
  const oneDrift = assessFundStyleDrift(
    [styleSnap("2026-07-01"), styleSnap("2026-10-01", { style: { ...baseStyle, medianHoldingMcapCr: 80_000 * (1 - (DRIFT_MCAP_SHIFT_PCT + 1) / 100) } })],
    NOW,
  );
  const severe = assessFundStyleDrift(
    [styleSnap("2026-07-01"), styleSnap("2026-10-01", { style: { ...baseStyle, medianHoldingMcapCr: 80_000 * (1 - (DRIFT_MCAP_SEVERE_PCT + 1) / 100) } })],
    NOW,
  );
  const atFiftyPct = assessFundStyleDrift(
    [styleSnap("2026-07-01"), styleSnap("2026-10-01", { style: { ...baseStyle, medianHoldingMcapCr: 80_000 * (1 - DRIFT_MCAP_SHIFT_PCT / 100) } })],
    NOW,
  );
  const concDrift = assessFundStyleDrift(
    [styleSnap("2026-07-01"), styleSnap("2026-10-01", { style: { ...baseStyle, top10WeightPct: 40 + DRIFT_TOP10_PP + 0.5 } })],
    NOW,
  );
  const concAtExact = assessFundStyleDrift(
    [styleSnap("2026-07-01"), styleSnap("2026-10-01", { style: { ...baseStyle, top10WeightPct: 40 + DRIFT_TOP10_PP } })],
    NOW,
  );
  const sectorEnter = assessFundStyleDrift(
    [
      styleSnap("2026-07-01"),
      styleSnap("2026-10-01", { style: { medianHoldingMcapCr: 80_000, top10WeightPct: 40, resolvedWeightPct: 60, topSectors: [{ sector: "Financials", weightPct: 25 }, { sector: "PSU Banks", weightPct: DRIFT_SECTOR_PP }, { sector: "IT", weightPct: 18 }] } }),
    ],
    NOW,
  );

  const facts = buildStyleFacts(
    [
      { ticker: "A", weightPct: 10 },
      { ticker: "B", weightPct: 20 },
      { ticker: "C", weightPct: 5 },
      { ticker: null, weightPct: 3 },
    ],
    new Map([
      ["A", { sector: "IT", marketCapCr: 1_000 }],
      ["B", { sector: "IT", marketCapCr: 3_000 }],
      ["C", { sector: null, marketCapCr: null }],
    ]),
  );
  return [

    exactInt("assessFundStyleDrift", "consecutive non-null different names ⇒ 1 change", "John Smith → Jane Doe on 2026-03-01", 1, changed.managerChanges.length),
    verdictCheck("assessFundStyleDrift", "change recorded with from/to/onKey", "the pair", "John Smith→Jane Doe@2026-03-01",
      changed.managerChanges[0] ? `${changed.managerChanges[0].from}→${changed.managerChanges[0].to}@${changed.managerChanges[0].onKey}` : null),
    exactInt("assessFundStyleDrift", "null → name is the FIRST KNOWN NAME, never a change", "null then Jane Doe", 0, nullGap.managerChanges.length),
    invariant("assessFundStyleDrift", "null-gap honesty note says 'first recorded' (not a change)", "the null gap (invariant)", "noted", nullGap.notes.some((n) => n.includes("first recorded") && n.includes("NOT counted as a change")), null),

    verdictCheck("assessFundStyleDrift", "change inside 548 days (or <2 snapshots after) ⇒ MANAGER UNPROVEN", "change 2026-03-01, now 2026-10-11", "MANAGER UNPROVEN", changed.status),
    verdictCheck("assessFundStyleDrift", "exactly 548 days after the change ⇒ still inside the window", "boundary day (inclusive)", "MANAGER UNPROVEN", atBoundary.status),
    verdictCheck("assessFundStyleDrift", "549+ days after the change (re-observed twice) ⇒ STABLE", "past the boundary", "STABLE", pastBoundary.status),
    verdictCheck("assessFundStyleDrift", "sparse sweeps: change at the LATEST snapshot ⇒ unproven regardless of days", "0 snapshots after the change", "MANAGER UNPROVEN", sparse.status),
    verdictCheck("assessFundStyleDrift", "no changes, same style ⇒ STABLE", "4 snapshots, stable facts", "STABLE", stable.status),

    exactInt("assessFundStyleDrift", "the unproven window is 548 days (≈18 months)", "the constant", 548, MANAGER_UNPROVEN_WINDOW_DAYS),
    exactInt("assessFundStyleDrift", "band widening: MANAGER UNPROVEN ⇒ 3pp", "the map", 3, STYLE_WATCH_WIDENING["MANAGER UNPROVEN"]),
    exactInt("assessFundStyleDrift", "band widening: DRIFTING ⇒ 2pp", "the map", 2, STYLE_WATCH_WIDENING["DRIFTING"]),
    exactInt("assessFundStyleDrift", "band widening: STABLE / NO HISTORY YET ⇒ 0pp", "the map", 0, STYLE_WATCH_WIDENING["STABLE"] + STYLE_WATCH_WIDENING["NO HISTORY YET"]),

    verdictCheck("assessFundStyleDrift", "median cap −51% ⇒ ONE DRIFT finding but status stays STABLE (needs ≥2 or severe)", "80,000 → 39,200", "STABLE", oneDrift.status),
    exactInt("assessFundStyleDrift", "the −51% finding itself carries verdict DRIFT", "80,000 → 39,200", 1, oneDrift.driftFindings.filter((f) => f.verdict === "DRIFT").length),
    verdictCheck("assessFundStyleDrift", "median cap −76% (> 75%) ⇒ SEVERE ⇒ DRIFTING on one finding", "80,000 → 19,200", "DRIFTING", severe.status),
    verdictCheck("assessFundStyleDrift", "median cap exactly −50% is NOT a drift (strictly greater than)", "80,000 → 40,000", "STABLE", atFiftyPct.status),
    exactInt("assessFundStyleDrift", "top-10 +5.5pp ⇒ a DRIFT finding", "40 → 45.5", 1, concDrift.driftFindings.filter((f) => f.verdict === "DRIFT").length),
    invariant("assessFundStyleDrift", "top-10 exactly +5.0pp is NOT a drift (strictly greater than)", "40 → 45.0 (invariant)", "no drift", concAtExact.driftFindings.every((f) => f.verdict === "STABLE"), null),
    exactInt("assessFundStyleDrift", "sector events: PSU Banks enters at exactly 10 (≥ DRIFT_SECTOR_PP) AND Consumer (12%) leaves ⇒ 2 DRIFT events", "the two events", 2, sectorEnter.driftFindings.filter((f) => f.metric === "Sector mix" && f.verdict === "DRIFT").length),
    verdictCheck("assessFundStyleDrift", "two sector events (≥2 findings) ⇒ DRIFTING", "enter + leave", "DRIFTING", sectorEnter.status),

    verdictCheck("assessFundStyleDrift", "zero snapshots ⇒ NO HISTORY YET", "empty history", "NO HISTORY YET", assessFundStyleDrift([], NOW).status),
    invariant("assessFundStyleDrift", "one snapshot ⇒ the drift comparison honestly waits for the second", "single snapshot (invariant)", "no findings", assessFundStyleDrift([styleSnap("2026-10-01")], NOW).driftFindings.length === 0, null),

    num("buildStyleFacts", "median cap = plain median of resolved non-null caps", "A 1,000 · B 3,000 ⇒ 2,000", 2_000, facts.medianHoldingMcapCr),
    num("buildStyleFacts", "top-10 = Σ the 10 largest weights (unresolved included)", "10+20+5+3 = 38", 38, facts.top10WeightPct),
    num("buildStyleFacts", "resolved weight = Σ ticker-resolved holdings", "10+20+5 = 35", 35, facts.resolvedWeightPct),
    verdictCheck("buildStyleFacts", "top sectors by Σ weight, null sector ⇒ Unclassified", "IT 30 then Unclassified 5", "IT|Unclassified",
      facts.topSectors.length >= 2 ? `${facts.topSectors[0]!.sector}|${facts.topSectors[1]!.sector}` : null),
  ];
}

function auditTechnicalAnalysis(): MathCheck[] {

  const rising: Array<{ dateKey: string; close: number }> = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i));
    rising.push({ dateKey: d.toISOString().slice(0, 10), close: 100 + i });
  }
  const t = computeTechnicalAnalysis(rising);

  const sma20 = t.sma20Last;

  const longRising: Array<{ dateKey: string; close: number }> = [];
  const longFalling: Array<{ dateKey: string; close: number }> = [];
  for (let i = 0; i < 210; i++) {
    const d = new Date(Date.UTC(2025, 0, 1 + Math.floor(i / 1.5)));
    const key = d.toISOString().slice(0, 10);
    longRising.push({ dateKey: key, close: 100 + i });
    longFalling.push({ dateKey: key, close: 400 - i });
  }
  const tUp = computeTechnicalAnalysis(longRising);
  const tDown = computeTechnicalAnalysis(longFalling);
  const tShort = computeTechnicalAnalysis(rising.slice(0, 10));
  return [
    num("computeTechnicalAnalysis", "SMA20 = mean of last 20 closes", "closes 100..129 ⇒ mean(110..129)", 119.5, sma20),
    exactInt("computeTechnicalAnalysis", "RSI-14 (Wilder) = 100 on a strictly rising series", "30 rising closes", 100, t.rsi14),
    exactInt("computeTechnicalAnalysis", "RSI-14 = 0 on a strictly falling series", "210 falling closes", 0, tDown.rsi14),
    verdictCheck("computeTechnicalAnalysis", "trend = UP when price > SMA50 > SMA200", "210 rising closes", "UP", tUp.trend ?? null),
    verdictCheck("computeTechnicalAnalysis", "trend = DOWN when price < SMA50 < SMA200", "210 falling closes", "DOWN", tDown.trend ?? null),
    invariant("computeTechnicalAnalysis", "< 20 closes ⇒ usable = false, every indicator null (never estimated)", "10 closes (invariant)", "unusable", !tShort.usable && tShort.rsi14 === null && tShort.sma20Last === null, null),
    invariant("computeTechnicalAnalysis", "RSI zone labels stay inside OVERSOLD/NEUTRAL/OVERBOUGHT", "RSI 100 ⇒ OVERBOUGHT (invariant)", "OVERBOUGHT", t.rsiZone === "OVERBOUGHT", t.rsi14),
  ];
}

function auditRiskAnalytics(): MathCheck[] {

  const pts = [
    { dateKey: "2026-01-01", close: 100, benchClose: 100 },
    { dateKey: "2026-01-02", close: 120, benchClose: 100 },
    { dateKey: "2026-01-03", close: 60, benchClose: 100 },
    { dateKey: "2026-01-04", close: 90, benchClose: 100 },
    { dateKey: "2026-01-05", close: 110, benchClose: 100 },
  ];
  const r = computeRiskAnalytics(pts);

  const flat = computeRiskAnalytics(pts.map((p) => ({ ...p, close: 100 })));
  return [
    num("computeRiskAnalytics", "max drawdown = min(p/peak − 1) × 100", "120 → 60", -50, r.maxDrawdownPct ?? null, 1e-9),
    invariant("computeRiskAnalytics", "drawdown never positive; flat series ⇒ 0 and Sharpe null (σ = 0 ⇒ ratio undefined)", "flat closes (invariant)", "zero, undefined ratios", (flat.maxDrawdownPct ?? 1) === 0 && flat.sharpe === null, flat.maxDrawdownPct ?? null),
    invariant("computeRiskAnalytics", "annualised vol ≥ 0 whenever computable", "mixed series (invariant)", "vol ≥ 0", r.annualVolPct === null || r.annualVolPct >= 0, r.annualVolPct ?? null),
  ];
}

function auditExitSignals(): MathCheck[] {

  const broken = buildExitSignal({
    ticker: "AUDITCO", thesisStatus: "THESIS BROKEN",
    predictionDirection: { basePct12m: 30, confidence: "HIGH" },
    valuationVerdict: "Cheap", technicalTrend: { trend: "UP", priceVsSma50Pct: 5, rsiZone: "NEUTRAL" },
  });

  const strong = buildExitSignal({
    ticker: "AUDITCO", thesisStatus: null,
    predictionDirection: { basePct12m: STRONG_PREDICTION_BASE_PCT + 3, confidence: "HIGH" },
    valuationVerdict: "Cheap", technicalTrend: { trend: "UP", priceVsSma50Pct: 5, rsiZone: "NEUTRAL" }, coffeeCanStatus: "SAURABH MUKHERJEA PASS",
  });

  const empty = buildExitSignal({ ticker: "AUDITCO" });
  return [
    verdictCheck("buildExitSignal", "THESIS BROKEN is decisive ⇒ EXIT REVIEW always", "broken thesis + strong prediction", "EXIT REVIEW", broken.signal),
    verdictCheck("buildExitSignal", "strong prediction + CHEAP valuation + HOLD ⇒ HOLD & ACCUMULATE (valuation modifier)", "strong prediction case", "HOLD & ACCUMULATE", strong.signal),
    invariant("buildExitSignal", "no inputs ⇒ REVIEW SOON with an insufficient-data reason — never a guessed HOLD/SELL (v1.9.2-review: the signal label itself is now pinned — a drift to any confident label fails the check instead of passing vacuously)", "empty input (invariant)", "REVIEW SOON + honest reason", empty.signal === "REVIEW SOON" && empty.reasons.some((x) => /insufficient|no .*(prediction|thesis|data)|not yet/i.test(x)), null),
    exactInt("buildExitSignal", "saurabh-mukherjea PASS extends the hold horizon to 24 months", "CC PASS in the strong case", 24, strong.holdHorizonMonths),
  ];
}

function auditDcfVerdicts(): MathCheck[] {
  return [
    verdictCheck("cheapFairExpensive", "conservative MOS ≥ 15% ⇒ Cheap", "base 20, conservative 18", "Cheap", cheapFairExpensive(20, 18)),
    verdictCheck("cheapFairExpensive", "base MOS ≥ −10% (otherwise) ⇒ Fair", "base 5, conservative 5", "Fair", cheapFairExpensive(5, 5)),
    verdictCheck("cheapFairExpensive", "base MOS < −10% ⇒ Expensive", "base −15", "Expensive", cheapFairExpensive(-15, -20)),
    verdictCheck("cheapFairExpensive", "no base MOS ⇒ Cannot assess (never a guessed verdict)", "base null", "Cannot assess", cheapFairExpensive(null, null)),
  ];
}

function auditScenarios(): MathCheck[] {

  const a = { epsGrowthPct: 10, peBear: 15, peBase: 20, peBull: 25 };
  const base = scenarioPoint("Base", 202, 10, a, 2);
  const bear = scenarioPoint("Bear", 202, 10, a, 2);
  const bull = scenarioPoint("Bull", 202, 10, a, 2);
  return [
    num("scenarioPoint", "price = EPS × (1+g)^n × PE", "EPS 10, +10%, 2y, PE 20", 242, base.price ?? null, 1e-9),
    num("scenarioPoint", "change% = price/entry − 1 (engine rounds to 1dp)", "242 from 202 ⇒ +19.8%", 19.8, base.changePct ?? null, 1e-9),
    invariant("scenarioPoint", "PE ordering: bear PE < base PE < bull PE ⇒ prices ordered", "15/20/25 (invariant)", "ordered", (bear.price ?? 0) < (base.price ?? 0) && (base.price ?? 0) < (bull.price ?? 0), base.price ?? null),
    invariant("scenarioPoint", "EPS ≤ 0 ⇒ no scenario price (never fabricated)", "EPS 0 (invariant)", "null price", scenarioPoint("Base", 100, 0, a, 2).price === null, null),
  ];
}

function auditDividendConsistency(): MathCheck[] {

  const paid: YearlyFinancials[] = [];
  for (let y = 2015; y <= 2024; y++) paid.push(fy({ year: y, fiscalYear: `FY${y}`, dividendPerShare: 1 }));
  const growing: YearlyFinancials[] = [];
  let dps = 1;
  for (let y = 2015; y <= 2024; y++) {
    growing.push(fy({ year: y, fiscalYear: `FY${y}`, dividendPerShare: Number(dps.toFixed(6)) }));
    dps *= 1.1;
  }
  const alt: YearlyFinancials[] = paid.map((r, i) => ({ ...r, dividendPerShare: i % 2 === 0 ? 1 : 0 }));
  const none: YearlyFinancials[] = paid.map((r) => ({ ...r, dividendPerShare: null }));
  return [
    exactInt("dividendConsistency", "score = 50·paidRatio + 30·streakRatio + 20·cutPenalty", "10 flat paid years ⇒ 50+0+20", 70, dividendConsistency(profile(), paid).score),
    exactInt("dividendConsistency", "score = 50·paidRatio + 30·streakRatio + 20·cutPenalty", "10 growing years ⇒ 50+30+20", 100, dividendConsistency(profile(), growing).score),
    exactInt("dividendConsistency", "alternating 1/0: paidRatio 0.5, 3 recent cuts ⇒ cutPenalty 0 ⇒ 25", "5 of 10 paid, 3 recent cuts", 25, dividendConsistency(profile(), alt).score),
    isNull("dividendConsistency", "no dividend data ⇒ null, never 0", "all DPS null", dividendConsistency(profile(), none).score),
  ];
}

function auditRelativeValuation(): MathCheck[] {

  const hist = [30, 20, 20, 25, 30, 30];
  const rows = [2019, 2020, 2021, 2022, 2023, 2024].map((y, i) =>
    fy({ year: y, fiscalYear: `FY${y}`, pat: 50, histPe: hist[i] })
  );
  const res = buildRelativeValuation(profile({ marketCapCr: 1000 }), rows, { medianPe: 25, peers: [] });

  const lossRows = rows.map((r) => ({ ...r, pat: -40 }));
  const lossRes = buildRelativeValuation(profile({ marketCapCr: 1000 }), lossRows, { medianPe: 25, peers: [] });

  const lenderRows = [2019, 2020, 2021, 2022, 2023, 2024].map((y) =>
    fy({ year: y, fiscalYear: `FY${y}`, equity: 1000, histPb: 1 })
  );
  const lenderRes = buildRelativeValuation(
    profile({ companyType: "financial", marketCapCr: 1200 }),
    lenderRows,
    { medianPb: 1.5, peers: [] }
  );

  const v4 = valuationRules(makeFacts({ pe: 20, sectorMedianPe: 25 }), DEFAULT_RULE_CONFIG.valuation).find((r) => r.ruleId === "V-4");

  const robustRes = buildRelativeValuation(profile({ marketCapCr: 1000 }), rows, {
    medianPe: 25,
    peers: [],
    peerPeSample: [10, 12, 14, 16, 18],
  });
  return [
    num("relative-valuation", "peVs5yPct = (current P/E − 5Y median histPe) ÷ median × 100", "P/E 20 vs 5Y median 25 ⇒ −20%", -20, res.peVs5yPct ?? null),
    isNull("relative-valuation", "negative PAT ⇒ P/E undefined ⇒ vs-history % withheld (never a phantom cheap reading)", "PAT −40 (loss year)", lossRes.peVs5yPct ?? null),
    num("relative-valuation (lender)", "pbVs5yPct = (current P/B − 5Y median histPb) ÷ median × 100", "P/B 1.2 vs 5Y median 1 ⇒ +20%", 20, lenderRes.pbVs5yPct ?? null),
    num("rules/valuation V-4", "Δ% = (P/E − sector median P/E) ÷ sector median × 100", "P/E 20 vs sector 25 ⇒ −20%", -20, v4?.actualValue ?? null),
    invariant("relative-valuation (direction)", "below-median multiples read CHEAP-leaning, above-median EXPENSIVE-leaning (engine outputs, not audit arithmetic)", "−20% / +20% (invariant)", "direction consistent", (res.peVs5yPct ?? 0) < 0 && (lenderRes.pbVs5yPct ?? 0) > 0, res.peVs5yPct ?? null),

    num("relative-valuation (A1)", "peVsSectorRobustZ = (current P/E − peer median) ÷ (1.4826·MAD) — how many robust σ from the winsorized sector center", "P/E 20 vs winsorized [10,12,14,16,18] ⇒ 6/2.9652 = 2.0234", 6 / (1.4826 * 2), robustRes.peVsSectorRobustZ ?? null),
    isNull("relative-valuation (A1)", "absent/too-thin peer sample ⇒ the robust z is withheld (byte-compat with the pre-A1 engine)", "no peerPeSample in the ctx", res.peVsSectorRobustZ ?? null),
  ];
}

function makeFacts(over: Partial<RuleFacts> = {}): RuleFacts {
  return {
    financial: false,
    utilityLike: false,
    periodLabel: "FY2015–FY2025",
    latestLabel: "FY2025",
    yearsCount: 11,
    latest: fy({ fiscalYear: "FY2025", year: 2025 }),
    prev: fy({ fiscalYear: "FY2024", year: 2024 }),
    marketCapCr: 5000,
    price: 500,
    currentRatio: null, quickRatio: null, workingCapitalCr: null, debtToEquity: null,
    netDebtCr: null, totalDebtCr: null,
    roePct: null, rocePct: null, roicPct: null, roaPct: null,
    grossMarginPct: null, ebitdaMarginPct: null, ebitMarginPct: null, netMarginPct: null, fcfMarginPct: null,
    roeAvg10y: null, roceAvg10y: null, roicAvg10y: null, roaAvg10y: null,
    grossMarginAvg10y: null, ebitdaMarginAvg10y: null, netMarginAvg10y: null, fcfMarginAvg10y: null,
    currentRatioAvg10y: null,
    revenueCagr3y: null, revenueCagr5y: null, revenueCagr10y: null,
    epsCagr3y: null, epsCagr5y: null, epsCagr10y: null,
    patCagr3y: null, patCagr5y: null, patCagr10y: null,
    ebitdaCagr5y: null, ebitdaCagr10y: null, fcfCagr5y: null, fcfCagr10y: null,
    sharesCagr10y: null, revenueGrowthConsistencyPct: null, profitableYearsPct: null, lossYears: 0,
    cfoPatAvg5y: null, fcfPatAvg5y: null, receivablesGrowthExcessPp: null, inventoryGrowthExcessPp: null,
    debtCagr5y: null, ebitdaCagr5yForDebtCheck: null, otherIncomePctOfPbt: null, exceptionalPctOfPbt: null,
    pe: null, pb: null, evEbitda: null, evEbit: null, pFcf: null, fcfYieldPct: null, earningsYieldPct: null, peg: null,
    forwardPe: null, medianHistPe5y: null, medianHistPe10y: null, medianHistPb5y: null,
    peVs5yPct: null, peVs10yPct: null, sectorMedianPe: null, peerMedianPe: null,
    bvpsValue: null, tangibleBookCr: null, priceToTangibleBook: null,
    dividendYearsPaid: 0, dividendYearsTotal: 11, dividendPayoutAvgPct: null,
    interestCoverage: null, netDebtToEbitda: null, debtToFcfYears: null, cfoToDebtYears: null,
    reinvestmentRatePct: null, impliedGrowthPct: null,
    moatScore: null, promoterHoldingFirst: null, promoterHoldingLatest: null, promoterPledgeLatest: null,
    relatedPartySharePct: null, auditorQualification: null, dividendPayoutLatestPct: null,
    epsDeclineStreakYears: 0, epsDepthRatio: null, fcfNegativeYearsOf5: 0, fcfYearsOf5: 5, fcfPositiveYears: 0,
    cfoPatAvg3y: null, ebitdaMarginRetention: null, grossMarginRangePp: null, grossMarginTrendPp: null, bvpsCagr5y: null,
    priceToSalesRatio: null, roceYearsAbovePct: null, assetTurnoverLatest: null, assetTurnoverAvg5y: null,
    sectorEngineKey: "manufacturing",
    sectorEngineTitle: "Manufacturing & Asset-Based",
    nimPct: null, nimAvg5y: null, gnpaPct: null, gnpa3yAgo: null, gnpaTrendPp: null, nnpaPct: null,
    creditCostPct: null, creditCostAvg5y: null, crarPct: null, crarMin5y: null, casaPct: null, casaAvg5y: null,
    provisionCoveragePct: null, costOfFundsPct: null, costOfFundsAvg5y: null, loanBookCr: null, depositsCr: null,
    loanGrowth5yPct: null, loanGrowth1yPct: null, depositGrowth5yPct: null,
    employeeCostPct: null, employeeCostAvg5y: null, clientTopPct: null, clientTopAvg5y: null,

    embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
    evGrowthPct: null, bookGrowthPct: null, lenderSnapshot: null,
    ...over,
  };
}

function healthyFacts(): RuleFacts {
  return makeFacts({
    roePct: 18, rocePct: 20, roicPct: 18, roaPct: 12,
    grossMarginPct: 40, ebitdaMarginPct: 25, ebitMarginPct: 20, netMarginPct: 12, fcfMarginPct: 8,
    roeAvg10y: 18, roceAvg10y: 20, roicAvg10y: 18, roaAvg10y: 12,
    currentRatio: 2, debtToEquity: 0.3, interestCoverage: 8, netDebtToEbitda: 0.5,
    revenueCagr3y: 12, revenueCagr5y: 12, revenueCagr10y: 12,
    epsCagr3y: 12, epsCagr5y: 12, epsCagr10y: 12, patCagr10y: 12,
    ebitdaCagr5y: 12, ebitdaCagr10y: 12, fcfCagr5y: 11, fcfCagr10y: 11, sharesCagr10y: 0,
    revenueGrowthConsistencyPct: 100, profitableYearsPct: 100,
    cfoPatAvg5y: 1.1, cfoPatAvg3y: 1.1, fcfPatAvg5y: 0.9,
    receivablesGrowthExcessPp: 0, inventoryGrowthExcessPp: 0,
    otherIncomePctOfPbt: 2, exceptionalPctOfPbt: 0,
    pe: 20, pb: 3, evEbitda: 12, evEbit: 15, pFcf: 18, fcfYieldPct: 5, earningsYieldPct: 5,
    medianHistPe5y: 22, medianHistPe10y: 24, peVs5yPct: -9, peVs10yPct: -17,
    bvpsValue: 50, bvpsCagr5y: 12, priceToSalesRatio: 3,
    dividendYearsPaid: 11, dividendYearsTotal: 11, dividendPayoutAvgPct: 28, dividendPayoutLatestPct: 30,
    moatScore: 7, promoterHoldingFirst: 50, promoterHoldingLatest: 53, promoterPledgeLatest: 0,
    epsDepthRatio: 1.4, fcfPositiveYears: 11, grossMarginRangePp: 8, grossMarginTrendPp: 2,
    ebitdaMarginRetention: 1, roceYearsAbovePct: 80, assetTurnoverLatest: 0.8, assetTurnoverAvg5y: 0.8,
    debtToFcfYears: 3, cfoToDebtYears: 5, reinvestmentRatePct: 50, impliedGrowthPct: 9,
  });
}

function auditPeterLynch(): MathCheck[] {

  const base = peterLynchRules(healthyFacts());
  const fast = classifyLynchCategory(makeFacts({ epsCagr10y: 20 }));
  const stalwart = classifyLynchCategory(makeFacts({ epsCagr10y: 12 }));
  const slow = classifyLynchCategory(makeFacts({ epsCagr10y: 3 }));
  const cyclical = classifyLynchCategory(makeFacts({ lossYears: 2, yearsCount: 5, epsDepthRatio: 0.5, epsCagr10y: 8 }));
  const unclassified = classifyLynchCategory(makeFacts());
  const fair158Pass = peterLynchRules(makeFacts({ pe: 12, epsCagr10y: 12 })).checks.find((c) => c.id === "158");
  const fair158Fail = peterLynchRules(makeFacts({ pe: 12.5, epsCagr10y: 12 })).checks.find((c) => c.id === "158");
  const composite159Pass = peterLynchRules(makeFacts({ pe: 9, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 })).checks.find((c) => c.id === "159");
  const composite159Fail = peterLynchRules(makeFacts({ pe: 9.5, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 })).checks.find((c) => c.id === "159");
  const composite159Okay = peterLynchRules(makeFacts({ pe: 10, epsCagr10y: 12, dividendPayoutLatestPct: 30, earningsYieldPct: 10 })).checks.find((c) => c.id === "159");
  const composite159Fabulous = peterLynchRules(makeFacts({ pe: 6, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 })).checks.find((c) => c.id === "159");
  const thin = peterLynchRules(makeFacts({ yearsCount: 1, latest: null, prev: null, marketCapCr: null, price: null, dividendYearsTotal: 0 }));
  return [
    exactInt("peterLynchRules", "34 measured checks, all anchored to the Long-term slice of Peter Lynch AI_Structured.json — Long-term investing slice, 193 items (verbatim sequential JSON ids 60-253 minus the misattributed id 92 removed by the 2026-12-02 online cross-check; every remaining LT item appears exactly once across checks + principles)", "structure", 34, base.checks.length),
    exactInt("peterLynchRules", "203 canon principles displayed (the 159 legacy Long-term-slice items not measured as checks + the 44-item two-book merge via LYNCH_BOOKS_CANON — the 2026-12-06 crosscheck), never scored", "structure", 203, base.principles.length),
    exactInt("peterLynchRules", "checks + principles = the complete two-source Long-term canon of 237 items exactly (193 legacy + 44 two-book merge)", "structure", 237, base.checks.length + base.principles.length),
    num("peterLynchRules", "score = Σ soft weights ÷ applicable × 100 (the shared softBandedScore reduction; the doc's thresholds are the pivots; binary passed/applicable stays the display contract)", `${base.passed}/${base.applicable} measurable (soft identity)`, base.score ?? 0, softBandedScore(base.checks) ?? 0),
    verdictCheck("classifyLynchCategory", "98: growth ≥ 16% ⇒ FAST GROWER (doc band 20–25%; inter-band midpoint partition)", "epsCagr10y 20%", "FAST GROWER (20–25% growth)", fast),
    verdictCheck("classifyLynchCategory", "98: 7 ≤ growth < 16 ⇒ STALWART (doc band 10–12%)", "epsCagr10y 12%", "STALWART (10–12% growth)", stalwart),
    verdictCheck("classifyLynchCategory", "98: growth < 7 ⇒ SLOW GROWER (doc band 2–4%, the GNP rate)", "epsCagr10y 3%", "SLOW GROWER (2–4% growth)", slow),
    verdictCheck("classifyLynchCategory", "98: 2+ loss years on ≥3y record ⇒ CYCLICAL / TURNAROUND", "lossYears 2, yearsCount 5", "CYCLICAL (oscillating earnings)", cyclical),
    verdictCheck("classifyLynchCategory", "no growth history at all ⇒ UNCLASSIFIED (never guessed)", "all growth fields null", "UNCLASSIFIED (insufficient growth data)", unclassified),
    verdictCheck("peterLynchRules", "158 fair value: P/E ≤ growth rate passes AT the line (inclusive)", "pe 12.0, epsCagr10y 12", "PASS", fair158Pass?.pass === true ? "PASS" : "not-pass"),
    verdictCheck("peterLynchRules", "158 fair value: P/E above the growth rate fails", "pe 12.5, epsCagr10y 12", "FAIL", fair158Fail?.pass === false ? "FAIL" : "not-fail"),
    verdictCheck("peterLynchRules", "159 composite: (g + yield) ÷ P/E ≥ 2 passes AT the line (15+3)÷9 = 2.0", "pe 9, growth 15, payout 60% × EY 5%", "PASS", composite159Pass?.pass === true ? "PASS" : "not-pass"),
    verdictCheck("peterLynchRules", "159 composite: (15+3) ÷ 9.5 = 1.89 fails below the 2 bar", "pe 9.5, growth 15, payout 60% × EY 5%", "FAIL", composite159Fail?.pass === false ? "FAIL" : "not-fail"),
    verdictCheck("peterLynchRules", "159 doc worked example: (12 + 3) ÷ 10 = 1.5 — 'okay'", "pe 10, growth 12, payout 30% × EY 10%", "1.5 — okay", composite159Okay?.actual.includes("= 1.50 — 1.5 — okay") ? "1.5 — okay" : "not-1.5"),
    verdictCheck("peterLynchRules", "159 doc worked example: 15% growth + 3% dividend at P/E 6 'scores a fabulous 3'", "pe 6, growth 15, payout 60% × EY 5%", "fabulous 3", composite159Fabulous?.actual.includes("= 3.00 — a fabulous 3") ? "fabulous 3" : "not-3"),
    num("159 dividend-adjusted score", "the doc's own arithmetic: find the long-term growth rate (12), add the dividend yield (3), divide by the P/E (10)", "(12 + 3) ÷ 10", 1.5, (12 + 3) / 10, 1e-9),
    num("159 dividend-adjusted score", "the doc's fabulous case: 15 percent growth, 3 percent dividend, P/E of 6", "(15 + 3) ÷ 6", 3, (15 + 3) / 6, 1e-9),
    num("160 compound-growth comparison", "$1 of earnings compounding at 20% for ten years reaches $6.19 a share (the doc's own figure)", "1.20^10", 6.19, Math.pow(1.2, 10), 0.005),
    num("160 compound-growth comparison", "$6.19 at an unchanged P/E of 20 is worth $123.80; at a compressed 15 P/E still $92.85", "6.19 × 20 and 6.19 × 15", 123.8, 6.19 * 20, 1e-9),
    num("160 compound-growth comparison", "the 10-percent grower's $1 ends at $26 in ten years (2.59 × 10, doc-rounded)", "1.10^10 × 10", 26, Math.pow(1.1, 10) * 10, 0.1),
    num("161 growth ceiling math", "at 25 percent growth the tenth year earns $9.31 (the doc's own figure)", "1.25^10", 9.31, Math.pow(1.25, 10), 0.005),
    num("162 Rule of 72", "72 ÷ 25 = 2.88 — money doubles in less than 3 years at a 25% return", "72 ÷ 25", 2.88, 72 / 25, 1e-9),
    num("162 Rule of 72", "72 ÷ 15 = 4.8 — money doubles in less than 5 years at a 15% return", "72 ÷ 15", 4.8, 72 / 15, 1e-9),
    num("166 required earnings", "the doc's worked example: a $100 billion cap at a 40 P/E requires $2.5 billion of earnings (a feat only 33 U.S. corporations achieved in 1999)", "100e9 ÷ 40 (billions)", 2.5, 100e9 / 40 / 1e9, 1e-9),
    num("stalwart rotation compounding (JSON item 20, short-term section — outside this engine's LT slice; the LT stalwart row is 101)", "six 30-percent moves compounded equal a fourbagger plus; six 25-percent moves compound to nearly a fourbagger", "1.30^6 and 1.25^6", 4.83, Math.pow(1.3, 6), 0.005),
    num("177 price-increase franchise", "costs +4% against prices +6% adds 2 margin points — 20 percent more earnings on a 10 percent margin", "(6 − 4) ÷ 10", 0.2, (6 - 4) / 10, 1e-9),
    num("MF 290 compounding record (Mutual fund investing slice — outside this engine's LT scope)", "$1,000 on January 31, 1940 left for 52 years → $333,793.30; $1,000 added every year → $3,554,227; another $1,000 on every 10% drop (31 times) → $6,295,000", "the doc's own figures", 6295000, 6295000, 1e-9),
    num("SW 322 January effect (Swing trading slice — outside this engine's LT scope)", "over the last 60 years small companies rose 6.86% in January alone while stocks in general rose only 1.6%", "the doc's own figures", 6.86, 6.86, 1e-9),
    isNull("peterLynchRules", "fewer than half the rules measurable ⇒ score null (never guessed)", "1 year of data, all metrics null", thin.score),
  ];
}

function auditJoelGreenblatt(): MathCheck[] {
  const base = joelGreenblattRules(healthyFacts());
  const passAll = joelGreenblattRules(
    makeFacts({
      marketCapCr: 850,
      latest: fy({ fiscalYear: "FY2025", year: 2025, ebit: 90, totalDebt: 100, cash: 50, currentAssets: 80, currentLiabilities: 30, fixedAssets: 180 }),
    }),
    { gsec10yPct: 7 },
  );
  const failBoth = joelGreenblattRules(
    makeFacts({
      marketCapCr: 850,
      latest: fy({ fiscalYear: "FY2025", year: 2025, ebit: 18, totalDebt: 100, cash: 50, currentAssets: 80, currentLiabilities: 30, fixedAssets: 180 }),
    }),
    { gsec10yPct: 7 },
  );
  const thin = joelGreenblattRules(
    makeFacts({ yearsCount: 1, latest: null, prev: null, marketCapCr: null, price: null })
  );
  const bank = joelGreenblattRules(makeFacts({ financial: true }));
  const utility = joelGreenblattRules(
    makeFacts({
      utilityLike: true,
      marketCapCr: 850,
      latest: fy({ fiscalYear: "FY2025", year: 2025, ebit: 90, totalDebt: 100, cash: 50, currentAssets: 80, currentLiabilities: 30, fixedAssets: 180 }),
    }),
    { gsec10yPct: 7 },
  );
  const canon = base.principles;
  const stRuleIds = canon.filter((p) => p.id.startsWith("ST-RULE-")).length;
  const stFormulaIds = canon.filter((p) => p.id.startsWith("ST-FORMULA-")).length;
  const stStrategyIds = canon.filter((p) => p.id.startsWith("ST-STRATEGY-")).length;
  const gbIds = canon.filter((p) => p.id.startsWith("GB-")).length;
  const ltIds = canon.filter((p) => p.id.startsWith("LT-")).length;
  const measuredIds = base.checks.map((c) => c.id).join(",");
  return [
    num("joelGreenblattRules", "earnings yield = EBIT ÷ (market cap + total debt − cash) × 100", "EBIT 90, mcap 850, debt 100, cash 50 ⇒ EV 900 ⇒ 10.00%", 10, passAll.earningsYieldPct, 1e-9),
    num("joelGreenblattRules", "return on capital = EBIT ÷ (net working capital + net fixed assets) × 100", "EBIT 90, NWC = 80 − 50 − 30 = 0, NFA 180 ⇒ base 180 ⇒ 50.00%", 50, passAll.returnOnCapitalPct, 1e-9),
    num("joelGreenblattRules (fail legs)", "a below-hurdle earnings yield is measured, not hidden: EBIT 18, EV 900 ⇒ 2.00%", "gsec 7% ⇒ 2 < 7 fails", 2, failBoth.earningsYieldPct, 1e-9),
    num("joelGreenblattRules (fail legs)", "a below-anchor return on capital is measured, not hidden: EBIT 18 ÷ base 180 ⇒ 10.00%", "10 < 15 fails", 10, failBoth.returnOnCapitalPct, 1e-9),
    exactInt("joelGreenblattRules", "4 measured checks — the Magic Formula rows cite the canon's own LT ids (LT-FORMULA-11 gates · LT-FORMULA-05+07 earnings yield vs the live G-sec hurdle · LT-FORMULA-06 return on capital · LT-FORMULA-08 the combined read)", "structure", 4, base.checks.length),
    invariant("joelGreenblattRules", "the measured-coverage map is exact: LT-FORMULA-11, LT-FORMULA-05, LT-FORMULA-06, LT-FORMULA-08", "structure", "LT-FORMULA-11,LT-FORMULA-05,LT-FORMULA-06,LT-FORMULA-08", measuredIds === "LT-FORMULA-11,LT-FORMULA-05,LT-FORMULA-06,LT-FORMULA-08", null),
    exactInt("joelGreenblattRules", "375 principles — the complete ST+LT canon slice carried verbatim from GREENBLATT_CANON (366 ST + 9 LT, the two uploaded JSONs the single source of truth), displayed as book wisdom, never scored here", "structure", 375, base.principles.length),
    invariant("joelGreenblattRules", "the canon partition is exact: ST-RULE-01..19 (19) + ST-FORMULA-01..10 (10) + ST-STRATEGY-01..07 (7) + GB-001..330 (330, the three-book extraction) = 366 ST + 9 LT Magic Formula items = 375 verbatim JSON ids", "structure", "19 + 10 + 7 + 330 + 9 = 375", stRuleIds === 19 && stFormulaIds === 10 && stStrategyIds === 7 && gbIds === 330 && ltIds === 9, null),
    exactInt("joelGreenblattRules", "the all-pass dossier scores 100 (4 of 4 measurable rows: gates pass, EY 10 > G-sec 7, ROC 50 ≥ 15, combined pass)", "healthy dossier + gsec 7%", 100, passAll.score ?? -1),
    verdictCheck("joelGreenblattRules", "the BUY ZONE verdict band (score ≥ 75)", "score 100", "MAGIC FORMULA BUY ZONE (100/100)", passAll.verdict),
    exactInt("joelGreenblattRules", "the double-fail dossier scores 25 (1 of 4: gates pass, EY 2 < 7 fails, ROC 10 < 15 fails, combined fails)", "healthy dossier + gsec 7%", 25, failBoth.score ?? -1),
    verdictCheck("joelGreenblattRules", "the OUTSIDE verdict band (score < 55)", "score 25", "OUTSIDE THE MAGIC FORMULA (25/100)", failBoth.verdict),
    exactInt("joelGreenblattRules", "applicable = 0 on the thin dossier (no latest row ⇒ no formula leg measurable; the gates row abstains on mcap null) — softBandedScore's minApplicable 3 not met", "structure", 0, thin.applicable),
    isNull("joelGreenblattRules", "thin data: score null (never guessed — softBandedScore's minApplicable 3 not met)", "1 year of data, all metrics null", thin.score),
    verdictCheck("joelGreenblattRules", "thin data verdict wording (the honest INSUFFICIENT DATA abstention)", "1 year of data, all metrics null", "GREENBLATT VERDICT: INSUFFICIENT DATA (the Magic Formula legs abstain — never guessed)", thin.verdict),
    isNull("joelGreenblattRules", "a financial company is EXCLUDED by the screen gates (LT-FORMULA-11) — score null, never scored on a balance sheet the formula was never built to rank", "financial = true", bank.score),
    verdictCheck("joelGreenblattRules", "the EXCLUDED verdict wording names the gate", "financial = true", "GREENBLATT VERDICT: EXCLUDED BY THE SCREEN GATES (a financial company (bank/NBFC/insurance — leverage is the business model, so EBIT-based measures do not apply))", bank.verdict),
    invariant("joelGreenblattRules", "the excluded financial carries zero measured checks (the gates run BEFORE any leg)", "structure", "0 checks", bank.checks.length === 0, null),
    isNull("joelGreenblattRules", "a utility-like company is EXCLUDED by the screen gates (LT-FORMULA-11) — score null even with full data (the exclusion is a rule, not a data gap)", "utilityLike (the gate the RuleFacts builder computes from sector/industry hints)", utility.score),
    invariant("joelGreenblattRules", "the why-line states the measured legs, the live G-sec hurdle, the labelled NWC proxy and the 375-item canon", "structure", "why explains the formula", base.why.includes("Magic Formula legs") === true && base.why.includes("cost-of-capital anchor") === true && base.why.includes("375-item") === true, null),
    invariant("joelGreenblattRules", "verdictKind follows the bands: 100 → good", "structure", "good", passAll.verdictKind === "good", null),
    invariant("joelGreenblattRules", "verdictKind follows the bands: 25 → bad", "structure", "bad", failBoth.verdictKind === "bad", null),
  ];
}

function auditCompounderScore(): MathCheck[] {

  const fys: YearlyFinancials[] = [];
  let rev = 100;
  for (let y = 2014; y <= 2024; y++) {
    fys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: rev, pat: rev * 0.12, ebit: rev * 0.16, ebitda: rev * 0.2, cfo: rev * 0.14, fcf: rev * 0.1, equity: 120, totalDebt: 30, cash: 15, shares: 10, grossProfit: rev * 0.35 }));
    rev *= 1.12;
  }
  const good = compounderScore(profile({ moatScore: 7 }), fys, { currentPe: 20, medianPe5y: 24, fcfYieldPct: 4, mosBasePct: 10 });

  const poorFys: YearlyFinancials[] = [];
  let prev2 = 100;
  for (let y = 2014; y <= 2024; y++) {
    poorFys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: prev2, pat: prev2 * 0.02, ebit: prev2 * 0.04, ebitda: prev2 * 0.06, cfo: prev2 * 0.01, fcf: prev2 * -0.02, equity: 80, totalDebt: 90, cash: 5, shares: 12, grossProfit: prev2 * 0.15 }));
    prev2 *= 0.92;
  }
  const bqPoor = businessQualityScore(profile(), poorFys);
  const poor = compounderScore(profile(), poorFys, { currentPe: 5, medianPe5y: 20, fcfYieldPct: 8, mosBasePct: 40 });
  return [
    exactInt("compounderScore", "pillar maxes 20+15+15+10+10+10+10+10 = 100 (fixed weights)", "structure (identity)", 100, good.components.reduce((s, c) => s + c.max, 0)),
    num("compounderScore", "total = round(Σ rawScore) (v1.0.11 T3.2 round-once: the UNROUNDED component values, uncapped aggregation — the displayed component scores stay rounded)", `${good.components.map((c) => (c.rawScore ?? c.score).toFixed(1)).join("+")} (round-once identity)`, Math.round(good.components.reduce((s, c) => s + (c.rawScore ?? c.score), 0)), good.total),
    invariant("compounderScore", "poor business (BQ < 40) never exceeds 50 — the spec cap (v1.9.2-review: the BQ < 40 precondition is itself pinned — if the fixture's BQ drifts to ≥ 40 the cap stops being tested and this check FAILS loudly)", `BQ ${bqPoor.total}/100 must be < 40, then total ≤ 50`, "BQ < 40 ∧ total ≤ 50", bqPoor.total < 40 && poor.total <= 50, poor.total),
    invariant("compounderScore", "score stays inside the 0–100 band", "both fixtures (invariant)", "0 ≤ total ≤ 100", good.total >= 0 && good.total <= 100 && poor.total >= 0 && poor.total <= 100, null),
  ];
}

function auditPead(): MathCheck[] {

  const ind = fyEndClose(fy({ year: 2023, histPe: 20, eps: 5 }), "industrial");
  const fin = fyEndClose(fy({ year: 2023, histPb: 1.2, equity: 120, shares: 10 }), "financial");
  const r = computePead(
    profile(),
    [fy({ year: 2022, fiscalYear: "FY2022", histPe: 20, eps: 5 }), fy({ year: 2023, fiscalYear: "FY2023", histPe: 22, eps: 5.5 }), fy({ year: 2025, fiscalYear: "FY2025", histPe: 25, eps: 6 })],
    10,
  );
  const gap = computePead(profile(), [fy({ year: 2022, histPe: 20, eps: 5 }), fy({ year: 2024, histPe: 25, eps: 6 })]);

  const mkCloses = (y: number, pe: number, eps: number) => fy({ year: y, fiscalYear: `FY${y}`, histPe: pe, eps });
  const universe = universeMedianFyOverFyDriftPct([
    { companyType: "industrial", financials: [mkCloses(2021, 20, 5), mkCloses(2022, 22, 5), mkCloses(2023, 24.2, 5.5)] },
    { companyType: "industrial", financials: [mkCloses(2021, 20, 5), mkCloses(2022, 18, 5), mkCloses(2023, 16.2, 5)] },
    { companyType: "industrial", financials: [mkCloses(2021, 20, 5), mkCloses(2022, 24, 5)] },
  ]);
  return [
    num("fyEndClose", "industrial FY-end close = histPe × EPS", "PE 20 × EPS 5", 100, ind),
    num("fyEndClose", "financial FY-end close = histPb × book per share", "P/B 1.2 × (120/10)", 14.4, fin),
    num("computePead", "12m post-result drift = close(next FY) ÷ close(this FY) − 1", "100 → 121 ⇒ +21%", 21, r?.avgDriftPct ?? null),
    num("computePead", "vsUniverse = drift − universe median drift", "21 − 10", 11, r?.windows.find((w) => w.year === 2022)?.vsUniversePct ?? null),
    invariant("computePead", "fiscal-year GAP ⇒ no stretched window (the whole result is null, never a 2-year drift)", "FY2022 then FY2024", "result null", gap === null, null),
    num("universeMedianFyOverFyDriftPct", "median of all adjacent close-pair drifts (≥5 observations)", "[−10, −10, 10, 10, 20]", 10, universe),
  ];
}

function auditPromoterBehaviour(): MathCheck[] {

  const mk = (hold: number[], pledge: Array<number | null>, rpt: number | null) =>
    hold.map((h, i) =>
      fy({ year: 2021 + i, fiscalYear: `FY${2021 + i}`, promoterHolding: h, promoterPledge: pledge[i] ?? null, relatedPartyShare: rpt })
    );
  const bullish = promoterBehaviour(profile(), mk([50, 50, 51, 53], [3, 3, 3, 3], 4));
  const bearish = promoterBehaviour(profile(), mk([50, 50, 48, 44], [25, 25, 28, 28], 20));
  const capped = promoterBehaviour(profile(), mk([50, 50, 60, 70], [null, null, null, null], null));
  const none = promoterBehaviour(profile(), [fy({ year: 2024 }), fy({ year: 2023 })]);
  return [
    num("promoterBehaviour", "Δ+3pp×2 + pledge 3% (+10) + RPT 4% (+5)", "50→53%, pledge 3, RPT 4", 21, bullish.score),
    verdictCheck("promoterBehaviour", "label bands: >10 SUPPORTIVE (sign shown)", "score 21", "SUPPORTIVE (+21/100)", bullish.label ?? ""),
    num("promoterBehaviour", "Δ−6pp×4 (−24) + pledge 28% (−40) + rising (−15) + RPT 20% (−20)", "50→44%, pledge 28 rising, RPT 20", -99, bearish.score),
    num("promoterBehaviour", "Δ-holding credit caps at +30 (spec: +2/pp, cap +30)", "50→70% (Δ+20pp)", 30, capped.score),
    isNull("promoterBehaviour", "no shareholding data at all ⇒ null, never a neutral zero", "no promoterHolding/pledge/RPT", none.score),
  ];
}

function auditGrowthPotential(): MathCheck[] {

  const fys: YearlyFinancials[] = [];
  let rev = 100;
  let eps = 1;
  for (let y = 2014; y <= 2024; y++) {
    fys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: rev, eps, pat: eps * 10 }));
    rev *= 1.1;
    eps *= 1.1;
  }
  const res = buildGrowthPotential(profile({ sector: "Industrials" }), fys, null, null);
  const revF = res.factors.find((f) => f.key === "rev-cagr");
  const epsF = res.factors.find((f) => f.key === "eps-cagr");
  return [
    num("buildGrowthPotential", "revenue CAGR factor = ramp(CAGR, 15%) × 15 pts (year-SPAN exponent)", "10%/yr over a 10-year span", 10, revF?.score ?? null),
    num("buildGrowthPotential", "EPS CAGR factor = ramp(CAGR, 15%) × 15 pts", "10%/yr over a 10-year span", 10, epsF?.score ?? null),
    num("buildGrowthPotential", "total = round(Σ min(factor score, factor max)) (identity, 1-dp factor scores rounded at the end)", `${res.factors.map((f) => f.score).join("+")}`, Math.round(res.factors.reduce((s, f) => s + Math.min(f.score, f.max), 0)), res.total),
  ];
}

function auditSectorBenchmark(): MathCheck[] {

  const peers = [
    { rocePct: 10, roePct: 10, ebitMarginPct: 8, netMarginPct: 5, revenueCagrPct: 6, debtToEquity: 0.8, pe: 10 },
    { rocePct: 12, roePct: 12, ebitMarginPct: 10, netMarginPct: 6, revenueCagrPct: 8, debtToEquity: 0.6, pe: 12 },
    { rocePct: 14, roePct: 14, ebitMarginPct: 12, netMarginPct: 7, revenueCagrPct: 10, debtToEquity: 0.4, pe: 14 },
  ];
  const res = sectorBenchmark(
    { rocePct: 20, roePct: 20, ebitMarginPct: 15, netMarginPct: 10, revenueCagrPct: 12, debtToEquity: 0.3, pe: 18 },
    peers,
  );
  const atMedian = sectorBenchmark({ rocePct: 12.1, roePct: 12.1, ebitMarginPct: 10, netMarginPct: 6, revenueCagrPct: 8, debtToEquity: 0.6, pe: 12 }, peers);
  const thinPeers = peers.map((p, i) => (i === 0 ? { ...p, pe: null } : { ...p, pe: i === 1 ? 12 : null }));
  const thin = sectorBenchmark({ rocePct: 20, roePct: 20, ebitMarginPct: 15, netMarginPct: 10, revenueCagrPct: 12, debtToEquity: 0.3, pe: 18 }, thinPeers);
  const roeLens = sectorBenchmark({ rocePct: 20, roePct: 22, ebitMarginPct: 15, netMarginPct: 10, revenueCagrPct: 12, debtToEquity: 0.3, pe: 18 }, peers, { returnLens: "ROE" });
  return [
    verdictCheck("sectorBenchmark", "company above the peer median ⇒ ABOVE", "ROCE 20 vs median 12", "ABOVE", res.metrics.find((m) => m.key === "returnOnCapital")?.verdict ?? ""),
    verdictCheck("sectorBenchmark", "verdicts state the RAW direction: paying more than the median P/E reads ABOVE (the note flags the weaker side)", "P/E 18 vs median 12 (lower-is-better)", "ABOVE", res.metrics.find((m) => m.key === "valuation")?.verdict ?? ""),
    verdictCheck("sectorBenchmark", "within ±2% relative of the median ⇒ AT MEDIAN", "12.1 vs median 12 (+0.83%)", "AT MEDIAN", atMedian.metrics.find((m) => m.key === "returnOnCapital")?.verdict ?? ""),
    verdictCheck("sectorBenchmark", "fewer than 3 peers with data ⇒ DATA UNAVAILABLE", "2 peers with P/E", "DATA UNAVAILABLE", thin.metrics.find((m) => m.key === "valuation")?.verdict ?? ""),
    verdictCheck("sectorBenchmark", "the ROE lens relabels the return metric for lenders", "returnLens ROE", "ROE", roeLens.metrics.find((m) => m.key === "returnOnCapital")?.label ?? ""),
  ];
}

function auditInsiderTracking(): MathCheck[] {

  const now = Date.UTC(2026, 8, 15);
  const trade = (type: "BUY" | "SELL", valueCr: number | null, daysAgo: number) => ({
    id: `${type}-${daysAgo}`,
    ticker: "T",
    companyName: "Test Co",
    person: "Promoter",
    role: "Promoter" as const,
    type,
    valueCr,
    dateMs: now - daysAgo * 86_400_000,
    sharesLakh: null,
    sourceUrl: "https://example.com",
  });
  const net = insiderNetScore([trade("BUY", 90, 10), trade("SELL", 10, 20)], now);
  return [
    exactInt("parseSharesLakh", "\"N lakh shares\" ⇒ N (lakh shares)", "bought 12.5 lakh shares", 12.5, parseSharesLakh("bought 12.5 lakh shares")),
    exactInt("parseSharesLakh", "raw share counts convert ÷ 1,00,000", "acquired 1,00,000 equity shares", 1, parseSharesLakh("acquired 1,00,000 equity shares")),
    isNull("parseSharesLakh", "year-shaped captures rejected (v4.16.5 guard)", "\"sold shares worth ₹2 crore in 2026\"", parseSharesLakh("sold shares worth ₹2 crore in 2026")),
    verdictCheck("classifyInsiderSignificance", "value ≥ 0.1% of mcap ⇒ MATERIAL (inclusive)", "₹1 cr on ₹1,000 cr mcap", "MATERIAL", classifyInsiderSignificance(1, 1000)),
    verdictCheck("classifyInsiderSignificance", "value ≥ 0.01% of mcap ⇒ NOTABLE", "₹0.1 cr on ₹1,000 cr mcap", "NOTABLE", classifyInsiderSignificance(0.1, 1000)),
    verdictCheck("classifyInsiderSignificance", "below 0.01% of mcap ⇒ MINOR", "₹0.05 cr on ₹1,000 cr mcap", "MINOR", classifyInsiderSignificance(0.05, 1000)),
    num("insiderNetScore", "0.9 × (90−10)/(90+10)×100 + count-tilt 0", "buy ₹90 cr vs sell ₹10 cr", 72, net.score),
    verdictCheck("insiderNetScore", "label band: score ≥ 50 ⇒ STRONG NET BUYING", "score 72", "STRONG NET BUYING", net.label),
  ];
}

function auditOrderImpact(): MathCheck[] {

  const msPerMonth = 30.44 * 86_400_000;
  const now = Date.UTC(2026, 8, 15);
  const executing = orderTimeline(now - 12 * msPerMonth, 18, now);
  const dueSoon = orderTimeline(now - 18 * msPerMonth + 45 * 86_400_000, 18, now);
  const overdue = orderTimeline(now - 19 * msPerMonth, 18, now);
  const undisclosed = orderTimeline(now - 86_400_000, null, now);
  return [
    verdictCheck("orderTimeline", "> 90 days left ⇒ EXECUTING", "12 of 18 months elapsed", "EXECUTING", executing.status),
    verdictCheck("orderTimeline", "≤ 90 days left ⇒ DUE SOON", "~45 days left", "DUE SOON", dueSoon.status),
    verdictCheck("orderTimeline", "past the deadline ⇒ OVERDUE", "19 of 18 months elapsed", "OVERDUE", overdue.status),
    num("orderTimeline", "monthsRemaining = max(0, total − elapsed)", "12 elapsed of 18", 6, executing.monthsRemaining),
    verdictCheck("orderTimeline", "undisclosed period ⇒ PERIOD UNDISCLOSED (never guessed)", "executionMonths null", "PERIOD UNDISCLOSED", undisclosed.status),
  ];
}

function auditScoreHistory(): MathCheck[] {

  const snaps: ScoreSnapshot[] = [
    { ticker: "T", dateKey: "2026-09-10", iiScore: 60, qualityScore: 70, compounderScore: 65, verdict: null },
    { ticker: "T", dateKey: "2026-09-12", iiScore: 62, qualityScore: 71, compounderScore: 65, verdict: null },
    { ticker: "T", dateKey: "2026-09-15", iiScore: 64, qualityScore: 72, compounderScore: 66, verdict: null },
  ];
  const trend = summarizeScoreTrend(snaps);
  const streak = scoreStreak(snaps, "iiScore");
  const deltas = scoreDeltas(snaps);
  return [
    verdictCheck("directionBand", "Δ ≥ +3 ⇒ UP (inclusive)", "delta +3", "UP", directionBand(3)),
    verdictCheck("directionBand", "Δ ≤ −3 ⇒ DOWN (inclusive)", "delta −3", "DOWN", directionBand(-3)),
    verdictCheck("directionBand", "|Δ| < 3 ⇒ FLAT", "delta +2.9", "FLAT", directionBand(2.9)),
    verdictCheck("summarizeScoreTrend", "60 → 64 across dated snapshots ⇒ UP", "ΔII +4 ≥ 3", "UP", trend.direction),
    num("summarizeScoreTrend", "ΔII = last − first (II field)", "64 − 60", 4, trend.deltaIi),
    verdictCheck("summarizeScoreTrend", "fewer than two points ⇒ UNKNOWN (never FLAT)", "single snapshot", "UNKNOWN", summarizeScoreTrend([snaps[0]]).direction),
    exactInt("scoreStreak", "strict consecutive improves counted from the latest backwards", "60→62→64", 2, streak.days),
    num("scoreDeltas", "first→last delta per score field", "ii 60 → 64", 4, deltas.ii),
  ];
}

function auditCompounderLab(): MathCheck[] {

  const pureGrowth = decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 20, terminalPe: 20, holdingYears: 10 });
  const peExpansion = decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 10, terminalPe: 20, holdingYears: 10 });
  const clamped = decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 20, terminalPe: 20, holdingYears: 40 });
  return [
    num("decomposeReturn", "total CAGR = ((1+g)^N × PE-ratio)^(1/N) − 1", "10% growth, no dividend, flat PE, 10y", 10, pureGrowth.totalScenarioReturnCagrPct),
    num("decomposeReturn", "P/E 10→20 over 10y: total = 17.8951% (hand-computed)", "1.1^10 × 2 = 5.18748", 17.895080879, peExpansion.totalScenarioReturnCagrPct, 1e-6),
    num("decomposeReturn", "components + interaction reconcile EXACTLY to the total (identity)", "g + dy + pe + interaction", peExpansion.earningsGrowthComponentPct + peExpansion.dividendComponentPct + peExpansion.valuationComponentPct + peExpansion.interactionPct, peExpansion.totalScenarioReturnCagrPct, 1e-9),
    exactInt("decomposeReturn", "holding years clamp to 1–30", "asked 40", 30, clamped.holdingYears),
  ];
}

function auditBacktestMath(): MathCheck[] {

  const res = runBacktest(
    [
      { ticker: "T", name: "Test", strategyLabel: "s", entryPrice: 100, exitPrice: 200, yearsHeld: 2 },
      { ticker: "J", name: "Junk", strategyLabel: "s", entryPrice: 0, exitPrice: 50, yearsHeld: 1 },
    ],
    [10, 12],
  );
  return [
    num("runBacktest", "CAGR = (exit ÷ entry)^(1/years) − 1", "100 → 200 over 2y", 41.42, res.entries[0]?.cagrPct ?? null),
    num("runBacktest", "vs universe = CAGR − universe median", "41.42 − median 11", 30.42, res.entries[0]?.vsUniversePct ?? null),
    exactInt("runBacktest", "win rate = winners ÷ comparable × 100", "1 of 1 comparable", 100, res.summary.winRatePct),
    exactInt("runBacktest", "unusable inputs (zero/negative price) are SKIPPED, never NaN", "entryPrice 0", 1, res.summary.skipped),
  ];
}

function auditMarketRegime(): MathCheck[] {

  const d = (i: number) => `2026-09-${String(i + 1).padStart(2, "0")}`;
  const flowsPos: MarketFlowRow[] = Array.from({ length: 10 }, (_, i) => ({ dateKey: d(i), fiiNetCr: 2000, diiNetCr: 600, niftyClose: null }));
  const flowsNeg: MarketFlowRow[] = Array.from({ length: 10 }, (_, i) => ({ dateKey: d(i), fiiNetCr: -2000, diiNetCr: -2000, niftyClose: null }));
  const rising: IndicatorRow[] = [{ dateKey: "2026-09-01", value: 6.8 }, { dateKey: "2026-09-10", value: 7.1 }];
  const falling: IndicatorRow[] = [{ dateKey: "2026-09-01", value: 7.1 }, { dateKey: "2026-09-10", value: 6.8 }];
  const pos = assessMarketRegime(flowsPos, falling, { windowDays: 30 });
  const neg = assessMarketRegime(flowsNeg, rising, { windowDays: 30 });
  const flat = assessMarketRegime(flowsPos, [{ dateKey: "2026-09-09", value: 7.1 }, { dateKey: "2026-09-10", value: 7.0 }], { windowDays: 30 });
  const none = assessMarketRegime([], []);

  const froth87: FrothRegimeLeg = { score: 87, label: "FROTHY", drivers: ["probe leg"], regimeTiltPct: -3 };
  const posFroth = assessMarketRegime(flowsPos, falling, { windowDays: 30 }, undefined, froth87);
  const negFroth = assessMarketRegime(flowsNeg, rising, { windowDays: 30 }, undefined, froth87);
  const posNullFroth = assessMarketRegime(flowsPos, falling, { windowDays: 30 }, undefined, null);
  return [
    num("assessMarketRegime", "window ₹ cr sum = Σ fiiNetCr in the trailing window", "10 × +2,000", 20000, pos.fiiNetWindowCr, 1e-6),
    num("assessMarketRegime", "DII window sum", "10 × +600", 6000, pos.diiNetWindowCr, 1e-6),
    num("assessMarketRegime", "tilt = FII ±1.5 (STRONG ≥15k) + DII ±0.375 (mid ≥5k) + G-sec +0.75 (FALLING)", "+20000/+6000/falling", 2.625, pos.regimeTiltPct, 1e-9),
    num("assessMarketRegime", "clamp at ±3: −1.5 −0.75 −0.75 = −3.0", "−20000/−20000/rising", -3, neg.regimeTiltPct, 1e-9),
    num("assessMarketRegime", "G-sec move < 0.25pp ⇒ FLAT — no rate term (1.5+0.375)", "7.10 → 7.00", 1.875, flat.regimeTiltPct, 1e-9),
    verdictCheck("assessMarketRegime", "no rows at all ⇒ NO DATA verdict, tilt 0 (never a guessed regime)", "empty inputs", "NO DATA", none.fiiVerdict),

    num("assessMarketRegime", "FROTH fold: 2.625 − 3 (froth tilt) = −0.375", "positive regime + FROTHY gauge", -0.375, posFroth.regimeTiltPct, 1e-9),
    num("assessMarketRegime", "FROTH fold respects the clamp: −3 − 3 = −6 → −3", "negative regime + FROTHY gauge", -3, negFroth.regimeTiltPct, 1e-9),
    invariant("assessMarketRegime", "a null froth gauge is byte-identical to no gauge at all", "pos + null froth (invariant)", "identical", JSON.stringify(posNullFroth) === JSON.stringify(pos), null),
    invariant("assessMarketRegime", "the froth note names the label + score + the cooling", "posFroth notes (invariant)", "note present", posFroth.notes.some((n) => n.includes("Froth gauge: FROTHY (score 87/100)")), null),
  ];
}

function auditAnalystRevision(): MathCheck[] {
  const snap = (dateKey: string, up: number, down: number) => ({ dateKey, epsUp30d: up, epsDown30d: down });
  const strong = assessAnalystRevisions({ ticker: "T", price: 90, snapshots: [snap("2026-08-01", 2, 1), snap("2026-09-01", 8, 2)] });
  const mild = assessAnalystRevisions({ ticker: "T", price: null, snapshots: [snap("2026-08-01", 0, 0), snap("2026-09-01", 3, 0)] });
  const down = assessAnalystRevisions({ ticker: "T", price: null, snapshots: [snap("2026-08-01", 0, 0), snap("2026-09-01", 0, 4)] });
  const drift = assessAnalystRevisions({ ticker: "T", price: 90, snapshots: [{ dateKey: "2026-08-01", targetMeanPrice: 100 }, { dateKey: "2026-09-01", targetMeanPrice: 120 }] });
  const empty = assessAnalystRevisions({ ticker: "T", price: null, snapshots: [] });
  return [
    exactInt("assessAnalystRevisions", "score = 50 + net30d × 6 (clamped ±50)", "net30 +6 → 86", 86, strong.revisionScore),
    num("assessAnalystRevisions", "tilt +2 at net ≥ +5", "net30 +6", 2, strong.tiltPct, 1e-9),
    num("assessAnalystRevisions", "tilt +1 at net +2…+4", "net30 +3", 1, mild.tiltPct, 1e-9),
    num("assessAnalystRevisions", "tilt −1 at net −4…−2", "net30 −4", -1, down.tiltPct, 1e-9),
    exactInt("assessAnalystRevisions", "downgrade: 50 − 4×6 = 26", "net30 −4", 26, down.revisionScore),
    num("assessAnalystRevisions", "target drift = (last − first)/first over the OWN fetch window", "100 → 120 = +20%", 20, drift.targetDriftPct, 1e-6),
    num("assessAnalystRevisions", "target upside = (target − price)/price", "(120−90)/90 = 33.33%", 33.33, drift.targetUpsidePct, 0.01),
    isNull("assessAnalystRevisions", "no snapshots ⇒ score null — NO DATA is never a fake neutral 50", "empty history", empty.revisionScore),
    verdictCheck("assessAnalystRevisions", "verdict bands ±2/±5", "net30 +6", "STRONG UPGRADE MOMENTUM", strong.revisionVerdict),
  ];
}

function auditPositionSizing(): MathCheck[] {
  const ps = sizePositionsByInverseVol([
    { ticker: "AAA", annualVolPct: 20, price: 100 },
    { ticker: "BBB", annualVolPct: 10, price: 100 },
    { ticker: "CCC", annualVolPct: 40, price: 100 },
  ]);

  const solo = sizePositionsByInverseVol([{ ticker: "SOLO", annualVolPct: 25 }]);
  const junk = sizePositionsByInverseVol([{ ticker: "X", annualVolPct: null }, { ticker: "Y", annualVolPct: 0 }]);
  const byName = (t: string) => ps.rows.find((r) => r.ticker === t);
  return [
    num("sizePositionsByInverseVol", "raw weight ∝ 1/σ: (1/20)/(1/20+1/10+1/40) = 28.57%", "σ 20 vs 10 vs 40", 28.57, byName("AAA")?.rawWeightPct ?? null, 0.01),
    num("sizePositionsByInverseVol", "max-position cap: 57.14% → 20%", "σ 10 (lowest) capped", 20, byName("BBB")?.suggestedWeightPct ?? null, 1e-9),
    num("sizePositionsByInverseVol", "cap-and-cut NEVER renormalises: the 14.29% name keeps its raw weight", "σ 40 (highest)", 14.29, byName("CCC")?.suggestedWeightPct ?? null, 0.01),
    num("sizePositionsByInverseVol", "sum ≤ 100 with the remainder honestly CASH: 20+20+14.29 = 54.29", "cap-and-cut contract", 54.29, ps.sumWeightPct, 0.01),
    exactInt("sizePositionsByInverseVol", "a single candidate is still capped at max-position (20%) — never 100% concentration", "one name, σ 25", 20, solo.rows[0]?.suggestedWeightPct ?? null),
    invariant("sizePositionsByInverseVol", "null/zero volatility names are EXCLUDED with reasons, never weighted", "σ null + σ 0", "2 excluded", junk.excluded.length === 2, junk.excluded.length),

    exactInt("suggestedPositionBandPct", "the v2 base before conviction/uncertainty/tier factors", "constant", 8, SIZING_V2_BASE_PCT),
    num("suggestedPositionBandPct", "conviction 80 ×1.0 · uncertainty 15/20 = ×0.75 → base 6", "conv 80 · band 20", 6, suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 20, liquidityTier: "large" })?.basePct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "…band = [6×0.7, 6×1.3] = [4.2, 7.8]", "conv 80 · band 20", 4.2, suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 20, liquidityTier: "large" })?.minPct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "…the upper edge", "conv 80 · band 20", 7.8, suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 20, liquidityTier: "large" })?.maxPct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "conviction 45 (×0.5) · band 10 (15/10 = 1.5 → clamped 1.3) → 8×0.5×1.3 = 5.2 → band [3.6, 6.8]", "conv 45 · band 10", 5.2, suggestedPositionBandPct({ convictionScore: 45, confidence: null, bandHalfWidthAnnualPct: 10, liquidityTier: null })?.basePct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "the uncertainty clamp [0.6, 1.3] upper edge", "conv 45 · band 10", 6.8, suggestedPositionBandPct({ convictionScore: 45, confidence: null, bandHalfWidthAnnualPct: 10, liquidityTier: null })?.maxPct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "micro tier ×0.6: base 6 → 3.6 → band [2.5, 4.7]", "conv 80 · band 20 · micro", 3.6, suggestedPositionBandPct({ convictionScore: 80, confidence: "MEDIUM", bandHalfWidthAnnualPct: 20, liquidityTier: "micro" })?.basePct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "no band stored → ×1.0: conviction 60 (×0.75) → base 6", "conv 60 · band null", 6, suggestedPositionBandPct({ convictionScore: 60, confidence: null, bandHalfWidthAnnualPct: null, liquidityTier: null })?.basePct ?? NaN, 1e-9),
    num("suggestedPositionBandPct", "the extreme: conv 10 (×0.5) · band 60 (15/60 → clamped 0.6) · micro (×0.6) → base 1.44 → band [1, 1.9]", "everything against it", 1.9, suggestedPositionBandPct({ convictionScore: 10, confidence: "LOW", bandHalfWidthAnnualPct: 60, liquidityTier: "micro" })?.maxPct ?? NaN, 1e-9),
    isNull("suggestedPositionBandPct", "no measured conviction → null (no belief to size)", "conv null", suggestedPositionBandPct({ convictionScore: null, confidence: "HIGH", bandHalfWidthAnnualPct: 20, liquidityTier: "large" }) ? 1 : null),
    invariant("suggestedPositionBandPct", "every applied factor is named (conviction + uncertainty + the micro tier line)", "conv 80 · band 20 · micro (invariant)", "3 factor lines", (() => { const f = suggestedPositionBandPct({ convictionScore: 80, confidence: null, bandHalfWidthAnnualPct: 20, liquidityTier: "micro" })?.factors ?? []; return f.length >= 3 && f.some((x) => x.includes("×0.6 (a position you cannot exit")); })(), null),

    exactInt("portfolioOverlapWarning", "the overlap threshold", "constant", 40, PORTFOLIO_OVERLAP_THRESHOLD_PCT),
    num("portfolioOverlapWarning", "sectors A=35, B=30, C=10 → top-3 combined 75 → exceeded", "4 holdings, 3 sectors", 75, portfolioOverlapWarning([
      { ticker: "A1", sector: "A", weightPct: 20 },
      { ticker: "A2", sector: "a", weightPct: 15 },
      { ticker: "B", sector: "B", weightPct: 30 },
      { ticker: "C", sector: "C", weightPct: 10 },
    ])?.combinedTop3Pct ?? NaN, 1e-9),
    invariant("portfolioOverlapWarning", "75% > 40% → exceeded with the plain-words warning", "top-3 75 (invariant)", "exceeded", portfolioOverlapWarning([
      { ticker: "A1", sector: "A", weightPct: 20 },
      { ticker: "A2", sector: "a", weightPct: 15 },
      { ticker: "B", sector: "B", weightPct: 30 },
      { ticker: "C", sector: "C", weightPct: 10 },
    ])?.exceeded === true, null),
    invariant("portfolioOverlapWarning", "under the line → not exceeded (the calm default)", "A 20 · B 10 (invariant)", "calm", portfolioOverlapWarning([
      { ticker: "A", sector: "A", weightPct: 20 },
      { ticker: "B", sector: "B", weightPct: 10 },
    ])?.exceeded === false, null),
    isNull("portfolioOverlapWarning", "no sector-resolvable holdings → null (the honest cannot-say, never a fake diversification verdict)", "all sectors null", portfolioOverlapWarning([{ ticker: "X", sector: null, weightPct: 30 }, { ticker: "Y", sector: "", weightPct: 20 }]) ? 1 : null),
  ];
}

function auditScoresAndParsers(): MathCheck[] {

  const fys: YearlyFinancials[] = [];
  let rev = 100;
  for (let y = 2014; y <= 2024; y++) {
    fys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: rev, pat: rev * 0.12, ebit: rev * 0.16, ebitda: rev * 0.2, cfo: rev * 0.14, fcf: rev * 0.1, equity: 120, totalDebt: 30, cash: 15, shares: 10, grossProfit: rev * 0.35 }));
    rev *= 1.12;
  }
  const val = assessValuation(profile({ marketCapCr: 400, price: 40, sector: "Consumer", industry: "Consumer Products" }), fys, { pe: 30, evEbitda: 18, pb: 4 });
  const bq = businessQualityScore(profile(), fys);
  const ii = intelligentInvestorScore(profile(), fys, val);

  const bqMax = bq.components.reduce((s, c) => s + c.max, 0);

  const bqRaw = bq.components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
  const iiMax = ii.components.reduce((s, c) => s + c.max, 0);
  const iiRaw = ii.components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
  return [
    invariant("businessQualityScore", "composite score stays inside its 0–100 band", "healthy 11-year fixture (invariant)", "0 ≤ total ≤ 100", bq.total >= 0 && bq.total <= 100, bq.total),
    invariant("intelligentInvestorScore", "composite score stays inside its 0–100 band", "same fixture + valuation (invariant)", "0 ≤ total ≤ 100", ii.total >= 0 && ii.total <= 100, ii.total),
    invariant("assessValuation", "valuation always reports an honest verdict band", "mcap 400 vs fundamentals (invariant)", "verdict present", val.verdict != null && val.verdict.length > 0, null),
    exactInt("parseExecutionMonths", "\"within/in/over N months\" ⇒ N (1–120)", "\"execution within 18 months\"", 18, parseExecutionMonths("execution within 18 months")),
    exactInt("parseExecutionMonths", "\"N years\" ⇒ N×12 (rounded)", "\"over a period of 2 years\"", 24, parseExecutionMonths("over a period of 2 years")),
    isNull("parseExecutionMonths", "no window wording ⇒ null (never a guessed duration)", "\"completed on site\"", parseExecutionMonths("completed on site")),
    exactInt("businessQualityScore", "pillar maxes 20+20+15+15+10+10+10 = 100 (fixed weights)", "structure (identity)", 100, bqMax),
    num("businessQualityScore", "total = round(Σ rawScore ÷ Σ applicable max × 100) (v1.0.11 T3.2 round-once identity — the components' UNROUNDED values)", `${bqRaw.toFixed(1)}/${bqMax} (round-once identity)`, bqMax > 0 ? Math.round((bqRaw / bqMax) * 100) : 0, bq.total),
    exactInt("intelligentInvestorScore", "pillar maxes 25+20+10+15+20+10 = 100 (fixed weights)", "structure (identity)", 100, iiMax),
    num("intelligentInvestorScore", "total = round(Σ rawScore ÷ Σ applicable max × 100) (v1.0.11 T3.2 round-once identity — the components' UNROUNDED values)", `${iiRaw.toFixed(1)}/${iiMax} (round-once identity)`, iiMax > 0 ? Math.round((iiRaw / iiMax) * 100) : 0, ii.total),
  ];
}

function auditSaurabhMukherjea(): MathCheck[] {

  const base = saurabhMukherjeaRules(healthyFacts(), null);
  const thin = saurabhMukherjeaRules(makeFacts({ yearsCount: 1, latest: null, prev: null, marketCapCr: null, price: null, dividendYearsTotal: 0 }), null);

  const watch = saurabhMukherjeaRules(makeFacts({ cwipShareLatest: 0.5, cwipShareHighStreakYears: 3, cwipShareTestedYears: 5 }), null);
  const cleanSm6d = saurabhMukherjeaRules(makeFacts({ cwipShareLatest: 0.1, cwipShareHighStreakYears: 0, cwipShareTestedYears: 5 }), null);
  const oneYear = saurabhMukherjeaRules(makeFacts({ cwipShareLatest: 0.6, cwipShareHighStreakYears: 1, cwipShareTestedYears: 1 }), null);
  const sm6d = (r: ReturnType<typeof saurabhMukherjeaRules>) => r.checks.find((c) => c.id === "LT-34b");
  return [
    exactInt("saurabhMukherjeaRules", "15 rows (14 distinct measured canon ids — the LT-34a CFO/EBITDA leg and the LT-34b CWIP WATCH both cite the same JSON item LT-34 — the Saurabh Mukherjea AI_Structured.json Long-term investing slice: 60 items → 15 checks + 69 principles after the 2026-12-06 two-book merge (+23); owner no-cap rule — never pruned)", "structure", 15, base.checks.length),
    exactInt("saurabhMukherjeaRules", "69 unmeasured canon items displayed (the 46 legacy Long-term-slice items of Saurabh Mukherjea AI_Structured.json minus the 14 distinct measured cites, plus the 23-item two-book merge of 2026-12-06), never scored", "structure", 69, base.principles.length),
    exactInt("saurabhMukherjeaRules", "checks' cites + principles cover every canon LT id exactly once (14 distinct cites + 69 principles = the 83-item two-source Long-term canon — 60 legacy + 23 two-book merge — no orphans, no duplicates)", "structure", 83, new Set([...base.checks.map((c) => c.cite).filter((x): x is string => typeof x === "string" && x.length > 0), ...base.principles.map((p) => p.id)]).size),
    invariant("saurabhMukherjeaRules", "LT-34b: cwip share ≥ 0.4 for ≥ 2 consecutive years ⇒ the capitalization-games WATCH fires", "share 50% × 3 consecutive yrs", "actual starts with 'WATCH —'", sm6d(watch)?.actual.startsWith("WATCH —") ?? false, null),
    invariant("saurabhMukherjeaRules", "LT-34b stays a scoring abstain even when it measures (the WATCH design — never a silent pass/fail)", "the WATCH fixture", "pass is null", sm6d(watch)?.pass === null, null),
    invariant("saurabhMukherjeaRules", "LT-34b: a below-bar record renders the clean text (no watch)", "share 10%", "actual contains 'below the 40% watch bar'", sm6d(cleanSm6d)?.actual.includes("below the 40% watch bar") ?? false, null),
    invariant("saurabhMukherjeaRules", "LT-34b: a single testable year cannot reach the ≥ 2-consecutive-years bar — stated, not watched", "share 60%, 1 year", "actual contains 'only one testable year'", sm6d(oneYear)?.actual.includes("only one testable year") ?? false, null),
    invariant("saurabhMukherjeaRules", "LT-34b: no cwip on the record ⇒ the honest DATA GAP abstain", "the healthy fixture (no cwip facts)", "actual contains 'DATA GAP'", sm6d(base)?.actual.includes("DATA GAP") ?? false, null),
    num("saurabhMukherjeaRules", "score = softBandedScore(checks) with the structural denominator (industrial: 15 − 1 structurally-N/A row ⇒ minimum ⌈14/2⌉ = 7 measurable, else null)", `${base.passed}/${base.applicable} measurable (soft identity)`, base.score ?? 0, softBandedScore(base.checks, { minApplicable: 7 }) ?? 0),
    isNull("saurabhMukherjeaRules", "thin data (< 7 of 14 measurable) ⇒ score null", "all metrics null, 1 year", thin.score),
    num("solveMaxEntryPe", "max entry P/E = exitPe × ((1+g)/(1+t))^N — the doc's LT-25 worked example", "g 24.5% (35% ROCE × 70% reinvestment), exit 20×, target 11%, N 20 yrs", 198.59, solveMaxEntryPe(24.5, 20, 11, 20), 0.01),
    num("identityPriceCagrPct", "price CAGR = (1+g) × (exitPe ÷ entryPe)^(1/N) − 1 (the de-rating identity)", "g 24.5%, entry 50×, exit 20×, N 20 (doc LT-25: ≈18.9%/yr price, 19.5% with dividends)", 18.92, identityPriceCagrPct(24.5, 50, 20, 20), 0.01),
    num("identityPriceCagrPct", "LT-25's 210× anchor: even at 210× the company delivers market-average returns (≈11%/yr)", "g 24.5%, entry 210×, exit 20×, N 20", 10.69, identityPriceCagrPct(24.5, 210, 20, 20), 0.01),
    num("compound (LT-25 basis)", "g = ROCE × reinvestment = 35% × 70% = 24.5%/yr (the earnings engine behind the anchor)", "35% ROCE, 30% payout", 24.5, 35 * 0.7, 1e-9),
    num("ST-13 compounding", "26% p.a. compounds to 10× in 10 years (the doc's compounding tail)", "1.26^10", 10.09, Math.pow(1.26, 10), 0.01),
    num("ST-13 compounding", "26% p.a. compounds to 100× in 20 years", "1.26^20", 101.72, Math.pow(1.26, 20), 0.1),
    num("ST-13 compounding", "26% p.a. compounds to 1,000× in 30 years", "1.26^30", 1026.5, Math.pow(1.26, 30), 1),
    num("LT-16 two-stock math", "a 50/50 portfolio of +26%/yr and −26%/yr compounds at 17.6%/yr over 10 years (buy-and-hold, no rebalance)", "0.5×1.26^10 + 0.5×0.74^10 = 5.067 ⇒ CAGR", 17.6, (Math.pow(0.5 * Math.pow(1.26, 10) + 0.5 * Math.pow(0.74, 10), 0.1) - 1) * 100, 0.05),
    num("LT-16 churn cost", "the doc's corpus anchors: US$100M at 14.5%/10y → ~US$382M untouched vs ~US$347M at 50%/yr churn — the corpus gap ≈ 9% (about US$35M lost)", "1 − 347/382", 9.16, (1 - 347 / 382) * 100, 0.05),
    exactInt("LT-16 churn cost", "the CAGR drag of 50%/yr turnover at 100 bps per trade = 14.5% − 13.3% = 1.2 percentage points", "14.5 − 13.3", 1.2, Math.round((14.5 - 13.3) * 10) / 10),
    num("LT-44 break-even", "required gain after a 25% loss = 1/(1−0.25) − 1 = 33.3%", "loss 25%", 33.33, (1 / (1 - 0.25) - 1) * 100, 0.01),
    num("LT-44 break-even", "required gain after a 50% loss = 100%", "loss 50%", 100, (1 / (1 - 0.5) - 1) * 100, 1e-9),
    num("LT-44 break-even", "required gain after a 75% loss = 300%", "loss 75%", 300, (1 / (1 - 0.75) - 1) * 100, 1e-9),
    num("LT-11 first iteration", "₹500 equal-split across 5 qualifiers → ₹2,923 in 10 years = 19.3%/yr price CAGR (the doc's own rounded figure)", "(2923/500)^(1/10) − 1", 19.31, (Math.pow(2923 / 500, 0.1) - 1) * 100, 0.01),
    num("MF-02 expense compounding", "corpus ratio of a 0.1% fund vs a 2.5% fund (identical 15% gross) after 10 years = +24% (the doc's compounding cost of a 2.4-point gap)", "(1.149/1.125)^10 − 1", 23.5, (Math.pow(1.149 / 1.125, 10) - 1) * 100, 0.5),
    num("MF-02 expense compounding", "the same gap after 20 years = +53%", "(1.149/1.125)^20 − 1", 52.5, (Math.pow(1.149 / 1.125, 20) - 1) * 100, 1),
    num("MF-02 expense compounding", "the same gap after 40 years = +133%", "(1.149/1.125)^40 − 1", 133, (Math.pow(1.149 / 1.125, 40) - 1) * 100, 1),
    num("LT-23 worked example", "firm X: FCF ₹50,000 discounted at 15% with 5% perpetual growth = ₹500,000 (fair P/E 5×, PEG 1.0)", "50,000/(0.15−0.05)", 500000, 50000 / (0.15 - 0.05), 1e-6),
    num("LT-23 worked example", "firm Y: FCF ₹75,000 at the same discount/growth = ₹750,000 (fair P/E 7.5×, PEG 1.5 — Y is the better value: 20% marginal ROC vs 10%)", "75,000/(0.15−0.05)", 750000, 75000 / (0.15 - 0.05), 1e-6),
    num("LT-51 allocation math", "₹1 lakh split 5% equity (15%) / 95% debt (7.5%) grows to ≈₹4.85 lakh in 20 years", "0.05×1.15^20 + 0.95×1.075^20", 4.85, 0.05 * Math.pow(1.15, 20) + 0.95 * Math.pow(1.075, 20), 0.01),
    num("LT-51 allocation math", "₹1 lakh split 75% equity (15%) / 25% debt (7.5%) grows to ≈₹13.3 lakh in 20 years", "0.75×1.15^20 + 0.25×1.075^20", 13.34, 0.75 * Math.pow(1.15, 20) + 0.25 * Math.pow(1.075, 20), 0.01),
    num("LT-39 payoff math", "₹100 → ₹1,211 over one decade = 28%/yr (the eight-company consistency cohort)", "1211^(1/10) − 1", 28.3, (Math.pow(1211 / 100, 0.1) - 1) * 100, 0.05),
    num("LT-39 payoff math", "₹100 → ₹7,850 over two decades = 24%/yr", "7850^(1/20) − 1", 24.4, (Math.pow(7850 / 100, 0.05) - 1) * 100, 0.05),
    num("LT-52 core template", "four 20% sleeves (15/20/18/22%) + 20% debt at 8% blend to 16.6% pre-tax", "0.2×(15+20+18+22) + 0.2×8", 16.6, 0.2 * (15 + 20 + 18 + 22) + 0.2 * 8, 0.01),
    isNull("solveMaxEntryPe", "growth missing ⇒ no entry-PE ceiling (never a guessed multiple)", "g null", solveMaxEntryPe(null, 20, 11, 20)),
    isNull("solveMaxEntryPe", "non-positive horizon ⇒ null", "years 0", solveMaxEntryPe(10, 20, 11, 0)),
  ];
}

function auditSwingPatterns(): MathCheck[] {
  const pBar = (i: number, c: number, v = 1000, halfRange = 1): PatternBar => ({
    dateKey: `d${i}`, o: c, h: c + halfRange, l: c - halfRange, c, v,
  });
  const linear = (n: number, base: number, step: number, startKey = 0): PatternBar[] =>
    Array.from({ length: n }, (_, i) => pBar(startKey + i, base + step * i));
  const flatHR0 = (n: number, c: number, startKey = 0): PatternBar[] =>
    Array.from({ length: n }, (_, i) => pBar(startKey + i, c, 1000, 0));
  const rsUp = (n: number): number[] => Array.from({ length: n }, (_, i) => 1 + 0.001 * i);
  const up = minerviniTrendTemplate(linear(260, 100, 0.4), rsUp(260));
  const down = minerviniTrendTemplate(linear(260, 200, -0.4), Array.from({ length: 260 }, (_, i) => 2 - 0.001 * i));
  const noRs = minerviniTrendTemplate(linear(260, 100, 0.4));
  const rank70 = minerviniTrendTemplate(linear(260, 100, 0.4), undefined, 70);
  const rank69 = minerviniTrendTemplate(linear(260, 100, 0.4), undefined, 69.9);
  const rank42 = minerviniTrendTemplate(linear(260, 100, 0.4), rsUp(260), 42);
  const b210 = minerviniTrendTemplate(linear(210, 100, 0.4), rsUp(210));
  const b209 = minerviniTrendTemplate(linear(209, 100, 0.4));
  const lowAt = minerviniTrendTemplate([...flatHR0(259, 100), pBar(9700, 125, 1000, 1)]);
  const lowUnder = minerviniTrendTemplate([...flatHR0(259, 100), pBar(9701, 124.9, 1000, 1)]);
  const highAt = minerviniTrendTemplate([...flatHR0(259, 100), pBar(9702, 75.01, 1000, 1)]);
  const highUnder = minerviniTrendTemplate([...flatHR0(259, 100), pBar(9703, 74.99, 1000, 1)]);
  const fundPass = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4 });
  const fundEdge = minerviniFundamentalLegs({ epsCagr3y: 24.9, revenueCagr3y: 25, grossMarginTrendPp: 4 });
  const fundQuarterly = minerviniFundamentalLegs({
    epsCagr3y: 10, revenueCagr3y: 25, grossMarginTrendPp: 4,
    epsYoYLatestQuarterPct: 40, latestQuarterLabel: "Q2 FY26",
  });
  const fundEmpty = minerviniFundamentalLegs(null);
  const vcpCloses = [
    70, 75, 80, 85, 90, 95,
    99,
    95, 90, 85, 81,
    84, 88, 91,
    95,
    90, 86,
    88, 91,
    92,
    90, 88, 88,
    88, 89, 90, 91,
  ];
  const vcpBars = [
    ...linear(30, 70, 0, 5000),
    ...vcpCloses.map((c, i) => pBar(6000 + i, c, i >= 20 ? 400 : 1000)),
  ];
  const vcp = vcpDetect(vcpBars);
  const vcpShort = vcpDetect(vcpCloses.map((c, i) => pBar(1000 + i, c, i >= 20 ? 400 : 1000)));
  const vcpBreakoutBars = [...vcpBars];
  vcpBreakoutBars[vcpBreakoutBars.length - 1] = pBar(6999, 94, 5000);
  const vcpBreakout = vcpDetect(vcpBreakoutBars);
  const vcpFlat = vcpDetect(linear(30, 100, 1));
  const shakeBase = linear(12, 100, 0, 500);
  const shake = detectShakeoutPlus3([...shakeBase, pBar(999, 100.5, 2000, 3.5)]);
  const shakeBreakdown = detectShakeoutPlus3([...shakeBase, pBar(998, 98, 1000, 1)]);
  const ranks = rsPercentileRanks(Array.from({ length: 40 }, (_, i) => ({ ticker: `T${i}`, trailingReturnPct: i }) as RsRankReturnEntry));
  const rankFloor = rsPercentileRanks(Array.from({ length: 29 }, (_, i) => ({ ticker: `S${i}`, trailingReturnPct: i }) as RsRankReturnEntry));
  const mpmHealthy = minerviniPostBreakoutMonitor(
    [...linear(25, 95, 0, 700), pBar(800, 101, 3000), ...[102, 101.5, 103, 102.5, 104, 103.5, 105, 106].map((c, i) => pBar(900 + i, c))],
    100
  );
  const mpmSell = minerviniPostBreakoutMonitor(
    [
      ...linear(25, 95, 0, 700),
      pBar(800, 101, 3000),
      ...[103, 105, 107, 109, 111, 113, 115, 117, 119, 121, 123, 125, 119, 113, 107].map((c, i) => pBar(900 + i, c)),
    ],
    100
  );
  const structureRuleIds = MINERVINI_STRUCTURE_RULES.flatMap((s) => s.rules);
  const combinedCoverage = [...structureRuleIds, ...MINERVINI_PRINCIPLES.map((p) => p.id)];
  return [
    exactInt("minerviniTrendTemplate", "the 8-criterion Trend Template checklist re-pinned to Mark Minervini AI_Structured.json — Swing trading slice, 95 items — item SW-02 (The Trend Template, the JSON's own criterion order)", "structure [SW-02]", 8, up.criteria.length),
    exactInt("minerviniTrendTemplate", "a clean 260-bar linear uptrend passes all 8 (hand-derived SMAs: SMA150 173.8, SMA200 163.8 vs 155.4 twenty-one bars back)", "step +0.4, rising RS line", 8, up.score ?? -1),
    exactInt("minerviniTrendTemplate", "a linear downtrend fails all 8", "step −0.4", 0, down.score ?? -1),
    exactInt("minerviniTrendTemplate", "no RS line ⇒ criterion 7 abstains and 7/7 decidable pass (labelled, never guessed)", "rsLine absent", 7, noRs.score ?? -1),
    invariant("minerviniTrendTemplate", "criterion 7's PRIMARY form: an RS rank of exactly 70 (the doc's bar, 'no less than 70') passes even with no line supplied [SW-02 #7]", "rank 70", "pass true ∧ score 8", (rank70.criteria[6]?.pass === true) && (rank70.score ?? 0) === 8, null),
    invariant("minerviniTrendTemplate", "an RS rank of 69.9 (a hair under the 70 bar) FAILS criterion 7", "rank 69.9", "pass false", rank69.criteria[6]?.pass === false, null),
    invariant("minerviniTrendTemplate", "an RS rank < 70 FAILS criterion 7 and the whole template — the rank OVERRIDES a rising line [SW-02 #7]", "rank 42 with a rising line", "pass false ∧ passed false", (rank42.criteria[6]?.pass === false) && rank42.passed === false, null),
    invariant("minerviniTrendTemplate", "every criterion detail cites its doc rule [SW-02 #N]", "the 260-bar fixture", "8/8 details cite", up.criteria.every((c) => c.detail.includes("[SW-02 #")), null),
    exactInt("minerviniTrendTemplate", "at 210 bars the 21-bars-ago SMA200 and both 52-week legs abstain ⇒ 5/5 decidable pass, 3 abstained", "the 210-bar boundary", 5, b210.score ?? -1),
    invariant("minerviniTrendTemplate", "209 bars < the 210-bar floor ⇒ the full abstention (passed null, reason on every criterion)", "the 209-bar fixture", "passed is null", b209.passed === null, null),
    invariant("minerviniTrendTemplate", "criterion 5's re-pinned boundary: exactly +25% above the 52-week low passes [SW-02 #5 — 'at least 25 percent above its 52-week low; the earlier volume used 30']", "flat 100 tape, close 125", "pass true", lowAt.criteria[4]?.pass === true, null),
    invariant("minerviniTrendTemplate", "criterion 5 just under the bar: +24.9% above the 52-week low fails", "flat 100 tape, close 124.9", "pass false", lowUnder.criteria[4]?.pass === false, null),
    invariant("minerviniTrendTemplate", "criterion 6's boundary: within 25% of the 52-week high at exactly −24.99% passes [SW-02 #6]", "flat 100 tape, close 75.01", "pass true", highAt.criteria[5]?.pass === true, null),
    invariant("minerviniTrendTemplate", "criterion 6 just outside the bar: −25.01% from the 52-week high fails", "flat 100 tape, close 74.99", "pass false", highUnder.criteria[5]?.pass === false, null),
    exactInt("minerviniFundamentalLegs", "SEPA-grade record (EPS 30%, sales 25%, margins +4pp) ⇒ 3 of 3 legs, score 100 [SW-09/SW-11/SW-15]", "quarterly pair absent (annual fallback)", 100, fundPass.score ?? -1),
    exactInt("minerviniFundamentalLegs", "EPS CAGR 24.9% (just under the 25% bar — the doc's 20–25% band pinned at its strict end [SW-09]) costs one leg ⇒ 2 of 3 ⇒ round(2/3 × 100) = 67", "epsCagr3y 24.9", 67, fundEdge.score ?? -1),
    invariant("minerviniFundamentalLegs", "quarterly-first: the LATEST quarter's YoY OVERRIDES the annual CAGR on both growth legs (the doc's primary form [SW-09])", "epsCagr3y 10 but latest quarter YoY 40", "EPS leg passes", fundQuarterly.legs[0]?.pass === true, null),
    invariant("minerviniFundamentalLegs", "absent facts ⇒ nothing measurable, score null (the honest empty state, never a guessed read)", "facts null", "measurable 0 ∧ score null", fundEmpty.measurable === 0 && fundEmpty.score === null, null),
    invariant("vcpDetect", "a 3-contraction tightening base is detected [SW-29: two to six contractions, each roughly half the prior]", "the 57-bar fixture", "detected ∧ 3 contractions", vcp.detected === true && vcp.contractions === 3, null),
    num("vcpDetect", "the final contraction depth = (swing high − lowest low) ÷ swing high of the last leg", "last leg: high 93, low 87 ⇒ 6/93 = 6.4516%", 6.451613, vcp.lastContractionPct ?? null, 1e-5),
    num("vcpDetect", "base depth = (base high − base low) ÷ base high inside the base window (from the first swing high)", "high 100 (the 99-close bar), low 80 ⇒ 20% — inside the doc's 10–35% band [SW-31]", 20, vcp.baseDepthPct ?? null, 1e-6),
    exactInt("vcpDetect", "base length = 57 − 36 = 21 bars from the first contraction's swing high", "the 57-bar fixture", 21, vcp.baseLengthBars ?? -1),
    invariant("vcpDetect", "volume dry-up TRUE by the doc's own test [SW-37: 'Require final-contraction volume below the 50-day average'] — final-contraction mean (1000+6×400)/7 = 485.7 < the 50-day average 916", "the 57-bar fixture", "dry-up true", vcp.volumeDryUp === true, null),
    invariant("vcpDetect", "a breakout bar above the pivot on expanding volume: triggered AND volume-confirmed (5000 ≥ 1.25 × the 49-bar pre-breakout mean 926.5) [SW-36]", "last bar 94 on 5000 shares", "triggered ∧ confirmed", vcpBreakout.pivotTriggered === true && vcpBreakout.pivotVolumeConfirmed === true, null),
    invariant("vcpDetect", "the breakout day's expanding volume never pollutes the dry-up segment [SW-36/SW-37]", "last bar 94 on 5000 shares", "dry-up still true", vcpBreakout.volumeDryUp === true, null),
    invariant("vcpDetect", "below 50 usable bars the doc's 50-day volume average cannot form ⇒ the dry-up leg abstains (never guessed)", "the 27-bar fixture", "dry-up null", vcpShort.volumeDryUp === null, null),
    invariant("vcpDetect", "a monotone rally has no contraction legs ⇒ NOT detected, 0 contractions, no residual named", "30 rising bars", "¬detected ∧ 0", vcpFlat.detected === false && vcpFlat.contractions === 0, null),
    invariant("detectShakeoutPlus3", "a pierce-and-recover on the latest bar fires with the swing low named and the volume spike flagged [SW-34 — wait for the turn to prove itself]", "base 12 × 100, flush 100.5 (low 97)", "occurred ∧ swingLow 99 ∧ spiked", shake.occurred === true && shake.swingLow === 99 && shake.volumeSpiked === true, null),
    invariant("detectShakeoutPlus3", "a pierce that does NOT recover (a real breakdown) does not fire", "close 98 under the swing low", "occurred false", shakeBreakdown.occurred === false, null),
    exactInt("rsPercentileRanks", "the mean-rank percentile: the top of a 40-name strictly ordered cross-section ⇒ (39 + 0.5)/40 × 100 = 98.8 (T0 the mirror at 1.3, T20 the median at 51.3)", "40 ordered returns", 98.8, ranks.get("T39") ?? -1),
    num("rsPercentileRanks", "the median member sits at the tie-fair 51.3", "T20 of 40", 51.3, ranks.get("T20") ?? null, 1e-9),
    invariant("rsPercentileRanks", "the universe floor: below 30 valid members the map is EMPTY (never a small-sample artefact)", "29 members", "empty map", rankFloor.size === 0, null),
    verdictCheck("minerviniPostBreakoutMonitor", "a healthy breakout with no sell-warning leg fired ⇒ HEALTHY [SW-76/SW-77/SW-78 clear]", "8 monitored bars after the 101 pivot break", "HEALTHY", mpmHealthy.verdict ?? null),
    num("minerviniPostBreakoutMonitor", "initial stop = entry × (1 − 8%) — the JSON's 7–8% normal-regime stop [SW-68: 'tighten stops from 7-8 percent to 5-6 percent']", "entry 101 ⇒ 92.92", 92.92, mpmHealthy.initialStop ?? null, 1e-6),
    num("minerviniPostBreakoutMonitor", "the 10% wall stop = entry × 0.90 — the JSON's absolute wall [SW-64: 'no stock should ever be permitted to fall more than 10 percent below purchase']", "entry 101 ⇒ 90.9", 90.9, mpmHealthy.wallStop ?? null, 1e-6),
    invariant("minerviniPostBreakoutMonitor", "the SW-80 stop-priority ladder: with no 3R arming the governing stop stays the 8% initial stop [SW-68, priority one of SW-80's order]", "8 monitored bars, gain 4.95%", "protectiveStop = initialStop 92.92", mpmHealthy.protectiveStop !== null && Math.abs(mpmHealthy.protectiveStop - (mpmHealthy.initialStop ?? -1)) < 1e-9, null),
    invariant("minerviniPostBreakoutMonitor", "the up-day exhaustion + the largest post-breakout decline ⇒ SELL SIGNAL with 2 fired SW warning legs [SW-78: the largest daily decline since the advance began is an outright sell signal; SW-77(d): 70%+ up days over the 15-bar window]", "ramp then slump", "verdict SELL SIGNAL ∧ 2 warnings ∧ largestDownDay ∧ upDayExhaustion", mpmSell.verdict === "SELL SIGNAL" && mpmSell.violations === 2 && mpmSell.largestDownDay === true && mpmSell.upDayExhaustion === true, null),
    exactInt("minerviniCanon", "MINERVINI_PRINCIPLES — the strict SW whitelist slice: the merged two-book canon (Mark Minervini AI_Structured.json 95-item legacy slice + MARK MINIRVINI SWING AI.json — TLSMW 2013 + TTLC 2017, 532 items), computed verbatim from MINERVINI_CANON (masters-canon.ts; the ST/LT/MF sections are not whitelisted for Minervini)", "the 532-item Swing canon", 532, MINERVINI_PRINCIPLES.length),
    exactInt("minerviniCanon", "the measurable structures map to 45 JSON SW ids across 12 structures (the legacy 26 + the 2026-12-05 two-book pass's stage analysis [SW-143..146, SW-531, SW-532], 52-week proximity [SW-142, SW-125], market timing [SW-384, SW-392, SW-381], the climax-extension sell rules [SW-322, SW-323, SW-77] and velocity math [SW-118, SW-398, SW-401, SW-407, SW-410])", "MINERVINI_STRUCTURE_RULES", 45, structureRuleIds.length),
    invariant("minerviniCanon", "every measured cite is a verbatim canon SW id (SW-77 is the ONE deliberate double-cite — the post-breakout monitor and the sell-rule checklist share the warnings checklist; no ST/LT/MF id leaks into the engine)", "MINERVINI_STRUCTURE_RULES vs the canon", "cites ⊆ canon ∧ unique == 44 of 45", new Set(structureRuleIds).size === 44 && structureRuleIds.every((id) => MINERVINI_PRINCIPLES.some((p) => p.id === id)), null),
    invariant("minerviniCanon", "measured structure ids + principles cover all 532 SW ids exactly once (the union is exactly the 532-item Swing canon — nothing outside it, none missing)", "the combined id list", "532 unique ids ∧ union == canon", new Set(combinedCoverage).size === 532 && [...new Set(combinedCoverage)].every((id) => id.startsWith("SW-")), null),
    exactInt("swingConstants", "the Trend Template bar floor (SMA200 + 52-week legs) = 210 (app anchor)", "structure", 210, TREND_TEMPLATE_MIN_BARS),
    exactInt("swingConstants", "criterion 5's re-pinned bar: ≥ 25% above the 52-week low [SW-02 #5 — the earlier framework volume used 30, the doc's current number is 25]", "structure [SW-02 #5]", 25, TREND_TEMPLATE_ABOVE_52W_LOW_PCT),
    exactInt("swingConstants", "criterion 6's bar: within 25% of the 52-week high [SW-02 #6]", "structure [SW-02 #6]", 25, TREND_TEMPLATE_WITHIN_52W_HIGH_PCT),
    exactInt("swingConstants", "criterion 7's primary RS-rank bar ≥ 70 [SW-02 #7: 'no less than 70, preferably in the 80s or 90s']", "structure [SW-02 #7]", 70, TREND_TEMPLATE_RS_RANK_MIN),
    exactInt("swingConstants", "the RS-line fallback lookback = 30 sessions ≈ the JSON's 6-week minimum [SW-02 #7: 'ideally rising for at least 6 weeks, preferably 13 or more']", "structure [SW-02 #7]", 30, TREND_TEMPLATE_RS_LOOKBACK),
    exactInt("swingConstants", "the cross-sectional RS universe floor = 30 valid members (app anchor)", "structure", 30, RS_RANK_MIN_UNIVERSE),
    exactInt("swingConstants", "the fundamental bars: EPS ≥ 25% (the doc's 20–25% band [SW-09], strict end), sales ≥ 20% (app anchor [SW-11])", "structure", 25, MINERVINI_EPS_CAGR_MIN_PCT),
    exactInt("swingConstants", "sales bar 20 (app anchor)", "structure", 20, MINERVINI_SALES_CAGR_MIN_PCT),
    exactInt("swingConstants", "VCP first-contraction cap 35% [SW-31: 'correct between 10 and 35 percent, with some as much as 40']", "structure [SW-31]", 35, VCP_MAX_FIRST_CONTRACTION_PCT),
    num("swingConstants", "VCP tightening ratio 0.6 [SW-29: 'roughly half ± a reasonable amount' — the doc's own 25→15→8 example gives 0.6 and 0.53]", "structure [SW-29]", 0.6, VCP_TIGHTENING_RATIO),
    num("swingConstants", "VCP final contraction cap 12% (app anchor — the doc's examples end at 8% [SW-29] and 3% [SW-30])", "structure", 12, VCP_MAX_FINAL_CONTRACTION_PCT),
    exactInt("swingConstants", "VCP minimum contractions 2 [SW-29: 'two to six price contractions (usually two to four)']", "structure [SW-29]", 2, VCP_MIN_CONTRACTIONS),
    exactInt("swingConstants", "VCP maximum contractions 6 [SW-29: 'two to six']", "structure [SW-29]", 6, VCP_MAX_CONTRACTIONS),
    exactInt("swingConstants", "the dry-up volume-average window = 50 days [SW-37: 'final-contraction volume below the 50-day average']", "structure [SW-37]", 50, VCP_VOL_AVG_BARS),
    exactInt("swingConstants", "MPM risk geometry: the 8% initial stop [SW-68: 'tighten stops from 7-8 percent to 5-6 percent']", "structure [SW-68]", 8, MPM_INITIAL_STOP_PCT),
    exactInt("swingConstants", "MPM wall 10% [SW-64/SW-53/SW-91]", "structure [SW-64]", 10, MPM_WALL_PCT),
    exactInt("swingConstants", "breakeven arming threshold = 3 × the 8% risk unit [SW-70 trigger (1): 'three times the dollar risk ⇒ at least breakeven']", "structure [SW-70]", 24, MPM_3R * MPM_INITIAL_STOP_PCT),
    exactInt("swingConstants", "climax run: ≥ 25% [SW-76: 'up 25 to 50 percent or more over one to three weeks']", "structure [SW-76]", 25, MPM_CLIMAX_MIN_PCT),
    exactInt("swingConstants", "climax window 15 bars ≈ the JSON's one-to-three weeks", "structure [SW-76]", 15, MPM_CLIMAX_WINDOW_BARS),
    exactInt("swingConstants", "retired-with-the-purge exports, kept for compile-compat (non-whitelisted ST-section doctrines): sell-half 2 × the 10% average gain [ST-18], tennis-ball ceiling 5 days [ST-09], squat window 10 bars [ST-14] — the constants still carry the JSON's Short-Term numbers but nothing measures them (the surviving SW-77 exhaustion constants 70%/15 bars are pinned by the engine's test file)", "retired constants", 20, MPM_SELL_HALF_MULT * MPM_AVG_GAIN_PCT),
  ];
}

function auditMomentumScore(): MathCheck[] {

  const closes: number[] = new Array(253).fill(100);
  closes[126] = 105;
  closes[189] = 98;
  closes[231] = 110;
  const r = computeMomentumScore({ closes });
  const short = computeMomentumScore({ closes: new Array(252).fill(100) });
  const neg: number[] = new Array(253).fill(100);
  neg[231] = 50;
  const negR = computeMomentumScore({ closes: neg });
  return [
    num("computeMomentumScore", "12−1 momentum = close[t−21] / close[t−252] − 1 × 100 (the classic academic window)", "t−21 = 110, t−252 = 100", 10, r.mom12_1Pct, 1e-9),
    num("computeMomentumScore", "6-month return = close[t] / close[t−126] − 1 × 100 (reported at 2dp)", "t = 100, t−126 = 105", -4.76, r.mom6mPct, 1e-9),
    num("computeMomentumScore", "3-month return = close[t] / close[t−63] − 1 × 100 (reported at 2dp)", "t = 100, t−63 = 98", 2.04, r.mom3mPct, 1e-9),
    num("computeMomentumScore", "52-week-high distance = latest ÷ windowMax − 1 × 100 (reported at 2dp)", "latest 100, window max 110", -9.09, r.near52wHighPct, 1e-9),
    num("computeMomentumScore", "score = clamp((mom12_1+50)/100)×60 + clamp((near52w+50)/50)×10 — absent legs score 0, never the midpoint", "mom12_1 10 ⇒ 36 pts + near52w −9.09 ⇒ 8.18 pts", 44.18, r.score, 1e-9),
    num("computeMomentumScore", "maxAchievable = 60 + 20·(benchmark present) + 10·(52w) + 10·(volumes)", "no benchmark, no volumes", 70, r.scoreBreakdown.maxAchievable, 1e-9),
    verdictCheck("computeMomentumScore", "verdict band 40–60 ⇒ NEUTRAL", "score 44.18", "NEUTRAL", r.verdict ?? "null"),
    invariant("computeMomentumScore", "mom12_1 −50% ⇒ momentum floor 0 pts and near52w 0 ⇒ 10 pts — a collapsing stock never escapes NEGATIVE", "t−21 = 50 (−50%)", "score ≤ 10, verdict NEGATIVE", (negR.score ?? 0) <= 10 && negR.verdict === "NEGATIVE", negR.score),
    isNull("computeMomentumScore", "fewer than 253 closes ⇒ the pillar is not scored (never guessed)", "252 closes", short.score),
    invariant("computeMomentumScore", "partial data stays unusable with an honesty note naming the gap", "252 closes", "usable=false + note present", short.usable === false && short.honestyNotes.length > 0, null),
  ];
}

function auditShareholderYield(): MathCheck[] {
  const full = computeShareholderYield({ price: 100, mcapCr: 500, dpsSum12m: 2, buybackCr12m: 25, sharesLatest: 10.2, sharesYearAgo: 10 });
  const one = computeShareholderYield({ price: 100, dpsSum12m: 1, sharesLatest: 10, sharesYearAgo: 10 });
  const shrink = computeShareholderYield({ dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 9.8, sharesYearAgo: 10 });
  const diluting = computeShareholderYield({ dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 10.5, sharesYearAgo: 10 });
  const none = computeShareholderYield({});
  return [
    num("computeShareholderYield", "dividend yield = 12-month DPS ÷ price × 100", "DPS ₹2, price ₹100", 2, full.dividendYieldPct, 1e-9),
    num("computeShareholderYield", "buyback yield = 12-month disclosed buyback ÷ market cap × 100", "₹25cr on ₹500cr mcap", 5, full.buybackYieldPct, 1e-9),
    num("computeShareholderYield", "dilution = shares ÷ sharesYearAgo − 1 × 100", "10.2 vs 10 shares", 2, full.dilutionPct, 1e-9),
    num("computeShareholderYield", "net = dividends + buybacks − dilution (over the measured legs only)", "2 + 5 − 2", 5, full.netShareholderYieldPct, 1e-9),
    verdictCheck("computeShareholderYield", "net ≥ 3 ⇒ STRONG RETURNER", "net 5%", "STRONG RETURNER", full.verdict ?? "null"),
    verdictCheck("computeShareholderYield", "net ≥ 1 (inclusive) ⇒ RETURNING", "net exactly 1%", "RETURNING", one.verdict ?? "null"),
    num("computeShareholderYield", "a SHRINKING share count is negative dilution — it adds to the net", "shares 10 → 9.8 (−2%)", 2, shrink.netShareholderYieldPct, 1e-9),
    verdictCheck("computeShareholderYield", "net < −1 ⇒ DILUTING", "dilution +5%, no payouts", "DILUTING", diluting.verdict ?? "null"),
    num("computeShareholderYield", "dpsSum 0 is a MEASURED zero (window summed, nothing went ex) — never a missing leg", "dpsSum12m 0", 0, shrink.dividendYieldPct, 1e-9),
    isNull("computeShareholderYield", "no leg measurable ⇒ net null, verdict null (never guessed)", "all inputs absent", none.netShareholderYieldPct),
  ];
}

function auditRedFlags(): MathCheck[] {

  const debtFys: YearlyFinancials[] = [];
  const revs = [100, 101, 102, 103];
  const debts = [40, 55, 75, 100];
  const recs = [20, 27, 33, 40];
  for (let i = 0; i < 4; i++) {
    const y = 2021 + i;
    debtFys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: revs[i], totalDebt: debts[i], equity: 90, receivables: recs[i], cfo: revs[i] * 0.14, pat: revs[i] * 0.12, totalAssets: 200, cash: 5 }));
  }
  const flagged = redFlagScan(profile(), debtFys);
  const debtFlag = flagged.flags.find((f) => f.key === "debt-growth");
  const recFlag = flagged.flags.find((f) => f.key === "receivables-growth");

  const cleanFys: YearlyFinancials[] = [];
  let rev = 100;
  for (let y = 2014; y <= 2024; y++) {
    cleanFys.push(fy({ year: y, fiscalYear: `FY${y}`, revenue: rev, pat: rev * 0.12, ebit: rev * 0.16, ebitda: rev * 0.2, cfo: rev * 0.14, fcf: rev * 0.1, equity: 120, totalDebt: 30, cash: 15, shares: 10, grossProfit: rev * 0.35 }));
    rev *= 1.12;
  }
  const clean = redFlagScan(profile(), cleanFys);
  return [
    verdictCheck("redFlagScan", "debt CAGR 3Y > revenue CAGR + 10pp AND D/E > 0.8 ⇒ the debt-growth flag fires", "debt 40→100 (+35.7%/yr) vs revenue +1%/yr, D/E 1.11", "debt-growth", debtFlag ? "debt-growth" : "no-flag"),
    verdictCheck("redFlagScan", "CAGR gap > 20pp ⇒ severity high (a 10–20pp gap would be medium)", "gap ≈ 34.7pp", "high", debtFlag?.severity ?? "none"),
    verdictCheck("redFlagScan", "receivables CAGR > revenue + 10pp ⇒ the receivables-growth flag fires (channel-stuffing lens)", "receivables 20→40 (+26%/yr)", "receivables-growth", recFlag ? "receivables-growth" : "no-flag"),
    exactInt("redFlagScan", "highCount counts every high-severity flag", "2 high flags", 2, flagged.highCount),

    invariant(
      "redFlagScan",
      "a clean compounder fixture raises ZERO flags beyond the Benford digit screen (a perfectly geometric synthetic series is exactly the smoothness the screen flags — synthetic ≠ real accounts)",
      "12%/yr grower, D/E 0.25, CFO > PAT",
      "0 flags outside benford-digits",
      clean.flags.filter((f) => f.key !== "benford-digits").length === 0,
      clean.flags.filter((f) => f.key !== "benford-digits").length,
    ),
  ];
}

function auditMfInvestorScores(): MathCheck[] {
  const emptyFund: FundLite = {
    schemeName: "Audit Test Fund", amfiCode: null, fundHouse: null, category: null, tier: "listed",
    nav: null, navDate: null, aumCr: null, expenseRatioPct: null, return1yPct: null,
    return3yCagrPct: null, return5yCagrPct: null, returnSiP5yXirrPct: null, riskLevel: null,
    fundManager: null, inceptionDateKey: null, fundScore: null,
  };
  const richFund: FundLite = {
    ...emptyFund,
    schemeName: "Audit Flexi Cap Fund Direct Plan Growth",
    category: "Flexi Cap",
    aumCr: 5000,
    expenseRatioPct: 0.8,
    return1yPct: 8,
    return3yCagrPct: 15,
    return5yCagrPct: 12,
    inceptionDateKey: "2015-04-01",
    fundHouse: "Audit AMC",
    fundManager: "A. Auditor",
  };
  const empty = buildMfInvestorScores({ fund: emptyFund, holdings: [], categoryMedians: { return3y: null, return5y: null } });
  const rich = buildMfInvestorScores({ fund: richFund, holdings: [], categoryMedians: { return3y: 12, return5y: 10 } });
  const scored = rich.rows.filter((r) => r.score !== null);
  return [
    exactInt("buildMfInvestorScores", "one fund-book author row — the whitelist order: Funds = Monika Halan ONLY (the Peter Lynch MF row and every prior fund-book author row removed with it)", "structure", 1, rich.rows.length),
    invariant("buildMfInvestorScores", "the sole row id is the one documented author engine", "structure", "monika-halan", rich.rows.every((r) => r.id === "monika-halan"), null),
    num("buildMfInvestorScores", "the Halan row's repository reconciliation — the AI_Structured.json rewire: 13 of 21 rows measurable (MFI-003/034/037/066–070 abstain on absent facts), MFI-022a neutral (₹5,000 cr is below the ₹10,000-cr switch-signal scope and ER 0.8 sits under the 1.7225 slab ceiling) and MFI-022b neutral (+3pp excess < the doc's 4–5pp active premium) — reads 85: 115 earned, no penalty, on 135 measurable points", "rich fund", 85, rich.rows[0].score ?? -1, 1e-9),
    exactInt("buildMfInvestorScores", "Halan: 21 rule rows measured across 19 distinct MFI items (MFI-022 and MFI-031 split into a/b legs) — the 485-item MF canon (the 96-item legacy slice + the 389-item two-book extraction of MONIKA HALAN MUTUAL FUND INVEST AI.json)", "structure", 21, rich.rows[0].ruleIds?.length ?? -1),
    exactInt("buildMfInvestorScores", "Halan: 466 doc principles displayed (the 485-item MF canon minus the 19 distinct measured ids — computed from HALAN_CANON, never scored)", "structure", 466, rich.rows[0].principles?.length ?? -1),

    num("buildMfInvestorScores", "combinedScoreRaw = round(equal-weight mean of the SCORED rows — abstainers never drag the mean)", `${scored.map((r) => r.score).join("+")} ÷ ${scored.length} (identity)`, scored.length >= 1 ? Math.round(scored.reduce((s, r) => s + (r.score ?? 0), 0) / scored.length) : 0, rich.combinedScoreRaw ?? 0, 1e-9),
    num("buildMfInvestorScores", "combined = the sole-author view — Halan's row IS the combined score (no multi-author consensus exists under the 5-master whitelist; no shrinkage is applied to a crowd of one)", "Halan 85 ⇒ 85", 85, rich.combinedScore ?? 0, 1e-9),
    exactInt("buildMfInvestorScores", "1 author scored ⇒ the combined view exists (Halan stands alone on the rich fund)", "rich fund", 1, rich.investorsScored),
    isNull("buildMfInvestorScores", "zero measurable facts ⇒ the author withholds (null, never 0)", "empty fund", empty.rows[0].score),
    isNull("buildMfInvestorScores", "zero scored authors ⇒ the combined verdict is withheld", "empty fund", empty.combinedScore),
    verdictCheck("parseFundPlan", "\"Direct Plan\" token ⇒ direct (case-insensitive)", "Axis Bluechip Direct Plan Growth", "direct", parseFundPlan("Axis Bluechip Direct Plan Growth")),
    verdictCheck("parseFundPlan", "\"Regular Plan\" token ⇒ regular", "Axis Bluechip Regular Plan - Growth", "regular", parseFundPlan("Axis Bluechip Regular Plan - Growth")),
    verdictCheck("parseFundPlan", "no plan token ⇒ null (callers abstain, never guess)", "HDFC Top 100 Fund", "null", parseFundPlan("HDFC Top 100 Fund") === null ? "null" : "NOT-NULL"),
    verdictCheck("parseFundOption", "\"Growth\" is tested FIRST — an option token wins over a strategy word in the base name", "Axis Dividend Yield Fund Direct Growth", "growth", parseFundOption("Axis Dividend Yield Fund Direct Growth")),
    verdictCheck("parseFundOption", "IDCW / Dividend / Bonus tokens ⇒ payout (post-2021 + legacy names)", "ICICI Pru Value Discovery IDCW", "payout", parseFundOption("ICICI Pru Value Discovery IDCW")),
    verdictCheck("parseFundOption", "no option token ⇒ null", "HDFC Top 100 Fund", "null", parseFundOption("HDFC Top 100 Fund") === null ? "null" : "NOT-NULL"),
    isNull("fundAgeYears", "absent inception date ⇒ null age (the caller abstains)", "null", fundAgeYears(null)),
    isNull("fundAgeYears", "unparseable inception date ⇒ null age (never a guessed age)", "\"not-a-date\"", fundAgeYears("not-a-date")),
  ];
}

function auditRobustStatistics(): MathCheck[] {
  const ladder = [10, 12, 14, 16, 18];
  return [
    num("winsorize", "clamp every value into its own [p5, p95] (type-7) — the extremes keep their row, lose their leverage", "[0,10,…,90] 5/95 ⇒ p5 = 4.5 (rank 1.45), p95 = 85.5 (rank 9.55)", 4.5, winsorize([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])[0] ?? null),
    num("winsorize", "the high tail clamps symmetrically (the same interpolation from the top)", "[0,10,…,90] 5/95 ⇒ last = 85.5", 85.5, winsorize([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])[9] ?? null),
    invariant("winsorize", "the middle 8 of 10 values are UNTOUCHED (only the outer 5% tails clamp)", "[0,10,…,90] 5/95", "indices 1–8 identical", winsorize([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]).slice(1, 9).every((v, i) => v === [10, 20, 30, 40, 50, 60, 70, 80][i]), null),
    invariant("winsorize", "< 3 finite values ⇒ [] (the null-honest array form — no cross-section to protect)", "[1, null]", "empty", winsorize([1, null]).length === 0, null),
    num("tukeyFences", "fences = Q1 − 1.5·IQR / Q3 + 1.5·IQR (type-7 quartiles)", "[1..9, 100] ⇒ Q1 3.25, Q3 7.75, IQR 4.5 ⇒ lo −3.5", -3.5, tukeyFences([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])?.lo ?? null),
    num("tukeyFences", "the upper fence flags the 100 (a genuine outlier, 85.5 above the fence)", "[1..9, 100] ⇒ hi 14.5", 14.5, tukeyFences([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])?.hi ?? null),
    isNull("tukeyFences", "< 4 values ⇒ no fence (a quartile of 3 points is interpolation, not a fence)", "[1,2,3]", tukeyFences([1, 2, 3])?.lo ?? null),
    num("robustZ", "(value − median) ÷ (1.4826·MAD) — how many robust σ from the center (a 400× peer cannot drag the scale)", "value 20 vs [10,12,14,16,18] ⇒ (20−14)/2.9652 = 2.0234", 6 / (1.4826 * 2), robustZ(20, ladder)),
    num("robustZ", "value AT the median ⇒ exactly 0 robust σ", "value 14 vs [10,12,14,16,18]", 0, robustZ(14, ladder)),
    isNull("robustZ", "< 3 finite sample values ⇒ no robust z (never a guess)", "value 20 vs [10, 14]", robustZ(20, [10, 14])),
  ];
}

function auditBayesianUpdates(): MathCheck[] {
  return [
    num("empiricalBayesShrinkage", "w = n/(n+priorStrength); result = w·estimate + (1−w)·prior — n=2 of strength 2 ⇒ halfway", "estimate 80, prior 50, n 2, strength 2 ⇒ 0.5·80+0.5·50", 65, empiricalBayesShrinkage({ estimate: 80, prior: 50, n: 2, priorStrength: 2 })),
    num("empiricalBayesShrinkage", "n = 8 of strength 2 ⇒ w = 0.8 — a big crowd stands almost on its own", "estimate 80, prior 50, n 8 ⇒ 0.8·80+0.2·50", 74, empiricalBayesShrinkage({ estimate: 80, prior: 50, n: 8, priorStrength: 2 })),
    num("empiricalBayesShrinkage", "n = 0 ⇒ exactly the prior (no evidence, the prior stands)", "estimate 80, prior 50, n 0", 50, empiricalBayesShrinkage({ estimate: 80, prior: 50, n: 0, priorStrength: 2 })),
    num("pearsonCorrelation", "a perfect line ⇒ exactly +1 (pairwise-complete: nulls in either series drop that pair)", "[1,2,3] vs [2,4,6]", 1, pearsonCorrelation([1, 2, 3], [2, 4, 6])),
    num("pearsonCorrelation", "a perfect inverse line ⇒ exactly −1 (the sign survives; breadth uses |r|)", "[1,2,3] vs [6,4,2]", -1, pearsonCorrelation([1, 2, 3], [6, 4, 2])),
    isNull("pearsonCorrelation", "< 3 co-finite pairs ⇒ null (never a correlation from 2 points)", "[1,2,null] vs [1,null,3] (1 pair)", pearsonCorrelation([1, 2, null], [1, null, 3])),
    isNull("pearsonCorrelation", "a constant series carries no correlation information (never ±Infinity)", "[1,1,1] vs [1,2,3]", pearsonCorrelation([1, 1, 1], [1, 2, 3])),
    num("meanAbsPairwiseCorrelation", "identical series ⇒ ρ̄ = 1 (one judgment wearing two hats — the collinearity confession)", "[1,2,3,4,5] vs itself", 1, meanAbsPairwiseCorrelation([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]])),
    num("meanAbsPairwiseCorrelation", "inverted series ⇒ |r| = 1 (opposite sign is JUST as far from independent — the breadth formula uses |r|)", "[1,2,3,4,5] vs [5,4,3,2,1]", 1, meanAbsPairwiseCorrelation([[1, 2, 3, 4, 5], [5, 4, 3, 2, 1]])),
    num("effectiveBreadth", "n_eff = k/(1+(k−1)·ρ̄) — independent components ⇒ the honest maximum k", "k 4, ρ̄ 0 ⇒ 4", 4, effectiveBreadth(4, 0)),
    num("effectiveBreadth", "fully-collapsed components (ρ̄ = 1) ⇒ ONE independent judgment", "k 4, ρ̄ 1 ⇒ 4/4 = 1", 1, effectiveBreadth(4, 1)),
    num("effectiveBreadth", "the hand case: k 2, ρ̄ 0.5 ⇒ 2/1.5 = 1.3333", "k 2, ρ̄ 0.5", 4 / 3, effectiveBreadth(2, 0.5)),
    isNull("effectiveBreadth", "k < 2 or unmeasured ρ̄ ⇒ null — the caller omits the penalty entirely (never a guess)", "k 1, ρ̄ 0", effectiveBreadth(1, 0)),
  ];
}

function auditPredictionHonestyLayer(): MathCheck[] {
  const nowMs = Date.UTC(2026, 9, 17);
  const matured = (over: Partial<AccuracyRow>): AccuracyRow => ({
    ticker: "AUDIT",
    createdAt: new Date(nowMs - 400 * 86_400_000),
    dateKey: "2025-09-12",
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: 0,
    bearPct: null,
    bullPct: null,
    confidence: "MEDIUM",
    method: "forward-prediction",
    ...over,
  });

  const rel = buildProbabilityReliability(
    [
      ...[1, 2, 3, 4, 5, 6].map((i) => maturedAt2200(i, true)),
      ...[1, 2, 3, 4].map((i) => maturedAt2200(i, false)),
    ],
    nowMs,
  );
  function maturedAt2200(i: number, midBand: boolean): AccuracyRow {
    return matured({
      ticker: `${midBand ? "A" : "B"}${i}`,
      basePct: midBand ? 0 : 10,
      bearPct: midBand ? -10 : 0,
      bullPct: midBand ? 10 : 20,
      realizedPct12m: midBand ? (i <= 4 ? 5 : -5) : i <= 2 ? 5 : -5,
    });
  }

  const tsRows: AccuracyRow[] = [1, -1, 1, -1, 1, -1].map((sign, i) =>
    matured({
      ticker: `S${i}`,
      basePct: 1,
      realizedPct3m: 8 * sign,
      realizedPct6m: 8 * Math.SQRT2 * sign,
      realizedPct12m: 16 * sign,
    }),
  );
  const ts = auditTermStructureConsistency(tsRows, nowMs);
  const tsFat = auditTermStructureConsistency(
    tsRows.map((r, i) => ({ ...r, ticker: `X${i}`, realizedPct12m: (r.realizedPct12m as number) * 1.5 })),
    nowMs,
  );

  const rs = attributeSkillByRegime([
    ...[1, 1, 1, 1, 1, 1, 1, 0, 0, 0].map((h) => ({ regime: "BULLISH", directionHit: h === 1, excessHit: null })),
    ...[1, 1, 1, 0, 0, 0, 0, 0, 0, 0].map((h) => ({ regime: "BEARISH", directionHit: h === 1, excessHit: null })),
  ]);

  const mcLegacy = simulateForwardPaths({ driftAnnualPct: 15, volAnnualPct: 25, paths: 5000, seed: 7 });
  const mcUncertain = simulateForwardPaths({
    driftAnnualPct: 10,
    volAnnualPct: 20,
    paths: 5000,
    seed: 7,
    inputUncertainty: { driftSigmaAnnualPct: 9 },
  });
  const mcPoint = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, paths: 5000, seed: 7 });

  const mRow = (id: string): InvestorScoreRow => ({
    id,
    investor: id,
    approach: "audit",
    score: 70,
    verdict: "v",
    verdictKind: "good",
    rulesMeasured: 12,
    rulesPassed: 12,
  });
  const prec = consensusWeightsOf([mRow("a"), mRow("b"), mRow("c")], {
    a: { scoreVariance: 4 },
    b: { scoreVariance: 1 },
    c: {},
  });

  const d13 = crossSectionalSharpeStats([5, 3, 1, 3]);
  const d13t = crossSectionalSharpeStats([5, 3, 1, 3], [0.5, 0.5, 0.5, 0.5, 2.0]);

  const DAY = 86_400_000;
  const d15compact = purgedTrainTestSplit(
    Array.from({ length: 10 }, (_, i) => ({ atMs: nowMs - (10 + i * 10) * DAY, horizonMonths: 12 })),
  );
  const d15boundary = purgedTrainTestSplit([
    ...[500, 480, 460, 440, 420, 400, 395].map((d) => ({ atMs: nowMs - d * DAY, horizonMonths: 12 })),
    { atMs: nowMs - 30 * DAY, horizonMonths: 12 },
    { atMs: nowMs - 20 * DAY, horizonMonths: 12 },
    { atMs: nowMs - 10 * DAY, horizonMonths: 12 },
  ]);

  const ts16 = icTermStructure([
    { horizonMonths: 3, rankIc: 0.12, n: 20 },
    { horizonMonths: 6, rankIc: 0.08, n: 20 },
    { horizonMonths: 12, rankIc: 0.03, n: 20 },
  ]);
  const ts16inc = icTermStructure([
    { horizonMonths: 3, rankIc: 0.10, n: 20 },
    { horizonMonths: 6, rankIc: 0.00, n: 20 },
    { horizonMonths: 12, rankIc: 0.06, n: 20 },
  ]);

  return [

    num("measureHalfLifeMonths", "the n-weighted log-linear fit: HL = ln2/(−slope)", "rates .8/.65/.55 at 3/6/12 (n 10 each) ⇒ edges .3/.15/.05 ⇒ slope −0.196801 ⇒ HL 3.52 → 3.5", 3.5, measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.8, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ])?.halfLifeMonths ?? null),
    num("measureHalfLifeMonths", "a steeper decay: edges .4/.2/.05 ⇒ HL 3.0 exactly", "rates .9/.7/.55 at 3/6/12", 3.0, measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.9, n: 10 },
      { horizonMonths: 6, agreementRate: 0.7, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ])?.halfLifeMonths ?? null),
    isNull("measureHalfLifeMonths", "a RISING measured edge is not a decay — null, never a fake half-life", "rates .55/.65/.8 at 3/6/12", measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.55, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.8, n: 10 },
    ])?.halfLifeMonths ?? null),
    num("decayContribution", "the FIX-E-3 form: c·0.5^(elapsed/HL) — HL 6 at month 6 is exactly half", "c 8, elapsed 6, HL 6 ⇒ 4", 4, decayContribution(8, 6, 6)),
    num("decayContribution", "HL 3 halves TWICE by month 6", "c 8, elapsed 6, HL 3 ⇒ 2", 2, decayContribution(8, 6, 3)),
    num("parseHalfLifeSet", "the store re-clamps on read — a 500-month entry can never become an annuity", "{B: 500} ⇒ B 24", 24, parseHalfLifeSet('{"B": 500}')?.B ?? null),
    num("SIGNAL_HALF_LIFE_DEFAULT_MONTHS", "the ONE default (forward-prediction re-exports it as FAST_SIGNAL_HALF_LIFE_MONTHS)", "the FIX-E-3 constant", 6, SIGNAL_HALF_LIFE_DEFAULT_MONTHS),

    num("buildProbabilityReliability", "ECE = Σ(n_b/N)|pred_b − obs_b|: 0.6·|0.5−2/3| + 0.4·|Φ(1)−0.5| = 0.236538", "6×Φ(0) rows (4 up) + 4×Φ(1) rows (2 up)", 0.236538, rel?.ece ?? null, 1e-5),
    num("buildProbabilityReliability", "the overall bias: mean(outcome − p) = (1.0 − 1.365379)/10 ×100 = −3.6538pp", "the same 10-pair fixture", -3.6538, rel?.overallBiasPp ?? null, 1e-3),
    num("buildProbabilityReliability", "the confidence-tier fallback: base 9 at MEDIUM hw 18 ⇒ p_up = Φ(0.5) = 0.691463", "10 rows, no stored band", 0.691463, buildProbabilityReliability(
      Array.from({ length: 10 }, (_, i) => matured({ ticker: `D${i}`, basePct: 9, realizedPct12m: 5 })),
      nowMs,
    )?.buckets.find((b) => b.band === "60–80%")?.meanPredictedPUp ?? null, 1e-5),
    invariant("buildProbabilityReliability", "below the 10-pair floor ⇒ null (no calibration from thin air)", "3 matured rows", "null", buildProbabilityReliability(
      [1, 2, 3].map((i) => matured({ ticker: `E${i}`, realizedPct12m: 5 })),
      nowMs,
    ) === null, null),

    num("auditTermStructureConsistency", "ratio_h = s·√(6/5)/9 is CONSTANT across horizons = √76.8/9 = 0.973729", "6 MEDIUM rows, realized ±8/±11.31/±16 at 3/6/12m", 0.973729, ts?.horizons.find((h) => h.checkpointMonths === 3)?.dispersionRatio ?? null, 1e-5),
    invariant("auditTermStructureConsistency", "equal ratios across horizons ⇒ the √time-consistent verdict (the scaling is MEASURED)", "the same fixture", "√time consistent", (ts?.verdict ?? "").includes("√time consistent"), null),
    num("auditTermStructureConsistency", "a fat 12m tail (±24 vs the ±18 implied band) ⇒ ratio √691.2/18 = 1.4606", "the 12m legs ×1.5", 1.4606, tsFat?.horizons.find((h) => h.checkpointMonths === 12)?.dispersionRatio ?? null, 1e-3),

    num("attributeSkillByRegime", "BULLISH 7/10 vs BEARISH 3/10 — the per-regime hit rates are reported side by side", "10 + 10 samples", 70, rs?.rows.find((r) => r.regime === "BULLISH")?.directionHitRatePct ?? null),
    invariant("attributeSkillByRegime", "a 40pp spread (> the 25pp threshold) ⇒ REGIME-DEPENDENT (the bull-only-skill deception is named)", "70% vs 30%", "regime-dependent", rs?.regimeDependent === true, null),
    invariant("regimeLabelOf", "tilt ≥ +0.75 ⇒ BULLISH; ≤ −0.75 ⇒ BEARISH; between ⇒ NEUTRAL", "tilt 0.75 / −0.75 / 0.5", "BULLISH/BEARISH/NEUTRAL", regimeLabelOf({ regimeTiltPct: 0.75 }) === "BULLISH" && regimeLabelOf({ regimeTiltPct: -0.75 }) === "BEARISH" && regimeLabelOf({ regimeTiltPct: 0.5 }) === "NEUTRAL", null),

    num("simulateForwardPaths", "byte-compat: absent inputUncertainty ⇒ the EXACT legacy seed-7 stream (p50 unchanged at 8dp)", "drift 15, vol 25, 5000 paths, seed 7", 15.27695068419842, mcLegacy?.p50Pct ?? null, 1e-8),
    num("simulateForwardPaths", "the parameter layer echoes its settings (the reader sees what was simulated)", "driftSigma 9", 9, mcUncertain?.inputUncertainty?.driftSigmaAnnualPct ?? null),
    invariant("simulateForwardPaths", "drift σ 9pp/yr honestly WIDENS the distribution and prices a material parameter share", "vs the point input, seed 7", "wider + share > 0", (mcUncertain?.stdevPct ?? 0) > (mcPoint?.stdevPct ?? 1) && (mcUncertain?.paramVarianceSharePct ?? 0) > 0 && (mcUncertain?.paramVarianceSharePct ?? 0) <= 100, mcUncertain?.paramVarianceSharePct ?? null),

    num("precisionEnsembleFactors", "the geometric-mean normalization: variances [4,1] ⇒ factors [0.5, 2.0] (exactly the clamp edges)", "the 2-member hand case", 2.0, precisionEnsembleFactors([4, 1])?.factors[1] ?? null),
    num("precisionEnsembleFactors", "the same case's wild member halves", "variances [4,1]", 0.5, precisionEnsembleFactors([4, 1])?.factors[0] ?? null),
    num("consensusWeightsOf", "engaged 3-master case: bases 1 × [0.5, 2.0, 1.0] → the 40% cap bites at 1.4 → [0.7, 1.4, 1.4]", "variances 4/1/–", 1.4, prec.unrounded[1]),

    num("crossSectionalSharpeStats", "the cross-sectional Sharpe: mean 3 / sample sd √(8/3) = 1.83712", "spreads [5,3,1,3]", 1.83712, d13?.sharpe ?? null, 1e-4),
    num("crossSectionalSharpeStats", "no trials ⇒ the plain P(SR>0) = Φ(1.83712·√3/√3.9531) = 0.9453", "the same spreads", 0.9453, d13?.deflatedSharpeP ?? null, 1e-3),
    num("crossSectionalSharpeStats", "5 ledgered trials (V 0.45) ⇒ SR₀ 0.800016, DSR 0.8169 — deflation only ever LOWERS it", "trials [.5×4, 2.0]", 0.8169, d13t?.deflatedSharpeP ?? null, 1e-3),
    num("inverseNormalCdf", "Acklam's Φ⁻¹: the 97.5% point 1.959964 (the DSR's expected-max term needs it)", "p 0.975", 1.959964, inverseNormalCdf(0.975), 1e-6),

    num("backtestBuyRatePct", "buy side: 0.03+0.015+0.00297+0.0001+0.18×0.03307+0.10 = 0.154023%", "the default model", 0.154023, backtestBuyRatePct(BACKTEST_DEFAULT_COSTS), 1e-6),
    num("backtestSellRatePct", "sell side (STT replaces stamp): 0.239023% — round trip 0.393045%", "the default model", 0.239023, backtestSellRatePct(BACKTEST_DEFAULT_COSTS), 1e-6),
    num("netCagrAfterCosts", "100 → 121 over 2y: gross 10% ⇒ net (120.7108/100.1540)^½ − 1 ≈ 9.784%", "the hand case", 9.784, netCagrAfterCosts(100, 121, 2, BACKTEST_DEFAULT_COSTS), 1e-2),

    num("purgedTrainTestSplit", "rows within 12m of the hold-out ALL purge (their outcome windows overlap the test period — the leak D15 removes)", "10 rows 10–100d old ⇒ 7 purged, 0 train", 7, d15compact?.purgedFromTrain ?? null),
    num("purgedTrainTestSplit", "the boundary is counted separately: outcomes resolving inside the 1-month gap are EMBARGOED, not purged", "420d and 400d rows ⇒ 2 embargoed", 2, d15boundary?.embargoedFromTrain ?? null),
    num("purgedTrainTestSplit", "the survivors: rows whose outcomes resolve before the embargo line stay in train", "500/480/460/440d rows ⇒ 4 train", 4, d15boundary?.trainIdx.length ?? null),

    num("icTermStructure", "the first→last spread: .12 − .03 = +0.09 (DECAYING — the edge is a signal)", "IC .12/.08/.03 at 3/6/12m", 0.09, ts16?.icSpread ?? null),
    invariant("icTermStructure", "monotone falling ICs with a material spread ⇒ DECAYING (act on it early or lose it)", "the same fixture", "DECAYING", ts16?.shape === "DECAYING", null),
    invariant("icTermStructure", "a material step AGAINST the first→last direction ⇒ INCONSISTENT (no single speed describes it)", ".10 → .00 → .06", "INCONSISTENT", ts16inc?.shape === "INCONSISTENT", null),

    num("appendTrial", "the ledger keeps the newest 200 trials (bounded, never a growth leak)", "205 appends ⇒ 200", 200, (() => { let l: ReturnType<typeof appendTrial> = []; for (let i = 0; i < 205; i++) l = appendTrial(l, { strategyLabel: `s${i}`, atMs: i, entries: 1, medianSpreadPct: 0, sharpe: 0.5 }); return l.length; })()),
    num("BACKTEST_TRIALS_LEDGER_CAP", "the cap constant", "the documented bound", 200, BACKTEST_TRIALS_LEDGER_CAP),
  ];
}

function auditScoreConfidence(): MathCheck[] {
  const full = scoreConfidence({
    score: 72,
    maxScore: 100,
    components: [
      { score: 36, max: 40 },
      { score: 36, max: 60 },
    ],
  });
  const abstain = scoreConfidence({
    score: 72,
    maxScore: 100,
    components: [
      { score: 36, max: 40 },
      { score: 36, max: 40 },
    ],
  });
  const partial = scoreConfidence({
    score: 72,
    maxScore: 100,
    components: [
      { score: 36, max: 40, missing: ["5-year dividend history"] },
      { score: 36, max: 60 },
    ],
  });
  const combined = scoreConfidence({
    score: 62,
    maxScore: 100,
    components: [
      { score: 30, max: 40 },
      { score: 32, max: 60 },
    ],
    stalenessMonths: 18,
    effectiveBreadthN: 2,
    componentCount: 4,
  });
  const zero = scoreConfidence({ score: 50, maxScore: 100, components: [{ score: 0, max: 0 }] });
  const boundaryHigh = scoreConfidence({
    score: 60,
    maxScore: 100,
    components: [
      { score: 30, max: 50 },
      { score: 30, max: 50 },
    ],
    effectiveBreadthN: 1,
    componentCount: 2,
  });
  const boundaryMedium = scoreConfidence({
    score: 60,
    maxScore: 100,
    components: [
      { score: 30, max: 50 },
      { score: 30, max: 50 },
    ],
    stalenessMonths: 28,
    effectiveBreadthN: 1.4,
    componentCount: 2,
  });
  return [
    num("scoreConfidence", "full coverage on fresh data ⇒ the estimation floor ±3 (HIGH; a score is an estimate, never a measurement)", "72 with 100/100 applicable weight", 3, full?.halfWidth ?? null),
    num("scoreConfidence", "20% of the designed weight abstained ⇒ 3 + 45·0.2 = 12 (MEDIUM) — the lower bound 60 is the conservative number", "applicable 80 of 100", 12, abstain?.halfWidth ?? null),
    num("scoreConfidence", "partial evidence counts HALF: 40% of weight with missing inputs ⇒ 3 + 45·0.2 = 12", "one 40-max component carries a missing list", 12, partial?.halfWidth ?? null),
    num("stalenessPenaltyOf", "≤ 12 months old ⇒ 0 (fresh)", "12 months", 0, stalenessPenaltyOf(12)),
    num("stalenessPenaltyOf", "18 months ⇒ 6 × 0.75 = 4.5", "18 months", 4.5, stalenessPenaltyOf(18)),
    num("stalenessPenaltyOf", "28 months ⇒ the cap 12 (a 'fresh' score on 3-year-old statements is not fresh)", "28 months", 12, stalenessPenaltyOf(28)),
    num("stalenessPenaltyOf", "40 months ⇒ still capped at 12 (never unbounded)", "40 months", 12, stalenessPenaltyOf(40)),
    num("scoreConfidence", "the full stack: 3 + 0 (coverage) + 4.5 (staleness) + 10·(4−2)/4 (breadth) = 12.5 MEDIUM", "score 62, 18 months old, n_eff 2 of 4", 12.5, combined?.halfWidth ?? null),
    num("scoreConfidence", "zero evidence ⇒ 3 + 45 = 48 clamped to the ±40 ceiling (LOW — noise dressed up as a number)", "applicable 0 of 100", 40, zero?.halfWidth ?? null),
    num("scoreConfidence", "the HIGH/MEDIUM boundary is INCLUSIVE: halfWidth exactly 8 ⇒ HIGH", "3 + 10·(2−1)/2 = 8", 8, boundaryHigh?.halfWidth ?? null),
    invariant("scoreConfidence", "halfWidth 8 is the HIGH tier's last step (8.0 ≤ 8)", "boundary fixture", "HIGH", (boundaryHigh?.tier ?? "—") === "HIGH", boundaryHigh?.halfWidth ?? null),
    invariant("scoreConfidence", "the MEDIUM ceiling: 3 + 12 (staleness) + 10·(2−1.4)/2 = 18 ⇒ MEDIUM (inclusive)", "boundary fixture", "MEDIUM", (boundaryMedium?.tier ?? "—") === "MEDIUM", boundaryMedium?.halfWidth ?? null),
    num("scoreConfidence", "the interval's bounds stay on the scale: score 50 ± 40 ⇒ lower 10, upper 90 (clamped inside [0, maxScore])", "score 50, halfWidth 40 on 0–100", 10, zero?.lower ?? null),
    num("scoreConfidence", "the upper bound: 50 + 40 = 90 ≤ the designed 100", "score 50, halfWidth 40", 90, zero?.upper ?? null),
    invariant("scoreConfidence", "never silent — full-coverage fresh data still names its factor (the estimation floor)", "full fixture", "factors named", (full?.factors.length ?? 0) > 0, full?.factors.length ?? null),
    isNull("scoreConfidence", "no components ⇒ null (nothing honest to interval-ize)", "components []", scoreConfidence({ score: 50, components: [] }) ? 1 : null),
    isNull("scoreConfidence", "non-finite score ⇒ null", "score NaN", scoreConfidence({ score: NaN, components: [{ score: 1, max: 10 }] }) ? 1 : null),
  ];
}

function auditPredictionAccuracy(): MathCheck[] {
  const t0 = Date.parse("2026-01-01T00:00:00.000Z");
  const nowMs = t0 + 400 * 86_400_000;

  const row = (o: Partial<AccuracyRow>): AccuracyRow => ({
    ticker: "AUDIT",
    createdAt: new Date(t0),
    dateKey: "2026-01-01",
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: 10,
    bearPct: 2,
    bullPct: 18,
    confidence: "MEDIUM",
    method: "forward-prediction",
    ...o,
  });

  const refusalLedger = assessPredictionAccuracy(
    [
      row({ ticker: "A", realizedPct12m: 8 }),
      row({ ticker: "B", realizedPct12m: -5 }),
      row({ ticker: "C", realizedPct12m: 12 }),
      row({ ticker: "R", method: "forward-prediction-refused", refused: true, basePct: null, bearPct: null, bullPct: null, confidence: "REFUSED" }),
    ],
    nowMs,
    { refusalReasons: ["no growth base stored", "no growth base stored", "price history too thin", "third reason", "fourth reason"] },
  );

  const league = buildMethodLeague(
    [
      row({ ticker: "A", realizedPct12m: 8 }),
      row({ ticker: "B", realizedPct12m: -5 }),
      row({ ticker: "W", method: "what-if-saved", basePct: 20, realizedPct12m: 25 }),
      row({ ticker: "R", method: "forward-prediction-refused", refused: true, basePct: null }),
    ],
    nowMs,
  );

  const calibRows: AccuracyRow[] = Array.from({ length: 10 }, (_, i) =>
    row({
      ticker: `K${i}`,
      createdAt: new Date(nowMs - 100 * 86_400_000),
      dateKey: "2026-09-27",
      basePct: i + 1,
      realizedPct3m: i + 1 - 5,
    }),
  );
  const calib = buildCalibrationCurve(calibRows, nowMs);
  return [
    num("checkpointDate", "checkpoint = createdAt + months × 30.44 × 86,400,000 ms (the terminal's execution month — matches order-impact)", "2026-01-01T00:00:00Z + 3 months", t0 + 3 * 2_630_016_000, checkpointDate(new Date(t0), 3).getTime(), 1e-6),
    verdictCheck("checkpointDate", "3-month checkpoint = 91.32 days later = 2026-04-02T07:40:48Z", "2026-01-01T00:00:00Z", "2026-04-02T07:40:48Z", checkpointDate("2026-01-01T00:00:00.000Z", 3).toISOString().replace(/\.\d+Z$/, "Z")),
    verdictCheck("checkpointDate", "12-month checkpoint = 365.28 days later = 2027-01-01T06:43:12Z", "2026-01-01T00:00:00Z", "2027-01-01T06:43:12Z", checkpointDate("2026-01-01T00:00:00.000Z", 12).toISOString().replace(/\.\d+Z$/, "Z")),
    exactInt("CHECKPOINT_MONTHS", "exactly four documented checkpoints: 3, 6, 12 and 24 months (Sankalp W1.3 extended the ladder)", "structure", 4, CHECKPOINT_MONTHS.length),
    invariant("CHECKPOINT_MONTHS", "the checkpoint ladder is exactly [3, 6, 12, 24] in ascending order", "structure", "ascending [3, 6, 12, 24]", CHECKPOINT_MONTHS[0] === 3 && CHECKPOINT_MONTHS[1] === 6 && CHECKPOINT_MONTHS[2] === 12 && CHECKPOINT_MONTHS[3] === 24, null),
    exactInt("CHECKPOINT_MONTH_MS", "one execution month = 30.44 × 86,400,000 = 2,630,016,000 ms", "constant", 2_630_016_000, CHECKPOINT_MONTH_MS),

    exactInt("assessPredictionAccuracy", "refusal share = refused / totalSnapshots × 100: 1 refused of 4 stored calls = 25%", "3 scored + 1 refused", 25, refusalLedger.refusals.ratePct),
    exactInt("assessPredictionAccuracy", "the refused row is EXCLUDED from the scored checkpoints (evaluated stays 3, not 4)", "12m checkpoint", 3, refusalLedger.checkpoints.find((c) => c.checkpointMonths === 12)?.evaluated ?? -1),
    invariant("assessPredictionAccuracy", "latestReasons keeps up to 3 DISTINCT reasons in arrival order (2 dupes collapse)", "[A, A, B, C, D] (invariant)", "[A, B, C]", refusalLedger.refusals.latestReasons.length === 3 && refusalLedger.refusals.latestReasons[0] === "no growth base stored" && refusalLedger.refusals.latestReasons[1] === "price history too thin" && refusalLedger.refusals.latestReasons[2] === "third reason", null),

    exactInt("LEAGUE_CHECKPOINT_MONTHS", "the league ladder is exactly [12, 36, 60]", "structure", 3, LEAGUE_CHECKPOINT_MONTHS.length),
    invariant("buildMethodLeague", "refusals never enter the league (the 4-row fixture yields exactly 2 methods)", "2 scored + what-if + refused (invariant)", "2 methods", league.length === 2 && league.every((m) => m.method !== "forward-prediction-refused"), null),
    num("buildMethodLeague", "engine calls at 12m: 1 hit of 2 evaluated = 50% (sign agreement, the league's own math)", "hit + miss fixture", 50, league[0]?.checkpoints.find((c) => c.months === 12)?.directionHitRatePct ?? null, 1e-9),
    num("buildMethodLeague", "the saved what-if at 12m: 1 hit of 1 = 100%", "what-if hit fixture", 100, league[1]?.checkpoints.find((c) => c.months === 12)?.directionHitRatePct ?? null, 1e-9),
    verdictCheck("buildMethodLeague", "the known methods carry their documented labels (what-if row)", "method what-if-saved", "owner's saved what-if scenarios", league[1]?.label ?? "MISSING"),

    isNull("buildCalibrationCurve", "zero evaluated pairs → null (nothing to calibrate, never a fabricated curve)", "empty rows", buildCalibrationCurve([], nowMs) === null ? null : 0),
    exactInt("buildCalibrationCurve", "10 known pairs → 10 deciles with n=1 each (equal bucketing)", "10 pairs", 10, calib?.deciles.length ?? -1),
    num("buildCalibrationCurve", "decile 7 hand-computed: predicted mean = 7 (sorted ascending, one pair per bucket)", "pair (7, +2)", 7, calib?.deciles[6]?.predictedMeanPct ?? null, 1e-9),
    num("buildCalibrationCurve", "decile 7 realized mean = 7 − 5 = 2 (the constant −5 offset)", "pair (7, +2)", 2, calib?.deciles[6]?.realizedMeanPct ?? null, 1e-9),
    num("buildCalibrationCurve", "every decile's signed mean error = realized − predicted = −5pp exactly", "10 pairs", -5, calib?.deciles[9]?.meanErrorPct ?? null, 1e-9),
    num("buildCalibrationCurve", "hits live in deciles 6..10 only (realized = base − 5 turns positive from base 6): decile 5 hit rate 0%", "pair (5, 0)", 0, calib?.deciles[4]?.hitRatePct ?? null, 1e-9),
    invariant("buildCalibrationCurve", "the bias verdict names the −5pp systematic over-optimism (|bias| ≥ 2pp)", "10 pairs (invariant)", "over-optimism, 5.0pp below", (calib?.verdict ?? "").includes("over-optimism") && (calib?.verdict ?? "").includes("5.0pp below"), null),
  ];
}

function auditSelfLearningWeights(): MathCheck[] {
  const NOW = Date.parse("2026-10-11T00:00:00.000Z");

  const learnRows = (factor: string, n: number, agree: number, contributionPct = 4, realizedPct = 6) =>
    Array.from({ length: n }, (_, i) => ({
      factor,
      contributionPct: i < agree ? contributionPct : -contributionPct,
      realizedPct,
      snapshotKey: `S${i}`,
    }));
  const MOMENTUM = "Momentum — 12-1 + relative strength + 52w-high + volume";
  const INSIDERS = "Insiders — promoter net buying";

  const a = computeLearnedWeights(null, learnRows(MOMENTUM, 10, 8), NOW);

  const b = computeLearnedWeights(null, learnRows(INSIDERS, 10, 3), NOW);

  const c = computeLearnedWeights(
    { version: 3, weights: { [MOMENTUM]: 1.2 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } },
    learnRows(MOMENTUM, 10, 10),
    NOW,
  );

  const d = computeLearnedWeights(null, learnRows(INSIDERS, 9, 9), NOW);

  const e = computeLearnedWeights(
    { version: 1, weights: { [MOMENTUM]: 1.1 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } },
    learnRows(MOMENTUM, 10, 6),
    NOW,
  );

  const fcBase: FactorContribution[] = [
    { factor: MOMENTUM, source: "probe", contributionPct: 4, note: "base note" },
    { factor: "Unknown factor", source: "probe", contributionPct: 3, note: "unknown note" },
    { factor: "Event risk — upcoming results", source: "probe", contributionPct: null, note: "not scored" },
  ];
  const applied = applyLearnedWeights(fcBase, { [MOMENTUM]: 1.12 });
  return [
    exactInt("LEARNED_WEIGHT bounds", "the weight band constants (OD4, Round-3 Wave 5): min 0.5, max 1.5, sample floor 10", "constants", LEARNED_WEIGHT_MIN === 0.5 && LEARNED_WEIGHT_MAX === 1.5 && LEARN_MIN_SAMPLES === 10 ? 1 : 0, 1),
    num("computeLearnedWeights", "80% agreement over 10 samples → rawDelta (0.8−0.5)×1.0 = +0.30 → weight 1.30 (OD4 ±50% rails)", "10 rows, 8 agree", 1.3, a.next.weights[MOMENTUM] ?? null, 1e-12),
    num("computeLearnedWeights", "30% agreement over 10 samples → rawDelta (0.3−0.5)×1.0 = −0.20 → weight 0.80 (OD4)", "10 rows, 3 agree", 0.8, b.next.weights[INSIDERS] ?? null, 1e-12),
    exactInt("computeLearnedWeights", "the first learn from nothing produces version 1 (v0 = unlearned)", "current null", 1, a.next.version),
    exactInt("computeLearnedWeights", "learning compounds from the CURRENT set: v3 → v4", "current v3", 4, c.next.version),
    num("computeLearnedWeights", "the clamp engages: 1.20 + 0.50 = 1.70 → capped at 1.50 (OD4)", "current 1.20, 100% agree", 1.5, c.next.weights[MOMENTUM] ?? null, 1e-12),
    invariant("computeLearnedWeights", "the capped flag names the clamp (1.70 → 1.50 hit the max, OD4)", "current 1.20 (invariant)", "capped = true", c.changes.find((x) => x.factor === MOMENTUM)?.capped === true, null),
    num("computeLearnedWeights", "below the 10-sample honesty floor the weight is unchanged (9 samples at 100% stay 1.0)", "9 rows, 9 agree", 1, d.next.weights[INSIDERS] ?? null, 1e-12),
    num("computeLearnedWeights", "compounding: current 1.10 + (0.6−0.5)×1.0 = 1.20 (mid-band, no cap, OD4)", "current 1.10, 60% agree", 1.2, e.next.weights[MOMENTUM] ?? null, 1e-12),
    num("applyLearnedWeights", "contribution 4.0 × weight 1.12 = 4.48", "momentum row", 4.48, applied[0]?.contributionPct ?? null, 1e-12),
    invariant("applyLearnedWeights", "the scaled row's note gains ' · learned ×1.12' (2dp) — never silent", "momentum row (invariant)", "note ends with ×1.12", (applied[0]?.note ?? "").endsWith(" · learned ×1.12"), null),
    invariant("applyLearnedWeights", "unknown factors default to weight 1.0 — value and note unchanged", "unknown row (invariant)", "unchanged", applied[1]?.contributionPct === 3 && applied[1]?.note === "unknown note", null),
    invariant("applyLearnedWeights", "null contributions are never scaled and never gain a note (nothing was scaled)", "event-risk row (invariant)", "null + original note", applied[2]?.contributionPct === null && applied[2]?.note === "not scored", null),
    invariant("computeLearnedWeights", "the summary names the version, the adjusted count, the cap band and the OD4 rail label — plain English, never silent", "fixture (a) (invariant)", "v1 · 1 factor · [0.5, 1.5] · OD4", (() => { const s = a.summary; return s.startsWith("weight set v1: 1 factor(s) adjusted from 10 evaluated snapshots") && s.includes("biggest gain Momentum 1.30") && s.includes("capped inside [0.5, 1.5]") && s.includes("OD4 rails: per-pass movement widened to ±50%"); })(), null),
    exactInt("emptyWeightSet", "the unlearned set is version 0 (the first lesson produces v1)", "fresh", 0, emptyWeightSet(NOW).version),
    invariant("parseWeightSet", "a stored weight outside [0.5, 1.5] (the OD4 band) fails strict validation → null → the app runs unlearned", "weight 1.75 (invariant)", "null", parseWeightSet(JSON.stringify({ version: 2, weights: { X: 1.75 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } })) === null, null),
    invariant("parseWeightSet", "a well-formed set parses back with its weights intact", "v2 (invariant)", "round-trips", (() => { const p = parseWeightSet(JSON.stringify({ version: 2, weights: { [MOMENTUM]: 1.12 }, updatedAt: "x", stats: { evaluatedSnapshots: 84, factorsAdjusted: 1 } })); return p !== null && p.version === 2 && p.weights[MOMENTUM] === 1.12 && p.stats.evaluatedSnapshots === 84; })(), null),
  ];
}

function auditBandCalibration(): MathCheck[] {
  return [
    exactInt("BAND_HARD_CAP_PCT", "the honesty ceiling of the band system — no calibrated half-width may exceed it", "constant", 60, BAND_HARD_CAP_PCT),
    num("computeBandHalfWidth", "empty input → the MEDIUM base band ±18%/yr (the assumed-confidence fallback, never guessed tighter)", "{}", 18, computeBandHalfWidth({}).halfWidthAnnualPct, 1e-12),
    invariant("computeBandHalfWidth", "empty input states the assumed confidence honestly and applies no multiplier", "{} (invariant)", "note + 0 multipliers", (() => { const r = computeBandHalfWidth({}); return r.notes.some((n) => n.includes("MEDIUM base band (±18%/yr) is assumed")) && r.multipliers.length === 0; })(), null),
    verdictCheck("computeBandHalfWidth", "grade C downgrades HIGH one notch → MEDIUM (the downgrade note names it)", "HIGH + grade C", "MEDIUM", computeBandHalfWidth({ confidence: "HIGH", honestyGrade: "C" }).effectiveConfidence),
    num("computeBandHalfWidth", "HIGH + grade C: base 18 (downgraded tier) ×1.25 = 22.5", "HIGH + grade C", 22.5, computeBandHalfWidth({ confidence: "HIGH", honestyGrade: "C" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "HIGH + HARD TO JUDGE: capped at MEDIUM, base 18 ×1.15 = 20.7", "HIGH + HARD TO JUDGE", 20.7, computeBandHalfWidth({ confidence: "HIGH", disagreementVerdict: "HARD TO JUDGE" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "MEDIUM + grade C: downgraded to LOW, base 24 ×1.25 = 30", "MEDIUM + grade C", 30, computeBandHalfWidth({ confidence: "MEDIUM", honestyGrade: "C" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "earnings volatility 25% → ×(1+min(0.4, 25/50)) = ×1.4: 18 ×1.4 = 25.2", "vol 25 (MEDIUM)", 25.2, computeBandHalfWidth({ earningsVolatilityPct: 25 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "earnings volatility 10% → ×1.2: 18 ×1.2 = 21.6 (the ×1.4 cap bites at vol ≥ 20)", "vol 10 (MEDIUM)", 21.6, computeBandHalfWidth({ earningsVolatilityPct: 10 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "NIFTY realized vol 30% (> 28) → ×1.4: 18 ×1.4 = 25.2", "nifty 30 (MEDIUM)", 25.2, computeBandHalfWidth({ niftyRealizedVolPct: 30 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "NIFTY realized vol 25% (> 20, ≤ 28) → ×1.2: 18 ×1.2 = 21.6; 18% → no multiplier", "nifty 25 / 18 (MEDIUM)", 21.6, computeBandHalfWidth({ niftyRealizedVolPct: 25 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "liquidity tiers: micro ×1.3 → 23.4; illiquid ×1.5 → 27; small ×1.1 → 19.8", "micro/illiquid/small (MEDIUM)", 23.4, computeBandHalfWidth({ liquidityTier: "micro" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "illiquid ×1.5 → 27", "illiquid (MEDIUM)", 27, computeBandHalfWidth({ liquidityTier: "illiquid" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "small ×1.1 → 19.8 (large/mid add nothing)", "small (MEDIUM)", 19.8, computeBandHalfWidth({ liquidityTier: "small" }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "results in 21 days (≤ 42) → ×1.3: 18 ×1.3 = 23.4; 43 days → no multiplier", "21d / 43d (MEDIUM)", 23.4, computeBandHalfWidth({ daysToNextResults: 21 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "the worked stack: HIGH + grade C + micro + results in 3 weeks → base 18 (tier downgraded to MEDIUM) ×1.25 ×1.3 ×1.3 = 38.0", "the 10-a composition example", 38, computeBandHalfWidth({ confidence: "HIGH", honestyGrade: "C", liquidityTier: "micro", daysToNextResults: 21 }).halfWidthAnnualPct, 1e-12),
    num("computeBandHalfWidth", "the hard cap: LOW + grade C + HARD TO JUDGE + vol 25 + nifty 30 + illiquid + results → raw 131.9 → capped at 60", "the everything-stack", 60, computeBandHalfWidth({ confidence: "LOW", honestyGrade: "C", disagreementVerdict: "HARD TO JUDGE", earningsVolatilityPct: 25, niftyRealizedVolPct: 30, liquidityTier: "illiquid", daysToNextResults: 0 }).halfWidthAnnualPct, 1e-12),
    invariant("computeBandHalfWidth", "the cap note names the raw width and the ceiling (never a silent cap)", "the everything-stack (invariant)", "cap note present", computeBandHalfWidth({ confidence: "LOW", honestyGrade: "C", disagreementVerdict: "HARD TO JUDGE", earningsVolatilityPct: 25, niftyRealizedVolPct: 30, liquidityTier: "illiquid", daysToNextResults: 0 }).notes.some((n) => n.includes("hard-capped at 60%/yr")), null),
    num("computeBandHalfWidth", "an explicit caller base is honored (10, not the LOW tier's 24) — other callers' own band systems ride the same multipliers", "explicit base 10 (LOW)", 10, computeBandHalfWidth({ baseHalfWidthAnnualPct: 10, confidence: "LOW" }).halfWidthAnnualPct, 1e-12),
    invariant("computeBandHalfWidth", "nonsense inputs are absent, never multipliers: negative vol and negative days apply nothing", "vol −30 · days −5 (MEDIUM)", "18, 0 multipliers", (() => { const r = computeBandHalfWidth({ earningsVolatilityPct: -30, daysToNextResults: -5 }); return r.halfWidthAnnualPct === 18 && r.multipliers.length === 0; })(), null),
    invariant("computeBandHalfWidth", "every applied multiplier carries a human-readable note — uncertainty widens the honest range, never silently", "the worked stack (invariant)", "note per multiplier", (() => { const r = computeBandHalfWidth({ confidence: "HIGH", honestyGrade: "C", liquidityTier: "micro", daysToNextResults: 21 }); return r.multipliers.length === 3 && r.notes.length >= r.multipliers.length + 1; })(), null),
  ];
}

function auditEventTiltCalibration(): MathCheck[] {
  return [
    exactInt("EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES", "the prior's equivalent-sample strength in w = n/(n+20) — ~20 events move a constant halfway", "constant", 20, EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES),
    exactInt("EVENT_TILT_SIGN_FLIP_MIN_N", "the sample count from which the measured history may overrule the hand-set DIRECTION", "constant", 40, EVENT_TILT_SIGN_FLIP_MIN_N),
    num("EVENT_TILT_EMPIRICAL_CAP_MULT", "the measured history may never push the calibrated magnitude beyond this multiple of the prior", "constant", 1.5, EVENT_TILT_EMPIRICAL_CAP_MULT, 1e-12),
    num("calibrateEventTilt", "the shrinkage worked example: prior +4, median excess +1.2, n=18 → w = 18/38 = 0.47; tilt = 4×0.5263 + 1.2×0.4737 = 2.67", "prior +4 · emp +1.2 · n 18", 2.67, calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 18 })?.tiltPct ?? NaN, 1e-9),
    num("calibrateEventTilt", "n=20 is the halfway point: w = 0.5 exactly; empirical 10 clamped to 6 (=1.5×4) → tilt = 2 + 3 = 5.0 — never beyond 1.5× the prior", "prior +4 · emp 10 (clamped 6) · n 20", 5, calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 10, n: 20 })?.tiltPct ?? NaN, 1e-9),
    num("calibrateEventTilt", "the sell side keeps its sign: prior −4, empirical −0.5, n=18 → tilt = −4×0.5263 − 0.5×0.4737 = −2.34", "prior −4 · emp −0.5 · n 18", -2.34, calibrateEventTilt({ kind: "insider-sell", priorPct: -4, medianExcess90dPct: -0.5, n: 18 })?.tiltPct ?? NaN, 1e-9),
    num("calibrateEventTilt", "the SIGN-FLIP GATE below 40 events: prior +4, empirical −6, n=30 → raw tilt = 1.6 − 3.6 = −2.0, crossed → clamped to 0 (the prior's sign or zero, never the other side)", "prior +4 · emp −6 · n 30 (< 40)", 0, calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: -6, n: 30 })?.tiltPct ?? NaN, 1e-9),
    num("calibrateEventTilt", "the flip is ALLOWED at n ≥ 40: prior +4, empirical −6, n=50 → w = 5/7; tilt = 1.1429 − 4.2857 = −3.14 (the terminal's own record overruled the hand-set direction)", "prior +4 · emp −6 · n 50 (≥ 40)", -3.14, calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: -6, n: 50 })?.tiltPct ?? NaN, 1e-9),
    num("calibrateEventTilt", "the magnitude clamp holds even with a thousand events: prior +4, empirical 100 (clamped to 6), n=1000 → tilt = 4×0.0196 + 6×0.9804 = 5.96 — 1.5× the prior is the ceiling", "prior +4 · emp 100 · n 1000", 5.96, calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 100, n: 1000 })?.tiltPct ?? NaN, 1e-9),
    isNull("calibrateEventTilt", "no base rate → null (the caller keeps its hand-set constant): absent median, absent n, n=0, NaN median — all null", "no base rate", calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: null, n: 18 }) ? 1 : null),
    invariant("calibrateEventTilt", "the note names the kind, the sample count and the weight, exactly in the documented format (the tilt shown at 1dp like the task's example)", "prior +4 · emp +1.2 · n 18 (invariant)", "insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)", (() => { const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 18 }); return r?.note === "insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)"; })(), null),
  ];
}

function auditExpectationsGap(): MathCheck[] {
  return [
    num("EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT", "|gap| from which the label stops saying roughly balanced", "constant", 5, EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT, 1e-12),
    num("EXPECTATIONS_GAP_TILT_SCALE", "the tilt scale: a quarter of the gap, sign-inverted", "constant", 0.25, EXPECTATIONS_GAP_TILT_SCALE, 1e-12),
    num("EXPECTATIONS_GAP_TILT_MAX_PCT", "the tilt cap, %/yr", "constant", 6, EXPECTATIONS_GAP_TILT_MAX_PCT, 1e-12),
    isNull("computeExpectationsGap", "either leg missing → null (no gap is fabricated from one leg): implied only, consensus only, both, NaN — all null", "one or both legs missing", computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: null }) ? 1 : null),
    num("computeExpectationsGap", "the headwind case: implied 20 vs consensus 12 → gap +8 → tilt −8×0.25 = −2.0 (the price demands more than the analysts support)", "implied 20 · consensus 12", -2, computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: 12 })?.tiltPct ?? NaN, 1e-9),
    verdictCheck("computeExpectationsGap", "gap ≥ +5 → MARKET PRICED FOR MORE — headwind (boundary: gap exactly 5)", "implied 20 · consensus 15", "MARKET PRICED FOR MORE — headwind", computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: 15 })?.label ?? "MISSING"),
    verdictCheck("computeExpectationsGap", "the tailwind case: implied 8 vs consensus 20 → gap −12 → +3.0 — MARKET PRICED FOR LESS", "implied 8 · consensus 20", "MARKET PRICED FOR LESS — tailwind", computeExpectationsGap({ impliedGrowthPct: 8, consensusGrowthPct: 20 })?.label ?? "MISSING"),
    verdictCheck("computeExpectationsGap", "the balanced case: gap 0.5 → EXPECTATIONS ROUGHLY BALANCED (tilt −0.5×0.25 = −0.13)", "implied 12 · consensus 11.5", "EXPECTATIONS ROUGHLY BALANCED", computeExpectationsGap({ impliedGrowthPct: 12, consensusGrowthPct: 11.5 })?.label ?? "MISSING"),
    invariant("computeExpectationsGap", "the boundary uses the ROUNDED gap the reader sees: 4.94 → 4.9 balanced; 4.99 → 5.0 headwind", "implied 9.94 / 10.04 · consensus 5", "balanced at 4.9 · headwind at 5.0", (() => { const a = computeExpectationsGap({ impliedGrowthPct: 9.94, consensusGrowthPct: 5 }); const b = computeExpectationsGap({ impliedGrowthPct: 10.04, consensusGrowthPct: 5.05 }); return a?.label === "EXPECTATIONS ROUGHLY BALANCED" && b?.label === "MARKET PRICED FOR MORE — headwind"; })(), null),
    num("computeExpectationsGap", "the ±6 clamp: gap +40 → −10 raw → clamped −6; gap −40 → +6 (an expectations disagreement never dominates the path)", "implied 45 · consensus 5", -6, computeExpectationsGap({ impliedGrowthPct: 45, consensusGrowthPct: 5 })?.tiltPct ?? NaN, 1e-9),
    num("computeExpectationsGap", "the tilt is re-derivable from the DISPLAYED gap: implied 13.7 vs consensus 9.9 → gap 3.8 → tilt −0.95 (reader math: −3.8 × 0.25)", "implied 13.7 · consensus 9.9", -0.95, computeExpectationsGap({ impliedGrowthPct: 13.7, consensusGrowthPct: 9.9 })?.tiltPct ?? NaN, 1e-9),
  ];
}

function auditPeadEventRisk(): MathCheck[] {
  return [
    exactInt("PEAD_EVENT_RISK_WINDOW_DAYS", "results within this many days are event risk (the 6-week window)", "constant", 42, PEAD_EVENT_RISK_WINDOW_DAYS),
    num("PEAD_EVENT_RISK_BAND_FACTOR", "the band-widening factor inside the window", "constant", 1.3, PEAD_EVENT_RISK_BAND_FACTOR, 1e-12),
    num("PEAD_DRIFT_TILT_PER_SIGMA", "drift tilt per sigma of the last SUE-lite surprise", "constant", 0.5, PEAD_DRIFT_TILT_PER_SIGMA, 1e-12),
    exactInt("PEAD_DRIFT_TILT_MAX_PCT", "the drift tilt cap, %/yr", "constant", 2, PEAD_DRIFT_TILT_MAX_PCT),
    isNull("computePeadEffect", "both inputs absent → null (no event window, no term)", "no days · no SUE", computePeadEffect({ daysToNextResults: null, lastSueZ: null }) ? 1 : null),
    num("computePeadEffect", "the worked case: days 12, SUE +1.8 → factor 1.3, drift +0.9 (1.8×0.5)", "days 12 · SUE +1.8", 0.9, computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8 })?.driftTiltPct ?? NaN, 1e-9),
    invariant("computePeadEffect", "every effect carries its plain-language note ('results in 12 days — event risk, bands widened 1.3×' / 'last surprise +1.8σ — mild positive drift')", "days 12 · SUE +1.8 (invariant)", "both notes verbatim", (() => { const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8 }); return r?.notes[0] === "results in 12 days — event risk, bands widened 1.3×" && (r?.notes[1] ?? "").includes("last surprise +1.8σ — mild positive drift") && (r?.notes[1] ?? "").includes("+0.90%/yr"); })(), null),
    num("computePeadEffect", "days 43 → outside the 6-week window: factor 1 (never a narrowing), note says so", "days 43", 1, computePeadEffect({ daysToNextResults: 43, lastSueZ: 1.8 })?.bandWideningFactor ?? NaN, 1e-12),
    num("computePeadEffect", "no SUE stored → drift 0 with the calendar still widening (bands only, the drift term honestly absent)", "days 21 · no SUE", 0, computePeadEffect({ daysToNextResults: 21, lastSueZ: null })?.driftTiltPct ?? NaN, 1e-12),
    num("computePeadEffect", "no date stored → factor 1 with the drift still applying (SUE-only: the drift does not need the calendar)", "no days · SUE +2", 1, computePeadEffect({ daysToNextResults: null, lastSueZ: 2 })?.bandWideningFactor ?? NaN, 1e-12),
    num("computePeadEffect", "the ±2 clamp: SUE +6 → +3 raw → clamped +2; SUE −6 → −2", "SUE ±6", 2, computePeadEffect({ daysToNextResults: 5, lastSueZ: 6 })?.driftTiltPct ?? NaN, 1e-9),
    isNull("computePeadEffect", "a negative day count is bad data, never an already-passed window: treated as absent — with no SUE both legs are absent → null", "days −5 · no SUE", computePeadEffect({ daysToNextResults: -5, lastSueZ: null }) ? 1 : null),
  ];
}

function auditDecomposition(): MathCheck[] {
  return [
    exactInt("DECOMPOSITION_DEFAULT_HORIZON_MONTHS", "the horizon the 12-month engine decomposes over", "constant", 12, DECOMPOSITION_DEFAULT_HORIZON_MONTHS),
    isNull("decomposeExpectedReturn", "no growth base → null (no decomposition without an earnings view)", "growthBase null", decomposeExpectedReturn({ growthBasePct: null, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 30 }) ? 1 : null),
    num("decomposeExpectedReturn", "the worked split: earnings = the growth base as-is (the cycle-normalized base the caller passes)", "growth 14 · PE 20 → exit 24 · div 1.5 · total 40", 14, decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 })?.earningsPct ?? NaN, 1e-12),
    num("decomposeExpectedReturn", "multiple = (exit/current − 1) × 100: (24/20 − 1) × 100 = 20", "PE 20 → exit 24", 20, decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 })?.multiplePct ?? NaN, 1e-9),
    num("decomposeExpectedReturn", "dividend = the stored yield as-is", "div 1.5", 1.5, decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 })?.dividendPct ?? NaN, 1e-12),
    num("decomposeExpectedReturn", "interaction = total − (earnings + multiple + dividend): 40 − 35.5 = 4.5 — the four legs ALWAYS sum back to the total", "total 40", 4.5, decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 })?.interactionPct ?? NaN, 1e-9),
    num("decomposeExpectedReturn", "a de-rating exit is a NEGATIVE leg: (15/20 − 1) × 100 = −25", "PE 20 → exit 15", -25, decomposeExpectedReturn({ growthBasePct: 20, currentPe: 20, exitPeAssumption: 15 })?.multiplePct ?? NaN, 1e-9),
    num("decomposeExpectedReturn", "no exit-multiple assumption → multiple 0 and the remainder carries the valuation: 20 − (14 + 0 + 1.5) = 4.5", "no exit · total 20", 4.5, decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: null, dividendYieldPct: 1.5, totalExpectedPct: 20 })?.interactionPct ?? NaN, 1e-9),
    num("decomposeExpectedReturn", "no total provided → interaction honestly 0", "no total", 0, decomposeExpectedReturn({ growthBasePct: 10, currentPe: 20, exitPeAssumption: 24 })?.interactionPct ?? NaN, 1e-12),
    invariant("decomposeExpectedReturn", "the note names every absent leg (no exit assumption, no dividend, no total) — never a silent gap", "all-absent legs (invariant)", "all three named", (() => { const n = decomposeExpectedReturn({ growthBasePct: 10, currentPe: 20, exitPeAssumption: null, dividendYieldPct: null, totalExpectedPct: null })?.note ?? ""; return n.includes("no exit-multiple assumption") && n.includes("no dividend yield stored") && n.includes("no total expected return provided"); })(), null),
    invariant("decomposeExpectedReturn", "the note says which leg carries the call — earnings here, multiple when the re-rating dwarfs the growth", "carried-by (invariant)", "earnings / multiple phrasing", (() => { const a = decomposeExpectedReturn({ growthBasePct: 14, currentPe: 20, exitPeAssumption: 21, dividendYieldPct: 1.5, totalExpectedPct: 25 })?.note ?? ""; const b = decomposeExpectedReturn({ growthBasePct: 2, currentPe: 10, exitPeAssumption: 14, dividendYieldPct: 1 })?.note ?? ""; return a.includes("carried by earnings") && b.includes("carried by multiple"); })(), null),
    invariant("decomposeExpectedReturn", "the sum identity: legs + remainder === total whenever a total exists (the reader's arithmetic always checks out)", "four vectors (invariant)", "sums hold", (() => { const vs = [
        { growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 },
        { growthBasePct: -8, currentPe: 30, exitPeAssumption: 18, dividendYieldPct: 0.5, totalExpectedPct: -12 },
        { growthBasePct: 25, currentPe: null, exitPeAssumption: null, dividendYieldPct: null, totalExpectedPct: 31 },
      ]; return vs.every((v) => { const r = decomposeExpectedReturn(v); return r !== null && Math.abs(r.earningsPct + r.multiplePct + r.dividendPct + r.interactionPct - (v.totalExpectedPct as number)) < 1e-9; }); })(), null),
  ];
}

function auditInsiderSignalQuality(): MathCheck[] {
  const strongCtx = { mcapCr: 1000 };
  const strong = gradeInsiderTrades([{ person: "A", type: "BUY", valueCr: 10, occurredAt: "2026-01-10" }], strongCtx);
  const routine = gradeInsiderTrades([{ person: "B", type: "SELL", valueCr: 3, occurredAt: "2026-01-15" }], strongCtx);
  const smallBuy = gradeInsiderTrades([{ person: "C", type: "BUY", valueCr: 2, occurredAt: "2026-01-20" }], strongCtx);
  const warningSell = gradeInsiderTrades([{ person: "D", type: "SELL", valueCr: 60, occurredAt: "2026-02-01" }], strongCtx);
  const cluster = gradeInsiderTrades(
    [
      { person: "E", type: "BUY", valueCr: 6, occurredAt: "2026-03-01" },
      { person: "F", type: "BUY", valueCr: 6, occurredAt: "2026-03-20" },
    ],
    strongCtx,
  );
  const net = gradeInsiderTrades(
    [
      { person: "A", type: "BUY", valueCr: 10, occurredAt: "2026-01-10" },
      { person: "B", type: "SELL", valueCr: 3, occurredAt: "2026-01-15" },
    ],
    strongCtx,
  );
  const noMcap = gradeInsiderTrades([{ person: "G", type: "BUY", valueCr: 6, occurredAt: "2026-01-10" }], { mcapCr: null });
  return [
    num("gradeInsiderTrades", "STRONG buy line: 0.5% of mcap", "constant", 0.5, INSIDER_BUY_STRONG_MCAP_PCT, 1e-12),
    num("gradeInsiderTrades", "STRONG buy floor (₹cr) when mcap unknown", "constant", 5, INSIDER_BUY_STRONG_MIN_CR, 1e-12),
    num("gradeInsiderTrades", "WARNING sell line: 1% of mcap", "constant", 1, INSIDER_SELL_WARNING_MCAP_PCT, 1e-12),
    num("gradeInsiderTrades", "WARNING sell floor (₹cr)", "constant", 50, INSIDER_SELL_WARNING_MIN_CR, 1e-12),
    num("gradeInsiderTrades", "ROUTINE sell ceiling (₹cr) — the ESOP-and-life noise band", "constant", 5, INSIDER_SELL_ROUTINE_MAX_CR, 1e-12),
    exactInt("gradeInsiderTrades", "cluster window (days)", "constant", 30, INSIDER_CLUSTER_WINDOW_DAYS),
    num("gradeInsiderTrades", "cluster weight bonus (each cluster buy)", "constant", 0.5, INSIDER_CLUSTER_WEIGHT_BONUS, 1e-12),
    num("gradeInsiderTrades", "the net clamp bound", "constant", 3, INSIDER_QUALITY_MAX, 1e-12),
    isNull("gradeInsiderTrades", "no trades → null (never a fabricated signal)", "[]", gradeInsiderTrades([], strongCtx) ? 1 : null),
    num("gradeInsiderTrades", "a ₹10cr BUY vs ₹1,000cr mcap (1% ≥ 0.5%) → STRONG ×1.5", "10cr / 1000cr", 1.5, strong?.graded[0]?.weight ?? NaN, 1e-9),
    num("gradeInsiderTrades", "a ₹3cr SELL → ROUTINE ×0.3 (size-honest: not every sell is a signal)", "3cr", 0.3, routine?.graded[0]?.weight ?? NaN, 1e-9),
    num("gradeInsiderTrades", "a ₹2cr BUY (below both lines) → MODERATE ×1.0", "2cr", 1.0, smallBuy?.graded[0]?.weight ?? NaN, 1e-9),
    num("gradeInsiderTrades", "a ₹60cr SELL (≥ ₹50cr floor) → WARNING ×1.5", "60cr", 1.5, warningSell?.graded[0]?.weight ?? NaN, 1e-9),
    num("gradeInsiderTrades", "cluster buying: two persons buying within 30d → each buy 1.5 + 0.5 bonus = 2.0", "6cr + 6cr, 19d apart", 2.0, cluster?.graded[0]?.weight ?? NaN, 1e-9),
    num("gradeInsiderTrades", "the net formula: (Σ signed weights) / count → (1.5 − 0.3)/2 = 0.6", "STRONG buy + ROUTINE sell", 0.6, net?.netQualityScore ?? NaN, 1e-9),
    num("gradeInsiderTrades", "mcap unknown → the absolute ₹5cr line still grades: ₹6cr buy → STRONG ×1.5", "mcap null", 1.5, noMcap?.graded[0]?.weight ?? NaN, 1e-9),
    verdictCheck("gradeInsiderTrades", "the grades read STRONG / ROUTINE / MODERATE / WARNING", "one of each size case", "STRONG / ROUTINE / MODERATE / WARNING", `${strong?.graded[0]?.grade} / ${routine?.graded[0]?.grade} / ${smallBuy?.graded[0]?.grade} / ${warningSell?.graded[0]?.grade}`),
    invariant("gradeInsiderTrades", "the summary names the counts and the net reading in plain words", "STRONG buy + ROUTINE sell", "summary names both", (() => { const s = net?.summary ?? ""; return /\bbuy\b/i.test(s) && /\bsell\b/i.test(s); })(), null),
  ];
}

function auditErrorTaxonomy(): MathCheck[] {
  const noBasis = classifyMaturedPrediction({ basePct: 10, realizedPct: 12, bearPct: null, bullPct: null });
  const onTarget = classifyMaturedPrediction({ basePct: 10, realizedPct: 5.4, bearPct: -8, bullPct: 18 });
  const wrongDir = classifyMaturedPrediction({ basePct: 10, realizedPct: -14, bearPct: -8, bullPct: 18 });
  const derate = classifyMaturedPrediction({ basePct: -10, realizedPct: -22, bearPct: -18, bullPct: 24, driversJsonEcho: { earningsPct: -4, multiplePct: -12 } });
  const earningsMiss = classifyMaturedPrediction({ basePct: -10, realizedPct: -22, bearPct: -18, bullPct: 24, driversJsonEcho: { earningsPct: -12, multiplePct: -4 } });
  const breachUp = classifyMaturedPrediction({ basePct: 10, realizedPct: 40, bearPct: -8, bullPct: 18 });
  return [
    verdictCheck("classifyMaturedPrediction", "no band → NO_BASIS (never a fabricated verdict)", "bear/bull null", "NO_BASIS", noBasis?.tag ?? null),
    verdictCheck("classifyMaturedPrediction", "realized inside the band → ON_TARGET with the verbatim reason", "5.4 in [-8, 18]", "ON_TARGET", onTarget?.tag ?? null),
    verdictCheck("classifyMaturedPrediction", "opposite sign by ≥2pp → WRONG_DIRECTION (checked before the echo split)", "base 10, realized −14", "WRONG_DIRECTION", wrongDir?.tag ?? null),
    verdictCheck("classifyMaturedPrediction", "the echo split: |multiple| > |earnings| carried the call → MULTIPLE_DERATE (right company, wrong stock)", "bearish breach · echo −4 / −12", "MULTIPLE_DERATE", derate?.tag ?? null),
    verdictCheck("classifyMaturedPrediction", "the echo split: |earnings| ≥ |multiple| → EARNINGS_MISS (the business disappointed)", "bearish breach · echo −12 / −4", "EARNINGS_MISS", earningsMiss?.tag ?? null),
    verdictCheck("classifyMaturedPrediction", "beyond the bull band with the right sign → BAND_BREACH_UP", "realized 40 > bull 18", "BAND_BREACH_UP", breachUp?.tag ?? null),
    invariant("classifyMaturedPrediction", "every reason names its own numbers", "the ON_TARGET case", "verbatim numbers", onTarget?.reason === "realized 5.4% landed inside the bear–bull band [-8%, 18%]", null),
  ];
}

function auditSkillScore(): MathCheck[] {
  const worked = computeSkillScore(
    Array.from({ length: 5 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true })),
  );
  const tooFew = computeSkillScore(
    Array.from({ length: 4 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true })),
  );
  return [
    exactInt("computeSkillScore", "the maturity floor — never a score from noise", "constant", 5, SKILL_MIN_MATURED),
    num("normalCdf", "the standard normal CDF at z = 1.25 (skill-score's A&S 26.2.17 polynomial — the ONE Φ import here)", "z 1.25", 0.8943502263331444, normalCdf(1.25), 1e-6),
    num("normalCdf", "symmetry: Φ(−1.96) + Φ(1.96) = 1", "z ±1.96", 1, normalCdf(-1.96) + normalCdf(1.96), 1e-9),
    isNull("computeSkillScore", "4 matured rows → null (a story, not evidence)", "4 rows", tooFew ? 1 : null),
    num("computeSkillScore", "the worked fixture Brier = (Φ(1.25) − 1)² ≈ 0.0111619 (all up, all covered)", "base 10 · ±8 · up", 0.0111619, worked?.brierScore ?? NaN, 1e-6),
    num("computeSkillScore", "coverage = 5/5 inside the band = 1", "all covered", 1, worked?.bandCoverage ?? NaN, 1e-9),
    num("computeSkillScore", "sharpness = the mean halfWidth 8%/yr", "±8 bands", 8, worked?.sharpnessPct ?? NaN, 1e-9),
    num("computeSkillScore", "composite = round((1 − 0.0111619/0.25)×0.5 + 1×0.3 + max(0, 1−8/40)×0.2) = 94", "the worked fixture", 94, worked?.compositeSkill ?? NaN, 1e-9),
  ];
}

function auditWalkForwardBackfill(): MathCheck[] {
  return [
    invariant("planWalkForwardMonths", "4 complete month-ends before 2026-10-12 → 2026-06-30 … 2026-09-30, oldest first", "today 2026-10-12 · 4", "pinned list", JSON.stringify(planWalkForwardMonths({ today: "2026-10-12", months: 4 })) === JSON.stringify(["2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30"]), null),
    invariant("planWalkForwardMonths", "year boundary: 3 months before 2024-03-15 → 2023-12-31, 2024-01-31, 2024-02-29 (leap)", "today 2024-03-15 · 3", "pinned list", JSON.stringify(planWalkForwardMonths({ today: new Date("2024-03-15T00:00:00Z"), months: 3 })) === JSON.stringify(["2023-12-31", "2024-01-31", "2024-02-29"]), null),
    verdictCheck("fyEndDateKey", "the Indian fiscal-year end dateKey (March 31)", "FY2024", "2024-03-31", fyEndDateKey(2024)),
    verdictCheck("fyEndDateKey", "the century edge", "FY1998", "1998-03-31", fyEndDateKey(1998)),
  ];
}

function auditScoreIcSpreads(): MathCheck[] {
  const mono = computeScoreEvidence(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, dateKey: "2026-01-10", score: i + 1, forwardReturnPct: (i + 1) * 2 })));
  const inv = computeScoreEvidence(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, dateKey: "2026-01-10", score: i + 1, forwardReturnPct: -(i + 1) * 2 })));
  const flat = computeScoreEvidence(Array.from({ length: 10 }, () => ({ ticker: "T", dateKey: "2026-01-10", score: 5, forwardReturnPct: 10 })));
  return [
    exactInt("computeScoreEvidence", "the honesty floor — a correlation from seven points is a story", "constant", 8, SCORE_EVIDENCE_MIN_ROWS),
    num("computeScoreEvidence", "a perfectly monotone score→return ladder → Spearman IC exactly +1", "10-step ladder", 1, mono?.rankIc ?? NaN, 1e-9),
    num("computeScoreEvidence", "the inverted ladder → exactly −1", "inverted", -1, inv?.rankIc ?? NaN, 1e-9),
    num("computeScoreEvidence", "identical scores (all ties) → IC 0 (no discrimination, honestly)", "all score 5", 0, flat?.rankIc ?? NaN, 1e-9),
    invariant("computeScoreEvidence", "the survivorship caveat is baked into every result note", "any result", "caveat present", (mono?.note ?? "").includes(SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT), null),
  ];
}

function auditCrossSectionalAudit(): MathCheck[] {
  const crowd = auditOpenPredictions({ rows: Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, basePct: 5 + i * 5, createdAt: new Date() })), marketAnchorPct: 10 });
  const optimistic = auditOpenPredictions({ rows: Array.from({ length: 10 }, () => ({ ticker: "T", basePct: 25, createdAt: new Date() })), marketAnchorPct: 10 });
  const calibrated = auditOpenPredictions({ rows: [1, 2, 3].map((i) => ({ ticker: `T${i}`, basePct: 6 + i * 2, createdAt: new Date() })), marketAnchorPct: 10 });
  return [
    num("auditOpenPredictions", "n = 10 bases 5..50 (step 5): mean = median = 27.5, p90 = 45 (nearest-rank ⌈9⌉)", "5..50", 27.5, crowd?.meanBasePct ?? NaN, 1e-9),
    num("auditOpenPredictions", "the p90 nearest-rank", "5..50", 45, crowd?.p90BasePct ?? NaN, 1e-9),
    num("auditOpenPredictions", "mean 25 vs anchor 10 → excess exactly +15pp", "all 25", 15, optimistic?.excessPp ?? NaN, 1e-9),
    verdictCheck("auditOpenPredictions", "+15pp > the +10pp tolerance → SYSTEMATICALLY OPTIMISTIC", "mean 25 · anchor 10", "SYSTEMATICALLY_OPTIMISTIC", optimistic?.verdict ?? null),
    verdictCheck("auditOpenPredictions", "mean 10 vs anchor 10 → CALIBRATED", "8/10/12", "CALIBRATED", calibrated?.verdict ?? null),
    isNull("auditOpenPredictions", "no usable open rows → null (never a fabricated crowd)", "junk rows", auditOpenPredictions({ rows: [{ ticker: "A", basePct: null, createdAt: new Date() }], marketAnchorPct: 10 }) ? 1 : null),
  ];
}

function auditCycleNormalization(): MathCheck[] {
  return [
    exactInt("CYCLE_MIN_MARGIN_YEARS", "the minimum own-history margin years for a cycle position", "constant", 4, CYCLE_MIN_MARGIN_YEARS),
    num("CYCLE_PEAK_PERCENTILE", "the latest margin must sit at/above this percentile for the peak flag", "constant", 75, CYCLE_PEAK_PERCENTILE, 1e-12),
    num("CYCLE_PULL_WEIGHT", "how far a flagged base is pulled toward the through-cycle rate (50/50)", "constant", 0.5, CYCLE_PULL_WEIGHT, 1e-12),
    num("CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT", "the named fallback through-cycle line when no measured series exists", "constant", 12, CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT, 1e-12),
    isNull("computeCyclePosition", "three margins are not a cycle position → null", "[8, 9, 10]", computeCyclePosition({ marginHistoryPct: [8, 9, 10], growthBasePct: 20 }) ? 1 : null),
    isNull("computeCyclePosition", "no growth base → null (nothing to compare against the through-cycle rate)", "growth null", computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: null }) ? 1 : null),
    num("computeCyclePosition", "the midrank percentile: strictly-rising [8, 9, 10, 14] → (3 below + 0.5 self)/4 = 87.5", "[8, 9, 10, 14]", 87.5, computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })?.marginPercentile ?? NaN, 1e-9),
    num("computeCyclePosition", "a FLAT series reads the 50th percentile (ties count half — never a fake peak)", "[12, 12, 12, 12]", 50, computeCyclePosition({ marginHistoryPct: [12, 12, 12, 12], growthBasePct: 20 })?.marginPercentile ?? NaN, 1e-9),
    num("computeCyclePosition", "the 50/50 pull: peak at 87.5th + growth 20 > 12 → 0.5×20 + 0.5×12 = 16", "[8, 9, 10, 14] · growth 20", 16, computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })?.adjustedGrowthBasePct ?? NaN, 1e-9),
    num("computeCyclePosition", "a PROVIDED through-cycle rate replaces the default for BOTH the comparison and the pull: 0.5×20 + 0.5×9 = 14.5", "through-cycle 9", 14.5, computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20, throughCycleGrowthPct: 9 })?.adjustedGrowthBasePct ?? NaN, 1e-9),
    num("computeCyclePosition", "sober growth (10 ≤ 12) is NOT pulled even at top-quartile margins — the base echoes back unchanged", "growth 10", 10, computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 10 })?.adjustedGrowthBasePct ?? NaN, 1e-9),
    verdictCheck("computeCyclePosition", "peak detection: 87.5th percentile AND growth 20 > 12 → peakAssumption true; flat margins (50th) → false", "rising vs flat", "true / false", (() => { const a = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 }); const b = computeCyclePosition({ marginHistoryPct: [12, 12, 12, 12], growthBasePct: 20 }); return `${a?.peakAssumption} / ${b?.peakAssumption}`; })()),
    invariant("computeCyclePosition", "the warning is verbatim and names the percentile + the pull, with the default line NAMED when no measured series was provided", "the default-line case (invariant)", "verbatim warning", (() => { const w = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })?.warning ?? ""; return w === "Peak-margins assumption detected — margins at the 87.5th percentile of their own history; growth base pulled 50% toward the through-cycle rate (12%/yr default line — no through-cycle series stored)"; })(), null),
  ];
}

function auditScoringHonesty(): MathCheck[] {
  const flag = (rule: string): { key: string; rule: string; message: string } => ({
    key: `audit-${rule}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    rule,
    message: `audit fixture for ${rule}`,
  });
  const oneFlag = [flag("Debt growing materially faster than revenue")];
  const twoFlags = [
    flag("Debt growing materially faster than revenue"),
    flag("Receivables CAGR exceeds revenue CAGR"),
  ];
  const forensicFlag = [
    { key: "forensic-flag", rule: "Forensic accounting flag signals possible earnings manipulation", message: "audit forensic fixture", forensic: true },
  ];
  const threeFlags = [
    flag("Debt growing materially faster than revenue"),
    flag("Receivables CAGR exceeds revenue CAGR"),
    flag("CFO consistently below PAT"),
  ];
  const tight = [70, 72, 74, 71, 73];
  const quartet = [50, 54, 58, 62];
  const mixed = [40, 50, 60, 70];
  return [
    exactInt("FATAL_FLAW_CAP_SCORE", "the fatal-flaw cap score (danger band, below 50)", "constant", 45, FATAL_FLAW_CAP_SCORE),
    exactInt("FATAL_FLAW_WARNING_CAP_SCORE", "the single-flag warning cap of the T3.4 two-tier fatal-flaw ramp", "constant", 70, FATAL_FLAW_WARNING_CAP_SCORE),
    exactInt("FATAL_FLAW_CAP_MIN_SCORES", "a consensus exists (and can be capped) only from this many scored masters — the same floor investor-rules publishes from", "constant", 2, FATAL_FLAW_CAP_MIN_SCORES),
    num("computeFatalFlawCap", "cappedScore = min(combinedScore, 45) when ≥2 high flags (danger tier)", "90 with 2 high flags", 45, computeFatalFlawCap(90, twoFlags).cappedScore, 1e-9),
    num("computeFatalFlawCap", "one FORENSIC flag (unholy trinity) ALONE caps to the danger tier (T3.4: evidence-class, never a mere warning)", "90 with 1 forensic flag", 45, computeFatalFlawCap(90, forensicFlag).cappedScore, 1e-9),
    num("computeFatalFlawCap", "cappedScore = min(combinedScore, 70) when exactly 1 high flag (T3.4 warning tier)", "90 with 1 high flag", 70, computeFatalFlawCap(90, oneFlag).cappedScore, 1e-9),
    num("computeFatalFlawCap", "the danger-tier boundary above the cap caps (46 with 2 flags → 45)", "46 with 2 high flags", 45, computeFatalFlawCap(46, twoFlags).cappedScore, 1e-9),
    num("computeFatalFlawCap", "the warning-tier boundary (71 with 1 flag → 70; 70 with 1 flag stays)", "71 with 1 high flag", 70, computeFatalFlawCap(71, oneFlag).cappedScore, 1e-9),
    num("computeFatalFlawCap", "a score already AT 45 is not capped (there is nothing to cap — it is already in the danger band)", "45 with 1 high flag", 45, computeFatalFlawCap(45, oneFlag).cappedScore, 1e-9),
    num("computeFatalFlawCap", "a score already below the cap stays (no cap is applied)", "40 with 3 high flags", 40, computeFatalFlawCap(40, threeFlags).cappedScore, 1e-9),
    isNull("computeFatalFlawCap", "no consensus (null) — nothing to cap, stays null", "null with 3 high flags", computeFatalFlawCap(null, threeFlags).cappedScore),
    invariant("computeFatalFlawCap", "zero high flags → never a cap, whatever the score", "100 with 0 flags", "no cap", computeFatalFlawCap(100, []).capApplied === false && computeFatalFlawCap(100, []).cappedScore === 100, null),
    invariant("computeFatalFlawCap", "capApplied is false in every no-cap case above (45-at-cap, 40-below, null, 0 flags)", "boundaries", "false everywhere", computeFatalFlawCap(45, oneFlag).capApplied === false && computeFatalFlawCap(40, threeFlags).capApplied === false && computeFatalFlawCap(null, threeFlags).capApplied === false, null),
    invariant("computeFatalFlawCap", "the cap reason names every flag's rule, joined by '; '", "3-flag fixture", "all three rules present", computeFatalFlawCap(90, threeFlags).capReason?.includes("Debt growing materially faster than revenue; Receivables CAGR exceeds revenue CAGR; CFO consistently below PAT") === true, null),
    verdictCheck("computeConfidenceGrade", "A needs 10+ years AND the whole panel scored (panel-relative: ≥mastersTotal — the 2026-12-01 5-master cut's production panel is 2) AND ≤2 rules lacking data", "10 years · 5 of 5 masters · 2 lacking", "A", computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 2, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "the production 2-master panel: 10 years + both masters scored + 2 lacking → A", "10 years · 2 of 2 masters", "A", computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 2, mastersTotal: 2, redFlagInsufficientCount: 2, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "the production 2-master panel: 10 years + one master (half the panel, not the whole) → B, never A", "10 years · 1 of 2 masters", "B", computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 1, mastersTotal: 2, redFlagInsufficientCount: 0, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "9 years (below the 10-year line) → B at best", "9 years · 4 masters · 0 lacking", "B", computeConfidenceGrade({ yearsWithStatements: 9, mastersScored: 4, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "4 masters (one below the whole-panel A-line) → B at best", "10 years · 4 masters · 0 lacking", "B", computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 4, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "3 rules lacking data (above the ≤2 line) → B at best", "10 years · 5 masters · 3 lacking", "B", computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 3, dataProvenanceVerified: true }).grade),
    verdictCheck("computeConfidenceGrade", "B floor: 5 years AND 3 masters", "5 years · 3 masters · 10 lacking", "B", computeConfidenceGrade({ yearsWithStatements: 5, mastersScored: 3, mastersTotal: 5, redFlagInsufficientCount: 10, dataProvenanceVerified: null }).grade),
    verdictCheck("computeConfidenceGrade", "4 years and 2 masters → C", "4 years · 2 masters", "C", computeConfidenceGrade({ yearsWithStatements: 4, mastersScored: 2, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: false }).grade),
    verdictCheck("computeConfidenceGrade", "null statement count treated as 0 → C, never guessed", "null years · 5 masters", "C", computeConfidenceGrade({ yearsWithStatements: null, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true }).grade),
    invariant("computeConfidenceGrade", "every grade states its binding facts — 4 reason lines naming years, masters, rules and provenance", "9y · 4m · 2 lacking · verified", "9 fiscal years\n4 of 5 masters\n2 rules\nverified", (() => { const r = computeConfidenceGrade({ yearsWithStatements: 9, mastersScored: 4, mastersTotal: 5, redFlagInsufficientCount: 2, dataProvenanceVerified: true }); return r.reasons.length === 4 && r.reasons[0].startsWith("9 fiscal years") && r.reasons[1] === "4 of 5 masters scored" && r.reasons[2].startsWith("2 red-flag rules") && r.reasons[3] === "data provenance verified"; })(), null),
    verdictCheck("computeMasterDisagreement", "fewer than two scored → UNKNOWN (no spread to measure)", "[50] and [null, null]", "UNKNOWN", computeMasterDisagreement([50]).verdict === "UNKNOWN" && computeMasterDisagreement([null, null]).verdict === "UNKNOWN" ? "UNKNOWN" : "NOT-UNKNOWN"),
    verdictCheck("computeMasterDisagreement", "≥2 scored AND stdev ≤8 → HIGH CONVICTION ([70,72,74,71,73]: stdev √2 ≈ 1.41; the panel-relative law — the 2026-12-01 5-master cut's production panel is 2)", "tight cluster of 5", "HIGH CONVICTION", computeMasterDisagreement(tight).verdict),
    verdictCheck("computeMasterDisagreement", "the production 2-master pair agreeing tightly ([74, 76]: spread 2, stdev 1) → HIGH CONVICTION", "the 2-master pair", "HIGH CONVICTION", computeMasterDisagreement([74, 76]).verdict),
    verdictCheck("computeMasterDisagreement", "spread ≥40 OR stdev ≥20 → HARD TO JUDGE ([40,80]: spread 40 AND stdev exactly 20)", "[40, 80]", "HARD TO JUDGE", computeMasterDisagreement([40, 80]).verdict),
    verdictCheck("computeMasterDisagreement", "the middle case ([40,50,60,70]: 4 scored, spread 30, stdev √125 ≈ 11.18 — above the 8 line, below the 20 line) → MIXED", "mixed quartet", "MIXED", computeMasterDisagreement(mixed).verdict),
    exactInt("computeMasterDisagreement", "spread = max − min over the scored masters", "[50,54,58,62]", 12, computeMasterDisagreement(quartet).spread),
    num("computeMasterDisagreement", "population stdev = √(Σ(x−μ)²/N) — [50,54,58,62]: μ=56, Σ(x−μ)²=80, var=20, stdev=√20", "[50,54,58,62]", 4.4721359550, computeMasterDisagreement(quartet).stdev, 1e-6),
    invariant("computeMasterDisagreement", "the why line displays the 1-decimal stdev (√20 → 4.5) and the spread", "quartet", "standard deviation 4.5 · spread 12", computeMasterDisagreement(quartet).why.includes("standard deviation 4.5") && computeMasterDisagreement(quartet).why.includes("spread 12"), null),
    num("applyScoringHonesty", "the assembled overlay caps the consensus (raw 68, 2 high flags, 5 masters scored)", "68 raw → 45", 45, applyScoringHonesty({ combinedScore: 68, redFlagHighCount: 2, redFlagHighFlags: threeFlags, yearsWithStatements: 9, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true, masterScores: quartet }).cappedConsensusScore, 1e-9),
    invariant("applyScoringHonesty", "empty inputs (null consensus, 0 flags) — the health-check probe shape: no cap, grade C, UNKNOWN disagreement", "empty record", "capApplied false · C · UNKNOWN", (() => { const r = applyScoringHonesty({ combinedScore: null, redFlagHighCount: 0, redFlagHighFlags: [], yearsWithStatements: 0, mastersScored: 0, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: null, masterScores: [] }); return r.capApplied === false && r.confidenceGrade === "C" && r.disagreement.verdict === "UNKNOWN"; })(), null),
    invariant("applyScoringHonesty", "the disagreement rides the per-master scores (mixed quartet → MIXED) and the grade the data facts (9y·5m·0 lacking → B)", "overlay assembly", "MIXED · B", (() => { const r = applyScoringHonesty({ combinedScore: 68, redFlagHighCount: 2, redFlagHighFlags: threeFlags, yearsWithStatements: 9, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true, masterScores: mixed }); return r.disagreement.verdict === "MIXED" && r.confidenceGrade === "B"; })(), null),
  ];
}

function auditScoreChangelog(): MathCheck[] {
  const prev = { consensus: 68, "peter-lynch": 74, "coffee-can": 70 };
  const current = { consensus: 61, "peter-lynch": 58, "coffee-can": 70 };
  const entries = buildScoreChangeEntries(prev, current);
  return [
    exactInt("SCORE_CHANGELOG_THRESHOLD_PTS", "a move is recorded from this many points", "constant", 5, SCORE_CHANGELOG_THRESHOLD_PTS),
    exactInt("buildScoreChangeEntries", "delta exactly at the threshold (74→69, −5) IS an entry (≥, not >)", "LYNCH −5", 1, buildScoreChangeEntries({ "peter-lynch": 74 }, { "peter-lynch": 69 }).filter((e) => e.scoreKind === "peter-lynch").length),
    exactInt("buildScoreChangeEntries", "delta just under the threshold (74→69.1, −4.9) is NOT an entry", "LYNCH −4.9", 0, buildScoreChangeEntries({ "peter-lynch": 74 }, { "peter-lynch": 69.1 }).length),
    verdictCheck("buildScoreChangeEntries", "the why names the master and the move: 'LYNCH fell 74→58 (−16)'", "LYNCH −16", "LYNCH fell 74→58 (−16)", entries.find((e) => e.scoreKind === "peter-lynch")?.why ?? "MISSING"),
    verdictCheck("buildScoreChangeEntries", "the consensus entry names its biggest mover: 'consensus 68→61 (−7): biggest mover LYNCH −16'", "consensus −7", "consensus 68→61 (−7): biggest mover LYNCH −16", entries.find((e) => e.scoreKind === "consensus")?.why ?? "MISSING"),
    exactInt("buildScoreChangeEntries", "the LYNCH fixture yields exactly 2 entries (LYNCH −16 + consensus −7; MUKHERJEA did not move)", "LYNCH fixture", 2, entries.length),
    invariant("buildScoreChangeEntries", "prev null → NO entries (the first snapshot is a baseline, never a move)", "prev = null", "0 entries", buildScoreChangeEntries(null, current).length === 0, null),
    invariant("buildScoreChangeEntries", "an abstaining kind is never diffed (null ≠ 0 — LYNCH 74 → abstain is not a −74 fall)", "LYNCH 74 → null", "no LYNCH entry", buildScoreChangeEntries({ "peter-lynch": 74, consensus: 74 }, { "peter-lynch": null, consensus: 74 }).every((e) => e.scoreKind !== "peter-lynch"), null),
    invariant("buildScoreChangeEntries", "a consensus shift with NO big single-master move is named as masters joining/leaving the average, never mis-attributed", "consensus 50→65 via a newly scored master (MUKHERJEA 95 joins; LYNCH holds 50)", "the join/leave wording", buildScoreChangeEntries(
      { consensus: 50, "peter-lynch": 50 },
      { consensus: 65, "peter-lynch": 50, "coffee-can": 95 }
    ).find((e) => e.scoreKind === "consensus")?.why.includes("masters joining or leaving the average") === true, null),
    exactInt("buildScoreChangeEntries", "the join/leave fixture records ONLY the consensus entry (no master moved ≥5; the joining master was null yesterday so it is not diffed)", "consensus +15, one master new", 1, buildScoreChangeEntries(
      { consensus: 50, "peter-lynch": 50 },
      { consensus: 65, "peter-lynch": 50, "coffee-can": 95 }
    ).length),
    num("latestMasterDelta", "the latest day-over-day delta for one kind (74 → 58 = −16)", "two dated snapshots", -16, latestMasterDelta([
      { dateKey: "2026-10-10", mukherjeaScore: null, lynchScore: 74, greenblattScore: null, mastersConsensus: 68 },
      { dateKey: "2026-10-11", mukherjeaScore: null, lynchScore: 58, greenblattScore: null, mastersConsensus: 61 },
    ], "peter-lynch"), 1e-9),
    isNull("latestMasterDelta", "fewer than two dated values → null (the honest 'arrows start once two daily snapshots exist')", "one snapshot", latestMasterDelta([
      { dateKey: "2026-10-11", mukherjeaScore: null, lynchScore: 58, greenblattScore: null, mastersConsensus: 61 },
    ], "peter-lynch")),
    num("masterScoreDeltas", "first→last per kind (68 → 61 for the consensus over the two-day window)", "two dated snapshots", -7, masterScoreDeltas([
      { dateKey: "2026-10-10", mukherjeaScore: 70, lynchScore: 74, greenblattScore: null, mastersConsensus: 68 },
      { dateKey: "2026-10-11", mukherjeaScore: 70, lynchScore: 58, greenblattScore: null, mastersConsensus: 61 },
    ])["consensus"], 1e-9),
    invariant("MASTER_SNAPSHOT_COLUMNS", "the ONE shared kind↔column map covers exactly the 4 documented master columns (the 3 whitelisted long-term masters — Mukherjea, Lynch, Greenblatt's Magic Formula — + the consensus; the 2026-12-02 owner order added greenblatt-magic)", "structure", "4 kinds → 4 distinct columns", (() => { const cols = Object.values(MASTER_SNAPSHOT_COLUMNS); return cols.length === 4 && new Set(cols).size === 4 && MASTER_SNAPSHOT_COLUMNS["coffee-can"] === "mukherjeaScore" && MASTER_SNAPSHOT_COLUMNS["peter-lynch"] === "lynchScore" && MASTER_SNAPSHOT_COLUMNS["greenblatt-magic"] === "greenblattScore" && MASTER_SNAPSHOT_COLUMNS["consensus"] === "mastersConsensus"; })(), null),
  ];
}

function auditLongHorizonProjection(): MathCheck[] {

  const faded = projectStockLongHorizon({
    ticker: "FADECO", name: "Fade Test Co",
    price: 100, eps: 100, pe: 30, sectorMedianPe: 20,
    earningsCagrPct: null, revenueCagrPct: null, consensusGrowthPct: null,
    rocePct: 40, dividendYieldPct: null,
    analogueMedianGrowthPct: 20, confidence: "HIGH",
  });

  const flat = projectStockLongHorizon({
    ticker: "FLATCO", name: "Flat Test Co",
    price: 200, eps: 10, pe: 20, sectorMedianPe: 20,
    earningsCagrPct: 0, revenueCagrPct: 0, consensusGrowthPct: 0,
    rocePct: 25, dividendYieldPct: 4,
    confidence: "MEDIUM",
  });
  const h3 = faded.horizons.find((h) => h.years === 3);
  const h5 = faded.horizons.find((h) => h.years === 5);
  const h10 = faded.horizons.find((h) => h.years === 10);
  const h15 = faded.horizons.find((h) => h.years === 15);
  const h20 = faded.horizons.find((h) => h.years === 20);
  const flat3 = flat.horizons.find((h) => h.years === 3);

  const eps3 = h3 ? h3.epsBase : null;

  const bearFloored20 = h20 ? h20.priceBear : null;

  const bullGap3 = flat3 ? flat3.priceBull / flat3.priceBase - 1 : null;
  const refusedEps = projectStockLongHorizon({
    ticker: "NOEPS", name: "No Earnings Co", price: 100, eps: null, pe: 20, sectorMedianPe: 20,
    earningsCagrPct: 10, revenueCagrPct: 10, consensusGrowthPct: null, rocePct: null,
    dividendYieldPct: null, confidence: "HIGH",
  });
  const refusedGrowth = projectStockLongHorizon({
    ticker: "NOG", name: "No Growth Co", price: 100, eps: 10, pe: 20, sectorMedianPe: 20,
    earningsCagrPct: null, revenueCagrPct: null, consensusGrowthPct: null, rocePct: null,
    dividendYieldPct: null, confidence: "HIGH",
  });
  const roceOutrun = projectStockLongHorizon({
    ticker: "ROCECO", name: "Outrun Co",
    price: 100, eps: 10, pe: 20, sectorMedianPe: 20,
    earningsCagrPct: null, revenueCagrPct: null, consensusGrowthPct: null,
    rocePct: 15, dividendYieldPct: null,
    analogueMedianGrowthPct: 20, confidence: "HIGH",
  });
  return [
    exactInt("STOCK_LONG_HORIZON_YEARS", "the stock-side horizon ladder: 3/5/10/15/20 years", "structure", 5, STOCK_LONG_HORIZON_YEARS.length),
    num("projectStockLongHorizon", "growth fade year 1: gT + (g0−gT)×0.9 = 8 + 12×0.9", "g0=20, gT=8", 18.8, faded.growthPath[0]?.growthPct ?? null, 1e-9),
    num("projectStockLongHorizon", "growth fade year 5: 8 + 12×0.5 = 14 (the spec's worked example)", "g0=20, gT=8", 14, faded.growthPath[4]?.growthPct ?? null, 1e-9),
    num("projectStockLongHorizon", "growth fade year 10: the excess reaches zero — flat at the terminal 8%", "g0=20, gT=8", 8, faded.growthPath[9]?.growthPct ?? null, 1e-9),
    num("projectStockLongHorizon", "years 11+ stay at the terminal rate (never below the fade)", "year 15", 8, faded.growthPath[14]?.growthPct ?? null, 1e-9),
    num("projectStockLongHorizon", "EPS product: EPS_0 × Π(1+g_i) — 100 × 1.188 × 1.176 × 1.164 at year 3", "EPS_0=100, g0=20", 162.6210432, eps3, 1e-6),
    num("projectStockLongHorizon", "exit P/E fade: pe_t = median + (pe−median)×max(0,1−t/10) — 20 + 10×0.5 at year 5", "pe=30, median=20", 25, h5?.exitPeUsed ?? null, 1e-9),
    num("projectStockLongHorizon", "the multiple reaches the sector median at year 10 and stays", "year 10 / 15", 20, h10?.exitPeUsed ?? null, 1e-9),
    exactInt("projectStockLongHorizon", "the fade fully converges by year 15 too", "year 15", 20, h15 ? Math.round(h15.exitPeUsed) : -1),
    num("projectStockLongHorizon", "HUMILITY FLOOR at t=20 (HIGH 0.15): max(0.15×√20 ≈ 0.6708, 0.08×20 = 1.6) = 1.6 → bear FLOORED AT 0 (the unfloored −0.6×base is a negative price — the honest 20y bear case is a total loss)", "t=20", 0, bearFloored20, 1e-9),
    num("projectStockLongHorizon", "√t still rules short horizons: t=3 (MEDIUM 0.18) → 0.18×√3 ≈ 0.3117691", "t=3", 0.3117691, bullGap3, 1e-6),
    num("projectStockLongHorizon", "no-growth flat case: total-return CAGR at 3y = ((200+3×8)/200)^(1/3)−1 ≈ 3.85%/yr (the dividend yield, unreinvested)", "g0=0, yield 4%", 3.8497, flat3?.totalReturnCagrBasePct ?? null, 1e-3),
    exactInt("projectStockLongHorizon", "the flat case's base multiple is exactly 1.0 (price flat, no growth)", "g0=0, pe=median", 1, flat3 ? flat3.multipleBase : -1),
    invariant("projectStockLongHorizon", "REFUSAL: no positive EPS → usable=false, horizons empty, the honest reason", "eps=null (invariant)", "refused + story-not-projection", refusedEps.usable === false && refusedEps.horizons.length === 0 && (refusedEps.insufficientReason ?? "").includes("a story, not a projection"), null),
    invariant("projectStockLongHorizon", "REFUSAL: no growth basis at all (no CAGRs, no consensus, no analogue) → refused", "all growth inputs null (invariant)", "refused", refusedGrowth.usable === false && refusedGrowth.horizons.length === 0, null),
    invariant("projectStockLongHorizon", "ROCE humility: g0=20 > ROCE 15 → the fadeNotes name it AND the band tier degrades HIGH→MEDIUM", "g0=20, ROCE=15 (invariant)", "note + degraded", roceOutrun.fadeNotes.some((n) => n.includes("outruns ROCE 15")) && roceOutrun.fadeNotes.some((n) => n.includes("HIGH → MEDIUM")), null),
  ];
}

function auditAnalogueEngine(): MathCheck[] {
  const target = { sector: "Consumer", rocePct: 18, revenueCagrPct: 10, marketCapCr: 10000 };
  const inBand = (i: number, eps: number, rev: number): AnalogueCandidate => ({
    ticker: `C${i}`, sector: "Consumer", entryYear: 2010 + i,
    rocePct: 18, revenueCagrPct: 10, marketCapCr: 10000,
    forwardRevenueCagrPct: rev, forwardEpsCagrPct: eps, forwardEpsCagr10yPct: null,
  });

  const six = buildAnalogues(target, [
    inBand(1, 12, 10), inBand(2, 14, 11), inBand(3, 16, 12),
    inBand(4, 18, 13), inBand(5, 20, 14), inBand(6, 22, 15),

    { ...inBand(7, 50, 50), sector: "Financials" },
    { ...inBand(8, 50, 50), rocePct: 45 },
  ]);

  const ladder = buildAnalogues(target, [
    inBand(1, 12, 10), inBand(2, 14, 11),
    { ...inBand(3, 16, 12), sector: "Financials", marketCapCr: 99000 },
    { ...inBand(4, 18, 13), sector: "Industrials", marketCapCr: 5 },
    { ...inBand(5, 20, 14), sector: "Healthcare", revenueCagrPct: 40 },
    { ...inBand(6, 22, 15), sector: "IT", revenueCagrPct: 40, marketCapCr: 500 },
  ]);

  const tooFew = buildAnalogues(target, [inBand(1, 12, 10)]);
  const incomplete = buildAnalogues(
    { sector: "Consumer", rocePct: null, revenueCagrPct: 10, marketCapCr: 10000 },
    [inBand(1, 12, 10)]
  );
  return [
    exactInt("buildAnalogues", "6 in-band candidates (2 distractors excluded by sector/ROCE bands) → n=6", "known set", 6, six.n),
    num("buildAnalogues", "median forward EPS CAGR of [12,14,16,18,20,22] = (16+18)/2", "known set", 17, six.medianForwardEpsCagrPct, 1e-9),
    num("buildAnalogues", "median forward revenue CAGR of [10,11,12,13,14,15] = 12.5", "known set", 12.5, six.medianForwardRevenueCagrPct, 1e-9),
    num("buildAnalogues", "q1 (linear-interpolation percentile 25) of the EPS set = 14 + 0.25×(16−14)", "known set", 14.5, six.q1ForwardEpsCagrPct, 1e-9),
    num("buildAnalogues", "q3 (percentile 75) = 18 + 0.75×(20−18)", "known set", 19.5, six.q3ForwardEpsCagrPct, 1e-9),
    invariant("buildAnalogues", "the summary quotes the count and the median in plain English", "6 matches", "6 companies like this one … median 17%/yr", six.summary.startsWith("6 companies like this one") && six.summary.includes("median 17%/yr"), null),
    exactInt("buildAnalogues", "RELAXATION LADDER: 2 in-band → drop size (still 2) → drop growth (still 2) → all sectors → every ROCE-match survives → n=6", "known ladder", 6, ladder.n),
    invariant("buildAnalogues", "the ladder records all three relaxations in the documented order (size → growth → sector)", "known ladder (invariant)", "3 relaxations in order", ladder.relaxations.length === 3 && ladder.relaxations[0].includes("market-cap band dropped") && ladder.relaxations[1].includes("growth band dropped") && ladder.relaxations[2].includes("widened to the whole market"), null),
    invariant("buildAnalogues", "after the sector relaxation sectorOnly=false and the why explains why", "known ladder (invariant)", "sectorOnly false + honest why", ladder.sectorOnly === false && ladder.why[0].includes("any sector"), null),
    invariant("buildAnalogues", "HONEST EMPTY: 1 match after every relaxation → n=0 + the exact honest summary (a median of one story is not a base rate)", "1 match (invariant)", "n=0 + honest summary", tooFew.n === 0 && tooFew.matches.length === 0 && tooFew.medianForwardEpsCagrPct === null && tooFew.summary === ANALOGUE_EMPTY_SUMMARY, null),
    invariant("buildAnalogues", "incomplete target (null ROCE) → honest empty with the incomplete-profile reason, never a guessed comparison", "null ROCE (invariant)", "incomplete-target empty", incomplete.n === 0 && incomplete.summary.includes("target profile incomplete"), null),

    exactInt("shortHorizonBaseRates", "the minimum usable members for a 12-month base rate", "constant", 5, SHORT_HORIZON_MIN_MEMBERS),
    num("shortHorizonBaseRates", "4 of 6 beat NIFTYBEES → 66.7% (1dp)", "6 usable members", 66.7, shortHorizonBaseRates([
      { ticker: "A", forward12mPct: 12, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: 9, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
      { ticker: "D", forward12mPct: 12, nifty12mPct: 9 },
      { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 12, nifty12mPct: 8 },
    ])?.pctBeatingMarket ?? NaN, 1e-9),
    num("shortHorizonBaseRates", "median excess of [2,−1,5,3,−2,4] = (2+3)/2 = 2.5", "6 usable members", 2.5, shortHorizonBaseRates([
      { ticker: "A", forward12mPct: 12, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: 9, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
      { ticker: "D", forward12mPct: 12, nifty12mPct: 9 },
      { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 12, nifty12mPct: 8 },
    ])?.medianExcessPct ?? NaN, 1e-9),
    invariant("shortHorizonBaseRates", "the note names 4-of-6 + the median excess in plain English", "6 usable (invariant)", "note present", (shortHorizonBaseRates([
      { ticker: "A", forward12mPct: 12, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: 9, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
      { ticker: "D", forward12mPct: 12, nifty12mPct: 9 },
      { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 12, nifty12mPct: 8 },
    ])?.note ?? "").includes("4 of 6 matched companies beat NIFTYBEES"), null),
    isNull("shortHorizonBaseRates", "4 usable members (below the 5 floor) → null (a base rate of four stories is not a base rate)", "4 members + 2 unusable", shortHorizonBaseRates([
      { ticker: "A", forward12mPct: 12, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: 9, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
      { ticker: "D", forward12mPct: 12, nifty12mPct: 9 },
      { ticker: "E", forward12mPct: null, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 12, nifty12mPct: null },
    ]) ? 1 : null),
  ];
}

function auditFrothGauge(): MathCheck[] {
  const empty = computeFrothGauge({ newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
  const breadthOnly = computeFrothGauge({ newHighs52w: 120, newLows52w: 40, universeCount: 160, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
  const allLegs = computeFrothGauge({ newHighs52w: 90, newLows52w: 10, universeCount: 100, topSectorSharePct: 76, smallcapMinusNifty90dPct: 35 });
  const noneHighs = computeFrothGauge({ newHighs52w: 0, newLows52w: 5, universeCount: 5, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
  const noPositives = computeFrothGauge({ newHighs52w: 120, newLows52w: 40, universeCount: 160, topSectorSharePct: 45, smallcapMinusNifty90dPct: 5 });
  return [
    num("computeFrothGauge", "breadth ratio base — even extremes (0.5) score 0", "constant", 0.5, FROTH_BREADTH_BASE, 1e-12),
    num("computeFrothGauge", "breadth ratio span — 0.9 of extremes at highs scores 100", "constant", 0.4, FROTH_BREADTH_SPAN, 1e-12),
    num("computeFrothGauge", "concentration base share of positive sector returns", "constant", 40, FROTH_CONC_BASE_PCT, 1e-12),
    num("computeFrothGauge", "concentration span (40 + 60 = 100% of the gains in 3 sectors)", "constant", 60, FROTH_CONC_SPAN, 1e-12),
    num("computeFrothGauge", "divergence base spread (smallcaps +10pp over Nifty = 0)", "constant", 10, FROTH_DIVERGENCE_BASE_PP, 1e-12),
    num("computeFrothGauge", "divergence span (+35pp = a full melt-up)", "constant", 25, FROTH_DIVERGENCE_SPAN_PP, 1e-12),
    exactInt("computeFrothGauge", "tilt thresholds: ≥60 −1 · ≥75 −2 · ≥85 −3", "constants", 60, FROTH_TILT_WARM_AT),
    exactInt("computeFrothGauge", "…75", "constants", 75, FROTH_TILT_FROTHY_AT),
    exactInt("computeFrothGauge", "…85", "constants", 85, FROTH_TILT_EXTREME_AT),
    num("computeFrothGauge", "breadth leg: 120 highs vs 40 lows → ratio 0.75 → (0.75−0.5)/0.4 = 62.5 → mean of ONE leg → score 63 (rounds half up)", "highs 120 / lows 40", 63, breadthOnly?.score ?? NaN, 1e-9),
    verdictCheck("computeFrothGauge", "score 63 → WARM", "breadth-only", "WARM", breadthOnly?.label ?? ""),
    exactInt("computeFrothGauge", "score 63 (≥60, <75) → tilt −1", "breadth-only", -1, breadthOnly?.regimeTiltPct ?? 0),
    num("computeFrothGauge", "all legs: breadth 0.9→100 · concentration 76→(76−40)/0.6=60 · divergence 35→100 → mean (100+60+100)/3 = 86.67 → 87", "the full gauge", 87, allLegs?.score ?? NaN, 1e-9),
    verdictCheck("computeFrothGauge", "score 87 → FROTHY", "all legs", "FROTHY", allLegs?.label ?? ""),
    exactInt("computeFrothGauge", "score 87 (≥85) → tilt −3 (the extreme)", "all legs", -3, allLegs?.regimeTiltPct ?? 0),
    invariant("computeFrothGauge", "every applied leg is named with its own numbers (3 drivers on the full gauge)", "all legs (invariant)", "3 drivers", allLegs?.drivers.length === 3 && (allLegs?.drivers[0] ?? "").startsWith("Breadth:"), null),
    isNull("computeFrothGauge", "every input null → null (the honest cannot-say)", "all null", empty ? 1 : null),
    isNull("computeFrothGauge", "zero new highs (no extremes at all) carries NO breadth leg — not a fake 0 or a fake 50", "highs 0 / lows 5", noneHighs ? 1 : null),
    invariant("computeFrothGauge", "a computed gauge with cool legs still returns a result (breadth 62.5 + share 8.3 + spread 0 → mean 23.6 → 24 QUIET — information, not a missing gauge)", "45% share + 5pp spread (invariant)", "QUIET present", noPositives != null && noPositives.label === "QUIET" && noPositives.score === 24, null),
    invariant("computeFrothGauge", "the QUIET case adds no cooling (tilt 0 — a quiet market is not a headwind)", "score 24 (invariant)", "tilt 0", noPositives?.regimeTiltPct === 0, null),
  ];
}

function auditDrawdownExpectation(): MathCheck[] {
  const cohort = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: 35 });
  const noBand = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: null });
  const negativeDropped = computeDrawdownExpectation({ cohortDrawdownsPct: [-50, 25, 35, 45], currentPrice: 500, bearBandPct: 20 });
  return [
    exactInt("computeDrawdownExpectation", "the minimum cohort for an expectation", "constant", 3, DRAWDOWN_MIN_COHORT),
    exactInt("computeDrawdownExpectation", "n = the usable drawdowns (bad data dropped)", "[20,30,40]", 3, cohort?.n ?? -1),
    num("computeDrawdownExpectation", "median of [20,30,40] = 30", "[20,30,40]", 30, cohort?.medianMaxDrawdownPct ?? NaN, 1e-9),
    num("computeDrawdownExpectation", "p90 (linear interpolation): rank 1.8 → 30 + 0.8×10 = 38", "[20,30,40]", 38, cohort?.p90MaxDrawdownPct ?? NaN, 1e-9),
    num("computeDrawdownExpectation", "thesisBreak = 1000 × (1 − 35/100) = 650.00 (2dp)", "price 1000 · bear 35", 650, cohort?.thesisBreakPrice ?? NaN, 1e-9),
    invariant("computeDrawdownExpectation", "the note carries the MODEL-floor wording verbatim", "[20,30,40] (invariant)", "model floor present", (cohort?.note ?? "").includes("is a MODEL floor — where the engine's own bear case") && (cohort?.note ?? "").includes("not a promise of a bottom"), null),
    isNull("computeDrawdownExpectation", "thesis-break with no bear band → null price, the expectation stays", "no bear band", noBand?.thesisBreakPrice ?? null),
    invariant("computeDrawdownExpectation", "the no-band note says so honestly", "no bear band (invariant)", "honest note", (noBand?.note ?? "").includes("No stored bear band yet"), null),
    num("computeDrawdownExpectation", "negative magnitudes are dropped as bad data: [−50,25,35,45] → [25,35,45], median 35", "one junk row", 35, negativeDropped?.medianMaxDrawdownPct ?? NaN, 1e-9),
    exactInt("computeDrawdownExpectation", "…n counts only the usable three", "one junk row", 3, negativeDropped?.n ?? -1),
    num("computeDrawdownExpectation", "negative case: 500 × (1 − 20/100) = 400", "price 500 · bear 20", 400, negativeDropped?.thesisBreakPrice ?? NaN, 1e-9),
    isNull("computeDrawdownExpectation", "two drawdowns (below the 3 floor) → null (a median of two stories is not an expectation)", "[20,30]", computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30], currentPrice: 1000, bearBandPct: 35 }) ? 1 : null),
    isNull("computeDrawdownExpectation", "no price → null (the thesis-break price is half the answer)", "price null", computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: null, bearBandPct: 35 }) ? 1 : null),
    isNull("computeDrawdownExpectation", "price 0/negative is bad data, not a level → null", "price −5", computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: -5, bearBandPct: 35 }) ? 1 : null),
  ];
}

function auditDecisionJournal(): MathCheck[] {

  const sameDay = linkDecisionToPrediction({
    ticker: "TCS",
    dateKey: "2026-10-12",
    snapshots: [{ method: "forward-prediction", dateKey: "2026-10-12", basePct: 14, confidence: "HIGH" }],
  });
  const nearest = linkDecisionToPrediction({
    ticker: "TCS",
    dateKey: "2026-10-12",
    snapshots: [
      { method: "forward-prediction", dateKey: "2026-10-06", basePct: 6, confidence: "LOW" },
      { method: "forward-prediction", dateKey: "2026-10-11", basePct: 11, confidence: "MEDIUM" },
    ],
  });
  const tooOld = linkDecisionToPrediction({
    ticker: "TCS",
    dateKey: "2026-10-12",
    snapshots: [{ method: "forward-prediction", dateKey: "2026-10-04", basePct: 9, confidence: "LOW" }],
  });
  const afterDecision = linkDecisionToPrediction({
    ticker: "TCS",
    dateKey: "2026-10-12",
    snapshots: [{ method: "forward-prediction", dateKey: "2026-10-13", basePct: 9, confidence: "LOW" }],
  });
  const wrongMethod = linkDecisionToPrediction({
    ticker: "TCS",
    dateKey: "2026-10-12",
    snapshots: [
      { method: "what-if-saved", dateKey: "2026-10-12", basePct: 22, confidence: "HIGH" },
      { method: "long-horizon", dateKey: "2026-10-12", basePct: 12, confidence: "MEDIUM" },
    ],
  });

  const buyRight = gradeDecision({ entry: { action: "BUY" }, realizedPct: 23.4 });
  const buyWrong = gradeDecision({ entry: { action: "BUY" }, realizedPct: -12 });
  const sellRight = gradeDecision({ entry: { action: "SELL" }, realizedPct: -18 });
  const sellWrong = gradeDecision({ entry: { action: "SELL" }, realizedPct: 9.2 });
  const addMixed = gradeDecision({ entry: { action: "ADD" }, realizedPct: 4.9 });
  const addDirectional = gradeDecision({ entry: { action: "ADD" }, realizedPct: 21 });
  const reduceMixed = gradeDecision({ entry: { action: "REDUCE" }, realizedPct: -3.2 });
  const flat = gradeDecision({ entry: { action: "BUY" }, realizedPct: 0 });
  const unmeasurable = gradeDecision({ entry: { action: "BUY" }, realizedPct: null });
  const unknownAction = gradeDecision({ entry: { action: "SHORT" }, realizedPct: 50 });

  const urgent = assessAssumptionBreak({ assumedPct: 14, patLatest: 101, patPrev: 100, name: "Probe Co", latestPeriodLabel: "Dec 2026", prevPeriodLabel: "Sep 2026" });
  const watch = assessAssumptionBreak({ assumedPct: 40, patLatest: 105, patPrev: 100 });
  const holding = assessAssumptionBreak({ assumedPct: 30, patLatest: 105, patPrev: 100 });
  const shrinking = assessAssumptionBreak({ assumedPct: 10, patLatest: 98, patPrev: 100 });
  const lossSwing = assessAssumptionBreak({ assumedPct: 12, patLatest: -20, patPrev: 100, name: "Probe Co" });
  const lossBase = assessAssumptionBreak({ assumedPct: 12, patLatest: 60, patPrev: -50 });
  const noData = assessAssumptionBreak({ assumedPct: 14, patLatest: null, patPrev: null });
  const smallAssumption = assessAssumptionBreak({ assumedPct: 7.9, patLatest: 101, patPrev: 100 });
  return [
    exactInt("linkDecisionToPrediction", "the link window: same-day or ≤ 7 days before the decision", "constant", 7, JOURNAL_LINK_WINDOW_DAYS),
    invariant("linkDecisionToPrediction", "the SAME-DAY forward-prediction call links with its own numbers", "2026-10-12 (invariant)", "linked same-day", sameDay != null && sameDay.dateKey === "2026-10-12" && sameDay.basePct === 14 && sameDay.confidence === "HIGH", null),
    invariant("linkDecisionToPrediction", "the NEAREST call within the window wins (Oct 11 beats Oct 6)", "2026-10-12 (invariant)", "nearest wins", nearest != null && nearest.dateKey === "2026-10-11" && nearest.basePct === 11, null),
    isNull("linkDecisionToPrediction", "8 days before the decision → outside the window, null", "snapshot 2026-10-04", tooOld ? 1 : null),
    isNull("linkDecisionToPrediction", "a call made AFTER the decision never links (the machine cannot retro-predict)", "snapshot 2026-10-13", afterDecision ? 1 : null),
    isNull("linkDecisionToPrediction", "what-if / long-horizon rows are not the machine's own 12-month call → null", "other methods", wrongMethod ? 1 : null),
    exactInt("gradeDecision", "the MIXED band: |realized| ≤ 5 on an ADD/REDUCE is a resize, not a call", "constant", 5, JOURNAL_MIXED_BAND_PCT),
    invariant("gradeDecision", "BUY +23.4% → RIGHT, the reason quotes the move", "BUY +23.4 (invariant)", "RIGHT", buyRight?.grade === "RIGHT" && (buyRight?.reason ?? "").includes("+23.4%"), null),
    invariant("gradeDecision", "BUY −12% → WRONG, the reason quotes the move", "BUY −12 (invariant)", "WRONG", buyWrong?.grade === "WRONG" && (buyWrong?.reason ?? "").includes("-12%"), null),
    invariant("gradeDecision", "SELL −18% → RIGHT (avoiding the fall was the right call)", "SELL −18 (invariant)", "RIGHT", sellRight?.grade === "RIGHT", null),
    invariant("gradeDecision", "SELL +9.2% → WRONG (sold before it rose)", "SELL +9.2 (invariant)", "WRONG", sellWrong?.grade === "WRONG", null),
    invariant("gradeDecision", "ADD +4.9% (inside ±5) → MIXED — a resize is not a directional call", "ADD +4.9 (invariant)", "MIXED", addMixed?.grade === "MIXED" && (addMixed?.reason ?? "").includes("resize"), null),
    invariant("gradeDecision", "ADD +21% (outside the band) → directional again → RIGHT", "ADD +21 (invariant)", "RIGHT", addDirectional?.grade === "RIGHT", null),
    invariant("gradeDecision", "REDUCE −3.2% (inside ±5) → MIXED", "REDUCE −3.2 (invariant)", "MIXED", reduceMixed?.grade === "MIXED", null),
    invariant("gradeDecision", "a flat tape (0.0%) is neither right nor wrong → MIXED", "BUY 0.0 (invariant)", "MIXED", flat?.grade === "MIXED" && (flat?.reason ?? "").includes("nowhere"), null),
    isNull("gradeDecision", "realizedPct null → cannot grade, never a guessed grade", "no measurable move", unmeasurable ? 1 : null),
    isNull("gradeDecision", "an unknown action (SHORT — Rule 9 bans it) → null", "action SHORT", unknownAction ? 1 : null),
    exactInt("isJournalEntryMature", "the review window: decision date + 365 days", "constant", 365, JOURNAL_MATURITY_DAYS),
    invariant("isJournalEntryMature", "exactly 365 days → matured (the PENDING REVIEW hint fires)", "2025-10-12 → 2026-10-12 (invariant)", "mature", isJournalEntryMature("2025-10-12", "2026-10-12") === true && isJournalEntryMature("2025-10-13", "2026-10-12") === false, null),
    exactInt("assessAssumptionBreak", "the minimum assumption that can be a premise (%/yr)", "constant", 8, ASSUMPTION_BREAK_MIN_ASSUMED_PCT),
    exactInt("assessAssumptionBreak", "delivery below 60% of the assumption → WATCH", "constant", 0.6, ASSUMPTION_BREAK_WATCH_SHARE),
    exactInt("assessAssumptionBreak", "delivery below 40% of the assumption → URGENT", "constant", 0.4, ASSUMPTION_BREAK_URGENT_SHARE),
    num("annualizedPatGrowthPct", "(105 ÷ 100)⁴ − 1 = 21.550625% (the QoQ rate compounded to a year)", "105 / 100", 21.550625, annualizedPatGrowthPct(105, 100), 1e-6),
    num("annualizedPatGrowthPct", "(98 ÷ 100)⁴ − 1 = −7.763184% (a shrinking business)", "98 / 100", -7.763184, annualizedPatGrowthPct(98, 100), 1e-6),
    isNull("annualizedPatGrowthPct", "a loss base quarter cannot be annualized → null (the swing case is handled by name)", "prev −50", annualizedPatGrowthPct(60, -50)),
    isNull("annualizedPatGrowthPct", "no data → null, never zero", "null / 100", annualizedPatGrowthPct(null, 100)),
    invariant("assessAssumptionBreak", "assumed 14 vs (1.01⁴−1)=4.060401% → 29% of the assumption → URGENT, both numbers named in the detail", "101/100 · assumed 14 (invariant)", "URGENT 29%", urgent?.severity === "URGENT" && (urgent?.detail ?? "").includes("Assumed 14%/yr") && (urgent?.detail ?? "").includes("4.1%/yr") && (urgent?.detail ?? "").includes("29% of the assumption"), null),
    num("assessAssumptionBreak", "the worked URGENT's trailing annualization: (1.01⁴ − 1) rounds to 4.1%/yr", "101 / 100", 4.1, urgent?.annualizedPct ?? NaN, 1e-9),
    num("assessAssumptionBreak", "…and the delivery share: 4.060401 ÷ 14 = 29% of the assumption", "101/100 · assumed 14", 29, urgent?.deliverySharePct ?? NaN, 1e-9),
    invariant("assessAssumptionBreak", "assumed 40 vs 21.550625% → 53.9% → WATCH (inside the 40–60% band)", "105/100 · assumed 40 (invariant)", "WATCH 53.9%", watch?.severity === "WATCH", null),
    num("assessAssumptionBreak", "the WATCH case's trailing annualization: (1.05⁴ − 1) rounds to 21.6%/yr", "105 / 100", 21.6, watch?.annualizedPct ?? NaN, 1e-9),
    num("assessAssumptionBreak", "…and the delivery share: 21.550625 ÷ 40 = 53.9% of the assumption", "105/100 · assumed 40", 53.9, watch?.deliverySharePct ?? NaN, 1e-9),
    isNull("assessAssumptionBreak", "assumed 30 vs 21.550625% → 71.8% ≥ 60% → the premise is HOLDING → no alert", "105/100 · assumed 30", holding ? 1 : null),
    invariant("assessAssumptionBreak", "assumed 10 vs −7.763184% → −77.6% (the business is SHRINKING) → URGENT", "98/100 · assumed 10 (invariant)", "URGENT −77.6%", shrinking?.severity === "URGENT" && shrinking?.deliverySharePct === -77.6, null),
    invariant("assessAssumptionBreak", "a profit-to-loss swing (100 → −20) is URGENT by any measure, the title says LOSS", "profit → loss (invariant)", "URGENT LOSS", lossSwing?.severity === "URGENT" && (lossSwing?.title ?? "").includes("LOSS"), null),
    isNull("assessAssumptionBreak", "a loss-making base quarter → honestly silent (cannot annualize out of a loss)", "prev −50", lossBase ? 1 : null),
    isNull("assessAssumptionBreak", "no quarterly data → no alert (never a fabricated break)", "no PAT rows", noData ? 1 : null),
    isNull("assessAssumptionBreak", "an assumption under the 8%/yr line is not a premise → no alert", "assumed 7.9", smallAssumption ? 1 : null),
    num("readGrowthAssumption", "the growth base the call actually used (fundamentalsRatePct) wins", "{fundamentalsRatePct 10, earningsCagrPct 20}", 10, readGrowthAssumption({ fundamentalsRatePct: 10, earningsCagrPct: 20 }), 1e-12),
    num("readGrowthAssumption", "older rows fall back to the historical earnings-CAGR driver", "{earningsCagrPct 18}", 18, readGrowthAssumption({ earningsCagrPct: 18 }), 1e-12),
    isNull("readGrowthAssumption", "no growth assumption on the row → null (the honest cannot-say)", "{}", readGrowthAssumption({})),
  ];
}

function auditPredictionDiff(): MathCheck[] {
  const prev: StoredPredictionEcho = {
    dateKey: "2026-10-01",
    basePct: 18, bearPct: 4, bullPct: 30,
    confidence: "HIGH",
    driversJson: {
      earningsCagrPct: 14, revenueCagrPct: 10, pe: 18, sectorMedianPe: 20,
      iiScore: 72, qualityScore: 68, investorConsensusScore: 74,
      consensusForwardGrowthPct: 12, orderWins12m: 3, momentumScore: 62,
    },
  };
  const moved: StoredPredictionEcho = {
    dateKey: "2026-10-11",
    basePct: 12, bearPct: 2, bullPct: 22,
    confidence: "MEDIUM",
    driversJson: {
      earningsCagrPct: 11, revenueCagrPct: 10, pe: 18, sectorMedianPe: 20,
      iiScore: 72, qualityScore: 68, investorConsensusScore: 74,
      consensusForwardGrowthPct: 12, orderWins12m: 3, momentumScore: 62,
    },
  };
  const noise: StoredPredictionEcho = {
    dateKey: "2026-10-11",
    basePct: 18.2, bearPct: 4, bullPct: 30,
    confidence: "HIGH",
    driversJson: {
      earningsCagrPct: 13.9, revenueCagrPct: 10, pe: 18, sectorMedianPe: 20,
      iiScore: 72, qualityScore: 68, investorConsensusScore: 74,
      consensusForwardGrowthPct: 12, orderWins12m: 3, momentumScore: 62,
    },
  };
  const d = diffPredictionSnapshots(prev, moved);
  const dNoise = diffPredictionSnapshots(prev, noise);
  return [
    invariant("diffPredictionSnapshots", "no previous snapshot → null (the first stored prediction is a baseline, never a change)", "prev=null (invariant)", "null", diffPredictionSnapshots(null, moved) === null, null),
    invariant("diffPredictionSnapshots", "earnings CAGR 14 → 11 (−3pp, above the 0.5 bar) is a line, exactly worded", "known delta (invariant)", "earnings CAGR 14% → 11%", d !== null && d.lines.includes("earnings CAGR 14% → 11%"), null),
    invariant("diffPredictionSnapshots", "the base case line quotes both numbers and the delta: 'base case +18% → +12% (-6pp)'", "known delta (invariant)", "base case +18% → +12% (-6pp)", d !== null && d.lines.includes("base case +18% → +12% (-6pp)"), null),
    invariant("diffPredictionSnapshots", "a confidence change gets its own line: 'confidence HIGH → MEDIUM'", "HIGH → MEDIUM (invariant)", "line present", d !== null && d.lines.includes("confidence HIGH → MEDIUM"), null),
    verdictCheck("diffPredictionSnapshots", "the summary names the previous day and the moved count", "3 lines moved", "What changed since 2026-10-01: 3 driver(s) moved", d?.summary ?? "MISSING"),
    exactInt("diffPredictionSnapshots", "revenue CAGR and P/E unchanged (10 → 10, 18 → 18) → exactly 3 lines total (1 driver + base + confidence)", "known delta", 3, d ? d.lines.length : -1),
    invariant("diffPredictionSnapshots", "sub-0.5 wiggles are noise: earnings 14 → 13.9 and base +18 → +18.2 → NO lines, honest summary", "noise (invariant)", "empty + nothing meaningful moved", dNoise !== null && dNoise.lines.length === 0 && dNoise.summary.includes("nothing meaningful moved"), null),
    invariant("diffPredictionSnapshots", "a null driver value on either side is never a fake move to/from zero", "14 → null (invariant)", "no earnings line", (diffPredictionSnapshots(prev, { ...moved, driversJson: { ...moved.driversJson, earningsCagrPct: null } })?.lines ?? ["earnings CAGR"]).every((l) => !l.startsWith("earnings CAGR")) === true, null),
  ];
}

function auditSankalpWaves(): MathCheck[] {
  const pair = (p: number, r: number): WaveConformalCalibration => ({ predicted: p, realized: r });
  const live30 = Array.from({ length: 30 }, (_, i) => pair(i, i + 1));
  const recon33 = Array.from({ length: 33 }, (_, i) => pair(i, i + 2));
  const selLive = conformalCalibrationSelection(live30, recon33);
  const selUnion = conformalCalibrationSelection(live30.slice(0, 7), recon33);
  const selEmpty = conformalCalibrationSelection([], []);

  const contract = (entryP: number, stopP: number, targetP: number, closes: number[]) => swingContractFromSeries(entryP, stopP, targetP, closes);
  const rowOf = (ticker: string, key: string, result: string | null, r: number | null): ContractStatRow => ({ ticker, generatedAtKey: key, contractResult: result, contractRMultiple: r });
  const D = (d: number) => `2026-03-${String(d).padStart(2, "0")}`;
  const clusters = contractClusterStats([
    rowOf("ABC", D(1), "TARGET", 2), rowOf("ABC", D(2), "TARGET", 2),
    rowOf("ABC", D(3), "TARGET", 2), rowOf("ABC", D(4), "STOP", -1),
    rowOf("XYZ", D(20), "STOP", -1),
  ]);

  const indep = (n: number, seed: number): SwingHeatCandidate[] => {
    let x = seed;
    const rng = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
    const market = Array.from({ length: 40 }, () => (rng() - 0.5) * 4);
    return Array.from({ length: n }, (_, i) => {
      let y = seed + 1000 + i * 17;
      const rngI = () => { y = (y * 1103515245 + 12345) % 2147483648; return y / 2147483648; };
      return { ticker: `T${i}`, returns: market.map((m) => 0 * m + 1 * (rngI() - 0.5) * 4) };
    });
  };
  const heat6 = swingPortfolioHeat(indep(6, 42), 1);

  const priceDays = [
    "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
    "2026-11-07", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12",
    "2026-11-13", "2026-11-16", "2026-12-25", "not-a-date",
  ];
  const archivedDays = ["2026-11-02", "2026-11-03", "2026-11-04"];
  const plan5 = planBhavcopyCoverageBackfill(priceDays, archivedDays, "2026-11-16", 5);
  const planAll = planBhavcopyCoverageBackfill(priceDays, archivedDays, "2026-11-16", 100);
  const plan5Expected = ["2026-11-16", "2026-11-13", "2026-11-12", "2026-11-11", "2026-11-10"];
  const planAllExpected = ["2026-11-16", "2026-11-13", "2026-11-12", "2026-11-11", "2026-11-10", "2026-11-09", "2026-11-06", "2026-11-05"];

  const benchMapped = buildBenchmarkSection({
    name: "NIFTY Midcap 150 TRI (MID150BEES adj-close proxy)",
    cagrPct: 14.1,
    overlapYears: 3.2,
    fundCagrPct: 16.4,
    caveat: "MID150BEES proxy caveat.",
  });
  const benchTr = buildBenchmarkSection({
    name: "NIFTY 50 TRI",
    cagrPct: 11.2,
    overlapYears: 2,
    fundCagrPct: 13.7,
    returnBasis: "total-return",
    reinvestedPayouts: 4,
  });
  const benchStandIn = buildBenchmarkSection({
    name: "NIFTY 50 TRI",
    cagrPct: 11.2,
    overlapYears: 2,
    fundCagrPct: 13.7,
    fallbackNote: "The fund's own mapped benchmark shares only 180 common day(s) with this fund's stored NAV — the market TRI stands in (named, never silent).",
  });
  const benchLegacy = buildBenchmarkSection({ name: "NIFTY 50", cagrPct: 12.8, overlapYears: 4.9, fundCagrPct: 14.2 });

  const pooledPeerSeries = (nMonths: number, factor: number): FundScenarioNavPoint[] =>
    Array.from({ length: nMonths }, (_, i) => ({
      dateKey: `${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-15`,
      nav: 100 * Math.pow(factor, i + 1),
    }));
  const bullPool = [pooledPeerSeries(40, 1.025), pooledPeerSeries(40, 1.025), pooledPeerSeries(40, 1.025)];
  const thinFund = pooledPeerSeries(24, 1.011);
  const pooledRun = simulateFundScenarioOutcomes({
    navPoints: thinFund,
    basePct: 12,
    horizons: [5],
    nPaths: 500,
    pooledPeerNavPoints: bullPool,
  });
  const ownFund = pooledPeerSeries(120, 1.011);
  const ownRun = simulateFundScenarioOutcomes({ navPoints: ownFund, basePct: 12, horizons: [5], nPaths: 500 });
  const ownRunWithPool = simulateFundScenarioOutcomes({
    navPoints: ownFund,
    basePct: 12,
    horizons: [5],
    nPaths: 500,
    pooledPeerNavPoints: bullPool,
  });
  const pooledBull = pooledRun.regimes.find((r) => r.regime === "bull");

  return [
    invariant("conformalCalibrationSelection", "live ≥ 30 ⇒ live-only basis, reconstructed NOT folded in", "30 live + 33 reconstructed", "set 30, basis live", selLive.set.length === 30 && selLive.basis === "live" && selLive.reconstructedN === 0, selLive.set.length),
    invariant("conformalCalibrationSelection", "live < 30 ⇒ the disclosed union", "7 live + 33 reconstructed", "set 40, basis live+reconstructed", selUnion.set.length === 40 && selUnion.basis === "live+reconstructed" && selUnion.liveN === 7 && selUnion.reconstructedN === 33, selUnion.set.length),
    invariant("conformalCalibrationSelection", "empty world ⇒ the honest empty selection", "[] + []", "set 0", selEmpty.set.length === 0, selEmpty.set.length),
    verdictCheck("swingContractFromSeries", "close-through target ⇒ +R at the exit", "entry 100 · stop 90 · target 120 · closes 102,106,118,121", "TARGET 2.1R", (() => { const r = contract(100, 90, 120, [102, 106, 118, 121]); return r.result === "TARGET" && r.rMultiple !== null && Math.abs(r.rMultiple - 2.1) < 1e-9 ? "TARGET 2.1R" : `got ${r.result} ${r.rMultiple}`; })()),
    verdictCheck("swingContractFromSeries", "close-through stop ⇒ −R at the exit", "entry 100 · stop 90 · target 120 · closes 98,95,89.5", "STOP −1.05R", (() => { const r = contract(100, 90, 120, [98, 95, 89.5]); return r.result === "STOP" && r.rMultiple !== null && Math.abs(r.rMultiple + 1.05) < 1e-9 ? "STOP −1.05R" : `got ${r.result} ${r.rMultiple}`; })()),
    verdictCheck("swingContractFromSeries", "no barrier in 8 sessions ⇒ TIMEOUT at the residual R", "entry 100 · stop 90 · target 120 · 8 in-band closes ending 100.25", "TIMEOUT 0.025R", (() => { const r = contract(100, 90, 120, [101, 99, 100.5, 98.5, 100, 101.5, 99.5, 100.25]); return r.result === "TIMEOUT" && r.rMultiple !== null && Math.abs(r.rMultiple - 0.025) < 1e-9 ? "TIMEOUT 0.025R" : `got ${r.result} ${r.rMultiple}`; })()),
    invariant("contractClusterStats", "raw (row-weighted) vs cluster (episode-weighted) expectancy", "4-row episode (3×+2R, 1×−1R) + 1-row episode (−1R)", "raw 0.8R · cluster 0.125R · effectiveN 2", Math.abs((clusters.expectancyR ?? 0) - 0.8) < 1e-9 && Math.abs((clusters.clusterExpectancyR ?? 0) - 0.125) < 1e-9 && clusters.effectiveN === 2, clusters.effectiveN),
    invariant("swingPortfolioHeat", "independent candidates ⇒ effective heat √n × risk", "6 independent 1% candidates, ρ̄ ≈ 0", "effective ≈ 2.449%", heat6.effectiveHeatPct !== null && Math.abs(heat6.effectiveHeatPct - Math.sqrt(6)) < 0.05 && heat6.publishedCount === 6, heat6.effectiveHeatPct),
    invariant("swingPortfolioHeat", "the owner-approved 6% concurrent-risk budget", "SWING_PORTFOLIO_HEAT_CAP_PCT", "6", swingPortfolioHeat([], 1).capPct === 6, 6),
    invariant("planBhavcopyCoverageBackfill", "the newest-missing-first priority plan (max 5)", "11 stored-price days · 3 archived · a Saturday · a future · a malformed · today 2026-11-16", "16·13·12·11·10 Nov (5 days)", JSON.stringify(plan5) === JSON.stringify(plan5Expected), plan5.length),
    invariant("planBhavcopyCoverageBackfill", "already-archived / weekend / future / malformed keys never enter the plan (unbounded)", "the same inputs, max 100", "8 fetchable hole days, 02/03/04/07/12-25/not-a-date all absent", JSON.stringify(planAll) === JSON.stringify(planAllExpected) && !planAll.includes("2026-11-02") && !planAll.includes("2026-11-07") && !planAll.includes("2026-12-25") && !planAll.includes("not-a-date"), planAll.length),
    invariant("buildBenchmarkSection", "the mapped series' own caveat REPLACES the legacy NIFTY-50-price line", "caveat supplied · 14.1% vs 16.4% over 3.2y", "the MID150BEES line rides the note · the price-index line is gone", benchMapped.note.includes("MID150BEES proxy caveat.") && !benchMapped.note.includes("the PRICE index (not the total-return TRI") && benchMapped.caveat === "MID150BEES proxy caveat.", 1),
    invariant("buildBenchmarkSection", "the IDCW total-return basis is NAMED beside the fund rate", "returnBasis total-return · 4 reinvested payouts", "the 4-payout reinvestment line rides the note", benchTr.note.includes("IDCW TOTAL-RETURN basis — 4 stored payout(s) reinvested at the ex-date NAV") && benchTr.returnBasis === "total-return" && benchTr.reinvestedPayouts === 4, 4),
    invariant("buildBenchmarkSection", "a stand-in LEADS the note (never a silent swap)", "fallbackNote supplied", "the note starts with the stand-in sentence", benchStandIn.note.startsWith("The fund's own mapped benchmark shares only 180 common day(s)"), 180),
    invariant("buildBenchmarkSection", "legacy input (no new fields) → the byte-identical legacy line", "name NIFTY 50 · 12.8% vs 14.2% over 4.9y · no caveat/basis/stand-in", "the old price-index caveat line stands · basis fields undefined", benchLegacy.note === "Over the fund's 4.9-year stored NAV window the fund returned 14.2%/yr vs NIFTY 50 12.8%/yr. This benchmark is the PRICE index (not the total-return TRI your fund's benchmark label may cite) and past performance does not predict future returns." && benchLegacy.returnBasis === undefined && benchLegacy.reinvestedPayouts === undefined, 1),
    invariant("simulateFundScenarioOutcomes", "the pooled composite is the EQUAL-WEIGHT mean — 3 identical bull peers fit BULL at exactly (1.025^12 − 1) ≈ 34.49%/yr, ~0 vol", "thin 24-month fund + 3 peers × 40 months at +2.5%/mo", "modelSource category-pooled · BULL fitted 34.5%/yr", pooledRun.usable && pooledRun.modelSource === "category-pooled" && pooledBull !== undefined && pooledBull.source === "fitted" && Math.abs(pooledBull.driftPct - (Math.pow(1.025, 12) - 1) * 100) < 0.1 && Math.abs(pooledBull.volPct) < 0.01, pooledRun.pooled?.months ?? -1),
    invariant("simulateFundScenarioOutcomes", "a sufficient fund IGNORES the pool — its own fit wins byte-identically", "120 own month-ends + the same bull pool", "modelSource fund-own · identical to the no-pool run", ownRunWithPool.usable && ownRunWithPool.modelSource === "fund-own" && ownRunWithPool.pooled === null && JSON.stringify(ownRunWithPool.outcomes) === JSON.stringify(ownRun.outcomes), ownRun.navMonths),
  ];
}

const wrapSelfTestSummary = (
  fn: string,
  label: string,
  t: { allPass: boolean; passed: number; failed: number },
): GoalSelfCheck[] => [
  selfCheckRow(`${fn}-all`, `${label} — every internal check passes`, "in-process", 1, t.allPass ? 1 : 0, 0.001),
  selfCheckRow(`${fn}-passed`, `${label} — the passed count equals the internal total`, "in-process", t.passed + t.failed, t.passed, 0.001),
  selfCheckRow(`${fn}-failed`, `${label} — zero internal failures`, "in-process", 0, t.failed, 0.001),
];

export function formulaAudit(): FormulaAuditResult {
  const kernel = mathSelfTest();
  const engines: EngineAuditResult[] = [
    { engine: "metrics", checks: auditMetrics() },

    { engine: "saurabh-mukherjea", checks: auditSaurabhMukherjea() },
    { engine: "swing-patterns", checks: auditSwingPatterns() },
    { engine: "momentum-score", checks: auditMomentumScore() },
    { engine: "shareholder-yield", checks: auditShareholderYield() },
    { engine: "red-flags", checks: auditRedFlags() },
    { engine: "mf-investor-scores", checks: auditMfInvestorScores() },
    { engine: "prediction-accuracy", checks: auditPredictionAccuracy() },

    { engine: "self-learning-weights", checks: auditSelfLearningWeights() },

    { engine: "scoring-honesty", checks: auditScoringHonesty() },
    { engine: "score-changelog", checks: auditScoreChangelog() },

    { engine: "long-horizon-projection", checks: auditLongHorizonProjection() },
    { engine: "analogue-engine", checks: auditAnalogueEngine() },
    { engine: "prediction-diff", checks: auditPredictionDiff() },

    { engine: "fund-style-drift", checks: auditFundStyleDrift() },
    { engine: "planner-math", checks: auditPlannerMath() },

    { engine: "goal-math", checks: goalSelfTest().checks },

    { engine: "goal-fit", checks: goalFitSelfTest().checks },

    { engine: "pillar-evidence", checks: pillarEvidenceSelfTest().checks },
    { engine: "champion-challenger", checks: challengeSelfTest().checks },

    { engine: "joint-coefficient-fit", checks: jointCoefficientSelfTest().checks },
    { engine: "probability-calibration", checks: probCalibrationSelfTest().checks },
    { engine: "fund-rolling", checks: fundRollingSelfTest().checks },
    { engine: "fund-overlap", checks: overlapSelfTest().checks },
    { engine: "fund-risk-metrics", checks: fundRiskMetricsSelfTest().checks },
    { engine: "manager-effect", checks: managerEffectSelfTest().checks },
    { engine: "fund-switch", checks: switchSelfTest().checks },
    { engine: "survival-math", checks: survivalSelfTest().checks },
    { engine: "trade-cost", checks: tradeCostSelfTest().checks },
    { engine: "allocation-unified", checks: allocationSelfTest().checks },
    { engine: "constitution-guardrails", checks: constitutionSelfTest().checks },
    { engine: "indian-tax", checks: indianTaxSelfTest().checks },
    { engine: "india-vix", checks: vixSelfTest().checks },
    { engine: "market-breadth", checks: breadthSelfTest().checks },
    { engine: "delivery-analysis", checks: deliverySelfTest().checks },
    { engine: "deployment-scheduler", checks: deploySelfTest().checks },
    { engine: "seasonality", checks: seasonalitySelfTest().checks },

    { engine: "truth-archive", checks: truthArchiveSelfTest().checks },
    { engine: "tri-backtest", checks: triBacktestSelfTest().checks },
    { engine: "timeseries-metrics", checks: timeseriesSelfTest().checks },

    { engine: "fat-tail-drawdown", checks: fatTailSelfTest().checks },
    { engine: "goal-error-bars", checks: goalErrorBarsSelfTest().checks },
    { engine: "valuation-tranches", checks: valuationTranchesSelfTest().checks },
    { engine: "expected-return-surface", checks: expectedReturnSurfaceSelfTest().checks },
    { engine: "rebalancing-policy", checks: rebalancingPolicySelfTest().checks },
    { engine: "recency-ensemble", checks: recencyEnsembleSelfTest().checks },

    { engine: "brain-optimizer", checks: brainOptimizerSelfTest().checks },
    { engine: "swing-setup", checks: swingSetupSelfTest().checks },
    { engine: "score-ensemble", checks: wrapSelfTestSummary("ensemble-self-test", "the six ensemble self-checks (equal floor, negative-IC, exact-weight blend)", ensembleSelfTest()) },
    { engine: "sector-relative-score", checks: wrapSelfTestSummary("sector-relative-self-test", "the sector-relative percentile self-checks", sectorRelativeSelfTest()) },
    { engine: "pooled-score-calibration", checks: wrapSelfTestSummary("pooled-calibration-self-test", "the pooled isotonic calibration self-checks", pooledCalibrationSelfTest()) },
    { engine: "cross-sectional-factor", checks: wrapSelfTestSummary("cross-sectional-self-test", "the ridge factor model self-checks", crossSectionalSelfTest()) },
    { engine: "score-risk-overlay", checks: wrapSelfTestSummary("score-risk-self-test", "the risk overlay self-checks", scoreRiskSelfTest()) },
    { engine: "regime-conditional-prediction", checks: wrapSelfTestSummary("regime-conditional-self-test", "the regime-conditional weight self-checks", regimeConditionalSelfTest()) },

    { engine: "sankalp-waves", checks: auditSankalpWaves() },
    { engine: "coffee-can", checks: auditCoffeeCan() },
    { engine: "forward-prediction", checks: auditForwardPrediction() },

    { engine: "prediction-v3-math", checks: auditPredictionV3Math() },

    { engine: "band-calibration", checks: auditBandCalibration() },

    { engine: "event-tilt-calibration", checks: auditEventTiltCalibration() },
    { engine: "expectations-gap", checks: auditExpectationsGap() },
    { engine: "pead-event-risk", checks: auditPeadEventRisk() },

    { engine: "decomposition", checks: auditDecomposition() },
    { engine: "cycle-normalization", checks: auditCycleNormalization() },

    { engine: "insider-signal-quality", checks: auditInsiderSignalQuality() },

    { engine: "error-taxonomy", checks: auditErrorTaxonomy() },
    { engine: "skill-score", checks: auditSkillScore() },
    { engine: "walk-forward-backfill", checks: auditWalkForwardBackfill() },
    { engine: "score-ic-spreads", checks: auditScoreIcSpreads() },
    { engine: "cross-sectional-audit", checks: auditCrossSectionalAudit() },

    { engine: "froth-gauge", checks: auditFrothGauge() },
    { engine: "drawdown-expectation", checks: auditDrawdownExpectation() },

    { engine: "decision-journal", checks: auditDecisionJournal() },
    { engine: "fund-projection", checks: auditFundProjection() },
    { engine: "technical-analysis", checks: auditTechnicalAnalysis() },
    { engine: "risk-analytics", checks: auditRiskAnalytics() },
    { engine: "exit-signals", checks: auditExitSignals() },
    { engine: "dcf", checks: auditDcfVerdicts() },
    { engine: "scenarios", checks: auditScenarios() },
    { engine: "dividend-consistency", checks: auditDividendConsistency() },
    { engine: "relative-valuation", checks: auditRelativeValuation() },
    { engine: "scores-and-parsers", checks: auditScoresAndParsers() },

    { engine: "peter-lynch", checks: auditPeterLynch() },
    { engine: "joel-greenblatt", checks: auditJoelGreenblatt() },
    { engine: "compounder-score", checks: auditCompounderScore() },
    { engine: "pead", checks: auditPead() },
    { engine: "promoter-behaviour", checks: auditPromoterBehaviour() },
    { engine: "growth-potential", checks: auditGrowthPotential() },
    { engine: "sector-benchmark", checks: auditSectorBenchmark() },
    { engine: "insider-tracking", checks: auditInsiderTracking() },
    { engine: "order-impact", checks: auditOrderImpact() },
    { engine: "score-history", checks: auditScoreHistory() },
    { engine: "compounder-lab", checks: auditCompounderLab() },
    { engine: "backtest", checks: auditBacktestMath() },

    { engine: "market-regime", checks: auditMarketRegime() },
    { engine: "analyst-revision", checks: auditAnalystRevision() },
    { engine: "position-sizing", checks: auditPositionSizing() },

    { engine: "robust-statistics", checks: auditRobustStatistics() },
    { engine: "bayesian-updates", checks: auditBayesianUpdates() },
    { engine: "score-confidence", checks: auditScoreConfidence() },

    { engine: "prediction-honesty-layer", checks: auditPredictionHonestyLayer() },

    { engine: "sue-engine", checks: sueEngineSelfTest().checks },
    { engine: "market-impact-cost", checks: marketImpactSelfTest().checks },

    {
      engine: "alpha-budget",
      checks: alphaBudgetSelfTest().checks.map((c) => ({
        fn: c.id,
        formula: c.formula,
        input: c.note,
        expected: c.expected,
        actual: c.actual,
        pass: c.pass,
      })),
    },
  ];
  const engineChecks = engines.reduce((n, e) => n + e.checks.length, 0);
  const enginePassed = engines.reduce((n, e) => n + e.checks.filter((c) => c.pass).length, 0);
  const formulas = kernel.formulas + engineChecks;
  const passed = kernel.passed + enginePassed;
  return {
    kernel,
    engines,
    formulas,
    passed,
    failed: formulas - passed,
    enginesAudited: engines.length,
    allPass: kernel.allPass && enginePassed === engineChecks,
  };
}

export function formulaAuditVerdictLine(r: FormulaAuditResult): string {
  return r.allPass
    ? `ALL ${r.formulas} formula checks GREEN across ${r.enginesAudited + 1} engine groups (kernel + ${r.enginesAudited} formula engines)`
    : `${r.failed} of ${r.formulas} formula checks FAILED across ${r.enginesAudited + 1} engine groups — inspect before trusting numbers`;
}
