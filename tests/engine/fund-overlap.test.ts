import { describe, expect, test } from "bun:test";
import { fundOverlap, normalizeStockName } from "../../src/lib/engine/fund-overlap";

describe("fund-overlap — what diversification actually adds", () => {
  const fundA = [
    { ticker: "HDFCBANK", stockName: "HDFC Bank Ltd", weightPct: 9 },
    { ticker: "RELIANCE", stockName: "Reliance Industries", weightPct: 8 },
    { ticker: "ICICIBANK", stockName: "ICICI Bank", weightPct: 7 },
    { ticker: "INFY", stockName: "Infosys", weightPct: 6 },
  ];
  const fundB = [
    { ticker: "HDFCBANK", stockName: "HDFC Bank Ltd", weightPct: 10 },
    { ticker: "RELIANCE", stockName: "Reliance Industries", weightPct: 7 },
    { ticker: "TCS", stockName: "Tata Consultancy", weightPct: 6 },
    { ticker: "INFY", stockName: "Infosys", weightPct: 5 },
  ];

  test("the overlap coefficient is Σ min(wA, wB)", () => {
    const r = fundOverlap(fundA, fundB);
    expect(r.overlapCoefficient).toBeCloseTo(0.21, 3);
    expect(r.verdict).toBe("PARTIAL");
    expect(r.common).toHaveLength(3);
    expect(r.common[0]!.key).toBe("HDFCBANK");
    expect(r.uniqueToA).toContain("ICICIBANK");
    expect(r.uniqueToB).toContain("TCS");
  });

  test("identical portfolios are near-twins; distinct ones read 0", () => {
    const idx = Array.from({ length: 10 }, (_, i) => ({ ticker: `S${i}`, stockName: `Stock ${i}`, weightPct: 10 }));
    const twins = fundOverlap(idx, idx.map((h) => ({ ...h })));
    expect(twins.overlapCoefficient).toBeCloseTo(1, 6);
    expect(twins.verdict).toBe("NEAR-TWINS");
    const distinct = fundOverlap([{ ticker: "A", stockName: "A", weightPct: 100 }], [{ ticker: "B", stockName: "B", weightPct: 100 }]);
    expect(distinct.overlapCoefficient).toBe(0);
    expect(distinct.verdict).toBe("DISTINCT");
  });

  test("unresolved tickers match on the normalized name (suffixes/punctuation stripped)", () => {
    const byName = fundOverlap(
      [{ ticker: null, stockName: "Bajaj Finance Limited", weightPct: 5 }],
      [{ ticker: null, stockName: "BAJAJ FINANCE LTD.", weightPct: 4 }],
    );
    expect(byName.common).toHaveLength(1);
    expect(byName.overlapCoefficient).toBeCloseTo(0.04, 4);
    expect(normalizeStockName("Bajaj Finance Limited")).toBe("BAJAJ FINANCE");
  });
});
