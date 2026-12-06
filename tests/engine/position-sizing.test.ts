import { describe, expect, test } from "bun:test";
import { sizePositionsByInverseVol, suggestedPositionBandPct, portfolioOverlapWarning, SIZING_BETA_MIN, SIZING_BETA_MAX, type SizingCandidate } from "@/lib/engine/position-sizing";

const cand = (ticker: string, annualVolPct: number | null, extra: Partial<SizingCandidate> = {}): SizingCandidate => ({
  ticker,
  annualVolPct,
  ...extra,
});

const row = (r: ReturnType<typeof sizePositionsByInverseVol>, ticker: string) =>
  r.rows.find((x) => x.ticker === ticker)!;

describe("position-sizing — inverse-volatility weights", () => {
  test("(a) σ 20/30/60 → weights ∝ 1/20, 1/30, 1/60 = 50% / 33.33% / 16.67% (hand-computed)", () => {

    const r = sizePositionsByInverseVol(
      [cand("TCS", 20), cand("INFY", 30), cand("VOLTAS", 60)],
      { maxPositionPct: 100, minPositionPct: 0 },
    );
    expect(r.usable).toBe(true);
    expect(r.rows.map((x) => x.ticker)).toEqual(["INFY", "TCS", "VOLTAS"]);
    expect(row(r, "TCS").invVol).toBe(0.05);
    expect(row(r, "INFY").invVol).toBe(0.033333);
    expect(row(r, "VOLTAS").invVol).toBe(0.016667);
    expect(row(r, "TCS").rawWeightPct).toBe(50);
    expect(row(r, "INFY").rawWeightPct).toBe(33.33);
    expect(row(r, "VOLTAS").rawWeightPct).toBe(16.67);
    for (const x of r.rows) {
      expect(x.suggestedWeightPct).toBe(x.rawWeightPct);
      expect(x.capped).toBe("none");
      expect(x.advCapPct).toBeNull();
    }
    expect(r.sumWeightPct).toBe(100);
    expect(r.excluded).toEqual([]);
    expect(r.normalised).toBe(false);
  });

  test("(b) max-position cap binds: σ 10 vs 60 → raw 85.71% capped to the 20% default", () => {

    const r = sizePositionsByInverseVol([cand("STABLE", 10), cand("WILD", 60)]);
    expect(row(r, "STABLE").rawWeightPct).toBe(85.71);
    expect(row(r, "STABLE").suggestedWeightPct).toBe(20);
    expect(row(r, "STABLE").capped).toBe("max-position");
    expect(row(r, "STABLE").notes.join(" ")).toContain("exceeds the 20% single-position cap");
    expect(row(r, "WILD").rawWeightPct).toBe(14.29);
    expect(row(r, "WILD").suggestedWeightPct).toBe(14.29);
    expect(row(r, "WILD").capped).toBe("none");
    expect(r.usable).toBe(true);
    expect(r.sumWeightPct).toBe(34.29);
  });

  test("(c) min-cut: a tiny raw weight (σ 2000 → 0.5%) rounds to 0 with a note", () => {

    const r = sizePositionsByInverseVol(
      [cand("A20", 20), cand("B30", 30), cand("C60", 60), cand("D2000", 2000)],
      { maxPositionPct: 100, minPositionPct: 2 },
    );
    expect(row(r, "D2000").rawWeightPct).toBe(0.5);
    expect(row(r, "D2000").suggestedWeightPct).toBe(0);
    expect(row(r, "D2000").capped).toBe("min-cut");
    expect(row(r, "D2000").notes.join(" ")).toContain("below the 2% minimum position size");
    expect(row(r, "A20").suggestedWeightPct).toBe(49.75);
    expect(row(r, "B30").suggestedWeightPct).toBe(33.17);
    expect(row(r, "C60").suggestedWeightPct).toBe(16.58);
    expect(r.usable).toBe(true);
    expect(r.sumWeightPct).toBe(99.5);
  });

  test("(d) null / zero / negative volatility and missing ticker → excluded with reasons, never weighted", () => {
    const r = sizePositionsByInverseVol([
      cand("GOOD", 20),
      cand("NULLVOL", null),
      cand("ZEROVOL", 0),
      cand("NEGVOL", -5),
      cand("", 30),
    ]);
    expect(r.rows.map((x) => x.ticker)).toEqual(["GOOD"]);
    expect(r.excluded.map((x) => x.ticker)).toEqual(["", "NEGVOL", "NULLVOL", "ZEROVOL"]);
    const reason = (t: string) => r.excluded.find((x) => x.ticker === t)!.reason;
    expect(reason("NULLVOL")).toContain("annual volatility missing (null)");
    expect(reason("ZEROVOL")).toContain("not a positive finite number");
    expect(reason("NEGVOL")).toContain("not a positive finite number");
    expect(reason("")).toContain("ticker missing");
    expect(r.usable).toBe(false);
  });

  test("(e) a single candidate → usable=false even though it receives a (capped) weight", () => {
    const r = sizePositionsByInverseVol([cand("ONLY", 25)]);
    expect(r.rows).toHaveLength(1);
    expect(row(r, "ONLY").rawWeightPct).toBe(100);
    expect(row(r, "ONLY").suggestedWeightPct).toBe(20);
    expect(row(r, "ONLY").capped).toBe("max-position");
    expect(r.usable).toBe(false);
    expect(r.notes.join(" ")).toContain("only one candidate carried a usable volatility");
  });

  test("(f) cap-and-cut is NEVER renormalised: sum ≤ 100, the remainder is documented CASH", () => {
    const r = sizePositionsByInverseVol([cand("STABLE", 10), cand("WILD", 60)]);
    expect(r.sumWeightPct).toBeLessThanOrEqual(100);
    expect(r.normalised).toBe(false);
    expect(r.why).toContain("CASH");
    expect(r.why).toContain("re-normalising after the caps would re-concentrate the portfolio and defeat them");
    expect(r.notes.join(" ")).toContain("the remaining 65.71% stays in CASH by design");

    const full = sizePositionsByInverseVol(
      [cand("TCS", 20), cand("INFY", 30), cand("VOLTAS", 60)],
      { maxPositionPct: 100, minPositionPct: 0 },
    );
    expect(full.sumWeightPct).toBe(100);
    expect(full.notes.join(" ")).toContain("the caps did not bind this time");
  });

  test("(g) ADV liquidity is honest ₹ math in notes — advCapPct stays null (the portfolio size is the caller's knowledge)", () => {

    const r = sizePositionsByInverseVol([
      cand("ADVCO", 20, { price: 500, advShares: 1_000_000, currentWeightPct: 20 }),
      cand("NOADV", 30),
    ]);
    const advco = row(r, "ADVCO");
    expect(advco.advCapPct).toBeNull();
    expect(advco.capped).not.toBe("adv-liquidity");
    const joined = advco.notes.join(" ");
    expect(joined).toContain("ADV ₹50 cr/day");
    expect(joined).toContain("₹2.5 cr");
    expect(joined).toContain("ADV-safe weight is ≈2.5%");
    expect(joined).toContain("the WHOLE portfolio stays ≤ ₹12.5 cr");

    const noadv = row(r, "NOADV");
    expect(noadv.capped).toBe("max-position");
    expect(noadv.notes).toHaveLength(1);
    expect(noadv.notes[0]).not.toContain("ADV");
    expect(r.notes.join(" ")).toContain("the caller knows and this pure engine does not");
  });
  test("(h) Wave K3 (2026-10-28, owner-approved 40yr-investor plan): an OPTIONAL ₹ ticket adds the square-root-law market-impact note; absent → byte-identical notes", () => {

    const withTicket = sizePositionsByInverseVol([
      cand("TICKET", 20, { price: 250, advShares: 20000, ticketRupees: 250000 }),
    ]);
    const joined = row(withTicket, "TICKET").notes.join(" ");
    expect(joined).toContain("a ₹2,50,000 ticket at 5% of ADV carries ≈0.1%/side market impact");
    expect(joined).toContain("Wave K3 — the floor is today's flat 0.10%");

    const bigTicket = sizePositionsByInverseVol([
      cand("BIGT", 20, { price: 250, advShares: 20000, ticketRupees: 2000000 }),
    ]);
    expect(row(bigTicket, "BIGT").notes.join(" ")).toContain("at 40% of ADV carries ≈0.28%/side");

    const noTicket = sizePositionsByInverseVol([
      cand("NOTICK", 20, { price: 250, advShares: 20000 }),
    ]);
    const noTicketNull = sizePositionsByInverseVol([
      cand("NOTICK", 20, { price: 250, advShares: 20000, ticketRupees: null }),
    ]);
    expect(row(noTicket, "NOTICK").notes).toEqual(row(noTicketNull, "NOTICK").notes);
    expect(row(noTicket, "NOTICK").notes.some((n) => n.includes("market impact"))).toBe(false);

    const noLegs = sizePositionsByInverseVol([
      cand("NOLEG", 20, { ticketRupees: 100000 }),
    ]);
    expect(row(noLegs, "NOLEG").notes.some((n) => n.includes("market impact"))).toBe(false);
  });
});

describe("suggestedPositionBandPct — the conviction × uncertainty band (v4.26.0 10-f)", () => {
  test("conviction 80 · halfWidth 15 (the reference) → base 8×1×1 = 8, band [5.6, 10.4]", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large" });
    expect(r).not.toBeNull();
    expect(r!.basePct).toBe(8);
    expect(r!.minPct).toBe(5.6);
    expect(r!.maxPct).toBe(10.4);
    expect(r!.factors.some((f) => f.startsWith("Conviction:"))).toBe(true);
    expect(r!.factors.some((f) => f.startsWith("Uncertainty:"))).toBe(true);
  });

  test("conviction 55 (the ×0.75 tier) · halfWidth 15 → base 6", () => {
    const r = suggestedPositionBandPct({ convictionScore: 55, confidence: "MEDIUM", bandHalfWidthAnnualPct: 15, liquidityTier: null });
    expect(r!.basePct).toBe(6);
  });

  test("conviction 40 (the ×0.5 tier) → base 4", () => {
    const r = suggestedPositionBandPct({ convictionScore: 40, confidence: "LOW", bandHalfWidthAnnualPct: 15, liquidityTier: null });
    expect(r!.basePct).toBe(4);
  });

  test("a WIDE band earns a smaller position — but never below ×0.6: halfWidth 30 → 15/30 = 0.5 clamped to 0.6 → base 4.8", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 30, liquidityTier: null });
    expect(r!.basePct).toBe(4.8);
  });

  test("a NARROW band is capped at ×1.3 (never a leverage suggestion): halfWidth 8 → 15/8 = 1.875 → 1.3 → base 10.4", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 8, liquidityTier: null });
    expect(r!.basePct).toBe(10.4);
  });

  test("micro/illiquid liquidity cuts the base ×0.6 with a named factor (the exit matters as much as the entry)", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "micro" });
    expect(r!.basePct).toBe(4.8);
    expect(r!.factors.some((f) => f.toLowerCase().includes("liquidity") || f.toLowerCase().includes("micro"))).toBe(true);
  });

  test("the hard floor/ceiling: band never below 1% nor above 12%", () => {
    const tiny = suggestedPositionBandPct({ convictionScore: 5, confidence: "LOW", bandHalfWidthAnnualPct: 60, liquidityTier: "illiquid" });
    expect(tiny!.maxPct).toBeGreaterThanOrEqual(1);
    const huge = suggestedPositionBandPct({ convictionScore: 100, confidence: "HIGH", bandHalfWidthAnnualPct: 5, liquidityTier: "large" });
    expect(huge!.maxPct).toBeLessThanOrEqual(12);
  });

  test("no conviction score → null (no measured belief to size, honestly)", () => {
    expect(suggestedPositionBandPct({ convictionScore: null, confidence: null, bandHalfWidthAnnualPct: null, liquidityTier: null })).toBeNull();
  });

  test("byte-compat: absent/null/non-finite beta → the exact pre-Wave-4 band (reference [5.6, 10.4])", () => {
    const reference = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large" });
    for (const beta of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: beta as number | null | undefined });
      expect(r!.basePct).toBe(8);
      expect(r!.minPct).toBe(reference!.minPct);
      expect(r!.maxPct).toBe(reference!.maxPct);
      expect(r!.factors.some((f) => f.startsWith("Beta (Kalman)"))).toBe(false);
    }
  });

  test("beta 1.6 → the base divides by exactly 1.6: 8/1.6 = 5, band [3.5, 6.5]", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 1.6 });
    expect(r!.basePct).toBe(5);
    expect(r!.minPct).toBe(3.5);
    expect(r!.maxPct).toBe(6.5);
    const betaLine = r!.factors.find((f) => f.startsWith("Beta (Kalman)"));
    expect(betaLine).toBeDefined();
    expect(betaLine!).toContain("1.60");
    expect(betaLine!).toContain("÷1.60");
  });

  test("a LOW beta earns the FULL base, never more: beta 0.8 → base 8 (÷max(1, 0.8) = ÷1)", () => {
    const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 0.8 });
    expect(r!.basePct).toBe(8);
    expect(r!.minPct).toBe(5.6);
    expect(r!.maxPct).toBe(10.4);
  });

  test("the band rails: beta 3.0 clamps to 2.0 (base 4); beta 0.1 clamps to 0.5 → divisor still 1 (base 8)", () => {
    const high = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 3.0 });
    expect(high!.basePct).toBe(4);
    expect(high!.factors.find((f) => f.startsWith("Beta (Kalman)"))!).toContain("banded from 3.00");
    const low = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 0.1 });
    expect(low!.basePct).toBe(8);
    expect(SIZING_BETA_MIN).toBe(0.5);
    expect(SIZING_BETA_MAX).toBe(2.0);
  });

  test("the beta leg compounds with the other factors: conviction 40 (×0.5) · beta 1.6 → base 8×0.5÷1.6 = 2.5", () => {
    const r = suggestedPositionBandPct({ convictionScore: 40, confidence: "LOW", bandHalfWidthAnnualPct: 15, liquidityTier: null, beta: 1.6 });
    expect(r!.basePct).toBe(2.5);
  });

  test("the label carries the sample size: betaSampleSize 180 → \"Beta (Kalman, 180 aligned pairs)\"; absent → byte-identical", () => {
    const withPairs = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 1.6, betaSampleSize: 180 });
    expect(withPairs!.basePct).toBe(5);
    const line = withPairs!.factors.find((f) => f.startsWith("Beta (Kalman"));
    expect(line).toBeDefined();
    expect(line!).toContain("Beta (Kalman, 180 aligned pairs)");

    for (const betaSampleSize of [undefined, null, 0, -3, Number.NaN]) {
      const r = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 15, liquidityTier: "large", beta: 1.6, betaSampleSize: betaSampleSize as number | null | undefined });
      expect(r!.factors.find((f) => f.startsWith("Beta (Kalman")))!.toContain("Beta (Kalman): 1.60");
    }
  });
});

describe("portfolioOverlapWarning — the top-3 sector concentration (v4.26.0 10-f)", () => {
  test("a genuinely spread book stays under the line: five sectors × 10 → top-3 30% < 40", () => {
    const r = portfolioOverlapWarning([
      { ticker: "A", sector: "IT", weightPct: 10 },
      { ticker: "B", sector: "Banks", weightPct: 10 },
      { ticker: "C", sector: "Pharma", weightPct: 10 },
      { ticker: "D", sector: "Auto", weightPct: 10 },
      { ticker: "E", sector: "FMCG", weightPct: 10 },
    ]);
    expect(r!.exceeded).toBe(false);
    expect(r!.combinedTop3Pct).toBe(30);
    expect(r!.topSectors).toHaveLength(3);
  });

  test("a piled book: three sectors at 45/45/10 → exceeded, the message names the sectors", () => {
    const r = portfolioOverlapWarning([
      { ticker: "A", sector: "IT", weightPct: 45 },
      { ticker: "B", sector: "IT", weightPct: 5 },
      { ticker: "C", sector: "Banks", weightPct: 45 },
      { ticker: "D", sector: "FMCG", weightPct: 5 },
    ]);
    expect(r!.combinedTop3Pct).toBe(100);
    expect(r!.exceeded).toBe(true);
    expect(r!.message).toContain("one sector shock moves most of this portfolio");
    expect(r!.message).toContain("IT 50%");
  });

  test("no sectors/weights → null (never a fabricated warning)", () => {
    expect(portfolioOverlapWarning([])).toBeNull();
    expect(portfolioOverlapWarning([{ ticker: "A", sector: null, weightPct: 50 }])).toBeNull();
  });
});
