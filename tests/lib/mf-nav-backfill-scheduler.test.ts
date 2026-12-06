import { beforeEach, describe, expect, mock, test } from "bun:test";

let autoFetchOn = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

const fakeDb = {
  $queryRawUnsafe: async (sql: string) => {

    if (sql.includes("2500 >")) return [{ id: "fund-1", amfiCode: "1234" }];
    if (sql.includes("COUNT(*) remaining")) return [{ remaining: 1 }];
    return [{ n: BigInt(0) }];
  },
  fundNavPoint: {
    count: async () => 1,
    groupBy: async () => [],
    findMany: async () => [{ dateKey: "2026-09-01", nav: 100 }],
    createMany: async () => ({ count: 0 }),
  },
};
mock.module("@/lib/db", () => ({ db: fakeDb }));

mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let mfapiCalls = 0;
const realMfapi = await import("../../src/lib/market-data/mfapi");
mock.module("@/lib/market-data/mfapi", () => ({
  ...realMfapi,
  fetchMfapiNavHistory: async () => {
    mfapiCalls++;
    return [{ dateKey: "2026-09-02", nav: 101 }];
  },
}));

const NB_PATH = "../../src/lib/market-data/mf-nav-backfill";
const NB_FRESH = NB_PATH + "?iso=nav-backfill-scheduler-test";
if (require.cache[NB_FRESH]) delete require.cache[NB_FRESH];

const { navBackfillAutoTick, ensureNavBackfillScheduler, getNavBackfillSchedule } = await import(NB_FRESH) as typeof import("../../src/lib/market-data/mf-nav-backfill");

beforeEach(() => {
  autoFetchOn = true;
  mfapiCalls = 0;
});

describe("nav-backfill auto scheduler (v4.8)", () => {
  test("arming the scheduler marks it armed with a next-run heartbeat", () => {
    ensureNavBackfillScheduler();
    const s = getNavBackfillSchedule();
    expect(s.armed).toBe(true);
    expect(s.intervalMinutes).toBe(20);
    expect(s.batchPerTick).toBe(50);
    expect(s.nextRunAt).not.toBeNull();
  });

  test("the tick body runs a real batch when armed + auto-fetch ON", async () => {
    ensureNavBackfillScheduler();
    const res = await navBackfillAutoTick();
    expect(res.ran).toBe(true);
    expect(res.batch).toBeDefined();
    expect(mfapiCalls).toBe(1);
    expect(getNavBackfillSchedule().lastPassAt).not.toBeNull();
  });

  test("auto-fetch OFF → the tick is skipped (gate at the top)", async () => {
    ensureNavBackfillScheduler();
    autoFetchOn = false;
    const res = await navBackfillAutoTick();
    expect(res.ran).toBe(false);
    expect(mfapiCalls).toBe(0);
  });
});
