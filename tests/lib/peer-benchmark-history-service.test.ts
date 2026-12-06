import { beforeEach, describe, expect, mock, test } from "bun:test";

interface StoredSnapshot {
  id: string;
  companyId: string;
  ticker: string;
  sector: string;
  weekKey: string;
  overallPercentile: number | null;
  metricsJson: string;
  peerCount: number;
}

let snapshotRows: StoredSnapshot[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let createManyCalls: number[][] = [];
let settingUpserts = 0;

interface UniverseRow {
  companyId: string;
  ticker: string;
  name: string;
  sector: string;
  sectorKey: string;
  peerCount: number;
  returnLens: "ROCE" | "ROE";
  overallPercentile: number | null;
  metricsJson: string;
}
let universeRows: UniverseRow[] = [];
let universeConsidered = 0;
let computeCalls = 0;

const fakeDb = {
  peerBenchmarkSnapshot: {
    findMany: async (args: { where?: { weekKey?: string; ticker?: string }; orderBy?: { weekKey?: string }; take?: number }) => {
      let rows = snapshotRows.slice();
      if (args.where?.weekKey) rows = rows.filter((r) => r.weekKey === args.where!.weekKey);
      if (args.where?.ticker) rows = rows.filter((r) => r.ticker === args.where!.ticker);

      if (args.orderBy?.weekKey === "desc") rows.sort((a, b) => (a.weekKey < b.weekKey ? 1 : a.weekKey > b.weekKey ? -1 : 0));
      return rows.slice(0, args.take ?? 1000);
    },
    count: async (args?: { where?: { weekKey?: string } }) => {
      if (args?.where?.weekKey) return snapshotRows.filter((r) => r.weekKey === args.where!.weekKey).length;
      return snapshotRows.length;
    },
    createMany: async (args: { data: Array<Omit<StoredSnapshot, "id">> }) => {
      createManyCalls.push(args.data.map((d) => d.overallPercentile ?? -1));
      for (const d of args.data) {
        snapshotRows.push({ id: `s${snapshotRows.length}`, ...d });
      }
      return { count: args.data.length };
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string }; update: { value: string } }) => {
      settingUpserts++;
      const row = appSettingRows.find((r) => r.key === args.where.key);
      if (row) row.value = args.update.value;
      else appSettingRows.push({ key: args.create.key, value: args.create.value });
      return row ?? args.create;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let autoFetchOn = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));
mock.module(require.resolve("../../src/lib/auto-fetch-control"), () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

const realBootGrace = await import("../../src/lib/boot-grace");
const PEER_BENCH_STAGGER_MS = realBootGrace.BOOT_STAGGER_MS.peerBenchmark;
const realGraceRemainingMs = realBootGrace.bootGraceRemainingMs.bind(realBootGrace);
const peerBenchmarkGraceMock = (minGraceMs: number, nowMs?: number): number =>
  minGraceMs === PEER_BENCH_STAGGER_MS ? minGraceMs : realGraceRemainingMs(minGraceMs, nowMs);
mock.module("@/lib/boot-grace", () => ({
  ...realBootGrace,
  bootGraceRemainingMs: peerBenchmarkGraceMock,
}));
mock.module(require.resolve("../../src/lib/boot-grace"), () => ({
  ...realBootGrace,
  bootGraceRemainingMs: peerBenchmarkGraceMock,
}));

mock.module("@/lib/market-data/sector-benchmark-compute", () => ({
  benchmarkWholeUniverse: async () => {
    computeCalls++;
    return {
      rows: universeRows.map((r) => ({
        companyId: r.companyId,
        ticker: r.ticker,
        name: r.name,
        sector: r.sector,
        sectorKey: r.sectorKey,
        peerCount: r.peerCount,
        returnLens: r.returnLens,
        result: {
          overallPercentile: r.overallPercentile,
          metrics: JSON.parse(r.metricsJson).map((m: { k: string; p: number }) => ({
            key: m.k,
            percentile: m.p,
          })),
        },
      })),
      sectorsBenchmarked: 3,
      companiesConsidered: universeConsidered,
    };
  },
  compactMetricsJson: (result: { metrics: Array<{ key: string; percentile: number | null }> }) =>
    JSON.stringify(
      result.metrics.filter((m) => m.percentile !== null).map((m) => ({ k: m.key, p: m.percentile })),
    ),
  MIN_PEERS_FOR_BENCHMARK: 4,
  computeSectorBenchmarkForTicker: async () => ({ status: "not-found" }),
  valuationProfile: () => ({}),
  computePeerMetrics: () => ({}),
}));

mock.module(require.resolve("../../src/lib/market-data/sector-benchmark-compute"), () => ({
  benchmarkWholeUniverse: async () => {
    computeCalls++;
    return {
      rows: universeRows.map((r) => ({
        companyId: r.companyId,
        ticker: r.ticker,
        name: r.name,
        sector: r.sector,
        sectorKey: r.sectorKey,
        peerCount: r.peerCount,
        returnLens: r.returnLens,
        result: {
          overallPercentile: r.overallPercentile,
          metrics: JSON.parse(r.metricsJson).map((m: { k: string; p: number }) => ({
            key: m.k,
            percentile: m.p,
          })),
        },
      })),
      sectorsBenchmarked: 3,
      companiesConsidered: universeConsidered,
    };
  },
  compactMetricsJson: (result: { metrics: Array<{ key: string; percentile: number | null }> }) =>
    JSON.stringify(
      result.metrics.filter((m) => m.percentile !== null).map((m) => ({ k: m.key, p: m.percentile })),
    ),
  MIN_PEERS_FOR_BENCHMARK: 4,
  computeSectorBenchmarkForTicker: async () => ({ status: "not-found" }),
  valuationProfile: () => ({}),
  computePeerMetrics: () => ({}),
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/peer-benchmark-history-service");
const SUT_FRESH = SUT_PATH + "?iso=peer-benchmark-history-service-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/peer-benchmark-history-service");
const {
  runWeeklySnapshotPass,
  getPeerBenchmarkHistory,
  getCompletedWeek,
  isWeeklySnapshotDue,
  istMinutesSinceWeekStart,
  isWeeklySnapshotPassRunning,
  peerBenchmarkSchedTick,
} = svc;

const currentWeek = snapshotRows.length ? snapshotRows[0].weekKey : "";

beforeEach(() => {
  snapshotRows = [];
  appSettingRows = [];
  createManyCalls = [];
  settingUpserts = 0;
  universeRows = [];
  universeConsidered = 0;
  computeCalls = 0;

  const g = globalThis as unknown as { __peerBenchmarkHistory?: { running: boolean; inFlight: Promise<unknown> | null } };
  if (g.__peerBenchmarkHistory) {
    g.__peerBenchmarkHistory.running = false;
    g.__peerBenchmarkHistory.inFlight = null;
  }
});

const mkUniverse = (n: number, nulls = 0): UniverseRow[] =>
  Array.from({ length: n }, (_, i) => ({
    companyId: `c${i}`,
    ticker: `TICKER${i}`,
    name: `Company ${i}`,
    sector: "Power",
    sectorKey: "power",
    peerCount: 9,
    returnLens: "ROCE" as const,
    overallPercentile: i < nulls ? null : 30 + (i % 70),
    metricsJson: JSON.stringify([{ k: "roce", p: 40 + (i % 60) }]),
  }));

describe("runWeeklySnapshotPass — the weekly write path", () => {
  test("persists every MEASURABLE benchmark for the current ISO week", async () => {
    universeRows = mkUniverse(5);
    universeConsidered = 5;
    const report = await runWeeklySnapshotPass("manual");
    expect(report.snapshotsWritten).toBe(5);
    expect(report.companiesConsidered).toBe(5);
    expect(report.measurableThisWeek).toBe(5);
    expect(snapshotRows).toHaveLength(5);
    for (const row of snapshotRows) {
      expect(row.weekKey).toMatch(/^\d{4}-W\d{2}$/);
      expect(row.overallPercentile).not.toBeNull();
      expect(row.peerCount).toBe(9);
    }
  });

  test("null-percentile companies are NEVER written (honest absence, not a 0)", async () => {
    universeRows = mkUniverse(6, 2);
    universeConsidered = 6;
    const report = await runWeeklySnapshotPass("manual");
    expect(report.measurableThisWeek).toBe(4);
    expect(report.snapshotsWritten).toBe(4);
    expect(snapshotRows).toHaveLength(4);
    expect(snapshotRows.every((r) => r.overallPercentile !== null)).toBe(true);
  });

  test("idempotent within the week — already-stored companies are skipped", async () => {
    universeRows = mkUniverse(4);
    universeConsidered = 4;
    const first = await runWeeklySnapshotPass("scheduled");
    expect(first.snapshotsWritten).toBe(4);
    const second = await runWeeklySnapshotPass("scheduled");
    expect(second.snapshotsWritten).toBe(0);
    expect(second.snapshotsSkippedExisting).toBe(4);
    expect(snapshotRows).toHaveLength(4);
    expect(computeCalls).toBe(2);
  });

  test("partial crash recovery: a second pass fills ONLY the missing companies", async () => {
    universeRows = mkUniverse(3);
    universeConsidered = 3;

    const wk = (await runWeeklySnapshotPass("manual")).weekKey;
    snapshotRows = snapshotRows.filter((r) => r.companyId === "c0");
    const retry = await runWeeklySnapshotPass("scheduled");
    expect(retry.snapshotsWritten).toBe(2);
    expect(retry.snapshotsSkippedExisting).toBe(1);
    expect(snapshotRows).toHaveLength(3);
    expect(new Set(snapshotRows.map((r) => r.companyId))).toEqual(new Set(["c0", "c1", "c2"]));
    expect(snapshotRows.every((r) => r.weekKey === wk)).toBe(true);
  });

  test("writes are CHUNKED (short SQLite transactions alongside other engines)", async () => {
    universeRows = mkUniverse(1200);
    universeConsidered = 1200;
    await runWeeklySnapshotPass("manual");
    expect(createManyCalls.length).toBe(3);
    expect(createManyCalls[0]).toHaveLength(500);
    expect(createManyCalls[2]).toHaveLength(200);
    expect(snapshotRows).toHaveLength(1200);
  });

  test("completion marker set on success (AppSetting per week)", async () => {
    universeRows = mkUniverse(2);
    universeConsidered = 2;
    const report = await runWeeklySnapshotPass("scheduled");
    expect(settingUpserts).toBe(1);
    expect(await getCompletedWeek()).toBe(report.weekKey);
  });

  test("EMPTY universe → no completion marker (the heartbeat honestly retries)", async () => {
    universeRows = [];
    universeConsidered = 0;
    await runWeeklySnapshotPass("scheduled");
    expect(settingUpserts).toBe(0);
    expect(await getCompletedWeek()).toBeNull();
  });

  test("single-flight: a concurrent second call joins the SAME pass", async () => {
    universeRows = mkUniverse(3);
    universeConsidered = 3;
    const p1 = runWeeklySnapshotPass("manual");
    const p2 = runWeeklySnapshotPass("manual");
    expect(p1).toBe(p2);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(computeCalls).toBe(1);
    expect(isWeeklySnapshotPassRunning()).toBe(false);
  });
});

describe("the Monday-20:00-IST due window", () => {
  test("minutes since ISO week start (IST clock)", () => {

    expect(istMinutesSinceWeekStart(new Date("2026-01-05T04:30:00Z"))).toBe(600);

    expect(istMinutesSinceWeekStart(new Date("2026-01-05T14:30:00Z"))).toBe(1200);

    expect(istMinutesSinceWeekStart(new Date("2026-01-11T17:30:00Z"))).toBe(6 * 1440 + 1380);
  });

  test("due only from Monday 20:00 IST onward", () => {
    expect(isWeeklySnapshotDue(new Date("2026-01-05T14:29:00Z"))).toBe(false);
    expect(isWeeklySnapshotDue(new Date("2026-01-05T14:31:00Z"))).toBe(true);
    expect(isWeeklySnapshotDue(new Date("2026-01-06T02:00:00Z"))).toBe(true);
    expect(isWeeklySnapshotDue(new Date("2026-01-04T20:00:00Z"))).toBe(false);
  });
});

describe("getPeerBenchmarkHistory — the dossier read path", () => {
  test("no rows → no-history with the honest summary", async () => {
    const p = await getPeerBenchmarkHistory("UNKNOWN");
    expect(p.status).toBe("no-history");
    expect(p.weeksStored).toBe(0);
    expect(p.drift.summary).toMatch(/No weekly snapshots stored yet/i);
  });

  test("rows → ok + drift + latest peer count/sector (ascending)", async () => {
    snapshotRows = [
      { id: "a", companyId: "c1", ticker: "TICKER1", sector: "Power", weekKey: "2026-W01", overallPercentile: 50, metricsJson: "[{\"k\":\"roce\",\"p\":50}]", peerCount: 12 },
      { id: "b", companyId: "c1", ticker: "TICKER1", sector: "Power", weekKey: "2026-W06", overallPercentile: 64, metricsJson: "[{\"k\":\"roce\",\"p\":66}]", peerCount: 12 },
    ];
    const p = await getPeerBenchmarkHistory("TICKER1");
    expect(p.status).toBe("ok");
    expect(p.weeksStored).toBe(2);
    expect(p.latestWeek).toBe("2026-W06");
    expect(p.latestPeerCount).toBe(12);
    expect(p.sector).toBe("Power");
    expect(p.drift.latestOverall).toBe(64);
    expect(p.drift.delta4w).toBe(64 - 50);
    expect(p.drift.sparkline.map((s) => s.weekKey)).toEqual(["2026-W01", "2026-W06"]);
  });
});

void currentWeek;

describe("peerBenchmarkSchedTick — the auto-fetch master-switch gate (v1.9.2 fix)", () => {
  test("auto-fetch OFF → the tick skips WITHOUT passing the gate (pre-fix bug: it sailed through)", async () => {
    autoFetchOn = false;
    computeCalls = 0;
    const before = snapshotRows.length;
    const logs: string[] = [];
    const realLog = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    try {
      await peerBenchmarkSchedTick();
    } finally {
      console.log = realLog;
    }

    expect(logs.some((l) => l.includes("boot-stagger"))).toBe(false);
    expect(computeCalls).toBe(0);
    expect(snapshotRows.length).toBe(before);
  });

  test("auto-fetch ON → the tick passes the gate (reaches the boot-grace defer, logged once)", async () => {
    autoFetchOn = true;
    computeCalls = 0;
    const deferLogs: string[] = [];
    const realLog = console.log;
    console.log = (...args: unknown[]) => {
      deferLogs.push(args.map(String).join(" "));
    };
    try {
      await peerBenchmarkSchedTick();
    } finally {
      console.log = realLog;
    }

    expect(deferLogs.some((l) => l.includes("boot-stagger") && l.includes("peer-benchmark"))).toBe(true);
    expect(computeCalls).toBe(0);
  });
});
