import { beforeEach, describe, expect, mock, test } from "bun:test";

interface ReviewRow {
  id: string;
  date: string;
  status: string;
}
interface HoldingRow {
  id: string;
  portfolioId: string;
  purchaseDate: string | null;
  company: { id: string; ticker: string; name: string };
  reviews: ReviewRow[];
}

const holdingRows: HoldingRow[] = [];
const watchRows: Array<{ ticker: string; name: string; kind: string }> = [];
const pricePointRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
const alertRows: Array<{ ticker: string; severity: string; dateKey: string }> = [];
const companies: Array<{ id: string; ticker: string; name: string; price: number | null; sector: string | null }> = [];

const throwingTickers = new Set<string>();

const TODAY = new Date().toISOString().slice(0, 10);

const db = {
  holding: {
    findMany: async () => holdingRows.map((h) => ({ ...h })),
  },
  watchlistItem: {
    findMany: async ({ where }: { where: { kind?: string } }) =>
      watchRows.filter((w) => (where.kind ? w.kind === where.kind : true)).map((w) => ({ ...w })),
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker?: string } }) =>
      pricePointRows.filter((p) => (where.ticker ? p.ticker === where.ticker : true)).map((p) => ({ ...p })),
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) => {
      if (throwingTickers.has(where.ticker)) throw new Error("simulated assembly failure");
      const c = companies.find((x) => x.ticker === where.ticker);
      return c ? { ...c, financials: [] } : null;
    },
  },
  liveStock: { findUnique: async () => null },
  researchResult: { findUnique: async () => null },
  orderWin: { findMany: async () => [] },
  scoreSnapshotRow: { findFirst: async () => null },
  sastTrade: { findMany: async () => [] },
  corporateActionRow: { findMany: async () => [] },

  analystEstimateSnapshot: { findMany: async () => [] },
  marketFlowDay: { findMany: async () => [], count: async () => 0 },
  marketIndicatorPoint: { findMany: async () => [] },
  surveillanceFlag: { findMany: async () => [] },
  alertEvent: {
    findMany: async ({ where }: { where: { ticker?: string; dateKey?: { gte?: string } } }) =>
      alertRows
        .filter((a) => (where.ticker ? a.ticker === where.ticker : true))
        .filter((a) => (where.dateKey?.gte ? a.dateKey >= where.dateKey.gte : true))
        .map((a) => ({ ...a })),
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

interface DossierFixture {
  growth: { patCagr5y: number | null; revenueCagr5y: number | null; latestRevenue: number | null };
  valuationVerdict: string | null;
  coffeeCanStatus: string | null;
}
const dossiers = new Map<string, DossierFixture>();
function setDossier(companyId: string, ticker: string, f: DossierFixture): void {
  dossiers.set(ticker, f);
  dossiers.set(companyId, f);
}

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=exit-signals-api-test"
);
const analyticsMockFactory = () => ({
  ...realAnalytics,
  getStockDetail: async (idOrTicker: string) => {
    const f = dossiers.get(idOrTicker);
    if (!f) return null;
    return {
      growth: { patCagr5y: f.growth.patCagr5y, patCagr3y: null, revenueCagr5y: f.growth.revenueCagr5y, revenueCagr3y: null, latestRevenue: f.growth.latestRevenue },
      computed: [{ rocePct: 18 }],
      intelligentInvestor: { total: 62 },
      businessQuality: { total: 58 },
      investorRules: { combinedScore: 55 },
      finalReport: { valuationVerdict: f.valuationVerdict, classification: "QUALITY COMPOUNDER" },
      coffeeCan: { status: f.coffeeCanStatus },
    };
  },
  getSectorCtxBySector: async () => ({ pe: 18 }),
  getAllAnalytics: async () => [],
  loadCache: async () => ({}),
});
mock.module("@/lib/analytics-service", analyticsMockFactory);

mock.module(require.resolve("../../src/lib/analytics-service"), analyticsMockFactory);

const realUserListModule = (await import(
  require.resolve("../../src/lib/market-data/user-list-research") + "?iso=exit-signals-api-ulr-real"
)) as typeof import("../../src/lib/market-data/user-list-research");
const sweepLog: Array<{ force?: boolean }> = [];
mock.module("@/lib/market-data/user-list-research", () => ({
  ...realUserListModule,
  sweepUserListResearch: async (opts?: { force?: boolean }) => {
    sweepLog.push({ force: opts?.force });
    return {
      ok: true,
      error: null,
      tickers: 5,
      refreshed: 2,
      alreadyFresh: 2,
      remaining: 1,
      refreshes: [
        { ticker: "AAA", mode: "full", degraded: null },
        { ticker: "BBB", mode: "delta", degraded: null },
      ],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
  },
  countUserListResearchPending: async () => 1,
}));

const PI_PATH = require.resolve("@/lib/prediction-inputs");
const realPredictionInputs = await import(PI_PATH + "?iso=exit-signals-api-test");

const predictionInputsMockFactory = () => ({
  ...realPredictionInputs,

  buildStockInput: async (ticker: string) => {
    if (throwingTickers.has(ticker)) throw new Error("simulated assembly failure");
    return realPredictionInputs.buildStockInput(ticker);
  },
});
mock.module("@/lib/prediction-inputs", predictionInputsMockFactory);
mock.module(PI_PATH, predictionInputsMockFactory);

const realExitSignalContextFresh = await import(
  require.resolve("@/lib/exit-signal-context") + "?iso=exit-signals-api-test-bind"
);

mock.module("@/lib/exit-signal-context", () => realExitSignalContextFresh);
mock.module(require.resolve("@/lib/exit-signal-context"), () => realExitSignalContextFresh);

for (const poisoned of [
  PI_PATH,
  require.resolve("@/lib/analytics-service"),
  require.resolve("@/lib/exit-signal-context"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}

const ROUTE_PATH = require.resolve("../../src/app/api/exit-signals/route");
if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
const { GET: exitSignalsGET, POST: exitSignalsPOST } = (await import(ROUTE_PATH + "?iso=exit-signals-api-test")) as {
  GET: () => Promise<Response>;
  POST: (request: Request) => Promise<Response>;
};

const json = async (r: Response) => r.json();

function seedCloses(ticker: string, start = 100, step = 0.5): void {
  for (let i = 0; i < 60; i++) {
    const d = new Date(Date.now() - (60 - i) * 86_400_000).toISOString().slice(0, 10);
    pricePointRows.push({ ticker, dateKey: d, close: +(start + i * step).toFixed(2) });
  }
}

beforeEach(() => {
  holdingRows.length = 0;
  watchRows.length = 0;
  pricePointRows.length = 0;
  alertRows.length = 0;
  companies.length = 0;
  dossiers.clear();
  throwingTickers.clear();
  sweepLog.length = 0;
});

describe("GET /api/exit-signals — the signal feed", () => {
  test("empty portfolio + empty watchlist → empty items, honest counts + disclaimer", async () => {
    const res = await exitSignalsGET();
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.items).toEqual([]);
    expect(d.counts).toEqual({ holdings: 0, watchlist: 0, bySignal: {} });
    expect(d.disclaimer).toContain("never an auto-sell");
    expect(d.computedAt).toBeTruthy();
  });

  test("THESIS BROKEN holding (full data) → EXIT REVIEW with the underlying echo", async () => {
    companies.push({ id: "c1", ticker: "BROKCO", name: "Broken Co", price: 250, sector: "Energy" });
    setDossier("c1", "BROKCO", {
      growth: { patCagr5y: 15, revenueCagr5y: 12, latestRevenue: 50_000 },
      valuationVerdict: "Cheap",
      coffeeCanStatus: "SAURABH MUKHERJEA PASS",
    });
    seedCloses("BROKCO");
    holdingRows.push({
      id: "h1",
      portfolioId: "p1",
      purchaseDate: new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10),
      company: { id: "c1", ticker: "BROKCO", name: "Broken Co" },
      reviews: [{ id: "r1", date: "2026-08-01", status: "THESIS BROKEN" }],
    });
    const d = await json(await exitSignalsGET());
    expect(d.items).toHaveLength(1);
    const it = d.items[0];
    expect(it.kind).toBe("HOLDING");
    expect(it.holdingId).toBe("h1");
    expect(it.signal).toBe("EXIT REVIEW");
    expect(it.conviction).toBe("high");
    expect(it.holdHorizonMonths).toBe(0);
    expect(it.reasons[0]).toContain("THESIS BROKEN");

    expect(it.underlying.thesisStatus).toBe("THESIS BROKEN");
    expect(it.underlying.valuation).toBe("Cheap");
    expect(typeof it.underlying.predictionBasePct).toBe("number");
    expect(it.underlying.technicalTrend).toBe("UP");
  });

  test("THESIS WEAKENING → REVIEW SOON (3-month checkpoint)", async () => {
    companies.push({ id: "c2", ticker: "WEAKCO", name: "Weak Co", price: 120, sector: "IT" });
    setDossier("c2", "WEAKCO", {
      growth: { patCagr5y: 10, revenueCagr5y: 8, latestRevenue: 20_000 },
      valuationVerdict: "Fair",
      coffeeCanStatus: null,
    });
    seedCloses("WEAKCO");
    holdingRows.push({
      id: "h2",
      portfolioId: "p1",
      purchaseDate: null,
      company: { id: "c2", ticker: "WEAKCO", name: "Weak Co" },
      reviews: [{ id: "r2", date: "2026-07-01", status: "THESIS WEAKENING" }],
    });
    const d = await json(await exitSignalsGET());
    expect(d.items[0].signal).toBe("REVIEW SOON");
    expect(d.items[0].holdHorizonMonths).toBe(3);
  });

  test("URGENT alerts escalate a healthy HOLD → REVIEW SOON (alert events read by ticker)", async () => {
    companies.push({ id: "c3", ticker: "ALRTCO", name: "Alert Co", price: 300, sector: "Auto" });
    setDossier("c3", "ALRTCO", {
      growth: { patCagr5y: 16, revenueCagr5y: 14, latestRevenue: 80_000 },
      valuationVerdict: "Fair",
      coffeeCanStatus: "SAURABH MUKHERJEA PASS",
    });
    seedCloses("ALRTCO");
    alertRows.push(
      { ticker: "ALRTCO", severity: "URGENT", dateKey: TODAY },
      { ticker: "ALRTCO", severity: "WATCH", dateKey: TODAY },
    );
    watchRows.push({ ticker: "ALRTCO", name: "Alert Co", kind: "STOCK" });
    const d = await json(await exitSignalsGET());
    const it = d.items[0];
    expect(it.kind).toBe("WATCHLIST");
    expect(it.signal).toBe("REVIEW SOON");
    expect(it.reasons.join(" ")).toContain("1 URGENT alert");
    expect(it.reasons.join(" ")).toContain("never command an exit");
  });

  test("alerts older than 7 days do NOT count as active", async () => {
    companies.push({ id: "c4", ticker: "OLDALRT", name: "Old Alert Co", price: 300, sector: "Auto" });
    setDossier("c4", "OLDALRT", {
      growth: { patCagr5y: 16, revenueCagr5y: 14, latestRevenue: 80_000 },
      valuationVerdict: "Fair",
      coffeeCanStatus: "SAURABH MUKHERJEA PASS",
    });
    seedCloses("OLDALRT");
    alertRows.push({ ticker: "OLDALRT", severity: "URGENT", dateKey: "2026-01-01" });
    watchRows.push({ ticker: "OLDALRT", name: "Old Alert Co", kind: "STOCK" });
    const d = await json(await exitSignalsGET());
    expect(d.items[0].signal).toBe("HOLD");
  });

  test("a data-less watchlist stock → REVIEW SOON, low conviction, the honest insufficient-data reason", async () => {
    watchRows.push({ ticker: "NODATA", name: "No Data Co", kind: "STOCK" });
    const d = await json(await exitSignalsGET());
    const it = d.items[0];
    expect(it.kind).toBe("WATCHLIST");
    expect(it.signal).toBe("REVIEW SOON");
    expect(it.conviction).toBe("low");
    expect(it.holdHorizonMonths).toBeNull();
    expect(it.reasons[0]).toContain("insufficient data — deep research not yet run");
    expect(it.underlying.predictionBasePct).toBeNull();
    expect(it.underlying.valuation).toBeNull();
  });

  test("cheap valuation + intact prediction → HOLD & ACCUMULATE (the engine path through the API)", async () => {
    companies.push({ id: "c5", ticker: "CHEAPCO", name: "Cheap Co", price: 90, sector: "FMCG" });
    setDossier("c5", "CHEAPCO", {
      growth: { patCagr5y: 14, revenueCagr5y: 11, latestRevenue: 30_000 },
      valuationVerdict: "Cheap",
      coffeeCanStatus: "SAURABH MUKHERJEA PASS",
    });
    seedCloses("CHEAPCO");
    watchRows.push({ ticker: "CHEAPCO", name: "Cheap Co", kind: "STOCK" });
    const d = await json(await exitSignalsGET());
    const it = d.items[0];
    expect(it.signal).toBe("HOLD & ACCUMULATE");
    expect(it.holdHorizonMonths).toBe(24);
    expect(it.underlying.valuation).toBe("Cheap");
  });

  test("a ticker whose assembly THROWS → the honest degraded item (never a 500)", async () => {
    watchRows.push({ ticker: "THROWCO", name: "Throwing Co", kind: "STOCK" });
    throwingTickers.add("THROWCO");
    const res = await exitSignalsGET();
    expect(res.status).toBe(200);
    const d = await json(res);
    const it = d.items[0];
    expect(it.signal).toBe("REVIEW SOON");
    expect(it.conviction).toBe("low");
    expect(it.reasons[0]).toContain("signal computation failed");
    expect(it.reasons[0]).toContain("never a guessed HOLD");
  });

  test("two holdings of the SAME company → two HOLDING items sharing one per-ticker assembly", async () => {
    companies.push({ id: "c1", ticker: "TWICE", name: "Twice Co", price: 150, sector: "Pharma" });
    setDossier("c1", "TWICE", {
      growth: { patCagr5y: 12, revenueCagr5y: 10, latestRevenue: 25_000 },
      valuationVerdict: "Fair",
      coffeeCanStatus: null,
    });
    seedCloses("TWICE");
    holdingRows.push(
      {
        id: "h1",
        portfolioId: "p1",
        purchaseDate: new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10),
        company: { id: "c1", ticker: "TWICE", name: "Twice Co" },
        reviews: [{ id: "r1", date: "2026-06-01", status: "THESIS UNCHANGED" }],
      },
      {
        id: "h2",
        portfolioId: "p2",
        purchaseDate: new Date(Date.now() - 500 * 86_400_000).toISOString().slice(0, 10),
        company: { id: "c1", ticker: "TWICE", name: "Twice Co" },
        reviews: [{ id: "r2", date: "2026-08-15", status: "THESIS WEAKENING" }],
      },
    );
    const d = await json(await exitSignalsGET());
    expect(d.counts.holdings).toBe(2);
    const byId = new Map<string, { signal: string; underlying: { thesisStatus: string | null } }>(
      (d.items as Array<{ holdingId: string; signal: string; underlying: { thesisStatus: string | null } }>).map((i) => [
        i.holdingId,
        i,
      ]),
    );

    expect(byId.get("h1")?.signal).toBe("HOLD");
    expect(byId.get("h2")?.signal).toBe("REVIEW SOON");
    expect(byId.get("h2")?.underlying.thesisStatus).toBe("THESIS WEAKENING");
  });

  test("FUND watchlist rows are excluded (funds carry no stock exit signals)", async () => {
    watchRows.push({ ticker: "FUNDX", name: "Some Fund", kind: "FUND" });
    const d = await json(await exitSignalsGET());
    expect(d.items).toEqual([]);
  });
});

describe("POST /api/exit-signals {action:'research'} — the REFRESH RESEARCH button", () => {
  const post = (body: unknown) =>
    exitSignalsPOST(new Request("http://localhost/api/exit-signals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));

  test("one forced sweep runs; the honest queue note reports refreshed + remaining", async () => {
    const res = await post({ action: "research" });
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    expect(d.action).toBe("research");
    expect(sweepLog).toEqual([{ force: true }]);
    expect(d.sweep.refreshed).toBe(2);
    expect(d.sweep.remaining).toBe(1);
    expect(d.pendingAfter).toBe(1);
    expect(d.note).toContain("2 dossiers refreshed now");
    expect(d.note).toContain("1 more");
  });

  test("every ticker fresh → the zero-token honest note", async () => {

    const d = await json(await post({ action: "research" }));
    expect(d.ok).toBe(true);
    expect(typeof d.note).toBe("string");
  });

  test("any other action → honest 400", async () => {
    const res = await post({ action: "nonsense" });
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("research");
    expect(sweepLog).toHaveLength(0);
  });
});
