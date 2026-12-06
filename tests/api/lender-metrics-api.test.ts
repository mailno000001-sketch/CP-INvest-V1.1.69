import { beforeEach, describe, expect, mock, test } from "bun:test";

const realLenderMetrics = await import("../../src/lib/market-data/lender-metrics");

let readFixture: {
  ticker: string;
  latest: Record<string, unknown> | null;
  history: Array<Record<string, unknown>>;
  note?: string;
} = { ticker: "HDFCBANK", latest: null, history: [] };

const fetchCalls: string[] = [];
let fetchResult: Record<string, unknown> = { ticker: "HDFCBANK", ok: true, written: 1, rejected: 0, note: "Q2 FY27: 8 metric(s) captured" };
let fetchThrows = false;
let readThrows = false;
let sweepCalls = 0;
const sweepResult: Record<string, unknown> = {
  ok: true, processed: 25, written: 23, rejected: 2, remaining: 34, results: [],
  note: "25 of 59 lender(s)/insurer(s) fetched this wave — 23 snapshot(s) captured, 2 metric value(s) rejected by sanity bands. 34 still pending — click SWEEP ALL LENDERS again to drain the next wave (no data is ever dropped, only paced).",
};
let sweepThrows = false;

mock.module("@/lib/market-data/lender-metrics", () => ({
  ...realLenderMetrics,
  SWEEP_WAVE_SIZE: 25,
  readLenderMetrics: async (ticker: string) => {
    if (readThrows) throw new Error("db exploded: SELECT * FROM LenderMetricSnapshot");
    return { ...readFixture, ticker: ticker.toUpperCase() };
  },
  fetchLenderMetrics: async (ticker: string) => {
    fetchCalls.push(ticker);
    if (fetchThrows) throw new Error("network gone");
    return { ...fetchResult };
  },
  planLenderSweep: async () => ({ total: 59, tickers: ["HDFCBANK", "ICICIBANK"] }),
  sweepLenderMetrics: async () => {
    sweepCalls++;
    if (sweepThrows) throw new Error("network gone mid-wave");
    return { ...sweepResult } as never;
  },
}));

mock.module("@/lib/db", () => ({
  db: {
    company: {
      count: async () => 59,
    },
  },
}));

const { GET, POST } = await import("../../src/app/api/lender-metrics/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

beforeEach(() => {
  readFixture = { ticker: "HDFCBANK", latest: null, history: [] };
  fetchCalls.length = 0;
  fetchThrows = false;
  readThrows = false;
  sweepCalls = 0;
  sweepThrows = false;
  fetchResult = { ticker: "HDFCBANK", ok: true, written: 1, rejected: 0, note: "Q2 FY27: 8 metric(s) captured" };
});

describe("GET /api/lender-metrics — the pure local read", () => {
  test("400 without ?ticker=", async () => {
    const res = await GET(req("http://localhost/api/lender-metrics"));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toContain("Missing ?ticker=");
  });

  test("a stored snapshot serves latest + history (case-insensitive ticker)", async () => {
    readFixture = {
      ticker: "HDFCBANK",
      latest: {
        quarterLabel: "Q2 FY27", nimPct: 3.6, crarPct: 18.5, sourceUrl: "https://results.example/q2",
        capturedAt: "2026-10-20T04:00:00.000Z",
      },
      history: [
        { quarterLabel: "Q2 FY27", nimPct: 3.6, capturedAt: "2026-10-20T04:00:00.000Z" },
        { quarterLabel: "Q1 FY27", nimPct: 3.5, capturedAt: "2026-07-25T04:00:00.000Z" },
      ],
    };
    const res = await GET(req("http://localhost/api/lender-metrics?ticker=hdfcbank"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ticker).toBe("HDFCBANK");
    expect(body.latest.quarterLabel).toBe("Q2 FY27");
    expect(body.history).toHaveLength(2);
  });

  test("no snapshot yet → 200 with the honest empty state + the manual-fetch hint", async () => {
    const res = await GET(req("http://localhost/api/lender-metrics?ticker=UTIAMC"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.latest).toBeNull();
    expect(body.history).toEqual([]);
    expect(body.note).toContain("No lender-metrics snapshot captured for UTIAMC yet");
    expect(body.note).toContain("FETCH METRICS");
    expect(body.note).toContain("automatically");
  });

  test("a read failure → honest 500 (generic copy, no error leakage)", async () => {
    readThrows = true;
    const res = await GET(req("http://localhost/api/lender-metrics?ticker=HDFCBANK"));
    expect(res.status).toBe(500);
    const body = await json(res);
    expect(body.error).toContain("Could not read the stored lender metrics");
    expect(JSON.stringify(body)).not.toContain("db exploded");
  });
});

describe("POST /api/lender-metrics — the manual triggers (the ONLY external-fetch paths)", () => {
  test("body validation: invalid JSON / empty body / both fields → 400", async () => {
    const invalid = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: "not json" }));
    expect(invalid.status).toBe(400);
    const empty = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({}) }));
    expect(empty.status).toBe(400);
    expect((await json(empty)).error).toContain("sweep");
    const both = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({ ticker: "HDFCBANK", sweep: true }) }));
    expect(both.status).toBe(400);
    expect((await json(both)).error).toContain("not both");
  });

  test("single {ticker}: the per-company fetch runs ONCE + the refreshed read rides the response", async () => {
    readFixture = {
      ticker: "HDFCBANK",
      latest: { quarterLabel: "Q2 FY27", nimPct: 3.6, capturedAt: "2026-10-20T04:00:00.000Z" },
      history: [{ quarterLabel: "Q2 FY27", nimPct: 3.6, capturedAt: "2026-10-20T04:00:00.000Z" }],
    };
    const res = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({ ticker: "hdfcbank" }) }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.started).toBe(true);
    expect(body.mode).toBe("single");
    expect(fetchCalls).toEqual(["HDFCBANK"]);
    expect(body.result.ok).toBe(true);
    expect(body.read.latest.quarterLabel).toBe("Q2 FY27");
  });

  test("{sweep:true}: the polite wave runs once with universe + remaining count in the response", async () => {
    const res = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({ sweep: true }) }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.started).toBe(true);
    expect(body.mode).toBe("sweep");
    expect(body.universe).toEqual({ total: 59, financialCompanyCount: 59 });
    expect(body.waveSize).toBe(25);
    expect(body.remaining).toBe(34);
    expect(body.note).toContain("34 still pending");
    expect(body.note).toContain("synchronously");
    expect(sweepCalls).toBe(1);

    expect(fetchCalls).toEqual([]);
  });

  test("a fetch failure → honest 500, no partial data claimed", async () => {
    fetchThrows = true;
    const res = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({ ticker: "HDFCBANK" }) }));
    expect(res.status).toBe(500);
    expect((await json(res)).error).toContain("No data was written");
    sweepThrows = true;
    const res2 = await POST(req("http://localhost/api/lender-metrics", { method: "POST", body: JSON.stringify({ sweep: true }) }));
    expect(res2.status).toBe(500);
  });
});
