import { describe, expect, test } from "bun:test";
import { dedupeHoldingRows } from "../../src/lib/market-data/holding-dedupe";

describe("dedupeHoldingRows — the unique-key crash guard", () => {
  test("unique rows pass through untouched, order preserved", () => {
    const rows = [
      { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 9.2 },
      { stockName: "Reliance Industries", ticker: "RELIANCE", weightPct: 7.1 },
      { stockName: "Infosys", ticker: null, weightPct: 5.0 },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(0);
    expect(res.rows).toEqual(rows);
    expect(res.duplicateNames).toEqual([]);
  });

  test("exact duplicate stock names: FIRST occurrence wins (weight order — the biggest disclosed position), duplicate dropped + named", () => {
    const rows = [
      { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 9.2 },
      { stockName: "ICICI Bank", ticker: "ICICIBANK", weightPct: 6.4 },
      { stockName: "HDFC Bank", ticker: null, weightPct: 4.1 },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(1);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({ stockName: "HDFC Bank", weightPct: 9.2 });
    expect(res.rows[1]).toMatchObject({ stockName: "ICICI Bank" });
    expect(res.duplicateNames).toEqual(["HDFC Bank"]);
  });

  test("case- and whitespace-insensitive identity (\"HDFC Bank\" === \" hdfc bank \")", () => {
    const rows = [
      { stockName: "HDFC Bank", weightPct: 9.2 },
      { stockName: " hdfc BANK ", weightPct: 3.0 },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(1);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].weightPct).toBe(9.2);
  });

  test("blank/whitespace-only names are dropped as junk", () => {
    const rows = [
      { stockName: "TCS", weightPct: 5 },
      { stockName: "   ", weightPct: 0 },
      { stockName: "", weightPct: 0 },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(2);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].stockName).toBe("TCS");
  });

  test("triple duplicate collapses to one, dropped counted exactly", () => {
    const rows = [
      { stockName: "SBI", weightPct: 8 },
      { stockName: "SBI", weightPct: 4 },
      { stockName: "SBI", weightPct: 2 },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(2);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].weightPct).toBe(8);
  });

  test("duplicateNames list is capped at 8 (log hygiene)", () => {
    const rows: Array<{ stockName: string; weightPct: number }> = [];
    for (let i = 0; i < 12; i++) {
      rows.push({ stockName: `Stock ${i}`, weightPct: 1 });
      rows.push({ stockName: `Stock ${i}`, weightPct: 0.5 });
    }
    const res = dedupeHoldingRows(rows);
    expect(res.dropped).toBe(12);
    expect(res.rows).toHaveLength(12);
    expect(res.duplicateNames.length).toBeLessThanOrEqual(8);
  });

  test("extra row fields ride along untouched (tickerHint / stockSearchId)", () => {
    const rows = [
      { stockName: "Tata Motors", ticker: "TATAMOTORS", weightPct: 4.4, stockSearchId: "groww-123" },
      { stockName: "Tata Motors", ticker: null, weightPct: 1.1, stockSearchId: "groww-999" },
    ];
    const res = dedupeHoldingRows(rows);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ ticker: "TATAMOTORS", stockSearchId: "groww-123" });
  });

  test("empty input → empty output, never throws", () => {
    const res = dedupeHoldingRows([]);
    expect(res.rows).toEqual([]);
    expect(res.dropped).toBe(0);
  });
});
