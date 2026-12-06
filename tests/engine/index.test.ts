import { describe, expect, test } from "bun:test";
import { buildAnalytics, buildScreenerRow, applyFilters, type SectorCtx } from "../../src/lib/engine/index";
import type { ScreenerRow } from "../../src/lib/engine/types";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  lossMakerYears,
  cyclicalYears,
  cyclicalProfile,
  profile,
} from "./fixtures";

const NO_CTX = {} as SectorCtx;

describe("buildAnalytics — full payload on the compounder fixture", () => {
  const detail = buildAnalytics({ profile: compounderProfile(), financials: compounder() }, NO_CTX);

  test("every documented Part 1/2/3 block is present", () => {
    const keys = Object.keys(detail);
    for (const k of [
      "profile", "financials", "computed", "growth", "coffeeCan", "intelligentInvestor",
      "businessQuality", "redFlags", "valuation", "management", "compounder",
      "relativeValuation", "dcf", "reverseDcf", "marginOfSafety", "returnDecomposition",
      "finalReport", "ruleReport", "ranker", "valuationStage", "thesisBreakers",
      "compoundingTest", "orders", "orderBook", "growthPotential", "priceAnalysis",
      "priceScenarios", "stockCard",
    ]) {
      expect(keys).toContain(k);
    }
  });
  test("computed series aligns with the input financials", () => {
    expect(detail.computed).toHaveLength(11);
    expect(detail.computed[0].year).toBe(2015);
    expect(detail.computed[10].year).toBe(2025);
  });
  test("scores are in range and grades valid", () => {
    expect(detail.intelligentInvestor.total).toBeGreaterThanOrEqual(0);
    expect(detail.intelligentInvestor.total).toBeLessThanOrEqual(100);
    expect(detail.businessQuality.total).toBeGreaterThanOrEqual(0);
    expect(detail.businessQuality.total).toBeLessThanOrEqual(100);
    expect(["Excellent", "Good", "Average", "Weak", "Poor"]).toContain(detail.intelligentInvestor.grade);
  });
  test("coffee-can verdict matches the fixture's designed record (PASS)", () => {
    expect(detail.coffeeCan.status).toBe("SAURABH MUKHERJEA PASS");
    expect(detail.coffeeCan.yearsPassed).toBe(10);
  });
  test("valuation refuses nothing on full data (a verdict exists)", () => {
    expect(detail.valuation.verdict).not.toBe("Cannot assess");
    expect(detail.valuation.multiples.length).toBeGreaterThan(2);
  });
  test("rule report carries groups with transparent verdicts", () => {
    expect(detail.ruleReport!.groups.length).toBeGreaterThan(5);
    for (const g of detail.ruleReport!.groups) {
      expect(g.verdict.length).toBeGreaterThan(0);
    }
  });
  test("growth block reports the designed 15% CAGR", () => {
    expect(detail.growth.revenueCagr10y).toBeCloseTo(15, 0);
    expect(detail.growth.profitableYears).toBe(11);
    expect(detail.growth.totalYears).toBe(11);
  });
  test("no orders supplied ⇒ honest NO ORDER DATA, never a fabricated book", () => {
    expect(detail.orders).toHaveLength(0);
    expect(detail.orderBook!.status).toContain("NO ORDER DATA");
  });
});

describe("buildAnalytics — industry & hostile input handling", () => {
  test("bank: full payload with the lender lens", () => {
    const bank = buildAnalytics({ profile: bankProfile(), financials: bankYears() }, NO_CTX);
    expect(bank.coffeeCan.stats?.returnMetricName).toBe("ROE");
    expect(bank.coffeeCan.status).toBe("SAURABH MUKHERJEA PASS");
    expect(bank.dcf!.financial).toBe(true);
    expect(bank.dcf!.method).toContain("Residual-income");

    expect(bank.growth.latestFcf).toBeNull();
  });
  test("cyclical: normalised-earnings valuation path", () => {
    const cyc = buildAnalytics({ profile: cyclicalProfile(), financials: cyclicalYears() }, NO_CTX);
    expect(cyc.valuation.multiples[0].interpretation ?? "").toContain("NORMALISED");
  });
  test("loss-maker: refusals flow through, nothing crashes", () => {
    const loss = buildAnalytics({ profile: profile({ marketCapCr: 100, price: 10 }), financials: lossMakerYears() }, NO_CTX);
    expect(loss.coffeeCan.status).toBe("FAIL");
    expect(loss.intelligentInvestor.total).toBeLessThan(40);
  });
  test("empty financials never crash the orchestrator", () => {
    expect(() => buildAnalytics({ profile: profile(), financials: [] }, NO_CTX)).not.toThrow();
    const d = buildAnalytics({ profile: profile(), financials: [] }, NO_CTX);
    expect(d.coffeeCan.status).toBe("INSUFFICIENT DATA");
  });
  test("all-null rows never crash the orchestrator", () => {
    expect(() => buildAnalytics({ profile: profile(), financials: [{}, {}, {}, {}, {}] as never }, NO_CTX)).not.toThrow();
  });
});

describe("buildScreenerRow — compact row consistency", () => {
  const full = buildAnalytics({ profile: compounderProfile(), financials: compounder() }, NO_CTX);
  const row = buildScreenerRow({ profile: compounderProfile(), financials: compounder() }, NO_CTX);

  test("identity fields pass through", () => {
    expect(row.ticker).toBe("CMPND");
    expect(row.sector).toBe("Information Technology");
    expect(row.marketCapCr).toBe(5000);
  });
  test("row scores match the full analytics", () => {
    expect(row.iiScore).toBe(full.intelligentInvestor.total);
    expect(row.bqScore).toBe(full.businessQuality.total);
    expect(row.coffeeCan).toBe(full.coffeeCan.status);
    expect(row.coffeeCanYearsPassed).toBe(full.coffeeCan.yearsPassed);
    expect(row.coffeeCanYearsTested).toBe(full.coffeeCan.yearsTested);
    expect(row.redFlagHigh).toBe(full.redFlags.highCount);
  });
  test("latest-FY metrics match the computed series", () => {
    const last = full.computed[full.computed.length - 1];
    expect(row.roce).toBeCloseTo(last.rocePct ?? 0, 4);
    expect(row.ebitdaMargin).toBeCloseTo(last.ebitdaMarginPct ?? 0, 4);
    expect(row.debtToEquity).toBeCloseTo(last.debtToEquity ?? 0, 4);
  });
});

describe("applyFilters — pure screening", () => {
  const rows: ScreenerRow[] = [
    buildScreenerRow({ profile: compounderProfile({ id: "a", marketCapCr: 50000 }), financials: compounder() }, NO_CTX),
    buildScreenerRow({ profile: cyclicalProfile({ id: "b", marketCapCr: 2000 }), financials: cyclicalYears() }, NO_CTX),
    buildScreenerRow({ profile: profile({ id: "c", marketCapCr: 300, sector: "Healthcare" }), financials: lossMakerYears() }, NO_CTX),
  ];

  test("no filters ⇒ full universe, no applied summary", () => {
    const r = applyFilters(rows, {});
    expect(r.matched).toBe(3);
    expect(r.totalUniverse).toBe(3);
    expect(r.appliedFilterSummary).toHaveLength(0);
  });
  test("numeric min/max filters are inclusive and summarised", () => {
    const r = applyFilters(rows, { marketCapCr: { min: 2000, max: 50000 } });
    expect(r.matched).toBe(2);
    expect(r.rows.map((x) => x.id).sort()).toEqual(["a", "b"]);
    expect(r.appliedFilterSummary).toContain("marketCapCr 2000–50000");
  });
  test("null metrics never match a numeric threshold (missing data is not zero)", () => {

    const r = applyFilters(rows, { pe: { min: -1000, max: 100000 } });
    expect(r.rows.find((x) => x.id === "c")).toBeUndefined();
  });
  test("enum filters: sector and companyType", () => {
    const r = applyFilters(rows, { sectors: ["Information Technology", "Healthcare"] });
    expect(r.matched).toBe(2);
    const fin = applyFilters(rows, { companyType: "financial" });
    expect(fin.matched).toBe(0);
  });
  test("empty result is honest (matched 0, universe unchanged)", () => {
    const r = applyFilters(rows, { roce: { min: 999 } });
    expect(r.matched).toBe(0);
    expect(r.totalUniverse).toBe(3);
  });
});

describe("buildAnalytics — PART 4 factor scores & PEAD", () => {
  const detail = buildAnalytics({ profile: compounderProfile(), financials: compounder() }, NO_CTX);

  test("factorScores: the whitelisted factor engines, fixed order, shared shape", () => {
    expect(Array.isArray(detail.factorScores)).toBe(true);
    expect(detail.factorScores.map((f) => f.id)).toEqual([
      "dividend-consistency",
      "promoter-behaviour",
    ]);
    for (const f of detail.factorScores) {
      expect(typeof f.max).toBe("number");
      expect(["FULL", "PARTIAL", "INSUFFICIENT"]).toContain(f.dataAvailability);
      expect(Array.isArray(f.components)).toBe(true);
      expect(typeof f.verdict).toBe("string");
      expect(f.verdict.length).toBeGreaterThan(10);

      expect(f.label === null).toBe(f.score === null);
    }
  });

  test("pead is null when the fixture carries no FY-end marks, and the universe param is null-safe", () => {
    expect(detail.pead).toBeNull();
    const withUniverse = buildAnalytics(
      { profile: compounderProfile(), financials: compounder() },
      NO_CTX,
      { universePeDrift: 12 }
    );
    expect(withUniverse.pead).toBeNull();
  });

  test("pead computes when histPe closes exist; vsUniverse honours the passed median", () => {
    const rows = compounder().map((r, i) => ({
      ...r,
      histPe: 10 + i,
    }));
    const d = buildAnalytics({ profile: compounderProfile(), financials: rows }, NO_CTX, {
      universePeDrift: 5,
    });
    expect(d.pead).not.toBeNull();
    expect(d.pead!.windows.length).toBeGreaterThan(5);
    expect(d.pead!.universeMedianDriftPct).toBe(5);
    expect(d.pead!.windows.some((w) => w.vsUniversePct !== null)).toBe(true);
  });

  test("hostile inputs: empty financials still produce the PART 4 blocks without throwing", () => {
    const d = buildAnalytics({ profile: profile(), financials: [] }, NO_CTX);
    expect(Array.isArray(d.factorScores)).toBe(true);
    expect(d.factorScores.every((f) => f.score === null)).toBe(true);
    expect(d.pead).toBeNull();
  });
});

describe("buildAnalytics — PART 5b scoring honesty", () => {
  const detail = buildAnalytics({ profile: compounderProfile(), financials: compounder() }, NO_CTX);

  test("the honesty overlay is always attached (A1+A2+A4) and consistent with the consensus", () => {
    expect(detail.scoringHonesty).not.toBeNull();
    const h = detail.scoringHonesty!;

    if (detail.redFlags.highCount === 0) {
      expect(h.capApplied).toBe(false);
      expect(h.cappedConsensusScore).toBe(detail.investorRules.combinedScore);
    } else {
      expect(h.cappedConsensusScore).toBe(Math.min(detail.investorRules.combinedScore ?? 0, 45));
    }
    expect(["A", "B", "C"]).toContain(h.confidenceGrade);
    expect(h.confidenceReasons.length).toBe(4);
    expect(h.confidenceReasons[1]).toBe(`${detail.investorRules.investorsScored} of ${detail.investorRules.rows.length} masters scored`);
    expect(["HIGH CONVICTION", "MIXED", "HARD TO JUDGE", "UNKNOWN"]).toContain(h.disagreement.verdict);

    expect(h.disagreement.scored).toBe(detail.investorRules.investorsScored);
  });

  test("empty financials: the honesty overlay abstains honestly (no crash, grade C, UNKNOWN)", () => {
    const d = buildAnalytics({ profile: profile(), financials: [] }, NO_CTX);
    expect(d.scoringHonesty).not.toBeNull();
    expect(d.scoringHonesty!.capApplied).toBe(false);
    expect(d.scoringHonesty!.cappedConsensusScore).toBeNull();
    expect(d.scoringHonesty!.confidenceGrade).toBe("C");
    expect(d.scoringHonesty!.disagreement.verdict).toBe("UNKNOWN");
  });

  test("the screener's consensus column is the CAPPED consensus (one number everywhere)", () => {
    const row = buildScreenerRow({ profile: compounderProfile(), financials: compounder() }, NO_CTX);
    expect(row.investorConsensus).toBe(detail.scoringHonesty?.cappedConsensusScore ?? detail.investorRules.combinedScore ?? null);
  });
});

