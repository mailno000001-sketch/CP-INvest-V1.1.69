import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const TMP = mkdtempSync(join(tmpdir(), "t13-peerbench-e2e-"));
const TEMP_DB_PATH = join(TMP, "custom.db");
copyFileSync(join(import.meta.dir, "..", "..", "db", "schema-template.db"), TEMP_DB_PATH);
const FIXTURE_URL = `file:${TEMP_DB_PATH.replace(/\\/g, "/")}`;
const tempDb = new PrismaClient({ datasourceUrl: FIXTURE_URL });

mock.module("@/lib/db", () => ({ db: tempDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: tempDb }));

type AnalyticsNs = typeof import("../../src/lib/analytics-service");
const realAnalytics = (await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=t13-e2e-real-analytics"
)) as AnalyticsNs;
mock.module("@/lib/analytics-service", () => ({ ...realAnalytics }));
mock.module(require.resolve("../../src/lib/analytics-service"), () => ({ ...realAnalytics }));

type SectorComputeNs = typeof import("../../src/lib/market-data/sector-benchmark-compute");
const realSectorCompute = (await import(
  require.resolve("../../src/lib/market-data/sector-benchmark-compute") + "?iso=t13-e2e-real-compute"
)) as SectorComputeNs;
mock.module("@/lib/market-data/sector-benchmark-compute", () => ({ ...realSectorCompute }));
mock.module(require.resolve("../../src/lib/market-data/sector-benchmark-compute"), () => ({
  ...realSectorCompute,
}));

type AutoFetchNs = typeof import("../../src/lib/auto-fetch-control");
const realAutoFetch = (await import(
  require.resolve("../../src/lib/auto-fetch-control") + "?iso=t13-e2e-real-autofetch"
)) as AutoFetchNs;
mock.module("@/lib/auto-fetch-control", () => ({ ...realAutoFetch }));
mock.module(require.resolve("../../src/lib/auto-fetch-control"), () => ({ ...realAutoFetch }));

type BootGraceNs = typeof import("../../src/lib/boot-grace");
const realBootGrace = (await import(
  require.resolve("../../src/lib/boot-grace") + "?iso=t13-e2e-real-bootgrace"
)) as BootGraceNs;
mock.module("@/lib/boot-grace", () => ({ ...realBootGrace }));
mock.module(require.resolve("../../src/lib/boot-grace"), () => ({ ...realBootGrace }));

const SUT_PATH = require.resolve("../../src/lib/market-data/peer-benchmark-history-service");
const SUT_FRESH = SUT_PATH + "?iso=t13-peerbench-e2e";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/peer-benchmark-history-service");
const { runWeeklySnapshotPass, getPeerBenchmarkHistory, getCompletedWeek, peerBenchmarkSchedTick } = svc;
const { autoFetchEnabled, invalidateAutoFetchCache } = realAutoFetch;

interface FinFixture {
  r2019: number;
  rev2024: number;
  ebit: number;
  pat: number;
  equity: number;
  debt: number;
}

interface FinRow {
  fiscalYear: string;
  year: number;
  revenue: number;
  ebit?: number;
  pat?: number;
  cash?: number;
  equity?: number;
  totalDebt?: number;
}

function finRows(f: FinFixture): FinRow[] {
  return [2019, 2020, 2021, 2022, 2023, 2024].map((y) => ({
    fiscalYear: `FY${y}`,
    year: y,
    revenue: Math.round(f.r2019 + ((f.rev2024 - f.r2019) * (y - 2019)) / 5),
    ...(y === 2024 ? { ebit: f.ebit, pat: f.pat, cash: 0 } : {}),
    ...(y >= 2023 ? { equity: f.equity, totalDebt: f.debt } : {}),
  }));
}

const ALPHA: FinFixture = { r2019: 1000, rev2024: 2000, ebit: 400, pat: 240, equity: 800, debt: 200 };
const BETA: FinFixture = { r2019: 500, rev2024: 1000, ebit: 150, pat: 75, equity: 500, debt: 500 };
const GAMMA: FinFixture = { r2019: 400, rev2024: 800, ebit: 200, pat: 120, equity: 600, debt: 400 };
const DELTA: FinFixture = { r2019: 2000, rev2024: 2500, ebit: 250, pat: 100, equity: 1000, debt: 0 };

async function seedCompany(
  id: string,
  ticker: string,
  sector: string,
  marketCapCr: number | null,
  fins: FinFixture | null,
): Promise<void> {
  await tempDb.company.create({
    data: {
      id,
      ticker,
      name: `${ticker} Fixture Co`,
      exchanges: "NSE,BSE",
      sector,
      industry: sector,
      companyType: "industrial",
      description: "T1.3 e2e fixture",
      businessOverview: "",
      moatNotes: "",
      managementNotes: "",
      riskNotes: "",
      moatScore: 0,
      marketCapCr,
      ...(fins ? { financials: { create: finRows(fins) } } : {}),
    },
  });
}

let weekKey = "";

beforeAll(async () => {
  await seedCompany("c-alpha", "ALPHA", "Information Technology", 4800, ALPHA);
  await seedCompany("c-beta", "BETA", "Information Technology", 1500, BETA);
  await seedCompany("c-gamma", "GAMMA", "Information Technology", 1200, GAMMA);
  await seedCompany("c-delta", "DELTA", "IT", 3000, DELTA);
  await seedCompany("c-echo", "ECHO", "Information Technology", 900, null);
  await seedCompany("c-h1", "H1", "Healthcare", 2000, ALPHA);
  await seedCompany("c-h2", "H2", "Healthcare", 625, BETA);
  await seedCompany("c-h3", "H3", "Healthcare", 500, GAMMA);
});

afterAll(async () => {
  await tempDb.$disconnect();
  rmSync(TMP, { recursive: true, force: true });

  realAnalytics.invalidateCache();
});

describe("runWeeklySnapshotPass — the weekly write path over a real temp DB", () => {
  test("the manual pass computes and writes the current ISO week end-to-end (switch OFF — never gated)", async () => {

    invalidateAutoFetchCache();
    expect(await autoFetchEnabled()).toBe(true);
    await tempDb.appSetting.upsert({
      where: { key: "autoFetchEnabled" },
      create: { key: "autoFetchEnabled", value: "false" },
      update: { value: "false" },
    });
    invalidateAutoFetchCache();
    expect(await autoFetchEnabled()).toBe(false);

    const report = await runWeeklySnapshotPass("manual");

    expect(report.reason).toBe("manual");
    expect(report.weekKey).toMatch(/^\d{4}-W\d{2}$/);
    expect(report.companiesConsidered).toBe(8);
    expect(report.sectorsBenchmarked).toBe(1);
    expect(report.measurableThisWeek).toBe(4);
    expect(report.snapshotsWritten).toBe(4);
    expect(report.snapshotsSkippedExisting).toBe(0);
    weekKey = report.weekKey;

    const rows = await tempDb.peerBenchmarkSnapshot.findMany({ orderBy: { ticker: "asc" } });
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.weekKey === weekKey)).toBe(true);
    expect(new Set(rows.map((r) => r.ticker))).toEqual(new Set(["ALPHA", "BETA", "GAMMA", "DELTA"]));
  });

  test("per-company percentile math, peer counts and canonical sector grouping (hand-computed)", async () => {
    const byTicker = new Map(
      (await tempDb.peerBenchmarkSnapshot.findMany()).map((r) => [r.ticker, r]),
    );

    const alpha = byTicker.get("ALPHA");
    expect(alpha).toBeDefined();
    if (!alpha) throw new Error("ALPHA row missing");
    expect(alpha.companyId).toBe("c-alpha");
    expect(alpha.sector).toBe("Information Technology");
    expect(alpha.overallPercentile).toBe(70);
    expect(alpha.peerCount).toBe(4);
    expect(JSON.parse(alpha.metricsJson) as Array<{ k: string; p: number }>).toEqual([
      { k: "returnOnCapital", p: 100 },
      { k: "operatingMargin", p: 67 },
      { k: "netMargin", p: 67 },
      { k: "revenueGrowth", p: 67 },
      { k: "leverage", p: 67 },
      { k: "valuation", p: 50 },
    ]);

    const beta = byTicker.get("BETA");
    expect(beta?.overallPercentile).toBe(31);
    expect(beta?.peerCount).toBe(4);
    expect(Object.fromEntries(
      (JSON.parse(beta?.metricsJson ?? "[]") as Array<{ k: string; p: number }>).map((m) => [m.k, m.p]),
    )).toEqual({
      returnOnCapital: 0,
      operatingMargin: 33,
      netMargin: 33,
      revenueGrowth: 67,
      leverage: 0,
      valuation: 50,
    });

    const gamma = byTicker.get("GAMMA");
    expect(gamma?.overallPercentile).toBe(72);
    expect(Object.fromEntries(
      (JSON.parse(gamma?.metricsJson ?? "[]") as Array<{ k: string; p: number }>).map((m) => [m.k, m.p]),
    )).toEqual({
      returnOnCapital: 33,
      operatingMargin: 100,
      netMargin: 100,
      revenueGrowth: 67,
      leverage: 33,
      valuation: 100,
    });

    const delta = byTicker.get("DELTA");
    expect(delta?.sector).toBe("IT");
    expect(delta?.overallPercentile).toBe(28);
    expect(Object.fromEntries(
      (JSON.parse(delta?.metricsJson ?? "[]") as Array<{ k: string; p: number }>).map((m) => [m.k, m.p]),
    )).toEqual({
      returnOnCapital: 67,
      operatingMargin: 0,
      netMargin: 0,
      revenueGrowth: 0,
      leverage: 100,
      valuation: 0,
    });
  });

  test("honest gates: no-financials company never fabricated, sub-4 sector skipped, completion marker set", async () => {
    const tickers = new Set((await tempDb.peerBenchmarkSnapshot.findMany()).map((r) => r.ticker));
    expect(tickers.has("ECHO")).toBe(false);
    for (const h of ["H1", "H2", "H3"]) expect(tickers.has(h)).toBe(false);

    expect(await getCompletedWeek()).toBe(weekKey);
    const marker = await tempDb.appSetting.findUnique({ where: { key: "peerBenchmarkHistory.completedWeek" } });
    expect(marker?.value).toBe(weekKey);
  });

  test("idempotent within the week — a second pass writes nothing (real @@unique never violated)", async () => {
    const second = await runWeeklySnapshotPass("scheduled");
    expect(second.weekKey).toBe(weekKey);
    expect(second.snapshotsWritten).toBe(0);
    expect(second.snapshotsSkippedExisting).toBe(4);
    expect(second.measurableThisWeek).toBe(4);
    expect(await tempDb.peerBenchmarkSnapshot.count()).toBe(4);
  });
});

describe("the auto-fetch gate and the owner's two paths to rows", () => {
  test("switch OFF (the owner's saved choice) → the scheduled tick is a NO-OP: 0 rows is the gate, not a bug", async () => {

    await tempDb.appSetting.upsert({
      where: { key: "autoFetchEnabled" },
      create: { key: "autoFetchEnabled", value: "false" },
      update: { value: "false" },
    });
    invalidateAutoFetchCache();
    expect(await autoFetchEnabled()).toBe(false);

    await peerBenchmarkSchedTick();

    expect(await tempDb.peerBenchmarkSnapshot.count()).toBe(4);
    expect(await getCompletedWeek()).toBe(weekKey);
  });

  test("the owner's path WITHOUT flipping the switch: rows wiped → MANUAL pass rewrites them (marker ignored)", async () => {
    await tempDb.peerBenchmarkSnapshot.deleteMany({});
    expect(await tempDb.peerBenchmarkSnapshot.count()).toBe(0);
    expect(await getCompletedWeek()).toBe(weekKey);

    const report = await runWeeklySnapshotPass("manual");
    expect(report.reason).toBe("manual");
    expect(report.snapshotsWritten).toBe(4);
    expect(await tempDb.peerBenchmarkSnapshot.count()).toBe(4);
    expect(new Set((await tempDb.peerBenchmarkSnapshot.findMany()).map((r) => r.ticker))).toEqual(
      new Set(["ALPHA", "BETA", "GAMMA", "DELTA"]),
    );
  });
});

describe("getPeerBenchmarkHistory — the stored week reads back for the drift card", () => {
  test("one measurable week → ok payload with the latest percentile, peer count and sector", async () => {
    const p = await getPeerBenchmarkHistory("ALPHA");
    expect(p.status).toBe("ok");
    expect(p.ticker).toBe("ALPHA");
    expect(p.weeksStored).toBe(1);
    expect(p.firstWeek).toBe(weekKey);
    expect(p.latestWeek).toBe(weekKey);
    expect(p.latestPeerCount).toBe(4);
    expect(p.sector).toBe("Information Technology");
    expect(p.drift.latestOverall).toBe(70);
    expect(p.drift.weeksStored).toBe(1);
    expect(p.drift.direction).toBeNull();
    expect(p.drift.sparkline).toEqual([{ weekKey, overall: 70 }]);
    expect(p.drift.summary).toMatch(/Sector percentile 70\/100 this week · 1 snapshot stored/);
  });

  test("a company outside every benchmarked crowd → honest no-history", async () => {
    const p = await getPeerBenchmarkHistory("H1");
    expect(p.status).toBe("no-history");
    expect(p.weeksStored).toBe(0);
    expect(p.drift.summary).toMatch(/No weekly snapshots stored yet/i);
  });
});
