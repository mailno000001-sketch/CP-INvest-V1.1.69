import { beforeEach, describe, expect, mock, test } from "bun:test";

import {
  mfapiDateToKey,
  parseMfapiNavHistory,
  type MfapiNavPoint,
} from "../../src/lib/market-data/mfapi";

describe("mfapi — date parsing (both real formats)", () => {
  test("MFAPI's actual dd-MM-yyyy format", () => {
    expect(mfapiDateToKey("04-09-2026")).toBe("2026-09-04");
    expect(mfapiDateToKey("4-9-2026")).toBe("2026-09-04");
    expect(mfapiDateToKey("31-01-2024")).toBe("2024-01-31");
  });
  test("named-month variant", () => {
    expect(mfapiDateToKey("04-Sep-2026")).toBe("2026-09-04");
    expect(mfapiDateToKey("04-Sept-2026")).toBe("2026-09-04");
    expect(mfapiDateToKey("04-jan-2024")).toBe("2024-01-04");
  });
  test("junk never becomes a date", () => {
    expect(mfapiDateToKey("13-13-2026")).toBeNull();
    expect(mfapiDateToKey("2026-09-04")).toBeNull();
    expect(mfapiDateToKey("")).toBeNull();
    expect(mfapiDateToKey("04-Xyz-2026")).toBeNull();
  });
});

describe("mfapi — response parsing (pure)", () => {
  test("parses rows ascending, drops bad NAVs and junk dates", () => {
    const json = {
      data: [
        { date: "04-09-2026", nav: "90.5289" },
        { date: "03-09-2026", nav: "90.6349" },
        { date: "02-09-2026", nav: "not-a-number" },
        { date: "01-09-2026", nav: "-5" },
        { date: "junk", nav: "90" },
        { date: "31-08-2026", nav: "90.1" },
      ],
    };
    const pts = parseMfapiNavHistory(json, "2026-09-07");
    expect(pts.map((p) => p.dateKey)).toEqual(["2026-08-31", "2026-09-03", "2026-09-04"]);
    expect(pts[2].nav).toBeCloseTo(90.5289, 6);
  });
  test("future-dated rows are dropped (todayKey supplied — no clock guessing)", () => {
    const json = {
      data: [
        { date: "04-09-2026", nav: "90.5289" },
        { date: "05-09-2026", nav: "91" },
      ],
    };
    const pts = parseMfapiNavHistory(json, "2026-09-04");
    expect(pts).toHaveLength(1);
    expect(pts[0].dateKey).toBe("2026-09-04");
  });
  test("v4.16.6 NO CAP: EVERY parsed point is kept (fetching limits root-removed)", () => {
    const data: Array<{ date: string; nav: string }> = [];
    for (let i = 1; i <= 10; i++) data.push({ date: `${String(i).padStart(2, "0")}-01-2026`, nav: String(100 + i) });
    const pts = parseMfapiNavHistory({ data }, "2026-12-31");

    expect(pts.map((p) => p.nav)).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
    expect(pts).toHaveLength(10);
  });
  test("non-array data → empty, never throws", () => {
    expect(parseMfapiNavHistory({ data: null }, "2026-09-07")).toEqual([]);
    expect(parseMfapiNavHistory(null, "2026-09-07")).toEqual([]);
    expect(parseMfapiNavHistory({ something: "else" }, "2026-09-07")).toEqual([]);
  });
});

const navCreateManyCalls: Array<Array<Record<string, unknown>>> = [];
let navExistingKeys: string[] = [];
let navCountValue = 0;
let mfapiResponse: MfapiNavPoint[] = [];

const fakeDb = {
  fundNavPoint: {
    count: async () => navCountValue,
    findMany: async () => navExistingKeys.map((k) => ({ dateKey: k })),
    createMany: async (args: { data: Array<Record<string, unknown>> }) => {
      navCreateManyCalls.push(args.data);
      return { count: args.data.length };
    },
    groupBy: async () => [{ fundId: "f1" }, { fundId: "f2" }],
  },
  mutualFund: {
    count: async () => 100,
    findMany: async () => [],
  },
  $queryRawUnsafe: async () => [{ remaining: BigInt(42) }],
};

mock.module("@/lib/db", () => ({ db: fakeDb }));

mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realMfapi = await import("../../src/lib/market-data/mfapi");
mock.module("@/lib/market-data/mfapi", () => ({
  ...realMfapi,
  fetchMfapiNavHistory: async () => mfapiResponse,
}));

const NB_PATH = require.resolve("../../src/lib/market-data/mf-nav-backfill");
const NB_FRESH = NB_PATH + "?iso=mf-nav-backfill-test";
if (require.cache[NB_PATH]) delete require.cache[NB_PATH];
const {
  backfillFundNavHistory: sutBackfill,
  backfillNavBatch: sutBatch,
  NAV_LAZY_MIN,
  NAV_TARGET_POINTS,
} = (await import(NB_FRESH)) as typeof import("../../src/lib/market-data/mf-nav-backfill");
type NavBackfillResult = import("../../src/lib/market-data/mf-nav-backfill").NavBackfillResult;
type NavBackfillBatchResult = import("../../src/lib/market-data/mf-nav-backfill").NavBackfillBatchResult;

beforeEach(() => {
  navCreateManyCalls.length = 0;
  navExistingKeys = [];
  navCountValue = 0;
  mfapiResponse = [];
});

describe("mf-nav-backfill — honest skips", () => {
  test("no AMFI code → skipped with the honest reason, zero writes", async () => {
    const r = (await sutBackfill({ id: "f1", amfiCode: null })) as NavBackfillResult;
    expect(r.skipped).toBe(true);
    expect(r.reason).toContain("no AMFI scheme code");
    expect(navCreateManyCalls).toHaveLength(0);
  });
  test("non-numeric code → skipped (never guessed)", async () => {
    const r = (await sutBackfill({ id: "f1", amfiCode: "abc" })) as NavBackfillResult;
    expect(r.skipped).toBe(true);
  });
  test("history already deep → skipped with the point count", async () => {
    navCountValue = NAV_TARGET_POINTS;
    const r = (await sutBackfill({ id: "f1", amfiCode: "122639" })) as NavBackfillResult;
    expect(r.skipped).toBe(true);
    expect(r.reason).toContain("history already deep");
  });
  test("MFAPI returns nothing → skipped, tracked NAVs kept", async () => {
    navCountValue = 1;
    mfapiResponse = [];
    const r = (await sutBackfill({ id: "f1", amfiCode: "122639" })) as NavBackfillResult;
    expect(r.skipped).toBe(true);
    expect(r.reason).toContain("no usable history");
    expect(r.written).toBe(0);
  });
});

describe("mf-nav-backfill — happy path", () => {
  test("writes only the dates that do not exist, source mfapi", async () => {
    navCountValue = 1;
    mfapiResponse = [
      { dateKey: "2024-01-01", nav: 10 },
      { dateKey: "2024-01-02", nav: 10.5 },
      { dateKey: "2024-01-03", nav: 11 },
    ];
    navExistingKeys = ["2024-01-02"];
    const r = (await sutBackfill({ id: "f1", amfiCode: "122639" })) as NavBackfillResult;
    expect(r.skipped).toBe(false);
    expect(r.fetched).toBe(3);
    expect(r.written).toBe(2);
    expect(navCreateManyCalls).toHaveLength(1);
    const rows = navCreateManyCalls[0] as Array<{ dateKey: string; nav: number; source: string; fundId: string }>;
    expect(rows.map((x) => x.dateKey)).toEqual(["2024-01-01", "2024-01-03"]);
    expect(rows.every((x) => x.source === "mfapi")).toBe(true);
    expect(rows.every((x) => x.fundId === "f1")).toBe(true);
  });
  test("chunking: >400 fresh points split across createMany calls", async () => {
    navCountValue = 0;
    mfapiResponse = Array.from({ length: 900 }, (_, i) => ({
      dateKey: `2023-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}-${i}`,
      nav: 100 + i / 100,
    }));
    const r = (await sutBackfill({ id: "f1", amfiCode: "122639" })) as NavBackfillResult;
    expect(r.written).toBe(900);
    expect(navCreateManyCalls.length).toBeGreaterThanOrEqual(3);
  });
});

describe("mf-nav-backfill — batch runner", () => {
  test("batch result is JSON-serialisable (BigInt converted)", async () => {
    const r = (await sutBatch(5)) as NavBackfillBatchResult;
    expect(() => JSON.stringify(r)).not.toThrow();
    expect(r.remainingFunds).toBe(42);
  });
  test("NAV_LAZY_MIN is the documented 30-point floor", () => {
    expect(NAV_LAZY_MIN).toBe(30);
  });
});
