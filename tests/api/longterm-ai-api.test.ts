import { beforeEach, describe, expect, mock, test } from "bun:test";

interface CompanyRow {
  id: string;
  ticker: string;
  name: string;
  companyType: string;
  sector: string;
  industry: string;
  marketCapCr: number | null;
}

const companyRows: CompanyRow[] = [];
const priceRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
let signalRecords: unknown[] = [];

const db = {
  company: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const ticker = where?.ticker;
      if (typeof ticker === "string") {
        return companyRows.find((c) => c.ticker === ticker) ?? null;
      }
      return null;
    },
  },
  stockPricePoint: {
    findFirst: async ({ where }: { where: { ticker?: string } }) => {
      const rows = priceRows.filter((p) => (where?.ticker != null ? p.ticker === where.ticker : true));
      return rows.length > 0 ? { ...rows[rows.length - 1]! } : null;
    },
  },
  signalRecord: {
    findFirst: async () => null,
    create: async ({ data }: { data: unknown }) => {
      signalRecords.push(data);
      return data;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=longterm-ai-api-test-real"
)) as typeof import("../../src/lib/ai/universal");

const deepReply = JSON.stringify({
  aiSignal: "BUY",
  aiConviction: "HIGH",
  scorePct: 84,
  lynchCategoryRead: "a fast grower in a slow-growth industry — the land of the tenbaggers",
  mukherjeaFilterRead: "ten straight years above both twin-filter legs",
  valuationRead: "PEG under the fair-price rule with net cash on the balance sheet",
  findings: [
    { ruleId: "158", verdict: "PASS", evidence: "P/E under the growth rate on the supplied readings" },
    { ruleId: "167", verdict: "PASS", evidence: "net cash per the supplied balance sheet" },
    { ruleId: "LT-02", verdict: "PASS", evidence: "measured rule — trusted the supplied twin-filter reading" },
    { ruleId: "LT-34", verdict: "PASS", evidence: "the forensic leg passed per the deterministic reading" },
    { ruleId: "SMB-09", verdict: "PASS", evidence: "the four Buffett criteria are decidable on the supplied facts" },
    { ruleId: "PLB-38", verdict: "WATCH", evidence: "the years-three-and-four patience discipline applies" },
  ],
  confirmation: {
    action: "CONFIRM",
    finalSignal: "BUY",
    reason: "The automated long-term read stands: the twin filter, the Lynch category and the fair-price rule all align [LT-02 · 158].",
    ruleIds: ["LT-02", "158"],
  },
  riskFlags: [],
  summary: "A decade-long holding case: consistent compounder economics at a fair price.",
});

let aiReply = deepReply;

const pickReplyForApi = JSON.stringify({
  bestTicker: "BEST",
  bestWhy: "BEST is the best long-term investment of the board: the only twin-filter passer on the supplied readings [LT-02], a fast grower under the fair-price rule [158] and the top masters consensus — the decade-long thesis both masters demand [SMB-09].",
  runnerUpTicker: "SECO",
  candidates: [
    { ticker: "BEST", aiRank: 1, verdict: "STRONG", scorePct: 84, keyStrengths: ["twin filter pass [LT-02]"], keyConcerns: [] },
    { ticker: "SECO", aiRank: 2, verdict: "QUALIFIED", scorePct: 61, keyStrengths: [], keyConcerns: ["no strict mode passed"] },
    { ticker: "THIR", aiRank: 3, verdict: "WATCH", scorePct: 52, keyStrengths: [], keyConcerns: ["twin filter fail [LT-02]"] },
  ],
  confirmation: {
    action: "CONFIRM",
    finalSignal: "BUY",
    reason: "The automated #1 stands as the best long-term investment under the full rulebook [LT-02 · 158].",
    ruleIds: ["LT-02", "158"],
  },
  riskFlags: [],
  summary: "One consistent compounder and two weaker alternatives.",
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

function detailOf(ticker: string): { profile: { ticker: string; name: string; marketCapCr: number | null }; detail: Record<string, unknown> } {
  const score = ticker === "BEST" ? 81 : 66;
  return {
    profile: { ticker, name: `${ticker} Industries`, marketCapCr: 42000 },
    detail: {
      financials: [
        { fiscalYear: "FY2024", year: 2024, revenue: 4600, ebitda: 1150, pat: 790, fcf: 680, totalDebt: 380, cash: 520, promoterHolding: 61, promoterPledge: 0, histPe: 30.1 },
        { fiscalYear: "FY2025", year: 2025, revenue: 5200, ebitda: 1300, pat: 900, fcf: 780, totalDebt: 400, cash: 600, promoterHolding: 61.2, promoterPledge: 0, histPe: 32.4 },
      ],
      lynchRules: {
        investor: "Peter Lynch", score: 74, verdict: "LYNCH-SOURCED PASS (74/100)", verdictKind: "good",
        checks: [], principles: [], applicable: 28, passed: 21, dataGap: 6,
        category: "FAST GROWER (20–25% growth)", why: "probe",
      },
      mukherjeaRules: {
        investor: "Saurabh Mukherjea", score: 87, verdict: "TEN-YEAR FILTER PORTFOLIO PASS (87/100)", verdictKind: "good",
        checks: [], principles: [], applicable: 14, passed: 12, dataGap: 1,
        coffeeCan: { status: "SAURABH MUKHERJEA PASS", yearsPassed: 10, yearsTested: 10 },
        maxEntryPe: 198.6, why: "probe",
      },
      greenblattRules: { investor: "Joel Greenblatt", score: 66, verdict: "probe", verdictKind: "good", checks: [], principles: [], applicable: 4, passed: 3, dataGap: 0, why: "probe" },
      investorRules: {
        rows: [
          { id: "coffee-can", investor: "Saurabh Mukherjea", approach: "probe", score: 87, verdict: "probe", verdictKind: "good", rulesMeasured: 14, rulesPassed: 12 },
          { id: "peter-lynch", investor: "Peter Lynch", approach: "probe", score: 74, verdict: "probe", verdictKind: "good", rulesMeasured: 28, rulesPassed: 21 },
          { id: "greenblatt-magic", investor: "Joel Greenblatt", approach: "probe", score: 66, verdict: "probe", verdictKind: "good", rulesMeasured: 4, rulesPassed: 3 },
        ],
        combinedScore: 78, combinedScoreRaw: 78, combinedVerdict: "probe", combinedKind: "good",
        investorsScored: 3, consensusWeights: null, precisionWeighted: false, consensusPrior: null,
        effectiveMasters: null, consensusBootstrap: null, why: "probe", disclaimer: "probe",
      },
      ranker: {
        mode: "RANKING MODE", strictModesPassed: ticker === "BEST" ? ["STRICT SAURABH MUKHERJEA"] : [],
        longTermInvestmentScore: score, ruleModeScorePct: 71, pillars: [], gates: { triggeredCount: 0, gates: [] },
        categoryPasses: [], gated: false, summary: "probe", weightsUsed: {},
      },
      coffeeCan: { status: ticker === "BEST" ? "SAURABH MUKHERJEA PASS" : "FAIL", yearsPassed: 10, yearsTested: 10 },
      compounder: { total: 72, grade: "Good", summary: "probe", components: [], missingData: [] },
      intelligentInvestor: { total: 76, grade: "Good", pillars: [], verdict: "PASS", why: "probe" },
      redFlags: { flags: [], highCount: 0, mediumCount: 1, lowCount: 0, cleanCount: 30, checkedRules: 42, insufficientCount: 5 },
      valuationStage: { stage: "REASONABLE", evidence: [], why: "probe", disagreement: false, methodsUsed: 7 },
      marginOfSafety: { mosBasePct: 18.5, mosConservativePct: 4.2, verdict: "probe", assumptions: [], why: "probe" },
      growthPotential: { total: 62, max: 100, grade: "Solid", summary: "probe", factors: [], unavailableFactors: [], note: "probe" },
      ruleReport: {
        version: "probe", determinismNote: "probe", groups: [],
        configUsed: {},
        summary: {
          totalRules: 80, passed: 60, failed: 5, notApplicable: 3, dataUnavailable: 12,
          coffeeCanStatus: "SAURABH MUKHERJEA PASS", compounderProfile: "COMPOUNDER PROFILE",
          financialStrength: "STRONG", earningsQuality: "HIGH", management: "STRONG",
          competitiveAdvantage: "WIDE", cashFlow: "STRONG", marginOfSafety: "ADEQUATE", risk: "LOW",
          sectorEngine: null, banner: "probe",
        },
      },
    },
  };
}

const analyticsRows = [detailOf("BEST"), detailOf("SECO"), detailOf("THIR")];

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => analyticsRows,
}));

const { armAiTestConfig } = await import("../helpers/ai-config-fixture");

const ROUTE_PATH = require.resolve("../../src/app/api/longterm-ai/route");
const { GET: longtermAiGET } = (await import(ROUTE_PATH + "?iso=longterm-ai-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function seed(): void {
  companyRows.length = 0;
  priceRows.length = 0;
  signalRecords = [];
  companyRows.push(
    { id: "c1", ticker: "BEST", name: "Best Industries", companyType: "industrial", sector: "Consumer", industry: "Paints", marketCapCr: 42000 },
    { id: "c2", ticker: "SECO", name: "Second Industries", companyType: "industrial", sector: "Consumer", industry: "Foods", marketCapCr: 31000 },
    { id: "c3", ticker: "NOKEY", name: "No Key Industries", companyType: "industrial", sector: "Capital Goods", industry: "Machinery", marketCapCr: 600 },
  );
  priceRows.push({ ticker: "BEST", dateKey: "2026-12-04", close: 1840.5 });
}

beforeEach(() => {
  seed();
  aiReply = deepReply;
});

describe("GET /api/longterm-ai", () => {
  test("an invalid ticker → 400, an unknown ticker → 404 (never a guessed read)", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const bad = await longtermAiGET(new Request("http://localhost/api/longterm-ai?ticker=bad-ticker!"));
      expect(bad.status).toBe(400);
      const missing = await longtermAiGET(new Request("http://localhost/api/longterm-ai?ticker=GHOST"));
      expect(missing.status).toBe(404);
      expect(((await json(missing)) as { error: string }).error).toContain("no stored company row");
    } finally {
      arm.restore();
    }
  });

  test("the board lane (no ticker): the automated candidates + the AI best-pick crosscheck over them", async () => {
    const arm = armAiTestConfig("cc-test-key");
    aiReply = pickReplyForApi;
    try {
      const res = await longtermAiGET(new Request("http://localhost/api/longterm-ai?limit=3"));
      expect(res.status).toBe(200);
      const body = (await json(res)) as {
        ok: boolean;
        board: { scanned: number; candidates: Array<{ ticker: string; rank: number; longTermScore: number | null }> };
        ai: { bestTicker: string | null; degraded: boolean; automatedPick: { ticker: string } | null; candidates: unknown[] };
        rulebook: { totalItems: number; measuredItems: number };
      };
      expect(body.ok).toBe(true);
      expect(body.board.scanned).toBe(3);
      expect(body.board.candidates.map((c) => c.ticker)).toEqual(["BEST", "SECO", "THIR"]);
      expect(body.board.candidates[0]!.longTermScore).toBe(81);
      expect(body.rulebook.totalItems).toBe(320);
      expect(body.rulebook.measuredItems).toBe(48);
      expect(body.ai.degraded).toBe(false);
      expect(body.ai.bestTicker).toBe("BEST");
      expect(body.ai.automatedPick!.ticker).toBe("BEST");
      expect(body.ai.candidates).toHaveLength(3);
    } finally {
      arm.restore();
    }
  });

  test("the per-name lane: deterministic notes + the AI deep read + ledger writes", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const res = await longtermAiGET(new Request("http://localhost/api/longterm-ai?ticker=BEST"));
      expect(res.status).toBe(200);
      const body = (await json(res)) as {
        ok: boolean;
        ticker: string;
        company: string;
        automatedSignal: { signal: string } | null;
        deterministicNotes: string[];
        fundamentalsNote: string | null;
        ai: { aiSignal: string; scorePct: number | null; degraded: boolean; findings: unknown[]; confirmation: { action: string; finalSignal: string } | null };
        ledgerWrite: { written: number; skipped: number } | null;
      };
      expect(body.ok).toBe(true);
      expect(body.ticker).toBe("BEST");
      expect(body.company).toBe("Best Industries");
      expect(body.automatedSignal!.signal).toContain("LONG-TERM SCORE 81/100");
      expect(body.deterministicNotes.some((n) => n.includes("twin filter SAURABH MUKHERJEA PASS"))).toBe(true);
      expect(body.deterministicNotes.some((n) => n.includes("Long-Term Investment Score"))).toBe(true);
      expect(body.fundamentalsNote).toContain("FY2025");
      expect(body.ai.degraded).toBe(false);
      expect(body.ai.aiSignal).toBe("BUY");
      expect(body.ai.scorePct).toBe(84);
      expect(body.ai.findings.length).toBeGreaterThan(0);
      expect(body.ai.confirmation!.action).toBe("CONFIRM");
      expect(body.ledgerWrite!.written).toBe(1);
      expect(signalRecords.length).toBe(2);
      const invest = signalRecords[0] as { kind: string; strategy: string; ticker: string };
      expect(invest.kind).toBe("INVEST");
      expect(invest.strategy).toBe("longterm-ai-rulebook:lynch-mukherjea");
      expect(invest.ticker).toBe("BEST");
      const confirm = signalRecords[1] as { kind: string; ticker: string };
      expect(confirm.kind).toBe("AI_CONFIRM");
      expect(confirm.ticker).toBe("BEST");
    } finally {
      arm.restore();
    }
  });

  test("the keyless lane: honest degraded verdicts, zero ledger writes", async () => {
    delete process.env.CC_AI_CONFIG_FILE;
    realUniversal.invalidateAiClientCache();
    const res = await longtermAiGET(new Request("http://localhost/api/longterm-ai?ticker=NOKEY"));
    expect(res.status).toBe(200);
    const body = (await json(res)) as {
      ok: boolean;
      ai: { degraded: boolean; aiSignal: string; degradedNote: string | null };
      ledgerWrite: { written: number; skipped: number } | null;
    };
    expect(body.ok).toBe(true);
    expect(body.ai.degraded).toBe(true);
    expect(body.ai.aiSignal).toBe("NONE");
    expect(body.ai.degradedNote).toContain("not configured");
    expect(body.ledgerWrite).toBeNull();
    expect(signalRecords.length).toBe(0);
  });
});
