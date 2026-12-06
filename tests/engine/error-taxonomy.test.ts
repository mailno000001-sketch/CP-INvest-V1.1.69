import { describe, expect, test } from "bun:test";
import {
  classifyMaturedPrediction,
  TAXONOMY_TAG_MEANINGS,
  type ErrorTaxonomyTag,
} from "../../src/lib/engine/error-taxonomy";

const BASE = { basePct: 10, bearPct: -8, bullPct: 18 };

describe("classifyMaturedPrediction — null-honesty & the basis floor", () => {
  test("no band data (bear/bull/realized null) → NO_BASIS, never a guessed grade", () => {
    for (const over of [
      { realizedPct: null, bearPct: null, bullPct: null },
      { realizedPct: 12, bearPct: null, bullPct: 18 },
      { realizedPct: 12, bearPct: -8, bullPct: null },
      { realizedPct: null, bearPct: -8, bullPct: 18 },
    ]) {
      const r = classifyMaturedPrediction({ basePct: 10, ...over });
      expect(r.tag).toBe("NO_BASIS");
      expect(r.reason).toContain("cannot be graded");
    }
  });

  test("non-finite (NaN) band values are the same as absent — NO_BASIS", () => {
    const r = classifyMaturedPrediction({ basePct: 10, realizedPct: Number.NaN, bearPct: -8, bullPct: 18 });
    expect(r.tag).toBe("NO_BASIS");
  });
});

describe("classifyMaturedPrediction — ON_TARGET & the band boundary", () => {
  test("realized inside [bear, bull] → ON_TARGET, boundary-inclusive on both edges", () => {
    for (const realizedPct of [-8, 0, 5, 18]) {
      const r = classifyMaturedPrediction({ ...BASE, realizedPct });
      expect(r.tag).toBe("ON_TARGET");
      expect(r.reason).toContain("inside the bear–bull band");
    }
  });

  test("the ON_TARGET reason names the realized move and the band", () => {
    const r = classifyMaturedPrediction({ ...BASE, realizedPct: 5.4 });
    expect(r.reason).toBe("realized 5.4% landed inside the bear–bull band [-8%, 18%]");
  });
});

describe("classifyMaturedPrediction — WRONG_DIRECTION (material sign flips only)", () => {
  test("called up, reality went down ≥2% and outside the band → WRONG_DIRECTION, reason names both numbers", () => {
    const r = classifyMaturedPrediction({ ...BASE, realizedPct: -14 });
    expect(r.tag).toBe("WRONG_DIRECTION");
    expect(r.reason).toBe("called up (10% base) but reality went the other way (realized -14%)");
  });

  test("called down, reality went up ≥2% → WRONG_DIRECTION too (the sign works both ways)", () => {
    const r = classifyMaturedPrediction({ basePct: -8, realizedPct: 9, bearPct: -20, bullPct: 3 });
    expect(r.tag).toBe("WRONG_DIRECTION");
    expect(r.reason).toContain("called down");
  });

  test("a sub-2% sign wiggle is NOT a wrong call — it falls through to the breach tags", () => {

    const r = classifyMaturedPrediction({ ...BASE, realizedPct: -1 });
    expect(r.tag).toBe("ON_TARGET");

    const r2 = classifyMaturedPrediction({ basePct: 10, realizedPct: -1.5, bearPct: 0, bullPct: 18 });
    expect(r2.tag).toBe("BAND_BREACH_DOWN");
  });

  test("no base case (null) → the sign comparison is skipped, the band decides", () => {
    const r = classifyMaturedPrediction({ basePct: null, realizedPct: -14, bearPct: -8, bullPct: 18 });
    expect(r.tag).toBe("BAND_BREACH_DOWN");
  });
});

describe("classifyMaturedPrediction — the attribution tags (EARNINGS_MISS / MULTIPLE_DERATE)", () => {
  test("realized < 0 AND the business leg carried (|earnings| ≥ |multiple|) → EARNINGS_MISS, legs named", () => {

    const r = classifyMaturedPrediction({
      basePct: -10,
      bearPct: -18,
      bullPct: 24,
      realizedPct: -22,
      driversJsonEcho: { earningsPct: -12, multiplePct: -4 },
    });
    expect(r.tag).toBe("EARNINGS_MISS");
    expect(r.reason).toContain("earnings -12% vs multiple -4%");
    expect(r.reason).toContain("the earnings did not show up");
  });

  test("realized < 0 AND the multiple leg carried (|multiple| > |earnings|) → MULTIPLE_DERATE", () => {
    const r = classifyMaturedPrediction({
      basePct: -10,
      bearPct: -18,
      bullPct: 24,
      realizedPct: -22,
      driversJsonEcho: { earningsPct: -4, multiplePct: -12 },
    });
    expect(r.tag).toBe("MULTIPLE_DERATE");
    expect(r.reason).toContain("multiple -12% vs earnings -4%");
    expect(r.reason).toContain("the re-rating was the story");
  });

  test("realized ≥ 0 never produces an attribution tag (those are miss tags) — a breach above bull wins", () => {
    const r = classifyMaturedPrediction({
      ...BASE,
      realizedPct: 40,
      driversJsonEcho: { earningsPct: 14, multiplePct: -6 },
    });
    expect(r.tag).toBe("BAND_BREACH_UP");
  });

  test("a half-present echo (one leg missing/NaN) is an ABSENT echo — the breach tags decide", () => {
    for (const badEcho of [{ earningsPct: -12 }, { multiplePct: -12 }, { earningsPct: Number.NaN, multiplePct: -12 }, null]) {
      const r = classifyMaturedPrediction({
        basePct: -10,
        bearPct: -18,
        bullPct: 24,
        realizedPct: -22,
        driversJsonEcho: badEcho as never,
      });
      expect(r.tag).toBe("BAND_BREACH_DOWN");
    }
  });

  test("WRONG_DIRECTION outranks the attribution tags (the order is the design)", () => {
    const r = classifyMaturedPrediction({
      basePct: 10,
      realizedPct: -14,
      bearPct: -8,
      bullPct: 18,
      driversJsonEcho: { earningsPct: 14, multiplePct: -6 },
    });
    expect(r.tag).toBe("WRONG_DIRECTION");
  });
});

describe("classifyMaturedPrediction — the breach fallbacks", () => {
  test("realized beyond bull → BAND_BREACH_UP with the upside-under-imagined reason", () => {
    const r = classifyMaturedPrediction({ ...BASE, realizedPct: 32 });
    expect(r.tag).toBe("BAND_BREACH_UP");
    expect(r.reason).toBe("realized 32% blew past the bull band (18%) — the upside was under-imagined");
  });

  test("realized below bear → BAND_BREACH_DOWN with the downside-under-imagined reason", () => {

    const r = classifyMaturedPrediction({ basePct: -10, bearPct: -18, bullPct: 24, realizedPct: -22 });
    expect(r.tag).toBe("BAND_BREACH_DOWN");
    expect(r.reason).toBe("realized -22% fell below the bear band (-18%) — the downside was under-imagined");
  });
});

describe("the taxonomy contract — the closed tag union", () => {
  test("every tag has a one-line meaning (the Scoreboard card renders them verbatim)", () => {
    const expected: ErrorTaxonomyTag[] = [
      "ON_TARGET",
      "WRONG_DIRECTION",
      "EARNINGS_MISS",
      "MULTIPLE_DERATE",
      "BAND_BREACH_UP",
      "BAND_BREACH_DOWN",
      "NO_BASIS",
    ];
    for (const tag of expected) {
      expect(TAXONOMY_TAG_MEANINGS[tag].length).toBeGreaterThan(10);
    }
    expect(Object.keys(TAXONOMY_TAG_MEANINGS).sort()).toEqual([...expected].sort());
  });

  test("the engine is total: nonsense inputs never throw", () => {
    expect(() =>
      classifyMaturedPrediction({} as never),
    ).not.toThrow();
    expect(classifyMaturedPrediction({} as never).tag).toBe("NO_BASIS");
  });
});
