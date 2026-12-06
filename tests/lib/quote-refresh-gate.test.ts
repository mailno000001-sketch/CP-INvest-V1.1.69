import { describe, expect, test } from "bun:test";
import { applyQuoteRefresh } from "../../src/lib/market-data/quote-refresh-gate";

const stored = { price: 100, mcap: 10_000, w52H: 120, w52L: 80 };

describe("applyQuoteRefresh — the fast-path gate", () => {
  test("a Yahoo (primary) row refreshes price + the derived fields it serves", () => {
    const out = applyQuoteRefresh(stored, {
      price: 102,
      marketCapCr: 10_200,
      week52High: 121,
      week52Low: 81,
      sourceTier: "yahoo",
    });
    expect(out).toEqual({ price: 102, mcap: 10_200, w52H: 121, w52L: 81 });
  });

  test("an UNTAGGED row is treated as the primary (Yahoo legacy shape)", () => {
    const out = applyQuoteRefresh(stored, { price: 101, marketCapCr: 10_100, sourceTier: null });
    expect(out.price).toBe(101);
    expect(out.mcap).toBe(10_100);
  });

  test("a TradingView fallback row refreshes ONLY the price — the verified mcap/52w stay", () => {
    const out = applyQuoteRefresh(stored, {
      price: 103,
      marketCapCr: 14_500,
      week52High: 150,
      week52Low: 60,
      sourceTier: "tradingview",
    });
    expect(out).toEqual({ price: 103, mcap: 10_000, w52H: 120, w52L: 80 });
  });

  test("a Google Finance fallback row likewise refreshes only the price", () => {
    const out = applyQuoteRefresh(stored, { price: 99, marketCapCr: 99_999, sourceTier: "google-finance" });
    expect(out.price).toBe(99);
    expect(out.mcap).toBe(10_000);
  });

  test("a ₹0-price row refreshes NOTHING (junk never wins)", () => {
    const out = applyQuoteRefresh(stored, { price: 0, marketCapCr: 50_000, sourceTier: "yahoo" });
    expect(out).toEqual(stored);
  });

  test("a null-price row refreshes NOTHING — even its derived fields", () => {

    const out = applyQuoteRefresh(stored, { price: null, marketCapCr: 50_000, sourceTier: "yahoo" });
    expect(out).toEqual(stored);
  });

  test("a NaN-price row refreshes NOTHING", () => {
    const out = applyQuoteRefresh(stored, { price: Number.NaN, sourceTier: "yahoo" });
    expect(out).toEqual(stored);
  });

  test("a primary row leaves stored derived values when it serves null cells", () => {
    const out = applyQuoteRefresh(stored, { price: 105, marketCapCr: null, week52High: null, week52Low: null, sourceTier: "yahoo" });
    expect(out).toEqual({ price: 105, mcap: 10_000, w52H: 120, w52L: 80 });
  });

  test("stored nulls can be FILLED by a fallback tier's row (missing-only cascade)", () => {

    const out = applyQuoteRefresh(
      { price: 100, mcap: null, w52H: null, w52L: null },
      { price: 103, marketCapCr: 9_800, week52High: 118, sourceTier: "tradingview" },
    );

    expect(out).toEqual({ price: 103, mcap: 9_800, w52H: 118, w52L: null });
  });
});
