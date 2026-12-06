import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { NpciUpiRow } from "@/lib/market-data/npci-upi";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/npci-upi");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccNpciUpi?: unknown }).__ccNpciUpi = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const STATS_PAGE_FIXTURE = `<html><body>
<main>
<a href="https://www.npci.org.in/pdf/UPI-Product-Performance-Report-September-2026.xls">UPI Product Performance Report September 2026</a>
<a href="/pdf/UPI-Product-Performance-Report-August-2026.xlsx">UPI Product Performance Report (August 2026)</a>
<a href="https://www.npci.org.in/pdf/other-statistics-january-2026.pdf">Other statistics January 2026</a>
</main>
</body></html>`;

const MONTHLY_REPORT_GRID: string[][] = [
  ["UPI Product Performance Report – September 2026"],
  ["Systems", "Volume (In million)", "Value (In Cr)"],
  ["UPI – Unified Payments Interface", "18,234.5", "24,53,112.7"],
  ["IMPS", "543.2", "6,12,345.0"],
  ["NACH – National Automated Clearing House", "421.7", "89,00,112.3"],
  ["UPI Lite", "512.3", "61,234.5"],
];

describe("parseNpciStatisticsLinks — the pure href harvest + date parse", () => {
  test("a Sep-2026 .xls + an Aug-2026 .xlsx harvest; the unrelated pdf is excluded; newest first; relative hrefs absolutize", async () => {
    const SUT = await freshSut();
    const links = SUT.parseNpciStatisticsLinks(STATS_PAGE_FIXTURE);
    expect(links.length).toBe(2);
    expect(links[0]).toEqual({
      url: "https://www.npci.org.in/pdf/UPI-Product-Performance-Report-September-2026.xls",
      year: 2026,
      month: 9,
    });
    expect(links[1]).toEqual({
      url: "https://www.npci.org.in/pdf/UPI-Product-Performance-Report-August-2026.xlsx",
      year: 2026,
      month: 8,
    });
  });

  test("month-name + 3-letter variants, a month carried by the ANCHOR text only, a no-date href excluded, dupes collapsed", async () => {
    const SUT = await freshSut();
    const html = `<html><body>
<a href="https://www.npci.org.in/pdf/UPI-Product-Performance-Report-Sep-2026.xlsx">Sep 2026 report</a>
<a href="https://www.npci.org.in/pdf/upi-monthly-statistics-2026.xlsx">AUGUST 2026 statistics</a>
<a href="https://www.npci.org.in/pdf/upi-product-performance-report.xlsx">the latest report</a>
<a href="https://www.npci.org.in/pdf/UPI-Product-Performance-Report-Sep-2026.xlsx">duplicate of the first</a>
</body></html>`;
    const links = SUT.parseNpciStatisticsLinks(html);
    expect(links.length).toBe(2);
    expect(links[0]).toEqual({
      url: "https://www.npci.org.in/pdf/UPI-Product-Performance-Report-Sep-2026.xlsx",
      year: 2026,
      month: 9,
    });
    expect(links[1]).toEqual({
      url: "https://www.npci.org.in/pdf/upi-monthly-statistics-2026.xlsx",
      year: 2026,
      month: 8,
    });
  });

  test("empty/garbage HTML → [] (never a throw)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseNpciStatisticsLinks("")).toEqual([]);
    expect(SUT.parseNpciStatisticsLinks("<div>no links here</div>")).toEqual([]);
    expect(SUT.parseNpciStatisticsLinks("<<<not-html>>> %%")).toEqual([]);
  });
});

describe("parseNpciUpiSheet — the monthly-report grid (pure)", () => {
  test("header 'Volume (In million)' / 'Value (In Cr)' + the UPI row → 1 row: Indian commas tolerated, label from sourceMonth/sourceYear", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(MONTHLY_REPORT_GRID, 2026, 9);
    expect(rows.length).toBe(1);
    expect(rows[0]).toEqual({ periodLabel: "2026-09", volumeMn: 18234.5, valueCr: 2453112.7, sourceUrl: null });
  });

  test("a HEADERLESS monthly grid → the bare in-band figures (volume 500–40000 Mn, value the ₹ Cr band)", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["UPI Product Performance Report – September 2026"],
        ["Unified Payments Interface", "18,234.5", "24,53,112.7"],
      ],
      2026,
      9,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]).toEqual({ periodLabel: "2026-09", volumeMn: 18234.5, valueCr: 2453112.7, sourceUrl: null });
  });

  test("REGRESSION (review R3-a, 2026-10-30): a HEADERLESS time-series row with an ISO period cell — the period is never read as the volume", async () => {
    const SUT = await freshSut();

    const rows = SUT.parseNpciUpiSheet(
      [
        ["UPI Product Performance Report – the monthly series"],
        ["2026-09", "18,234.5", "24,53,112.7"],
        ["2026-08", "17,890.2", "23,98,441.0"],
      ],
      2026,
      9,
    );
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual({ periodLabel: "2026-09", volumeMn: 18234.5, valueCr: 2453112.7, sourceUrl: null });
    expect(rows[1]).toEqual({ periodLabel: "2026-08", volumeMn: 17890.2, valueCr: 2398441.0, sourceUrl: null });
  });

  test("REGRESSION (review R3-a): the year-first daily form ('2026-09-30' — day ≠ 1, not month-parseable) is a date label too, and a date label in the ANCHORED volume column skips the row", async () => {
    const SUT = await freshSut();

    const daily = SUT.parseNpciUpiSheet(
      [
        ["Unified Payments Interface", "2026-09-30", "18,234.5", "24,53,112.7"],
      ],
      2026,
      9,
    );
    expect(daily.length).toBe(1);
    expect(daily[0].volumeMn).toBe(18234.5);

    const anchored = SUT.parseNpciUpiSheet(
      [
        ["Months", "Volume (In million)", "Value (In Cr)"],
        ["Sep-26", "2026-09-01", "24,53,112.7"],
      ],
      2026,
      9,
    );
    expect(anchored.length).toBe(0);
  });
});

describe("parseNpciUpiSheet — the monthly time-series grid (pure)", () => {
  test("3 month rows (Sep/Aug/Jul 2026) → 3 rows, each with its OWN month label (not the source month)", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["Months", "Volume (In million)", "Value (In Cr)"],
        ["Sep-26", "18,234.5", "24,53,112.7"],
        ["Aug-26", "17,890.2", "23,98,441.0"],
        ["Jul-26", "17,234.9", "23,12,005.3"],
      ],
      2026,
      9,
    );
    expect(rows.length).toBe(3);
    expect(rows[0]).toEqual({ periodLabel: "2026-09", volumeMn: 18234.5, valueCr: 2453112.7, sourceUrl: null });
    expect(rows[1]).toEqual({ periodLabel: "2026-08", volumeMn: 17890.2, valueCr: 2398441.0, sourceUrl: null });
    expect(rows[2]).toEqual({ periodLabel: "2026-07", volumeMn: 17234.9, valueCr: 2312005.3, sourceUrl: null });
  });

  test("the label forms — '09/2026', 'August 2026' and '2026-09' all normalize to their own month", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["Months", "Volume (In million)", "Value (In Cr)"],
        ["09/2026", "18,234.5", "24,53,112.7"],
        ["August 2026", "17,890.2", "23,98,441.0"],
        ["2026-07", "17,234.9", "23,12,005.3"],
      ],
      2026,
      9,
    );
    expect(rows.map((r: NpciUpiRow) => r.periodLabel)).toEqual(["2026-09", "2026-08", "2026-07"]);
  });

  test("a product-labelled row carrying a month ('IMPS | Sep-26 | …') is NEVER the UPI series", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["Systems", "Month", "Volume (In million)", "Value (In Cr)"],
        ["IMPS", "Sep-26", "543.2", "6,12,345.0"],
        ["UPI – Unified Payments Interface", "Sep-26", "18,234.5", "24,53,112.7"],
      ],
      2026,
      9,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]!.volumeMn).toBe(18234.5);
    expect(rows[0]!.periodLabel).toBe("2026-09");
  });
});

describe("parseNpciUpiSheet — the honesty guards (pure)", () => {
  test("an out-of-band volume (99) → the row is SKIPPED, never re-hunted elsewhere in the row", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["Systems", "Volume (In million)", "Value (In Cr)"],
        ["UPI – Unified Payments Interface", "99", "24,53,112.7"],
      ],
      2026,
      9,
    );
    expect(rows).toEqual([]);
  });

  test("a missing value (a dash) → the row lands with valueCr null; an out-of-band value (₹99,999 Cr) → null too", async () => {
    const SUT = await freshSut();
    const missing = SUT.parseNpciUpiSheet(
      [
        ["Systems", "Volume (In million)", "Value (In Cr)"],
        ["UPI – Unified Payments Interface", "18,234.5", "-"],
      ],
      2026,
      9,
    );
    expect(missing.length).toBe(1);
    expect(missing[0]!.volumeMn).toBe(18234.5);
    expect(missing[0]!.valueCr).toBeNull();
    const oobValue = SUT.parseNpciUpiSheet(
      [
        ["Systems", "Volume (In million)", "Value (In Cr)"],
        ["UPI – Unified Payments Interface", "18,234.5", "99,999.0"],
      ],
      2026,
      9,
    );
    expect(oobValue.length).toBe(1);
    expect(oobValue[0]!.valueCr).toBeNull();
  });

  test("'Value (In billion)' → ×100 to ₹ Cr (₹1 bn = ₹100 Cr, the GoI conversion): 2453.1 → 245310", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseNpciUpiSheet(
      [
        ["Systems", "Volume (In million)", "Value (In billion)"],
        ["UPI – Unified Payments Interface", "18,234.5", "2453.1"],
      ],
      2026,
      9,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]!.volumeMn).toBe(18234.5);
    expect(rows[0]!.valueCr).toBe(245310);
  });
});

describe("parseNpciUpiSheet — honest degrade (pure)", () => {
  test("garbage/empty grids → [] (never a throw)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseNpciUpiSheet([], 2026, 9)).toEqual([]);
    expect(SUT.parseNpciUpiSheet([[]], 2026, 9)).toEqual([]);
    expect(SUT.parseNpciUpiSheet([["junk", "cells"], ["no", "numbers"]], 2026, 9)).toEqual([]);
    expect(SUT.parseNpciUpiSheet([["", "", ""], []], 2026, 9)).toEqual([]);
    expect(SUT.parseNpciUpiSheet([["Volume (In million)", "Value (In Cr)"]], 2026, 9)).toEqual([]);
  });
});
