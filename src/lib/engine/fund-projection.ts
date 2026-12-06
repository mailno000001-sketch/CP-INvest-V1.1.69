import { weightedAvg } from "./math";

import { COPULA_BEAR_STRESS_CORR, COPULA_MAX_AVG_CORR, COPULA_MIN_ASSETS, diversificationRatio } from "./copula-portfolio";

export const FUND_PROJECTION_DISCLAIMER =
  "Scenario projection, not a guarantee: long-horizon fund values are computed from each holding's own engine prediction and the fund's realized history, with stated assumptions. Actual future returns WILL differ — use the bear/base/bull band to size expectations, never the single base number, and review the fund's thesis when its holdings change.";

export const PROJECTION_HORIZON_YEARS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50] as const;

export interface HoldingProjectionInput {
  name: string;

  ticker: string | null;

  weightPct: number;

  hasDeepResearch: boolean;

  hasPrediction: boolean;

  expectedReturnPct: number | null;

  dataYears: number | null;

  flagReason?: string | null;
}

export type HoldingStatus = "READY" | "FLAGGED_INCOMPLETE" | "UNRESOLVED";

export interface HoldingReadiness {
  name: string;
  ticker: string | null;
  weightPct: number;
  status: HoldingStatus;
  hasDeepResearch: boolean;
  hasPrediction: boolean;
  expectedReturnPct: number | null;
  dataYears: number | null;
  flagReason: string | null;
}

export interface HorizonPoint {
  years: number;

  lumpsum1L: { bear: number; base: number; bull: number };

  sip10kMonthly: { bear: number; base: number; bull: number };

  sipInvestedTotal: number;

  multipleBase: number;
}

export function rescaleHorizon(
  h: HorizonPoint,
  lumpsumStart: number,
  sipMonthly: number,
): HorizonPoint {
  const lFactor = lumpsumStart / 100_000;
  const sFactor = sipMonthly / 10_000;
  return {
    years: h.years,
    lumpsum1L: {
      bear: Math.round(h.lumpsum1L.bear * lFactor),
      base: Math.round(h.lumpsum1L.base * lFactor),
      bull: Math.round(h.lumpsum1L.bull * lFactor),
    },
    sip10kMonthly: {
      bear: Math.round(h.sip10kMonthly.bear * sFactor),
      base: Math.round(h.sip10kMonthly.base * sFactor),
      bull: Math.round(h.sip10kMonthly.bull * sFactor),
    },
    sipInvestedTotal: Math.round(sipMonthly * 12 * h.years),
    multipleBase: h.multipleBase,
  };
}

export interface FundBenchmarkInput {

  name: string;

  cagrPct: number | null;

  overlapYears: number | null;

  fundCagrPct: number | null;

  caveat?: string | null;

  returnBasis?: "total-return" | "raw-nav";

  reinvestedPayouts?: number;

  fallbackNote?: string | null;
}

export interface FundBenchmarkSection {
  name: string;
  cagrPct: number | null;
  overlapYears: number | null;
  fundCagrPct: number | null;
  note: string;

  caveat?: string | null;

  returnBasis?: "total-return" | "raw-nav";

  reinvestedPayouts?: number;
}

export interface FundLongProjectionInput {
  fundName: string;
  category: string | null;

  expenseRatioPct: number | null;

  holdings: HoldingProjectionInput[];

  fundRealizedCagrPct: number | null;

  benchmark?: FundBenchmarkInput | null;

  styleWatch?: FundStyleWatchInput | null;

  startingValuationContext?: StartingValuationContext | null;

  concentration?: FundConcentrationInput | null;

  fundRealizedVolPct?: number | null;

  copulaBand?: FundCopulaBandInput | null;
  regimeBand?: { p10FinalPct: number; p90FinalPct: number; horizonYears: number } | null;
}

export interface FundLongProjection {
  usable: boolean;
  insufficientReason: string | null;

  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  horizons: HorizonPoint[];

  holdings: HoldingReadiness[];
  coverage: {
    totalHoldings: number;
    readyCount: number;
    flaggedCount: number;
    unresolvedCount: number;
    readyWeightPct: number;
    estimatedWeightPct: number;
  };
  assumptions: string[];
  notes: string[];
  disclaimer: string;

  benchmark?: FundBenchmarkSection | null;

  styleWatch?: FundStyleWatchSummary | null;

  startingValuation?: StartingValuationSection | null;
}

export interface FundStyleWatchInput {
  status: string;

  bandWideningPp: number;

  reason?: string | null;

  managerTenureDays?: number | null;
  managerSinceKey?: string | null;
  notesCount?: number | null;
}

export interface FundStyleWatchSummary {
  status: string;
  bandWideningPp: number;
  managerTenureDays: number | null;
  managerSinceKey: string | null;
  notesCount: number;
}

export interface FundConcentrationInput {

  top5WeightPct: number | null;

  topSectorWeightPct: number | null;

  topSectorName?: string | null;
}

export const CONCENTRATION_WIDENING_CAP_PP = 8;

export interface ConcentrationWidening {

  top5Pp: number;

  sectorPp: number;

  rawPp: number;

  totalPp: number;
}

export function concentrationBandWidening(c: FundConcentrationInput | null | undefined): ConcentrationWidening {
  const top5 = c?.top5WeightPct != null && Number.isFinite(c.top5WeightPct) ? c.top5WeightPct : null;
  const sector = c?.topSectorWeightPct != null && Number.isFinite(c.topSectorWeightPct) ? c.topSectorWeightPct : null;
  const top5Pp = top5 == null ? 0 : top5 >= 45 ? 5 : top5 >= 35 ? 3 : 0;
  const sectorPp = sector == null ? 0 : sector >= 40 ? 4 : sector >= 30 ? 2 : 0;
  const rawPp = top5Pp + sectorPp;
  return { top5Pp, sectorPp, rawPp, totalPp: Math.min(rawPp, CONCENTRATION_WIDENING_CAP_PP) };
}

export interface FundCopulaBandInput {

  assets: Array<{ weightPct: number; volPct: number }>;

  avgCorrelation: number | null;

  avgCrashTailLambda?: number | null;
}

export const COPULA_BAND_DEFAULT_AVG_CORR = 0.3;

export const COPULA_BAND_REFERENCE_HOLDINGS = 30;

export interface CopulaConcentrationWidening {

  method: "copula-dr";

  fundDr: number;

  referenceDr: number;

  penaltyFraction: number;

  totalPp: number;

  assetsUsed: number;

  stressedAvgCorr: number;

  usedDefaultCorr: boolean;

  stressIncrement: number;

  usedMeasuredTailLambda: boolean;
}

export function copulaConcentrationWidening(input: FundCopulaBandInput | null | undefined): CopulaConcentrationWidening | null {
  if (input == null || !Array.isArray(input.assets) || input.assets.length < COPULA_MIN_ASSETS) return null;

  const assets = input.assets.filter(
    (a) => a != null && Number.isFinite(a.weightPct) && a.weightPct > 0 && Number.isFinite(a.volPct) && a.volPct > 0,
  );
  if (assets.length < COPULA_MIN_ASSETS) return null;

  const measured = input.avgCorrelation != null && Number.isFinite(input.avgCorrelation) ? input.avgCorrelation : null;
  const usedDefaultCorr = measured == null;
  const baseCorr = usedDefaultCorr ? COPULA_BAND_DEFAULT_AVG_CORR : Math.min(Math.max(measured as number, 0), COPULA_MAX_AVG_CORR);

  const measuredLambda =
    input.avgCrashTailLambda != null && Number.isFinite(input.avgCrashTailLambda) && input.avgCrashTailLambda >= 0 && input.avgCrashTailLambda <= 1
      ? input.avgCrashTailLambda
      : null;
  const usedMeasuredTailLambda = measuredLambda != null;
  const stressIncrement = measuredLambda != null ? measuredLambda : COPULA_BEAR_STRESS_CORR;
  const stressedAvgCorr = Math.min(baseCorr + stressIncrement, COPULA_MAX_AVG_CORR);

  const weights = assets.map((a) => a.weightPct);
  const vols = assets.map((a) => a.volPct);
  const fundDr = diversificationRatio({ weights, volsPct: vols, avgCorr: stressedAvgCorr });
  if (fundDr == null || fundDr < 1) return null;

  const meanVol = vols.reduce((s, v) => s + v, 0) / vols.length;
  if (!Number.isFinite(meanVol) || meanVol <= 0) return null;
  const referenceDr = diversificationRatio({
    weights: new Array<number>(COPULA_BAND_REFERENCE_HOLDINGS).fill(1),
    volsPct: new Array<number>(COPULA_BAND_REFERENCE_HOLDINGS).fill(meanVol),
    avgCorr: stressedAvgCorr,
  });
  if (referenceDr == null || referenceDr <= 1) return null;

  const penaltyFraction = Math.min(Math.max((referenceDr - fundDr) / (referenceDr - 1), 0), 1);
  const totalPp = CONCENTRATION_WIDENING_CAP_PP * penaltyFraction;
  return {
    method: "copula-dr",
    fundDr,
    referenceDr,
    penaltyFraction,
    totalPp,
    assetsUsed: assets.length,
    stressedAvgCorr,
    usedDefaultCorr,
    stressIncrement,
    usedMeasuredTailLambda,
  };
}

export const FUND_VOLATILITY_REFERENCE_PCT = 12;

export const FUND_VOLATILITY_MULTIPLIER_CAP = 1.8;

export function fundVolatilityBandMultiplier(volPct: number | null | undefined): number | null {
  if (volPct == null || !Number.isFinite(volPct) || volPct <= 0) return null;
  const raw = volPct / FUND_VOLATILITY_REFERENCE_PCT;
  return Math.min(FUND_VOLATILITY_MULTIPLIER_CAP, Math.max(1, raw));
}

export interface StartingValuationContext {

  portfolioWeightedPe: number | null;

  universePeMedian: number | null;

  universePePercentile: number | null;

  coverageNote?: string | null;
}

export function pePercentileRank(value: number | null, universe: number[]): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const vals = universe.filter((v) => Number.isFinite(v) && v > 0);
  if (vals.length === 0) return null;
  const below = vals.filter((v) => v < value).length;
  return Math.round((below / vals.length) * 1000) / 10;
}

export const VALUATION_REGIME_BOUNDARIES = { cheapPctile: 30, expensivePctile: 70 } as const;

export function valuationRegime(percentile: number | null): "CHEAP" | "FAIR" | "EXPENSIVE" | null {
  if (percentile == null || !Number.isFinite(percentile)) return null;
  if (percentile <= VALUATION_REGIME_BOUNDARIES.cheapPctile) return "CHEAP";
  if (percentile >= VALUATION_REGIME_BOUNDARIES.expensivePctile) return "EXPENSIVE";
  return "FAIR";
}

export interface StartingValuationRow {
  regime: "CHEAP" | "FAIR" | "EXPENSIVE";
  label: string;

  adjustmentPctPerYr: number;
  yearsAffected: 3;
  lumpsum10y: { bear: number; base: number; bull: number };
  sip10yMonthly: { bear: number; base: number; bull: number };
  sip10yInvested: number;
  note: string;
}

export interface StartingValuationTable {
  rows: StartingValuationRow[];

  currentRegime: "CHEAP" | "FAIR" | "EXPENSIVE";

  why: string;
}

export type StartingValuationSection = {
  context: StartingValuationContext;
  table: StartingValuationTable;
};

export function conditionOnStartingValuation(input: {
  basePct: number;
  bearPct: number;
  bullPct: number;
  percentile: number | null;
  lumpsumStart?: number;
  sipMonthly?: number;

  portfolioPe?: number | null;
  universeMedian?: number | null;
}): StartingValuationTable | null {
  if (input.percentile == null || !Number.isFinite(input.percentile)) return null;
  const currentRegime = valuationRegime(input.percentile);
  if (currentRegime == null) return null;
  const lumpsumStart = input.lumpsumStart != null && input.lumpsumStart > 0 ? input.lumpsumStart : LUMPSUM_START;
  const sipMonthly = input.sipMonthly != null && input.sipMonthly > 0 ? input.sipMonthly : SIP_MONTHLY;

  const rows: StartingValuationRow[] = (["CHEAP", "FAIR", "EXPENSIVE"] as const).map((regime) => {
    const adjustment = regime === "CHEAP" ? 2 : regime === "EXPENSIVE" ? -2 : 0;
    const scenarios: Array<["bear" | "base" | "bull", number]> = [
      ["bear", input.bearPct],
      ["base", input.basePct],
      ["bull", input.bullPct],
    ];
    const lumpsum10y = {} as { bear: number; base: number; bull: number };
    const sip10yMonthly = {} as { bear: number; base: number; bull: number };
    for (const [key, rate] of scenarios) {

      const r = Math.max(rate, -99.9);
      const rAdj = Math.max(r + adjustment, -99.9);
      lumpsum10y[key] = Math.round(lumpsumStart * Math.pow(1 + rAdj / 100, 3) * Math.pow(1 + r / 100, 7));
      sip10yMonthly[key] = Math.round(
        sipFutureValue(sipMonthly, 36, rAdj) * Math.pow(1 + monthlyRate(r), 84) +
          sipFutureValue(sipMonthly, 84, r),
      );
    }
    return {
      regime,
      label:
        regime === "CHEAP"
          ? "CHEAP START — bottom tercile"
          : regime === "FAIR"
            ? "FAIR START — middle tercile"
            : "EXPENSIVE START — top tercile",
      adjustmentPctPerYr: adjustment,
      yearsAffected: 3,
      lumpsum10y,
      sip10yMonthly,
      sip10yInvested: Math.round(sipMonthly * 120),
      note:
        regime === "CHEAP"
          ? "Starting when the market is cheap adds ~2pp/yr for the first 3 years (mean reversion toward fair value); the long-run rate resumes from year 4."
          : regime === "FAIR"
            ? "A fairly-priced start changes nothing — the long-run rate runs from year 1."
            : "Starting expensive drags ~2pp/yr for the first 3 years (the multiple compresses back toward fair); the long-run rate resumes from year 4.",
    };
  });

  const pePhrase =
    input.portfolioPe != null && input.universeMedian != null
      ? `the portfolio P/E ${input.portfolioPe.toFixed(1)} sits at the ${ordinal(Math.round(input.percentile))} percentile of the live universe P/E cross-section (median ${input.universeMedian.toFixed(1)})`
      : `the portfolio sits at the ${ordinal(Math.round(input.percentile))} percentile of the live universe P/E cross-section`;
  const why =
    `Today ${pePhrase} — a${currentRegime === "EXPENSIVE" ? "n expensive" : currentRegime === "CHEAP" ? " cheap" : " fairly-priced"} start; ` +
    `the same SIP ends very differently depending on the price you start from.`;

  return { rows, currentRegime, why };
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

const BAND_PP = 4;

const REGIME_BAND_MIN_HALF_WIDTH_PP = 2;

const MIN_READY_WEIGHT_PCT = 20;
const LUMPSUM_START = 100_000;
const SIP_MONTHLY = 10_000;

function monthlyRate(annualPct: number): number {
  return Math.pow(1 + annualPct / 100, 1 / 12) - 1;
}

function sipFutureValue(monthly: number, months: number, annualPct: number): number {
  if (months <= 0) return 0;
  const r = annualPct === 0 ? 0 : monthlyRate(annualPct);
  if (r === 0) return monthly * months;
  const growth = Math.pow(1 + r, months);
  return monthly * ((growth - 1) / r) * (1 + r);
}

function holdingStatus(h: HoldingProjectionInput): HoldingStatus {
  if (h.ticker == null) return "UNRESOLVED";
  if (h.expectedReturnPct != null && h.hasPrediction) return "READY";
  return "FLAGGED_INCOMPLETE";
}

const BENCHMARK_INDEX_CAVEAT =
  "This benchmark is the PRICE index (not the total-return TRI your fund's benchmark label may cite) and past performance does not predict future returns.";

export function buildBenchmarkSection(b: FundBenchmarkInput): FundBenchmarkSection {

  const caveat = b.caveat ?? BENCHMARK_INDEX_CAVEAT;
  const basisNote =
    b.returnBasis === "total-return"
      ? ` Fund CAGR is the IDCW TOTAL-RETURN basis — ${b.reinvestedPayouts ?? 0} stored payout(s) reinvested at the ex-date NAV (a payout scheme's raw NAV understates itself).`
      : "";
  const fallback = b.fallbackNote ? `${b.fallbackNote} ` : "";
  const base: FundBenchmarkSection = {
    name: b.name,
    cagrPct: b.cagrPct,
    overlapYears: b.overlapYears,
    fundCagrPct: b.fundCagrPct,
    note: "",
    caveat,
    ...(b.returnBasis !== undefined ? { returnBasis: b.returnBasis } : {}),
    ...(b.reinvestedPayouts !== undefined ? { reinvestedPayouts: b.reinvestedPayouts } : {}),
  };
  if (b.cagrPct != null) {
    const window = b.overlapYears != null ? `${b.overlapYears.toFixed(1)}-year` : "stored";
    base.note =
      b.fundCagrPct != null
        ? `${fallback}Over the fund's ${window} stored NAV window the fund returned ${b.fundCagrPct.toFixed(1)}%/yr vs ${b.name} ${b.cagrPct.toFixed(1)}%/yr.${basisNote} ${caveat}`
        : `${fallback}Over the fund's ${window} stored NAV window ${b.name} returned ${b.cagrPct.toFixed(1)}%/yr (the fund's own NAV CAGR over the same window could not be computed). ${caveat}`;
    return base;
  }
  if (b.overlapYears == null) {
    base.note = `${fallback}${b.name} benchmark series not fetched yet — run FETCH ALL DATA (Settings → Data) to store it; the fund-vs-benchmark line appears here once at least 1 year of common history exists.`;
    return base;
  }
  base.note = `${fallback}The stored ${b.name} series and this fund's NAV history share only ${b.overlapYears.toFixed(1)} year(s) of common days — an honest benchmark CAGR needs at least 1 full year, so none is shown.`;
  return base;
}

export function projectFundLongHorizon(input: FundLongProjectionInput): FundLongProjection {
  const holdings: HoldingReadiness[] = input.holdings.map((h) => ({
    name: h.name,
    ticker: h.ticker,
    weightPct: h.weightPct,
    status: holdingStatus(h),
    hasDeepResearch: h.hasDeepResearch,
    hasPrediction: h.hasPrediction,
    expectedReturnPct: h.expectedReturnPct,
    dataYears: h.dataYears,
    flagReason: h.flagReason ?? null,
  }));

  const totalWeight = holdings.reduce((s, h) => s + h.weightPct, 0);
  const ready = holdings.filter((h) => h.status === "READY" && h.expectedReturnPct != null);
  const readyWeight = ready.reduce((s, h) => s + h.weightPct, 0);
  const readyWeightPct = totalWeight > 0 ? (readyWeight / totalWeight) * 100 : 0;
  const flaggedCount = holdings.filter((h) => h.status === "FLAGGED_INCOMPLETE").length;
  const unresolvedCount = holdings.filter((h) => h.status === "UNRESOLVED").length;

  const coverage = {
    totalHoldings: holdings.length,
    readyCount: ready.length,
    flaggedCount,
    unresolvedCount,
    readyWeightPct,
    estimatedWeightPct: Math.max(0, 100 - readyWeightPct),
  };

  const notes: string[] = [];
  const assumptions: string[] = [];

  const holdingsReturn =
    readyWeight > 0
      ? weightedAvg(ready.map((h) => ({ w: h.weightPct, v: h.expectedReturnPct as number })))
      : null;

  const cagr = input.fundRealizedCagrPct != null && Number.isFinite(input.fundRealizedCagrPct) ? input.fundRealizedCagrPct : null;

  if (holdingsReturn == null && cagr == null) {
    notes.push("No holding has a computable expected return and the fund has no realized NAV CAGR — nothing honest can be projected.");
    return {
      usable: false,
      insufficientReason:
        "insufficient data: no holding-level prediction and no realized fund CAGR — run the sweep so holdings + NAV history exist, then retry",
      basePct: null,
      bearPct: null,
      bullPct: null,
      horizons: [],
      holdings,
      coverage,
      assumptions: [],
      notes,
      disclaimer: FUND_PROJECTION_DISCLAIMER,
      benchmark: input.benchmark ? buildBenchmarkSection(input.benchmark) : null,
      styleWatch: styleWatchSummary(input.styleWatch),
      startingValuation: null,
    };
  }
  if (readyWeightPct < MIN_READY_WEIGHT_PCT && cagr == null) {
    notes.push(`Only ${readyWeightPct.toFixed(0)}% of the portfolio weight has holding-level predictions and there is no realized CAGR anchor.`);
    return {
      usable: false,
      insufficientReason: `insufficient coverage: only ${readyWeightPct.toFixed(0)}% of the portfolio has holding-level predictions (needs ${MIN_READY_WEIGHT_PCT}%) and no realized NAV CAGR is available`,
      basePct: null,
      bearPct: null,
      bullPct: null,
      horizons: [],
      holdings,
      coverage,
      assumptions: [],
      notes,
      disclaimer: FUND_PROJECTION_DISCLAIMER,
      benchmark: input.benchmark ? buildBenchmarkSection(input.benchmark) : null,
      styleWatch: styleWatchSummary(input.styleWatch),
      startingValuation: null,
    };
  }

  let grossPct: number;
  if (holdingsReturn != null && cagr != null) {
    grossPct = (readyWeightPct / 100) * holdingsReturn + ((100 - readyWeightPct) / 100) * cagr;
    assumptions.push(
      `Ready holdings (${readyWeightPct.toFixed(0)}% of weight) contribute their own engine-predicted returns (weighted average ${holdingsReturn.toFixed(1)}%); the remaining ${(100 - readyWeightPct).toFixed(0)}% is estimated with the fund's realized NAV CAGR (${cagr.toFixed(1)}%) — no holding is skipped, the flagged share is anchored on the fund's own whole-portfolio history.`,
    );
  } else if (holdingsReturn != null) {
    grossPct = holdingsReturn;
    assumptions.push(
      `All expected return comes from holding-level engine predictions (weighted average ${holdingsReturn.toFixed(1)}% over ${readyWeightPct.toFixed(0)}% of the weight); the rest of the portfolio has no estimate (listed below, flagged — never skipped).`,
    );
  } else {
    grossPct = cagr as number;
    assumptions.push(`No holding-level prediction was computable — the projection uses the fund's own realized NAV CAGR (${(cagr as number).toFixed(1)}%) only.`);
  }

  const expense = input.expenseRatioPct != null && input.expenseRatioPct > 0 ? input.expenseRatioPct : 0;
  const basePct = grossPct - expense;

  const styleWidening =
    input.styleWatch != null && Number.isFinite(input.styleWatch.bandWideningPp) && input.styleWatch.bandWideningPp > 0
      ? Math.min(input.styleWatch.bandWideningPp, 20)
      : 0;

  const conc = concentrationBandWidening(input.concentration);

  const copulaW = copulaConcentrationWidening(input.copulaBand);
  const concentrationWidening = copulaW != null ? copulaW.totalPp : conc.totalPp;
  const totalWidening = styleWidening + concentrationWidening;

  const volMultiplier = fundVolatilityBandMultiplier(input.fundRealizedVolPct) ?? 1;
  const volEngaged = volMultiplier > 1 + 1e-12;
  const baseBandPp = BAND_PP * volMultiplier;
  const analyticWidenPp = baseBandPp + totalWidening;

  const rb = input.regimeBand;
  let mcDownPp = 0;
  let mcUpPp = 0;
  let regimeEngaged = false;

  let bandDownPp = analyticWidenPp;
  let bandUpPp = analyticWidenPp;
  if (
    rb != null &&
    Number.isFinite(rb.p10FinalPct) && rb.p10FinalPct > 0 && rb.p10FinalPct < 1000 &&
    Number.isFinite(rb.p90FinalPct) && rb.p90FinalPct > 0 && rb.p90FinalPct < 1000 &&
    Number.isFinite(rb.horizonYears) && rb.horizonYears >= 1 &&
    rb.p90FinalPct >= rb.p10FinalPct
  ) {
    const y = rb.horizonYears;
    const rDownPct = ((1 + basePct / 100) * Math.pow(rb.p10FinalPct / 100, 1 / y) - 1) * 100;
    const rUpPct = ((1 + basePct / 100) * Math.pow(rb.p90FinalPct / 100, 1 / y) - 1) * 100;
    mcDownPp = Math.max(0, basePct - rDownPct);
    mcUpPp = Math.max(0, rUpPct - basePct);

    bandDownPp = mcDownPp > analyticWidenPp + 1e-9 ? mcDownPp : Math.max(mcDownPp, REGIME_BAND_MIN_HALF_WIDTH_PP);
    bandUpPp = mcUpPp > analyticWidenPp + 1e-9 ? mcUpPp : Math.max(mcUpPp, REGIME_BAND_MIN_HALF_WIDTH_PP);
    regimeEngaged = Math.abs(bandDownPp - analyticWidenPp) > 1e-9 || Math.abs(bandUpPp - analyticWidenPp) > 1e-9;
  }

  const bearPct = Math.max(basePct - bandDownPp, -99.9);
  const bullPct = basePct + bandUpPp;
  if (expense > 0) {
    assumptions.push(`Expense ratio ${expense.toFixed(2)}% per year is subtracted from the expected return every year.`);
  }

  const bandPp = (x: number): string => {
    const oneDecimal = Math.round(x * 10) / 10;
    return `${Number.isInteger(oneDecimal) ? oneDecimal : oneDecimal.toFixed(1)}`;
  };
  const wideningParts: string[] = [];
  if (volEngaged) {
    wideningParts.push(
      `vol-scaled base: ${input.fundRealizedVolPct != null ? bandPp(input.fundRealizedVolPct) : "?"}%/yr realized NAV volatility × ${volMultiplier.toFixed(2)}`,
    );
  }
  if (styleWidening > 0) {
    wideningParts.push(`${styleWidening} style-risk widening: ${input.styleWatch?.reason ?? input.styleWatch?.status ?? "style watch"}`);
  }
  if (concentrationWidening > 0 && copulaW != null) {

    wideningParts.push(
      `${bandPp(concentrationWidening)} concentration widening: the copula engine's measured diversification ratio ${copulaW.fundDr.toFixed(2)} vs the diversified ${COPULA_BAND_REFERENCE_HOLDINGS}-holding reference ${copulaW.referenceDr.toFixed(2)} at crash correlation ${(copulaW.stressedAvgCorr * 100).toFixed(0)}% (the bear-stress increment ${
        copulaW.usedMeasuredTailLambda
          ? `is the MEASURED crash-side tail dependence λ = ${copulaW.stressIncrement.toFixed(3)} — the holdings' own co-crash reading, replacing the flat +0.15 — Wave K4 (2026-10-28, owner-approved 40yr-investor plan)`
          : "is the documented flat +0.15 (the bear-stress convention: correlation goes to 1 at the worst moment)"
      }) — the diversification deficit, priced mathematically (replaces the top-5/sector table)`,
    );
  } else if (concentrationWidening > 0) {
    const concPhrase =
      input.concentration?.top5WeightPct != null
        ? `top-5 holdings ${formatConcentrationPct(input.concentration.top5WeightPct)}${
            input.concentration.topSectorWeightPct != null
              ? `, ${input.concentration.topSectorName ?? "top sector"} ${formatConcentrationPct(input.concentration.topSectorWeightPct)}`
              : ""
          }`
        : (input.concentration?.topSectorName ?? "top sector") +
          (input.concentration?.topSectorWeightPct != null ? ` ${formatConcentrationPct(input.concentration.topSectorWeightPct)}` : "");
    wideningParts.push(
      `${concentrationWidening} concentration widening: ${concPhrase}` +
        (conc.rawPp > conc.totalPp ? ` (the raw ${conc.rawPp}pp is capped at +${CONCENTRATION_WIDENING_CAP_PP}pp)` : ""),
    );
  }
  assumptions.push(
    wideningParts.length > 0
      ? `Bear/bull bands are the base ∓ ${bandPp(baseBandPp + totalWidening)} percentage points per year (${bandPp(baseBandPp)} base${volEngaged ? ` = 4 × ${volMultiplier.toFixed(2)}` : ""} + ${wideningParts.join(" + ")}; stated assumption, not a model output). No separate fund-master consensus tilt is stacked on top — each holding's own prediction already carries its own consensus tilt, so the 12-month fund view halves its tilt for the same reason.`
      : `Bear/bull bands are the base ∓ ${BAND_PP} percentage points per year (stated assumption, not a model output). No separate fund-master consensus tilt is stacked on top — each holding's own prediction already carries its own consensus tilt, so the 12-month fund view halves its tilt for the same reason.`,

    ...(regimeEngaged
      ? [
          `The band also meets the fund-scenario engine's OWN regime-switching Monte-Carlo (the stored ${rb!.horizonYears}-year distribution: p10 ${rb!.p10FinalPct.toFixed(0)}% / p90 ${rb!.p90FinalPct.toFixed(0)}% of the base final value) — the MC's own p10–p90 spread sets each edge BOTH ways (Wave K7, 2026-10-28, owner-approved 40yr-investor plan): a WIDER leg widens the band to meet it, a NARROWER leg narrows it to the measured spread — never below the ±${REGIME_BAND_MIN_HALF_WIDTH_PP}pp minimum-humility floor (a band narrower than ±2pp would be dishonest for 5–50y fund projections) and never beyond the widening rails — bear ∓ ${bandPp(bandDownPp)}pp / bull +${bandPp(bandUpPp)}pp effective half-widths (the raw MC legs: ∓ ${bandPp(mcDownPp)}pp / +${bandPp(mcUpPp)}pp).`,
        ]
      : []),
  );

  if (volEngaged) {
    notes.push(
      `The fund's own realized NAV volatility is ${input.fundRealizedVolPct != null ? bandPp(input.fundRealizedVolPct) : "?"}%/yr (annualized σ of its stored NAV returns) — the base band scales ×${volMultiplier.toFixed(2)} (a ~12%-vol fund keeps the base ±${BAND_PP}pp; a diversified equity fund is not a ±${BAND_PP}pp fund).`,
    );
  }
  if (styleWidening > 0) {
    notes.push(`Bands widened +${styleWidening}pp: ${input.styleWatch?.reason ?? input.styleWatch?.status ?? "style watch"} (the Manager & Style watch).`);
  }

  if (copulaW != null && concentrationWidening > 0) {
    notes.push(
      `Concentration is measured, not guessed: the holdings' diversification ratio is ${copulaW.fundDr.toFixed(2)} under crash correlation (a diversified ${COPULA_BAND_REFERENCE_HOLDINGS}-holding fund at the same vols and correlation reads ${copulaW.referenceDr.toFixed(2)}) — the deficit widens both band edges +${bandPp(concentrationWidening)}pp${copulaW.usedDefaultCorr ? " (the average correlation is the documented 0.30 default — the holdings' overlapping histories were too thin to measure it)" : ""}${
        copulaW.usedMeasuredTailLambda
          ? `, and the crash correlation itself is the MEASURED crash-side tail dependence λ ${copulaW.stressIncrement.toFixed(3)} added to the base correlation (Wave K4 — the holdings' own co-crash reading, not the flat +0.15)`
          : ""
      }.`,
    );
  } else if (copulaW != null) {
    notes.push(
      `Concentration is measured, not guessed: the holdings' diversification ratio is ${copulaW.fundDr.toFixed(2)} vs the diversified ${COPULA_BAND_REFERENCE_HOLDINGS}-holding reference ${copulaW.referenceDr.toFixed(2)} — genuinely diversified, no widening needed.`,
    );
  } else if (conc.top5Pp > 0 && input.concentration?.top5WeightPct != null) {
    notes.push(
      `Top-5 holdings are ${formatConcentrationPct(input.concentration.top5WeightPct)} of the portfolio — concentration risk widens both band edges +${conc.top5Pp}pp; a concentrated fund is not a diversified-fund band.`,
    );
  }
  if (copulaW == null && conc.sectorPp > 0 && input.concentration?.topSectorWeightPct != null) {
    const sectorName = input.concentration.topSectorName ?? "The largest single sector";
    notes.push(
      `${sectorName} is ${formatConcentrationPct(input.concentration.topSectorWeightPct)} of the portfolio — sector concentration widens both band edges +${conc.sectorPp}pp; a 40%-in-one-sector fund is not a 10%-band fund.`,
    );
  }
  assumptions.push("SIP values assume the monthly amount invested at the START of every month (annuity-due); the table's default basis is ₹10,000/month and ₹1,00,000 lumpsum — the view rescales both to any amount you type (exact linear rescale, no approximation).");

  const horizons: HorizonPoint[] = PROJECTION_HORIZON_YEARS.map((years) => {
    const months = years * 12;
    const growth = (pct: number) => Math.pow(1 + pct / 100, years);
    return {
      years,
      lumpsum1L: {
        bear: Math.round(LUMPSUM_START * growth(bearPct)),
        base: Math.round(LUMPSUM_START * growth(basePct)),
        bull: Math.round(LUMPSUM_START * growth(bullPct)),
      },
      sip10kMonthly: {
        bear: Math.round(sipFutureValue(SIP_MONTHLY, months, bearPct)),
        base: Math.round(sipFutureValue(SIP_MONTHLY, months, basePct)),
        bull: Math.round(sipFutureValue(SIP_MONTHLY, months, bullPct)),
      },
      sipInvestedTotal: SIP_MONTHLY * 12 * years,
      multipleBase: Number(growth(basePct).toFixed(2)),
    };
  });

  const startingValuation: StartingValuationSection | null = (() => {
    if (input.startingValuationContext == null) return null;
    const table = conditionOnStartingValuation({
      basePct,
      bearPct,
      bullPct,
      percentile: input.startingValuationContext.universePePercentile,
      lumpsumStart: LUMPSUM_START,
      sipMonthly: SIP_MONTHLY,
      portfolioPe: input.startingValuationContext.portfolioWeightedPe,
      universeMedian: input.startingValuationContext.universePeMedian,
    });
    return table == null ? null : { context: input.startingValuationContext, table };
  })();
  if (startingValuation != null) {
    assumptions.push(
      `Starting-valuation sensitivity: today's start sits in the ${startingValuation.table.currentRegime} tercile — the 10-year sensitivity table adjusts the FIRST 3 YEARS' rate ±2pp/yr for an expensive/cheap start (a scenario overlay on the same rates, shown separately; the horizon table above stays unconditioned).`,
    );
  }

  if (flaggedCount > 0) {
    const flaggedNames = holdings.filter((h) => h.status === "FLAGGED_INCOMPLETE").map((h) => h.name);
    notes.push(
      `${flaggedCount} holding${flaggedCount === 1 ? "" : "s"} lack complete data (flagged, predicted from available data only): ${flaggedNames.slice(0, 8).join(", ")}${flaggedNames.length > 8 ? ` +${flaggedNames.length - 8} more` : ""}.`,
    );
  }
  if (unresolvedCount > 0) {
    const unresolvedNames = holdings.filter((h) => h.status === "UNRESOLVED").map((h) => h.name);
    notes.push(
      `${unresolvedCount} holding${unresolvedCount === 1 ? "" : "s"} could not be resolved to a listed company in the terminal's universe (${unresolvedNames.slice(0, 8).join(", ")}${unresolvedNames.length > 8 ? ` +${unresolvedNames.length - 8} more` : ""} — unlisted/foreign/ETF instruments) — they stay flagged and are estimated only through the fund's realized CAGR.`,
    );
  }
  notes.push(
    `${coverage.totalHoldings} holdings analysed in total: ${coverage.readyCount} ready · ${flaggedCount} flagged · ${unresolvedCount} unresolved — every holding is included, none skipped.`,
  );
  if (input.category) notes.push(`Category: ${input.category} — category norms are NOT applied; every number comes from this fund's own holdings and history.`);

  return {
    usable: true,
    insufficientReason: null,
    basePct,
    bearPct,
    bullPct,
    horizons,
    holdings,
    coverage,
    assumptions,
    notes,
    disclaimer: FUND_PROJECTION_DISCLAIMER,
    benchmark: input.benchmark ? buildBenchmarkSection(input.benchmark) : null,
    styleWatch: styleWatchSummary(input.styleWatch),
    startingValuation,
  };
}

function styleWatchSummary(w: FundStyleWatchInput | null | undefined): FundStyleWatchSummary | null {
  if (w == null) return null;
  return {
    status: w.status,
    bandWideningPp: Number.isFinite(w.bandWideningPp) ? w.bandWideningPp : 0,
    managerTenureDays: w.managerTenureDays ?? null,
    managerSinceKey: w.managerSinceKey ?? null,
    notesCount: w.notesCount ?? 0,
  };
}

function formatConcentrationPct(v: number): string {
  const oneDecimal = Math.round(v * 10) / 10;
  return `${Number.isInteger(oneDecimal) ? oneDecimal : oneDecimal.toFixed(1)}%`;
}
