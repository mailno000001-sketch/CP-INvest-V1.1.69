import { describe, expect, test } from "bun:test";
import { cagr, sipFutureValue } from "../../src/lib/engine/math";
import { lumpsumFV, sipInvested, fixedRiskPosition } from "../../src/lib/engine/planner-math";

describe("lumpsumFV", () => {
  test("10k @ 10% for 2 years = ₹12,100", () => {
    expect(lumpsumFV(10000, 10, 2)).toBeCloseTo(12100, 6);
  });
  test("0% rate and 0 years leave the principal untouched", () => {
    expect(lumpsumFV(50000, 0, 7)).toBeCloseTo(50000, 6);
    expect(lumpsumFV(10000, 10, 0)).toBeCloseTo(10000, 6);
  });
  test("negative rates shrink the corpus; fractional years compound geometrically", () => {
    expect(lumpsumFV(1000, -50, 2)).toBeCloseTo(250, 6);
    expect(lumpsumFV(10000, 5, 0.5)).toBeCloseTo(10246.9508, 3);
  });
  test("invalid inputs → null (p ≤ 0, rate ≤ −100, years < 0, non-finite)", () => {
    expect(lumpsumFV(0, 10, 2)).toBeNull();
    expect(lumpsumFV(-100, 10, 2)).toBeNull();
    expect(lumpsumFV(10000, -100, 2)).toBeNull();
    expect(lumpsumFV(10000, -150, 2)).toBeNull();
    expect(lumpsumFV(10000, 10, -0.01)).toBeNull();
    expect(lumpsumFV(NaN, 10, 2)).toBeNull();
    expect(lumpsumFV(10000, Infinity, 2)).toBeNull();
  });
  test("kernel cross-check: CAGR(principal, FV, years) recovers the entered rate", () => {
    const fv = lumpsumFV(10000, 12, 10);
    expect(fv).not.toBeNull();
    expect(cagr(10000, fv as number, 10)).toBeCloseTo(12, 6);
  });
});

describe("sipInvested", () => {
  test("constant monthly SIP: monthly × 12 × years", () => {
    expect(sipInvested(25000, 10)).toBe(3000000);
    expect(sipInvested(1000, 0.5)).toBe(6000);
    expect(sipInvested(12345, 3.25)).toBe(481455);
  });
  test("kernel cross-check: at 0% return the SIP future value equals the invested total", () => {
    expect(sipFutureValue(25000, 0, 10)).toBeCloseTo(sipInvested(25000, 10) as number, 6);
  });
  test("invalid inputs → null (monthly ≤ 0, years ≤ 0, non-finite)", () => {
    expect(sipInvested(0, 10)).toBeNull();
    expect(sipInvested(-100, 5)).toBeNull();
    expect(sipInvested(1000, 0)).toBeNull();
    expect(sipInvested(1000, -2)).toBeNull();
    expect(sipInvested(NaN, 5)).toBeNull();
    expect(sipInvested(1000, NaN)).toBeNull();
  });
});

describe("fixedRiskPosition", () => {
  test("long: capital 1,00,000 · 1% risk · entry 100 · stop 95 → 200 shares / ₹20,000 / ₹1,000 risk", () => {
    const r = fixedRiskPosition(100000, 1, 100, "long", 95);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(200);
    expect(r?.amount).toBe(20000);
    expect(r?.riskAmount).toBeCloseTo(1000, 6);
  });
  test("capital cap: entry 50 · stop 49.9 · capital 1,000 · 1% → shares capped, actual risk honestly lower", () => {

    const r = fixedRiskPosition(1000, 1, 50, "long", 49.9);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(20);
    expect(r?.amount).toBe(1000);
    expect(r?.riskAmount).toBeCloseTo(2, 6);
  });
  test("short: capital 1,00,000 · 1% risk · entry 100 · stop 110 → 100 shares / ₹10,000 / ₹1,000 risk", () => {
    const r = fixedRiskPosition(100000, 1, 100, "short", 110);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(100);
    expect(r?.amount).toBe(10000);
    expect(r?.riskAmount).toBeCloseTo(1000, 6);
  });
  test("short capital cap: 2% risk · entry 100 · stop 101 → 2,000-share intent capped to 1,000", () => {

    const r = fixedRiskPosition(100000, 2, 100, "short", 101);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(1000);
    expect(r?.amount).toBe(100000);
    expect(r?.riskAmount).toBeCloseTo(1000, 6);
  });
  test("zero shares is a valid honest answer, not null: risk budget < one share's risk", () => {

    const r = fixedRiskPosition(1000, 1, 100, "long", 50);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(0);
    expect(r?.amount).toBe(0);
    expect(r?.riskAmount).toBe(0);
  });
  test("zero shares via capital cap: one share costs more than the whole capital", () => {

    const r = fixedRiskPosition(90, 10, 100, "long", 95);
    expect(r).not.toBeNull();
    expect(r?.shares).toBe(0);
    expect(r?.amount).toBe(0);
    expect(r?.riskAmount).toBe(0);
  });
  test("wrong-side stop → null, NEVER silently inverted (long: stop ≥ entry)", () => {
    expect(fixedRiskPosition(100000, 1, 100, "long", 100)).toBeNull();
    expect(fixedRiskPosition(100000, 1, 100, "long", 105)).toBeNull();
  });
  test("wrong-side stop → null, NEVER silently inverted (short: stop ≤ entry)", () => {
    expect(fixedRiskPosition(100000, 1, 100, "short", 100)).toBeNull();
    expect(fixedRiskPosition(100000, 1, 100, "short", 95)).toBeNull();
  });
  test("invalid scalar inputs → null (capital/entry/stop ≤ 0, risk ≤ 0 or > 100, non-finite)", () => {
    expect(fixedRiskPosition(0, 1, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(-1000, 1, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, 0, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, -1, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, 100.5, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, 1, 0, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, 1, 100, "long", 0)).toBeNull();
    expect(fixedRiskPosition(NaN, 1, 100, "long", 95)).toBeNull();
    expect(fixedRiskPosition(100000, 1, Infinity, "long", 95)).toBeNull();
  });
  test("100% risk budget is allowed (the boundary), 0% is not", () => {

    const r = fixedRiskPosition(500, 100, 100, "long", 95);
    expect(r?.shares).toBe(5);
    expect(r?.amount).toBe(500);
    expect(fixedRiskPosition(500, 0, 100, "long", 95)).toBeNull();
  });
});
