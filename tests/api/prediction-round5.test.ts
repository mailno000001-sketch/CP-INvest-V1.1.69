import { beforeEach, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";
import { seedMaturedRows } from "./prediction-snap-fixture";

interface SnapRow {
  id?: string;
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

interface FyRow {
  companyId: string;
  year: number;
  revenue: number | null;
  ebit: number | null;
  equity: number | null;
  totalDebt: number | null;
  eps: number | null;
  pat?: number | null;
}

const DAY = 86_400_000;
const TICKER = "TESTCO";

let snapRows: SnapRow[] = [];
let snapSeq = 0;
let fyRows: FyRow[] = [];
let companyRows: Array<{ id: string; ticker: string; sector: string; marketCapCr: number | null }> = [];
let liveRow: { ticker: string; name: string; sector: string | null; price: number | null; pe: number | null; marketCapCr: number | null } | null = null;
let researchRow: { ticker: string; divYieldPct: number | null } | null = null;
let companyMcapCr: number | null = 10000;
let priceRows: Array<{ ticker: string; dateKey: string; close: number; volume: number | null }> = [];
let earningsDateRow: { expectedDate: Date } | null = null;
let sastRows: Array<{ ticker: string; type: string; valueCr: number | null; occurredAt: Date; title: string; id: string; sourceUrl: string | null; person: string }> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

let snapFindManyThrows = false;

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ??
      (where.ticker === TICKER
        ? {
            id: "c-target",
            ticker: TICKER,
            name: "Test Company",
            sector: "Consumer",
            price: 500,
            marketCapCr: companyMcapCr,
            financials: fyRows.filter((r) => r.companyId === "c-target").map((r) => ({ ...r })),
          }
        : null),
    findMany: async () => companyRows.map((c) => ({ ...c })),
  },
  liveStock: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      liveRow && liveRow.ticker === where.ticker ? { ...liveRow } : null,
  },
  researchResult: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      researchRow && researchRow.ticker === where.ticker ? { ...researchRow } : null,
  },
  orderWin: { findMany: async () => [] },
  scoreSnapshotRow: { findFirst: async () => null },
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === where.key) ?? null,
  },
  stockPricePoint: {

    findMany: async ({
      where,
      orderBy,
      take,
    }: {
      where?: { ticker?: string; dateKey?: { gte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
    }) => {
      let rows = priceRows.filter((p) => (where?.ticker ? p.ticker === where.ticker : true));
      const gte = where?.dateKey?.gte;
      if (gte) rows = rows.filter((p) => p.dateKey >= gte);
      rows = [...rows].sort((a, b) =>
        orderBy?.dateKey === "asc" ? a.dateKey.localeCompare(b.dateKey) : b.dateKey.localeCompare(a.dateKey),
      );
      if (take != null) rows = rows.slice(0, take);
      return rows.map((r) => ({ ...r }));
    },
  },
  sastTrade: {
    findMany: async ({
      where,
    }: {
      where?: { ticker?: string; occurredAt?: { gte?: Date } };
    }) =>
      sastRows
        .filter((r) => (where?.ticker ? r.ticker === where.ticker : true))
        .filter((r) => (where?.occurredAt?.gte ? r.occurredAt.getTime() >= where.occurredAt.gte.getTime() : true))
        .map((r) => ({ ...r })),
  },
  corporateActionRow: { findMany: async () => [] },
  analystEstimateSnapshot: { findMany: async () => [] },
  marketFlowDay: { findMany: async () => [] },
  marketIndicatorPoint: { findMany: async () => [] },
  surveillanceFlag: { findMany: async () => [] },
  shareholdingSnapshot: { findMany: async () => [] },
  creditRatingSnapshot: { findFirst: async () => null },
  earningsDate: {
    findFirst: async () => (earningsDateRow ? { expectedDate: earningsDateRow.expectedDate } : null),
  },
  sentimentSnapshot: { findFirst: async () => null },
  mutualFund: { findFirst: async () => null },
  financialYear: {
    findMany: async () => fyRows.map((r) => ({ ...r })),
  },
  predictionSnapshot: {

    findMany: async ({
      where,
      orderBy,
      take,
    }: {
      where?: { ticker?: string; method?: string; basePct?: { not: null } };
      orderBy?: { createdAt?: "asc" | "desc" };
      take?: number;
    }) => {
      if (snapFindManyThrows) throw new Error("ledger unreadable (test)");
      let rows = snapRows.filter(
        (r) =>
          (!where?.ticker || r.ticker === where.ticker) &&
          (!where?.method || r.method === where.method) &&
          (where?.basePct ? r.basePct !== null : true),
      );
      rows = [...rows].sort((a, b) =>
        orderBy?.createdAt === "desc"
          ? b.createdAt.getTime() - a.createdAt.getTime()
          : a.createdAt.getTime() - b.createdAt.getTime(),
      );
      if (take != null) rows = rows.slice(0, take);
      return rows.map((r) => ({ ...r }));
    },
    findFirst: async ({
      where,
    }: {
      where: { ticker: string; method: string; dateKey?: { lt?: string } };
    }) => {
      let rows = snapRows.filter((r) => r.ticker === where.ticker && r.method === where.method);
      const lt = where.dateKey?.lt;
      if (lt) rows = rows.filter((r) => r.dateKey < lt);
      rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt.getTime() - a.createdAt.getTime());
      return rows[0] ? { ...rows[0] } : null;
    },
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { ticker_dateKey_method: { ticker: string; dateKey: string; method: string } };
      create: Partial<SnapRow>;
      update: Partial<SnapRow>;
    }) => {
      const k = where.ticker_dateKey_method;
      const existing = snapRows.find(
        (r) => r.ticker === k.ticker && r.dateKey === k.dateKey && r.method === k.method,
      );
      if (existing) {
        Object.assign(existing, { ...update });
        return existing;
      }
      const row: SnapRow = {
        ticker: k.ticker,
        dateKey: k.dateKey,
        createdAt: new Date(),
        priceAtPrediction: null,
        horizonMonths: 12,
        basePct: null,
        bearPct: null,
        bullPct: null,
        confidence: "MEDIUM",
        method: k.method,
        driversJson: "{}",
        ...create,
      } as SnapRow;
      row.id = `snap-${++snapSeq}`;
      snapRows.push(row);
      return row;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const breaker = (ruleId: string, name: string, status: string, current: string, formula: string) => ({
  ruleId, name, formula, threshold: "threshold text", current, currentValue: null, status,
  why: "why text", dataPeriod: "FY2025",
});

const makeDetail = (): unknown => ({
  profile: { id: "c-target", ticker: TICKER, name: "Test Company", sector: "Consumer", marketCapCr: 10000, price: 500 },
  growth: { patCagr5y: 11, revenueCagr5y: 10, latestRevenue: 1000, profitableYears: 9, totalYears: 9, notes: [] },
  computed: [{ rocePct: 20 }],
  financials: [
    { fiscalYear: "FY2025", year: 2025, eps: 50, dividendPerShare: 10 },
    { fiscalYear: "FY2024", year: 2024, eps: 45, dividendPerShare: 9 },
  ],
  intelligentInvestor: { total: 70 },
  businessQuality: { total: 65 },
  investorRules: { combinedScore: 72, rows: [] },
  scoringHonesty: null,
  thesisBreakers: {
    breakers: [
      breaker("TB-1", "ROCE floor", "NOT TRIGGERED", "20%", "ROCE (latest) — trigger below 12%, watch below 15%"),
      breaker("TB-2", "Revenue growth floor", "TRIGGERED", "4%", "3Y revenue CAGR — trigger below 6%, watch below 10%"),
      breaker("TB-3", "Cash conversion floor", "WATCH", "0.7×", "3Y average CFO ÷ PAT — trigger below 0.6, watch below 0.8"),
    ],
    triggered: 1,
    watch: 1,
    summary: "1 breaker TRIGGERED.",
  },
});

let detailByTicker: Record<string, unknown> = {};

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=prediction-round5-api-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => [],
  getStockDetail: async (idOrTicker: string) => detailByTicker[idOrTicker] ?? null,
  getSectorCtxBySector: async () => ({ pe: 25 }),
}));

const PI_PATH = require.resolve("@/lib/prediction-inputs");
const realPredictionInputs = await import(PI_PATH + "?iso=prediction-round5-api-test");
mock.module("@/lib/prediction-inputs", () => realPredictionInputs);
if (require.cache[PI_PATH]) delete require.cache[PI_PATH];

const MFT_PATH = require.resolve("@/lib/market-data/mutual-fund-tracker");
const realMutualFundTracker = await import(MFT_PATH + "?iso=prediction-round5-api-test");
mock.module("@/lib/market-data/mutual-fund-tracker", () => realMutualFundTracker);
if (require.cache[MFT_PATH]) delete require.cache[MFT_PATH];
const FPC_PATH = require.resolve("@/lib/fund-projection-compute");
const realFundProjectionCompute = await import(FPC_PATH + "?iso=prediction-round5-api-test");
mock.module("@/lib/fund-projection-compute", () => realFundProjectionCompute);
if (require.cache[FPC_PATH]) delete require.cache[FPC_PATH];

const AC_PATH = require.resolve("@/lib/analogue-compute");
const realAnalogueCompute = await import(AC_PATH + "?iso=prediction-round5-api-test");
mock.module("@/lib/analogue-compute", () => realAnalogueCompute);
if (require.cache[AC_PATH]) delete require.cache[AC_PATH];

const ROUTE_PATH = require.resolve("../../src/app/api/prediction/route");
const { GET } = (await import(ROUTE_PATH + "?iso=prediction-round5-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

beforeEach(() => {
  snapRows = [];
  snapSeq = 0;
  fyRows = [];
  companyRows = [];
  researchRow = null;
  detailByTicker = {};
  liveRow = { ticker: TICKER, name: "Test Company", sector: "Consumer", price: 500, pe: 20, marketCapCr: 10000 };
  companyMcapCr = 10000;
  priceRows = [];
  earningsDateRow = null;
  sastRows = [];
  appSettingRows = [];
  snapFindManyThrows = false;
});

const seedUsable = () => {
  detailByTicker[TICKER] = makeDetail();
  researchRow = { ticker: TICKER, divYieldPct: 1.5 };
};

const seedMaturedPairs = (n: number, daysBack = 400) =>
  seedMaturedRows(snapRows, priceRows, n, { ticker: TICKER, daysBack, idPrefix: "snap-matured-r5" });

describe("GET /api/prediction — the split-conformal band echo (v1.9.5 R5-2b)", () => {
  test("40 matured pairs → the 80% distribution-free band rides the recalibrated 12-month call (all hand-derived)", async () => {
    seedUsable();
    seedMaturedPairs(40);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));

    const cb = d.conformalBand;
    expect(cb).not.toBeNull();
    expect(cb.halfWidth).toBeCloseTo(23, 10);
    expect(cb.epsilon).toBe(0.2);
    expect(cb.nCalibration).toBe(40);
    expect(cb.quantileRank).toBe(33);

    expect(d.prediction.months[11].basePct).toBeCloseTo(27.92, 8);
    expect(cb.lower).toBeCloseTo(27.92 - 23, 8);
    expect(cb.upper).toBeCloseTo(27.92 + 23, 8);
    expect(cb.note).toContain("distribution-free");
  });

  test("29 matured pairs → below the engine's 30-pair floor → conformalBand null (never a fabricated band)", async () => {
    seedUsable();
    seedMaturedPairs(29);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.conformalBand).toBeNull();

    expect(d.recalibration.used).toBe(true);
  });

  test("no matured rows → conformalBand null AND recalibration used=false (both floors honest)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.conformalBand).toBeNull();
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
  });
});

const seedCrowdLeg = (method: string, point: number, daysBack = 10) => {
  const createdAt = new Date(Date.now() - daysBack * DAY);
  snapRows.push({
    id: `snap-crowd-${method}`,
    ticker: TICKER,
    createdAt,
    dateKey: istDateKey(createdAt.getTime()),
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: point,
    bearPct: null,
    bullPct: null,
    confidence: "MEDIUM",
    method,
    driversJson: "{}",
  });
};

describe("GET /api/prediction — the model disagreement block (v1.9.5 R5-2b)", () => {
  test("one method only → below the 3-method floor → disagreement null", async () => {
    seedUsable();
    seedMaturedPairs(40);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.disagreement).toBeNull();

    expect(d.prediction.months[11].basePct).toBeCloseTo(27.92, 8);
  });

  test("two methods → still below the 3-method floor → null", async () => {
    seedUsable();
    seedMaturedPairs(40);
    seedCrowdLeg("kalman-consensus", 12);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.disagreement).toBeNull();
  });

  test("three methods → the crowd pins (hand-derived) AND the multiplier never moves the drift", async () => {
    seedUsable();
    seedMaturedPairs(40);
    seedCrowdLeg("kalman-consensus", 12);
    seedCrowdLeg("ou-mean-reversion", 14);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));

    const dis = d.disagreement;
    expect(dis).not.toBeNull();
    expect(dis.methodCount).toBe(3);

    const sFwd = Math.sqrt((40 * 1599) / (12 * 39));
    const crossSigma = Math.sqrt((98.93627 + 35.68067 + 15.78738) / 2);
    expect(dis.spread).toBeCloseTo(15.92, 8);
    expect(dis.meanPoint).toBeCloseTo(53.92 / 3, 8);
    expect(dis.crossSigma).toBeCloseTo(crossSigma, 5);

    expect(dis.disagreementIndex).toBeCloseTo(crossSigma / sFwd, 5);
    expect(dis.uncertaintyMultiplier).toBeCloseTo(1 + 0.5 * (crossSigma / sFwd), 5);

    expect(dis.note).toContain("1 of 3");

    expect(d.prediction.months[11].basePct).toBeCloseTo(27.92, 8);
    expect(d.prediction.usable).toBe(true);

    expect(d.conformalBand).not.toBeNull();
    expect(d.conformalBand.halfWidth).toBeCloseTo(23, 10);
  });

  test("a ledger read failure → disagreement null, the prediction still ships (never-fatal guard)", async () => {
    seedUsable();
    seedMaturedPairs(40);
    seedCrowdLeg("kalman-consensus", 12);
    seedCrowdLeg("ou-mean-reversion", 14);
    snapFindManyThrows = true;
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(true);
    expect(d.disagreement).toBeNull();
    expect(d.conformalBand).toBeNull();
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
  });
});
