import { describe, expect, test } from "bun:test";
import { rsLine, rsLineSeries } from "../../src/lib/engine/rs-line";
import type { RsLinePoint } from "../../src/lib/engine/rs-line";

function key(prefix: string, i: number): string {
  return `${prefix}${String(i).padStart(3, "0")}`;
}

function dated(closes: number[], startAt = 0): RsLinePoint[] {
  return closes.map((c, i) => ({ date: key("d", startAt + i), close: c }));
}

function flat(n: number, v: number): number[] {
  return Array.from({ length: n }, () => v);
}

function approx(actual: number | null, expected: number, tol: number): boolean {
  return actual !== null && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

const STOCK_A: number[] = [...flat(100, 100), ...flat(50, 200), ...flat(50, 190)];
const INDEX_A: number[] = [...flat(150, 10000), ...flat(50, 9500)];

describe("RS-LINE · the RS-line confirmation (hand-derived 200-day pair)", () => {
  test("RS at its window high while price sits exactly 5% below its own high → RS_NEW_HIGH_CONFIRMED", () => {
    const r = rsLine(dated(STOCK_A), dated(INDEX_A));
    expect(r.alignedBars).toBe(200);
    expect(approx(r.rs, 200, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 95, 1e-6)).toBe(true);
    expect(r.verdict).toBe("RS_NEW_HIGH_CONFIRMED");
  });

  test("normalization: the RS value at the first aligned bar is 100 (to 6 decimals)", () => {

    const series = rsLineSeries(dated(STOCK_A), dated(INDEX_A));
    expect(series.length).toBe(200);
    expect(series[0].date).toBe("d000");
    expect(series[199].date).toBe("d199");
    expect(approx(series[0].rs, 100, 1e-6)).toBe(true);

    const one = rsLine([{ date: "solo", close: 100 }], [{ date: "solo", close: 1000 }], {
      minAligned: 1,
    });
    expect(one.alignedBars).toBe(1);
    expect(approx(one.rs, 100, 1e-6)).toBe(true);
    expect(approx(one.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(one.pricePctOfHigh, 100, 1e-6)).toBe(true);
    expect(one.verdict).toBe("JOINT_NEW_HIGH");
  });

  test("windowBars 50 clips the price peak out of the window → price also 'at high' → JOINT_NEW_HIGH", () => {

    const r = rsLine(dated(STOCK_A), dated(INDEX_A), { windowBars: 50 });
    expect(approx(r.rs, 200, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 100, 1e-6)).toBe(true);
    expect(r.verdict).toBe("JOINT_NEW_HIGH");
  });

  test("highPct 94 drops the threshold under the price → JOINT_NEW_HIGH on the same pair", () => {

    const r = rsLine(dated(STOCK_A), dated(INDEX_A), { highPct: 94 });
    expect(r.verdict).toBe("JOINT_NEW_HIGH");
  });
});

describe("RS-LINE · verdict truth table", () => {
  test("both RS and price at their window maxima on the last bar → JOINT_NEW_HIGH", () => {

    const stock = dated(Array.from({ length: 200 }, (_, i) => 100 + i));
    const index = dated(flat(200, 10000));
    const r = rsLine(stock, index);
    expect(r.alignedBars).toBe(200);
    expect(approx(r.rs, 299, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 100, 1e-6)).toBe(true);
    expect(r.verdict).toBe("JOINT_NEW_HIGH");
  });

  test("price at its window max while RS lags ~9% below its own high → PRICE_LEADING_RS_LAGGING", () => {

    const stock = dated([...flat(100, 200), ...flat(99, 100), 200]);
    const index = dated([...flat(199, 10000), 11000]);
    const r = rsLine(stock, index);
    expect(r.alignedBars).toBe(200);
    expect(approx(r.rs, 1000 / 11, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 1000 / 11, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 100, 1e-6)).toBe(true);
    expect(r.verdict).toBe("PRICE_LEADING_RS_LAGGING");
  });

  test("both RS and price 25% below their window maxima → NO_CONFIRMATION", () => {

    const stock = dated([...flat(100, 100), ...flat(50, 200), ...flat(50, 150)]);
    const index = dated(flat(200, 10000));
    const r = rsLine(stock, index);
    expect(r.alignedBars).toBe(200);
    expect(approx(r.rs, 150, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 75, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 75, 1e-6)).toBe(true);
    expect(r.verdict).toBe("NO_CONFIRMATION");
  });
});

describe("RS-LINE · alignment floor and inner join", () => {

  const stock100 = dated(Array.from({ length: 100 }, (_, i) => 100 + i));
  const index100 = dated(flat(100, 10000));

  test("100 aligned bars < default minAligned 126 → all nulls + INSUFFICIENT ALIGNED BARS", () => {
    const r = rsLine(stock100, index100);
    expect(r.alignedBars).toBe(100);
    expect(r.rs).toBeNull();
    expect(r.rsPctOfHigh).toBeNull();
    expect(r.pricePctOfHigh).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT ALIGNED BARS");
  });

  test("the floor is strict: minAligned 100 computes on the same pair, 101 abstains", () => {

    const ok = rsLine(stock100, index100, { minAligned: 100 });
    expect(ok.alignedBars).toBe(100);
    expect(approx(ok.rs, 199, 1e-6)).toBe(true);
    expect(approx(ok.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(ok.pricePctOfHigh, 100, 1e-6)).toBe(true);
    expect(ok.verdict).toBe("JOINT_NEW_HIGH");

    const withheld = rsLine(stock100, index100, { minAligned: 101 });
    expect(withheld.alignedBars).toBe(100);
    expect(withheld.rs).toBeNull();
    expect(withheld.verdict).toBeNull();
    expect(withheld.note).toContain("INSUFFICIENT ALIGNED BARS");
  });

  test("inner join drops unmatched dates and re-anchors the normalization at the first SHARED bar", () => {

    const stock = dated(STOCK_A);
    const indexFromD100 = dated([...flat(50, 10000), ...flat(50, 9500)], 100);
    const series = rsLineSeries(stock, indexFromD100);
    expect(series.length).toBe(100);
    expect(series[0].date).toBe("d100");
    expect(approx(series[0].rs, 100, 1e-6)).toBe(true);
    const r = rsLine(stock, indexFromD100, { minAligned: 90 });
    expect(r.alignedBars).toBe(100);
    expect(approx(r.rs, 100, 1e-6)).toBe(true);
    expect(approx(r.rsPctOfHigh, 100, 1e-6)).toBe(true);
    expect(approx(r.pricePctOfHigh, 95, 1e-6)).toBe(true);
    expect(r.verdict).toBe("RS_NEW_HIGH_CONFIRMED");
  });
});

describe("RS-LINE · empty overlap", () => {
  test("non-overlapping date sets → 0 aligned bars + the honest abstention", () => {

    const stock = dated(STOCK_A);
    const index = flat(200, 10000).map((c, i) => ({ date: key("x", i), close: c }));
    const r = rsLine(stock, index);
    expect(r.alignedBars).toBe(0);
    expect(r.rs).toBeNull();
    expect(r.rsPctOfHigh).toBeNull();
    expect(r.pricePctOfHigh).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT ALIGNED BARS");
  });
});

describe("RS-LINE · input order irrelevance", () => {
  test("reversed inputs produce the byte-identical result of the sorted pair", () => {
    const stock = dated(STOCK_A);
    const index = dated(INDEX_A);
    const sorted = rsLine(stock, index);
    expect(rsLine([...stock].reverse(), [...index].reverse())).toEqual(sorted);
  });

  test("differently permuted stock and index sides produce the same result too", () => {

    const stock = dated(STOCK_A);
    const index = dated(INDEX_A);
    const sorted = rsLine(stock, index);
    const stockPerm = [
      ...stock.filter((_, i) => i % 2 === 0),
      ...stock.filter((_, i) => i % 2 === 1),
    ];
    const indexPerm = [
      ...index.filter((_, i) => i % 2 === 1),
      ...index.filter((_, i) => i % 2 === 0),
    ];
    expect(rsLine(stockPerm, indexPerm)).toEqual(sorted);
  });
});
