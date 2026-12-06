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

interface FyRow {
  companyId: string;
  fiscalYear: string;
  year: number;
  ebit: number | null;
  totalDebt: number | null;
  cash: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  fixedAssets: number | null;
  pat: number | null;
  totalAssets: number | null;
  fcf: number | null;
  equity: number | null;
  cfo: number | null;
}

interface ActionRow {
  ticker: string | null;
  kind: string;
  dateKey: string;
  occurredAt: Date;
  title: string;
  tenderedPct: number | null;
}

interface SastRow {
  ticker: string | null;
  type: string;
  title: string;
  occurredAt: Date;
}

interface IpoRow {
  ticker: string | null;
  status: string;
  listingDateKey: string | null;
  companyName: string;
}

const companyRows: CompanyRow[] = [];
const fyRows: FyRow[] = [];
const actionRows: ActionRow[] = [];
const sastRows: SastRow[] = [];
const ipoRows: IpoRow[] = [];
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
    findMany: async ({ where }: { where: { ticker?: { in?: string[] } } }) => {
      const tickers = where?.ticker?.in;
      return companyRows.filter((c) => (tickers == null ? true : tickers.includes(c.ticker))).map((c) => ({ ...c }));
    },
  },
  financialYear: {
    findFirst: async ({ where }: { where: { company?: { ticker?: string } } }) => {
      const ticker = where?.company?.ticker;
      if (ticker == null) return null;
      const company = companyRows.find((c) => c.ticker === ticker);
      if (company == null) return null;
      const rows = fyRows.filter((r) => r.companyId === company.id).sort((a, b) => b.year - a.year);
      return rows[0] != null ? { ...rows[0] } : null;
    },
    findMany: async ({ where }: { where: { company?: { ticker?: { in?: string[] } }, year?: { gte?: number } } }) => {
      const tickers = where?.company?.ticker?.in ?? [];
      const ids = new Set(companyRows.filter((c) => tickers.includes(c.ticker)).map((c) => c.id));
      return fyRows
        .filter((r) => ids.has(r.companyId))
        .sort((a, b) => b.year - a.year)
        .map((r) => ({ ...r }));
    },
  },
  corporateActionRow: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      const gte = (where?.occurredAt as { gte?: Date } | undefined)?.gte;
      let rows = [...actionRows];
      if (gte != null) rows = rows.filter((r) => r.occurredAt >= gte);
      const tickerFilter = where?.ticker;
      if (typeof tickerFilter === "string") rows = rows.filter((r) => r.ticker === tickerFilter);
      else if (tickerFilter != null && typeof tickerFilter === "object") rows = rows.filter((r) => r.ticker != null);
      return rows.map((r) => ({ ...r }));
    },
  },
  sastTrade: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      const gte = (where?.occurredAt as { gte?: Date } | undefined)?.gte;
      let rows = [...sastRows];
      if (gte != null) rows = rows.filter((r) => r.occurredAt >= gte);
      const tickerFilter = where?.ticker;
      if (typeof tickerFilter === "string") rows = rows.filter((r) => r.ticker === tickerFilter);
      else if (tickerFilter != null && typeof tickerFilter === "object") rows = rows.filter((r) => r.ticker != null);
      return rows.map((r) => ({ ...r }));
    },
  },
  ipoEvent: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      let rows = [...ipoRows];
      const status = where?.status;
      if (typeof status === "string") rows = rows.filter((r) => r.status === status);
      const tickerFilter = where?.ticker;
      if (tickerFilter != null && typeof tickerFilter === "object") rows = rows.filter((r) => r.ticker != null);
      const gte = (where?.listingDateKey as { gte?: string } | undefined)?.gte;
      if (typeof gte === "string") rows = rows.filter((r) => (r.listingDateKey ?? "") >= gte);
      return rows.map((r) => ({ ...r }));
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      let rows = [...ipoRows];
      const tickerFilter = where?.ticker;
      if (typeof tickerFilter === "string") rows = rows.filter((r) => r.ticker === tickerFilter);
      const status = where?.status;
      if (typeof status === "string") rows = rows.filter((r) => r.status === status);
      const gte = (where?.listingDateKey as { gte?: string } | undefined)?.gte;
      if (typeof gte === "string") rows = rows.filter((r) => (r.listingDateKey ?? "") >= gte);
      rows.sort((a, b) => (b.listingDateKey ?? "").localeCompare(a.listingDateKey ?? ""));
      return rows[0] != null ? { ...rows[0]! } : null;
    },
  },
  stockPricePoint: {
    findFirst: async ({ where }: { where: { ticker?: string } }) => {
      const rows = priceRows.filter((p) => (where?.ticker != null ? p.ticker === where.ticker : true));
      return rows.length > 0 ? { ...rows[rows.length - 1]! } : null;
    },
  },
  marketIndicatorPoint: {
    findFirst: async () => ({ value: 6.9 }),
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
  require.resolve("../../src/lib/ai/universal") + "?iso=shortterm-ai-api-test-real"
)) as typeof import("../../src/lib/ai/universal");

const aiReply = JSON.stringify({
  aiSignal: "BUY",
  aiConviction: "HIGH",
  scorePct: 78,
  situationClassification: "rights offering",
  marginOfSafetyRead: "earnings yield clears the hurdle",
  insiderRead: "insiders accumulating",
  findings: [
    { ruleId: "GB-057", verdict: "PASS", evidence: "the stored rights issue is the drop-everything event" },
    { ruleId: "GB-064", verdict: "ABSTAIN", evidence: "not decidable from supplied data" },
    { ruleId: "GB-218", verdict: "PASS", evidence: "the supplied earnings yield clears the hurdle" },
    { ruleId: "GB-077", verdict: "PASS", evidence: "situation consistent" },
  ],
  riskFlags: [],
  summary: "A rights-offering candidate with insider confirmation.",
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

const ROUTE_PATH = require.resolve("../../src/app/api/shortterm-ai/route");
const { GET: shorttermAiGET } = (await import(ROUTE_PATH + "?iso=shortterm-ai-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function seedBoard(): void {
  companyRows.length = 0;
  fyRows.length = 0;
  actionRows.length = 0;
  sastRows.length = 0;
  ipoRows.length = 0;
  priceRows.length = 0;
  signalRecords = [];
  companyRows.push(
    { id: "c1", ticker: "RIGHT", name: "Rights Industries", companyType: "industrial", sector: "Chemicals", industry: "Specialty", marketCapCr: 850 },
    { id: "c2", ticker: "DEMERGE", name: "Demerger Holdings", companyType: "industrial", sector: "Conglomerate", industry: "Diversified", marketCapCr: 4200 },
    { id: "c3", ticker: "NOKEY", name: "No Key Industries", companyType: "industrial", sector: "Capital Goods", industry: "Machinery", marketCapCr: 600 },
  );
  fyRows.push(
    {
      companyId: "c1", fiscalYear: "FY2025", year: 2025, ebit: 90, totalDebt: 100, cash: 50, currentAssets: 80,
      currentLiabilities: 30, fixedAssets: 180, pat: 60, totalAssets: 600, fcf: 40, equity: 400, cfo: 100,
    },
    {
      companyId: "c2", fiscalYear: "FY2025", year: 2025, ebit: 210, totalDebt: 150, cash: 60, currentAssets: 160,
      currentLiabilities: 60, fixedAssets: 380, pat: 120, totalAssets: 1400, fcf: 90, equity: 800, cfo: 240,
    },
  );
  actionRows.push(
    { ticker: "RIGHT", kind: "RIGHTS", dateKey: "2026-11-02", occurredAt: new Date("2026-11-02T10:00:00Z"), title: "Board approves rights issue", tenderedPct: null },
    { ticker: "DEMERGE", kind: "ACQUISITION", dateKey: "2026-10-15", occurredAt: new Date("2026-10-15T10:00:00Z"), title: "Demerger of consumer products division approved", tenderedPct: null },
    { ticker: "RIGHT", kind: "BUYBACK", dateKey: "2026-09-01", occurredAt: new Date("2026-09-01T10:00:00Z"), title: "Buyback record date fixed", tenderedPct: 41.5 },
  );
  for (let i = 0; i < 4; i++) {
    sastRows.push({ ticker: "RIGHT", type: "BUY", title: "Promoter acquired", occurredAt: new Date("2026-11-20T10:00:00Z") });
  }
  sastRows.push({ ticker: "RIGHT", type: "SELL", title: "Director sold", occurredAt: new Date("2026-11-21T10:00:00Z") });
  priceRows.push({ ticker: "RIGHT", dateKey: "2026-12-04", close: 512.4 });
}

beforeEach(() => {
  seedBoard();
  delete process.env.CC_AI_CONFIG_FILE;
  realUniversal.invalidateAiClientCache();
});

describe("GET /api/shortterm-ai — the Greenblatt ST AI rulebook deep read + the situations board", () => {
  test("an invalid ticker → 400 with the validation note", async () => {
    const res = await shorttermAiGET(new Request("http://localhost/api/shortterm-ai?ticker=%24%24%24"));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("ticker query param invalid");
  });

  test("an unknown ticker → 404, never a guessed read", async () => {
    const res = await shorttermAiGET(new Request("http://localhost/api/shortterm-ai?ticker=NOPE"));
    expect(res.status).toBe(404);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.error).toContain("no stored company row");
  });

  test("the situations board (no ticker): stored flags + value legs + rulebook stats, ranked CANDIDATE first", async () => {
    const res = await shorttermAiGET(new Request("http://localhost/api/shortterm-ai"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(true);
    const board = d.board as {
      rows: Array<{ ticker: string; situationCount: number; signal: string; flagKinds: string[] }>;
      scanned: number;
      withSituation: number;
      note: string;
    };
    expect(board.scanned).toBe(2);
    expect(board.withSituation).toBe(2);
    const right = board.rows.find((r) => r.ticker === "RIGHT");
    expect(right).toBeDefined();
    expect(right!.situationCount).toBe(3);
    expect(right!.flagKinds).toContain("RIGHTS_ISSUE");
    expect(right!.flagKinds).toContain("BUYBACK");
    expect(right!.flagKinds).toContain("INSIDER_CLUSTER");
    expect(right!.signal).toBe("CANDIDATE");
    const demerge = board.rows.find((r) => r.ticker === "DEMERGE");
    expect(demerge!.flagKinds).toContain("DEMERGER");
    const rb = d.rulebook as { totalItems: number; measuredItems: number; aiRequiredItems: number };
    expect(rb.totalItems).toBe(366);
    expect(rb.measuredItems).toBe(21);
    expect(rb.aiRequiredItems).toBe(345);
    expect(board.note).toContain("2 names scanned");
  });

  test("a full per-name read: deterministic block + AI verdict + ledger write for a BUY", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const res = await shorttermAiGET(new Request("http://localhost/api/shortterm-ai?ticker=RIGHT"));
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d.ok).toBe(true);
      expect(d.ticker).toBe("RIGHT");
      const det = d.deterministic as {
        value?: { earningsYieldPct: number | null; returnOnCapitalPct: number | null; passedLegs?: number; measurableLegs?: number };
        events?: { verdict: string; situationCount: number };
        signal?: { verdict: string; scorePct: number | null };
        gsec10yPct: number | null;
      };
      expect(det.gsec10yPct).toBe(6.9);
      expect(det.value!.earningsYieldPct).not.toBeNull();
      expect(det.value!.returnOnCapitalPct).not.toBeNull();
      expect(det.events!.verdict).toBe("SITUATION_PRESENT");
      expect(det.events!.situationCount).toBe(3);
      expect(det.signal!.verdict).toBe("CANDIDATE");
      const ai = d.ai as { aiSignal: string; situationClassification: string | null; findings: unknown[]; degraded: boolean };
      expect(ai.aiSignal).toBe("BUY");
      expect(ai.situationClassification).toBe("rights offering");
      expect(ai.findings).toHaveLength(4);
      expect(ai.degraded).toBe(false);
      const rb = d.rulebook as { totalItems: number; measuredItems: number };
      expect(rb.totalItems).toBe(366);
      expect(rb.measuredItems).toBe(21);
      expect(d.disclaimer).toContain("never investment advice");
      expect(signalRecords.length).toBe(1);
      const lw = d.ledgerWrite as { written: number; skipped: number };
      expect(lw.written).toBe(1);
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("without an AI key the route still serves the deterministic block with the degraded note and writes nothing to the ledger", async () => {
    const res = await shorttermAiGET(new Request("http://localhost/api/shortterm-ai?ticker=NOKEY"));
    expect(res.status).toBe(200);
    const d = await json(res);
    const ai = d.ai as { degraded: boolean; degradedNote: string | null; aiSignal: string };
    expect(ai.degraded).toBe(true);
    expect(ai.aiSignal).toBe("NONE");
    expect(ai.degradedNote).toContain("not configured");
    const det = d.deterministic as { events?: { verdict: string } };
    expect(det.events).toBeDefined();
    expect(signalRecords.length).toBe(0);
    expect(d.ledgerWrite).toBeNull();
  });
});
