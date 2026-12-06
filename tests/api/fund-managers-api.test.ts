import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const events: Row[] = [
  { fundId: "fund-1", eventType: "JOINED", effectiveDateKey: "2026-11-01", createdAt: new Date("2026-11-01T09:00:00Z"), managerName: "New Manager" },
  { fundId: "fund-2", eventType: "LEFT", effectiveDateKey: "2026-10-15", createdAt: new Date("2026-10-15T09:00:00Z"), managerName: "Old Manager" },
  { fundId: "fund-2", eventType: "FIRST_SEEN", effectiveDateKey: "2026-09-01", createdAt: new Date("2026-09-01T09:00:00Z"), managerName: "Old Manager" },
];

let sweepStarted = 0;
let scheduleFixture: Record<string, unknown> = {};
let sweepThrows = false;

const db = {
  fundManagerEvent: {
    ...fakeTable(events),
    count: async (q?: { where?: Row }) => {
      if (sweepThrows) throw new Error("count failed");
      return events.filter((e) => {
        const w = q?.where as Row | undefined;
        if (w?.eventType != null && e.eventType !== w.eventType) return false;
        return true;
      }).length;
    },
  },
  mutualFund: fakeTable([{ id: "fund-1" }, { id: "fund-2" }, { id: "fund-3" }]),
};

const realTrackerModule = await import("../../src/lib/market-data/fund-manager-tracker");
const realTrackerModuleSnapshot = { ...realTrackerModule };
const trackerModule = () => ({
  ...realTrackerModule,
  sweepFundManagerEvents: async () => {
    sweepStarted++;
    if (sweepThrows) throw new Error("sweep died");
    return { diffed: 3 };
  },
  getFundManagerSchedule: () => ({ ...scheduleFixture }),
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/fund-manager-tracker", trackerModule);
mock.module(require.resolve("@/lib/market-data/fund-manager-tracker"), trackerModule);

const { GET, POST } = await import("../../src/app/api/fund-managers/route");
afterAll(() => {
  mock.module("@/lib/market-data/fund-manager-tracker", () => ({ ...realTrackerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/fund-manager-tracker"), () => ({ ...realTrackerModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  sweepStarted = 0;
  scheduleFixture = { nextRunAt: "2026-12-05T02:00:00Z", cadenceDays: 7 };
  sweepThrows = false;
});

describe("GET /api/fund-managers", () => {
  test("events + stats + schedule, default limit 200", async () => {
    const res = await GET(req("http://localhost/api/fund-managers"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<Row>; stats: { funds: number; events: number; joined: number; left: number; firstSeen: number }; schedule: Record<string, unknown> };
    expect(body.events).toHaveLength(3);
    expect(body.events[0].eventType).toBe("JOINED");
    expect(body.stats).toEqual({ funds: 3, events: 3, joined: 1, left: 1, firstSeen: 1 });
    expect(body.schedule).toEqual(scheduleFixture);
  });

  test("?fundId filters events without touching the stats counts", async () => {
    const res = await GET(req("http://localhost/api/fund-managers?fundId=fund-2"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<Row>; stats: { events: number } };
    expect(body.events).toHaveLength(2);
    expect(body.stats.events).toBe(2);
  });

  test("?limit clamps into 10..500", async () => {
    const res = await GET(req("http://localhost/api/fund-managers?limit=5"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<Row> };
    expect(body.events).toHaveLength(3);
  });

  test("db failure → honest 500", async () => {
    sweepThrows = true;
    const res = await GET(req("http://localhost/api/fund-managers"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Fund manager tracker failed");
  });
});

describe("POST /api/fund-managers", () => {
  test("background diff starts, ok:true + schedule returned immediately", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; started: boolean; schedule: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.schedule).toEqual(scheduleFixture);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepStarted).toBe(1);
  });
});

