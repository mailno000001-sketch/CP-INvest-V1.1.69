import type { RuleFacts } from "./rules/facts";
import type { InvestorRuleCheck, InvestorPrinciple } from "./peter-lynch";
import { softBandedScore } from "./peter-lynch";
import { MUKHERJEA_CANON } from "./masters-canon";
import { MUKHERJEA_BOOKS_CANON } from "./lt-books-canon";
import type {
  CoffeeCanResult,
  CoffeeCanStatus,
  CoffeeCanYearResult,
  CompanyProfile,
  YearlyFinancials,
} from "./types";
import { avg2, cagr, mean, median, prevAdjacent, softPass, sustainableGrowthPct, yoyGrowth } from "./math";
import { capitalEmployed, roe, roce } from "./metrics";

export type { InvestorRuleCheck, InvestorPrinciple };

export interface SaurabhMukherjeaResult {

  investor: "Saurabh Mukherjea";

  score: number | null;

  verdict: string;

  verdictKind: "good" | "warn" | "bad" | "neutral";

  checks: InvestorRuleCheck[];

  principles: InvestorPrinciple[];

  applicable: number;

  passed: number;

  dataGap: number;

  coffeeCan: CoffeeCanResult | null;

  maxEntryPe: number | null;

  why: string;
}

export const MUKHERJEA_ENTRY_PE_ANCHORS = {

  exitPe: 20,

  years: 20,

  targetMarketCagrPct: 11,

  exampleRocePct: 35,

  examplePayoutPct: 30,
} as const;

export function solveMaxEntryPe(
  growthPct: number | null,
  exitPe: number,
  targetCagrPct: number,
  years: number
): number | null {
  if (growthPct === null || growthPct <= -100) return null;
  if (targetCagrPct === null || targetCagrPct <= -100) return null;
  if (!Number.isFinite(years) || years <= 0 || !Number.isFinite(exitPe) || exitPe <= 0) return null;
  const ratio = (1 + growthPct / 100) / (1 + targetCagrPct / 100);
  return exitPe * Math.pow(ratio, years);
}

export function identityPriceCagrPct(growthPct: number, entryPe: number, exitPe: number, years: number): number | null {
  if (years <= 0) return null;
  return ((1 + growthPct / 100) * Math.pow(exitPe / entryPe, 1 / years) - 1) * 100;
}

function fmt(x: number | null | undefined, dp = 2, suffix = ""): string {
  return x === null || x === undefined ? "—" : `${x.toFixed(dp)}${suffix}`;
}

export const SAURABH_MUKHERJEA_GROWTH_THRESHOLD = 10;
export const SAURABH_MUKHERJEA_RETURN_THRESHOLD = 15;

const SAURABH_MUKHERJEA_LOAN_GROWTH_THRESHOLD = 15;

export function saurabhMukherjeaTest(
  profile: CompanyProfile,
  financials: YearlyFinancials[]
): CoffeeCanResult {
  const financial = profile.companyType === "financial";
  const years: CoffeeCanYearResult[] = [];
  let tested = 0;
  let passed = 0;
  let failed = 0;
  let missing = 0;

  const window = financials.slice(-11);

  for (let i = 0; i < window.length; i++) {
    const fy = window[i];

    const globalIdx = financials.length - window.length + i;
    const prev = prevAdjacent(financials, globalIdx);
    const isGapYear = prev === undefined && i > 0;
    const isResult: CoffeeCanYearResult = {
      fiscalYear: fy.fiscalYear,
      year: fy.year,
      revenue: fy.revenue ?? null,
      revenueGrowthPct: null,
      rocePct: null,
      capitalEmployed: null,
      growthPass: null,
      rocePass: null,
      overallPass: null,
      note: undefined,
    };

    const growth = prev
      ? financial
        ? yoyGrowth(prev.loanBook ?? null, fy.loanBook ?? null)
        : yoyGrowth(prev.revenue ?? null, fy.revenue ?? null)
      : null;
    if (growth !== null) {

      isResult.revenueGrowthPct = growth;
      isResult.growthPass = financial
        ? growth >= SAURABH_MUKHERJEA_LOAN_GROWTH_THRESHOLD
        : growth >= SAURABH_MUKHERJEA_GROWTH_THRESHOLD;
    } else if (isGapYear) {
      isResult.note = "Prior fiscal year missing (record gap) — YoY growth not assessable";
    } else if (!prev) {
      isResult.note = "First year of data — no prior-year base";
    } else if (financial) {
      isResult.note = "Loan book not available (this year or prior year) — the lender growth leg abstains, never a revenue fallback";
    } else {
      isResult.note = "Revenue not available (this year or prior year)";
    }

    let returnMetric: number | null;
    if (financial) {
      returnMetric = roe(fy, prev);
      isResult.capitalEmployed = fy.equity ?? null;
    } else {
      returnMetric = roce(fy, prev);
      isResult.capitalEmployed = avg2(prev ? capitalEmployed(prev) : null, capitalEmployed(fy));
    }
    if (returnMetric !== null) {
      isResult.rocePct = returnMetric;
      isResult.rocePass = returnMetric >= SAURABH_MUKHERJEA_RETURN_THRESHOLD;
    }

    if (isResult.growthPass !== null && isResult.rocePass !== null) {
      tested++;
      isResult.overallPass = isResult.growthPass && isResult.rocePass;
      if (isResult.overallPass) passed++;
      else failed++;
    } else {
      missing++;
    }

    years.push(isResult);
  }

  const status: CoffeeCanStatus =
    tested < 5
      ? "INSUFFICIENT DATA"
      : passed === tested && tested >= 10
        ? "SAURABH MUKHERJEA PASS"
        : passed >= 7
          ? "NEAR PASS"
          : "FAIL";

  const loanBookNeverReported = financial && !financials.some((f) => (f.loanBook ?? null) !== null);

  const returnMetricName: "ROCE" | "ROE" = financial ? "ROE" : "ROCE";
  const roceValues = years.map((y) => y.rocePct ?? null).filter((v): v is number => v !== null);
  const growthValues = years.map((y) => y.revenueGrowthPct ?? null).filter((v): v is number => v !== null);
  const revs = financials.map((f) => f.revenue ?? null);
  const firstRev = revs.find((v) => v !== null) ?? null;
  const lastRev = [...revs].reverse().find((v) => v !== null) ?? null;
  const firstRevYear = financials.find((f) => (f.revenue ?? null) !== null)?.year;
  const lastRevYear = [...financials].reverse().find((f) => (f.revenue ?? null) !== null)?.year;
  const revenueCagr10y =
    firstRev !== null && lastRev !== null && firstRevYear !== undefined && lastRevYear !== undefined && lastRevYear > firstRevYear
      ? cagr(firstRev, lastRev, lastRevYear - firstRevYear)
      : null;
  const medianOf = (arr: number[]): number | null => median(arr);
  const stats: CoffeeCanResult["stats"] = {
    revenueCagr10y,
    averageRoce: mean(roceValues),
    medianRoce: medianOf(roceValues),
    minimumRoce: roceValues.length ? Math.min(...roceValues) : null,
    maximumRoce: roceValues.length ? Math.max(...roceValues) : null,
    minimumRevenueGrowthPct: growthValues.length ? Math.min(...growthValues) : null,
    returnMetricName,
  };

  const summary = (() => {
    switch (status) {
      case "SAURABH MUKHERJEA PASS":
        return financial
          ? `Passed all ${tested} testable years — loan-book growth ≥ 15% AND ROE ≥ 15% in every single year (the book's lender variant). This is the classic Saurabh Mukherjea profile.`
          : `Passed all ${tested} testable years — revenue growth ≥ 10% AND ROCE ≥ 15% in every single year. This is the classic Saurabh Mukherjea profile.`;
      case "NEAR PASS":
        return `Passed ${passed} of ${tested} testable years (${failed} failed${missing ? `, ${missing} not testable` : ""}). Strong long-term record that narrowly misses the strict 10-of-10 bar — check WHICH years failed and why.`;
      case "FAIL":
        return financial
          ? `Passed only ${passed} of ${tested} testable years. The year-by-year record does not meet the lender Saurabh Mukherjea discipline of consistent 15%+ loan-book growth with 15%+ ROE.`
          : `Passed only ${passed} of ${tested} testable years. The year-by-year record does not meet the Saurabh Mukherjea discipline of consistent double-digit growth with 15%+ returns on capital.`;
      case "INSUFFICIENT DATA":
        if (loanBookNeverReported)
          return `Loan book not reported in the stored financials — the lender twin filter's growth leg (loan-book growth ≥ 15% per year) is a data gap, so no verdict is issued. The engine never falls back to revenue growth for a lender.`;
        return `Only ${tested} year(s) testable from available data — a 10-year record is required for the Saurabh Mukherjea test. Short-history or data-gap case: treat any conclusion as provisional.`;
    }
  })();

  return {
    status,
    yearsTested: tested,
    yearsPassed: passed,
    yearsFailed: failed,
    yearsMissing: missing,
    strictYearByYear: true,
    revenueGrowthThresholdPct: SAURABH_MUKHERJEA_GROWTH_THRESHOLD,
    roceThresholdPct: SAURABH_MUKHERJEA_RETURN_THRESHOLD,
    years,
    summary,
    stats,
    methodology: `Each of the last 10 fiscal years is tested independently. Industrial companies: YoY revenue growth ≥ ${SAURABH_MUKHERJEA_GROWTH_THRESHOLD}% AND ROCE ≥ ${SAURABH_MUKHERJEA_RETURN_THRESHOLD}% (average of opening and closing capital). Banks/NBFCs — the book's financial variant: YoY LOAN-BOOK growth ≥ ${SAURABH_MUKHERJEA_LOAN_GROWTH_THRESHOLD}% AND ROE ≥ ${SAURABH_MUKHERJEA_RETURN_THRESHOLD}% every year ('ROE of 15 per cent and loan book growth of 15 per cent every year', Coffee Can Investing pp. 49, 221); the loan-growth leg REPLACES the revenue leg, and a lender that does not report its loan book abstains (INSUFFICIENT DATA) — never a revenue fallback. 10-year averages are deliberately NOT used. A year is only testable when both inputs are available.`,
  };
}

const CC_MIN_TESTABLE_YEARS = 10;

export function saurabhMukherjeaRules(f: RuleFacts, coffeeCan: CoffeeCanResult | null): SaurabhMukherjeaResult {

  const roeYears = coffeeCan?.years ?? [];
  const roeTested = roeYears.filter((y) => (y.rocePass ?? null) !== null).length;
  const roeAllPassed = roeYears.every((y) => y.rocePass !== false);
  const roeLegPass: boolean | null =
    coffeeCan === null || roeTested === 0 ? null : roeTested < CC_MIN_TESTABLE_YEARS ? null : roeAllPassed;

  const lgTested = f.loanGrowthYearsTested ?? 0;
  const lgPassed = f.loanGrowthYearsPassed ?? 0;
  const loanLegPass: boolean | null =
    lgTested === 0 ? null : lgTested < CC_MIN_TESTABLE_YEARS ? null : lgPassed === lgTested;

  const g =
    f.impliedGrowthPct ??
    sustainableGrowthPct(f.roceAvg10y, 100 - (f.dividendPayoutLatestPct ?? MUKHERJEA_ENTRY_PE_ANCHORS.examplePayoutPct));
  const maxEntryPe = solveMaxEntryPe(
    g,
    MUKHERJEA_ENTRY_PE_ANCHORS.exitPe,
    MUKHERJEA_ENTRY_PE_ANCHORS.targetMarketCagrPct,
    MUKHERJEA_ENTRY_PE_ANCHORS.years
  );

  const rocLatest = f.financial ? f.roePct : f.rocePct;
  const rocMetricName = f.financial ? "ROE" : "pre-tax ROCE";
  const capexIntensity = f.capexDepAvg3yRatio ?? null;
  const fcfMarginLatest = f.fcfMarginPct ?? null;
  const rocCategory =
    rocLatest === null
      ? null
      : rocLatest < 15
        ? "(3) capital-hungry with low returns — the wealth destroyers"
        : (capexIntensity !== null && capexIntensity < 1) || (fcfMarginLatest !== null && fcfMarginLatest >= 15)
          ? "(1) high earnings with low capital needs — the cash machine"
          : "(2) capital-consuming but high-ROCE — acceptable while incremental returns stay attractive";

  const payoutLeg41 = f.dividendPayoutLatestPct ?? f.dividendPayoutAvgPct ?? null;
  const payoutOk41 = payoutLeg41 === null ? null : payoutLeg41 > 0 && payoutLeg41 <= 100;
  const debtLedGrowth =
    !f.financial && f.debtCagr5y !== null && f.ebitdaCagr5yForDebtCheck !== null
      ? f.debtCagr5y > f.ebitdaCagr5yForDebtCheck + 10
      : null;

  const marginalRoc = f.marginalRoicPct ?? null;
  const deLeg = f.financial ? null : f.debtToEquity;

  const checks: InvestorRuleCheck[] = [
    {
      id: "LT-01",
      name: "Screening universe floor — market capitalization above ₹ 100 crore",
      pass: f.marketCapCr === null ? null : f.marketCapCr > 100,
      actual:
        f.marketCapCr === null
          ? "DATA GAP — market capitalization unavailable (the universe floor abstains)"
          : `Market cap ₹ ${f.marketCapCr.toFixed(0)} Cr ${f.marketCapCr > 100 ? "ABOVE" : "AT or BELOW"} the ₹ 100 crore universe floor`,
      threshold: "Market capitalization > ₹ 100 crore — the screening universe floor (roughly 1,500 of ~5,000 listed names clear it; data reliability below that size is suspect) [LT-01]",
      note: "'Screen only listed companies with market capitalization above Rs 100 crore - roughly 1,500 names - because data reliability below that size is suspect.' The floor opens the doc's ten-year filter construction (LT-01) and is shared by every following screen: the twin filters (LT-02/LT-03) are meaningless on unreliable data. The floor is the entry's own universe condition — it also gates the fund-side small-cap definitions at LT-45. Exactly ₹ 100 crore is not 'above' — the doc's own side of the boundary is strict.",
      cite: "LT-01",
    },
    {
      id: "LT-02",
      name: "Ten-year filter, non-financials — revenue ≥ 10% AND ROCE ≥ 15% every single year for 10 years",
      pass: (() => {
        if (f.financial) return null;
        if (coffeeCan === null) return null;
        if (coffeeCan.status === "FAIL") return false;
        if (coffeeCan.status === "SAURABH MUKHERJEA PASS") return true;
        return null;
      })(),
      actual: (() => {
        if (f.financial) return "N/A — lender: the doc's financial variant (LT-03 — ROE + loan growth every year) applies instead";
        if (coffeeCan === null) return "DATA GAP — no twin-filter result supplied; the twin-filter leg abstains (never recomputed here)";
        const minRoce = coffeeCan.stats?.minimumRoce ?? null;
        const metric = coffeeCan.stats?.returnMetricName ?? "ROCE";
        const base = `${coffeeCan.status} — ${coffeeCan.yearsPassed}/${coffeeCan.yearsTested} testable years passed${minRoce !== null ? ` · minimum ${metric} ${minRoce.toFixed(1)}%` : ""}`;
        if (coffeeCan.status === "NEAR PASS") return `${base} — the doc's test is annual consistency, not a ten-year average; a near-pass stays informational (abstain with a warn note)`;
        return base;
      })(),
      threshold: "Revenue YoY growth ≥ 10% AND pre-tax ROCE (EBIT ÷ capital employed, capital employed = debt + equity) ≥ 15% in EVERY one of 10 consecutive years — NOT a 10-yr average: a company that grows 20% one year and 0% the next fails the filter [LT-02]",
      note: "The doc's twin filter for non-financial companies: 'grown revenue by at least 10% in every single year for ten consecutive years, and generated pre-tax Return on Capital Employed (ROCE) of at least 15% in every single year for the same ten years. The test is annual consistency, not a ten-year average.' The twin-filter leg is consumed from this engine's own kernel — the merged saurabhMukherjeaTest (src/lib/engine/saurabh-mukherjea.ts, which implements LT-02's every-year arithmetic exactly) — computed once in the analytics rebuild, never recomputed here; the ₹ 100 crore floor is LT-01's own row.",
      cite: "LT-02",
    },
    {
      id: "LT-03",
      name: "Ten-year filter, banks & lenders — ROE ≥ 15% AND loan growth ≥ 15% every single year",
      pass: (() => {
        if (!f.financial) return null;
        if (roeLegPass === false || loanLegPass === false) return false;
        if (roeLegPass === true && loanLegPass === true) return true;
        return null;
      })(),
      actual: (() => {
        if (!f.financial) return "N/A — non-financial: LT-02 (revenue + ROCE twin filter) applies instead";
        const roeTxt =
          roeTested === 0
            ? "no testable ROE years in the twin-filter result"
            : `ROE leg ${roeAllPassed ? "all" : "NOT all"} of ${roeTested} testable years ≥ 15%${roeTested < CC_MIN_TESTABLE_YEARS ? " (below the 10-testable-year bar — abstains)" : ""}`;
        const loanTxt =
          lgTested === 0
            ? "no testable loan-growth years (loanBook never reported)"
            : `loan-growth leg ${lgPassed}/${lgTested} testable years ≥ 15%${f.loanGrowthMinPct != null ? ` · minimum ${f.loanGrowthMinPct.toFixed(1)}%` : ""}${lgTested < CC_MIN_TESTABLE_YEARS ? " (below the 10-testable-year bar — abstains)" : ""}`;
        return `${roeTxt} · ${loanTxt}`;
      })(),
      threshold: "ROE ≥ 15% in every one of 10 consecutive years (profit after tax ÷ shareholders' equity — ROE, not return on assets, is the fairer measure of a lender's efficiency on its equity base) AND loan-book growth ≥ 15% in every one of the same 10 years (steady loan growth through full cycles signals durable sourcing, appraisal and collection capabilities) [LT-03]",
      note: "The doc's adjusted filters for financial companies: 'use ROE of at least 15% every year for ten years, plus loan book growth of at least 15% every year for ten years.' The ROE leg is INPUT from the same twin-filter result (its lender branch already tests ROE on average equity); the loan-growth leg reads the per-year facts fields (loanGrowthYearsTested/Passed/MinPct), built with saurabh-mukherjea.ts's exact prevAdjacent gap-year discipline on the SAME loanBook series its lender branch tests — deliberately NOT a CAGR (the doc's every-year strictness). No D/E cap for lenders (leverage is the business model).",
      cite: "LT-03",
    },
    {
      id: "LT-04",
      name: "The 15% ROCE floor is the cost of capital — the hurdle's derivation",
      pass: (() => {
        const metric = f.financial ? f.roeAvg10y : f.roceAvg10y;
        return metric === null ? null : metric >= 15;
      })(),
      soft: (f.financial ? f.roeAvg10y : f.roceAvg10y) === null ? null : softPass(f.financial ? f.roeAvg10y : f.roceAvg10y, 15),
      actual: `${f.financial ? "ROE" : "pre-tax ROCE"} 10-yr avg ${fmt(f.financial ? f.roeAvg10y : f.roceAvg10y, 1, "%")} vs the ~15% cost of capital`,
      threshold: "10-yr average pre-tax ROCE ≥ 15% (financials: ROE ≥ 15%) — the cost of capital: risk-free rate (8% ten-year government bond yield) + equity risk premium 6.5–7% = ~15% [LT-04]",
      note: "The doc's derivation, verbatim: 'Formula: cost of capital = risk-free rate + equity risk premium. In the texts' framework: 8% (ten-year government bond yield) + 6.5-7% equity risk premium = approximately 15%. The equity risk premium itself is built as 4% (long-term US equity risk premium) + 2.5% for India's BBB- sovereign rating. A business earns economic profit only above this threshold.' The every-year form of this floor is LT-02's ROCE leg; this row renders the hurdle's 10-yr-average readout.",
      cite: "LT-04",
    },
    {
      id: "LT-05",
      name: "Revenue growth ≥ 10% a year — the filter anchored one notch below nominal GDP",
      pass: f.financial || f.revenueCagr10y === null ? null : f.revenueCagr10y >= 10,
      soft: f.financial || f.revenueCagr10y === null ? null : softPass(f.revenueCagr10y, 10),
      actual: (() => {
        if (f.financial) return "N/A — lender: the growth filter is the 15% loan-growth leg of LT-03";
        return `10-yr revenue CAGR ${fmt(f.revenueCagr10y, 1, "%/yr")} vs the 10% practical filter (reference: India's nominal GDP growth averaged 13.8–14.5% over the decades studied)`;
      })(),
      threshold: "Revenue growth ≥ 10% per year, every year, for ten years — the filter set one notch BELOW nominal GDP growth of 13.8–14.5%, because only 9 of roughly 1,300–1,500 screened companies grew sales every single year at the GDP rate [LT-05]",
      note: "The doc's anchoring: 'India's nominal GDP growth averaged 13.8-14.5% over the decades studied. A credible firm should match it, yet only 9 of roughly 1,300-1,500 screened companies grew sales every single year at that rate. The filter is therefore set one notch lower, at 10% per year, every year, for ten years.' The book's exact test is EVERY single year — that every-year leg is LT-02's growth leg consumed from the twin-filter input; this row renders the CAGR-form readout of the same GDP-anchored filter.",
      cite: "LT-05",
    },
    {
      id: "LT-23",
      name: "P/E and PEG are structurally flawed — judge on free cash flow and returns on incremental capital",
      pass: f.fcfPatAvg5y === null ? null : f.fcfPatAvg5y >= 0.5,
      soft: f.fcfPatAvg5y === null ? null : softPass(f.fcfPatAvg5y, 0.5),
      actual:
        f.fcfPatAvg5y === null
          ? "DATA GAP — FCF/PAT history unavailable"
          : `FCF/PAT ${f.fcfPatAvg5y.toFixed(2)}× (5-yr avg)${f.marginalRoicPct != null ? ` · marginal return on capital ${f.marginalRoicPct.toFixed(1)}%` : ""}${f.peg !== null ? ` · PEG ${f.peg.toFixed(2)} (reported for reference only — never the basis)` : ""}`,
      threshold: "FCF/PAT ≥ 0.5 (5-yr) — app anchor for the doc's FCF-value basis (the document states the model and the worked example, no pass bar); the marginal-return leg (Δearnings ÷ Δinvestment) is measured at LT-42's 20% project hurdle [LT-23]",
      note: "The doc's worked example, verbatim: two firms with identical revenues (Rs 1 million), identical 5% growth and identical 10% margins. Firm X reinvests 50% of earnings (free cash flow Rs 50,000); Firm Y reinvests 25% (free cash flow Rs 75,000). Discounted at 15% with 5% perpetual growth, X is worth Rs 500,000 and Y Rs 750,000. Fair P/E: X 5x, Y 7.5x. PEG: X 1.0, Y 1.5. If both trade at Rs 600k / Rs 650k (P/E 6 vs 6.5; PEG 1.2 vs 1.3), conventional screens say X is cheaper — but Y is actually the better value, because Y's marginal return on capital is 20% versus X's 10%. 'Judge businesses on free cash flow and returns on incremental capital, not on earnings multiples.' This row is the app's measurable leg of that basis: free-cash-flow conversion of reported earnings.",
      cite: "LT-23",
    },
    {
      id: "LT-25",
      name: "Entry-P/E capacity — how startling a multiple a great business can justify",
      pass: (() => {
        if (f.pe === null || maxEntryPe === null) return null;
        return f.pe <= maxEntryPe;
      })(),
      soft: f.pe === null || maxEntryPe === null ? null : softPass(f.pe, maxEntryPe, { direction: "max", easeCap: 5 }),
      actual: (() => {
        if (maxEntryPe === null)
          return `DATA GAP — growth inputs unavailable (impliedGrowthPct null and ROCE/payout history too short for the sustainableGrowthPct fallback)${f.pe === null ? "; P/E also unavailable" : ""}`;
        return `Max entry P/E ≈ ${maxEntryPe.toFixed(0)}× (de-rating identity) — the doc's own anchor is 210× including dividends [LT-25] · g = ${g !== null ? g.toFixed(1) : "—"}%/yr${f.pe !== null ? ` · current P/E ${f.pe.toFixed(1)}× → ${f.pe <= maxEntryPe ? "within" : "ABOVE"} the 20-yr capacity` : ""}`;
      })(),
      threshold: "P/E ≤ exitPe × ((1+g)/(1+t))^N at the doc's worked example (g = 24.5% from 35% ROCE × 70% reinvestment, exit P/E 20×, t = 11% market CAGR, N = 20 years); g = impliedGrowthPct (RR × ROIC) or sustainableGrowthPct(ROCE, 100 − payout) [LT-25]",
      note: "The doc's worked example, verbatim: 'A company that sustains 35% ROCE for twenty years while reinvesting 70% of earnings still delivers 19.5% per year to shareholders even if its P/E de-rates from 50x to the market-average 20x over the period. Even at a 210x entry P/E, the same company delivers market-average returns (about 11% per year) over twenty years. The long-run index benchmark is roughly 11-15% per year.' The identity prices the multiple the 20-year compounding capacity can carry: 1.245 × (20/50)^(1/20) − 1 ≈ 18.9% price CAGR at a 50× entry (≈19.5% with the 30% payout's ~0.6% dividend yield), and ≈10.7% ≈ 'about 11%' at the doc's 210× — both conventions rendered and labelled. This prices 20-year compounding capacity WITHOUT contradicting LT-20 (entry valuations have almost no impact on long-run returns in India).",
      cite: "LT-25",
    },
    {
      id: "LT-29",
      name: "Return-on-capital category — only the cash machines and the capital-consuming high-ROCE qualify",
      pass: rocLatest === null ? null : rocLatest >= 15,
      soft: rocLatest === null ? null : softPass(rocLatest, 15),
      actual: (() => {
        if (rocLatest === null) return `DATA GAP — latest ${rocMetricName} unavailable (the category classifier abstains)`;
        const cat = rocCategory ?? "";
        const intensity =
          capexIntensity === null ? "" : ` · capex/depreciation ${fmt(capexIntensity, 2, "×")} (3-yr avg)`;
        return `Latest ${rocMetricName} ${fmt(rocLatest, 1, "%")} → category ${cat}${intensity}`;
      })(),
      threshold: "Classify every business into one of three return-on-capital categories; ONLY categories 1 and 2 qualify for long-term portfolios — (1) high earnings with low capital needs (products sold for cash, short production/distribution cycles — cash machines that fund other opportunities); (2) capital-consuming but high-ROCE (acceptable while durable advantages deliver attractive returns on incremental capital); (3) capital-hungry with low returns — the wealth destroyers [LT-29]",
      note: "The doc's documented category-3 example: 'in the documented telecom example, the industry leader's pre-tax ROCE fell from 28% to 7% over a decade of heavy reinvestment and its share price ended below its level of ten years earlier.' The classifier reads the latest ROCE/ROE against the 15% line (the doc's cost-of-capital floor at LT-04); the 1-vs-2 intensity split (capex/depreciation, FCF margin — both app anchors, labelled) is display context only — the pass logic is the category-3 exclusion. Lenders read ROE per the doc's financial-company convention.",
      cite: "LT-29",
    },
    {
      id: "LT-30",
      name: "Value creation test — growth creates value only above the cost of capital (the ROCE–WACC spread)",
      pass: rocLatest === null ? null : rocLatest > 15,
      soft: rocLatest === null ? null : softPass(rocLatest, 15),
      actual:
        rocLatest === null
          ? `DATA GAP — latest ${rocMetricName} unavailable (the spread abstains)`
          : `Spread ${rocMetricName} − cost of capital ≈ ${fmt(rocLatest - 15, 1, " pp")} (at the ~15% cost-of-capital screen)${f.revenueCagr5y !== null ? ` · revenue growing ${fmt(f.revenueCagr5y, 1, "%/yr")} (5-yr)` : ""}`,
      threshold: "Screen for the SPREAD between ROCE and WACC, not for growth alone: WACC = the weighted average of the cost of equity and the after-tax cost of debt, weighted by capital shares; growth funded at returns below WACC creates no value for equity holders — it merely enlarges the balance sheet [LT-30]",
      note: "The doc's value-creation test: 'Growth creates value only above the cost of capital. WACC = the weighted average of the cost of equity and the after-tax cost of debt. Growth funded at returns below WACC creates no value for equity holders - it merely enlarges the balance sheet. Screen for the spread between ROCE and WACC, not for growth alone.' PROXY, labelled: a true WACC needs the company's own after-tax cost of debt and capital weights; the app screens the spread against the doc's cost-of-capital line (~15% per LT-04's derivation), stated as such. The every-year form rides LT-02's ROCE leg.",
      cite: "LT-30",
    },
    {
      id: "LT-32",
      name: "Management quality — clean accounts, no political connections, efficient capital allocation, core focus",
      pass: (() => {
        const pledgeFail = f.promoterPledgeLatest !== null && f.promoterPledgeLatest > 20;
        const rptFail = f.relatedPartySharePct !== null && f.relatedPartySharePct > 15;
        if (pledgeFail || rptFail) return false;
        const allMeasurable =
          f.promoterPledgeLatest !== null && f.relatedPartySharePct !== null && f.sharesCagr10y !== null && f.moatScore !== null;
        const allPass =
          f.promoterPledgeLatest !== null &&
          f.promoterPledgeLatest <= 5 &&
          f.relatedPartySharePct !== null &&
          f.relatedPartySharePct <= 5 &&
          f.sharesCagr10y !== null &&
          f.sharesCagr10y <= 2 &&
          f.moatScore !== null &&
          f.moatScore >= 6;
        return allMeasurable && allPass ? true : null;
      })(),
      soft: (() => {
        if (f.promoterPledgeLatest !== null && f.promoterPledgeLatest > 20) return 0;
        if (f.relatedPartySharePct !== null && f.relatedPartySharePct > 15) return 0;
        const legs = [
          f.promoterPledgeLatest === null ? null : softPass(f.promoterPledgeLatest, 5, { direction: "max" }),
          f.relatedPartySharePct === null ? null : softPass(f.relatedPartySharePct, 5, { direction: "max" }),
          f.sharesCagr10y === null ? null : softPass(f.sharesCagr10y, 2, { direction: "max" }),
          f.moatScore === null ? null : softPass(f.moatScore, 6),
        ].filter((s): s is number => s !== null);
        if (legs.length === 0) return null;
        return Math.min(...legs);
      })(),
      actual:
        `Promoter pledge ${fmt(f.promoterPledgeLatest, 0, "%")} · related-party ${fmt(f.relatedPartySharePct, 0, "%")} of revenue · shares ${fmt(f.sharesCagr10y, 1, "%/yr")} (10-yr) · moat dossier ${fmt(f.moatScore, 0, "/10")}` +
        (f.auditorQualification != null && f.auditorQualification !== ""
          ? ` · auditor qualification on record: "${f.auditorQualification.slice(0, 60)}"`
          : ""),
      threshold: "PASS: pledge ≤ 5% AND related-party ≤ 5% of revenue AND share CAGR ≤ 2% AND moat dossier ≥ 6/10 (all app anchors — the document states the four tests qualitatively); FAIL: pledge > 20% OR related-party > 15% [LT-32]",
      note: "The doc's four management tests: (1) a track record of clean accounts and governance — start from the annual report; high-quality accounts correlate with high-quality management; (2) no political connections — an index of politically connected companies underperformed the market after the 2010 auditor-general reports exposed crony allocations (NO stored fact measures this — an honest, stated data gap); (3) efficient capital allocation — companies that fund growth from operating cash flow and return excess cash to shareholders beat companies that repeatedly raise debt and equity (the measurable legs live in LT-41/LT-42; the share-CAGR leg here catches repeated equity taps); (4) promoter focus on the core business — beware many unrelated listed and unlisted interests that dilute bandwidth and misallocate capital (the related-party leg is the app's proxy). PROXY, labelled: the pledge/related-party/dilution/moat anchors are app-side bars (the doc gives no numbers); the middle zone abstains rather than half-passes.",
      cite: "LT-32",
    },
    {
      id: "LT-33",
      name: "Competitive advantage — the five-test checklist with the ROCE gate as the ultimate proof",
      pass: (() => {
        const moatLeg = f.moatScore === null ? null : f.moatScore >= 6;
        const sustainedLeg = f.roceYearsAbovePct === null ? null : f.roceYearsAbovePct >= 80;
        if (moatLeg === false || sustainedLeg === false) return false;
        if (moatLeg === true && sustainedLeg === true) return true;
        return null;
      })(),
      soft: (() => {
        const legs = [
          f.moatScore === null ? null : softPass(f.moatScore, 6),
          f.roceYearsAbovePct === null ? null : softPass(f.roceYearsAbovePct, 80),
        ].filter((s): s is number => s !== null);
        if (legs.length === 0) return null;
        return Math.min(...legs);
      })(),
      actual: `Moat dossier ${fmt(f.moatScore, 0, "/10")} · ROCE ≥ 15% in ${fmt(f.roceYearsAbovePct, 0, "%")} of stored years`,
      threshold: "PASS: moat dossier ≥ 6/10 (app anchor covering the doc's innovation / brands / architecture / strategic-asset tests) AND ROCE ≥ 15% in ≥ 80% of stored years (app anchor for 'ROCE sustained above 15%... over ten years') [LT-33]",
      note: "The doc's five tests: (1) innovation track record; (2) investment in brands and reputation — check trends in advertising spend, market share and the price premium commanded versus competitors; (3) strength of architecture — the network of relationships with employees, suppliers and customers; test via cross-department cooperation, staff attrition, consistency of messaging, and the flow of ongoing product and process innovations; (4) strategic assets — intellectual property, licences, natural resources, first-mover sunk costs and natural monopolies; all show up as a lower unit cost versus competitors; (5) ROCE sustained above 15% and above the industry average over ten years — the ultimate quantitative proof of a moat. PROXY, labelled: tests 1–4 are qualitative — the app's moat dossier (0–10) stands in, stated as such; the industry-average comparison has no stored fact (stated data gap); test 5's measurable form is the ROCE-sustained leg. The full IBAS framework behind tests 1–4 is LT-36's principle.",
      cite: "LT-33",
    },
    {
      id: "LT-34a",
      name: "Forensic accounting screen — the CFO/EBITDA leg (the screen's single most important ratio)",
      pass: (() => {
        const r = f.cfoEbitdaCum5y ?? null;
        if (r == null) return null;
        if (r < 0.3) return false;
        return r >= 0.5;
      })(),
      soft: (() => {
        const r = f.cfoEbitdaCum5y ?? null;
        if (r == null) return null;
        if (r < 0.3) return 0;
        return softPass(r, 0.5);
      })(),
      actual:
        f.cfoEbitdaCum5y == null
          ? "DATA GAP — fewer than 3 of the last 5 FYs carry both CFO and EBITDA (or Σ EBITDA ≤ 0)"
          : `Cumulative CFO ÷ cumulative EBITDA ${f.cfoEbitdaCum5y.toFixed(2)}× over the last 5 FYs (the forensic screen's #1 ratio)`,
      threshold: "≥ 0.5 cumulative CFO ÷ cumulative EBITDA over the last 5 FYs — app anchor (the document states the ratio and its direction, no pass bar); < 0.3 = the red-flag zone [LT-34]",
      note: "The doc's forensic screen (Table LT-2 — eleven ratios in four categories): 'Run the forensic accounting screen before buying... The single most important red-flag ratio is cumulative cash flow from operations divided by EBITDA: a low ratio suggests aggressive revenue recognition (channel stuffing booked as sales without cash). Stocks in the top decile of accounting quality outperformed the bottom decile by 39% per year over a six-year study of the BSE 500.' The four categories: P&L misstatement (cumulative CFO/EBITDA; volatility in depreciation rate; volatility in non-operating income % of revenue; provisioning for doubtful debts ÷ receivables overdue >6 months) — detects aggressive revenue recognition, profit inflation via asset sales, weak debtor provisioning; balance-sheet misstatement (cash yield; change in reserves ex share premium ÷ net income ex dividends; contingent liabilities ÷ net worth) — detects missing cash, direct equity knock-offs, off-balance-sheet risk; pilferage (miscellaneous expenses ÷ revenue; capital work-in-progress ÷ gross block; cumulative (CFO + investment cash flow) ÷ median revenues) — detects fake expenses, unsubstantiated or stalled capex, chronically negative cash generation (the CWIP leg is measurable — its own row, LT-34b); audit quality (CAGR of auditors' remuneration ÷ CAGR of consolidated revenues) — detects auditor compensation inconsistent with the business's growth. This row measures ratio #1 (the doc's own 'single most important'); the 5-year cumulative window is the app's standard forensic window, labelled; the remaining ratios without stored facts stay honest DATA-GAPs.",
      cite: "LT-34",
    },
    {
      id: "LT-34b",
      name: "Forensic accounting — CWIP vs fixed-asset aging (capitalization games) — WATCH",
      pass: null,
      actual: (() => {
        const share = f.cwipShareLatest ?? null;
        const streak = f.cwipShareHighStreakYears ?? null;
        const tested = f.cwipShareTestedYears ?? 0;
        if (share === null) {
          return "DATA GAP — CWIP or net fixed assets not disclosed on the latest fiscal year (banks report no CWIP split; the capitalization-games leg abstains)";
        }
        const pct = fmt(share * 100, 1, "%");
        if (streak !== null && streak >= 2) {
          return `WATCH — CWIP share of the operating asset base ${pct} (latest) at/above the 40% bar for ${streak} consecutive years — capitalization-games risk: unsubstantiated or stalled capex, projects that never commission`;
        }
        if (streak === 1) {
          return tested > 1
            ? `CWIP share of the operating asset base ${pct} (latest) — above the 40% bar for ONE year only (the prior year sat below it); the ≥ 2-consecutive-years watch bar is not met, so no capitalization-games warning yet`
            : `CWIP share of the operating asset base ${pct} — above the 40% bar in the latest year, but only one testable year on record; the ≥ 2-consecutive-years watch bar cannot be evaluated yet`;
        }
        return `CWIP share of the operating asset base ${pct} (latest) — below the 40% watch bar; no capitalization-games tell on the ${tested} testable consecutive year${tested === 1 ? "" : "s"}`;
      })(),
      threshold: "WATCH when CWIP ÷ (net fixed assets + CWIP) ≥ 0.4 for ≥ 2 consecutive years — app anchors; the doc's ratio #9 of Table LT-2 is CWIP ÷ gross block ('unsubstantiated or stalled capex'), stated without thresholds [LT-34]",
      note: "Ratio #9 of the forensic screen's pilferage category (Table LT-2): costs parked indefinitely in 'capital work in progress' never reach the P&L as depreciation — the tell is CWIP persistently high and rising as a share of the asset base while projects never commission. The app measures the cousin share CWIP ÷ (net fixed assets + CWIP): buildRuleFacts computes the per-year share and the consecutive-years streak ending at the latest FY (a gap year or an undisclosed year breaks the run — continuity is never assumed). The designed verdict is a WATCH — pass abstains with a warn note, never a silent pass/fail.",
      cite: "LT-34",
    },
    {
      id: "LT-41",
      name: "Capital allocation — internal cash beats external finance; returned cash beats hoarded cash",
      pass: (() => {
        if (debtLedGrowth === true || payoutOk41 === false) return false;
        if (f.financial) return payoutOk41;
        if (payoutOk41 === null) return null;
        return debtLedGrowth === false ? true : null;
      })(),
      soft: (() => {
        if (debtLedGrowth === true || payoutOk41 === false) return 0;
        const legs = [
          payoutLeg41 === null ? null : softPass(payoutLeg41, 100, { direction: "max", ease: 15 }),
        ].filter((s): s is number => s !== null);
        if (legs.length === 0) return null;
        return Math.min(...legs);
      })(),
      actual: (() => {
        const funding =
          f.financial || f.debtCagr5y === null || f.ebitdaCagr5yForDebtCheck === null
            ? f.financial
              ? "N/A — lender: leverage is the business model; the funding leg reads the payout discipline only"
              : "DATA GAP — debt or EBITDA history unavailable (the self-funding leg abstains)"
            : `Debt CAGR (5-yr) ${fmt(f.debtCagr5y, 1, "%/yr")} vs EBITDA ${fmt(f.ebitdaCagr5yForDebtCheck, 1, "%/yr")} → ${debtLedGrowth ? "debt-led growth (above the +10pp bar)" : "self-funded"}`;
        const payout =
          payoutLeg41 === null
            ? "DATA GAP — payout history unavailable"
            : `Dividend payout ${fmt(payoutLeg41, 0, "%")} of earnings ${payoutOk41 ? "(returns excess cash within earnings)" : "(zero payout — cash hoarding — or paying beyond earnings)"}`;
        return `${funding} · ${payout}`;
      })(),
      threshold: "FAIL when debt CAGR > EBITDA CAGR + 10pp (growth repeatedly funded from debt markets — app anchor; N/A for lenders) OR payout outside (0, 100]% (hoarding at zero, or paying beyond earnings — app anchor); the doc's observed payout disciplines: 55–60% (asset-light consumer), 35–40% (ROCE 16–28% for twenty years), 20–25% (a bank), ~50% of operating cash flow (a conglomerate) [LT-41]",
      note: "The doc's rule: 'A company that funds growth from operating cash flow is superior to one that repeatedly taps debt and equity markets. A company that returns excess cash to shareholders is superior to one that hoards it and depresses ROCE.' The observed payout bands among the sustained outperformers are the doc's own numbers (55-60% / 35-40% / 20-25% / 50% of CFO + ~35% into high-return businesses) — reference bands, never a floor while compounding (which is why the app anchor only requires a payout within (0, 100]). PROXY, labelled: the debt-vs-EBITDA bar is an app anchor for 'not repeatedly tapping debt markets'; the equity-tap tell is measured at LT-32's share-CAGR leg.",
      cite: "LT-41",
    },
    {
      id: "LT-42",
      name: "Capital allocation guardrails — marginal ROC ≥ 20%, debt/equity ≤ 50%",
      pass: (() => {
        if (marginalRoc !== null && marginalRoc < 20) return false;
        if (deLeg !== null && deLeg > 0.5) return false;
        if (marginalRoc === null) return null;
        if (!f.financial && deLeg === null) return null;
        return true;
      })(),
      soft: (() => {
        const legSofts = [
          marginalRoc === null ? null : softPass(marginalRoc, 20),
          deLeg === null ? null : softPass(deLeg, 0.5, { direction: "max", ease: 0.075 }),
        ].filter((s): s is number => s !== null);
        if (legSofts.length === 0) return null;
        return Math.min(...legSofts);
      })(),
      actual: `Marginal ROC ${fmt(marginalRoc, 1, "%")} (Δearnings ÷ Δcapital employed, latest valid pair) · D/E ${f.financial ? "N/A — lender (leverage is the business model)" : fmt(f.debtToEquity, 2, "×")}`,
      threshold: "Even core projects must promise at least 20% ROCE (the best-run companies' project hurdle) AND debt/equity capped at 50% with repayment within five years (N/A for lenders); bank guardrails: mid-corporate exposure ≤ 25% of the loan book, bond portfolio duration 2–2.5 years [LT-42]",
      note: "The doc's hard guardrails: 'Invest only in projects directly related to the core business; even core projects must promise at least 20% ROCE; cap debt/equity at 50% with repayment within five years (one manufacturer held debt/equity below 1 and funded expansion with equity issues rather than debt); for banks, cap mid-corporate exposure at 25% of the loan book and keep the bond portfolio duration at 2-2.5 years versus the industry's four.' The app's measurable legs: marginalRoicPct (ΔEBIT ÷ Δcapital employed for industrials, ΔPAT ÷ Δequity for financials — the latest consecutive pair with valid legs) and D/E; the tenor (≤ 5 years) and the two bank guardrails have no stored facts — stated data gaps, never guessed. The unrelated-forays guardrail is LT-43's principle.",
      cite: "LT-42",
    },
  ];

  const measuredIds = new Set(
    checks.map((c) => c.cite).filter((x): x is string => typeof x === "string" && x.length > 0),
  );
  const principles: InvestorPrinciple[] = [
    ...MUKHERJEA_CANON.filter((p) => p.category === "LT" && !measuredIds.has(p.id)),
    ...MUKHERJEA_BOOKS_CANON,
  ];

  const applicable = checks.filter((c) => c.pass !== null).length;
  const passed = checks.filter((c) => c.pass === true).length;
  const dataGap = checks.length - applicable;

  const STRUCTURALLY_NA_FOR_LENDER = 2;
  const STRUCTURALLY_NA_FOR_INDUSTRIAL = 1;
  const structuralDenominator = f.financial
    ? checks.length - STRUCTURALLY_NA_FOR_LENDER
    : checks.length - STRUCTURALLY_NA_FOR_INDUSTRIAL;
  const score = softBandedScore(checks, { minApplicable: Math.ceil(structuralDenominator / 2) });

  const verdict =
    score === null
      ? "MUKHERJEA VERDICT: INSUFFICIENT DATA"
      : score >= 75
        ? `TEN-YEAR FILTER PORTFOLIO PASS (${score}/100)`
        : score >= 55
          ? `TEN-YEAR FILTER WATCHLIST (${score}/100)`
          : `OUTSIDE THE TEN-YEAR FILTER (${score}/100)`;
  const verdictKind: SaurabhMukherjeaResult["verdictKind"] =
    score === null ? "neutral" : score >= 75 ? "good" : score >= 55 ? "warn" : "bad";

  const why =
    score === null
      ? `Only ${applicable} of ${checks.length} Mukherjea rules measurable on ${f.yearsCount} year${f.yearsCount === 1 ? "" : "s"} of data — the verdict is withheld rather than guessed.`
      : `${passed} of ${applicable} measurable Mukherjea rules pass (${dataGap} abstain on data gaps). Twin-filter legs (LT-02/LT-03) consumed from the merged twin-filter kernel (${coffeeCan === null ? "none supplied — abstained" : coffeeCan.status}) — never recomputed. ${maxEntryPe !== null ? `Max entry P/E ≈ ${maxEntryPe.toFixed(0)}× at the doc's LT-25 anchors (exit 20×, 20 yrs, 11% market CAGR) with g = ${g !== null ? g.toFixed(1) : "—"}%/yr.` : "Entry-PE solver withheld — growth inputs unavailable [LT-25]."} ${principles.length} unmeasured canon items — the ${MUKHERJEA_CANON.length}-item Long-term slice of Saurabh Mukherjea AI_Structured.json (verbatim ids LT-01–LT-60; the 14 short-term, 16 mutual-fund and 9 swing items are not whitelisted for Mukherjea) plus the ${MUKHERJEA_BOOKS_CANON.length}-item two-book canon merge (Saurabh Mukherjea LONG TERM INVEST AI.json — Coffee Can Investing 2018 + The Unusual Billionaires 2016, crosscheck 2026-12-06) — are shown for reference; wisdom is never scored.`;

  return {
    investor: "Saurabh Mukherjea",
    score,
    verdict,
    verdictKind,
    checks,
    principles,
    applicable,
    passed,
    dataGap,
    coffeeCan,
    maxEntryPe,
    why,
  };
}
