import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const companies: Row[] = [{ ticker: "RELIANCE", price: 1290 }];
const liveStocks: Row[] = [{ ticker: "RELIANCE", price: 1295 }];
const snapshots: Row[] = [
  { ticker: "RELIANCE", dateKey: "2026-11-01", targetMeanPrice: 1500, epsCurrentYear: 60, epsNextYear: 66, growthNextYearPct: 10, recommendationKey: "buy", recommendationMean: 1.8, numAnalysts: 24, epsUp7d: 3, epsDown7d: 1, epsUp30d: 6, epsDown30d: 2 },
  { ticker: "RELIANCE", dateKey: "2026-10-01", targetMeanPrice: 1450, epsCurrentYear: 58, epsNextYear: 64, growthNextYearPct: 10, recommendationKey: "buy", recommendationMean: 2.0, numAnalysts: 22, epsUp7d: 2, epsDown7d: 1, epsUp30d: 5, epsDown30d: 3 },
];
const flags: Row[] = [{ ticker: "RELIANCE", framework: "ASM", stage: "STAGE II", direction: "ADDED", effectiveDate: new Date("2026-11-15"), updatedAt: new Date("2026-11-20") }];
const flagHistory: Row[] = [{ ticker: "RELIANCE", framework: "GSM", stage: "STAGE I", firstSeenKey: "2026-08-01", lastSeenKey: "2026-09-15", timesSeen: 4 }];
const flows: Row[] = Array.from({ length: 45 }, (_, i) => ({ dateKey: `2026-10-${String((i % 30) + 1).padStart(2, "0")}`, fiiNetCr: 100 - i, diiNetCr: i - 50, niftyClose: 24000 + i * 5 }));
const gsec: Row[] = Array.from({ length: 45 }, (_, i) => ({ name: "GSEC_10Y", dateKey: `2026-10-${String((i % 30) + 1).padStart(2, "0")}`, value: 6.5 + (i % 10) / 20 }));

let revisionFixture: Record<string, unknown> = {};
let regimeFixture: Record<string, unknown> = {};
let dbThrows = false;

const db = {
  company: fakeTable(companies),
  liveStock: fakeTable(liveStocks),
  analystEstimateSnapshot: fakeTable(snapshots),
  surveillanceFlag: fakeTable(flags),
  surveillanceFlagHistory: fakeTable(flagHistory),
  marketFlowDay: fakeTable(flows),
  marketIndicatorPoint: fakeTable(gsec),
};

const realRevisionEngine = await import("../../src/lib/engine/analyst-revision");
const realRevisionEngineSnapshot = { ...realRevisionEngine };
const revisionEngine = () => ({
  ...realRevisionEngine,
  assessAnalystRevisions: (input: { ticker: string; price: number | null; snapshots: unknown[] }) => {
    revisionFixture = { ...revisionFixture, ticker: input.ticker, snapshotCount: input.snapshots.length };
    return { ...revisionFixture };
  },
});

const realRegimeEngine = await import("../../src/lib/engine/market-regime");
const realRegimeEngineSnapshot = { ...realRegimeEngine };
const regimeEngine = () => ({
  ...realRegimeEngine,
  assessMarketRegime: (f: unknown[], g: unknown[]) => {
    regimeFixture = { ...regimeFixture, flowDays: f.length, gsecDays: g.length };
    return { ...regimeFixture, regimeTiltPct: -12.5 };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/analyst-revision", revisionEngine);
mock.module(require.resolve("@/lib/engine/analyst-revision"), revisionEngine);
mock.module("@/lib/engine/market-regime", regimeEngine);
mock.module(require.resolve("@/lib/engine/market-regime"), regimeEngine);

const { GET } = await import("../../src/app/api/stock-context/route");
afterAll(() => {
  mock.module("@/lib/engine/analyst-revision", () => ({ ...realRevisionEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/analyst-revision"), () => ({ ...realRevisionEngineSnapshot }));
  mock.module("@/lib/engine/market-regime", () => ({ ...realRegimeEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/market-regime"), () => ({ ...realRegimeEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  revisionFixture = { verdict: "revisions improving", scorePct: 62 };
  regimeFixture = { label: "CAUTIOUS" };
  dbThrows = false;
});

describe("GET /api/stock-context", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/stock-context"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Missing ?ticker");
  });

  test("full context: revision verdict + surveillance + history + regime tilt", async () => {
    const res = await GET(req("http://localhost/api/stock-context?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ticker: string;
      computedAt: string;
      revision: Record<string, unknown> | null;
      surveillance: Array<Row>;
      surveillanceHistory: Array<Row>;
      regimeTiltPct: number | null;
      note: string;
    };
    expect(body.ticker).toBe("RELIANCE");
    expect(body.revision).toEqual({ verdict: "revisions improving", scorePct: 62, ticker: "RELIANCE", snapshotCount: 2 });
    expect(body.surveillance).toHaveLength(1);
    expect(body.surveillanceHistory).toHaveLength(1);
    expect(body.regimeTiltPct).toBe(-12.5);
    expect(body.note).toContain("Surveillance history: 1 flag(s)");
    expect(Date.parse(body.computedAt)).not.toBeNaN();
  });

  test("no estimate history → revision null + the honest note naming the builder", async () => {
    const emptyDb = {
      company: fakeTable(companies),
      liveStock: fakeTable(liveStocks),
      analystEstimateSnapshot: fakeTable([]),
      surveillanceFlag: fakeTable([]),
      surveillanceFlagHistory: fakeTable([]),
      marketFlowDay: fakeTable([]),
      marketIndicatorPoint: fakeTable([]),
    };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/stock-context/route?iso=${("empty" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/stock-context?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { revision: null; surveillance: Array<unknown>; regimeTiltPct: null; note: string };
    expect(body.revision).toBeNull();
    expect(body.surveillance).toEqual([]);
    expect(body.regimeTiltPct).toBeNull();
    expect(body.note).toContain("No analyst-estimate history yet");
    expect(body.note).toContain("Not under exchange surveillance");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("db failure → honest 500 with the retry copy", async () => {
    dbThrows = true;
    const throwingDb = {
      company: {
        findUnique: async () => {
          if (dbThrows) throw new Error("company read failed");
          return null;
        },
      },
    };
    mock.module("@/lib/db", () => ({ db: throwingDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: throwingDb }));
    const fresh = await import(`../../src/app/api/stock-context/route?iso=${("throw" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/stock-context?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("Stock context failed");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

