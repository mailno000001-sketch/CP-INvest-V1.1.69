import { describe, expect, test } from "bun:test";
import { benchmarkCagrBetween, buildBenchmarkComparison, dividendReinvestmentFactor, totalReturnCagrPct } from "../../src/lib/engine/tri-backtest";

describe("tri-backtest — the dividend reinvestment factor", () => {
  test("Π(1 + a/p): 10@100 and 11@121 compound to exactly 1.2", () => {
    const r = dividendReinvestmentFactor([
      { amount: 10, priceOnExDate: 100 },
      { amount: 11, priceOnExDate: 121 },
    ]);
    expect(r.factor).toBeCloseTo(1.2, 6);
    expect(r.counted).toBe(2);
    expect(r.skipped).toBe(0);
  });

  test("no dividends ⇒ factor exactly 1", () => {
    const r = dividendReinvestmentFactor([]);
    expect(r.factor).toBe(1);
  });

  test("unpriced / zero / negative legs are skipped and counted, never guessed", () => {
    const r = dividendReinvestmentFactor([
      { amount: 10, priceOnExDate: 100 },
      { amount: 5, priceOnExDate: null },
      { amount: 0, priceOnExDate: 200 },
      { amount: -3, priceOnExDate: 200 },
    ]);
    expect(r.factor).toBeCloseTo(1.1, 6);
    expect(r.counted).toBe(1);
    expect(r.skipped).toBe(3);
  });
});

describe("tri-backtest — the dividend-inclusive CAGR", () => {
  test("(200/100 × 1.2)^(1/4) − 1 = 24.4665%", () => {
    expect(totalReturnCagrPct(100, 200, 4, 1.2)).toBeCloseTo(24.4665, 3);
  });

  test("factor 1 degrades to the plain price CAGR", () => {
    expect(totalReturnCagrPct(100, 200, 4, 1)).toBeCloseTo(18.9207, 3);
  });

  test("null guards: non-positive prices, non-positive years, non-positive factor", () => {
    expect(totalReturnCagrPct(0, 200, 4, 1)).toBeNull();
    expect(totalReturnCagrPct(100, 0, 4, 1)).toBeNull();
    expect(totalReturnCagrPct(100, 200, 0, 1)).toBeNull();
    expect(totalReturnCagrPct(100, 200, 4, 0)).toBeNull();
  });
});

describe("tri-backtest — the as-of benchmark window", () => {
  const series = [
    { dateKey: "2022-01-01", value: 100 },
    { dateKey: "2023-01-01", value: 110 },
    { dateKey: "2026-01-01", value: 207.36 },
  ];

  test("1.2^4 over four exact years ⇒ exactly 20%/yr", () => {
    const r = benchmarkCagrBetween(series, "2022-01-01", "2026-01-01");
    expect(r.cagrPct).toBeCloseTo(20, 6);
    expect(r.years).toBeCloseTo(4, 6);
  });

  test("as-of resolution: a fromKey between two points takes the EARLIER point (no look-ahead)", () => {
    const r = benchmarkCagrBetween(series, "2022-06-01", "2026-01-01");
    expect(r.fromKey).toBe("2022-01-01");
  });

  test("a boundary before the series begins ⇒ honest null (never the first point + a stretched span)", () => {
    expect(benchmarkCagrBetween(series, "2021-01-01", "2026-01-01").cagrPct).toBeNull();
    expect(benchmarkCagrBetween(series, "2020-01-01", "2021-01-01").cagrPct).toBeNull();
  });

  test("junk points (non-finite, ≤ 0, malformed dates) are dropped before resolution", () => {
    const r = benchmarkCagrBetween(
      [
        ...series,
        { dateKey: "bad", value: 999 },
        { dateKey: "2024-01-01", value: -5 },
        { dateKey: "2025-01-01", value: Number.NaN },
      ],
      "2022-01-01",
      "2026-01-01",
    );
    expect(r.cagrPct).toBeCloseTo(20, 6);
  });

  test("a reversed window (from ≥ to) is refused with nulls", () => {
    expect(benchmarkCagrBetween(series, "2026-01-01", "2022-01-01").cagrPct).toBeNull();
  });
});

describe("tri-backtest — the side-by-side block (the WAVE-7 EXIT TEST)", () => {
  const pricePoints = [
    { dateKey: "2022-01-01", value: 100 },
    { dateKey: "2026-01-01", value: 146.41 },
  ];
  const triPoints = [
    { dateKey: "2022-01-01", value: 100 },
    { dateKey: "2026-01-01", value: 207.36 },
  ];

  test("price 10%/yr vs TRI 20%/yr: the gap is 10pp, the strategy reads +15pp flattered and +5pp honest", () => {
    const r = buildBenchmarkComparison({ pricePoints, triPoints, fromKey: "2022-01-01", toKey: "2026-01-01", strategyMedianCagrPct: 25 });
    expect(r.priceCagrPct).toBeCloseTo(10, 2);
    expect(r.triCagrPct).toBeCloseTo(20, 2);
    expect(r.dividendGapPp).toBeCloseTo(10, 2);
    expect(r.strategyVsPricePp).toBeCloseTo(15, 2);
    expect(r.strategyVsTriPp).toBeCloseTo(5, 2);
    expect(r.note).toContain("honest");
  });

  test("a missing TRI leg ⇒ the gap and the vs-TRI spread are null and the note names the leg", () => {
    const r = buildBenchmarkComparison({ pricePoints, triPoints: [], fromKey: "2022-01-01", toKey: "2026-01-01", strategyMedianCagrPct: 25 });
    expect(r.dividendGapPp).toBeNull();
    expect(r.strategyVsTriPp).toBeNull();
    expect(r.strategyVsPricePp).toBeCloseTo(15, 2);
    expect(r.note).toContain("NIFTY_50_TRI");
  });

  test("no strategy median ⇒ the benchmarks stand alone, the gap does not need the strategy", () => {
    const r = buildBenchmarkComparison({ pricePoints, triPoints, fromKey: "2022-01-01", toKey: "2026-01-01", strategyMedianCagrPct: null });
    expect(r.strategyVsTriPp).toBeNull();
    expect(r.strategyVsPricePp).toBeNull();
    expect(r.dividendGapPp).toBeCloseTo(10, 2);
  });
});
