import { describe, expect, test } from "bun:test";
import { fmtYieldPct, deRatio } from "../../src/lib/market-data/yahoo";

describe("fmtYieldPct — dividend yield normalised to PERCENT both ways (v4.16.5)", () => {
  test("raw fraction → ×100 (live TCS probe: 0.0295 → 2.95)", () => {
    expect(fmtYieldPct({ raw: 0.0295 })).toBeCloseTo(2.95, 10);
  });
  test("fmt string is already percent → parsed as-is", () => {
    expect(fmtYieldPct({ fmt: "2.95%" })).toBeCloseTo(2.95, 10);
  });
  test("raw wins over fmt (Yahoo always sends raw when present)", () => {
    expect(fmtYieldPct({ raw: 0.0123, fmt: "1.23%" })).toBeCloseTo(1.23, 10);
  });
  test("zero yield is a REAL zero, not a fabrication guard", () => {
    expect(fmtYieldPct({ raw: 0 })).toBe(0);
  });
  test("missing/undefined/NaN → null (honest gap)", () => {
    expect(fmtYieldPct(undefined)).toBeNull();
    expect(fmtYieldPct({})).toBeNull();
    expect(fmtYieldPct({ raw: Number.NaN })).toBeNull();
    expect(fmtYieldPct({ fmt: "n/a" })).toBeNull();
  });
});

describe("deRatio — Yahoo's percent-form D/E normalised to the engine RATIO (v4.16.5)", () => {
  test("live TCS probe: 10.211 (percent) → 0.10211× ratio", () => {
    expect(deRatio({ raw: 10.211 })).toBeCloseTo(0.10211, 10);
  });
  test("RELIANCE-class 36.65 → 0.3665×", () => {
    expect(deRatio({ raw: 36.65 })).toBeCloseTo(0.3665, 10);
  });
  test("near-zero leverage survives the division", () => {
    expect(deRatio({ raw: 1.2 })).toBeCloseTo(0.012, 10);
  });
  test("missing/undefined/NaN → null (honest gap)", () => {
    expect(deRatio(undefined)).toBeNull();
    expect(deRatio({})).toBeNull();
    expect(deRatio({ raw: Number.NaN })).toBeNull();
  });
});
