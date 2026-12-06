import type { CompanyProfile, YearlyFinancials, PeerRow } from "../types";
import { industryGroup as classifyIndustryGroup, type IndustryGroup } from "../industry";
import { currentRatio, quickRatio, workingCapital, roa, roe, roic as roicOf, grossMargin, fcfMargin, bvps, tangibleBook, debtToFcf, cfoToDebt, debtToEquity, fcfToPat, netDebt, netDebtToEbitda, marketValuation, fieldCagr, latestWith, pbtOf} from "../metrics";
import { mean, median, yoyGrowth, prevAdjacent, safeDiv } from "../math";

export interface RuleFacts {
  financial: boolean;
  utilityLike: boolean;
  periodLabel: string;
  latestLabel: string;
  yearsCount: number;

  latest: YearlyFinancials | null;
  prev: YearlyFinancials | null;

  marketCapCr: number | null;
  price: number | null;

  currentRatio: number | null;
  quickRatio: number | null;
  workingCapitalCr: number | null;
  debtToEquity: number | null;
  netDebtCr: number | null;
  totalDebtCr: number | null;

  roePct: number | null;
  rocePct: number | null;
  roicPct: number | null;
  roaPct: number | null;
  grossMarginPct: number | null;
  ebitdaMarginPct: number | null;
  ebitMarginPct: number | null;
  netMarginPct: number | null;
  fcfMarginPct: number | null;

  roeAvg10y: number | null;
  roceAvg10y: number | null;
  roicAvg10y: number | null;
  roaAvg10y: number | null;
  grossMarginAvg10y: number | null;
  ebitdaMarginAvg10y: number | null;
  netMarginAvg10y: number | null;
  fcfMarginAvg10y: number | null;
  currentRatioAvg10y: number | null;

  revenueCagr3y: number | null;
  revenueCagr5y: number | null;
  revenueCagr10y: number | null;
  epsCagr3y: number | null;
  epsCagr5y: number | null;
  epsCagr10y: number | null;
  patCagr3y: number | null;
  patCagr5y: number | null;
  patCagr10y: number | null;

  marginalRoicPct?: number | null;

  ownerEarningsAvg3yCr?: number | null;

  capexDepAvg3yRatio?: number | null;
  ebitdaCagr5y: number | null;
  ebitdaCagr10y: number | null;
  fcfCagr5y: number | null;
  fcfCagr10y: number | null;
  sharesCagr10y: number | null;

  revenueGrowthConsistencyPct: number | null;

  profitableYearsPct: number | null;
  lossYears: number;

  lossYears10y?: number;

  cfoPatAvg5y: number | null;
  fcfPatAvg5y: number | null;

  receivablesGrowthExcessPp: number | null;
  inventoryGrowthExcessPp: number | null;

  cwipShareLatest?: number | null;

  cwipShareHighStreakYears?: number | null;

  cwipShareTestedYears?: number;
  debtCagr5y: number | null;
  ebitdaCagr5yForDebtCheck: number | null;
  otherIncomePctOfPbt: number | null;
  exceptionalPctOfPbt: number | null;

  pe: number | null;

  peAvg3y?: number | null;
  pb: number | null;
  evEbitda: number | null;
  evEbit: number | null;
  pFcf: number | null;

  pCfo?: number | null;
  fcfYieldPct: number | null;
  earningsYieldPct: number | null;
  peg: number | null;

  forwardPe: number | null;

  numAnalysts?: number | null;
  medianHistPe5y: number | null;
  medianHistPe10y: number | null;
  medianHistPb5y: number | null;
  peVs5yPct: number | null;
  peVs10yPct: number | null;
  sectorMedianPe: number | null;
  peerMedianPe: number | null;

  bvpsValue: number | null;
  tangibleBookCr: number | null;
  priceToTangibleBook: number | null;

  dividendYearsPaid: number;
  dividendYearsTotal: number;

  lossYears5y?: number | null;

  latestDividendPerShare?: number | null;

  epsFirstYear?: number | null;

  epsLatestYear?: number | null;

  dividendStreakLatest?: number;

  dividendStreakBrokenByMissingData?: boolean;

  dividendRaiseStreakYears?: number;

  cfoEbitdaCum5y?: number | null;
  dividendPayoutAvgPct: number | null;

  epsAvg7y?: number | null;

  ttmEps?: number | null;

  interestCoverage: number | null;

  interestCoverageAvg7y?: number | null;

  interestCoverageMin10y?: number | null;

  interestCoveragePoorestYearMin?: number;

  coverageIndustryClass?: string;
  netDebtToEbitda: number | null;
  debtToFcfYears: number | null;
  cfoToDebtYears: number | null;

  reinvestmentRatePct: number | null;

  impliedGrowthPct: number | null;

  moatScore: number | null;

  guidanceDirection?: string | null;
  promoterHoldingFirst: number | null;
  promoterHoldingLatest: number | null;
  promoterPledgeLatest: number | null;

  promoterRemunerationCr?: number | null;

  kmpTotalPayCr?: number | null;
  relatedPartySharePct: number | null;
  auditorQualification: string | null;
  dividendPayoutLatestPct: number | null;

  epsDeclineStreakYears: number;

  epsDepthRatio: number | null;

  fcfNegativeYearsOf5: number;

  fcfYearsOf5: number;

  fcfPositiveYears: number;

  fcfDisclosedYears?: number;

  cfoPatAvg3y: number | null;

  ebitdaMarginRetention: number | null;

  grossMarginRangePp: number | null;

  grossMarginTrendPp: number | null;

  bvpsCagr5y: number | null;

  priceToSalesRatio: number | null;

  roceYearsAbovePct: number | null;

  marginSeriesPct?: {
    gross: (number | null)[];
    ebitda: (number | null)[];
    net: (number | null)[];
    fcf: (number | null)[];
  };

  returnsSeriesPct?: {
    roce: (number | null)[];
    roic: (number | null)[];
    roe: (number | null)[];
    roa: (number | null)[];
  };

  revenueGrowthSeriesPct?: (number | null)[];

  assetTurnoverLatest: number | null;

  assetTurnoverAvg5y: number | null;

  sectorEngineKey: "bank" | "nbfc" | "insurance" | "it" | "consumer" | "manufacturing";

  industryGroup?: IndustryGroup | null;
  sectorEngineTitle: string;
  nimPct: number | null;
  nimAvg5y: number | null;
  gnpaPct: number | null;
  gnpa3yAgo: number | null;
  gnpaTrendPp: number | null;
  nnpaPct: number | null;
  creditCostPct: number | null;
  creditCostAvg5y: number | null;
  crarPct: number | null;
  crarMin5y: number | null;
  casaPct: number | null;
  casaAvg5y: number | null;
  provisionCoveragePct: number | null;
  costOfFundsPct: number | null;
  costOfFundsAvg5y: number | null;
  loanBookCr: number | null;
  depositsCr: number | null;
  loanGrowth5yPct: number | null;
  loanGrowth1yPct: number | null;

  loanGrowthYearsTested?: number | null;

  loanGrowthYearsPassed?: number | null;

  loanGrowthMinPct?: number | null;
  depositGrowth5yPct: number | null;
  employeeCostPct: number | null;
  employeeCostAvg5y: number | null;
  clientTopPct: number | null;
  clientTopAvg5y: number | null;

  embeddedValueCr: number | null;

  vnbMarginPct: number | null;

  combinedRatioPct: number | null;

  solvencyRatioPct: number | null;

  evGrowthPct: number | null;

  bookGrowthPct: number | null;

  lenderSnapshot: LenderSnapshotProvenance | null;
}

export interface LenderSnapshotProvenance {
  quarterLabel: string;
  sourceUrl: string | null;
  capturedAt: string;

  filledKeys: string[];
}

export interface SectorPeersCtx {
  pe?: number | null;
  evEbitda?: number | null;
  pb?: number | null;
  peers?: PeerRow[];
}

export interface ConsensusCtx {

  forwardPe?: number | null;

  targetMeanPrice?: number | null;

  numAnalysts?: number | null;
}

export interface LenderCtx {

  quarterLabel: string | null;
  nimPct: number | null;
  casaPct: number | null;
  crarPct: number | null;
  provisionCoveragePct: number | null;
  costOfFundsPct: number | null;
  creditCostPct: number | null;

  loanBookCr: number | null;

  aumCr: number | null;
  depositCr: number | null;

  embeddedValueCr: number | null;

  vnbMarginPct: number | null;

  combinedRatioPct: number | null;

  solvencyRatioPct: number | null;

  prevEmbeddedValueCr: number | null;

  prevBookCr: number | null;

  gapYears: number | null;

  sourceUrl: string | null;

  capturedAt: string | null;
}

const avgOf = (arr: (number | null | undefined)[]): number | null => mean(arr);

export function recencyWeightedAvg(
  values: (number | null)[],
  halfLifeYears = 4
): number | null {
  const useDecay = typeof halfLifeYears === "number" && Number.isFinite(halfLifeYears) && halfLifeYears > 0;
  const last = values.length - 1;
  let sumWx = 0;
  let sumW = 0;
  let count = 0;
  for (let i = 0; i <= last; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) continue;
    const ageYears = last - i;
    const w = useDecay ? Math.pow(0.5, ageYears / halfLifeYears) : 1;
    sumWx += w * v;
    sumW += w;
    count++;
  }
  if (count < 2 || sumW <= 0) return null;
  return sumWx / sumW;
}

export interface QuarterlyEpsWindow {

  periodEndKey: string;

  eps?: number | null;
}

export function buildRuleFacts(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  sector?: SectorPeersCtx,
  consensus?: ConsensusCtx,
  lender?: LenderCtx,
  quarterly?: ReadonlyArray<QuarterlyEpsWindow> | null
): RuleFacts {
  const financial = profile.companyType === "financial";
  const utilityLike = (() => {
    const sector = (profile.sector ?? "").toLowerCase();
    const industry = (profile.industry ?? "").toLowerCase();
    return ["power", "utility", "utilities", "electric utilities", "gas distribution", "transmission", "generation"].some(
      (h) => sector.includes(h) || industry.includes(h)
    );
  })();
  const n = financials.length;
  const latest = n > 0 ? financials[n - 1] : null;
  const periodLabel = n > 1 ? `${financials[0].fiscalYear}–${financials[n - 1].fiscalYear}` : (financials[0]?.fiscalYear ?? "—");
  const latestLabel = latest?.fiscalYear ?? "—";

  const val = marketValuation(profile, latest ?? undefined, sector?.pe ?? null);
  const lastIdx = n - 1;

  const series = financials.map((fy, i) => ({

    roe: financial ? null : roe(fy, prevAdjacent(financials, i)),
    roce: null as number | null,
    roic: null as number | null,
    roa: roa(fy),
    gm: grossMargin(fy),
    ebitdaM:
      fy.ebitda != null && fy.revenue != null && (fy.revenue as number) !== 0
        ? ((fy.ebitda as number) / (fy.revenue as number)) * 100
        : null,
    netM:
      fy.pat != null && fy.revenue != null && (fy.revenue as number) !== 0
        ? ((fy.pat as number) / (fy.revenue as number)) * 100
        : null,
    fcfM: fcfMargin(fy),
    cr: currentRatio(fy),
    cfoPat: fy.cfo != null && fy.pat != null && (fy.pat as number) !== 0 ? (fy.cfo as number) / (fy.pat as number) : null,
    fcfPat: fcfToPat(fy),
  }));
  const roceSeries = financials.map((fy, i) => {
    const p = prevAdjacent(financials, i);
    if (financial) {
      const avgEquity =
        fy.pat != null && fy.equity != null && p && p.equity != null
          ? (fy.equity + p.equity) / 2
          : null;
      return avgEquity != null && avgEquity !== 0 ? (fy.pat! / avgEquity) * 100 : null;
    }
    if ((fy.ebit ?? null) === null) return null;
    const ce = (f: YearlyFinancials) =>
      f.totalDebt != null && f.equity != null ? f.totalDebt + f.equity : null;
    const ceNow = ce(fy);
    const cePrev = p ? ce(p) : null;
    const avgCe = cePrev === null ? ceNow : ceNow === null ? cePrev : (ceNow + cePrev) / 2;
    return avgCe != null && avgCe !== 0 ? ((fy.ebit as number) / avgCe) * 100 : null;
  });

  const roicSeries = financials.map((fy, i) => {
    const p = prevAdjacent(financials, i);
    return roicOf(fy, p);
  });
  series.forEach((s, i) => {
    s.roce = roceSeries[i];
    s.roic = roicSeries[i];
    if (financial) s.roe = roceSeries[i];
  });

  const epsCagr10 = fieldCagr(financials, "eps", 10);
  const peg = val.pe !== null && val.pe > 0 && epsCagr10 !== null && epsCagr10 > 0 ? val.pe / epsCagr10 : null;

  const marginalRoicPct = (() => {
    for (let i = financials.length - 1; i > 0; i--) {
      const now = financials[i]!;
      const prev = financials[i - 1]!;
      if (financial) {
        if (now.pat == null || prev.pat == null || now.equity == null || prev.equity == null) continue;
        const dEq = now.equity - prev.equity;
        if (dEq > 0) return ((now.pat - prev.pat) / dEq) * 100;
      } else {
        if (now.ebit == null || prev.ebit == null) continue;
        if (now.totalDebt == null || now.equity == null || prev.totalDebt == null || prev.equity == null) continue;
        const dCe = now.totalDebt + now.equity - (prev.totalDebt + prev.equity);
        if (dCe > 0) return ((now.ebit - prev.ebit) / dCe) * 100;
      }
    }
    return null;
  })();

  const ownerEarningsAvg3yCr = (() => {
    const years = financials.slice(-3).filter((fy) => fy.pat != null && fy.depreciation != null && fy.capex != null);
    if (years.length < 3) return null;
    const vals = years.map((fy) => (fy.pat as number) + (fy.depreciation as number) - (fy.capex as number));
    return vals.reduce((a, b) => a + b, 0) / 3;
  })();
  const capexDepAvg3yRatio = (() => {
    const years = financials.slice(-3).filter((fy) => fy.capex != null && fy.depreciation != null && (fy.depreciation as number) > 0);
    if (years.length < 3) return null;
    const vals = years.map((fy) => (fy.capex as number) / (fy.depreciation as number));
    return vals.reduce((a, b) => a + b, 0) / 3;
  })();

  const ttmEps = (() => {
    if (!quarterly || quarterly.length < 4) return null;
    const win = quarterly.slice(-4);
    for (let i = 0; i < 4; i++) {
      if (win[i]!.eps == null) return null;
    }
    for (let i = 1; i < 4; i++) {
      const prevMs = Date.parse(win[i - 1]!.periodEndKey);
      const nowMs = Date.parse(win[i]!.periodEndKey);
      if (!Number.isFinite(prevMs) || !Number.isFinite(nowMs)) return null;
      const gapDays = (nowMs - prevMs) / 86_400_000;
      if (gapDays < 80 || gapDays > 100) return null;
    }
    return win.reduce((s, q) => s + (q.eps as number), 0);
  })();

  const pCfo = (() => {
    const mcap = profile.marketCapCr ?? null;
    const r = safeDiv(mcap, latest?.cfo ?? null);
    return r === null || r < 0 ? null : r;
  })();

  const epsAvg7y = (() => {
    const vals = financials.map((f) => f.eps ?? null).filter((e): e is number => e !== null);
    if (vals.length < 4) return null;
    return mean(vals.slice(-7));
  })();

  const coverageSeries = financials.map((f) => safeDiv(f.ebit ?? null, f.interestExpense ?? null));
  const coverage7 = coverageSeries.slice(-7).filter((c): c is number => c !== null);
  const interestCoverageAvg7y = coverage7.length >= 4 ? mean(coverage7) : null;
  const coverage10 = coverageSeries.slice(-10).filter((c): c is number => c !== null);
  const interestCoverageMin10y = coverage10.length >= 4 ? Math.min(...coverage10) : null;

  const coverageIndustryClass = (() => {
    const sector = (profile.sector ?? "").toLowerCase();
    const industry = (profile.industry ?? "").toLowerCase();
    const hit = (...needles: string[]) => needles.some((n) => sector.includes(n) || industry.includes(n));
    if (hit("railway", "railroad", " rail ", "railways")) return "railroad";
    if (hit("oil")) return "industrial";
    if (hit("power", "utility", "utilities", "electric", "electricity", "telecom", "telecommunication", " gas", "gas ")) {
      return "utility";
    }
    if (hit("retail")) return "retail";
    return "industrial";
  })();
  const interestCoveragePoorestYearMin =
    coverageIndustryClass === "utility" ? 3 : coverageIndustryClass === "railroad" || coverageIndustryClass === "retail" ? 4 : 5;


  const histPes = financials.slice(-6, -1).map((f) => f.histPe ?? null);

  const histPes10 = financials.slice(-11, -1).map((f) => f.histPe ?? null);
  const histPbs = financials.slice(-6, -1).map((f) => f.histPb ?? null);
  const medianHistPe5y = median(histPes);
  const medianHistPe10y = median(histPes10);
  const medianHistPb5y = median(histPbs);
  const peVs5yPct =
    val.pe !== null && medianHistPe5y !== null && medianHistPe5y > 0
      ? ((val.pe - medianHistPe5y) / medianHistPe5y) * 100
      : null;
  const peVs10yPct =
    val.pe !== null && medianHistPe10y !== null && medianHistPe10y > 0
      ? ((val.pe - medianHistPe10y) / medianHistPe10y) * 100
      : null;

  const peerPes = (sector?.peers ?? []).filter((p) => p.ticker !== profile.ticker && p.pe != null && p.pe > 0).map((p) => p.pe as number);
  const peerMedianPe = peerPes.length >= 3 ? median(peerPes) : null;

  const prev = n > 1 ? prevAdjacent(financials, n - 1) ?? null : null;
  const revGrowthLast = latest && prev ? yoyGrowth(prev.revenue ?? null, latest.revenue ?? null) : null;
  const recGrowthLast = latest && prev ? yoyGrowth(prev.receivables ?? null, latest.receivables ?? null) : null;
  const invGrowthLast = latest && prev ? yoyGrowth(prev.inventory ?? null, latest.inventory ?? null) : null;

  const pbtLatest = latest ? pbtOf(latest) : null;
  const otherIncomePctOfPbt =
    latest && pbtLatest !== null && pbtLatest > 0
      ? ((latest.otherIncome ?? 0) / pbtLatest) * 100
      : null;
  const exceptionalPctOfPbt =
    latest && pbtLatest !== null && pbtLatest > 0
      ? (Math.abs(latest.exceptionalItems ?? 0) / pbtLatest) * 100
      : null;

  const dividendYearsPaid = financials.filter((f) => (f.dividendPerShare ?? null) !== null && (f.dividendPerShare as number) > 0).length;
  const dividendYearsTotal = financials.length;

  const latestDividendPerShare = latest ? (latest.dividendPerShare ?? null) : null;
  const epsFirstYear = financials.length > 0 ? (financials[0].eps ?? null) : null;
  const epsLatestYear = latest ? (latest.eps ?? null) : null;

  const dividendStreakLatest = (() => {
    let streak = 0;
    for (let i = financials.length - 1; i >= 0; i--) {
      const d = financials[i].dividendPerShare ?? null;
      if (d !== null && d > 0) streak++;
      else break;
    }
    return streak;
  })();

  const dividendStreakBrokenByMissingData = (() => {
    for (let i = financials.length - 1; i >= 0; i--) {
      const d = financials[i].dividendPerShare ?? null;
      if (d !== null && d > 0) continue;
      return d === null;
    }
    return false;
  })();

  const dividendRaiseStreakYears = (() => {
    let streak = 0;
    for (let i = financials.length - 1; i >= 1; i--) {
      const d = financials[i].dividendPerShare ?? null;
      const p = financials[i - 1].dividendPerShare ?? null;
      if (d !== null && p !== null && d > p) streak++;
      else break;
    }
    return streak;
  })();

  const cfoEbitdaCum5y = (() => {
    const win = financials.slice(-5);
    let cfoSum = 0;
    let ebitdaSum = 0;
    let pairs = 0;
    for (const y of win) {
      const c = y.cfo ?? null;
      const e = y.ebitda ?? null;
      if (c !== null && e !== null) {
        cfoSum += c;
        ebitdaSum += e;
        pairs++;
      }
    }
    if (pairs < 3 || !(ebitdaSum > 0)) return null;
    return cfoSum / ebitdaSum;
  })();

  const dividendPayoutAvgPct = (() => {
    const arr = financials.slice(-5).map((f) =>
      f.dividendPerShare != null && f.pat != null && f.pat > 0 && f.shares != null
        ? ((f.dividendPerShare * f.shares) / f.pat) * 100
        : null
    );
    return avgOf(arr);
  })();

  const reinvestmentRatePct = (() => {
    if (!latest || latest.ebitda == null || latest.ebitda <= 0) return null;
    const fcf = latest.fcf ?? null;
    if (fcf === null) return null;

    const rr = 1 - fcf / latest.ebitda;
    return Math.max(0, Math.min(1, rr)) * 100;
  })();
  const roicLatest = roicSeries[lastIdx] ?? null;
  const impliedGrowthPct =
    reinvestmentRatePct !== null && roicLatest !== null
      ? (reinvestmentRatePct / 100) * roicLatest
      : null;

  const revGrowths = financials
    .map((f, i) => {
      const p = prevAdjacent(financials, i);
      return p ? yoyGrowth(p.revenue ?? null, f.revenue ?? null) : null;
    })
    .filter((g): g is number => g !== null);
  const consistency = revGrowths.length ? (revGrowths.filter((g) => g > 0).length / revGrowths.length) * 100 : null;

  const revenueGrowthSeries = financials.map((f, i) => {
    const p = prevAdjacent(financials, i);
    return p ? yoyGrowth(p.revenue ?? null, f.revenue ?? null) : null;
  });

  const isLossYear = (f: YearlyFinancials): boolean => (f.pat ?? null) !== null && (f.pat as number) <= 0;
  const lossYears = financials.filter(isLossYear).length;
  const lossYears5y = financials.slice(-5).filter(isLossYear).length;
  const lossYears10y = financials.slice(-10).filter(isLossYear).length;
  const profitablePct = financials.length
    ? ((financials.length - lossYears) / financials.length) * 100
    : null;

  const tbv = latest ? tangibleBook(latest) : null;
  const priceToTbv =
    profile.marketCapCr != null && tbv != null && tbv > 0 ? profile.marketCapCr / tbv : null;

  const epsSeries = financials.map((f) => f.eps ?? null);
  const nEps = epsSeries.filter((e): e is number => e !== null).length;
  let epsDeclineStreak = 0;
  for (let i = epsSeries.length - 1; i > 0; i--) {
    const cur = epsSeries[i];
    const prv = epsSeries[i - 1];
    if (cur === null || prv === null || prv <= 0) break;
    if (cur < prv) epsDeclineStreak++;
    else break;
  }
  const epsDepthIdx = Math.max(0, epsSeries.length - 1 - Math.min(3, nEps - 1));
  const epsDepthRatio =
    latest?.eps != null && epsDepthIdx >= 0 && epsSeries[epsDepthIdx] != null && (epsSeries[epsDepthIdx] as number) > 0
      ? (latest.eps as number) / (epsSeries[epsDepthIdx] as number)
      : null;
  const last5 = financials.slice(-5);
  const fcfNegativeYearsOf5 = last5.filter((f) => (f.fcf ?? null) !== null && (f.fcf as number) <= 0).length;
  const fcfYearsOf5 = last5.filter((f) => (f.fcf ?? null) !== null).length;
  const fcfPositiveYears = financials.filter((f) => (f.fcf ?? null) !== null && (f.fcf as number) > 0).length;

  const fcfDisclosedYears = financials.filter((f) => (f.fcf ?? null) !== null).length;
  const cfoPatAvg3y = avgOf(series.slice(-3).map((s) => s.cfoPat));
  const ebitdaM10avg = avgOf(series.slice(-10).map((s) => s.ebitdaM));
  const ebitdaMarginRetention =
    series[lastIdx]?.ebitdaM != null && ebitdaM10avg !== null && (ebitdaM10avg as number) > 0
      ? (series[lastIdx].ebitdaM as number) / (ebitdaM10avg as number)
      : null;
  const gmSeries = series.map((s) => s.gm).filter((g): g is number => g !== null);
  const grossMarginRangePp = gmSeries.length >= 2 ? Math.max(...gmSeries) - Math.min(...gmSeries) : null;

  const gmLatest = gmSeries.length ? gmSeries[gmSeries.length - 1] : null;
  const gmBack = gmSeries.length >= 6 ? gmSeries[gmSeries.length - 6] : gmSeries.length ? gmSeries[0] : null;
  const grossMarginTrendPp = gmLatest !== null && gmBack !== null ? gmLatest - gmBack : null;

  const bvpsPts = financials
    .slice(-6)
    .map((fy) => ({
      year: fy.year,
      bvps:
        (fy.equity ?? null) !== null && (fy.shares ?? null) !== null && (fy.shares as number) > 0
          ? (fy.equity as number) / (fy.shares as number)
          : null,
    }))
    .filter((p): p is { year: number; bvps: number } => p.bvps !== null);
  let bvpsCagr5y: number | null = null;
  if (bvpsPts.length >= 2) {
    const firstPt = bvpsPts[0];
    const lastPt = bvpsPts[bvpsPts.length - 1];
    const yrs = lastPt.year - firstPt.year;
    if (yrs >= 3 && firstPt.bvps > 0 && lastPt.bvps > 0) {
      bvpsCagr5y = (Math.pow(lastPt.bvps / firstPt.bvps, 1 / yrs) - 1) * 100;
    }
  }

  const priceToSalesRatio =
    (profile.marketCapCr ?? null) !== null &&
    (latest?.revenue ?? null) !== null &&
    (latest?.revenue as number) > 0
      ? (profile.marketCapCr as number) / (latest?.revenue as number)
      : null;
  const roceVals = series.map((s) => s.roce).filter((r): r is number => r !== null);
  const roceYearsAbovePct = roceVals.length
    ? (roceVals.filter((r) => r >= 15).length / roceVals.length) * 100
    : null;
  const at = (fy: YearlyFinancials | null): number | null =>
    fy && (fy.revenue ?? null) !== null && (fy.totalAssets ?? null) !== null && (fy.totalAssets as number) > 0
      ? (fy.revenue as number) / (fy.totalAssets as number)
      : null;
  const atSeries = financials.slice(-5).map(at).filter((t): t is number => t !== null);

  const sectorEngine = resolveSectorEngine(profile);
  const sec = (pick: (f: YearlyFinancials) => number | null): number | null =>
    last5.length ? pick(last5[last5.length - 1]) : null;
  const secAvg5 = (pick: (f: YearlyFinancials) => number | null): number | null =>
    avgOf(last5.map(pick));
  const nimPct = sec((f) => f.nimPct ?? null);
  const gnpaPct = sec((f) => f.gnpaPct ?? null);

  const gnpa3yAgo = (() => {
    if (!latest) return null;
    const row = financials.find((f) => f.year === latest.year - 3);
    return row ? (row.gnpaPct ?? null) : null;
  })();
  const nnpaPct = sec((f) => f.nnpaPct ?? null);
  const creditCostPct = sec((f) => f.creditCostPct ?? null);
  const crarPct = sec((f) => f.crarPct ?? null);
  const crar5yArr = last5.map((f) => f.crarPct ?? null).filter((c): c is number => c !== null);
  const crarMin5y = crar5yArr.length ? Math.min(...crar5yArr) : null;
  const casaPct = sec((f) => f.casaPct ?? null);
  const provisionCoveragePct = sec((f) => f.provisionCoveragePct ?? null);
  const costOfFundsPct = sec((f) => f.costOfFundsPct ?? null);
  const loanBookCr = sec((f) => f.loanBook ?? null);
  const depositsCr = sec((f) => f.deposits ?? null);
  const loanGrowth5yPct = fieldCagr(financials, "loanBook", 5);

  const loanGrowth1yPct =
    latest &&
    prev &&
    (latest.loanBook ?? null) !== null &&
    (prev.loanBook ?? null) !== null &&
    (prev.loanBook as number) > 0
      ? ((latest.loanBook as number) / (prev.loanBook as number) - 1) * 100
      : null;

  const loanWindow = financials.slice(-11);
  let loanGrowthYearsTested = 0;
  let loanGrowthYearsPassed = 0;
  let loanGrowthMinPct: number | null = null;
  for (let i = 0; i < loanWindow.length; i++) {
    const globalIdx = financials.length - loanWindow.length + i;
    const prevLoanRow = prevAdjacent(financials, globalIdx);
    const g = prevLoanRow ? yoyGrowth(prevLoanRow.loanBook ?? null, loanWindow[i].loanBook ?? null) : null;
    if (g !== null) {
      loanGrowthYearsTested++;
      if (g >= 15) loanGrowthYearsPassed++;
      loanGrowthMinPct = loanGrowthMinPct === null ? g : Math.min(loanGrowthMinPct, g);
    }
  }
  const depositGrowth5yPct = fieldCagr(financials, "deposits", 5);
  const employeeCostPct = sec((f) => f.employeeCostPct ?? null);
  const clientTopPct = sec((f) => f.clientTopPct ?? null);

  const cwipShareOf = (row: YearlyFinancials): number | null => {
    const c = row.cwip ?? null;
    const fa = row.fixedAssets ?? null;
    if (c === null || fa === null) return null;
    const base = fa + c;
    return base > 0 ? c / base : null;
  };
  let cwipShareTestedYears = 0;
  let cwipShareLatest: number | null = null;
  let cwipShareHighStreakYears: number | null = null;
  for (let i = financials.length - 1; i >= 0; i--) {
    const share = cwipShareOf(financials[i]);
    if (share === null) break;
    if (i < financials.length - 1 && financials[i + 1].year - financials[i].year !== 1) {
      break;
    }
    cwipShareTestedYears++;
    if (i === financials.length - 1) cwipShareLatest = share;
    if (share >= 0.4) {
      cwipShareHighStreakYears = (cwipShareHighStreakYears ?? 0) + 1;
    } else {

      if (cwipShareHighStreakYears === null) cwipShareHighStreakYears = 0;
      break;
    }
  }

  const filledKeys: string[] = [];
  const fill = (fyValue: number | null, snapValue: number | null, key: string): number | null => {
    if (fyValue !== null) return fyValue;
    if (snapValue !== null) filledKeys.push(key);
    return snapValue;
  };
  const snapNim = lender?.nimPct ?? null;
  const nimFilled = fill(nimPct, snapNim, "nimPct");
  const snapCasa = lender?.casaPct ?? null;
  const casaFilled = fill(casaPct, snapCasa, "casaPct");
  const snapCrar = lender?.crarPct ?? null;
  const crarFilled = fill(crarPct, snapCrar, "crarPct");
  const snapPcr = lender?.provisionCoveragePct ?? null;
  const provisionCoverageFilled = fill(provisionCoveragePct, snapPcr, "provisionCoveragePct");
  const snapCof = lender?.costOfFundsPct ?? null;
  const costOfFundsFilled = fill(costOfFundsPct, snapCof, "costOfFundsPct");
  const snapCc = lender?.creditCostPct ?? null;
  const creditCostFilled = fill(creditCostPct, snapCc, "creditCostPct");

  const snapBook = lender?.loanBookCr ?? lender?.aumCr ?? null;
  const loanBookFilled = fill(loanBookCr, snapBook, "loanBookCr");
  const snapDeposits = lender?.depositCr ?? null;
  const depositsFilled = fill(depositsCr, snapDeposits, "depositsCr");

  const embeddedValueCr = lender?.embeddedValueCr ?? null;
  const vnbMarginPct = lender?.vnbMarginPct ?? null;
  const combinedRatioPct = lender?.combinedRatioPct ?? null;
  const solvencyRatioPct = lender?.solvencyRatioPct ?? null;
  const prevEv = lender?.prevEmbeddedValueCr ?? null;
  const prevBook = lender?.prevBookCr ?? null;
  const gapYears = lender?.gapYears ?? null;

  const evGrowthPct =
    embeddedValueCr !== null && embeddedValueCr > 0 && prevEv !== null && prevEv > 0 && gapYears !== null && gapYears > 0
      ? (Math.pow(embeddedValueCr / prevEv, 1 / gapYears) - 1) * 100
      : null;
  const bookLatest = snapBook;
  const bookGrowthPct =
    bookLatest !== null && bookLatest > 0 && prevBook !== null && prevBook > 0 && gapYears !== null && gapYears > 0
      ? (Math.pow(bookLatest / prevBook, 1 / gapYears) - 1) * 100
      : null;
  const lenderSnapshot: LenderSnapshotProvenance | null =
    lender && lender.quarterLabel
      ? {
          quarterLabel: lender.quarterLabel,
          sourceUrl: lender.sourceUrl ?? null,
          capturedAt: lender.capturedAt ?? "",
          filledKeys,
        }
      : null;

  const dividendPayoutLatestPct = (() => {
    if (!latest) return null;
    const dps = latest.dividendPerShare ?? null;
    const epsL = latest.eps ?? null;
    return dps !== null && epsL !== null && epsL > 0 ? (dps / epsL) * 100 : null;
  })();

  return {
    financial,
    utilityLike,
    periodLabel,
    latestLabel,
    yearsCount: n,

    latest,
    prev,
    marketCapCr: profile.marketCapCr ?? null,
    price: profile.price ?? null,

    currentRatio: latest ? currentRatio(latest) : null,
    quickRatio: latest ? quickRatio(latest) : null,
    workingCapitalCr: latest ? workingCapital(latest) : null,

    debtToEquity: latest ? debtToEquity(latest) : null,
    netDebtCr: latest ? netDebt(latest) : null,
    totalDebtCr: latest ? (latest.totalDebt ?? null) : null,

    roePct: series[lastIdx]?.roe ?? null,
    rocePct: series[lastIdx]?.roce ?? null,
    roicPct: roicLatest,
    roaPct: series[lastIdx]?.roa ?? null,
    grossMarginPct: series[lastIdx]?.gm ?? null,
    ebitdaMarginPct: series[lastIdx]?.ebitdaM ?? null,
    ebitMarginPct: latest ? (() => { const r = safeDiv(latest.ebit ?? null, latest.revenue ?? null); return r === null ? null : r * 100; })() : null,
    netMarginPct: series[lastIdx]?.netM ?? null,
    fcfMarginPct: series[lastIdx]?.fcfM ?? null,

    roeAvg10y: avgOf(series.slice(-10).map((s) => s.roe)),
    roceAvg10y: avgOf(series.slice(-10).map((s) => s.roce)),
    roicAvg10y: avgOf(series.slice(-10).map((s) => s.roic)),
    roaAvg10y: avgOf(series.slice(-10).map((s) => s.roa)),
    grossMarginAvg10y: avgOf(series.slice(-10).map((s) => s.gm)),
    ebitdaMarginAvg10y: avgOf(series.slice(-10).map((s) => s.ebitdaM)),
    netMarginAvg10y: avgOf(series.slice(-10).map((s) => s.netM)),
    fcfMarginAvg10y: avgOf(series.slice(-10).map((s) => s.fcfM)),
    currentRatioAvg10y: avgOf(series.slice(-10).map((s) => s.cr)),

    revenueCagr3y: fieldCagr(financials, "revenue", 3),
    revenueCagr5y: fieldCagr(financials, "revenue", 5),
    revenueCagr10y: fieldCagr(financials, "revenue", 10),
    epsCagr3y: fieldCagr(financials, "eps", 3),
    epsCagr5y: fieldCagr(financials, "eps", 5),
    epsCagr10y: epsCagr10,
    patCagr3y: fieldCagr(financials, "pat", 3),
    patCagr5y: fieldCagr(financials, "pat", 5),
    patCagr10y: fieldCagr(financials, "pat", 10),

    marginalRoicPct,
    ownerEarningsAvg3yCr,
    capexDepAvg3yRatio,

    ttmEps,
    ebitdaCagr5y: fieldCagr(financials, "ebitda", 5),
    ebitdaCagr10y: fieldCagr(financials, "ebitda", 10),
    fcfCagr5y: fieldCagr(financials, "fcf", 5),
    fcfCagr10y: fieldCagr(financials, "fcf", 10),
    sharesCagr10y: fieldCagr(financials, "shares", 10),
    revenueGrowthConsistencyPct: consistency,
    profitableYearsPct: profitablePct,
    lossYears,
    lossYears10y,

    cfoPatAvg5y: avgOf(series.slice(-5).map((s) => s.cfoPat)),
    fcfPatAvg5y: avgOf(series.slice(-5).map((s) => s.fcfPat)),
    receivablesGrowthExcessPp:
      recGrowthLast !== null && revGrowthLast !== null ? recGrowthLast - revGrowthLast : null,
    inventoryGrowthExcessPp:
      invGrowthLast !== null && revGrowthLast !== null ? invGrowthLast - revGrowthLast : null,

    cwipShareLatest,
    cwipShareHighStreakYears,
    cwipShareTestedYears,
    debtCagr5y: fieldCagr(financials, "totalDebt", 5),
    ebitdaCagr5yForDebtCheck: fieldCagr(financials, "ebitda", 5),
    otherIncomePctOfPbt,
    exceptionalPctOfPbt,

    pe: val.pe,

    peAvg3y: (() => {
      const mcap = profile.marketCapCr ?? null;
      if (mcap == null) return null;
      const yrs = financials.slice(-3).filter((fy) => fy.pat != null);
      if (yrs.length < 3) return null;
      const avgPat = yrs.reduce((a, fy) => a + (fy.pat as number), 0) / 3;
      if (!(avgPat > 0)) return null;
      return mcap / avgPat;
    })(),
    pb: val.pb,
    evEbitda: val.evEbitda,
    evEbit: val.evEbit,
    pFcf: val.pFcf,

    pCfo,
    fcfYieldPct: val.fcfYield,
    earningsYieldPct: val.earningsYield,
    peg,

    forwardPe: consensus?.forwardPe ?? null,

    numAnalysts: consensus?.numAnalysts ?? null,
    medianHistPe5y,
    medianHistPe10y,
    medianHistPb5y,
    peVs5yPct,
    peVs10yPct,
    sectorMedianPe: sector?.pe ?? null,
    peerMedianPe,

    bvpsValue: latest ? bvps(latest) : null,
    tangibleBookCr: tbv,
    priceToTangibleBook: priceToTbv,

    dividendYearsPaid,
    dividendYearsTotal,
    dividendStreakLatest,
    dividendStreakBrokenByMissingData,
    dividendRaiseStreakYears,
    lossYears5y,
    latestDividendPerShare,
    epsFirstYear,
    epsLatestYear,
    cfoEbitdaCum5y,
    dividendPayoutAvgPct,

    epsAvg7y,

    interestCoverage: safeDiv(latest?.ebit ?? null, latest?.interestExpense ?? null),

    interestCoverageAvg7y,
    interestCoverageMin10y,
    interestCoveragePoorestYearMin,
    coverageIndustryClass,

    netDebtToEbitda: latest ? netDebtToEbitda(latest) : null,

    debtToFcfYears: latest ? debtToFcf(latest) : null,

    cfoToDebtYears: (() => {
      const coverage = latest ? cfoToDebt(latest) : null;
      return coverage !== null && coverage > 0 ? 1 / coverage : null;
    })(),
    reinvestmentRatePct,
    impliedGrowthPct,

    moatScore: profile.moatScore ?? null,

    guidanceDirection: profile.guidanceDirection ?? null,
    promoterHoldingFirst: financials[0]?.promoterHolding ?? null,
    promoterHoldingLatest: latest?.promoterHolding ?? null,
    promoterPledgeLatest: latest?.promoterPledge ?? null,

    promoterRemunerationCr: latest?.promoterRemunerationCr ?? null,
    kmpTotalPayCr: latest?.kmpTotalPayCr ?? null,
    relatedPartySharePct: latest?.relatedPartyShare ?? null,
    auditorQualification: latest?.auditorQualification ?? null,
    dividendPayoutLatestPct,
    epsDeclineStreakYears: epsDeclineStreak,
    epsDepthRatio,
    fcfNegativeYearsOf5,
    fcfYearsOf5,
    fcfPositiveYears,
    fcfDisclosedYears,
    cfoPatAvg3y,
    ebitdaMarginRetention,
    grossMarginRangePp,
    grossMarginTrendPp,
    bvpsCagr5y,
    priceToSalesRatio,
    roceYearsAbovePct,

    marginSeriesPct: {
      gross: series.map((s) => s.gm),
      ebitda: series.map((s) => s.ebitdaM),
      net: series.map((s) => s.netM),
      fcf: series.map((s) => s.fcfM),
    },

    returnsSeriesPct: {
      roce: series.map((s) => s.roce),
      roic: series.map((s) => s.roic),
      roe: series.map((s) => s.roe),
      roa: series.map((s) => s.roa),
    },
    revenueGrowthSeriesPct: revenueGrowthSeries,
    assetTurnoverLatest: latest ? at(latest) : null,
    assetTurnoverAvg5y: atSeries.length ? atSeries.reduce((s, v) => s + v, 0) / atSeries.length : null,

    sectorEngineKey: sectorEngine.key,

    industryGroup: classifyIndustryGroup(profile),
    sectorEngineTitle: sectorEngine.title,
    nimPct: nimFilled,
    nimAvg5y: secAvg5((f) => f.nimPct ?? null),
    gnpaPct,
    gnpa3yAgo,
    gnpaTrendPp: gnpaPct !== null && gnpa3yAgo !== null ? gnpaPct - gnpa3yAgo : null,
    nnpaPct,
    creditCostPct: creditCostFilled,
    creditCostAvg5y: secAvg5((f) => f.creditCostPct ?? null),
    crarPct: crarFilled,
    crarMin5y,
    casaPct: casaFilled,
    casaAvg5y: secAvg5((f) => f.casaPct ?? null),
    provisionCoveragePct: provisionCoverageFilled,
    costOfFundsPct: costOfFundsFilled,
    costOfFundsAvg5y: secAvg5((f) => f.costOfFundsPct ?? null),
    loanBookCr: loanBookFilled,
    depositsCr: depositsFilled,
    loanGrowth5yPct,
    loanGrowth1yPct,

    loanGrowthYearsTested,
    loanGrowthYearsPassed,
    loanGrowthMinPct,
    depositGrowth5yPct,
    employeeCostPct,
    employeeCostAvg5y: secAvg5((f) => f.employeeCostPct ?? null),
    clientTopPct,
    clientTopAvg5y: secAvg5((f) => f.clientTopPct ?? null),

    embeddedValueCr,
    vnbMarginPct,
    combinedRatioPct,
    solvencyRatioPct,
    evGrowthPct,
    bookGrowthPct,
    lenderSnapshot,
  };
}

export { latestWith };

export function resolveSectorEngine(
  profile: CompanyProfile
): { key: "bank" | "nbfc" | "insurance" | "it" | "consumer" | "manufacturing"; title: string } {
  const industry = profile.industry.toLowerCase();
  const sector = profile.sector.toLowerCase();
  if (profile.companyType === "financial") {
    if (industry.includes("bank")) return { key: "bank", title: "Banks" };
    if (industry.includes("nbfc")) return { key: "nbfc", title: "NBFC" };
    if (industry.includes("insurance") || industry.includes("life insurance") || industry.includes("general insurance"))
      return { key: "insurance", title: "Insurance" };

    const name = profile.name.toLowerCase();
    if (name.includes("insurance") || name.includes("assurance"))
      return { key: "insurance", title: "Insurance" };

    return { key: "nbfc", title: "NBFC" };
  }

  const isIt =
    sector.includes("information technology") ||
    sector.includes("software") ||
    sector === "it" ||
    sector.startsWith("it ") ||
    sector.includes(" technology");
  if (isIt) return { key: "it", title: "Information Technology" };
  if (sector.includes("consumer")) return { key: "consumer", title: "Consumer" };
  return { key: "manufacturing", title: "Manufacturing & Asset-Based" };
}
