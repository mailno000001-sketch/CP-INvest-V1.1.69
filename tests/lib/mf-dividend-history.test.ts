import { describe, expect, test } from "bun:test";
import {
  parseMfDividendDate,
  parseMoneyCell,
  validDividendPerUnit,
  parseAmfiDividendTable,
  parseGrowwIdcwTable,
  dividendAdjustmentSeries,
  dividendAdjustmentSkipNotes,
  type MfDividendEventRow,
} from "../../src/lib/market-data/mf-dividend-history";

const row = (amfiCode: string, exDateKey: string, dividendPerUnit: number): MfDividendEventRow => ({
  amfiCode,
  schemeName: null,
  exDateKey,
  dividendPerUnit,
  faceValue: null,
  idcwPct: null,
  sourceUrl: null,
  sourceName: "amfi",
  note: null,
});

describe("parseMfDividendDate — every printed shape, junk honestly null", () => {
  test("ISO, dd-mm-yyyy, dd.mm.yyyy, dd/mm/yyyy", () => {
    expect(parseMfDividendDate("2024-02-20")).toBe("2024-02-20");
    expect(parseMfDividendDate("20-02-2024")).toBe("2024-02-20");
    expect(parseMfDividendDate("20.02.2024")).toBe("2024-02-20");
    expect(parseMfDividendDate("20/02/2024")).toBe("2024-02-20");
  });
  test("dd-MMM-yyyy, long-form, and the US shape", () => {
    expect(parseMfDividendDate("20-Feb-2024")).toBe("2024-02-20");
    expect(parseMfDividendDate("27 Feb 2025")).toBe("2025-02-27");
    expect(parseMfDividendDate("February 20, 2024")).toBe("2024-02-20");
    expect(parseMfDividendDate("February 20th, 2024")).toBe("2024-02-20");
  });
  test("junk, implausible, empty → null (never a guess)", () => {
    expect(parseMfDividendDate("")).toBeNull();
    expect(parseMfDividendDate("N/A")).toBeNull();
    expect(parseMfDividendDate("32-13-2024")).toBeNull();
    expect(parseMfDividendDate("not a date at all")).toBeNull();
    expect(parseMfDividendDate("2024-02-20")).not.toBeNull();
  });
});

describe("parseMoneyCell / validDividendPerUnit — the (0, 500] ₹/unit band", () => {
  test("money shapes strip separators and ₹ honestly", () => {
    expect(parseMoneyCell("₹13.5000")).toBe(13.5);
    expect(parseMoneyCell("1,234.50")).toBe(1234.5);
    expect(parseMoneyCell("13.5000 %")).toBe(13.5);
    expect(parseMoneyCell("junk")).toBeNull();
    expect(parseMoneyCell("")).toBeNull();
  });
  test("in-band passes, out-of-band rejected — numbers AND money strings", () => {
    expect(validDividendPerUnit(13.5)).toBe(13.5);
    expect(validDividendPerUnit("₹13.5000")).toBe(13.5);
    expect(validDividendPerUnit(0)).toBeNull();
    expect(validDividendPerUnit(-5)).toBeNull();
    expect(validDividendPerUnit(1000)).toBeNull();
    expect(validDividendPerUnit("1,234.50")).toBeNull();
    expect(validDividendPerUnit("abc")).toBeNull();
    expect(validDividendPerUnit(null)).toBeNull();
  });
});

describe("parseAmfiDividendTable — the AMFI results page shape", () => {
  const AMFI_TABLE = `
  <table class="table table-bordered">
    <thead><tr><th>Sr. No.</th><th>Scheme Name</th><th>Record Date</th><th>Ex Date</th><th>Rate (₹ per unit)</th><th>% of Face Value</th></tr></thead>
    <tbody>
      <tr><td>1</td><td>Aditya Birla Sun Life Frontline Equity Fund</td><td>18-02-2024</td><td>16-02-2024</td><td>₹1.5000</td><td>15.0000 %</td></tr>
      <tr><td>2</td><td>Aditya Birla Sun Life Frontline Equity Fund</td><td>10-08-2023</td><td>08-08-2023</td><td>₹1.2500</td><td>12.5000 %</td></tr>
      <tr><td>3</td><td>Junk Row Fund</td><td>N/A</td><td></td><td>₹2.0000</td><td>20.0000 %</td></tr>
      <tr><td>4</td><td>Junk Rate Fund</td><td>05-05-2022</td><td>04-05-2022</td><td>₹9,999.00</td><td>—</td></tr>
    </tbody>
  </table>`;
  test("header-driven parse: rows with parseable date + in-band rate land, junk drops", () => {
    const rows = parseAmfiDividendTable(AMFI_TABLE, { amfiCode: "120501", sourceUrl: "https://www.amfiindia.com/dividend-history" });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.exDateKey).toBe("2024-02-16");
    expect(rows[0]!.dividendPerUnit).toBe(1.5);
    expect(rows[0]!.idcwPct).toBe(15);
    expect(rows[0]!.sourceName).toBe("amfi");
    expect(rows[0]!.note).toContain("record \"18-02-2024\"");
    expect(rows[1]!.exDateKey).toBe("2023-08-08");

  });
  test("a NAV-history table never qualifies (no rate column shape)", () => {
    const NAV_TABLE = `<table><thead><tr><th>Date</th><th>NAV (₹)</th></tr></thead>
      <tbody><tr><td>16-02-2024</td><td>₹412.30</td></tr></tbody></table>`;
    expect(parseAmfiDividendTable(NAV_TABLE, { amfiCode: "120501", sourceUrl: null })).toHaveLength(0);
  });
  test("empty / malformed input → [] (never a throw)", () => {
    expect(parseAmfiDividendTable("", { amfiCode: "120501", sourceUrl: null })).toHaveLength(0);
    expect(parseAmfiDividendTable("<div>no tables</div>", { amfiCode: "120501", sourceUrl: null })).toHaveLength(0);
  });
});

describe("parseGrowwIdcwTable — the Groww page shape", () => {
  const GROWW_PAGE = `
  <html><body><div id="__NEXT_DATA__" type="application/json"></div>
  <h3>Dividend / IDCW History</h3>
  <table class="tb10Table">
    <thead><tr><th>Ex Date</th><th>Dividend per unit (₹)</th></tr></thead>
    <tbody>
      <tr><td>Feb 16, 2024</td><td>1.5000</td></tr>
      <tr><td>Aug 08, 2023</td><td>1.2500</td></tr>
      <tr><td>May 04, 2022</td><td>1.0000</td></tr>
    </tbody>
  </table>
  <h3>NAV History</h3>
  <table class="tb10Table">
    <thead><tr><th>Date</th><th>NAV (₹)</th></tr></thead>
    <tbody><tr><td>Feb 16, 2024</td><td>412.30</td></tr></tbody>
  </table>
  </body></html>`;
  test("the IDCW table parses; the NAV table NEVER qualifies (its ₹ are prices)", () => {
    const rows = parseGrowwIdcwTable(GROWW_PAGE, { amfiCode: "120501", sourceUrl: "https://groww.in/mutual-funds/x" });
    expect(rows).toHaveLength(3);
    expect(rows[0]!.exDateKey).toBe("2024-02-16");
    expect(rows[0]!.dividendPerUnit).toBe(1.5);
    expect(rows[0]!.sourceName).toBe("groww");
    expect(rows.map((r) => r.dividendPerUnit)).toEqual([1.5, 1.25, 1.0]);
  });
  test("empty input → [] (never a throw)", () => {
    expect(parseGrowwIdcwTable("", { amfiCode: "120501", sourceUrl: null })).toHaveLength(0);
  });
});

describe("dividendAdjustmentSeries — the total-return ladder (known answers)", () => {
  const nav = (dates: string[]): Array<{ dateKey: string; nav: number }> =>
    dates.map((d) => ({ dateKey: d, nav: 100 }));
  const D = (day: number) => `2024-01-${String(day).padStart(2, "0")}`;
  const navLadder = nav([D(1), D(5), D(10), D(20)]);

  test("two ₹5 payouts on NAV 100: 1.05 at d1, unchanged at d5, 1.1025 at d10", () => {
    const rows = [row("120501", D(1), 5), row("120501", D(10), 5)];
    const series = dividendAdjustmentSeries(rows, navLadder);
    const at = (d: string) => series.find((p) => p.dateKey === d)?.factor;
    expect(at(D(1))).toBeCloseTo(1.05, 12);
    expect(at(D(5))).toBeCloseTo(1.05, 12);
    expect(at(D(10))).toBeCloseTo(1.1025, 12);
    expect(at(D(20))).toBeCloseTo(1.1025, 12);
  });

  test("a payout with no NAV on/before its ex-date is skipped HONESTLY (skip notes name it)", () => {
    const rows = [row("120501", "2023-12-31", 5)];
    const series = dividendAdjustmentSeries(rows, navLadder);
    expect(series.every((p) => p.factor === 1)).toBe(true);
    const notes = dividendAdjustmentSkipNotes(rows, navLadder);
    expect(notes.some((n) => n.includes("2023-12-31") && n.includes("no NAV point on/before the ex-date"))).toBe(true);
  });

  test("duplicate payout rows (the same amfiCode|exDate|₹) dedupe — never double-multiplied", () => {
    const rows = [row("120501", D(1), 5), row("120501", D(1), 5)];
    const series = dividendAdjustmentSeries(rows, navLadder);
    expect(series.find((p) => p.dateKey === D(1))?.factor).toBeCloseTo(1.05, 12);
  });

  test("a DIFFERENT ₹ amount on the same date is a distinct payout (both multiply)", () => {

    const rows = [row("120501", D(1), 5), row("120502", D(1), 5)];
    const series = dividendAdjustmentSeries(rows, navLadder);
    expect(series.find((p) => p.dateKey === D(1))?.factor).toBeCloseTo(1.05 * 1.05, 12);
  });

  test("junk NAV points (non-positive / malformed dateKeys) drop with honest notes; NaN guard holds", () => {
    const rows = [row("120501", D(1), 5)];
    const junkNav: Array<{ dateKey: string; nav: number }> = [
      { dateKey: D(1), nav: 0 },
      { dateKey: "not-a-date", nav: 100 },
      { dateKey: D(10), nav: Number.NaN },
      { dateKey: D(10), nav: 100 },
    ];
    const notes = dividendAdjustmentSkipNotes(rows, junkNav);

    expect(notes.some((n) => n.includes("no NAV point on/before the ex-date"))).toBe(true);
    expect(dividendAdjustmentSeries(rows, junkNav).every((p) => Number.isFinite(p.factor))).toBe(true);
  });

  test("empty rows / empty nav → the empty ladder, factors never fabricated", () => {
    expect(dividendAdjustmentSeries([], navLadder)).toHaveLength(4);
    expect(dividendAdjustmentSeries([], navLadder).every((p) => p.factor === 1)).toBe(true);
    expect(dividendAdjustmentSeries([row("120501", D(1), 5)], [])).toHaveLength(0);
  });
});
