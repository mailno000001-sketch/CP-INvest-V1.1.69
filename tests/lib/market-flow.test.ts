import { describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

const fakeDb = {
  marketFlowDay: {
    upsert: async () => ({}),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const MF_PATH = require.resolve("../../src/lib/market-data/market-flow");
const MF_FRESH = MF_PATH + "?iso=market-flow-test";
if (require.cache[MF_PATH]) delete require.cache[MF_PATH];
const { parseMcAmount, isValidDateKey, parseMoneycontrolFlows, MARKET_FLOW_WINDOW_DAYS } = (await import(MF_FRESH)) as typeof import("../../src/lib/market-data/market-flow");

function mcPage(rows: Array<Record<string, unknown> | null>): string {
  return (
    "<html><body>" +
    `<script id="__NEXT_DATA__">${JSON.stringify({
      props: { pageProps: { FiiDiiData: { fiiDiiData: rows } } },
    })}</script>` +
    "</body></html>"
  );
}

const LIVE_ROW_2026_09_18 = {
  date: "2026-09-18",
  fDate: "Fri 18 Sep, 2026",
  fiiCM: "599.54",
  diiCM: "1,019.69",
  fiiIdxFut: "264.47",
  fiiIdxOpt: "4,404.77",
  fiiStkFut: "-2,197.52",
  fiiStkOpt: "457.24",
  niftyClose: "23,346.40",
  niftyPrevClose: "23,270.60",
  niftyChangePer: "0.33",
  sensexClose: "74,294.96",
  sensexChangePer: "-0.03",
};

describe("parseMcAmount — comma-formatted Moneycontrol amounts", () => {
  test("plain and comma amounts parse to numbers", () => {
    expect(parseMcAmount("599.54")).toBe(599.54);
    expect(parseMcAmount("1,019.69")).toBe(1019.69);
    expect(parseMcAmount("-3,208.76")).toBe(-3208.76);
    expect(parseMcAmount("4,404.77")).toBe(4404.77);
  });

  test("null-honesty: empty/absent/junk cells → null, NEVER 0", () => {
    expect(parseMcAmount("")).toBeNull();
    expect(parseMcAmount("   ")).toBeNull();
    expect(parseMcAmount(null)).toBeNull();
    expect(parseMcAmount(undefined)).toBeNull();
    expect(parseMcAmount("N/A")).toBeNull();
    expect(parseMcAmount("--")).toBeNull();
  });

  test("already-numeric cells pass through; non-finite numbers → null", () => {
    expect(parseMcAmount(42.5)).toBe(42.5);
    expect(parseMcAmount(Number.NaN)).toBeNull();
    expect(parseMcAmount(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseMcAmount({ raw: 5 })).toBeNull();
  });
});

describe("isValidDateKey — real-calendar validation", () => {
  test("accepts real calendar dates", () => {
    expect(isValidDateKey("2026-09-18")).toBe(true);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2000-02-29")).toBe(true);
    expect(isValidDateKey("2026-08-07")).toBe(true);
  });

  test("rejects impossible dates and malformed strings", () => {
    expect(isValidDateKey("2026-09-31")).toBe(false);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("1900-02-29")).toBe(false);
    expect(isValidDateKey("26-09-2026")).toBe(false);
    expect(isValidDateKey("2026-9-18")).toBe(false);
    expect(isValidDateKey("")).toBe(false);
    expect(isValidDateKey(20260918)).toBe(false);
    expect(isValidDateKey("1899-12-31")).toBe(false);
  });
});

describe("parseMoneycontrolFlows — NEXT_DATA window parse", () => {
  test("maps the live row shape onto MarketFlowDay columns", () => {
    const parsed = parseMoneycontrolFlows(mcPage([LIVE_ROW_2026_09_18]));
    expect(parsed.rows.length).toBe(1);
    expect(parsed.skipped).toBe(0);
    const r = parsed.rows[0];
    expect(r.dateKey).toBe("2026-09-18");
    expect(r.fiiNetCr).toBe(599.54);
    expect(r.diiNetCr).toBe(1019.69);
    expect(r.fiiIdxFutCr).toBe(264.47);
    expect(r.fiiIdxOptCr).toBe(4404.77);
    expect(r.fiiStkFutCr).toBe(-2197.52);
    expect(r.fiiStkOptCr).toBe(457.24);
    expect(r.niftyClose).toBe(23346.4);
    expect(r.niftyChangePct).toBe(0.33);
  });

  test("empty cells stay null — a day without a figure is 'not available', not 'no flow'", () => {
    const parsed = parseMoneycontrolFlows(
      mcPage([
        {
          date: "2026-09-17",
          fiiCM: "",
          diiCM: "-3,208.76",
          fiiIdxFut: null,
          fiiIdxOpt: "5,532.36",
          fiiStkFut: "507.77",
          fiiStkOpt: "",
          niftyClose: "",
          niftyChangePer: "",
        },
      ]),
    );
    expect(parsed.rows.length).toBe(1);
    const r = parsed.rows[0];
    expect(r.fiiNetCr).toBeNull();
    expect(r.diiNetCr).toBe(-3208.76);
    expect(r.fiiIdxFutCr).toBeNull();
    expect(r.fiiIdxOptCr).toBe(5532.36);
    expect(r.fiiStkFutCr).toBe(507.77);
    expect(r.fiiStkOptCr).toBeNull();
    expect(r.niftyClose).toBeNull();
    expect(r.niftyChangePct).toBeNull();
  });

  test("rows with impossible dates are skipped and counted, never keyed", () => {
    const parsed = parseMoneycontrolFlows(
      mcPage([
        LIVE_ROW_2026_09_18,
        { date: "2026-09-31", fiiCM: "100", diiCM: "200" },
        { date: "oops", fiiCM: "1" },
        { date: "2026-08-07", fiiCM: "480.24", diiCM: "235.56" },
        null,
      ]),
    );
    expect(parsed.rows.length).toBe(2);
    expect(parsed.skipped).toBe(3);
    expect(parsed.rows.map((r) => r.dateKey)).toEqual(["2026-09-18", "2026-08-07"]);
  });

  test("missing __NEXT_DATA__ script → honest note, zero rows", () => {
    const parsed = parseMoneycontrolFlows("<html><body>no next data here</body></html>");
    expect(parsed.rows).toEqual([]);
    expect(parsed.note).toContain("__NEXT_DATA__");
  });

  test("invalid JSON inside NEXT_DATA → honest note, zero rows", () => {
    const parsed = parseMoneycontrolFlows(
      '<html><script id="__NEXT_DATA__">{not json</script></html>',
    );
    expect(parsed.rows).toEqual([]);
    expect(parsed.note).toContain("not valid JSON");
  });

  test("missing fiiDiiData array → honest note, zero rows", () => {
    const parsed = parseMoneycontrolFlows(
      `<html><script id="__NEXT_DATA__">${JSON.stringify({
        props: { pageProps: { FiiDiiData: {} } },
      })}</script></html>`,
    );
    expect(parsed.rows).toEqual([]);
    expect(parsed.note).toContain("fiiDiiData");
  });

  test("an empty array is reported honestly (no fabricated window)", () => {
    const parsed = parseMoneycontrolFlows(mcPage([]));
    expect(parsed.rows).toEqual([]);
    expect(parsed.skipped).toBe(0);
    expect(parsed.note).toContain("missing/empty");
  });
});

describe("FII/DII history window (owner's order 2026-10-03)", () => {
  test("MARKET_FLOW_WINDOW_DAYS pins the 1-year retention target", () => {
    expect(MARKET_FLOW_WINDOW_DAYS).toBe(365);
  });
});
