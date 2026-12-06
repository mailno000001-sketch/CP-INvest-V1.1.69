process.env.SKIP_DEEP_RESEARCH_EXTENSIONS = "1";

import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear } from "../../src/lib/market-data/cache";

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

const HITS: Hit[] = [
  {
    url: "https://www.ril.com/investors/financial-reporting",
    name: "RIL Financial Reporting – Annual & Quarterly Reports",
    snippet: "Reliance posted a record high revenue, a record high EBITDA, and a record high net profit for FY26.",
    host_name: "ril.com",
    date: "2026-08-30",
  },
  {
    url: "https://www.ril.com/ar2025-26/index.html",
    name: "Reliance Industries Integrated Report 2025-26",
    snippet: "Consolidated revenue grew by 9.8% Y-o-Y at ₹11,75,919 crore. Digital services and retail remain the twin growth engines.",
    host_name: "ril.com",
    date: "2026-08-30",
  },
  {
    url: "https://www.moneycontrol.com/news/business/ril-q1-results",
    name: "RIL Q1 results: Jio and retail drive growth",
    snippet: "Management commentary on the earnings call guided to sustained capex discipline. CFO said margins will stay resilient.",
    host_name: "moneycontrol.com",
    date: "2026-07-18",
  },
];

let searchHitsFor: (query: string) => Hit[] = () => HITS;
let llmContent: string | null = null;
let llmCalls = 0;

let llmMessages: unknown[] = [];
let searchCalls = 0;
let searchQueries: string[] = [];

let vpCalls: string[] = [];

let vpThreads: Array<{
  title: string;
  url: string;
  snippet?: string | null;
  blurb?: string;
  author?: string;
  createdAt?: string | null;
  likeCount?: number | null;
}> = [];
let zaiCreateImpl: () => Promise<unknown> = async () => {
  throw new Error("ZAI.create default");
};

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => zaiCreateImpl(),
  },
}));

const realUniversalModule = (await import(
  require.resolve("@/lib/ai/universal") + "?iso=ai-deep-research-test-real-universal"
)) as typeof import("../../src/lib/ai/universal");
const universalMaskFactory = () => ({
  ...realUniversalModule,
  aiClient: async () => zaiCreateImpl(),

  sdkWebSearch: async (
    query: string,
    num = 8,
    recencyDays?: number,
    opts?: { tag?: string; propagateNotConfigured?: boolean },
  ) => {
    try {
      const client = (await zaiCreateImpl()) as {
        functions: { invoke: (name: string, args: unknown) => Promise<unknown> };
      };
      const res = await client.functions.invoke("web_search", {
        query,
        num,
        ...(recencyDays ? { recency_days: recencyDays } : {}),
      });
      return Array.isArray(res)
        ? (res as Awaited<ReturnType<typeof realUniversalModule.sdkWebSearch>>)
        : [];
    } catch (err) {
      if (opts?.propagateNotConfigured && realUniversalModule.isAiNotConfigured(err)) throw err;
      return [];
    }
  },
});
mock.module(require.resolve("@/lib/ai/universal"), universalMaskFactory);
mock.module("@/lib/ai/universal", universalMaskFactory);

const realVerifModule = (await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=ai-deep-research-test-real-verif"
)) as typeof import("../../src/lib/market-data/verification-service");
const verifMaskFactory = () => ({ ...realVerifModule });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const VP_PATH = require.resolve("@/lib/market-data/valuepickr");
const vpFactory = () => ({
  searchValuepickr: async (company: string, limit = 6) => {
    vpCalls.push(company);
    return vpThreads.slice(0, limit);
  },
});
mock.module("@/lib/market-data/valuepickr", vpFactory);
mock.module(VP_PATH, vpFactory);

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,

    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const c = state.companies.find((x) => x.id === where.id);
      if (c) {
        state.companyUpdates.push({ id: where.id, data });
        Object.assign(c, data);
      }
      return c ?? null;
    },
  },

  deepResearchRow: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.deepResearchRow && state.deepResearchRow.ticker === where.ticker
        ? { ...state.deepResearchRow }
        : null,

    upsert: async ({ where, create }: { where: { ticker: string }; create: Record<string, unknown> }) =>
      ({ ticker: where.ticker, ...create } as FakePersistedRow),
    update: async ({ where, data }: { where: { ticker: string }; data: Record<string, unknown> }) => {
      if (state.deepResearchRow?.ticker === where.ticker) Object.assign(state.deepResearchRow, data);
      return state.deepResearchRow;
    },
  },
  financialYear: {
    count: async () => state.financialYearCount,

    findMany: async ({ where }: { where: { companyId: string } }) =>
      state.financialYears
        .filter((f) => f.companyId === where.companyId)
        .slice()
        .sort((a, b) => b.year - a.year)
        .map((f) => ({ ...f })),
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = state.financialYears.find((f) => f.id === where.id);
      if (!row) throw new Error("FY row not found");
      state.fyUpdates.push({ id: where.id, data: { ...data } });
      Object.assign(row, data);
      return row;
    },
  },
  liveStock: {
    findUnique: async () => state.liveStock,
  },

  earningsDate: {
    findFirst: async ({ where }: { where: { ticker: string; expectedDate: Date; source: string } }) =>
      state.earningsDates.find(
        (e) =>
          e.ticker === where.ticker &&
          e.source === where.source &&
          e.expectedDate.getTime() === where.expectedDate.getTime(),
      ) ?? null,
    create: async ({
      data,
    }: {
      data: { ticker: string; expectedDate: Date; quarterLabel?: string | null; confirmed?: boolean; source: string };
    }) => {
      const row = {
        id: `ed-${++state.edSeq}`,
        quarterLabel: null,
        confirmed: false,
        ...data,
      } as (typeof state.earningsDates)[number];
      state.earningsDates.push(row);
      return row;
    },
  },
  lenderMetricSnapshot: {
    findUnique: async ({
      where,
    }: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
    }) =>
      state.lenderSnapshots.find(
        (s) => s.ticker === where.ticker_quarterLabel.ticker && s.quarterLabel === where.ticker_quarterLabel.quarterLabel,
      ) ?? null,
    upsert: async ({
      where,
      create,
    }: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
      create: Record<string, unknown>;
    }) => {
      const k = where.ticker_quarterLabel;
      const existing = state.lenderSnapshots.find((s) => s.ticker === k.ticker && s.quarterLabel === k.quarterLabel);
      if (existing) {
        Object.assign(existing, create);
        return existing;
      }
      const row = { id: `lms-${++state.lmsSeq}`, ...create } as (typeof state.lenderSnapshots)[number];
      state.lenderSnapshots.push(row);
      return row;
    },
  },
  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) state.verificationLogs.push({ ...d });
      return { count: data.length };
    },
  },
  researchResult: {
    findUnique: async () => state.researchResult,
  },
  dataSourceFlag: {
    findMany: async ({ where }: { where: { entityKind: string; entityKey: string } }) =>
      state.flags
        .filter((f) => f.entityKind === where.entityKind && f.entityKey === where.entityKey)
        .map((f) => ({ ...f })),
    upsert: async ({
      where,
      create,
    }: {
      where: { entityKind_entityKey_sourceId: { entityKind: string; entityKey: string; sourceId: string } };
      create: Record<string, unknown>;
    }) => {
      const k = where.entityKind_entityKey_sourceId;
      const existing = state.flags.find(
        (f) => f.entityKind === k.entityKind && f.entityKey === k.entityKey && f.sourceId === k.sourceId,
      );
      if (existing) {
        Object.assign(existing, { ...create, id: existing.id });
        return existing;
      }
      const row = { ...create, id: `flag-${++state.flagSeq}` } as (typeof state.flags)[number];
      state.flags.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: { entityKind: string; entityKey: string; sourceId: string } }) => {
      const before = state.flags.length;
      state.flags = state.flags.filter(
        (f) => !(f.entityKind === where.entityKind && f.entityKey === where.entityKey && f.sourceId === where.sourceId),
      );
      return { count: before - state.flags.length };
    },
  },

  $transaction: async (opsOrFn: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>), _opts?: unknown) => {
    if (typeof opsOrFn === "function") return opsOrFn(db);
    return Promise.all(opsOrFn);
  },
};

interface FakeFlagRow {
  id: string;
  entityKind: string;
  entityKey: string;
  entityName: string | null;
  sourceId: string;
  fieldsJson: string;
  missingJson: string | null;
  complete: boolean;
  sourceUrl: string | null;
  lastValueHash: string | null;
  lastServedAt: Date;
  lastFailedAt: Date | null;
  failCount: number;
  evictions: number;
}

interface FakePersistedRow {
  ticker: string;
  researchJson: string;
  sourceUrls: string;
  generatedAt: Date;
  refreshedAt: Date;
  lastDeltaAt: Date | null;
  lastNoChangeAt: Date | null;
  deltaCount: number;
}

interface FakeCompanyRow {
  ticker: string;
  name: string;
  id: string;
  moatScore: number;
  moatNotes: string;
  managementNotes: string;
  riskNotes: string;
  businessOverview: string;
  dataProvenance: { source?: string; asOf?: string; methodology?: string; confidence?: string } | null;
  guidanceDirection?: string | null;
  guidanceSummary?: string | null;
  guidanceGrowthPct?: number | null;

  transcriptSummary?: string | null;
  transcriptTone?: string | null;
  nextResultsDate?: Date | null;
  lastAuditor?: string | null;
  auditorChangedRecent?: boolean;
  companyType?: string;
  industry?: string;
}

interface FakeFyRow {
  id: string;
  companyId: string;
  fiscalYear: string;
  year: number;
  auditor: string | null;
  auditorQualification: string | null;
  relatedPartyShare: number | null;
  sourceRef: string | null;

  promoterPledge?: number | null;
  gnpaPct?: number | null;
  nnpaPct?: number | null;

  clientTopPct?: number | null;
}

const state: {
  companies: FakeCompanyRow[];
  deepResearchRow: FakePersistedRow | null;
  liveStock: { price: number | null; feed: string | null; yahooSymbol: string | null } | null;
  researchResult: { deepJson: string | null; verdict: string | null } | null;
  financialYearCount: number;
  financialYears: FakeFyRow[];
  fyUpdates: Array<{ id: string; data: Record<string, unknown> }>;
  companyUpdates: Array<{ id: string; data: Record<string, unknown> }>;
  flags: FakeFlagRow[];
  flagSeq: number;

  earningsDates: Array<{ id: string; ticker: string; expectedDate: Date; quarterLabel: string | null; confirmed: boolean; source: string }>;
  edSeq: number;
  lenderSnapshots: Array<Record<string, unknown> & { id: string; ticker: string; quarterLabel: string }>;
  lmsSeq: number;
  verificationLogs: Array<Record<string, unknown>>;
} = {
  companies: [],
  deepResearchRow: null,
  liveStock: null,
  researchResult: null,
  financialYearCount: 0,
  financialYears: [],
  fyUpdates: [],
  companyUpdates: [],
  flags: [],
  flagSeq: 0,
  earningsDates: [],
  edSeq: 0,
  lenderSnapshots: [],
  lmsSeq: 0,
  verificationLogs: [],
};

const DAY = 24 * 3600_000;

function aiWebFlag(servedDaysAgo: number): FakeFlagRow {
  return {
    id: `flag-${++state.flagSeq}`,
    entityKind: "stock",
    entityKey: "RELIANCE",
    entityName: "Reliance Industries",
    sourceId: "ai-web",
    fieldsJson: JSON.stringify(["news", "deepDossier"]),
    missingJson: null,
    complete: false,
    sourceUrl: null,
    lastValueHash: null,
    lastServedAt: new Date(Date.now() - servedDaysAgo * DAY),
    lastFailedAt: null,
    failCount: 0,
    evictions: 0,
  };
}

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realZaiCreate = async () => ({
  functions: {
    invoke: async (_fn: string, args: { query: string; num?: number }) => {
      searchCalls++;
      searchQueries.push(args.query);
      return searchHitsFor(args.query);
    },
  },
  chat: {
    completions: {
      create: async (args?: { messages?: unknown[] }) => {
        llmCalls++;
        if (args?.messages) llmMessages.push(args.messages);
        if (llmContent == null) throw new Error("LLM down");
        return { choices: [{ message: { content: llmContent } }] };
      },
    },
  },
});

const AIDR_PATH = require.resolve("../../src/lib/market-data/ai-deep-research");
const AIDR_FRESH = AIDR_PATH + "?iso=ai-deep-research-test";
if (require.cache[AIDR_PATH]) delete require.cache[AIDR_PATH];

for (const poisoned of [
  require.resolve("@/lib/market-data/valuepickr"),
  require.resolve("@/lib/market-data/stock-source-flags"),
  require.resolve("@/lib/market-data/source-registry"),

  require.resolve("@/lib/ai/universal"),

  require.resolve("@/lib/market-data/verification-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}

const freshRegistry = await import(
  require.resolve("@/lib/market-data/source-registry") + "?iso=ai-deep-research-test"
);
mock.module(require.resolve("@/lib/market-data/source-registry"), () => freshRegistry);

mock.module("@/lib/market-data/source-registry", () => freshRegistry);
const freshSourceFlags = await import(
  require.resolve("@/lib/market-data/stock-source-flags") + "?iso=ai-deep-research-test"
);
mock.module(require.resolve("@/lib/market-data/stock-source-flags"), () => freshSourceFlags);
mock.module("@/lib/market-data/stock-source-flags", () => freshSourceFlags);
const {
  getDeepResearch,
  ZAI_NOT_CONFIGURED_NOTE,
  normalizeFyLabel,
  normalizeAuditorName,
  normalizeAuditorQualification,
  normalizeRelatedPartySharePct,
  normalizeGovernance,
  normalizeMoatAssessment,
  normalizeGuidanceDirection,
  normalizeGuidanceSummary,
  normalizeStatedGrowthPct,
  normalizeGuidance,

  latestAnnouncedQuarterLabel,
  normalizeTranscriptSummary,
  normalizeTranscriptTone,
  normalizeToneEvidence,
  normalizeNextResultsDate,
  normalizeTranscriptBlock,
  normalizeAuditorChange,
  normalizeSecondSourceFills,
  normalizeKmpPay,
} = (await import(AIDR_FRESH)) as typeof import("../../src/lib/market-data/ai-deep-research");

const LLM_GOOD = JSON.stringify({
  moat: "Integrated oil-to-chemicals plus retail and digital platforms at national scale.",
  risks: ["Oil price volatility", "Capex intensity"],
  outlook: "Record FY26 revenue with twin growth engines in retail and digital.",
  growthDrivers: ["Retail store expansion", "Jio subscriber additions"],
  quotes: [
    {
      text: "Reliance posted a record high revenue, a record high EBITDA, and a record high net profit for FY26",
      who: null,
      sourceUrl: "https://www.ril.com/investors/financial-reporting",
    },
    {
      text: "Management commentary on the earnings call guided to sustained capex discipline.",
      who: "CFO",
      sourceUrl: "https://invented.example.com/not-a-real-source",

    },
    {
      text: "We expect margins to double every year forever.",
      who: "CEO",
      sourceUrl: "https://invented.example.com/also-fake",
    },
  ],
  confidence: "MEDIUM",
});

const LLM_GOV_MOAT = JSON.stringify({
  ...JSON.parse(LLM_GOOD),
  governance: {
    fyLabel: "FY2026",
    auditor: "S R Batliboi & Co LLP",
    auditorQualification: "Emphasis of matter on pending tax litigation",
    relatedPartySharePct: 8.3,
  },
  moatScore: 8,
  moatScoreRationale: "Duopoly scale with 45% market share, pricing ahead of input inflation for 5 straight years",
  confidence: "HIGH",
});

const LLM_CLEAN_NO_RATIONALE = JSON.stringify({
  ...JSON.parse(LLM_GOOD),
  governance: { fyLabel: "FY2026", auditor: "KPMG India LLP", auditorQualification: "Clean report", relatedPartySharePct: null },
  moatScore: 8,
});

const LLM_GUIDANCE = JSON.stringify({
  ...JSON.parse(LLM_GOOD),
  guidance: {
    direction: "positive",
    summary: "Management guided to mid-teens revenue growth with stable margins over FY27 on the earnings call",
    statedGrowthPct: 15,
  },
});

const LLM_AUDITOR_SSF = JSON.stringify({
  ...JSON.parse(LLM_GOOD),
  governance: { fyLabel: "FY2026", auditor: "S R Batliboi & Co LLP", auditorQualification: null, relatedPartySharePct: null },
  auditorChange: {
    changed: true,
    note: "MSR & Co resigned as statutory auditor in FY2025; S R Batliboi & Co LLP appointed",
  },
  secondSourceFills: {
    promoterPledgePct: 0.35,
    gnpaPct: 1.42,
    nnpaPct: 0.45,
    fyLabel: "FY2026",
    sourceUrl: "https://www.moneycontrol.com/news/business/ril-shareholding",
  },
});

function relianceCompany(): FakeCompanyRow {
  return {
    ticker: "RELIANCE",
    name: "Reliance Industries (RIL)",
    id: "co-reliance",
    moatScore: 5,
    moatNotes: "No qualitative moat dossier yet — judge structure from the live statements below.",
    managementNotes: "No qualitative management dossier yet — see governance metrics in the live data.",
    riskNotes: "Standard company-specific risks are not yet documented for this live listing.",
    businessOverview: "",

    dataProvenance: { source: "screener.in import", asOf: "2026-01-01T00:00:00.000Z", confidence: "verified" },
  };
}

function pushRelianceFy(fiscalYear: string, year: number, overrides: Partial<FakeFyRow> = {}): FakeFyRow {
  const row: FakeFyRow = {
    id: `fy-${fiscalYear}`,
    companyId: "co-reliance",
    fiscalYear,
    year,
    auditor: null,
    auditorQualification: null,
    relatedPartyShare: null,
    sourceRef: null,

    promoterPledge: null,
    gnpaPct: null,
    nnpaPct: null,
    clientTopPct: null,
    ...overrides,
  };
  state.financialYears.push(row);
  return row;
}

beforeEach(() => {
  cacheClear("deep-research:");
  state.companies = [relianceCompany()];
  state.deepResearchRow = null;
  state.liveStock = null;
  state.researchResult = null;
  state.financialYearCount = 0;
  state.financialYears = [];
  state.fyUpdates = [];
  state.companyUpdates = [];
  state.flags = [];
  state.earningsDates = [];
  state.edSeq = 0;
  state.lenderSnapshots = [];
  state.lmsSeq = 0;
  state.verificationLogs = [];
  searchHitsFor = () => HITS;
  llmContent = LLM_GOOD;
  llmCalls = 0;
  searchCalls = 0;
  searchQueries = [];
  vpCalls = [];
  vpThreads = [];
  llmMessages = [];
  zaiCreateImpl = realZaiCreate;
});

describe("getDeepResearch — the fifteen angled searches (v4.7 owner website list + v4.9 site-angle rotation)", () => {
  test("queries cover annual report, MD&A, transcripts, Q&A, analyst coverage, annualreports.com + the concall/broker/ground-research site angles + 5 rotating site-angles", async () => {
    await getDeepResearch("RELIANCE");

    expect(searchCalls).toBe(15);
    const q = searchQueries.join(" | ");
    expect(q).toContain("Reliance Industries");
    expect(q).not.toContain("(RIL)");
    expect(q).toMatch(/annual report FY\d{4}/);
    expect(q).toContain("MD&A");
    expect(q).toContain("transcript quotes management");
    expect(q).toContain("Q&A");
    expect(q).toContain("analyst coverage");
    expect(q).toContain("site:annualreports.com");

    expect(q).toContain("site:alphastreet.com");
    expect(q).toContain("site:researchbytes.com");
    expect(q).toContain("site:goindiastocks.com");
    expect(q).toContain("site:trendlyne.com");
    expect(q).toContain("site:forum.valuepickr.com");
    expect(q).toContain("site:ambitionbox.com");

    const rotating = searchQueries.slice(10, 15);
    expect(rotating).toHaveLength(5);
    for (const rq of rotating) {
      expect(rq).toMatch(
        /site:(mospi\.gov\.in|gstcouncil\.gov\.in|dbie\.rbi\.org\.in|rbi\.org\.in|tradingeconomics\.com|chartink\.com|in\.investing\.com|topstockresearch\.com|mca\.gov\.in|cybex\.in|ibbi\.gov\.in|suit\.cibil\.com|nclt\.gov\.in)|annual report remuneration KMP key managerial personnel pay promoter directors disclosure/,
      );
    }
  });

  test("unknown ticker → the searches honestly use the ticker itself", async () => {
    state.companies = [];
    await getDeepResearch("XYZLTD");
    expect(searchQueries[0]).toContain("XYZLTD");
  });
});

describe("getDeepResearch — full synthesis", () => {
  test("moat/risks/outlook/growthDrivers mapped; quotes validated against real sources", async () => {
    const r = await getDeepResearch("RELIANCE");
    expect(r.ticker).toBe("RELIANCE");
    expect(r.companyName).toBe("Reliance Industries");
    expect(r.degraded).toBeNull();
    expect(r.moat).toContain("oil-to-chemicals");
    expect(r.risks).toEqual(["Oil price volatility", "Capex intensity"]);
    expect(r.outlook).toContain("Record FY26");
    expect(r.growthDrivers).toEqual(["Retail store expansion", "Jio subscriber additions"]);
    expect(r.confidence).toBe("MEDIUM");
    expect(r.generatedAt).toBeTruthy();

    expect(r.quotes).toHaveLength(2);
    expect(r.quotes[0]).toEqual({
      text: "Reliance posted a record high revenue, a record high EBITDA, and a record high net profit for FY26",
      who: null,
      source: "ril.com",
      url: "https://www.ril.com/investors/financial-reporting",
    });

    expect(r.quotes[1]!.url).toBe("https://www.moneycontrol.com/news/business/ril-q1-results");
    expect(r.quotes[1]!.source).toBe("moneycontrol.com");
    expect(r.quotes[1]!.who).toBe("CFO");

    expect(r.quotes.some((qr) => qr.url.includes("invented.example.com"))).toBe(false);

    expect(r.sources.length).toBeGreaterThanOrEqual(2);
    expect(r.sources.some((s) => s.url === "https://www.ril.com/ar2025-26/index.html")).toBe(true);
  });

  test("LLM ONE main-synthesis call + the small transcript-lane extraction per dossier (bounded; RELIANCE is not financial → no lender call)", async () => {
    await getDeepResearch("RELIANCE");
    expect(llmCalls).toBe(1);
    expect(searchCalls).toBe(15);
  });

  test("successful dossier cached 24h — second call does not re-search or re-synthesize", async () => {
    await getDeepResearch("RELIANCE");
    const searches = searchCalls;
    const llm = llmCalls;
    await getDeepResearch("RELIANCE");
    expect(searchCalls).toBe(searches);
    expect(llmCalls).toBe(llm);
  });
});

describe("getDeepResearch — LLM output robustness", () => {
  test("markdown-fenced JSON still parses", async () => {
    llmContent = "```json\n" + LLM_GOOD + "\n```";
    const r = await getDeepResearch("RELIANCE");
    expect(r.degraded).toBeNull();
    expect(r.moat).toContain("oil-to-chemicals");
  });

  test("invalid confidence coerces to LOW; lowercase 'high' normalises", async () => {
    llmContent = JSON.stringify({ ...JSON.parse(LLM_GOOD), confidence: "MAYBE" });
    const a = await getDeepResearch("RELIANCE");
    expect(a.confidence).toBe("LOW");
    cacheClear("deep-research:");
    llmContent = JSON.stringify({ ...JSON.parse(LLM_GOOD), confidence: "high" });
    const b = await getDeepResearch("RELIANCE");
    expect(b.confidence).toBe("HIGH");
  }, 20_000);

  test("overlong arrays are capped (risks ≤5, drivers ≤6, quotes ≤12 after the v4.7 no-limits raise)", async () => {
    const big = JSON.parse(LLM_GOOD) as { risks: string[]; growthDrivers: string[]; quotes: unknown[] };
    big.risks = Array.from({ length: 10 }, (_, i) => `risk ${i}`);
    big.growthDrivers = Array.from({ length: 10 }, (_, i) => `driver ${i}`);
    big.quotes = Array.from({ length: 20 }, () => ({
      text: "Reliance posted a record high revenue, a record high EBITDA, and a record high net profit for FY26",
      who: null,
      sourceUrl: "https://www.ril.com/investors/financial-reporting",
    }));
    llmContent = JSON.stringify(big);
    const r = await getDeepResearch("RELIANCE");
    expect(r.risks).toHaveLength(5);
    expect(r.growthDrivers).toHaveLength(6);
    expect(r.quotes).toHaveLength(12);
  });

  test("LLM failure → honest degraded dossier, sources kept, arrays empty", async () => {
    llmContent = null;
    const r = await getDeepResearch("RELIANCE");
    expect(r.degraded).toContain("LLM synthesis failed");
    expect(r.moat).toBeNull();
    expect(r.risks).toEqual([]);
    expect(r.quotes).toEqual([]);
    expect(r.sources.length).toBeGreaterThanOrEqual(2);
    expect(r.confidence).toBe("LOW");
  });

  test("unparseable LLM output → degraded with the note", async () => {
    llmContent = "I cannot answer in JSON, sorry.";
    const r = await getDeepResearch("RELIANCE");
    expect(r.degraded).toContain("unparseable");
    expect(r.sources.length).toBeGreaterThanOrEqual(2);
  });
});

describe("getDeepResearch — honest degradation", () => {
  test("all searches empty → no sources, degraded note, NOT cached (retry refetches)", async () => {
    searchHitsFor = () => [];
    const r = await getDeepResearch("RELIANCE");
    expect(r.degraded).toContain("No sources found");
    expect(r.sources).toEqual([]);
    expect(r.ticker).toBe("RELIANCE");
    const calls = searchCalls;
    await getDeepResearch("RELIANCE");
    expect(searchCalls).toBeGreaterThan(calls);
  }, 20_000);

  test("missing AI config (desktop without a key) → the configuration note, no crash", async () => {
    zaiCreateImpl = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    const r = await getDeepResearch("RELIANCE");
    expect(r.degraded).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.moat).toBeNull();
    expect(r.risks).toEqual([]);
    expect(r.quotes).toEqual([]);
    expect(r.sources).toEqual([]);
    expect(r.confidence).toBe("LOW");
  });

  test("duplicate URLs across queries → sources deduped", async () => {
    searchHitsFor = (query) => (query.includes("MD&A") ? [HITS[0]!, HITS[1]!] : [HITS[0]!]);
    llmContent = JSON.stringify({ moat: null, risks: [], outlook: null, growthDrivers: [], quotes: [], confidence: "LOW" });
    const r = await getDeepResearch("RELIANCE");
    const urls = r.sources.map((s) => s.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain("https://www.ril.com/investors/financial-reporting");
  });
});

describe("getDeepResearch — source-registry gate (task 11-d: token-saving skip)", () => {
  const PERSISTED_MOAT = "Persisted moat: the saved dossier's own moat text.";

  function stalePersistedRow(
    hoursOld: number,
    sourceUrls: string[] = [],
    extraResearch: Record<string, unknown> = {},
  ): FakePersistedRow {
    const at = new Date(Date.now() - hoursOld * 3600_000);
    return {
      ticker: "RELIANCE",
      researchJson: JSON.stringify({
        ticker: "RELIANCE",
        companyName: "Reliance Industries",
        generatedAt: at.toISOString(),
        degraded: null,
        moat: PERSISTED_MOAT,
        risks: ["Oil volatility"],
        outlook: "Record FY26.",
        growthDrivers: ["Retail"],
        quotes: [],
        sources: sourceUrls.map((url) => ({ title: "t", url })),
        confidence: "MEDIUM",

        ...extraResearch,
      }),
      sourceUrls: JSON.stringify(sourceUrls),
      generatedAt: at,
      refreshedAt: at,
      lastDeltaAt: null,
      lastNoChangeAt: null,
      deltaCount: 0,
    };
  }

  test("registry flags fresh (dossier + news owned) + DB rows cover the rest → the searches are SKIPPED, persisted dossier served", async () => {
    state.deepResearchRow = stalePersistedRow(20);
    state.flags = [aiWebFlag(1)];
    state.financialYearCount = 10;
    state.liveStock = { price: 1200, feed: "yahoo", yahooSymbol: "RELIANCE.NS" };

    const r = await getDeepResearch("RELIANCE");
    expect(searchCalls).toBe(0);
    expect(llmCalls).toBe(0);
    expect(r.refresh?.mode).toBe("no-change");
    expect(r.degraded).toBeNull();
    expect(r.moat).toBe(PERSISTED_MOAT);
    expect(state.deepResearchRow!.lastNoChangeAt).not.toBeNull();
  });

  test("ai-web flag STALE → the gate does NOT fire: the fifteen searches run, the delta merge lands, and the writeback re-flags the sources", async () => {
    state.deepResearchRow = stalePersistedRow(20, []);
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;

    const r = await getDeepResearch("RELIANCE");
    expect(searchCalls).toBe(15);
    expect(llmCalls).toBe(1);
    expect(r.refresh?.mode).toBe("delta");

    await new Promise((res) => setTimeout(res, 60));

    const byId = new Map(state.flags.map((f) => [f.sourceId, f]));
    expect(JSON.parse(byId.get("ai-web")!.fieldsJson).sort()).toEqual(["deepDossier", "news"].sort());
    expect(byId.has("moneycontrol-stock")).toBe(false);
    expect(byId.get("ai-web")!.lastServedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  test("a broken flag table degrades honestly — the research still runs (a registry read failure never blocks research)", async () => {
    state.deepResearchRow = stalePersistedRow(20, []);

    const origFindMany = db.dataSourceFlag.findMany;
    (db.dataSourceFlag as { findMany: unknown }).findMany = async () => {
      throw new Error("flag table locked");
    };
    try {
      const r = await getDeepResearch("RELIANCE");
      expect(searchCalls).toBe(15);
      expect(r.refresh?.mode).toBe("delta");
    } finally {
      (db.dataSourceFlag as { findMany: unknown }).findMany = origFindMany;
    }
  });

  test("first-run (no persisted row) always researches — with no dossier to serve there is nothing to skip", async () => {
    state.flags = [aiWebFlag(1)];
    state.deepResearchRow = null;
    const r = await getDeepResearch("RELIANCE");
    expect(searchCalls).toBe(15);
    expect(r.refresh?.mode).toBe("full");
  });

  test("a successful FULL research records the source flags (writeback on the first run too)", async () => {
    await getDeepResearch("RELIANCE");

    await new Promise((res) => setTimeout(res, 60));
    const byId = new Map(state.flags.map((f) => [f.sourceId, f]));
    expect(byId.has("ai-web")).toBe(true);
    expect(JSON.parse(byId.get("ai-web")!.fieldsJson).sort()).toEqual(["deepDossier", "news"].sort());
    expect(byId.has("moneycontrol-stock")).toBe(false);

    expect(byId.has("screener-in")).toBe(false);
  });
});

void mock;

describe("getDeepResearch — v4.15.1 the ValuePickr live threads carry CONTENT into the synthesis", () => {
  test("≥3 live threads: the site:-scoped search is skipped AND the threads' excerpts reach the LLM context", async () => {

    vpThreads = [
      { title: "Dixon teardown thread", url: "https://forum.valuepickr.com/t/dixon-teardown/101", blurb: "EMS margins expanded 200bps this quarter on PLI tailwinds", author: "dev", createdAt: "2026-09-01", likeCount: 5 },
      { title: "Dixon order book", url: "https://forum.valuepickr.com/t/dixon-orders/102", blurb: "Order book covers 2.1x FY27 revenue", author: "inv", createdAt: "2026-09-02", likeCount: 2 },
      { title: "Dixon promoter holding", url: "https://forum.valuepickr.com/t/dixon-promoter/103", blurb: "Promoter pledged zero shares this filing", author: "skep", createdAt: "2026-09-03", likeCount: 7 },
    ];
    await getDeepResearch("RELIANCE");

    expect(searchQueries.some((q) => q.includes("forum.valuepickr.com"))).toBe(false);
    expect(vpCalls).toEqual(["Reliance Industries"]);

    const ctx = JSON.stringify(llmMessages);
    expect(ctx).toContain("EMS margins expanded 200bps this quarter on PLI tailwinds");
    expect(ctx).toContain("Order book covers 2.1x FY27 revenue");
    expect(ctx).toContain("Promoter pledged zero shares this filing");
    expect(ctx).toContain("forum.valuepickr.com");

    const r = await getDeepResearch("RELIANCE");
    expect(r.sources.some((s) => s.url === "https://forum.valuepickr.com/t/dixon-teardown/101")).toBe(true);
  });

  test("<3 live threads: the site:-scoped search still runs (the live leg alone is not coverage)", async () => {
    vpThreads = [
      { title: "Only one thread", url: "https://forum.valuepickr.com/t/one/1", blurb: "thin coverage", author: "a", createdAt: "2026-09-01", likeCount: 0 },
    ];
    await getDeepResearch("RELIANCE");
    expect(searchQueries.some((q) => q.includes("forum.valuepickr.com"))).toBe(true);

    const ctx = JSON.stringify(llmMessages);
    expect(ctx).toContain("thin coverage");
  });
});

describe("getDeepResearch — B2-c/B2-f governance + moat extraction (Part-2 batch 2)", () => {
  test("governance + moat extracted when surfaced; the prompt carries the schema; the write-back lands on the labelled FY row and the profile", async () => {
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = LLM_GOV_MOAT;

    const r = await getDeepResearch("RELIANCE");

    const prompt = JSON.stringify(llmMessages);
    expect(prompt).toContain("statutory auditor");
    expect(prompt).toContain("relatedPartySharePct");
    expect(prompt).toContain("moatScore");
    expect(prompt).toContain("never from your prior knowledge");

    expect(r.governance).toEqual({
      fyLabel: "FY2026",
      auditor: "S R Batliboi & Co LLP",
      auditorQualification: "Emphasis of matter on pending tax litigation",
      relatedPartySharePct: 8.3,
    });
    expect(r.moatScore).toBe(8);
    expect(r.moatScoreRationale).toContain("Duopoly scale");

    await new Promise((res) => setTimeout(res, 60));

    expect(fy.auditor).toBe("S R Batliboi & Co LLP");
    expect(fy.auditorQualification).toBe("Emphasis of matter on pending tax litigation");
    expect(fy.relatedPartyShare).toBe(8.3);
    expect(fy.sourceRef).toContain("AI deep-research governance");

    const c = state.companies[0]!;
    expect(c.moatScore).toBe(8);
    expect(c.moatNotes).toMatch(/\[AI deep-research \d{4}-\d{2}-\d{2}: moat 8\/10 — Duopoly scale/);
  }, 20_000);

  test("nulls stay null when the dossier surfaces nothing — no governance, no moat write, no FY write", async () => {
    pushRelianceFy("FY2025", 2025);
    const r = await getDeepResearch("RELIANCE");

    expect(r.governance).toBeNull();
    expect(r.moatScore).toBeNull();
    expect(r.moatScoreRationale).toBeNull();

    await new Promise((res) => setTimeout(res, 60));
    expect(state.fyUpdates).toHaveLength(0);
    expect(state.financialYears[0]!.auditor).toBeNull();
    for (const u of state.companyUpdates) expect(u.data).not.toHaveProperty("moatScore");
  });

  test("honesty guards: 'clean report' never becomes a qualification; a score without a rationale is dropped", async () => {
    llmContent = LLM_CLEAN_NO_RATIONALE;
    const r = await getDeepResearch("RELIANCE");
    expect(r.governance).toEqual({
      fyLabel: "FY2026",
      auditor: "KPMG India LLP",
      auditorQualification: null,
      relatedPartySharePct: null,
    });
    expect(r.moatScore).toBeNull();
  }, 20_000);
});

describe("getDeepResearch — B2-c/B2-f through the incremental refresh (delta + no-change)", () => {

  function staleRow(
    hoursOld: number,
    sourceUrls: string[] = [],
    extraResearch: Record<string, unknown> = {},
  ): FakePersistedRow {
    const at = new Date(Date.now() - hoursOld * 3600_000);
    return {
      ticker: "RELIANCE",
      researchJson: JSON.stringify({
        ticker: "RELIANCE",
        companyName: "Reliance Industries",
        generatedAt: at.toISOString(),
        degraded: null,
        moat: "Persisted moat: the saved dossier's own moat text.",
        risks: ["Oil volatility"],
        outlook: "Record FY26.",
        growthDrivers: ["Retail"],
        quotes: [],
        sources: sourceUrls.map((url) => ({ title: "t", url })),
        confidence: "MEDIUM",
        ...extraResearch,
      }),
      sourceUrls: JSON.stringify(sourceUrls),
      generatedAt: at,
      refreshedAt: at,
      lastDeltaAt: null,
      lastNoChangeAt: null,
      deltaCount: 0,
    };
  }

  test("delta refresh: fresh governance + moat from the NEW sources WIN and write back", async () => {
    state.deepResearchRow = staleRow(20, []);
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = LLM_GOV_MOAT;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.governance?.auditor).toBe("S R Batliboi & Co LLP");
    expect(r.moatScore).toBe(8);

    await new Promise((res) => setTimeout(res, 60));
    expect(fy.auditor).toBe("S R Batliboi & Co LLP");
    expect(state.companies[0]!.moatScore).toBe(8);
  }, 20_000);

  test("delta refresh with NO fresh governance keeps the PERSISTED dossier's facts (the moat/outlook merge convention)", async () => {
    state.deepResearchRow = staleRow(20, [], {
      governance: {
        fyLabel: "FY2025",
        auditor: "Persisted Auditor LLP",
        auditorQualification: "Persisted emphasis of matter",
        relatedPartySharePct: 4.2,
      },
      moatScore: 6,
      moatScoreRationale: "Persisted rationale: stable cash flows",
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    const fy = pushRelianceFy("FY2025", 2025);
    llmContent = LLM_GOOD;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.governance).toEqual({
      fyLabel: "FY2025",
      auditor: "Persisted Auditor LLP",
      auditorQualification: "Persisted emphasis of matter",
      relatedPartySharePct: 4.2,
    });
    expect(r.moatScore).toBe(6);
    expect(r.moatScoreRationale).toBe("Persisted rationale: stable cash flows");

    await new Promise((res) => setTimeout(res, 60));
    expect(fy.auditor).toBe("Persisted Auditor LLP");
    expect(fy.auditorQualification).toBe("Persisted emphasis of matter");
    expect(fy.relatedPartyShare).toBe(4.2);
  }, 20_000);

  test("no-change refresh REPLAYS the persisted dossier's governance onto a newly-present FY row (zero LLM tokens)", async () => {
    const allHitUrls = HITS.map((h) => h.url);
    state.deepResearchRow = staleRow(20, allHitUrls, {
      governance: { fyLabel: "FY2025", auditor: "Persisted Auditor LLP", auditorQualification: null, relatedPartySharePct: null },
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    const fy = pushRelianceFy("FY2025", 2025);

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("no-change");
    expect(llmCalls).toBe(0);

    await new Promise((res) => setTimeout(res, 60));
    expect(state.fyUpdates).toHaveLength(1);
    expect(fy.auditor).toBe("Persisted Auditor LLP");
  }, 20_000);
});

describe("normalizeGovernance / normalizeMoatAssessment — B2-c/B2-f extraction hygiene (pure units)", () => {
  test("fyLabel forms normalize to the FY-end year", () => {
    expect(normalizeFyLabel("FY2026")).toBe("FY2026");
    expect(normalizeFyLabel("fy 2026")).toBe("FY2026");
    expect(normalizeFyLabel("2025-26")).toBe("FY2026");
    expect(normalizeFyLabel("2025-2026")).toBe("FY2026");
    expect(normalizeFyLabel("2026")).toBe("FY2026");
    expect(normalizeFyLabel("FY25")).toBeNull();
    expect(normalizeFyLabel("")).toBeNull();
    expect(normalizeFyLabel(2026)).toBeNull();
    expect(normalizeFyLabel("FY1899")).toBeNull();
  });

  test("auditor names trim; 'not available' phrasing never becomes an auditor", () => {
    expect(normalizeAuditorName("  Deloitte   Haskins & Sells LLP ")).toBe("Deloitte Haskins & Sells LLP");
    expect(normalizeAuditorName("N/A")).toBeNull();
    expect(normalizeAuditorName("unknown")).toBeNull();
    expect(normalizeAuditorName("")).toBeNull();
    expect(normalizeAuditorName(42)).toBeNull();
  });

  test("clean-report phrasing never becomes a qualification (a clean report must not light the red-flags rule)", () => {
    for (const clean of ["None", "nil", "Clean report", "clean", "unmodified", "No qualification", "n/a", "-"]) {
      expect(normalizeAuditorQualification(clean)).toBeNull();
    }
    expect(normalizeAuditorQualification("Qualified opinion on internal financial controls")).toBe(
      "Qualified opinion on internal financial controls",
    );
    expect(normalizeAuditorQualification(null)).toBeNull();
  });

  test("related-party % accepts 0-100 (numbers or numeric strings), rejects out-of-band", () => {
    expect(normalizeRelatedPartySharePct(12.5)).toBe(12.5);
    expect(normalizeRelatedPartySharePct("8.3")).toBe(8.3);
    expect(normalizeRelatedPartySharePct(0)).toBe(0);
    expect(normalizeRelatedPartySharePct(100)).toBe(100);
    expect(normalizeRelatedPartySharePct(150)).toBeNull();
    expect(normalizeRelatedPartySharePct(-5)).toBeNull();
    expect(normalizeRelatedPartySharePct("huge")).toBeNull();
  });

  test("normalizeGovernance keeps only fact-bearing blocks", () => {
    expect(normalizeGovernance(null)).toBeNull();
    expect(normalizeGovernance("garbage")).toBeNull();
    expect(normalizeGovernance([{ not: "an object" }])).toBeNull();
    expect(normalizeGovernance({ fyLabel: "FY2026" })).toBeNull();
    expect(
      normalizeGovernance({ fyLabel: "FY2026", auditor: "KPMG", auditorQualification: null, relatedPartySharePct: null }),
    ).toEqual({ fyLabel: "FY2026", auditor: "KPMG", auditorQualification: null, relatedPartySharePct: null });
  });

  test("normalizeMoatAssessment: score + rationale both-or-neither, 0-10 band, rounding — never clamped", () => {
    expect(normalizeMoatAssessment(8, "grounded rationale")).toEqual({ score: 8, rationale: "grounded rationale" });
    expect(normalizeMoatAssessment("7", "rationale")).toEqual({ score: 7, rationale: "rationale" });
    expect(normalizeMoatAssessment(7.6, "rationale")).toEqual({ score: 8, rationale: "rationale" });
    expect(normalizeMoatAssessment(0, "no moat at all")).toEqual({ score: 0, rationale: "no moat at all" });
    expect(normalizeMoatAssessment(8, null)).toBeNull();
    expect(normalizeMoatAssessment(null, "rationale without a score")).toBeNull();
    expect(normalizeMoatAssessment(12, "out of band")).toBeNull();
    expect(normalizeMoatAssessment(-1, "out of band")).toBeNull();
  });
});

describe("getDeepResearch — B3-c guidance extraction + write-back", () => {
  test("guidance extracted when surfaced; the prompt carries the schema; the write-back lands on the Company row", async () => {
    llmContent = LLM_GUIDANCE;
    const r = await getDeepResearch("RELIANCE");

    const prompt = JSON.stringify(llmMessages);
    expect(prompt).toContain("guidance");
    expect(prompt).toContain("STATED outlook/guidance");
    expect(prompt).toContain("statedGrowthPct");
    expect(prompt).toContain("return null for any field the snippets do not state");

    expect(r.guidance).toEqual({
      direction: "positive",
      summary: "Management guided to mid-teens revenue growth with stable margins over FY27 on the earnings call",
      statedGrowthPct: 15,
    });

    await new Promise((res) => setTimeout(res, 60));
    const c = state.companies[0]!;
    expect(c.guidanceDirection).toBe("positive");
    expect(c.guidanceGrowthPct).toBe(15);
    expect(c.guidanceSummary).toMatch(/^AI deep-research \d{4}-\d{2}-\d{2}: Management guided to mid-teens revenue growth/);
  }, 20_000);

  test("no guidance surfaced → r.guidance null and NOTHING written to the guidance cells", async () => {
    const r = await getDeepResearch("RELIANCE");
    expect(r.guidance).toBeNull();
    await new Promise((res) => setTimeout(res, 60));
    for (const u of state.companyUpdates) {
      expect(u.data).not.toHaveProperty("guidanceDirection");
      expect(u.data).not.toHaveProperty("guidanceSummary");
      expect(u.data).not.toHaveProperty("guidanceGrowthPct");
    }
  }, 20_000);
});

describe("getDeepResearch — B3-c guidance through the incremental refresh", () => {
  function staleGuidanceRow(
    hoursOld: number,
    sourceUrls: string[],
    guidance: Record<string, unknown> | null,
  ): FakePersistedRow {
    const at = new Date(Date.now() - hoursOld * 3600_000);
    return {
      ticker: "RELIANCE",
      researchJson: JSON.stringify({
        ticker: "RELIANCE",
        companyName: "Reliance Industries",
        generatedAt: at.toISOString(),
        degraded: null,
        moat: "Persisted moat.",
        risks: ["Oil volatility"],
        outlook: "Record FY26.",
        growthDrivers: ["Retail"],
        quotes: [],
        sources: sourceUrls.map((url) => ({ title: "t", url })),
        confidence: "MEDIUM",
        ...(guidance ? { guidance } : {}),
      }),
      sourceUrls: JSON.stringify(sourceUrls),
      generatedAt: at,
      refreshedAt: at,
      lastDeltaAt: null,
      lastNoChangeAt: null,
      deltaCount: 0,
    };
  }

  test("delta refresh with NO fresh guidance keeps the PERSISTED dossier's guidance (fresh-wins-only-when-produced)", async () => {
    state.deepResearchRow = staleGuidanceRow(20, [], {
      direction: "neutral",
      summary: "Persisted guidance: management maintained a cautious near-term outlook",
      statedGrowthPct: null,
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    llmContent = LLM_GOOD;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.guidance).toEqual({
      direction: "neutral",
      summary: "Persisted guidance: management maintained a cautious near-term outlook",
      statedGrowthPct: null,
    });
  }, 20_000);

  test("delta refresh: FRESH guidance from the new sources wins and writes back", async () => {
    state.deepResearchRow = staleGuidanceRow(20, [], {
      direction: "neutral",
      summary: "Old cautious outlook",
      statedGrowthPct: null,
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    llmContent = LLM_GUIDANCE;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.guidance?.direction).toBe("positive");
    expect(r.guidance?.statedGrowthPct).toBe(15);

    await new Promise((res) => setTimeout(res, 60));
    expect(state.companies[0]!.guidanceDirection).toBe("positive");
    expect(state.companies[0]!.guidanceSummary).toContain("mid-teens revenue growth");
  }, 20_000);

  test("no-change refresh REPLAYS the persisted guidance onto the Company row (zero LLM tokens)", async () => {
    const allHitUrls = HITS.map((h) => h.url);
    state.deepResearchRow = staleGuidanceRow(20, allHitUrls, {
      direction: "negative",
      summary: "Persisted warning: demand headwinds expected next year",
      statedGrowthPct: -8.5,
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("no-change");
    expect(llmCalls).toBe(0);
    expect(r.guidance?.direction).toBe("negative");

    await new Promise((res) => setTimeout(res, 60));
    const c = state.companies[0]!;
    expect(c.guidanceDirection).toBe("negative");
    expect(c.guidanceGrowthPct).toBe(-8.5);
    expect(c.guidanceSummary).toContain("demand headwinds");
  }, 20_000);
});

describe("normalizeGuidance* — B3-c extraction hygiene (pure units)", () => {
  test("direction: whitelist the three honest values (case/trim tolerant); everything else → null", () => {
    expect(normalizeGuidanceDirection("positive")).toBe("positive");
    expect(normalizeGuidanceDirection("  NEUTRAL ")).toBe("neutral");
    expect(normalizeGuidanceDirection("Negative")).toBe("negative");
    expect(normalizeGuidanceDirection("upbeat")).toBeNull();
    expect(normalizeGuidanceDirection("bullish")).toBeNull();
    expect(normalizeGuidanceDirection("")).toBeNull();
    expect(normalizeGuidanceDirection(1)).toBeNull();
    expect(normalizeGuidanceDirection(null)).toBeNull();
  });

  test("summary: trim + collapse + cap; 'n/a / unknown / no guidance' phrasing → null", () => {
    expect(normalizeGuidanceSummary("  management   guided to 15% growth ")).toBe("management guided to 15% growth");
    expect(normalizeGuidanceSummary("N/A")).toBeNull();
    expect(normalizeGuidanceSummary("unknown")).toBeNull();
    expect(normalizeGuidanceSummary("no guidance")).toBeNull();
    expect(normalizeGuidanceSummary("")).toBeNull();
    expect(normalizeGuidanceSummary(42)).toBeNull();
    expect(normalizeGuidanceSummary("x".repeat(600))!.length).toBe(400);
  });

  test("statedGrowthPct: finite, the honest −100…+500 band (numbers or numeric strings); never clamped", () => {
    expect(normalizeStatedGrowthPct(15)).toBe(15);
    expect(normalizeStatedGrowthPct("12.5%")).toBe(12.5);
    expect(normalizeStatedGrowthPct(-100)).toBe(-100);
    expect(normalizeStatedGrowthPct(500)).toBe(500);
    expect(normalizeStatedGrowthPct(-100.5)).toBeNull();
    expect(normalizeStatedGrowthPct(501)).toBeNull();
    expect(normalizeStatedGrowthPct(Number.NaN)).toBeNull();
    expect(normalizeStatedGrowthPct("fifteen")).toBeNull();
    expect(normalizeStatedGrowthPct(null)).toBeNull();
    expect(normalizeStatedGrowthPct(33.33333)).toBe(33.33);
  });

  test("normalizeGuidance: direction + summary both-or-neither (an undocumented direction is not guidance)", () => {
    expect(normalizeGuidance({ direction: "positive", summary: "Guided to 15% growth", statedGrowthPct: 15 })).toEqual({
      direction: "positive",
      summary: "Guided to 15% growth",
      statedGrowthPct: 15,
    });

    expect(normalizeGuidance({ direction: "positive", summary: null, statedGrowthPct: 15 })).toBeNull();
    expect(normalizeGuidance({ direction: "positive", summary: "N/A" })).toBeNull();

    expect(normalizeGuidance({ direction: "upbeat", summary: "Great year ahead" })).toBeNull();

    expect(normalizeGuidance({ direction: "neutral", summary: "Cautious outlook", statedGrowthPct: 999 })).toEqual({
      direction: "neutral",
      summary: "Cautious outlook",
      statedGrowthPct: null,
    });
    expect(normalizeGuidance(null)).toBeNull();
    expect(normalizeGuidance("positive")).toBeNull();
    expect(normalizeGuidance([1])).toBeNull();
  });
});

describe("getDeepResearch — Task 25-e S9 auditor + S10 second-source fills (full flow)", () => {
  test("S9 + S10 extracted when surfaced; the prompt carries the schema; lastAuditor/auditorChangedRecent + the FY fills land with UNVERIFIED audit entries", async () => {
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = LLM_AUDITOR_SSF;

    const r = await getDeepResearch("RELIANCE");

    const prompt = JSON.stringify(llmMessages);
    expect(prompt).toContain("auditorChange");
    expect(prompt).toContain("secondSourceFills");
    expect(prompt).toContain("promoterPledgePct");
    expect(prompt).toContain("related-party transaction (RPT) schedules");
    expect(prompt).toContain("Auditor-change and second-source figures");

    expect(r.auditorChange).toEqual({
      changed: true,
      note: "MSR & Co resigned as statutory auditor in FY2025; S R Batliboi & Co LLP appointed",
    });
    expect(r.secondSourceFills).toEqual({
      promoterPledgePct: 0.35,
      gnpaPct: 1.42,
      nnpaPct: 0.45,
      clientTopPct: null,
      fyLabel: "FY2026",
      sourceUrl: "https://www.moneycontrol.com/news/business/ril-shareholding",
    });

    await new Promise((res) => setTimeout(res, 60));

    const c = state.companies[0]!;
    expect(c.lastAuditor).toBe("S R Batliboi & Co LLP");
    expect(c.auditorChangedRecent).toBe(true);

    expect(fy.promoterPledge).toBe(0.35);
    expect(fy.gnpaPct).toBe(1.42);
    expect(fy.nnpaPct).toBe(0.45);
    expect(fy.sourceRef).toContain("AI deep-research second-source");

    const unverified = state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED");
    expect(unverified.some((v) => v.entityKey === "RELIANCE | lastAuditor" && String(v.reason).includes("MSR & Co resigned"))).toBe(true);
    expect(unverified.some((v) => v.entityKey === "RELIANCE | auditorChangedRecent")).toBe(true);
    for (const field of ["promoterPledge", "gnpaPct", "nnpaPct"]) {
      const entry = unverified.find((v) => v.entityKey === `RELIANCE | FY2026 | ${field}`);
      expect(entry).toBeTruthy();
      expect(entry!.entityKind).toBe("deep-research");
      expect(JSON.stringify(entry!.valuesJson)).toContain("moneycontrol.com");
    }
  }, 20_000);

  test("S10 sanity fail: an out-of-band pledge is REJECTED + logged, never written; the in-band GNPA still lands", async () => {
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = JSON.stringify({
      ...JSON.parse(LLM_GOOD),
      secondSourceFills: {
        promoterPledgePct: 250,
        gnpaPct: 1.42,
        nnpaPct: null,
        fyLabel: "FY2026",
        sourceUrl: "https://example.com/shareholding",
      },
    });

    const r = await getDeepResearch("RELIANCE");
    expect(r.secondSourceFills).toEqual({
      promoterPledgePct: null,
      gnpaPct: 1.42,
      nnpaPct: null,
      clientTopPct: null,
      fyLabel: "FY2026",
      sourceUrl: "https://example.com/shareholding",
    });

    await new Promise((res) => setTimeout(res, 60));
    expect(fy.promoterPledge).toBeNull();
    expect(fy.gnpaPct).toBe(1.42);

    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected.some((v) => v.field === "promoterPledgePct" && String(v.reason).includes("0–100"))).toBe(true);
  }, 20_000);

  test("S10 without a sourceUrl: figures are unattributable — REJECTED, nothing written", async () => {
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = JSON.stringify({
      ...JSON.parse(LLM_GOOD),
      secondSourceFills: { promoterPledgePct: 0.35, gnpaPct: null, nnpaPct: null, fyLabel: "FY2026", sourceUrl: null },
    });

    await getDeepResearch("RELIANCE");
    await new Promise((res) => setTimeout(res, 60));
    expect(fy.promoterPledge).toBeNull();
    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected.some((v) => String(v.reason).includes("no source URL"))).toBe(true);
  }, 20_000);

  test("S10 clientTopPct (2026-11-07 audit-fix pass): an in-band top-client % lands fill-only with its UNVERIFIED entry; an out-of-band value is REJECTED with the 0–100 band, never written", async () => {
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = JSON.stringify({
      ...JSON.parse(LLM_GOOD),
      secondSourceFills: {
        promoterPledgePct: null,
        gnpaPct: null,
        nnpaPct: null,
        clientTopPct: 18.5,
        fyLabel: "FY2026",
        sourceUrl: "https://example.com/client-concentration",
      },
    });

    const r = await getDeepResearch("RELIANCE");
    expect(r.secondSourceFills?.clientTopPct).toBe(18.5);

    await new Promise((res) => setTimeout(res, 60));
    expect(fy.clientTopPct).toBe(18.5);
    expect(fy.sourceRef).toContain("AI deep-research second-source");
    const unverified = state.verificationLogs.find(
      (v) => v.verdict === "UNVERIFIED" && v.entityKey === "RELIANCE | FY2026 | clientTopPct",
    );
    expect(unverified).toBeTruthy();
    expect(JSON.stringify(unverified!.valuesJson)).toContain("example.com/client-concentration");

    cacheClear("deep-research:");
    state.verificationLogs = [];
    const fy2 = pushRelianceFy("FY2027", 2027);
    llmContent = JSON.stringify({
      ...JSON.parse(LLM_GOOD),
      secondSourceFills: {
        promoterPledgePct: null,
        gnpaPct: null,
        nnpaPct: null,
        clientTopPct: 150,
        fyLabel: "FY2027",
        sourceUrl: "https://example.com/bad-figure",
      },
    });
    await getDeepResearch("RELIANCE");
    await new Promise((res) => setTimeout(res, 60));
    expect(fy2.clientTopPct).toBeNull();
    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected.some((v) => v.field === "clientTopPct" && String(v.reason).includes("0–100"))).toBe(true);
  }, 20_000);

  test("S10 fill-only: a stored first-source value is NEVER overwritten by the second source", async () => {
    const fy = pushRelianceFy("FY2026", 2026, { promoterPledge: 71.5, gnpaPct: 2.2 });
    llmContent = LLM_AUDITOR_SSF;

    await getDeepResearch("RELIANCE");
    await new Promise((res) => setTimeout(res, 60));
    expect(fy.promoterPledge).toBe(71.5);
    expect(fy.gnpaPct).toBe(2.2);
    expect(fy.nnpaPct).toBe(0.45);

    const unverifiedFy = state.verificationLogs.filter(
      (v) => v.verdict === "UNVERIFIED" && String(v.entityKey).includes("FY2026"),
    );
    expect(unverifiedFy).toHaveLength(1);
    expect(unverifiedFy[0]!.field).toBe("nnpaPct");
  }, 20_000);

  test("no S9/S10 blocks surfaced → nothing written, no audit entries", async () => {
    pushRelianceFy("FY2026", 2026);
    const r = await getDeepResearch("RELIANCE");
    expect(r.auditorChange).toBeNull();
    expect(r.secondSourceFills).toBeNull();

    await new Promise((res) => setTimeout(res, 60));
    expect(state.fyUpdates).toHaveLength(0);
    for (const u of state.companyUpdates) {
      expect(u.data).not.toHaveProperty("lastAuditor");
      expect(u.data).not.toHaveProperty("auditorChangedRecent");
    }
    expect(state.verificationLogs).toHaveLength(0);
  }, 20_000);

  test("S9 flip-back: a later explicit no-change statement refreshes a stale true (newer evidence); a null never touches it", async () => {
    llmContent = JSON.stringify({
      ...JSON.parse(LLM_GOOD),
      auditorChange: { changed: false, note: null },
    });
    state.companies[0]!.auditorChangedRecent = true;

    await getDeepResearch("RELIANCE");
    await new Promise((res) => setTimeout(res, 60));
    expect(state.companies[0]!.auditorChangedRecent).toBe(false);
  }, 20_000);
});

describe("getDeepResearch — Task 25-e S9/S10 through the incremental refresh (delta + no-change)", () => {
  function staleRow(
    hoursOld: number,
    sourceUrls: string[] = [],
    extraResearch: Record<string, unknown> = {},
  ): FakePersistedRow {
    const at = new Date(Date.now() - hoursOld * 3600_000);
    return {
      ticker: "RELIANCE",
      researchJson: JSON.stringify({
        ticker: "RELIANCE",
        companyName: "Reliance Industries",
        generatedAt: at.toISOString(),
        degraded: null,
        moat: "Persisted moat.",
        risks: ["Oil volatility"],
        outlook: "Record FY26.",
        growthDrivers: ["Retail"],
        quotes: [],
        sources: sourceUrls.map((url) => ({ title: "t", url })),
        confidence: "MEDIUM",
        ...extraResearch,
      }),
      sourceUrls: JSON.stringify(sourceUrls),
      generatedAt: at,
      refreshedAt: at,
      lastDeltaAt: null,
      lastNoChangeAt: null,
      deltaCount: 0,
    };
  }

  test("delta refresh: FRESH S9/S10 blocks from the new sources win and write back", async () => {
    state.deepResearchRow = staleRow(20, []);
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    const fy = pushRelianceFy("FY2026", 2026);
    llmContent = LLM_AUDITOR_SSF;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.auditorChange?.changed).toBe(true);
    expect(r.secondSourceFills?.promoterPledgePct).toBe(0.35);

    await new Promise((res) => setTimeout(res, 60));
    expect(state.companies[0]!.lastAuditor).toBe("S R Batliboi & Co LLP");
    expect(fy.promoterPledge).toBe(0.35);
  }, 20_000);

  test("delta refresh with NO fresh S9/S10 keeps the PERSISTED dossier's blocks (fresh-wins-only-when-produced)", async () => {
    state.deepResearchRow = staleRow(20, [], {
      auditorChange: { changed: true, note: "Persisted note: auditor re-appointed FY2025" },
      secondSourceFills: {
        promoterPledgePct: 1.25,
        gnpaPct: null,
        nnpaPct: null,
        fyLabel: "FY2026",
        sourceUrl: "https://example.com/persisted",
      },
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    llmContent = LLM_GOOD;

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("delta");
    expect(r.auditorChange).toEqual({ changed: true, note: "Persisted note: auditor re-appointed FY2025" });
    expect(r.secondSourceFills?.promoterPledgePct).toBe(1.25);
  }, 20_000);

  test("no-change refresh REPLAYS the persisted S10 fills onto a newly-present FY row (zero LLM tokens)", async () => {
    const allHitUrls = HITS.map((h) => h.url);
    state.deepResearchRow = staleRow(20, allHitUrls, {
      secondSourceFills: {
        promoterPledgePct: 0.35,
        gnpaPct: 1.42,
        nnpaPct: null,
        fyLabel: "FY2025",
        sourceUrl: "https://example.com/persisted",
      },
    });
    state.flags = [aiWebFlag(10)];
    state.financialYearCount = 10;
    state.liveStock = null;
    state.researchResult = null;
    const fy = pushRelianceFy("FY2025", 2025);

    const r = await getDeepResearch("RELIANCE");
    expect(r.refresh?.mode).toBe("no-change");
    expect(llmCalls).toBe(0);

    await new Promise((res) => setTimeout(res, 60));
    expect(fy.promoterPledge).toBe(0.35);
    expect(fy.gnpaPct).toBe(1.42);
  }, 20_000);
});

describe("latestAnnouncedQuarterLabel + transcript/auditor/second-source normalizers — Task 25-e hygiene (pure units)", () => {
  test("latestAnnouncedQuarterLabel: the quarter whose end passed ≥30 days ago (IST-tolerant fixed instants)", () => {

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 9, 4))).toBe("Q1 FY27");

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 7, 15))).toBe("Q1 FY27");

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 6, 10))).toBe("Q4 FY26");

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 1, 1))).toBe("Q3 FY26");

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 4, 20))).toBe("Q4 FY26");

    expect(latestAnnouncedQuarterLabel(Date.UTC(2026, 11, 1))).toBe("Q2 FY27");
  });

  test("transcriptSummary: trim + collapse + cap 280; 'n/a / no highlights' phrasing → null", () => {
    expect(normalizeTranscriptSummary("  NIM stable at 3.6%;   deposits grew 14%; credit costs contained  ")).toBe(
      "NIM stable at 3.6%; deposits grew 14%; credit costs contained",
    );
    expect(normalizeTranscriptSummary("N/A")).toBeNull();
    expect(normalizeTranscriptSummary("no highlights")).toBeNull();
    expect(normalizeTranscriptSummary("")).toBeNull();
    expect(normalizeTranscriptSummary(42)).toBeNull();
    expect(normalizeTranscriptSummary("x".repeat(400))!.length).toBe(280);
  });

  test("transcriptTone: whitelist the three honest values; toneEvidence: trim + cap 300", () => {
    expect(normalizeTranscriptTone("POSITIVE")).toBe("positive");
    expect(normalizeTranscriptTone(" neutral ")).toBe("neutral");
    expect(normalizeTranscriptTone("cautious")).toBeNull();
    expect(normalizeTranscriptTone(null)).toBeNull();
    expect(normalizeToneEvidence("we remain confident in the growth trajectory")).toBe("we remain confident in the growth trajectory");
    expect(normalizeToneEvidence("unknown")).toBeNull();
    expect(normalizeToneEvidence("y".repeat(400))!.length).toBe(300);
  });

  test("nextResultsDate: STRICT YYYY-MM-DD only, 2020..+3y band — never clamped, never guessed", () => {
    const now = Date.UTC(2026, 9, 4);
    expect(normalizeNextResultsDate("2026-10-18", now)).toBe("2026-10-18");
    expect(normalizeNextResultsDate("18-10-2026", now)).toBeNull();
    expect(normalizeNextResultsDate("October 2026", now)).toBeNull();
    expect(normalizeNextResultsDate("2019-12-31", now)).toBeNull();
    expect(normalizeNextResultsDate("2035-01-01", now)).toBeNull();
    expect(normalizeNextResultsDate("2026-13-01", now)).toBeNull();
    expect(normalizeNextResultsDate(null)).toBeNull();
  });

  test("normalizeTranscriptBlock: tone requires its evidence (both-or-neither); summary/date are independent", () => {
    const both = normalizeTranscriptBlock({
      transcriptSummary: "Deposits +14%; NIM 3.6%",
      transcriptTone: "positive",
      toneEvidence: "confident of sustaining margins",
      nextResultsDate: "2027-01-15",
      quarterLabel: "Q1 FY27",
      sourceUrl: "https://example.com/call",
    });
    expect(both).toEqual({
      quarterLabel: "Q1 FY27",
      transcriptSummary: "Deposits +14%; NIM 3.6%",
      transcriptTone: "positive",
      toneEvidence: "confident of sustaining margins",
      nextResultsDate: "2027-01-15",
      sourceUrl: "https://example.com/call",
    });

    expect(
      normalizeTranscriptBlock({ transcriptSummary: "Deposits +14%", transcriptTone: "positive", toneEvidence: null }),
    ).toEqual({
      quarterLabel: null,
      transcriptSummary: "Deposits +14%",
      transcriptTone: null,
      toneEvidence: null,
      nextResultsDate: null,
      sourceUrl: null,
    });

    expect(normalizeTranscriptBlock({ nextResultsDate: "2026-10-18" })!.nextResultsDate).toBe("2026-10-18");

    expect(normalizeTranscriptBlock({ transcriptSummary: "N/A", transcriptTone: "upbeat" })).toBeNull();
    expect(normalizeTranscriptBlock("garbage")).toBeNull();
  });

  test("normalizeAuditorChange: explicit boolean (strings tolerated); changed=true requires its note", () => {
    expect(normalizeAuditorChange({ changed: true, note: "MSR & Co resigned FY2025" })).toEqual({
      changed: true,
      note: "MSR & Co resigned FY2025",
    });
    expect(normalizeAuditorChange({ changed: "true", note: "New firm appointed" })).toEqual({ changed: true, note: "New firm appointed" });
    expect(normalizeAuditorChange({ changed: "false", note: null })).toEqual({ changed: false, note: null });
    expect(normalizeAuditorChange({ changed: true, note: null })).toBeNull();
    expect(normalizeAuditorChange({ changed: null, note: "auditors discussed" })).toBeNull();
    expect(normalizeAuditorChange({ note: "no changed field" })).toBeNull();
    expect(normalizeAuditorChange("garbage")).toBeNull();
  });

  test("normalizeSecondSourceFills: the sanity bands (pledge 0–100, GNPA/NNPA 0–50, client-top 0–100 — the 2026-11-07 audit-fix lane); rejects reported, never clamped", () => {
    const ok = normalizeSecondSourceFills({ promoterPledgePct: "0.35%", gnpaPct: 1.42, nnpaPct: 0.45, clientTopPct: "18.5%", fyLabel: "2025-26", sourceUrl: "https://x.example/1" });
    expect(ok!.fills).toEqual({
      promoterPledgePct: 0.35,
      gnpaPct: 1.42,
      nnpaPct: 0.45,
      clientTopPct: 18.5,
      fyLabel: "FY2026",
      sourceUrl: "https://x.example/1",
    });
    expect(ok!.rejects).toHaveLength(0);

    const mixed = normalizeSecondSourceFills({ promoterPledgePct: 150, gnpaPct: 71, nnpaPct: 0.4, clientTopPct: 120, sourceUrl: "https://x.example/2" })!;
    expect(mixed.fills.promoterPledgePct).toBeNull();
    expect(mixed.fills.gnpaPct).toBeNull();
    expect(mixed.fills.nnpaPct).toBe(0.4);
    expect(mixed.fills.clientTopPct).toBeNull();
    expect(mixed.rejects.map((x) => x.field)).toEqual(["promoterPledgePct", "gnpaPct", "clientTopPct"]);
    expect(mixed.rejects[0]!.reason).toContain("0–100");

    expect(normalizeSecondSourceFills({ promoterPledgePct: null, gnpaPct: null, nnpaPct: null, clientTopPct: null, fyLabel: "FY2026", sourceUrl: "https://x.example/3" })).toBeNull();
    expect(normalizeSecondSourceFills({ clientTopPct: 18.5, fyLabel: "FY2026", sourceUrl: "https://x.example/4" })!.fills.clientTopPct).toBe(18.5);
    expect(normalizeSecondSourceFills(null)).toBeNull();
    expect(normalizeSecondSourceFills("garbage")).toBeNull();
  });

  test("normalizeKmpPay [C]: the ₹-crore sanity bands; lakh-confusion rejects are logged, never clamped", () => {
    const ok = normalizeKmpPay({ promoterRemunerationCr: "12.5", kmpTotalPayCr: 18.4, fyLabel: "2025-26", sourceUrl: "https://x.example/ar" });
    expect(ok!.pay).toEqual({
      promoterRemunerationCr: 12.5,
      kmpTotalPayCr: 18.4,
      fyLabel: "FY2026",
      sourceUrl: "https://x.example/ar",
    });
    expect(ok!.rejects).toHaveLength(0);

    const bad = normalizeKmpPay({ promoterRemunerationCr: 99999, kmpTotalPayCr: 12, sourceUrl: "https://x.example/2" })!;
    expect(bad.pay.promoterRemunerationCr).toBeNull();
    expect(bad.pay.kmpTotalPayCr).toBe(12);
    expect(bad.rejects).toHaveLength(1);
    expect(bad.rejects[0]!.reason).toContain("0–5000");
    expect(bad.rejects[0]!.reason).toContain("rejected, not written");

    expect(normalizeKmpPay({ promoterRemunerationCr: null, kmpTotalPayCr: null, fyLabel: "FY2026", sourceUrl: "https://x.example/3" })).toBeNull();
    expect(normalizeKmpPay(null)).toBeNull();
    expect(normalizeKmpPay("garbage")).toBeNull();
  });
});

afterAll(() => {
  mock.restore();
  delete process.env.SKIP_DEEP_RESEARCH_EXTENSIONS;
});
