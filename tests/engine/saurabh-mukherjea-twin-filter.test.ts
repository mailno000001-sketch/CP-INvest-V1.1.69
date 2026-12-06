import { describe, expect, test } from "bun:test";
import {
  saurabhMukherjeaTest,
  SAURABH_MUKHERJEA_GROWTH_THRESHOLD,
  SAURABH_MUKHERJEA_RETURN_THRESHOLD,
} from "../../src/lib/engine/saurabh-mukherjea";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  cyclicalYears,
  cyclicalProfile,
  lossMakerYears,
  fy,
  profile,
} from "./fixtures";

describe("saurabhMukherjeaTest — thresholds & structure", () => {
  test("exported thresholds are the documented Saurabh Mukherjea numbers", () => {
    expect(SAURABH_MUKHERJEA_GROWTH_THRESHOLD).toBe(10);
    expect(SAURABH_MUKHERJEA_RETURN_THRESHOLD).toBe(15);
  });
  test("result advertises strict year-by-year methodology", () => {
    const r = saurabhMukherjeaTest(compounderProfile(), compounder());
    expect(r.strictYearByYear).toBe(true);
    expect(r.revenueGrowthThresholdPct).toBe(10);
    expect(r.roceThresholdPct).toBe(15);
    expect(r.methodology).toContain("independently");
    expect(r.methodology).toContain("deliberately NOT used");
  });
});

describe("saurabhMukherjeaTest — the quality compounder passes", () => {
  const r = saurabhMukherjeaTest(compounderProfile(), compounder());

  test("11 rows → 10 testable YoY years, all passing → SAURABH MUKHERJEA PASS", () => {
    expect(r.years).toHaveLength(11);
    expect(r.yearsTested).toBe(10);
    expect(r.yearsPassed).toBe(10);
    expect(r.yearsFailed).toBe(0);
    expect(r.yearsMissing).toBe(1);
    expect(r.status).toBe("SAURABH MUKHERJEA PASS");
    expect(r.summary).toContain("classic Saurabh Mukherjea profile");
  });
  test("first year carries the 'no prior-year base' note and is not counted", () => {
    expect(r.years[0].note).toBe("First year of data — no prior-year base");
    expect(r.years[0].growthPass).toBeNull();
    expect(r.years[0].overallPass).toBeNull();
  });
  test("every tested year: growth ≥ 10 and ROCE ≥ 15 with both booleans set", () => {
    for (const y of r.years.slice(1)) {
      expect(y.revenueGrowthPct).not.toBeNull();
      expect(y.revenueGrowthPct).toBeGreaterThanOrEqual(10);
      expect(y.rocePct).not.toBeNull();
      expect(y.rocePct).toBeGreaterThanOrEqual(15);
      expect(y.growthPass).toBe(true);
      expect(y.rocePass).toBe(true);
      expect(y.overallPass).toBe(true);
      expect(y.capitalEmployed).not.toBeNull();
    }
  });
  test("stats: 10-yr revenue CAGR ≈ 15%, ROCE stats from the same year-by-year series", () => {
    expect(r.stats?.revenueCagr10y).toBeCloseTo(15, 0);
    expect(r.stats?.returnMetricName).toBe("ROCE");
    expect(r.stats?.averageRoce).not.toBeNull();
    expect(r.stats?.medianRoce).not.toBeNull();
    expect(r.stats?.minimumRoce).not.toBeNull();
    if (r.stats?.minimumRoce != null && r.stats?.maximumRoce != null) {
      expect(r.stats.minimumRoce).toBeLessThanOrEqual(r.stats.maximumRoce);
    }
    expect(r.stats?.minimumRevenueGrowthPct).toBeCloseTo(15, 1);
  });
});

describe("saurabhMukherjeaTest — financials: the lender variant (loan growth ≥ 15% + ROE ≥ 15%)", () => {

  test("return metric switches to ROE and the growth leg to LOAN-BOOK growth for lenders", () => {

    const r = saurabhMukherjeaTest(bankProfile(), bankYears({ roePct: 20, payoutPct: 20 }));
    expect(r.stats?.returnMetricName).toBe("ROE");
    expect(r.methodology).toContain("ROE");
    expect(r.methodology).toContain("LOAN-BOOK growth");
    expect(r.yearsTested).toBe(10);
    expect(r.status).toBe("SAURABH MUKHERJEA PASS");
    expect(r.summary).toContain("loan-book growth ≥ 15% AND ROE ≥ 15%");

    for (const y of r.years.slice(1)) {
      expect(y.revenueGrowthPct).not.toBeNull();
      expect(y.revenueGrowthPct!).toBeGreaterThan(15);
      expect(y.growthPass).toBe(true);
    }
    expect(r.stats?.minimumRevenueGrowthPct).toBeCloseTo(16, 1);
  });

  test("a lender whose loan book grows below 15%/yr FAILS the growth leg even with passing ROE", () => {

    const r = saurabhMukherjeaTest(bankProfile(), bankYears({ loanGrowthPct: 14.4 }));
    expect(r.stats?.returnMetricName).toBe("ROE");
    expect(r.yearsTested).toBe(10);
    expect(r.yearsPassed).toBe(0);
    expect(r.status).toBe("FAIL");
    expect(r.summary).toContain("15%+ loan-book growth");
    for (const y of r.years.slice(1)) {
      expect(y.revenueGrowthPct!).toBeCloseTo(14.4, 1);
      expect(y.growthPass).toBe(false);
      expect(y.rocePass).toBe(true);
      expect(y.overallPass).toBe(false);
    }
  });

  test("a lender with NO reported loan book ABSTAINS (INSUFFICIENT DATA) — never a revenue fallback", () => {

    const rows = bankYears().map((f) => ({ ...f, loanBook: null }));
    const r = saurabhMukherjeaTest(bankProfile(), rows);
    expect(r.yearsTested).toBe(0);
    expect(r.status).toBe("INSUFFICIENT DATA");
    expect(r.summary).toContain("Loan book not reported");
    expect(r.summary).toContain("never falls back to revenue growth");
    const y2020 = r.years.find((y) => y.year === 2020);
    expect(y2020?.note).toBe("Loan book not available (this year or prior year) — the lender growth leg abstains, never a revenue fallback");

    for (const y of r.years) {
      expect(y.growthPass).toBeNull();
      expect(y.revenueGrowthPct).toBeNull();
      expect(y.overallPass).toBeNull();
    }
  });
});

describe("saurabhMukherjeaTest — status ladder", () => {
  test("NEAR PASS: 7–9 of 10 testable years pass", () => {

    const fys = compounder();
    const weak = { ...fys[5], ebit: fys[5].ebit! * 0.4, ebitda: fys[5].ebitda! * 0.4 };
    const patched = fys.map((f) => (f === fys[5] ? weak : f));
    const r = saurabhMukherjeaTest(compounderProfile(), patched);
    expect(r.yearsTested).toBe(10);
    expect(r.yearsPassed).toBe(9);
    expect(r.yearsFailed).toBe(1);
    expect(r.status).toBe("NEAR PASS");
    expect(r.summary).toContain("narrowly misses");
  });
  test("FAIL: weak record passes ≤ 6 years", () => {
    const r = saurabhMukherjeaTest(cyclicalProfile(), cyclicalYears());
    expect(r.status).toBe("FAIL");
    expect(r.yearsPassed).toBeLessThanOrEqual(6);
    expect(r.summary).toContain("Passed only");
  });
  test("INSUFFICIENT DATA: fewer than 5 testable years", () => {
    const r = saurabhMukherjeaTest(compounderProfile(), compounder({ years: 3 }));
    expect(r.yearsTested).toBeLessThan(5);
    expect(r.status).toBe("INSUFFICIENT DATA");
    expect(r.summary).toContain("provisional");
  });
  test("short history with a real record is still refused the PASS label (10-of-10 required)", () => {

    const r = saurabhMukherjeaTest(compounderProfile(), compounder({ years: 5 }));
    expect(r.status).toBe("INSUFFICIENT DATA");
  });
});

describe("saurabhMukherjeaTest — missing data handling", () => {
  test("a year without revenue (this or prior) is missing, not failed", () => {
    const fys = compounder();
    const gapped = fys.map((f, i) => (i === 5 ? { ...f, revenue: null } : f));

    const r = saurabhMukherjeaTest(compounderProfile(), gapped);
    expect(r.yearsTested).toBe(8);
    expect(r.yearsMissing).toBe(3);
    const y2020 = r.years.find((y) => y.year === 2020);
    expect(y2020?.note).toBe("Revenue not available (this year or prior year)");
    expect(y2020?.growthPass).toBeNull();

    expect(r.yearsPassed).toBe(8);
    expect(r.status).toBe("NEAR PASS");
  });
  test("loss-maker fails hard with per-year evidence", () => {
    const r = saurabhMukherjeaTest(profile(), lossMakerYears());
    expect(r.yearsTested).toBe(5);
    expect(r.yearsPassed).toBe(0);
    expect(r.status).toBe("FAIL");
    for (const y of r.years.slice(1)) {
      if (y.overallPass !== null) expect(y.overallPass).toBe(false);
    }
  });
  test("empty financials → INSUFFICIENT DATA, never a crash", () => {
    const r = saurabhMukherjeaTest(profile(), []);
    expect(r.status).toBe("INSUFFICIENT DATA");
    expect(r.yearsTested).toBe(0);
  });
  test("all-null rows are missing years with notes", () => {
    const r = saurabhMukherjeaTest(profile(), [fy(), fy()]);
    expect(r.yearsTested).toBe(0);
    expect(r.yearsMissing).toBe(2);
  });
});
