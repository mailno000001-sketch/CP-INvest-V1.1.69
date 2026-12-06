import { describe, expect, test } from "bun:test";
import {
  PEER_PERCENTILE_MIN_N,
  SECTOR_ANCHOR_SHRINK_K,
  SIZE_BAND_LARGE_CR,
  SIZE_BAND_MID_CR,
  cohortPercentileRank,
  sectorSizeAnchorBand,
  sizeClassOf,
} from "../../src/lib/engine/sector-size-anchor";
import { yearlyAnchorBands, type YearlyAnchorBands } from "../../src/lib/engine/yearly-anchor";
import { buildRanker, type RankerFacts } from "../../src/lib/engine/rules/ranker";
import type { CategoryPass, CoffeeCanResult, HardGateReport } from "../../src/lib/engine/types";
import { DEFAULT_RULE_CONFIG } from "../../src/lib/engine/rules/config";

describe("sector-size-anchor — sizeClassOf (the ₹-band AMFI approximation)", () => {
  test("the documented boundaries: LARGE ≥ 1,00,000 Cr · MID ≥ 25,000 Cr · SMALL below", () => {
    expect(SIZE_BAND_LARGE_CR).toBe(100_000);
    expect(SIZE_BAND_MID_CR).toBe(25_000);
    expect(sizeClassOf(100_000)).toBe("LARGE");
    expect(sizeClassOf(5_00_000)).toBe("LARGE");
    expect(sizeClassOf(99_999.99)).toBe("MID");
    expect(sizeClassOf(25_000)).toBe("MID");
    expect(sizeClassOf(24_999.99)).toBe("SMALL");
    expect(sizeClassOf(0)).toBe("SMALL");
  });

  test("unknown / non-finite caps → null (the size dimension drops out, never guessed)", () => {
    expect(sizeClassOf(null)).toBeNull();
    expect(sizeClassOf(undefined)).toBeNull();
    expect(sizeClassOf(Number.NaN)).toBeNull();
    expect(sizeClassOf(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("sector-size-anchor — cohortPercentileRank (the mid-rank percentile)", () => {
  test("hand-derived mid-ranks: strictly-below + ½×ties, over n", () => {
    const cohort = [10, 20, 30, 40, 50];
    expect(cohortPercentileRank(cohort, 10)).toEqual({ percentile: 10, n: 5 });
    expect(cohortPercentileRank(cohort, 30)).toEqual({ percentile: 50, n: 5 });
    expect(cohortPercentileRank(cohort, 50)).toEqual({ percentile: 90, n: 5 });
    expect(cohortPercentileRank(cohort, 5)).toEqual({ percentile: 0, n: 5 });
    expect(cohortPercentileRank(cohort, 100)).toEqual({ percentile: 100, n: 5 });
  });

  test("ties read the SAME mid-rank (tie-honest, never a coin-flip)", () => {
    const cohort = [10, 20, 20, 20, 50];

    expect(cohortPercentileRank(cohort, 20)).toEqual({ percentile: 50, n: 5 });

    const flat = [7, 7, 7, 7, 7];
    expect(cohortPercentileRank(flat, 7)).toEqual({ percentile: 50, n: 5 });
  });

  test("below PEER_PERCENTILE_MIN_N → null; non-finite entries filtered, never scored", () => {
    expect(PEER_PERCENTILE_MIN_N).toBe(5);
    expect(cohortPercentileRank([1, 2, 3, 4], 3)).toBeNull();
    expect(cohortPercentileRank([], 3)).toBeNull();

    expect(cohortPercentileRank([1, 2, 3, NaN, 5, 7, null, undefined], 3)).toEqual({ percentile: 50, n: 5 });

    expect(cohortPercentileRank([1, 2, 3, 4, 5], NaN)).toBeNull();
    expect(cohortPercentileRank([1, 2, 3, 4, 5], Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("sector-size-anchor — sectorSizeAnchorBand (the EB-shrunk blend)", () => {
  const lensBand: YearlyAnchorBands = { lower: 10, upper: 20, n: 50 };

  const thickCohort = [12, 14, 16, 18, 20, 22, 24, 26, 28, 30];

  test("thick cohort → the EXACT hand-derived convex blend, the cohort's n, the basis naming it", () => {
    expect(SECTOR_ANCHOR_SHRINK_K).toBe(12);
    const out = sectorSizeAnchorBand(thickCohort, lensBand);
    expect(out).not.toBeNull();
    expect(out!.lower).toBe(11.63);
    expect(out!.upper).toBe(25.51);
    expect(out!.n).toBe(10);
    expect(out!.basis).toBe("sector×size cohort n=10, EB-shrunk toward the lens band (k=0.45)");
  });

  test("thin cohort (< 8) → the lens band returned UNTOUCHED, basis unset (never a binary flip)", () => {
    const out = sectorSizeAnchorBand([11, 12, 13], lensBand);
    expect(out).toBe(lensBand);
    expect(out!.basis).toBeUndefined();
  });

  test("point-mass cohort (MAD 0) → the lens band untouched", () => {
    const out = sectorSizeAnchorBand([18, 18, 18, 18, 18, 18, 18, 18, 18, 18], lensBand);
    expect(out).toBe(lensBand);
  });

  test("null lens band → null (the caller keeps the book anchors, exactly as T5.6 does)", () => {
    expect(sectorSizeAnchorBand(thickCohort, null)).toBeNull();
  });

  test("the blend respects the lens band's own clamps (one band definition everywhere)", () => {

    const hotCohort = [30, 32, 34, 36, 38, 40, 42, 44, 46, 48];
    const finLens: YearlyAnchorBands = { lower: 8, upper: 20, n: 30 };
    const out = sectorSizeAnchorBand(hotCohort, finLens, { clampMin: 0, clampMax: 40 });
    expect(out).not.toBeNull();
    expect(out!.upper).toBeLessThanOrEqual(40);
    expect(out!.lower).toBeGreaterThan(0);
  });
});

describe("sector-size-anchor — the ranker's how-note rides the basis (G4 wiring)", () => {
  const cats = (passed: number, failed: number): CategoryPass[] => [
    { key: "profitability", letter: "H", title: "Profitability", passed, failed, testable: passed + failed, passPct: passed + failed > 0 ? Math.round((passed / (passed + failed)) * 100) : null, verdict: "x", verdictKind: "good" },
    { key: "growth", letter: "G", title: "Growth", passed, failed, testable: passed + failed, passPct: passed + failed > 0 ? Math.round((passed / (passed + failed)) * 100) : null, verdict: "x", verdictKind: "good" },
  ];
  const noGates: HardGateReport = { anyTriggered: false, triggeredCount: 0, gates: [], effect: "none" };
  const ccFail: CoffeeCanResult = ({ status: "FAIL", yearsTested: 10, yearsPassed: 3, yearsFailed: 7, yearsMissing: 0, strictYearByYear: true, revenueGrowthThresholdPct: 10, roceThresholdPct: 15, years: [], summary: "", methodology: "" }) as CoffeeCanResult;
  const baseFacts: RankerFacts = {
    financial: false, roceAvg10y: 20, roicAvg10y: 15, roeAvg10y: null, roaAvg10y: null,
    roePct: null, fcfPatAvg5y: 0.8, ebitdaMarginRetention: 0.9, debtToEquity: 0.3,
    crarPct: null, nimAvg5y: null, revenueCagr5y: 12, sharesCagr10y: 1, pe: 20,
  };
  const input = (bands?: { financial?: YearlyAnchorBands | null; industrial?: YearlyAnchorBands | null } | null) => ({
    facts: baseFacts, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail,
    defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null,
    ...(bands ? { roceRoicAnchorBands: bands } : {}),
  });

  test("no bands → the book anchors stand, how unchanged (the pinned 55)", () => {
    const r = buildRanker(input(), DEFAULT_RULE_CONFIG);
    const roce = r.pillars.find((p) => p.key === "roceRoic")!;
    expect(roce.pillarScore).toBe(55);
    expect(roce.how).toContain("ROCE banded 8→25%");
    expect(roce.how).not.toContain("re-centered");
  });

  test("a lens band WITHOUT basis → the exact pre-G4 re-centered note (byte-identity)", () => {
    const r = buildRanker(input({ industrial: { lower: 10, upper: 20, n: 50 } }), DEFAULT_RULE_CONFIG);
    const roce = r.pillars.find((p) => p.key === "roceRoic")!;

    expect(roce.pillarScore).toBe(70);
    expect(roce.how).toContain("ROCE banded 10→20%");
    expect(roce.how).toContain("; the ROCE anchors are re-centered on this year's cross-section (median ± K·MAD, n=50) instead of the book 8→25%");
    expect(roce.how).not.toContain(" — IT");
  });

  test("a cohort band WITH basis → the how names the sector×size cohort + the percentile", () => {
    const r = buildRanker(
      input({
        industrial: {
          lower: 11, upper: 22, n: 14,
          basis: "IT · large-cap cohort — this ROCE sits at the cohort's 74th percentile; sector×size cohort n=14, EB-shrunk toward the lens band (k=0.54)",
        },
      }),
      DEFAULT_RULE_CONFIG,
    );
    const roce = r.pillars.find((p) => p.key === "roceRoic")!;

    expect(roce.pillarScore).toBe(61);
    expect(roce.how).toContain("ROCE banded 11→22%");
    expect(roce.how).toContain("(median ± K·MAD, n=14)");
    expect(roce.how).toContain(" — IT · large-cap cohort — this ROCE sits at the cohort's 74th percentile; sector×size cohort n=14, EB-shrunk toward the lens band (k=0.54)");
  });

  test("a degenerate band (upper ≤ lower) is ignored — the book anchors stand (the ranker's own belt-and-braces)", () => {
    const r = buildRanker(input({ industrial: { lower: 20, upper: 20, n: 14 } }), DEFAULT_RULE_CONFIG);
    const roce = r.pillars.find((p) => p.key === "roceRoic")!;
    expect(roce.pillarScore).toBe(55);
    expect(roce.how).toContain("ROCE banded 8→25%");
  });
});

describe("sector-size-anchor — the blend is BUILT ON yearlyAnchorBands (one definition, no re-implementation)", () => {
  test("the cohort band inside the blend equals yearlyAnchorBands on the same values (hand-derived)", () => {
    const cohort = [12, 14, 16, 18, 20, 22, 24, 26, 28, 30];
    const direct = yearlyAnchorBands(cohort);
    expect(direct).not.toBeNull();
    expect(direct!.lower).toBe(13.59);
    expect(direct!.upper).toBe(32.12);
    expect(direct!.n).toBe(10);
  });
});
