import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FundRow {
  id: string;
  schemeName: string;
  amfiCode: string | null;
  fundHouse: string | null;
  category: string | null;
  tier: string;
  nav: number | null;
  navDate: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  portfolioTurnoverPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  exitLoadNote: string | null;
  benchmarkLabel: string | null;
  termsSourceUrl: string | null;
  termsUpdatedAt: Date | null;
  fundScore: number | null;
  analysisJson: string | null;
  analysisAt: Date | null;
  holdings: Array<{ stockName: string; ticker: string | null; weightPct: number }>;
}

const fundRows: FundRow[] = [];
let signalRecords: Array<{ kind: string; strategy: string; ticker: string; data?: Record<string, unknown> }> = [];

const db = {
  mutualFund: {
    findMany: async ({ where }: { where: { tier?: string } }) => {
      let rows = [...fundRows];
      if (where?.tier != null) rows = rows.filter((r) => r.tier === where.tier);
      return rows.map((r) => ({ ...r, holdings: r.holdings.map((h) => ({ ...h })) }));
    },
    findFirst: async ({ where }: { where: { OR?: Array<{ id?: string; schemeName?: string }> } }) => {
      for (const clause of where?.OR ?? []) {
        const found = fundRows.find((r) => (clause.id != null && r.id === clause.id) || (clause.schemeName != null && r.schemeName === clause.schemeName));
        if (found != null) return { ...found, holdings: found.holdings.map((h) => ({ ...h })) };
      }
      return null;
    },
  },
  signalRecord: {
    findFirst: async () => null,
    create: async ({ data }: { data: { kind: string; strategy: string; ticker: string } }) => {
      signalRecords.push(data);
      return data;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=mutual-fund-ai-api-test-real"
)) as typeof import("../../src/lib/ai/universal");

const aiReply = JSON.stringify({
  aiSignal: "BUY",
  aiConviction: "HIGH",
  scorePct: 84,
  cellFitRead: "the scheme fills the Far Away (7-year-plus) cell as a bellwether index filler",
  costRead: "the 0.18% expense ratio sits inside the index excellent band",
  riskRead: "the very-high label fits a 100% equity scheme held 7 years or more",
  findings: [
    { ruleId: "MH-163", verdict: "PASS", evidence: "the direct plan is named on the scheme" },
    { ruleId: "MH-164", verdict: "PASS", evidence: "the growth option keeps payouts compounding" },
    { ruleId: "MH-252", verdict: "PASS", evidence: "the scheme tracks the Nifty 50 bellwether" },
    { ruleId: "MH-272", verdict: "PASS", evidence: "the supplied cell map places it STRONG in the Far Away cell" },
    { ruleId: "MH-247", verdict: "PASS", evidence: "an 11-year track record clears the five-year bar" },
    { ruleId: "MFI-067", verdict: "PASS", evidence: "the legacy bellwether rule agrees" },
    { ruleId: "MH-208", verdict: "ABSTAIN", evidence: "not a debt scheme — out of scope" },
  ],
  confirmation: {
    action: "CONFIRM",
    finalSignal: "BUY",
    reason: "the direct-growth form, the bellwether index and the honest cost band keep the automated signal standing [MH-163 · MH-252 · MH-272]",
    ruleIds: ["MH-163", "MH-252", "MH-272"],
  },
  riskFlags: [],
  summary: "A bellwether index filler for the Far Away cell under the two-book rulebook.",
});

const universalMaskFactory = () => ({
  ...realUniversal,
  aiClient: async () => {
    if (!process.env.CC_AI_CONFIG_FILE) {
      throw new Error(realUniversal.AI_NOT_CONFIGURED_ERROR);
    }
    return {
      provider: realUniversal.AI_PROVIDERS[0]!,
      model: "glm-test",
      modelAuto: false,
      baseUrl: null,
      chat: { completions: { create: async () => ({ choices: [{ message: { content: aiReply } }] }) } },
      functions: { invoke: async () => [] },
    } as unknown as Awaited<ReturnType<typeof realUniversal.aiClient>>;
  },
});
mock.module(require.resolve("../../src/lib/ai/universal"), universalMaskFactory);
mock.module("../../src/lib/ai/universal", universalMaskFactory);

const { armAiTestConfig } = await import("../helpers/ai-config-fixture");

const ROUTE_PATH = require.resolve("../../src/app/api/mutual-fund-ai/route");
const { GET: mutualFundAiGET, POST: mutualFundAiPOST } = (await import(ROUTE_PATH + "?iso=mutual-fund-ai-api-test")) as {
  GET: (request: Request) => Promise<Response>;
  POST: (request: Request) => Promise<Response>;
};

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

const holdingsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ stockName: `Holding ${i + 1}`, ticker: `H${i + 1}`, weightPct: 100 / n }));

function seedFunds(): void {
  fundRows.length = 0;
  signalRecords = [];
  const analysis = JSON.stringify({
    investorScores: { combinedScore: 84, rows: [{ id: "monika-halan", score: 84 }] },
    riskMetrics: { volPct: 14.2, sharpe: 1.1, sortino: 1.4, betaPct: 99, alphaPct: 0.4, trackingErrorPct: 0.05, maxDrawdownPct: -32, monthsUnderwater: 9 },
    holdingsQuality: { analysedCount: 40, weightedIi: 71, weightedCompounder: 68, weightedGrowth: 66 },
    pillars: [
      { label: "PERFORMANCE", score: 21, max: 25 },
      { label: "HOLDINGS QUALITY", score: 18, max: 25 },
      { label: "COSTS & SCALE", score: 23, max: 25 },
      { label: "RISK DISCIPLINE", score: 13, max: 25 },
    ],
    prediction: { label: "NEUTRAL" },
  });
  fundRows.push(
    {
      id: "fund-index-1",
      schemeName: "Probe Nifty 50 Index Fund · Direct Plan · Growth",
      amfiCode: "120503",
      fundHouse: "Probe AMC",
      category: "Index",
      tier: "deep",
      nav: 148.2,
      navDate: "2026-12-04",
      aumCr: 5200,
      expenseRatioPct: 0.18,
      portfolioTurnoverPct: 5,
      return1yPct: 12,
      return3yCagrPct: 14,
      return5yCagrPct: 13,
      returnSiP5yXirrPct: 12.5,
      riskLevel: "Very High",
      fundManager: "Probe Manager",
      inceptionDateKey: "2015-06-30",
      exitLoadNote: "Nil exit load",
      benchmarkLabel: "Nifty 50 TRI",
      termsSourceUrl: null,
      termsUpdatedAt: null,
      fundScore: 82,
      analysisJson: analysis,
      analysisAt: new Date(),
      holdings: holdingsOf(50),
    },
    {
      id: "fund-debt-1",
      schemeName: "Probe Banking & PSU Debt Fund · Direct Plan · Growth",
      amfiCode: "120504",
      fundHouse: "Probe AMC",
      category: "Debt",
      tier: "deep",
      nav: 42.6,
      navDate: "2026-12-03",
      aumCr: 3200,
      expenseRatioPct: 0.35,
      portfolioTurnoverPct: 60,
      return1yPct: 7.2,
      return3yCagrPct: 7.0,
      return5yCagrPct: 6.8,
      returnSiP5yXirrPct: 6.6,
      riskLevel: "Low to Moderate",
      fundManager: "Probe Manager",
      inceptionDateKey: "2014-01-31",
      exitLoadNote: "Nil exit load",
      benchmarkLabel: "CRISIL Banking & PSU Debt Index",
      termsSourceUrl: null,
      termsUpdatedAt: null,
      fundScore: 78,
      analysisJson: analysis,
      analysisAt: new Date(),
      holdings: holdingsOf(32),
    },
    {
      id: "fund-sectoral-1",
      schemeName: "Probe PSU Thematic Fund · Regular Plan · IDCW Option",
      amfiCode: "120505",
      fundHouse: "Probe AMC",
      category: "Sectoral/Thematic",
      tier: "deep",
      nav: 28.9,
      navDate: "2026-12-02",
      aumCr: 900,
      expenseRatioPct: 2.3,
      portfolioTurnoverPct: 180,
      return1yPct: 22,
      return3yCagrPct: 19,
      return5yCagrPct: 15,
      returnSiP5yXirrPct: 14,
      riskLevel: "Very High",
      fundManager: "Probe Manager",
      inceptionDateKey: "2019-03-31",
      exitLoadNote: "1% if redeemed within 365 days",
      benchmarkLabel: "Nifty PSU Bank TRI",
      termsSourceUrl: null,
      termsUpdatedAt: null,
      fundScore: 66,
      analysisJson: analysis,
      analysisAt: new Date(),
      holdings: holdingsOf(22),
    },
  );
}

beforeEach(() => {
  seedFunds();
  delete process.env.CC_AI_CONFIG_FILE;
  realUniversal.invalidateAiClientCache();
});

describe("GET /api/mutual-fund-ai — the Halan money-box board + the per-fund deep read", () => {
  test("the board (no id): every deep fund read on the rulebook, the byCell map and the 485-item coverage", async () => {
    const res = await mutualFundAiGET(new Request("http://localhost/api/mutual-fund-ai"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    const board = d.board as {
      rows: Array<{ fundId: string; schemeName: string; verdict: string; scorePct: number | null; cells: Array<{ cell: string; fit: string }> }>;
      scanned: number;
      strongFit: number;
      notFit: number;
      byCell: Record<string, Array<{ fundId: string }>>;
      deepFunds: number;
      asOfKey: string;
    };
    expect(board.scanned).toBe(3);
    expect(board.deepFunds).toBe(3);
    expect(board.strongFit).toBe(2);
    expect(board.notFit).toBe(1);
    const index = board.rows.find((r) => r.fundId === "fund-index-1");
    expect(index?.verdict).toBe("STRONG FIT");
    expect(index?.cells.find((c) => c.cell === "LONG")?.fit).toBe("STRONG");
    const debt = board.rows.find((r) => r.fundId === "fund-debt-1");
    expect(debt?.verdict).toBe("STRONG FIT");
    expect(debt?.cells.find((c) => c.cell === "EMERGENCY")?.fit).toBe("STRONG");
    const sectoral = board.rows.find((r) => r.fundId === "fund-sectoral-1");
    expect(sectoral?.verdict).toBe("NOT FIT");
    expect(board.byCell.EMERGENCY.map((r) => r.fundId)).toContain("fund-debt-1");
    expect(board.byCell.LONG.map((r) => r.fundId)).toContain("fund-index-1");
    const rb = d.rulebook as { totalItems: number; measuredItems: number; aiRequiredItems: number };
    expect(rb.totalItems).toBe(485);
    expect(rb.measuredItems).toBe(49);
    expect(rb.aiRequiredItems).toBe(436);
    expect(d.disclaimer).toContain("never investment advice");
  });

  test("an unknown id → 404, never a guessed read", async () => {
    const res = await mutualFundAiGET(new Request("http://localhost/api/mutual-fund-ai?id=nope"));
    expect(res.status).toBe(404);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("no stored mutual fund row");
  });

  test("a full per-fund read: deterministic legs + cell map + the AI verdict + the MUTUAL_FUND and AI_CONFIRM ledger writes", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const res = await mutualFundAiGET(new Request("http://localhost/api/mutual-fund-ai?id=fund-index-1"));
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.fund).toMatchObject({ id: "fund-index-1", category: "Index" });
      const det = d.deterministic as {
        legs: Array<{ id: string; pass: boolean | null }>;
        cells: Array<{ cell: string; fit: string }>;
        measurableLegs: number;
        passedLegs: number;
        signal: { verdict: string; scorePct: number | null };
      };
      expect(det.signal.verdict).toBe("STRONG FIT");
      expect(det.cells.find((c) => c.cell === "LONG")?.fit).toBe("STRONG");
      expect(det.legs.find((l) => l.id === "MH-252")?.pass).toBe(true);
      const ai = d.ai as { aiSignal: string; cellFitRead: string | null; findings: unknown[]; degraded: boolean; confirmation: { action: string; finalSignal: string } | null };
      expect(ai.aiSignal).toBe("BUY");
      expect(ai.degraded).toBe(false);
      expect(ai.findings).toHaveLength(7);
      expect(ai.confirmation?.action).toBe("CONFIRM");
      expect(ai.confirmation?.finalSignal).toBe("BUY");
      const automated = d.automatedSignal as { signal: string; source: string };
      expect(automated.signal).toBe("STRONG FIT");
      expect(automated.source).toContain("money-box");
      const kinds = signalRecords.map((r) => r.kind).sort();
      expect(kinds).toEqual(["AI_CONFIRM", "MUTUAL_FUND"]);
      const lw = d.ledgerWrite as { written: number; skipped: number };
      expect(lw.written).toBe(1);
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("without an AI key the route still serves the deterministic legs with the degraded note and writes nothing", async () => {
    const res = await mutualFundAiGET(new Request("http://localhost/api/mutual-fund-ai?id=fund-debt-1"));
    expect(res.status).toBe(200);
    const d = await json(res);
    const ai = d.ai as { degraded: boolean; degradedNote: string | null; aiSignal: string };
    expect(ai.degraded).toBe(true);
    expect(ai.aiSignal).toBe("NONE");
    expect(ai.degradedNote).toContain("not configured");
    const det = d.deterministic as { signal: { verdict: string } };
    expect(det.signal.verdict).toBe("STRONG FIT");
    expect(signalRecords.length).toBe(0);
    expect(d.ledgerWrite).toBeNull();
  });
});

describe("POST /api/mutual-fund-ai — the best-funds podium AI validation", () => {
  test("a body without validateBest → 400", async () => {
    const res = await mutualFundAiPOST(
      new Request("http://localhost/api/mutual-fund-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }),
    );
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("validateBest");
  });

  test("the validation run: every podium pick re-read by the AI with CONFIRM + reasons, persisted as AI_CONFIRM", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const res = await mutualFundAiPOST(
        new Request("http://localhost/api/mutual-fund-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ validateBest: true, topN: 3 }) }),
      );
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.podiumSize).toBe(3);
      expect(d.fundsEvaluated).toBe(3);
      const reads = d.reads as Array<{
        rank: number;
        fundId: string;
        schemeName: string;
        compositeScore: number | null;
        ai: { aiSignal: string; degraded: boolean; confirmation: { action: string; finalSignal: string; reason: string; ruleIds: string[] } | null };
      }>;
      expect(reads).toHaveLength(3);
      expect(reads.every((r) => r.ai.degraded === false)).toBe(true);
      expect(reads.every((r) => r.ai.confirmation?.action === "CONFIRM")).toBe(true);
      expect(reads[0]?.rank).toBe(1);
      expect(reads[0]?.compositeScore).not.toBeNull();
      expect(reads[0]?.ai.confirmation?.reason).toContain("[MH-163");
      expect(typeof d.summary).toBe("string");
      expect((d.summary as string)).toContain("CONFIRM/UPGRADE");
      const confirms = signalRecords.filter((r) => r.kind === "AI_CONFIRM");
      expect(confirms.length).toBe(3);
      expect(confirms.every((r) => r.strategy === "mutualfund-ai-confirmation:halan")).toBe(true);
      const mfReads = signalRecords.filter((r) => r.kind === "MUTUAL_FUND");
      expect(mfReads.length).toBe(3);
      expect(mfReads.every((r) => r.strategy === "halan-money-box")).toBe(true);
    } finally {
      arm.restore();
    }
  }, 30_000);

  test("the honest empty podium: no deep funds → empty reads with the honest note", async () => {
    fundRows.length = 0;
    const res = await mutualFundAiPOST(
      new Request("http://localhost/api/mutual-fund-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ validateBest: true }) }),
    );
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    expect(d.podiumSize).toBe(0);
    expect((d.reads as unknown[]).length).toBe(0);
    expect(d.summary).toContain("honestly empty");
    expect(signalRecords.length).toBe(0);
  });
});
