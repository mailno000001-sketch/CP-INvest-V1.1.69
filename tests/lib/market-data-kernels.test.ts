import { describe, expect, test } from "bun:test";
import { splitCsvLine } from "../../src/lib/market-data/csv-line";
import { toIsoDateKey } from "../../src/lib/market-data/nse-csv-dates";
import {
  decodeEntities,
  visibleText,
  istDateKeyFrom,
  normalizeNumericDate,
  monthYearIn,
  isLegacyXls,
  cellText,
  normObj,
} from "../../src/lib/market-data/official-parse-helpers";
import { quarterKeyOf, isQuarterStartDay } from "../../src/lib/market-data/quarterly-estimate";
import { istWeekday } from "../../src/lib/market-data/slot-scheduler";

describe("csv-line — the ONE splitter", () => {
  test("plain cells, both trim modes", () => {
    expect(splitCsvLine("a,b,c")).toEqual(["a", "b", "c"]);
    expect(splitCsvLine(" a , b ", true)).toEqual(["a", "b"]);
    expect(splitCsvLine(" a , b ")).toEqual([" a ", " b "]);
  });
  test("quoted fields with embedded commas + escaped quotes", () => {
    expect(splitCsvLine('"x,y",z')).toEqual(["x,y", "z"]);
    expect(splitCsvLine('"He said ""hi""",2', true)).toEqual(['He said "hi"', "2"]);
    expect(splitCsvLine('"multi\nline"')).toEqual(["multi\nline"]);
  });
  test("empty + single-cell + trailing-comma lines", () => {
    expect(splitCsvLine("")).toEqual([""]);
    expect(splitCsvLine("solo")).toEqual(["solo"]);
    expect(splitCsvLine("a,")).toEqual(["a", ""]);
  });
});

describe("nse-csv-dates — the bhavcopy date home", () => {
  test("dd-Mon-YYYY and already-ISO pass; everything else nulls (never a guess)", () => {
    expect(toIsoDateKey("30-Oct-2026")).toBe("2026-10-30");
    expect(toIsoDateKey("1-jan-2026")).toBe("2026-01-01");
    expect(toIsoDateKey("2026-10-30")).toBe("2026-10-30");
    expect(toIsoDateKey("  30-Oct-2026  ")).toBe("2026-10-30");
    for (const bad of ["", undefined, "30/10/2026", "30-Oct-26", "30-Xyz-2026", "2026/10/30", "30 Oct 2026"]) {
      expect(toIsoDateKey(bad)).toBeNull();
    }
  });
});

describe("official-parse-helpers — the pure parse kit", () => {
  test("decodeEntities: the five HTML entities the government portals use", () => {
    expect(decodeEntities("a &amp; b &lt;c&gt; &quot;q&quot; &#39;s&#39;")).toBe("a & b <c> \"q\" 's'");
    expect(decodeEntities("plain")).toBe("plain");
  });
  test("visibleText strips tags, collapses whitespace, decodes entities", () => {
    expect(visibleText("<p>Hello&nbsp;&amp;   <b>world</b></p>")).toBe("Hello & world");
    expect(visibleText("<td>123</td><td>456</td>")).toBe("123 456");
    expect(visibleText("")).toBe("");
  });
  test("istDateKeyFrom: UTC epoch → IST calendar key (+5:30, no drift)", () => {

    expect(istDateKeyFrom(Date.UTC(2026, 0, 9, 18, 30, 0))).toBe("2026-01-10");
    expect(istDateKeyFrom(Date.UTC(2026, 0, 9, 18, 29, 59))).toBe("2026-01-09");
  });
  test("normalizeNumericDate: DD-first numeric shapes; junk nulls", () => {
    expect(normalizeNumericDate("30.10.2026")).toBe("2026-10-30");
    expect(normalizeNumericDate("30-10-2026")).toBe("2026-10-30");
    expect(normalizeNumericDate("30/10/2026")).toBe("2026-10-30");
    for (const bad of ["2026-10-30" , "32.10.2026", "30.13.2026", "30.10.1999", "30.10.26", "abc"]) {
      expect(normalizeNumericDate(bad)).toBeNull();
    }
  });
  test("monthYearIn: month word + standalone year anywhere in the texts; the caller's floor governs", () => {
    expect(monthYearIn(2016, "UPI statistics for September 2026")).toEqual({ year: 2026, month: 9 });
    expect(monthYearIn(2016, "Sep2026")).toEqual({ year: 2026, month: 9 });
    expect(monthYearIn(2000, "href=/data/2026/october/", "October 2026")).toEqual({ year: 2026, month: 10 });

    expect(monthYearIn(2016, "30 September 26 no wait 2026")).toEqual({ year: 2026, month: 9 });

    expect(monthYearIn(2016, "March 2015")).toBeNull();

    expect(monthYearIn(2016, "September")).toBeNull();
    expect(monthYearIn(2016, "2026")).toBeNull();
    expect(monthYearIn(2016, "")).toBeNull();
  });
  test("isLegacyXls: the OLE2 magic vs the XLSX zip magic", () => {
    const ole = new ArrayBuffer(8);
    new Uint8Array(ole).set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(isLegacyXls(ole)).toBe(true);
    const zip = new ArrayBuffer(4);
    new Uint8Array(zip).set([0x50, 0x4b, 0x03, 0x04]);
    expect(isLegacyXls(zip)).toBe(false);
    expect(isLegacyXls(new ArrayBuffer(2))).toBe(false);
  });
  test("cellText + normObj: the workbook/grid conventions", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(undefined)).toBe("");
    expect(cellText("  x  ")).toBe("  x  ");
    expect(cellText(42)).toBe("42");
    expect(cellText(Number.NaN)).toBe("");
    expect(cellText(true)).toBe("");
    expect(cellText({ result: "formula" } as unknown)).toBe("formula");
    expect(cellText({ richText: [{ text: "ri" }, { text: "ch" }] } as unknown)).toBe("rich");
    expect(cellText({ text: "linked", hyperlink: "http://x" } as unknown)).toBe("linked");
    expect(normObj(null)).toBeNull();
    expect(normObj("str")).toBeNull();
    expect(normObj({ a: 1 })).toEqual({ a: 1 });
  });
});

describe("quarterly-estimate — the quarter-key law (the Apr–Mar Indian FY)", () => {
  test("quarterKeyOf: the FY convention — Apr–Jun Q1, Jan–Mar Q4 of the PRIOR-labeled FY", () => {
    expect(quarterKeyOf("2026-01-15")).toBe("FY2025-26-Q4");
    expect(quarterKeyOf("2026-03-31")).toBe("FY2025-26-Q4");
    expect(quarterKeyOf("2026-04-01")).toBe("FY2026-27-Q1");
    expect(quarterKeyOf("2026-12-31")).toBe("FY2026-27-Q3");
    expect(quarterKeyOf("2026-09-30")).toBe("FY2026-27-Q2");

    expect(quarterKeyOf("2099-05-01")).toBe("FY2099-00-Q1");
  });
  test("isQuarterStartDay: only Jan/Apr/Jul/Oct the 1st", () => {
    expect(isQuarterStartDay("2026-01-01")).toBe(true);
    expect(isQuarterStartDay("2026-04-01")).toBe(true);
    expect(isQuarterStartDay("2026-07-01")).toBe(true);
    expect(isQuarterStartDay("2026-10-01")).toBe(true);
    expect(isQuarterStartDay("2026-02-01")).toBe(false);
    expect(isQuarterStartDay("2026-01-02")).toBe(false);
    expect(isQuarterStartDay("2026-01-31")).toBe(false);
  });
});

describe("slot-scheduler — istWeekday (the market-hours gate's own clock law)", () => {
  test("IST weekday of UTC epochs: Sat/Sun are 6/0, Mon–Fri 1–5", () => {

    expect(istWeekday(Date.UTC(2026, 0, 5, 9, 0, 0))).toBe(1);
    expect(istWeekday(Date.UTC(2026, 0, 9, 9, 0, 0))).toBe(5);
    expect(istWeekday(Date.UTC(2026, 0, 10, 9, 0, 0))).toBe(6);
    expect(istWeekday(Date.UTC(2026, 0, 11, 9, 0, 0))).toBe(0);

    expect(istWeekday(Date.UTC(2026, 0, 10, 20, 0, 0))).toBe(0);
  });
});
