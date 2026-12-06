import type { CompanyProfile, YearlyFinancials, RedFlag, RedFlagReport } from "../../src/lib/engine/types";
import type { RuleFacts } from "../../src/lib/engine/rules/facts";
import type { FundLite } from "../../src/lib/engine/mutual-fund";
import { stdev } from "../../src/lib/engine/math";

const r2 = (x: number): number => Math.round(x * 100) / 100;

export const PROVENANCE = {
  source: "Synthetic test fixture",
  asOf: "2025-03-31",
  methodology: "Generated deterministically for unit tests",
  confidence: "illustrative" as const,
};

export function fy(over: Partial<YearlyFinancials> = {}): YearlyFinancials {
  return {
    fiscalYear: "FY2025",
    year: 2025,
    reportingDate: null,
    revenue: null,
    ebitda: null,
    ebit: null,
    otherIncome: null,
    exceptionalItems: null,
    interestExpense: null,
    tax: null,
    pat: null,
    eps: null,
    cfo: null,
    capex: null,
    fcf: null,
    equity: null,
    totalDebt: null,
    cash: null,
    shares: null,
    receivables: null,
    inventory: null,
    goodwill: null,
    currentAssets: null,
    currentLiabilities: null,
    totalAssets: null,
    grossProfit: null,
    promoterHolding: null,
    promoterPledge: null,
    dividendPerShare: null,
    auditor: "Test & Co",
    auditorQualification: null,
    relatedPartyShare: null,
    nimPct: null,
    gnpaPct: null,
    nnpaPct: null,
    creditCostPct: null,
    crarPct: null,
    casaPct: null,
    provisionCoveragePct: null,
    loanBook: null,
    deposits: null,
    costOfFundsPct: null,
    employeeCostPct: null,
    clientTopPct: null,
    ...over,
  };
}

export function profile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    id: "test-1",
    ticker: "TEST",
    name: "Test Company Ltd",
    exchanges: "NSE,BSE",
    sector: "Information Technology",
    industry: "IT Services",
    companyType: "industrial",
    listingYear: 2010,
    marketCapCr: 5000,
    price: 500,
    description: "Synthetic fixture company",
    businessOverview: "Synthetic fixture company",
    moatNotes: "Synthetic fixture company",
    managementNotes: "Synthetic fixture company",
    riskNotes: "Synthetic fixture company",
    moatScore: 6,
    w52High: 600,
    w52Low: 300,
    dataProvenance: PROVENANCE,
    ...over,
  };
}

export interface CompounderSpec {
  years?: number;
  startYear?: number;
  startRevenue?: number;
  revenueGrowthPct?: number;
  ebitMarginPct?: number;
  ebitdaMarginPct?: number;
  taxRatePct?: number;
  payoutPct?: number;
  startEquity?: number;
  debt?: number;
  cash?: number;
  shares?: number;
  interestRatePct?: number;
  promoterHolding?: number;
  promoterPledge?: number;
}

export function compounder(spec: CompounderSpec = {}): YearlyFinancials[] {
  const {
    years = 11,
    startYear = 2015,
    startRevenue = 100,
    revenueGrowthPct = 15,
    ebitMarginPct = 20,
    ebitdaMarginPct = 25,
    taxRatePct = 25,
    payoutPct = 30,
    startEquity = 100,
    debt = 20,
    cash = 10,
    shares = 10,
    interestRatePct = 10,
    promoterHolding = 55,
    promoterPledge = 0,
  } = spec;
  const out: YearlyFinancials[] = [];
  let revenue = startRevenue;
  let equity = startEquity;
  for (let i = 0; i < years; i++) {
    const year = startYear + i;
    if (i > 0) revenue = revenue * (1 + revenueGrowthPct / 100);
    const ebit = (revenue * ebitMarginPct) / 100;
    const ebitda = (revenue * ebitdaMarginPct) / 100;
    const interest = (debt * interestRatePct) / 100;
    const pbt = ebit - interest;
    const tax = pbt * (taxRatePct / 100);
    const pat = pbt - tax;
    const cfo = pat;
    const capex = pat * 0.4;
    const fcf = cfo - capex;
    const eps = pat / shares;
    out.push(
      fy({
        fiscalYear: `FY${year}`,
        year,
        revenue: r2(revenue),
        ebitda: r2(ebitda),
        ebit: r2(ebit),
        otherIncome: 1,
        exceptionalItems: 0,
        interestExpense: r2(interest),
        tax: r2(tax),
        pat: r2(pat),
        eps: r2(eps),
        cfo: r2(cfo),
        capex: r2(capex),
        fcf: r2(fcf),
        equity: r2(equity),
        totalDebt: debt,
        cash,
        shares,
        receivables: r2(revenue * 0.25),
        inventory: r2(revenue * 0.15),
        goodwill: 0,
        currentAssets: r2(revenue * 0.5),
        currentLiabilities: r2(revenue * 0.15),
        totalAssets: r2(equity + debt + revenue * 0.35),
        grossProfit: r2(revenue * 0.55),
        promoterHolding,
        promoterPledge,
        dividendPerShare: r2((eps * payoutPct) / 100),
      }),
    );
    equity = equity + pat * (1 - payoutPct / 100);
  }
  return out;
}

export function compounderProfile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return profile({
    id: "compounder-1",
    ticker: "CMPND",
    name: "Compounder Industries Ltd",
    sector: "Information Technology",
    industry: "IT Services",
    marketCapCr: 5000,
    price: 500,
    ...over,
  });
}

export interface BankSpec {
  years?: number;
  startYear?: number;
  startEquity?: number;
  roePct?: number;
  payoutPct?: number;
  shares?: number;

  loanGrowthPct?: number;
}

export function bankYears(spec: BankSpec = {}): YearlyFinancials[] {
  const { years = 11, startYear = 2015, startEquity = 100, roePct = 18, payoutPct = 20, shares = 10, loanGrowthPct = 16 } = spec;
  const out: YearlyFinancials[] = [];
  let equity = startEquity;

  let loans = startEquity * 8;
  for (let i = 0; i < years; i++) {
    const year = startYear + i;
    const pat = (equity * roePct) / 100;
    const tax = pat * 0.25;
    const pbt = pat + tax;
    const revenue = pbt / 0.35;
    const eps = pat / shares;
    out.push(
      fy({
        fiscalYear: `FY${year}`,
        year,
        revenue: r2(revenue),
        ebitda: null,
        ebit: r2(pbt),
        interestExpense: null,
        tax: r2(tax),
        pat: r2(pat),
        eps: r2(eps),
        cfo: null,
        capex: null,
        fcf: null,
        equity: r2(equity),
        totalDebt: null,
        cash: null,
        shares,
        receivables: null,
        inventory: null,
        goodwill: 0,
        currentAssets: null,
        currentLiabilities: null,
        totalAssets: r2(equity * 12),
        grossProfit: null,
        promoterHolding: 40,
        promoterPledge: 0,
        dividendPerShare: r2((eps * payoutPct) / 100),
        nimPct: 4.2,
        gnpaPct: 1.5,
        nnpaPct: 0.6,
        creditCostPct: 0.5,
        crarPct: 16,
        casaPct: 45,
        provisionCoveragePct: 70,
        loanBook: r2(loans),
        deposits: r2(equity * 9),
        costOfFundsPct: 5,
        employeeCostPct: 35,
        clientTopPct: null,
      }),
    );
    equity = equity + pat * (1 - payoutPct / 100);
    loans *= 1 + loanGrowthPct / 100;
  }
  return out;
}

export function bankProfile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return profile({
    id: "bank-1",
    ticker: "BNKSY",
    name: "Test Bank Ltd",
    sector: "Financial Services",
    industry: "Private Sector Bank",
    companyType: "financial",
    marketCapCr: 3000,
    price: 300,
    ...over,
  });
}

export function cyclicalYears(years = 11, startYear = 2015): YearlyFinancials[] {
  const out: YearlyFinancials[] = [];
  let revenue = 100;
  let equity = 120;
  for (let i = 0; i < years; i++) {
    const year = startYear + i;
    const growth = i === 0 ? 0 : i % 2 === 1 ? 25 : 5;
    if (i > 0) revenue = revenue * (1 + growth / 100);
    const margin = [28, 18, 8, 14][i % 4];
    const ebit = (revenue * margin) / 100;
    const interest = 8;
    const pbt = ebit - interest;
    const tax = Math.max(pbt, 0) * 0.25;
    const pat = pbt - tax;
    const cfo = pat * 0.9;
    const capex = Math.max(pat * 0.6, 0);
    const fcf = cfo - capex;
    out.push(
      fy({
        fiscalYear: `FY${year}`,
        year,
        revenue: r2(revenue),
        ebitda: r2(ebit * 1.3),
        ebit: r2(ebit),
        interestExpense: interest,
        tax: r2(tax),
        pat: r2(pat),
        eps: r2(pat / 10),
        cfo: r2(cfo),
        capex: r2(capex),
        fcf: r2(fcf),
        equity: r2(equity),
        totalDebt: 80,
        cash: 5,
        shares: 10,
        receivables: r2(revenue * 0.2),
        inventory: r2(revenue * 0.25),
        goodwill: 0,
        currentAssets: r2(revenue * 0.6),
        currentLiabilities: r2(revenue * 0.25),
        totalAssets: r2(equity + 80 + revenue * 0.3),
        grossProfit: r2(revenue * 0.4),
        promoterHolding: 60,
        promoterPledge: 5,
        dividendPerShare: pat > 0 ? r2((pat / 10) * 0.25) : 0,
      }),
    );
    equity = equity + Math.max(pat, 0) * 0.6;
  }
  return out;
}

export function cyclicalProfile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return profile({
    id: "cyclical-1",
    ticker: "CYCLS",
    name: "Cyclical Metals Ltd",
    sector: "Materials",
    industry: "Steel",
    marketCapCr: 2000,
    price: 200,
    ...over,
  });
}

export function lossMakerYears(years = 6, startYear = 2020): YearlyFinancials[] {
  const out: YearlyFinancials[] = [];
  let revenue = 100;
  for (let i = 0; i < years; i++) {
    const year = startYear + i;
    if (i > 0) revenue = revenue * 0.9;
    const ebit = (revenue * 3) / 100;
    const interest = 9;
    const pbt = ebit - interest;
    out.push(
      fy({
        fiscalYear: `FY${year}`,
        year,
        revenue: r2(revenue),
        ebitda: r2(ebit * 1.2),
        ebit: r2(ebit),
        interestExpense: interest,
        tax: 0,
        pat: r2(pbt),
        eps: r2(pbt / 10),
        cfo: r2(pbt * 0.5),
        capex: 2,
        fcf: r2(pbt * 0.5 - 2),
        equity: r2(Math.max(50 - i * 8, 5)),
        totalDebt: 70,
        cash: 3,
        shares: 10,
        receivables: r2(revenue * 0.4),
        inventory: r2(revenue * 0.3),
        goodwill: 20,
        currentAssets: r2(revenue * 0.7),
        currentLiabilities: r2(revenue * 0.5),
        totalAssets: r2(120 - i * 8),
        grossProfit: r2(revenue * 0.25),
        promoterHolding: 70,
        promoterPledge: 40,
        dividendPerShare: 0,
      }),
    );
  }
  return out;
}

export function gapperYears(): YearlyFinancials[] {
  return [
    fy({ fiscalYear: "FY2021", year: 2021, revenue: 100, equity: 60, shares: 10, pat: 8, ebit: 12, totalDebt: 20 }),
    fy({ fiscalYear: "FY2022", year: 2022, revenue: null, equity: 65, shares: 10, pat: null, ebit: null, totalDebt: 20 }),
    fy({ fiscalYear: "FY2023", year: 2023, revenue: 130, equity: 70, shares: 10, pat: 10, ebit: 16, totalDebt: 18, ebitda: null, cfo: null, fcf: null }),
    fy({ fiscalYear: "FY2024", year: 2024, revenue: 150, equity: 75, shares: 10, pat: 12, ebit: 19, totalDebt: 18, ebitda: 24, cfo: 11, fcf: 6, dividendPerShare: 2 }),
    fy({ fiscalYear: "FY2025", year: 2025, revenue: 170, equity: 80, shares: 10, pat: 14, ebit: 22, totalDebt: 16, ebitda: 28, cfo: 13, fcf: 8, dividendPerShare: 2.5 }),
  ];
}

export function approx(a: number | null | undefined, b: number | null | undefined, tol = 0.01): boolean {
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  return Math.abs(a - b) <= tol;
}

export function makeFacts(over: Partial<RuleFacts> = {}): RuleFacts {
  const base = {
    financial: false,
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

    lossYears10y: 0, dividendStreakLatest: 0, fcfDisclosedYears: 11,
    cfoPatAvg5y: null, fcfPatAvg5y: null, receivablesGrowthExcessPp: null, inventoryGrowthExcessPp: null,
    debtCagr5y: null, ebitdaCagr5yForDebtCheck: null, otherIncomePctOfPbt: null, exceptionalPctOfPbt: null,
    pe: null, peAvg3y: null, pb: null, evEbitda: null, evEbit: null, pFcf: null, fcfYieldPct: null, earningsYieldPct: null, peg: null,

    pCfo: null as null, numAnalysts: null as null,
    forwardPe: null as null, medianHistPe5y: null, medianHistPe10y: null, medianHistPb5y: null,
    peVs5yPct: null, peVs10yPct: null, sectorMedianPe: null, peerMedianPe: null,
    bvpsValue: null, tangibleBookCr: null, priceToTangibleBook: null,
    dividendYearsPaid: 0, dividendYearsTotal: 11, dividendPayoutAvgPct: null,
    epsAvg7y: null as null,
    ttmEps: null as null,
    interestCoverage: null, interestCoverageAvg7y: null as null, interestCoverageMin10y: null as null, netDebtToEbitda: null, debtToFcfYears: null, cfoToDebtYears: null,
    reinvestmentRatePct: null, impliedGrowthPct: null,
    moatScore: null, promoterHoldingFirst: null, promoterHoldingLatest: null, promoterPledgeLatest: null,
    promoterRemunerationCr: null as null, kmpTotalPayCr: null as null,
    relatedPartySharePct: null, auditorQualification: null, dividendPayoutLatestPct: null,
    epsDeclineStreakYears: 0, epsDepthRatio: null, fcfNegativeYearsOf5: 0, fcfYearsOf5: 5, fcfPositiveYears: 0,
    cfoPatAvg3y: null, ebitdaMarginRetention: null, grossMarginRangePp: null, grossMarginTrendPp: null, bvpsCagr5y: null, priceToSalesRatio: null, roceYearsAbovePct: null,
    assetTurnoverLatest: null, assetTurnoverAvg5y: null,
    sectorEngineKey: "manufacturing" as const,
    sectorEngineTitle: "Manufacturing & Asset-Based",
    nimPct: null, nimAvg5y: null, gnpaPct: null, gnpa3yAgo: null, gnpaTrendPp: null, nnpaPct: null,
    creditCostPct: null, creditCostAvg5y: null, crarPct: null, crarMin5y: null, casaPct: null, casaAvg5y: null,
    provisionCoveragePct: null, costOfFundsPct: null, costOfFundsAvg5y: null, loanBookCr: null, depositsCr: null,
    loanGrowth5yPct: null, loanGrowth1yPct: null, depositGrowth5yPct: null,
    employeeCostPct: null, employeeCostAvg5y: null, clientTopPct: null, clientTopAvg5y: null,

    embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
    evGrowthPct: null, bookGrowthPct: null, lenderSnapshot: null,
  };
  return { ...base, ...over } as RuleFacts;
}

export function fund(partial: Partial<FundLite> = {}): FundLite {
  return {
    schemeName: "Test Fund",
    amfiCode: "123456",
    fundHouse: "Test AMC",
    category: "Large Cap",
    tier: "deep",
    nav: 100,
    navDate: "2026-09-04",
    aumCr: 10_000,
    expenseRatioPct: 0.6,
    return1yPct: null,
    return3yCagrPct: null,
    return5yCagrPct: null,
    returnSiP5yXirrPct: null,
    riskLevel: null,
    fundManager: null,
    inceptionDateKey: null,
    fundScore: null,
    ...partial,
  };
}

export const meanOf = (xs: (number | null | undefined)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null && x !== undefined);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};

export const stdevOf = stdev;

export function redFlags(list: Partial<RedFlag>[] = []): RedFlagReport {
  const flags: RedFlag[] = list.map((f, i) => ({
    key: f.key ?? `flag-${i}`,
    rule: f.rule ?? `Rule ${i}`,
    severity: f.severity ?? "low",
    message: f.message ?? `Potential Risk — Requires Investigation: flag ${i} message.`,
    evidence: f.evidence ?? ["e"],
    yearsAffected: f.yearsAffected ?? ["FY2024"],
  }));
  return {
    flags,
    highCount: flags.filter((f) => f.severity === "high").length,
    mediumCount: flags.filter((f) => f.severity === "medium").length,
    lowCount: flags.filter((f) => f.severity === "low").length,
    cleanCount: 0,
    checkedRules: list.length,
    insufficientCount: 0,
  };
}

export function decayMonth12(slowPct: number, fastPct: number): number {
  let cumulative = 1;
  for (let j = 1; j <= 12; j++) {
    const monthAnnualPct = slowPct + fastPct * Math.pow(0.5, j / 6);
    cumulative *= 1 + (Math.pow(1 + monthAnnualPct / 100, 1 / 12) - 1);
  }
  return (cumulative - 1) * 100;
}
