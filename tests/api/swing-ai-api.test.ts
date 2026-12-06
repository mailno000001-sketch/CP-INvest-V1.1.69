import { beforeEach, describe, expect, mock, test } from "bun:test";

interface PriceRow {
  ticker: string;
  dateKey: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

const priceRows: PriceRow[] = [];
const sectorIndexRows: Array<{ indexKey: string; dateKey: string; close: number; volume: bigint | null }> = [];
const financialYearRows: Array<{ year: number; eps: number | null; revenue: number | null; grossProfit: number | null; company: { ticker: string } }> = [];

let companyRow: { ticker: string; name: string } | null = null;

const db = {
  company: {
    findFirst: async ({ where }: { where: { ticker: string } }) =>
      companyRow != null && companyRow.ticker === where.ticker ? { ...companyRow } : null,
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker?: string } }) =>
      priceRows.filter((p) => (where.ticker ? p.ticker === where.ticker : true)).map((p) => ({ ...p })),
  },
  sectorIndexPoint: {
    findMany: async ({ where }: { where: { indexKey?: string } }) =>
      sectorIndexRows.filter((r) => (where.indexKey ? r.indexKey === where.indexKey : true)).map((r) => ({ ...r })),
  },
  financialYear: {
    findMany: async () => financialYearRows.map((r) => ({ ...r })),
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=swing-ai-api-test-real"
)) as typeof import("../../src/lib/ai/universal");

const aiReply = JSON.stringify({
  aiSignal: "WATCH",
  aiConviction: "MEDIUM",
  scorePct: 58,
  findings: [
    { ruleId: "SW-152", verdict: "WATCH", evidence: "EPS CAGR 18.4% sits below the 20-25% quarterly band the canon prefers" },
    { ruleId: "SW-189", verdict: "ABSTAIN", evidence: "not decidable from supplied data" },
    { ruleId: "SW-206", verdict: "PASS", evidence: "group read consistent" },
    { ruleId: "SW-454", verdict: "PASS", evidence: "checklist consistent" },
  ],
  catalyst: "capex ramp",
  earningsQuality: "clean",
  riskFlags: [],
  summary: "A constructive Stage 2 read with the catalyst unverified.",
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

const ROUTE_PATH = require.resolve("../../src/app/api/swing-ai/route");
const { GET: swingAiGET } = (await import(ROUTE_PATH + "?iso=swing-ai-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

function seedUptrendBars(ticker: string, n = 340): void {
  priceRows.length = 0;
  for (let i = 0; i < n; i++) {
    const c = 100 + i * 1.1 + Math.sin(i / 5) * 3;
    priceRows.push({
      ticker,
      dateKey: `2026-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      open: c,
      high: c + 2,
      low: c - 2,
      close: c,
      volume: 1000 + i,
    });
  }
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  sectorIndexRows.length = 0;
  for (let i = 0; i < 300; i++) {
    const c = 22000 + i * 12 + Math.sin(i / 6) * 60;
    sectorIndexRows.push({ indexKey: "nifty-50", dateKey: `n${i}`, close: c, volume: BigInt(100000 + i) });
  }
  financialYearRows.length = 0;
  financialYearRows.push(
    { year: 2023, eps: 20, revenue: 1000, grossProfit: 300, company: { ticker: "TEST" } },
    { year: 2026, eps: 33.1, revenue: 1770, grossProfit: 570, company: { ticker: "TEST" } },
  );
  delete process.env.CC_AI_CONFIG_FILE;
  realUniversal.invalidateAiClientCache();
});

describe("GET /api/swing-ai — the Minervini AI rulebook deep read", () => {
  test("a missing ticker → 400 with the validation note", async () => {
    const res = await swingAiGET(new Request("http://localhost/api/swing-ai"));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("ticker query param required");
  });

  test("an unknown ticker → 404, never a guessed read", async () => {
    companyRow = null;
    const res = await swingAiGET(new Request("http://localhost/api/swing-ai?ticker=NOPE"));
    expect(res.status).toBe(404);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("no stored company row");
  });

  test("a thin price history → 422 with the honest-bar-count note", async () => {
    companyRow = { ticker: "TEST", name: "Test Industries" };
    seedUptrendBars("TEST", 40);
    const res = await swingAiGET(new Request("http://localhost/api/swing-ai?ticker=TEST"));
    expect(res.status).toBe(422);
    const d = await json(res);
    expect(d.error).toContain("40 stored price rows");
  });

  test("a full read: deterministic block + AI verdict + rulebook stats + disclaimer", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      companyRow = { ticker: "TEST", name: "Test Industries" };
      seedUptrendBars("TEST", 340);
      const res = await swingAiGET(new Request("http://localhost/api/swing-ai?ticker=TEST"));
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ticker).toBe("TEST");
      const det = d.deterministic as { stage?: { stage?: number }; proximity?: { tier?: string }; trendTemplate?: { score?: number } };
      expect(det.stage?.stage).toBe(2);
      expect(det.proximity?.tier).toBe("NEW_HIGH");
      expect(det.trendTemplate?.score).toBeGreaterThan(0);
      const ai = d.ai as { aiSignal: string; findings: unknown[]; summary: string; degraded: boolean };
      expect(ai.aiSignal).toBe("WATCH");
      expect(ai.findings).toHaveLength(4);
      expect(ai.summary).toContain("Stage 2");
      expect(ai.degraded).toBe(false);
      const rb = d.rulebook as { totalItems: number; measuredItems: number; aiRequiredItems: number };
      expect(rb.totalItems).toBe(532);
      expect(rb.measuredItems).toBe(44);
      expect(rb.aiRequiredItems).toBe(488);
      expect(d.disclaimer).toContain("never investment advice");
    } finally {
      arm.restore();
    }
  });

  test("without an AI key the route still serves the deterministic block with the degraded note", async () => {
    companyRow = { ticker: "NOKEY", name: "No Key Industries" };
    seedUptrendBars("NOKEY", 340);
    const res = await swingAiGET(new Request("http://localhost/api/swing-ai?ticker=NOKEY"));
    expect(res.status).toBe(200);
    const d = await json(res);
    const ai = d.ai as { degraded: boolean; degradedNote: string | null; aiSignal: string };
    expect(ai.degraded).toBe(true);
    expect(ai.aiSignal).toBe("NONE");
    expect(ai.degradedNote).toContain("not configured");
    const det = d.deterministic as { stage?: unknown };
    expect(det.stage).toBeDefined();
  });
});
