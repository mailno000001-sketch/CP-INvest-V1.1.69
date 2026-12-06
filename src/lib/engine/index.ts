import type {
  CompanyProfile,
  YearlyFinancials,
  StockDetail,
  ScreenerRow,
  ScreenFilters,
  ScreenResponse,
  NumericFilter,
  FactorResult,
  OrderRecord,
  OrderBookYearRecord,
} from "./types";
import { computeYearlySeries, fieldCagr, marketValuation } from "./metrics";
import { intelligentInvestorScore, defensiveVerdictOf } from "./ii-score";
import { businessQualityScore } from "./quality-score";
import { redFlagScan } from "./red-flags";
import { assessValuation, type SectorMedians } from "./valuation";
import { buildRelativeValuation, type SectorContext } from "./relative-valuation";
import { buildDcfBundle, buildReverseDcf, buildMarginOfSafety, cheapFairExpensive } from "./dcf";
import { compounderScore } from "./compounder-score";
import { decomposeReturn } from "./compounder-lab";
import { buildFinalReport } from "./final-report";
import { buildRuleReport, type ConsensusCtx, type LenderCtx } from "./rules";
import { assessHardGates } from "./rules/hard-gates";
import { assessValuationStage } from "./rules/valuation-stage";
import { buildRanker } from "./rules/ranker";
import { buildThesisBreakers } from "./rules/thesis-breakers";
import { buildCompoundingTest } from "./rules/compounding-test";
import { DEFAULT_RULE_CONFIG } from "./rules/config";
import { buildOrderBookAnalysis } from "./orders";
import { buildGrowthPotential } from "./growth-potential";
import { buildPriceAnalysis, buildPriceScenarios } from "./scenarios";
import { buildStockCard } from "./final-card";
import { dividendConsistency } from "./dividend-consistency";
import { promoterBehaviour } from "./promoter-behaviour";
import { computePead } from "./pead";
import { peterLynchRules, type LynchCtx } from "./peter-lynch";
import { saurabhMukherjeaRules, saurabhMukherjeaTest } from "./saurabh-mukherjea";
import { joelGreenblattRules } from "./joel-greenblatt";
import { buildInvestorRulesSummary } from "./investor-rules";

import { applyScoringHonesty } from "./scoring-honesty";

import { combineScoresWithPrecision } from "./score-confidence";

import type { YearlyAnchorBands } from "./yearly-anchor";

export interface CompanyBundle {
  profile: CompanyProfile;
  financials: YearlyFinancials[];

  orders?: OrderRecord[];

  orderBookYears?: OrderBookYearRecord[];

  capexPipelineCr?: number | null;
}

export interface SectorCtx extends SectorMedians, SectorContext {

  sectorMedianRevenueCagr5yPct?: number | null;
}

export interface AnalyticsOptions {

  universePeDrift?: number | null;

  recentRatingAction?: string | null;

  deliveryFroth?: boolean | null;

  consensus?: ConsensusCtx;

  gsecYieldPct?: number | null;

  lender?: LenderCtx;

  quarterly?: import("./pead").QuarterlyPeadInputs | null;

  institutionalSharePct?: number | null;

  sastInsiderSummary12m?: { total: number; buys: number; sells: number; netValueCr: number | null } | null;

  masterEvidence?: import("./investor-rules").MasterEvidenceMap | null;

  consensusPrior?: import("./investor-rules").ConsensusPriorInput | null;

  masterCorrelation?: import("./investor-rules").MasterCorrelationInput | null;

  dataAgeMonths?: number | null;

  priceAgeDays?: number | null;

  effectiveBreadth?: {
    ii?: number | null;
    bq?: number | null;
    compounder?: number | null;

    ltis?: number | null;
  } | null;

  compositeOverlap?: { avgAbsCorrelation: number | null } | null;

  rankerAnchorBands?: {
    financial?: YearlyAnchorBands | null;
    industrial?: YearlyAnchorBands | null;
  } | null;

  marketRegime?: "calm" | "stressed" | null;

  appliedCompositeMultipliers?: import("./composite-weight-fit").AppliedCompositeMultipliers | null;
}

export function buildAnalytics(
  bundle: CompanyBundle,
  sectorCtx: SectorCtx,
  opts: AnalyticsOptions = {}
): StockDetail {
  const { profile, financials } = bundle;
  const computed = computeYearlySeries(financials, profile.marketCapCr);
  const valuation = assessValuation(profile, financials, sectorCtx);
  const coffeeCan = saurabhMukherjeaTest(profile, financials);

  const reliabilityCtx = {
    stalenessMonths: opts.dataAgeMonths ?? null,
    priceAgeDays: opts.priceAgeDays ?? null,
  };
  const intelligentInvestor = intelligentInvestorScore(profile, financials, valuation, {
    ...reliabilityCtx,
    effectiveBreadthN: opts.effectiveBreadth?.ii ?? null,
    gsecYieldPct: opts.gsecYieldPct ?? null,
  });
  const businessQuality = businessQualityScore(profile, financials, {
    ...reliabilityCtx,
    effectiveBreadthN: opts.effectiveBreadth?.bq ?? null,
  });
  const redFlags = redFlagScan(profile, financials);

  const latest = financials[financials.length - 1];
  const profitableYears = financials.filter((f) => (f.pat ?? null) !== null && (f.pat as number) > 0).length;

  const relativeValuation = buildRelativeValuation(profile, financials, {
    medianPe: sectorCtx.pe ?? null,
    medianEvEbitda: sectorCtx.evEbitda ?? null,
    medianPb: sectorCtx.pb ?? null,
    peers: sectorCtx.peers ?? [],
  });

  const dcf = buildDcfBundle(profile, financials, undefined, opts.gsecYieldPct ?? null);
  const reverseDcf = buildReverseDcf(profile, financials);

  const marginOfSafety = buildMarginOfSafety(
    profile,
    dcf,
    valuation.intrinsicValuePerShare ?? null,
    valuation.verdict
  );

  const compounder = compounderScore(profile, financials, {
    currentPe: relativeValuation.currentPe ?? null,
    medianPe5y: relativeValuation.medianPe5y ?? null,
    medianPe10y: relativeValuation.medianPe10y ?? null,
    fcfYieldPct: relativeValuation.fcfYieldPct ?? null,
    mosBasePct: marginOfSafety.mosBasePct ?? null,
  }, {
    ...reliabilityCtx,
    effectiveBreadthN: opts.effectiveBreadth?.compounder ?? null,
  });

  const epsCagr = fieldCagr(financials, "eps", 5) ?? fieldCagr(financials, "eps", 10);
  const currentPe = relativeValuation.currentPe ?? null;
  const terminalPe =
    relativeValuation.medianPe5y ??
    relativeValuation.medianPe10y ??
    (currentPe !== null && currentPe > 0 ? currentPe : null);
  const dividendYield =
    latest?.dividendPerShare != null && profile.price != null && profile.price > 0
      ? (latest.dividendPerShare / profile.price) * 100
      : 0;
  const returnDecomposition = decomposeReturn({
    epsCagrPct: epsCagr,
    dividendYieldPct: dividendYield > 0 ? dividendYield : 0,
    currentPe,
    terminalPe,
    holdingYears: 10,
  });

  const valuationVerdict = cheapFairExpensive(
    marginOfSafety.mosBasePct ?? null,
    marginOfSafety.mosConservativePct ?? null
  );

  const mosFacts = {
    mosBasePct: marginOfSafety.mosBasePct ?? null,
    mosConservativePct: marginOfSafety.mosConservativePct ?? null,
    mosRefused: marginOfSafety.verdict === "Cannot assess",
  };

  const ruleBundle = buildRuleReport({
    profile,
    financials,
    mos: mosFacts,
    consensus: opts.consensus,
    lender: opts.lender,

    quarterlyEps: opts.quarterly
      ? opts.quarterly.quarters.map((q) => ({ periodEndKey: q.periodEndKey, eps: q.eps ?? null }))
      : null,
    sector: {
      pe: sectorCtx.pe ?? null,
      evEbitda: sectorCtx.evEbitda ?? null,
      pb: sectorCtx.pb ?? null,
      peers: sectorCtx.peers ?? [],
    },
  });

  const orderBook = buildOrderBookAnalysis(
    profile,
    financials,
    bundle.orders ?? [],
    bundle.orderBookYears ?? []
  );
  const growthPotential = buildGrowthPotential(
    profile,
    financials,
    orderBook,
    sectorCtx.sectorMedianRevenueCagr5yPct ?? null,
    bundle.capexPipelineCr ?? null
  );
  const priceAnalysis = buildPriceAnalysis(profile, financials, sectorCtx.pe ?? null);
  const priceScenarios = buildPriceScenarios(profile, financials);

  const valuationStage = assessValuationStage(
    {
      facts: ruleBundle.facts,
      mosBasePct: mosFacts.mosBasePct,
      mosConservativePct: mosFacts.mosConservativePct,
      mosRefused: mosFacts.mosRefused,
      reverseDcfRequiredGrowthPct: reverseDcf?.requiredGrowthPct ?? null,
      reverseDcfDeliveredGrowthPct: reverseDcf?.deliveredRevenueCagr10y ?? null,
    },
    DEFAULT_RULE_CONFIG.valuationStage
  );

  const hardGates = assessHardGates(ruleBundle.facts, DEFAULT_RULE_CONFIG.risk);

  const ranker = buildRanker(
    {
      facts: ruleBundle.facts,
      categories: ruleBundle.report.summary.categories,
      gates: hardGates,
      coffeeCan: coffeeCan,
      defensiveVerdict: defensiveVerdictOf(financials.length === 0 ? null : intelligentInvestor.total ?? null),
      mosBasePct: mosFacts.mosBasePct,
      mosConservativePct: mosFacts.mosConservativePct,
      roceRoicAnchorBands: opts.rankerAnchorBands ?? null,
      marketRegime: opts.marketRegime ?? null,
      reliability:
        opts.dataAgeMonths != null || opts.effectiveBreadth?.ltis != null || opts.priceAgeDays != null
          ? {
              stalenessMonths: opts.dataAgeMonths ?? null,
              effectiveBreadthN: opts.effectiveBreadth?.ltis ?? null,
              priceAgeDays: opts.priceAgeDays ?? null,
            }
          : null,
    },
    DEFAULT_RULE_CONFIG
  );

  const thesisBreakers = buildThesisBreakers(ruleBundle.facts);

  const compoundingTest = buildCompoundingTest(ruleBundle.facts);

  const factorScores: FactorResult[] = [
    dividendConsistency(profile, financials),
    promoterBehaviour(profile, financials),
  ];
  const pead = computePead(profile, financials, opts.universePeDrift ?? null, opts.quarterly ?? null);

  const lynchCtx: LynchCtx = {
    institutionalSharePct: opts.institutionalSharePct ?? null,

    insiderNetValueCr12m: opts.sastInsiderSummary12m ? opts.sastInsiderSummary12m.netValueCr : null,
    insiderDeals12m: opts.sastInsiderSummary12m ? opts.sastInsiderSummary12m.total : null,
    insiderBuys12m: opts.sastInsiderSummary12m ? opts.sastInsiderSummary12m.buys : null,
    insiderSells12m: opts.sastInsiderSummary12m ? opts.sastInsiderSummary12m.sells : null,
  };
  const lynchRules = peterLynchRules(ruleBundle.facts, lynchCtx);

  const mukherjeaRules = saurabhMukherjeaRules(ruleBundle.facts, coffeeCan);

  const greenblattRules = joelGreenblattRules(ruleBundle.facts, {
    gsec10yPct: opts.gsecYieldPct ?? null,
  });
  const investorRules = buildInvestorRulesSummary({
    lynch: lynchRules,
    mukherjea: mukherjeaRules,
    greenblatt: greenblattRules,

    masterEvidence: opts.masterEvidence ?? null,

    consensusPrior: opts.consensusPrior ?? null,
    masterCorrelation: opts.masterCorrelation ?? null,
  });

  const highSeverityFlags = redFlags.flags
    .filter((f) => f.severity === "high")
    .map((f) => ({ key: f.key, rule: f.rule, message: f.message }));
  const promoterFactor = factorScores.find((f) => f.id === "promoter-behaviour") ?? null;
  const scoringHonesty = applyScoringHonesty({
    combinedScore: investorRules.combinedScore,
    redFlagHighCount: redFlags.highCount,
    redFlagHighFlags: highSeverityFlags,
    yearsWithStatements: financials.length,
    mastersScored: investorRules.investorsScored,
    mastersTotal: investorRules.rows.length,
    redFlagInsufficientCount: redFlags.insufficientCount,
    dataProvenanceVerified:
      profile.dataProvenance?.confidence === "verified"
        ? true
        : profile.dataProvenance?.confidence === "illustrative"
          ? false
          : null,
    masterScores: investorRules.rows.map((r) => r.score),

    promoterScore: promoterFactor?.score ?? null,

    promoterPledgePct:
      financials.length > 0
        ? [...financials].reverse().find((f) => typeof f.promoterPledge === "number" && Number.isFinite(f.promoterPledge))?.promoterPledge ?? null
        : null,
    recentRatingAction: opts.recentRatingAction ?? null,
    deliveryFroth: opts.deliveryFroth ?? null,
  });

  const appliedMult = opts.appliedCompositeMultipliers ?? null;
  const mult = (v: number | null, m: number | undefined): number | null =>
    v === null ? null : appliedMult === null ? v : v * (m ?? 1);
  const compositeReadRaw = combineScoresWithPrecision(
    [
      { label: "Defensive Strength", score: mult(intelligentInvestor.total ?? null, appliedMult?.ii), halfWidth: intelligentInvestor.confidence?.halfWidth ?? null },
      { label: "Business Quality", score: mult(businessQuality.total ?? null, appliedMult?.quality), halfWidth: businessQuality.confidence?.halfWidth ?? null },
      { label: "Compounder", score: mult(compounder.total ?? null, appliedMult?.compounder), halfWidth: compounder.confidence?.halfWidth ?? null },
      { label: "Long-Term score", score: mult(ranker.longTermInvestmentScore ?? null, appliedMult?.ltis), halfWidth: ranker.confidence?.halfWidth ?? null },
    ],

    opts.compositeOverlap ?? null,
  );
  const compositeRead =
    compositeReadRaw === null || appliedMult === null
      ? compositeReadRaw
      : {
          ...compositeReadRaw,
          note:
            `${compositeReadRaw.note} · composite multipliers applied (Wave K1, owner order — applied at ${appliedMult.appliedAtKey}: ` +
            `II ×${appliedMult.ii.toFixed(3)}, BQ ×${appliedMult.quality.toFixed(3)}, CMPD ×${appliedMult.compounder.toFixed(3)}, LTS ×${appliedMult.ltis.toFixed(3)}; ` +
            `the /api/composite-fit apply bridge wrote the store and the WeightLearnLog carries the trail)`,
        };

  const finalReport = buildFinalReport({
    profile,
    financials,
    growth: {
      revenueCagr3y: fieldCagr(financials, "revenue", 3),
      revenueCagr5y: fieldCagr(financials, "revenue", 5),
      revenueCagr10y: fieldCagr(financials, "revenue", 10),
      epsCagr5y: fieldCagr(financials, "eps", 5),
      epsCagr10y: fieldCagr(financials, "eps", 10),
    } as StockDetail["growth"],
    businessQuality,
    intelligentInvestor,
    compounder,
    coffeeCan,
    redFlags,
    mos: marginOfSafety,
    relative: relativeValuation,
    valuationVerdict,

    ruleSummarySource: ruleBundle.report.summary,
    valuationStage: valuationStage.stage,
    valuationStageWhy: valuationStage.why,
    gates: hardGates,
    ranker,
  });

  const yearsWithStatements = financials.length;
  const firstFyRow = financials[0] ?? null;
  const lastFyRow = financials[financials.length - 1] ?? null;
  const shortHistory = yearsWithStatements > 0 && yearsWithStatements < 10;
  const dataCoverage = {
    yearsWithStatements,
    firstFy: firstFyRow?.fiscalYear ?? null,
    lastFy: lastFyRow?.fiscalYear ?? null,
    firstYear: firstFyRow?.year ?? null,
    lastYear: lastFyRow?.year ?? null,
    label:
      yearsWithStatements === 0
        ? "No statements yet"
        : `${yearsWithStatements} fiscal year${yearsWithStatements === 1 ? "" : "s"} (${firstFyRow?.fiscalYear}–${lastFyRow?.fiscalYear})`,
    note:
      yearsWithStatements === 0
        ? "No published statements collected yet — every long-term engine will report INSUFFICIENT DATA rather than guess. The import pilot / deep-history engine fills this automatically when a source publishes them."
        : shortHistory
          ? `Short history — only ${yearsWithStatements} fiscal year${yearsWithStatements === 1 ? "" : "s"} of statements exist (typical for recently listed companies). All growth CAGRs, Saurabh Mukherjea year-by-year tests, scores and predictions are computed on this ${yearsWithStatements}-year window and are NOT comparable with 10-year-company verdicts.`
          : yearsWithStatements < 12
            ? `${yearsWithStatements} fiscal years of statements stored — the 10-year engines run on this window.`
            : `${yearsWithStatements} fiscal years of statements stored — the full long-term window.`,
    shortHistory,
  };

  const growthNotes: string[] = [];
  const rev10 = fieldCagr(financials, "revenue", 10);
  if (rev10 === null) growthNotes.push("10-year revenue CAGR not computable — short or gapped record");
  if (shortHistory) {
    growthNotes.push(`Data window: ${yearsWithStatements} year${yearsWithStatements === 1 ? "" : "s"} — predictions and CAGRs use ONLY the available years, never extrapolated.`);
  }

  const phFirst = financials[0]?.promoterHolding ?? null;
  const phLast = latest?.promoterHolding ?? null;
  const shares5 = fieldCagr(financials, "shares", 5);
  const divYears = financials.filter((f) => (f.dividendPerShare ?? null) !== null && f.dividendPerShare! > 0).length;
  const payoutAvg = (() => {
    const arr = computed.slice(-5).map((c) => c.dividendPayoutPct ?? null).filter((v): v is number => v !== null);
    return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
  })();
  const managementNotes: string[] = [];
  if (phLast === null) managementNotes.push("No identifiable promoter — institutionally/professionally owned (typical for several large private banks and MNC subsidiaries).");
  if (phFirst !== null && phLast !== null && phLast - phFirst < -3)
    managementNotes.push(`Promoter holding fell ${phFirst.toFixed(1)}% → ${phLast.toFixed(1)}% — investigate why (sell-down, ESOP dilution, or pledge unwinds).`);
  if (shares5 !== null && shares5 > 4)
    managementNotes.push(`Share count has compounded ${shares5.toFixed(1)}%/yr over 5 years — dilution materially slows per-share compounding.`);
  if (divYears === 0) managementNotes.push("No dividends on record — all cash is reinvested; judge management purely on reinvestment returns.");

  return {
    profile,
    financials,
    computed,
    dataCoverage,
    growth: {
      revenueCagr3y: fieldCagr(financials, "revenue", 3),
      revenueCagr5y: fieldCagr(financials, "revenue", 5),
      revenueCagr10y: fieldCagr(financials, "revenue", 10),
      epsCagr3y: fieldCagr(financials, "eps", 3),
      epsCagr5y: fieldCagr(financials, "eps", 5),
      epsCagr10y: fieldCagr(financials, "eps", 10),
      patCagr3y: fieldCagr(financials, "pat", 3),
      patCagr5y: fieldCagr(financials, "pat", 5),
      patCagr10y: fieldCagr(financials, "pat", 10),
      fcfCagr3y: fieldCagr(financials, "fcf", 3),
      fcfCagr5y: fieldCagr(financials, "fcf", 5),
      fcfCagr10y: fieldCagr(financials, "fcf", 10),
      latestRevenue: latest?.revenue ?? null,
      latestPat: latest?.pat ?? null,
      latestFcf: latest?.fcf ?? null,
      profitableYears,
      totalYears: financials.length,
      notes: growthNotes,
    },
    coffeeCan,
    intelligentInvestor,
    businessQuality,
    redFlags,
    valuation,
    management: {
      promoterHoldingLatest: phLast,
      promoterHoldingChange5y: phFirst !== null && phLast !== null ? phLast - phFirst : null,
      pledgeLatest: latest?.promoterPledge ?? null,
      dilutionCagr5y: shares5,
      dividendYears: divYears,
      dividendPayoutAvg: payoutAvg,
      auditorLatest: latest?.auditor ?? null,
      auditorQualificationLatest: latest?.auditorQualification ?? null,
      notes: managementNotes,
    },

    compounder,
    relativeValuation,
    dcf,
    reverseDcf,
    marginOfSafety,
    returnDecomposition,
    finalReport,
    ruleReport: ruleBundle.report,

    ranker,
    rankerFacts: {
      financial: ruleBundle.facts.financial,
      roceAvg10y: ruleBundle.facts.roceAvg10y,
      roicAvg10y: ruleBundle.facts.roicAvg10y,
      roeAvg10y: ruleBundle.facts.roeAvg10y,
      roaAvg10y: ruleBundle.facts.roaAvg10y,
      roePct: ruleBundle.facts.roePct,
      fcfPatAvg5y: ruleBundle.facts.fcfPatAvg5y,
      ebitdaMarginRetention: ruleBundle.facts.ebitdaMarginRetention,
      debtToEquity: ruleBundle.facts.debtToEquity,
      crarPct: ruleBundle.facts.crarPct,
      nimAvg5y: ruleBundle.facts.nimAvg5y,
      revenueCagr5y: ruleBundle.facts.revenueCagr5y,
      sharesCagr10y: ruleBundle.facts.sharesCagr10y,
      pe: ruleBundle.facts.pe,

      returnsSeriesPct: ruleBundle.facts.returnsSeriesPct,
      revenueGrowthSeriesPct: ruleBundle.facts.revenueGrowthSeriesPct,
    },
    valuationStage,
    thesisBreakers,
    compoundingTest,

    orders: bundle.orders ?? [],
    orderBookYears: bundle.orderBookYears ?? [],
    orderBook,
    growthPotential,
    priceAnalysis,
    priceScenarios,

    factorScores,
    pead,

    lynchRules,
    mukherjeaRules,
    greenblattRules,
    investorRules,

    scoringHonesty,

    ...(compositeRead !== null ? { compositeRead } : {}),
    stockCard: buildStockCard({
      profile,
      financials,
      computed,
      growth: {} as StockDetail["growth"],
      coffeeCan,
      intelligentInvestor,
      businessQuality,
      redFlags,
      valuation,
      management: {} as StockDetail["management"],
      ruleReport: ruleBundle.report,
      ranker,
      valuationStage,
      marginOfSafety,
      finalReport,
      growthPotential,
      orderBook,
      priceScenarios,
    } as StockDetail),
  };
}

export function buildScreenerRow(
  bundle: CompanyBundle,
  sectorCtx: SectorCtx,
  opts: AnalyticsOptions = {}
): ScreenerRow {
  const { profile, financials } = bundle;
  const latest = financials[financials.length - 1];
  const valuation = marketValuation(profile, latest, sectorCtx.pe ?? null);
  const coffeeCan = saurabhMukherjeaTest(profile, financials);
  const redFlags = redFlagScan(profile, financials);

  const full = buildAnalytics(bundle, sectorCtx, opts);

  return {
    id: profile.id,
    ticker: profile.ticker,
    name: profile.name,
    sector: profile.sector,
    industry: profile.industry,
    companyType: profile.companyType,
    marketCapCr: profile.marketCapCr ?? null,

    price: profile.price ?? null,
    revenueCagr3y: fieldCagr(financials, "revenue", 3),
    revenueCagr5y: fieldCagr(financials, "revenue", 5),
    revenueCagr10y: fieldCagr(financials, "revenue", 10),
    epsCagr3y: fieldCagr(financials, "eps", 3),
    epsCagr5y: fieldCagr(financials, "eps", 5),
    epsCagr10y: fieldCagr(financials, "eps", 10),
    patCagr3y: fieldCagr(financials, "pat", 3),
    patCagr5y: fieldCagr(financials, "pat", 5),
    patCagr10y: fieldCagr(financials, "pat", 10),
    fcfCagr3y: fieldCagr(financials, "fcf", 3),
    fcfCagr5y: fieldCagr(financials, "fcf", 5),
    roe: full.computed[full.computed.length - 1]?.roePct ?? null,
    roce: full.computed[full.computed.length - 1]?.rocePct ?? null,
    roic: full.computed[full.computed.length - 1]?.roicPct ?? null,
    ebitdaMargin: full.computed[full.computed.length - 1]?.ebitdaMarginPct ?? null,
    ebitMargin: full.computed[full.computed.length - 1]?.ebitMarginPct ?? null,
    cfoToPat: full.computed[full.computed.length - 1]?.cfoToPat ?? null,
    debtToEquity: full.computed[full.computed.length - 1]?.debtToEquity ?? null,
    netDebtToEbitda: full.computed[full.computed.length - 1]?.netDebtToEbitda ?? null,
    interestCoverage: full.computed[full.computed.length - 1]?.interestCoverage ?? null,
    promoterHolding: full.computed[full.computed.length - 1]?.promoterHolding ?? null,
    promoterPledge: full.computed[full.computed.length - 1]?.promoterPledge ?? null,
    pe: valuation.pe,
    evEbitda: valuation.evEbitda,
    pFcf: valuation.pFcf,
    fcfYield: valuation.fcfYield,
    iiScore: full.intelligentInvestor.total,

    iiScoreFloor: full.intelligentInvestor.confidence?.lower ?? full.intelligentInvestor.total,
    bqScore: full.businessQuality.total,
    coffeeCan: coffeeCan.status,
    coffeeCanYearsPassed: coffeeCan.yearsPassed,
    coffeeCanYearsTested: coffeeCan.yearsTested,
    redFlagHigh: redFlags.highCount,
    redFlagTotal: redFlags.flags.length,

    compounderScore: full.compounder?.total ?? null,
    classification: full.finalReport?.classification ?? null,
    marginOfSafetyPct: full.marginOfSafety?.mosBasePct ?? null,
    valuationVerdict: full.finalReport?.valuationVerdict ?? null,
    peVs5yPct: full.relativeValuation?.peVs5yPct ?? null,
    pbVs5yPct: full.relativeValuation?.pbVs5yPct ?? null,

    defensiveVerdict: defensiveVerdictOf(financials.length === 0 ? null : full.intelligentInvestor.total ?? null) as ScreenerRow["defensiveVerdict"],

    strictModesPassed: full.ranker?.strictModesPassed ?? [],
    longTermScore: full.ranker?.longTermInvestmentScore ?? null,
    ruleModeScorePct: full.ranker?.ruleModeScorePct ?? null,
    hardGateCount: full.ranker?.gates.triggeredCount ?? 0,
    valuationStage: full.valuationStage?.stage ?? null,
    sectorEngine: full.ruleReport?.summary.sectorEngine ?? null,
    exchanges: profile.exchanges,
    historyYears: financials.length,

    orderBookCr: full.orderBook?.orderBookCr ?? null,
    obToRevenuePct: full.orderBook?.obToRevenuePct ?? null,
    growthPotential: full.growthPotential?.total ?? null,
    w52PositionPct: full.priceAnalysis?.positionIn52wkPct ?? null,

    lynchScore: full.investorRules?.rows.find((r) => r.id === "peter-lynch")?.score ?? null,
    investorConsensus:
      full.scoringHonesty?.cappedConsensusScore ?? full.investorRules?.combinedScore ?? null,

    fatalFlaw: full.scoringHonesty
      ? {
          capApplied: full.scoringHonesty.capApplied,
          cappedScore: full.scoringHonesty.cappedConsensusScore,
          reason: full.scoringHonesty.capReason,
        }
      : null,
  };
}

function passNumeric(v: number | null | undefined, f: NumericFilter | undefined): boolean {
  if (!f) return true;
  if (v === null || v === undefined) return false;
  if (f.min !== undefined && v < f.min) return false;
  if (f.max !== undefined && v > f.max) return false;
  return true;
}

export function applyFilters(
  rows: ScreenerRow[],
  filters: ScreenFilters
): ScreenResponse {
  const applied: string[] = [];
  const summaryFor = (key: keyof ScreenFilters) => {
    const f = filters[key] as NumericFilter | undefined;
    if (!f) return;
    if (f.min !== undefined && f.max !== undefined) applied.push(`${String(key)} ${f.min}–${f.max}`);
    else if (f.min !== undefined) applied.push(`${String(key)} ≥ ${f.min}`);
    else if (f.max !== undefined) applied.push(`${String(key)} ≤ ${f.max}`);
  };
  (
    [
      "marketCapCr", "revenueCagr3y", "revenueCagr5y", "revenueCagr10y",
      "epsCagr3y", "epsCagr5y", "epsCagr10y", "patCagr3y", "patCagr5y", "patCagr10y",
      "fcfCagr3y", "fcfCagr5y", "roe", "roce", "roic", "ebitdaMargin", "ebitMargin",
      "cfoToPat", "debtToEquity", "netDebtToEbitda", "interestCoverage",
      "promoterHolding", "promoterPledge", "pe", "evEbitda", "pFcf", "fcfYield",
      "iiScore", "bqScore", "compounderScore", "marginOfSafetyPct", "peVs5yPct", "pbVs5yPct",
    ] as (keyof ScreenFilters)[]
  ).forEach(summaryFor);

  if (filters.sectors?.length) applied.push(`Sectors: ${filters.sectors.join(", ")}`);
  if (filters.industries?.length) applied.push(`Industries: ${filters.industries.length} selected`);
  if (filters.companyType) applied.push(`Type: ${filters.companyType}`);
  if (filters.classification?.length) applied.push(`Classification: ${filters.classification.join(" / ")}`);
  if (filters.coffeeCanPassOnly) applied.push("Saurabh Mukherjea: PASS or NEAR PASS only");
  if (filters.maxRedFlagHigh !== undefined) applied.push(`Max high-severity red flags: ${filters.maxRedFlagHigh}`);
  if (filters.search) applied.push(`Search: "${filters.search}"`);

  if (filters.strictMode) applied.push(`Strict discipline: ${filters.strictMode}`);
  if (filters.minHistoryYears !== undefined) applied.push(`Minimum history: ${filters.minHistoryYears} years`);
  if (filters.noHardGates) applied.push("No hard gates triggered");
  if (filters.market && filters.market !== "ALL") applied.push(`Market: ${filters.market}`);
  if (filters.longTermScore) {
    const f = filters.longTermScore;
    if (f.min !== undefined) applied.push(`Long-term score ≥ ${f.min}`);
    if (f.max !== undefined) applied.push(`Long-term score ≤ ${f.max}`);
  }

  const fw = filters.framework && filters.framework !== "ANY" ? filters.framework : null;
  if (fw) {
    const fwLabel =
      fw === "II" ? "DEFENSIVE STRENGTH only"
      : fw === "CC" ? "SAURABH MUKHERJEA only"
      : fw === "II+CC" ? "DEFENSIVE STRENGTH + SAURABH MUKHERJEA (both engines must pass)"
      : "Defensive Strength OR Saurabh Mukherjea";
    applied.push(`Framework: ${fwLabel}`);
  }

  const matched = rows.filter((r) => {
    if (filters.search) {
      const q = filters.search.toLowerCase();
      if (!r.name.toLowerCase().includes(q) && !r.ticker.toLowerCase().includes(q)) return false;
    }
    if (filters.sectors?.length && !filters.sectors.includes(r.sector)) return false;
    if (filters.industries?.length && !filters.industries.includes(r.industry)) return false;
    if (filters.companyType && r.companyType !== filters.companyType) return false;
    if (
      !passNumeric(r.marketCapCr, filters.marketCapCr) ||
      !passNumeric(r.revenueCagr3y, filters.revenueCagr3y) ||
      !passNumeric(r.revenueCagr5y, filters.revenueCagr5y) ||
      !passNumeric(r.revenueCagr10y, filters.revenueCagr10y) ||
      !passNumeric(r.epsCagr3y, filters.epsCagr3y) ||
      !passNumeric(r.epsCagr5y, filters.epsCagr5y) ||
      !passNumeric(r.epsCagr10y, filters.epsCagr10y) ||
      !passNumeric(r.patCagr3y, filters.patCagr3y) ||
      !passNumeric(r.patCagr5y, filters.patCagr5y) ||
      !passNumeric(r.patCagr10y, filters.patCagr10y) ||
      !passNumeric(r.fcfCagr3y, filters.fcfCagr3y) ||
      !passNumeric(r.fcfCagr5y, filters.fcfCagr5y) ||
      !passNumeric(r.roe, filters.roe) ||
      !passNumeric(r.roce, filters.roce) ||
      !passNumeric(r.roic, filters.roic) ||
      !passNumeric(r.ebitdaMargin, filters.ebitdaMargin) ||
      !passNumeric(r.ebitMargin, filters.ebitMargin) ||
      !passNumeric(r.cfoToPat, filters.cfoToPat) ||
      !passNumeric(r.debtToEquity, filters.debtToEquity) ||
      !passNumeric(r.netDebtToEbitda, filters.netDebtToEbitda) ||
      !passNumeric(r.interestCoverage, filters.interestCoverage) ||
      !passNumeric(r.promoterHolding, filters.promoterHolding) ||
      !passNumeric(r.promoterPledge, filters.promoterPledge) ||
      !passNumeric(r.pe, filters.pe) ||
      !passNumeric(r.evEbitda, filters.evEbitda) ||
      !passNumeric(r.pFcf, filters.pFcf) ||
      !passNumeric(r.fcfYield, filters.fcfYield) ||
      !passNumeric(r.iiScore, filters.iiScore) ||
      !passNumeric(r.bqScore, filters.bqScore) ||
      !passNumeric(r.compounderScore, filters.compounderScore) ||
      !passNumeric(r.marginOfSafetyPct, filters.marginOfSafetyPct) ||
      !passNumeric(r.peVs5yPct, filters.peVs5yPct) ||
      !passNumeric(r.pbVs5yPct, filters.pbVs5yPct) ||
      !passNumeric(r.longTermScore, filters.longTermScore)
    ) {
      return false;
    }
    if (filters.classification?.length && !filters.classification.includes(r.classification ?? "")) return false;
    if (filters.coffeeCanPassOnly && r.coffeeCan !== "SAURABH MUKHERJEA PASS" && r.coffeeCan !== "NEAR PASS") return false;
    if (filters.maxRedFlagHigh !== undefined && r.redFlagHigh > filters.maxRedFlagHigh) return false;

    if (filters.strictMode && !(r.strictModesPassed ?? []).includes(filters.strictMode)) return false;
    if (filters.minHistoryYears !== undefined && (r.historyYears ?? 0) < filters.minHistoryYears) return false;
    if (filters.noHardGates && (r.hardGateCount ?? 0) > 0) return false;
    if (filters.market && filters.market !== "ALL" && !(r.exchanges ?? "").includes(filters.market)) return false;

    if (fw) {
      const iiPass = r.defensiveVerdict === "PASS" || r.defensiveVerdict === "NEAR PASS";
      const ccPass = r.coffeeCan === "SAURABH MUKHERJEA PASS" || r.coffeeCan === "NEAR PASS";
      if (fw === "II" && !iiPass) return false;
      if (fw === "CC" && !ccPass) return false;
      if (fw === "II+CC" && !(iiPass && ccPass)) return false;
      if (fw === "EITHER" && !(iiPass || ccPass)) return false;
    }
    return true;
  });

  return {
    rows: matched,
    totalUniverse: rows.length,
    matched: matched.length,
    appliedFilterSummary: applied,
  };
}

export { saurabhMukherjeaTest, intelligentInvestorScore, businessQualityScore, redFlagScan, assessValuation };
export { buildDcfBundle, buildReverseDcf, buildMarginOfSafety } from "./dcf";
export { compounderScore } from "./compounder-score";
export { buildComparison } from "./comparison";
export { buildThesisReview } from "./thesis-review";
export { buildFinalReport } from "./final-report";
export { buildRelativeValuation } from "./relative-valuation";
export { buildRuleReport, DEFAULT_RULE_CONFIG, type ConsensusCtx, type LenderCtx } from "./rules";
export { assessHardGates } from "./rules/hard-gates";
export { assessValuationStage } from "./rules/valuation-stage";
export { buildThesisBreakers } from "./rules/thesis-breakers";
export { buildCompoundingTest } from "./rules/compounding-test";

export { buildOrderBookAnalysis } from "./orders";
export { buildGrowthPotential } from "./growth-potential";
export { buildPriceAnalysis, buildPriceScenarios } from "./scenarios";
export { buildStockCard } from "./final-card";
