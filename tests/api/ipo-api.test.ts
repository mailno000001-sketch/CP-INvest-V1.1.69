import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const IPO_SORTS = ["date", "size", "gain"] as const;

let stateFixture: { rows: Array<Record<string, unknown>>; stats: Record<string, unknown>; lastSweepAt: string | null; sweepStale: boolean } = {
  rows: [],
  stats: {},
  lastSweepAt: null,
  sweepStale: false,
};
let scheduleFixture: Record<string, unknown> = {};
let schedulerArmed = 0;
let stateQuery: Array<Record<string, unknown>> = [];
let sweepFixture: { ok: boolean; error?: string } = { ok: true };
let sweepCalls = 0;
let stateThrows = false;
let sweepThrows = false;

const realIpoTrackerModule = await import("../../src/lib/market-data/ipo-tracker");
const realIpoTrackerModuleSnapshot = { ...realIpoTrackerModule };
const ipoTrackerModule = () => ({
  ...realIpoTrackerModule,
  IPO_SWEEP_MIN_INTERVAL_MS: 3600_000,
  ensureIpoSweepScheduler: () => {
    schedulerArmed++;
  },
  getIpoSchedule: () => ({ ...scheduleFixture }),
  getIpoState: async (query: Record<string, unknown>) => {
    stateQuery.push(query);
    if (stateThrows) throw new Error("ipo table locked");
    return JSON.parse(JSON.stringify(stateFixture));
  },
  sweepIpos: async () => {
    sweepCalls++;
    if (sweepThrows) throw new Error("chittorgarh blocked");
    return { ...sweepFixture };
  },
});

const realIpoEngineModule = await import("../../src/lib/engine/ipo-tracking");
const realIpoEngineModuleSnapshot = { ...realIpoEngineModule };
const ipoEngineModule = () => ({ ...realIpoEngineModule, IPO_SORTS });

mock.module("@/lib/market-data/ipo-tracker", ipoTrackerModule);
mock.module(require.resolve("@/lib/market-data/ipo-tracker"), ipoTrackerModule);
mock.module("@/lib/engine/ipo-tracking", ipoEngineModule);
mock.module(require.resolve("@/lib/engine/ipo-tracking"), ipoEngineModule);

const { GET, POST } = await import("../../src/app/api/ipo/route");
afterAll(() => {
  mock.module("@/lib/market-data/ipo-tracker", () => ({ ...realIpoTrackerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/ipo-tracker"), () => ({ ...realIpoTrackerModuleSnapshot }));
  mock.module("@/lib/engine/ipo-tracking", () => ({ ...realIpoEngineModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine/ipo-tracking"), () => ({ ...realIpoEngineModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  stateFixture = {
    rows: [{ companyName: "New Co", listingDateKey: "2026-12-10", status: "UPCOMING" }],
    stats: { total: 1, upcoming: 1 },
    lastSweepAt: "2026-12-04T05:00:00Z",
    sweepStale: false,
  };
  scheduleFixture = { nextRunAt: "2026-12-05T01:00:00Z" };
  schedulerArmed = 0;
  stateQuery = [];
  sweepFixture = { ok: true };
  sweepCalls = 0;
  stateThrows = false;
  sweepThrows = false;
});

describe("GET /api/ipo", () => {
  test("rows + stats + sweep metadata + schedule; scheduler armed once", async () => {
    const res = await GET(req("http://localhost/api/ipo?status=upcoming&category=mainline&search=newco&ticker=newco&sort=gain&dir=asc&limit=50"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Array<Record<string, unknown>>; stats: Record<string, unknown>; lastSweepAt: string | null; sweepStale: boolean; sweepMinIntervalMs: number; schedule: Record<string, unknown> };
    expect(body.rows).toEqual(stateFixture.rows);
    expect(body.stats).toEqual(stateFixture.stats);
    expect(body.lastSweepAt).toBe("2026-12-04T05:00:00Z");
    expect(body.sweepStale).toBe(false);
    expect(body.sweepMinIntervalMs).toBe(3600_000);
    expect(body.schedule).toEqual(scheduleFixture);
    expect(schedulerArmed).toBe(1);
    expect(stateQuery).toEqual([{ status: "upcoming", category: "mainline", search: "newco", ticker: "NEWCO", sort: "gain", dir: "asc", limit: 50 }]);
  });

  test("unknown sort and dir fall back to date/desc; default limit 250", async () => {
    await GET(req("http://localhost/api/ipo?sort=bogus&dir=sideways"));
    expect(stateQuery).toEqual([{ status: null, category: null, search: null, ticker: null, sort: "date", dir: "desc", limit: 250 }]);
  });

  test("state failure → honest 500", async () => {
    stateThrows = true;
    const res = await GET(req("http://localhost/api/ipo"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("IPO tracker failed");
  });
});

describe("POST /api/ipo — the resultSweepPost contract", () => {
  test("successful sweep → { ok: true } relayed", async () => {
    const res = await POST(new Request("http://localhost/api/ipo", { method: "POST", body: JSON.stringify({ force: true }) }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(sweepCalls).toBe(1);
  });

  test("rate-limited refusal → rateLimited flag added, still 200", async () => {
    sweepFixture = { ok: false, error: "rate-limited (swept recently)" };
    const res = await POST(new Request("http://localhost/api/ipo", { method: "POST" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; error: string; rateLimited: boolean };
    expect(body.ok).toBe(false);
    expect(body.rateLimited).toBe(true);
  });

  test("sweep crash → ok:false 500 with the failed label", async () => {
    sweepThrows = true;
    const res = await POST(new Request("http://localhost/api/ipo", { method: "POST" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("IPO sweep failed");
  });
});

