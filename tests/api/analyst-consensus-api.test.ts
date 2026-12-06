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
    findFirst: async ({ where }: { where: { ticker: string } }) => {
      if (findThrows) throw new Error("db exploded: SELECT * FROM AnalystEstimateSnapshot");
      const rows = aeRows.filter((r) => r.ticker === where.ticker).sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
      return rows[0] ?? null;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/analyst-consensus/route");
const { GET } = (await import(ROUTE_PATH + "?iso=analyst-consensus-api-test")) as {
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
    epsUp30d: 3,
    epsDown30d: 2,
    ...over,
  };
}

beforeEach(() => {
  aeRows = [];
  findThrows = false;
});

describe("GET /api/analyst-consensus — the pure local consensus read", () => {
  test("400 without ?ticker=", async () => {
    const res = await GET(req("http://localhost/api/analyst-consensus"));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("Missing ?ticker=");
  });

  test("no snapshot stored → 404 with the run-the-sweep hint (never a fabricated row)", async () => {
    const res = await GET(req("http://localhost/api/analyst-consensus?ticker=NOSNAP"));
    expect(res.status).toBe(404);
    const body = await json(res);
    expect(body.error).toContain("No analyst-consensus snapshot stored for NOSNAP");
    expect(body.error).toContain("manual analyst sweep");
    expect(body.error).toContain("automatically");
  });

  test("the 4-year payload: Y0/Y1 labelled Yahoo, Y2/Y3 labelled AI when filled, honest nulls when not", async () => {
    aeRows = [snap({ epsYear2: 77.9, epsYear3: 82.1, growthYear2Pct: 9.1 })];
    const res = await GET(req("http://localhost/api/analyst-consensus?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ticker).toBe("RELIANCE");
    expect(body.dateKey).toBe("2026-10-04");
    expect(body.targetMeanPrice).toBe(1676.85);
    expect(body.numAnalysts).toBe(26);
    expect(body.years).toHaveLength(4);
    const [y0, y1, y2, y3] = body.years;
    expect(y0).toMatchObject({ horizon: "Y0 — current FY", eps: 63.97, source: "Yahoo" });
    expect(y1).toMatchObject({ horizon: "Y1 — next FY", eps: 71.39, growthPct: 11.6, source: "Yahoo" });
    expect(y2).toMatchObject({ horizon: "Y2 — FY+2", eps: 77.9, growthPct: 9.1, source: "AI: Trendlyne-style consensus aggregation" });
    expect(y3).toMatchObject({ horizon: "Y3 — FY+3", eps: 82.1, source: "AI: Trendlyne-style consensus aggregation" });
    expect(body.provenance.y0y1).toContain("Yahoo Finance quoteSummary");
    expect(body.provenance.y2y3).toContain("AI-extracted");
    expect(body.provenance.y2y3).toContain("Yahoo fields untouched");
    expect(body.note).toContain("never automatically");
  });

  test("honest missing years: null EPS + null source labels + the stay-null provenance wording", async () => {
    aeRows = [snap()];
    const res = await GET(req("http://localhost/api/analyst-consensus?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const y2 = body.years[2];
    const y3 = body.years[3];
    expect(y2.eps).toBeNull();
    expect(y2.growthPct).toBeNull();
    expect(y2.source).toBeNull();
    expect(y3.eps).toBeNull();
    expect(y3.source).toBeNull();
    expect(body.provenance.y2y3).toContain("stay honestly null");
    expect(body.provenance.y2y3).toContain("Yahoo serves only the current and next FY");
  });

  test("the LATEST snapshot wins (dateKey descending)", async () => {
    aeRows = [
      snap({ dateKey: "2026-10-02", epsCurrentYear: 60.1, epsYear2: 70 }),
      snap({ dateKey: "2026-10-04", epsCurrentYear: 63.97, epsYear2: null }),
    ];
    const res = await GET(req("http://localhost/api/analyst-consensus?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dateKey).toBe("2026-10-04");
    expect(body.years[0].eps).toBe(63.97);
    expect(body.years[2].eps).toBeNull();
  });

  test("a read failure → honest 500 (generic copy, no error leakage)", async () => {
    findThrows = true;
    const res = await GET(req("http://localhost/api/analyst-consensus?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    const body = await json(res);
    expect(body.error).toContain("Could not read the stored consensus");
    expect(JSON.stringify(body)).not.toContain("db exploded");
  });
});
