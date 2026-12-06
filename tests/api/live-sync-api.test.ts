import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let syncStatusFixture: Record<string, unknown> = {};
let autoStatusFixture: Record<string, unknown> = {};
let autoStartedFixture: boolean | null = null;
let importStatusFixture: Record<string, unknown> = {};
let startCalls: Array<{ force: boolean; expand: number | undefined }> = [];
let autoCalls = 0;
let recordCalls = 0;
let autoThrows = false;
let startThrows = false;

const realLiveImportModule = await import("../../src/lib/market-data/live-import");
const realLiveImportModuleSnapshot = { ...realLiveImportModule };
const liveImportModule = () => ({
  ...realLiveImportModule,
  getSyncStatus: () => ({ ...syncStatusFixture }),
  getAutoImportStatus: () => ({ ...autoStatusFixture }),
  maybeAutoSync: async () => {
    autoCalls++;
    if (autoThrows) throw new Error("auto sweep blocked");
    return autoStartedFixture ?? false;
  },
  startLiveImport: async (opts: { force: boolean; expand?: number }) => {
    startCalls.push({ force: opts.force, expand: opts.expand });
    if (startThrows) throw new Error("import refused");
    return { ...importStatusFixture };
  },
});

const realPriceTrackerModule = await import("../../src/lib/market-data/price-history-tracker");
const realPriceTrackerModuleSnapshot = { ...realPriceTrackerModule };
const priceTrackerModule = () => ({
  ...realPriceTrackerModule,
  recordDailyPrices: async () => {
    recordCalls++;
    return { written: 0 };
  },
});

mock.module("@/lib/market-data/live-import", liveImportModule);
mock.module(require.resolve("@/lib/market-data/live-import"), liveImportModule);
mock.module("@/lib/market-data/price-history-tracker", priceTrackerModule);
mock.module(require.resolve("@/lib/market-data/price-history-tracker"), priceTrackerModule);

const { GET, POST } = await import("../../src/app/api/live/sync/route");
afterAll(() => {
  mock.module("@/lib/market-data/live-import", () => ({ ...realLiveImportModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/live-import"), () => ({ ...realLiveImportModuleSnapshot }));
  mock.module("@/lib/market-data/price-history-tracker", () => ({ ...realPriceTrackerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/price-history-tracker"), () => ({ ...realPriceTrackerModuleSnapshot }));
});


beforeEach(() => {
  syncStatusFixture = { running: false, lastSyncAt: "2026-12-04T09:00:00Z", tickersSeen: 42 };
  autoStatusFixture = { enabled: true, lastAutoAt: "2026-12-04T08:00:00Z" };
  autoStartedFixture = false;
  importStatusFixture = { ok: true, started: true, queued: 7 };
  startCalls = [];
  autoCalls = 0;
  recordCalls = 0;
  autoThrows = false;
  startThrows = false;
});

describe("GET /api/live/sync — the sync status read", () => {
  test("status + auto flags relayed, daily price recording fired in background", async () => {
    autoStartedFixture = true;
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { running: boolean; lastSyncAt: string; autoStarted: boolean; auto: Record<string, unknown> };
    expect(body.running).toBe(false);
    expect(body.lastSyncAt).toBe("2026-12-04T09:00:00Z");
    expect(body.autoStarted).toBe(true);
    expect(body.auto).toEqual(autoStatusFixture);
    expect(autoCalls).toBe(1);
    await new Promise((r) => setTimeout(r, 10));
    expect(recordCalls).toBe(1);
  });

  test("auto check failure → honest 500, status never faked", async () => {
    autoThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to read sync status");
  });
});

describe("POST /api/live/sync — the manual import start", () => {
  test("force flag and expand clamp reach the importer", async () => {
    const res = await POST(new Request("http://localhost/api/live/sync?force=1&expand=5000", { method: "POST" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(importStatusFixture);
    expect(startCalls).toEqual([{ force: true, expand: 1000 }]);
  });

  test("no params → default force false, expand undefined", async () => {
    const res = await POST(new Request("http://localhost/api/live/sync", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(startCalls).toEqual([{ force: false, expand: undefined }]);
  });

  test("unparseable expand → zero, treated as no expansion", async () => {
    const res = await POST(new Request("http://localhost/api/live/sync?expand=abc", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(startCalls).toEqual([{ force: false, expand: undefined }]);
  });

  test("importer failure → honest 500", async () => {
    startThrows = true;
    const res = await POST(new Request("http://localhost/api/live/sync", { method: "POST" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to start live import");
  });
});

