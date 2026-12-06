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
  require.resolve("../../src/lib/analytics-service") + "?iso=prediction-round4-api-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => [],
  getStockDetail: async (idOrTicker: string) => detailByTicker[idOrTicker] ?? null,
  getSectorCtxBySector: async () => ({ pe: 25 }),
}));

const PI_PATH = require.resolve("@/lib/prediction-inputs");
const realPredictionInputs = await import(PI_PATH + "?iso=prediction-round4-api-test");
mock.module("@/lib/prediction-inputs", () => realPredictionInputs);
if (require.cache[PI_PATH]) delete require.cache[PI_PATH];

const MFT_PATH = require.resolve("@/lib/market-data/mutual-fund-tracker");
const realMutualFundTracker = await import(MFT_PATH + "?iso=prediction-round4-api-test");
mock.module("@/lib/market-data/mutual-fund-tracker", () => realMutualFundTracker);
if (require.cache[MFT_PATH]) delete require.cache[MFT_PATH];
const FPC_PATH = require.resolve("@/lib/fund-projection-compute");
const realFundProjectionCompute = await import(FPC_PATH + "?iso=prediction-round4-api-test");
mock.module("@/lib/fund-projection-compute", () => realFundProjectionCompute);
if (require.cache[FPC_PATH]) delete require.cache[FPC_PATH];

const AC_PATH = require.resolve("@/lib/analogue-compute");
const realAnalogueCompute = await import(AC_PATH + "?iso=prediction-round4-api-test");
mock.module("@/lib/analogue-compute", () => realAnalogueCompute);
if (require.cache[AC_PATH]) delete require.cache[AC_PATH];

const ROUTE_PATH = require.resolve("../../src/app/api/prediction/route");
const { GET, POST } = (await import(ROUTE_PATH + "?iso=prediction-round4-api-test")) as {
  GET: (request: Request) => Promise<Response>;
  POST: (request: Request, init?: unknown) => Promise<Response>;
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

const seedMatured = (n: number, daysBack = 400) =>
  seedMaturedRows(snapRows, priceRows, n, { ticker: TICKER, daysBack });

describe("GET /api/prediction — the isotonic recalibration echo (v1.9.4 R4-2b)", () => {
  test("no matured rows → used=false, null map, and the plain engine call (no isotonicRecalibration key)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
    expect(d.prediction.isotonicRecalibration).toBeUndefined();
    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(10.6, 10);
    expect(d.prediction.months[11].basePct).toBeCloseTo(28.4, 8);
    expect(d.rawInput.isotonicRecalibration).toBeUndefined();
  });

  test("24 matured pairs → still below the 25-pair floor → used=false (pavaIsotonic's own floor holds at the route)", async () => {
    seedUsable();
    seedMatured(24);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration.used).toBe(false);
    expect(d.recalibration.n).toBe(24);
    expect(d.recalibration.knots).toBeNull();
    expect(d.recalibration.values).toBeNull();
    expect(d.prediction.isotonicRecalibration).toBeUndefined();
    expect(d.prediction.months[11].basePct).toBeCloseTo(28.4, 8);
  });

  test("25 matured pairs → used=true with the hand-derived PAVA map and the calibrated call", async () => {
    seedUsable();
    seedMatured(25);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));

    expect(d.recalibration.used).toBe(true);
    expect(d.recalibration.n).toBe(25);
    expect(d.recalibration.knots).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);

    expect(d.recalibration.values).toHaveLength(25);
    const w = 25 / 35;
    d.recalibration.values.forEach((v: number, i: number) => {
      expect(v).toBeCloseTo((1 - w) * (i + 1) + w * 10, 10);
    });

    const echo = d.prediction.isotonicRecalibration;
    expect(echo).not.toBeNull();
    expect(echo.n).toBe(25);
    expect(echo.rawPct).toBeCloseTo(10.6, 10);
    expect(echo.calibratedPct).toBeCloseTo(71.2 / 7, 10);
    expect(echo.adjustmentPct).toBeCloseTo(-3 / 7, 10);
    expect(echo.calibratedPct - echo.rawPct).toBeCloseTo(echo.adjustmentPct, 10);

    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(71.2 / 7, 10);
    expect(d.prediction.months[11].basePct).toBeCloseTo(28.4 - 3 / 7, 8);
    const stored = snapRows.find((r) => r.method === "forward-prediction" && r.dateKey === istDateKey(Date.now()));
    expect(stored?.basePct).toBeCloseTo(28.4 - 3 / 7, 8);

    expect(d.rawInput.isotonicRecalibration).toEqual({ knots: d.recalibration.knots, values: d.recalibration.values, n: 25 });
  });

  test("immature rows never pair (the 12m checkpoint gate) — 25 rows 100 days old → used=false, n=0", async () => {
    seedUsable();
    seedMatured(25, 100);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
    expect(d.prediction.isotonicRecalibration).toBeUndefined();
  });

  test("matured rows but NO stored close in the window → no realized leg → used=false, n=0 (never guessed)", async () => {
    seedUsable();
    seedMatured(25);
    priceRows = [];
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
  });

  test("an unreadable ledger degrades to used=false and the prediction still ships (the never-break guard)", async () => {
    seedUsable();
    seedMatured(25);
    snapFindManyThrows = true;
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration).toEqual({ used: false, n: 0, knots: null, values: null });
    expect(d.prediction.usable).toBe(true);
    expect(d.prediction.months[11].basePct).toBeCloseTo(28.4, 8);
  });

  test("what-if scenarios and refusals never feed the fit (method isolation — only the engine's own calls pair)", async () => {
    seedUsable();

    seedMatured(24);
    const createdAt = new Date(Date.now() - 400 * DAY);
    snapRows.push(
      {
        ticker: TICKER, createdAt, dateKey: istDateKey(createdAt.getTime()),
        priceAtPrediction: 100, horizonMonths: 12, basePct: 99, bearPct: null, bullPct: null,
        confidence: "MEDIUM", method: "what-if-saved", driversJson: "{}",
      },
      {
        ticker: TICKER, createdAt, dateKey: istDateKey(createdAt.getTime()),
        priceAtPrediction: null, horizonMonths: 12, basePct: null, bearPct: null, bullPct: null,
        confidence: "REFUSED", method: "forward-prediction-refused", driversJson: "{}",
      },
    );
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.recalibration.used).toBe(false);
    expect(d.recalibration.n).toBe(24);
  });
});

describe("GET /api/prediction — the sensitivity tornado (v1.9.4 R4-2b)", () => {
  test("the seedUsable fixture: 4 present drivers, ranked P/E > growth > II > quality with hand-derived deltas", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const t = d.sensitivity;
    expect(t).not.toBeNull();
    expect(t.baseResult).toBe(d.prediction.months[11].basePct);
    expect(t.baseResult).toBeCloseTo(28.4, 8);
    expect(t.rows.map((r: { label: string }) => r.label)).toEqual([
      "P/E vs sector gap — P/E ±15%",
      "Realized growth base ±20%",
      "Defensive Strength score ±10",
      "Business quality score ±10",
    ]);

    const pe = t.rows[0];
    expect(pe.deltaLow).toBeCloseTo(0, 10);
    expect(pe.deltaHigh).toBeCloseTo(-176 / 23, 10);
    expect(pe.maxAbsDelta).toBeCloseTo(176 / 23, 10);
    const growth = t.rows[1];
    expect(growth.deltaLow).toBeCloseTo(-1.32, 10);
    expect(growth.deltaHigh).toBeCloseTo(1.32, 10);
    const ii = t.rows[2];
    expect(ii.deltaLow).toBeCloseTo(-1.2, 10);
    expect(ii.deltaHigh).toBeCloseTo(1.2, 10);
    const quality = t.rows[3];
    expect(quality.deltaLow).toBeCloseTo(-0.8, 10);
    expect(quality.deltaHigh).toBeCloseTo(0.8, 10);

    const total = 176 / 23 + 1.32 + 1.2 + 0.8;
    expect(t.totalAbsDelta).toBeCloseTo(total, 10);
    for (const r of t.rows) {
      expect(r.shareOfTotalPct).toBeCloseTo((r.maxAbsDelta / total) * 100, 8);
    }
    expect(t.rows[t.rows.length - 1].cumulativeSharePct).toBeCloseTo(100, 8);

    expect(t.drivers80Pct).toEqual(["P/E vs sector gap — P/E ±15%", "Realized growth base ±20%"]);

    expect(t.elasticityNotes).toHaveLength(4);
    expect(t.droppedRows).toEqual([]);
  });

  test("an absent driver gets no row (no P/E → no valuation row, no valuation term)", async () => {
    seedUsable();
    liveRow = { ...liveRow!, pe: null };
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const t = d.sensitivity;
    expect(t).not.toBeNull();
    expect(t.rows).toHaveLength(3);
    expect(t.rows.some((r: { label: string }) => r.label.includes("P/E"))).toBe(false);
    expect(t.baseResult).toBeCloseTo(16.4, 8);
  });

  test("a refused base prediction → sensitivity null (nothing to attribute movement to)", async () => {

    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(false);
    expect(d.sensitivity).toBeNull();
  });

  test("the tornado rides the CALIBRATED engine: with the 25-pair map the growth deltas compress ×(2/7)", async () => {
    seedUsable();
    seedMatured(25);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const t = d.sensitivity;
    expect(t).not.toBeNull();
    expect(t.baseResult).toBeCloseTo(28.4 - 3 / 7, 8);
    expect(t.rows.map((r: { label: string }) => r.label)).toEqual([
      "P/E vs sector gap — P/E ±15%",
      "Defensive Strength score ±10",
      "Business quality score ±10",
      "Realized growth base ±20%",
    ]);

    const growth = t.rows[3];
    expect(growth.deltaLow).toBeCloseTo(-2.64 / 7, 10);
    expect(growth.deltaHigh).toBeCloseTo(2.64 / 7, 10);

    expect(t.rows[0].maxAbsDelta).toBeCloseTo(176 / 23, 10);
    expect(t.rows[1].maxAbsDelta).toBeCloseTo(1.2, 10);
    expect(t.rows[2].maxAbsDelta).toBeCloseTo(0.8, 10);

    expect(t.drivers80Pct).toEqual(["P/E vs sector gap — P/E ±15%", "Defensive Strength score ±10"]);
  });
});

describe("POST /api/prediction { action: \"save-what-if\" } under the recalibration (v1.9.4 R4-2b)", () => {
  test("a growth override WINS over the map (the user's scenario is never silently re-written)", async () => {
    seedUsable();
    seedMatured(25);
    const d = await json(
      await POST(
        new Request("http://localhost/api/prediction", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save-what-if", ticker: TICKER, growthPct: 15 }),
        }),
      ),
    );
    expect(d.saved).toBe(true);
    expect(d.prediction.isotonicRecalibration).toBeUndefined();
    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(15, 10);
  });

  test("an exit-P/E-only save keeps the engine's calibrated base (one truth with the dialog's recompute)", async () => {
    seedUsable();
    seedMatured(25);
    const d = await json(
      await POST(
        new Request("http://localhost/api/prediction", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save-what-if", ticker: TICKER, exitPe: 22 }),
        }),
      ),
    );
    expect(d.saved).toBe(true);
    const echo = d.prediction.isotonicRecalibration;
    expect(echo).not.toBeNull();
    expect(echo.rawPct).toBeCloseTo(10.6, 10);
    expect(echo.adjustmentPct).toBeCloseTo(-3 / 7, 10);
    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(71.2 / 7, 10);
  });
});
