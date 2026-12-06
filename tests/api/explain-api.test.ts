import { beforeEach, describe, expect, mock, test } from "bun:test";
import { queryRows, type Row, type Seed } from "../helpers/fake-prisma-db";

const MODEL_TABLES = ["company", "predictionSnapshot", "signalRecord"] as const;

let seed: Seed = {};

function fakeDbOf(): Record<string, unknown> {
  const db: Record<string, Record<string, unknown>> = {};
  for (const t of MODEL_TABLES) {
    db[t] = {
      findFirst: async (q?: { where?: Row; orderBy?: unknown; take?: number; select?: unknown }) =>
        queryRows(seed[t] ?? [], q)[0] ?? null,
    };
  }
  return db as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const DETAIL_FIXTURE = {
  profile: {
    ticker: "TESTCO",
    name: "Test Company Ltd",
    sector: "Industrials",
    industry: "Capital Goods",
    companyType: "industrial",
    price: 1000,
    marketCapCr: 50000,
    moatScore: 7,
  },
  financials: [],
  computed: [{ fiscalYear: "FY24", rocePct: 21 }],
  growth: { revenueCagr5y: 12, epsCagr10y: 14, profitableYears: 10, totalYears: 10, notes: [] },
  coffeeCan: { status: "SAURABH MUKHERJEA PASS", yearsTested: 10, yearsPassed: 10, yearsFailed: 0, yearsMissing: 0, strictYearByYear: true, revenueGrowthThresholdPct: 10, roceThresholdPct: 15, years: [], summary: "10/10", methodology: "test" },
  intelligentInvestor: {
    total: 75,
    grade: "Good",
    summary: "test",
    components: [
      { key: "financial-strength", label: "Financial Strength", score: 20, max: 25, why: "strong", evidence: [] },
    ],
    missingData: [],
  },
  businessQuality: null,
  redFlags: { flags: [], highCount: 0, mediumCount: 0, lowCount: 0, cleanCount: 5, checkedRules: 5, insufficientCount: 0 },
  valuation: { multiples: [], method: "test", assumptions: [], industryNotes: "", verdict: "Reasonably valued", why: "test" },
  management: { promoterHoldingLatest: 55, pledgeLatest: 1, dividendYears: 8, notes: [] },
};

let detailFixture: Record<string, unknown> | null = DETAIL_FIXTURE as unknown as Record<string, unknown>;
let detailThrows = false;

mock.module("@/lib/analytics-service", () => ({
  getStockDetail: async (id: string) => {
    if (detailThrows) throw new Error("analytics boom");
    return detailFixture == null ? null : { ...detailFixture, id };
  },
}));
mock.module(require.resolve("@/lib/analytics-service"), () => ({
  getStockDetail: async (id: string) => {
    if (detailThrows) throw new Error("analytics boom");
    return detailFixture == null ? null : { ...detailFixture, id };
  },
}));

const ROUTE_PATH = require.resolve("../../src/app/api/explain/route");
if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
const { GET } = (await import(ROUTE_PATH + "?iso=explain-api-test")) as typeof import("../../src/app/api/explain/route");

beforeEach(() => {
  seed = {};
  detailFixture = DETAIL_FIXTURE as unknown as Record<string, unknown>;
  detailThrows = false;
});

function request(url: string): Request {
  return new Request(`http://localhost/api/explain${url}`);
}

describe("GET /api/explain — the plain-language explanation route", () => {
  test("missing ticker → 400 with the parameter named", async () => {
    const res = await GET(request(""));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("ticker");
  });

  test("unknown ticker → 404, never a fabricated explanation", async () => {
    seed.company = [];
    const res = await GET(request("?ticker=NOPE"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  test("known ticker → score + swing + scope blocks with plain content", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.predictionSnapshot = [
      { ticker: "TESTCO", dateKey: "2026-11-20", method: "forward-prediction", basePct: 12.5, bearPct: -5, bullPct: 25, confidence: "MEDIUM" },
    ];
    seed.signalRecord = [
      {
        kind: "SWING",
        ticker: "TESTCO",
        generatedAtKey: "2026-11-25",
        createdAt: new Date("2026-11-25T10:00:00Z"),
        evidenceJson: JSON.stringify({
          setup: "PULLBACK_TO_SUPPORT",
          quality: "A",
          entryLow: 980,
          entryHigh: 1000,
          stop: 950,
          target: 1080,
          conviction: "HIGH",
          signal: "BUY",
          riskRewardRatio: 2.2,
          notes: ["test note"],
        }),
      },
    ];
    const res = await GET(request("?ticker=TESTCO"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ticker: string;
      score: { headline: string; overall: string; pillars: unknown[] };
      swing: { signal: string; entry: string; stop: string; target: string };
      scope: { headline: string; investmentThesis: string };
    };
    expect(body.ok).toBe(true);
    expect(body.ticker).toBe("TESTCO");
    expect(body.score.headline).toContain("Test Company Ltd");
    expect(body.score.overall.length).toBeGreaterThan(20);
    expect(body.swing.signal).toBe("BUY");
    expect(body.swing.entry).toContain("980");
    expect(body.swing.stop).toContain("950");
    expect(body.scope.investmentThesis.length).toBeGreaterThan(10);
  });

  test("no stored swing signal → honest NOT ON BOARD block, never an invented one", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.signalRecord = [];
    const res = await GET(request("?ticker=TESTCO"));
    const body = (await res.json()) as { swing: { signal: string; plain: string } };
    expect(body.swing.signal).toBe("NOT ON BOARD");
    expect(body.swing.plain).toContain("did not make the cut");
  });

  test("legacy swing evidence without setup/quality → narrated as predating the upgrade, never a guessed setup grade", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.signalRecord = [
      {
        kind: "SWING",
        ticker: "TESTCO",
        generatedAtKey: "2026-11-25",
        createdAt: new Date("2026-11-25T10:00:00Z"),
        evidenceJson: JSON.stringify({
          entryLow: 980,
          entryHigh: 1000,
          stop: 950,
          target: 1080,
          conviction: "HIGH",
          signal: "BUY",
          riskRewardRatio: 2.2,
          notes: ["legacy note"],
        }),
      },
    ];
    const res = await GET(request("?ticker=TESTCO"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { swing: { signal: string; bullets: string[]; risks: string[] } };
    expect(body.swing.signal).toBe("BUY");
    expect(body.swing.bullets.some((b) => b.includes("predates the setup-grading upgrade"))).toBe(true);
    expect(body.swing.bullets.some((b) => b.includes("No clean setup"))).toBe(false);
    expect(body.swing.risks.some((r) => r.includes("Setup quality is only"))).toBe(false);
  });

  test("stored EXIT read + measurable ranker → the investment block narrates both engines in plain words", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.signalRecord = [
      {
        kind: "EXIT",
        ticker: "TESTCO",
        verdict: "HOLD",
        generatedAtKey: "2026-11-25",
        createdAt: new Date("2026-11-25T10:00:00Z"),
        evidenceJson: JSON.stringify({ conviction: "MEDIUM", horizonMonths: 6, reasons: ["Quality intact"], source: "exit-signals" }),
      },
    ];
    detailFixture = {
      ...DETAIL_FIXTURE,
      ranker: {
        mode: "RULE MODE",
        strictModesPassed: ["STRICT DEFENSIVE"],
        longTermInvestmentScore: 72,
        ruleModeScorePct: 75,
        pillars: [],
        gates: { anyTriggered: false, triggeredCount: 0, gates: [], effect: "" },
        categoryPasses: [],
        gated: false,
        summary: "test",
        weightsUsed: { businessQuality: 20, growth: 15, roceRoic: 15, financialStrength: 15, cashFlow: 15, management: 10, valuation: 10 },
      },
    } as unknown as Record<string, unknown>;
    const res = await GET(request("?ticker=TESTCO"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      investment: {
        headline: string;
        ltis: number | null;
        ruleModeScorePct: number | null;
        exitVerdict: string | null;
        holdHorizonMonths: number | null;
        plain: string;
        dataCaveat: string | null;
      };
    };
    expect(body.investment.headline).toContain("long-term candidate");
    expect(body.investment.ltis).toBe(72);
    expect(body.investment.ruleModeScorePct).toBe(75);
    expect(body.investment.exitVerdict).toBe("HOLD");
    expect(body.investment.holdHorizonMonths).toBe(6);
    expect(body.investment.plain).toContain("72/100");
    expect(body.investment.plain).toContain("HOLD");
    expect(body.investment.dataCaveat).toBeNull();
  });

  test("no stored exit read and no ranker → the investment block states the honest blank", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.signalRecord = [];
    const res = await GET(request("?ticker=TESTCO"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { investment: { headline: string; ltis: number | null; plain: string; dataCaveat: string | null } };
    expect(body.investment.ltis).toBeNull();
    expect(body.investment.headline).toContain("no clean long-term read");
    expect(body.investment.plain).toContain("honest blank");
    expect(body.investment.dataCaveat).toContain("ranker abstained");
  });

  test("abstained prediction → the scope block names the abstain", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    seed.predictionSnapshot = [
      { ticker: "TESTCO", dateKey: "2026-11-20", method: "forward-prediction", basePct: null, bearPct: null, bullPct: null, confidence: "LOW" },
    ];
    const res = await GET(request("?ticker=TESTCO"));
    const body = (await res.json()) as { scope: { prediction: { plain: string } | null } };
    expect(body.scope.prediction!.plain).toContain("abstained");
  });

  test("analytics failure → 500 with the error surfaced, not a crash", async () => {
    seed.company = [{ id: "c1", ticker: "TESTCO" }];
    detailThrows = true;
    const res = await GET(request("?ticker=TESTCO"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });
});
