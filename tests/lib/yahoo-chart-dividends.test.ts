import { beforeEach, describe, expect, test } from "bun:test";

const Y_PATH = require.resolve("../../src/lib/market-data/yahoo");
const Y_FRESH = Y_PATH + "?iso=yahoo-chart-dividends-test";
if (require.cache[Y_PATH]) delete require.cache[Y_PATH];
const { getChartWithDividends, parseChartDividendEvents } = (await import(Y_FRESH)) as typeof import("../../src/lib/market-data/yahoo");

const sec = (y: number, m0: number, d: number, h = 0, min = 0) =>
  Math.floor(Date.UTC(y, m0, d, h, min) / 1000);

describe("parseChartDividendEvents — the pure events parser", () => {
  test("a normal map converts to IST dateKeys with amounts kept (live-probed shape)", () => {

    const events = {
      "1654992000": { date: sec(2022, 5, 12), amount: 4 },
      "1687392000": { date: sec(2023, 5, 22), amount: 4.5 },
      "1719532800": { date: sec(2024, 6, 28), amount: 5 },
      "1753372800": { date: sec(2025, 6, 24), amount: 6 },
    };
    const out = parseChartDividendEvents(events);
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual({ dateKey: "2022-06-12", amount: 4 });
    expect(out[3]).toEqual({ dateKey: "2025-07-24", amount: 6 });
  });

  test("UTC-evening stamps roll into the NEXT IST calendar day (the +5:30 convention)", () => {

    const out = parseChartDividendEvents({ a: { date: sec(2024, 11, 31, 20, 0), amount: 21 } });
    expect(out).toEqual([{ dateKey: "2025-01-01", amount: 21 }]);

    const edge = parseChartDividendEvents({ b: { date: sec(2025, 5, 15, 18, 30), amount: 35 } });
    expect(edge).toEqual([{ dateKey: "2025-06-16", amount: 35 }]);
  });

  test("junk amounts are DROPPED (NaN / Infinity / negative / ₹0 / non-numeric)", () => {
    const events = {
      j1: { date: sec(2025, 0, 10), amount: Number.NaN },
      j2: { date: sec(2025, 0, 11), amount: Number.POSITIVE_INFINITY },
      j3: { date: sec(2025, 0, 12), amount: -1 },
      j4: { date: sec(2025, 0, 13), amount: 0 },
      j5: { date: sec(2025, 0, 14), amount: "12.5 rupees" },
      ok: { date: sec(2025, 0, 15), amount: 12.5 },
    };
    const out = parseChartDividendEvents(events);
    expect(out).toEqual([{ dateKey: "2025-01-15", amount: 12.5 }]);
  });

  test("numeric strings still parse (defensive); undated / implausibly dated stamps are DROPPED", () => {
    const events = {
      s1: { date: String(sec(2025, 1, 5)), amount: "8" },
      d1: { date: undefined, amount: 5 },
      d2: { date: Number.NaN, amount: 5 },
      d3: { date: sec(1969, 5, 3), amount: 5 },
      d4: { amount: 5 },
    };
    const out = parseChartDividendEvents(events);
    expect(out).toEqual([{ dateKey: "2025-02-05", amount: 8 }]);
  });

  test("empty / absent / non-object shapes → [] (never throws on the events leg)", () => {
    expect(parseChartDividendEvents(undefined)).toEqual([]);
    expect(parseChartDividendEvents(null)).toEqual([]);
    expect(parseChartDividendEvents({})).toEqual([]);
    expect(parseChartDividendEvents([])).toEqual([]);
    expect(parseChartDividendEvents("dividends")).toEqual([]);
    expect(parseChartDividendEvents(42)).toEqual([]);

    expect(parseChartDividendEvents({ a: null, b: "junk", c: 7, d: [1, 2] })).toEqual([]);
  });
});

describe("getChartWithDividends — one request, both legs (network faked)", () => {
  const realFetch = globalThis.fetch;
  let fetchUrl = "";

  beforeEach(() => {
    fetchUrl = "";
  });

  function fakeChart(body: unknown): void {
    const text = JSON.stringify(body);
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      fetchUrl = String(url);
      return { ok: true, json: async () => body, text: async () => text } as unknown as Response;
    }) as typeof fetch;
  }

  test("the URL asks for &events=div beside range + interval; bars parse like getChart; dividends parse", async () => {
    const ts1 = sec(2025, 0, 1);
    const ts2 = sec(2025, 0, 2);
    const ts3 = sec(2025, 0, 3);
    fakeChart({
      chart: {
        result: [
          {
            timestamp: [ts1, ts2, ts3],
            indicators: { quote: [{ close: [100.5, null, 101], volume: [1_000, 500, null] }] },
            events: { dividends: { [`${ts1}`]: { date: ts1, amount: 5 } } },
          },
        ],
      },
    });
    try {
      const out = await getChartWithDividends("RELIANCE.NS", "5y", "1d");

      expect(fetchUrl).toContain("https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS");
      expect(fetchUrl).toContain("range=5y");
      expect(fetchUrl).toContain("interval=1d");
      expect(fetchUrl).toContain("&events=div");

      expect(out.points).toEqual([
        { date: "2025-01-01T00:00:00.000Z", close: 100.5, adjustedClose: 100.5, volume: 1000 },
        { date: "2025-01-03T00:00:00.000Z", close: 101, adjustedClose: 101, volume: null },
      ]);

      expect(out.dividends).toEqual([{ dateKey: "2025-01-01", amount: 5 }]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a garbage events shape → empty dividends honestly, the bars still flow (never throws)", async () => {
    fakeChart({
      chart: {
        result: [
          {
            timestamp: [sec(2025, 0, 1)],
            indicators: { quote: [{ close: [210], volume: [null] }] },
            events: { dividends: "garbage-not-a-record" },
          },
        ],
      },
    });
    try {
      const out = await getChartWithDividends("TCS.NS", "10y", "1d");
      expect(out.points).toEqual([{ date: "2025-01-01T00:00:00.000Z", close: 210, adjustedClose: 210, volume: null }]);
      expect(out.dividends).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("no events served at all (the no-events=div reality) → dividends [] (bars still flow)", async () => {
    fakeChart({
      chart: {
        result: [
          {
            timestamp: [sec(2025, 0, 1)],
            indicators: { quote: [{ close: [99.25], volume: [12] }] },

          },
        ],
      },
    });
    try {
      const out = await getChartWithDividends("^NSEI", "5y", "1d");
      expect(out.points).toEqual([{ date: "2025-01-01T00:00:00.000Z", close: 99.25, adjustedClose: 99.25, volume: 12 }]);
      expect(out.dividends).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("no chart result → honest empty on BOTH legs", async () => {
    fakeChart({ chart: { result: [] } });
    try {
      const out = await getChartWithDividends("NOSUCH.NS", "1y", "1d");
      expect(out.points).toEqual([]);
      expect(out.dividends).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
