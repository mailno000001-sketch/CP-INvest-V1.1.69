import { beforeEach, describe, expect, mock, test } from "bun:test";

interface AeRow {
  id: string;
  ticker: string;
  dateKey: string;
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
  numAnalysts: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;
  revenueCurrentYearCr: number | null;
  revenueNextYearCr: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
  epsUp7d: number | null;
  epsDown7d: number | null;
  epsUp30d: number | null;
  epsDown30d: number | null;
}

let aeRows: AeRow[] = [];
let findThrows = false;

const db = {
  analystEstimateSnapshot: {

    findMany: async ({ where }: { where: { ticker: string } }) => {
      if (findThrows) throw new Error("db exploded: SELECT * FROM AnalystEstimateSnapshot");
      return aeRows
        .filter((r) => r.ticker === where.ticker)
        .slice()
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/estimates/route");
const { GET } = (await import(ROUTE_PATH + "?iso=estimates-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

function snap(over: Partial<AeRow> = {}): AeRow {
  return {
    id: `ae-${Math.random().toString(36).slice(2, 8)}`,
    ticker: "RELIANCE",
    dateKey: "2026-10-04",
    targetMeanPrice: 1676.85,
    targetHighPrice: 1890,
    targetLowPrice: 1350,
    numAnalysts: 26,
    recommendationKey: "strong_buy",
    recommendationMean: 1.31,
    epsCurrentYear: 63.97,
    epsNextYear: 71.39,
    growthNextYearPct: 11.6,
    revenueCurrentYearCr: 1183589.9,
    revenueNextYearCr: 1239949.0,
    epsYear2: null,
    epsYear3: null,
    growthYear2Pct: null,
    epsUp7d: 2,
    epsDown7d: 1,
    epsUp30d: 12,
    epsDown30d: 4,
    ...over,
  };
}

beforeEach(() => {
  aeRows = [];
  findThrows = false;
});

describe("GET /api/estimates — the estimate-history read", () => {
  test("400 without ?ticker=", async () => {
    const res = await GET(req("http://localhost/api/estimates"));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("Missing ?ticker=");
  });

  test("3 snapshots stored out of order → history asc by capture date, latest = newest, UP trend math", async () => {

    aeRows = [
      snap({ dateKey: "2026-10-04", epsNextYear: 71.39 }),
      snap({ dateKey: "2026-10-02", epsNextYear: 70.1 }),
      snap({ dateKey: "2026-10-03", epsNextYear: 70.9 }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ticker).toBe("RELIANCE");

    expect(body.history.map((h: { dateKey: string }) => h.dateKey)).toEqual([
      "2026-10-02",
      "2026-10-03",
      "2026-10-04",
    ]);

    expect(body.latest.dateKey).toBe("2026-10-04");
    expect(body.latest.epsCurrentYear).toBe(63.97);
    expect(body.latest.targetMeanPrice).toBe(1676.85);
    expect(body.latest.recommendationKey).toBe("strong_buy");
    expect(body.latest.epsUp30d).toBe(12);
    expect(body.latest.epsDown30d).toBe(4);

    expect(body.revisionTrend).toBe("UP");
    expect(body.revisionTrendWhy).toContain("71.39");
    expect(body.revisionTrendWhy).toContain("70.90");
    expect(body.revisionTrendWhy).toContain("revised up");

    expect(body.nextEps.points).toBe(3);
    expect(body.nextEps.first).toEqual({ dateKey: "2026-10-02", value: 70.1 });
    expect(body.nextEps.last).toEqual({ dateKey: "2026-10-04", value: 71.39 });
    expect(body.nextEps.driftPct).toBe(1.84);

    expect(body.sparkline).toEqual([
      { dateKey: "2026-10-02", value: 70.1 },
      { dateKey: "2026-10-03", value: 70.9 },
      { dateKey: "2026-10-04", value: 71.39 },
    ]);
    expect(body.note).toContain("One snapshot per IST day");
  });

  test("revised-down pair → \"DOWN\"; the why names both observations", async () => {
    aeRows = [
      snap({ dateKey: "2026-10-02", epsNextYear: 70.1 }),
      snap({ dateKey: "2026-10-03", epsNextYear: 70.9 }),
      snap({ dateKey: "2026-10-04", epsNextYear: 70.2 }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.revisionTrend).toBe("DOWN");
    expect(body.revisionTrendWhy).toContain("revised down");
    expect(body.nextEps.driftPct).toBe(0.14);
  });

  test("unchanged consensus on the last two snapshots → \"FLAT\"", async () => {
    aeRows = [
      snap({ dateKey: "2026-10-03", epsNextYear: 70.9 }),
      snap({ dateKey: "2026-10-04", epsNextYear: 70.9 }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.revisionTrend).toBe("FLAT");
    expect(body.revisionTrendWhy).toContain("unchanged");
    expect(body.nextEps.driftPct).toBe(0);
  });

  test("0 snapshots (unknown ticker) → 200 honest empty: [], null latest, null trend, builds note", async () => {
    const res = await GET(req("http://localhost/api/estimates?ticker=NOSNAP"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.history).toEqual([]);
    expect(body.latest).toBeNull();
    expect(body.revisionTrend).toBeNull();
    expect(body.nextEps.first).toBeNull();
    expect(body.nextEps.last).toBeNull();
    expect(body.nextEps.driftPct).toBeNull();
    expect(body.nextEps.points).toBe(0);
    expect(body.sparkline).toEqual([]);
    expect(body.note).toContain("history builds as daily sweeps run");
  });

  test("1 snapshot → latest served, but trend/drift honestly null (needs ≥ 2)", async () => {
    aeRows = [snap({ dateKey: "2026-10-04" })];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.history).toHaveLength(1);
    expect(body.latest.dateKey).toBe("2026-10-04");
    expect(body.latest.epsNextYear).toBe(71.39);
    expect(body.revisionTrend).toBeNull();
    expect(body.revisionTrendWhy).toContain("needs at least two snapshots");
    expect(body.nextEps.points).toBe(1);
    expect(body.nextEps.driftPct).toBeNull();
  });

  test("a snapshot missing the next-FY consensus is skipped honestly — trend uses the two most recent observations that carry it", async () => {

    aeRows = [
      snap({ dateKey: "2026-10-02", epsNextYear: 70.0 }),
      snap({ dateKey: "2026-10-03", epsNextYear: null }),
      snap({ dateKey: "2026-10-04", epsNextYear: 71.0 }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.history).toHaveLength(3);
    expect(body.revisionTrend).toBe("UP");
    expect(body.nextEps.points).toBe(2);
    expect(body.sparkline).toEqual([
      { dateKey: "2026-10-02", value: 70.0 },
      { dateKey: "2026-10-04", value: 71.0 },
    ]);
  });

  test("a SINGLE next-FY observation (across any number of rows) → trend null, never a fabricated comparison", async () => {
    aeRows = [
      snap({ dateKey: "2026-10-02", epsNextYear: null }),
      snap({ dateKey: "2026-10-03", epsNextYear: null }),
      snap({ dateKey: "2026-10-04", epsNextYear: 71.39 }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.history).toHaveLength(3);
    expect(body.revisionTrend).toBeNull();
    expect(body.nextEps.points).toBe(1);
  });

  test("NaN/±Infinity stored in a column → null in the payload (never propagated)", async () => {
    aeRows = [
      snap({ dateKey: "2026-10-03", epsNextYear: 70.9, targetMeanPrice: Number.NaN }),
      snap({ dateKey: "2026-10-04", epsNextYear: Number.POSITIVE_INFINITY, recommendationMean: Number.NaN }),
    ];
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.history[0].targetMeanPrice).toBeNull();
    expect(body.history[1].epsNextYear).toBeNull();
    expect(body.history[1].recommendationMean).toBeNull();

    expect(body.revisionTrend).toBeNull();
    expect(body.nextEps.points).toBe(1);
  });

  test("a read failure → honest 500 (generic copy, no error leakage)", async () => {
    findThrows = true;
    const res = await GET(req("http://localhost/api/estimates?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    const body = await json(res);
    expect(body.error).toContain("Could not read the estimate history");
    expect(JSON.stringify(body)).not.toContain("db exploded");
  });
});
