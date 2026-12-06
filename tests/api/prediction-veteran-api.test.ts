import { beforeEach, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";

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
      where?: { ticker?: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
    }) => {
      let rows = priceRows.filter((p) => (where?.ticker ? p.ticker === where.ticker : true));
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
  require.resolve("../../src/lib/analytics-service") + "?iso=prediction-veteran-api-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => [],
  getStockDetail: async (idOrTicker: string) => detailByTicker[idOrTicker] ?? null,
  getSectorCtxBySector: async () => ({ pe: 25 }),
}));

const PI_PATH = require.resolve("@/lib/prediction-inputs");
const realPredictionInputs = await import(PI_PATH + "?iso=prediction-veteran-api-test");
mock.module("@/lib/prediction-inputs", () => realPredictionInputs);
if (require.cache[PI_PATH]) delete require.cache[PI_PATH];

const MFT_PATH = require.resolve("@/lib/market-data/mutual-fund-tracker");
const realMutualFundTracker = await import(MFT_PATH + "?iso=prediction-veteran-api-test");
mock.module("@/lib/market-data/mutual-fund-tracker", () => realMutualFundTracker);
if (require.cache[MFT_PATH]) delete require.cache[MFT_PATH];

const FPC_PATH = require.resolve("@/lib/fund-projection-compute");
const realFundProjectionCompute = await import(FPC_PATH + "?iso=prediction-veteran-api-test");
mock.module("@/lib/fund-projection-compute", () => realFundProjectionCompute);
if (require.cache[FPC_PATH]) delete require.cache[FPC_PATH];

const AC_PATH = require.resolve("@/lib/analogue-compute");
const realAnalogueCompute = await import(AC_PATH + "?iso=prediction-veteran-api-test");
mock.module("@/lib/analogue-compute", () => realAnalogueCompute);
if (require.cache[AC_PATH]) delete require.cache[AC_PATH];

const ROUTE_PATH = require.resolve("../../src/app/api/prediction/route");
const { GET, POST } = (await import(ROUTE_PATH + "?iso=prediction-veteran-api-test")) as {
  GET: (request: Request) => Promise<Response>;
  POST: (request: Request, init?: unknown) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();
const istKeyDaysAgo = (days: number): string => istDateKey(Date.now() - days * DAY);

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
});

const seedUsable = () => {
  detailByTicker[TICKER] = makeDetail();
  researchRow = { ticker: TICKER, divYieldPct: 1.5 };
};

describe("GET /api/prediction?ticker — rawInput + tripwires + lastDiff echo", () => {
  test("rawInput is the FULL engine input verbatim (growth, P/E, scores — the client what-if base)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(true);
    expect(d.rawInput.ticker).toBe(TICKER);
    expect(d.rawInput.earningsCagrPct).toBe(11);
    expect(d.rawInput.revenueCagrPct).toBe(10);
    expect(d.rawInput.pe).toBe(20);
    expect(d.rawInput.sectorMedianPe).toBe(25);
    expect(d.rawInput.iiScore).toBe(70);
    expect(d.rawInput.investorConsensusScore).toBe(72);
    expect(d.rawInput.driverOverrides).toBeUndefined();
  });

  test("tripwires echoes detail.thesisBreakers verbatim (the fired TB-2 rides along)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.tripwires).not.toBeNull();
    expect(d.tripwires.triggered).toBe(1);
    expect(d.tripwires.watch).toBe(1);
    expect(d.tripwires.breakers.some((b: { ruleId: string; status: string }) => b.ruleId === "TB-2" && b.status === "TRIGGERED")).toBe(true);
  });

  test("a usable prediction persists method forward-prediction with the driver echo (momentumScore included)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const row = snapRows.find((r) => r.method === "forward-prediction");
    expect(row).toBeDefined();
    expect(["HIGH", "MEDIUM", "LOW"]).toContain(row!.confidence);
    expect(row!.confidence).toBe(d.prediction.confidence);
    const drivers = JSON.parse(row!.driversJson);
    expect(drivers.earningsCagrPct).toBe(11);
    expect(drivers.pe).toBe(20);
    expect(drivers.investorConsensusScore).toBe(72);
    expect("momentumScore" in drivers).toBe(true);
    expect(row!.basePct).not.toBeNull();
  });

  test("no previous day → lastDiff null (the first stored prediction is a baseline)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.lastDiff).toBeNull();
  });

  test("a previous stored day → lastDiff quotes the moved driver in plain English", async () => {
    seedUsable();
    const prevKey = istKeyDaysAgo(5);
    snapRows.push({
      id: "snap-prev",
      ticker: TICKER,
      createdAt: new Date(Date.now() - 5 * DAY),
      dateKey: prevKey,
      priceAtPrediction: 480,
      horizonMonths: 12,
      basePct: 25,
      bearPct: 8,
      bullPct: 40,
      confidence: "HIGH",
      method: "forward-prediction",
      driversJson: JSON.stringify({ earningsCagrPct: 14, pe: 20, iiScore: 70 }),
    });
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.lastDiff).not.toBeNull();
    expect(d.lastDiff.lines).toContain("earnings CAGR 14% → 11%");
    expect(d.lastDiff.summary).toContain(`What changed since ${prevKey}`);
  });

  test("a REFUSED row from an earlier day never feeds the diff chain (method isolation)", async () => {
    seedUsable();
    snapRows.push({
      ticker: TICKER,
      createdAt: new Date(Date.now() - 5 * DAY),
      dateKey: istKeyDaysAgo(5),
      priceAtPrediction: null,
      horizonMonths: 12,
      basePct: null,
      bearPct: null,
      bullPct: null,
      confidence: "REFUSED",
      method: "forward-prediction-refused",
      driversJson: "{}",
    } as SnapRow);
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.lastDiff).toBeNull();
  });
});

describe("GET /api/prediction?ticker — refusals are counted, never hidden (B6)", () => {
  test("no growth inputs at all → usable=false AND a persisted forward-prediction-refused row", async () => {

    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(false);
    expect(d.prediction.insufficientReason).toContain("never fabricated");
    const row = snapRows.find((r) => r.method === "forward-prediction-refused");
    expect(row).toBeDefined();
    expect(row!.confidence).toBe("REFUSED");
    expect(row!.basePct).toBeNull();
    expect(row!.bearPct).toBeNull();
    expect(row!.bullPct).toBeNull();
    const drivers = JSON.parse(row!.driversJson);
    expect(drivers.ticker).toBe(TICKER);
    expect(drivers.reason).toContain("never fabricated");
  });

  test("a re-run the same day updates the refusal row (idempotent per IST day, no dupes)", async () => {
    await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const refused = snapRows.filter((r) => r.method === "forward-prediction-refused");
    expect(refused).toHaveLength(1);
  });
});

describe("GET /api/prediction?ticker&mode=long — the 3–20-year projection + analogue study", () => {

  const seedAnalogues = () => {
    for (let c = 0; c < 5; c++) {
      const id = `c-analog-${c}`;
      companyRows.push({ id, ticker: `ANALOG${c}`, sector: "Consumer", marketCapCr: 10000 });
      for (let i = 0; i < 10; i++) {
        fyRows.push({
          companyId: id,
          year: 2010 + i,
          revenue: 100 * Math.pow(1.1, i),
          ebit: 20,
          equity: 100,
          totalDebt: 0,
          eps: 10 * Math.pow(1.1, Math.max(0, i - 5)),
        });
      }
    }
  };

  test("returns longProjection + analogue and persists method long-horizon (60-month horizon, the 5y TR CAGRs)", async () => {
    seedUsable();
    seedAnalogues();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}&mode=long`)));
    expect(d.longProjection).toBeDefined();
    expect(d.longProjection.usable).toBe(true);
    expect(d.longProjection.horizons.map((h: { years: number }) => h.years)).toEqual([3, 5, 10, 15, 20]);

    expect(d.analogue.result.n).toBe(5);
    expect(d.analogue.result.medianForwardEpsCagrPct).toBeCloseTo(10, 5);
    expect(d.longProjection.baseGrowthPct).toBeCloseTo(10, 5);

    const row = snapRows.find((r) => r.method === "long-horizon");
    expect(row).toBeDefined();
    expect(row!.horizonMonths).toBe(60);
    const h5 = d.longProjection.horizons.find((h: { years: number }) => h.years === 5);
    expect(row!.basePct).toBeCloseTo(h5.totalReturnCagrBasePct, 6);
    expect(row!.bearPct).toBeCloseTo(h5.totalReturnCagrBearPct, 6);
    expect(row!.bullPct).toBeCloseTo(h5.totalReturnCagrBullPct, 6);
    const drivers = JSON.parse(row!.driversJson);
    expect(drivers.growthBase).toBeCloseTo(10, 5);
    expect(drivers.analogueN).toBe(5);
  });

  test("no analogue candidates anywhere → the honest n=0 study, the projection still runs on the blend", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}&mode=long`)));
    expect(d.analogue.result.n).toBe(0);
    expect(d.longProjection.usable).toBe(true);

    expect(d.longProjection.baseGrowthPct).toBeCloseTo(10.6, 5);
  });
});

describe("POST /api/prediction { action: \"save-what-if\" } — the scenario ledger", () => {
  const post = (body: unknown) =>
    POST(new Request("http://localhost/api/prediction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));

  test("growth + exit-P/E overrides → saved scenario persisted as what-if-saved, labelled, never the engine's row", async () => {
    seedUsable();
    const d = await json(await post({ action: "save-what-if", ticker: TICKER, growthPct: 20, exitPe: 15 }));
    expect(d.saved).toBe(true);
    expect(d.prediction.usable).toBe(true);
    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(20, 9);
    const row = snapRows.find((r) => r.method === "what-if-saved");
    expect(row).toBeDefined();
    expect(row!.basePct).not.toBeNull();
    const drivers = JSON.parse(row!.driversJson);
    expect(drivers.growthPct).toBe(20);
    expect(drivers.exitPe).toBe(15);
    expect(drivers.label).toBe("manual what-if scenario");

    expect(snapRows.find((r) => r.method === "forward-prediction")).toBeUndefined();
  });

  test("no overrides at all → honest 400 (a what-if with no assumption is just the engine's call)", async () => {
    seedUsable();
    const res = await post({ action: "save-what-if", ticker: TICKER, growthPct: null, exitPe: null });
    expect(res.status).toBe(400);
    expect(snapRows).toHaveLength(0);
  });

  test("missing ticker → honest 400", async () => {
    const res = await post({ action: "save-what-if", growthPct: 20 });
    expect(res.status).toBe(400);
  });

  test("an exit-P/E-only override cannot rescue a no-growth-basis stock → saved=false with the reason, nothing persisted", async () => {

    const d = await json(await post({ action: "save-what-if", ticker: TICKER, exitPe: 15 }));
    expect(d.saved).toBe(false);
    expect(d.reason).toBeTruthy();
    expect(snapRows.find((r) => r.method === "what-if-saved")).toBeUndefined();
  });

  test("a growth override alone IS a stated basis — the user's scenario saves (clearly labelled)", async () => {
    const d = await json(await post({ action: "save-what-if", ticker: TICKER, growthPct: 12 }));
    expect(d.saved).toBe(true);
    expect(d.prediction.fundamentalsRatePct).toBeCloseTo(12, 9);
    const drivers = JSON.parse(snapRows.find((r) => r.method === "what-if-saved")!.driversJson);
    expect(drivers.label).toBe("manual what-if scenario");
  });

  test("the fund POST contract still works (unknown fund → 404, unchanged shape)", async () => {
    const res = await post({ fund: "no-such-fund", mode: "long" });
    expect(res.status).toBe(404);
  });

  test("a nonsense POST body → honest 400 naming the two accepted shapes", async () => {
    const res = await post({ nothing: true });
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("save-what-if");
  });
});

describe("GET /api/prediction?ticker — the prediction-protection layer (10-a)", () => {

  const seedProtection = () => {
    detailByTicker[TICKER] = {
      ...(makeDetail() as Record<string, unknown>),
      scoringHonesty: {
        confidenceGrade: "C",
        disagreement: { verdict: "HARD TO JUDGE", scored: 5, spread: 45, stdev: 22, why: "fixture" },
      },
      thesisBreakers: {
        breakers: [
          breaker("TB-1", "ROCE floor", "NOT TRIGGERED", "20%", "ROCE (latest) — trigger below 12%, watch below 15%"),
          breaker("TB-2", "Revenue growth floor", "TRIGGERED", "4%", "3Y revenue CAGR — trigger below 6%, watch below 10%"),
          breaker("TB-6", "Promoter pledge ceiling", "TRIGGERED", "31%", "Pledge (% of promoter holding) — trigger above 20%, watch above 5%"),
        ],
        triggered: 2,
        watch: 0,
        summary: "2 breakers TRIGGERED.",
      },
    };

    for (let i = 0; i < 5; i++) {
      const pat = [100, 120, 90, 150, 130][i];
      fyRows.push({
        companyId: "c-target",
        year: 2021 + i,
        revenue: 1000 + i * 50,
        ebit: 200,
        equity: 800,
        totalDebt: 100,
        eps: 10 + i,
        pat,
      });
    }

    for (let i = 0; i < 90; i++) {
      priceRows.push({
        ticker: "NIFTYBEES",
        dateKey: `2026-07-${String((i % 30) + 1).padStart(2, "0")}-A${i}`,
        close: i % 2 === 0 ? 100 : 110,
        volume: null,
      });
    }

    companyMcapCr = 3000;
    for (let i = 0; i < 25; i++) {
      priceRows.push({
        ticker: TICKER,
        dateKey: `2026-07-${String((i % 30) + 1).padStart(2, "0")}-B${i}`,
        close: 500,
        volume: 10_000,
      });
    }
    earningsDateRow = { expectedDate: new Date(Date.now() + 10 * DAY) };
  };

  test("rawInput carries every protection input when the data exists (the builder's 10-a assembly)", async () => {
    seedProtection();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(true);

    expect(d.rawInput.honestyGrade).toBe("C");
    expect(d.rawInput.disagreementVerdict).toBe("HARD TO JUDGE");
    expect(d.rawInput.tripwireTriggeredCount).toBe(2);
    expect(d.rawInput.tripwirePledgeTriggered).toBe(true);

    expect(d.rawInput.earningsVolatilityPct).not.toBeNull();
    expect(d.rawInput.earningsVolatilityPct).toBeGreaterThan(30);
    expect(d.rawInput.earningsVolatilityPct).toBeLessThan(40);

    expect(d.rawInput.niftyRealizedVolPct).not.toBeNull();
    expect(d.rawInput.niftyRealizedVolPct).toBeGreaterThan(28);

    expect(d.rawInput.liquidityTier).toBe("illiquid");

    expect(d.rawInput.daysToNextResults).toBe(10);
    expect(d.rawInput.nextResultsInDays).toBe(10);
  });

  test("the engine's protections bite on the response: LOCKED + LOW + the capped band composition", async () => {
    seedProtection();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const p = d.prediction;

    expect(p.tripwireLock).toBeDefined();
    expect(p.tripwireLock.locked).toBe(true);
    expect(p.tripwireLock.triggeredCount).toBe(3);
    expect(p.confidence).toBe("LOW");
    expect(p.months[11].basePct).toBeLessThanOrEqual(0);
    expect(p.assumptions.some((a: string) => a.startsWith("TRIPWIRE LOCK: 3 triggered thesis breakers"))).toBe(true);

    expect(p.bandComposition).toBeDefined();
    expect(p.bandComposition.baseHalfWidthPct).toBe(24);
    expect(p.bandComposition.effectiveConfidence).toBe("LOW");
    expect(p.bandComposition.multipliers.map((m: { reason: string }) => m.reason)).toEqual([
      "Data grade C",
      "Masters hard to judge",
      "Earnings volatility 35.6%",
      "Market volatility regime high",
      "Illiquid tape",

      "Results in 2 weeks",
    ]);
    expect(p.bandComposition.finalHalfWidthPct).toBe(60);
    expect(p.liquidityTier).toBe("illiquid");
    expect(p.assumptions.some((a: string) => a.startsWith("Liquidity tier ILLIQUID — wide bands; size any position small"))).toBe(true);

    const row = snapRows.find((r) => r.method === "forward-prediction");
    expect(row?.confidence).toBe("LOW");
  });

  test("the DEFAULT fixture stays null-honest (no overlay, no price rows → nulls, not locked)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.honestyGrade).toBeNull();
    expect(d.rawInput.disagreementVerdict).toBeNull();
    expect(d.rawInput.tripwireTriggeredCount).toBe(1);
    expect(d.rawInput.tripwirePledgeTriggered).toBe(false);
    expect(d.rawInput.earningsVolatilityPct).toBeNull();
    expect(d.rawInput.niftyRealizedVolPct).toBeNull();
    expect(d.rawInput.daysToNextResults).toBeNull();
    expect(d.rawInput.liquidityTier).toBe("small");

    expect(d.prediction.tripwireLock.locked).toBe(false);
    expect(d.prediction.tripwireLock.triggeredCount).toBe(1);
    expect(d.prediction.liquidityTier).toBe("small");
    expect(d.prediction.bandComposition.multipliers.map((m: { reason: string }) => m.reason)).toEqual([
      "Smallcap liquidity",
    ]);
    expect(d.prediction.assumptions.some((a: string) => a.includes("TRIPWIRE LOCK"))).toBe(false);

    expect(d.rawInput.eventBaseRates).toBeNull();
    expect(d.rawInput.impliedGrowthPct).toBeNull();
    expect(d.rawInput.peadLastSueZ).toBeNull();
    expect(d.prediction.eventTiltCalibration).toBeUndefined();
    expect(d.prediction.expectationsGap).toBeUndefined();
    expect(d.prediction.peadEffect).toBeUndefined();
  });
});

describe("GET /api/prediction?ticker — the event & expectations loops (10-b)", () => {

  const seedLoops = () => {
    seedUsable();
    detailByTicker[TICKER] = {
      ...(makeDetail() as Record<string, unknown>),

      reverseDcf: { requiredGrowthPct: 18.5, verdict: "Priced in line with history", why: "fixture" },

      pead: {
        label: "fixture",
        windows: [],
        hitRatePct: null,
        avgDriftPct: null,
        universeMedianDriftPct: null,
        quarterly: {
          label: "fixture",
          windows: [
            { fy: 2026, quarter: 1, periodLabel: "Jun 2026", periodEndKey: "2026-06-30", revenueCr: 100, patCr: 20, closeAtResult: 500, closeNext: 520, driftPct: 4, patYoyPct: 10, sueLite: null },
            { fy: 2026, quarter: 2, periodLabel: "Sep 2026", periodEndKey: "2026-09-30", revenueCr: 110, patCr: 24, closeAtResult: 520, closeNext: 545, driftPct: 4.8, patYoyPct: 20, sueLite: 1.4 },
          ],
          hitRatePct: 100,
          avgDriftPct: 4.4,
          quartersStored: 2,
          quartersWithClose: 2,
          windowsWithDrift: 2,
          why: "fixture",
        },
        why: "fixture",
      } as unknown as Record<string, unknown>,
    };

    sastRows = [
      {
        ticker: TICKER,
        type: "BUY",
        valueCr: 500,
        occurredAt: new Date(Date.now() - 100 * DAY),
        title: "Promoter acquired 5% stake",
        id: "sast-1",
        sourceUrl: null,
        person: "Promoter",
      },
    ];

    priceRows.push(
      { ticker: TICKER, dateKey: istKeyDaysAgo(101), close: 100, volume: null },
      { ticker: TICKER, dateKey: istKeyDaysAgo(12), close: 110, volume: null },

      { ticker: "NIFTYBEES", dateKey: istKeyDaysAgo(101), close: 200, volume: null },
      { ticker: "NIFTYBEES", dateKey: istKeyDaysAgo(12), close: 300, volume: null },
    );

    earningsDateRow = { expectedDate: new Date(Date.now() + 10 * DAY) };
  };

  test("rawInput carries eventBaseRates / impliedGrowthPct / peadLastSueZ when the data exists (the builder's 10-b assembly)", async () => {
    seedLoops();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(true);

    expect(d.rawInput.eventBaseRates).toEqual({ insiderBuy: { medianExcess90dPct: -40, n: 1 } });

    expect(d.rawInput.impliedGrowthPct).toBe(18.5);

    expect(d.rawInput.peadLastSueZ).toBe(1.4);
    expect(d.rawInput.daysToNextResults).toBe(10);

    expect(d.rawInput.insiderSignalQuality).toBe(1.5);
    expect(d.rawInput.insiderNetPct).toBe(5);
  });

  test("the engine's loops bite on the response: the graded insider term (10-d E3) + the PEAD drift + the ×1.3 band", async () => {
    seedLoops();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const p = d.prediction;

    const insiderRow = p.factorContributions.find((r: { factor: string }) => r.factor === "Insiders — promoter net buying");
    expect(insiderRow.contributionPct).toBe(2.25);
    expect(insiderRow.note).toContain("insider quality-weighted");
    expect(insiderRow.note).toContain("1.50 of ±3");
    expect(p.eventTiltCalibration ?? []).not.toContainEqual(expect.objectContaining({ kind: "insider-buy" }));
    expect(p.assumptions.some((a: string) => a.includes("Insider signal quality +1.50 of ±3"))).toBe(true);

    expect(p.expectationsGap).toBeUndefined();
    const gapRow = p.factorContributions.find((r: { factor: string }) => r.factor === "Expectations gap (reverse-DCF)");
    expect(gapRow.contributionPct).toBeNull();
    expect(gapRow.note).toContain("no consensus anchor stored");

    expect(p.peadEffect).toEqual({
      bandWideningFactor: 1.3,
      driftTiltPct: 0.7,

      effectiveSueZ: 1.4,
      notes: [
        "results in 10 days — event risk, bands widened 1.3×",
        "last surprise +1.4σ — mild positive drift (tilt +0.70%/yr, capped ±2)",
      ],
    });
    const peadRow = p.factorContributions.find((r: { factor: string }) => r.factor === "Post-earnings drift (PEAD)");
    expect(peadRow.contributionPct).toBe(0.7);
    expect(p.bandComposition.multipliers.filter((m: { factor: number }) => m.factor === 1.3)).toHaveLength(1);

    const row = snapRows.find((r) => r.method === "forward-prediction");
    expect(row?.basePct).not.toBeNull();
    const dj = JSON.parse(row?.driversJson ?? "{}") as Record<string, unknown>;
    expect(dj.insiderSignalQuality).toBe(1.5);
    expect(dj.insiderNetPct).toBe(5);
  });
});

describe("GET /api/prediction?ticker — the decomposition & bias layer (10-c)", () => {

  const seedCycle = (growthOverride?: Partial<{ patCagr5y: number; revenueCagr5y: number }>) => {
    detailByTicker[TICKER] = {
      ...(makeDetail() as Record<string, unknown>),
      growth: {
        patCagr5y: growthOverride?.patCagr5y ?? 20,
        revenueCagr5y: growthOverride?.revenueCagr5y ?? 18,
        latestRevenue: 1000,
        profitableYears: 9,
        totalYears: 9,
        notes: [],
      },
    };

    const ebits = [80, 90, 100, 110, 140];
    for (let i = 0; i < 5; i++) {
      fyRows.push({
        companyId: "c-target",
        year: 2021 + i,
        revenue: 1000,
        ebit: ebits[i],
        equity: 800,
        totalDebt: 100,
        eps: 10 + i,
        pat: 100 + i,
      });
    }
  };

  test("rawInput carries marginHistoryPct when ≥4 FY rows exist (the builder's OPM assembly, oldest→newest)", async () => {
    seedCycle();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.prediction.usable).toBe(true);

    expect((d.rawInput.marginHistoryPct as number[]).map((x) => Math.round(x * 10) / 10)).toEqual([8, 9, 10, 11, 14]);
  });

  test("fewer than 4 usable FY rows → marginHistoryPct honestly null", async () => {
    seedCycle();
    fyRows.length = 2;
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.marginHistoryPct).toBeNull();
    expect(d.prediction.cycleWarning).toBeUndefined();
  });

  test("peak margins + a hot growth base → the engine pulls the base (cycleWarning + the CYCLE NORMALIZATION line)", async () => {
    seedCycle();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const p = d.prediction;
    expect(p.cycleWarning).toBeDefined();
    expect(p.cycleWarning.peakAssumption).toBe(true);
    expect(p.cycleWarning.marginPercentile).toBeCloseTo(90, 9);
    expect(p.cycleWarning.adjustedGrowthBasePct).toBeCloseTo(15.6, 9);
    expect(p.fundamentalsRatePct).toBeCloseTo(15.6, 9);
    expect(p.assumptions.some((a: string) => a.startsWith("CYCLE NORMALIZATION: Peak-margins assumption detected"))).toBe(true);
    expect(p.assumptions.some((a: string) => a.includes("(12%/yr default line — no through-cycle series stored)"))).toBe(true);
  });

  test("a sober growth base → the cycle check runs but pulls nothing (peakAssumption false)", async () => {
    seedCycle({ patCagr5y: 9, revenueCagr5y: 8 });
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const p = d.prediction;
    expect(p.cycleWarning).toBeDefined();
    expect(p.cycleWarning.peakAssumption).toBe(false);
    expect(p.fundamentalsRatePct).toBeCloseTo(8.6, 9);
  });

  test("biasOffsetPct from the AppSetting learn-bias store: sector + size bucket, clamped ±5; absent store → null", async () => {
    seedUsable();

    let d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.biasOffsetPct).toBeNull();
    expect(d.prediction.biasAppliedPct).toBeUndefined();

    appSettingRows.push({
      key: "prediction-bias-offsets",
      value: JSON.stringify({ version: 1, sectors: { Consumer: 1.4 }, sizeBuckets: { small: 0.7 } }),
    });
    d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.biasOffsetPct).toBeCloseTo(2.1, 9);
    expect(d.prediction.biasAppliedPct).toBeCloseTo(2.1, 9);
    expect(d.prediction.assumptions.some((a: string) => a.startsWith("Learned bias correction +2.1%/yr added to the drift"))).toBe(true);

    appSettingRows[0] = {
      key: "prediction-bias-offsets",
      value: JSON.stringify({ version: 1, sectors: { Consumer: 19 }, sizeBuckets: {} }),
    };
    d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.biasOffsetPct).toBe(5);

    appSettingRows[0] = {
      key: "prediction-bias-offsets",
      value: JSON.stringify({ version: 1, sectors: { IT: -1 }, sizeBuckets: { large: -1 } }),
    };
    d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.rawInput.biasOffsetPct).toBeNull();
  });

  test("consensusTiltSuppressed from the honesty overlay: HARD TO JUDGE → true and the tilt suppressed; HIGH CONVICTION → false", async () => {

    detailByTicker[TICKER] = {
      ...(makeDetail() as Record<string, unknown>),
      scoringHonesty: {
        confidenceGrade: "B",
        disagreement: { verdict: "HARD TO JUDGE", scored: 5, spread: 45, stdev: 22, why: "fixture" },
      },
    };
    const suppressed = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(suppressed.rawInput.consensusTiltSuppressed).toBe(true);
    const row = suppressed.prediction.factorContributions.find(
      (r: { factor: string }) => r.factor === "Investor-rules consensus",
    );
    expect(row.contributionPct).toBe(0);
    expect(row.note).toContain("consensus tilt suppressed — masters HARD TO JUDGE (high disagreement)");

    detailByTicker[TICKER] = {
      ...(makeDetail() as Record<string, unknown>),
      scoringHonesty: {
        confidenceGrade: "A",
        disagreement: { verdict: "HIGH CONVICTION", scored: 6, spread: 10, stdev: 4, why: "fixture" },
      },
    };
    const convinced = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(convinced.rawInput.consensusTiltSuppressed).toBe(false);
    const row2 = convinced.prediction.factorContributions.find(
      (r: { factor: string }) => r.factor === "Investor-rules consensus",
    );
    expect(row2.contributionPct).toBe(2.2);

    detailByTicker[TICKER] = makeDetail();
    const plain = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(plain.rawInput.consensusTiltSuppressed).toBeNull();
  });

  test("the decomposition rides EVERY usable prediction + the persisted driversJson echo (B1, auditable end-to-end)", async () => {
    seedUsable();
    const d = await json(await GET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    const p = d.prediction;
    expect(p.decomposition).toBeDefined();
    expect(p.decomposition.earningsPct).toBeCloseTo(10.6, 9);
    expect(p.decomposition.multiplePct).toBeCloseTo(12, 9);
    expect(p.decomposition.dividendPct).toBe(1.5);

    const legSum =
      p.decomposition.earningsPct + p.decomposition.multiplePct + p.decomposition.dividendPct +
      p.decomposition.interactionPct;
    expect(legSum).toBeCloseTo(p.months[11].basePct, 6);

    const row = snapRows.find((r) => r.method === "forward-prediction");
    expect(row).toBeDefined();
    const drivers = JSON.parse(row!.driversJson) as Record<string, unknown>;
    expect(drivers.dividendYieldPct).toBe(1.5);
    expect(drivers.marginHistoryPct).toBeNull();
    expect(drivers.biasOffsetPct).toBeNull();
    expect(drivers.consensusTiltSuppressed).toBeNull();
    expect((drivers.decomposition as { earningsPct: number }).earningsPct).toBeCloseTo(10.6, 9);
    expect(drivers.cycleWarning).toBeNull();
    expect(drivers.biasAppliedPct).toBeNull();
  });
});
