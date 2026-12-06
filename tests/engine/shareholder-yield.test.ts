import { describe, expect, test } from "bun:test";
import { computeShareholderYield } from "../../src/lib/engine/shareholder-yield";

describe("shareholder-yield — leg math", () => {
  test("dividend yield = 12m dps ÷ price", () => {
    const r = computeShareholderYield({ price: 500, dpsSum12m: 25, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.dividendYieldPct).toBe(5);
  });

  test("buyback yield = 12m disclosed buyback ₹cr ÷ market cap", () => {
    const r = computeShareholderYield({ price: 500, mcapCr: 10000, dpsSum12m: 0, buybackCr12m: 500, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.buybackYieldPct).toBe(5);
  });

  test("dilution: rising share count dilutes, falling share count is a return of cash", () => {
    const diluting = computeShareholderYield({ dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 11, sharesYearAgo: 10 });
    expect(diluting.dilutionPct).toBeCloseTo(10, 6);
    const retiring = computeShareholderYield({ dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 9, sharesYearAgo: 10 });
    expect(retiring.dilutionPct).toBeCloseTo(-10, 6);
    expect(retiring.components.find((c) => c.key === "dilutionPct")?.note).toContain("FELL");
  });

  test("dps 0 is a MEASURED zero (0% leg), null dps is an absent leg with a note", () => {
    const zero = computeShareholderYield({ price: 500, dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(zero.dividendYieldPct).toBe(0);
    expect(zero.netShareholderYieldPct).toBe(0);
    expect(zero.verdict).toBe("NEUTRAL");
    const absent = computeShareholderYield({ price: 500, dpsSum12m: null, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(absent.dividendYieldPct).toBeNull();
    expect(absent.notes.some((n) => n.includes("dividend leg is absent"))).toBe(true);
  });

  test("buyback with no market cap → buyback leg null + note (a yield needs the denominator)", () => {
    const r = computeShareholderYield({ price: 500, mcapCr: null, dpsSum12m: 25, buybackCr12m: 500, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.buybackYieldPct).toBeNull();
    expect(r.notes.some((n) => n.includes("no market cap is stored"))).toBe(true);

    expect(r.netShareholderYieldPct).toBe(5);
    expect(r.notes.some((n) => n.includes("PARTIAL") && n.includes("buyback yield"))).toBe(true);
  });

  test("undisclosed buybacks are excluded but counted and named — an unknown is not a zero", () => {
    const r = computeShareholderYield({
      price: 500, mcapCr: 10000, dpsSum12m: 0, buybackCr12m: 300, unknownBuybackCount: 2, sharesLatest: 10, sharesYearAgo: 10,
    });
    expect(r.buybackYieldPct).toBe(3);
    expect(r.unknownBuybackCount).toBe(2);
    expect(r.notes.some((n) => n.includes("2 buyback events") && n.includes("did not disclose"))).toBe(true);
    expect(r.components.find((c) => c.key === "buybackYieldPct")?.note).toContain("2 undisclosed buybacks excluded");
  });

  test("dividends with no price → leg null + note", () => {
    const r = computeShareholderYield({ price: null, dpsSum12m: 25, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.dividendYieldPct).toBeNull();
    expect(r.notes.some((n) => n.includes("no usable price is stored"))).toBe(true);
  });
});

describe("shareholder-yield — net assembly & verdicts", () => {
  test("full data: 2% div + 1.5% buyback − 0.5% dilution = 3.0 net → STRONG RETURNER (boundary)", () => {
    const r = computeShareholderYield({
      price: 1000, mcapCr: 20000, dpsSum12m: 20, buybackCr12m: 300, sharesLatest: 10.05, sharesYearAgo: 10,
    });
    expect(r.dividendYieldPct).toBe(2);
    expect(r.buybackYieldPct).toBe(1.5);
    expect(r.dilutionPct).toBeCloseTo(0.5, 6);
    expect(r.netShareholderYieldPct).toBe(3);
    expect(r.verdict).toBe("STRONG RETURNER");
  });

  test("2.9 net → RETURNING (below the 3 boundary)", () => {
    const r = computeShareholderYield({ price: 1000, dpsSum12m: 19, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBe(1.9);
    expect(r.verdict).toBe("RETURNING");
  });

  test("1.0 net → RETURNING (boundary inclusive)", () => {
    const r = computeShareholderYield({ price: 1000, dpsSum12m: 10, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBe(1);
    expect(r.verdict).toBe("RETURNING");
  });

  test("0.5 net → NEUTRAL", () => {
    const r = computeShareholderYield({ price: 1000, dpsSum12m: 5, buybackCr12m: 0, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBe(0.5);
    expect(r.verdict).toBe("NEUTRAL");
  });

  test("−1 net → NEUTRAL (boundary inclusive)", () => {
    const r = computeShareholderYield({ price: 1000, dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 10.1, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBeCloseTo(-1, 6);
    expect(r.verdict).toBe("NEUTRAL");
  });

  test("−2 net → DILUTING", () => {
    const r = computeShareholderYield({ price: 1000, dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 10.2, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBeCloseTo(-2, 6);
    expect(r.verdict).toBe("DILUTING");
  });

  test("partial net names EVERY missing leg — dilution-only net is possible and honest", () => {
    const r = computeShareholderYield({ dpsSum12m: null, buybackCr12m: null, sharesLatest: 11, sharesYearAgo: 10 });
    expect(r.netShareholderYieldPct).toBeCloseTo(-10, 6);
    expect(r.verdict).toBe("DILUTING");
    expect(r.notes.some((n) => n.includes("PARTIAL") && n.includes("dividend yield") && n.includes("buyback yield"))).toBe(true);
  });

  test("no leg at all → net null, verdict null, the honest cannot-grade note", () => {
    const r = computeShareholderYield({});
    expect(r.dividendYieldPct).toBeNull();
    expect(r.buybackYieldPct).toBeNull();
    expect(r.dilutionPct).toBeNull();
    expect(r.netShareholderYieldPct).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.notes.some((n) => n.includes("no leg") && n.includes("not computable"))).toBe(true);
  });
});

describe("shareholder-yield — buyback × share-count overlap (the net-payout convention)", () => {
  test("10% disclosed buyback + shares 10cr → 9cr nets to the SINGLE cash figure 10, NOT 20", () => {

    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 0, buybackCr12m: 50, sharesLatest: 9, sharesYearAgo: 10,
    });
    expect(r.buybackYieldPct).toBe(10);
    expect(r.dilutionPct).toBe(-10);
    expect(r.netShareholderYieldPct).toBe(10);
    expect(r.verdict).toBe("STRONG RETURNER");
    expect(r.components.find((c) => c.key === "dilutionPct")?.value).toBe(-10);
    expect(r.notes.some((n) => n.includes("ISSUANCE ONLY"))).toBe(true);
    expect(r.components.find((c) => c.key === "dilutionPct")?.note).toContain(
      "already counted in the buyback cash leg",
    );
  });

  test("10% buyback + shares flat → net 10 (the disclosure-invariant anchor)", () => {
    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 0, buybackCr12m: 50, sharesLatest: 10, sharesYearAgo: 10,
    });
    expect(r.dilutionPct).toBe(0);
    expect(r.netShareholderYieldPct).toBe(10);
  });

  test("the SAME buyback undisclosed (buyback 0, shares fell 10%) still nets to 10 — disclosure must not change the economics", () => {

    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 0, buybackCr12m: 0, sharesLatest: 9, sharesYearAgo: 10,
    });
    expect(r.netShareholderYieldPct).toBe(10);
    expect(r.verdict).toBe("STRONG RETURNER");
    expect(r.notes.some((n) => n.includes("ISSUANCE ONLY"))).toBe(false);
    expect(r.components.find((c) => c.key === "dilutionPct")?.note).toContain(
      "net retirement of shares",
    );
  });

  test("partial overlap: 10% buyback, shares fell only 5% → net 10 (cash leg is the witness; the residual shrink is displayed, not re-added)", () => {
    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 0, buybackCr12m: 50, sharesLatest: 9.5, sharesYearAgo: 10,
    });
    expect(r.dilutionPct).toBe(-5);
    expect(r.netShareholderYieldPct).toBe(10);
  });

  test("buyback counted + issuance on top: 10% buyback, shares ROSE 5% → net 5 (both channels counted exactly once)", () => {

    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 0, buybackCr12m: 50, sharesLatest: 10.5, sharesYearAgo: 10,
    });
    expect(r.dilutionPct).toBeCloseTo(5, 6);
    expect(r.netShareholderYieldPct).toBe(5);
  });

  test("dividends + buyback + falling shares: 5% div + 10% buyback, shares 10cr → 9cr → net 15 (not 25)", () => {

    const r = computeShareholderYield({
      price: 500, mcapCr: 500, dpsSum12m: 25, buybackCr12m: 50, sharesLatest: 9, sharesYearAgo: 10,
    });
    expect(r.dividendYieldPct).toBe(5);
    expect(r.buybackYieldPct).toBe(10);
    expect(r.netShareholderYieldPct).toBe(15);
    expect(r.verdict).toBe("STRONG RETURNER");
  });
});

describe("shareholder-yield — components array (UI contract)", () => {
  test("every component carries key/label/value/note; keys are stable", () => {
    const r = computeShareholderYield({ price: 500, mcapCr: 10000, dpsSum12m: 25, buybackCr12m: 500, sharesLatest: 10, sharesYearAgo: 10 });
    expect(r.components.map((c) => c.key)).toEqual([
      "dividendYieldPct",
      "buybackYieldPct",
      "dilutionPct",
      "netShareholderYieldPct",
    ]);
    for (const c of r.components) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.note.length).toBeGreaterThan(0);
    }

    expect(r.components.find((c) => c.key === "netShareholderYieldPct")?.value).toBe(10);
  });
});
