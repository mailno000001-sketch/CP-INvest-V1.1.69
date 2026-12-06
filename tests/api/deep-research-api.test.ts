import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let cachedFixture: { status: "hit" | "miss"; research: Record<string, unknown> | null; ageDays: number | null; cacheLayer: string | null } = {
  status: "miss",
  research: null,
  ageDays: null,
  cacheLayer: null,
};
let researchFixture: Record<string, unknown> = {};
let cachedCalls: string[] = [];
let researchCalls: string[] = [];
let cachedThrows = false;
let researchThrows = false;

const realDeepResearchModule = await import("../../src/lib/market-data/ai-deep-research");
const realDeepResearchModuleSnapshot = { ...realDeepResearchModule };
const deepResearchModule = () => ({
  ...realDeepResearchModule,
  getDeepResearchCached: async (ticker: string) => {
    cachedCalls.push(ticker);
    if (cachedThrows) throw new Error("cache row corrupted");
    return { ...cachedFixture };
  },
  getDeepResearch: async (ticker: string) => {
    researchCalls.push(ticker);
    if (researchThrows) throw new Error("ai provider refused");
    return { ...researchFixture };
  },
});

mock.module("@/lib/market-data/ai-deep-research", deepResearchModule);
mock.module(require.resolve("@/lib/market-data/ai-deep-research"), deepResearchModule);

const { GET, POST } = await import("../../src/app/api/deep-research/route");
afterAll(() => {
  mock.module("@/lib/market-data/ai-deep-research", () => ({ ...realDeepResearchModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/ai-deep-research"), () => ({ ...realDeepResearchModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/deep-research", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  cachedFixture = { status: "miss", research: null, ageDays: null, cacheLayer: null };
  researchFixture = { ticker: "RELIANCE", thesis: "compounder", verdict: "HOLD-worthy" };
  cachedCalls = [];
  researchCalls = [];
  cachedThrows = false;
  researchThrows = false;
});

describe("GET /api/deep-research — the cached read", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/deep-research"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Missing or invalid ?ticker");
  });

  test("invalid ticker characters → honest 400 (no fetch)", async () => {
    const res = await GET(req("http://localhost/api/deep-research?ticker=BAD%24TICKER"));
    expect(res.status).toBe(400);
    expect(cachedCalls).toHaveLength(0);
  });

  test("cache hit → 200 with the stored research + age + layer", async () => {
    cachedFixture = { status: "hit", research: researchFixture, ageDays: 2, cacheLayer: "db" };
    const res = await GET(req("http://localhost/api/deep-research?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; cached: boolean; ageDays: number | null; layer: string | null; research: Record<string, unknown> | null };
    expect(body.ok).toBe(true);
    expect(body.cached).toBe(true);
    expect(body.ageDays).toBe(2);
    expect(body.layer).toBe("db");
    expect(body.research).toEqual(researchFixture);
    expect(cachedCalls).toEqual(["RELIANCE"]);
  });

  test("cache miss → 202 accepted with null research (never fabricated)", async () => {
    const res = await GET(req("http://localhost/api/deep-research?ticker=INFY"));
    expect(res.status).toBe(202);
    const body = (await res.json()) as { ok: boolean; cached: boolean; ageDays: null; layer: null; research: null };
    expect(body.ok).toBe(true);
    expect(body.cached).toBe(false);
    expect(body.research).toBeNull();
  });

  test("read failure → honest 500", async () => {
    cachedThrows = true;
    const res = await GET(req("http://localhost/api/deep-research?ticker=INFY"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Deep research read failed");
  });
});

describe("POST /api/deep-research — the fresh research run", () => {
  test("missing body ticker → honest 400", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("Missing or invalid body { ticker }");
    expect(researchCalls).toHaveLength(0);
  });

  test("valid ticker (normalized uppercase) → research relayed verbatim", async () => {
    const res = await POST(post({ ticker: "reliance" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(researchFixture);
    expect(researchCalls).toEqual(["RELIANCE"]);
  });

  test("research failure → honest 500", async () => {
    researchThrows = true;
    const res = await POST(post({ ticker: "INFY" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("Deep research failed");
  });
});

