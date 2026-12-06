export type CompanyType = "industrial" | "financial";

export interface DataProvenance {

  source: string;

  asOf: string;

  methodology: string;

  confidence: "verified" | "illustrative";

  rowRef?: string;
}

export interface YearlyFinancials {
  fiscalYear: string;
  year: number;
  reportingDate?: string | null;

  revenue?: number | null;
  ebitda?: number | null;
  ebit?: number | null;
  otherIncome?: number | null;
  exceptionalItems?: number | null;
  interestExpense?: number | null;
  tax?: number | null;
  pat?: number | null;
  eps?: number | null;

  cfo?: number | null;
  capex?: number | null;
  fcf?: number | null;

  equity?: number | null;
  totalDebt?: number | null;
  cash?: number | null;
  shares?: number | null;
  receivables?: number | null;
  inventory?: number | null;
  goodwill?: number | null;

  currentAssets?: number | null;
  currentLiabilities?: number | null;
  totalAssets?: number | null;
  grossProfit?: number | null;

  histPe?: number | null;
  histPb?: number | null;

  promoterHolding?: number | null;
  promoterPledge?: number | null;

  promoterRemunerationCr?: number | null;

  kmpTotalPayCr?: number | null;
  dividendPerShare?: number | null;
  auditor?: string | null;
  auditorQualification?: string | null;
  relatedPartyShare?: number | null;

  nimPct?: number | null;
  gnpaPct?: number | null;
  nnpaPct?: number | null;
  creditCostPct?: number | null;
  crarPct?: number | null;
  casaPct?: number | null;
  provisionCoveragePct?: number | null;
  loanBook?: number | null;
  deposits?: number | null;
  costOfFundsPct?: number | null;
  employeeCostPct?: number | null;
  clientTopPct?: number | null;

  depreciation?: number | null;
  fixedAssets?: number | null;
  grossBlock?: number | null;
  accumulatedDepreciation?: number | null;
  totalLiabilities?: number | null;
  otherCostPct?: number | null;
  materialCostPct?: number | null;
  manufacturingCostPct?: number | null;
  tradePayables?: number | null;
  shortTermDebt?: number | null;
  longTermDebt?: number | null;

  cwip?: number | null;

  researchSpend?: number | null;
}

export interface CompanyProfile {
  id: string;
  ticker: string;
  name: string;
  exchanges: string;
  sector: string;
  industry: string;
  companyType: CompanyType;
  listingYear?: number | null;
  marketCapCr?: number | null;
  price?: number | null;
  description: string;
  businessOverview: string;
  moatNotes: string;
  managementNotes: string;
  riskNotes: string;
  moatScore: number | null;

  w52High?: number | null;
  w52Low?: number | null;

  guidanceDirection?: string | null;
  guidanceSummary?: string | null;
  guidanceGrowthPct?: number | null;

  transcriptSummary?: string | null;
  transcriptTone?: string | null;
  lastAuditor?: string | null;
  auditorChangedRecent?: boolean | null;
  dataProvenance: DataProvenance;
}

export interface ScoreComponent {
  key: string;
  label: string;
  score: number;

  rawScore?: number;
  max: number;

  why: string;

  evidence: string[];

  missing?: string[];
}

export interface ScoreResult {
  total: number;
  grade: "Excellent" | "Good" | "Average" | "Weak" | "Poor";
  summary: string;
  components: ScoreComponent[];
  missingData: string[];

  confidence?: import("./score-confidence").ScoreConfidenceResult;
}

export type CoffeeCanStatus =
  | "SAURABH MUKHERJEA PASS"
  | "NEAR PASS"
  | "FAIL"
  | "INSUFFICIENT DATA";

export interface CoffeeCanYearResult {
  fiscalYear: string;
  year: number;
  revenue?: number | null;
  revenueGrowthPct?: number | null;
  rocePct?: number | null;

  capitalEmployed?: number | null;
  growthPass: boolean | null;
  rocePass: boolean | null;
  overallPass: boolean | null;
  note?: string;
}

export interface CoffeeCanResult {
  status: CoffeeCanStatus;
  yearsTested: number;
  yearsPassed: number;
  yearsFailed: number;
  yearsMissing: number;

  strictYearByYear: true;
  revenueGrowthThresholdPct: 10;
  roceThresholdPct: 15;
  years: CoffeeCanYearResult[];
  summary: string;
  methodology: string;

  stats?: {
    revenueCagr10y?: number | null;
    averageRoce?: number | null;
    medianRoce?: number | null;
    minimumRoce?: number | null;
    maximumRoce?: number | null;
    minimumRevenueGrowthPct?: number | null;
    returnMetricName: "ROCE" | "ROE";
  };
}

export type RedFlagSeverity = "high" | "medium" | "low";

export interface RedFlag {
  key: string;
  rule: string;
  severity: RedFlagSeverity;

  message: string;
  evidence: string[];
  yearsAffected: string[];
}

export interface RedFlagReport {
  flags: RedFlag[];
  highCount: number;
  mediumCount: number;
  lowCount: number;
  cleanCount: number;
  checkedRules: number;

  insufficientCount: number;
}

export interface ValuationMultiple {
  name: string;
  value: number | null;
  sectorMedian?: number | null;
  interpretation?: string;
  unavailableReason?: string;
}

export interface ValuationAssessment {
  multiples: ValuationMultiple[];
  intrinsicValuePerShare?: number | null;
  intrinsicValuePerShareRange?: [number, number] | null;
  marginOfSafetyPct?: number | null;
  method: string;
  assumptions: string[];
  industryNotes: string;
  verdict:
    | "Potentially undervalued"
    | "Reasonably valued"
    | "Richly valued"
    | "Cannot assess";
  why: string;
}

export interface ComputedYearMetrics {
  fiscalYear: string;
  year: number;
  revenue?: number | null;
  revenueGrowthPct?: number | null;
  pat?: number | null;
  patGrowthPct?: number | null;
  eps?: number | null;
  epsGrowthPct?: number | null;
  grossMarginPct?: number | null;
  ebitdaMarginPct?: number | null;
  ebitMarginPct?: number | null;
  netMarginPct?: number | null;
  fcfMarginPct?: number | null;
  roePct?: number | null;
  rocePct?: number | null;
  roicPct?: number | null;
  roaPct?: number | null;
  currentRatio?: number | null;
  quickRatio?: number | null;
  cfoToPat?: number | null;
  fcf?: number | null;
  fcfYieldPct?: number | null;
  debtToEquity?: number | null;
  netDebtToEbitda?: number | null;
  interestCoverage?: number | null;
  costOfDebtPct?: number | null;
  promoterHolding?: number | null;
  promoterPledge?: number | null;
  dividendPayoutPct?: number | null;
  workingCapitalDays?: number | null;
  notes?: string[];
}

export interface ScreenerRow {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  industry: string;
  companyType: CompanyType;
  marketCapCr?: number | null;

  revenueCagr3y?: number | null;
  revenueCagr5y?: number | null;
  revenueCagr10y?: number | null;
  epsCagr3y?: number | null;
  epsCagr5y?: number | null;
  epsCagr10y?: number | null;
  patCagr3y?: number | null;
  patCagr5y?: number | null;
  patCagr10y?: number | null;
  fcfCagr3y?: number | null;
  fcfCagr5y?: number | null;

  roe?: number | null;
  roce?: number | null;
  roic?: number | null;
  ebitdaMargin?: number | null;
  ebitMargin?: number | null;
  cfoToPat?: number | null;

  debtToEquity?: number | null;
  netDebtToEbitda?: number | null;
  interestCoverage?: number | null;

  promoterHolding?: number | null;
  promoterPledge?: number | null;

  pe?: number | null;
  evEbitda?: number | null;
  pFcf?: number | null;
  fcfYield?: number | null;

  iiScore: number | null;

  iiScoreFloor: number | null;
  bqScore: number | null;
  coffeeCan: CoffeeCanStatus;
  coffeeCanYearsPassed: number | null;
  coffeeCanYearsTested: number | null;
  redFlagHigh: number;
  redFlagTotal: number;
}

export interface StockDetail {
  profile: CompanyProfile;
  financials: YearlyFinancials[];
  computed: ComputedYearMetrics[];
  growth: {
    revenueCagr3y?: number | null;
    revenueCagr5y?: number | null;
    revenueCagr10y?: number | null;
    epsCagr3y?: number | null;
    epsCagr5y?: number | null;
    epsCagr10y?: number | null;
    patCagr3y?: number | null;
    patCagr5y?: number | null;
    patCagr10y?: number | null;
    fcfCagr3y?: number | null;
    fcfCagr5y?: number | null;
    fcfCagr10y?: number | null;
    latestRevenue?: number | null;
    latestPat?: number | null;
    latestFcf?: number | null;
    profitableYears: number;
    totalYears: number;
    notes: string[];
  };
  coffeeCan: CoffeeCanResult;
  intelligentInvestor: ScoreResult;
  businessQuality: ScoreResult;
  redFlags: RedFlagReport;
  valuation: ValuationAssessment;

  moatDecay?: import("./moat-decay").MoatDecayResult | null;
  management: {
    promoterHoldingLatest?: number | null;
    promoterHoldingChange5y?: number | null;
    pledgeLatest?: number | null;
    dilutionCagr5y?: number | null;
    dividendYears: number;
    dividendPayoutAvg?: number | null;
    auditorLatest?: string | null;
    auditorQualificationLatest?: string | null;
    notes: string[];
  };
}

export interface NumericFilter {
  min?: number;
  max?: number;
}

export interface ScreenFilters {
  sectors?: string[];
  industries?: string[];
  companyType?: CompanyType;
  exchanges?: string[];
  marketCapCr?: NumericFilter;
  revenueCagr3y?: NumericFilter;
  revenueCagr5y?: NumericFilter;
  revenueCagr10y?: NumericFilter;
  epsCagr3y?: NumericFilter;
  epsCagr5y?: NumericFilter;
  epsCagr10y?: NumericFilter;
  patCagr3y?: NumericFilter;
  patCagr5y?: NumericFilter;
  patCagr10y?: NumericFilter;
  fcfCagr3y?: NumericFilter;
  fcfCagr5y?: NumericFilter;
  roe?: NumericFilter;
  roce?: NumericFilter;
  roic?: NumericFilter;
  ebitdaMargin?: NumericFilter;
  ebitMargin?: NumericFilter;
  cfoToPat?: NumericFilter;
  debtToEquity?: NumericFilter;
  netDebtToEbitda?: NumericFilter;
  interestCoverage?: NumericFilter;
  promoterHolding?: NumericFilter;
  promoterPledge?: NumericFilter;
  pe?: NumericFilter;
  evEbitda?: NumericFilter;
  pFcf?: NumericFilter;
  fcfYield?: NumericFilter;
  iiScore?: NumericFilter;
  bqScore?: NumericFilter;
  coffeeCanPassOnly?: boolean;
  maxRedFlagHigh?: number;
  search?: string;
}

export interface ScreenResponse {
  rows: ScreenerRow[];
  totalUniverse: number;
  matched: number;
  appliedFilterSummary: string[];
}

export interface PeerRow {
  ticker: string;
  name: string;
  pe?: number | null;
  evEbitda?: number | null;
  pb?: number | null;
  fcfYield?: number | null;

  outlier?: boolean;
}

export interface RelativeValuation {
  currentPe?: number | null;
  medianPe5y?: number | null;
  medianPe10y?: number | null;
  peVs5yPct?: number | null;
  peVs10yPct?: number | null;
  currentPb?: number | null;
  medianPb5y?: number | null;
  medianPb10y?: number | null;
  pbVs5yPct?: number | null;
  pbVs10yPct?: number | null;
  evEbitda?: number | null;
  pFcf?: number | null;
  fcfYieldPct?: number | null;
  sectorMedianPe?: number | null;
  sectorMedianEvEbitda?: number | null;
  sectorMedianPb?: number | null;

  peVsSectorRobustZ?: number | null;

  pbVsSectorRobustZ?: number | null;
  peers: PeerRow[];
  interpretation: string;
  notes: string[];
}

export type DcfScenarioName = "bear" | "base" | "bull";

export interface DcfInputs {

  growthPct: number;

  ebitMarginPct: number;

  taxRatePct: number;

  reinvestmentPct: number;

  waccPct: number;

  terminalGrowthPct: number;

  projectionYears: number;
}

export interface DcfScenarioSpec {
  name: DcfScenarioName;
  label: string;
  inputs: DcfInputs;
  rationale: string;
}

export interface DcfYearRow {
  year: number;
  revenue: number | null;
  ebit: number | null;
  nopat: number;
  reinvestment: number;
  fcf: number;
  discountFactor: number;
  pvFcf: number;
}

export interface DcfResult {
  scenario: DcfScenarioName;
  inputs: DcfInputs;
  baseRevenue: number | null;
  netDebt: number | null;
  rows: DcfYearRow[];
  pvExplicit: number;
  terminalValue: number;
  pvTerminal: number;
  enterpriseValue: number;
  equityValue: number;
  perShare: number | null;
  price: number | null;
  upsidePct: number | null;
  terminalImpliedEbitdaMultiple?: number | null;
  notes: string[];
}

export interface DcfBundle {
  financial: boolean;
  scenarios: DcfScenarioSpec[];
  results: Record<DcfScenarioName, DcfResult>;
  method: string;
  assumptions: string[];
  disclaimer: string;
  inputsEditable: string[];
}

export interface ReverseDcfResult {
  price: number | null;
  marketCapCr: number | null;

  requiredGrowthPct: number | null;

  impliedRevenueGrowthPct?: number | null;

  impliedFcfGrowthPct?: number | null;

  impliedTerminalMarginPct?: number | null;

  requiredTerminalMultiple: number | null;

  deliveredRevenueCagr10y?: number | null;
  deliveredRevenueCagr5y?: number | null;
  deliveredFcfCagr5y?: number | null;
  deliveredEpsCagr10y?: number | null;
  assumptions: string[];
  impliedAssumptions: string[];

  justification?: string;
  verdict: "Priced for unrealistic growth" | "Priced for excellence" | "Priced in line with history" | "Price implies decline" | "Cannot assess";
  why: string;
}

export interface MarginOfSafetyAssessment {
  conservativePerShare: number | null;
  basePerShare: number | null;
  bullPerShare: number | null;
  earningsPowerPerShare: number | null;
  price: number | null;
  mosConservativePct: number | null;
  mosBasePct: number | null;
  mosBullPct: number | null;
  uncertaintyHigh: boolean;
  uncertaintyWhy: string;
  verdict: "Wide margin of safety" | "Fair margin of safety" | "Thin or negative margin" | "Cannot assess";
  why: string;
}

export interface LabInputs {
  investmentAmount: number;
  epsCagrPct: number;
  revenueCagrPct: number;
  fcfCagrPct: number;
  terminalPe: number;
  dividendYieldPct: number;
  holdingYears: number;
}

export interface LabYearRow {
  year: number;
  eps: number;
  priceAtPe: number;
  dividendPerShare: number;
  cumulativeDividendPerShare: number;
}

export interface LabScenarioResult {
  label: string;
  inputs: LabInputs;
  futureEps: number | null;
  futureEstimatedPrice: number | null;
  dividendsTotal: number | null;
  finalValue: number | null;
  multiple: number | null;
  cagrPct: number | null;
  rows: LabYearRow[];
}

export interface LabSensitivity {
  epsCagrValues: number[];
  terminalPeValues: number[];

  cagr: number[][];
  note: string;
}

export interface CompounderLabResult {
  currentEps: number | null;
  currentPrice: number | null;
  currentPe: number | null;
  scenarios: LabScenarioResult[];
  sensitivity: LabSensitivity;
  disclaimers: string[];
}

export interface ReturnDecomposition {
  holdingYears: number;
  epsCagrPct: number | null;
  dividendYieldPct: number | null;
  currentPe: number | null;
  terminalPe: number | null;
  earningsGrowthComponentPct: number;
  dividendComponentPct: number;
  valuationComponentPct: number;
  interactionPct: number;
  totalScenarioReturnCagrPct: number;
  note: string;
}

export type Classification =
  | "Exceptional Compounder"
  | "Quality Compounder"
  | "Saurabh Mukherjea Candidate"
  | "Quality at Reasonable Price"
  | "Value Opportunity"
  | "Watchlist"
  | "High Risk"
  | "Insufficient Data";

export interface FinalReport {
  businessQuality: number | null;
  financialQuality: number | null;
  growthQuality: number | null;
  management: number | null;
  coffeeCanScore: number | null;
  defensiveStrengthScore: number | null;
  compounderScore: number | null;
  valuationVerdict: "Cheap" | "Fair" | "Expensive" | "Cannot assess";
  marginOfSafetyPct: number | null;
  majorRisks: string[];
  thesis: string;
  thesisBreakers: string[];
  classification: Classification;
  classificationWhy: string;
  disclaimer: string;

  valuationStage?: ValuationStage;
  valuationStageWhy?: string;
  ruleSummary?: RuleSummaryLine[];
  hardGates?: HardGateReport;
  strictModesPassed?: StrictMode[];
  longTermInvestmentScore?: number | null;
}

export interface ComparisonMetricRow {
  key: string;
  metric: string;
  better: "high" | "low" | null;
  values: (number | string | null)[];
  note?: string;
}

export interface ComparisonResult {
  companies: { id: string; ticker: string; name: string; sector: string; companyType: CompanyType }[];
  rows: ComparisonMetricRow[];
  headline: string;
  narrative: string[];
  notes: string[];

  rebalancingBonus?: CompareRebalancingBonus | null;
}

export interface CompareRebalancingBonus {

  assets: Array<{ name: string; weightPct: number; annualVolPct: number }>;

  nWeeksAligned: number;

  result: import("./rebalancing-bonus").RebalancingBonus;
}

export type ThesisStatus =
  | "THESIS STRENGTHENED"
  | "THESIS UNCHANGED"
  | "THESIS WEAKENING"
  | "THESIS BROKEN"
  | "INSUFFICIENT DATA";

export type ThesisDirection = "strengthened" | "unchanged" | "weakened" | "broken" | "unavailable";

export interface ThesisFactor {
  label: string;
  value: string;
  direction: ThesisDirection;
  why: string;
}

export interface ThesisReviewResult {
  status: ThesisStatus;
  factors: ThesisFactor[];
  strengthened: number;
  weakened: number;
  broken: number;
  summary: string;
  priceNote: string;
}

export interface StockDetail {
  compounder?: ScoreResult;
  relativeValuation?: RelativeValuation;
  dcf?: DcfBundle;
  reverseDcf?: ReverseDcfResult;
  marginOfSafety?: MarginOfSafetyAssessment;
  returnDecomposition?: ReturnDecomposition;
  finalReport?: FinalReport;
  ruleReport?: RuleReport;

  ranker?: RankerResult;
  rankerFacts?: import("./rules/ranker").RankerFacts;
  valuationStage?: ValuationStageAssessment;
  thesisBreakers?: ThesisBreakerReport;
  compoundingTest?: CompoundingTest;
}

export interface ScreenerRow {
  compounderScore?: number | null;
  classification?: Classification | null;
  marginOfSafetyPct?: number | null;
  valuationVerdict?: "Cheap" | "Fair" | "Expensive" | "Cannot assess" | null;
  peVs5yPct?: number | null;
  pbVs5yPct?: number | null;

  defensiveVerdict?: "PASS" | "NEAR PASS" | "FAIL" | "DATA GAP" | null;

  strictModesPassed?: StrictMode[];
  longTermScore?: number | null;
  ruleModeScorePct?: number | null;
  hardGateCount?: number;
  valuationStage?: ValuationStage | null;
  sectorEngine?: { key: string; title: string; verdict: string } | null;
  exchanges?: string | null;
  historyYears?: number | null;

  fatalFlaw?: { capApplied: boolean; cappedScore: number | null; reason: string | null } | null;
}

export interface ScreenFilters {
  compounderScore?: NumericFilter;
  classification?: string[];
  marginOfSafetyPct?: NumericFilter;
  peVs5yPct?: NumericFilter;
  pbVs5yPct?: NumericFilter;

  strictMode?: StrictMode;
  minHistoryYears?: number;
  noHardGates?: boolean;
  market?: "ALL" | "NSE" | "BSE";
  longTermScore?: NumericFilter;
}

export type RuleStatus = "PASS" | "FAIL" | "NOT APPLICABLE" | "DATA UNAVAILABLE";

export interface RuleResult {

  ruleId: string;
  ruleName: string;

  engine: string;

  formula: string;

  inputs: string[];

  threshold: string;

  thresholdValue?: number | null;

  actual: string;

  actualValue?: number | null;
  status: RuleStatus;

  reason: string;

  dataPeriod: string;

  dataSource: string;

  cite?: string;

  soft?: number | null;
}

export interface RuleGroup {
  key: string;
  engine: string;
  title: string;

  methodology: string;

  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
  verdictWhy: string;
  rules: RuleResult[];
  counts: { passed: number; failed: number; notApplicable: number; dataUnavailable: number };
}

export interface RuleReportSummary {
  totalRules: number;
  passed: number;
  failed: number;
  notApplicable: number;
  dataUnavailable: number;
  coffeeCan: CoffeeCanStatus;
  compounderProfile: "COMPOUNDER PROFILE" | "PARTIAL PROFILE" | "NOT A COMPOUNDER" | "INSUFFICIENT DATA";
  financialStrength: "STRONG" | "ADEQUATE" | "WEAK" | "NOT ASSESSABLE (FINANCIAL)";
  earningsQuality: "HIGH" | "ACCEPTABLE" | "LOW" | "NOT ASSESSABLE";

  categories: CategoryPass[];
  management: "STRONG" | "ACCEPTABLE" | "WEAK" | "NOT ASSESSABLE";
  competitiveAdvantage: "WIDE" | "NARROW" | "ERODING" | "NOT ASSESSABLE";
  cashFlow: "STRONG" | "ADEQUATE" | "WEAK" | "NOT ASSESSABLE";
  marginOfSafety: "WIDE" | "ADEQUATE" | "NONE" | "NOT ASSESSABLE";
  risk: "LOW" | "ELEVATED" | "HIGH" | "CRITICAL" | "NOT ASSESSABLE";

  sectorEngine: { key: string; title: string; verdict: string } | null;

  banner: string;
}

export interface RuleReport {

  version: string;

  determinismNote: string;
  groups: RuleGroup[];
  summary: RuleReportSummary;

  configUsed: Record<string, unknown>;
}

export type StrictMode =
  | "STRICT DEFENSIVE"
  | "STRICT SAURABH MUKHERJEA"
  | "QUALITY COMPOUNDER"
  | "VALUE + QUALITY";

export type ValuationStage =
  | "CHEAP"
  | "REASONABLE"
  | "FULLY VALUED"
  | "EXPENSIVE"
  | "EXTREMELY EXPENSIVE"
  | "CANNOT ASSESS";

export interface ValuationStageEvidence {
  method: string;
  verdict: string;

  vote: number | null;
  note: string;
}

export interface ValuationStageAssessment {
  stage: ValuationStage;
  netVote: number | null;
  maxVote: number;
  methodsAvailable: number;
  methodsTotal: number;
  disagreement: boolean;
  disagreementWhy: string;
  evidence: ValuationStageEvidence[];
  why: string;
  ladder: string;
}

export interface CategoryPass {
  key: string;
  letter: string;
  title: string;
  passed: number;
  failed: number;
  testable: number;
  passPct: number | null;

  passPctExReturnsOnCapital?: number | null;
  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
}

export type HardGateKey =
  | "severe-accounting-warning"
  | "unsustainable-debt"
  | "persistent-negative-cash-flow"
  | "major-governance-warning"
  | "severe-earnings-deterioration";

export interface HardGate {
  key: HardGateKey;
  name: string;
  formula: string;
  evidence: string[];
  triggered: boolean;
  why: string;
}

export interface HardGateReport {
  anyTriggered: boolean;
  triggeredCount: number;
  gates: HardGate[];
  effect: string;
}

export interface RankerWeights {
  businessQuality: number;
  growth: number;
  roceRoic: number;
  financialStrength: number;
  cashFlow: number;
  management: number;
  valuation: number;
}

export interface ScorePillar {
  key: string;
  label: string;
  weightPct: number;
  pillarScore: number | null;
  contribution: number | null;
  how: string;
}

export interface RankerResult {
  mode: "RULE MODE" | "RANKING MODE";
  strictModesPassed: StrictMode[];
  longTermInvestmentScore: number | null;
  ruleModeScorePct: number | null;
  pillars: ScorePillar[];
  gates: HardGateReport;
  categoryPasses: CategoryPass[];
  gated: boolean;
  summary: string;
  weightsUsed: RankerWeights;

  marketRegimeUsed?: "calm" | "stressed" | null;

  roceRoicAnchorBandsUsed?: { lower: number; upper: number; n: number } | null;

  confidence?: import("./score-confidence").ScoreConfidenceResult | null;
}

export interface ThesisBreakerRule {
  ruleId: string;
  name: string;
  formula: string;
  threshold: string;
  current: string;
  currentValue?: number | null;
  status: "NOT TRIGGERED" | "WATCH" | "TRIGGERED" | "DATA UNAVAILABLE";
  why: string;
  dataPeriod: string;
}

export interface ThesisBreakerReport {
  breakers: ThesisBreakerRule[];
  triggered: number;
  watch: number;
  summary: string;
}

export interface CompoundingTestCell {
  epsCagrPct: number;
  terminalPe: number;
  futureEps: number | null;
  futurePrice: number | null;
  priceCagrPct: number | null;
  totalReturnX: number | null;
}

export interface CompoundingTestScenario {
  cagrPct: number;
  futureRevenue: number | null;
  impliedNetMarginAtEps: Record<string, number | null>;
}

export interface CompoundingTest {
  price: number | null;
  eps: number | null;
  dividendYieldPct: number | null;
  grid: CompoundingTestCell[];
  revenueScenarios: CompoundingTestScenario[];
  note: string;
}

export interface RuleSummaryLine {
  label: string;
  verdict: string;
  kind: "good" | "warn" | "bad" | "neutral";
  detail: string;
}

export interface BestStocksQuery {
  market?: "ALL" | "NSE" | "BSE";
  sector?: string | "ALL";
  minMarketCapCr?: number;
  minHistoryYears?: number;
  style?: StrictMode | "ANY";
  riskLevel?: "LOW" | "MODERATE" | "HIGH";
  mode?: "RULE" | "RANKING";
  weights?: Partial<RankerWeights>;
  limit?: number;
}

export interface BestStockRow {
  rank: number;
  id: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  defensive: string;
  coffeeCan: string;
  quality: string;
  financialStrength: string;
  valuation: string;
  valuationStage: ValuationStage;
  marginOfSafetyPct: number | null;
  majorRisks: string[];
  finalScore: number | null;
  finalScoreKind: "RANKING" | "RULE";
  gated: boolean;
  gates: string[];
  strictModesPassed: StrictMode[];
  longTermScore: number | null;
  classification: Classification;
  classificationWhy: string;
  categoryPasses: CategoryPass[];
  pillars: ScorePillar[];

  fatalFlaw?: { capApplied: boolean; cappedScore: number | null; reason: string | null } | null;
}

export interface OrderRecord {
  id: string;
  announcedOn: string;
  orderValueCr: number;
  customer: string;
  customerType: string;
  orderType: string;
  executionMonths: number | null;
  expectedCompletion: string | null;
  source: string;
  sourceRef: string | null;
  note: string | null;
  flaggedEstimate: boolean;
}

export interface OrderBookYearRecord {
  year: number;
  fiscalYear: string;
  orderBookCr: number;
  orderIntakeCr: number | null;
  source: string;
}

export type OrderSignificance =
  | "VERY SIGNIFICANT"
  | "SIGNIFICANT"
  | "MODERATE"
  | "SMALL"
  | "DATA UNAVAILABLE";

export interface OrderAssessment {
  id: string;
  announcedOn: string;
  orderValueCr: number;
  customer: string;
  customerType: string;
  orderType: string;
  executionMonths: number | null;
  expectedCompletion: string | null;
  source: string;
  sourceRef: string | null;
  note: string | null;
  flaggedEstimate: boolean;

  orderToRevenuePct: number | null;
  orderToMarketCapPct: number | null;
  orderToOrderBookPct: number | null;
  significance: OrderSignificance;
  significanceWhy: string;

  estimatedMarginPct: number | null;
  estimatedMarginNote: string;

  riskNotes: string[];
}

export interface OrderBookTrend {
  fiscalYear: string;
  year: number;
  orderBookCr: number;
  orderIntakeCr: number | null;
  growthPct: number | null;
  bookToRevenuePct: number | null;
  intakeToRevenuePct: number | null;
}

export interface OrderBookAnalysis {
  status: "ORDER-DRIVEN" | "NO ORDER DATA" | "NOT ORDER-DRIVEN BUSINESS";
  statusWhy: string;
  latestFiscalYear: string | null;
  orderBookCr: number | null;
  prevOrderBookCr: number | null;
  orderBookGrowthPct: number | null;
  orderBookCagrPct: number | null;
  revenueCr: number | null;
  obToRevenuePct: number | null;
  orderIntakeCr: number | null;
  intakeToRevenuePct: number | null;

  revenueVisibilityYears: number | null;
  trend: OrderBookTrend[];
  orders: OrderAssessment[];
  recent12mValueCr: number | null;
  recent12mCount: number;

  recentWindowEndsAt: string | null;
  largestOrder: OrderAssessment | null;

  customerConcentrationPct: number | null;
  topCustomers: { name: string; valueCr: number; sharePct: number }[];
  notes: string[];
}

export interface GrowthFactor {
  key: string;
  label: string;
  score: number;
  max: number;
  why: string;
  evidence: string[];

  basis: "MEASURED" | "ESTIMATE" | "QUALITATIVE INPUT" | "DATA UNAVAILABLE";
}

export interface GrowthPotentialResult {
  total: number;
  max: number;
  grade: "Strong" | "Solid" | "Moderate" | "Limited" | "Poor";
  summary: string;
  factors: GrowthFactor[];
  unavailableFactors: string[];
  note: string;
}

export interface PriceAnalysis {
  currentPrice: number | null;
  w52High: number | null;
  w52Low: number | null;
  positionIn52wkPct: number | null;
  marketCapCr: number | null;
  pe: number | null;
  pb: number | null;
  evEbitda: number | null;
  pFcf: number | null;
  fcfYieldPct: number | null;
  earningsYieldPct: number | null;
  histPe5yMedian: number | null;
  histPe10yMedian: number | null;
  peVs5yPct: number | null;
  sourceNote: string;
}

export interface ScenarioPoint {
  label: "Bear" | "Base" | "Bull";
  price: number | null;
  changePct: number | null;
  assumedEps: number | null;
  assumedPe: number | null;
  epsGrowthPct: number | null;
  formulaNote: string;
}

export interface ScenarioHorizon {
  horizon: "3-MONTH" | "6-MONTH";
  points: ScenarioPoint[];
}

export interface ScenarioAssumptions {

  epsGrowthPct: number;
  peBear: number;
  peBase: number;
  peBull: number;
}

export interface PriceScenarios {
  currentPrice: number | null;
  currentEps: number | null;
  label: "MODEL SCENARIO — NOT A PREDICTION";
  disclaimer: string;
  refusal: string | null;
  basis: string;
  defaults: ScenarioAssumptions;
  threeMonth: ScenarioHorizon;
  sixMonth: ScenarioHorizon;
  w52: { high: number | null; low: number | null; positionPct: number | null };
}

export interface StockCardScenarioStrip {
  horizon: "3-MONTH" | "6-MONTH";
  bear: number | null;
  base: number | null;
  bull: number | null;
}

export interface StockCard {
  ticker: string;
  name: string;
  sector: string;
  industry: string;
  price: number | null;
  marketCapCr: number | null;
  defensive: string;
  defensiveWhy: string;
  coffeeCan: string;
  coffeeCanWhy: string;
  financialQuality: number | null;
  businessQuality: number | null;
  growthPotential: number | null;
  orderBookCr: number | null;
  obToRevenuePct: number | null;
  valuation: string;
  valuationWhy: string;
  marginOfSafetyPct: number | null;
  threeMonth: StockCardScenarioStrip | null;
  sixMonth: StockCardScenarioStrip | null;
  majorRisks: string[];
  thesis: string;
  whyQualifies: string[];
  whyItMayFail: string[];
  strictModes: string[];
  disclaimer: string;
}

export type FrameworkSelection = "II" | "CC" | "II+CC" | "EITHER" | "ANY";

export interface ScreenFilters {
  framework?: FrameworkSelection;
}

export type CustomOperator = ">" | ">=" | "<" | "<=" | "=" | "!=" | "between";

export type CustomMetricKind = "numeric" | "enum";

export interface CustomMetricDef {
  key: string;
  label: string;
  group: string;
  kind: CustomMetricKind;
  unit?: string;

  values?: string[];

  hint?: string;
}

export interface CustomCondition {
  metric: string;
  op: CustomOperator | "is" | "is not";
  value?: number;
  value2?: number;
  enumValue?: string;
}

export type CustomNode =
  | { type: "condition"; condition: CustomCondition }
  | { type: "and"; children: CustomNode[] }
  | { type: "or"; children: CustomNode[] }
  | { type: "not"; child: CustomNode };

export interface CustomConditionEval {
  condition: CustomCondition;
  metricLabel: string;
  actual: string;
  pass: boolean | null;
}

export interface CustomScreenRow {
  row: ScreenerRow;
  matched: boolean;

  evaluations: CustomConditionEval[];
}

export interface CustomScreenResponse {
  rows: CustomScreenRow[];
  matched: number;
  totalUniverse: number;
  expression: string;
  note: string;
}

export type RankingList =
  | "BEST DEFENSIVE STRENGTH"
  | "BEST SAURABH MUKHERJEA"
  | "PASSING BOTH"
  | "BEST QUALITY + VALUE"
  | "BEST ORDER-BOOK OPPORTUNITIES"
  | "BEST GROWTH OPPORTUNITIES"
  | "BEST UNDERVALUED COMPOUNDERS"
  | "SANKALP GOALFIT"
  | "REQUIRING FURTHER RESEARCH";

export interface BestStocksQuery {

  ranking?: RankingList | "ANY";
}

export interface BestStockRow {
  ranking?: RankingList;

  listReason: string;

  failNote: string;
  orderBookCr: number | null;
  obToRevenuePct: number | null;
  growthPotential: number | null;

  goalFit?: {
    probPacePct: number | null;
    probPaceMethod: string | null;
    paceBand: string | null;
    inPaceBand: boolean | null;
    paceEstimatePct: number | null;
    paceEstimateBasis: string | null;
    varianceDragPct: number | null;
    lossProbPct: number | null;
    afterTaxAnnualPct: number | null;
    advRupeesCr: number | null;
    capacityFlag: string;
    capacityNote: string;
    mcAsOfKey: string | null;
    mcMethod: string | null;
    requiredPacePct: number | null;
  };
}

export interface StockDetail {
  orders?: OrderRecord[];
  orderBookYears?: OrderBookYearRecord[];
  orderBook?: OrderBookAnalysis;
  growthPotential?: GrowthPotentialResult;
  priceAnalysis?: PriceAnalysis;
  priceScenarios?: PriceScenarios;
  stockCard?: StockCard;
}

export interface ScreenerRow {
  orderBookCr?: number | null;
  obToRevenuePct?: number | null;
  growthPotential?: number | null;
  w52PositionPct?: number | null;

  depth?: "deep" | "snapshot";

  snapshotVerdict?: string | null;

  changePct?: number | null;

  price?: number | null;
}

export interface FactorComponent {
  name: string;
  pass: boolean | null;

  value: string | null;

  detail: string;

  soft?: number | null;
}

export interface FactorResult {

  id: string;

  score: number | null;

  max: number;

  label: string | null;

  verdict: string;

  components: FactorComponent[];

  softScore?: number | null;
  dataAvailability: "FULL" | "PARTIAL" | "INSUFFICIENT";

  why: string;
}

export interface StockDetail {

  factorScores: FactorResult[];

  pead: PeadResultT | null;
}

import type { PeterLynchResult } from "./peter-lynch";
import type { InvestorRulesSummary } from "./investor-rules";
import type { SaurabhMukherjeaResult } from "./saurabh-mukherjea";
import type { JoelGreenblattResult } from "./joel-greenblatt";
export type { PeterLynchResult } from "./peter-lynch";
export type { InvestorRulesSummary, InvestorScoreRow } from "./investor-rules";
export type { SaurabhMukherjeaResult } from "./saurabh-mukherjea";
export type { JoelGreenblattResult } from "./joel-greenblatt";

export interface StockDetail {

  lynchRules: PeterLynchResult;

  mukherjeaRules: SaurabhMukherjeaResult;

  greenblattRules: JoelGreenblattResult;

  investorRules: InvestorRulesSummary;
}

import type { ScoringHonestyResult } from "./scoring-honesty";
export type { ScoringHonestyResult } from "./scoring-honesty";

import type { PrecisionCombinedRead } from "./score-confidence";
export type { PrecisionCombinedRead };

export interface StockDetail {

  scoringHonesty?: ScoringHonestyResult | null;

  compositeRead?: PrecisionCombinedRead | null;
}

export interface ScreenerRow {

  lynchScore?: number | null;

  investorConsensus?: number | null;
}

export interface DataCoverage {

  yearsWithStatements: number;

  firstFy: string | null;

  lastFy: string | null;
  firstYear: number | null;
  lastYear: number | null;

  label: string;

  note: string;

  shortHistory: boolean;
}

export interface StockDetail {

  dataCoverage: DataCoverage;
}

import type { PeadResult as PeadResultT } from "./pead";
export type { PeadResult } from "./pead";

export interface DataSourceDef {
  priority: number;
  source: string;
  whatItProvides: string;
  tier: "EXCHANGE/REGULATOR" | "COMPANY PRIMARY" | "AGGREGATOR" | "PRESS";
}

export const DATA_SOURCE_HIERARCHY: DataSourceDef[] = [
  { priority: 1, source: "NSE / BSE exchange filings & announcements", whatItProvides: "Listed status, quarterly/annual results, shareholding, pledges, order/contract announcements, price history", tier: "EXCHANGE/REGULATOR" },
  { priority: 2, source: "Company annual reports & audited financials", whatItProvides: "Income statement, balance sheet, cash flow, auditor opinion, related-party disclosures, order book & management commentary", tier: "COMPANY PRIMARY" },
  { priority: 3, source: "Company investor presentations / con-call records", whatItProvides: "Order book, segment KPIs, capacity expansion, guidance (labelled — guidance is never treated as data)", tier: "COMPANY PRIMARY" },
  { priority: 4, source: "Regulatory sources — MCA, RBI, IRDAI, SEBI", whatItProvides: "Filed financials, sector regulations, capital-adequacy context", tier: "EXCHANGE/REGULATOR" },
  { priority: 5, source: "Screener.in / StockEdge / Tijori Finance / Moneycontrol", whatItProvides: "Normalised 10-year ratios & peer data — always cross-checked against primary filings", tier: "AGGREGATOR" },
  { priority: 6, source: "Economic Times / Business Standard / Mint (financial press)", whatItProvides: "Order & event detection; only used with a company/exchange confirmation, otherwise marked UNVERIFIED", tier: "PRESS" },
];

export const IMPORT_PIPELINE_NOTE =
  "Data import happens BEFORE any filtering: every company with reliable data is stored, then rules are calculated, then filters and rankings run on top. No stock is rejected at import; missing values surface as MISSING DATA / DATA UNAVAILABLE and never block other rules.";
