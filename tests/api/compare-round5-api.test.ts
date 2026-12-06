import { beforeEach, describe, expect, mock, test } from "bun:test";

interface PriceRow {
  ticker: string;
  dateKey: string;
  close: number;
}

let priceRows: PriceRow[] = [];
let priceFindManyThrows = false;

const db = {
  stockPricePoint: {
    findMany: async ({
      where,
      orderBy,
      take,
    }: {
      where?: { ticker?: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
    }) => {
      if (priceFindManyThrows) throw new Error("price table unreadable (test)");
      let rows = priceRows.filter((p) => (where?.ticker ? p.ticker === where.ticker : true));
      rows = [...rows].sort((a, b) =>
        orderBy?.dateKey === "asc" ? a.dateKey.localeCompare(b.dateKey) : b.dateKey.localeCompare(a.dateKey)
      );
      if (take != null) rows = rows.slice(0, take);
      return rows.map((r) => ({ ...r }));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const makeDetail = (ticker: string, marketCapCr: number | null): unknown => ({
  profile: {
    id: `c-${ticker}`,
    ticker,
    name: `${ticker} Ltd`,
    sector: "Information Technology",
    companyType: "industrial",
    marketCapCr,
  },
  growth: { revenueCagr10y: 12, epsCagr10y: 11, latestFcf: 40 },
  computed: [{ rocePct: 20, debtToEquity: 0.2, cfoToPat: 0.9 }],
  management: { promoterHoldingLatest: 50, pledgeLatest: 0 },
  coffeeCan: { yearsPassed: 8, yearsTested: 10, status: "SAURABH MUKHERJEA PASS" },
  intelligentInvestor: { total: 70 },
  redFlags: { highCount: 0 },
});

let detailById: Record<string, unknown> = {};

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=compare-round5-api-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async (idOrTicker: string) => detailById[idOrTicker] ?? null,
}));

const ROUTE_PATH = require.resolve("../../src/app/api/compare/route");
const { POST } = (await import(ROUTE_PATH + "?iso=compare-round5-api-test")) as {
  POST: (request: Request) => Promise<Response>;
};

const DAY = 86_400_000;

const FIRST_MONDAY = Date.UTC(2025, 0, 6);

const seedWeeks = (ticker: string, levels: number[]) => {
  levels.forEach((level, k) => {
    for (let d = 0; d < 5; d++) {
      priceRows.push({
        ticker,
        dateKey: new Date(FIRST_MONDAY + (k * 7 + d) * DAY).toISOString().slice(0, 10),
        close: level,
      });
    }
  });
};

const levelsAAA = (weeks: number): number[] => {
  const out = [100];
  for (let k = 1; k < weeks; k++) out.push(out[k - 1] * (k % 2 === 1 ? 1.1 : 0.9));
  return out;
};

const levelsBBB = (weeks: number): number[] => {
  const out = [100];
  for (let k = 1; k < weeks; k++) out.push(out[k - 1] * (k % 4 === 1 || k % 4 === 2 ? 0.9 : 1.1));
  return out;
};

const post = (ids: unknown) =>
  POST(new Request("http://t/api/compare", { method: "POST", body: JSON.stringify({ ids }) }));
const json = async (r: Response) => r.json();

const SIGMA_SQ = 0.4977452473272322;
const VOL_PCT = 70.55106287840263;

beforeEach(() => {
  priceRows = [];
  priceFindManyThrows = false;
  detailById = {};
});

describe("POST /api/compare — the Round-5 rebalancing-bonus block (v1.9.5 R5-2c)", () => {
  test("2 tickers with stored price history → the rebalancingBonus block, hand-derived", async () => {
    const WEEKS = 29;
    detailById = { AAA: makeDetail("AAA", 3000), BBB: makeDetail("BBB", 1000) };
    seedWeeks("AAA", levelsAAA(WEEKS));
    seedWeeks("BBB", levelsBBB(WEEKS));

    const r = await post(["AAA", "BBB"]);
    expect(r.status).toBe(200);
    const d = await json(r);

    expect(d.companies.map((c: { ticker: string }) => c.ticker)).toEqual(["AAA", "BBB"]);
    expect(Array.isArray(d.rows)).toBe(true);
    expect(typeof d.headline).toBe("string");

    const rb = d.rebalancingBonus;
    expect(rb).not.toBeNull();
    expect(rb.assets).toEqual([
      { name: "AAA", weightPct: 75, annualVolPct: rb.assets[0].annualVolPct },
      { name: "BBB", weightPct: 25, annualVolPct: rb.assets[1].annualVolPct },
    ]);
    expect(rb.assets[0].weightPct).toBe(75);
    expect(rb.assets[0].annualVolPct).toBeCloseTo(VOL_PCT, 8);
    expect(rb.assets[1].annualVolPct).toBeCloseTo(VOL_PCT, 8);
    expect(rb.nWeeksAligned).toBe(28);

    expect(rb.result.expectedAnnualBonusPct).toBeCloseTo(18.75 * SIGMA_SQ, 8);
    expect(rb.result.bonusBps).toBeCloseTo(1875 * SIGMA_SQ, 6);

    expect(rb.result.herfindahlEffectiveN).toBeCloseTo(1.6, 12);

    expect(rb.result.perAssetContribution).toHaveLength(2);
    expect(rb.result.perAssetContribution[0].name).toBe("AAA");
    expect(rb.result.perAssetContribution[1].name).toBe("BBB");
    expect(rb.result.perAssetContribution[0].bonusPct).toBeCloseTo(9.375 * SIGMA_SQ, 8);
    expect(rb.result.perAssetContribution[1].bonusPct).toBeCloseTo(9.375 * SIGMA_SQ, 8);
    expect(
      rb.result.perAssetContribution.reduce((s: number, a: { bonusPct: number }) => s + a.bonusPct, 0)
    ).toBeCloseTo(rb.result.expectedAnnualBonusPct, 10);
    expect(rb.result.note).toContain("the diversification return");
  });

  test("short history → the block is null below the 26-aligned-week floor (never a degenerate matrix)", async () => {
    const WEEKS = 20;
    detailById = { AAA: makeDetail("AAA", 3000), BBB: makeDetail("BBB", 1000) };
    seedWeeks("AAA", levelsAAA(WEEKS));
    seedWeeks("BBB", levelsBBB(WEEKS));

    const r = await post(["AAA", "BBB"]);
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.rebalancingBonus).toBeNull();

    expect(d.companies).toHaveLength(2);

    priceRows = [];
    const r2 = await post(["AAA", "BBB"]);
    expect(r2.status).toBe(200);
    const d2 = await json(r2);
    expect(d2.rebalancingBonus).toBeNull();
  });

  test("fewer than 2 assets with a positive market cap → the block is null (the 400/404 paths pin the rest)", async () => {

    detailById = { AAA: makeDetail("AAA", 3000), BBB: makeDetail("BBB", null) };
    seedWeeks("AAA", levelsAAA(29));
    seedWeeks("BBB", levelsBBB(29));

    const r = await post(["AAA", "BBB"]);
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.rebalancingBonus).toBeNull();

    const single = await post(["AAA"]);
    expect(single.status).toBe(400);
    expect((await json(single)).error).toContain("at least 2 companies");

    const junk = await POST(
      new Request("http://t/api/compare", { method: "POST", body: JSON.stringify({ ids: "AAA" }) })
    );
    expect(junk.status).toBe(400);
    expect((await json(junk)).error).toBe("ids: string[] required");

    detailById = { AAA: makeDetail("AAA", 3000) };
    seedWeeks("AAA", levelsAAA(29));
    const unknown = await post(["AAA", "NOPE"]);
    expect(unknown.status).toBe(404);
    expect((await json(unknown)).error).toBe("Not enough valid companies found");
  });

  test("a read failure in the portfolio math NEVER 500s the route (the block is null, base ships)", async () => {
    detailById = { AAA: makeDetail("AAA", 3000), BBB: makeDetail("BBB", 1000) };
    seedWeeks("AAA", levelsAAA(29));
    seedWeeks("BBB", levelsBBB(29));
    priceFindManyThrows = true;

    const r = await post(["AAA", "BBB"]);
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.rebalancingBonus).toBeNull();
    expect(d.companies).toHaveLength(2);
  });
});
