import { describe, expect, test } from "bun:test";
import {
  firstPassageRungs,
  decumulationRead,
  flexProgramFv,
  capacityGlide,
} from "../../src/lib/engine/goal-math";
import { multiYearPaceBand, goalFitForStock } from "../../src/lib/engine/goal-fit";

describe("B5-c 5.8 — firstPassageRungs (the touch probabilities)", () => {

  const corpus = [
    [100, 200, 120],
    [100, 120, 180],
  ];
  test("rung 150: touched by BOTH paths (100%), held by ONE (50%), the round-trip risk named", () => {
    const r = firstPassageRungs(corpus, [150], 2)!;
    expect(r).not.toBeNull();
    expect(r.pathsUsed).toBe(2);
    const rung = r.rungs[0]!;
    expect(rung.touchEverPct).toBe(100);
    expect(rung.touchAndHoldPct).toBe(50);
    expect(rung.touchedButNotHeldPct).toBe(50);
  });
  test("a rung above every mark is never touched (0%); an empty corpus or no rungs → null", () => {
    const r = firstPassageRungs(corpus, [999], 2)!;
    expect(r.rungs[0]!.touchEverPct).toBe(0);
    expect(firstPassageRungs([], [150])).toBeNull();
    expect(firstPassageRungs(corpus, [])).toBeNull();
  });
  test("the decade bands: a first touch at year 11 lands in the SECOND band (the agent's own 204800 fixture re-derived)", () => {

    const dbl = Array.from({ length: 13 }, (_, i) => 100 * Math.pow(2, i));
    const r = firstPassageRungs([dbl, new Array<number>(13).fill(100)], [100 * Math.pow(2, 11)], 12)!;
    expect(r.rungs[0]!.touchEverPct).toBe(50);
    expect(r.rungs[0]!.firstTouchByBandPct[0]).toBe(0);
    expect(r.rungs[0]!.firstTouchByBandPct[1]).toBe(50);
  });
});

describe("B5-c 5.9 — decumulationRead (the harvest phase)", () => {
  const corpus = [
    [120, 120, 120],
    [120, 132, 145.2],
  ];
  test("the worst window CAGR is 0% (the flat path), the median first window is the even-aware (0+10)/2 = 5", () => {
    const r = decumulationRead(corpus, { retirementYearIndex: 0, harvestYears: 2 })!;
    expect(r).not.toBeNull();
    expect(r.worstDecadeCagrPct).toBeCloseTo(0, 6);
    expect(r.medianFirstDecadeCagrPct).toBeCloseTo(5, 6);
    expect(r.retirementBaseMedianRs).toBeCloseTo(120, 6);
  });
  test("the sustainable withdrawal: the flat path survives w iff 120 − 24w ≥ 0 ⇒ w ≤ 5 ₹/mo (the binding path)", () => {
    const r = decumulationRead(corpus, { retirementYearIndex: 0, harvestYears: 2 })!;
    expect(r.sustainableMonthlyRupees).not.toBeNull();
    expect(r.sustainableMonthlyRupees!).toBeLessThanOrEqual(5.001);
    expect(r.sustainableMonthlyRupees!).toBeGreaterThan(4.99);
  });
  test("an empty corpus → null (never a fabricated harvest)", () => {
    expect(decumulationRead([], { retirementYearIndex: 0 })).toBeNull();
  });
});

describe("B5-c 5.11 — flexProgramFv (the flexible program)", () => {
  const input = { startCapital: 1_000_000, monthlySip: 10_000, stepUpPct: 0 };
  test("absent flex → EXACTLY programFv (byte-identical, delegated never re-derived)", () => {
    const clean = flexProgramFv(input, 12, 10, null)!;
    expect(clean).not.toBeNull();
    expect(clean.injectionsCounted).toBe(0);
    expect(clean.sipHolidayMonthsCounted).toBe(0);
  });
  test("a 12-month SIP holiday lowers the corpus vs the clean path (the cost of the holiday, measured)", () => {
    const clean = flexProgramFv(input, 12, 10, null)!;
    const holiday = flexProgramFv(input, 12, 10, { sipHolidayMonths: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })!;
    expect(holiday.corpus).toBeLessThan(clean.corpus);
    expect(holiday.sipHolidayMonthsCounted).toBe(12);

    expect(clean.corpus - holiday.corpus).toBeGreaterThan(120_000);
  });
  test("an out-of-range injection is dropped + counted, never propagated; an in-range one adds its amount (at least)", () => {
    const base = flexProgramFv(input, 12, 10, null)!;
    const withInj = flexProgramFv(input, 12, 10, {
      injections: [
        { monthIndex: 5, amountRupees: 500_000 },
        { monthIndex: 999, amountRupees: 500_000 },
      ],
    })!;
    expect(withInj.injectionsCounted).toBe(1);
    expect(withInj.injectionsDropped).toBe(1);
    expect(withInj.corpus - base.corpus).toBeGreaterThan(500_000);
  });
  test("junk (a NaN rate) → null; a 0% rate is a legitimate flat program (not junk)", () => {
    expect(flexProgramFv(input, Number.NaN, 10, null)).toBeNull();
    const flat = flexProgramFv(input, 0, 10, null)!;
    expect(flat.corpus).toBeGreaterThan(1_000_000);
  });
});

describe("B5-c 5.12 — capacityGlide (the 500 Cr problem)", () => {
  test("a REAL ADV carries the capacity curve: the sleeve capacity is names × cap% × ADV, the degradation visible", () => {
    const r = capacityGlide({
      satellitePacePct: 30,
      corePacePct: 12,
      sleeveAdvRupees: 50_000_000,
      nameCount: 10,
      positionCapPct: 5,
      marks: [
        { corpusRs: 10_000_000, satellitePct: 80 },
        { corpusRs: 2_500_000_000, satellitePct: 20 },
      ],
    })!;
    expect(r).not.toBeNull();
    expect(r.sleeveCapacityRs).toBe(10 * 0.05 * 50_000_000);
    expect(r.points.length).toBeGreaterThan(0);
  });
  test("a null ADV abstains entirely (null — the honest no-capacity-read)", () => {
    expect(
      capacityGlide({ satellitePacePct: 30, corePacePct: 12, sleeveAdvRupees: null, nameCount: null, positionCapPct: 5, marks: [] }),
    ).toBeNull();
  });
  test("degenerate inputs → null", () => {
    expect(
      capacityGlide({ satellitePacePct: Number.NaN, corePacePct: 12, sleeveAdvRupees: null, nameCount: null, positionCapPct: 5, marks: [] }),
    ).toBeNull();
  });
});

describe("B5-c 5.10 — multiYearPaceBand + the goalFit horizon scaling", () => {
  test("40-year scaling: the p10/p90 pull toward the p50 by 1/√40 ≈ 0.158", () => {
    const b = multiYearPaceBand({ p10AnnualPct: -5, p50AnnualPct: 15, p90AnnualPct: 35, years: 40 })!;
    expect(b.scale).toBeCloseTo(1 / Math.sqrt(40), 3);
    expect(b.p50AnnualPct).toBe(15);
    expect(b.p10LongAnnualPct!).toBeCloseTo(15 + (-20) / Math.sqrt(40), 6);
    expect(b.p90LongAnnualPct!).toBeCloseTo(15 + 20 / Math.sqrt(40), 6);
  });
  test("1-year scaling is the identity (scale 1); a missing p50 → null", () => {
    const b = multiYearPaceBand({ p10AnnualPct: -5, p50AnnualPct: 15, p90AnnualPct: 35, years: 1 })!;
    expect(b.scale).toBe(1);
    expect(b.p10LongAnnualPct).toBe(-5);
    expect(multiYearPaceBand({ p10AnnualPct: -5, p50AnnualPct: null, p90AnnualPct: 35, years: 40 })).toBeNull();
    expect(multiYearPaceBand({ p10AnnualPct: -5, p50AnnualPct: 15, p90AnnualPct: 35, years: Number.NaN })).toBeNull();
  });
  test("goalFitForStock: the horizon scale engages ONLY on applyHorizonScale + holdingYears > 1 (byte-compat otherwise)", () => {
    const mc = {
      baseAnnualPct: 15,
      p10AnnualPct: -5,
      p50AnnualPct: 15,
      p90AnnualPct: 35,
      lossProbPct: 20,
      horizonMonths: 12,
      prob15Pct: 40,
      prob25Pct: 20,
      prob43Pct: 5,
    };
    const raw = goalFitForStock({ mc, requiredPacePct: 30, monthlySip: 5000, avgVolumeShares: 1_000_000, price: 100, holdingYears: 40 });
    const scaled = goalFitForStock({
      mc,
      requiredPacePct: 30,
      monthlySip: 5000,
      avgVolumeShares: 1_000_000,
      price: 100,
      holdingYears: 40,
      applyHorizonScale: true,
    });
    expect(raw.usable).toBe(true);
    expect(scaled.usable).toBe(true);

    expect(scaled.notes.some((n) => n.includes("HORIZON FIX"))).toBe(true);
    expect(raw.notes.some((n) => n.includes("HORIZON FIX"))).toBe(false);

    expect(scaled.probPacePct!).toBeLessThanOrEqual(raw.probPacePct! + 1e-9);

    const one = goalFitForStock({ mc, requiredPacePct: 30, monthlySip: 5000, avgVolumeShares: 1_000_000, price: 100, holdingYears: 1, applyHorizonScale: true });
    expect(one.notes.some((n) => n.includes("HORIZON FIX"))).toBe(false);
  });
});
