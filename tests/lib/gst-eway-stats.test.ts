import { describe, expect, test } from "bun:test";
import {
  parseEwayStatsTable,
  GST_EWAY_STATS_URL,
  GST_EWAY_STATS_URL_ALT,
  GST_EWAY_BILLS_BAND,
  GST_EWAY_VALUE_BAND,
} from "../../src/lib/market-data/gst-eway-stats";

describe("parseEwayStatsTable — the (period, bills, value) triples", () => {
  test("the documented row shape parses fully", () => {
    const rows = [["Month", "No. of E-way Bills (in Crore)", "Value (₹ Crore)", "Apr-2025", "10.43", "78,45,678.9"]];
    const out = parseEwayStatsTable(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!.periodLabel).toBe("2025-04");
    expect(out[0]!.billsCr).toBeCloseTo(10.43, 10);
    expect(out[0]!.valueCr).toBeCloseTo(7845678.9, 6);
  });
  test("a per-month row (the fiscal-year block shape)", () => {
    const rows: ReadonlyArray<ReadonlyArray<string | number>> = [
      ["Apr-2025", 10.43, 7845678.9],
      ["May-2025", 10.9, 8012345.6],
    ];
    const out = parseEwayStatsTable(rows);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ periodLabel: "2025-04", billsCr: 10.43, valueCr: 7845678.9 });
    expect(out[1]!.periodLabel).toBe("2025-05");
    expect(out[1]!.billsCr).toBeCloseTo(10.9, 10);
  });
  test("the value column absent → null, never guessed", () => {
    const rows = [["May-2025", "10.9", "n.a."]];
    const out = parseEwayStatsTable(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!.billsCr).toBeCloseTo(10.9, 10);
    expect(out[0]!.valueCr).toBeNull();
  });
  test("the FIRST number after the period decides — out-of-band kills the month", () => {

    const rows = [["Jun-2025", "0.2", "10.5"]];
    const out = parseEwayStatsTable(rows);
    expect(out).toHaveLength(0);
  });
  test("duplicates keep the FIRST occurrence", () => {
    const rows = [
      ["Apr-2025", "10.43", "7845678.9"],
      ["Apr-2025", "10.5", "7900000"],
    ];
    const out = parseEwayStatsTable(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!.billsCr).toBeCloseTo(10.43, 10);
  });
  test("no periods → the honest empty", () => {
    expect(parseEwayStatsTable([["Month", "Bills", "Value"], ["Total", "130", "9500000"]])).toEqual([]);
  });
});

describe("the lane's own contracts", () => {
  test("the URL ladder: the primary portal + its load-balancer twin", () => {
    expect(GST_EWAY_STATS_URL).toBe("https://ewaybillgst.gov.in/Statistics.aspx");
    expect(GST_EWAY_STATS_URL_ALT).toBe("https://ewaybillgst1.gov.in/Statistics.aspx");
  });
  test("the bands are the documented generous ones", () => {
    expect(GST_EWAY_BILLS_BAND).toEqual([0.5, 30]);
    expect(GST_EWAY_VALUE_BAND).toEqual([100_000, 20_000_000]);
  });
});
