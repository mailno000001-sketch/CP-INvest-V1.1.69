import { describe, expect, test } from "bun:test";
import {
  blockDealTilt,
  type BlockDealObs,
} from "../../src/lib/engine/block-deal-tilt";

const approx = (a: number | null, e: number, tol = 1e-9): boolean =>
  a !== null && Math.abs(a - e) <= tol;

const CAVEAT =
  "block deals may be negotiated crosses, not open-market conviction";

function deal(over: Partial<BlockDealObs> = {}): BlockDealObs {
  return {
    dateKey: "2025-06-01",
    buyerName: "ACME CAPITAL",
    sellerName: "VENDOR SELLER",
    qty: 1_000_000,
    price: 105,
    valueCr: 25,
    dayClose: 100,
    ...over,
  };
}

describe("BLOCK-DEAL TILT — abstain honesty", () => {
  test("no deals at all → abstain, nothing fabricated", () => {
    const r = blockDealTilt([], "2025-06-30");
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(0);
    expect(r.serialBuyers).toEqual([]);
    expect(r.premiumMedianPct).toBeNull();
    expect(r.verdict).toContain("ABSTAIN");
    expect(r.notes).toContain(CAVEAT);
  });

  test("stale window: every deal older than the 120-day cutoff → abstain with the staleness cited", () => {

    const r = blockDealTilt(
      [deal({ dateKey: "2025-01-15", valueCr: 500 })],
      "2025-06-30"
    );
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(0);
    expect(r.verdict).toContain("ABSTAIN");
    expect(r.verdict).toContain("166 days stale");
    expect(r.notes.some((n) => n.includes("carry zero weight"))).toBe(true);
  });

  test("look-ahead guard: deals dated after the as-of date are excluded → abstain", () => {
    const r = blockDealTilt(
      [deal({ dateKey: "2025-07-01" }), deal({ dateKey: "2025-08-15" })],
      "2025-06-30"
    );
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(0);
    expect(r.verdict).toContain("ABSTAIN");
    expect(r.notes.some((n) => n.includes("look-ahead"))).toBe(true);
  });

  test("invalid as-of key (impossible date or junk) → abstain, no window", () => {

    const impossible = blockDealTilt([deal()], "2025-06-31");
    expect(impossible.tilt).toBeNull();
    expect(impossible.sampleCount).toBe(0);
    expect(impossible.verdict).toContain("ABSTAIN");
    const junk = blockDealTilt([deal()], "not-a-date");
    expect(junk.tilt).toBeNull();
    expect(junk.verdict).toContain("as-of");
  });

  test("all deals lack a day close and no serial buyer → abstain (never a guessed premium)", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", buyerName: "BEAR", dayClose: null, price: 120 }),
        deal({ dateKey: "2025-05-15", buyerName: "BULL", dayClose: null, price: 130 }),
        deal({ dateKey: "2025-06-05", buyerName: "NEUTRAL", dayClose: Number.NaN, price: 140 }),
      ],
      "2025-06-30"
    );
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(3);
    expect(r.serialBuyers).toEqual([]);
    expect(r.premiumMedianPct).toBeNull();
    expect(r.verdict).toContain("ABSTAIN");
    expect(r.verdict).toContain("day close");
    expect(r.notes.some((n) => n.includes("no in-window deal pairs"))).toBe(true);
  });
});

describe("BLOCK-DEAL TILT — core legs", () => {
  test("3 deals, same buyer, all at a +5% premium → tilt +0.80 with the serial buyer listed", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-05", valueCr: 10 }),
        deal({ dateKey: "2025-05-20", valueCr: 20, price: 210, dayClose: 200 }),
        deal({ dateKey: "2025-06-30", valueCr: 40, price: 52.5, dayClose: 50 }),
      ],
      "2025-06-30"
    );
    expect(r.sampleCount).toBe(3);
    expect(r.serialBuyers).toEqual(["ACME CAPITAL"]);
    expect(approx(r.premiumMedianPct, 5)).toBe(true);
    expect(approx(r.tilt, 0.8)).toBe(true);
    expect((r.tilt ?? -1) >= 0.5).toBe(true);
    expect(r.verdict).toContain("+5.0%");
    expect(r.verdict).toContain("₹40.0 cr");
    expect(r.verdict).toContain("ACME CAPITAL");
    expect(r.notes).toContain(CAVEAT);
  });

  test("discount prints → tilt −0.50 (distribution-leaning)", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", buyerName: "BEAR FUND", price: 95, valueCr: 10 }),
        deal({ dateKey: "2025-05-15", buyerName: "GRIZZLY LLC", price: 190, dayClose: 200, valueCr: 20 }),
        deal({ dateKey: "2025-06-05", buyerName: "SHORT HOUSE", price: 47.5, dayClose: 50, valueCr: 30 }),
      ],
      "2025-06-30"
    );
    expect(approx(r.premiumMedianPct, -5)).toBe(true);
    expect(r.serialBuyers).toEqual([]);
    expect(approx(r.tilt, -0.5)).toBe(true);
    expect((r.tilt ?? 0) < 0).toBe(true);
    expect(r.verdict).toContain("-5.0%");
    expect(r.verdict).toContain("distribution-leaning");
  });

  test("120-day cutoff: boundary day is IN, one day older is OUT, future is OUT", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-03-01", buyerName: "REPEAT BUYER", price: 80, valueCr: 500 }),
        deal({ dateKey: "2025-03-02", buyerName: "Repeat Buyer", price: 104, valueCr: 10 }),
        deal({ dateKey: "2025-04-15", buyerName: "REPEAT BUYER", price: 106, valueCr: 20 }),
        deal({ dateKey: "2025-06-01", buyerName: "THIRD PARTY", price: 108, valueCr: 40 }),
        deal({ dateKey: "2025-07-05", buyerName: "REPEAT BUYER", price: 200, valueCr: 999 }),
      ],
      "2025-06-30"
    );
    expect(r.sampleCount).toBe(3);
    expect(r.serialBuyers).toEqual([]);
    expect(approx(r.premiumMedianPct, 6)).toBe(true);
    expect(approx(r.tilt, 0.54)).toBe(true);
    expect(r.verdict).toContain("2025-03-02");
    expect(r.notes.some((n) => n.includes("carry zero weight"))).toBe(true);
    expect(r.notes.some((n) => n.includes("look-ahead"))).toBe(true);
  });

  test("name normalisation (trim + uppercase) merges one buyer; the ±2% flat band adds nothing", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-02", buyerName: "  acme capital  ", price: 100, valueCr: 5 }),
        deal({ dateKey: "2025-05-12", buyerName: "Acme Capital", price: 120, dayClose: 120, valueCr: 15 }),
        deal({ dateKey: "2025-06-20", buyerName: "ACME CAPITAL", price: 80, dayClose: 80, valueCr: 25 }),
      ],
      "2025-06-30"
    );
    expect(r.serialBuyers).toEqual(["ACME CAPITAL"]);
    expect(approx(r.premiumMedianPct, 0)).toBe(true);
    expect(approx(r.tilt, 0.3)).toBe(true);
    expect(r.verdict).toContain("neutral band");
    expect(r.verdict).toContain("ACME CAPITAL (3 deals)");
  });

  test("largest deal has no day close → its leg is NEUTRAL, never guessed; even-count median averages the middle pair", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", buyerName: "PARAG", sellerName: "S1", price: 104, valueCr: 10 }),
        deal({ dateKey: "2025-05-10", buyerName: "QUANT", sellerName: "S2", price: 106, dayClose: null, valueCr: 99 }),
        deal({ dateKey: "2025-06-01", buyerName: "RADIO", sellerName: "S3", price: 108, valueCr: 20 }),
      ],
      "2025-06-30"
    );
    expect(approx(r.premiumMedianPct, 6)).toBe(true);
    expect(approx(r.tilt, 0.24)).toBe(true);
    expect(r.verdict).toContain("₹99.0 cr");
    expect(r.verdict).toContain("neutral");
    expect(r.notes.some((n) => n.includes("not guessed"))).toBe(true);
  });

  test("serial cap: two serial buyers × 0.30 = 0.60 → capped at +0.50", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", buyerName: "ALPHA FUND", price: 100, valueCr: 1 }),
        deal({ dateKey: "2025-05-10", buyerName: "ALPHA FUND", price: 100, valueCr: 2 }),
        deal({ dateKey: "2025-05-20", buyerName: "ALPHA FUND", price: 100, valueCr: 3 }),
        deal({ dateKey: "2025-06-01", buyerName: "BETA FUND", price: 100, valueCr: 1 }),
        deal({ dateKey: "2025-06-10", buyerName: "BETA FUND", price: 100, valueCr: 2 }),
        deal({ dateKey: "2025-06-20", buyerName: "BETA FUND", price: 100, valueCr: 3 }),
      ],
      "2025-06-30"
    );
    expect(r.serialBuyers).toEqual(["ALPHA FUND", "BETA FUND"]);
    expect(approx(r.tilt, 0.5)).toBe(true);
    expect(r.verdict).toContain("+0.50");
    expect(r.notes.some((n) => n.includes("capped"))).toBe(true);
  });

  test("NaN ₹ value never leaks into legs, verdict or notes", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", valueCr: Number.NaN }),
        deal({ dateKey: "2025-05-20", valueCr: 5 }),
        deal({ dateKey: "2025-06-10", valueCr: 10 }),
      ],
      "2025-06-30"
    );
    expect(approx(r.tilt, 0.8)).toBe(true);
    expect(r.tilt !== null && Number.isFinite(r.tilt)).toBe(true);
    expect(r.verdict.includes("NaN")).toBe(false);
    expect(r.notes.join(" ").includes("NaN")).toBe(false);
    expect(r.notes.some((n) => n.includes("₹ value"))).toBe(true);
  });

  test("no closes anywhere BUT a serial buyer exists → tilt from the serial leg alone (+0.30)", () => {

    const r = blockDealTilt(
      [
        deal({ dateKey: "2025-05-01", buyerName: "GHOST CLOSES", dayClose: null, price: 100, valueCr: 10 }),
        deal({ dateKey: "2025-05-15", buyerName: "GHOST CLOSES", dayClose: null, price: 100, valueCr: 20 }),
        deal({ dateKey: "2025-06-01", buyerName: "GHOST CLOSES", dayClose: null, price: 100, valueCr: 30 }),
      ],
      "2025-06-30"
    );
    expect(approx(r.tilt, 0.3)).toBe(true);
    expect(r.premiumMedianPct).toBeNull();
    expect(r.serialBuyers).toEqual(["GHOST CLOSES"]);
    expect(r.verdict).toContain("no median premium");
  });

  test("a single fully-priced deal is computed but flagged fragile", () => {

    const r = blockDealTilt(
      [deal({ dateKey: "2025-06-01", buyerName: "SOLO BUYER", price: 110, valueCr: 50 })],
      "2025-06-30"
    );
    expect(approx(r.tilt, 0.7)).toBe(true);
    expect(r.notes.some((n) => n.includes("only 1 deal"))).toBe(true);
  });
});

describe("BLOCK-DEAL TILT — honesty notes", () => {
  test("the negotiated-cross caveat rides on every result, computed or abstained", () => {
    const cases = [
      blockDealTilt([], "2025-06-30"),
      blockDealTilt([deal({ dateKey: "2025-01-15" })], "2025-06-30"),
      blockDealTilt([deal({ dayClose: null, buyerName: "X" })], "2025-06-30"),
      blockDealTilt([deal()], "2025-06-30"),
    ];
    for (const r of cases) {
      expect(r.notes).toContain(CAVEAT);
    }
  });
});
