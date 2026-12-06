import { describe, expect, test } from "bun:test";
import {
  saurabhMukherjeaRules,
  solveMaxEntryPe,
  identityPriceCagrPct,
  MUKHERJEA_ENTRY_PE_ANCHORS,
} from "../../src/lib/engine/saurabh-mukherjea";
import { softBandedScore } from "../../src/lib/engine/peter-lynch";
import { MUKHERJEA_CANON } from "../../src/lib/engine/masters-canon";
import { MUKHERJEA_BOOKS_CANON } from "../../src/lib/engine/lt-books-canon";
import { sustainableGrowthPct } from "../../src/lib/engine/math";
import type { RuleFacts } from "../../src/lib/engine/rules/facts";
import type { CoffeeCanResult, CoffeeCanYearResult } from "../../src/lib/engine/types";
import { makeFacts } from "./fixtures";

function ccResult(over: Partial<CoffeeCanResult> = {}): CoffeeCanResult {
  return {
    status: "SAURABH MUKHERJEA PASS",
    yearsTested: 10,
    yearsPassed: 10,
    yearsFailed: 0,
    yearsMissing: 1,
    strictYearByYear: true,
    revenueGrowthThresholdPct: 10,
    roceThresholdPct: 15,
    years: [],
    summary: "synthetic twin-filter fixture result",
    methodology: "synthetic fixture — consumed as an input by the Mukherjea engine",
    stats: {
      revenueCagr10y: 14,
      averageRoce: 18,
      medianRoce: 18,
      minimumRoce: 16,
      maximumRoce: 21,
      minimumRevenueGrowthPct: 11,
      returnMetricName: "ROCE",
    },
    ...over,
  };
}

function ccRoeYears(n: number, passAll: boolean): CoffeeCanYearResult[] {
  return Array.from({ length: n }, (_, i) => ({
    fiscalYear: `FY${2015 + i}`,
    year: 2015 + i,
    revenue: 100 + i,
    revenueGrowthPct: 12,
    rocePct: passAll ? 18 : i < n - 2 ? 18 : 12,
    capitalEmployed: 100,
    growthPass: true,
    rocePass: passAll ? true : i < n - 2 ? true : false,
    overallPass: passAll ? true : i < n - 2 ? true : false,
  }));
}

function circleFacts(over: Partial<RuleFacts> = {}): RuleFacts {
  return makeFacts({
    marketCapCr: 5000,
    roceAvg10y: 25,
    rocePct: 25,
    revenueCagr10y: 15,
    revenueCagr5y: 12,
    debtCagr5y: 5,
    ebitdaCagr5yForDebtCheck: 12,
    debtToEquity: 0.3,
    impliedGrowthPct: 24.5,
    pe: 50,
    fcfPatAvg5y: 0.9,
    fcfMarginPct: 18,
    capexDepAvg3yRatio: 0.8,
    promoterPledgeLatest: 0,
    relatedPartySharePct: 2,
    sharesCagr10y: 1,
    moatScore: 8,
    roceYearsAbovePct: 100,
    cfoEbitdaCum5y: 0.8,
    marginalRoicPct: 30,
    dividendPayoutLatestPct: 40,
    ...over,
  });
}

const check = (r: ReturnType<typeof saurabhMukherjeaRules>, id: string) => r.checks.find((c) => c.id === id)!;

describe("saurabhMukherjeaRules — structure", () => {
  test("15 checks in doc order + 69 principles (46 legacy + 23 two-book merge), ids unique, fields populated", () => {
    const r = saurabhMukherjeaRules(circleFacts(), ccResult());
    expect(r.checks.length).toBe(15);
    expect(r.checks.map((c) => c.id)).toEqual([
      "LT-01", "LT-02", "LT-03", "LT-04", "LT-05",
      "LT-23", "LT-25", "LT-29", "LT-30",
      "LT-32", "LT-33", "LT-34a", "LT-34b",
      "LT-41", "LT-42",
    ]);
    const canonLtIds = MUKHERJEA_CANON.filter((p) => p.category === "LT").map((p) => p.id);
    expect(canonLtIds.length).toBe(60);
    const booksLtIds = MUKHERJEA_BOOKS_CANON.map((p) => p.id);
    expect(booksLtIds.length).toBe(23);
    const measuredCites = new Set(
      r.checks.map((c) => c.cite).filter((x): x is string => typeof x === "string" && x.length > 0),
    );
    expect(measuredCites.size).toBe(14);
    const expectedPrincipleIds = [...canonLtIds.filter((id) => !measuredCites.has(id)), ...booksLtIds];
    expect(r.principles.length).toBe(69);
    expect(r.principles.map((p) => p.id)).toEqual(expectedPrincipleIds);
    const ids = new Set([...r.checks.map((c) => c.id), ...r.principles.map((p) => p.id)]);
    expect(ids.size).toBe(61 + 23);
    for (const pr of r.principles) {
      expect(pr.text.length).toBeGreaterThan(15);
      expect(pr.source.length).toBeGreaterThan(5);
      if (pr.id.startsWith("SMB-")) {
        expect(pr.source).toContain("Saurabh Mukherjea LONG TERM INVEST AI.json");
        expect(pr.source).toContain("crosscheck 2026-12-06: added-new");
      } else {
        expect(pr.source).toContain("Saurabh Mukherjea AI_Structured.json");
        expect(pr.source).toContain("Long-term investing");
      }
    }
    for (const c of r.checks) {
      expect(c.name.length).toBeGreaterThan(10);
      expect(c.actual.length).toBeGreaterThan(3);
      expect(c.threshold.length).toBeGreaterThan(10);
      expect(c.note.length).toBeGreaterThan(10);
      expect(c.cite).toBeTruthy();
    }
  });

  test("empty facts + no twin filter → every rule abstains, score withheld (honest)", () => {
    const r = saurabhMukherjeaRules(makeFacts({ yearsCount: 0, marketCapCr: null }), null);
    for (const c of r.checks) expect(c.pass === null || c.id === "LT-34b").toBe(true);
    expect(r.score).toBeNull();
    expect(r.verdict).toBe("MUKHERJEA VERDICT: INSUFFICIENT DATA");
    expect(r.verdictKind).toBe("neutral");
    expect(r.why).toContain("withheld rather than guessed");
  });

  test("the 83 canon LT items (60 legacy + 23 books) are covered exactly once across checks' cites + principles (cites ⊆ legacy ids, no orphans, no duplicates)", () => {
    const r = saurabhMukherjeaRules(circleFacts(), ccResult());
    const canonLtIds = new Set(MUKHERJEA_CANON.filter((p) => p.category === "LT").map((p) => p.id));
    const booksLtIds = new Set(MUKHERJEA_BOOKS_CANON.map((p) => p.id));
    const cites = r.checks
      .map((c) => c.cite)
      .filter((x): x is string => typeof x === "string" && x.length > 0);
    for (const cite of cites) expect(canonLtIds.has(cite)).toBe(true);
    const covered = new Set<string>(cites);
    for (const p of r.principles) {
      expect(canonLtIds.has(p.id) || booksLtIds.has(p.id)).toBe(true);
      expect(covered.has(p.id)).toBe(false);
      covered.add(p.id);
    }
    expect(covered.size).toBe(60 + 23);
    expect(r.principles.length).toBe(60 + 23 - new Set(cites).size);
    expect(canonLtIds.has("LT-57")).toBe(true);
    expect(canonLtIds.has("LT-60")).toBe(true);
    for (const banned of ["ST-14", "MF-16", "SW-09", "CCI-001", "CCI-002", "UB-005", "UB-007", "UB-008", "SMP-1"]) {
      expect(r.principles.some((p) => p.id === banned)).toBe(false);
    }
  });
});

describe("saurabhMukherjeaRules — the docx screens", () => {
  test("LT-02 consumes the passed-in result: a SAURABH MUKHERJEA PASS passes even when the fact base contradicts it", () => {
    const r = saurabhMukherjeaRules(circleFacts({ revenueCagr10y: 3, roceAvg10y: 9 }), ccResult());
    expect(check(r, "LT-02").pass).toBe(true);
    expect(check(r, "LT-02").actual).toContain("SAURABH MUKHERJEA PASS");
  });

  test("LT-02 verdict mapping: FAIL fails, NEAR PASS abstains with the warn note, INSUFFICIENT DATA abstains, no result abstains; lenders are N/A", () => {
    const fail = saurabhMukherjeaRules(circleFacts(), ccResult({ status: "FAIL", yearsPassed: 4, yearsFailed: 6 }));
    expect(check(fail, "LT-02").pass).toBe(false);
    const near = saurabhMukherjeaRules(circleFacts(), ccResult({ status: "NEAR PASS", yearsPassed: 8, yearsFailed: 2 }));
    expect(check(near, "LT-02").pass).toBeNull();
    expect(check(near, "LT-02").actual).toContain("near-pass stays informational");
    const insufficient = saurabhMukherjeaRules(circleFacts(), ccResult({ status: "INSUFFICIENT DATA", yearsPassed: 0, yearsFailed: 0, yearsTested: 3 }));
    expect(check(insufficient, "LT-02").pass).toBeNull();
    const none = saurabhMukherjeaRules(circleFacts(), null);
    expect(check(none, "LT-02").pass).toBeNull();
    expect(check(none, "LT-02").actual).toContain("never recomputed here");
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, roeAvg10y: 20 }), ccResult());
    expect(check(lender, "LT-02").pass).toBeNull();
    expect(check(lender, "LT-02").actual).toContain("N/A — lender");
  });

  test("LT-01 the ₹100 crore universe floor: strictly ABOVE ₹100 Cr passes (the doc's own side of the boundary), exactly ₹100 Cr fails, abstains without market cap; applies to lenders too", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: 100.1 }), ccResult()), "LT-01").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: 100 }), ccResult()), "LT-01").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: 100 }), ccResult()), "LT-01").actual).toContain("AT or BELOW");
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: 99.9 }), ccResult()), "LT-01").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: null }), ccResult()), "LT-01").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ marketCapCr: 99 }), ccResult()), "LT-01").actual).toContain("BELOW");
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, marketCapCr: 99, roeAvg10y: 20 }), ccResult());
    expect(check(lender, "LT-01").pass).toBe(false);
  });

  test("LT-03 lender twin filter: both legs must pass — ROE from the coffee-can years, loan growth from the facts", () => {
    const pass = saurabhMukherjeaRules(
      circleFacts({ financial: true, roeAvg10y: 20, loanGrowthYearsTested: 10, loanGrowthYearsPassed: 10 }),
      ccResult({ stats: { revenueCagr10y: 14, averageRoce: 18, medianRoce: 18, minimumRoce: 16, maximumRoce: 21, minimumRevenueGrowthPct: 11, returnMetricName: "ROE" }, years: ccRoeYears(10, true) }),
    );
    expect(check(pass, "LT-03").pass).toBe(true);
    const loanFail = saurabhMukherjeaRules(
      circleFacts({ financial: true, roeAvg10y: 20, loanGrowthYearsTested: 10, loanGrowthYearsPassed: 7 }),
      ccResult({ years: ccRoeYears(10, true) }),
    );
    expect(check(loanFail, "LT-03").pass).toBe(false);
    const roeFail = saurabhMukherjeaRules(
      circleFacts({ financial: true, roeAvg10y: 20, loanGrowthYearsTested: 10, loanGrowthYearsPassed: 10 }),
      ccResult({ years: ccRoeYears(10, false) }),
    );
    expect(check(roeFail, "LT-03").pass).toBe(false);
    const industrial = saurabhMukherjeaRules(circleFacts(), ccResult());
    expect(check(industrial, "LT-03").pass).toBeNull();
    expect(check(industrial, "LT-03").actual).toContain("N/A — non-financial");
  });

  test("LT-03 abstains below the 10-testable-year bar on either leg and without a coffee-can result", () => {
    const short = saurabhMukherjeaRules(
      circleFacts({ financial: true, roeAvg10y: 20, loanGrowthYearsTested: 9, loanGrowthYearsPassed: 9 }),
      ccResult({ years: ccRoeYears(9, true) }),
    );
    expect(check(short, "LT-03").pass).toBeNull();
    expect(check(short, "LT-03").actual).toContain("below the 10-testable-year bar");
    const none = saurabhMukherjeaRules(circleFacts({ financial: true, roeAvg10y: 20, loanGrowthYearsTested: 10, loanGrowthYearsPassed: 10 }), null);
    expect(check(none, "LT-03").pass).toBeNull();
  });

  test("LT-34b the CWIP WATCH: pass is structurally null and the four documented renderings fire on their triggers", () => {
    const watch = saurabhMukherjeaRules(circleFacts({ cwipShareLatest: 0.5, cwipShareHighStreakYears: 3, cwipShareTestedYears: 5 }), ccResult());
    expect(check(watch, "LT-34b").pass).toBeNull();
    expect(check(watch, "LT-34b").actual).toContain("WATCH —");
    expect(check(watch, "LT-34b").actual).toContain("3 consecutive years");
    const clean = saurabhMukherjeaRules(circleFacts({ cwipShareLatest: 0.1, cwipShareHighStreakYears: 0, cwipShareTestedYears: 5 }), ccResult());
    expect(check(clean, "LT-34b").actual).toContain("below the 40% watch bar");
    const one = saurabhMukherjeaRules(circleFacts({ cwipShareLatest: 0.6, cwipShareHighStreakYears: 1, cwipShareTestedYears: 1 }), ccResult());
    expect(check(one, "LT-34b").actual).toContain("only one testable year");
    const gap = saurabhMukherjeaRules(circleFacts(), ccResult());
    expect(check(gap, "LT-34b").actual).toContain("DATA GAP");
  });

  test("LT-04 cost-of-capital floor: 10-yr avg ≥ 15% passes at exactly 15, fails at 14.9, abstains without the metric; lenders read ROE", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ roceAvg10y: 15 }), ccResult()), "LT-04").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ roceAvg10y: 14.9 }), ccResult()), "LT-04").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ roceAvg10y: null }), ccResult()), "LT-04").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ roceAvg10y: 18 }), ccResult()), "LT-04").actual).toContain("ROCE 10-yr avg");
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, roeAvg10y: 16, roceAvg10y: 3 }), ccResult());
    expect(check(lender, "LT-04").pass).toBe(true);
    expect(check(lender, "LT-04").actual).toContain("ROE 10-yr avg");
  });

  test("LT-05 revenue-growth filter: 10-yr CAGR ≥ 10% passes at exactly 10, fails at 9.9, abstains without it; lenders are N/A", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ revenueCagr10y: 10 }), ccResult()), "LT-05").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ revenueCagr10y: 9.9 }), ccResult()), "LT-05").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ revenueCagr10y: null }), ccResult()), "LT-05").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ revenueCagr10y: 12 }), ccResult()), "LT-05").actual).toContain("13.8");
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, revenueCagr10y: 12, roeAvg10y: 20 }), ccResult());
    expect(check(lender, "LT-05").pass).toBeNull();
    expect(check(lender, "LT-05").actual).toContain("N/A — lender");
  });

  test("LT-23 FCF value basis: FCF/PAT ≥ 0.5 passes at exactly 0.5, fails at 0.49, abstains without history", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ fcfPatAvg5y: 0.5 }), ccResult()), "LT-23").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ fcfPatAvg5y: 0.49 }), ccResult()), "LT-23").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ fcfPatAvg5y: null }), ccResult()), "LT-23").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts(), ccResult()), "LT-23").actual).toContain("FCF/PAT");
  });

  test("LT-25 entry-P/E capacity: passes at the solver's capacity, fails a hair above, abstains without P/E or growth", () => {
    const r = saurabhMukherjeaRules(circleFacts({ pe: 50, impliedGrowthPct: 24.5 }), ccResult());
    expect(check(r, "LT-25").pass).toBe(true);
    expect(check(r, "LT-25").actual).toContain("199");
    expect(check(r, "LT-25").actual).toContain("210");
    const over = saurabhMukherjeaRules(circleFacts({ pe: 400, impliedGrowthPct: 24.5 }), ccResult());
    expect(check(over, "LT-25").pass).toBe(false);
    expect(check(over, "LT-25").actual).toContain("ABOVE");
    expect(check(saurabhMukherjeaRules(circleFacts({ pe: null }), ccResult()), "LT-25").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ pe: 50, impliedGrowthPct: null, roceAvg10y: null }), ccResult()), "LT-25").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ pe: 50, impliedGrowthPct: null, roceAvg10y: null }), ccResult()), "LT-25").actual).toContain("DATA GAP");
  });

  test("LT-29 the three return-on-capital categories: ≥ 15 passes (with the category label), < 15 fails as category 3, abstains without the metric", () => {
    const cashMachine = saurabhMukherjeaRules(circleFacts({ rocePct: 25, capexDepAvg3yRatio: 0.6, fcfMarginPct: 20 }), ccResult());
    expect(check(cashMachine, "LT-29").pass).toBe(true);
    expect(check(cashMachine, "LT-29").actual).toContain("(1) high earnings with low capital needs");
    const capitalConsumer = saurabhMukherjeaRules(circleFacts({ rocePct: 22, capexDepAvg3yRatio: 2.5, fcfMarginPct: 4 }), ccResult());
    expect(check(capitalConsumer, "LT-29").pass).toBe(true);
    expect(check(capitalConsumer, "LT-29").actual).toContain("(2) capital-consuming but high-ROCE");
    const destroyer = saurabhMukherjeaRules(circleFacts({ rocePct: 9 }), ccResult());
    expect(check(destroyer, "LT-29").pass).toBe(false);
    expect(check(destroyer, "LT-29").actual).toContain("(3) capital-hungry with low returns");
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: null }), ccResult()), "LT-29").pass).toBeNull();
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, roePct: 22, rocePct: null }), ccResult());
    expect(check(lender, "LT-29").pass).toBe(true);
    expect(check(lender, "LT-29").actual).toContain("ROE");
  });

  test("LT-30 the value-creation spread: strictly positive above 15, fails at exactly 15 (no economic profit at the line), abstains without the metric", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: 15.1 }), ccResult()), "LT-30").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: 15 }), ccResult()), "LT-30").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: 14.9 }), ccResult()), "LT-30").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: null }), ccResult()), "LT-30").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ rocePct: 25 }), ccResult()), "LT-30").actual).toContain("10.0 pp");
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, roePct: 20, rocePct: null }), ccResult());
    expect(check(lender, "LT-30").pass).toBe(true);
    expect(check(lender, "LT-30").actual).toContain("ROE");
  });

  test("LT-32 management quality: passes at the exact anchor bars, hard-fails on pledge > 20% or related-party > 15%, middle zones abstain", () => {
    const pass = saurabhMukherjeaRules(circleFacts({ promoterPledgeLatest: 5, relatedPartySharePct: 5, sharesCagr10y: 2, moatScore: 6 }), ccResult());
    expect(check(pass, "LT-32").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ promoterPledgeLatest: 21 }), ccResult()), "LT-32").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ relatedPartySharePct: 16 }), ccResult()), "LT-32").pass).toBe(false);
    const middle = saurabhMukherjeaRules(circleFacts({ promoterPledgeLatest: 10, relatedPartySharePct: 5, sharesCagr10y: 1, moatScore: 8 }), ccResult());
    expect(check(middle, "LT-32").pass).toBeNull();
    expect(check(middle, "LT-32").note).toContain("political connections");
    expect(check(pass, "LT-32").note).toContain("stated data gap");
  });

  test("LT-33 competitive advantage: passes at the moat + sustained-ROCE bars, each leg alone fails, partial data abstains", () => {
    const pass = saurabhMukherjeaRules(circleFacts({ moatScore: 6, roceYearsAbovePct: 80 }), ccResult());
    expect(check(pass, "LT-33").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ moatScore: 5, roceYearsAbovePct: 80 }), ccResult()), "LT-33").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ moatScore: 8, roceYearsAbovePct: 79 }), ccResult()), "LT-33").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ moatScore: null, roceYearsAbovePct: 80 }), ccResult()), "LT-33").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ moatScore: 8, roceYearsAbovePct: null }), ccResult()), "LT-33").pass).toBeNull();
    expect(check(pass, "LT-33").note).toContain("ultimate quantitative proof");
    expect(check(pass, "LT-33").note).toContain("stated data gap");
  });

  test("LT-34a forensic CFO/EBITDA: passes at exactly 0.5, fails at 0.49 and through the 0.3–0.5 grey zone, red-flags below 0.3, abstains without the window", () => {
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.5 }), ccResult()), "LT-34a").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.49 }), ccResult()), "LT-34a").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.35 }), ccResult()), "LT-34a").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.35 }), ccResult()), "LT-34a").soft).not.toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.25 }), ccResult()), "LT-34a").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: 0.25 }), ccResult()), "LT-34a").soft).toBe(0);
    expect(check(saurabhMukherjeaRules(circleFacts({ cfoEbitdaCum5y: null }), ccResult()), "LT-34a").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts(), ccResult()), "LT-34a").note).toContain("channel stuffing");
    expect(check(saurabhMukherjeaRules(circleFacts(), ccResult()), "LT-34a").note).toContain("39%");
  });

  test("LT-41 internal cash vs external finance: debt-led growth fails, zero/beyond-earnings payout fails, both good passes; the lender debt leg is N/A", () => {
    const pass = saurabhMukherjeaRules(circleFacts({ debtCagr5y: 5, ebitdaCagr5yForDebtCheck: 12, dividendPayoutLatestPct: 40 }), ccResult());
    expect(check(pass, "LT-41").pass).toBe(true);
    const debtLed = saurabhMukherjeaRules(circleFacts({ debtCagr5y: 40, ebitdaCagr5yForDebtCheck: 12 }), ccResult());
    expect(check(debtLed, "LT-41").pass).toBe(false);
    expect(check(debtLed, "LT-41").actual).toContain("debt-led growth");
    const boundary = saurabhMukherjeaRules(circleFacts({ debtCagr5y: 22.1, ebitdaCagr5yForDebtCheck: 12 }), ccResult());
    expect(check(boundary, "LT-41").pass).toBe(false);
    const justInside = saurabhMukherjeaRules(circleFacts({ debtCagr5y: 22, ebitdaCagr5yForDebtCheck: 12 }), ccResult());
    expect(check(justInside, "LT-41").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ dividendPayoutLatestPct: 0 }), ccResult()), "LT-41").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ dividendPayoutLatestPct: 150 }), ccResult()), "LT-41").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ dividendPayoutLatestPct: null, dividendPayoutAvgPct: 40, debtCagr5y: null }), ccResult()), "LT-41").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ dividendPayoutLatestPct: null, dividendPayoutAvgPct: 40, debtCagr5y: 5, ebitdaCagr5yForDebtCheck: 12 }), ccResult()), "LT-41").pass).toBe(true);
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, debtCagr5y: 60, ebitdaCagr5yForDebtCheck: 5, roeAvg10y: 20, dividendPayoutLatestPct: 30 }), ccResult());
    expect(check(lender, "LT-41").pass).toBe(true);
    expect(check(lender, "LT-41").actual).toContain("N/A — lender");
    expect(check(saurabhMukherjeaRules(circleFacts({ dividendPayoutLatestPct: null, dividendPayoutAvgPct: null, debtCagr5y: null }), ccResult()), "LT-41").pass).toBeNull();
  });

  test("LT-42 hard guardrails: passes at the doc's hurdles (marginal ROC ≥ 20%, D/E ≤ 0.5), each leg alone fails, partial abstains; the lender D/E leg is structurally N/A", () => {
    const pass = saurabhMukherjeaRules(circleFacts({ marginalRoicPct: 20, debtToEquity: 0.5 }), ccResult());
    expect(check(pass, "LT-42").pass).toBe(true);
    expect(check(saurabhMukherjeaRules(circleFacts({ marginalRoicPct: 19.9 }), ccResult()), "LT-42").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ debtToEquity: 0.51 }), ccResult()), "LT-42").pass).toBe(false);
    expect(check(saurabhMukherjeaRules(circleFacts({ marginalRoicPct: null, debtToEquity: 0.3 }), ccResult()), "LT-42").pass).toBeNull();
    expect(check(saurabhMukherjeaRules(circleFacts({ marginalRoicPct: 30, debtToEquity: null }), ccResult()), "LT-42").pass).toBeNull();
    const lender = saurabhMukherjeaRules(circleFacts({ financial: true, roeAvg10y: 20, marginalRoicPct: 30, debtToEquity: 9 }), ccResult());
    expect(check(lender, "LT-42").pass).toBe(true);
    expect(check(lender, "LT-42").actual).toContain("N/A — lender");
    expect(check(pass, "LT-42").threshold).toContain("20% ROCE");
    expect(check(pass, "LT-42").threshold).toContain("mid-corporate");
    expect(check(pass, "LT-42").note).toContain("stated data gaps");
  });
});

describe("saurabhMukherjeaRules — the solver and doc formulas", () => {
  test("solveMaxEntryPe reproduces the doc's LT-25 worked example (g 24.5% → max entry P/E ≈ 198.59×) and guards its inputs", () => {
    expect(MUKHERJEA_ENTRY_PE_ANCHORS.exitPe).toBe(20);
    expect(MUKHERJEA_ENTRY_PE_ANCHORS.years).toBe(20);
    expect(MUKHERJEA_ENTRY_PE_ANCHORS.targetMarketCagrPct).toBe(11);
    expect(MUKHERJEA_ENTRY_PE_ANCHORS.exampleRocePct).toBe(35);
    expect(MUKHERJEA_ENTRY_PE_ANCHORS.examplePayoutPct).toBe(30);
    expect(solveMaxEntryPe(24.5, 20, 11, 20)).toBeCloseTo(198.59, 2);
    expect(solveMaxEntryPe(null, 20, 11, 20)).toBeNull();
    expect(solveMaxEntryPe(10, 20, 11, 0)).toBeNull();
    expect(solveMaxEntryPe(10, 20, 11, -5)).toBeNull();
    expect(solveMaxEntryPe(10, 0, 11, 20)).toBeNull();
    expect(solveMaxEntryPe(-100, 20, 11, 20)).toBeNull();
  });

  test("identityPriceCagrPct reproduces the doc's de-rating figures: ≈18.92%/yr at a 50× entry and ≈10.69% (the doc's 'about 11%') at the doc's own 210×", () => {
    expect(identityPriceCagrPct(24.5, 50, 20, 20)).toBeCloseTo(18.92, 2);
    expect(identityPriceCagrPct(24.5, 210, 20, 20)).toBeCloseTo(10.69, 2);
    expect(identityPriceCagrPct(24.5, 210, 20, 0)).toBeNull();
  });

  test("the engine's g falls back to sustainableGrowthPct(ROCE, 100 − payout) with the doc's 30% payout default", () => {
    const noImplied = saurabhMukherjeaRules(circleFacts({ impliedGrowthPct: null, roceAvg10y: 25, dividendPayoutLatestPct: 30 }), ccResult());
    expect(noImplied.maxEntryPe).toBeCloseTo(solveMaxEntryPe(17.5, 20, 11, 20)!, 6);
    const noPayout = saurabhMukherjeaRules(circleFacts({ impliedGrowthPct: null, roceAvg10y: 25, dividendPayoutLatestPct: null }), ccResult());
    expect(noPayout.maxEntryPe).toBeCloseTo(solveMaxEntryPe(sustainableGrowthPct(25, 70)!, 20, 11, 20)!, 6);
  });

  test("the doc's own formula anchors hold: ST-13 (26% → 10×/100×/1,000×), LT-44 break-even ladder, LT-16 two-stock 17.6%, MF-02 expense gaps", () => {
    expect(Math.pow(1.26, 10)).toBeCloseTo(10, 0);
    expect(Math.pow(1.26, 20)).toBeCloseTo(100, -1);
    expect(Math.pow(1.26, 30)).toBeGreaterThan(1000);
    expect((1 / (1 - 0.25) - 1) * 100).toBeCloseTo(33.33, 2);
    expect((1 / (1 - 0.5) - 1) * 100).toBe(100);
    expect((1 / (1 - 0.75) - 1) * 100).toBe(300);
    const twoStock = Math.pow(0.5 * Math.pow(1.26, 10) + 0.5 * Math.pow(0.74, 10), 0.1) - 1;
    expect(twoStock * 100).toBeCloseTo(17.6, 1);
    expect((Math.pow(1.149 / 1.125, 10) - 1) * 100).toBeCloseTo(24, -1);
    expect((Math.pow(1.149 / 1.125, 20) - 1) * 100).toBeCloseTo(53, -1);
    expect((Math.pow(1.149 / 1.125, 30) - 1) * 100).toBeCloseTo(89, -1);
    expect((Math.pow(1.149 / 1.125, 40) - 1) * 100).toBeCloseTo(133, -1);
    expect(50000 / (0.15 - 0.05)).toBeCloseTo(500000, 6);
    expect(75000 / (0.15 - 0.05)).toBeCloseTo(750000, 6);
  });
});

describe("saurabhMukherjeaRules — scoring, verdict bands and narrative", () => {
  test("rich case: 13 of 15 rules measurable, all pass → score 100 = softBandedScore(checks, { minApplicable: 7 })", () => {
    const r = saurabhMukherjeaRules(circleFacts(), ccResult());
    expect(r.applicable).toBe(13);
    expect(r.passed).toBe(13);
    expect(r.dataGap).toBe(2);
    expect(check(r, "LT-34b").pass).toBeNull();
    expect(check(r, "LT-03").pass).toBeNull();
    expect(r.score).toBe(100);
    expect(r.score).toBe(softBandedScore(r.checks, { minApplicable: 7 }));
    expect(r.maxEntryPe).toBeCloseTo(198.59, 2);
  });

  test("the lender denominator: 13 potential rows (LT-02 and LT-05 structurally N/A), minimum ⌈13/2⌉ = 7 measurable", () => {
    const lenderFacts = circleFacts({
      financial: true,
      roeAvg10y: 20,
      roePct: 22,
      revenueCagr10y: 12,
      loanGrowthYearsTested: 10,
      loanGrowthYearsPassed: 10,
    });
    const r = saurabhMukherjeaRules(
      lenderFacts,
      ccResult({ years: ccRoeYears(10, true) }),
    );
    expect(check(r, "LT-02").pass).toBeNull();
    expect(check(r, "LT-05").pass).toBeNull();
    expect(r.applicable).toBeGreaterThanOrEqual(7);
    expect(softBandedScore(r.checks, { minApplicable: 7 })).toBe(r.score);
  });

  test("the min-applicable floor: 7 measurable rules still score, 6 withholds the verdict", () => {
    const sevenFacts = {
      marketCapCr: 5000, roceAvg10y: 25, rocePct: 25, revenueCagr10y: 15,
      impliedGrowthPct: 24.5, pe: 50,
    };
    const seven = saurabhMukherjeaRules(makeFacts(sevenFacts), ccResult());
    expect(seven.applicable).toBe(7);
    expect(seven.score).toBe(100);
    expect(seven.verdict).toBe("TEN-YEAR FILTER PORTFOLIO PASS (100/100)");
    const six = saurabhMukherjeaRules(makeFacts({ ...sevenFacts, revenueCagr10y: null }), ccResult());
    expect(six.applicable).toBe(6);
    expect(six.score).toBeNull();
    expect(six.verdict).toBe("MUKHERJEA VERDICT: INSUFFICIENT DATA");
    expect(six.verdictKind).toBe("neutral");
  });

  test("verdict bands: WATCHLIST at 69/100, OUTSIDE at 0/100, and exactly 75 flips to PORTFOLIO PASS", () => {
    const mid = saurabhMukherjeaRules(circleFacts({ rocePct: 10, fcfPatAvg5y: 0.2, cfoEbitdaCum5y: 0.2 }), ccResult());
    expect(mid.applicable).toBe(13);
    expect(mid.score).toBe(69);
    expect(mid.verdict).toBe("TEN-YEAR FILTER WATCHLIST (69/100)");
    expect(mid.verdictKind).toBe("warn");
    const at75 = saurabhMukherjeaRules(circleFacts({ fcfPatAvg5y: null, rocePct: 10, cfoEbitdaCum5y: 0.2 }), ccResult());
    expect(at75.score).toBe(75);
    expect(at75.verdict).toBe("TEN-YEAR FILTER PORTFOLIO PASS (75/100)");
    expect(at75.verdictKind).toBe("good");
    const weak = saurabhMukherjeaRules(
      makeFacts({
        marketCapCr: 50, roceAvg10y: 10, rocePct: 10, revenueCagr10y: 5, revenueCagr5y: 5,
        debtCagr5y: 40, ebitdaCagr5yForDebtCheck: 5, debtToEquity: 1.5,
        impliedGrowthPct: 24.5, pe: 500, fcfPatAvg5y: 0.2,
        promoterPledgeLatest: 30, relatedPartySharePct: 20, sharesCagr10y: 6, moatScore: 3, roceYearsAbovePct: 40,
        cfoEbitdaCum5y: 0.2, marginalRoicPct: 5, dividendPayoutLatestPct: 150,
      }),
      ccResult({ status: "FAIL", yearsPassed: 4, yearsFailed: 6 }),
    );
    expect(weak.applicable).toBe(13);
    expect(weak.score).toBe(0);
    expect(weak.verdict).toBe("OUTSIDE THE TEN-YEAR FILTER (0/100)");
    expect(weak.verdictKind).toBe("bad");
  });

  test("the why narrative: twin-filter consumption, the solver anchors and the principles count", () => {
    const r = saurabhMukherjeaRules(circleFacts(), ccResult());
    expect(r.why).toContain("13 of 13 measurable Mukherjea rules pass (2 abstain on data gaps)");
    expect(r.why).toContain("Twin-filter legs (LT-02/LT-03) consumed from the merged twin-filter kernel (SAURABH MUKHERJEA PASS) — never recomputed");
    expect(r.why).toContain("Max entry P/E ≈ 199× at the doc's LT-25 anchors (exit 20×, 20 yrs, 11% market CAGR) with g = 24.5%/yr");
    expect(r.why).toContain("69 unmeasured canon items");
    expect(r.why).toContain("60-item Long-term slice of Saurabh Mukherjea AI_Structured.json");
    const noGrowth = saurabhMukherjeaRules(circleFacts({ impliedGrowthPct: null, roceAvg10y: null, pe: null }), ccResult());
    expect(noGrowth.maxEntryPe).toBeNull();
    expect(noGrowth.score).toBe(100);
    expect(noGrowth.applicable).toBe(11);
    expect(noGrowth.why).toContain("Entry-PE solver withheld — growth inputs unavailable [LT-25]");
    const noneSupplied = saurabhMukherjeaRules(circleFacts(), null);
    expect(noneSupplied.why).toContain("Twin-filter legs (LT-02/LT-03) consumed from the merged twin-filter kernel (none supplied — abstained) — never recomputed");
  });

  test("the investor label is Saurabh Mukherjea and the coffee-can result rides along untouched", () => {
    const cc = ccResult();
    const r = saurabhMukherjeaRules(circleFacts(), cc);
    expect(r.investor).toBe("Saurabh Mukherjea");
    expect(r.coffeeCan).toBe(cc);
  });
});
