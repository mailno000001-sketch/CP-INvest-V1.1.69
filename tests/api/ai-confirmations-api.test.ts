import { beforeEach, describe, expect, mock, test } from "bun:test";

interface LedgerRow {
  kind: string;
  strategy?: string;
  ticker: string;
  verdict: string;
  generatedAtKey: string;
  createdAt: Date;
  evidenceJson: string;
}

const ledgerRows: LedgerRow[] = [];

interface MfRow {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  portfolioTurnoverPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  inceptionDateKey: string | null;
  exitLoadNote: string | null;
  benchmarkLabel: string | null;
  navDate: string | null;
  fundScore: number | null;
  analysisJson: string | null;
  holdings: Array<{ stockName: string; ticker: string | null; weightPct: number }>;
}
const mfRows: MfRow[] = [];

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

const db = {
  company: {
    findFirst: async () => ({ ticker: "TEST", name: "Test Industries Ltd" }),
    findMany: async () => [],
  },
  stockPricePoint: {
    findMany: async () => priceRows.map((p) => ({ ...p })),
    findFirst: async () => (priceRows.length > 0 ? { ...priceRows[priceRows.length - 1]! } : null),
  },
  sectorIndexPoint: { findMany: async () => [] },
  financialYear: { findMany: async () => [], findFirst: async () => null },
  mutualFund: {
    findFirst: async () => (mfRows.length > 0 ? { ...mfRows[mfRows.length - 1]! } : null),
    findMany: async () => mfRows.map((f) => ({ ...f })),
  },
  signalRecord: {
    findMany: async ({ where, orderBy, take }: { where: { kind?: unknown; generatedAtKey?: { gte?: string } }; orderBy?: { generatedAtKey?: string; createdAt?: string }; take?: number }) => {
      let rows = ledgerRows.slice();
      const kindFilter = where.kind;
      const kindIn = typeof kindFilter === "object" && kindFilter != null && "in" in (kindFilter as Record<string, unknown>) ? ((kindFilter as { in: string[] }).in) : null;
      if (kindIn != null) rows = rows.filter((r) => kindIn.includes(r.kind));
      else if (typeof kindFilter === "string") rows = rows.filter((r) => r.kind === kindFilter);
      const genFilter = where.generatedAtKey as { gte?: string } | undefined;
      if (genFilter?.gte != null) rows = rows.filter((r) => r.generatedAtKey >= genFilter.gte!);
      rows.sort((a, b) => (orderBy && String(orderBy.generatedAtKey) === "desc" ? (a.generatedAtKey < b.generatedAtKey ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
      return rows.slice(0, take ?? rows.length).map((r) => ({ ...r }));
    },
    create: async ({ data }: { data: Omit<LedgerRow, "createdAt"> & { createdAt?: Date } }) => {
      const row: LedgerRow = { ...data, createdAt: data.createdAt ?? new Date() } as LedgerRow;
      ledgerRows.push(row);
      return row;
    },
    findFirst: async () => null,
  },
  holding: { findFirst: async () => null },
  watchlistItem: { findFirst: async () => null },
  corporateActionRow: { findMany: async () => [] },
  sastTrade: { findMany: async () => [] },
  ipoEvent: { findFirst: async () => null, findMany: async () => [] },
  marketIndicatorPoint: { findFirst: async () => null },
  appSetting: { findUnique: async () => null, upsert: async () => null },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => [],
}));

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=ai-confirmations-test-real"
)) as typeof import("../../src/lib/ai/universal");

const aiReply = JSON.stringify({
  aiSignal: "BUY",
  aiConviction: "HIGH",
  scorePct: 78,
  findings: [
    { ruleId: "SW-42", verdict: "PASS", evidence: "Stage 2 advancing with the trend stack intact" },
    { ruleId: "SW-152", verdict: "PASS", evidence: "EPS CAGR inside the preferred band" },
    { ruleId: "SW-201", verdict: "PASS", evidence: "volume expands on up weeks" },
    { ruleId: "SW-454", verdict: "WATCH", evidence: "checklist mostly clean" },
  ],
  confirmation: {
    action: "CONFIRM",
    finalSignal: "BUY",
    reason: "The supplied Stage 2 read, the volume confirmation and the earnings trend all stand with the automated BUY [SW-42, SW-201].",
    ruleIds: ["SW-42", "SW-201"],
  },
  catalyst: "capex ramp",
  earningsQuality: "clean accretion",
  riskFlags: [],
  summary: "A constructive Stage 2 read.",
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

const ROUTE_PATH = require.resolve("../../src/app/api/ai-confirmations/route");
const { GET: confirmationsGET, POST: confirmationsPOST } = (await import(ROUTE_PATH + "?iso=ai-confirmations-api-test")) as {
  GET: () => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
};

function seedConfirmBars(ticker: string): void {
  priceRows.length = 0;
  const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
  let c = 90;
  for (let i = 0; i < 340; i++) {
    c *= 1.0045 + (i % 17 === 0 ? 0.004 : 0);
    const month = months[Math.floor(i / 29) % 12]!;
    priceRows.push({
      ticker,
      dateKey: `2026-${month}-${String((i % 28) + 1).padStart(2, "0")}`,
      open: c * 0.998,
      high: c * 1.02,
      low: c * 0.985,
      close: c,
      volume: 5_000_000 + i * 25_000,
    });
  }
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  ledgerRows.length = 0;
  priceRows.length = 0;
  mfRows.length = 0;
  delete process.env.CC_AI_CONFIG_FILE;
  realUniversal.invalidateAiClientCache();
});

describe("GET /api/ai-confirmations — the confirmation board", () => {
  test("an empty ledger → the honest empty note, ok true", async () => {
    const res = await confirmationsGET();
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    expect((d.rows as unknown[]).length).toBe(0);
    expect(d.note as string).toContain("nothing to confirm");
  });

  test("automated SWING + EXIT + SHORT_TERM rows surface; AI_CONFIRM rows attach as confirmations", async () => {
    const today = new Date().toISOString().slice(0, 10);
    ledgerRows.push(
      { kind: "SWING", ticker: "TEST", verdict: "BUY · setup PULLBACK_TO_SUPPORT", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" },
      { kind: "EXIT", ticker: "HOLDME", verdict: "EXIT REVIEW · conviction high", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" },
      {
        kind: "AI_CONFIRM",
        ticker: "TEST",
        verdict: "AI CONFIRM over the automated BUY → BUY",
        generatedAtKey: today,
        createdAt: new Date(),
        evidenceJson: JSON.stringify({ action: "CONFIRM", finalSignal: "BUY", reason: "Stage 2 stands [SW-42].", ruleIds: ["SW-42"] }),
      },
    );
    const res = await confirmationsGET();
    const d = await json(res);
    expect(d.ok).toBe(true);
    const rows = d.rows as Array<{ ticker: string; kind: string; confirmation: { action: string; finalSignal: string } | null }>;
    expect(rows).toHaveLength(2);
    const test = rows.find((r) => r.ticker === "TEST")!;
    expect(test.confirmation).not.toBeNull();
    expect(test.confirmation!.action).toBe("CONFIRM");
    expect(test.confirmation!.finalSignal).toBe("BUY");
    const hold = rows.find((r) => r.ticker === "HOLDME")!;
    expect(hold.confirmation).toBeNull();
    expect(d.counts).toEqual({ automated: 2, confirmed: 1 });
  });
});

describe("POST /api/ai-confirmations — the batch AI run", () => {
  test("no automated signals in the ledger → ran 0 with the honest note", async () => {
    const res = await confirmationsPOST(new Request("http://localhost/api/ai-confirmations", { method: "POST", body: "{}" }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    expect(d.ran).toBe(0);
    expect(d.note as string).toContain("nothing to confirm");
  });

  test("a SWING automated signal is re-read by the AI engine: CONFIRM verdict + reason + rule ids + ledger write", async () => {
    const arm = armAiTestConfig();
    try {
      const today = new Date().toISOString().slice(0, 10);
      ledgerRows.push({ kind: "SWING", ticker: "TEST", verdict: "BUY · setup PULLBACK_TO_SUPPORT", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" });
      seedConfirmBars("TEST");
      const res = await confirmationsPOST(
        new Request("http://localhost/api/ai-confirmations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ module: "all", limit: 5 }),
        }),
      );
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ran).toBe(1);
      const results = d.results as Array<{
        ticker: string;
        module: string;
        ok: boolean;
        automatedSignal: string | null;
        confirmation: { action: string; finalSignal: string; reason: string; ruleIds: string[] } | null;
      }>;
      expect(results[0]!.ticker).toBe("TEST");
      expect(results[0]!.ok).toBe(true);
      expect(results[0]!.confirmation).not.toBeNull();
      expect(results[0]!.confirmation!.action).toBe("CONFIRM");
      expect(results[0]!.confirmation!.finalSignal).toBe("BUY");
      expect(results[0]!.confirmation!.reason).toContain("SW-42");
      expect(results[0]!.confirmation!.ruleIds).toContain("SW-42");
      expect(d.ledgerWrite).toEqual({ written: 1, skipped: 0 });
      const confirmRow = ledgerRows.find((r) => r.kind === "AI_CONFIRM")!;
      expect(confirmRow.ticker).toBe("TEST");
      expect(confirmRow.verdict).toContain("CONFIRM");
    } finally {
      arm.restore();
    }
  });

  test("a SHORT_TERM automated signal routes to the Greenblatt AI engine", async () => {
    const arm = armAiTestConfig();
    try {
      const today = new Date().toISOString().slice(0, 10);
      ledgerRows.push({ kind: "SHORT_TERM", ticker: "STTEST", verdict: "WATCH · situation rights offering", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" });
      seedConfirmBars("STTEST");
      const res = await confirmationsPOST(
        new Request("http://localhost/api/ai-confirmations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ module: "shortterm", limit: 5 }),
        }),
      );
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ran).toBe(1);
      const results = d.results as Array<{ module: string; confirmation: { action: string } | null }>;
      expect(results[0]!.module).toBe("SHORT_TERM");
      expect(results[0]!.confirmation!.action).toBe("CONFIRM");
      const confirmRow = ledgerRows.find((r) => r.kind === "AI_CONFIRM")!;
      expect(confirmRow.ticker).toBe("STTEST");
    } finally {
      arm.restore();
    }
  });

  test("an INVEST automated signal routes to the Lynch+Mukherjea long-term AI engine with its own ledger strategy", async () => {
    const arm = armAiTestConfig();
    try {
      const today = new Date().toISOString().slice(0, 10);
      ledgerRows.push({ kind: "INVEST", ticker: "LTTEST", verdict: "rank #1 on BEST LONG-TERM INVESTMENT SCORES (score 84)", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" });
      seedConfirmBars("LTTEST");
      const res = await confirmationsPOST(
        new Request("http://localhost/api/ai-confirmations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ module: "longterm", limit: 5 }),
        }),
      );
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ran).toBe(1);
      const results = d.results as Array<{ ticker: string; module: string; ok: boolean; confirmation: { action: string; finalSignal: string } | null }>;
      expect(results[0]!.ticker).toBe("LTTEST");
      expect(results[0]!.module).toBe("LONG_TERM");
      expect(results[0]!.ok).toBe(true);
      expect(results[0]!.confirmation!.action).toBe("CONFIRM");
      expect(results[0]!.confirmation!.finalSignal).toBe("BUY");
      expect(d.ledgerWrite).toEqual({ written: 1, skipped: 0 });
      const confirmRow = ledgerRows.find((r) => r.kind === "AI_CONFIRM")!;
      expect(confirmRow.ticker).toBe("LTTEST");
      expect(confirmRow.verdict).toContain("CONFIRM");
      expect(confirmRow.strategy).toBe("longterm-ai-confirmation:lynch-mukherjea");
    } finally {
      arm.restore();
    }
  });

  test("the mutual-fund best-funds podium routes to the Halan mutual-fund AI engine with its own ledger strategy", async () => {
    const arm = armAiTestConfig();
    try {
      mfRows.push({
        id: "FUND1",
        schemeName: "Test Flexi Cap Fund Direct Growth",
        fundHouse: "Test AMC",
        category: "Equity: Flexi Cap",
        aumCr: 5200,
        expenseRatioPct: 0.62,
        portfolioTurnoverPct: 18,
        return1yPct: 21,
        return3yCagrPct: 17.5,
        return5yCagrPct: 15.8,
        returnSiP5yXirrPct: 14.2,
        riskLevel: "Very High",
        inceptionDateKey: "2015-04-01",
        exitLoadNote: "0.5% within 90 days",
        benchmarkLabel: "NIFTY 500 TRI",
        navDate: "2026-12-04",
        fundScore: 82,
        analysisJson: null,
        holdings: Array.from({ length: 30 }, (_, i) => ({ stockName: `Holding ${i + 1}`, ticker: `H${i + 1}`, weightPct: 3.2 })),
      });
      const res = await confirmationsPOST(
        new Request("http://localhost/api/ai-confirmations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ module: "mutualfund", limit: 5 }),
        }),
      );
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ran).toBe(1);
      const results = d.results as Array<{ ticker: string; module: string; ok: boolean; automatedSignal: string | null; confirmation: { action: string; finalSignal: string } | null }>;
      expect(results[0]!.ticker).toBe("Test Flexi Cap Fund Direct Growth");
      expect(results[0]!.module).toBe("MUTUAL_FUND");
      expect(results[0]!.ok).toBe(true);
      expect(results[0]!.automatedSignal).toContain("BEST PICK #1");
      expect(results[0]!.confirmation!.action).toBe("CONFIRM");
      expect(results[0]!.confirmation!.finalSignal).toBe("BUY");
      expect(d.ledgerWrite).toEqual({ written: 1, skipped: 0 });
      const confirmRow = ledgerRows.find((r) => r.kind === "AI_CONFIRM")!;
      expect(confirmRow.ticker).toBe("Test Flexi Cap Fund Direct Growth");
      expect(confirmRow.verdict).toContain("CONFIRM");
      expect(confirmRow.strategy).toBe("mutualfund-ai-confirmation:halan");
    } finally {
      arm.restore();
    }
  });

  test("the board GET surfaces the mutual-fund podium rows alongside the ledger kinds", async () => {
    mfRows.push({
      id: "FUND1",
      schemeName: "Test Flexi Cap Fund Direct Growth",
      fundHouse: "Test AMC",
      category: "Equity: Flexi Cap",
      aumCr: 5200,
      expenseRatioPct: 0.62,
      portfolioTurnoverPct: 18,
      return1yPct: 21,
      return3yCagrPct: 17.5,
      return5yCagrPct: 15.8,
      returnSiP5yXirrPct: 14.2,
      riskLevel: "Very High",
      inceptionDateKey: "2015-04-01",
      exitLoadNote: null,
      benchmarkLabel: null,
      navDate: "2026-12-04",
      fundScore: 82,
      analysisJson: null,
      holdings: Array.from({ length: 30 }, (_, i) => ({ stockName: `Holding ${i + 1}`, ticker: `H${i + 1}`, weightPct: 3.2 })),
    });
    const res = await confirmationsGET();
    const d = await json(res);
    expect(d.ok).toBe(true);
    const rows = d.rows as Array<{ ticker: string; module: string; kind: string }>;
    const mfRow = rows.find((r) => r.module === "MUTUAL_FUND")!;
    expect(mfRow.ticker).toBe("Test Flexi Cap Fund Direct Growth");
    expect(mfRow.kind).toBe("BEST_FUND");
  });

  test("without an AI key the run reports degraded per ticker, never a crash", async () => {
    const today = new Date().toISOString().slice(0, 10);
    ledgerRows.push({ kind: "SWING", ticker: "NOKEY", verdict: "BUY", generatedAtKey: today, createdAt: new Date(), evidenceJson: "{}" });
    seedConfirmBars("NOKEY");
    const res = await confirmationsPOST(
      new Request("http://localhost/api/ai-confirmations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module: "swing", limit: 5 }),
      }),
    );
    const d = await json(res);
    expect(d.ok).toBe(true);
    const results = d.results as Array<{ ok: boolean; degradedNote: string | null }>;
    expect(results[0]!.ok).toBe(false);
    expect(results[0]!.degradedNote).toContain("not configured");
    expect(d.ledgerWrite).toBeNull();
  });
});
