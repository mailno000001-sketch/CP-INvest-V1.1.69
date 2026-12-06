import { safeDiv, cagr, yoyGrowth, avg2, prevAdjacent } from "./math";
import { effectiveInterestRatePct } from "./cost-of-debt";
import type { YearlyFinancials, CompanyProfile, ComputedYearMetrics } from "./types";

export function pbtOf(fy: YearlyFinancials): number | null {
  if (fy.pat === null || fy.pat === undefined) return null;
  const tax = fy.tax ?? 0;
  return fy.pat + tax;
}

export function effectiveTaxRate(fy: YearlyFinancials): number | null {
  const pbt = pbtOf(fy);
  const r = safeDiv(fy.tax ?? null, pbt);
  return r === null ? null : r * 100;
}

export function capitalEmployed(fy: YearlyFinancials): number | null {
  if (fy.totalDebt === null || fy.totalDebt === undefined) return null;
  if (fy.equity === null || fy.equity === undefined) return null;
  return fy.totalDebt + fy.equity;
}

export function roe(fy: YearlyFinancials, prev?: YearlyFinancials): number | null {
  const avgEquity = prev ? avg2(prev.equity ?? null, fy.equity ?? null) : (fy.equity ?? null);
  const r = safeDiv(fy.pat ?? null, avgEquity);
  return r === null ? null : r * 100;
}

export function roce(fy: YearlyFinancials, prev?: YearlyFinancials): number | null {
  if (fy.ebit === null || fy.ebit === undefined) return null;
  const ceNow = capitalEmployed(fy);
  const cePrev = prev ? capitalEmployed(prev) : null;
  const avgCE = avg2(cePrev, ceNow);
  const r = safeDiv(fy.ebit, avgCE);
  return r === null ? null : r * 100;
}

export function roic(fy: YearlyFinancials, prev?: YearlyFinancials): number | null {
  if (fy.ebit === null || fy.ebit === undefined) return null;
  const etr = (() => {
    const pbt = pbtOf(fy);
    const t = safeDiv(fy.tax ?? null, pbt);
    return t === null || t < 0 || t > 0.5 ? 0.25 : t;
  })();
  const icOf = (row: YearlyFinancials): number | null => {
    const eq = row.equity ?? null;
    const debt = row.totalDebt ?? null;

    if (eq === null || debt === null) return null;
    return eq + debt - (row.cash ?? 0);
  };
  const icNow = icOf(fy);
  if (icNow === null) return null;
  const icPrev = prev ? icOf(prev) : null;
  const avgIC = avg2(icPrev, icNow);
  const r = safeDiv(fy.ebit * (1 - etr), avgIC);
  return r === null ? null : r * 100;
}

export function ebitdaMargin(fy: YearlyFinancials): number | null {
  const r = safeDiv(fy.ebitda ?? null, fy.revenue ?? null);
  return r === null ? null : r * 100;
}

export function ebitMargin(fy: YearlyFinancials): number | null {
  const r = safeDiv(fy.ebit ?? null, fy.revenue ?? null);
  return r === null ? null : r * 100;
}

export function netMargin(fy: YearlyFinancials): number | null {
  const r = safeDiv(fy.pat ?? null, fy.revenue ?? null);
  return r === null ? null : r * 100;
}

export function cfoToPat(fy: YearlyFinancials): number | null {
  return safeDiv(fy.cfo ?? null, fy.pat ?? null);
}

export function fcfToPat(fy: YearlyFinancials): number | null {
  return safeDiv(fy.fcf ?? null, fy.pat ?? null);
}

export function currentRatio(fy: YearlyFinancials): number | null {
  return safeDiv(fy.currentAssets ?? null, fy.currentLiabilities ?? null);
}

export function quickRatio(fy: YearlyFinancials): number | null {
  const ca = fy.currentAssets ?? null;
  const inv = fy.inventory ?? null;
  if (ca === null) return null;
  return safeDiv(ca - (inv ?? 0), fy.currentLiabilities ?? null);
}

export function workingCapital(fy: YearlyFinancials): number | null {
  const ca = fy.currentAssets ?? null;
  const cl = fy.currentLiabilities ?? null;
  if (ca === null || cl === null) return null;
  return ca - cl;
}

export function totalLiabilities(fy: YearlyFinancials): number | null {
  const ta = fy.totalAssets ?? null;
  const eq = fy.equity ?? null;
  if (ta === null || eq === null) return null;
  return ta - eq;
}

export function roa(fy: YearlyFinancials, prev?: YearlyFinancials): number | null {
  const avg = avg2(prev?.totalAssets ?? null, fy.totalAssets ?? null);
  const r = safeDiv(fy.pat ?? null, avg);
  return r === null ? null : r * 100;
}

export function grossMargin(fy: YearlyFinancials): number | null {
  const r = safeDiv(fy.grossProfit ?? null, fy.revenue ?? null);
  return r === null ? null : r * 100;
}

export function fcfMargin(fy: YearlyFinancials): number | null {
  const r = safeDiv(fy.fcf ?? null, fy.revenue ?? null);
  return r === null ? null : r * 100;
}

export function bvps(fy: YearlyFinancials): number | null {
  return safeDiv(fy.equity ?? null, fy.shares ?? null);
}

export function tangibleBook(fy: YearlyFinancials): number | null {
  const eq = fy.equity ?? null;
  if (eq === null) return null;
  return eq - (fy.goodwill ?? 0);
}

export function debtToFcf(fy: YearlyFinancials): number | null {
  const fcf = fy.fcf ?? null;
  if (fcf === null || fcf <= 0) return null;
  return safeDiv(fy.totalDebt ?? null, fcf);
}

export function cfoToDebt(fy: YearlyFinancials): number | null {
  const cfo = fy.cfo ?? null;
  if (cfo === null || cfo <= 0) return null;
  return safeDiv(cfo, fy.totalDebt ?? null);
}

export function debtToEquity(fy: YearlyFinancials): number | null {
  const equity = fy.equity ?? null;
  if (equity === null || equity <= 0) return null;
  return safeDiv(fy.totalDebt ?? null, equity);
}

export function netDebt(fy: YearlyFinancials): number | null {
  if (fy.totalDebt === null || fy.totalDebt === undefined) return null;
  return fy.totalDebt - (fy.cash ?? 0);
}

export function netDebtToEbitda(fy: YearlyFinancials): number | null {
  const ebitda = fy.ebitda ?? null;
  if (ebitda === null || ebitda <= 0) return null;
  return safeDiv(netDebt(fy), ebitda);
}

export function interestCoverage(fy: YearlyFinancials): number | null {
  return safeDiv(fy.ebit ?? null, fy.interestExpense ?? null);
}

export function fcfYieldPct(fcf: number | null | undefined, marketCapCr: number | null | undefined): number | null {
  const r = safeDiv(fcf ?? null, marketCapCr ?? null);
  return r === null ? null : r * 100;
}

export function dividendPayoutPct(fy: YearlyFinancials): number | null {
  if (fy.dividendPerShare === null || fy.dividendPerShare === undefined) return null;
  if (fy.pat === null || fy.pat === undefined || fy.pat <= 0) return null;
  if (fy.shares === null || fy.shares === undefined) return null;
  const dividends = fy.dividendPerShare * fy.shares;
  return (dividends / fy.pat) * 100;
}

export function workingCapitalDays(fy: YearlyFinancials): number | null {
  const dsoPart = safeDiv((fy.receivables ?? null) as number | null, fy.revenue ?? null);
  const dso = dsoPart === null ? null : dsoPart * 365;
  const cogsProxy = (() => {
    if (fy.revenue === null || fy.revenue === undefined) return null;
    if (fy.ebitda === null || fy.ebitda === undefined) return null;
    return Math.max(fy.revenue - fy.ebitda, 0);
  })();
  const dioPart = safeDiv(fy.inventory ?? null, cogsProxy);
  const dio = dioPart === null ? null : dioPart * 365;
  if (dso === null && dio === null) return null;
  return (dso ?? 0) + (dio ?? 0);
}

export function fieldCagr(
  financials: YearlyFinancials[],
  field: keyof YearlyFinancials,
  years: number
): number | null {
  const withData = financials.filter(
    (f) => (f[field] ?? null) !== null && (f[field] as number) !== undefined
  );
  if (withData.length < 2) return null;
  const latest = withData[withData.length - 1];
  const targetYear = latest.year - years;

  let best: YearlyFinancials | null = null;
  let bestDist = Infinity;
  for (const row of withData) {
    if (row === latest) continue;
    const dist = Math.abs(row.year - targetYear);
    if (dist <= 1 && dist < bestDist) {
      best = row;
      bestDist = dist;
    }
  }
  if (!best) {

    const earliest = withData[0];
    if (earliest !== latest && latest.year - earliest.year >= Math.ceil(years / 2)) {
      best = earliest;
    }
  }
  if (!best) return null;
  const span = latest.year - best.year;
  if (span <= 0) return null;
  return cagr(best[field] as number, latest[field] as number, span);
}

export interface MarketValuation {
  pe: number | null;
  peSectorMedian?: number | null;
  pb: number | null;
  evEbitda: number | null;
  evEbit: number | null;
  pFcf: number | null;
  fcfYield: number | null;
  evSales: number | null;
  earningsYield: number | null;
}

export function marketValuation(
  profile: CompanyProfile,
  latest: YearlyFinancials | undefined,
  sectorPeMedian?: number | null
): MarketValuation {
  const mcap = profile.marketCapCr ?? null;
  if (!latest) {
    return { pe: null, pb: null, evEbitda: null, evEbit: null, pFcf: null, fcfYield: null, evSales: null, earningsYield: null };
  }
  const pe = (() => {
    const r = safeDiv(mcap, latest.pat ?? null);
    return r === null || r < 0 ? null : r;
  })();

  const pb = (() => {
    const equity = latest.equity ?? null;
    if (equity === null || equity <= 0) return null;
    return safeDiv(mcap, equity);
  })();
  const ev = (() => {
    if (mcap === null) return null;
    const nd = netDebt(latest);
    return nd === null ? mcap : mcap + nd;
  })();
  const evEbitda = (() => {
    const r = safeDiv(ev, latest.ebitda ?? null);
    return r === null || r < 0 ? null : r;
  })();
  const evEbit = (() => {
    const r = safeDiv(ev, latest.ebit ?? null);
    return r === null || r < 0 ? null : r;
  })();
  const pFcf = (() => {
    const r = safeDiv(mcap, latest.fcf ?? null);
    return r === null || r < 0 ? null : r;
  })();
  const fy = fcfYieldPct(latest.fcf ?? null, mcap);
  const evSales = (() => {
    const r = safeDiv(ev, latest.revenue ?? null);
    return r === null || r < 0 ? null : r;
  })();
  const earningsYield = pe !== null && pe > 0 ? 100 / pe : null;
  return { pe, peSectorMedian: sectorPeMedian ?? null, pb, evEbitda, evEbit, pFcf, fcfYield: fy, evSales, earningsYield };
}

export function computeYearlySeries(
  financials: YearlyFinancials[],
  marketCapCr: number | null | undefined
): ComputedYearMetrics[] {
  const out: ComputedYearMetrics[] = [];
  for (let i = 0; i < financials.length; i++) {
    const fy = financials[i];
    const prevY = prevAdjacent(financials, i);
    const notes: string[] = [];
    if (fy.ebitda === null || fy.ebitda === undefined) notes.push("EBITDA not disclosed/not meaningful");
    if (fy.cfo === null || fy.cfo === undefined) notes.push("CFO not available");
    if (fy.promoterHolding === null || fy.promoterHolding === undefined)
      notes.push("No identifiable promoter / holding not disclosed");

    out.push({
      fiscalYear: fy.fiscalYear,
      year: fy.year,
      revenue: fy.revenue ?? null,

      revenueGrowthPct: prevY ? yoyGrowth(prevY.revenue ?? null, fy.revenue ?? null) : null,
      pat: fy.pat ?? null,
      patGrowthPct: prevY ? yoyGrowth(prevY.pat ?? null, fy.pat ?? null) : null,
      eps: fy.eps ?? null,
      epsGrowthPct: prevY ? yoyGrowth(prevY.eps ?? null, fy.eps ?? null) : null,
      grossMarginPct: grossMargin(fy),
      ebitdaMarginPct: ebitdaMargin(fy),
      ebitMarginPct: ebitMargin(fy),
      netMarginPct: netMargin(fy),
      fcfMarginPct: fcfMargin(fy),
      roePct: roe(fy, prevY),
      rocePct: roce(fy, prevY),
      roicPct: roic(fy, prevY),
      roaPct: roa(fy, prevY),
      currentRatio: currentRatio(fy),
      quickRatio: quickRatio(fy),
      cfoToPat: cfoToPat(fy),
      fcf: fy.fcf ?? null,
      fcfYieldPct: fcfYieldPct(fy.fcf ?? null, marketCapCr ?? null),
      debtToEquity: debtToEquity(fy),
      netDebtToEbitda: netDebtToEbitda(fy),
      interestCoverage: interestCoverage(fy),

      costOfDebtPct: effectiveInterestRatePct(fy, prevY).pct,
      promoterHolding: fy.promoterHolding ?? null,
      promoterPledge: fy.promoterPledge ?? null,
      dividendPayoutPct: dividendPayoutPct(fy),
      workingCapitalDays: workingCapitalDays(fy),
      notes: notes.length ? notes : undefined,
    });
  }
  return out;
}

export function latestWith(
  financials: YearlyFinancials[],
  field: keyof YearlyFinancials
): YearlyFinancials | undefined {
  for (let i = financials.length - 1; i >= 0; i--) {
    const v = financials[i][field];
    if (v !== null && v !== undefined) return financials[i];
  }
  return undefined;
}

export function sharesCagr(financials: YearlyFinancials[], years: number): number | null {
  return fieldCagr(financials, "shares", years);
}
