import { describe, expect, test } from "bun:test";
import {
  projectFundLongHorizon,
  type FundLongProjectionInput,
  buildBenchmarkSection,
  conditionOnStartingValuation,
  valuationRegime,
  pePercentileRank,
  concentrationBandWidening,
  copulaConcentrationWidening,
  fundVolatilityBandMultiplier,
  CONCENTRATION_WIDENING_CAP_PP,
  COPULA_BAND_DEFAULT_AVG_CORR,
  COPULA_BAND_REFERENCE_HOLDINGS,
  FUND_VOLATILITY_MULTIPLIER_CAP,
  FUND_VOLATILITY_REFERENCE_PCT,
  PROJECTION_HORIZON_YEARS,
  FUND_PROJECTION_DISCLAIMER,
  type HoldingProjectionInput,
  type FundLongProjection,
} from "../../src/lib/engine/fund-projection";

function holding(over: Partial<HoldingProjectionInput> = {}): HoldingProjectionInput {
  return {
    name: "Holding",
    ticker: "TICKER",
    weightPct: 10,
    hasDeepResearch: true,
    hasPrediction: true,
    expectedReturnPct: 15,
    dataYears: 10,
    flagReason: null,
    ...over,
  };
}

describe("horizon ladder", () => {
  test("exactly the owner's 5→50 year steps", () => {
    expect([...PROJECTION_HORIZON_YEARS]).toEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
  });
});

describe("all-holdings policy — nothing skipped, everything flagged", () => {
  const proj = projectFundLongHorizon({
    fundName: "Test Flexi Cap Fund",
    category: "Flexi Cap",
    expenseRatioPct: 0.6,
    fundRealizedCagrPct: 16,
    holdings: [
      holding({ name: "Ready One", ticker: "AAA", weightPct: 30, expectedReturnPct: 20 }),
      holding({ name: "Ready Two", ticker: "BBB", weightPct: 20, expectedReturnPct: 10 }),
      holding({ name: "Thin data", ticker: "CCC", weightPct: 10, hasPrediction: false, expectedReturnPct: null, dataYears: 2, flagReason: "2 year(s) of statements stored" }),
      { name: "Foreign Co", ticker: null, weightPct: 5, hasDeepResearch: false, hasPrediction: false, expectedReturnPct: null, dataYears: null },
    ],
  });

  test("every holding appears in the output with a status", () => {
    expect(proj.holdings.length).toBe(4);
    expect(proj.coverage.totalHoldings).toBe(4);
    const statuses = proj.holdings.map((h) => h.status);
    expect(statuses.filter((s) => s === "READY").length).toBe(2);
    expect(statuses.filter((s) => s === "FLAGGED_INCOMPLETE").length).toBe(1);
    expect(statuses.filter((s) => s === "UNRESOLVED").length).toBe(1);
  });

  test("coverage weights count ALL weights, ready share out of total", () => {

    expect(proj.coverage.readyWeightPct).toBeCloseTo(76.92, 1);
    expect(proj.coverage.flaggedCount).toBe(1);
    expect(proj.coverage.unresolvedCount).toBe(1);
  });

  test("blend: ready holdings by weight, rest anchored on the realized CAGR, minus expense", () => {

    expect(proj.basePct).toBeCloseTo(15.4, 6);
    expect(proj.bearPct).toBeCloseTo(11.4, 6);
    expect(proj.bullPct).toBeCloseTo(19.4, 6);
  });

  test("notes mention the flagged + unresolved holdings honestly", () => {
    const joined = proj.notes.join(" ");
    expect(joined).toContain("Thin data");
    expect(joined).toContain("Foreign Co");
    expect(joined).toContain("none skipped");
  });

  test("usable with ten horizons and a disclaimer", () => {
    expect(proj.usable).toBe(true);
    expect(proj.horizons.length).toBe(10);
    expect(proj.disclaimer).toBe(FUND_PROJECTION_DISCLAIMER);
    expect(proj.disclaimer.toLowerCase()).toContain("not a guarantee");
  });
});

describe("lumpsum + SIP math (independently recomputed)", () => {
  const proj = projectFundLongHorizon({
    fundName: "Math Fund",
    category: "Equity",
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  });

  test("lumpsum ₹1,00,000 compounds at the base rate", () => {
    const h5 = proj.horizons.find((h) => h.years === 5);
    expect(h5?.lumpsum1L.base).toBe(Math.round(100_000 * Math.pow(1.12, 5)));
    const h50 = proj.horizons.find((h) => h.years === 50);
    expect(h50?.lumpsum1L.base).toBe(Math.round(100_000 * Math.pow(1.12, 50)));
    expect(h5?.multipleBase).toBeCloseTo(Math.pow(1.12, 5), 2);
  });

  test("bear/bull = base ∓ 4pp", () => {
    const h10 = proj.horizons.find((h) => h.years === 10);
    expect(h10?.lumpsum1L.bear).toBe(Math.round(100_000 * Math.pow(1.08, 10)));
    expect(h10?.lumpsum1L.bull).toBe(Math.round(100_000 * Math.pow(1.16, 10)));
  });

  test("SIP ₹10,000/month annuity-due at the monthly-equivalent rate", () => {
    const h5 = proj.horizons.find((h) => h.years === 5);
    const r = Math.pow(1.12, 1 / 12) - 1;
    const months = 60;
    const expected = Math.round(10_000 * ((Math.pow(1 + r, months) - 1) / r) * (1 + r));
    expect(h5?.sip10kMonthly.base).toBe(expected);
  });

  test("zero base rate → SIP = principal only (no division hazards)", () => {
    const p0 = projectFundLongHorizon({
      fundName: "Zero Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: 0,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 0 })],
    });

    expect(p0.basePct).toBe(0);
    const h5 = p0.horizons.find((h) => h.years === 5);
    expect(h5?.sip10kMonthly.base).toBe(10_000 * 60);
    expect(h5?.lumpsum1L.base).toBe(100_000);
  });
});

describe("null-honesty — unusable verdicts", () => {
  test("no ready holdings and no realized CAGR → unusable with a reason", () => {
    const p = projectFundLongHorizon({
      fundName: "Empty Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [holding({ ticker: null, hasPrediction: false, expectedReturnPct: null })],
    });
    expect(p.usable).toBe(false);
    expect(p.insufficientReason).toContain("insufficient");
    expect(p.horizons.length).toBe(0);
    expect(p.basePct).toBeNull();

    expect(p.holdings.length).toBe(1);
  });

  test("thin coverage without a CAGR anchor → unusable", () => {
    const p = projectFundLongHorizon({
      fundName: "Thin Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [
        holding({ ticker: "AAA", weightPct: 10, expectedReturnPct: 15 }),
        { name: "Rest", ticker: null, weightPct: 90, hasDeepResearch: false, hasPrediction: false, expectedReturnPct: null, dataYears: null },
      ],
    });
    expect(p.usable).toBe(false);
    expect(p.insufficientReason).toContain("coverage");
  });

  test("realized CAGR alone is enough when no holding is predictable", () => {
    const p = projectFundLongHorizon({
      fundName: "CAGR-only Fund",
      category: "Equity",
      expenseRatioPct: 1,
      fundRealizedCagrPct: 14,
      holdings: [holding({ ticker: "AAA", weightPct: 100, hasPrediction: false, expectedReturnPct: null })],
    });
    expect(p.usable).toBe(true);
    expect(p.basePct).toBeCloseTo(13, 6);
    expect(p.assumptions.some((a) => a.includes("realized NAV CAGR"))).toBe(true);
  });

  test("full ready coverage uses holdings only (no CAGR blend)", () => {
    const p = projectFundLongHorizon({
      fundName: "Full Fund",
      category: null,
      expenseRatioPct: 0,
      fundRealizedCagrPct: 30,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
    });

    expect(p.basePct).toBeCloseTo(12, 6);
  });
});

describe("expense drag", () => {
  test("subtracted once per year from the blended gross return", () => {
    const p = projectFundLongHorizon({
      fundName: "Expense Fund",
      category: null,
      expenseRatioPct: 2,
      fundRealizedCagrPct: null,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 15 })],
    });
    expect(p.basePct).toBeCloseTo(13, 6);
    expect(p.assumptions.some((a) => a.includes("2.00%"))).toBe(true);
  });
});

describe("benchmark comparison section (B3-d) — the honest observed line", () => {
  const benchInput = { name: "NIFTY 50", cagrPct: 12.8, overlapYears: 4.9, fundCagrPct: 14.2 };

  test("numbers present → the comparison note with the window, both rates and the price-index caveat", () => {
    const p = projectFundLongHorizon({
      fundName: "Bench Fund",
      category: "Equity",
      expenseRatioPct: 0.5,
      fundRealizedCagrPct: 14,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 15 })],
      benchmark: benchInput,
    });
    expect(p.benchmark).not.toBeNull();
    expect(p.benchmark!.name).toBe("NIFTY 50");
    expect(p.benchmark!.cagrPct).toBe(12.8);
    expect(p.benchmark!.overlapYears).toBeCloseTo(4.9, 9);
    expect(p.benchmark!.fundCagrPct).toBeCloseTo(14.2, 9);
    expect(p.benchmark!.note).toContain("4.9-year stored NAV window");
    expect(p.benchmark!.note).toContain("14.2%/yr vs NIFTY 50 12.8%/yr");
    expect(p.benchmark!.note).toContain("PRICE index");
    expect(p.benchmark!.note).toContain("total-return TRI");
    expect(p.benchmark!.note).toContain("past performance does not predict future returns");
  });

  test("the benchmark NEVER changes the projection math — identical rates/horizons with and without it", () => {
    const base = { fundName: "Bench Fund", category: "Equity", expenseRatioPct: 0.5, fundRealizedCagrPct: 14, holdings: [holding({ weightPct: 100, expectedReturnPct: 15 })] };
    const without = projectFundLongHorizon(base);
    const withBench = projectFundLongHorizon({ ...base, benchmark: benchInput });
    expect(withBench.basePct).toBe(without.basePct);
    expect(withBench.bearPct).toBe(without.bearPct);
    expect(withBench.bullPct).toBe(without.bullPct);
    expect(withBench.horizons).toEqual(without.horizons);
    expect(withBench.coverage).toEqual(without.coverage);
    expect(withBench.assumptions).toEqual(without.assumptions);
  });

  test("fund CAGR null → the benchmark-only variant note (no guessed fund rate)", () => {
    const p = projectFundLongHorizon({
      fundName: "Bench Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: 10,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
      benchmark: { name: "NIFTY 50", cagrPct: 12.8, overlapYears: 4.9, fundCagrPct: null },
    });
    expect(p.benchmark!.fundCagrPct).toBeNull();
    expect(p.benchmark!.note).toContain("NIFTY 50 returned 12.8%/yr");
    expect(p.benchmark!.note).toContain("could not be computed");
    expect(p.benchmark!.note).not.toContain("vs NIFTY");
  });

  test("no benchmark data (nulls) → the actionable not-fetched note, never a guessed number", () => {
    const p = projectFundLongHorizon({
      fundName: "Bench Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: 10,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
      benchmark: { name: "NIFTY 50", cagrPct: null, overlapYears: null, fundCagrPct: null },
    });
    expect(p.benchmark!.cagrPct).toBeNull();
    expect(p.benchmark!.note).toContain("not fetched yet");
    expect(p.benchmark!.note).toContain("FETCH ALL DATA");
    expect(p.benchmark!.note).toContain("1 year of common history");
  });

  test("series exists but the overlap is under a year → the honest too-short line (nothing annualized)", () => {
    const p = projectFundLongHorizon({
      fundName: "Bench Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: 10,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
      benchmark: { name: "NIFTY 50", cagrPct: null, overlapYears: 0.3, fundCagrPct: null },
    });
    expect(p.benchmark!.note).toContain("only 0.3 year(s) of common days");
    expect(p.benchmark!.note).toContain("at least 1 full year");
  });

  test("zero overlap (series exists, no common window) → overlapYears 0, the too-short line", () => {
    const p = buildBenchmarkSection({ name: "NIFTY 50", cagrPct: null, overlapYears: 0, fundCagrPct: null });
    expect(p.overlapYears).toBe(0);
    expect(p.note).toContain("only 0.0 year(s) of common days");
  });

  test("unusable projection still carries the benchmark section (an observed fact needs no projection)", () => {
    const p = projectFundLongHorizon({
      fundName: "Empty Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [holding({ ticker: null, hasPrediction: false, expectedReturnPct: null })],
      benchmark: benchInput,
    });
    expect(p.usable).toBe(false);
    expect(p.benchmark).not.toBeNull();
    expect(p.benchmark!.note).toContain("14.2%/yr vs NIFTY 50 12.8%/yr");
  });

  test("NO benchmark input → output benchmark null (old callers unchanged)", () => {
    const p = projectFundLongHorizon({
      fundName: "Old Shape Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: 12,
      holdings: [holding({ weightPct: 100, hasPrediction: false, expectedReturnPct: null })],
    });
    expect(p.benchmark).toBeNull();
  });

  test("OLD persisted projection JSON (no benchmark field) keeps type-checking and reads as absent", () => {

    const oldJson = JSON.parse(JSON.stringify({
      usable: true,
      insufficientReason: null,
      basePct: 12,
      bearPct: 8,
      bullPct: 16,
      horizons: [],
      holdings: [],
      coverage: { totalHoldings: 0, readyCount: 0, flaggedCount: 0, unresolvedCount: 0, readyWeightPct: 0, estimatedWeightPct: 100 },
      assumptions: [],
      notes: [],
      disclaimer: FUND_PROJECTION_DISCLAIMER,
    })) as FundLongProjection;
    expect(oldJson.benchmark).toBeUndefined();
  });
});

describe("buildBenchmarkSection — the Wave 4.3 extended shapes (mapped series caveat · total-return basis · named stand-in)", () => {
  test("the caller's own caveat REPLACES the legacy NIFTY-50-price line (a TRI-proxy series names its own honesty)", () => {
    const p = buildBenchmarkSection({
      name: "NIFTY Midcap 150 TRI (MID150BEES adj-close proxy — the fund's own stated benchmark)",
      cagrPct: 14.1,
      overlapYears: 3.2,
      fundCagrPct: 16.4,
      caveat: "TRI = the stored MID150BEES dividend-adjusted closes; the ETF's ~0.1–0.2%/yr cost drag understates the true TRI. Past performance does not predict future returns.",
    });
    expect(p.caveat).toContain("MID150BEES dividend-adjusted closes");
    expect(p.note).toContain("16.4%/yr vs NIFTY Midcap 150 TRI (MID150BEES adj-close proxy");
    expect(p.note).toContain("MID150BEES dividend-adjusted closes");

    expect(p.note).not.toContain("the PRICE index (not the total-return TRI");

    expect(p.caveat).toBe("TRI = the stored MID150BEES dividend-adjusted closes; the ETF's ~0.1–0.2%/yr cost drag understates the true TRI. Past performance does not predict future returns.");
  });

  test("returnBasis = total-return → the IDCW reinvestment is NAMED beside the fund rate", () => {
    const p = buildBenchmarkSection({
      name: "NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI)",
      cagrPct: 11.2,
      overlapYears: 2.0,
      fundCagrPct: 13.7,
      returnBasis: "total-return",
      reinvestedPayouts: 4,
    });
    expect(p.returnBasis).toBe("total-return");
    expect(p.reinvestedPayouts).toBe(4);
    expect(p.note).toContain("IDCW TOTAL-RETURN basis — 4 stored payout(s) reinvested at the ex-date NAV");
    expect(p.note).toContain("raw NAV understates itself");
  });

  test("a named stand-in (fallbackNote) leads the note — the market yardstick's substitution is never silent", () => {
    const p = buildBenchmarkSection({
      name: "NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI)",
      cagrPct: 11.2,
      overlapYears: 2.0,
      fundCagrPct: 13.7,
      fallbackNote:
        "The fund's own mapped benchmark (NIFTY Midcap 150 TRI) shares only 180 common day(s) with this fund's stored NAV — the NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI) stands in for this read (named, never silent).",
    });
    expect(p.note.startsWith("The fund's own mapped benchmark")).toBe(true);
    expect(p.note).toContain("stands in for this read (named, never silent)");
    expect(p.note).toContain("13.7%/yr vs NIFTY 50 TRI");
  });

  test("the not-fetched shape also leads with the stand-in explanation when one was supplied", () => {
    const p = buildBenchmarkSection({
      name: "NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI)",
      cagrPct: null,
      overlapYears: null,
      fundCagrPct: null,
      fallbackNote:
        "The fund's own mapped benchmark (NIFTY Midcap 150 TRI) has no stored rows yet — the NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI) stands in for this read (named, never silent).",
    });
    expect(p.note).toContain("has no stored rows yet");
    expect(p.note).toContain("not fetched yet");
    expect(p.note).toContain("FETCH ALL DATA");
  });

  test("LEGACY input (no new fields) → byte-identical legacy note (the old persisted rows render unchanged)", () => {
    const legacy = buildBenchmarkSection({ name: "NIFTY 50", cagrPct: 12.8, overlapYears: 4.9, fundCagrPct: 14.2 });
    expect(legacy.note).toBe(
      "Over the fund's 4.9-year stored NAV window the fund returned 14.2%/yr vs NIFTY 50 12.8%/yr. This benchmark is the PRICE index (not the total-return TRI your fund's benchmark label may cite) and past performance does not predict future returns.",
    );
    expect(legacy.caveat).toBe(
      "This benchmark is the PRICE index (not the total-return TRI your fund's benchmark label may cite) and past performance does not predict future returns.",
    );
    expect(legacy.returnBasis).toBeUndefined();
    expect(legacy.reinvestedPayouts).toBeUndefined();
  });
});

describe("style watch (C1) — optional band widening, both edges", () => {
  const base = {
    fundName: "Watched Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  };

  test("MANAGER UNPROVEN +3pp ⇒ bear = base − 7 AND bull = base + 7 (both edges)", () => {
    const w = projectFundLongHorizon({
      ...base,
      styleWatch: { status: "MANAGER UNPROVEN", bandWideningPp: 3, reason: "manager unproven (changed 2026-03-01)" },
    });
    expect(w.basePct).toBeCloseTo(12, 9);
    expect(w.bearPct).toBeCloseTo(5, 9);
    expect(w.bullPct).toBeCloseTo(19, 9);
  });

  test("DRIFTING +2pp ⇒ 6/18; STABLE +0 ⇒ the legacy 8/16; widening 0 keeps the old math byte-identical", () => {
    const drifting = projectFundLongHorizon({ ...base, styleWatch: { status: "DRIFTING", bandWideningPp: 2, reason: "style drifting" } });
    expect(drifting.bearPct).toBeCloseTo(6, 9);
    expect(drifting.bullPct).toBeCloseTo(18, 9);
    const stable = projectFundLongHorizon({ ...base, styleWatch: { status: "STABLE", bandWideningPp: 0 } });
    const noWatch = projectFundLongHorizon(base);
    expect(stable.bearPct).toBe(noWatch.bearPct);
    expect(stable.bullPct).toBe(noWatch.bullPct);
    expect(stable.horizons).toEqual(noWatch.horizons);
  });

  test("the no-input identity: without styleWatch the output is the OLD shape (styleWatch null, identical everything)", () => {
    const withNullWatch = projectFundLongHorizon({ ...base, styleWatch: null });
    const plain = projectFundLongHorizon(base);
    expect(plain.styleWatch).toBeNull();
    expect(withNullWatch.styleWatch).toBeNull();
    expect(withNullWatch.horizons).toEqual(plain.horizons);
    expect(withNullWatch.assumptions).toEqual(plain.assumptions);
    expect(withNullWatch.notes).toEqual(plain.notes);
  });

  test("the output carries the pass-through summary + the plain-English note", () => {
    const w = projectFundLongHorizon({
      ...base,
      styleWatch: {
        status: "MANAGER UNPROVEN",
        bandWideningPp: 3,
        reason: "manager unproven (changed 2026-03-01)",
        managerTenureDays: 224,
        managerSinceKey: "2026-03-01",
        notesCount: 4,
      },
    });
    expect(w.styleWatch).toEqual({
      status: "MANAGER UNPROVEN",
      bandWideningPp: 3,
      managerTenureDays: 224,
      managerSinceKey: "2026-03-01",
      notesCount: 4,
    });
    expect(w.notes.some((n) => n.includes("Bands widened +3pp: manager unproven (changed 2026-03-01)"))).toBe(true);
    expect(w.assumptions.some((a) => a.includes("style-risk widening"))).toBe(true);
  });

  test("the bear floor still holds with widening (base −99 → bear −99.9, never below −100)", () => {
    const w = projectFundLongHorizon({
      ...base,
      fundRealizedCagrPct: -99,
      holdings: [holding({ weightPct: 100, hasPrediction: false, expectedReturnPct: null })],
      styleWatch: { status: "MANAGER UNPROVEN", bandWideningPp: 3 },
    });
    expect(w.basePct).toBeCloseTo(-99, 9);
    expect(w.bearPct).toBe(-99.9);
    expect(w.bullPct).toBeCloseTo(-92, 9);
  });

  test("an unusable projection still carries the watch summary (an observed fact needs no rates)", () => {
    const w = projectFundLongHorizon({
      fundName: "Empty Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [holding({ ticker: null, hasPrediction: false, expectedReturnPct: null })],
      styleWatch: { status: "DRIFTING", bandWideningPp: 2, reason: "style drifting" },
    });
    expect(w.usable).toBe(false);
    expect(w.styleWatch?.status).toBe("DRIFTING");
    expect(w.startingValuation).toBeNull();
  });
});

describe("concentration (item 24) — the widening table thresholds (hand-derived)", () => {
  test("top-5: ≥ 45 → +5 · ≥ 35 → +3 · below 35 → 0 · null → 0", () => {
    expect(concentrationBandWidening({ top5WeightPct: 47, topSectorWeightPct: null })).toEqual({ top5Pp: 5, sectorPp: 0, rawPp: 5, totalPp: 5 });
    expect(concentrationBandWidening({ top5WeightPct: 45, topSectorWeightPct: null })).toEqual({ top5Pp: 5, sectorPp: 0, rawPp: 5, totalPp: 5 });
    expect(concentrationBandWidening({ top5WeightPct: 44.9, topSectorWeightPct: null })).toEqual({ top5Pp: 3, sectorPp: 0, rawPp: 3, totalPp: 3 });
    expect(concentrationBandWidening({ top5WeightPct: 36, topSectorWeightPct: null })).toEqual({ top5Pp: 3, sectorPp: 0, rawPp: 3, totalPp: 3 });
    expect(concentrationBandWidening({ top5WeightPct: 35, topSectorWeightPct: null })).toEqual({ top5Pp: 3, sectorPp: 0, rawPp: 3, totalPp: 3 });
    expect(concentrationBandWidening({ top5WeightPct: 34.9, topSectorWeightPct: null })).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: null })).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
    expect(concentrationBandWidening(null)).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
    expect(concentrationBandWidening(undefined)).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
  });

  test("sector: ≥ 40 → +4 · ≥ 30 → +2 · below 30 → 0 · null → 0", () => {
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 42 })).toEqual({ top5Pp: 0, sectorPp: 4, rawPp: 4, totalPp: 4 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 40 })).toEqual({ top5Pp: 0, sectorPp: 4, rawPp: 4, totalPp: 4 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 39.9 })).toEqual({ top5Pp: 0, sectorPp: 2, rawPp: 2, totalPp: 2 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 31 })).toEqual({ top5Pp: 0, sectorPp: 2, rawPp: 2, totalPp: 2 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 30 })).toEqual({ top5Pp: 0, sectorPp: 2, rawPp: 2, totalPp: 2 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: 29.9 })).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
    expect(concentrationBandWidening({ top5WeightPct: null, topSectorWeightPct: null })).toEqual({ top5Pp: 0, sectorPp: 0, rawPp: 0, totalPp: 0 });
  });

  test("the +8pp sanity cap: the maximal raw 5 + 4 = 9 caps at 8; 5 + 2 and 3 + 4 stay under it", () => {
    expect(concentrationBandWidening({ top5WeightPct: 50, topSectorWeightPct: 45 })).toEqual({ top5Pp: 5, sectorPp: 4, rawPp: 9, totalPp: 8 });
    expect(concentrationBandWidening({ top5WeightPct: 45, topSectorWeightPct: 30 })).toEqual({ top5Pp: 5, sectorPp: 2, rawPp: 7, totalPp: 7 });
    expect(concentrationBandWidening({ top5WeightPct: 36, topSectorWeightPct: 40 })).toEqual({ top5Pp: 3, sectorPp: 4, rawPp: 7, totalPp: 7 });
    expect(CONCENTRATION_WIDENING_CAP_PP).toBe(8);
  });
});

describe("concentration (item 24) — the projection wiring (optional input identity)", () => {
  const base = {
    fundName: "Concentrated Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  };

  test("top-5 36% ⇒ +3pp: bear = base − 7 AND bull = base + 7 (both edges, base NEVER moves)", () => {
    const w = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 36, topSectorWeightPct: null } });
    expect(w.basePct).toBeCloseTo(12, 9);
    expect(w.bearPct).toBeCloseTo(5, 9);
    expect(w.bullPct).toBeCloseTo(19, 9);
  });

  test("top-5 45% (boundary) ⇒ +5pp → 3/21; top-5 34.9% ⇒ the legacy 8/16", () => {
    const at45 = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 45, topSectorWeightPct: null } });
    expect(at45.bearPct).toBeCloseTo(3, 9);
    expect(at45.bullPct).toBeCloseTo(21, 9);
    const below = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 34.9, topSectorWeightPct: null } });
    expect(below.bearPct).toBeCloseTo(8, 9);
    expect(below.bullPct).toBeCloseTo(16, 9);
  });

  test("sector 35% ⇒ +2pp → 6/18; sector 40% (boundary) ⇒ +4pp → 4/20", () => {
    const at35 = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: null, topSectorWeightPct: 35, topSectorName: "Financials" } });
    expect(at35.bearPct).toBeCloseTo(6, 9);
    expect(at35.bullPct).toBeCloseTo(18, 9);
    const at40 = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: null, topSectorWeightPct: 40, topSectorName: "Financials" } });
    expect(at40.bearPct).toBeCloseTo(4, 9);
    expect(at40.bullPct).toBeCloseTo(20, 9);
  });

  test("top-5 47% + sector 42% ⇒ the raw 9pp caps at 8 ⇒ 0/24; the assumption names the cap", () => {
    const w = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 47, topSectorWeightPct: 42, topSectorName: "Financials" } });
    expect(w.bearPct).toBeCloseTo(0, 9);
    expect(w.bullPct).toBeCloseTo(24, 9);
    expect(w.assumptions.some((a) => a.includes("the raw 9pp is capped at +8pp"))).toBe(true);
  });

  test("the null-honest identity: absent / null block / all-null fields / sub-threshold values → BYTE-IDENTICAL output", () => {
    const plain = projectFundLongHorizon(base);
    const withNull = projectFundLongHorizon({ ...base, concentration: null });
    const withNullFields = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: null, topSectorWeightPct: null } });
    const subThreshold = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 20, topSectorWeightPct: 10, topSectorName: "IT" } });
    for (const other of [withNull, withNullFields, subThreshold]) {
      expect(other.basePct).toBe(plain.basePct);
      expect(other.bearPct).toBe(plain.bearPct);
      expect(other.bullPct).toBe(plain.bullPct);
      expect(other.horizons).toEqual(plain.horizons);
      expect(other.assumptions).toEqual(plain.assumptions);
      expect(other.notes).toEqual(plain.notes);
    }
  });

  test("the plain-English notes: the top-5 line and the sector line (each names its own widening)", () => {
    const w = projectFundLongHorizon({
      ...base,
      concentration: { top5WeightPct: 47, topSectorWeightPct: 42, topSectorName: "Financials" },
    });
    expect(w.notes.some((n) => n === "Top-5 holdings are 47% of the portfolio — concentration risk widens both band edges +5pp; a concentrated fund is not a diversified-fund band.")).toBe(true);
    expect(w.notes.some((n) => n === "Financials is 42% of the portfolio — sector concentration widens both band edges +4pp; a 40%-in-one-sector fund is not a 10%-band fund.")).toBe(true);

    expect(w.assumptions.some((a) => a.includes("8 concentration widening: top-5 holdings 47%, Financials 42%"))).toBe(true);

    const frac = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 44.6, topSectorWeightPct: null } });
    expect(frac.notes.some((n) => n.includes("Top-5 holdings are 44.6%"))).toBe(true);
  });

  test("stacks with the style watch: +3 style + +5 concentration ⇒ base ∓ 12", () => {
    const w = projectFundLongHorizon({
      ...base,
      styleWatch: { status: "MANAGER UNPROVEN", bandWideningPp: 3, reason: "manager unproven (changed 2026-03-01)" },
      concentration: { top5WeightPct: 50, topSectorWeightPct: null },
    });
    expect(w.basePct).toBeCloseTo(12, 9);
    expect(w.bearPct).toBeCloseTo(0, 9);
    expect(w.bullPct).toBeCloseTo(24, 9);
    expect(w.assumptions.some((a) => a.includes("3 style-risk widening") && a.includes("5 concentration widening"))).toBe(true);
  });

  test("the bear floor still holds with concentration widening (base −99 → bear −99.9, bull −90)", () => {
    const w = projectFundLongHorizon({
      ...base,
      fundRealizedCagrPct: -99,
      holdings: [holding({ weightPct: 100, hasPrediction: false, expectedReturnPct: null })],
      concentration: { top5WeightPct: 100, topSectorWeightPct: null },
    });
    expect(w.basePct).toBeCloseTo(-99, 9);
    expect(w.bearPct).toBe(-99.9);
    expect(w.bullPct).toBeCloseTo(-90, 9);
  });

  test("an unusable projection ignores the concentration block (no rates → no bands to widen)", () => {
    const w = projectFundLongHorizon({
      fundName: "Empty Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [holding({ ticker: null, hasPrediction: false, expectedReturnPct: null })],
      concentration: { top5WeightPct: 100, topSectorWeightPct: 50, topSectorName: "Banks" },
    });
    expect(w.usable).toBe(false);
    expect(w.basePct).toBeNull();
    expect(w.startingValuation).toBeNull();
  });
});

describe("copula concentration (math-plan item 24) — the mathematical form (hand-derived)", () => {
  test("two holdings 50/50 at 20%/yr vol, measured ρ̄ 0.30 → the bear-stressed DR ladder", () => {
    const r = copulaConcentrationWidening({
      assets: [
        { weightPct: 50, volPct: 20 },
        { weightPct: 50, volPct: 20 },
      ],
      avgCorrelation: 0.3,
    });
    expect(r).not.toBeNull();

    const fundDr = 20 / Math.sqrt(290);

    const refDr = 20 / Math.sqrt((400 / 30) * 0.55 + 0.45 * 400);
    const penalty = (refDr - fundDr) / (refDr - 1);
    expect(r!.fundDr).toBeCloseTo(fundDr, 9);
    expect(r!.referenceDr).toBeCloseTo(refDr, 9);
    expect(r!.penaltyFraction).toBeCloseTo(penalty, 9);
    expect(r!.totalPp).toBeCloseTo(CONCENTRATION_WIDENING_CAP_PP * penalty, 9);
    expect(r!.stressedAvgCorr).toBeCloseTo(0.45, 9);
    expect(r!.usedDefaultCorr).toBe(false);
    expect(r!.assetsUsed).toBe(2);
    expect(r!.method).toBe("copula-dr");
  });

  test("90/10 concentration at the same vols/correlation → a bigger deficit (the weight skew is priced)", () => {
    const r = copulaConcentrationWidening({
      assets: [
        { weightPct: 90, volPct: 20 },
        { weightPct: 10, volPct: 20 },
      ],
      avgCorrelation: 0.3,
    });
    expect(r).not.toBeNull();

    const fundDr = 20 / Math.sqrt(360.4);
    const refDr = 20 / Math.sqrt((400 / 30) * 0.55 + 0.45 * 400);
    const penalty = (refDr - fundDr) / (refDr - 1);
    expect(r!.fundDr).toBeCloseTo(fundDr, 9);
    expect(r!.penaltyFraction).toBeCloseTo(penalty, 9);
    expect(r!.totalPp).toBeCloseTo(8 * penalty, 9);

    const even = copulaConcentrationWidening({ assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: 0.3 });
    expect(r!.penaltyFraction).toBeGreaterThan(even!.penaltyFraction);
  });

  test("a fully diversified fund (30 equal holdings) → penalty 0, widening 0 — the reference is the fund itself", () => {
    const r = copulaConcentrationWidening({
      assets: Array.from({ length: COPULA_BAND_REFERENCE_HOLDINGS }, () => ({ weightPct: 100 / 30, volPct: 25 })),
      avgCorrelation: 0.3,
    });
    expect(r).not.toBeNull();
    expect(r!.fundDr).toBeCloseTo(r!.referenceDr, 9);
    expect(r!.penaltyFraction).toBeCloseTo(0, 9);
    expect(r!.totalPp).toBeCloseTo(0, 9);
  });

  test("null / unmeasurable correlation → the documented 0.30 default, flagged", () => {
    const withDefault = copulaConcentrationWidening({ assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: null });
    const measured = copulaConcentrationWidening({ assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: COPULA_BAND_DEFAULT_AVG_CORR });
    expect(withDefault).not.toBeNull();
    expect(withDefault!.usedDefaultCorr).toBe(true);
    expect(withDefault!.fundDr).toBeCloseTo(measured!.fundDr, 9);
    expect(withDefault!.totalPp).toBeCloseTo(measured!.totalPp, 9);
  });

  test("the correlation rail: measured values clamp into [0, 0.95] BEFORE the +0.15 stress (cap 0.95)", () => {

    const neg = copulaConcentrationWidening({ assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: -0.4 });
    expect(neg!.stressedAvgCorr).toBeCloseTo(0.15, 9);

    const hot = copulaConcentrationWidening({ assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: 0.99 });
    expect(hot!.stressedAvgCorr).toBeCloseTo(0.95, 9);

    expect(neg!.penaltyFraction).toBeGreaterThan(hot!.penaltyFraction);
  });

  test("guards: absent input / < 2 co-finite assets / zero-or-junk rows dropped → null (the legacy table stands)", () => {
    expect(copulaConcentrationWidening(null)).toBeNull();
    expect(copulaConcentrationWidening(undefined)).toBeNull();
    expect(copulaConcentrationWidening({ assets: [], avgCorrelation: 0.3 })).toBeNull();
    expect(copulaConcentrationWidening({ assets: [{ weightPct: 100, volPct: 20 }], avgCorrelation: 0.3 })).toBeNull();

    expect(
      copulaConcentrationWidening({
        assets: [
          { weightPct: 100, volPct: 20 },
          { weightPct: 0, volPct: 20 },
          { weightPct: 50, volPct: 0 },
          { weightPct: 50, volPct: Number.NaN },
          { weightPct: 50, volPct: -5 },
        ],
        avgCorrelation: 0.3,
      }),
    ).toBeNull();
  });
});

describe("copula concentration (math-plan item 24) — the projection wiring (replaces, never stacks)", () => {
  const base = {
    fundName: "Copula Band Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  };
  const twoByTwo = { assets: [{ weightPct: 50, volPct: 20 }, { weightPct: 50, volPct: 20 }], avgCorrelation: 0.3 };

  const expectedPp = 8 * ((20 / Math.sqrt((400 / 30) * 0.55 + 0.45 * 400) - 20 / Math.sqrt(290)) / (20 / Math.sqrt((400 / 30) * 0.55 + 0.45 * 400) - 1));

  test("present → REPLACES the flat table: the 50/50 fixture widens by its measured deficit, not the top-5 100% +5pp", () => {

    const w = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 100, topSectorWeightPct: null }, copulaBand: twoByTwo });
    expect(w.basePct).toBeCloseTo(12, 9);
    expect(w.bearPct).toBeCloseTo(12 - (4 + expectedPp), 9);
    expect(w.bullPct).toBeCloseTo(12 + 4 + expectedPp, 9);

    expect(w.assumptions.some((a) => a.includes("diversification ratio") && a.includes("replaces the top-5/sector table"))).toBe(true);
    expect(w.notes.some((n) => n.includes("Concentration is measured, not guessed") && n.includes("diversification ratio is"))).toBe(true);

    expect(w.notes.some((n) => n.includes("Top-5 holdings are"))).toBe(false);
  });

  test("absent → BYTE-IDENTICAL legacy output (the identity, full-shape)", () => {
    const plain = projectFundLongHorizon(base);
    const nullBand = projectFundLongHorizon({ ...base, copulaBand: null });
    expect(nullBand.basePct).toBe(plain.basePct);
    expect(nullBand.bearPct).toBe(plain.bearPct);
    expect(nullBand.bullPct).toBe(plain.bullPct);
    expect(nullBand.horizons).toEqual(plain.horizons);
    expect(nullBand.assumptions).toEqual(plain.assumptions);
    expect(nullBand.notes).toEqual(plain.notes);
  });

  test("present but below the guards (1 asset) → the legacy table stands (fallback, byte-identical)", () => {
    const legacy = projectFundLongHorizon({ ...base, concentration: { top5WeightPct: 36, topSectorWeightPct: null } });
    const fallen = projectFundLongHorizon({
      ...base,
      concentration: { top5WeightPct: 36, topSectorWeightPct: null },
      copulaBand: { assets: [{ weightPct: 100, volPct: 20 }], avgCorrelation: 0.3 },
    });
    expect(fallen.bearPct).toBe(legacy.bearPct);
    expect(fallen.bullPct).toBe(legacy.bullPct);
    expect(fallen.notes.some((n) => n.includes("Top-5 holdings are 36%"))).toBe(true);
  });

  test("a genuinely diversified fund (penalty 0) → no widening + the informational note", () => {
    const w = projectFundLongHorizon({
      ...base,
      copulaBand: { assets: Array.from({ length: 30 }, () => ({ weightPct: 100 / 30, volPct: 20 })), avgCorrelation: 0.3 },
    });
    expect(w.bearPct).toBeCloseTo(8, 9);
    expect(w.bullPct).toBeCloseTo(16, 9);
    expect(w.notes.some((n) => n.includes("genuinely diversified, no widening needed"))).toBe(true);
  });

  test("stacks with the style watch the SAME way (style pp + the measured concentration pp)", () => {
    const w = projectFundLongHorizon({
      ...base,
      styleWatch: { status: "MANAGER UNPROVEN", bandWideningPp: 3, reason: "manager unproven" },
      copulaBand: twoByTwo,
    });
    expect(w.bearPct).toBeCloseTo(12 - (4 + 3 + expectedPp), 9);
    expect(w.bullPct).toBeCloseTo(12 + 4 + 3 + expectedPp, 9);
    expect(w.assumptions.some((a) => a.includes("3 style-risk widening"))).toBe(true);
  });

  test("the default-correlation note names the fallback honestly", () => {
    const w = projectFundLongHorizon({ ...base, copulaBand: { assets: twoByTwo.assets, avgCorrelation: null } });
    expect(w.notes.some((n) => n.includes("documented 0.30 default"))).toBe(true);
  });
});

describe("copula concentration — Wave K4: the measured crash-tail bear stress", () => {
  const assets = [
    { weightPct: 50, volPct: 20 },
    { weightPct: 50, volPct: 20 },
  ];

  const drFrom = (sigmaP2: number): number => 20 / Math.sqrt(sigmaP2);

  const expectedWideningPp = (lambda: number): number => {
    const stressed = Math.min(0.3 + lambda, 0.95);
    const fundDr = drFrom(200 * (1 - stressed) + stressed * 400);
    const refDr = drFrom((400 / 30) * (1 - stressed) + stressed * 400);
    const penalty = Math.min(Math.max((refDr - fundDr) / (refDr - 1), 0), 1);
    return 8 * penalty;
  };

  test("λ = 0.30 → stressed ρ̄ = 0.30 + 0.30 = 0.60 (replacing the flat +0.15): σ_p² = 320, the exact DR ladder", () => {

    const r = copulaConcentrationWidening({ assets, avgCorrelation: 0.3, avgCrashTailLambda: 0.3 });
    expect(r).not.toBeNull();
    expect(r!.usedMeasuredTailLambda).toBe(true);
    expect(r!.stressIncrement).toBeCloseTo(0.3, 9);
    expect(r!.stressedAvgCorr).toBeCloseTo(0.6, 9);
    expect(r!.fundDr).toBeCloseTo(20 / Math.sqrt(320), 9);
    expect(r!.referenceDr).toBeCloseTo(20 / Math.sqrt((400 / 30) * 0.4 + 0.6 * 400), 9);
    expect(r!.totalPp).toBeCloseTo(expectedWideningPp(0.3), 9);

    const flat = copulaConcentrationWidening({ assets, avgCorrelation: 0.3 });
    expect(r!.totalPp).toBeLessThan(flat!.totalPp);
    expect(flat!.usedMeasuredTailLambda).toBe(false);
    expect(flat!.stressIncrement).toBeCloseTo(0.15, 9);
  });

  test("λ = 0.60 → stressed ρ̄ = 0.90 (a harsher measured crash): σ_p² = 380, still under the 0.95 rail", () => {

    const r = copulaConcentrationWidening({ assets, avgCorrelation: 0.3, avgCrashTailLambda: 0.6 });
    expect(r).not.toBeNull();
    expect(r!.stressedAvgCorr).toBeCloseTo(0.9, 9);
    expect(r!.fundDr).toBeCloseTo(20 / Math.sqrt(380), 9);
    expect(r!.totalPp).toBeCloseTo(expectedWideningPp(0.6), 9);
  });

  test("the 0.95 correlation rail holds: measured ρ̄ 0.30 + λ 0.90 = 1.20 → capped at 0.95", () => {
    const r = copulaConcentrationWidening({ assets, avgCorrelation: 0.3, avgCrashTailLambda: 0.9 });
    expect(r).not.toBeNull();
    expect(r!.stressedAvgCorr).toBeCloseTo(0.95, 9);
    expect(r!.stressIncrement).toBeCloseTo(0.9, 9);
  });

  test("absent / null / out-of-range λ → the flat +0.15 stands, byte-identical (the guard set)", () => {
    const flat = copulaConcentrationWidening({ assets, avgCorrelation: 0.3 });
    expect(flat).not.toBeNull();
    for (const lambda of [undefined, null, 1.5, -0.2, Number.NaN]) {
      const r = copulaConcentrationWidening({ assets, avgCorrelation: 0.3, avgCrashTailLambda: lambda });
      expect(r).not.toBeNull();
      expect(r!.usedMeasuredTailLambda).toBe(false);
      expect(r!.stressIncrement).toBeCloseTo(0.15, 9);
      expect(r!.stressedAvgCorr).toBeCloseTo(0.45, 9);
      expect(r!.fundDr).toBeCloseTo(flat!.fundDr, 9);
      expect(r!.totalPp).toBeCloseTo(flat!.totalPp, 9);
    }
  });

  test("the projection wiring: the measured λ moves the band through the measured widening, named in the lines", () => {

    const base = {
      fundName: "K4 Band Fund",
      category: null,
      expenseRatioPct: null,
      fundRealizedCagrPct: null,
      holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
    };
    const measured = projectFundLongHorizon({
      ...base,
      copulaBand: { assets, avgCorrelation: 0.3, avgCrashTailLambda: 0.3 },
    });
    const expectedPp = expectedWideningPp(0.3);
    expect(measured.basePct).toBeCloseTo(12, 9);
    expect(measured.bearPct).toBeCloseTo(12 - (4 + expectedPp), 6);
    expect(measured.bullPct).toBeCloseTo(12 + 4 + expectedPp, 6);

    expect(
      measured.assumptions.some((a) => a.includes("MEASURED crash-side tail dependence λ = 0.300") && a.includes("replacing the flat +0.15")),
    ).toBe(true);
    expect(measured.notes.some((n) => n.includes("MEASURED crash-side tail dependence λ 0.300"))).toBe(true);

    const flatRun = projectFundLongHorizon({ ...base, copulaBand: { assets, avgCorrelation: 0.3 } });
    expect(flatRun.assumptions.some((a) => a.includes("documented flat +0.15"))).toBe(true);
  });
});

describe("starting valuation (C2) — regime boundaries + percentile rank", () => {
  test("valuationRegime: ≤ 30 CHEAP · ≥ 70 EXPENSIVE · between FAIR · null-honest", () => {
    expect(valuationRegime(0)).toBe("CHEAP");
    expect(valuationRegime(30)).toBe("CHEAP");
    expect(valuationRegime(30.1)).toBe("FAIR");
    expect(valuationRegime(69.9)).toBe("FAIR");
    expect(valuationRegime(70)).toBe("EXPENSIVE");
    expect(valuationRegime(100)).toBe("EXPENSIVE");
    expect(valuationRegime(null)).toBeNull();
    expect(valuationRegime(Number.NaN)).toBeNull();
  });

  test("pePercentileRank: the share of universe P/Es strictly below (hand-checkable counts)", () => {
    const universe = [10, 15, 20, 25, 30];
    expect(pePercentileRank(20, universe)).toBeCloseTo(40, 9);
    expect(pePercentileRank(10, universe)).toBe(0);
    expect(pePercentileRank(100, universe)).toBe(100);
    expect(pePercentileRank(null, universe)).toBeNull();
    expect(pePercentileRank(20, [])).toBeNull();
    expect(pePercentileRank(-5, universe)).toBeNull();
  });
});

describe("starting valuation (C2) — conditionOnStartingValuation table math", () => {

  const table = conditionOnStartingValuation({
    basePct: 12, bearPct: 8, bullPct: 16, percentile: 84,
    lumpsumStart: 1_000, sipMonthly: 100,
  })!;

  test("percentile 84 ⇒ EXPENSIVE today; three rows in a fixed order", () => {
    expect(table).not.toBeNull();
    expect(table.currentRegime).toBe("EXPENSIVE");
    expect(table.rows.map((r) => r.regime)).toEqual(["CHEAP", "FAIR", "EXPENSIVE"]);
    expect(table.rows.every((r) => r.yearsAffected === 3)).toBe(true);
  });

  test("adjustments: CHEAP +2 · FAIR 0 · EXPENSIVE −2 (per scenario on its OWN rate)", () => {
    const byRegime = new Map(table.rows.map((r) => [r.regime, r]));
    expect(byRegime.get("CHEAP")!.adjustmentPctPerYr).toBe(2);
    expect(byRegime.get("FAIR")!.adjustmentPctPerYr).toBe(0);
    expect(byRegime.get("EXPENSIVE")!.adjustmentPctPerYr).toBe(-2);
  });

  test("10y lumpsum = (1+rAdj)^3 × (1+r)^7 per scenario — hand-computed (₹1,000 basis)", () => {
    const exp = table.rows.find((r) => r.regime === "EXPENSIVE")!;

    expect(exp.lumpsum10y.base).toBe(2942);
    expect(exp.lumpsum10y.bear).toBe(Math.round(1000 * Math.pow(1.06, 3) * Math.pow(1.08, 7)));
    expect(exp.lumpsum10y.bull).toBe(Math.round(1000 * Math.pow(1.14, 3) * Math.pow(1.16, 7)));
    const cheap = table.rows.find((r) => r.regime === "CHEAP")!;
    expect(cheap.lumpsum10y.base).toBe(3275);
    const fair = table.rows.find((r) => r.regime === "FAIR")!;
    expect(fair.lumpsum10y.base).toBe(3106);
    expect(fair.lumpsum10y.base).toBe(Math.round(1000 * Math.pow(1.12, 10)));
  });

  test("the 10y SIP two-rate schedule — HAND-COMPUTED month-by-month (₹100/mo)", () => {

    const mAdj = Math.pow(1.1, 1 / 12) - 1;
    const mBase = Math.pow(1.12, 1 / 12) - 1;
    let expected = 0;
    for (let m = 1; m <= 120; m++) {
      const atAdj = Math.max(0, 37 - m);
      const atBase = Math.max(0, 121 - m - atAdj);
      expected += 100 * Math.pow(1 + mAdj, atAdj) * Math.pow(1 + mBase, atBase);
    }
    const exp = table.rows.find((r) => r.regime === "EXPENSIVE")!;
    expect(exp.sip10yMonthly.base).toBe(Math.round(expected));
    expect(exp.sip10yInvested).toBe(12_000);

    const fair = table.rows.find((r) => r.regime === "FAIR")!;
    const r = mBase;
    expect(fair.sip10yMonthly.base).toBe(Math.round(100 * ((Math.pow(1 + r, 120) - 1) / r) * (1 + r)));
  });

  test("null percentile ⇒ null (nothing honest to condition); the why line carries the numbers", () => {
    expect(conditionOnStartingValuation({ basePct: 12, bearPct: 8, bullPct: 16, percentile: null })).toBeNull();
    const withPe = conditionOnStartingValuation({
      basePct: 12, bearPct: 8, bullPct: 16, percentile: 84.3,
      portfolioPe: 32.4, universeMedian: 21.2,
    })!;
    expect(withPe.why).toContain("P/E 32.4");
    expect(withPe.why).toContain("84th percentile");
    expect(withPe.why).toContain("median 21.2");
    expect(withPe.why).toContain("expensive start");
    const withoutPe = conditionOnStartingValuation({ basePct: 12, bearPct: 8, bullPct: 16, percentile: 20 })!;
    expect(withoutPe.why).toContain("20th percentile");
    expect(withoutPe.why).toContain("cheap start");
  });
});

describe("starting valuation (C2) — extreme negative rates stay finite (REV-B B-1 fix)", () => {

  const proj = projectFundLongHorizon({
    fundName: "Dead Fund",
    category: null,
    expenseRatioPct: 0,
    fundRealizedCagrPct: -97,
    holdings: [
      {
        name: "Unlisted", ticker: null, weightPct: 100, hasDeepResearch: false,
        hasPrediction: false, expectedReturnPct: null, dataYears: null,
      },
    ],
    startingValuationContext: { portfolioWeightedPe: 40, universePeMedian: 20, universePePercentile: 90 },
  });

  test("the −97% anchor is ACCEPTED: usable, bear band floored at −99.9 (the main-table convention)", () => {
    expect(proj.usable).toBe(true);
    expect(proj.basePct).toBe(-97);
    expect(proj.bearPct).toBe(-99.9);
    expect(proj.bullPct).toBe(-93);
  });

  test("every sensitivity cell is finite and ≥ ₹0 — no NaN, no negative money, no JSON null", () => {
    for (const row of proj.startingValuation!.table.rows) {
      const cells = [
        row.lumpsum10y.bear, row.lumpsum10y.base, row.lumpsum10y.bull,
        row.sip10yMonthly.bear, row.sip10yMonthly.base, row.sip10yMonthly.bull,
      ];
      for (const c of cells) {
        expect(Number.isFinite(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
      }

      expect(JSON.parse(JSON.stringify(row.sip10yMonthly)).bear).not.toBeNull();
    }
  });

  test("EXPENSIVE bear cells are the honest floor values — hand-derived", () => {

    const exp = proj.startingValuation!.table.rows.find((r) => r.regime === "EXPENSIVE")!;
    expect(exp.lumpsum10y.bear).toBe(0);
    expect(exp.sip10yMonthly.bear).toBe(12849);

    expect(Object.is(exp.lumpsum10y.bear, -0)).toBe(false);
  });

  test("all three rows' bear cells agree at the floor — the ±2pp adjustment cannot push past −99.9", () => {
    for (const row of proj.startingValuation!.table.rows) {
      expect(row.lumpsum10y.bear).toBe(0);
      expect(row.sip10yMonthly.bear).toBe(12849);
    }

    const h10 = proj.horizons.find((h) => h.years === 10)!;
    const fair = proj.startingValuation!.table.rows.find((r) => r.regime === "FAIR")!;
    expect(fair.sip10yMonthly.bear).toBe(h10.sip10kMonthly.bear);
    expect(fair.lumpsum10y.bear).toBe(h10.lumpsum1L.bear);
  });

  test("healthy cells still follow the two-rate schedule — independent month-by-month loop", () => {

    const mAdj = Math.pow(0.01, 1 / 12) - 1;
    const mBase = Math.pow(0.03, 1 / 12) - 1;
    let expected = 0;
    for (let m = 1; m <= 120; m++) {
      const atAdj = Math.max(0, 37 - m);
      const atBase = Math.max(0, 121 - m - atAdj);
      expected += 10000 * Math.pow(1 + mAdj, atAdj) * Math.pow(1 + mBase, atBase);
    }
    const exp = proj.startingValuation!.table.rows.find((r) => r.regime === "EXPENSIVE")!;
    expect(exp.sip10yMonthly.base).toBe(Math.round(expected));
    expect(exp.sip10yMonthly.base).toBe(29465);
  });

  test("direct calls with SUB-FLOOR rates (pure-function robustness) clamp to the same floor", () => {

    const t = conditionOnStartingValuation({
      basePct: -105, bearPct: -110, bullPct: -100, percentile: 84,
      lumpsumStart: 1_000, sipMonthly: 100,
    })!;
    expect(t).not.toBeNull();
    for (const row of t.rows) {
      expect(Number.isFinite(row.lumpsum10y.bear)).toBe(true);
      expect(Number.isFinite(row.sip10yMonthly.bear)).toBe(true);
      expect(row.lumpsum10y.bear).toBeGreaterThanOrEqual(0);
      expect(row.sip10yMonthly.bear).toBeGreaterThanOrEqual(0);
      expect(row.lumpsum10y.bear).toBe(0);
      expect(row.sip10yMonthly.bear).toBe(128);
    }
  });
});

describe("starting valuation (C2) — the projection wiring (optional input identity)", () => {
  const base = {
    fundName: "Valued Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  };

  test("a context with a known percentile attaches the section; the horizon table stays UNCONDITIONED", () => {
    const w = projectFundLongHorizon({
      ...base,
      startingValuationContext: { portfolioWeightedPe: 32.4, universePeMedian: 21.2, universePePercentile: 84.3 },
    });
    expect(w.startingValuation).not.toBeNull();
    expect(w.startingValuation!.table.currentRegime).toBe("EXPENSIVE");
    expect(w.startingValuation!.context.portfolioWeightedPe).toBe(32.4);

    const plain = projectFundLongHorizon(base);
    expect(w.basePct).toBe(plain.basePct);
    expect(w.bearPct).toBe(plain.bearPct);
    expect(w.bullPct).toBe(plain.bullPct);
    expect(w.horizons).toEqual(plain.horizons);
    expect(w.assumptions.some((a) => a.includes("Starting-valuation sensitivity"))).toBe(true);
  });

  test("a context with a NULL percentile (honest unknown) attaches NOTHING", () => {
    const w = projectFundLongHorizon({
      ...base,
      startingValuationContext: { portfolioWeightedPe: null, universePeMedian: null, universePePercentile: null },
    });
    expect(w.startingValuation).toBeNull();
  });

  test("no context at all → the old shape (startingValuation null, everything else identical)", () => {
    const w = projectFundLongHorizon(base);
    const withNull = projectFundLongHorizon({ ...base, startingValuationContext: null });
    expect(w.startingValuation).toBeNull();
    expect(withNull.startingValuation).toBeNull();
    expect(withNull.horizons).toEqual(w.horizons);
    expect(withNull.assumptions).toEqual(w.assumptions);
  });

  test("the section's FAIR row == the projection's own 10-year horizon row (the split rejoins the whole)", () => {
    const w = projectFundLongHorizon({
      ...base,
      startingValuationContext: { portfolioWeightedPe: 22, universePeMedian: 21.2, universePePercentile: 55 },
    });
    const fair = w.startingValuation!.table.rows.find((r) => r.regime === "FAIR")!;
    const h10 = w.horizons.find((h) => h.years === 10)!;
    expect(fair.lumpsum10y.base).toBe(h10.lumpsum1L.base);
    expect(fair.sip10yMonthly.base).toBe(h10.sip10kMonthly.base);
  });
});

describe("fund volatility (FIX-J, REV-I-3) — the multiplier table (hand-derived)", () => {
  test("vol 12 → ×1.00 (the reference — today's band); vol 20 → ×1.6667; 24/25 → clamped ×1.8", () => {
    expect(fundVolatilityBandMultiplier(12)).toBeCloseTo(1, 9);
    expect(fundVolatilityBandMultiplier(20)).toBeCloseTo(20 / 12, 9);
    expect(fundVolatilityBandMultiplier(24)).toBeCloseTo(1.8, 9);
    expect(fundVolatilityBandMultiplier(25)).toBeCloseTo(1.8, 9);
  });

  test("a CALM fund (vol below 12) never narrows the band — the heuristic is the floor; junk → null", () => {
    expect(fundVolatilityBandMultiplier(6)).toBeCloseTo(1, 9);
    expect(fundVolatilityBandMultiplier(0.5)).toBeCloseTo(1, 9);
    expect(fundVolatilityBandMultiplier(null)).toBeNull();
    expect(fundVolatilityBandMultiplier(undefined)).toBeNull();
    expect(fundVolatilityBandMultiplier(0)).toBeNull();
    expect(fundVolatilityBandMultiplier(-10)).toBeNull();
    expect(fundVolatilityBandMultiplier(Number.NaN)).toBeNull();
    expect(fundVolatilityBandMultiplier(Number.POSITIVE_INFINITY)).toBeNull();
    expect(FUND_VOLATILITY_REFERENCE_PCT).toBe(12);
    expect(FUND_VOLATILITY_MULTIPLIER_CAP).toBeCloseTo(1.8, 9);
  });
});

describe("fund volatility (FIX-J, REV-I-3) — the projection wiring (optional input identity)", () => {
  const base = {
    fundName: "Volatile Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
  };

  test("the null-honest identity: absent / null / non-finite / vol 12 (×1.00) → BYTE-IDENTICAL output", () => {
    const plain = projectFundLongHorizon(base);
    const withNull = projectFundLongHorizon({ ...base, fundRealizedVolPct: null });
    const referenceVol = projectFundLongHorizon({ ...base, fundRealizedVolPct: 12 });
    const nonFinite = projectFundLongHorizon({ ...base, fundRealizedVolPct: Number.NaN });
    for (const other of [withNull, referenceVol, nonFinite]) {
      expect(other.basePct).toBe(plain.basePct);
      expect(other.bearPct).toBe(plain.bearPct);
      expect(other.bullPct).toBe(plain.bullPct);
      expect(other.horizons).toEqual(plain.horizons);
      expect(other.assumptions).toEqual(plain.assumptions);
      expect(other.notes).toEqual(plain.notes);
    }
  });

  test("vol 20 → the base scales ×1.6667: 12 ∓ (4 × 1.6667) = 5.33 / 18.67, both edges, named", () => {
    const w = projectFundLongHorizon({ ...base, fundRealizedVolPct: 20 });
    expect(w.basePct).toBeCloseTo(12, 9);
    expect(w.bearPct).toBeCloseTo(12 - 4 * (20 / 12), 6);
    expect(w.bullPct).toBeCloseTo(12 + 4 * (20 / 12), 6);
    expect(w.assumptions.some((a) => a.includes("vol-scaled base: 20%/yr realized NAV volatility × 1.67"))).toBe(true);
    expect(w.notes.some((n) => n.startsWith("The fund's own realized NAV volatility is 20%/yr"))).toBe(true);
    expect(w.notes.some((n) => n.includes("the base band scales ×1.67"))).toBe(true);
  });

  test("vol 24 → clamped ×1.80: 12 ∓ 7.2 = 4.8 / 19.2 (a 25% fund reads the same — the cap)", () => {
    const w = projectFundLongHorizon({ ...base, fundRealizedVolPct: 24 });
    expect(w.bearPct).toBeCloseTo(12 - 7.2, 6);
    expect(w.bullPct).toBeCloseTo(12 + 7.2, 6);
    expect(w.assumptions.some((a) => a.includes("× 1.80"))).toBe(true);
    const capped = projectFundLongHorizon({ ...base, fundRealizedVolPct: 25 });
    expect(capped.bearPct).toBeCloseTo(w.bearPct!, 9);
    expect(capped.bullPct).toBeCloseTo(w.bullPct!, 9);
  });

  test("the vol scaling STACKS with the concentration widening (both edges; the assumption names both)", () => {
    const w = projectFundLongHorizon({
      ...base,
      fundRealizedVolPct: 20,
      concentration: { top5WeightPct: 45, topSectorWeightPct: null },
    });

    expect(w.bearPct).toBeCloseTo(12 - (4 * (20 / 12) + 5), 6);
    expect(w.bullPct).toBeCloseTo(12 + 4 * (20 / 12) + 5, 6);
    expect(w.assumptions.some((a) => a.includes("vol-scaled base") && a.includes("concentration widening"))).toBe(true);
  });

  test("the −99.9% bear floor still holds under the widened base (a −99 anchor, vol 24)", () => {
    const w = projectFundLongHorizon({
      ...base,
      fundRealizedCagrPct: -99,
      holdings: [holding({ weightPct: 100, hasPrediction: false, expectedReturnPct: null })],
      fundRealizedVolPct: 24,
    });
    expect(w.basePct).toBeCloseTo(-99, 9);
    expect(w.bearPct).toBe(-99.9);
    expect(w.bullPct).toBeCloseTo(-99 + 7.2, 6);
  });
});

describe("fund projection — Wave B5/K7 regime-MC band door (two-way)", () => {

  const baseInput = (over: Partial<FundLongProjectionInput> = {}): FundLongProjectionInput => ({
    fundName: "Regime Door Fund",
    category: null,
    expenseRatioPct: null,
    fundRealizedCagrPct: null,
    holdings: [holding({ weightPct: 100, expectedReturnPct: 12 })],
    ...over,
  });

  test("absent regimeBand → the analytic ±4pp band stands (bear 8 / bull 16), no regime assumption line", () => {
    const p = projectFundLongHorizon(baseInput());
    expect(p.usable).toBe(true);
    expect(p.basePct).toBeCloseTo(12, 6);
    expect(p.bearPct).toBeCloseTo(8, 6);
    expect(p.bullPct).toBeCloseTo(16, 6);
    expect(p.assumptions.some((a) => a.includes("regime-switching Monte-Carlo"))).toBe(false);
  });

  test("a WIDE stored MC distribution widens the band to meet it (the B5 door, unchanged by K7)", () => {

    const p = projectFundLongHorizon(baseInput({ regimeBand: { p10FinalPct: 40, p90FinalPct: 250, horizonYears: 10 } }));
    expect(p.usable).toBe(true);
    const base = p.basePct!;
    expect(p.bearPct).toBeCloseTo(((1 + base / 100) * Math.pow(0.4, 1 / 10) - 1) * 100, 1);
    expect(p.bullPct).toBeCloseTo(((1 + base / 100) * Math.pow(2.5, 1 / 10) - 1) * 100, 1);
    expect(base - p.bearPct!).toBeGreaterThan(4);
    expect(p.bullPct! - base).toBeGreaterThan(4);
    expect(p.assumptions.some((a) => a.includes("regime-switching Monte-Carlo"))).toBe(true);
  });

  test("a NARROW stored MC distribution narrows the band to the 2pp minimum-humility floor (the K7 re-derivation of the B5 'never narrows' pin)", () => {

    const p = projectFundLongHorizon(baseInput({ regimeBand: { p10FinalPct: 97, p90FinalPct: 103, horizonYears: 10 } }));
    expect(p.usable).toBe(true);
    expect(p.basePct).toBeCloseTo(12, 6);
    expect(p.bearPct).toBeCloseTo(10, 6);
    expect(p.bullPct).toBeCloseTo(14, 6);

    expect(p.assumptions.some((a) => a.includes("regime-switching Monte-Carlo") && a.includes("minimum-humility floor"))).toBe(true);
  });

  test("a mid-band MC narrows the band to the MEASURED spread (above the floor — narrowing is not always flooring)", () => {

    const p = projectFundLongHorizon(baseInput({ regimeBand: { p10FinalPct: 97.32, p90FinalPct: 102.68, horizonYears: 1 } }));
    expect(p.usable).toBe(true);
    expect(p.bearPct).toBeCloseTo(9, 2);
    expect(p.bullPct).toBeCloseTo(15, 2);
  });

  test("degenerate regimeBand values are refused (never a nonsense band) — the analytic ±4pp stands exactly, no regime line", () => {
    for (const bad of [
      { p10FinalPct: 0, p90FinalPct: 200, horizonYears: 10 },
      { p10FinalPct: -5, p90FinalPct: 200, horizonYears: 10 },
      { p10FinalPct: 300, p90FinalPct: 200, horizonYears: 10 },
      { p10FinalPct: 50, p90FinalPct: 150, horizonYears: 0 },
    ]) {
      const p = projectFundLongHorizon(baseInput({ regimeBand: bad }));
      expect(p.usable).toBe(true);
      expect(p.basePct).toBeCloseTo(12, 6);
      expect(p.bearPct).toBeCloseTo(8, 6);
      expect(p.bullPct).toBeCloseTo(16, 6);
    }
    const refused = projectFundLongHorizon(baseInput({ regimeBand: { p10FinalPct: 0, p90FinalPct: 200, horizonYears: 10 } }));
    expect(refused.assumptions.some((a) => a.includes("regime-switching Monte-Carlo"))).toBe(false);
  });

  test("the −99.9% bear floor and the scenario disclaimer stay under an extreme widening MC", () => {

    const p = projectFundLongHorizon(baseInput({ regimeBand: { p10FinalPct: 0.01, p90FinalPct: 400, horizonYears: 1 } }));
    expect(p.usable).toBe(true);
    expect(p.bearPct).toBe(-99.9);
    expect(p.disclaimer).toBe(FUND_PROJECTION_DISCLAIMER);
  });

  test("absent vs null regimeBand → byte-identical full output (the additive-optional contract)", () => {
    const absent = projectFundLongHorizon(baseInput());
    const nulled = projectFundLongHorizon(baseInput({ regimeBand: null }));
    expect(JSON.stringify(nulled)).toBe(JSON.stringify(absent));
  });
});
