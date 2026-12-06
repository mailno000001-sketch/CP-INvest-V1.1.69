import { describe, expect, test } from "bun:test";
import {
  parseNseHolidayDate,
  parseNseHolidayHtml,
  NSE_HOLIDAYS_URL,
} from "../../src/lib/market-data/trading-holidays";

describe("parseNseHolidayDate — NSE's day-month-year form", () => {
  test("valid forms parse to ISO dateKeys", () => {
    expect(parseNseHolidayDate("15-Jan-2026")).toBe("2026-01-15");
    expect(parseNseHolidayDate("1-Jan-2026")).toBe("2026-01-01");
    expect(parseNseHolidayDate("25-Dec-2025")).toBe("2025-12-25");
    expect(parseNseHolidayDate("2-Oct-2026")).toBe("2026-10-02");
    expect(parseNseHolidayDate("10-Sept-2027")).toBe("2027-09-10");
  });

  test("the real-calendar roundtrip rejects impossible dates", () => {
    expect(parseNseHolidayDate("31-Feb-2026")).toBeNull();
    expect(parseNseHolidayDate("32-Jan-2026")).toBeNull();
    expect(parseNseHolidayDate("00-Jan-2026")).toBeNull();
  });

  test("the year band (2015–2035) and malformed cells → null", () => {
    expect(parseNseHolidayDate("15-Jan-1999")).toBeNull();
    expect(parseNseHolidayDate("15-Jan-2099")).toBeNull();
    expect(parseNseHolidayDate("15/Jan/2026")).toBeNull();
    expect(parseNseHolidayDate("")).toBeNull();
    expect(parseNseHolidayDate("Republic Day")).toBeNull();
  });
});

describe("parseNseHolidayHtml — the equities calendar, latest year wins", () => {
  const FIXTURE = `
<html><body>
<h2>Holidays for the calendar year 2019 - Equities</h2>
<table><tr><td>Sr. No</td><td>Date</td><td>Day</td><td>Description</td></tr>
<tr><td>1</td><td>26-Jan-2019</td><td>Saturday</td><td>Republic Day</td></tr></table>
<h2>Holidays for the calendar year 2026 - Equities</h2>
<p>The following trading holidays shall be observed.</p>
<table><tr><td>Sr. No</td><td>Date</td><td>Day</td><td>Description</td></tr>
<tr><td>1</td><td>26-Jan-2026</td><td>Monday</td><td>Republic Day</td></tr>
<tr><td>2</td><td>15-Jan-2026</td><td>Thursday</td><td>Makar Sankranti / Pongal</td></tr>
<tr><td>3</td><td>junk-row</td><td>—</td><td>malformed date — counted, skipped</td></tr></table>
<h3>Holidays falling on Saturday / Sunday</h3>
<table><tr><td>Sr. No</td><td>Date</td><td>Day</td><td>Description</td></tr>
<tr><td>1</td><td>05-Apr-2026</td><td>Sunday</td><td>Annual Bank closing</td></tr></table>
</body></html>`;

  test("the 2026 equities table wins over the stale 2019 section", () => {
    const r = parseNseHolidayHtml(FIXTURE);
    expect(r).not.toBeNull();
    expect(r!.year).toBe(2026);
    expect(r!.rows).toHaveLength(2);
    expect(r!.rows[0]).toEqual({ dateKey: "2026-01-26", occasion: "Republic Day" });
    expect(r!.rows[1]).toEqual({ dateKey: "2026-01-15", occasion: "Makar Sankranti / Pongal" });
    expect(r!.skipped).toBe(1);
  });

  test("no equities heading / no holiday table → null (never a fabricated calendar)", () => {
    expect(parseNseHolidayHtml("<html><body><p>nothing here</p></body></html>")).toBeNull();
    expect(parseNseHolidayHtml("")).toBeNull();

    expect(
      parseNseHolidayHtml("<h2>Holidays for the calendar year 2026 - Equities</h2><p>no table</p>"),
    ).toBeNull();
  });

  test("the page URL is NSE's live exchange-communication page (the live-verified source)", () => {
    expect(NSE_HOLIDAYS_URL).toBe("https://www.nseindia.com/resources/exchange-communication-holidays");
  });
});
