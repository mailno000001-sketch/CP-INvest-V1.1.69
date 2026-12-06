import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/amfi-flows");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccAmfiFlows?: unknown }).__ccAmfiFlows = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const LINKS_FIXTURE = `<html><body>
<main>
<a href="https://www.amfiindia.com/sp/amfi-monthly-data-September2026.xlsx">Monthly Data</a>
<a href="https://www.amfiindia.com/themes/amfi_theme/downloads/amfi-monthly-data-Aug2026.xls">Monthly Data</a>
<a href="https://www.amfiindia.com/sp/annual-report-september2026.pdf">Annual Report September 2026</a>
</main>
</body></html>`;

const LINKS_EDGE_FIXTURE = `<html><body>
<a href="/sp/monthly-data-file.xls">Monthly Data — July 2026</a>
<a href="https://www.amfiindia.com/sp/monthly-data-file.xls">Monthly Data (repeat link)</a>
<a href="https://cdn.example.com/sp/amfi-monthly-data-June2026.xlsx">Monthly Data</a>
<a href="/sp/undated-monthly-data.xls">Monthly Data</a>
</body></html>`;

const SHEET_FIXTURE: string[][] = [
  ["Monthly Data — September 2026 (₹ in crore)"],
  ["Scheme Category", "Net Flows (₹ crore)", "AUM (₹ crore)"],
  ["Open-ended: Equity", "18,250.40", "32,45,120.55"],
  ["Open-ended: Debt", "-59,501.10", "18,90,432.80"],
  ["Grand Total", "-41,250.70", "51,35,553.35"],
  [],
  ["SIP Contribution", "₹ 26,544.53", ""],
];

const SHEET_ROW_LABELLED: string[][] = [
  ["Category-wise net flows (₹ crore)"],
  ["Open-ended: Equity", "18,250.40"],
  ["Net Flow — Grand Total", "-41,250.70"],
  ["Sip  Contribution", "26,544.53"],
];

const SHEET_NO_SIP: string[][] = [
  ["Scheme Category", "Net Flows (₹ crore)", "AUM (₹ crore)"],
  ["Open-ended: Equity", "18,250.40", "32,45,120.55"],
  ["Grand Total", "-41,250.70", "51,35,553.35"],
];

const EXPECTED_ROW = { periodLabel: "2026-09", sipCr: 26544.53, netFlowCr: -41250.7, sourceUrl: null };

const PRESS_FIXTURE = `<html><head><title>AMFI Media Release</title></head><body>
<p>Mumbai, 10 October 2026 — The Association of Mutual Funds in India (AMFI) today released its monthly data for the industry.</p>
<p>The SIP contribution of &#8377; 26,545 crore in September 2026 was the highest ever recorded, driven by strong retail participation across categories.</p>
</body></html>`;

const PRESS_SPELLED_FIXTURE = `<html><body><p>The SIP contribution of twenty-six thousand five hundred and forty-five crore in September 2026 remained strong, the industry body said.</p></body></html>`;

const PRESS_SEP26_FIXTURE = `<html><body><p>Mumbai: The SIP contribution of ₹ 26,545 crore in Sep-26 remained robust, AMFI said in its monthly release.</p></body></html>`;

const PRESS_NO_MONTH_FIXTURE = `<html><body><p>The SIP contribution of ₹ 26,545 crore was the highest ever recorded by the industry.</p></body></html>`;

const PRESS_OUT_OF_BAND_FIXTURE = `<html><body><p>The SIP contribution of ₹ 150 crore in September 2026 was recorded by a single small fund house.</p></body></html>`;

const PRESS_NO_SIP_FIXTURE = `<html><body><p>AMFI announced the composition of its new board of directors at its annual general meeting.</p></body></html>`;

describe("parseAmfiMonthlyLinks — the dated monthly-data XLS(X) harvest (pure)", () => {
  test("2 dated XLS(X) hrefs parse with correct {year, month}; the dated PDF is not a workbook", async () => {
    const SUT = await freshSut();
    const links = SUT.parseAmfiMonthlyLinks(LINKS_FIXTURE);
    expect(links.length).toBe(2);
    expect(links[0]).toEqual({
      url: "https://www.amfiindia.com/sp/amfi-monthly-data-September2026.xlsx",
      year: 2026,
      month: 9,
    });
    expect(links[1]).toEqual({
      url: "https://www.amfiindia.com/themes/amfi_theme/downloads/amfi-monthly-data-Aug2026.xls",
      year: 2026,
      month: 8,
    });
  });

  test("the domain + dedupe + anchor-dating laws: off-domain, duplicated and undated links never yield", async () => {
    const SUT = await freshSut();
    const links = SUT.parseAmfiMonthlyLinks(LINKS_EDGE_FIXTURE);
    expect(links.length).toBe(1);
    expect(links[0]).toEqual({
      url: "https://www.amfiindia.com/sp/monthly-data-file.xls",
      year: 2026,
      month: 7,
    });
  });
});

describe("parseAmfiFlowSheet — the workbook grid (pure)", () => {
  test("column-shaped grid: SIP row 26,544.53 + Net-Flows grand total −41,250.70 → the exact row", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseAmfiFlowSheet(SHEET_FIXTURE, 2026, 9);
    expect(rows).toEqual([EXPECTED_ROW]);
  });

  test("row-labelled variant + case/spacing-tolerant 'Sip  Contribution' → the same exact row", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseAmfiFlowSheet(SHEET_ROW_LABELLED, 2026, 9);
    expect(rows).toEqual([EXPECTED_ROW]);
  });

  test("SIP row missing → sipCr null (the net flow still lands); nothing usable → []", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseAmfiFlowSheet(SHEET_NO_SIP, 2026, 9);
    expect(rows).toEqual([{ periodLabel: "2026-09", sipCr: null, netFlowCr: -41250.7, sourceUrl: null }]);

    expect(
      SUT.parseAmfiFlowSheet(
        [
          ["Scheme Category", "Net Flows (₹ crore)"],
          ["Open-ended: Equity", "18,250.40"],
        ],
        2026,
        9,
      ),
    ).toEqual([]);
  });
});

describe("parseAmfiPressRelease — the SIP sentence + the strict figure-in-text gate (pure)", () => {
  test("'The SIP contribution of ₹ 26,545 crore in September 2026 was…' → the row (the earlier October paragraph never steals the month)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseAmfiPressRelease(PRESS_FIXTURE)).toEqual({
      periodLabel: "2026-09",
      sipCr: 26545,
      netFlowCr: null,
      sourceUrl: null,
    });
  });

  test("a figure spelled out in words fails the literal-appear gate → null; no SIP sentence → null; an unreadable month → null", async () => {
    const SUT = await freshSut();
    expect(SUT.parseAmfiPressRelease(PRESS_SPELLED_FIXTURE)).toBeNull();
    expect(SUT.parseAmfiPressRelease(PRESS_NO_SIP_FIXTURE)).toBeNull();
    expect(SUT.parseAmfiPressRelease(PRESS_NO_MONTH_FIXTURE)).toBeNull();
  });

  test("the 'in Sep-26' two-digit-year month form → '2026-09'", async () => {
    const SUT = await freshSut();
    expect(SUT.parseAmfiPressRelease(PRESS_SEP26_FIXTURE)).toEqual({
      periodLabel: "2026-09",
      sipCr: 26545,
      netFlowCr: null,
      sourceUrl: null,
    });
  });
});

describe("out-of-band figures are skipped, never clipped (pure)", () => {
  test("sheet: SIP 150 (below the 8000 Cr floor) → sipCr null; a sheet with nothing else in band → []", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseAmfiFlowSheet(
      [
        ["Net Flow — Grand Total", "-41,250.70"],
        ["SIP Contribution", "150"],
      ],
      2026,
      9,
    );
    expect(rows).toEqual([{ periodLabel: "2026-09", sipCr: null, netFlowCr: -41250.7, sourceUrl: null }]);
    expect(SUT.parseAmfiFlowSheet([["SIP Contribution", "150"]], 2026, 9)).toEqual([]);
  });

  test("press release: ₹ 150 crore → null (below the honest SIP band)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseAmfiPressRelease(PRESS_OUT_OF_BAND_FIXTURE)).toBeNull();
  });
});

describe("garbage/empty inputs → [] / null, never a throw (pure)", () => {
  test("parseAmfiMonthlyLinks: '', non-link HTML and junk markup → []", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parseAmfiMonthlyLinks("")).not.toThrow();
    expect(SUT.parseAmfiMonthlyLinks("")).toEqual([]);
    expect(SUT.parseAmfiMonthlyLinks("<div>no links here</div>")).toEqual([]);
    expect(SUT.parseAmfiMonthlyLinks("<<<not-html>>> %% 26,545")).toEqual([]);
  });

  test("parseAmfiFlowSheet: empty grid, junk rows and an invalid source month/year → []", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parseAmfiFlowSheet([], 2026, 9)).not.toThrow();
    expect(SUT.parseAmfiFlowSheet([], 2026, 9)).toEqual([]);
    expect(SUT.parseAmfiFlowSheet([["junk"]], 2026, 9)).toEqual([]);
    expect(SUT.parseAmfiFlowSheet(SHEET_FIXTURE, 2026, 13)).toEqual([]);
    expect(SUT.parseAmfiFlowSheet(SHEET_FIXTURE, 1999, 9)).toEqual([]);
    expect(SUT.parseAmfiFlowSheet("garbage" as unknown as string[][], 2026, 9)).toEqual([]);
  });

  test("parseAmfiPressRelease: '', an empty page and plain text → null", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parseAmfiPressRelease("")).not.toThrow();
    expect(SUT.parseAmfiPressRelease("")).toBeNull();
    expect(SUT.parseAmfiPressRelease("<html><body><p>Site maintenance.</p></body></html>")).toBeNull();
    expect(SUT.parseAmfiPressRelease("<<<not-html>>> SIP contribution 26,545 crore")).toBeNull();
  });
});

describe("syncAmfiFlows — the honest-degrade sync half (network POISONED)", () => {
  test("a dead network (the datacenter-blocked reality) → the documented note, never a throw", async () => {
    const SUT = await freshSut();
    const res = await SUT.syncAmfiFlows();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toBe("amfiindia.com unreachable from this datacenter — runs on the owner's machine");
  });
});
