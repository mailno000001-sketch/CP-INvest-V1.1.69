import { beforeEach, describe, expect, mock, test } from "bun:test";

interface CompanyFixture {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  marketCapCr: number | null;
}

interface SnapshotFixture {
  id: string;
  ticker: string;
  dateKey: string;
  mastersConsensus: number | null;
}

interface PitRowFixture {
  id: string;
  asOfKey: string;
  ticker: string;
  companyName: string;
  sector: string | null;
  listed: boolean;
  price: number | null;
  marketCapCr: number | null;
  consensus: number | null;
}

let pitRows: PitRowFixture[] = [];
let companyRows: CompanyFixture[] = [];
let snapshotRows: SnapshotFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

const txBatchSizes: number[] = [];
let upsertCreates = 0;
let upsertUpdates = 0;
let upsertCallsTotal = 0;
let settingUpserts = 0;

interface FakeDb {
  company: {
    findMany: (args?: { orderBy?: { ticker?: string } }) => Promise<CompanyFixture[]>;
  };
  scoreSnapshotRow: {
    findMany: (args: {
      where: { dateKey: { lte: string } };
      orderBy?: { dateKey?: string };
    }) => Promise<SnapshotFixture[]>;
  };
  pITUniverseRow: {
    upsert: (args: {
      where: { asOfKey_ticker: { asOfKey: string; ticker: string } };
      create: Omit<PitRowFixture, "id">;
      update: Partial<Omit<PitRowFixture, "id">>;
    }) => Promise<PitRowFixture>;
  };
  appSetting: {
    findUnique: (args: { where: { key: string } }) => Promise<{ key: string; value: string } | null>;
    upsert: (args: {
      where: { key: string };
      create: { key: string; value: string };
      update: { value: string };
    }) => Promise<{ key: string; value: string }>;
  };
  $transaction: (fn: (tx: FakeDb) => Promise<unknown>, opts?: { timeout?: number }) => Promise<unknown>;
}

const fakeDb: FakeDb = {
  company: {
    findMany: async (args?: { orderBy?: { ticker?: string } }) => {
      const rows = companyRows.slice();
      if (args?.orderBy?.ticker === "asc") {
        rows.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
      }
      return rows.map((c) => ({ ...c }));
    },
  },
  scoreSnapshotRow: {
    findMany: async (args: { where: { dateKey: { lte: string } }; orderBy?: { dateKey?: string } }) => {
      const rows = snapshotRows.filter((r) => r.dateKey <= args.where.dateKey.lte);
      if (args.orderBy?.dateKey === "asc") {
        rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      }
      return rows.map((r) => ({ ...r }));
    },
  },

  pITUniverseRow: {
    upsert: async (args: {
      where: { asOfKey_ticker: { asOfKey: string; ticker: string } };
      create: Omit<PitRowFixture, "id">;
      update: Partial<Omit<PitRowFixture, "id">>;
    }) => {
      upsertCallsTotal++;
      const { asOfKey, ticker } = args.where.asOfKey_ticker;
      const existing = pitRows.find((r) => r.asOfKey === asOfKey && r.ticker === ticker);
      if (existing) {
        upsertUpdates++;
        Object.assign(existing, args.update);
        return { ...existing };
      }
      upsertCreates++;
      const row: PitRowFixture = { id: `p${pitRows.length}`, ...args.create };
      pitRows.push(row);
      return { ...row };
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: {
      where: { key: string };
      create: { key: string; value: string };
      update: { value: string };
    }) => {
      settingUpserts++;
      const row = appSettingRows.find((r) => r.key === args.where.key);
      if (row) row.value = args.update.value;
      else appSettingRows.push({ key: args.create.key, value: args.create.value });
      return row ?? { ...args.create };
    },
  },
  $transaction: async (fn: (tx: FakeDb) => Promise<unknown>, _opts?: { timeout?: number }) => {
    const before = upsertCallsTotal;
    const out = await fn(fakeDb);
    txBatchSizes.push(upsertCallsTotal - before);
    return out;
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realBootGrace = await import("../../src/lib/boot-grace");

const realGraceRemainingMs = realBootGrace.bootGraceRemainingMs.bind(realBootGrace);
const bootGraceNoDefer = () => ({
  ...realBootGrace,
  bootGraceRemainingMs: (minGraceMs: number, nowMs?: number) =>
    nowMs == null && process.env.CC_TEST_RUNNER === "1"
      ? 0
      : realGraceRemainingMs(minGraceMs, nowMs),
});
mock.module("@/lib/boot-grace", bootGraceNoDefer);
mock.module(require.resolve("@/lib/boot-grace"), bootGraceNoDefer);

const { istDateKey } = await import("../../src/lib/market-data/market-indicators");

const SUT_PATH = require.resolve("../../src/lib/market-data/pit-freeze");
const SUT_FRESH = SUT_PATH + "?iso=pit-freeze-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/pit-freeze");
const {
  freezePitUniverse,
  pitFreezeSchedTick,
  isPitFreezeDue,
  istMinutesSinceWeekStart,
  getPitCompletedWeek,
  isPitFreezeRunning,
  PIT_COMPLETED_WEEK_SETTING,
} = svc;

const AS_OF = "2026-03-10";
const DAY_BEFORE = "2026-03-09";
const OLDER = "2026-03-06";
const FUTURE = "2026-03-15";

function seedCompany(
  ticker: string,
  over: Partial<Pick<CompanyFixture, "name" | "sector" | "price" | "marketCapCr">> = {},
): void {
  companyRows.push({
    id: `c${companyRows.length}`,
    ticker,
    name: over.name ?? `${ticker} Ltd`,
    sector: over.sector ?? "Consumer",

    price: over.price !== undefined ? over.price : 100.5,
    marketCapCr: over.marketCapCr !== undefined ? over.marketCapCr : 1000,
  });
}

function seedSnapshot(ticker: string, dateKey: string, mastersConsensus: number | null): void {
  snapshotRows.push({ id: `s${snapshotRows.length}`, ticker, dateKey, mastersConsensus });
}

function seedEdgeCaseUniverse(): void {

  seedCompany("AAA", { name: "Alpha Ltd", sector: "Consumer", price: 1234.5, marketCapCr: 98765.5 });
  seedSnapshot("AAA", OLDER, 61);
  seedSnapshot("AAA", DAY_BEFORE, 68);

  seedCompany("BBB", { name: "Bravo Ltd", sector: "IT", price: null, marketCapCr: null });

  seedCompany("CCC", { name: "Charlie Ltd", sector: "Financials" });
  seedSnapshot("CCC", FUTURE, 77);

  seedCompany("DDD", { name: "Delta Ltd", sector: "Materials" });
  seedSnapshot("DDD", AS_OF, 55);

  seedCompany("EEE", { name: "Echo Ltd", sector: "Healthcare" });
  seedSnapshot("EEE", OLDER, 61);
  seedSnapshot("EEE", DAY_BEFORE, null);

  seedCompany("FFF", { name: "Foxtrot Ltd", sector: "Energy" });
  seedSnapshot("FFF", DAY_BEFORE, 68.6);

  seedCompany("GGG", { name: "Golf Ltd", sector: "Utilities" });
  seedSnapshot("GGG", DAY_BEFORE, Number.NaN);
}

function pitRow(ticker: string, asOfKey: string = AS_OF): PitRowFixture {
  const row = pitRows.find((r) => r.ticker === ticker && r.asOfKey === asOfKey);
  if (!row) throw new Error(`no PIT row for ${ticker}@${asOfKey}`);
  return row;
}

beforeEach(() => {
  companyRows = [];
  snapshotRows = [];
  pitRows = [];
  appSettingRows = [];
  txBatchSizes.length = 0;
  upsertCreates = 0;
  upsertUpdates = 0;
  upsertCallsTotal = 0;
  settingUpserts = 0;

  const g = globalThis as unknown as {
    __pitFreeze?: { running: boolean; inFlight: Promise<unknown> | null; timerArmed: boolean };
  };
  if (g.__pitFreeze) {
    g.__pitFreeze.running = false;
    g.__pitFreeze.inFlight = null;
    g.__pitFreeze.timerArmed = false;
  }
});

describe("freezePitUniverse — the weekly PIT write path", () => {
  test("freezes EVERY company with consensus = the LATEST snapshot on/before asOf (the day-2 scenario)", async () => {
    seedEdgeCaseUniverse();
    const report = await freezePitUniverse(AS_OF);

    expect(report).toEqual({ asOfKey: AS_OF, rowsWritten: 7, withConsensus: 3 });
    expect(pitRows).toHaveLength(7);
    expect(upsertCreates).toBe(7);
    expect(upsertUpdates).toBe(0);

    expect(pitRow("AAA").consensus).toBe(68);

    expect(pitRow("DDD").consensus).toBe(55);

    expect(pitRow("AAA")).toMatchObject({
      asOfKey: AS_OF,
      ticker: "AAA",
      companyName: "Alpha Ltd",
      sector: "Consumer",
      listed: true,
      price: 1234.5,
      marketCapCr: 98765.5,
    });

    expect(pitRow("BBB")).toMatchObject({ price: null, marketCapCr: null });
  });

  test("no snapshot ever → consensus null (honest absence, never a 0)", async () => {
    seedEdgeCaseUniverse();
    await freezePitUniverse(AS_OF);
    expect(pitRow("BBB").consensus).toBeNull();
  });

  test("only a FUTURE snapshot → consensus null (no look-ahead past asOf)", async () => {
    seedEdgeCaseUniverse();
    await freezePitUniverse(AS_OF);
    expect(pitRow("CCC").consensus).toBeNull();
  });

  test("the most recent on/before row ABSTAINED → null (no walk-back to an older value)", async () => {
    seedEdgeCaseUniverse();
    await freezePitUniverse(AS_OF);
    expect(pitRow("EEE").consensus).toBeNull();
  });

  test("Float consensus rounds into the Int column; NaN → null", async () => {
    seedEdgeCaseUniverse();
    const report = await freezePitUniverse(AS_OF);
    expect(pitRow("FFF").consensus).toBe(69);
    expect(pitRow("GGG").consensus).toBeNull();
    expect(report.withConsensus).toBe(3);
  });

  test("idempotent: re-freezing the SAME asOfKey → identical count, changed values UPDATED in place", async () => {
    seedCompany("AAA", { price: 100 });
    seedCompany("BBB", { price: 200 });
    seedSnapshot("AAA", DAY_BEFORE, 61);

    const first = await freezePitUniverse(AS_OF);
    expect(first).toEqual({ asOfKey: AS_OF, rowsWritten: 2, withConsensus: 1 });
    expect(pitRows).toHaveLength(2);
    expect(upsertCreates).toBe(2);

    companyRows.find((c) => c.ticker === "AAA")!.price = 111.25;
    seedSnapshot("BBB", DAY_BEFORE, 72);

    const second = await freezePitUniverse(AS_OF);
    expect(second).toEqual({ asOfKey: AS_OF, rowsWritten: 2, withConsensus: 2 });
    expect(pitRows).toHaveLength(2);
    expect(upsertUpdates).toBe(2);
    expect(upsertCreates).toBe(2);
    expect(pitRow("AAA").price).toBe(111.25);
    expect(pitRow("BBB").consensus).toBe(72);
  });

  test("writes are CHUNKED (500 upserts per $transaction, short SQLite lock windows)", async () => {
    for (let i = 0; i < 1200; i++) seedCompany(`TICKER${String(i).padStart(4, "0")}`);
    const report = await freezePitUniverse(AS_OF);
    expect(report.rowsWritten).toBe(1200);
    expect(pitRows).toHaveLength(1200);
    expect(txBatchSizes).toEqual([500, 500, 200]);
  });

  test("no asOfKey → defaults to TODAY's IST dateKey (the shared istDateKey helper)", async () => {
    seedCompany("AAA");
    const before = istDateKey(new Date());
    const report = await freezePitUniverse();
    const after = istDateKey(new Date());

    expect([before, after]).toContain(report.asOfKey);
    expect(report.asOfKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pitRow("AAA", report.asOfKey).ticker).toBe("AAA");
  });

  test("a malformed asOfKey fails honestly: throw, nothing written, single-flight released", async () => {
    seedCompany("AAA");
    await expect(freezePitUniverse("2026-3-9")).rejects.toThrow(/YYYY-MM-DD/);
    expect(pitRows).toHaveLength(0);
    expect(isPitFreezeRunning()).toBe(false);

    const report = await freezePitUniverse(AS_OF);
    expect(report.rowsWritten).toBe(1);
  });

  test("single-flight: a concurrent second call joins the SAME pass", async () => {
    seedCompany("AAA");
    seedCompany("BBB");
    const p1 = freezePitUniverse(AS_OF);
    const p2 = freezePitUniverse(AS_OF);
    expect(p1).toBe(p2);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(r1.rowsWritten).toBe(2);
    expect(pitRows).toHaveLength(2);
    expect(isPitFreezeRunning()).toBe(false);
  });
});

describe("the Monday-20:30-IST due window", () => {
  test("minutes since ISO week start (IST clock)", () => {

    expect(istMinutesSinceWeekStart(new Date("2026-01-05T04:30:00Z"))).toBe(600);

    expect(istMinutesSinceWeekStart(new Date("2026-01-05T15:00:00Z"))).toBe(1230);

    expect(istMinutesSinceWeekStart(new Date("2026-01-11T17:30:00Z"))).toBe(6 * 1440 + 1380);
  });

  test("due only from Monday 20:30 IST onward — through Sunday, then the week rolls over", () => {
    expect(isPitFreezeDue(new Date("2026-01-05T14:59:00Z"))).toBe(false);
    expect(isPitFreezeDue(new Date("2026-01-05T15:01:00Z"))).toBe(true);
    expect(isPitFreezeDue(new Date("2026-01-06T02:00:00Z"))).toBe(true);
    expect(isPitFreezeDue(new Date("2026-01-11T14:00:00Z"))).toBe(true);
    expect(isPitFreezeDue(new Date("2026-01-11T18:31:00Z"))).toBe(false);
  });
});

describe("pitFreezeSchedTick — the completion-marker logic (deliberately NOT auto-fetch-gated)", () => {

  const MONDAY_2031_IST = new Date("2026-01-05T15:01:00Z");
  const MONDAY_2029_IST = new Date("2026-01-05T14:59:00Z");
  const TUESDAY_IST = new Date("2026-01-06T04:00:00Z");

  test("stale marker + due → the scheduled freeze runs and the week is marked complete", async () => {
    seedCompany("AAA");
    seedCompany("BBB");

    seedSnapshot("AAA", "2000-01-01", 61);
    await pitFreezeSchedTick(MONDAY_2031_IST);
    expect(pitRows).toHaveLength(2);
    expect(pitRows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.asOfKey))).toBe(true);
    expect(pitRow("AAA", pitRows[0].asOfKey).consensus).toBe(61);
    expect(await getPitCompletedWeek()).toBe("2026-W02");
    expect(settingUpserts).toBe(1);
  });

  test("the week is ALREADY covered → no run (the marker is the idempotency gate)", async () => {
    seedCompany("AAA");
    appSettingRows = [{ key: PIT_COMPLETED_WEEK_SETTING, value: "2026-W02" }];
    await pitFreezeSchedTick(TUESDAY_IST);
    expect(pitRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
  });

  test("before the due window → no run even with a stale marker", async () => {
    seedCompany("AAA");
    await pitFreezeSchedTick(MONDAY_2029_IST);
    expect(pitRows).toHaveLength(0);
    expect(await getPitCompletedWeek()).toBeNull();
  });

  test("EMPTY universe → freeze runs but NO marker (the heartbeat honestly retries)", async () => {
    await pitFreezeSchedTick(MONDAY_2031_IST);
    expect(pitRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
    expect(await getPitCompletedWeek()).toBeNull();
  });

  test("a later heartbeat in the SAME week does not duplicate the freeze (marker holds)", async () => {
    seedCompany("AAA");
    await pitFreezeSchedTick(MONDAY_2031_IST);
    expect(pitRows).toHaveLength(1);
    await pitFreezeSchedTick(TUESDAY_IST);
    expect(pitRows).toHaveLength(1);
    expect(upsertCallsTotal).toBe(1);
    expect(settingUpserts).toBe(1);
  });
});
