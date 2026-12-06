import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

class ScreenerRateLimitedError extends Error {}

let bundleFixture: Record<string, unknown> | null = null;
let bundleCalls: string[] = [];
let bundleThrows: Error | null = null;
let sectorFixture: Record<string, unknown> = {};
let analyticsFixture: Record<string, unknown> = {};
let analyticsCalls: Array<Record<string, unknown>> = [];

const realLiveImportModule = await import("../../src/lib/market-data/live-import");
const realLiveImportModuleSnapshot = { ...realLiveImportModule };
const liveImportModule = () => ({
  ...realLiveImportModule,
  buildLiveEngineBundle: async (ticker: string) => {
    bundleCalls.push(ticker);
    if (bundleThrows) throw bundleThrows;
    return bundleFixture ? JSON.parse(JSON.stringify(bundleFixture)) : null;
  },
});

const realScreenerModule = await import("../../src/lib/market-data/screener");
const realScreenerModuleSnapshot = { ...realScreenerModule };
const screenerModule = () => ({ ...realScreenerModule, ScreenerRateLimitedError });

const realAnalyticsServiceModule = await import("../../src/lib/analytics-service");
const realAnalyticsServiceModuleSnapshot = { ...realAnalyticsServiceModule };
const analyticsServiceModule = () => ({
  ...realAnalyticsServiceModule,
  getSectorCtxBySector: async (sector: string) => {
    analyticsCalls.push({ sector });
    return JSON.parse(JSON.stringify(sectorFixture));
  },
});

const realEngineModule = await import("../../src/lib/engine");
const realEngineModuleSnapshot = { ...realEngineModule };
const engineModule = () => ({
  ...realEngineModule,
  buildAnalytics: (bundle: Record<string, unknown>, sectorCtx: Record<string, unknown>, extra: Record<string, unknown>) => {
    analyticsCalls.push({ kind: "engine", bundle, sectorCtx, extra });
    return JSON.parse(JSON.stringify(analyticsFixture));
  },
});

mock.module("@/lib/market-data/live-import", liveImportModule);
mock.module(require.resolve("@/lib/market-data/live-import"), liveImportModule);
mock.module("@/lib/market-data/screener", screenerModule);
mock.module(require.resolve("@/lib/market-data/screener"), screenerModule);
mock.module("@/lib/analytics-service", analyticsServiceModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsServiceModule);
mock.module("@/lib/engine", engineModule);
mock.module(require.resolve("@/lib/engine"), engineModule);

const { GET } = await import("../../src/app/api/live/analysis/route");
afterAll(() => {
  mock.module("@/lib/market-data/live-import", () => ({ ...realLiveImportModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/live-import"), () => ({ ...realLiveImportModuleSnapshot }));
  mock.module("@/lib/market-data/screener", () => ({ ...realScreenerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/screener"), () => ({ ...realScreenerModuleSnapshot }));
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsServiceModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsServiceModuleSnapshot }));
  mock.module("@/lib/engine", () => ({ ...realEngineModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine"), () => ({ ...realEngineModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  bundleFixture = {
    profile: { ticker: "RELIANCE", sector: "Financials", dataProvenance: { asOf: "2026-12-03", source: "screener.in" } },
    financials: [{ fiscalYear: "FY26" }, { fiscalYear: "FY25" }],
  };
  sectorFixture = { peers: [{ ticker: "HDFCBANK" }] };
  analyticsFixture = { verdict: "QUALITY COMPOUNDER", ii: 74 };
  bundleCalls = [];
  bundleThrows = null;
  analyticsCalls = [];
});

describe("GET /api/live/analysis — the live-import analytics build", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/live/analysis"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("ticker query parameter required");
  });

  test("bundle + mapped sector ctx feed the engine; liveImport summary rides on top", async () => {
    const res = await GET(req("http://localhost/api/live/analysis?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { verdict: string; liveImport: { ticker: string; fiscalYears: number; latestFy: string | null; asOf: string; source: string } };
    expect(body.verdict).toBe("QUALITY COMPOUNDER");
    expect(body.liveImport).toEqual({ ticker: "RELIANCE", fiscalYears: 2, latestFy: "FY25", asOf: "2026-12-03", source: "screener.in" });
    expect(bundleCalls).toEqual(["RELIANCE"]);
    const sectorCall = analyticsCalls.find((c) => c.sector !== undefined);
    expect(sectorCall).toEqual({ sector: "Financials" });
  });

  test("alias sectors map to the seeded sector (technology → IT)", async () => {
    bundleFixture = {
      profile: { ticker: "INFY", sector: "technology", dataProvenance: { asOf: "2026-12-03", source: "screener.in" } },
      financials: [{ fiscalYear: "FY26" }],
    };
    await GET(req("http://localhost/api/live/analysis?ticker=INFY"));
    const sectorCall = analyticsCalls.find((c) => c.sector !== undefined);
    expect(sectorCall).toEqual({ sector: "IT" });
  });

  test("unknown sector → the empty peers ctx, engine still runs", async () => {
    bundleFixture = {
      profile: { ticker: "XYZCO", sector: "Aerospace", dataProvenance: { asOf: "2026-12-03", source: "screener.in" } },
      financials: [{ fiscalYear: "FY26" }],
    };
    await GET(req("http://localhost/api/live/analysis?ticker=XYZCO"));
    const sectorCall = analyticsCalls.find((c) => c.sector !== undefined);
    expect(sectorCall).toBeUndefined();
    const engineCall = analyticsCalls.find((c) => c.kind === "engine");
    expect(engineCall!.sectorCtx).toEqual({ peers: [] });
  });

  test("no live statements importable → honest 404", async () => {
    bundleFixture = null;
    const res = await GET(req("http://localhost/api/live/analysis?ticker=GHOST"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("No live statements could be imported for GHOST");
  });

  test("screener rate-limited → 503 with the throttle copy", async () => {
    bundleThrows = new ScreenerRateLimitedError("429");
    const res = await GET(req("http://localhost/api/live/analysis?ticker=RELIANCE"));
    expect(res.status).toBe(503);
    expect((await res.json() as { ok: boolean; error: string }).error).toContain("screener.in is temporarily throttling");
  });

  test("unexpected import failure → honest 500", async () => {
    bundleThrows = new Error("connector exploded");
    const res = await GET(req("http://localhost/api/live/analysis?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Live analysis could not be built for this ticker right now");
  });
});

