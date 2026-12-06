import { beforeEach, describe, expect, mock, test } from "bun:test";

let mcRows: Array<{
  ticker: string;
  asOfKey: string;
  horizonMonths: number;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProbPct: number | null;
  prob15Pct: number | null;
  prob25Pct: number | null;
  prob43Pct: number | null;
  method: string;
  createdAt: Date;
}> = [];
let mcReadThrows = false;
let findManyCalls = 0;

let rawCalls: Array<{ sql: string; values: unknown[] }> = [];
let advRows: Array<{ ticker: string; avgVolume: number | bigint | null }> = [];
let rawThrows = false;

const DEFAULT_PROFILE_ROW = {
  id: "gp1",
  label: "Sankalp",
  startCapital: 1e5,
  startYearKey: null,
  monthlySip: 10000,
  stepUpPct: 10,
  horizonYears: 40,
  targetCorpus: 5e9,
  assumedCagrPct: 22,
  volPct: 20,
  sleeveCorePct: 40,
  sleeveSatellitePct: 60,
  constitutionJson: "{}",
  note: null,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};
let goalProfileRows: Array<typeof DEFAULT_PROFILE_ROW> = [];
let goalReadThrows = false;

let holdingRows: Array<{ quantity: number; purchasePrice: number; purchaseDate: string; company: { ticker: string; price: number } }> = [];

const fakeDb = {
  monteCarloOutcome: {
    findMany: async (args: { where?: { ticker?: { in?: string[] } }; orderBy?: unknown[]; select?: unknown }) => {
      findManyCalls++;
      if (mcReadThrows) throw new Error("db blip: monteCarloOutcome unavailable");
      const list = args?.where?.ticker?.in ?? [];
      const rows = mcRows
        .filter((r) => list.includes(r.ticker))
        .slice()
        .sort((a, b) =>
          a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : a.asOfKey !== b.asOfKey ? (a.asOfKey > b.asOfKey ? -1 : 1) : b.createdAt.getTime() - a.createdAt.getTime(),
        );
      return rows.map((r) => ({ ...r }));
    },
  },
  $queryRaw: async (query: { sql: string; values: unknown[] }) => {
    rawCalls.push({ sql: query.sql, values: query.values });
    if (rawThrows) throw new Error("db blip: raw unavailable");
    return advRows.map((r) => ({ ...r }));
  },

  goalProfile: {
    findFirst: async () => {
      if (goalReadThrows) throw new Error("db blip: goalProfile unavailable");
      return goalProfileRows.length ? { ...goalProfileRows[0] } : null;
    },
    create: async (args: { data: Record<string, unknown> }) => {
      const row = { ...DEFAULT_PROFILE_ROW, ...args.data, id: "gp-created" } as typeof DEFAULT_PROFILE_ROW;
      goalProfileRows.push(row);
      return { ...row };
    },
  },
  goalProfileLog: {
    create: async (args: { data: Record<string, unknown> }) => ({ id: "gpl1", ...args.data }),
  },
  goalSnapshot: {
    findUnique: async () => null,
    findFirst: async () => null,
    findMany: async () => [],
    create: async (args: { data: Record<string, unknown> }) => ({ id: "gs1", ...args.data }),
  },
  holding: {
    findMany: async () => holdingRows.map((h) => ({ ...h })),
  },
  dividendEvent: {
    findMany: async () => [],
  },
  portfolio: {
    count: async () => 0,
  },
  stockPricePoint: {
    findMany: async () => [],
    count: async () => 0,
  },
  benchmarkRow: {
    count: async () => 0,
    findFirst: async () => null,
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const GOAL_SERVICE_PATH = require.resolve("../../src/lib/goal-service");

for (const poisoned of [
  require.resolve("@/lib/db"),
  GOAL_SERVICE_PATH,
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const goalServiceFresh = (await import(GOAL_SERVICE_PATH + "?iso=goal-fit-goal-rebind")) as typeof import("../../src/lib/goal-service");
mock.module("@/lib/goal-service", () => goalServiceFresh);
mock.module(GOAL_SERVICE_PATH, () => goalServiceFresh);

const SUT_PATH = require.resolve("../../src/lib/goal-fit-service");
const SUT_FRESH = SUT_PATH + "?iso=goal-fit-service-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/goal-fit-service");

function mcRow(ticker: string, asOfKey: string, over: Partial<(typeof mcRows)[number]> = {}) {
  return {
    ticker,
    asOfKey,
    horizonMonths: 12,
    baseAnnualPct: 20,
    p10AnnualPct: -5,
    p50AnnualPct: 12,
    p90AnnualPct: 48,
    lossProbPct: 40,
    prob15Pct: 44,
    prob25Pct: 26,
    prob43Pct: 9,
    method: "student-t",
    createdAt: new Date(`${asOfKey}T18:00:00Z`),
    ...over,
  };
}

beforeEach(() => {
  mcRows = [];
  mcReadThrows = false;
  findManyCalls = 0;
  rawCalls = [];
  advRows = [];
  rawThrows = false;
  goalProfileRows = [{ ...DEFAULT_PROFILE_ROW, createdAt: new Date(), updatedAt: new Date() }];
  goalReadThrows = false;
  holdingRows = [];
});

describe("getLatestMcDistributions — the latest stored distribution per ticker", () => {
  test("latest asOfKey wins; re-computes of the same day resolve by createdAt", async () => {
    mcRows = [
      mcRow("TATAPOWER", "2026-10-19"),
      mcRow("TATAPOWER", "2026-10-21", { baseAnnualPct: 25, createdAt: new Date("2026-10-21T10:00:00Z") }),
      mcRow("TATAPOWER", "2026-10-21", { baseAnnualPct: 24, createdAt: new Date("2026-10-21T21:00:00Z") }),
      mcRow("RELIANCE", "2026-10-20", { baseAnnualPct: 15 }),
    ];
    const map = await svc.getLatestMcDistributions(["tatapower", "RELIANCE"]);
    expect(map.size).toBe(2);
    expect(map.get("TATAPOWER")!.baseAnnualPct).toBe(24);
    expect(map.get("TATAPOWER")!.asOfKey).toBe("2026-10-21");
    expect(map.get("RELIANCE")!.baseAnnualPct).toBe(15);
    expect(findManyCalls).toBe(1);
  });

  test("an empty ticker list queries nothing; unknown tickers are simply absent", async () => {
    const empty = await svc.getLatestMcDistributions([]);
    expect(empty.size).toBe(0);
    expect(findManyCalls).toBe(0);
    mcRows = [mcRow("TATAPOWER", "2026-10-21")];
    const map = await svc.getLatestMcDistributions(["NOPE"]);
    expect(map.size).toBe(0);
  });

  test("a read failure → an EMPTY map (every fit abstains — never fabricated)", async () => {
    mcRows = [mcRow("TATAPOWER", "2026-10-21")];
    mcReadThrows = true;
    const map = await svc.getLatestMcDistributions(["TATAPOWER"]);
    expect(map.size).toBe(0);
  });
});

describe("getAdvSharesByTickers — the stored-volume ADV basis", () => {
  test("the window-function SQL, fully parameterized (ticker IN + lookback as VALUES, never SQL text); bigint rows → numbers", async () => {
    advRows = [
      { ticker: "TATAPOWER", avgVolume: BigInt(1_500_000) },
      { ticker: "RELIANCE", avgVolume: 2_250_000.5 },
    ];
    const map = await svc.getAdvSharesByTickers(["TATAPOWER", "RELIANCE"]);
    expect(map.get("TATAPOWER")).toBe(1_500_000);
    expect(map.get("RELIANCE")).toBe(2_250_000.5);
    expect(rawCalls).toHaveLength(1);
    expect(rawCalls[0]!.sql).toContain("ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY dateKey DESC)");
    expect(rawCalls[0]!.sql).toContain("volume IS NOT NULL");

    expect(rawCalls[0]!.values).toContain(30);
    expect(rawCalls[0]!.values).toEqual(expect.arrayContaining(["TATAPOWER", "RELIANCE"]));
    expect(rawCalls[0]!.sql).not.toContain("rn <= 30");
    expect(rawCalls[0]!.sql).not.toContain("TATAPOWER");
    expect(rawCalls[0]!.sql).not.toContain("RELIANCE");
  });

  test("junk tickers never reach the query (parameterized VALUES — ticker text never joins the SQL)", async () => {
    await svc.getAdvSharesByTickers(["DROP TABLE x;--", "OK-ONE"]);
    expect(rawCalls[0]!.values).toContain("OK-ONE");
    expect(rawCalls[0]!.sql).not.toContain("DROP TABLE");
    expect(rawCalls[0]!.sql).not.toContain("OK-ONE");
  });

  test("non-finite and ≤ 0 averages are dropped; a throw → an empty map", async () => {
    advRows = [
      { ticker: "BAD", avgVolume: 0 },
      { ticker: "WORSE", avgVolume: null },
    ];
    const map = await svc.getAdvSharesByTickers(["BAD", "WORSE"]);
    expect(map.size).toBe(0);
    rawThrows = true;
    advRows = [{ ticker: "TATAPOWER", avgVolume: 100 }];
    const thrown = await svc.getAdvSharesByTickers(["TATAPOWER"]);
    expect(thrown.size).toBe(0);
  });
});

describe("getSankalpPaceContext — the REAL goal pass under it", () => {
  test("a valued holding → CORPUS-AWARE pace (the Sankalp view's own number)", async () => {

    holdingRows = [{ quantity: 100, purchasePrice: 20000, purchaseDate: "2026-01-10", company: { ticker: "TESTCO", price: 25000 } }];
    const ctx = await svc.getSankalpPaceContext();
    expect(ctx.requiredPaceNowPct).not.toBeNull();
    expect(ctx.paceUsedPct).toBeCloseTo(ctx.requiredPaceNowPct!, 1);
    expect(ctx.paceUsedPct!).toBeGreaterThan(5);
    expect(ctx.paceUsedPct!).toBeLessThan(31.06);
    expect(Math.abs(ctx.bandLowPct! - (ctx.paceUsedPct! - 4))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(ctx.bandHighPct! - (ctx.paceUsedPct! + 4))).toBeLessThanOrEqual(0.005);
    expect(ctx.monthlySipNow).toBe(10000);
    expect(ctx.paceBasis).toContain("corpus-aware");
  });

  test("NO holdings → corpus honestly null → the full-horizon program pace ≈ 21.26, labelled as the fallback", async () => {
    const ctx = await svc.getSankalpPaceContext();

    expect(ctx.paceUsedPct).toBeCloseTo(21.26, 1);
    expect(ctx.bandLowPct).toBeCloseTo(17.26, 1);
    expect(ctx.bandHighPct).toBeCloseTo(25.26, 1);
    expect(ctx.paceBasis).toContain("corpus unvalued");
    expect(ctx.paceBasis).toContain("full-horizon program pace");
  });

  test("a goalProfile read failure → all nulls with the honest reason", async () => {
    goalReadThrows = true;
    const ctx = await svc.getSankalpPaceContext();
    expect(ctx.paceUsedPct).toBeNull();
    expect(ctx.bandLowPct).toBeNull();
    expect(ctx.bandHighPct).toBeNull();
    expect(ctx.monthlySipNow).toBeNull();
    expect(ctx.yearsRemaining).toBeNull();
    expect(ctx.paceBasis).toContain("the goal read failed");
  });
});
