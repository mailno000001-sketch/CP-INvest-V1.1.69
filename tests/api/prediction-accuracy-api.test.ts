import { beforeEach, describe, expect, mock, test } from "bun:test";

interface SnapRow {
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
interface PointRow {
  ticker: string;
  dateKey: string;
  close: number;
}

const DAY = 86_400_000;
const NOW = Date.now();
const istKey = (ms: number): string => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);

let snapRows: SnapRow[] = [];
let pointRows: PointRow[] = [];

let appSettingRows: Array<{ key: string; value: string }> = [];

let dividendRows: Array<{ ticker: string; exDateKey: string; amount: number }> = [];
let companyRows: Array<{ ticker: string; sector: string | null; marketCapCr: number | null }> = [];

let flowDayRows: Array<{ dateKey: string; fiiNetCr: number | null; diiNetCr: number | null; niftyClose: number | null }> = [];
let indicatorPointRows: Array<{ name: string; dateKey: string; value: number }> = [];

interface WeightLearnLogRow {
  id: string;
  fromVersion: number;
  toVersion: number;
  changesJson: string;
  summary: string;
  trigger: string;
  createdAt: Date;
}
let weightLearnLogRows: WeightLearnLogRow[] = [];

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
      let rows = snapRows.slice();
      if (where?.createdAt?.lte instanceof Date) {
        rows = rows.filter((r) => r.createdAt.getTime() <= where.createdAt!.lte.getTime());
      }
      const dir = orderBy?.createdAt === "asc" ? 1 : -1;
      rows.sort((a, b) => dir * (a.createdAt.getTime() - b.createdAt.getTime()));
      return rows.slice(0, take ?? rows.length);
    },
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker: string; dateKey?: { gte: string } } }) =>
      pointRows
        .filter((p) => p.ticker === where.ticker && (where.dateKey == null || p.dateKey >= where.dateKey.gte))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
  },
  dividendEvent: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) =>
      dividendRows.filter((d) => where.ticker.in.includes(d.ticker)),
  },
  company: {
    findMany: async () => companyRows.map((c) => ({ ...c })),
  },

  marketFlowDay: {
    findMany: async () => flowDayRows.slice(),
  },
  marketIndicatorPoint: {
    findMany: async () => indicatorPointRows.slice(),
  },

  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === where.key) ?? null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      const existing = appSettingRows.find((r) => r.key === where.key);
      if (existing) existing.value = create.value;
      else appSettingRows.push({ key: create.key, value: create.value });
      return create;
    },
  },
  weightLearnLog: {
    findFirst: async () =>
      [...weightLearnLogRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { ...data, id: `wll-${weightLearnLogRows.length + 1}`, createdAt: new Date() } as WeightLearnLogRow;
      weightLearnLogRows.push(row);
      return row;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/prediction-accuracy/route");
const { GET, POST } = (await import(ROUTE_PATH + "?iso=prediction-accuracy-api-test")) as {
  GET: () => Promise<Response>;
  POST: (request: Request) => Promise<Response>;
};

const json = async (r: Response) => r.json();

function snap(overrides: Partial<SnapRow> & { createdDaysAgo?: number }): SnapRow {
  const { createdDaysAgo = 400, ...rest } = overrides;
  const created = new Date(NOW - createdDaysAgo * DAY);
  return {
    ticker: "TESTCO",
    createdAt: created,
    dateKey: istKey(created.getTime()),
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

function closes(ticker: string, start: number, end: number): PointRow[] {
  const out: PointRow[] = [];
  const from = NOW - 16 * 30.44 * DAY;
  const days = Math.round((NOW - from) / DAY);
  for (let i = 0; i <= days; i++) {
    const close = start + ((end - start) * i) / days;
    out.push({ ticker, dateKey: istKey(from + i * DAY), close: Number(close.toFixed(4)) });
  }
  return out;
}

beforeEach(() => {
  snapRows = [];
  pointRows = [];
  appSettingRows = [];
  weightLearnLogRows = [];
  dividendRows = [];
  companyRows = [];
  flowDayRows = [];
  indicatorPointRows = [];
});

describe("GET /api/prediction-accuracy — honest empty state", () => {
  test("no snapshots → empty ledger with the starts-filling verdict", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ledger.empty).toBe(true);
    expect(body.ledger.totalSnapshots).toBe(0);
    expect(body.ledger.overallVerdict).toContain("ledger starts filling as predictions mature");
    expect(body.ledger.checkpoints).toHaveLength(4);
    expect(body.recentSnapshots).toEqual([]);
    expect(body.read.rowsRead).toBe(0);
    expect(body.read.note).toContain("pure local data");

    expect(body.taxonomyCounts).toEqual({});
    expect(body.crossSection).toBeNull();
    expect(body.vsMarket.note).toContain("NIFTYBEES");

    expect(body.reliability).toBeNull();
    expect(body.termStructure).toBeNull();
    expect(body.regimeSkill).toBeNull();
  });
});

describe("GET /api/prediction-accuracy — v1.0.2 Phase C8/C9/C10 prediction-honesty blocks", () => {
  test("reliability + term-structure + regime attribution ride the response (flows classify the month)", async () => {
    const predMs = NOW - 400 * DAY;

    snapRows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) =>
      snap({ createdDaysAgo: 400, ticker: `R${i}`, basePct: 5, bearPct: -5, bullPct: 15 }),
    );

    pointRows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((i) => closes(`R${i}`, 100, 150));

    flowDayRows = Array.from({ length: 30 }, (_, i) => ({
      dateKey: istKey(predMs - i * DAY),
      fiiNetCr: 1500,
      diiNetCr: 0,
      niftyClose: null,
    }));

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await json(res);

    const rel = body.reliability;
    expect(rel).not.toBeNull();
    expect(rel.n).toBe(30);
    const b = rel.buckets.find((x: { band: string }) => x.band === "60–80%");
    expect(b.n).toBe(30);
    expect(b.meanPredictedPUp).toBeCloseTo(0.691463, 5);
    expect(b.observedUpRate).toBe(1);
    expect(rel.ece).toBeCloseTo(0.308537, 4);
    expect(rel.verdict).toContain("miscalibrated");
    expect(rel.recalibrationNote).toContain("60–80%");

    const ts = body.termStructure;
    expect(ts).not.toBeNull();
    expect(ts.horizons).toHaveLength(4);
    for (const h of ts.horizons) {
      if (h.checkpointMonths === 24) {

        expect(h.n).toBe(0);
        continue;
      }
      expect(h.n).toBe(10);
      expect(h.directionHitRatePct).toBe(100);
      expect(h.bandCoveragePct).toBe(0);
      expect(h.dispersionRatio).toBeCloseTo(0, 6);
    }
    expect(ts.scalingDeparture).toBe(false);
    expect(ts.verdict).toContain("√time consistent");

    const rs = body.regimeSkill;
    expect(rs).not.toBeNull();
    expect(rs.rows).toHaveLength(1);
    expect(rs.rows[0].regime).toBe("BULLISH");
    expect(rs.rows[0].n).toBe(30);
    expect(rs.rows[0].directionHitRatePct).toBe(100);
    expect(rs.regimeDependent).toBe(false);
    expect(rs.verdict).toContain("honest pending");

    const rc = body.regimeCalibration;
    expect(rc).not.toBeNull();
    expect(rc.rows).toHaveLength(1);
    expect(rc.rows[0].regime).toBe("BULLISH");
    expect(rc.rows[0].n).toBe(30);
    expect(rc.rows[0].meanImpliedPUp).toBeCloseTo(0.691463, 5);
    expect(rc.rows[0].observedUpRate).toBe(1);
    expect(rc.rows[0].gapPp).toBeCloseTo(-30.853754, 4);
    expect(rc.rows[0].brierScore).toBeCloseTo(0.095196, 5);
    expect(rc.rows[0].verdict).toBe("PESSIMISTIC");
    expect(rc.verdict).toContain("PESSIMISTIC");
  });

  test("no stored flows → every month unclassified (regimeSkill honestly pending, never guessed NEUTRAL)", async () => {
    snapRows = [snap({ createdDaysAgo: 400, ticker: "R1", basePct: 5, bearPct: -5, bullPct: 15 })];
    pointRows = closes("R1", 100, 150);
    const res = await GET();
    const body = await json(res);

    expect(body.regimeSkill).toBeNull();

    expect(body.regimeCalibration).toBeNull();
  });
});

describe("GET /api/prediction-accuracy — realized-move resolution from stored closes", () => {
  test("the close NEAREST the checkpoint (≤ checkpoint, ≥ prediction + 10d) is used per checkpoint", async () => {
    const predMs = NOW - 400 * DAY;
    snapRows = [snap({ createdDaysAgo: 400, ticker: "TESTCO", priceAtPrediction: 100 })];
    pointRows = [
      { ticker: "TESTCO", dateKey: istKey(predMs + 3 * DAY), close: 101 },
      { ticker: "TESTCO", dateKey: istKey(predMs + 85 * DAY), close: 104 },
      { ticker: "TESTCO", dateKey: istKey(predMs + 180 * DAY), close: 106 },
      { ticker: "TESTCO", dateKey: istKey(predMs + 360 * DAY), close: 112 },
      { ticker: "TESTCO", dateKey: istKey(predMs + 380 * DAY), close: 130 },
    ];
    const res = await GET();
    const body = await json(res);
    const c3 = body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 3);
    const c6 = body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 6);
    const c12 = body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 12);
    expect(c3.evaluated).toBe(1);
    expect(c3.hitCount).toBe(1);
    expect(c3.meanAbsErrorPct).toBeCloseTo(6, 5);
    expect(c6.evaluated).toBe(1);
    expect(c6.meanAbsErrorPct).toBeCloseTo(4, 5);
    expect(c12.evaluated).toBe(1);
    expect(c12.meanAbsErrorPct).toBeCloseTo(2, 5);

    const recent = body.recentSnapshots[0];
    expect(recent.realizedPct3m).toBeCloseTo(4, 5);
    expect(recent.realizedPct6m).toBeCloseTo(6, 5);
    expect(recent.realizedPct12m).toBeCloseTo(12, 5);
  });

  test("matured with NO stored closes → unresolvable (counted, never guessed); pending stays pending", async () => {
    snapRows = [
      snap({ createdDaysAgo: 800, ticker: "NODATA" }),
      snap({ createdDaysAgo: 30, ticker: "TESTCO" }),
    ];
    const res = await GET();
    const body = await json(res);
    for (const c of body.ledger.checkpoints) {
      expect(c.unresolvable).toBe(1);
      expect(c.pending).toBe(1);
      expect(c.evaluated).toBe(0);
    }
    expect(body.ledger.overallVerdict).toContain("still maturing");
    expect(body.ledger.overallVerdict).toContain("no number is invented");

    snapRows = [snapRows[0]];
    const res2 = await GET();
    const body2 = await json(res2);
    expect(body2.ledger.overallVerdict).toContain("too thin to resolve");
  });

  test("no priceAtPrediction → realized null even when closes exist (a move needs a base)", async () => {
    snapRows = [snap({ createdDaysAgo: 800, priceAtPrediction: null })];
    pointRows = [{ ticker: "TESTCO", dateKey: istKey(NOW - 300 * DAY), close: 120 }];
    const res = await GET();
    const body = await json(res);
    for (const c of body.ledger.checkpoints) expect(c.unresolvable).toBe(1);
  });
});

describe("GET /api/prediction-accuracy — display payload & the runaway guard", () => {
  test("recentSnapshots = latest 20 newest-first; ledger stats cover ALL read rows", async () => {
    snapRows = Array.from({ length: 25 }, (_, i) => snap({ createdDaysAgo: 400 + i, ticker: `T${i}` }));
    pointRows = snapRows.map((s, i) => ({ ticker: `T${i}`, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 110 }));
    const res = await GET();
    const body = await json(res);
    expect(body.read.rowsRead).toBe(25);
    expect(body.recentSnapshots).toHaveLength(20);

    expect(body.recentSnapshots[0].ticker).toBe("T0");
    expect(body.recentSnapshots[19].ticker).toBe("T19");

    const c12 = body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 12);
    expect(c12.evaluated).toBe(25);
  });

  test("v1.9.3 (G-3) matured-first bounded read: 2001 stored rows (all matured) → the union covers every row; the guard note names the semantics (nothing deleted)", async () => {
    snapRows = Array.from({ length: 2001 }, (_, i) => snap({ createdDaysAgo: 400 + i, ticker: "FLOOD" }));
    const res = await GET();
    const body = await json(res);

    expect(body.read.rowsRead).toBe(2001);
    expect(body.read.readCap).toBe(2000);
    expect(body.read.note).toContain("Matured-first bounded read");
    expect(body.read.note).toContain("never deletes");
    expect(body.ledger.totalSnapshots).toBe(2001);
    expect(body.recentSnapshots[0].ticker).toBe("FLOOD");
  });

  test("v1.9.3 (G-3) THE BLINDNESS CASE: > 2,000 fresh immature rows must NEVER evict the matured rows (the old single newest-first cap read only the immature flood and the league/learn went blind)", async () => {

    const matured = Array.from({ length: 5 }, (_, i) =>
      snap({ createdDaysAgo: 400, ticker: `OLD${i}`, priceAtPrediction: 100, basePct: 10, bearPct: 2, bullPct: 18 }),
    );
    const flood = Array.from({ length: 2050 }, (_, i) => snap({ createdDaysAgo: 1 + (i % 30), ticker: `NEW${i}` }));
    snapRows = [...matured, ...flood];

    pointRows = matured.flatMap((r) => [
      { ticker: r.ticker, dateKey: istKey(r.createdAt.getTime() + 360 * DAY), close: 112 },
    ]);
    const res = await GET();
    const body = await json(res);

    const c12 = body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 12);
    expect(c12.evaluated).toBe(5);
    expect(c12.hitCount).toBe(5);

    expect(body.read.rowsRead).toBe(2005);
    expect(body.read.note).toContain("Matured-first bounded read");
  });
});

const RICH_ECHO = {
  earningsCagrPct: 14,
  revenueCagrPct: 11,
  rocePct: 24,
  pe: 18,
  sectorMedianPe: 20,
  iiScore: 72,
  qualityScore: 68,
  orderWins12m: 3,
  orderMomentumPct: 9,
  scoreTrendPct: 8,
  technicalMomentumPct: null,
  insiderNetPct: null,
  corporateActionTiltPct: null,
  investorConsensusScore: null,
  revisionTiltPct: null,
  consensusForwardGrowthPct: null,
  regimeTiltPct: null,
  surveillanceTiltPct: null,
  momentumScore: 62,
};

describe("GET /api/prediction-accuracy — the extended Part-D shape", () => {
  test("refused rows are counted in the ledger (share + latest reasons), never scored", async () => {
    snapRows = [
      snap({ createdDaysAgo: 400, ticker: "OKCO", realizedPct12m: 8 } as Partial<SnapRow>),
      snap({
        createdDaysAgo: 400,
        ticker: "REFCO",
        method: "forward-prediction-refused",
        basePct: null,
        bearPct: null,
        bullPct: null,
        confidence: "REFUSED",
        driversJson: JSON.stringify({ reason: "Earnings CAGR, revenue CAGR and the analyst consensus forward growth are all unavailable" }),
      } as Partial<SnapRow>),
    ];
    pointRows = [{ ticker: "OKCO", dateKey: istKey(NOW - 360 * DAY), close: 108 }];
    const res = await GET();
    const body = await json(res);
    expect(body.ledger.refusals.count).toBe(1);
    expect(body.ledger.refusals.ratePct).toBeCloseTo(50, 6);
    expect(body.ledger.refusals.latestReasons).toEqual([
      "Earnings CAGR, revenue CAGR and the analyst consensus forward growth are all unavailable",
    ]);

    expect(body.ledger.checkpoints.find((c: { checkpointMonths: number }) => c.checkpointMonths === 12).evaluated).toBe(1);
    expect(body.ledger.league.every((m: { method: string }) => m.method !== "forward-prediction-refused")).toBe(true);
  });

  test("the method league + calibration ride inside the ledger; liveCalls dedupes per (ticker, method)", async () => {

    snapRows = [
      snap({ createdDaysAgo: 400, ticker: "MULTI", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
      snap({ createdDaysAgo: 380, ticker: "MULTI", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
      snap({ createdDaysAgo: 300, ticker: "MULTI", method: "what-if-saved", basePct: 20, bullPct: 30, driversJson: JSON.stringify({ growthPct: 20, exitPe: null }) } as Partial<SnapRow>),
      snap({ createdDaysAgo: 200, ticker: "MULTI", method: "long-horizon", horizonMonths: 60, basePct: 14, bearPct: 8, bullPct: 20 } as Partial<SnapRow>),
    ];
    pointRows = [{ ticker: "MULTI", dateKey: istKey(NOW - 100 * DAY), close: 120 }];
    const res = await GET();
    const body = await json(res);

    expect(body.ledger.league.map((m: { method: string }) => m.method)).toEqual([
      "forward-prediction",
      "long-horizon",
      "what-if-saved",
    ]);

    const engine = body.ledger.league[0];
    expect(engine.snapshots).toBe(2);
    expect(engine.verdictLine).toContain("2 of 2 matured 12-month calls called direction correctly");

    expect(body.ledger.calibration).not.toBeNull();
    expect(body.ledger.calibration.deciles).toHaveLength(10);

    expect(body.liveCalls).toHaveLength(3);
    const engineCall = body.liveCalls.find((c: { method: string }) => c.method === "forward-prediction");
    expect(engineCall.dateKey).toBe(snapRows[1].dateKey);
  });

  test("latestCloses carries the last stored close per ticker (null when none)", async () => {
    snapRows = [
      snap({ createdDaysAgo: 400, ticker: "PRICED", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
      snap({ createdDaysAgo: 400, ticker: "NOPRICE", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    ];
    pointRows = [
      { ticker: "PRICED", dateKey: istKey(NOW - 390 * DAY), close: 101 },
      { ticker: "PRICED", dateKey: istKey(NOW - 30 * DAY), close: 130 },
    ];
    const res = await GET();
    const body = await json(res);
    expect(body.latestCloses.PRICED).toBeCloseTo(130, 9);
    expect(body.latestCloses.NOPRICE).toBeNull();
  });

  test("weights: absent store + empty log → current null + lastLog null (the honest unlearned state)", async () => {
    const res = await GET();
    const body = await json(res);
    expect(body.weights).toEqual({ current: null, lastLog: null });
  });

  test("weights: a stored set + a learn-log row are echoed for the card", async () => {
    appSettingRows = [
      {
        key: "prediction-weights",
        value: JSON.stringify({
          version: 2,
          weights: { "Momentum — 12-1 + relative strength + 52w-high + volume": 1.12 },
          updatedAt: "2026-10-11T00:00:00.000Z",
          stats: { evaluatedSnapshots: 84, factorsAdjusted: 1 },
        }),
      },
    ];
    weightLearnLogRows = [
      {
        id: "wll-1",
        fromVersion: 1,
        toVersion: 2,
        changesJson: "[]",
        summary: "weight set v2: 1 factor(s) adjusted from 84 evaluated snapshots",
        trigger: "manual",
        createdAt: new Date("2026-10-11T01:00:00Z"),
      },
    ];
    const res = await GET();
    const body = await json(res);
    expect(body.weights.current.version).toBe(2);
    expect(body.weights.current.stats.factorsAdjusted).toBe(1);
    expect(body.weights.lastLog.toVersion).toBe(2);
    expect(body.weights.lastLog.summary).toContain("weight set v2");
  });
});

describe("GET /api/prediction-accuracy — A7 vs-market + total-return + B2 taxonomy (10-e)", () => {
  test("a matured row gains marketReturnPct / beatMarket / totalReturnPct / beatMarketTotal / taxonomy, and the aggregates ride", async () => {
    const predMs = NOW - 400 * DAY;
    const row = snap({ createdDaysAgo: 400, ticker: "GRADED", driversJson: JSON.stringify(RICH_ECHO) });
    snapRows = [row];

    pointRows = [
      { ticker: "GRADED", dateKey: istKey(predMs + 360 * DAY), close: 112 },
      { ticker: "NIFTYBEES", dateKey: istKey(predMs - 2 * DAY), close: 100 },
      { ticker: "NIFTYBEES", dateKey: istKey(predMs + 355 * DAY), close: 105 },
    ];

    dividendRows = [{ ticker: "GRADED", exDateKey: istKey(predMs + 200 * DAY), amount: 2.5 }];
    const res = await GET();
    const body = await json(res);
    const recent = body.recentSnapshots[0];
    expect(recent.realizedPct12m).toBeCloseTo(12, 5);
    expect(recent.marketReturnPct).toBeCloseTo(5, 5);
    expect(recent.beatMarket).toBe(true);
    expect(recent.dividendsAddedPct).toBeCloseTo(2.5, 9);
    expect(recent.totalReturnPct).toBeCloseTo(14.5, 5);
    expect(recent.beatMarketTotal).toBe(true);

    expect(recent.taxonomy.tag).toBe("ON_TARGET");
    expect(body.taxonomyCounts).toEqual({ ON_TARGET: 1 });

    expect(body.liveCalls[0].beatMarket).toBe(true);
    expect(body.liveCalls[0].taxonomy.tag).toBe("ON_TARGET");

    const engine = body.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");
    const engine12 = engine.checkpoints.find((c: { months: number }) => c.months === 12);
    expect(engine12.excessEvaluated).toBe(1);
    expect(engine12.excessHitCount).toBe(1);
    expect(engine12.excessHitRatePct).toBeCloseTo(100, 9);

    expect(engine.skill).toBeNull();
    expect(engine.skillNote).toBeNull();

    expect(body.vsMarket.dividendNote).toContain("declared dividends per share");
    expect(body.vsMarket.benchmarkPoints).toBe(2);
  });

  test("v1.9.3 (G-9): two methods sharing (ticker, dateKey) — each method's realized leg resolves from ITS OWN priceAtPrediction (the join is keyed by method, never by the first match)", async () => {
    const predMs = NOW - 400 * DAY;

    const rowA = snap({ createdDaysAgo: 400, ticker: "DUAL", method: "forward-prediction", priceAtPrediction: 100, basePct: 10, bearPct: 2, bullPct: 18 });
    const rowB = snap({ createdDaysAgo: 400, ticker: "DUAL", method: "walk-forward-month-end", priceAtPrediction: 200, basePct: 10, bearPct: 2, bullPct: 18 });
    snapRows = [rowA, rowB];

    pointRows = [
      { ticker: "DUAL", dateKey: istKey(predMs + 360 * DAY), close: 150 },
      { ticker: "NIFTYBEES", dateKey: istKey(predMs - 2 * DAY), close: 100 },
      { ticker: "NIFTYBEES", dateKey: istKey(predMs + 355 * DAY), close: 100 },
    ];
    const res = await GET();
    const body = await json(res);

    const leagueA = body.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");
    const leagueB = body.ledger.league.find((m: { method: string }) => m.method === "walk-forward-month-end");

    const excess12A = leagueA.checkpoints.find((c: { months: number }) => c.months === 12);
    const excess12B = leagueB.checkpoints.find((c: { months: number }) => c.months === 12);
    expect(excess12A.excessHitRatePct).toBeCloseTo(100, 9);
    expect(excess12B.excessHitRatePct).toBeCloseTo(0, 9);

    const gradedA = body.recentSnapshots.find((r: { method: string }) => r.method === "forward-prediction");
    const gradedB = body.recentSnapshots.find((r: { method: string }) => r.method === "walk-forward-month-end");
    expect(gradedA.realizedPct12m).toBeCloseTo(50, 5);
    expect(gradedB.realizedPct12m).toBeCloseTo(-25, 5);
    expect(gradedA.beatMarket).toBe(true);
    expect(gradedB.beatMarket).toBe(false);
  });

  test("a miss below the bear band with a decomposition echo → the EARNINGS_MISS attribution (the route parses the echo)", async () => {
    const predMs = NOW - 400 * DAY;
    snapRows = [
      snap({
        createdDaysAgo: 400,
        ticker: "MISSER",
        basePct: -10,
        bearPct: -18,
        bullPct: 24,
        priceAtPrediction: 100,
        driversJson: JSON.stringify({ decomposition: { earningsPct: -12, multiplePct: -4 } }),
      } as Partial<SnapRow>),
    ];
    pointRows = [
      { ticker: "MISSER", dateKey: istKey(predMs + 360 * DAY), close: 78 },
    ];
    const res = await GET();
    const body = await json(res);
    expect(body.recentSnapshots[0].realizedPct12m).toBeCloseTo(-22, 5);
    expect(body.recentSnapshots[0].taxonomy.tag).toBe("EARNINGS_MISS");
    expect(body.taxonomyCounts).toEqual({ EARNINGS_MISS: 1 });
  });

  test("no NIFTYBEES history → marketReturnPct null, beatMarket null, the anchor falls back to the NAMED 10%/yr line", async () => {
    const predMs = NOW - 400 * DAY;
    snapRows = [
      snap({ createdDaysAgo: 400, ticker: "NOBENCH", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),

      snap({ createdDaysAgo: 30, ticker: "OPENCALL", basePct: 15 } as Partial<SnapRow>),
    ];
    pointRows = [
      { ticker: "NOBENCH", dateKey: istKey(predMs + 360 * DAY), close: 112 },
      { ticker: "OPENCALL", dateKey: istKey(NOW - 10 * DAY), close: 104 },
    ];
    const res = await GET();
    const body = await json(res);
    const recent = body.recentSnapshots.find((r: { ticker: string }) => r.ticker === "NOBENCH");
    expect(recent.marketReturnPct).toBeNull();
    expect(recent.beatMarket).toBeNull();
    expect(recent.beatMarketTotal).toBeNull();

    expect(recent.totalReturnPct).toBeCloseTo(12, 5);

    expect(body.crossSection).not.toBeNull();
    expect(body.crossSection.count).toBe(1);
    expect(body.crossSection.anchorPct).toBe(10);
    expect(body.crossSection.anchorSource).toContain("fallback");
    expect(body.crossSection.anchorSource).toContain("NAMED");
    expect(body.crossSection.verdict).toBe("CALIBRATED");
  });

  test("a systematically optimistic OPEN book (mean 25 vs anchor 10) flags SYSTEMATICALLY_OPTIMISTIC", async () => {
    snapRows = Array.from({ length: 6 }, (_, i) => snap({ createdDaysAgo: 30 + i, ticker: `OPEN${i}`, basePct: 25 } as Partial<SnapRow>));
    const res = await GET();
    const body = await json(res);
    expect(body.crossSection.count).toBe(6);
    expect(body.crossSection.meanBasePct).toBe(25);
    expect(body.crossSection.excessPp).toBe(15);
    expect(body.crossSection.flag).toBe(true);
    expect(body.crossSection.verdict).toBe("SYSTEMATICALLY_OPTIMISTIC");
    expect(body.crossSection.note).toContain("systematically optimistic");
  });

  test("the league skill column fills once a method has ≥5 matured banded rows", async () => {

    snapRows = Array.from({ length: 5 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `SKILL${i}`, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 112 }));
    const res = await GET();
    const body = await json(res);
    const engine = body.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");
    expect(engine.skill).not.toBeNull();
    expect(engine.skill.n).toBe(5);
    expect(engine.skill.compositeSkill).toBe(94);
    expect(engine.skillNote).toContain("skill 94/100");

    pointRows.push(
      { ticker: "NIFTYBEES", dateKey: istKey(NOW - 420 * DAY), close: 100 },
      { ticker: "NIFTYBEES", dateKey: istKey(NOW - 60 * DAY), close: 105 },
    );
    const res2 = await GET();
    const body2 = await json(res2);
    const engine2 = body2.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");

    expect(engine2.checkpoints.find((c: { months: number }) => c.months === 12).excessHitRatePct).toBeCloseTo(100, 9);
  });

  test("an unreadable dividend store → totalReturnPct = the price return + the honest dividends-not-added note", async () => {
    const predMs = NOW - 400 * DAY;
    snapRows = [snap({ createdDaysAgo: 400, ticker: "NODIV", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>)];
    pointRows = [{ ticker: "NODIV", dateKey: istKey(predMs + 360 * DAY), close: 112 }];
    const original = db.dividendEvent.findMany;
    db.dividendEvent.findMany = async () => {
      throw new Error("table locked");
    };
    try {
      const res = await GET();
      const body = await json(res);
      const recent = body.recentSnapshots[0];
      expect(recent.dividendsAddedPct).toBeNull();
      expect(recent.totalReturnPct).toBeCloseTo(12, 5);
      expect(body.vsMarket.dividendNote).toContain("dividends not added");
    } finally {
      db.dividendEvent.findMany = original;
    }
  });

  test("a benchmark close AFTER the prediction date is never the market base (the look-ahead guard)", async () => {
    const predMs = NOW - 400 * DAY;
    snapRows = [snap({ createdDaysAgo: 400, ticker: "GUARD", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>)];
    pointRows = [
      { ticker: "GUARD", dateKey: istKey(predMs + 360 * DAY), close: 112 },

      { ticker: "NIFTYBEES", dateKey: istKey(predMs + 200 * DAY), close: 110 },
      { ticker: "NIFTYBEES", dateKey: istKey(predMs + 355 * DAY), close: 105 },
    ];
    const res = await GET();
    const body = await json(res);
    expect(body.recentSnapshots[0].marketReturnPct).toBeNull();
  });
});

describe("POST /api/prediction-accuracy — the LEARN pass with the D4 HOLD-OUT discipline (10-e)", () => {
  test("v1.9.3 (FIX-G, item 13): benchmark legs present → the GET ledger carries the ENGINE-native excess verdicts + the Brier skill; the learn pass names its signal 'excess' and reports the excess hit rates on both sides", async () => {

    snapRows = Array.from({ length: 20 }, (_, i) =>
      snap({
        createdDaysAgo: i < 14 ? 810 + i : 400 + (i - 14),
        ticker: `EXLEARN${i}`,
        driversJson: JSON.stringify(RICH_ECHO),
      } as Partial<SnapRow>),
    );
    pointRows = [

      ...snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 112 })),

      ...Array.from({ length: 1000 }, (_, d) => ({
        ticker: "NIFTYBEES",
        dateKey: istKey(NOW - (999 - d) * DAY),
        close: Number((100 + (5 * d) / 999).toFixed(4)),
      })),
    ];

    const getBody = await json(await GET()) as {
      ledger?: {
        checkpoints?: Array<{ checkpointMonths: number; evaluated: number; excessEvaluated: number; excessHitCount: number; excessHitRatePct: number | null }>;
        brierSkillScore?: { n: number; skillScore: number; note: string } | null;
        overallVerdict?: string;
      };
    };
    const c12 = getBody.ledger!.checkpoints!.find((c) => c.checkpointMonths === 12)!;
    expect(c12.evaluated).toBe(20);
    expect(c12.excessEvaluated).toBe(20);
    expect(c12.excessHitCount).toBe(20);
    expect(c12.excessHitRatePct).toBeCloseTo(100, 9);
    expect(getBody.ledger!.overallVerdict).toContain("beat the market in 14 of 14 matured cases");
    expect(getBody.ledger!.overallVerdict).toContain("graded against NIFTYBEES");

    expect(getBody.ledger!.brierSkillScore).not.toBeNull();
    expect(getBody.ledger!.brierSkillScore!.n).toBeGreaterThan(0);

    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.learned).toBe(true);

    expect(body.promoted).toBe(false);
    expect(body.summary).toContain("[challenge]");
    expect(body.signal).toBe("excess");
    expect(body.benchmarkTicker).toBe("NIFTYBEES");
    expect(body.train.n).toBe(14);
    expect(body.train.excessN).toBe(14);
    expect(body.train.excessHitRatePct).toBeCloseTo(100, 9);
    expect(body.holdout.n).toBe(6);
    expect(body.holdout.excessN).toBe(6);
    expect(body.holdout.unlearnedExcessHitRatePct).toBeCloseTo(100, 9);
    expect(body.holdout.learnedExcessHitRatePct).toBeCloseTo(100, 9);

    expect(body.summary).toContain("signal: excess — agreement measured against each stock's realized move RELATIVE to the market");
    expect(body.summary).toContain("train (in-sample): learned 100% over 14 rows (excess 100% over 14)");
    expect(body.summary).toContain("excess vs NIFTYBEES: learned 100% vs unlearned 100% over 6");
  });

  test("a matured row set → the split (older 70% train / newer 30% hold-out); W6.2: a small-hold-out tie is HELD by the champion-challenger gate (promotion requires a matured DM+DSR pass)", async () => {

    snapRows = Array.from({ length: 20 }, (_, i) =>
      snap({
        createdDaysAgo: i < 14 ? 810 + i : 400 + (i - 14),
        ticker: `LEARN${i}`,
        driversJson: JSON.stringify(RICH_ECHO),
      } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 112 }));

    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.learned).toBe(true);

    expect(body.promoted).toBe(false);
    expect(body.fromVersion).toBe(0);
    expect(body.toVersion).toBe(0);
    expect(body.summary).toContain("[challenge] learn v0");
    expect(body.summary).toContain("decision: HELD");

    expect(body.train.n).toBe(14);
    expect(body.holdout.n).toBe(6);
    expect(body.train.hitRatePct).toBeCloseTo(100, 9);
    expect(body.holdout.unlearnedHitRatePct).toBeCloseTo(100, 9);
    expect(body.holdout.learnedHitRatePct).toBeCloseTo(100, 9);

    const adjusted = body.changes.filter((c: { newWeight: number; oldWeight: number }) => c.newWeight !== c.oldWeight);
    expect(adjusted.length).toBe(7);
    for (const c of adjusted as Array<{ newWeight: number; capped: boolean; samples: number }>) {
      expect(c.newWeight).toBeCloseTo(1.5, 12);
      expect(c.capped).toBe(false);
      expect(c.samples).toBe(14);
    }

    expect(body.summary).toContain("weight set v1: 7 factor(s) adjusted from 14 evaluated snapshots");
    expect(body.summary).toContain("train (in-sample): learned 100% over 14 rows");
    expect(body.summary).toContain("hold-out: learned 100% vs unlearned 100% over 6 rows");
    expect(body.summary).toContain("decision: HELD");

    const stored = appSettingRows.find((r) => r.key === "prediction-weights");
    expect(stored).toBeUndefined();

    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].fromVersion).toBe(0);
    expect(weightLearnLogRows[0].toVersion).toBe(0);
    expect(weightLearnLogRows[0].trigger).toBe("manual");
    expect(weightLearnLogRows[0].summary).toContain("[challenge]");
    expect(weightLearnLogRows[0].summary).toContain("decision: HELD");
  });

  test("a second learn attempt (W6.2: both attempts HELD by the gate at v0 — the caps still engage on the computed weights)", async () => {

    snapRows = Array.from({ length: 20 }, (_, i) =>
      snap({ createdDaysAgo: i < 14 ? 810 + i : 400 + (i - 14), ticker: `LEARN${i}`, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 112 }));
    await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const second = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn" }),
      })),
    );
    expect(second.learned).toBe(true);

    expect(second.promoted).toBe(false);
    expect(second.fromVersion).toBe(0);
    expect(second.toVersion).toBe(0);
    expect(second.summary).toContain("decision: HELD");

    for (const c of second.changes.filter((x: { newWeight: number; oldWeight: number }) => x.newWeight !== x.oldWeight) as Array<{ newWeight: number; capped: boolean }>) {
      expect(c.newWeight).toBeCloseTo(1.5, 12);
      expect(c.capped).toBe(false);
    }
    expect(weightLearnLogRows).toHaveLength(2);

    for (const log of weightLearnLogRows) expect(log.summary).toContain("[challenge]");
  });

  test("D4 THE REGRESSION CASE: learned weights that are WORSE out-of-sample stay HELD — the live store is NOT updated", async () => {

    const DRIFT_ECHO = { earningsCagrPct: 10, revenueCagrPct: 10, pe: 24, sectorMedianPe: 20 };

    snapRows = Array.from({ length: 20 }, (_, i) =>
      snap({
        createdDaysAgo: i < 14 ? 810 + i : 400 + (i - 14),
        ticker: `HOLD${i}`,
        driversJson: JSON.stringify(DRIFT_ECHO),
      } as Partial<SnapRow>),
    );

    pointRows = snapRows.map((s) => ({
      ticker: s.ticker,
      dateKey: istKey(s.createdAt.getTime() + 360 * DAY),
      close: Number(s.ticker.slice(4)) <= 13 ? 80 : 120,
    }));
    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.learned).toBe(true);
    expect(body.promoted).toBe(false);
    expect(body.holdout.n).toBe(6);
    expect(body.holdout.unlearnedHitRatePct).toBeCloseTo(100, 9);
    expect(body.holdout.learnedHitRatePct).toBeCloseTo(0, 9);
    expect(body.summary).toContain("learned is WORSE out-of-sample — HELD");
    expect(body.summary).toContain("decision: HELD — the live store is NOT updated");

    expect(appSettingRows.find((r) => r.key === "prediction-weights")).toBeUndefined();

    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].toVersion).toBe(0);
    expect(weightLearnLogRows[0].summary).toContain("HELD");

    const growth = body.changes.find((c: { factor: string }) => c.factor.includes("Growth base"));
    const valuation = body.changes.find((c: { factor: string }) => c.factor.includes("Valuation"));
    expect(growth.newWeight).toBeCloseTo(0.5, 12);
    expect(valuation.newWeight).toBeCloseTo(1.5, 12);
  });

  test("an empty ledger → learned:false with the honest reason (HTTP 200, never an error)", async () => {
    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no matured checkpoints to learn from yet");
    expect(appSettingRows).toHaveLength(0);
    expect(weightLearnLogRows).toHaveLength(0);
  });

  test("pending-only rows (nothing matured) also answer learned:false honestly", async () => {
    snapRows = [snap({ createdDaysAgo: 30, ticker: "YOUNG", driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>)];
    pointRows = [{ ticker: "YOUNG", dateKey: istKey(NOW - 10 * DAY), close: 105 }];
    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = await json(res);
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no matured checkpoints to learn from yet");
  });

  test("a wrong action → 400 with the expected-shape message", async () => {
    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "something-else" }),
    }));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toContain('Expected { action: "learn" }');
  });

  test("refused + what-if rows are never learned from (only the engine's own calls)", async () => {
    snapRows = [
      snap({ createdDaysAgo: 400, ticker: "R1", method: "forward-prediction-refused", basePct: null, confidence: "REFUSED", driversJson: JSON.stringify({ reason: "no basis" }) } as Partial<SnapRow>),
      snap({ createdDaysAgo: 400, ticker: "W1", method: "what-if-saved", basePct: 20, driversJson: JSON.stringify({ growthPct: 20 }) } as Partial<SnapRow>),
    ];
    pointRows = [{ ticker: "W1", dateKey: istKey(NOW - 360 * DAY), close: 130 }];
    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn" }),
      })),
    );
    expect(body.learned).toBe(false);
  });
});

describe("POST /api/prediction-accuracy — the LEARN-BIAS pass (B3-learn, 10-e)", () => {
  test("a matured book with a consistent sector error → the offset store + the bias-learn log row", async () => {
    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `BIAS${i}`, basePct: 10, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );

    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "Consumer", marketCapCr: 150_000 }));

    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn-bias" }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.learned).toBe(true);
    expect(body.fromVersion).toBe(0);
    expect(body.toVersion).toBe(1);

    expect(body.store.version).toBe(1);
    expect(body.store.sectors).toEqual({ Consumer: -2 });
    expect(body.store.sizeBuckets).toEqual({ large: -2 });
    expect(body.store.stats.evaluatedSnapshots).toBe(12);
    expect(body.store.stats.bucketsWritten).toBe(2);
    const sectorChange = body.changes.find((c: { kind: string; bucket: string }) => c.kind === "sector" && c.bucket === "Consumer");
    expect(sectorChange.samples).toBe(12);
    expect(sectorChange.meanErrorPp).toBe(-2);
    expect(sectorChange.written).toBe(true);

    const stored = appSettingRows.find((r) => r.key === "prediction-bias-offsets");
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value).sectors).toEqual({ Consumer: -2 });
    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].trigger).toBe("bias-learn");
    expect(weightLearnLogRows[0].summary).toContain("bias store v1: 2 bucket offsets written from 12 matured calls");
    expect(body.note).toContain("clamped ±5pp");
  });

  test("below the 10-sample floor a bucket writes NOTHING (honest, listed with its sample count)", async () => {
    snapRows = Array.from({ length: 9 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `THIN${i}`, basePct: 10, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "IT", marketCapCr: 150_000 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bias" }),
      })),
    );
    expect(body.learned).toBe(true);
    expect(body.store.sectors).toEqual({});
    expect(body.store.sizeBuckets).toEqual({});
    expect(body.changes.every((c: { written: boolean }) => c.written === false)).toBe(true);
    expect(body.summary).toContain("no bucket met the 10-sample + 1pp bar");

    expect(JSON.parse(appSettingRows.find((r) => r.key === "prediction-bias-offsets")!.value).version).toBe(1);
  });

  test("a sub-1pp mean error is noise — never written; a huge error clamps to ±5pp", async () => {

    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `NOISE${i}`, basePct: 10, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 109.5 }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "Consumer", marketCapCr: 150_000 }));
    const noise = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bias" }),
      })),
    );
    expect(noise.store.sectors).toEqual({});
    expect(noise.summary).toContain("no bucket met the 10-sample + 1pp bar");

    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `CLAMP${i}`, basePct: 10, driversJson: JSON.stringify(RICH_ECHO) } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 92 }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "Consumer", marketCapCr: 150_000 }));
    const clamped = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bias" }),
      })),
    );
    expect(clamped.store.sectors).toEqual({ Consumer: -5 });
    expect(clamped.store.sizeBuckets).toEqual({ large: -5 });
    expect(clamped.summary).toContain("clamped");
  });

  test("an empty ledger → learned:false (nothing to group), no store write", async () => {
    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bias" }),
      })),
    );
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no matured checkpoints to learn bias from yet");
    expect(appSettingRows).toHaveLength(0);
    expect(weightLearnLogRows).toHaveLength(0);
  });
});

describe("GET /api/prediction-accuracy — the two FIX-J calibration stores ride the response", () => {
  test("seeded stores parse through; absent/damaged stores read as null (the honest empty state)", async () => {
    snapRows = [snap({})];
    appSettingRows = [
      {
        key: "prediction-confidence-blend",
        value: JSON.stringify({
          version: 4,
          buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 61.25, n: 24 }],
          updatedAt: "2026-10-11T00:00:00.000Z",
          stats: { evaluatedSnapshots: 24, bucketsWritten: 1, signal: "excess" },
        }),
      },
      {
        key: "prediction-band-calibration",
        value: JSON.stringify({
          version: 2,
          tiers: [{ tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 }],
          updatedAt: "2026-10-11T00:00:00.000Z",
          stats: { evaluatedSnapshots: 18, tiersLearned: 1 },
        }),
      },
    ];
    const body = await json(await GET());
    expect(body.confidenceBlendStore).toMatchObject({
      version: 4,
      buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 61.25, n: 24 }],
      stats: { evaluatedSnapshots: 24, bucketsWritten: 1, signal: "excess" },
    });
    expect(body.bandCalibrationStore).toMatchObject({
      version: 2,
      tiers: [{ tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 }],
      stats: { evaluatedSnapshots: 18, tiersLearned: 1 },
    });

    appSettingRows = [
      { key: "prediction-confidence-blend", value: "{damaged" },
      { key: "prediction-band-calibration", value: "{damaged" },
    ];
    const damaged = await json(await GET());
    expect(damaged.confidenceBlendStore).toBeNull();
    expect(damaged.bandCalibrationStore).toBeNull();

    appSettingRows = [];
    const empty = await json(await GET());
    expect(empty.confidenceBlendStore).toBeNull();
    expect(empty.bandCalibrationStore).toBeNull();
  });
});

describe("POST /api/prediction-accuracy — the LEARN-CONFIDENCE pass (FIX-J, item 15)", () => {
  test("12 matured calls, all beating a flat market → the excess-graded bucket 100% raw → shrunk 68.75, store + log row", async () => {
    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `CONF${i}`, basePct: 10 } as Partial<SnapRow>),
    );

    pointRows = [
      ...snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 })),
      ...closes("NIFTYBEES", 100, 100),
    ];
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "Consumer", marketCapCr: 150_000 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-confidence" }),
      })),
    );
    expect(body.learned).toBe(true);
    expect(body.fromVersion).toBe(0);
    expect(body.toVersion).toBe(1);
    expect(body.signal).toBe("excess");
    expect(body.benchmarkTicker).toBe("NIFTYBEES");

    expect(body.store.version).toBe(1);
    expect(body.store.buckets).toEqual([{ sector: "Consumer", sizeBucket: "large", hitRatePct: 68.75, n: 12 }]);
    expect(body.store.stats).toEqual({ evaluatedSnapshots: 12, bucketsWritten: 1, signal: "excess" });
    expect(body.changes[0].rawHitRatePct).toBe(100);
    expect(body.changes[0].hitRatePct).toBe(68.75);
    expect(body.changes[0].written).toBe(true);
    expect(body.changes[0].signal).toBe("excess");

    const stored = appSettingRows.find((r) => r.key === "prediction-confidence-blend");
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value).buckets).toEqual([{ sector: "Consumer", sizeBucket: "large", hitRatePct: 68.75, n: 12 }]);
    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].trigger).toBe("confidence-learn");
    expect(weightLearnLogRows[0].summary).toContain("confidence blend store v1: 1 bucket rate written from 12 matured calls");
    expect(body.note).toContain("never more than one notch");
  });

  test("no benchmark legs → the ABSOLUTE direction fallback, NAMED: 9 of 12 sign-hits → 75% raw → shrunk 59.38", async () => {
    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `ABS${i}`, basePct: 10 } as Partial<SnapRow>),
    );

    pointRows = snapRows.map((s, i) => ({
      ticker: s.ticker,
      dateKey: istKey(s.createdAt.getTime() + 360 * DAY),
      close: i < 9 ? 108 : 92,
    }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "IT", marketCapCr: 150_000 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-confidence" }),
      })),
    );
    expect(body.learned).toBe(true);
    expect(body.signal).toBe("absolute");

    expect(body.store.buckets[0].hitRatePct).toBe(59.38);
    expect(body.store.stats.signal).toBe("absolute");
    expect(body.summary).toContain("signal: absolute — no benchmark legs resolved — hits graded against the absolute direction");
  });

  test("below the 10-call floor → learned:false (the honest reason), the store still versioned with the previous rate standing", async () => {
    snapRows = Array.from({ length: 9 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `THINC${i}`, basePct: 10 } as Partial<SnapRow>),
    );
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 }));
    companyRows = snapRows.map((s) => ({ ticker: s.ticker, sector: "Consumer", marketCapCr: 150_000 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-confidence" }),
      })),
    );
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("every sector×size bucket is below the 10-call honesty floor");

    expect(body.toVersion).toBe(1);
    expect(body.store.buckets[0]).toEqual({ sector: "Consumer", sizeBucket: "large", hitRatePct: 50, n: 9 });
    expect(body.changes[0].written).toBe(false);
    expect(appSettingRows.find((r) => r.key === "prediction-confidence-blend")).toBeDefined();
    expect(weightLearnLogRows).toHaveLength(1);
  });

  test("an empty ledger → learned:false (nothing to grade), no store write, no log row", async () => {
    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-confidence" }),
      })),
    );
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no matured checkpoints to learn confidence from yet");
    expect(appSettingRows).toHaveLength(0);
    expect(weightLearnLogRows).toHaveLength(0);
  });
});

describe("POST /api/prediction-accuracy — the LEARN-BANDS pass (FIX-J, item 16)", () => {
  test("12 MEDIUM rows all covered (100% vs the 66.7% target) → the tier NARROWS ×0.82, store + log row", async () => {
    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `BAND${i}`, basePct: 10, bearPct: 2, bullPct: 18, confidence: "MEDIUM" } as Partial<SnapRow>),
    );

    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bands" }),
      })),
    );
    expect(body.learned).toBe(true);
    expect(body.fromVersion).toBe(0);
    expect(body.toVersion).toBe(1);
    expect(body.store.version).toBe(1);
    expect(body.store.tiers).toEqual([
      { tier: "HIGH", coveragePct: 0, n: 0, multiplier: 1 },
      { tier: "MEDIUM", coveragePct: 100, n: 12, multiplier: 0.82 },
      { tier: "LOW", coveragePct: 0, n: 0, multiplier: 1 },
    ]);
    expect(body.store.stats).toEqual({ evaluatedSnapshots: 12, tiersLearned: 1 });

    const medium = body.changes.find((t: { tier: string }) => t.tier === "MEDIUM");
    expect(medium.multiplier).toBeCloseTo(0.82, 6);
    expect(medium.learned).toBe(true);
    expect(medium.note).toContain("covered 100% of 12 matured bands vs the 66.7% (2/3) target");

    const stored = appSettingRows.find((r) => r.key === "prediction-band-calibration");
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value).tiers.find((t: { tier: string }) => t.tier === "MEDIUM").multiplier).toBe(0.82);
    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].trigger).toBe("band-calibration-learn");
    expect(weightLearnLogRows[0].summary).toContain("band calibration store v1: 1 of 3 tier multiplier learned from 12 matured bands");
    expect(body.note).toContain("bear ≤ realized ≤ bull");
  });

  test("8 of 12 MEDIUM bands breached upward (33.3% coverage) → raw √2.001 = 1.415 CLAMPED to ×1.35", async () => {
    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `BRK${i}`, basePct: 10, bearPct: 2, bullPct: 18, confidence: "MEDIUM" } as Partial<SnapRow>),
    );

    pointRows = snapRows.map((s, i) => ({
      ticker: s.ticker,
      dateKey: istKey(s.createdAt.getTime() + 360 * DAY),
      close: i < 4 ? 108 : 130,
    }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bands" }),
      })),
    );
    expect(body.learned).toBe(true);

    const medium = body.store.tiers.find((t: { tier: string }) => t.tier === "MEDIUM");
    expect(medium.coveragePct).toBeCloseTo(100 / 3, 2);
    expect(medium.multiplier).toBeCloseTo(1.35, 6);
    const mediumChange = body.changes.find((t: { tier: string }) => t.tier === "MEDIUM");
    expect(mediumChange.note).toContain("(raw ×1.415 clamped to [0.75, 1.35])");
    expect(body.summary).toContain("MEDIUM ×1.35");
  });

  test("below the 10-band floor → learned:false; unknown stored tiers are counted, never guessed into a bucket", async () => {

    snapRows = [
      ...Array.from({ length: 9 }, (_, i) =>
        snap({ createdDaysAgo: 400 + i, ticker: `FLR${i}`, confidence: "MEDIUM" } as Partial<SnapRow>),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        snap({ createdDaysAgo: 430 + i, ticker: `WTF${i}`, confidence: "EXTREME" } as Partial<SnapRow>),
      ),
    ];
    pointRows = snapRows.map((s) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 108 }));

    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bands" }),
      })),
    );
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("every confidence tier is below the 10-band honesty floor");
    expect(body.store.stats.evaluatedSnapshots).toBe(12);
    expect(body.store.tiers.find((t: { tier: string }) => t.tier === "MEDIUM").n).toBe(9);
    expect(body.store.tiers.every((t: { multiplier: number }) => t.multiplier === 1)).toBe(true);
    expect(body.summary).toContain("3 matured rows carried an unknown stored tier — counted, never guessed into a bucket");

    expect(appSettingRows.find((r) => r.key === "prediction-band-calibration")).toBeDefined();
    expect(weightLearnLogRows).toHaveLength(1);
    expect(weightLearnLogRows[0].trigger).toBe("band-calibration-learn");
  });

  test("an empty ledger → learned:false (nothing to calibrate), no store write, no log row", async () => {
    const body = await json(
      await POST(new Request("http://localhost/api/prediction-accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "learn-bands" }),
      })),
    );
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no matured banded checkpoints to calibrate bands from yet");
    expect(appSettingRows).toHaveLength(0);
    expect(weightLearnLogRows).toHaveLength(0);
  });

  test("the four-action contract: an unknown action is rejected with the honest 400 naming the four", async () => {
    const res = await POST(new Request("http://localhost/api/prediction-accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn-something-else" }),
    }));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toContain('or { action: "learn-confidence" } or { action: "learn-bands" }');
  });
});

describe("GET /api/prediction-accuracy — v1.9.4 (R4-2d) the CRPS grade rides the ledger", () => {
  test("12 matured rows with COLLAPSED bands (bear = base = bull) → CRPS degenerates exactly to MAE, skill vs always-base = 0", async () => {

    snapRows = Array.from({ length: 12 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `CRPS${String(i).padStart(2, "0")}`, basePct: 10, bearPct: 10, bullPct: 10 }),
    );
    pointRows = snapRows.map((s, i) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 110 + 2 * i }));
    const res = await GET();
    const body = await json(res);
    expect(body.ledger.crps).not.toBeNull();
    expect(body.ledger.crps.n).toBe(12);
    expect(body.ledger.crps.meanCrps).toBeCloseTo(11, 9);
    expect(body.ledger.crps.skillScore).toBeCloseTo(0, 12);
  });

  test("9 banded matured pairs → below the CRPS_MIN_ROWS floor → ledger.crps null (never a number from noise)", async () => {
    snapRows = Array.from({ length: 9 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `CRPS9${i}`, basePct: 10, bearPct: 10, bullPct: 10 }),
    );
    pointRows = snapRows.map((s, i) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 110 + 2 * i }));
    const res = await GET();
    const body = await json(res);
    expect(body.ledger.crps).toBeNull();
  });
});

describe("GET /api/prediction-accuracy — v1.9.4 (R4-2d) the Mincer–Zarnowitz verdict per league method", () => {
  test("24 matured calls with realized ≡ 0.5 × forecast → β = 0.5, α = 0, jointP = 0, BIASED (the machine overstates 2×)", async () => {

    snapRows = Array.from({ length: 24 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `MZ${String(i).padStart(2, "0")}`, basePct: 4 + 2 * i }),
    );
    pointRows = snapRows.map((s, i) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 102 + i }));
    const res = await GET();
    const body = await json(res);
    const engine = body.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");
    expect(engine.mincerZarnowitz).not.toBeNull();
    expect(engine.mincerZarnowitz.n).toBe(24);
    expect(engine.mincerZarnowitz.alpha).toBeCloseTo(0, 9);
    expect(engine.mincerZarnowitz.beta).toBeCloseTo(0.5, 9);
    expect(engine.mincerZarnowitz.jointP).toBe(0);
    expect(engine.mincerZarnowitz.verdict).toBe("BIASED");

    expect(engine.skill).not.toBeNull();
  });

  test("19 matured calls → below MZ_MIN_SAMPLES → mincerZarnowitz null (never a regression from noise)", async () => {
    snapRows = Array.from({ length: 19 }, (_, i) =>
      snap({ createdDaysAgo: 400 + i, ticker: `MZ19${String(i).padStart(2, "0")}`, basePct: 4 + 2 * i }),
    );
    pointRows = snapRows.map((s, i) => ({ ticker: s.ticker, dateKey: istKey(s.createdAt.getTime() + 360 * DAY), close: 102 + i }));
    const res = await GET();
    const body = await json(res);
    const engine = body.ledger.league.find((m: { method: string }) => m.method === "forward-prediction");
    expect(engine.mincerZarnowitz).toBeNull();
  });
});

describe("GET /api/prediction-accuracy — v1.9.4 (R4-2d) the Diebold–Mariano head-to-heads", () => {
  test("two methods sharing 40 matured calls: the engine's squared errors are consistently larger → A_BETTER with p < 0.05", async () => {

    snapRows = [];
    pointRows = [];
    for (let i = 0; i < 40; i++) {
      const t = `DM${String(i).padStart(2, "0")}`;
      const rowF = snap({ createdDaysAgo: 400, ticker: t, method: "forward-prediction", basePct: 10 });
      const e = 4 + ((i * 7) % 23);
      const rowL = snap({ createdDaysAgo: 400, ticker: t, method: "long-horizon", basePct: 10 + e });
      snapRows.push(rowF, rowL);
      pointRows.push({ ticker: t, dateKey: istKey(rowF.createdAt.getTime() + 360 * DAY), close: 110 });
    }
    const res = await GET();
    const body = await json(res);
    expect(body.leagueDm).not.toBeNull();
    expect(body.leagueDm).toHaveLength(1);
    const pair = body.leagueDm[0];
    expect(pair.methodA).toBe("forward-prediction");
    expect(pair.methodB).toBe("long-horizon");
    expect(pair.n).toBe(40);
    expect(pair.meanDiff).toBeCloseTo(-274.9, 6);
    expect(pair.verdict).toBe("A_BETTER");
    expect(pair.pValue).toBeLessThan(0.05);
    expect(pair.meanDiff).toBeLessThan(0);
    expect(pair.note).toContain("Diebold–Mariano");

    expect(body.ledger.league).toHaveLength(2);
  });

  test("identical calls (both methods made the SAME base) → NO_SIGNIFICANT_DIFFERENCE with the degeneracy named (never a fabricated 0/0)", async () => {
    snapRows = [];
    pointRows = [];
    for (let i = 0; i < 12; i++) {
      const t = `DMEQ${String(i).padStart(2, "0")}`;
      const rowF = snap({ createdDaysAgo: 400, ticker: t, method: "forward-prediction", basePct: 10 });
      const rowL = snap({ createdDaysAgo: 400, ticker: t, method: "long-horizon", basePct: 10 });
      snapRows.push(rowF, rowL);
      pointRows.push({ ticker: t, dateKey: istKey(rowF.createdAt.getTime() + 360 * DAY), close: 110 });
    }
    const res = await GET();
    const body = await json(res);
    expect(body.leagueDm).toHaveLength(1);
    const pair = body.leagueDm[0];
    expect(pair.n).toBe(12);
    expect(pair.verdict).toBe("NO_SIGNIFICANT_DIFFERENCE");
    expect(pair.pValue).toBe(1);
    expect(pair.note).toContain("identical losses");
  });

  test("9 common rows → below DM_MIN_SAMPLES → leagueDm null (no pair qualifies)", async () => {
    snapRows = [];
    pointRows = [];
    for (let i = 0; i < 9; i++) {
      const t = `DM9${String(i).padStart(2, "0")}`;
      const rowF = snap({ createdDaysAgo: 400, ticker: t, method: "forward-prediction", basePct: 10 });
      const rowL = snap({ createdDaysAgo: 400, ticker: t, method: "long-horizon", basePct: 14 });
      snapRows.push(rowF, rowL);
      pointRows.push({ ticker: t, dateKey: istKey(rowF.createdAt.getTime() + 360 * DAY), close: 110 });
    }
    const res = await GET();
    const body = await json(res);
    expect(body.leagueDm).toBeNull();
  });
});

describe("GET /api/prediction-accuracy — v1.9.4 (R4-2d) the Grinold panel", () => {
  test("10 near-rank-aligned calls in one calendar year → IC 0.9879 (one transposition), breadth 10, expected IR = IC × √10", async () => {

    const callYear = new Date(NOW - 400 * DAY).getUTCFullYear();
    const jan15 = Date.UTC(callYear, 0, 15);
    snapRows = Array.from({ length: 10 }, (_, i) =>
      snap({ ticker: `GR${String(i).padStart(2, "0")}`, basePct: 4 + 2 * i, createdAt: new Date(jan15), dateKey: istKey(jan15) }),
    );
    pointRows = snapRows.map((s, i) => {
      const base = 4 + 2 * i;
      let realized = base / 2;
      if (i === 8) realized = 11;
      if (i === 9) realized = 10;
      return { ticker: s.ticker, dateKey: istKey(jan15 + 360 * DAY), close: 100 + realized };
    });
    const res = await GET();
    const body = await json(res);
    expect(body.grinold).not.toBeNull();
    expect(body.grinold.n).toBe(10);
    expect(body.grinold.ic).toBeCloseTo(0.9878787879, 9);
    expect(body.grinold.icCI).not.toBeNull();
    expect(body.grinold.icCI.lo).toBeGreaterThan(0);
    expect(body.grinold.icCI.note).toContain("excludes 0");
    expect(body.grinold.distinctYears).toBe(1);
    expect(body.grinold.breadth).toBeCloseTo(10, 9);
    expect(body.grinold.panel).not.toBeNull();
    expect(body.grinold.panel.ic).toBeCloseTo(0.9878787879, 9);
    expect(body.grinold.panel.breadth).toBeCloseTo(10, 9);
    expect(body.grinold.panel.expectedIr).toBeCloseTo(3.1239470219, 9);
    expect(body.grinold.panel.interpretation).toContain("IC 0.99");
    expect(body.grinold.panel.interpretation).toContain("institutional-grade");
  });

  test("4 scored calls in one year → breadth 4 < GRINOLD_MIN_BREADTH → panel null, the envelope still names n and the measured IC", async () => {
    const callYear = new Date(NOW - 400 * DAY).getUTCFullYear();
    const jan15 = Date.UTC(callYear, 0, 15);
    snapRows = Array.from({ length: 4 }, (_, i) =>
      snap({ ticker: `GR4${i}`, basePct: 4 + 2 * i, createdAt: new Date(jan15), dateKey: istKey(jan15) }),
    );
    pointRows = snapRows.map((s, i) => ({ ticker: s.ticker, dateKey: istKey(jan15 + 360 * DAY), close: 102 + i }));
    const res = await GET();
    const body = await json(res);
    expect(body.grinold).not.toBeNull();
    expect(body.grinold.n).toBe(4);
    expect(body.grinold.breadth).toBeCloseTo(4, 9);
    expect(body.grinold.panel).toBeNull();
  });

  test("nothing scored (a refused-only ledger) → grinold null and leagueDm null (no calls, no IC, no breadth)", async () => {
    snapRows = [snap({ createdDaysAgo: 400, ticker: "REF1", method: "forward-prediction-refused", driversJson: JSON.stringify({ reason: "no defensible growth base" }) })];
    pointRows = [];
    const res = await GET();
    const body = await json(res);
    expect(body.grinold).toBeNull();
    expect(body.leagueDm).toBeNull();
    expect(body.ledger.league).toHaveLength(0);
  });
});
