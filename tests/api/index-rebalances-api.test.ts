import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const events: Row[] = [
  { indexName: "NIFTY 50", eventName: "ADDED", effectiveDateKey: "2026-10-31", createdAt: new Date("2026-10-31T18:00:00Z") },
  { indexName: "NIFTY 50", eventName: "REMOVED", effectiveDateKey: "2026-10-31", createdAt: new Date("2026-10-31T18:00:00Z") },
  { indexName: "NIFTY NEXT 50", eventName: "ADDED", effectiveDateKey: "2026-09-30", createdAt: new Date("2026-09-30T18:00:00Z") },
];

let sweepCalls = 0;
let scheduleFixture: Record<string, unknown> = {};
let findThrows = false;

const db = {
  indexRebalanceEvent: {
    ...fakeTable(events),
    count: async (q?: { where?: Row }) => {
      if (findThrows) throw new Error("count exploded");
      return events.filter((e) => {
        const w = q?.where as Row | undefined;
        if (w?.eventName != null && e.eventName !== w.eventName) return false;
        return true;
      }).length;
    },
    groupBy: async (q: { by: string[]; _count: Record<string, true> }) => {
      if (findThrows) throw new Error("groupBy exploded");
      const map = new Map<string, number>();
      for (const e of events) map.set(String(e[q.by[0]!]), (map.get(String(e[q.by[0]!])) ?? 0) + 1);
      return [...map.entries()].map(([indexName, n]) => ({ indexName, _count: { _all: n } }));
    },
  },
};

const realTrackerModule = await import("../../src/lib/market-data/index-rebalance-tracker");
const realTrackerModuleSnapshot = { ...realTrackerModule };
const trackerModule = () => ({
  ...realTrackerModule,
  sweepIndexRebalances: async () => {
    sweepCalls++;
    return { diffed: 2 };
  },
  getIndexRebalanceSchedule: () => ({ ...scheduleFixture }),
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/index-rebalance-tracker", trackerModule);
mock.module(require.resolve("@/lib/market-data/index-rebalance-tracker"), trackerModule);

const { GET, POST } = await import("../../src/app/api/index-rebalances/route");
afterAll(() => {
  mock.module("@/lib/market-data/index-rebalance-tracker", () => ({ ...realTrackerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/index-rebalance-tracker"), () => ({ ...realTrackerModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  sweepCalls = 0;
  scheduleFixture = { nextRunAt: "2026-12-05T03:00:00Z", cadenceDays: 1 };
  findThrows = false;
});

describe("GET /api/index-rebalances", () => {
  test("events + index/added/removed stats + schedule", async () => {
    const res = await GET(req("http://localhost/api/index-rebalances"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<Row>; stats: { indexes: number; events: number; added: number; removed: number }; schedule: Record<string, unknown> };
    expect(body.events).toHaveLength(3);
    expect(body.stats).toEqual({ indexes: 2, events: 3, added: 2, removed: 1 });
    expect(body.schedule).toEqual(scheduleFixture);
  });

  test("?indexName filters the event list, stats stay global", async () => {
    const res = await GET(req("http://localhost/api/index-rebalances?indexName=NIFTY%2050"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<Row>; stats: { events: number } };
    expect(body.events).toHaveLength(2);
    expect(body.stats.events).toBe(3);
  });

  test("db failure → honest 500", async () => {
    findThrows = true;
    const res = await GET(req("http://localhost/api/index-rebalances"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Index rebalance tracker failed");
  });
});

describe("POST /api/index-rebalances", () => {
  test("sweep starts in the background, ok:true + schedule now", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; started: boolean; schedule: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.schedule).toEqual(scheduleFixture);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepCalls).toBe(1);
  });
});

