import { describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

const fakeDb = {
  marketFlowDay: { findMany: async () => [], upsert: async () => ({}) },
  marketIndicatorPoint: {
    findFirst: async () => null,
    findMany: async () => [],
    count: async () => 0,
    upsert: async () => ({}),
  },
  verificationLog: { create: async () => ({}) },
  fpiSectorFlowDay: { count: async () => 0, upsert: async () => ({}), findMany: async () => [] },
  liveStock: { findMany: async () => [] },
  earningsDate: { findFirst: async () => null, create: async () => ({}), update: async () => ({}) },
  fundHoldingsCheck: { create: async () => ({}) },
  fundHolding: { count: async () => 0 },
  mutualFund: { update: async () => ({}), findUnique: async () => null },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const FPI_PATH = require.resolve("../../src/lib/market-data/fpi-sector-flows");
const FPI = await import(FPI_PATH + "?iso=wave-e-fpi-test");
const RBI_PATH = require.resolve("../../src/lib/market-data/rbi-official");
const RBI = await import(RBI_PATH + "?iso=wave-e-rbi-test");
const BM_PATH = require.resolve("../../src/lib/market-data/board-meetings");
const BM = await import(BM_PATH + "?iso=wave-e-bm-test");
const IVH_PATH = require.resolve("../../src/lib/market-data/index-valuation-history");
const IVH = await import(IVH_PATH + "?iso=wave-e-ivh-test");
const MFT_PATH = require.resolve("../../src/lib/market-data/mutual-fund-tracker");
const MFT = await import(MFT_PATH + "?iso=wave-e-mft-test");

describe("Wave E1 — NSDL FPI sector flows (pure parsing)", () => {
  test("parseIndianAmount: Indian comma amounts, negatives, blanks → null-honest", () => {
    expect(FPI.parseIndianAmount("4,98,295")).toBe(498295);
    expect(FPI.parseIndianAmount("-3,542")).toBe(-3542);
    expect(FPI.parseIndianAmount("20,25,434")).toBe(2025434);
    expect(FPI.parseIndianAmount("51,915.5")).toBeCloseTo(51915.5, 6);
    expect(FPI.parseIndianAmount(42)).toBe(42);
    expect(FPI.parseIndianAmount("")).toBeNull();
    expect(FPI.parseIndianAmount("…")).toBeNull();
    expect(FPI.parseIndianAmount("N.A.")).toBeNull();
    expect(FPI.parseIndianAmount(null)).toBeNull();
  });

  test("periodEndKey: the fortnight measure headers → the window's END date", () => {
    expect(FPI.periodEndKey("Net Investment October 01-15, 2026")).toBe("2026-10-15");
    expect(FPI.periodEndKey("Net Investment September 16-30, 2026")).toBe("2026-09-30");
    expect(FPI.periodEndKey("AUC as on September 30, 2026")).toBe("2026-09-30");
    expect(FPI.periodEndKey("AUC as on October 15, 2026")).toBe("2026-10-15");
    expect(FPI.periodEndKey("garbage")).toBeNull();
  });

  test("parseNsdlFpiReport: the colspan-24 column map validated against the file's own totals", () => {

    const tr = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    const pad = (n: number) => Array.from({ length: n }, () => "<td>0</td>").join("");

    const mkRow = (sr: string, name: string, aucStart: string, netPrev: string, net: string, aucEnd: string) => {
      const cells: string[] = new Array(98).fill("0");
      cells[0] = sr;
      cells[1] = name;
      cells[2] = aucStart;
      cells[26] = netPrev;
      cells[50] = net;
      cells[74] = aucEnd;
      return tr(cells);
    };
    const html = `<html><body><table>
      <tr><td></td><td></td><td colspan="24">AUC as on September 30, 2026</td><td colspan="24">Net Investment September 16-30, 2026</td><td colspan="24">Net Investment October 01-15, 2026</td><td colspan="24">AUC as on October 15, 2026</td></tr>
      <tr><td></td><td></td><td colspan="12">IN INR Cr.</td><td colspan="12">IN USD Mn</td><td colspan="12">IN INR Cr.</td><td colspan="12">IN USD Mn</td><td colspan="12">IN INR Cr.</td><td colspan="12">IN USD Mn</td></tr>
      <tr><td>Sr. No.</td><td>Sectors</td>${pad(96)}</tr>
      ${mkRow("1", "Financial Services", "20,01,020", "-6,943", "-8,634", "20,35,663")}
      ${mkRow("2", "Healthcare", "5,27,606", "3", "-5,497", "5,04,679")}
      ${mkRow("", "Total", "20,00,000", "-6,000", "-8,000", "20,00,000")}
    </table></body></html>`;
    const parsed = FPI.parseNsdlFpiReport(html);
    expect(parsed.endDateKey).toBe("2026-10-15");
    expect(parsed.prevEndDateKey).toBe("2026-09-30");
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skipped).toBe(2);
    const fin = parsed.rows.find((r: { sector: string }) => r.sector === "Financial Services")!;
    expect(fin.netCr).toBe(-8634);
    expect(fin.prevNetCr).toBe(-6943);
    expect(fin.aucStartCr).toBe(2001020);
    expect(fin.aucEndCr).toBe(2035663);
    const hc = parsed.rows.find((r: { sector: string }) => r.sector === "Healthcare")!;
    expect(hc.netCr).toBe(-5497);
  });

  test("parseNsdlFpiReport: no table / short header → honest notes, zero rows", () => {
    expect(FPI.parseNsdlFpiReport("<html></html>").rows).toHaveLength(0);
    expect(FPI.parseNsdlFpiReport("<html><table><tr><td>x</td></tr></table></html>").note).toBeTruthy();
  });

  test("parseFortnightFileList: the dropdown values → absolute static URLs, newest kept in page order", () => {
    const html = `<select name="ddlfortnighly" id="ddlfortnighly">
      <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Oct152026.html">OCT 15, 2026</option>
      <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Sep302026.html">SEP 30, 2026</option>
      <option value="/other/page.html">not a sector file</option>
    </select>`;
    const files = FPI.parseFortnightFileList(html);
    expect(files).toHaveLength(2);
    expect(files[0]).toBe(
      "https://www.fpi.nsdl.co.in/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Oct152026.html",
    );
  });
});

describe("Wave E2 — RBI official rates + CCIL 10Y G-sec (pure parsing)", () => {
  test("parseRbiPolicyRates: the homepage table, tags stripped, null-honest", () => {
    const html = `<table><tr><td>Policy&nbsp; Rates</td></tr>
      <tr><td>Policy Repo Rate : 5.50% Standing Deposit Facility Rate : 5.25% Marginal Standing Facility Rate : 5.75% Bank Rate : 5.75% Fixed Reverse Repo Rate : 3.35%</td></tr></table>`;
    const r = RBI.parseRbiPolicyRates(html);
    expect(r.repoPct).toBe(5.5);
    expect(r.sdfPct).toBe(5.25);
    expect(r.msfPct).toBe(5.75);
    expect(r.bankRatePct).toBe(5.75);
    expect(r.note).toBe("");
    expect(RBI.parseRbiPolicyRates("<html></html>").repoPct).toBeNull();
    expect(RBI.parseRbiPolicyRates("<html></html>").note).toBeTruthy();
  });

  test("parseCcilIndicativeYields: the central GS 10Y row wins; SDL/state rows excluded; sanity band", () => {
    const tr = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    const html = `<table>
      ${tr(["2026-10-26 00:00:00.0", "9Y-10Y", "6.94% GS 2036", "7.4746"])}
      ${tr(["2026-10-26 00:00:00.0", "10Y", "8.03% KARNATAKA SGS 2036", "8.03"])}
      ${tr(["2026-10-26 00:00:0.0", "5Y", "6.10% GS 2031", "6.35"])}
      ${tr(["bad-date", "10Y", "7% GS 2036", "7.1"])}
      ${tr(["2026-10-26 00:00:00.0", "10Y", "99% GS 2036", "99"])}
    </table>`;
    const p = RBI.parseCcilIndicativeYields(html);

    expect(p.rows).toHaveLength(3);
    expect(p.gsec10y).not.toBeNull();
    expect(p.gsec10y!.tenor).toBe("9Y-10Y");
    expect(p.gsec10y!.security).toBe("6.94% GS 2036");
    expect(p.gsec10y!.yieldPct).toBeCloseTo(7.4746, 6);
    expect(p.gsec10y!.dateKey).toBe("2026-10-26");
  });

  test("crosscheckVerdict: agree inside the tolerance, differ outside, unavailable on nulls", () => {
    expect(RBI.crosscheckVerdict(6.9, 6.95).verdict).toBe("agree");
    expect(RBI.crosscheckVerdict(6.9, 7.4).verdict).toBe("differ");
    expect(RBI.crosscheckVerdict(null, 6.9).verdict).toBe("unavailable");
    expect(RBI.crosscheckVerdict(6.9, null).verdict).toBe("unavailable");
    expect(RBI.crosscheckVerdict(6.9, 6.95).gapPp).toBeCloseTo(0.05, 6);
  });
});

describe("Wave E4 — BSE board-meeting calendar (pure parsing)", () => {
  test("normalizeBseDate: ISO, datetime, and D-Mon-YYYY shapes", () => {
    expect(BM.normalizeBseDate("2026-11-06T00:00:00")).toBe("2026-11-06");
    expect(BM.normalizeBseDate("2026-11-06 00:00:00.0")).toBe("2026-11-06");
    expect(BM.normalizeBseDate("06-Nov-2026")).toBe("2026-11-06");
    expect(BM.normalizeBseDate("31-02-2026")).toBeNull();
    expect(BM.normalizeBseDate("")).toBeNull();
    expect(BM.normalizeBseDate(42)).toBeNull();
  });

  test("parseBseBoardMeetings: bare-array and {table:} shapes; undated rows skipped", () => {
    const payload = [
      { SCRIP_CD: "500325", SLongName: "Reliance Industries", MeetingDate: "2026-11-06T00:00:00", Purpose: "Q2 results" },
      { scrip_cd: "532540", longName: "Titan Company", meetingDate: "07-Nov-2026", purpose: "board meeting for buyback" },
      { SCRIP_CD: "1", SLongName: "No Date Co", Purpose: "x" },
    ];
    const p = BM.parseBseBoardMeetings(payload);
    expect(p.rows).toHaveLength(2);
    expect(p.skipped).toBe(1);
    expect(p.rows[0].meetingDateKey).toBe("2026-11-06");
    expect(p.rows[1].scripCode).toBe("532540");
    const p2 = BM.parseBseBoardMeetings({ table: payload });
    expect(p2.rows).toHaveLength(2);
    expect(BM.parseBseBoardMeetings({ nope: true }).note).toBeTruthy();
    expect(BM.parseBseBoardMeetings("junk").rows).toHaveLength(0);
  });
});

describe("Wave E5 — NIFTY valuation history + own market-median PE (pure)", () => {
  test("parseNiftyValuationHistory: the d-string payload, tolerant key casings", () => {
    const inner = JSON.stringify([
      { Date: "01 Jan 2015", "P/E": "21.5", "P/B": "3.4", "Div Yield": "1.2" },
      { Date: "02-Jan-2015", PE: "21.6", PB: "3.45", DY: "1.19" },
      { Date: "bad", PE: "20" },
      { Date: "03 Jan 2015" },
    ]);
    const p = IVH.parseNiftyValuationHistory({ d: inner });
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0].dateKey).toBe("2015-01-01");
    expect(p.rows[0].pe).toBeCloseTo(21.5, 6);
    expect(p.rows[0].dy).toBeCloseTo(1.2, 6);
    expect(p.rows[1].pe).toBeCloseTo(21.6, 6);
    expect(IVH.parseNiftyValuationHistory({ d: "not json" }).note).toBeTruthy();
    expect(IVH.parseNiftyValuationHistory(null).note).toBeTruthy();
  });

  test("medianOf: odd, even, empty, and non-finite handling", () => {
    expect(IVH.medianOf([5, 1, 3])).toBe(3);
    expect(IVH.medianOf([4, 1, 3, 2])).toBeCloseTo(2.5, 6);
    expect(IVH.medianOf([10])).toBe(10);
    expect(IVH.medianOf([])).toBeNull();
    expect(IVH.medianOf([1, Number.NaN, 3])).toBe(2);
  });
});

describe("Wave E6a — the second-source holdings crosscheck (pure)", () => {
  test("normalizeHoldingName: suffixes/marketing noise stripped", () => {
    expect(MFT.normalizeHoldingName("HDFC Bank Ltd.")).toBe(MFT.normalizeHoldingName("hdfc bank"));
    expect(MFT.normalizeHoldingName("Infosys Limited")).toBe("infosys");
    expect(MFT.normalizeHoldingName("Reliance Industries (MD)")).toBe("reliance industries");
    expect(MFT.normalizeHoldingName("Bajaj Finance")).toBe("bajaj finance");
  });

  test("compareHoldingsReadings: confirmed / partial / differ / unreadable verdicts", () => {
    const a = [
      { stockName: "HDFC Bank Ltd", weightPct: 9.5 },
      { stockName: "ICICI Bank Ltd", weightPct: 8.2 },
      { stockName: "Infosys Ltd", weightPct: 7.1 },
      { stockName: "L&T Ltd", weightPct: 4.0 },
    ];

    const same = [
      { stockName: "HDFC Bank", weightPct: 9.4 },
      { stockName: "ICICI Bank", weightPct: 8.3 },
      { stockName: "Infosys", weightPct: 7.2 },
      { stockName: "L&T", weightPct: 4.1 },
    ];
    const r1 = MFT.compareHoldingsReadings(a, same);
    expect(r1.verdict).toBe("confirmed");
    expect(r1.weightMatchedPct).toBe(100);

    const half = [
      { stockName: "HDFC Bank", weightPct: 9.5 },
      { stockName: "ICICI Bank", weightPct: 8.2 },
      { stockName: "Something Else", weightPct: 5 },
    ];
    const r2 = MFT.compareHoldingsReadings(a, half);
    expect(r2.verdict).toBe("partial");
    expect(r2.weightMatchedPct!).toBeGreaterThan(60);
    expect(r2.weightMatchedPct!).toBeLessThan(63);

    const none = [
      { stockName: "X Co", weightPct: 10 },
      { stockName: "Y Co", weightPct: 9 },
      { stockName: "Z Co", weightPct: 8 },
    ];
    expect(MFT.compareHoldingsReadings(a, none).verdict).toBe("differ");

    const thin = [{ stockName: "HDFC Bank", weightPct: 9.5 }];
    const r4 = MFT.compareHoldingsReadings(a, thin);
    expect(r4.verdict).toBe("unreadable");
    expect(r4.weightMatchedPct).toBeNull();
  });
});
