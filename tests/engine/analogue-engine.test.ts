import { describe, expect, test } from "bun:test";
import {
  ANALOGUE_EMPTY_SUMMARY,
  buildAnalogues,
  type AnalogueCandidate,
  type AnalogueTarget,  shortHorizonBaseRates,
  SHORT_HORIZON_MIN_MEMBERS,
} from "../../src/lib/engine/analogue-engine";

const target: AnalogueTarget = {
  sector: "Consumer",
  rocePct: 18,
  revenueCagrPct: 10,
  marketCapCr: 10000,
};

const cand = (over: Partial<AnalogueCandidate> & { ticker: string }): AnalogueCandidate => ({
  sector: "Consumer",
  entryYear: 2010,
  rocePct: 18,
  revenueCagrPct: 10,
  marketCapCr: 10000,
  forwardRevenueCagrPct: 12,
  forwardEpsCagrPct: 15,
  forwardEpsCagr10yPct: null,
  ...over,
});

describe("buildAnalogues — the matching bands", () => {
  test("same sector + ROCE ±5 + growth ±5 + size 0.33×–3× → all in-band candidates match", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A", rocePct: 13, revenueCagrPct: 5, marketCapCr: 3300 }),
      cand({ ticker: "B", rocePct: 23, revenueCagrPct: 15, marketCapCr: 30000 }),
      cand({ ticker: "C" }),
      cand({ ticker: "D" }),
      cand({ ticker: "E" }),
    ]);
    expect(r.n).toBe(5);
    expect(r.sectorOnly).toBe(true);
    expect(r.relaxations).toEqual([]);
  });

  test("the band EDGES are inclusive (±5pp exactly, 0.33×/3× exactly)", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "EDGE-ROCE", rocePct: 13, marketCapCr: 3300 }),
      cand({ ticker: "EDGE-GROWTH", revenueCagrPct: 15 }),
      cand({ ticker: "EDGE-SIZE-HI", marketCapCr: 30000 }),
    ]);

    expect(r.n).toBe(3);
    expect(r.relaxations.length).toBe(3);
    expect(r.matches.map((m) => m.ticker).sort()).toEqual(["EDGE-GROWTH", "EDGE-ROCE", "EDGE-SIZE-HI"]);
  });

  test("outside the bands → excluded while the bands stay active (5 in-band keep them on)", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "IN1" }), cand({ ticker: "IN2" }), cand({ ticker: "IN3" }),
      cand({ ticker: "IN4" }), cand({ ticker: "IN5" }),
      cand({ ticker: "WRONG-SECTOR", sector: "Financials" }),
      cand({ ticker: "WRONG-ROCE", rocePct: 24 }),
      cand({ ticker: "WRONG-GROWTH", revenueCagrPct: 16 }),
      cand({ ticker: "TOO-BIG", marketCapCr: 31000 }),
      cand({ ticker: "TOO-SMALL", marketCapCr: 3000 }),
    ]);

    expect(r.n).toBe(5);
    expect(r.relaxations).toEqual([]);
    const shown = new Set(r.matches.map((m) => m.ticker));
    for (const t of ["WRONG-SECTOR", "WRONG-ROCE", "WRONG-GROWTH", "TOO-BIG", "TOO-SMALL"]) {
      expect(shown.has(t)).toBe(false);
    }
  });

  test("out-of-band on ONE dimension still matches after the ladder relaxes THAT band — but ROCE never relaxes", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "WRONG-SECTOR", sector: "Financials" }),
      cand({ ticker: "WRONG-ROCE", rocePct: 24 }),
      cand({ ticker: "WRONG-GROWTH", revenueCagrPct: 16 }),
      cand({ ticker: "TOO-BIG", marketCapCr: 31000 }),
      cand({ ticker: "TOO-SMALL", marketCapCr: 3000 }),
    ]);

    expect(r.n).toBe(4);
    expect(r.relaxations.length).toBe(3);
    const shown = new Set(r.matches.map((m) => m.ticker));
    expect(shown.has("WRONG-ROCE")).toBe(false);
    expect(shown.has("TOO-BIG")).toBe(true);
  });

  test("sector matching is case-insensitive on the stored name", () => {
    const r = buildAnalogues(
      { ...target, sector: "consumer" },
      [cand({ ticker: "CASE", sector: "Consumer" }), cand({ ticker: "CASE2", sector: "CONSUMER" }), cand({ ticker: "CASE3", sector: "consumer " })]
    );
    expect(r.n).toBe(3);
  });
});

describe("buildAnalogues — the relaxation ladder (documented order)", () => {
  test("fewer than 5 → drop the market-cap band first (any size), recorded verbatim", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "IN1" }),
      cand({ ticker: "IN2" }),
      cand({ ticker: "BIG", marketCapCr: 100000 }),
      cand({ ticker: "SMALL", marketCapCr: 100 }),
      cand({ ticker: "TINY", marketCapCr: 1 }),
    ]);

    expect(r.n).toBe(5);
    expect(r.relaxations.length).toBe(1);
    expect(r.relaxations[0]).toContain("market-cap band dropped");
    expect(r.why.some((w) => w.includes("market-cap band relaxed"))).toBe(true);
  });

  test("still fewer than 5 → drop the growth band second", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "IN1" }),
      cand({ ticker: "FAST", revenueCagrPct: 40 }),
      cand({ ticker: "FAST2", revenueCagrPct: 60 }),
      cand({ ticker: "SLOW", revenueCagrPct: -10 }),
      cand({ ticker: "FAST3", revenueCagrPct: 30 }),
    ]);

    expect(r.n).toBe(5);
    expect(r.relaxations.length).toBe(2);
    expect(r.relaxations[0]).toContain("market-cap band dropped");
    expect(r.relaxations[1]).toContain("growth band dropped");
  });

  test("still fewer than 5 → all sectors, sectorOnly=false, recorded verbatim", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "IN1" }),
      cand({ ticker: "OTHER-SECTOR", sector: "Financials" }),
      cand({ ticker: "OTHER-SECTOR2", sector: "IT" }),
    ]);
    expect(r.n).toBe(3);
    expect(r.relaxations.length).toBe(3);
    expect(r.relaxations[2]).toContain("sector had too few profiles — widened to the whole market");
    expect(r.sectorOnly).toBe(false);
    expect(r.why[0]).toContain("any sector");
  });

  test("no relaxation fires when 5+ match the full bands (the default study is tight)", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A" }), cand({ ticker: "B" }), cand({ ticker: "C" }),
      cand({ ticker: "D" }), cand({ ticker: "E" }),
    ]);
    expect(r.relaxations).toEqual([]);
    expect(r.sectorOnly).toBe(true);
  });
});

describe("buildAnalogues — medians, quartiles and the closeness shortlist", () => {
  test("median/quartiles hand-computed: EPS [12,14,16,18,20,22] → median 17, q1 14.5, q3 19.5; revenue median 12.5", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A", forwardEpsCagrPct: 12, forwardRevenueCagrPct: 10 }),
      cand({ ticker: "B", forwardEpsCagrPct: 14, forwardRevenueCagrPct: 11 }),
      cand({ ticker: "C", forwardEpsCagrPct: 16, forwardRevenueCagrPct: 12 }),
      cand({ ticker: "D", forwardEpsCagrPct: 18, forwardRevenueCagrPct: 13 }),
      cand({ ticker: "E", forwardEpsCagrPct: 20, forwardRevenueCagrPct: 14 }),
      cand({ ticker: "F", forwardEpsCagrPct: 22, forwardRevenueCagrPct: 15 }),
    ]);
    expect(r.n).toBe(6);
    expect(r.medianForwardEpsCagrPct).toBeCloseTo(17, 9);
    expect(r.medianForwardRevenueCagrPct).toBeCloseTo(12.5, 9);
    expect(r.q1ForwardEpsCagrPct).toBeCloseTo(14.5, 9);
    expect(r.q3ForwardEpsCagrPct).toBeCloseTo(19.5, 9);
  });

  test("the summary quotes the count, the active bands and the median in plain English", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A", forwardEpsCagrPct: 12 }),
      cand({ ticker: "B", forwardEpsCagrPct: 14 }),
      cand({ ticker: "C", forwardEpsCagrPct: 16 }),
      cand({ ticker: "D", forwardEpsCagrPct: 18 }),
      cand({ ticker: "E", forwardEpsCagrPct: 20 }),
    ]);
    expect(r.summary).toContain("5 companies like this one");
    expect(r.summary).toContain("same sector");
    expect(r.summary).toContain("ROCE 13–23%");
    expect(r.summary).toContain("growth 5–15%");
    expect(r.summary).toContain("median 16%/yr over the following five years");
  });

  test("more than 12 qualify → the 12 CLOSEST shown (n=12), the coverage note carries the full count", () => {
    const many: AnalogueCandidate[] = Array.from({ length: 20 }, (_, i) =>
      cand({ ticker: `M${i}`, rocePct: 18 + (i % 3), revenueCagrPct: 10 + (i % 2) })
    );
    const r = buildAnalogues(target, many);
    expect(r.n).toBe(12);
    expect(r.matches).toHaveLength(12);
    expect(r.coverageNote).toContain("20 of 20");
    expect(r.coverageNote).toContain("12 closest shown");
  });

  test("every match carries a plain-English distanceNote quoting its numbers", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A", rocePct: 20, revenueCagrPct: 12, marketCapCr: 14000 }),
      cand({ ticker: "B" }), cand({ ticker: "C" }), cand({ ticker: "D" }), cand({ ticker: "E" }),
    ]);
    const a = r.matches.find((m) => m.ticker === "A")!;
    expect(a.distanceNote).toContain("ROCE 20% vs 18%");
    expect(a.distanceNote).toContain("entry growth 12% vs 10%");
    expect(a.distanceNote).toContain("size 1.4× the target");
  });

  test("a relaxed dimension is named in the distanceNote (never a fake tight band)", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A" }),
      cand({ ticker: "BIG", marketCapCr: 100000 }),
      cand({ ticker: "BIG2", marketCapCr: 100000 }),
      cand({ ticker: "BIG3", marketCapCr: 100000 }),
    ]);
    expect(r.relaxations.length).toBeGreaterThanOrEqual(1);
    const big = r.matches.find((m) => m.ticker === "BIG")!;
    expect(big.distanceNote).toContain("size band relaxed");
  });

  test("a candidate without a stored market cap can match only after the size relaxation", () => {
    const r = buildAnalogues(target, [
      cand({ ticker: "A" }), cand({ ticker: "B" }), cand({ ticker: "C" }), cand({ ticker: "D" }),
      cand({ ticker: "NOMCAP", marketCapCr: null }),
    ]);

    expect(r.n).toBe(5);
    expect(r.matches.some((m) => m.ticker === "NOMCAP")).toBe(true);
  });
});

describe("buildAnalogues — the honest empty", () => {
  test("fewer than 3 after EVERY relaxation → n=0, the exact honest summary, no median", () => {
    const r = buildAnalogues(target, [cand({ ticker: "ONLY" }), cand({ ticker: "ONLY2" })]);
    expect(r.n).toBe(0);
    expect(r.matches).toEqual([]);
    expect(r.medianForwardEpsCagrPct).toBeNull();
    expect(r.q1ForwardEpsCagrPct).toBeNull();
    expect(r.q3ForwardEpsCagrPct).toBeNull();
    expect(r.summary).toBe(ANALOGUE_EMPTY_SUMMARY);
    expect(r.coverageNote).toContain("under the 3-profile honesty floor");
  });

  test("zero candidates at all → the same honest empty", () => {
    const r = buildAnalogues(target, []);
    expect(r.n).toBe(0);
    expect(r.summary).toBe(ANALOGUE_EMPTY_SUMMARY);
  });

  test("an incomplete target (null ROCE / growth / market cap) → the incomplete-profile reason, never a guessed comparison", () => {
    const noRoce = buildAnalogues(
      { sector: "Consumer", rocePct: null, revenueCagrPct: 10, marketCapCr: 1000 },
      [cand({ ticker: "A" })]
    );
    expect(noRoce.n).toBe(0);
    expect(noRoce.summary).toContain("target profile incomplete");
    const noGrowth = buildAnalogues(
      { sector: "Consumer", rocePct: 18, revenueCagrPct: null, marketCapCr: 1000 },
      [cand({ ticker: "A" })]
    );
    expect(noGrowth.n).toBe(0);
    expect(noGrowth.summary).toContain("target profile incomplete");
    const noMcap = buildAnalogues(
      { sector: "Consumer", rocePct: 18, revenueCagrPct: 10, marketCapCr: null },
      [cand({ ticker: "A" })]
    );
    expect(noMcap.n).toBe(0);
    expect(noMcap.summary).toContain("target profile incomplete");
  });
});

describe("shortHorizonBaseRates — the 12-month base rates (v4.26.0 10-f)", () => {
  test("SHORT_HORIZON_MIN_MEMBERS is 5 (a base rate of four stories is not a base rate)", () => {
    expect(SHORT_HORIZON_MIN_MEMBERS).toBe(5);
  });

  test("below the floor → null, never a story dressed as a rate", () => {
    expect(shortHorizonBaseRates([])).toBeNull();
    expect(
      shortHorizonBaseRates([
        { ticker: "A", forward12mPct: 20, nifty12mPct: 10 },
        { ticker: "B", forward12mPct: 5, nifty12mPct: 10 },
        { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
        { ticker: "D", forward12mPct: 25, nifty12mPct: 10 },
      ]),
    ).toBeNull();
  });

  test("6 members, 4 beat: pctBeatingMarket 66.7, median excess hand-computed", () => {
    const members = [
      { ticker: "A", forward12mPct: 20, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: 5, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
      { ticker: "D", forward12mPct: 25, nifty12mPct: 12 },
      { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 30, nifty12mPct: 10 },
    ];
    const r = shortHorizonBaseRates(members);
    expect(r).not.toBeNull();
    expect(r!.n).toBe(6);
    expect(r!.pctBeatingMarket).toBe(66.7);

    expect(r!.medianExcessPct).toBe(7.5);
  });

  test("a strictly losing cohort: 0% beat, the negative median says so", () => {
    const members = Array.from({ length: 5 }, (_, i) => ({ ticker: `L${i}`, forward12mPct: 5 + i, nifty12mPct: 20 }));
    const r = shortHorizonBaseRates(members);
    expect(r!.pctBeatingMarket).toBe(0);
    expect(r!.medianExcessPct).toBeLessThan(0);
  });

  test("null legs never count (the member is skipped, the rate stays honest)", () => {
    const members = [
      { ticker: "A", forward12mPct: 20, nifty12mPct: 10 },
      { ticker: "B", forward12mPct: null, nifty12mPct: 10 },
      { ticker: "C", forward12mPct: 15, nifty12mPct: null },
      { ticker: "D", forward12mPct: 25, nifty12mPct: 12 },
      { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
      { ticker: "F", forward12mPct: 30, nifty12mPct: 10 },
      { ticker: "G", forward12mPct: 12, nifty12mPct: 10 },
    ];
    const r = shortHorizonBaseRates(members);
    expect(r!.n).toBe(5);

    expect(shortHorizonBaseRates(members.slice(0, 4))).toBeNull();
  });
});
