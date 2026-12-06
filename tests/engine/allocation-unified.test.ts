import { describe, expect, test } from "bun:test";
import { buildUnifiedAllocation } from "../../src/lib/engine/allocation-unified";

describe("allocation-unified — three disciplines, one table (one sizing cap leg was removed per the owner's investor whitelist — AGENTS.md R0-a)", () => {
  const holdings = [
    { ticker: "FAST", sleeve: "SATELLITE" as const, valueRupees: 60000, volPct: 40, advRupees: 1e8, sector: "IT" },
    { ticker: "SLOW", sleeve: "SATELLITE" as const, valueRupees: 20000, volPct: 20, advRupees: 5e8, sector: "FMCG" },
    { ticker: "CORE1", sleeve: "CORE" as const, valueRupees: 20000, volPct: null, advRupees: null, sector: null },
  ];

  test("the 3-holding fixture: every band hand-derived", () => {
    const view = buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000 });
    expect(view.usable).toBe(true);
    const fast = view.rows.find((r) => r.ticker === "FAST")!;
    const slow = view.rows.find((r) => r.ticker === "SLOW")!;
    const core1 = view.rows.find((r) => r.ticker === "CORE1")!;

    expect(fast.inverseVolPct).toBeCloseTo(26.67, 1);
    expect(slow.inverseVolPct).toBeCloseTo(53.33, 1);

    expect(fast.unifiedBandPct).toBeCloseTo(8.5, 1);
    expect(slow.unifiedBandPct).toBeCloseTo(8.5, 1);

    expect(core1.unifiedBandPct).toBeCloseTo(8.0, 1);

    expect(fast.flags).toContain("OVER_CONCENTRATED");
    expect(fast.rebalanceDeltaRupees).toBeCloseTo(-51500, -2);

    expect(slow.flags.some((f) => f.startsWith("SIP_CAPACITY"))).toBe(false);

    expect(core1.flags).toContain("NO_VOL_DATA");
    expect(core1.flags).toContain("NO_ADV_DATA");
  });

  test("the ADV ceiling binds and the single-name haircut caps at 20pp", () => {
    const view = buildUnifiedAllocation(
      [{ ticker: "TIGHT", sleeve: "SATELLITE", valueRupees: 9000, volPct: 30, advRupees: 100000, sector: null }],
      { corpusValue: 10000, maxPositionPct: 10, monthlySip: 10000 },
    );
    const t = view.rows[0]!;
    expect(t.correlationHaircutPct).toBe(20);
    expect(t.unifiedBandPct).toBeCloseTo(8.0, 1);
    expect(t.flags).toContain("SIP_CAPACITY_ILLIQUID");
  });

  test("an unvalued corpus abstains honestly", () => {
    const view = buildUnifiedAllocation(holdings, { corpusValue: null, maxPositionPct: 10, monthlySip: 10000 });
    expect(view.usable).toBe(false);
    expect(view.reason).toContain("unvalued");
    expect(view.rows.every((r) => r.flags.includes("UNVALUED"))).toBe(true);
  });
});

describe("allocation-unified — Wave K4: the measured tail-dependence haircut", () => {
  const holdings = [
    { ticker: "FAST", sleeve: "SATELLITE" as const, valueRupees: 60000, volPct: 40, advRupees: 1e8, sector: "IT" },
    { ticker: "SLOW", sleeve: "SATELLITE" as const, valueRupees: 20000, volPct: 20, advRupees: 5e8, sector: "FMCG" },
    { ticker: "CORE1", sleeve: "CORE" as const, valueRupees: 20000, volPct: null, advRupees: null, sector: null },
  ];
  const k4 = (tailDependence: { avgUpperLambda: number | null; pairCount: number | null; source: string }) =>
    buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000, tailDependence });
  const flat = buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000 });

  test("λ_U = 0.5 (the mapping's fixed point) → 5 × 1.0 = 5pp per missing name — the flat proxy EXACTLY, byte-equal bands", () => {

    const view = k4({ avgUpperLambda: 0.5, pairCount: 300, source: "test fixture" });
    const fast = view.rows.find((r) => r.ticker === "FAST")!;
    const flatFast = flat.rows.find((r) => r.ticker === "FAST")!;
    expect(view.usable).toBe(true);
    expect(fast.correlationHaircutPct).toBe(15);
    expect(fast.unifiedBandPct).toBeCloseTo(8.5, 2);
    expect(fast.unifiedBandPct).toBe(flatFast.unifiedBandPct);
    expect(fast.rebalanceDeltaRupees).toBeCloseTo(-51500, -2);

    expect(view.notes.some((n) => n.includes("measured, not proxied") && n.includes("λ_U = 0.5"))).toBe(true);
  });

  test("λ_U = 0.2 (near-independence) → 3 × 3.5 = 10.5pp: FAST 8.95 · SLOW 8.95 · CORE1 8.6 (all hand-derived)", () => {

    const view = k4({ avgUpperLambda: 0.2, pairCount: 250, source: "test fixture" });
    const fast = view.rows.find((r) => r.ticker === "FAST")!;
    const slow = view.rows.find((r) => r.ticker === "SLOW")!;
    const core1 = view.rows.find((r) => r.ticker === "CORE1")!;
    expect(fast.correlationHaircutPct).toBeCloseTo(10.5, 2);
    expect(fast.unifiedBandPct).toBeCloseTo(8.95, 2);
    expect(slow.unifiedBandPct).toBeCloseTo(8.95, 2);
    expect(core1.unifiedBandPct).toBeCloseTo(8.6, 2);

    expect(fast.unifiedBandPct!).toBeGreaterThan(flat.rows.find((r) => r.ticker === "FAST")!.unifiedBandPct!);
  });

  test("λ_U = 0.9 (comonotone crashes) → 3 × 7 = 21 → CAPPED at the existing 20pp → FAST 8.0", () => {

    const view = k4({ avgUpperLambda: 0.9, pairCount: 400, source: "test fixture" });
    const fast = view.rows.find((r) => r.ticker === "FAST")!;
    expect(fast.correlationHaircutPct).toBe(20);
    expect(fast.unifiedBandPct).toBeCloseTo(8.0, 2);
  });

  test("pairCount 199 < the copula engine's own 200 floor → REFUSED → the flat proxy stands, byte-identical + the refusal named", () => {
    const view = k4({ avgUpperLambda: 0.9, pairCount: 199, source: "test fixture" });
    const fast = view.rows.find((r) => r.ticker === "FAST")!;
    expect(fast.correlationHaircutPct).toBe(15);
    expect(fast.unifiedBandPct).toBeCloseTo(8.5, 2);
    expect(fast.unifiedBandPct).toBe(flat.rows.find((r) => r.ticker === "FAST")!.unifiedBandPct!);
    expect(view.notes.some((n) => n.includes("was supplied but refused"))).toBe(true);
  });

  test("junk λ_U (1.5 / −0.1 / null) → refused → the flat proxy stands, byte-identical", () => {
    for (const junkLambda of [1.5, -0.1, null]) {
      const view = k4({ avgUpperLambda: junkLambda, pairCount: 300, source: "test fixture" });
      const fast = view.rows.find((r) => r.ticker === "FAST")!;
      expect(fast.correlationHaircutPct).toBe(15);
      expect(fast.unifiedBandPct).toBeCloseTo(8.5, 2);
    }
  });

  test("ABSENT tailDependence → byte-identical full output with the flat-proxy run (no K4 note lines at all)", () => {
    const absent = buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000 });
    const nullTd = buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000, tailDependence: null });
    expect(JSON.stringify(nullTd)).toBe(JSON.stringify(absent));
    expect(absent.notes.some((n) => n.includes("measured, not proxied") || n.includes("was supplied but refused"))).toBe(false);

    const fast = absent.rows.find((r) => r.ticker === "FAST")!;
    expect(fast.rebalanceDeltaRupees).toBeCloseTo(-51500, -2);
    expect(fast.correlationHaircutPct).toBe(15);
    expect(absent.rows.find((r) => r.ticker === "CORE1")!.unifiedBandPct).toBeCloseTo(8.0, 2);
  });
});
