import { describe, expect, test } from "bun:test";
import {
  computeEarningsSurprise,
  sueEngineSelfTest,
  SUE_RANGE_SIGMA_MIN_ANALYSTS,
  SUE_SIGMA_FLOOR,
} from "../../src/lib/engine/sue-engine";

describe("computeEarningsSurprise — vector (a): the canonical street-scored reading", () => {

  const a = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1500,
    consensusTargetLow: 1300,
    consensusTargetMean: 1400,
    numAnalysts: 5,
  })!;

  test("surpriseEps = actual − consensus, 3dp", () => {
    expect(a.surpriseEps).toBe(1.5);
  });
  test("surprisePct = ÷|consensus|×100, 2dp (13.6363… → 13.64)", () => {
    expect(a.surprisePct).toBe(13.64);
  });
  test("sueZ = surprise ÷ (high−low)/4 = 1.5 ÷ 50 = 0.03 (range→σ)", () => {
    expect(a.sueZ).toBeCloseTo(0.03, 10);
  });
  test("dispersionPct = (high−low)/mean×100, 2dp (14.2857… → 14.29)", () => {
    expect(a.dispersionPct).toBe(14.29);
  });
  test("provenanceNote names the range→σ convention and its value (never silent)", () => {
    expect(a.provenanceNote).toContain("target range");
    expect(a.provenanceNote).toContain("(high − low)/4");
    expect(a.provenanceNote).toContain("50");
    expect(a.provenanceNote).toContain("5 analysts");
  });
  test("the note carries no refusal (the σ was usable)", () => {
    expect(a.provenanceNote).not.toContain("refused");
  });
});

describe("computeEarningsSurprise — vector (b): the trailing-σ fallback", () => {

  const b = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1500,
    consensusTargetLow: 1300,
    consensusTargetMean: 1400,
    numAnalysts: 2,
    trailingSurpriseSigma: 0.25,
  })!;

  test("sueZ = 1.5 ÷ 0.25 = 6.0 on the trailing σ", () => {
    expect(b.sueZ).toBe(6.0);
  });
  test("dispersionPct null below the 3-analyst floor (an anecdote is not dispersion)", () => {
    expect(b.dispersionPct).toBeNull();
  });
  test("provenanceNote names the trailing σ AND why the range was refused", () => {
    expect(b.provenanceNote).toContain("trailing");
    expect(b.provenanceNote).toContain("0.25");
    expect(b.provenanceNote).toContain("refused");
    expect(b.provenanceNote).toContain("2 analyst");
  });
});

describe("computeEarningsSurprise — the σ cascade precedence", () => {
  test("a usable range σ WINS over a supplied trailing σ (the street outranks the fallback)", () => {

    const r = computeEarningsSurprise({
      actualEps: 12.5,
      consensusEps: 11.0,
      consensusTargetHigh: 1500,
      consensusTargetLow: 1300,
      consensusTargetMean: 1400,
      numAnalysts: 5,
      trailingSurpriseSigma: 0.25,
    })!;
    expect(r.sueZ).toBeCloseTo(0.03, 10);
    expect(r.provenanceNote).toContain("target range");
  });
  test("the coverage floor is the documented 3 analysts; the σ noise floor is 1e-9", () => {
    expect(SUE_RANGE_SIGMA_MIN_ANALYSTS).toBe(3);
    expect(SUE_SIGMA_FLOOR).toBe(1e-9);
  });
});

describe("computeEarningsSurprise — vector (c): the σ→0 guard", () => {

  const c = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1400,
    consensusTargetLow: 1400,
    consensusTargetMean: 1400,
    numAnalysts: 5,
  })!;

  test("degenerate range (high = low) → σ 0 → sueZ null, never faked", () => {
    expect(c.sueZ).toBeNull();
  });
  test("dispersion honestly reads 0.0 (a real zero — all targets equal, never null-ed)", () => {
    expect(c.dispersionPct).toBe(0);
  });
  test("provenanceNote names the degenerate range and the refusal", () => {
    expect(c.provenanceNote).toContain("refused");
    expect(c.provenanceNote).toContain("degenerate");
  });
  test("a degenerate range falls back to the trailing σ when the caller supplies one", () => {
    const r = computeEarningsSurprise({
      actualEps: 12.5,
      consensusEps: 11.0,
      consensusTargetHigh: 1400,
      consensusTargetLow: 1400,
      consensusTargetMean: 1400,
      numAnalysts: 5,
      trailingSurpriseSigma: 0.5,
    })!;
    expect(r.sueZ).toBe(3.0);
    expect(r.provenanceNote).toContain("trailing");
  });
});

describe("computeEarningsSurprise — vector (d) + null-honesty", () => {
  test("missing actual → the whole reading null (never a zero-surprise guess)", () => {
    expect(computeEarningsSurprise({ actualEps: null, consensusEps: 11.0 })).toBeNull();
  });
  test("missing consensus → null", () => {
    expect(computeEarningsSurprise({ actualEps: 12.5, consensusEps: null })).toBeNull();
  });
  test("NaN/non-finite actual or consensus → null (not a measurement)", () => {
    expect(computeEarningsSurprise({ actualEps: Number.NaN, consensusEps: 11.0 })).toBeNull();
    expect(computeEarningsSurprise({ actualEps: 12.5, consensusEps: Number.NaN })).toBeNull();
    expect(computeEarningsSurprise({ actualEps: Number.POSITIVE_INFINITY, consensusEps: 11.0 })).toBeNull();
  });
  test("a null input object → null, never a throw", () => {
    expect(computeEarningsSurprise(null as unknown as Parameters<typeof computeEarningsSurprise>[0])).toBeNull();
  });
  test("no target legs at all → z refused (null) with the honest note, surprise still scored", () => {
    const r = computeEarningsSurprise({ actualEps: 12.5, consensusEps: 11.0 })!;
    expect(r.surpriseEps).toBe(1.5);
    expect(r.surprisePct).toBe(13.64);
    expect(r.sueZ).toBeNull();
    expect(r.dispersionPct).toBeNull();
    expect(r.provenanceNote).toContain("refused");
  });
});

describe("computeEarningsSurprise — the |consensus| sign law and edge arithmetic", () => {
  test("consensus ≈ 0 → surprisePct null (a % of zero is not a measurement), ₹ surprise kept", () => {
    const r = computeEarningsSurprise({
      actualEps: 10,
      consensusEps: 0,
      consensusTargetHigh: 1500,
      consensusTargetLow: 1300,
      consensusTargetMean: 1400,
      numAnalysts: 5,
    })!;
    expect(r.surpriseEps).toBe(10);
    expect(r.surprisePct).toBeNull();
    expect(r.provenanceNote).toContain("consensus ≈ 0");
  });
  test("a beat over a NEGATIVE consensus is a beat: −5 vs −10 → +5, pct +50", () => {
    const r = computeEarningsSurprise({ actualEps: -5, consensusEps: -10 })!;
    expect(r.surpriseEps).toBe(5);
    expect(r.surprisePct).toBe(50);
  });
  test("a junk trailing σ (≤ 0) never standardizes", () => {
    const r = computeEarningsSurprise({ actualEps: 12.5, consensusEps: 11.0, trailingSurpriseSigma: 0 })!;
    expect(r.sueZ).toBeNull();
    expect(r.provenanceNote).toContain("refused");
  });
  test("3dp rounding of the published surprise: actual 12.34567 vs 11 → 1.346", () => {
    const r = computeEarningsSurprise({ actualEps: 12.34567, consensusEps: 11 })!;
    expect(r.surpriseEps).toBe(1.346);
  });
  test("deterministic: same input → deep-equal reading", () => {
    const input = {
      actualEps: 12.5,
      consensusEps: 11.0,
      consensusTargetHigh: 1500,
      consensusTargetLow: 1300,
      consensusTargetMean: 1400,
      numAnalysts: 5,
    } as const;
    expect(JSON.stringify(computeEarningsSurprise(input))).toBe(JSON.stringify(computeEarningsSurprise(input)));
  });
});

describe("sueEngineSelfTest — the hand-derived known-answer audit", () => {
  test("every check passes (allPass true, zero failures)", () => {
    const t = sueEngineSelfTest();
    expect(t.allPass).toBe(true);
    expect(t.checks.length).toBeGreaterThanOrEqual(20);
    for (const chk of t.checks) {
      expect(chk.pass).toBe(true);
    }
  });
  test("each hand vector family is represented in the audit", () => {
    const fns = new Set(sueEngineSelfTest().checks.map((c) => c.fn));
    for (const family of ["a-surprise-eps", "b-trailing-z", "c-degenerate-range-z-null", "d-null-missing-actual"]) {
      expect(fns.has(family)).toBe(true);
    }
  });
});
