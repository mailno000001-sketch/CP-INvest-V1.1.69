import { beforeEach, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";

interface Row {
  ticker: string;
  createdAt: Date;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}
interface Close {
  ticker: string;
  dateKey: string;
  close: number;
}

const DAY = 86_400_000;
const NOW = Date.now();

let snapshots: Row[] = [];
let closes: Close[] = [];
let settings: Array<{ key: string; value: string }> = [];

const db = {
  predictionSnapshot: {

    findMany: async ({
      where,
      orderBy,
      take,
    }: {
      where?: { createdAt?: { lte: Date } };
      orderBy?: { createdAt: "asc" | "desc" };
      take: number;
    }) => {
      let rows = snapshots.slice();
      if (where?.createdAt?.lte instanceof Date) {
        rows = rows.filter((r) => r.createdAt.getTime() <= where.createdAt!.lte.getTime());
      }
      rows.sort((a, b) => (orderBy?.createdAt === "asc" ? 1 : -1) * (a.createdAt.getTime() - b.createdAt.getTime()));
      return rows.slice(0, take ?? rows.length);
    },
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker: string; dateKey?: { gte: string } } }) =>
      closes
        .filter((p) => p.ticker === where.ticker && (where.dateKey == null || p.dateKey >= where.dateKey.gte))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
  },
  dividendEvent: {
    findMany: async () => [],
  },
  company: {
    findMany: async () => [],
  },
  marketFlowDay: {
    findMany: async () => [],
  },
  marketIndicatorPoint: {
    findMany: async () => [],
  },
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => settings.find((r) => r.key === where.key) ?? null,
  },
  weightLearnLog: {
    findFirst: async () => null,
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/prediction-accuracy/route");
const { GET } = (await import(ROUTE_PATH + "?iso=prediction-accuracy-round5-api-test")) as {
  GET: () => Promise<Response>;
};

const json = async (r: Response) => r.json();

function call(overrides: Partial<Row> & { daysAgo?: number }): Row {
  const { daysAgo = 400, ...rest } = overrides;
  const createdAt = new Date(NOW - daysAgo * DAY);
  return {
    ticker: "R5CO",
    createdAt,
    dateKey: istDateKey(createdAt.getTime()),
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: 10,
    bearPct: 2,
    bullPct: 18,
    confidence: "MEDIUM",
    method: "forward-prediction",
    driversJson: "{}",
    ...rest,
  };
}

function verdictClose(row: Row, close: number): Close {
  return { ticker: row.ticker, dateKey: istDateKey(row.createdAt.getTime() + 360 * DAY), close };
}

beforeEach(() => {
  snapshots = [];
  closes = [];
  settings = [];
});

describe("GET /api/prediction-accuracy — v1.9.5 (R5-2d) PIT + log score + horizon-split calibration", () => {
  test("50 matured banded rows, all realized = base (z = 0, u = 0.5) → HUMPED_UNDERCONFIDENT with max dev +900%, log score −ln(0.9) = 0.1053605157, the 1Y horizon bucket", async () => {

    snapshots = Array.from({ length: 50 }, (_, i) => call({ ticker: `P5${String(i).padStart(2, "0")}`, daysAgo: 400 + i }));
    closes = snapshots.map((s) => verdictClose(s, 110));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.ledger.pit).not.toBeNull();
    expect(body.ledger.pit.shape).toBe("HUMPED_UNDERCONFIDENT");
    expect(body.ledger.pit.n).toBe(50);

    expect(body.ledger.pit.meanU).toBeCloseTo(0.5, 8);
    expect(body.ledger.pit.maxDeviationPct).toBeCloseTo(900, 9);
    expect(body.ledger.pit.deciles).toHaveLength(10);
    expect(body.ledger.pit.deciles[5].count).toBe(50);
    expect(body.ledger.pit.deciles[5].expected).toBeCloseTo(5, 12);
    expect(body.ledger.pit.note).toContain("TOO WIDE");

    expect(body.ledger.logScore).not.toBeNull();
    expect(body.ledger.logScore.n).toBe(50);
    expect(body.ledger.logScore.meanLogScore).toBeCloseTo(0.10536051565785053, 10);
    expect(body.ledger.logScore.note).toContain("band-implied");

    const engineRow = (body.ledger.league as Array<Record<string, unknown>>).find((m) => m.method === "forward-prediction");
    expect(engineRow).toBeDefined();
    const leaguePit = engineRow!.pit as { shape: string; n: number; maxDeviationPct: number } | null;
    const leagueLogScore = engineRow!.logScore as { n: number; meanLogScore: number } | null;
    expect(leaguePit).not.toBeNull();
    expect(leaguePit!.shape).toBe("HUMPED_UNDERCONFIDENT");
    expect(leaguePit!.n).toBe(50);
    expect(leaguePit!.maxDeviationPct).toBeCloseTo(900, 9);
    expect(leagueLogScore).not.toBeNull();
    expect(leagueLogScore!.n).toBe(50);
    expect(leagueLogScore!.meanLogScore).toBeCloseTo(0.10536051565785053, 10);

    expect(Array.isArray(body.ledger.calibrationByHorizon)).toBe(true);
    expect(body.ledger.calibrationByHorizon).toHaveLength(1);
    const bucket1y = body.ledger.calibrationByHorizon[0];
    expect(bucket1y.horizonBucket).toBe("1Y");
    expect(bucket1y.rows).toBe(50);
    expect(bucket1y.curve).not.toBeNull();
    expect(bucket1y.curve.deciles).toHaveLength(10);
    const pairs = bucket1y.curve.deciles.reduce((s: number, d: { n: number }) => s + d.n, 0);
    expect(pairs).toBe(50);
    expect(bucket1y.note).toContain("1Y bucket");
  });

  test("the horizon buckets split by STORED horizon: 1Y and MIXED side by side in the fixed order", async () => {
    snapshots = [
      ...Array.from({ length: 6 }, (_, i) => call({ ticker: `H1Y${i}`, daysAgo: 400 + i, horizonMonths: 12 })),
      ...Array.from({ length: 6 }, (_, i) => call({ ticker: `HMX${i}`, daysAgo: 430 + i, horizonMonths: 30 })),
    ];
    closes = snapshots.map((s) => verdictClose(s, 110));
    const res = await GET();
    const body = await json(res);
    expect(body.ledger.calibrationByHorizon).toHaveLength(2);
    expect(body.ledger.calibrationByHorizon[0].horizonBucket).toBe("1Y");
    expect(body.ledger.calibrationByHorizon[0].rows).toBe(6);
    expect(body.ledger.calibrationByHorizon[1].horizonBucket).toBe("MIXED");
    expect(body.ledger.calibrationByHorizon[1].rows).toBe(6);
  });

  test("below the floors: 9 banded pairs → ledger.pit null AND every league-row pit null (never a histogram from noise); 9 outcomes → logScore null", async () => {
    snapshots = Array.from({ length: 9 }, (_, i) => call({ ticker: `P9${i}`, daysAgo: 400 + i }));
    closes = snapshots.map((s) => verdictClose(s, 110));
    const res = await GET();
    const body = await json(res);
    expect(body.ledger.pit).toBeNull();
    expect(body.ledger.logScore).toBeNull();
    for (const m of body.ledger.league as Array<Record<string, unknown>>) {
      expect(m.pit).toBeNull();
      expect(m.logScore).toBeNull();
    }
  });
});

describe("GET /api/prediction-accuracy — v1.9.5 (R5-2d) the SPRT health monitor", () => {
  test("11 straight misses (base +10, realized −10) → LLR = 11·ln(4/3) = 3.1645027970 ≥ ln 18 → REJECT_H0 (league degraded — recalibrate)", async () => {
    snapshots = Array.from({ length: 11 }, (_, i) => call({ ticker: `SM${String(i).padStart(2, "0")}`, daysAgo: 400 + i }));
    closes = snapshots.map((s) => verdictClose(s, 90));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.sprt).not.toBeNull();
    expect(body.sprt.state).toBe("REJECT_H0");
    expect(body.sprt.n).toBe(11);
    expect(body.sprt.hits).toBe(0);

    expect(body.sprt.logLikelihoodRatio).toBeCloseTo(3.1645027970, 9);

    expect(body.sprt.upperBoundary).toBeCloseTo(Math.log(18), 12);
    expect(body.sprt.upperBoundary).toBeCloseTo(2.8903717578961645, 12);
    expect(body.sprt.lowerBoundary).toBeCloseTo(Math.log(2 / 19), 12);
    expect(body.sprt.lowerBoundary).toBeCloseTo(-2.2512917986064953, 12);

    expect(body.sprt.note).toContain("p0=0.55");
    expect(body.sprt.note).toContain("p1=0.4");
    expect(body.sprt.note).toContain("REJECT_H0");
  });

  test("8 straight hits → LLR = 8·ln(8/11) = −2.5476298488 ≤ ln(2/19) → ACCEPT_H0 (healthy)", async () => {
    snapshots = Array.from({ length: 8 }, (_, i) => call({ ticker: `SH${i}`, daysAgo: 400 + i }));
    closes = snapshots.map((s) => verdictClose(s, 110));
    const res = await GET();
    const body = await json(res);
    expect(body.sprt).not.toBeNull();
    expect(body.sprt.state).toBe("ACCEPT_H0");
    expect(body.sprt.n).toBe(8);
    expect(body.sprt.hits).toBe(8);
    expect(body.sprt.logLikelihoodRatio).toBeCloseTo(-2.5476298488, 9);
  });

  test("7 hits + 3 misses → LLR = 7·ln(8/11) + 3·ln(4/3) = −1.3661299002 → CONTINUE (monitoring continues)", async () => {
    snapshots = Array.from({ length: 10 }, (_, i) => call({ ticker: `SX${String(i).padStart(2, "0")}`, daysAgo: 400 + i }));
    closes = snapshots.map((s, i) => verdictClose(s, i < 7 ? 110 : 90));
    const res = await GET();
    const body = await json(res);
    expect(body.sprt).not.toBeNull();
    expect(body.sprt.state).toBe("CONTINUE");
    expect(body.sprt.n).toBe(10);
    expect(body.sprt.hits).toBe(7);
    expect(body.sprt.logLikelihoodRatio).toBeCloseTo(-1.3661299002, 9);
  });

  test("4 scored pairs → below SPRT_MIN_N = 5 → sprt null (never a verdict from a handful); an empty ledger → null too", async () => {
    snapshots = Array.from({ length: 4 }, (_, i) => call({ ticker: `S4${i}`, daysAgo: 400 + i }));
    closes = snapshots.map((s) => verdictClose(s, 90));
    let body = await json(await GET());
    expect(body.sprt).toBeNull();

    snapshots = [];
    closes = [];
    body = await json(await GET());
    expect(body.sprt).toBeNull();

    expect(body.ledger.empty).toBe(true);
  });
});
