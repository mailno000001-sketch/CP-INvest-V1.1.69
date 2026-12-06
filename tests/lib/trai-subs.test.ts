import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/trai-subs");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccTraiSubs?: unknown }).__ccTraiSubs = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const PRESS_MAIN = `<html><head><title>TRAI — Telecom Subscribers, September 2026</title></head><body>
<p>New Delhi, 20 October 2026.</p>
<p>Wireless subscribers increased to 1,171.2 million at the end of September 2026, the regulator's monthly subscription data showed.</p>
<p>The broadband subscriber base rose to 945.8 Mn over the same period.</p>
</body></html>`;

const PRESS_QE_JUN = `<html><body><p>Total wireless subscribers stood at 1,171.2 million in the quarter ended June 2026, TRAI reported.</p></body></html>`;

const PRESS_Q2_FY26 = `<html><body><p>Wireless subscribers increased to 1,171.2 million during Q2 FY26, the quarterly indicators report showed.</p></body></html>`;

const PRESS_SEP26 = `<html><body><p>Wireless subscribers reached 1,171.2 million for the month of Sep-26, as per the monthly data.</p></body></html>`;

const PRESS_SPELLED = `<html><body><p>Wireless subscribers increased to eleven hundred and seventy-one million at the end of September 2026, an official statement said.</p></body></html>`;

const PRESS_TRANSFORMED = `<html><body><p>The wireless subscriber base stood at about 1.17 billion at the end of September 2026, unchanged from the prior quarter.</p></body></html>`;

const PRESS_WIRELESS_ONLY = `<html><body><p>Wireless subscribers increased to 1,171.2 million at the end of September 2026. Landline connections continued their decline.</p></body></html>`;

const PRESS_OUT_OF_BAND = `<html><body><p>Wireless subscribers in the metro circles stood at 146.2 million at the end of September 2026.</p></body></html>`;

const PRESS_MIXED_BAND = `<html><body><p>Wireless subscribers increased to 1,171.2 million at the end of September 2026. Broadband subscribers fell to 240.3 million over the same period.</p></body></html>`;

const SHEET_QUARTERS: string[][] = [
  ["Performance Indicators — Subscribers (Mn)", "Mar-26", "Jun-26"],
  ["Total Wireless Subscribers", "1,158.62", "1,171.20"],
  ["Broadband Subscribers", "921.44", "945.80"],
];

const SHEET_NO_DATED: string[][] = [
  ["The Indian Telecom Services Performance Indicators — July-September 2026"],
  ["Total Wireless Subscribers", "1,171.2"],
  ["Broadband Subscribers", "945.8"],
];

describe("parseTraiPressRelease — the figure sentences + the strict figure-in-text gate (pure)", () => {
  test("the monthly release: wireless 1,171.2 million + broadband 945.8 Mn at end-September 2026 → the exact row (the dateline never steals the month)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseTraiPressRelease(PRESS_MAIN)).toEqual({
      periodLabel: "2026-09",
      wirelessMn: 1171.2,
      broadbandMn: 945.8,
      sourceUrl: null,
    });
  });

  test("the period forms: 'quarter ended June 2026' → 2026-06; 'Q2 FY26' → 2026-09 (the Sep quarter END); 'Sep-26' → 2026-09", async () => {
    const SUT = await freshSut();
    const jun = SUT.parseTraiPressRelease(PRESS_QE_JUN);
    expect(jun).toEqual({ periodLabel: "2026-06", wirelessMn: 1171.2, broadbandMn: null, sourceUrl: null });
    const q2 = SUT.parseTraiPressRelease(PRESS_Q2_FY26);
    expect(q2).toEqual({ periodLabel: "2026-09", wirelessMn: 1171.2, broadbandMn: null, sourceUrl: null });
    const sep26 = SUT.parseTraiPressRelease(PRESS_SEP26);
    expect(sep26).toEqual({ periodLabel: "2026-09", wirelessMn: 1171.2, broadbandMn: null, sourceUrl: null });
  });

  test("a figure spelled out or unit-converted never appears as digits → null; only-wireless-present → broadband null", async () => {
    const SUT = await freshSut();
    expect(SUT.parseTraiPressRelease(PRESS_SPELLED)).toBeNull();
    expect(SUT.parseTraiPressRelease(PRESS_TRANSFORMED)).toBeNull();
    expect(SUT.parseTraiPressRelease(PRESS_WIRELESS_ONLY)).toEqual({
      periodLabel: "2026-09",
      wirelessMn: 1171.2,
      broadbandMn: null,
      sourceUrl: null,
    });
  });
});

describe("parseTraiIndicatorSheet — the performance-indicator quarter grid (pure)", () => {
  test("columns Mar-26 + Jun-26, 'Total Wireless Subscribers' + 'Broadband Subscribers' rows → 2 rows with end-month labels", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseTraiIndicatorSheet(SHEET_QUARTERS, 2026, 1);
    expect(rows).toEqual([
      { periodLabel: "2026-03", wirelessMn: 1158.62, broadbandMn: 921.44, sourceUrl: null },
      { periodLabel: "2026-06", wirelessMn: 1171.2, broadbandMn: 945.8, sourceUrl: null },
    ]);
  });

  test("no dated columns → the source-quarter fallback labels ONE row (sourceQuarter 2 of 2026 → the Sep end month)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseTraiIndicatorSheet(SHEET_NO_DATED, 2026, 2)).toEqual([
      { periodLabel: "2026-09", wirelessMn: 1171.2, broadbandMn: 945.8, sourceUrl: null },
    ]);
  });
});

describe("out-of-band figures are skipped, never clipped (pure)", () => {
  test("press: a metro-circle 146.2 Mn (below the 700 Mn floor) → null; broadband 240.3 (below the 400 Mn floor) → broadbandMn null, wireless kept", async () => {
    const SUT = await freshSut();
    expect(SUT.parseTraiPressRelease(PRESS_OUT_OF_BAND)).toBeNull();
    expect(SUT.parseTraiPressRelease(PRESS_MIXED_BAND)).toEqual({
      periodLabel: "2026-09",
      wirelessMn: 1171.2,
      broadbandMn: null,
      sourceUrl: null,
    });
  });

  test("sheet: a 640.2 wireless cell (below the 700 Mn floor) → wirelessMn null, the broadband figure still lands", async () => {
    const SUT = await freshSut();
    expect(
      SUT.parseTraiIndicatorSheet(
        [
          ["Parameters", "Jun-26"],
          ["Total Wireless Subscribers", "640.2"],
          ["Broadband Subscribers", "945.8"],
        ],
        2026,
        1,
      ),
    ).toEqual([{ periodLabel: "2026-06", wirelessMn: null, broadbandMn: 945.8, sourceUrl: null }]);
  });
});

describe("garbage/empty inputs → [] / null, never a throw (pure)", () => {
  test("parseTraiPressRelease: '', a maintenance page, plain text and a figure with no readable period → null", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parseTraiPressRelease("")).not.toThrow();
    expect(SUT.parseTraiPressRelease("")).toBeNull();
    expect(SUT.parseTraiPressRelease("<html><body><p>Site maintenance.</p></body></html>")).toBeNull();

    expect(SUT.parseTraiPressRelease("<<<not-html>>> wireless subscribers 1,171.2 million")).toBeNull();
  });

  test("parseTraiIndicatorSheet: empty grid, junk rows, a non-array and an invalid source quarter/year → []", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parseTraiIndicatorSheet([], 2026, 1)).not.toThrow();
    expect(SUT.parseTraiIndicatorSheet([], 2026, 1)).toEqual([]);
    expect(SUT.parseTraiIndicatorSheet([["junk"]], 2026, 1)).toEqual([]);
    expect(SUT.parseTraiIndicatorSheet("garbage" as unknown as string[][], 2026, 1)).toEqual([]);

    expect(SUT.parseTraiIndicatorSheet([["Total Wireless Subscribers", "1,171.2"]], 2026, 99)).toEqual([]);
    expect(SUT.parseTraiIndicatorSheet([["Total Wireless Subscribers", "1,171.2"]], 1999, 1)).toEqual([]);
  });
});

describe("syncTraiSubs — the honest-degrade sync half (network POISONED)", () => {
  test("a dead network (the datacenter reality: root 200, deep pages unserved) → the documented note, never a throw", async () => {
    const SUT = await freshSut();
    const res = await SUT.syncTraiSubs();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toBe(
      "trai.gov.in deep pages did not serve from this datacenter (root 200) — runs on the owner's machine",
    );
  });
});
