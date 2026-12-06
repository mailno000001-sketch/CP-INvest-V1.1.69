import { describe, expect, test } from "bun:test";
import {
  marketImpactCostPct,
  marketImpactSelfTest,
  MARKET_IMPACT_K,
  MARKET_IMPACT_FLOOR_PCT,
  MARKET_IMPACT_CAP_PCT,
  MARKET_IMPACT_DEFAULT_VOL_PCT,
} from "../../src/lib/engine/market-impact-cost";

import { BACKTEST_DEFAULT_COSTS } from "../../src/lib/engine/backtest";

describe("market-impact-cost — the calibration", () => {
  test("k = 0.10 / (20 × √0.05) = 0.0223607 (hand: √0.05 = 0.2236068 → 20 × 0.2236068 = 4.4721360 → 0.10/4.4721360)", () => {

    expect(MARKET_IMPACT_K).toBeCloseTo(0.0223607, 6);
  });

  test("the floor IS today's flat backtest slippage (the ONE cross-engine tie, byte-checked)", () => {
    expect(MARKET_IMPACT_FLOOR_PCT).toBe(BACKTEST_DEFAULT_COSTS.slippagePct);
    expect(MARKET_IMPACT_FLOOR_PCT).toBe(0.1);
    expect(MARKET_IMPACT_CAP_PCT).toBe(2.0);
    expect(MARKET_IMPACT_DEFAULT_VOL_PCT).toBe(20);
  });

  test("the calibration point: participation 5%, σ 20 → EXACTLY 0.10%/side (the flat house slippage)", () => {

    const r = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000, volPct: 20 });
    expect(r).not.toBeNull();
    expect(r!.impactPctPerSide).toBeCloseTo(0.1, 6);
    expect(r!.participationPct).toBeCloseTo(5, 6);
  });
});

describe("market-impact-cost — the hand vectors", () => {
  test("(b) participation 20%, σ 25 → 0.25%/side (exact by the √(ab) identity: 25 × √(0.05×0.20)/10 = 25 × 0.1/10)", () => {

    const r = marketImpactCostPct({ amountRupees: 2000000, price: 400, advShares: 25000, volPct: 25 });
    expect(r).not.toBeNull();
    expect(r!.impactPctPerSide).toBeCloseTo(0.25, 6);
    expect(r!.participationPct).toBeCloseTo(20, 6);
  });

  test("(c) participation 0.5%, σ 30 → raw 0.0474 < 0.10 → FLOORED to the flat 0.10%/side", () => {

    const r = marketImpactCostPct({ amountRupees: 50000, price: 500, advShares: 20000, volPct: 30 });
    expect(r).not.toBeNull();
    expect(r!.impactPctPerSide).toBeCloseTo(0.1, 6);
    expect(r!.participationPct).toBeCloseTo(0.5, 6);
  });

  test("(d) participation 100% (a full day's sweep), σ 40 → k × 40 × 1 = 0.8944 → 0.89%/side", () => {

    const r = marketImpactCostPct({ amountRupees: 4000000, price: 200, advShares: 20000, volPct: 40 });
    expect(r).not.toBeNull();
    expect(r!.impactPctPerSide).toBeCloseTo(0.89, 2);
    expect(r!.participationPct).toBeCloseTo(100, 6);
  });

  test("the CAP: participation 900%, σ 60 → raw 0.0223607 × 60 × 3 = 4.0249 → capped at 2.00%/side", () => {

    const r = marketImpactCostPct({ amountRupees: 90000000, price: 1000, advShares: 10000, volPct: 60 });
    expect(r).not.toBeNull();
    expect(r!.impactPctPerSide).toBeCloseTo(2.0, 6);
    expect(r!.participationPct).toBeCloseTo(900, 6);
  });

  test("the √-law shape: 4× the ticket → exactly ×2 the raw impact (the square-root signature)", () => {

    const base = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000, volPct: 20 });
    const quad = marketImpactCostPct({ amountRupees: 1000000, price: 250, advShares: 20000, volPct: 20 });
    expect(base).not.toBeNull();
    expect(quad).not.toBeNull();
    expect(quad!.impactPctPerSide).toBeCloseTo(0.2, 6);
    expect(quad!.impactPctPerSide / base!.impactPctPerSide).toBeCloseTo(2, 6);
  });

  test("the floor/cap hold across a sweep (never < 0.10, never > 2.00)", () => {
    for (const participation of [0.0001, 0.001, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 10]) {
      for (const volPct of [5, 12, 20, 30, 45, 60, 80]) {

        const r = marketImpactCostPct({
          amountRupees: participation * 10000000,
          price: 1000,
          advShares: 10000,
          volPct,
        });
        expect(r).not.toBeNull();
        expect(r!.impactPctPerSide).toBeGreaterThanOrEqual(MARKET_IMPACT_FLOOR_PCT - 1e-9);
        expect(r!.impactPctPerSide).toBeLessThanOrEqual(MARKET_IMPACT_CAP_PCT + 1e-9);
      }
    }
  });
});

describe("market-impact-cost — the vol leg + null-honesty", () => {
  test("absent vol → the documented 20% calibration default, NAMED in the note; same reading as an explicit 20", () => {
    const noVol = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000 });
    const explicit = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000, volPct: 20 });
    expect(noVol).not.toBeNull();
    expect(explicit).not.toBeNull();
    expect(noVol!.impactPctPerSide).toBeCloseTo(explicit!.impactPctPerSide, 9);
    expect(noVol!.provenanceNote).toContain("calibration default");
  });

  test("present-but-junk vol (−5, NaN) ⇒ null (junk refused, never a guessed vol)", () => {
    expect(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: 20000, volPct: -5 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: 20000, volPct: Number.NaN })).toBeNull();
  });

  test("missing / non-positive legs ⇒ null (the honest refusal)", () => {
    expect(marketImpactCostPct({ amountRupees: 100000, price: null, advShares: 20000 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: null })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 0, price: 250, advShares: 20000 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: -5, price: 250, advShares: 20000 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 100000, price: 0, advShares: 20000 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: 0 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: -100 })).toBeNull();
    expect(marketImpactCostPct({ amountRupees: Number.NaN, price: 250, advShares: 20000 })).toBeNull();
  });

  test("the provenance note names the law, the calibration and the Wave K3 floor line", () => {
    const r = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000, volPct: 20 });
    expect(r).not.toBeNull();
    expect(r!.provenanceNote).toContain("square-root law");
    expect(r!.provenanceNote).toContain("Wave K3");
    expect(r!.provenanceNote).toContain("the floor is today's flat 0.10%");
    expect(r!.provenanceNote).toContain("2,50,000");
  });

  test("deterministic: the same input twice → deep-equal", () => {
    const input = { amountRupees: 1234567, price: 987.65, advShares: 43210, volPct: 33.3 };
    expect(marketImpactCostPct(input)).toEqual(marketImpactCostPct(input));
  });
});

describe("market-impact-cost — the self-test (the formula audit's family)", () => {
  test("marketImpactSelfTest: every hand vector passes", () => {
    const r = marketImpactSelfTest();
    expect(r.allPass).toBe(true);
    expect(r.failed).toBe(0);
    expect(r.checks.length).toBeGreaterThanOrEqual(20);

    const failed = r.checks.filter((c) => !c.pass).map((c) => c.fn);
    expect(failed).toEqual([]);
  });
});
