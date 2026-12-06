import { describe, expect, test } from "bun:test";
import {
  monthlyDrift,
  predictForward,
  projectFundForward,
  tiltCovarianceCap,
  type ForwardPredictionInput,
  type FundProjectionInput,
  type MonthPoint,
} from "../../src/lib/engine/forward-prediction";

import { ISOTONIC_MIN_SAMPLES } from "../../src/lib/engine/isotonic-calibration";

const DISCLAIMER =
  "Model estimate from the terminal's own engines — not investment advice, not a NAV/price guarantee.";

export const bare = (over: Partial<ForwardPredictionInput>): ForwardPredictionInput => ({
  ticker: "T",
  name: "Test Industries",
  price: null,
  earningsCagrPct: null,
  revenueCagrPct: null,
  rocePct: null,
  pe: null,
  sectorMedianPe: null,
  iiScore: null,
  qualityScore: null,
  orderMomentumPct: null,
  orderWins12m: null,
  scoreTrendPct: null,
  ...over,
});

export const fullStock = bare({
  ticker: "FULL",
  name: "Full Input Industries",
  price: 100,
  earningsCagrPct: 14,
  revenueCagrPct: 11,
  rocePct: 24.5,
  pe: 18,
  sectorMedianPe: 20,
  iiScore: 72,
  qualityScore: 68,
  orderMomentumPct: 9,
  orderWins12m: 3,
  scoreTrendPct: 8,
});

const fullStockAnnual =
  0.6 * 14 +
  0.4 * 11 +
  ((72 - 50) / 50) * 6 +
  ((68 - 50) / 50) * 4 +
  9 * 0.5 +
  8 * 0.1 +
  ((20 - 18) / 18) * 100 * 0.5;

const fullStockFastPct = 8 * 0.1;
const fullStockSlowPct = fullStockAnnual - fullStockFastPct;

function decayMonthPct(slowPct: number, fastPct: number, k: number): number {
  let cumulative = 1;
  for (let j = 1; j <= k; j++) {
    const monthAnnualPct = slowPct + fastPct * Math.pow(0.5, j / 6);
    cumulative *= 1 + (Math.pow(1 + monthAnnualPct / 100, 1 / 12) - 1);
  }
  return (cumulative - 1) * 100;
}

describe("predictForward — full input", () => {
  const out = predictForward(fullStock);

  test("usable, no insufficientReason, HIGH confidence (6/6 drivers, none contradictory)", () => {
    expect(out.usable).toBe(true);
    expect(out.insufficientReason).toBeNull();
    expect(out.confidence).toBe("HIGH");
    expect(out.generatedAt).toBe("");
  });

  test("always 12 month points, numbered 1..12 in order, when usable", () => {
    expect(out.months).toHaveLength(12);
    out.months.forEach((m: MonthPoint, i: number) => {
      expect(m.month as number).toBe(i + 1);
    });
  });

  test("basePct compounds monotonically month over month", () => {
    for (let i = 0; i < 11; i++) {
      expect(out.months[i + 1].basePct).toBeGreaterThan(out.months[i].basePct);
    }
  });

  test("month-12 basePct ≈ the documented annual rate within 0.5pp", () => {
    expect(out.months[11].basePct).toBeCloseTo(fullStockAnnual, 0);
  });

  test("bear < base < bull every month", () => {
    for (const m of out.months) {
      expect(m.bearPct).toBeLessThan(m.basePct);
      expect(m.basePct).toBeLessThan(m.bullPct);
    }
  });

  test("HIGH confidence narrows the annual band to ±15% (month-12 bull−bear ≈ 30)", () => {
    expect(out.months[11].bullPct - out.months[11].bearPct).toBeCloseTo(30, 4);
  });

  test("price fields = price × (1 + pct/100) within 1e-6, every month, all three paths", () => {
    for (const m of out.months) {
      expect(m.priceBear).toBeCloseTo(100 * (1 + m.bearPct / 100), 6);
      expect(m.priceBase).toBeCloseTo(100 * (1 + m.basePct / 100), 6);
      expect(m.priceBull).toBeCloseTo(100 * (1 + m.bullPct / 100), 6);
    }
  });

  test("fundamentalsRatePct = 60/40 kernel blend; valuationGapPct = (median−pe)/pe × 100", () => {
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 14 + 0.4 * 11, 6);
    expect(out.valuationGapPct).toBeCloseTo(((20 - 18) / 18) * 100, 2);
  });

  test("disclaimer is the exact fixed string", () => {
    expect(out.disclaimer).toBe(DISCLAIMER);
  });

  test("assumptions non-empty, cite numbers, and name the drivers", () => {
    expect(out.assumptions.length).toBeGreaterThan(0);
    expect(out.assumptions.some((a) => /\d/.test(a))).toBe(true);
    const joined = out.assumptions.join(" | ");
    expect(joined).toContain("Earnings CAGR");
    expect(joined).toContain("Earnings CAGR +14%/yr");
    expect(joined).toContain("P/E 18 vs sector median 20");
    expect(joined).toContain("Order momentum");
  });

  test("swing is bullish at the 2-month horizon (base ≈ +4.2% ≥ +4%)", () => {
    expect(out.swing).not.toBeNull();
    expect(out.swing?.direction).toBe("bullish");
    expect(out.swing?.horizonMonths).toBe(2);
  });
});

describe("predictForward — null degradation & honesty", () => {
  test("no price → price fields null, still usable, confidence unchanged (price is not a driver)", () => {
    const out = predictForward(bare({ ...fullStock, price: null }));
    expect(out.usable).toBe(true);
    expect(out.confidence).toBe("HIGH");
    for (const m of out.months) {
      expect(m.priceBear).toBeNull();
      expect(m.priceBase).toBeNull();
      expect(m.priceBull).toBeNull();
    }

    expect(out.months).toHaveLength(12);
    expect(out.months[11].basePct).toBeCloseTo(fullStockAnnual, 0);
  });

  test("no price → swing keeps direction but entryZone/target/stop/rrr are null (never fabricated)", () => {
    const out = predictForward(bare({ ...fullStock, price: null }));
    expect(out.swing).not.toBeNull();
    expect(out.swing?.direction).toBe("bullish");
    expect(out.swing?.entryZone).toBeNull();
    expect(out.swing?.targetPrice).toBeNull();
    expect(out.swing?.stopPrice).toBeNull();
    expect(out.swing?.riskRewardRatio).toBeNull();
  });

  test("price 0 (bad data) is treated as unavailable, not as a level", () => {
    const out = predictForward(bare({ price: 0, earningsCagrPct: 14 }));
    expect(out.usable).toBe(true);
    for (const m of out.months) {
      expect(m.priceBase).toBeNull();
    }
  });

  test("no growth inputs at all → usable=false + honest reason, empty months, null swing", () => {
    const out = predictForward(bare({ price: 100 }));
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).not.toBeNull();
    expect(out.insufficientReason).toContain("never fabricated");
    expect(out.months).toHaveLength(0);
    expect(out.swing).toBeNull();
    expect(out.fundamentalsRatePct).toBeNull();
    expect(out.confidence).toBe("LOW");
  });

  test("unusable stock still reports an observable P/E gap honestly", () => {
    const out = predictForward(bare({ price: 100, pe: 18, sectorMedianPe: 20 }));
    expect(out.usable).toBe(false);
    expect(out.valuationGapPct).toBeCloseTo(((20 - 18) / 18) * 100, 2);
  });

  test("every confidence tier is reachable: 1 driver LOW, 3 drivers MEDIUM, 6 drivers HIGH", () => {
    expect(predictForward(bare({ price: 100, earningsCagrPct: 14 })).confidence).toBe("LOW");
    expect(
      predictForward(
        bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11, iiScore: 72 })
      ).confidence
    ).toBe("MEDIUM");
    expect(predictForward(fullStock).confidence).toBe("HIGH");
  });

  test("contradictory growth (earnings up, revenue down) caps 6-driver HIGH → MEDIUM", () => {
    const out = predictForward(
      bare({ ...fullStock, earningsCagrPct: 15, revenueCagrPct: -8 })
    );
    expect(out.confidence).toBe("MEDIUM");
    expect(out.assumptions.join(" ")).toContain("opposite directions");
  });

  test("earnings CAGR 80 → fundamentals clamped to the +35 bound (month-12 follows)", () => {
    const out = predictForward(
      bare({ price: 100, earningsCagrPct: 80, revenueCagrPct: 80 })
    );
    expect(out.fundamentalsRatePct).toBe(35);
    expect(out.months[11].basePct).toBeCloseTo(35, 0);
    expect(out.assumptions.join(" ")).toContain("clamped");
  });

  test("earnings CAGR −40 → fundamentals clamped to the −25 bound", () => {
    const out = predictForward(bare({ price: 100, earningsCagrPct: -40 }));
    expect(out.fundamentalsRatePct).toBe(-25);
    expect(out.months[11].basePct).toBeCloseTo(-25, 0);
  });

  test("order momentum 100%/yr → contribution clamped to +15 (month-12 = 10 + 15, not 10 + 50)", () => {
    const out = predictForward(
      bare({ price: 100, earningsCagrPct: 10, revenueCagrPct: 10, orderMomentumPct: 100 })
    );
    expect(out.months[11].basePct).toBeCloseTo(25, 0);
  });

  test("valuation gap −90% → mean-reversion headwind clamped to −12 (month-12 = 10 − 12, not 10 − 45)", () => {
    const out = predictForward(
      bare({ price: 100, earningsCagrPct: 10, revenueCagrPct: 10, pe: 100, sectorMedianPe: 10 })
    );
    expect(out.valuationGapPct).toBeCloseTo(-90, 2);
    expect(out.months[11].basePct).toBeCloseTo(-2, 0);
  });

  test("missing scores/valuation/order degrade to LOW confidence and say so in assumptions", () => {
    const out = predictForward(bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11 }));
    expect(out.confidence).toBe("LOW");
    const joined = out.assumptions.join(" ");
    expect(joined).toContain("Missing inputs");
    expect(joined).toContain("order momentum");
  });
});

describe("predictForward — corporateActionTiltPct (task 25-a wiring)", () => {
  test("a moderate tilt adds exactly its value to the ANNUAL drift (1.5 → +1.5) — and the PATH applies it decaying (FIX-E-3)", () => {
    const out = predictForward(bare({ ...fullStock, corporateActionTiltPct: 1.5 }));
    expect(out.usable).toBe(true);

    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct + 1.5, 12), 6);

    expect(out.months[11].basePct).toBeLessThan(fullStockAnnual + 1.5);

    expect(out.months[0].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct + 1.5, 1), 6);
  });

  test("the tilt is clamped to ±2%/yr (buyback spree 50% → +2, rights flood −50% → −2) — each compounds decaying on the path", () => {
    const pos = predictForward(bare({ ...fullStock, corporateActionTiltPct: 50 }));
    expect(pos.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct + 2, 12), 6);
    const neg = predictForward(bare({ ...fullStock, corporateActionTiltPct: -50 }));
    expect(neg.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct - 2, 12), 6);
  });

  test("factorContributions carries the corporate-actions row with the exact contribution", () => {
    const out = predictForward(bare({ ...fullStock, corporateActionTiltPct: 1.5 }));
    const row = out.factorContributions.find((f) => f.factor === "Corporate actions — recent buybacks/dividends vs size");
    expect(row).toBeDefined();
    expect(row!.source).toBe("Corporate-actions tracker");
    expect(row!.contributionPct).toBeCloseTo(1.5, 6);
    expect(row!.note).toContain("1.5");

    expect(out.factorContributions.find((f) => f.factor === "Insiders — promoter net buying")).toBeDefined();
  });

  test("null tilt → no term, honest factor note, drift unchanged", () => {
    const withNull = predictForward(bare({ ...fullStock, corporateActionTiltPct: null }));
    const without = predictForward(bare({ ...fullStock }));
    expect(withNull.months[11].basePct).toBeCloseTo(without.months[11].basePct, 6);
    const row = withNull.factorContributions.find((f) => f.factor === "Corporate actions — recent buybacks/dividends vs size");
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBeNull();
    expect(row!.note).toContain("no tracked corporate actions");
  });

  test("the tilt counts as a driver input for confidence and is cited in assumptions", () => {

    const base = predictForward(bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11, iiScore: 72 }));
    const withTilt = predictForward(
      bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11, iiScore: 72, corporateActionTiltPct: 1 }),
    );
    expect(base.confidence).toBe("MEDIUM");
    expect(withTilt.confidence).toBe("MEDIUM");
    expect(withTilt.months[11].basePct).toBeCloseTo(base.months[11].basePct + 1, 0);
    expect(withTilt.assumptions.join(" ")).toContain("Corporate actions");
    expect(withTilt.assumptions.join(" ")).toContain("capped ±2%/yr");
  });

  test("NaN tilt degrades to null (no term), never propagates NaN", () => {
    const out = predictForward(bare({ ...fullStock, corporateActionTiltPct: Number.NaN }));
    const clean = predictForward(bare({ ...fullStock }));
    expect(out.months[11].basePct).toBeCloseTo(clean.months[11].basePct, 6);
    expect(Number.isFinite(out.months[11].basePct)).toBe(true);
  });
});

describe("predictForward \u2014 consensus forward-growth anchor (v4.19.0 / Batch 4)", () => {

  const histBlend = 0.6 * 14 + 0.4 * 11;

  test("consensus present \u2192 40% weight in the growth base (history keeps 60%)", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 20 });
    expect(out.usable).toBe(true);

    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * histBlend + 0.4 * 20, 6);

    expect(out.assumptions.some((a) => a.includes("Analyst consensus forward growth +20%/yr") && a.includes("40% weight"))).toBe(true);

    const rows = out.factorContributions.filter((r) => r.factor.startsWith("Growth base"));
    expect(rows.length).toBe(2);
    const hist = rows.find((r) => r.factor.includes("realized history"));
    const cons = rows.find((r) => r.factor.includes("analyst consensus forward growth"));
    expect(hist?.contributionPct).toBeCloseTo(histBlend * 0.6, 6);
    expect(cons?.contributionPct).toBeCloseTo(20 * 0.4, 6);
    expect((hist?.contributionPct ?? 0) + (cons?.contributionPct ?? 0)).toBeCloseTo(out.fundamentalsRatePct!, 6);
  });

  test("consensus absent \u2192 byte-identical old 60/40 behavior + honest null row", () => {
    const out = predictForward(fullStock);
    expect(out.fundamentalsRatePct).toBeCloseTo(histBlend, 6);
    const cons = out.factorContributions.find((r) => r.factor.includes("analyst consensus forward growth"));
    expect(cons?.contributionPct).toBeNull();
    expect(cons?.note).toContain("no consensus snapshot stored");

    expect(out.assumptions.some((a) => a.includes("Missing inputs") && a.includes("analyst consensus forward growth"))).toBe(true);
  });

  test("consensus-only (no CAGR history) \u2192 usable, LOW confidence, single-input note", () => {
    const out = predictForward(bare({ ticker: "CONONLY", price: 100, consensusForwardGrowthPct: 18 }));
    expect(out.usable).toBe(true);
    expect(out.fundamentalsRatePct).toBeCloseTo(18, 6);
    expect(out.confidence).toBe("LOW");
    expect(out.months.length).toBe(12);
    expect(out.assumptions.some((a) => a.includes("carries the growth base ALONE"))).toBe(true);
    const hist = out.factorContributions.find((r) => r.factor.includes("realized history"));
    const cons = out.factorContributions.find((r) => r.factor.includes("analyst consensus forward growth"));
    expect(hist?.contributionPct).toBeNull();
    expect(cons?.contributionPct).toBeCloseTo(18, 6);
  });

  test("ALL THREE growth inputs missing \u2192 refusal names all three (hard floor)", () => {
    const out = predictForward(bare({ ticker: "NONE", price: 100 }));
    expect(out.usable).toBe(false);
    expect(out.months.length).toBe(0);
    expect(out.insufficientReason).toContain("Earnings CAGR, revenue CAGR and the analyst consensus forward growth are all unavailable");
    expect(out.assumptions[0]).toContain("never fabricates a drift");
  });

  test("junk consensus (500%) \u2192 sanity-clamped to +80, blend then clamped to +35; parts stay honest", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 500 });

    expect(out.fundamentalsRatePct).toBe(35);
    expect(out.assumptions.some((a) => a.includes("clamped to +80%"))).toBe(true);
    const rows = out.factorContributions.filter((r) => r.factor.startsWith("Growth base"));
    const sum = rows.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(sum).toBeCloseTo(35, 1);
  });

  test("consensus contradicting realized earnings blocks HIGH confidence", () => {

    const contra = predictForward({ ...fullStock, consensusForwardGrowthPct: -10 });
    expect(contra.usable).toBe(true);

    expect(contra.confidence).toBe("MEDIUM");

    const agree = predictForward({ ...fullStock, consensusForwardGrowthPct: 15 });
    expect(agree.confidence).toBe("HIGH");
  });

  test("consensus counts as a driver input (18 flags now — v4.26.0 10-f added the market froth gauge; v4.22.0 added ownership trend + credit rating)", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 20 });
    expect(out.assumptions.some((a) => a.includes("/18 driver inputs present"))).toBe(true);
  });

  test("institutional trend +1.8pp → +1.8%/yr tilt, assumption + factor row + driver flag", () => {
    const out = predictForward({ ...fullStock, institutionalTrendPp: 1.8 });

    const base = predictForward({ ...fullStock });
    expect(out.fundamentalsRatePct).not.toBeNull();
    const outDrift = netAnnualDriftOf(out);
    const baseDrift = netAnnualDriftOf(base);
    expect(outDrift - baseDrift).toBeCloseTo(1.8, 6);
    expect(out.assumptions.some((a) => a.includes("Institutional ownership ACCUMULATING") && a.includes("1.8pp"))).toBe(true);
    const row = out.factorContributions.find((r) => r.factor.startsWith("Ownership — institutional"));
    expect(row?.contributionPct).toBeCloseTo(1.8, 6);
    expect(out.assumptions.some((a) => a.includes("/18 driver inputs present"))).toBe(true);
  });

  test("institutional trend clamps at ±2pp (a 9pp window stays 2)", () => {
    const out = predictForward({ ...fullStock, institutionalTrendPp: 9 });
    const base = predictForward({ ...fullStock });
    expect(netAnnualDriftOf(out) - netAnnualDriftOf(base)).toBeCloseTo(2, 6);
    expect(out.assumptions.some((a) => a.includes("Institutional ownership ACCUMULATING"))).toBe(true);
    const neg = predictForward({ ...fullStock, institutionalTrendPp: -7 });
    expect(netAnnualDriftOf(neg) - netAnnualDriftOf(base)).toBeCloseTo(-2, 6);
  });

  test("credit rating: DOWNGRADE −2, UPGRADE +1, clamped asymmetric [−2, +1]", () => {
    const base = predictForward({ ...fullStock });
    const down = predictForward({ ...fullStock, creditRatingTiltPct: -2 });
    expect(netAnnualDriftOf(down) - netAnnualDriftOf(base)).toBeCloseTo(-2, 6);
    expect(down.assumptions.some((a) => a.includes("Credit-rating action: recent DOWNGRADE"))).toBe(true);
    const up = predictForward({ ...fullStock, creditRatingTiltPct: 1 });
    expect(netAnnualDriftOf(up) - netAnnualDriftOf(base)).toBeCloseTo(1, 6);
    expect(up.assumptions.some((a) => a.includes("Credit-rating action: recent UPGRADE"))).toBe(true);

    const badRow = predictForward({ ...fullStock, creditRatingTiltPct: 5 });
    expect(netAnnualDriftOf(badRow) - netAnnualDriftOf(base)).toBeCloseTo(1, 6);
    const row = down.factorContributions.find((r) => r.factor.startsWith("Credit rating — agency action"));
    expect(row?.contributionPct).toBeCloseTo(-2, 6);
  });

  test("upcoming results within 21 days → EVENT-RISK note, shown NOT scored (no drift change)", () => {
    const base = predictForward({ ...fullStock });
    const withEvent = predictForward({ ...fullStock, nextResultsInDays: 9 });
    expect(netAnnualDriftOf(withEvent)).toBeCloseTo(netAnnualDriftOf(base), 9);
    expect(withEvent.assumptions.some((a) => a.includes("EVENT RISK: results expected within 9 day(s)"))).toBe(true);
    const row = withEvent.factorContributions.find((r) => r.factor.startsWith("Event risk — upcoming results"));
    expect(row).toBeDefined();
    expect(row?.contributionPct).toBeNull();
    expect(row?.note).toContain("SHOWN, NOT SCORED");

    const baseCount = base.assumptions.find((a) => a.includes("driver inputs present"));
    const evCount = withEvent.assumptions.find((a) => a.includes("driver inputs present"));
    expect(baseCount).toBe(evCount);
  });

  test("all three new inputs absent → honest null rows, no terms, no crash", () => {
    const out = predictForward({ ...fullStock });
    const own = out.factorContributions.find((r) => r.factor.startsWith("Ownership — institutional"));
    const cr = out.factorContributions.find((r) => r.factor.startsWith("Credit rating — agency action"));
    const ev = out.factorContributions.find((r) => r.factor.startsWith("Event risk — upcoming results"));
    expect(own?.contributionPct).toBeNull();
    expect(own?.note).toContain("fewer than 2 disclosing quarterly filings");
    expect(cr?.contributionPct).toBeNull();
    expect(cr?.note).toContain("no rating action on record");
    expect(ev?.contributionPct).toBeNull();
    expect(out.assumptions.some((a) => a.includes("Institutional ownership"))).toBe(false);
    expect(out.assumptions.some((a) => a.includes("Credit-rating action"))).toBe(false);
    expect(out.assumptions.some((a) => a.includes("EVENT RISK"))).toBe(false);
  });
});

function netAnnualDriftOf(out: ReturnType<typeof predictForward>): number {
  return out.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
}

describe("monthlyDrift", () => {
  test("monthlyDrift(12) ≈ (1.12)^(1/12) − 1 ≈ 0.9489% (within 1e-4)", () => {
    expect(monthlyDrift(12)).toBeCloseTo(Math.pow(1.12, 1 / 12) - 1, 4);
    expect(monthlyDrift(12)).toBeCloseTo(0.0094888, 4);
  });

  test("monthlyDrift(0) = 0 exactly", () => {
    expect(monthlyDrift(0)).toBe(0);
  });

  test("negative rates stay finite (base guarded above −99.9%/yr)", () => {
    expect(Number.isFinite(monthlyDrift(-100))).toBe(true);
    expect(monthlyDrift(-100)).toBeGreaterThan(-1);
    expect(monthlyDrift(-50)).toBeCloseTo(Math.pow(0.5, 1 / 12) - 1, 6);
  });
});

describe("predictForward — swing signal", () => {
  const bullish = bare({
    ticker: "SWB",
    name: "Swing Bull Industries",
    price: 100,
    earningsCagrPct: 25,
    revenueCagrPct: 20,
    pe: 15,
    sectorMedianPe: 20,
    iiScore: 75,
    qualityScore: 70,
    orderMomentumPct: 12,
    orderWins12m: 4,
  });

  test("strong inputs → bullish: target > price, stop < price, rrr > 0, entry zone brackets price", () => {
    const out = predictForward(bullish);
    const swing = out.swing;
    expect(swing).not.toBeNull();
    expect(swing?.direction).toBe("bullish");
    expect(swing?.horizonMonths).toBe(2);
    expect(swing?.targetPrice).not.toBeNull();
    expect(swing?.targetPrice as number).toBeGreaterThan(100);
    expect(swing?.stopPrice).not.toBeNull();
    expect(swing?.stopPrice as number).toBeLessThan(100);
    expect(swing?.riskRewardRatio).not.toBeNull();
    expect(swing?.riskRewardRatio as number).toBeGreaterThan(0);
    expect(swing?.entryZone).not.toBeNull();
    expect((swing?.entryZone as [number, number])[0]).toBeLessThan(100);
    expect((swing?.entryZone as [number, number])[1]).toBeGreaterThan(100);
    expect(swing?.expectedMovePct).toBeGreaterThan(4);
    expect(swing?.rationale.length).toBeGreaterThan(0);
    expect(swing?.rationale.some((r) => /\d/.test(r))).toBe(true);
  });

  test("neutral drift (price known) → direction neutral, no trade parameters", () => {
    const out = predictForward(bare({ price: 100, earningsCagrPct: 8, revenueCagrPct: 6 }));
    const swing = out.swing;
    expect(swing).not.toBeNull();
    expect(swing?.direction).toBe("neutral");
    expect(swing?.entryZone).toBeNull();
    expect(swing?.targetPrice).toBeNull();
    expect(swing?.stopPrice).toBeNull();
    expect(swing?.riskRewardRatio).toBeNull();
    expect(Math.abs(swing?.expectedMovePct as number)).toBeLessThan(4);
    expect(swing?.horizonMonths).toBe(3);
  });

  test("neutral drift with NO price → swing is null entirely", () => {
    const out = predictForward(bare({ earningsCagrPct: 8, revenueCagrPct: 6 }));
    expect(out.swing).toBeNull();
    expect(out.usable).toBe(true);
  });

  test("negative earnings + rich P/E → bearish: target < price, stop above price, rrr > 0", () => {
    const out = predictForward(
      bare({
        ticker: "SWBE",
        name: "Swing Bear Industries",
        price: 100,
        earningsCagrPct: -25,
        revenueCagrPct: -20,
        pe: 50,
        sectorMedianPe: 20,
        iiScore: 60,
        qualityScore: 60,
      })
    );
    const swing = out.swing;
    expect(swing).not.toBeNull();
    expect(swing?.direction).toBe("bearish");
    expect(swing?.targetPrice as number).toBeLessThan(100);
    expect(swing?.stopPrice as number).toBeGreaterThan(100);
    expect(swing?.riskRewardRatio as number).toBeGreaterThan(0);
  });

  test("LOW confidence widens the bands vs HIGH with the same growth inputs (48 vs 30 pp at month 12)", () => {
    const low = predictForward(bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11 }));
    const high = predictForward(fullStock);
    expect(low.confidence).toBe("LOW");
    expect(high.confidence).toBe("HIGH");
    const lowWidth = low.months[11].bullPct - low.months[11].bearPct;
    const highWidth = high.months[11].bullPct - high.months[11].bearPct;
    expect(lowWidth).toBeCloseTo(48, 4);
    expect(highWidth).toBeCloseTo(30, 4);
    expect(lowWidth).toBeGreaterThan(highWidth);
    expect(low.swing?.horizonMonths).toBe(3);
    expect(high.swing?.horizonMonths).toBe(2);
  });
});

describe("determinism — same input, deep-equal output (no clock, no randomness)", () => {
  test("predictForward(same input) twice → deep-equal", () => {
    expect(predictForward(fullStock)).toEqual(predictForward(fullStock));
    expect(predictForward(bare({ price: 100, earningsCagrPct: 14 }))).toEqual(
      predictForward(bare({ price: 100, earningsCagrPct: 14 }))
    );
  });

  test("projectFundForward(same input) twice → deep-equal", () => {
    const fund: FundProjectionInput = {
      fundName: "Example Growth Fund",
      category: "Equity — Large Cap",
      expenseRatioPct: 1.2,
      holdings: [
        { name: "Holding A", ticker: "HOLDA", weightPct: 40, expectedReturnPct: 15, valuationVerdict: "FAIR" },
        { name: "Holding B", ticker: "HOLDB", weightPct: 40, expectedReturnPct: 10, valuationVerdict: "CHEAP" },
        { name: "Holding C", ticker: "HOLDC", weightPct: 15, expectedReturnPct: null, valuationVerdict: null },
        { name: "Holding D", ticker: null, weightPct: 5, expectedReturnPct: null, valuationVerdict: null },
      ],
    };
    expect(projectFundForward(fund)).toEqual(projectFundForward(fund));
  });
});

describe("projectFundForward", () => {
  const fundFull: FundProjectionInput = {
    fundName: "Example Growth Fund",
    category: "Equity — Large Cap",
    expenseRatioPct: 1.2,
    holdings: [
      { name: "Holding A", ticker: "HOLDA", weightPct: 40, expectedReturnPct: 15, valuationVerdict: "FAIR" },
      { name: "Holding B", ticker: "HOLDB", weightPct: 40, expectedReturnPct: 10, valuationVerdict: "CHEAP" },
      { name: "Holding C", ticker: "HOLDC", weightPct: 15, expectedReturnPct: null, valuationVerdict: null },
      { name: "Holding D", ticker: null, weightPct: 5, expectedReturnPct: null, valuationVerdict: null },
    ],
  };

  test("coverage 80 + expense 1.2 → usable, conviction HIGH, month-12 base ≈ weighted − 1.2", () => {
    const out = projectFundForward(fundFull);
    expect(out.usable).toBe(true);
    expect(out.insufficientReason).toBeNull();
    expect(out.coveragePct).toBeCloseTo(80, 6);
    expect(out.conviction).toBe("HIGH");
    expect(out.months).toHaveLength(12);
    expect(out.months[11].basePct).toBeCloseTo(11.3, 0);
    expect(out.months[11].basePct).toBeCloseTo(11.3, 2);
    expect(out.generatedAt).toBe("");
  });

  test("v4.26.0 (10-f, E5): the fund-master consensus tilt is HALVED — +5 input moves the month-12 base by +2.5, with the stacking note", () => {
    const noTilt = projectFundForward(fundFull);
    const fullTilt = projectFundForward({ ...fundFull, consensusTiltPct: 5 });

    const delta = fullTilt.months[11].basePct - noTilt.months[11].basePct;
    expect(delta).toBeGreaterThan(2.2);
    expect(delta).toBeLessThan(2.9);
    expect(fullTilt.assumptions.join(" ")).toContain("halved");

    const clamped = projectFundForward({ ...fundFull, consensusTiltPct: 9 });
    expect(clamped.months[11].basePct - noTilt.months[11].basePct).toBeCloseTo(delta, 6);

    const cool = projectFundForward({ ...fundFull, consensusTiltPct: -5 });
    expect(cool.months[11].basePct - noTilt.months[11].basePct).toBeLessThan(-2.2);
  });

  test("bear < base < bull every month; months numbered 1..12", () => {
    const out = projectFundForward(fundFull);
    out.months.forEach((m, i) => {
      expect(m.month as number).toBe(i + 1);
      expect(m.bearPct).toBeLessThan(m.basePct);
      expect(m.basePct).toBeLessThan(m.bullPct);
    });
  });

  test("bands widen with the unknown share: ±(10 + 12×0.2) = ±12.4%/yr at coverage 80", () => {
    const out = projectFundForward(fundFull);
    expect(out.months[11].bullPct - out.months[11].bearPct).toBeCloseTo(24.8, 2);
  });

  test("assumptions non-empty, numeric, coverage-honest; disclaimer exact", () => {
    const out = projectFundForward(fundFull);
    expect(out.assumptions.length).toBeGreaterThan(0);
    expect(out.assumptions.some((a) => /\d/.test(a))).toBe(true);
    const joined = out.assumptions.join(" ");
    expect(joined).toContain("80%");
    expect(joined).toContain("Holding A");
    expect(joined).toContain("expense");
    expect(out.disclaimer).toBe(DISCLAIMER);
  });

  test("coverage 0 → usable=false with the honest per-stock-analysis reason", () => {
    const out = projectFundForward({
      fundName: "Opaque Fund",
      category: "Equity — Mid Cap",
      expenseRatioPct: 1.8,
      holdings: [
        { name: "X", ticker: null, weightPct: 60, expectedReturnPct: null, valuationVerdict: null },
        { name: "Y", ticker: null, weightPct: 40, expectedReturnPct: null, valuationVerdict: null },
      ],
    });
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).toContain("per-stock analysis");
    expect(out.insufficientReason).toContain("0%");
    expect(out.coveragePct).toBe(0);
    expect(out.conviction).toBe("LOW");
    expect(out.months).toHaveLength(0);
  });

  test("empty holdings → usable=false", () => {
    const out = projectFundForward({
      fundName: "Empty Fund",
      category: "Debt",
      expenseRatioPct: null,
      holdings: [],
    });
    expect(out.usable).toBe(false);
    expect(out.insufficientReason).not.toBeNull();
    expect(out.months).toHaveLength(0);
  });

  test("conviction mirrors coverage: 50 → MEDIUM, 25 → LOW (still usable above the 20% floor)", () => {
    const medium = projectFundForward({
      fundName: "Half Fund",
      category: "Equity",
      expenseRatioPct: 1,
      holdings: [
        { name: "A", ticker: "A", weightPct: 50, expectedReturnPct: 12, valuationVerdict: null },
        { name: "B", ticker: null, weightPct: 50, expectedReturnPct: null, valuationVerdict: null },
      ],
    });
    expect(medium.usable).toBe(true);
    expect(medium.conviction).toBe("MEDIUM");
    expect(medium.coveragePct).toBeCloseTo(50, 6);

    const low = projectFundForward({
      fundName: "Quarter Fund",
      category: "Equity",
      expenseRatioPct: 1,
      holdings: [
        { name: "A", ticker: "A", weightPct: 25, expectedReturnPct: 10, valuationVerdict: null },
        { name: "B", ticker: null, weightPct: 75, expectedReturnPct: null, valuationVerdict: null },
      ],
    });
    expect(low.usable).toBe(true);
    expect(low.conviction).toBe("LOW");
  });

  test("expense ratio null → 0 drag (stated in assumptions, never guessed silently)", () => {
    const out = projectFundForward({
      fundName: "No Expense Fund",
      category: "Equity",
      expenseRatioPct: null,
      holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 10, valuationVerdict: "FAIR" }],
    });
    expect(out.months[11].basePct).toBeCloseTo(10, 0);
    expect(out.assumptions.join(" ")).toContain("0 drag assumed");
  });

  test("non-positive weights are ignored by the kernel-weighted return", () => {
    const out = projectFundForward({
      fundName: "Junk Weight Fund",
      category: "Equity",
      expenseRatioPct: 0,
      holdings: [
        { name: "A", ticker: "A", weightPct: 50, expectedReturnPct: 10, valuationVerdict: null },
        { name: "junk", ticker: null, weightPct: -10, expectedReturnPct: 99, valuationVerdict: null },
        { name: "B", ticker: "B", weightPct: 50, expectedReturnPct: 20, valuationVerdict: null },
      ],
    });
    expect(out.coveragePct).toBeCloseTo(100, 6);
    expect(out.months[11].basePct).toBeCloseTo(15, 0);
  });
});

describe("projectFundForward — Wave K7: the optional regime-MC half-width", () => {
  const fundFull: FundProjectionInput = {
    fundName: "Example Growth Fund",
    category: "Equity — Large Cap",
    expenseRatioPct: 1.2,
    holdings: [
      { name: "Holding A", ticker: "HOLDA", weightPct: 40, expectedReturnPct: 15, valuationVerdict: "FAIR" },
      { name: "Holding B", ticker: "HOLDB", weightPct: 40, expectedReturnPct: 10, valuationVerdict: "CHEAP" },
      { name: "Holding C", ticker: "HOLDC", weightPct: 15, expectedReturnPct: null, valuationVerdict: null },
      { name: "Holding D", ticker: null, weightPct: 5, expectedReturnPct: null, valuationVerdict: null },
    ],
  };

  test("absent → the flat formula stands, byte-identical (spread 24.8 at coverage 80, no regime line)", () => {
    const absent = projectFundForward(fundFull);
    const nulled = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: null });
    expect(JSON.stringify(nulled)).toBe(JSON.stringify(absent));

    expect(absent.months[11].bullPct - absent.months[11].bearPct).toBeCloseTo(24.8, 2);
    expect(absent.assumptions.some((a) => a.includes("regime-switching Monte-Carlo"))).toBe(false);
  });

  test("present 16 → REPLACES the flat 12.4: month-12 half-width 16 (spread 32), √time-scaled at month 3 (spread 16)", () => {
    const out = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: 16 });
    expect(out.usable).toBe(true);

    const flat = projectFundForward(fundFull);
    expect(out.months[11].basePct).toBeCloseTo(flat.months[11].basePct, 9);

    expect(out.months[11].bullPct - out.months[11].bearPct).toBeCloseTo(32, 2);

    expect(out.months[2].bullPct - out.months[2].bearPct).toBeCloseTo(16, 2);

    expect(
      out.assumptions.some((a) => a.includes("regime-switching Monte-Carlo 1-year dispersion") && a.includes("REPLACING the flat")),
    ).toBe(true);
  });

  test("the rails: 30 → clamped DOWN to 25 (spread 50); 1 and 0 → clamped UP to the 2pp humility floor (spread 4)", () => {

    const hot = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: 30 });
    expect(hot.months[11].bullPct - hot.months[11].bearPct).toBeCloseTo(50, 2);

    const cold = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: 1 });
    expect(cold.months[11].bullPct - cold.months[11].bearPct).toBeCloseTo(4, 2);
    const zero = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: 0 });
    expect(zero.months[11].bullPct - zero.months[11].bearPct).toBeCloseTo(4, 2);
  });

  test("a narrower regime band NARROWS the flat formula's band (the two-way spirit at the 12-month view)", () => {

    const out = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: 8 });
    expect(out.months[11].bullPct - out.months[11].bearPct).toBeCloseTo(16, 2);
  });

  test("non-finite input → the flat formula stands (junk refused, never a guessed width)", () => {
    const junk = projectFundForward({ ...fundFull, regimeBandHalfWidthPct: Number.NaN });
    const flat = projectFundForward(fundFull);
    expect(junk.months[11].bullPct - junk.months[11].bearPct).toBeCloseTo(24.8, 2);
    expect(JSON.stringify(junk)).toBe(JSON.stringify(flat));
  });
});

describe("predictForward — driverOverrides (the what-if layer, Part B2)", () => {
  test("absent overrides / empty overrides / null-valued overrides → deep-equal with the plain call (byte-identical)", () => {
    const plain = predictForward(fullStock);
    expect(predictForward({ ...fullStock, driverOverrides: undefined })).toEqual(plain);
    expect(predictForward({ ...fullStock, driverOverrides: {} })).toEqual(plain);
    expect(predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: null, exitPe: null } })).toEqual(plain);
  });

  test("a growth override REPLACES the blended growth base (and every other term is untouched)", () => {
    const plain = predictForward(fullStock);
    const over = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: 20 } });
    expect(over.usable).toBe(true);
    expect(over.fundamentalsRatePct).toBeCloseTo(20, 9);
    expect(plain.fundamentalsRatePct).toBeCloseTo(12.8, 9);

    const overSlow = 20 + (fullStockAnnual - 12.8 - fullStockFastPct);
    expect(over.months[11].basePct).toBeCloseTo(decayMonthPct(overSlow, fullStockFastPct, 12), 6);
    expect(plain.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct, 12), 6);

    expect(over.assumptions.some((a) => a.startsWith("WHAT-IF: growth base overridden to +20%/yr (engine blend would be +12.8%/yr)"))).toBe(true);
  });

  test("a growth override is clamped to the engine's own [−25, +35] band: 99 → 35", () => {
    const over = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: 99 } });
    expect(over.fundamentalsRatePct).toBe(35);
    expect(over.assumptions.some((a) => a.includes("override +99% clamped to [−25, +35]"))).toBe(true);
    const under = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: -80 } });
    expect(under.fundamentalsRatePct).toBe(-25);
  });

  test("NaN / non-finite growth overrides are ignored (no override, honest)", () => {
    expect(predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: Number.NaN } }).fundamentalsRatePct).toBeCloseTo(12.8, 9);
    expect(predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: Number.POSITIVE_INFINITY } }).fundamentalsRatePct).toBeCloseTo(12.8, 9);
  });

  test("an exit-P/E override recomputes the valuation gap against the OVERRIDE multiple", () => {

    const plain = predictForward(fullStock);
    expect(plain.valuationGapPct).toBeCloseTo(((20 - 18) / 18) * 100, 2);

    const over = predictForward({ ...fullStock, driverOverrides: { exitPe: 22 } });
    expect(over.valuationGapPct).toBeCloseTo(((20 - 22) / 22) * 100, 2);
    expect(over.months[11].basePct).toBeLessThan(plain.months[11].basePct);
    expect(over.assumptions.some((a) => a.includes("WHAT-IF exit P/E 22") && a.includes("live P/E 18 not used"))).toBe(true);
  });

  test("a non-positive exit-P/E override is ignored (a multiple must be positive)", () => {
    const plain = predictForward(fullStock);
    expect(predictForward({ ...fullStock, driverOverrides: { exitPe: 0 } }).valuationGapPct).toBeCloseTo(plain.valuationGapPct!, 9);
    expect(predictForward({ ...fullStock, driverOverrides: { exitPe: -5 } }).valuationGapPct).toBeCloseTo(plain.valuationGapPct!, 9);
  });

  test("an exit-P/E override with NO sector median stays valuation-blind — stated, never forced", () => {
    const noMedian = bare({ ticker: "NOMED", price: 100, earningsCagrPct: 12, revenueCagrPct: 10, pe: 18, sectorMedianPe: null });
    const over = predictForward({ ...noMedian, driverOverrides: { exitPe: 30 } });
    expect(over.usable).toBe(true);
    expect(over.valuationGapPct).toBeNull();
    expect(over.assumptions.some((a) => a.includes("the valuation term stays absent"))).toBe(true);
  });

  test("under a growth override the factor table shows the override as the growth driver (the engine split is not scored)", () => {
    const over = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: 20 } });
    const rows = over.factorContributions;
    const growthRow = rows.find((r) => r.factor.includes("WHAT-IF override"))!;
    expect(growthRow).toBeDefined();
    expect(growthRow.contributionPct).toBeCloseTo(20, 9);
    expect(growthRow.note).toContain("engine blend would be +12.8%/yr");
    const consRow = rows.find((r) => r.factor === "Growth base — analyst consensus forward growth")!;
    expect(consRow.contributionPct).toBeNull();
    expect(consRow.note).toContain("not used");
  });

  test("an exit-P/E override relabels the valuation row (user's multiple, engine's quoted)", () => {
    const over = predictForward({ ...fullStock, driverOverrides: { exitPe: 22 } });
    const valRow = over.factorContributions.find((r) => r.factor.includes("WHAT-IF exit P/E"))!;
    expect(valRow).toBeDefined();
    expect(valRow.note).toContain("(user)");
  });

  test("a growth override also serves as a stated basis when the engine's own growth inputs are ALL missing", () => {
    const empty = bare({ ticker: "BARE", price: 100 });
    expect(predictForward(empty).usable).toBe(false);
    const over = predictForward({ ...empty, driverOverrides: { fundamentalsRatePct: 12 } });
    expect(over.usable).toBe(true);
    expect(over.confidence).toBe("LOW");
    expect(over.assumptions.some((a) => a.startsWith("WHAT-IF: growth base overridden"))).toBe(true);
  });

  test("both overrides together compound (growth 20 + exit P/E 22)", () => {
    const over = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: 20, exitPe: 22 } });
    expect(over.fundamentalsRatePct).toBeCloseTo(20, 9);
    expect(over.valuationGapPct).toBeCloseTo(((20 - 22) / 22) * 100, 2);
    expect(over.assumptions.some((a) => a.startsWith("WHAT-IF: growth base overridden"))).toBe(true);
    expect(over.assumptions.some((a) => a.includes("WHAT-IF exit P/E 22"))).toBe(true);
  });
});

describe("predictForward — learnedWeights (the self-learning layer, Part D2)", () => {
  const MOMENTUM = "Momentum — 12-1 + relative strength + 52w-high + volume";
  const INSIDERS = "Insiders — promoter net buying";
  const weightedInput = bare({
    ...fullStock,
    momentumScore: 68,
    insiderNetPct: 0.6,
  });
  const weights: Record<string, number> = { [MOMENTUM]: 1.12, [INSIDERS]: 0.9 };

  test("absent learnedWeights → byte-identical output (the identity guarantee)", () => {
    const plain = predictForward(weightedInput);
    const absent = predictForward({ ...weightedInput, learnedWeights: undefined });
    expect(JSON.stringify(absent)).toBe(JSON.stringify(plain));
  });

  test("a known weight set scales exactly the weighted rows and re-sums the table into the drift", () => {
    const plain = predictForward(weightedInput);
    const weighted = predictForward({ ...weightedInput, learnedWeights: weights });
    expect(weighted.usable).toBe(true);
    const pm = plain.factorContributions.find((r) => r.factor === MOMENTUM)!;
    const pi = plain.factorContributions.find((r) => r.factor === INSIDERS)!;
    const wm = weighted.factorContributions.find((r) => r.factor === MOMENTUM)!;
    const wi = weighted.factorContributions.find((r) => r.factor === INSIDERS)!;
    expect(wm.contributionPct).toBeCloseTo(pm.contributionPct! * 1.12, 9);
    expect(wi.contributionPct).toBeCloseTo(pi.contributionPct! * 0.9, 9);

    const plainVal = plain.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!;
    const weightedVal = weighted.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!;
    expect(weightedVal.contributionPct).toBe(plainVal.contributionPct);

    const fastW = ((68 - 50) / 50) * 4 * 1.12 + 0.6 * 0.9 + 8 * 0.1;
    const driftW = fullStockAnnual + ((68 - 50) / 50) * 4 * 1.12 + 0.6 * 0.9;
    expect(weighted.months[11].basePct).toBeCloseTo(decayMonthPct(driftW - fastW, fastW, 12), 9);

    expect(weighted.months[11].basePct).not.toBeCloseTo(plain.months[11].basePct, 6);
  });

  test("the weighted rows carry the ' · learned ×w' note and assumptions name every weight — never silent", () => {
    const weighted = predictForward({ ...weightedInput, learnedWeights: weights });
    expect(weighted.factorContributions.find((r) => r.factor === MOMENTUM)!.note).toContain("· learned ×1.12");
    expect(weighted.factorContributions.find((r) => r.factor === INSIDERS)!.note).toContain("· learned ×0.90");
    const note = weighted.assumptions.find((a) => a.startsWith("Learned weights applied"))!;
    expect(note).toBeDefined();
    expect(note).toContain("Momentum ×1.12");
    expect(note).toContain("Insiders ×0.90");
    expect(note).toContain("[0.50, 1.50]");
  });

  test("the engine's measured growth base stays UNSCALED (the weighting lives in the table)", () => {
    const plain = predictForward(weightedInput);
    const weighted = predictForward({ ...weightedInput, learnedWeights: { "Growth base — earnings + revenue CAGR (realized history)": 1.2 } });
    expect(weighted.fundamentalsRatePct).toBe(plain.fundamentalsRatePct);

    const wg = weighted.factorContributions.find((r) => r.factor === "Growth base — earnings + revenue CAGR (realized history)")!;
    const pg = plain.factorContributions.find((r) => r.factor === "Growth base — earnings + revenue CAGR (realized history)")!;
    expect(wg.contributionPct).toBeCloseTo(pg.contributionPct! * 1.2, 9);
    expect(wg.note).toContain("· learned ×1.20");
  });

  test("a WHAT-IF override and learned weights coexist: the override row's WHAT-IF key stays weight 1.0", () => {
    const over = predictForward({ ...weightedInput, driverOverrides: { fundamentalsRatePct: 20 }, learnedWeights: weights });
    const whatIfRow = over.factorContributions.find((r) => r.factor === "Growth base — WHAT-IF override (user's assumption)")!;
    expect(whatIfRow).toBeDefined();

    expect(whatIfRow.note).not.toContain("learned");
    expect(over.fundamentalsRatePct).toBe(20);
  });

  test("a weight set with nothing ≠ 1.0 states it honestly (no fake adjustment)", () => {
    const weighted = predictForward({ ...weightedInput, learnedWeights: { "Some absent factor": 1 } });
    expect(weighted.assumptions.some((a) => a.includes("no driver's weight currently differs from 1.0"))).toBe(true);
  });
});

describe("predictForward — the prediction-protection layer (10-a)", () => {
  test("all protection inputs absent/null → byte-identical output, no detail fields (the identity)", () => {
    const plain = predictForward(fullStock);
    const nulls = predictForward({
      ...fullStock,
      tripwireTriggeredCount: null,
      tripwirePledgeTriggered: null,
      honestyGrade: null,
      disagreementVerdict: null,
      earningsVolatilityPct: null,
      niftyRealizedVolPct: null,
      liquidityTier: null,
      daysToNextResults: null,
    });
    expect(JSON.stringify(nulls)).toBe(JSON.stringify(plain));
    expect(plain.tripwireLock).toBeUndefined();
    expect(plain.bandComposition).toBeUndefined();
    expect(plain.liquidityTier).toBeUndefined();
    expect(plain.assumptions.some((a) => a.includes("TRIPWIRE LOCK"))).toBe(false);
    expect(plain.assumptions.some((a) => a.startsWith("Band composition"))).toBe(false);
    expect(plain.assumptions.some((a) => a.startsWith("Liquidity tier"))).toBe(false);
  });

  test("3 triggered breakers → upside capped at 0%/yr, confidence LOW, locked detail + note", () => {
    const base = predictForward(fullStock);
    expect(base.months[11].basePct).toBeGreaterThan(0);
    const locked = predictForward({ ...fullStock, tripwireTriggeredCount: 3 });
    expect(locked.usable).toBe(true);
    expect(locked.months[11].basePct).toBeLessThanOrEqual(0);
    expect(locked.confidence).toBe("LOW");
    expect(locked.tripwireLock).toBeDefined();
    expect(locked.tripwireLock!.locked).toBe(true);
    expect(locked.tripwireLock!.triggeredCount).toBe(3);
    expect(locked.tripwireLock!.reason).toContain("TRIPWIRE LOCK: 3 triggered thesis breakers (pledge counts double)");
    expect(locked.tripwireLock!.reason).toContain("upside capped at 0%");
    expect(locked.assumptions.some((a) => a.startsWith("TRIPWIRE LOCK: 3 triggered thesis breakers"))).toBe(true);

    expect(locked.assumptions.some((a) => a.includes("TRIPWIRE LOCK: the thesis is broken, confidence forced LOW"))).toBe(true);

    const weighted = predictForward({
      ...fullStock,
      momentumScore: 68,
      learnedWeights: { "Momentum — 12-1 + relative strength + 52w-high + volume": 1.2 },
      tripwireTriggeredCount: 2,
    });
    expect(weighted.months[11].basePct).toBeLessThanOrEqual(0);
    expect(weighted.tripwireLock!.locked).toBe(true);
  });

  test("a triggered promoter pledge ALONE locks (counts double: 1 breaker + pledge = 2)", () => {
    const locked = predictForward({ ...fullStock, tripwireTriggeredCount: 1, tripwirePledgeTriggered: true });
    expect(locked.months[11].basePct).toBeLessThanOrEqual(0);
    expect(locked.confidence).toBe("LOW");
    expect(locked.tripwireLock!.locked).toBe(true);
    expect(locked.tripwireLock!.triggeredCount).toBe(2);

    const pledgeOnly = predictForward({ ...fullStock, tripwirePledgeTriggered: true });
    expect(pledgeOnly.tripwireLock!.locked).toBe(true);
  });

  test("1 triggered breaker does NOT lock — the path is unchanged, detail says not-locked", () => {
    const base = predictForward(fullStock);
    const one = predictForward({ ...fullStock, tripwireTriggeredCount: 1, tripwirePledgeTriggered: false });
    expect(one.months[11].basePct).toBeCloseTo(base.months[11].basePct, 9);
    expect(one.confidence).toBe(base.confidence);
    expect(one.assumptions.some((a) => a.includes("TRIPWIRE LOCK"))).toBe(false);
    expect(one.tripwireLock).toBeDefined();
    expect(one.tripwireLock!.locked).toBe(false);
    expect(one.tripwireLock!.triggeredCount).toBe(1);
    expect(one.tripwireLock!.reason).toContain("below the 2-breaker lock threshold");
  });

  test("the lock never fires without tripwire inputs (byte-compat on the drift)", () => {
    const base = predictForward(fullStock);
    const noInputs = predictForward({ ...fullStock });
    expect(noInputs.months[11].basePct).toBeCloseTo(base.months[11].basePct, 12);
    expect(noInputs.tripwireLock).toBeUndefined();
  });

  test("honestyGrade C downgrades the confidence and widens the band (bandComposition detail)", () => {
    const base = predictForward(fullStock);
    const graded = predictForward({ ...fullStock, honestyGrade: "C" });
    expect(graded.confidence).toBe("MEDIUM");
    expect(graded.bandComposition).toBeDefined();
    expect(graded.bandComposition!.baseHalfWidthPct).toBe(18);
    expect(graded.bandComposition!.effectiveConfidence).toBe("MEDIUM");
    expect(graded.bandComposition!.finalHalfWidthPct).toBeCloseTo(22.5, 9);
    expect(graded.bandComposition!.multipliers.map((m) => m.reason)).toEqual(["Data grade C"]);

    const width = graded.months[11].bullPct - graded.months[11].bearPct;
    expect(width).toBeCloseTo(45, 4);
    expect(width).toBeGreaterThan(base.months[11].bullPct - base.months[11].bearPct);

    expect(graded.assumptions.some((a) => a.startsWith("Band composition: base ±18%/yr (MEDIUM tier) · Data grade C ×1.25"))).toBe(true);
    expect(graded.assumptions.some((a) => a.includes("downgraded the confidence one notch (HIGH → MEDIUM)"))).toBe(true);
    expect(graded.assumptions.some((a) => a.includes("downgraded from HIGH by the honesty overlays"))).toBe(true);
  });

  test("liquidityTier micro → band ×1.3, detail.liquidityTier echo + the sizing note (E4)", () => {
    const out = predictForward({ ...fullStock, liquidityTier: "micro" });
    expect(out.bandComposition!.baseHalfWidthPct).toBe(15);
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(19.5, 9);
    expect(out.liquidityTier).toBe("micro");
    expect(out.assumptions.some((a) => a.startsWith("Liquidity tier MICRO — wide bands; size any position small"))).toBe(true);

    const large = predictForward({ ...fullStock, liquidityTier: "large" });
    expect(large.liquidityTier).toBe("large");
    expect(large.bandComposition!.multipliers).toHaveLength(0);
    expect(large.bandComposition!.finalHalfWidthPct).toBe(15);
    expect(large.assumptions.some((a) => a.startsWith("Liquidity tier"))).toBe(false);
  });

  test("daysToNextResults ≤ 42 widens the band (event risk); 43 does not", () => {
    const soon = predictForward({ ...fullStock, daysToNextResults: 21 });
    expect(soon.bandComposition!.finalHalfWidthPct).toBeCloseTo(19.5, 9);
    expect(soon.bandComposition!.multipliers[0]?.reason).toBe("Results in 3 weeks");
    const far = predictForward({ ...fullStock, daysToNextResults: 43 });
    expect(far.bandComposition!.multipliers).toHaveLength(0);
    expect(far.bandComposition!.finalHalfWidthPct).toBe(15);
  });

  test("every uncertainty input stacks through the ONE band system (B5 + C4 together)", () => {
    const stacked = predictForward({
      ...fullStock,
      earningsVolatilityPct: 10,
      niftyRealizedVolPct: 25,
      liquidityTier: "small",
    });

    expect(stacked.bandComposition!.finalHalfWidthPct).toBeCloseTo(23.8, 9);
    expect(stacked.bandComposition!.multipliers.map((m) => m.reason)).toEqual([
      "Earnings volatility 10%",
      "Market volatility regime elevated",
      "Smallcap liquidity",
    ]);

    const base = predictForward(fullStock);
    expect(stacked.swing!.entryZone![1] - stacked.swing!.entryZone![0]).toBeGreaterThan(
      base.swing!.entryZone![1] - base.swing!.entryZone![0],
    );
  });

  test("a WHAT-IF recompute cannot escape the protections — the lock rides along (the rawInput echo path)", () => {

    const scenario = predictForward({
      ...fullStock,
      tripwireTriggeredCount: 3,
      driverOverrides: { fundamentalsRatePct: 30 },
    });
    expect(scenario.fundamentalsRatePct).toBe(30);
    expect(scenario.months[11].basePct).toBeLessThanOrEqual(0);
    expect(scenario.tripwireLock!.locked).toBe(true);
    expect(scenario.confidence).toBe("LOW");
  });
});

describe("predictForward — the event & expectations loops (10-b)", () => {

  test("all loop inputs absent/null → byte-identical output, no detail fields, no new factor rows (the identity)", () => {
    const plain = predictForward(fullStock);
    const nulls = predictForward({
      ...fullStock,
      eventBaseRates: null,
      impliedGrowthPct: null,
      peadLastSueZ: null,
    });
    expect(JSON.stringify(nulls)).toBe(JSON.stringify(plain));
    expect(plain.eventTiltCalibration).toBeUndefined();
    expect(plain.expectationsGap).toBeUndefined();
    expect(plain.peadEffect).toBeUndefined();

    const factors = plain.factorContributions.map((r) => r.factor);
    expect(factors).not.toContain("Expectations gap (reverse-DCF)");
    expect(factors).not.toContain("Post-earnings drift (PEAD)");
    expect(plain.assumptions.some((a) => a.startsWith("EXPECTATIONS GAP"))).toBe(false);
    expect(plain.assumptions.some((a) => a.includes("event risk, bands widened"))).toBe(false);
  });

  test("the insider-buy base rate calibrates the ±4 cap: net buying 10% with {+1.2, n=18} → capped at 2.67 (was 4)", () => {
    const legacy = predictForward({ ...fullStock, insiderNetPct: 10 });
    expect(legacy.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBe(4);
    const calibrated = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: 1.2, n: 18 } },
    });

    const row = calibrated.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row!.contributionPct).toBe(2.67);
    expect(calibrated.months[11].basePct).toBeLessThan(legacy.months[11].basePct);

    expect(calibrated.eventTiltCalibration).toHaveLength(1);
    expect(calibrated.eventTiltCalibration![0]).toMatchObject({
      kind: "insider-buy",
      priorPct: 4,
      tiltPct: 2.67,
      n: 18,
      weight: 0.47,
    });
    expect(calibrated.eventTiltCalibration![0].note).toBe("insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)");

    expect(calibrated.assumptions.some((a) => a.includes("insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)"))).toBe(true);
    expect(row!.note).toContain("calibrated: insider-buy tilt +4.0 → +2.7");
  });

  test("the insider-SELL base rate calibrates the sell side: net selling 10% with {−0.5, n=18} → capped at −2.34", () => {
    const calibrated = predictForward({
      ...fullStock,
      insiderNetPct: -10,
      eventBaseRates: { insiderSell: { medianExcess90dPct: -0.5, n: 18 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row!.contributionPct).toBe(-2.34);
    expect(calibrated.eventTiltCalibration![0]).toMatchObject({ kind: "insider-sell", priorPct: -4, tiltPct: -2.34 });
  });

  test("a 40+ event record may FLIP the hand-set direction: net buying 10% with {−6, n=50} → the measured level −3.14", () => {
    const calibrated = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: -6, n: 50 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row!.contributionPct).toBe(-3.14);
    expect(calibrated.eventTiltCalibration![0].tiltPct).toBe(-3.14);
  });

  test("below 40 events the sign gate holds: net buying 10% with {−6, n=30} → 0, never a flipped sell signal", () => {
    const calibrated = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: -6, n: 30 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row!.contributionPct).toBe(0);
  });

  test("a small sample barely moves the constant: net buying 10% with {−8, n=1} → 3.52 (w = 1/21)", () => {
    const calibrated = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: -8, n: 1 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row!.contributionPct).toBe(3.52);
  });

  test("the corporate-action base rate calibrates the ±2 cap: returning 5% with {+1.0, n=20} → capped at 1.5", () => {
    const legacy = predictForward({ ...fullStock, corporateActionTiltPct: 5 });
    expect(legacy.factorContributions.find((r) => r.factor === "Corporate actions — recent buybacks/dividends vs size")!.contributionPct).toBe(2);
    const calibrated = predictForward({
      ...fullStock,
      corporateActionTiltPct: 5,
      eventBaseRates: { corporateAction: { medianExcess90dPct: 1, n: 20 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Corporate actions — recent buybacks/dividends vs size")!;
    expect(row!.contributionPct).toBe(1.5);
    expect(calibrated.eventTiltCalibration![0]).toMatchObject({ kind: "corporate-action", priorPct: 2, tiltPct: 1.5, n: 20, weight: 0.5 });
    expect(row!.note).toContain("capped ±1.5");
  });

  test("the order-win base rate calibrates the 0.5 coefficient: momentum 20%/yr with {+0.3, n=20} → ×0.4 → 8 (was 10)", () => {
    const legacy = predictForward({ ...fullStock, orderMomentumPct: 20 });
    expect(legacy.factorContributions.find((r) => r.factor === "Orders — tracked order wins")!.contributionPct).toBe(10);
    const calibrated = predictForward({
      ...fullStock,
      orderMomentumPct: 20,
      eventBaseRates: { orderWin: { medianExcess90dPct: 0.3, n: 20 } },
    });
    const row = calibrated.factorContributions.find((r) => r.factor === "Orders — tracked order wins")!;
    expect(row!.contributionPct).toBe(8);
    expect(calibrated.eventTiltCalibration![0]).toMatchObject({ kind: "order-win", priorPct: 0.5, tiltPct: 0.4, n: 20 });
    expect(calibrated.assumptions.some((a) => a.includes("× 0.4 weight"))).toBe(true);
    expect(calibrated.assumptions.some((a) => a.includes("coefficient calibrated: order-win tilt +0.5 → +0.4 (20 events, weight 0.50)"))).toBe(true);
  });

  test("base rates for kinds with NO term present are ignored (no insider data → no insider calibration row)", () => {
    const calibrated = predictForward({
      ...fullStock,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: 1.2, n: 18 } },
    });
    expect(calibrated.eventTiltCalibration).toBeUndefined();
    expect(JSON.stringify(calibrated)).toBe(JSON.stringify(predictForward(fullStock)));
  });

  test("implied growth + the consensus anchor → the gap factor row (−2%/yr) + detail + the ≥5pp assumption note", () => {
    const noGap = predictForward({ ...fullStock, consensusForwardGrowthPct: 12 });
    const withGap = predictForward({ ...fullStock, consensusForwardGrowthPct: 12, impliedGrowthPct: 20 });

    const row = withGap.factorContributions.find((r) => r.factor === "Expectations gap (reverse-DCF)")!;
    expect(row).toBeDefined();
    expect(row.contributionPct).toBe(-2);
    expect(row.note).toContain("price implies 20%/yr vs consensus 12%/yr");
    expect(row.note).toContain("MARKET PRICED FOR MORE — headwind");

    expect(withGap.expectationsGap).toEqual({ gapPct: 8, tiltPct: -2, label: "MARKET PRICED FOR MORE — headwind" });
    expect(withGap.assumptions.some((a) => a.startsWith("EXPECTATIONS GAP +8pp"))).toBe(true);

    expect(withGap.months[11].basePct).toBeLessThan(noGap.months[11].basePct);

    expect(noGap.factorContributions.some((r) => r.factor === "Expectations gap (reverse-DCF)")).toBe(false);
    expect(noGap.expectationsGap).toBeUndefined();
  });

  test("a |gap| < 5 stays balanced with NO assumption note (the note fires at the threshold)", () => {
    const withGap = predictForward({ ...fullStock, consensusForwardGrowthPct: 12, impliedGrowthPct: 14 });
    expect(withGap.expectationsGap).toEqual({ gapPct: 2, tiltPct: -0.5, label: "EXPECTATIONS ROUGHLY BALANCED" });
    expect(withGap.assumptions.some((a) => a.startsWith("EXPECTATIONS GAP"))).toBe(false);
    expect(withGap.factorContributions.find((r) => r.factor === "Expectations gap (reverse-DCF)")!.contributionPct).toBe(-0.5);
  });

  test("implied growth without a consensus anchor → the row appears NOT SCORED (the gap needs both legs)", () => {
    const withGap = predictForward({ ...fullStock, impliedGrowthPct: 20 });
    const row = withGap.factorContributions.find((r) => r.factor === "Expectations gap (reverse-DCF)")!;
    expect(row.contributionPct).toBeNull();
    expect(row.note).toContain("no consensus anchor stored — the gap needs both legs");
    expect(withGap.expectationsGap).toBeUndefined();
    expect(withGap.months[11].basePct).toBeCloseTo(predictForward(fullStock).months[11].basePct, 9);
  });

  test("results in 12 days + SUE +1.8σ → the PEAD drift row (+0.9) + detail + BOTH notes", () => {
    const legacy = predictForward(fullStock);
    const withPead = predictForward({ ...fullStock, daysToNextResults: 12, peadLastSueZ: 1.8 });
    const row = withPead.factorContributions.find((r) => r.factor === "Post-earnings drift (PEAD)")!;
    expect(row).toBeDefined();
    expect(row.contributionPct).toBe(0.9);
    expect(row.note).toContain("last quarterly surprise +1.8σ");
    expect(withPead.peadEffect).toEqual({
      bandWideningFactor: 1.3,
      driftTiltPct: 0.9,

      effectiveSueZ: 1.8,
      notes: [
        "results in 12 days — event risk, bands widened 1.3×",
        "last surprise +1.8σ — mild positive drift (tilt +0.90%/yr, capped ±2)",
      ],
    });

    expect(withPead.assumptions.some((a) => a === "results in 12 days — event risk, bands widened 1.3×")).toBe(true);
    expect(withPead.assumptions.some((a) => a.startsWith("last surprise +1.8σ"))).toBe(true);

    expect(withPead.months[11].basePct).toBeGreaterThan(legacy.months[11].basePct);

    expect(legacy.factorContributions.some((r) => r.factor === "Post-earnings drift (PEAD)")).toBe(false);
    expect(legacy.peadEffect).toBeUndefined();
  });

  test("the PEAD band widening COMPOSES inside the one band system — ONE ×1.3 entry, never doubled", () => {
    const withPead = predictForward({ ...fullStock, daysToNextResults: 12, peadLastSueZ: 1.8 });

    expect(withPead.bandComposition).toBeDefined();
    expect(withPead.bandComposition!.finalHalfWidthPct).toBe(19.5);
    const resultsEntries = withPead.bandComposition!.multipliers.filter((m) => m.factor === 1.3);
    expect(resultsEntries).toHaveLength(1);
    expect(resultsEntries[0].reason).toBe("Results in 2 weeks");
    expect(withPead.peadEffect!.bandWideningFactor).toBe(1.3);
  });

  test("SUE-only (no results date): the drift applies, the band stays legacy (SUE is not a band input)", () => {
    const plain = predictForward(fullStock);
    const withPead = predictForward({ ...fullStock, peadLastSueZ: -2 });
    const row = withPead.factorContributions.find((r) => r.factor === "Post-earnings drift (PEAD)")!;
    expect(row.contributionPct).toBe(-1);
    expect(withPead.peadEffect!.bandWideningFactor).toBe(1);
    expect(withPead.bandComposition).toBeUndefined();

    expect(withPead.months[11].bullPct - withPead.months[11].bearPct).toBeCloseTo(
      plain.months[11].bullPct - plain.months[11].bearPct,
      9,
    );

    expect(withPead.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct - 1, 12), 9);
    expect(withPead.months[11].basePct).toBeLessThan(plain.months[11].basePct);
  });

  test("calendar-only (no SUE): the widening applies with an honestly NOT-SCORED drift row", () => {
    const withPead = predictForward({ ...fullStock, daysToNextResults: 21 });
    const row = withPead.factorContributions.find((r) => r.factor === "Post-earnings drift (PEAD)")!;
    expect(row.contributionPct).toBeNull();
    expect(row.note).toContain("no stored quarterly SUE yet");
    expect(withPead.peadEffect!.driftTiltPct).toBe(0);
    expect(withPead.peadEffect!.bandWideningFactor).toBe(1.3);
    expect(withPead.months[11].basePct).toBeCloseTo(predictForward(fullStock).months[11].basePct, 9);
  });

  test("the loops ride the learned-weights path: the weighted sum includes the new rows", () => {
    const weighted = predictForward({
      ...fullStock,
      consensusForwardGrowthPct: 12,
      impliedGrowthPct: 20,
      peadLastSueZ: 1.8,
      learnedWeights: { "Growth base — earnings + revenue CAGR (realized history)": 1.2 },
    });

    const sum = weighted.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(weighted.factorContributions.find((r) => r.factor === "Expectations gap (reverse-DCF)")!.contributionPct).toBe(-2);
    expect(weighted.factorContributions.find((r) => r.factor === "Post-earnings drift (PEAD)")!.contributionPct).toBe(0.9);

    expect(weighted.months[11].basePct).toBeGreaterThan((sum - 2) * 0.9);
  });

  test("the loop inputs are not driver flags — the confidence tier is unchanged by them", () => {
    const base = predictForward(fullStock);
    const withLoops = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: 1.2, n: 18 } },
      impliedGrowthPct: 20,
      peadLastSueZ: 1.8,
    });

    expect(withLoops.confidence).toBe(base.confidence);
  });
});

describe("predictForward — the decomposition & bias layer (10-c)", () => {

  test("all layer inputs absent/null → byte-identical output; no cycle/bias detail, no new lines (the identity)", () => {
    const plain = predictForward(fullStock);
    const nulls = predictForward({
      ...fullStock,
      marginHistoryPct: null,
      biasOffsetPct: null,
      consensusTiltSuppressed: null,
      dividendYieldPct: null,
    });
    expect(JSON.stringify(nulls)).toBe(JSON.stringify(plain));

    expect(plain.cycleWarning).toBeUndefined();
    expect(plain.biasAppliedPct).toBeUndefined();

    expect(plain.assumptions.some((a) => a.startsWith("CYCLE NORMALIZATION"))).toBe(false);
    expect(plain.assumptions.some((a) => a.startsWith("Learned bias correction"))).toBe(false);
    expect(plain.assumptions.some((a) => a.includes("consensus tilt suppressed"))).toBe(false);

    expect(plain.fundamentalsRatePct).toBe(12.8);
  });

  test("decomposition is present on every usable prediction and its legs sum back to the drift", () => {
    const p = predictForward(fullStock);
    expect(p.usable).toBe(true);
    expect(p.decomposition).toBeDefined();

    expect(p.decomposition!.earningsPct).toBe(12.8);
    expect(p.decomposition!.multiplePct).toBeCloseTo(5.5555555, 6);
    expect(p.decomposition!.dividendPct).toBe(0);
    expect(p.decomposition!.note).toContain("no dividend yield stored → dividend leg 0");
    expect(p.decomposition!.note).toContain("this call is carried by earnings");
    const total =
      p.decomposition!.earningsPct + p.decomposition!.multiplePct + p.decomposition!.dividendPct +
      p.decomposition!.interactionPct;
    expect(total).toBeCloseTo(27.7355555, 6);

    const refused = predictForward(bare({}));
    expect(refused.usable).toBe(false);
    expect(refused.decomposition).toBeUndefined();
  });

  test("a stored dividend yield becomes the dividend leg; an exit-P/E override becomes the multiple leg", () => {
    const w = predictForward({
      ...fullStock,
      dividendYieldPct: 1.5,
      driverOverrides: { exitPe: 24 },
    });
    expect(w.decomposition!.dividendPct).toBe(1.5);

    expect(w.decomposition!.multiplePct).toBeCloseTo(33.333333, 6);
    expect(w.decomposition!.note).toContain("this call is carried by multiple");
  });

  test("no P/E at all → the multiple leg is honestly 0 and named (never a guessed re-rating)", () => {
    const p = predictForward(bare({ earningsCagrPct: 10 }));
    expect(p.usable).toBe(true);
    expect(p.decomposition!.earningsPct).toBe(10);
    expect(p.decomposition!.multiplePct).toBe(0);
    expect(p.decomposition!.note).toContain("multiple leg 0");
    expect(p.decomposition!.dividendPct).toBe(0);
  });

  test("peak margins + a hot growth base → the base is pulled 50/50 toward the through-cycle rate", () => {
    const base = predictForward(fullStock);
    const out = predictForward({ ...fullStock, marginHistoryPct: [8, 9, 10, 14] });
    expect(out.cycleWarning).toBeDefined();
    expect(out.cycleWarning!.marginPercentile).toBeCloseTo(87.5, 9);
    expect(out.cycleWarning!.peakAssumption).toBe(true);
    expect(out.cycleWarning!.adjustedGrowthBasePct).toBeCloseTo(12.4, 9);

    expect(out.fundamentalsRatePct).toBeCloseTo(12.4, 9);
    expect(out.months[11].basePct).toBeCloseTo(base.months[11].basePct - 0.4, 6);

    expect(out.assumptions.some((a) => a.startsWith("CYCLE NORMALIZATION: Peak-margins assumption detected"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("87.5th percentile of their own history"))).toBe(true);
    expect(out.factorContributions[0].note).toContain("cycle-normalized +12.8 → +12.4%/yr");
  });

  test("sober margins → the cycle check runs but pulls nothing (peakAssumption false, warning null)", () => {
    const base = predictForward(fullStock);
    const out = predictForward({ ...fullStock, marginHistoryPct: [12, 12, 12, 12] });
    expect(out.cycleWarning).toBeDefined();
    expect(out.cycleWarning!.peakAssumption).toBe(false);
    expect(out.cycleWarning!.warning).toBeNull();
    expect(out.fundamentalsRatePct).toBe(12.8);
    expect(out.months[11].basePct).toBeCloseTo(base.months[11].basePct, 9);
    expect(out.assumptions.some((a) => a.startsWith("CYCLE NORMALIZATION"))).toBe(false);
  });

  test("a WHAT-IF growth override WINS over the cycle pull — shown for context, never applied", () => {
    const overrideOnly = predictForward({ ...fullStock, driverOverrides: { fundamentalsRatePct: 20 } });
    const withCycle = predictForward({
      ...fullStock,
      marginHistoryPct: [8, 9, 10, 14],
      driverOverrides: { fundamentalsRatePct: 20 },
    });

    expect(withCycle.fundamentalsRatePct).toBe(20);
    expect(withCycle.months[11].basePct).toBeCloseTo(overrideOnly.months[11].basePct, 9);

    expect(withCycle.cycleWarning!.peakAssumption).toBe(true);
    expect(withCycle.assumptions.some((a) => a.includes("the WHAT-IF growth override stands"))).toBe(true);
  });

  test("biasOffsetPct is added to the drift as a VISIBLE labelled line + detail.biasAppliedPct", () => {
    const base = predictForward(fullStock);
    const out = predictForward({ ...fullStock, biasOffsetPct: 2.1 });
    expect(out.biasAppliedPct).toBe(2.1);

    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct + 2.1, fullStockFastPct, 12), 6);
    expect(out.assumptions.some((a) => a.startsWith("Learned bias correction +2.1%/yr added to the drift"))).toBe(true);

    expect(out.factorContributions.length).toBe(base.factorContributions.length);

    const clamped = predictForward({ ...fullStock, biasOffsetPct: 9 });
    expect(clamped.biasAppliedPct).toBe(5);
    expect(clamped.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct + 5, fullStockFastPct, 12), 6);
  });

  test("the bias is applied BEFORE the tripwire lock — a locked prediction never regains upside through it", () => {
    const out = predictForward({ ...fullStock, biasOffsetPct: 4, tripwireTriggeredCount: 3 });
    expect(out.tripwireLock!.locked).toBe(true);
    expect(out.biasAppliedPct).toBe(4);
    expect(out.months[11].basePct).toBeLessThanOrEqual(0);
  });

  test("consensusTiltSuppressed → the investor tilt reads 0 with the honest note (HIGH CONVICTION stands otherwise)", () => {
    const base = predictForward({ ...fullStock, investorConsensusScore: 72 });
    expect(base.factorContributions.find((r) => r.factor === "Investor-rules consensus")!.contributionPct).toBe(2.2);
    const out = predictForward({ ...fullStock, investorConsensusScore: 72, consensusTiltSuppressed: true });
    const row = out.factorContributions.find((r) => r.factor === "Investor-rules consensus")!;
    expect(row.contributionPct).toBe(0);
    expect(row.note).toContain("consensus tilt suppressed — masters HARD TO JUDGE (high disagreement)");

    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct, 12), 6);
    expect(base.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct + 2.2, fullStockFastPct, 12), 6);
    expect(out.assumptions.some((a) => a.includes("consensus tilt suppressed — masters HARD TO JUDGE (high disagreement)"))).toBe(true);
  });

  test("suppression with NO consensus score changes nothing (no term to suppress) — and the layer rides the weights path", () => {
    const base = predictForward(fullStock);
    const out = predictForward({ ...fullStock, consensusTiltSuppressed: true });
    expect(out.months[11].basePct).toBeCloseTo(base.months[11].basePct, 9);
    expect(out.assumptions.some((a) => a.includes("consensus tilt suppressed"))).toBe(false);

    const weighted = predictForward({
      ...fullStock,
      marginHistoryPct: [8, 9, 10, 14],
      learnedWeights: { "Growth base — earnings + revenue CAGR (realized history)": 1.2 },
    });
    expect(weighted.factorContributions[0].contributionPct).toBeCloseTo(14.88, 6);
    expect(weighted.factorContributions[0].note).toContain("cycle-normalized");
    expect(weighted.fundamentalsRatePct).toBeCloseTo(12.4, 9);
  });
});

describe("predictForward — the insider signal quality (10-d, E3)", () => {
  test("quality present REPLACES the raw net term: net 10% + quality 0.8 → tilt +1.2 (not the raw ±4), insider quality-weighted", () => {
    const raw = predictForward({ ...fullStock, insiderNetPct: 10 });
    const out = predictForward({ ...fullStock, insiderNetPct: 10, insiderSignalQuality: 0.8 });
    const row = out.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row.contributionPct).toBeCloseTo(1.2, 9);
    expect(row.note).toContain("insider quality-weighted");
    expect(row.note).toContain("0.80 of ±3");

    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct + 1.2, 12), 6);
    expect(raw.months[11].basePct).toBeCloseTo(decayMonthPct(fullStockSlowPct, fullStockFastPct + 4, 12), 6);

    expect(out.assumptions.some((a) => a.startsWith("Insider signal quality +0.80 of ±3"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("insider quality-weighted"))).toBe(true);

    expect(out.assumptions.some((a) => a.startsWith("Promoter/insider net buying"))).toBe(false);
  });

  test("BYTE-COMPAT: quality absent → the exact pre-10-d net-based term (raw net 10% → ±4 cap, no quality note anywhere)", () => {
    const out = predictForward({ ...fullStock, insiderNetPct: 10 });
    const row = out.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row.contributionPct).toBe(4);
    expect(row.note).not.toContain("quality-weighted");
    expect(row.note).toContain("net buying");
    expect(out.assumptions.some((a) => a.includes("Insider signal quality"))).toBe(false);
  });

  test("quality alone (no net % — the no-mcap data shape): the term now scores where it used to abstain", () => {
    const base = predictForward(fullStock);
    expect(base.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBeNull();
    const out = predictForward({ ...fullStock, insiderSignalQuality: 1.5 });
    const row = out.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row.contributionPct).toBe(2.25);
    expect(out.assumptions.some((a) => a.includes("Insider signal quality +1.50 of ±3"))).toBe(true);
  });

  test("the ±4 clamp: quality +3 → +4.5 → capped +4; quality −3 → −4", () => {
    const up = predictForward({ ...fullStock, insiderSignalQuality: 3 });
    expect(up.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBe(4);
    const down = predictForward({ ...fullStock, insiderSignalQuality: -3 });
    expect(down.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBe(-4);

    const mid = predictForward({ ...fullStock, insiderSignalQuality: -0.5 });
    expect(mid.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBe(-0.75);
  });

  test("the quality term does NOT run through the event calibration (no insider row in eventTiltCalibration, base rates present)", () => {
    const out = predictForward({
      ...fullStock,
      insiderNetPct: 10,
      insiderSignalQuality: 0.8,
      eventBaseRates: { insiderBuy: { medianExcess90dPct: 1.2, n: 18 } },
    });

    expect(out.eventTiltCalibration ?? []).not.toContainEqual(expect.objectContaining({ kind: "insider-buy" }));
    expect(out.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!.contributionPct).toBeCloseTo(1.2, 9);
  });

  test("quality rides the learned-weights path: the scaled table IS the drift (1.2 × 1.25 = 1.5)", () => {
    const out = predictForward({
      ...fullStock,
      insiderSignalQuality: 0.8,
      learnedWeights: { "Insiders — promoter net buying": 1.25 },
    });
    const row = out.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")!;
    expect(row.contributionPct).toBeCloseTo(1.5, 9);
    expect(row.note).toContain("learned ×1.25");
  });
});

describe("predictForward — FIX-E: the Phase-3 math upgrades", () => {
  test("the remaining FIX-E inputs explicitly null → byte-identical with the plain call (the identity guarantee)", () => {
    const plain = predictForward(fullStock);
    const nulls = predictForward({
      ...fullStock,
      sectorMedianGrowthPct: null,
      gsecYieldPct: null,
    });
    expect(JSON.stringify(nulls)).toBe(JSON.stringify(plain));
  });
});

describe("predictForward — FIX-E-2: the fast-signal GROUP CAP (±8%/yr)", () => {
  const TECHNICALS = "Technicals — price vs 50-day SMA";
  const MOMENTUM = "Momentum — 12-1 + relative strength + 52w-high + volume";

  const groupInput = bare({
    ticker: "E2CAP",
    name: "Group Cap Co",
    price: 100,
    earningsCagrPct: 12,
    revenueCagrPct: 10,
    technicalMomentumPct: 5,
    momentumScore: 100,
    learnedWeights: { [TECHNICALS]: 1.2, [MOMENTUM]: 1.25 },
  });

  test("a 6+5=11 group is capped to exactly 8 — members rescaled PROPORTIONALLY (6→4.36, 5→3.64)", () => {
    const out = predictForward(groupInput);
    const tech = out.factorContributions.find((r) => r.factor === TECHNICALS)!;
    const mom = out.factorContributions.find((r) => r.factor === MOMENTUM)!;
    expect(tech.contributionPct).toBeCloseTo(6 * (8 / 11), 6);
    expect(mom.contributionPct).toBeCloseTo(5 * (8 / 11), 6);
    expect(tech.contributionPct! + mom.contributionPct!).toBeCloseTo(8, 9);

    expect(tech.note).toContain("· learned ×1.20");
    expect(tech.note).toContain("· group-capped ×0.73");
    expect(mom.note).toContain("· group-capped ×0.73");
  });

  test("ONE visible detail row explains the cap (shown, never scored) + the assumption line", () => {
    const out = predictForward(groupInput);
    const row = out.factorContributions.find((r) => r.factor === "Fast-signal group cap")!;
    expect(row).toBeDefined();
    expect(row.contributionPct).toBeNull();
    expect(row.note).toContain("group +11%/yr → ×0.73 → exactly +8%/yr");
    expect(
      out.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP: the fast signals summed +11%/yr")),
    ).toBe(true);
  });

  test("the drift loses exactly the capped-out 3%/yr — slow legs untouched, the capped 8 rides the E3 decay", () => {
    const out = predictForward(groupInput);
    const driftFromTable = out.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(driftFromTable).toBeCloseTo(11.2 + 8, 9);

    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(11.2, 8, 12), 6);
  });

  test("a group INSIDE the cap → table unchanged, no row, no note (null-honest)", () => {

    const plain = predictForward(fullStock);
    expect(plain.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(false);
    expect(plain.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP"))).toBe(false);
    expect(
      plain.factorContributions.find((r) => r.factor === "Score trend — improving vs deteriorating")!.note,
    ).not.toContain("group-capped");
  });
});

describe("predictForward — FIX-E-3: the fast-signal half-life decay (6 months)", () => {

  const decayInput = bare({
    ticker: "E3DECAY",
    name: "Decay Co",
    price: 100,
    earningsCagrPct: 10,
    revenueCagrPct: 10,
    corporateActionTiltPct: 2,
  });

  test("month 1 compounds ×0.89 of the signal, month 6 exactly half, month 12 exactly a quarter — months 1/6/12 pinned", () => {
    const out = predictForward(decayInput);
    expect(out.months[0].basePct).toBeCloseTo(decayMonthPct(10, 2, 1), 9);
    expect(out.months[5].basePct).toBeCloseTo(decayMonthPct(10, 2, 6), 9);
    expect(out.months[11].basePct).toBeCloseTo(decayMonthPct(10, 2, 12), 9);

    expect(10 + 2 * Math.pow(0.5, 1 / 6)).toBeCloseTo(11.7817974, 6);
    expect(10 + 2 * 0.5).toBe(11);
    expect(10 + 2 * 0.25).toBe(10.5);
    expect(
      out.assumptions.some((a) => a.startsWith("FAST-SIGNAL DECAY: +2%/yr of the drift is fast signals")),
    ).toBe(true);
    expect(out.assumptions.some((a) => a.includes("month 1 compounds +11.78%/yr-equivalent and month 12 only +10.5%/yr-equivalent"))).toBe(true);

    expect(out.assumptions.some((a) => a.startsWith("Net annual drift +12%/yr"))).toBe(true);
  });

  test("the decaying path lands BELOW the constant-rate compound of the same +12%/yr (the signal fades)", () => {
    const out = predictForward(decayInput);
    expect(out.months[11].basePct).toBeCloseTo(11.0200027, 6);
    expect(out.months[11].basePct).toBeLessThan(12);
  });

  test("NO fast signal → the EXACT legacy constant-rate path ((1+m)^i), month by month", () => {
    const slowOnly = bare({
      ticker: "E3SLOW",
      name: "Slow Co",
      price: 100,
      earningsCagrPct: 12,
      revenueCagrPct: 10,
      iiScore: 72,
    });
    const out = predictForward(slowOnly);
    const annual = 0.6 * 12 + 0.4 * 10 + 2.64;
    const m = Math.pow(1 + annual / 100, 1 / 12) - 1;
    out.months.forEach((mo, i) => {
      expect(mo.basePct).toBeCloseTo((Math.pow(1 + m, i + 1) - 1) * 100, 9);
    });
    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL DECAY"))).toBe(false);
  });
});

describe("predictForward — FIX-E-4: growth mean-reversion (Chan-Karceski-Lakonishok)", () => {
  test("realized 30 vs sector median 12 (18pp deviation) → damp 0.75 − (18−10)/10×0.15 = 0.63 → 12 + 18×0.63 = 23.34", () => {
    const out = predictForward(bare({ ticker: "E4A", name: "E4 Co", price: 100, earningsCagrPct: 30, sectorMedianGrowthPct: 12 }));
    expect(out.fundamentalsRatePct).toBeCloseTo(23.34, 9);

    expect(out.assumptions.some((a) => a.startsWith("GROWTH MEAN-REVERSION (Chan-Karceski-Lakonishok)"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("earnings +30% → +23.3%"))).toBe(true);

    expect(out.factorContributions[0].note).toContain("CKL-damped toward the sector median growth 12%/yr");
  });

  test("the band edges: ≤10pp keeps ×0.75 (20 vs 12 → 18), ≥20pp keeps ×0.60 (40 vs 12 → 28.8)", () => {
    const mild = predictForward(bare({ ticker: "E4B", name: "E4 Co", price: 100, earningsCagrPct: 20, sectorMedianGrowthPct: 12 }));
    expect(mild.fundamentalsRatePct).toBeCloseTo(12 + 8 * 0.75, 9);
    const extreme = predictForward(bare({ ticker: "E4C", name: "E4 Co", price: 100, earningsCagrPct: 40, sectorMedianGrowthPct: 12 }));
    expect(extreme.fundamentalsRatePct).toBeCloseTo(12 + 28 * 0.6, 9);
  });

  test("each REALIZED leg is damped separately before the 60/40 blend", () => {

    const out = predictForward(
      bare({ ticker: "E4D", name: "E4 Co", price: 100, earningsCagrPct: 30, revenueCagrPct: 25, sectorMedianGrowthPct: 12 }),
    );
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 23.34 + 0.4 * 21.165, 6);
  });

  test("a realized leg AT the median moves nothing (already the sector's typical growth — no line)", () => {
    const out = predictForward(bare({ ticker: "E4E", name: "E4 Co", price: 100, earningsCagrPct: 12, sectorMedianGrowthPct: 12 }));
    expect(out.fundamentalsRatePct).toBe(12);
    expect(out.assumptions.some((a) => a.startsWith("GROWTH MEAN-REVERSION"))).toBe(false);
  });

  test("sector median ABSENT → byte-identical legacy path (no damping, no line)", () => {
    const a = predictForward(bare({ ticker: "E4N", name: "E4 Co", price: 100, earningsCagrPct: 30 }));
    const b = predictForward(bare({ ticker: "E4N", name: "E4 Co", price: 100, earningsCagrPct: 30, sectorMedianGrowthPct: null }));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.fundamentalsRatePct).toBe(30);
  });
});

describe("predictForward — FIX-E-5 retired: the consensus blend stands undamped at 60/40", () => {

  test("the realized-history / consensus blend is the fixed undamped 60/40 → 15.68", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 20 });
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 12.8 + 0.4 * 20, 9);

    const hist = out.factorContributions.find((r) => r.factor.includes("realized history"))!;
    const cons = out.factorContributions.find((r) => r.factor.includes("analyst consensus forward growth"))!;
    expect(hist.contributionPct).toBeCloseTo(12.8 * 0.6, 2);
    expect(cons.contributionPct).toBeCloseTo(20 * 0.4, 2);
    expect(hist.contributionPct! + cons.contributionPct!).toBeCloseTo(out.fundamentalsRatePct!, 2);

    expect(out.assumptions.some((a) => a.startsWith("EARNINGS-QUALITY DAMPENER"))).toBe(false);

    expect(hist.note).toContain("history keeps 60% of the growth base (the consensus takes 40%)");
  });

  test("a single-leg blend (no realized history) → the consensus anchor carries the growth base alone", () => {
    const out = predictForward(bare({ ticker: "E5S", price: 100, consensusForwardGrowthPct: 20 }));
    expect(out.fundamentalsRatePct).toBeCloseTo(20, 9);
    expect(out.assumptions.some((a) => a.includes("carries the growth base ALONE"))).toBe(true);
  });
});

describe("predictForward — FIX-E-6: the risk-free lens on the valuation term", () => {
  test("PE 25 (earnings yield 4%) vs G-sec 7 → spread −3pp → reversion pull ×1.25: gap 10% → 10×0.5×1.25 = 6.25", () => {
    const out = predictForward(
      bare({ ticker: "E6A", name: "E6 Co", price: 100, earningsCagrPct: 10, pe: 25, sectorMedianPe: 27.5, gsecYieldPct: 7 }),
    );
    const row = out.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!;
    expect(row.contributionPct).toBeCloseTo(6.25, 9);
    expect(row.note).toContain("risk-free lens ×1.25 (earnings yield 4% vs G-sec 7%)");
    expect(out.assumptions.some((a) => a.startsWith("RISK-FREE LENS (cross-asset sanity)"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("the valuation mean-reversion pull STRENGTHENED ×1.25"))).toBe(true);
  });

  test("spread ≥ +5pp → ×0.85: PE 12.5 (E/Y 8%) vs G-sec 3 → gap 20% → 20×0.5×0.85 = 8.5", () => {
    const out = predictForward(
      bare({ ticker: "E6B", name: "E6 Co", price: 100, earningsCagrPct: 10, pe: 12.5, sectorMedianPe: 15, gsecYieldPct: 3 }),
    );
    const row = out.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!;
    expect(row.contributionPct).toBeCloseTo(8.5, 9);
    expect(row.note).toContain("risk-free lens ×0.85 (earnings yield 8% vs G-sec 3%)");
    expect(out.assumptions.some((a) => a.includes("the pull RELAXED ×0.85"))).toBe(true);
  });

  test("the middle band (0 ≤ spread < 5pp) → ×1.0 exactly, no lens note (honestly nothing to say)", () => {

    const out = predictForward(
      bare({ ticker: "E6C", name: "E6 Co", price: 100, earningsCagrPct: 10, pe: 20, sectorMedianPe: 25, gsecYieldPct: 3 }),
    );
    const row = out.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!;
    expect(row.contributionPct).toBe(12);
    expect(row.note).not.toContain("risk-free lens");
    expect(out.assumptions.some((a) => a.startsWith("RISK-FREE LENS"))).toBe(false);
  });

  test("no stored G-sec → ×1.0, byte-identical (the identity pin)", () => {
    const plain = predictForward(fullStock);
    const noGsec = predictForward({ ...fullStock, gsecYieldPct: null });
    expect(JSON.stringify(noGsec)).toBe(JSON.stringify(plain));

    const capped = predictForward(
      bare({ ticker: "E6D", name: "E6 Co", price: 100, earningsCagrPct: 10, pe: 25, sectorMedianPe: 30, gsecYieldPct: 7 }),
    );
    expect(capped.factorContributions.find((r) => r.factor === "Valuation — P/E vs sector median")!.contributionPct).toBe(12);
  });
});

describe("predictForward — FIX-E-7: the shared Y1/Y2 consensus anchor", () => {
  test("Y1 10 + Y2 20 → the ONE anchor 15 (clamped per year, then averaged) at 40% of the blend", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 10, consensusGrowthY2Pct: 20 });
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 12.8 + 0.4 * 15, 9);
    expect(out.assumptions.some((a) => a.includes("two-year anchor: next-FY + FY+2 consensus averaged"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("Consensus forward growth +10% averaged with FY+2 +20% → anchor +15%"))).toBe(true);
  });

  test("Y2 absent → the single-year anchor stands (the v4.19.0 math, unchanged)", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 10 });
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 12.8 + 0.4 * 10, 9);
    expect(out.assumptions.some((a) => a.includes("two-year anchor"))).toBe(false);
  });

  test("per-year sanity clamps fire BEFORE the average: Y1 500 → 80, Y2 −500 → −60 → anchor (80 − 60)/2 = 10", () => {
    const out = predictForward({ ...fullStock, consensusForwardGrowthPct: 500, consensusGrowthY2Pct: -500 });
    expect(out.fundamentalsRatePct).toBeCloseTo(0.6 * 12.8 + 0.4 * 10, 9);
    expect(out.assumptions.some((a) => a.includes("Consensus forward growth +500% averaged with FY+2 -60% → anchor +10%"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("each year clamped to [−60, +80]%"))).toBe(true);
  });
});

describe("predictForward — isotonicRecalibration (the ledger's monotone map, R4-1b)", () => {

  const isoBase = bare({ ticker: "ISO", name: "Isotonic Co", price: 100, earningsCagrPct: 10, revenueCagrPct: 10 });

  const LEDGER_MAP = { knots: [5, 15], values: [10, 20], n: ISOTONIC_MIN_SAMPLES };

  test("ABSENT input vs `isotonicRecalibration: null` → byte-identical output (the null-honest pin — no echo key at all)", () => {
    const plain = predictForward(isoBase);
    const nullRun = predictForward({ ...isoBase, isotonicRecalibration: null });
    expect(JSON.stringify(nullRun)).toBe(JSON.stringify(plain));
    expect("isotonicRecalibration" in plain).toBe(false);
    expect("isotonicRecalibration" in nullRun).toBe(false);
    expect(plain.factorContributions.some((r) => r.factor.startsWith("Isotonic recalibration"))).toBe(false);
    expect(plain.assumptions.some((a) => a.startsWith("ISOTONIC RECALIBRATION"))).toBe(false);
  });

  test("present + usable → the echo appears, the adjustment line is VISIBLE in the factor table AND the assumptions, and the drift rides the calibrated base", () => {
    const plain = predictForward(isoBase);
    const out = predictForward({ ...isoBase, isotonicRecalibration: LEDGER_MAP });
    expect(out.usable).toBe(true);

    expect(out.isotonicRecalibration).toEqual({ rawPct: 10, calibratedPct: 15, adjustmentPct: 5, n: 25 });

    expect(out.fundamentalsRatePct).toBe(15);
    expect(out.fundamentalsRatePct! - plain.fundamentalsRatePct!).toBe(5);

    expect(plain.months[11].basePct).toBeCloseTo(10, 6);
    expect(out.months[11].basePct).toBeCloseTo(15, 6);

    const row = out.factorContributions.find((r) => r.factor.startsWith("Isotonic recalibration"))!;
    expect(row).toBeDefined();
    expect(row.factor).toBe("Isotonic recalibration — level correction from the matured ledger (25 rows)");
    expect(row.source).toBe("Isotonic (PAVA) recalibration engine over the stock's matured predictions (R4-1b)");
    expect(row.contributionPct).toBe(5);
    expect(row.note).toBe(
      "growth base +10%/yr → +15%/yr through the ledger's monotone forecast→realized map (+5pp; n = 25 matured pairs, flat extrapolation outside the fitted range — a LEVEL correction, the call's direction is untouched)",
    );

    const growthRow = out.factorContributions.find((r) => r.factor === "Growth base — earnings + revenue CAGR (realized history)")!;
    expect(growthRow.contributionPct).toBe(10);

    const note = out.assumptions.find((a) => a.startsWith("ISOTONIC RECALIBRATION"))!;
    expect(note).toBe(
      "ISOTONIC RECALIBRATION: the matured ledger's monotone forecast→realized map corrects the growth base +10%/yr → +15%/yr (+5pp) (25 matured pairs behind the fit; a LEVEL correction from the ledger's own measured optimism, the call's direction is untouched and the tripwire lock still applies after it)",
    );
  });

  test("the engine's OWN [−25, +35] growth-base band clamps the calibrated base — and SAYS so in the row, the assumption and the echo", () => {

    const out = predictForward({ ...isoBase, isotonicRecalibration: { knots: [5, 15], values: [30, 60], n: ISOTONIC_MIN_SAMPLES } });
    expect(out.isotonicRecalibration).toEqual({ rawPct: 10, calibratedPct: 35, adjustmentPct: 25, n: 25 });
    expect(out.fundamentalsRatePct).toBe(35);
    expect(out.months[11].basePct).toBeCloseTo(35, 6);
    const row = out.factorContributions.find((r) => r.factor.startsWith("Isotonic recalibration"))!;
    expect(row.contributionPct).toBe(25);
    expect(row.note).toContain("growth base +10%/yr → +35%/yr");
    expect(row.note).toContain("+25pp — the map's +45% clamped to the engine's own [−25, +35]/yr growth-base band");
    const note = out.assumptions.find((a) => a.startsWith("ISOTONIC RECALIBRATION"))!;
    expect(note).toContain("growth base +10%/yr → +35%/yr (+25pp) — the map's +45% clamped to the engine's own [−25, +35]/yr growth-base band");
  });

  test("unusable maps → the engine's own base stands, BYTE-IDENTICAL (empty arrays, a single knot, mismatched lengths, non-monotone knots/values, n below the 25-pair floor)", () => {
    const plain = predictForward(isoBase);

    const unusable = [
      { knots: [] as number[], values: [] as number[], n: ISOTONIC_MIN_SAMPLES },
      { knots: [5], values: [10], n: ISOTONIC_MIN_SAMPLES },
      { knots: [5, 15], values: [10], n: ISOTONIC_MIN_SAMPLES },
      { knots: [15, 5], values: [10, 20], n: ISOTONIC_MIN_SAMPLES },
      { knots: [5, 15], values: [20, 10], n: ISOTONIC_MIN_SAMPLES },
      { knots: [5, 15], values: [10, 20], n: ISOTONIC_MIN_SAMPLES - 1 },
    ];
    for (const bad of unusable) {
      const out = predictForward({ ...isoBase, isotonicRecalibration: bad });
      expect(JSON.stringify(out)).toBe(JSON.stringify(plain));
      expect("isotonicRecalibration" in out).toBe(false);
      expect(out.factorContributions.some((r) => r.factor.startsWith("Isotonic recalibration"))).toBe(false);
      expect(out.assumptions.some((a) => a.startsWith("ISOTONIC RECALIBRATION"))).toBe(false);
    }
    expect(ISOTONIC_MIN_SAMPLES).toBe(25);
  });

  test("a WHAT-IF growth override WINS over the isotonic map — the echo is not applied at all (byte-identical with the override-only run)", () => {

    const over = predictForward({ ...isoBase, driverOverrides: { fundamentalsRatePct: 12 } });
    const overMap = predictForward({ ...isoBase, driverOverrides: { fundamentalsRatePct: 12 }, isotonicRecalibration: LEDGER_MAP });
    expect(JSON.stringify(overMap)).toBe(JSON.stringify(over));
    expect(overMap.fundamentalsRatePct).toBe(12);
    expect("isotonicRecalibration" in overMap).toBe(false);
    expect(overMap.factorContributions.some((r) => r.factor.startsWith("Isotonic recalibration"))).toBe(false);
    expect(overMap.assumptions.some((a) => a.startsWith("ISOTONIC RECALIBRATION"))).toBe(false);

    expect(predictForward({ ...isoBase, isotonicRecalibration: LEDGER_MAP }).fundamentalsRatePct).toBe(15);
  });
});

describe("predictForward — T4.1 the hierarchical growth posterior", () => {
  test("absent posterior → byte-identical raw-consensus ladder (the pin)", () => {
    const without = predictForward(bare({ ...fullStock, consensusForwardGrowthPct: 20 }));
    const withNull = predictForward(bare({ ...fullStock, consensusForwardGrowthPct: 20, growthPosterior: null }));
    expect(withNull).toEqual(without);
  });

  test("present posterior → the consensus leg rides the posterior mean + the assumption names the level weights", () => {
    const out = predictForward(
      bare({
        ...fullStock,
        consensusForwardGrowthPct: 30,
        growthPosterior: { meanPct: 18, sdPct: null, weights: { stock: 0.55, sector: 0.3, market: 0.15 } },
      }),
    );
    expect(out.usable).toBe(true);

    const line = out.assumptions.find((a) => a.startsWith("HIERARCHICAL GROWTH POSTERIOR"));
    expect(line).toBeDefined();
    expect(line!).toContain("55% stock");
    expect(line!).toContain("30% sector");
    expect(line!).toContain("15% market");
    expect(line!).toContain("+30%/yr");
    expect(line!).toContain("+18%/yr");
  });

  test("posterior sd widens the band (the uncertainty feeds forward) and says so", () => {

    const bandBase = { honestyGrade: "B" as const };
    const noSd = predictForward(
      bare({ ...fullStock, ...bandBase, consensusForwardGrowthPct: 30, growthPosterior: { meanPct: 18, sdPct: null, weights: { stock: 0.55, sector: 0.3, market: 0.15 } } }),
    );

    const withSd = predictForward(
      bare({ ...fullStock, ...bandBase, consensusForwardGrowthPct: 30, growthPosterior: { meanPct: 18, sdPct: 7.5, weights: { stock: 0.55, sector: 0.3, market: 0.15 } } }),
    );
    expect(withSd.assumptions.some((a) => a.startsWith("POSTERIOR UNCERTAINTY"))).toBe(true);
    expect(withSd.assumptions.some((a) => a.includes("×1.50"))).toBe(true);

    expect(withSd.months[11].bullPct).toBeGreaterThan(noSd.months[11].bullPct);
    expect(withSd.months[11].basePct).toBeCloseTo(noSd.months[11].basePct, 6);
  });
});

describe("T6.1 — tiltCovarianceCap (the overlap-priced overall cap, hand-derived)", () => {
  test("five same-family +5% tilts (sum 25) → n_eff = 625/375 = 1.667, deflator √(1.667/5) = 0.5774 → cap 14.43 (engaged)", () => {
    const r = tiltCovarianceCap({
      tilts: [1, 2, 3, 4, 5].map(() => ({ key: "k", valuePct: 5, category: "price" as const })),
    });
    expect(r.rawSumPct).toBe(25);
    expect(r.nEff).toBeCloseTo(1.6666666667, 9);
    expect(r.deflator).toBeCloseTo(Math.sqrt(1.6666666667 / 5), 9);
    expect(r.capPct).toBeCloseTo(25 * Math.sqrt(1.6666666667 / 5), 9);
    expect(r.engaged).toBe(true);
    expect(r.note).toContain("capped");
  });

  test("independence rewarded: four one-per-family +6% tilts (sum 24) → cap ≈ 19.94 — barely compressed vs the same-family 25 → 14.43", () => {
    const r = tiltCovarianceCap({
      tilts: [
        { key: "a", valuePct: 6, category: "price" as const },
        { key: "b", valuePct: 6, category: "fundamental" as const },
        { key: "c", valuePct: 6, category: "flow" as const },
        { key: "d", valuePct: 6, category: "macro" as const },
      ],
    });

    expect(r.nEff).toBeCloseTo(576 / 208.8, 9);
    expect(r.capPct).toBeCloseTo(24 * Math.sqrt(576 / 208.8 / 4), 9);
    expect(r.engaged).toBe(true);
    expect(r.capPct).toBeGreaterThan(14.43);
  });

  test("small stacks never engage (the full-input fixtures top out ≈19): single 5% tilt → cap = 5, not engaged", () => {
    const r = tiltCovarianceCap({ tilts: [{ key: "x", valuePct: 5, category: "price" }] });
    expect(r.capPct).toBe(5);
    expect(r.engaged).toBe(false);

    const full = tiltCovarianceCap({
      tilts: [
        { key: "ii", valuePct: 2.64, category: "fundamental" as const },
        { key: "q", valuePct: 1.44, category: "fundamental" as const },
        { key: "o", valuePct: 4.5, category: "fundamental" as const },
        { key: "st", valuePct: 0.8, category: "fundamental" as const },
        { key: "v", valuePct: 5.56, category: "fundamental" as const },
      ],
    });
    expect(full.rawSumPct).toBeCloseTo(14.94, 6);
    expect(full.engaged).toBe(false);
  });

  test("the single-signal floor: the cap never undercuts the largest tilt", () => {

    const r = tiltCovarianceCap({
      tilts: [
        { key: "mega", valuePct: 12, category: "price" as const },
        { key: "h1", valuePct: 3, category: "price" as const },
        { key: "h2", valuePct: 3, category: "price" as const },
        { key: "h3", valuePct: 3, category: "price" as const },
        { key: "h4", valuePct: 3, category: "price" as const },
      ],
    });
    expect(r.engaged).toBe(true);
    expect(Math.abs(r.capPct)).toBeGreaterThanOrEqual(12);
  });

  test("empty / no-active-tilt inputs → engaged=false, cap = sum (null-honest)", () => {
    expect(tiltCovarianceCap({ tilts: [] }).engaged).toBe(false);
    expect(tiltCovarianceCap({ tilts: [] }).capPct).toBe(0);
  });

  test("the byte-identity pin: a fullStock-family prediction WITHOUT a runaway stack is untouched by the cap", () => {
    const out = predictForward(bare({ ...fullStock, insiderNetPct: 10 }));
    expect(out.factorContributions.find((r) => r.factor === "Tilt covariance cap (overlap-priced)")).toBeUndefined();
    expect(out.assumptions.some((a) => a.startsWith("TILT COVARIANCE CAP"))).toBe(false);
  });
});

import { roundTripRatePct } from "../../src/lib/engine/trade-cost";

describe("forward prediction — Wave B1 net-of-cost + Wave B5 dividend basis", () => {
  const rt = roundTripRatePct();

  test("B1: every usable prediction carries the netOfCost block with the D14 round trip", () => {
    const p = predictForward(fullStock);
    expect(p.usable).toBe(true);
    expect(p.netOfCost).toBeDefined();
    const n = p.netOfCost!;
    expect(n.roundTripCostPct).toBeCloseTo(rt, 5);

    expect(n.net12mBasePct).toBeCloseTo(p.months[11].basePct - rt, 2);
    expect(n.note).toContain("round trip");
    expect(n.note).toContain("D14");
  });

  test("B1: the swing edge is restated net of the round trip and flagged when below it", () => {

    const p = predictForward(fullStock);
    if (p.swing !== null && p.swing.expectedMovePct !== null) {
      expect(p.netOfCost!.netSwingMovePct).toBeCloseTo(p.swing.expectedMovePct - rt, 2);
      expect(p.netOfCost!.swingEdgeBelowCost).toBe(Math.abs(p.swing.expectedMovePct) < rt);
    } else {
      expect(p.netOfCost!.netSwingMovePct).toBeNull();
    }
  });

  test("B1: the cost line is pure arithmetic — base − trip, sign-preserving on a bearish call", () => {
    const bearish = predictForward(
      bare({ ticker: "BEAR", name: "Bear Industries", price: 100, earningsCagrPct: -18, revenueCagrPct: -14, pe: 60, sectorMedianPe: 20 }),
    );
    if (bearish.usable) {
      expect(bearish.netOfCost).toBeDefined();
      expect(bearish.netOfCost!.net12mBasePct).toBeCloseTo(bearish.months[11].basePct - rt, 2);
    }
  });

  test("B5: no dividend input → the basis note names the price-only asymmetry, counterpart null", () => {
    const p = predictForward(fullStock);
    expect(p.dividendBasis).toBeDefined();
    expect(p.dividendBasis!.dividendYieldPct).toBeNull();
    expect(p.dividendBasis!.expectedTotalReturn12mBasePct).toBeNull();
    expect(p.dividendBasis!.note).toContain("price-only");
  });

  test("B5: a dividend input → the total-return counterpart = the 12m base + the yield", () => {
    const p = predictForward(bare({ ...fullStock, dividendYieldPct: 2.5 }));
    expect(p.dividendBasis!.dividendYieldPct).toBe(2.5);
    expect(p.dividendBasis!.expectedTotalReturn12mBasePct).toBeCloseTo(p.months[11].basePct + 2.5, 2);
    expect(p.dividendBasis!.note).toContain("total-return counterpart");
  });

  test("B1+B5: unusable refusals carry NEITHER block (byte-compat of the early returns)", () => {
    const refused = predictForward(bare({ ticker: "R", name: "Refused" }));
    expect(refused.usable).toBe(false);
    expect(refused.netOfCost).toBeUndefined();
    expect(refused.dividendBasis).toBeUndefined();
  });
});

describe("predictForward · the price-staleness notch (2026-11-13 wiring-audit fix)", () => {
  test("a FRESH base price (age ≤ 7 days) → no notch, byte-identical confidence", () => {
    const fresh = predictForward(fullStock);
    const withAge = predictForward({ ...fullStock, priceAgeDays: 3, priceAsOfKey: "2026-11-10" });
    expect(withAge.confidence).toBe(fresh.confidence);
    expect(withAge.assumptions.some((a) => a.includes("price staleness"))).toBe(false);
  });

  test("an 11-day-old base price (beyond the 7-day window, not refused) → one notch DOWN + the honest note", () => {
    const out = predictForward({ ...fullStock, priceAgeDays: 11, priceAsOfKey: "2026-11-02" });
    expect(out.confidence).toBe("MEDIUM");
    const note = out.assumptions.find((a) => a.includes("price staleness"));
    expect(note).toBeDefined();
    expect(note!).toContain("11 day(s) old");
    expect(note!).toContain("2026-11-02");
    expect(note!).toContain("7-day freshness window");
    expect(note!).toContain("HIGH → MEDIUM");
  });

  test("a 13-day-old base price on a MEDIUM-confidence read → LOW (one notch, never two)", () => {
    const medium = bare({ price: 100, earningsCagrPct: 14, revenueCagrPct: 11, iiScore: 72 });
    expect(predictForward(medium).confidence).toBe("MEDIUM");
    const out = predictForward({ ...medium, priceAgeDays: 13, priceAsOfKey: "2026-10-31" });
    expect(out.confidence).toBe("LOW");
    expect(out.assumptions.some((a) => a.includes("MEDIUM → LOW"))).toBe(true);
  });

  test("null-honest: absent age → byte-identical output (the notch never fires on a gap)", () => {
    const without = predictForward(fullStock);
    const nullAge = predictForward({ ...fullStock, priceAgeDays: null, priceAsOfKey: null });
    expect(nullAge.confidence).toBe(without.confidence);
    expect(nullAge.assumptions).toEqual(without.assumptions);
  });

  test("the notch caps the tier AFTER the ledger blend (a stale base is not unlockable by bucket luck)", () => {

    const out = predictForward({ ...fullStock, priceAgeDays: 9, priceAsOfKey: "2026-11-04" });
    expect(out.confidence).toBe("MEDIUM");
    expect(out.assumptions.some((a) => a.includes("price staleness"))).toBe(true);
  });
});
