import { beforeEach, describe, expect, mock, test } from "bun:test";
import { queryRows, type Row, type Seed } from "../helpers/fake-prisma-db";

const MODEL_TABLES = ["mutualFund"] as const;

let seed: Seed = {};
let dbThrows = false;

function fakeDbOf(): Record<string, unknown> {
  const db: Record<string, Record<string, unknown>> = {};
  for (const t of MODEL_TABLES) {
    db[t] = {
      findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number; select?: unknown }) => {
        if (dbThrows) throw new Error("db boom");
        return queryRows(seed[t] ?? [], q);
      },
    };
  }
  return db as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const ROUTE_PATH = require.resolve("../../src/app/api/mutual-funds/best/route");
if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
const { GET } = (await import(ROUTE_PATH + "?iso=mf-best-api-test")) as typeof import("../../src/app/api/mutual-funds/best/route");

beforeEach(() => {
  seed = {};
  dbThrows = false;
});

function request(url: string): Request {
  return new Request(`http://localhost/api/mutual-funds/best${url}`);
}

function fundRow(id: string, schemeName: string, overrides?: Row): Row {
  return {
    id,
    schemeName,
    fundHouse: "Test House",
    category: "Equity: Flexi Cap",
    aumCr: 5000,
    expenseRatioPct: 0.6,
    return1yPct: 14,
    return3yCagrPct: 16,
    return5yCagrPct: 15,
    returnSiP5yXirrPct: 12.5,
    riskLevel: "Very High",
    inceptionDateKey: "2015-04-01",
    fundScore: 78,
    analysisJson: null,
    holdings: [],
    tier: "deep",
    ...overrides,
  };
}

function analysisJson(opts?: {
  combinedScore?: number;
  halan?: number;
  pillars?: Array<{ label: string; score: number | null; max: number }>;
  holdingsQuality?: { analysedCount?: number | null; weightedIi?: number | null; weightedCompounder?: number | null; weightedGrowth?: number | null };
  outlook?: string | null;
  sharpe?: number;
  volPct?: number;
  sortino?: number;
  maxDrawdownPct?: number;
  monthsUnderwater?: number;
}): string {
  return JSON.stringify({
    investorScores: {
      combinedScore: opts?.combinedScore ?? 70,
      rows: [
        { id: "monika-halan", score: opts?.halan ?? 72 },
      ],
    },
    riskMetrics: {
      volPct: opts?.volPct ?? 14,
      sharpe: opts?.sharpe ?? 1.1,
      sortino: opts?.sortino ?? 1.3,
      betaPct: 92,
      alphaPct: 3,
      ...(opts?.maxDrawdownPct != null ? { maxDrawdownPct: opts.maxDrawdownPct } : {}),
      ...(opts?.monthsUnderwater != null ? { monthsUnderwater: opts.monthsUnderwater } : {}),
    },
    pillars: opts?.pillars ?? [
      { label: "PERFORMANCE", score: 22, max: 25 },
      { label: "HOLDINGS QUALITY", score: 23, max: 25 },
      { label: "COSTS & SCALE", score: 20, max: 25 },
      { label: "RISK DISCIPLINE", score: 21, max: 25 },
    ],
    holdingsQuality: opts?.holdingsQuality ?? { analysedCount: 30, weightedIi: 71, weightedCompounder: 66, weightedGrowth: 68 },
    prediction: { label: opts?.outlook === undefined ? "FAVOURABLE" : opts.outlook },
  });
}

describe("GET /api/mutual-funds/best — the best-fund recommendation route", () => {
  test("no deep funds stored → the honest empty answer (HTTP 200, never an error)", async () => {
    seed.mutualFund = [];
    const res = await GET(request(""));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; fundsEvaluated: number; categories: unknown[]; overall: unknown[] };
    expect(body.ok).toBe(true);
    expect(body.fundsEvaluated).toBe(0);
    expect(body.categories).toEqual([]);
    expect(body.overall).toEqual([]);
  });

  test("db failure → 500 with the error surfaced, not a crash", async () => {
    seed.mutualFund = [];
    dbThrows = true;
    const res = await GET(request(""));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  test("deep funds → podium per category with composite, plain reasons naming pillars, masters and holdings quality", async () => {
    seed.mutualFund = [
      fundRow("f1", "Test Flexi Cap Fund · Direct Plan · Growth", {
        fundScore: 82,
        returnSiP5yXirrPct: null,
        analysisJson: analysisJson({ combinedScore: 74, sharpe: 1.3, outlook: null }),
      }),
      fundRow("f2", "Test Flexi Cap Fund · Regular Plan · Growth", { fundScore: 70, expenseRatioPct: 1.4, analysisJson: analysisJson({ combinedScore: 62, sharpe: 0.9 }) }),
      fundRow("f3", "Test Theme Fund · Direct Plan · Growth", {
        category: "Sectoral/Thematic",
        fundScore: 66,
        analysisJson: analysisJson({ combinedScore: 55, outlook: "CAUTION", volPct: 24 }),
      }),
    ];
    const res = await GET(request(""));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      fundsEvaluated: number;
      categories: Array<{ category: string; fundsEvaluated: number; picks: Array<{ rank: number; fundId: string; compositeScore: number | null; reasons: string[]; cautions: string[] }>; categoryMedian3y: number | null; note: string }>;
      overall: Array<{ fundId: string; category: string }>;
      methodology: string;
      honestGaps: string[];
    };
    expect(body.ok).toBe(true);
    expect(body.fundsEvaluated).toBe(3);
    expect(body.categories.length).toBe(2);
    const flexi = body.categories.find((c) => c.category === "Equity: Flexi Cap")!;
    expect(flexi.fundsEvaluated).toBe(2);
    expect(flexi.picks[0]!.fundId).toBe("f1");
    expect(flexi.picks[0]!.compositeScore).not.toBeNull();
    expect(flexi.picks[0]!.reasons.some((r) => r.includes("PERFORMANCE pillar"))).toBe(true);
    expect(flexi.picks[0]!.reasons.some((r) => r.includes("holdings average"))).toBe(true);
    expect(flexi.picks[0]!.reasons.some((r) => r.includes("Direct + Growth plan"))).toBe(true);
    expect(flexi.picks[0]!.reasons.some((r) => r.includes("fund-hygiene verdict"))).toBe(true);
    expect(flexi.picks[0]!.reasons.some((r) => r.includes("Monika Halan"))).toBe(true);
    expect(flexi.picks[1]!.reasons.some((r) => r.includes("SIP investors"))).toBe(true);
    expect(flexi.categoryMedian3y).not.toBeNull();
    expect(flexi.note).toContain("scheme(s) evaluated");
    const thematic = body.categories.find((c) => c.category === "Sectoral/Thematic")!;
    expect(thematic.picks[0]!.cautions.some((c) => c.includes("sectoral/thematic"))).toBe(true);
    expect(thematic.picks[0]!.cautions.some((c) => c.includes("CAUTION"))).toBe(true);
    expect(body.overall.length).toBeGreaterThan(0);
    expect(body.overall[0]!.fundId).toBe("f1");
    expect(body.methodology.length).toBeGreaterThan(50);
    expect(body.honestGaps).toEqual([]);
  });

  test("perCategory=1 caps each category podium at one pick; overall honours its own floor", async () => {
    seed.mutualFund = [
      fundRow("f1", "Test Flexi A · Direct Plan · Growth", { fundScore: 82 }),
      fundRow("f2", "Test Flexi B · Direct Plan · Growth", { fundScore: 74 }),
      fundRow("f3", "Test Index Fund · Direct Plan · Growth", { category: "Equity: Large Cap", fundScore: 60 }),
    ];
    const res = await GET(request("?perCategory=1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { categories: Array<{ picks: unknown[] }>; overall: unknown[] };
    expect(body.categories.every((c) => c.picks.length <= 1)).toBe(true);
    expect(body.overall.length).toBeLessThanOrEqual(6);
  });

  test("thin funds with no measurable legs → the category lands in honestGaps, never a guessed podium", async () => {
    seed.mutualFund = [
      fundRow("f1", "Test Thin Fund", {
        fundScore: null,
        category: "Equity: Mid Cap",
        aumCr: null,
        expenseRatioPct: null,
        return1yPct: null,
        return3yCagrPct: null,
        return5yCagrPct: null,
        returnSiP5yXirrPct: null,
        riskLevel: null,
        inceptionDateKey: null,
        analysisJson: null,
      }),
    ];
    const res = await GET(request(""));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { honestGaps: string[]; overall: unknown[]; categories: Array<{ category: string; picks: Array<{ compositeScore: number | null; fundId: string }> }> };
    expect(body.honestGaps.some((g) => g.includes("Equity: Mid Cap") && g.includes("no fund carries enough measured data"))).toBe(true);
    const midCap = body.categories.find((c) => c.category === "Equity: Mid Cap")!;
    expect(midCap.picks.length).toBe(0);
    expect(body.overall.length).toBe(0);
  });

  test("corrupt analysisJson never crashes the route — the fund simply loses its stored evidence legs", async () => {
    seed.mutualFund = [fundRow("f1", "Test Corrupt Fund · Direct Plan · Growth", { analysisJson: "{not json" })];
    const res = await GET(request(""));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; fundsEvaluated: number };
    expect(body.ok).toBe(true);
    expect(body.fundsEvaluated).toBe(1);
  });

  test("three measured peers in one category: the Sortino downside leg orders the podium and narrates itself; stored drawdown + underwater fields map through", async () => {
    seed.mutualFund = [
      fundRow("m1", "Test Mid Cap Alpha · Direct Plan · Growth", {
        category: "Equity: Mid Cap",
        fundScore: 75,
        returnSiP5yXirrPct: null,
        analysisJson: analysisJson({ sortino: 1.9, maxDrawdownPct: -45, monthsUnderwater: 18, outlook: null, pillars: [], holdingsQuality: { analysedCount: 2 } }),
      }),
      fundRow("m2", "Test Mid Cap Beta · Direct Plan · Growth", {
        category: "Equity: Mid Cap",
        fundScore: 75,
        returnSiP5yXirrPct: null,
        analysisJson: analysisJson({ sortino: 1.1, outlook: null, pillars: [], holdingsQuality: { analysedCount: 2 } }),
      }),
      fundRow("m3", "Test Mid Cap Gamma · Direct Plan · Growth", {
        category: "Equity: Mid Cap",
        fundScore: 75,
        returnSiP5yXirrPct: null,
        analysisJson: analysisJson({ sortino: 0.5, outlook: null, pillars: [], holdingsQuality: { analysedCount: 2 } }),
      }),
    ];
    const res = await GET(request(""));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      categories: Array<{ category: string; picks: Array<{ fundId: string; compositeScore: number | null; reasons: string[]; cautions: string[] }>; categoryMedian3y: number | null }>;
      overall: Array<{ fundId: string }>;
    };
    expect(body.ok ?? true).not.toBe(false);
    const midCap = body.categories.find((c) => c.category === "Equity: Mid Cap")!;
    expect(midCap.picks.length).toBe(3);
    expect(midCap.picks[0]!.fundId).toBe("m1");
    expect(midCap.picks[0]!.compositeScore!).toBeGreaterThan(midCap.picks[2]!.compositeScore!);
    expect(midCap.picks[0]!.reasons.some((r) => r.includes("Downside discipline"))).toBe(true);
    expect(midCap.picks[0]!.reasons.some((r) => r.includes("Sortino"))).toBe(true);
    expect(midCap.picks[0]!.cautions.some((c) => c.includes("worst measured drawdown"))).toBe(true);
    expect(midCap.picks[0]!.cautions.some((c) => c.includes("months underwater"))).toBe(true);
    expect(body.overall[0]!.fundId).toBe("m1");
  });
});
