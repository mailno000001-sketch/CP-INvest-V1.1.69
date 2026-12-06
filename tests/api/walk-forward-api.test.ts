import { beforeEach, describe, expect, mock, test } from "bun:test";
import { planWalkForwardMonths, fyPublicationDateKey } from "../../src/lib/engine/walk-forward-backfill";
import { computeMomentumScore } from "../../src/lib/engine/momentum-score";

interface FyRow {
  fiscalYear: string;
  year: number;
  revenue: number | null;
  pat: number | null;
  ebit: number | null;
  equity: number | null;
  totalDebt: number | null;
  cash: number | null;
  eps: number | null;
}
interface CompanyRow {
  ticker: string;
  name: string;
  sector: string | null;
  financials: FyRow[];
}
interface PointRow { ticker: string; dateKey: string; close: number; volume?: number | null }
interface UpsertedSnapshot {
  ticker: string;
  dateKey: string;
  createdAt: Date;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}

const DAY = 86_400_000;

let companyRows: CompanyRow[] = [];
let pointRows: PointRow[] = [];
let benchRows: Array<{ dateKey: string; value: number }> = [];
let snapshots: Map<string, UpsertedSnapshot> = new Map();
let appSettingRows: Array<{ key: string; value: string }> = [];

const db = {
  company: {
    findMany: async () => companyRows,
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker: string } }) =>
      pointRows.filter((p) => p.ticker === where.ticker).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
  },
  marketIndicatorPoint: {
    findMany: async ({ where }: { where: { name: string } }) =>
      where.name === "NIFTY_50" ? [...benchRows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)) : [],
  },
  predictionSnapshot: {
    upsert: async ({ where, create }: { where: { ticker_dateKey_method: { ticker: string; dateKey: string; method: string } }; create: UpsertedSnapshot }) => {
      const key = `${where.ticker_dateKey_method.ticker}|${where.ticker_dateKey_method.dateKey}|${where.ticker_dateKey_method.method}`;
      snapshots.set(key, create);
      return create;
    },
    count: async ({ where }: { where: { method: string } }) =>
      [...snapshots.values()].filter((s) => s.method === where.method).length,
  },
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.find((r) => r.key === where.key) ?? null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      const existing = appSettingRows.find((r) => r.key === where.key);
      if (existing) existing.value = create.value;
      else appSettingRows.push({ key: create.key, value: create.value });
      return create;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/walk-forward/route");
const { GET, POST } = (await import(ROUTE_PATH + "?iso=walk-forward-api-test")) as {
  GET: () => Promise<Response>;
  POST: (request: Request) => Promise<Response>;
};

const json = async (r: Response) => r.json();

function compounderFys(): FyRow[] {
  return [
    { fiscalYear: "FY2020", year: 2020, revenue: 100, pat: 8, ebit: 14, equity: 60, totalDebt: 22, cash: 5, eps: 10 },
    { fiscalYear: "FY2021", year: 2021, revenue: 110, pat: 8.8, ebit: 15, equity: 64, totalDebt: 20, cash: 5, eps: 11 },
    { fiscalYear: "FY2022", year: 2022, revenue: 121, pat: 9.68, ebit: 16, equity: 70, totalDebt: 18, cash: 6, eps: 12 },
    { fiscalYear: "FY2023", year: 2023, revenue: 133.1, pat: 10.648, ebit: 18, equity: 76, totalDebt: 16, cash: 6, eps: 13 },
    { fiscalYear: "FY2024", year: 2024, revenue: 146.41, pat: 11.7128, ebit: 20, equity: 80, totalDebt: 20, cash: 7, eps: 14 },
  ];
}

function closesEndingBefore(lastMonthEnd: string, count = 500): PointRow[] {
  const endMs = Date.parse(`${lastMonthEnd}T00:00:00Z`) - 3 * DAY;
  const out: PointRow[] = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push({ ticker: "TESTCO", dateKey: new Date(endMs - i * DAY).toISOString().slice(0, 10), close: 100 + Math.round(i / 10) / 10 });
  }
  return out;
}

beforeEach(() => {
  companyRows = [];
  pointRows = [];
  benchRows = [];
  snapshots = new Map();
  appSettingRows = [];
});

describe("GET /api/walk-forward — the honest status", () => {
  test("empty db → progress null, the honest universe note, the caveats (incl. the v1.9.2 publication-lag one), reconstructedTotal 0", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.progress).toBeNull();
    expect(body.reconstructedTotal).toBe(0);
    expect(body.universe.companies).toBe(0);
    expect(body.universe.note).toContain("status, not a defect");
    expect(body.caveats).toHaveLength(4);
    expect(body.caveats.join(" ")).toContain("restated");
    expect(body.caveats.join(" ")).toContain("survivorship");

    expect(body.caveats.join(" ")).toContain("publication lag");
    expect(body.caveats.join(" ")).toContain("45-day");
    expect(body.defaults.months).toBe(24);
    expect(body.note).toContain("OWNER-TRIGGERED only");
  });
});

describe("POST /api/walk-forward — the reconstruction pass", () => {
  test("a wrong action → 400 with the expected-shape message", async () => {
    const res = await POST(new Request("http://localhost/api/walk-forward", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "something-else" }),
    }));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toContain('Expected { action: "reconstruct"');
  });

  test("the happy path: one eligible company → one snapshot per month-end, createdAt ON the as-of date, the honest note inside driversJson", async () => {
    const monthEnds = planWalkForwardMonths({ today: new Date(), months: 2 });
    const last = monthEnds[monthEnds.length - 1];
    companyRows = [{ ticker: "TESTCO", name: "Test Company", sector: "Consumer", financials: compounderFys() }];
    pointRows = closesEndingBefore(last);

    const res = await POST(new Request("http://localhost/api/walk-forward", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reconstruct", months: 2 }),
    }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.ran).toBe(true);
    expect(body.monthEnds).toEqual(monthEnds);

    expect(body.rowsWritten).toBe(2);
    expect(body.skipReasons.belowFyFloor).toBe(0);
    expect(body.skipReasons.belowClosesFloor).toBe(0);
    expect(body.skipReasons.refused).toBe(0);

    const snap = snapshots.get("TESTCO|" + last + "|reconstructed");
    expect(snap).toBeDefined();
    expect(snap!.method).toBe("reconstructed");
    expect(snap!.dateKey).toBe(last);
    expect(snap!.createdAt.toISOString().slice(0, 10)).toBe(last);
    expect(snap!.basePct).not.toBeNull();
    expect(snap!.bearPct).not.toBeNull();
    expect(snap!.bullPct).not.toBeNull();

    const echo = JSON.parse(snap!.driversJson);
    expect(echo.reconstructionNote).toContain("reconstructed:");
    expect(echo.reconstructionNote).toContain("of 17 drivers available as of");
    expect(echo.reconstructionNote).toContain("(not knowable then)");
    expect(echo.asOfDate).toBe(last);
    expect(echo.driversTotal).toBe(17);
    expect(echo.earningsCagrPct).not.toBeNull();

    const stored = appSettingRows.find((r) => r.key === "walk-forward-progress");
    expect(stored).toBeDefined();
    const progress = JSON.parse(stored!.value);
    expect(progress.monthsDone.sort()).toEqual(monthEnds.slice().sort());
    expect(progress.rowsWritten).toBe(2);
    expect(progress.lastRunAt).toBeTruthy();
    expect(body.progressLine).toContain("month-end(s) reconstructed so far");
  });

  test("the eligibility floors: < 2 as-of FYs and < 100 as-of closes are SKIPPED and counted, never forced", async () => {
    const monthEnds = planWalkForwardMonths({ today: new Date(), months: 1 });
    const last = monthEnds[0];
    companyRows = [

      { ticker: "GOODCO", name: "Good Co", sector: "Consumer", financials: compounderFys() },

      { ticker: "ONEFY", name: "One FY Co", sector: "IT", financials: [compounderFys()[4]] },

      { ticker: "THINPR", name: "Thin Prices Co", sector: "IT", financials: compounderFys() },
    ];
    const goodCloses = closesEndingBefore(last).map((p) => ({ ...p, ticker: "GOODCO" }));
    const thinCloses = Array.from({ length: 40 }, (_, i) => ({
      ticker: "THINPR",
      dateKey: new Date(Date.parse(`${last}T00:00:00Z`) - (43 - i) * DAY).toISOString().slice(0, 10),
      close: 100 + i * 0.1,
    }));
    pointRows = [...goodCloses, ...thinCloses];

    const res = await POST(new Request("http://localhost/api/walk-forward", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reconstruct", months: 1 }),
    }));
    const body = await json(res);
    expect(body.rowsWritten).toBe(1);
    expect(body.skipReasons.belowFyFloor).toBe(1);
    expect(body.skipReasons.belowClosesFloor).toBe(1);
    expect(snapshots.has("ONEFY|" + last + "|reconstructed")).toBe(false);
    expect(snapshots.has("THINPR|" + last + "|reconstructed")).toBe(false);

    expect(body.caveats.join(" ")).toContain("restated fundamentals");
  });

  test("idempotent: a second run re-upserts the same (ticker, month-end, method) rows, monthsDone accumulates uniquely", async () => {
    const monthEnds = planWalkForwardMonths({ today: new Date(), months: 1 });
    const last = monthEnds[0];
    companyRows = [{ ticker: "TESTCO", name: "Test Company", sector: "Consumer", financials: compounderFys() }];
    pointRows = closesEndingBefore(last);
    for (let run = 1; run <= 2; run++) {
      const body = await json(
        await POST(new Request("http://localhost/api/walk-forward", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reconstruct", months: 1 }),
        })),
      );
      expect(body.rowsWritten).toBe(1);
    }
    expect(snapshots.size).toBe(1);
    const progress = JSON.parse(appSettingRows.find((r) => r.key === "walk-forward-progress")!.value);
    expect(progress.monthsDone).toEqual([last]);
  });

  test("publication-lag gate (review F2): a month-end inside the 45-day SEBI filing window skips the still-unfiled FY", async () => {
    const monthEnds = planWalkForwardMonths({ today: new Date(), months: 24 });
    const last = monthEnds[monthEnds.length - 1];

    const gateYear = Number(monthEnds[Math.floor(monthEnds.length / 2)].slice(0, 4));
    companyRows = [

      {
        ticker: "GATEDCO", name: "Gated Co", sector: "IT",
        financials: [
          { fiscalYear: `FY${gateYear - 1}`, year: gateYear - 1, revenue: 100, pat: 8, ebit: 14, equity: 60, totalDebt: 22, cash: 5, eps: 10 },
          { fiscalYear: `FY${gateYear}`, year: gateYear, revenue: 110, pat: 8.8, ebit: 15, equity: 64, totalDebt: 20, cash: 5, eps: 11 },
        ],
      },

      { ticker: "STEADYCO", name: "Steady Co", sector: "Consumer", financials: compounderFys() },
    ];

    pointRows = [
      ...closesEndingBefore(last, 1000).map((p) => ({ ...p, ticker: "GATEDCO" })),
      ...closesEndingBefore(last, 1000).map((p) => ({ ...p, ticker: "STEADYCO" })),
    ];
    const body = await json(
      await POST(new Request("http://localhost/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct", months: 24 }),
      })),
    );
    const gate = fyPublicationDateKey(gateYear);
    const preGate = monthEnds.filter((m) => m < gate);
    const postGate = monthEnds.filter((m) => m >= gate);

    expect(preGate.length).toBeGreaterThan(0);
    expect(postGate.length).toBeGreaterThan(0);

    expect(body.rowsWritten).toBe(monthEnds.length);
    expect(body.skipReasons.belowFyFloor).toBe(preGate.length);
    expect(body.skipReasons.refused).toBe(postGate.length);

    expect(snapshots.has(`GATEDCO|${monthEnds[0]}|reconstructed`)).toBe(false);
    expect(snapshots.has(`STEADYCO|${monthEnds[0]}|reconstructed`)).toBe(true);

    expect(body.caveats.join(" ")).toContain("publication lag");
  });

  test("review F4 — the route threads the stored volumes + the NIFTY_50 benchmark into the reconstructed momentum", async () => {
    const monthEnds = planWalkForwardMonths({ today: new Date(), months: 2 });
    const last = monthEnds[monthEnds.length - 1];

    const closes = closesEndingBefore(last).map((p, i) => ({ ...p, volume: i < 480 ? 1_000_000 : 400_000 }));
    companyRows = [{ ticker: "TESTCO", name: "Test Company", sector: "Consumer", financials: compounderFys() }];
    pointRows = closes;

    benchRows = closes.map((p) => ({ dateKey: p.dateKey, value: 100 }));
    const body = await json(
      await POST(new Request("http://localhost/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct", months: 2 }),
      })),
    );
    expect(body.rowsWritten).toBe(2);
    const snap = snapshots.get(`TESTCO|${last}|reconstructed`);
    expect(snap).toBeDefined();
    const echo = JSON.parse(snap!.driversJson);

    const asOfCloses = closes.map((c) => c.close);
    const asOfVols = closes.map((c) => (c.volume == null ? null : c.volume));
    const price = asOfCloses[asOfCloses.length - 1];
    const expected = computeMomentumScore({
      closes: asOfCloses,
      volumes: asOfVols,
      benchmarkCloses: closes.map(() => 100),
      price,
    });
    expect(echo.momentumScore).toBe(expected.score);

    const withoutBench = computeMomentumScore({ closes: asOfCloses, volumes: asOfVols, price });
    const withoutVols = computeMomentumScore({ closes: asOfCloses, benchmarkCloses: closes.map(() => 100), price });
    expect(withoutBench.score).not.toBe(expected.score);
    expect(withoutVols.score).not.toBe(expected.score);
  });

  test("months are clamped: 999 → the max 60; a nonsense months → the 24 default", async () => {
    companyRows = [];
    const maxBody = await json(
      await POST(new Request("http://localhost/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct", months: 999 }),
      })),
    );
    expect(maxBody.monthEnds).toHaveLength(60);
    const defaultBody = await json(
      await POST(new Request("http://localhost/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct" }),
      })),
    );
    expect(defaultBody.monthEnds).toHaveLength(24);
  });

  test("no FY-backed company at all → the honest nothing-to-reconstruct reason (HTTP 200, never an error)", async () => {
    companyRows = [{ ticker: "ONLYFY1", name: "One FY Co", sector: "IT", financials: [compounderFys()[4]] }];
    const body = await json(
      await POST(new Request("http://localhost/api/walk-forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconstruct", months: 1 }),
      })),
    );
    expect(body.ran).toBe(true);
    expect(body.rowsWritten).toBe(0);
    expect(body.honestReason ?? body.progressLine).toBeTruthy();
    expect(body.caveats.length).toBeGreaterThan(0);
  });
});
