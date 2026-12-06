import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const funds: Row[] = [
  { id: "fund-1", amfiCode: "111", schemeName: "Scheme One" },
  { id: "fund-2", amfiCode: "222", schemeName: "Scheme Two" },
  { id: "fund-3", amfiCode: "333", schemeName: "Scheme Three" },
  { id: "fund-4", amfiCode: "444", schemeName: "Scheme Four" },
];

const holdingsA: Row[] = [
  { fundId: "fund-1", ticker: "AAA", stockName: "A Ltd", weightPct: 5 },
  { fundId: "fund-1", ticker: "BBB", stockName: "B Ltd", weightPct: 4 },
];
const holdingsB: Row[] = [
  { fundId: "fund-2", ticker: "AAA", stockName: "A Ltd", weightPct: 6 },
  { fundId: "fund-2", ticker: "CCC", stockName: "C Ltd", weightPct: 3 },
];

let overlapFixture: Record<string, unknown> = {};
let multiFixture: Record<string, unknown> = {};
let portfolioRows: Row[] = [];
const stockRows: Array<Row & { portfolioId: string }> = [];

const db = {
  mutualFund: fakeTable(funds),
  fundHolding: fakeTable([...holdingsA, ...holdingsB]),
  company: fakeTable([
    { ticker: "AAA", sector: "IT" },
    { ticker: "BBB", sector: "Energy" },
    { ticker: "CCC", sector: "IT" },
  ]),
  portfolio: fakeTable([{ id: "p-1", name: "Core" }]),
  holding: fakeTable([]),
};

const realOverlapEngine = await import("../../src/lib/engine/fund-overlap");
const realOverlapEngineSnapshot = { ...realOverlapEngine };
const overlapEngine = () => ({
  ...realOverlapEngine,
  fundOverlap: (a: Array<Record<string, unknown>>, b: Array<Record<string, unknown>>) => {
    overlapFixture = { positionsA: a.length, positionsB: b.length, ...overlapFixture };
    return { ...overlapFixture };
  },
  multiFundOverlap: (input: Array<Record<string, unknown>>) => {
    multiFixture = { funds: input.length, ...multiFixture };
    return { ...multiFixture, pairs: [], combinedHoldings: [] };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/fund-overlap", overlapEngine);
mock.module(require.resolve("@/lib/engine/fund-overlap"), overlapEngine);

const { GET } = await import("../../src/app/api/fund-overlap/route");
afterAll(() => {
  mock.module("@/lib/engine/fund-overlap", () => ({ ...realOverlapEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/fund-overlap"), () => ({ ...realOverlapEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  overlapFixture = { overlapCoefficient: 0.35, verdict: "MODERATE", common: [{ key: "AAA", weightPctA: 5, weightPctB: 6, byTicker: true }], uniqueToA: [], uniqueToB: [], note: "engine note" };
  multiFixture = { aggregateOverlapCoefficient: 0.3, avgPairwiseOverlap: 0.31, aggregateVerdict: "MODERATE", note: "multi note" };
  portfolioRows = [{ id: "p-1", name: "Core" }];
  stockRows.length = 0;
  stockRows.push(
    { archivedAt: null, portfolioId: "p-1", quantity: 10, allocationPct: 60, company: { ticker: "AAA", name: "A Ltd", price: 150 } },
    { archivedAt: null, portfolioId: "p-1", quantity: 5, allocationPct: 40, company: { ticker: "CCC", name: "C Ltd", price: 90 } },
  );
});

describe("GET /api/fund-overlap?mode=pair — the default pair read", () => {
  test("missing either id → 400 demanding both", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?a=fund-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("both ?a= and ?b= fund ids are required");
  });

  test("same fund twice → 400 refusing the self-overlap", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?a=fund-1&b=fund-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("a fund cannot overlap itself");
  });

  test("unknown fund id → honest 404", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?a=fund-1&b=ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toContain("does not resolve to a stored fund");
  });

  test("two stored funds with holdings → names + overlap verdict + note", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?a=fund-1&b=fund-2"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { fundA: string; fundB: string; overlap: Record<string, unknown>; note: string };
    expect(body.fundA).toBe("Scheme One");
    expect(body.fundB).toBe("Scheme Two");
    expect(body.overlap).toMatchObject({ overlapCoefficient: 0.35, verdict: "MODERATE", positionsA: 2, positionsB: 2 });
    expect(body.note).toContain("disclosed portfolios as swept");
  });

  test("one fund without stored holdings → overlap null, unsaid not guessed", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?a=fund-1&b=fund-3"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { fundA: string; fundB: string; overlap: null; note: string };
    expect(body.overlap).toBeNull();
    expect(body.note).toContain("no stored holdings yet");
  });
});

describe("GET /api/fund-overlap?mode=multi", () => {
  test("fewer than 2 funds → 400 with the usage note", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=multi&amfiCodes=111"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("mode=multi needs 2–4 distinct funds");
  });

  test("more than 4 funds → 400 naming the cap", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=multi&amfiCodes=1,2,3,4,5"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("at most 4 funds");
  });

  test("AMFI codes resolve → funds list + aggregate verdict relayed", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=multi&amfiCodes=111,222"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; mode: string; funds: Array<{ id: string; holdingsCount: number }>; aggregate: Record<string, unknown>; pairs: Array<unknown>; combinedTopHoldings: Array<unknown> };
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("multi");
    expect(body.funds as Array<Record<string, unknown>>).toEqual([
      { id: "fund-1", schemeName: "Scheme One", holdingsCount: 2 },
      { id: "fund-2", schemeName: "Scheme Two", holdingsCount: 2 },
    ]);
    expect(body.aggregate).toMatchObject({ overlapCoefficient: 0.3, verdict: "MODERATE", note: "multi note" });
  });

  test("one fund without holdings → every pair cell and the aggregate abstain", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=multi&amfiCodes=111,333"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; pairs: Array<{ coefficient: number | null; note: string | undefined }>; aggregate: { overlapCoefficient: null; note: string }; combinedTopHoldings: null };
    expect(body.pairs).toHaveLength(1);
    expect(body.pairs[0].coefficient).toBeNull();
    expect(body.pairs[0].note).toContain("no stored holdings yet");
    expect(body.aggregate.overlapCoefficient).toBeNull();
    expect(body.combinedTopHoldings).toBeNull();
  });
});

describe("GET /api/fund-overlap?mode=portfolio", () => {
  test("missing amfiCode → 400", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=portfolio"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("mode=portfolio needs ?amfiCode");
  });

  test("fund vs the live book → per-holding contributions and the verdict", async () => {
    const bookDb = {
      mutualFund: fakeTable(funds),
      fundHolding: fakeTable([...holdingsA, ...holdingsB]),
      company: fakeTable([]),
      portfolio: {
        findFirst: async (q: { where?: { OR?: Array<Record<string, unknown>>; id?: string; name?: string } }) => {
          const w = q?.where;
          if (w?.OR) {
            const hit = portfolioRows.find((p) => w.OR!.some((c) => (c.id != null && p.id === c.id) || (c.name != null && p.name === c.name)));
            return hit ? { ...hit } : null;
          }
          return null;
        },
      },
      holding: {
        findMany: async (q?: { where?: { archivedAt?: null; portfolio?: { id?: string; type?: { in?: string[] } } } }) => {
          const w = q?.where;
          if (w?.portfolio?.id != null) {
            return stockRows.filter((h) => h.portfolioId === w!.portfolio!.id);
          }
          return [...stockRows];
        },
      },
    };
    mock.module("@/lib/db", () => ({ db: bookDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: bookDb }));
    const fresh = await import(`../../src/app/api/fund-overlap/route?iso=${("book" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/fund-overlap?mode=portfolio&amfiCode=111&portfolio=p-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; mode: string; fund: { schemeName: string }; portfolio: { scope: string; holdingsCount: number; liveValuedCount: number }; overlap: { overlapCoefficient: number; perHolding: Array<Record<string, unknown>> } | null };
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("portfolio");
    expect(body.portfolio.scope).toBe('portfolio "Core"');
    expect(body.portfolio.holdingsCount).toBe(2);
    expect(body.portfolio.liveValuedCount).toBe(2);
    expect(body.overlap).not.toBeNull();
    expect(body.overlap!.perHolding).toHaveLength(1);
    expect(body.overlap!.perHolding[0]).toMatchObject({ key: "AAA", byTicker: true, fundWeightPct: 5, portfolioWeightPct: 6, contributionPct: 5 });
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("fund with no holdings vs any book → the unsaid overlap", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=portfolio&amfiCode=333"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; overlap: null; note: string };
    expect(body.overlap).toBeNull();
    expect(body.note).toContain("the overlap stays unsaid rather than guessed");
  });
});

describe("GET /api/fund-overlap unknown mode", () => {
  test("unknown mode → 400 listing the legal modes", async () => {
    const res = await GET(req("http://localhost/api/fund-overlap?mode=telepathy"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain('unknown mode "telepathy"');
  });
});

