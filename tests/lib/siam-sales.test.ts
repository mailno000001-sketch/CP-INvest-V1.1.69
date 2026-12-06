import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { SiamSalesRow } from "@/lib/market-data/siam-sales";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/siam-sales");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccSiamSales?: unknown }).__ccSiamSales = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const MONTHLY_TABLE = `<table class="flash">
  <tr><th>Segment</th><th>Sep 2026</th><th>Aug 2026</th></tr>
  <tr><td>Passenger Vehicles</td><td>3,65,666</td><td>3,40,124</td></tr>
  <tr><td>Commercial Vehicles</td><td>82,111</td><td>79,043</td></tr>
</table>`;

const SECTION_TABLE = `<table>
  <tr><th>Category</th><th>September 2026</th><th>August 2026</th></tr>
  <tr><td colspan="3">Domestic Sale &mdash; Passenger Vehicle (Cars, UVs, Vans)</td></tr>
  <tr><td>Passenger Cars</td><td>1,50,000</td><td>1,45,000</td></tr>
  <tr><td>Utility Vehicles</td><td>1,20,000</td><td>1,10,000</td></tr>
  <tr><td>Vans</td><td>10,000</td><td>9,000</td></tr>
  <tr><td>Total</td><td>2,80,000</td><td>2,64,000</td></tr>
  <tr><td>Commercial Vehicles</td><td>82,111</td><td>79,043</td></tr>
  <tr><td>Total</td><td>82,111</td><td>79,043</td></tr>
</table>`;

describe("parseSiamSalesTable — the month-column grid parse", () => {
  test("month columns + a Passenger Vehicles row → one row per month, Indian-grouped figures exact", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseSiamSalesTable(MONTHLY_TABLE);
    expect(rows.length).toBe(2);
    const sep = rows.find((r: SiamSalesRow) => r.periodLabel === "2026-09");
    const aug = rows.find((r: SiamSalesRow) => r.periodLabel === "2026-08");
    expect(sep?.pvDomesticUnits).toBe(365666);
    expect(aug?.pvDomesticUnits).toBe(340124);
    expect(sep?.sourceUrl).toBe(null);
    expect(aug?.sourceUrl).toBe(null);
  });

  test('the tolerant naming ("Passenger Vehicle (Cars, UVs, Vans)" header) + a Total row carries the figure; the next section\'s Total is never harvested', async () => {
    const SUT = await freshSut();
    const rows = SUT.parseSiamSalesTable(SECTION_TABLE);
    expect(rows.length).toBe(2);
    expect(rows.find((r: SiamSalesRow) => r.periodLabel === "2026-09")?.pvDomesticUnits).toBe(280000);
    expect(rows.find((r: SiamSalesRow) => r.periodLabel === "2026-08")?.pvDomesticUnits).toBe(264000);
  });

  test('the "Mon-YY" header form ("Sep-26") → "2026-09"', async () => {
    const SUT = await freshSut();
    const rows = SUT.parseSiamSalesTable(
      `<table><tr><th>Segment</th><th>Sep-26</th></tr><tr><td>Passenger Vehicles</td><td>3,65,666</td></tr></table>`,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]!.periodLabel).toBe("2026-09");
    expect(rows[0]!.pvDomesticUnits).toBe(365666);
  });

  test("an XLSX-shaped text grid (tab-separated rows) parses through the same law", async () => {
    const SUT = await freshSut();
    const grid = ["Segment\tSep 2026\tAug 2026", "Passenger Vehicles\t365666\t3,40,124"].join("\n");
    const rows = SUT.parseSiamSalesTable(grid);
    expect(rows.length).toBe(2);
    expect(rows.find((r: SiamSalesRow) => r.periodLabel === "2026-09")?.pvDomesticUnits).toBe(365666);
    expect(rows.find((r: SiamSalesRow) => r.periodLabel === "2026-08")?.pvDomesticUnits).toBe(340124);
  });

  test("out-of-band figures (900 / 900000) are skipped — never a row", async () => {
    const SUT = await freshSut();
    const html = `<table>
      <tr><th>Segment</th><th>Sep 2026</th><th>Aug 2026</th></tr>
      <tr><td>Passenger Vehicles</td><td>900</td><td>900000</td></tr>
      <tr><td>Total</td><td>900</td><td>900000</td></tr>
    </table>`;
    expect(SUT.parseSiamSalesTable(html)).toEqual([]);
  });

  test("a production-only grid is skipped (never mislabeled as dispatches); garbage/empty → [] — never a throw", async () => {
    const SUT = await freshSut();
    const production = `<table>
      <tr><th>Monthly Production</th><th>Sep 2026</th></tr>
      <tr><td>Passenger Vehicles</td><td>3,90,000</td></tr>
    </table>`;
    expect(SUT.parseSiamSalesTable(production)).toEqual([]);
    expect(SUT.parseSiamSalesTable("")).toEqual([]);
    expect(SUT.parseSiamSalesTable("<div>lorem ipsum dolor sit amet</div>")).toEqual([]);
    expect(SUT.parseSiamSalesTable("<table><tr><td>broken markup")).toEqual([]);
    expect(SUT.parseSiamSalesTable(null as unknown as string)).toEqual([]);
  });
});

describe("parseSiamFigureText — the prose figure parse", () => {
  test("the canonical prose: 'dispatched 3,65,666 units in September 2026' → one row", async () => {
    const SUT = await freshSut();
    const row = SUT.parseSiamFigureText(
      "SIAM reported passenger vehicle makers dispatched 3,65,666 units in September 2026, a modest rise.",
    );
    expect(row?.periodLabel).toBe("2026-09");
    expect(row?.pvDomesticUnits).toBe(365666);
    expect(row?.sourceUrl).toBe(null);
  });

  test("the figure-must-literally-appear gate: a lakh-word figure never lands", async () => {
    const SUT = await freshSut();
    expect(
      SUT.parseSiamFigureText("SIAM said passenger vehicle makers dispatched around 3.66 lakh units in September 2026."),
    ).toBe(null);
    expect(
      SUT.parseSiamFigureText("Passenger vehicle sales of nearly four lakh units were reported for September 2026."),
    ).toBe(null);
  });

  test('the "Mon-YY" prose form ("for Sep-26") → "2026-09"; "sales of … for the month of September 2026" parses too', async () => {
    const SUT = await freshSut();
    const monYy = SUT.parseSiamFigureText("Passenger vehicle makers sold 3,20,000 vehicles for Sep-26, per SIAM.");
    expect(monYy?.periodLabel).toBe("2026-09");
    expect(monYy?.pvDomesticUnits).toBe(320000);
    const monthOf = SUT.parseSiamFigureText(
      "SIAM's flash report puts passenger vehicle sales of 3,41,000 units for the month of September 2026.",
    );
    expect(monthOf?.periodLabel).toBe("2026-09");
    expect(monthOf?.pvDomesticUnits).toBe(341000);
  });

  test("unreadable period → null; an out-of-band prose figure → null; a CV/2W sentence without passenger context → null", async () => {
    const SUT = await freshSut();
    expect(
      SUT.parseSiamFigureText("Passenger vehicle makers dispatched 3,65,666 units in Festember 2026."),
    ).toBe(null);
    expect(SUT.parseSiamFigureText("SIAM reported passenger vehicle makers dispatched 900 units in September 2026.")).toBe(
      null,
    );

    expect(SUT.parseSiamFigureText("Commercial vehicle makers sold 82,000 units in September 2026.")).toBe(null);
  });

  test("garbage/empty prose → null — never a throw", async () => {
    const SUT = await freshSut();
    expect(SUT.parseSiamFigureText("")).toBe(null);
    expect(SUT.parseSiamFigureText("<p>lorem ipsum dolor sit amet</p>")).toBe(null);
    expect(SUT.parseSiamFigureText(null as unknown as string)).toBe(null);
  });
});
