import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let cacheStatsFixture: Record<string, unknown> = {};
let approxBytes = 0;

const realCacheModule = await import("../../src/lib/market-data/cache");
const realCacheModuleSnapshot = { ...realCacheModule };
const cacheModule = () => ({
  ...realCacheModule,
  cacheStats: () => cacheStatsFixture,
  cacheApproxBytes: () => approxBytes,
});

mock.module("@/lib/market-data/cache", cacheModule);
mock.module(require.resolve("@/lib/market-data/cache"), cacheModule);

const { GET } = await import("../../src/app/api/debug-memory/route");
afterAll(() => {
  mock.module("@/lib/market-data/cache", () => ({ ...realCacheModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/cache"), () => ({ ...realCacheModuleSnapshot }));
});


beforeEach(() => {
  cacheStatsFixture = { entries: 2, hits: 5, misses: 1 };
  approxBytes = 4096;
});

describe("GET /api/debug-memory", () => {
  test("returns the process memory readout plus the market-data cache stats", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
      externalMb: number;
      arrayBuffersMb: number;
      uptimeSec: number;
      marketDataCache: Record<string, unknown>;
      nodeOptionsConfigured: boolean;
    };
    expect(body.ok).toBe(true);
    expect(typeof body.rssMb).toBe("number");
    expect(body.rssMb).toBeGreaterThanOrEqual(0);
    expect(typeof body.heapUsedMb).toBe("number");
    expect(typeof body.heapTotalMb).toBe("number");
    expect(typeof body.externalMb).toBe("number");
    expect(typeof body.arrayBuffersMb).toBe("number");
    expect(body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(body.marketDataCache).toEqual({ entries: 2, hits: 5, misses: 1, approxBytes: 4096 });
    expect(typeof body.nodeOptionsConfigured).toBe("boolean");
  });
});

