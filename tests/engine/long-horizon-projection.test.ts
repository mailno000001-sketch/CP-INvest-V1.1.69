import { describe, expect, test } from "bun:test";
import {
  projectStockLongHorizon,
  STOCK_LONG_HORIZON_DISCLAIMER,
  STOCK_LONG_HORIZON_YEARS,
  crossHorizonDirectionFlag,
  type StockLongHorizonInput,
} from "../../src/lib/engine/long-horizon-projection";

import { consensusAnchorOf, predictForward } from "../../src/lib/engine/forward-prediction";

const bare = (over: Partial<StockLongHorizonInput>): StockLongHorizonInput => ({
  ticker: "T",
  name: "Test Industries",
  price: 100,
  eps: 10,
  pe: 20,
  sectorMedianPe: 20,
  earningsCagrPct: null,
  revenueCagrPct: null,
  consensusGrowthPct: null,
  rocePct: null,
  dividendYieldPct: null,
  confidence: "MEDIUM",
  ...over,
});

const fade = bare({
  ticker: "FADE",
  price: 100,
  eps: 100,
  pe: 30,
  sectorMedianPe: 20,
  analogueMedianGrowthPct: 20,
  rocePct: 40,
  confidence: "HIGH",
});

describe("projectStockLongHorizon — the growth fade", () => {
  const out = projectStockLongHorizon(fade);

  test("usable, growthPath always 20 years (the full fade, for display)", () => {
    expect(out.usable).toBe(true);
    expect(out.insufficientReason).toBeNull();
    expect(out.growthPath).toHaveLength(20);
    out.growthPath.forEach((p, i) => expect(p.year).toBe(i + 1));
  });

  test("years 1..10 fade linearly: 18.8, 17.6, 16.4, 15.2, 14.0, 12.8, 11.6, 10.4, 9.2, 8.0", () => {
    const expected = [18.8, 17.6, 16.4, 15.2, 14.0, 12.8, 11.6, 10.4, 9.2, 8.0];
    expected.forEach((g, i) => {
      expect(out.growthPath[i].growthPct).toBeCloseTo(g, 9);
    });
  });

  test("years 11..20 stay flat at the terminal 8% (the excess is gone)", () => {
    for (let i = 10; i < 20; i++) {
      expect(out.growthPath[i].growthPct).toBeCloseTo(8, 9);
    }
  });

  test("baseGrowthPct=20 (analogue), terminalGrowthPct=8, exitPe=30 echoed", () => {
    expect(out.baseGrowthPct).toBeCloseTo(20, 9);
    expect(out.terminalGrowthPct).toBeCloseTo(8, 9);
    expect(out.exitPe).toBeCloseTo(30, 9);
  });

  test("the analogue source is stated in assumptions; the clamp is stated too", () => {
    expect(out.assumptions.some((a) => a.includes("from the analogue study"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("Terminal growth 8%/yr"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("fades linearly to zero by year 10"))).toBe(true);
  });

  test("g0 is clamped to [−10, +30]: an analogue median of 99 starts at 30", () => {
    const hot = projectStockLongHorizon(bare({ analogueMedianGrowthPct: 99 }));
    expect(hot.baseGrowthPct).toBeCloseTo(30, 9);
    expect(hot.assumptions.some((a) => a.includes("clamped"))).toBe(true);
    const cold = projectStockLongHorizon(bare({ analogueMedianGrowthPct: -40 }));
    expect(cold.baseGrowthPct).toBeCloseTo(-10, 9);
  });

  test("without an analogue, the blendGrowthBase composition sets g0 (earnings 60/revenue 40 × 60% + consensus 40%)", () => {
    const blended = projectStockLongHorizon(
      bare({ earningsCagrPct: 20, revenueCagrPct: 10, consensusGrowthPct: 10 })
    );

    expect(blended.baseGrowthPct).toBeCloseTo(13.6, 9);
    expect(blended.assumptions.some((a) => a.includes("same blend as the 12-month engine"))).toBe(true);
  });

  test("deterministic: same input → deep-equal output (generatedAt empty from the pure call)", () => {
    const again = projectStockLongHorizon(fade);
    expect(again).toEqual(out);
    expect(out.generatedAt).toBe("");
    expect(out.disclaimer).toBe(STOCK_LONG_HORIZON_DISCLAIMER);
  });
});

describe("projectStockLongHorizon — EPS product + exit-multiple fade", () => {
  const out = projectStockLongHorizon(fade);

  test("EPS_3 = 100 × 1.188 × 1.176 × 1.164 = 162.6210432 (the 2-year product inside it)", () => {
    expect(out.horizons.find((h) => h.years === 3)!.epsBase).toBeCloseTo(162.6210432, 6);
  });

  test("exit P/E fades 30 → 25 at year 5 → 20 at year 10 and stays at the median", () => {
    expect(out.horizons.find((h) => h.years === 5)!.exitPeUsed).toBeCloseTo(25, 9);
    expect(out.horizons.find((h) => h.years === 10)!.exitPeUsed).toBeCloseTo(20, 9);
    expect(out.horizons.find((h) => h.years === 15)!.exitPeUsed).toBeCloseTo(20, 9);
    expect(out.horizons.find((h) => h.years === 20)!.exitPeUsed).toBeCloseTo(20, 9);
  });

  test("PriceBase_t = EPS_t × pe_t exactly (year 5: EPS_5 × 25)", () => {
    const h5 = out.horizons.find((h) => h.years === 5)!;

    const eps5 = 100 * 1.188 * 1.176 * 1.164 * 1.152 * 1.14;
    expect(h5.epsBase).toBeCloseTo(eps5, 6);
    expect(h5.priceBase).toBeCloseTo(eps5 * 25, 6);
  });

  test("no sector median → the multiple stays flat and fadeNotes says that is generous", () => {
    const flatPe = projectStockLongHorizon(bare({ sectorMedianPe: null, analogueMedianGrowthPct: 12 }));
    expect(flatPe.usable).toBe(true);
    for (const h of flatPe.horizons) {
      expect(h.exitPeUsed).toBeCloseTo(20, 9);
    }
    expect(flatPe.fadeNotes.some((n) => n.includes("stays flat"))).toBe(true);
  });

  test("the horizon ladder is exactly [3, 5, 10, 15, 20]", () => {
    expect([...STOCK_LONG_HORIZON_YEARS]).toEqual([3, 5, 10, 15, 20]);
    expect(out.horizons.map((h) => h.years)).toEqual([3, 5, 10, 15, 20]);
  });
});

describe("projectStockLongHorizon — the humility floor + dividends", () => {
  test("t=20 (HIGH 0.15): max(0.15×√20 ≈ 0.6708, 0.08×20 = 1.6) = 1.6 → bear FLOORED AT 0 (never negative — a share is worth at least nothing)", () => {
    const out = projectStockLongHorizon(fade);
    const h20 = out.horizons.find((h) => h.years === 20)!;

    expect(h20.priceBear).toBe(0);
    expect(h20.priceBull / h20.priceBase).toBeCloseTo(1 + 1.6, 9);
  });

  test("t=5 (HIGH 0.15): the floor already rules — max(0.3354, 0.40) = 0.40", () => {
    const out = projectStockLongHorizon(fade);
    const h5 = out.horizons.find((h) => h.years === 5)!;
    expect(h5.priceBull / h5.priceBase).toBeCloseTo(1.4, 9);
    expect(h5.priceBear / h5.priceBase).toBeCloseTo(0.6, 9);
  });

  test("t=3 (MEDIUM 0.18): √t still rules — 0.18×√3 ≈ 0.3117691", () => {
    const out = projectStockLongHorizon(bare({ earningsCagrPct: 8, dividendYieldPct: 0 }));
    const h3 = out.horizons.find((h) => h.years === 3)!;
    expect(h3.priceBull / h3.priceBase - 1).toBeCloseTo(0.18 * Math.sqrt(3), 9);
    expect(h3.priceBear / h3.priceBase - 1).toBeCloseTo(-0.18 * Math.sqrt(3), 9);
  });

  test("the no-growth flat case: prices flat, multiple 1.0, 3y TR CAGR ≈ the dividend yield (unreinvested)", () => {
    const flat = projectStockLongHorizon(
      bare({
        price: 200, eps: 10, pe: 20, sectorMedianPe: 20,
        earningsCagrPct: 0, revenueCagrPct: 0, consensusGrowthPct: 0,
        dividendYieldPct: 4,
      })
    );
    expect(flat.usable).toBe(true);
    for (const h of flat.horizons) {
      expect(h.priceBase).toBeCloseTo(200, 6);
      expect(h.multipleBase).toBeCloseTo(1, 2);
    }
    const h3 = flat.horizons.find((h) => h.years === 3)!;

    expect(h3.totalReturnCagrBasePct).toBeCloseTo(3.8497, 3);

    expect(h3.totalReturnCagrBearPct).toBeLessThan(h3.totalReturnCagrBasePct);
    expect(h3.totalReturnCagrBullPct).toBeGreaterThan(h3.totalReturnCagrBasePct);
  });

  test("no dividend yield → pure price paths, stated in assumptions", () => {
    const out = projectStockLongHorizon(bare({ earningsCagrPct: 10, dividendYieldPct: null }));
    expect(out.assumptions.some((a) => a.includes("no yield stored"))).toBe(true);
  });
});

describe("projectStockLongHorizon — ROCE humility", () => {
  test("growth above ROCE → the plain-words fadeNote + one-tier band degradation (HIGH→MEDIUM)", () => {
    const out = projectStockLongHorizon(
      bare({ analogueMedianGrowthPct: 20, rocePct: 15, confidence: "HIGH" })
    );
    expect(out.fadeNotes.some((n) => n.includes("growth 20% outruns ROCE 15%"))).toBe(true);
    expect(out.fadeNotes.some((n) => n.includes("degraded HIGH → MEDIUM"))).toBe(true);

    const h3 = out.horizons.find((h) => h.years === 3)!;
    expect(h3.priceBull / h3.priceBase - 1).toBeCloseTo(0.18 * Math.sqrt(3), 9);
  });

  test("growth at or below ROCE → no degradation (HIGH bands stay 0.15)", () => {
    const ok = projectStockLongHorizon(
      bare({ analogueMedianGrowthPct: 15, rocePct: 15, confidence: "HIGH" })
    );
    expect(ok.fadeNotes.some((n) => n.includes("outruns"))).toBe(false);
    const h3 = ok.horizons.find((h) => h.years === 3)!;
    expect(h3.priceBull / h3.priceBase - 1).toBeCloseTo(0.15 * Math.sqrt(3), 9);
  });

  test("LOW degrades no further (stays LOW)", () => {
    const low = projectStockLongHorizon(
      bare({ analogueMedianGrowthPct: 20, rocePct: 5, confidence: "LOW" })
    );
    expect(low.fadeNotes.some((n) => n.includes("degraded LOW → LOW"))).toBe(true);
  });
});

describe("projectStockLongHorizon — honest refusals", () => {
  test("no positive EPS → refused with the story-not-projection reason, horizons empty", () => {
    const out = projectStockLongHorizon(bare({ eps: null, earningsCagrPct: 10 }));
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).toContain("no positive earnings base");
    expect(out.insufficientReason).toContain("a story, not a projection");
    expect(out.horizons).toEqual([]);
    expect(out.growthPath).toEqual([]);
    expect(out.baseGrowthPct).toBeNull();
  });

  test("zero/negative EPS is bad data, not a base → refused", () => {
    expect(projectStockLongHorizon(bare({ eps: 0, earningsCagrPct: 10 })).usable).toBe(false);
    expect(projectStockLongHorizon(bare({ eps: -5, earningsCagrPct: 10 })).usable).toBe(false);
  });

  test("no positive P/E → refused", () => {
    const out = projectStockLongHorizon(bare({ pe: null, earningsCagrPct: 10 }));
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).toContain("no positive P/E");
  });

  test("no positive price → refused (returns need the base)", () => {
    const out = projectStockLongHorizon(bare({ price: null, earningsCagrPct: 10 }));
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).toContain("no current price");
  });

  test("no growth basis at all (no CAGRs, no consensus, no analogue) → refused", () => {
    const out = projectStockLongHorizon(bare({}));
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).toContain("no growth basis");
    expect(out.insufficientReason).toContain("a story, not a projection");
  });

  test("a refusal still carries the disclaimer and the assumption line", () => {
    const out = projectStockLongHorizon(bare({ eps: null }));
    expect(out.disclaimer).toBe(STOCK_LONG_HORIZON_DISCLAIMER);
    expect(out.assumptions.some((a) => a.includes("Projection refused"))).toBe(true);
  });
});

describe("projectStockLongHorizon — FIX-E-7: the SAME Y1/Y2 consensus anchor as the 12-month engine", () => {

  const legs = {
    earningsCagrPct: 14,
    revenueCagrPct: 11,
    consensusY1: 10,
    consensusY2: 20,
  };

  test("Y1 10 / Y2 20 → the averaged anchor 15 → g0 = 0.6×12.8 + 0.4×15 = 13.68 — the SAME number the 12-month engine blends", () => {
    const out = projectStockLongHorizon(
      bare({
        earningsCagrPct: legs.earningsCagrPct,
        revenueCagrPct: legs.revenueCagrPct,
        consensusGrowthPct: legs.consensusY1,
        consensusGrowthY2Pct: legs.consensusY2,
      }),
    );
    expect(out.usable).toBe(true);
    expect(out.baseGrowthPct).toBeCloseTo(13.68, 9);
    expect(out.assumptions.some((a) => a.includes("the SAME two-year Y1+Y2-averaged consensus anchor the 12-month engine blends"))).toBe(true);

    const fwd = predictForward({
      ticker: "E7X",
      name: "E7 Cross Co",
      price: 100,
      earningsCagrPct: legs.earningsCagrPct,
      revenueCagrPct: legs.revenueCagrPct,
      rocePct: null,
      pe: null,
      sectorMedianPe: null,
      iiScore: null,
      qualityScore: null,
      orderMomentumPct: null,
      orderWins12m: null,
      scoreTrendPct: null,
      consensusForwardGrowthPct: legs.consensusY1,
      consensusGrowthY2Pct: legs.consensusY2,
    });
    expect(fwd.fundamentalsRatePct).toBeCloseTo(13.68, 9);
    expect(fwd.fundamentalsRatePct).toBeCloseTo(out.baseGrowthPct!, 9);
  });

  test("consensusAnchorOf itself: the per-year clamps fire before the average (500/-500 → 80/−60 → 10; null Y1 → null)", () => {
    expect(consensusAnchorOf(10, 20)).toBeCloseTo(15, 9);
    expect(consensusAnchorOf(500, -500)).toBeCloseTo(10, 9);
    expect(consensusAnchorOf(500, null)).toBeCloseTo(80, 9);
    expect(consensusAnchorOf(null, 20)).toBeNull();
    expect(consensusAnchorOf(10, null)).toBeCloseTo(10, 9);
  });

  test("Y2 absent → the single-year anchor stands (the pre-FIX-E math, unchanged by the sharing)", () => {
    const out = projectStockLongHorizon(
      bare({ earningsCagrPct: 14, revenueCagrPct: 11, consensusGrowthPct: 10 }),
    );
    expect(out.baseGrowthPct).toBeCloseTo(0.6 * 12.8 + 0.4 * 10, 9);
    expect(out.assumptions.some((a) => a.includes("two-year Y1+Y2-averaged"))).toBe(false);
  });

  test("BYTE-COMPAT: consensusGrowthY2Pct null/absent → deep-equal output (the optional-input identity)", () => {
    const plain = projectStockLongHorizon(bare({ earningsCagrPct: 14, revenueCagrPct: 11, consensusGrowthPct: 10 }));
    const nulls = projectStockLongHorizon(
      bare({ earningsCagrPct: 14, revenueCagrPct: 11, consensusGrowthPct: 10, consensusGrowthY2Pct: null }),
    );
    expect(nulls).toEqual(plain);
  });
});

describe("crossHorizonDirectionFlag — item 25 (hand-derived)", () => {
  test("both positive / both negative → agree, the note says so", () => {
    const a = crossHorizonDirectionFlag(12, 9);
    expect(a!.disagree).toBe(false);
    expect(a!.note).toContain("agree in direction");
    expect(a!.note).toContain("12");
    expect(a!.note).toContain("9");
    const b = crossHorizonDirectionFlag(-8, -6);
    expect(b!.disagree).toBe(false);
  });

  test("opposite non-zero signs → disagree, the OPPOSITE-directions wording", () => {
    const up = crossHorizonDirectionFlag(12, -6);
    expect(up!.disagree).toBe(true);
    expect(up!.note).toContain("OPPOSITE directions");
    expect(up!.note).toContain("one of them is wrong");
    const down = crossHorizonDirectionFlag(-8, 11);
    expect(down!.disagree).toBe(true);
    expect(down!.note).toContain("OPPOSITE directions");
  });

  test("null on either leg → null (never flagged on absence)", () => {
    expect(crossHorizonDirectionFlag(null, 5)).toBeNull();
    expect(crossHorizonDirectionFlag(5, null)).toBeNull();
    expect(crossHorizonDirectionFlag(null, null)).toBeNull();
  });

  test("junk (NaN / ±Infinity) degrades to null, never a fabricated flag", () => {
    expect(crossHorizonDirectionFlag(Number.NaN, 5)).toBeNull();
    expect(crossHorizonDirectionFlag(5, Number.POSITIVE_INFINITY)).toBeNull();
    expect(crossHorizonDirectionFlag(Number.NEGATIVE_INFINITY, 5)).toBeNull();
  });

  test("a FLAT call (0%) carries sign 0 → it disagrees with any directional view, and the note words the flat case honestly (never 'opposite')", () => {
    const flatVsDown = crossHorizonDirectionFlag(0, -5);
    expect(flatVsDown!.disagree).toBe(true);
    expect(flatVsDown!.note).toContain("not aligned");
    expect(flatVsDown!.note).toContain("one is flat");
    expect(flatVsDown!.note).not.toContain("OPPOSITE directions");
    const flatVsUp = crossHorizonDirectionFlag(0, 7);
    expect(flatVsUp!.disagree).toBe(true);
    expect(flatVsUp!.note).toContain("points up");
    const bothFlat = crossHorizonDirectionFlag(0, 0);
    expect(bothFlat!.disagree).toBe(false);
  });
});
