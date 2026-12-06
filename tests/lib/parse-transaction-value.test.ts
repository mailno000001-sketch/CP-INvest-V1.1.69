import { describe, expect, test } from "bun:test";

import {
  parseOrderValueCr,
  parseTransactionValueCr,
} from "../../src/lib/market-data/order-tracker";

describe("parseTransactionValueCr (transaction-anchored ₹ parser)", () => {
  test("REVIEWER CASE: sold ₹12 crore of a ₹42,000-crore company → 12, not the mcap", () => {
    const text = "promoter sold ₹12 crore of shares in a ₹42,000-crore company";
    expect(parseTransactionValueCr(text)).toBe(12);

    expect(parseOrderValueCr(text)).toBe(12);
  });

  test("promoter buys shares worth ₹0.31 crore (worth = dealing context, NOT mcap)", () => {
    expect(parseTransactionValueCr("Promoter KISST buys 40,000 shares worth ₹0.31 crore")).toBe(0.31);
  });

  test("mcap in a parenthetical belongs to the SECOND figure", () => {
    const text = "insider sold shares worth Rs 18 crore (market cap Rs 55,000 crore)";
    expect(parseTransactionValueCr(text)).toBe(18);
  });

  test("valued-at introducer excludes the company-size figure", () => {
    expect(parseTransactionValueCr("company valued at ₹1,200 crore raises ₹150 crore")).toBe(150);
  });

  test("ONLY company-size figures → honest null (never a guess)", () => {
    expect(parseTransactionValueCr("XYZ is a ₹42,000-crore company")).toBeNull();
    expect(parseTransactionValueCr("market cap ₹2,50,000 crore")).toBeNull();
  });

  test("plain order-win text behaves like the old parser", () => {
    expect(parseTransactionValueCr("IRB wins ₹1,200 crore order")).toBe(1200);
  });

  test("buyback / issue-size anchors", () => {
    expect(parseTransactionValueCr("buyback offer of ₹2,500 crore opens")).toBe(2500);
    expect(parseTransactionValueCr("the IPO has an issue size of ₹400 crore")).toBe(400);
  });

  test("no ₹ figure → null; junk → null", () => {
    expect(parseTransactionValueCr("no money here")).toBeNull();
    expect(parseTransactionValueCr("")).toBeNull();
  });
});
