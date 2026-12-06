import { beforeEach, describe, expect, mock, test } from "bun:test";

let computeCalls = 0;
let computeReply: { status: "not-found" } | { status: "insufficient-peers"; peerCount: number; sector: string } | { status: "ok"; benchmark: { name: string; sector: string; sectorKey: string; returnLens: "ROCE" | "ROE"; result: Record<string, unknown> } };

const realSectorBenchmarkCompute = await import("../../src/lib/market-data/sector-benchmark-compute");
const sectorBenchmarkComputeMock = () => ({
  ...realSectorBenchmarkCompute,
  computeSectorBenchmarkForTicker: async (_ticker: string) => {
    computeCalls++;
    return computeReply;
  },
  MIN_PEERS_FOR_BENCHMARK: 4,
});
mock.module("@/lib/market-data/sector-benchmark-compute", sectorBenchmarkComputeMock);
mock.module(require.resolve("@/lib/market-data/sector-benchmark-compute"), sectorBenchmarkComputeMock);

const realDailyEngine = await import("../../src/lib/research/daily-engine");
let lastResearchQuery: Record<string, unknown> | null = null;
const dailyEngineMock = () => ({
  ...realDailyEngine,
  getResearchRows: async (q: Record<string, unknown>) => {
    lastResearchQuery = q;
    return { rows: [], total: 0, page: 1, pageSize: 50 };
  },
});
mock.module("@/lib/research/daily-engine", dailyEngineMock);
mock.module(require.resolve("@/lib/research/daily-engine"), dailyEngineMock);

const ROUTE_TAG = "?iso=input-validation-api-test";
const RESEARCH_ROUTE = require.resolve("../../src/app/api/research/route") + ROUTE_TAG;
const BEST_ROUTE = require.resolve("../../src/app/api/best-stocks/route") + ROUTE_TAG;
const PB_ROUTE = require.resolve("../../src/app/api/peer-benchmark/route") + ROUTE_TAG;
for (const p of [RESEARCH_ROUTE, BEST_ROUTE, PB_ROUTE]) {
  if (require.cache[p]) delete require.cache[p];
}
const { GET: researchGET } = (await import(RESEARCH_ROUTE)) as typeof import("../../src/app/api/research/route");
const { POST: bestPOST } = (await import(BEST_ROUTE)) as typeof import("../../src/app/api/best-stocks/route");
const { GET: pbGET } = (await import(PB_ROUTE)) as typeof import("../../src/app/api/peer-benchmark/route");

beforeEach(() => {
  computeCalls = 0;
  computeReply = { status: "not-found" };
});

const req = (url: string, init?: RequestInit) => new Request(url, init);

describe("GET /api/research?view=rows — enum validation (v4.16.5)", () => {
  test("unknown depth → honest 400 (was a silently-empty 200)", async () => {
    const res = await researchGET(req("http://localhost/api/research?view=rows&depth=garbage"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/depth must be 'deep' or 'snapshot'/i);
  });
  test("unknown sort → honest 400 with the allowed list", async () => {
    const res = await researchGET(req("http://localhost/api/research?view=rows&sort=worst"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/mcap\|changed\|pe\|dy\|name/);
  });
  test("v1.7.10: the 5 new sort keys are accepted (price, score, verdict, change, w52)", async () => {
    for (const k of ["price", "score", "verdict", "change", "w52"]) {
      lastResearchQuery = null;
      const res = await researchGET(req(`http://localhost/api/research?view=rows&sort=${k}`));
      expect(res.status).toBe(200);
      const captured = lastResearchQuery as Record<string, unknown> | null;
      expect(captured?.sort).toBe(k);
    }
  });
  test("v1.7.10: dir param — asc/desc accepted, junk is an honest 400", async () => {
    expect((await researchGET(req("http://localhost/api/research?view=rows&sort=pe&dir=asc"))).status).toBe(200);
    expect((lastResearchQuery as Record<string, unknown> | null)?.dir).toBe("asc");
    expect((await researchGET(req("http://localhost/api/research?view=rows&sort=pe&dir=desc"))).status).toBe(200);
    expect((lastResearchQuery as Record<string, unknown> | null)?.dir).toBe("desc");
    const res = await researchGET(req("http://localhost/api/research?view=rows&sort=pe&dir=sideways"));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toMatch(/dir must be asc\|desc/);
  });
});

describe("POST /api/best-stocks — weights validation (v4.16.5)", () => {
  const post = (weights: unknown) =>
    bestPOST(
      req("http://localhost/api/best-stocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "RANKING", weights }),
      }),
    );

  test("weights as a string → 400", async () => {
    const res = await post("all of them");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toMatch(/weights must be an object/i);
  });
  test("weights as an array → 400", async () => {
    const res = await post([1, 2, 3]);
    expect(res.status).toBe(400);
  });
  test("NaN weight value → 400 naming the pillar", async () => {
    const res = await post({ growth: Number.NaN, valuation: 20 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toMatch(/"growth"/);
  });
  test("negative weight value → 400", async () => {
    const res = await post({ valuation: -5 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toMatch(/"valuation"/);
  });
});

describe("GET /api/peer-benchmark — 404 is never memoised, 200 is (v4.16.5)", () => {
  test("unknown ticker → 404, and the SECOND call re-computes (not cached)", async () => {
    computeReply = { status: "not-found" };
    const first = await pbGET(req("http://localhost/api/peer-benchmark?ticker=GHOST"));
    expect(first.status).toBe(404);
    expect(computeCalls).toBe(1);
    const second = await pbGET(req("http://localhost/api/peer-benchmark?ticker=GHOST"));
    expect(second.status).toBe(404);
    expect(computeCalls).toBe(2);
  });
  test("a successful 200 IS memoised (one compute for repeated calls)", async () => {
    computeReply = {
      status: "ok",
      benchmark: {
        name: "Ghost Industries",
        sector: "Industrials",
        sectorKey: "industrials",
        returnLens: "ROCE",
        result: {
          id: "sector-benchmark",
          status: "OK",
          peerCount: 7,
          metricsAvailable: 6,
          returnLens: "ROCE",
          metrics: [],
          overallPercentile: 62,
          beats: { above: 4, below: 2, atMedian: 0, unavailable: 1 },
          summary: "Above the sector median on most metrics.",
          why: "median-of-peers methodology",
        },
      },
    };
    const first = await pbGET(req("http://localhost/api/peer-benchmark?ticker=GOOD"));
    expect(first.status).toBe(200);
    expect(computeCalls).toBe(1);
    const second = await pbGET(req("http://localhost/api/peer-benchmark?ticker=GOOD"));
    expect(second.status).toBe(200);
    expect(computeCalls).toBe(1);
    const body = (await second.json()) as { status?: string; name?: string };
    expect(body.status).toBe("ok");
    expect(body.name).toBe("Ghost Industries");
  });
  test("insufficient peers → honest 200 with the reason", async () => {
    computeReply = { status: "insufficient-peers", peerCount: 2, sector: "Industrials" };
    const res = await pbGET(req("http://localhost/api/peer-benchmark?ticker=LONELY"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status?: string; peerCount?: number; minimumPeers?: number };
    expect(body.status).toBe("insufficient-peers");
    expect(body.peerCount).toBe(2);
    expect(body.minimumPeers).toBe(4);
  });
});
