import { describe, expect, test } from "bun:test";
import {
  dematPeriodOfCell,
  htmlTablesToRows,
  parseDematAccountsTable,
  NSDL_DEMAT_BAND,
  CDSL_STATS_URL_CANDIDATES,
} from "../../src/lib/market-data/depository-stats";

describe("dematPeriodOfCell — the anchored month labels", () => {
  test("the carried forms parse", () => {
    expect(dematPeriodOfCell("Apr-24")).toEqual({ year: 2024, month: 4 });
    expect(dematPeriodOfCell("April 2024")).toEqual({ year: 2024, month: 4 });
    expect(dematPeriodOfCell("2024-04")).toEqual({ year: 2024, month: 4 });
    expect(dematPeriodOfCell("04/2024")).toEqual({ year: 2024, month: 4 });
    expect(dematPeriodOfCell("Sep'25")).toEqual({ year: 2025, month: 9 });
    expect(dematPeriodOfCell("sept 2025")).toEqual({ year: 2025, month: 9 });
  });
  test("the day-1 ISO form parses (Excel's mmm-yy storage), deeper days do not", () => {
    expect(dematPeriodOfCell("2024-04-01")).toEqual({ year: 2024, month: 4 });
    expect(dematPeriodOfCell("2024-04-15")).toBeNull();
  });
  test("pre-1996 (NSDL's launch) and nonsense reject; a 2-digit year is 20yy by law", () => {
    expect(dematPeriodOfCell("1995-04")).toBeNull();
    expect(dematPeriodOfCell("Apr-95")).toEqual({ year: 2095, month: 4 });
    expect(dematPeriodOfCell("hello")).toBeNull();
    expect(dematPeriodOfCell("")).toBeNull();
  });
});

describe("htmlTablesToRows — the table collapse", () => {
  test("cells strip tags, decode entities, squeeze whitespace", () => {
    const html = "<table><tr><th>Month</th><th>Demat&nbsp;Accounts</th></tr><tr><td>Apr-24</td><td>3,&#8201;50,00,000</td></tr></table>";
    const rows = htmlTablesToRows(html);
    expect(rows).toEqual([
      ["Month", "Demat Accounts"],
      ["Apr-24", "3, 50,00,000"],
    ]);
  });
  test("no tables → no rows", () => {
    expect(htmlTablesToRows("<p>nothing</p>")).toEqual([]);
  });
});

describe("parseDematAccountsTable — the layouts and the conversion", () => {
  test("the TRANSPOSED layout (the NSDL monstat shape): month headers above the label row", () => {
    const rows = [
      ["Particulars", "Apr-24", "May-24", "Jun-24"],
      ["Demat Accounts*", "3,50,00,000", "3,55,00,000", "3,60,00,000"],
    ];
    const out = parseDematAccountsTable(rows, NSDL_DEMAT_BAND);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ periodLabel: "2024-04", accountsCr: 3.5 });
    expect(out[1]).toEqual({ periodLabel: "2024-05", accountsCr: 3.55 });
    expect(out[2]).toEqual({ periodLabel: "2024-06", accountsCr: 3.6 });
  });
  test("the INLINE layout: (period, value) pairs after the label", () => {
    const rows = [
      ["Total demat accounts (crore)", "Apr-24", 4.1, "May-24", 4.2],
    ];
    const out = parseDematAccountsTable(rows, NSDL_DEMAT_BAND);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ periodLabel: "2024-04", accountsCr: 4.1 });
    expect(out[1]).toEqual({ periodLabel: "2024-05", accountsCr: 4.2 });
  });
  test("the label law: a row without BOTH 'demat' and 'account' in the first cell is ignored", () => {

    const rows: ReadonlyArray<ReadonlyArray<string | number>> = [
      ["CDSL Accounts", "Apr-24", 11],
      ["Demat Accounts", "Apr-24", 10.5],
    ];
    const out = parseDematAccountsTable(rows, [0.001, 40]);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ periodLabel: "2024-04", accountsCr: 10.5 });
  });
  test("out-of-band figures are dropped, in-band kept (band [0.001, 25])", () => {
    const rows: ReadonlyArray<ReadonlyArray<string | number>> = [
      ["Particulars", "Apr-24", "May-24"],
      ["Demat Accounts", "3.5", "72.5"],
    ];
    const out = parseDematAccountsTable(rows, [0.001, 25]);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ periodLabel: "2024-04", accountsCr: 3.5 });
  });
  test("no demat row → the honest empty", () => {
    expect(parseDematAccountsTable([["Month", "Value"], ["Foo", "1"]], NSDL_DEMAT_BAND)).toEqual([]);
  });
});

describe("the lane's own contracts", () => {
  test("the CDSL candidate ladder is the documented two-route order", () => {
    expect(CDSL_STATS_URL_CANDIDATES).toHaveLength(2);
    expect(CDSL_STATS_URL_CANDIDATES[0]).toContain("cdslindia.com");
  });
});
