import { beforeEach, describe, expect, mock, test } from "bun:test";

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

const TRANSCRIPT_HITS: Hit[] = [
  {
    url: "https://alphastreet.com/testco-q1-call",
    name: "Test Company Q1 earnings call — highlights",
    snippet:
      "Management guided to 15% deposit growth; NIM stable; credit costs contained. Results on October 18, 2026.",
    host_name: "alphastreet.com",
    date: "2026-07-19",
  },
];

const LENDER_HITS: Hit[] = [
  {
    url: "https://business-standard.com/testbank-q1",
    name: "Test Bank Q1 results: NIM 3.4%, CRAR 17.2%",
    snippet: "Net interest margin at 3.4%; CASA ratio 38%; CRAR 17.2%; gross NPA 1.24%; net NPA 0.38%.",
    host_name: "business-standard.com",
    date: "2026-07-18",
  },
];

const LLM_TRANSCRIPT_GOOD = JSON.stringify({
  quarterLabel: "Q1 FY27",
  transcriptSummary: "Guided to 15% deposit growth; NIM stable at 3.4%; credit costs contained; digital push continues",
  transcriptTone: "positive",
  toneEvidence: "we remain confident of sustaining margins",
  nextResultsDate: "2026-10-18",
  sourceUrl: "https://alphastreet.com/testco-q1-call",
});

const LLM_LENDER_GOOD = JSON.stringify({
  quarterLabel: "Q1 FY27",
  nimPct: 3.4,
  casaPct: 38,
  crarPct: 17.2,
  provisionCoveragePct: null,
  costOfFundsPct: null,
  creditCostPct: null,
  loanBookCr: null,
  aumCr: null,
  depositCr: null,
  embeddedValueCr: null,
  vnbMarginPct: null,
  combinedRatioPct: null,
  solvencyRatioPct: null,
  sourceUrl: "https://business-standard.com/testbank-q1",
});

let searchCalls = 0;
let searchQueries: string[] = [];
let llmCalls = 0;

let transcriptLlm: string | null = LLM_TRANSCRIPT_GOOD;
let lenderLlm: string | null = LLM_LENDER_GOOD;
let searchHitsFor: (query: string) => Hit[] = () => TRANSCRIPT_HITS;

function zaiCreateImpl() {
  return {
    functions: {
      invoke: async (_fn: string, args: { query: string; num?: number }) => {
        searchCalls++;
        searchQueries.push(args.query);
        return searchHitsFor(args.query);
      },
    },
    chat: {
      completions: {
        create: async (args?: { messages?: Array<{ role: string; content: string }> }) => {
          llmCalls++;

          const text = (args?.messages ?? []).map((m) => m.content).join("\n");
          if (text.includes("earnings-call transcript highlights")) {
            if (transcriptLlm == null) throw new Error("transcript LLM down");
            return { choices: [{ message: { content: transcriptLlm } }] };
          }
          if (lenderLlm == null) throw new Error("lender LLM down");
          return { choices: [{ message: { content: lenderLlm } }] };
        },
      },
    },
  };
}

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => zaiCreateImpl(),
  },
}));

interface FakeCompanyRow {
  id: string;
  ticker: string;
  name: string;
  companyType: string;
  industry: string;
  transcriptSummary: string | null;
  transcriptTone: string | null;
  nextResultsDate: Date | null;
}

interface FakeEarningsDate {
  id: string;
  ticker: string;
  expectedDate: Date;
  quarterLabel: string | null;
  confirmed: boolean;
  source: string;
}

interface FakeSnapshot extends Record<string, unknown> {
  id: string;
  ticker: string;
  quarterLabel: string;
}

const state: {
  companies: FakeCompanyRow[];
  companyUpdates: Array<{ ticker: string; data: Record<string, unknown> }>;
  earningsDates: FakeEarningsDate[];
  edSeq: number;
  snapshots: FakeSnapshot[];
  lmsSeq: number;
  verificationLogs: Array<Record<string, unknown>>;
  failCompanyUpdate: boolean;
  failSnapshotUpsert: boolean;
} = {
  companies: [],
  companyUpdates: [],
  earningsDates: [],
  edSeq: 0,
  snapshots: [],
  lmsSeq: 0,
  verificationLogs: [],
  failCompanyUpdate: false,
  failSnapshotUpsert: false,
};

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
    update: async ({ where, data }: { where: { ticker: string }; data: Record<string, unknown> }) => {
      if (state.failCompanyUpdate) throw new Error("simulated company-table failure");
      const c = state.companies.find((x) => x.ticker === where.ticker);
      if (c) {
        state.companyUpdates.push({ ticker: where.ticker, data });
        Object.assign(c, data);
      }
      return c ?? null;
    },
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
      const row: FakeEarningsDate = {
        id: `ed-${++state.edSeq}`,
        quarterLabel: null,
        confirmed: false,
        ...data,
      };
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
      state.snapshots.find(
        (s) => s.ticker === where.ticker_quarterLabel.ticker && s.quarterLabel === where.ticker_quarterLabel.quarterLabel,
      ) ?? null,
    upsert: async ({
      where,
      create,
    }: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
      create: Record<string, unknown>;
    }) => {
      if (state.failSnapshotUpsert) throw new Error("simulated snapshot-table failure");
      const k = where.ticker_quarterLabel;
      const existing = state.snapshots.find((s) => s.ticker === k.ticker && s.quarterLabel === k.quarterLabel);
      if (existing) {
        Object.assign(existing, create);
        return existing;
      }
      const row = { id: `lms-${++state.lmsSeq}`, ...create } as FakeSnapshot;
      state.snapshots.push(row);
      return row;
    },
  },
  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) state.verificationLogs.push({ ...d });
      return { count: data.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const FRESH_UNIVERSAL = await import(
  require.resolve("@/lib/ai/universal") + "?iso=deep-research-extensions-universal-bind"
);
const universalMaskFactory = () => ({
  ...FRESH_UNIVERSAL,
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
        ? (res as Awaited<ReturnType<typeof FRESH_UNIVERSAL.sdkWebSearch>>)
        : [];
    } catch (err) {
      if (opts?.propagateNotConfigured && FRESH_UNIVERSAL.isAiNotConfigured(err)) throw err;
      return [];
    }
  },
});
mock.module(require.resolve("@/lib/ai/universal"), universalMaskFactory);
mock.module("@/lib/ai/universal", universalMaskFactory);

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=deep-research-extensions-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const FRESH_LENDER = await import(
  require.resolve("@/lib/market-data/lender-metrics") + "?iso=deep-research-extensions-lender-bind"
);
const lenderMaskFactory = () => ({ ...FRESH_LENDER });
mock.module(require.resolve("@/lib/market-data/lender-metrics"), lenderMaskFactory);
mock.module("@/lib/market-data/lender-metrics", lenderMaskFactory);

for (const poisoned of [
  require.resolve("@/lib/ai/universal"),
  require.resolve("@/lib/market-data/valuepickr"),
  require.resolve("@/lib/market-data/stock-source-flags"),
  require.resolve("@/lib/market-data/source-registry"),
  require.resolve("@/lib/market-data/lender-metrics"),
  require.resolve("@/lib/market-data/verification-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}

const AIDR_PATH = require.resolve("../../src/lib/market-data/ai-deep-research");
const AIDR_FRESH = AIDR_PATH + "?iso=deep-research-extensions-test";
if (require.cache[AIDR_PATH]) delete require.cache[AIDR_PATH];
const { runDeepResearchExtensions } = (await import(AIDR_FRESH)) as typeof import(
  "../../src/lib/market-data/ai-deep-research"
);

function company(overrides: Partial<FakeCompanyRow> = {}): FakeCompanyRow {
  return {
    id: `co-${overrides.ticker ?? "TESTCO"}`,
    ticker: "TESTCO",
    name: "Test Company Ltd (TCL)",
    companyType: "industrial",
    industry: "Manufacturing",
    transcriptSummary: null,
    transcriptTone: null,
    nextResultsDate: null,
    ...overrides,
  };
}

beforeEach(() => {

  delete process.env.SKIP_DEEP_RESEARCH_EXTENSIONS;
  state.companies = [];
  state.companyUpdates = [];
  state.earningsDates = [];
  state.edSeq = 0;
  state.snapshots = [];
  state.lmsSeq = 0;
  state.verificationLogs = [];
  state.failCompanyUpdate = false;
  state.failSnapshotUpsert = false;
  searchCalls = 0;
  searchQueries = [];
  llmCalls = 0;
  transcriptLlm = LLM_TRANSCRIPT_GOOD;
  lenderLlm = LLM_LENDER_GOOD;
  searchHitsFor = () => TRANSCRIPT_HITS;
});

describe("runDeepResearchExtensions — S8/P3a the transcript lane (every company)", () => {
  test("a clean extraction lands summary (provenance-prefixed) + tone + nextResultsDate + the EarningsDate row", async () => {
    state.companies.push(company());
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd (TCL)");

    expect(searchCalls).toBe(1);
    expect(llmCalls).toBe(1);

    expect(searchQueries[0]).toMatch(/^Test Company Ltd earnings call transcript highlights Q\d FY\d{2}$/);

    const c = state.companies[0]!;
    expect(c.transcriptSummary).toMatch(/^AI deep-research \d{4}-\d{2}-\d{2} \(Q1 FY27 call\): Guided to 15% deposit growth/);
    expect(c.transcriptTone).toBe("positive");
    expect(c.nextResultsDate).toEqual(new Date("2026-10-18T00:00:00Z"));

    expect(state.earningsDates).toHaveLength(1);
    expect(state.earningsDates[0]).toMatchObject({
      ticker: "TESTCO",
      quarterLabel: null,
      confirmed: false,
      source: "ai-research",
    });
    expect((state.earningsDates[0]!.expectedDate as Date).getTime()).toBe(new Date("2026-10-18T00:00:00Z").getTime());
  });

  test("LATEST-WINS by design: a fresh successful extraction REPLACES the stored summary/tone/date; a null extraction never clears", async () => {
    state.companies.push(
      company({
        transcriptSummary: "AI deep-research 2026-07-20 (Q4 FY26 call): old highlights from the previous call",
        transcriptTone: "neutral",
        nextResultsDate: new Date("2026-07-20T00:00:00Z"),
      }),
    );
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    const c = state.companies[0]!;
    expect(c.transcriptSummary).toContain("Q1 FY27 call");
    expect(c.transcriptTone).toBe("positive");
    expect(c.nextResultsDate).toEqual(new Date("2026-10-18T00:00:00Z"));

    transcriptLlm = JSON.stringify({ quarterLabel: "Q1 FY27", transcriptSummary: null, transcriptTone: null, toneEvidence: null, nextResultsDate: null });
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    expect(c.transcriptSummary).toContain("Q1 FY27 call");
    expect(c.transcriptTone).toBe("positive");
    expect(c.nextResultsDate).toEqual(new Date("2026-10-18T00:00:00Z"));
  });

  test("tone WITHOUT its evidence phrase is not an assessment — the tone cell stays, the summary still writes", async () => {
    transcriptLlm = JSON.stringify({
      ...JSON.parse(LLM_TRANSCRIPT_GOOD),
      toneEvidence: null,
    });
    state.companies.push(company({ transcriptTone: "neutral" }));
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    const c = state.companies[0]!;
    expect(c.transcriptSummary).toContain("Guided to 15% deposit growth");
    expect(c.transcriptTone).toBe("neutral");
  });

  test("an INVALID next-results date (DD-MM-YYYY / fuzzy) is never written — no Company date, no EarningsDate row", async () => {
    transcriptLlm = JSON.stringify({ ...JSON.parse(LLM_TRANSCRIPT_GOOD), nextResultsDate: "18-10-2026" });
    state.companies.push(company());
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    expect(state.companies[0]!.nextResultsDate).toBeNull();
    expect(state.earningsDates).toHaveLength(0);
  });

  test("EarningsDate upsert is idempotent on (ticker, expectedDate, source) — a re-run never duplicates", async () => {
    state.companies.push(company());
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    expect(state.earningsDates).toHaveLength(1);
  });

  test("garbage LLM output → no writes, no throw (the lane fails honestly)", async () => {
    transcriptLlm = "I cannot answer in JSON, sorry.";
    state.companies.push(company());
    await expect(runDeepResearchExtensions("TESTCO", "Test Company Ltd")).resolves.toBeUndefined();
    expect(state.companies[0]!.transcriptSummary).toBeNull();
    expect(state.companyUpdates).toHaveLength(0);
  });

  test("LLM throw → the lane is skipped honestly (never breaks the flow)", async () => {
    transcriptLlm = null;
    state.companies.push(company());
    await expect(runDeepResearchExtensions("TESTCO", "Test Company Ltd")).resolves.toBeUndefined();
    expect(state.companies[0]!.transcriptSummary).toBeNull();
  });

  test("empty transcript search → honest skip, ZERO LLM calls", async () => {
    searchHitsFor = () => [];
    state.companies.push(company());
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    expect(searchCalls).toBe(1);
    expect(llmCalls).toBe(0);
    expect(state.companyUpdates).toHaveLength(0);
  });

  test("no Company row → honest no-op (the lane never invents a profile)", async () => {
    await expect(runDeepResearchExtensions("NOSUCHROW", "No Such Ltd")).resolves.toBeUndefined();
    expect(searchCalls).toBe(1);
    expect(llmCalls).toBe(1);
    expect(state.companyUpdates).toHaveLength(0);
    expect(state.earningsDates).toHaveLength(0);
  });
});

describe("runDeepResearchExtensions — S3b/S4b the lender lane (financial companies only)", () => {
  test("a financial company gets the lender lane: bank query, sanity-passed snapshot upsert + UNVERIFIED entry", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);

    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    expect(searchCalls).toBe(2);
    expect(llmCalls).toBe(2);
    expect(searchQueries[1]).toMatch(/^Test Bank Ltd Q\d FY\d{2} results NIM CASA CRAR$/);

    expect(state.snapshots).toHaveLength(1);
    const snap = state.snapshots[0]!;
    expect(snap.ticker).toBe("TESTBANK");
    expect(snap.quarterLabel).toBe("Q1 FY27");
    expect(snap.nimPct).toBe(3.4);
    expect(snap.casaPct).toBe(38);
    expect(snap.crarPct).toBe(17.2);
    expect(snap.sourceUrl).toBe("https://business-standard.com/testbank-q1");

    const unverified = state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED" && v.entityKind === "lender-metric");
    expect(unverified).toHaveLength(1);
    expect(unverified[0]!.entityKey).toBe("TESTBANK | Q1 FY27");
  });

  test("a NON-financial company never runs the lender lane (no lender search at all)", async () => {
    state.companies.push(company());
    await runDeepResearchExtensions("TESTCO", "Test Company Ltd");
    expect(searchCalls).toBe(1);
    expect(searchQueries.some((q) => q.includes("NIM CASA CRAR"))).toBe(false);
    expect(state.snapshots).toHaveLength(0);
  });

  test("an INSURER gets its own query (embedded value / VNB / solvency), not the bank NIM/CASA angle", async () => {
    state.companies.push(
      company({ ticker: "TESTINS", name: "Test Life Insurance Co", companyType: "financial", industry: "Financials" }),
    );
    searchHitsFor = (q) => (q.includes("embedded value") ? LENDER_HITS : TRANSCRIPT_HITS);
    lenderLlm = JSON.stringify({ ...JSON.parse(LLM_LENDER_GOOD), quarterLabel: "Q1 FY27", embeddedValueCr: 42000, solvencyRatioPct: 190 });

    await runDeepResearchExtensions("TESTINS", "Test Life Insurance Co");

    expect(searchQueries[1]).toBe("Test Life Insurance Co embedded value VNB margin solvency");
    const snap = state.snapshots[0]!;
    expect(snap.embeddedValueCr).toBe(42000);
    expect(snap.solvencyRatioPct).toBe(190);
  });

  test("sanity fail: an out-of-band NIM (120 — a fraction ×100 unit error) is REJECTED + logged, never written; in-band values still land", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);
    lenderLlm = JSON.stringify({ ...JSON.parse(LLM_LENDER_GOOD), nimPct: 120, casaPct: 380 });

    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    const snap = state.snapshots[0]!;
    expect(snap.nimPct).toBeNull();
    expect(snap.casaPct).toBeNull();
    expect(snap.crarPct).toBe(17.2);

    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected.map((r) => r.field).sort()).toEqual(["casaPct", "nimPct"]);
    expect(rejected[0]!.entityKind).toBe("lender-metric");
  });

  test("a quarterless lender extraction is rejected WHOLE — nothing written, one honest REJECTED entry", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);
    lenderLlm = JSON.stringify({ ...JSON.parse(LLM_LENDER_GOOD), quarterLabel: null });

    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    expect(state.snapshots).toHaveLength(0);
    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected.some((r) => String(r.entityKey).includes("no quarter label"))).toBe(true);
  });

  test("a re-capture of the SAME quarter merges fill-only — a fresh null never erases a stored value", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);

    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    lenderLlm = JSON.stringify({ ...JSON.parse(LLM_LENDER_GOOD), nimPct: null, casaPct: null });
    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    expect(state.snapshots).toHaveLength(1);
    const snap = state.snapshots[0]!;
    expect(snap.nimPct).toBe(3.4);
    expect(snap.crarPct).toBe(17.2);
  });

  test("empty lender search → honest skip (no snapshot, no LLM call for the lane)", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? [] : TRANSCRIPT_HITS);

    await runDeepResearchExtensions("TESTBANK", "Test Bank Ltd");

    expect(llmCalls).toBe(1);
    expect(state.snapshots).toHaveLength(0);
    expect(state.verificationLogs).toHaveLength(0);
  });

  test("a snapshot-table failure NEVER breaks the flow (the lane is try/caught)", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);
    state.failSnapshotUpsert = true;

    await expect(runDeepResearchExtensions("TESTBANK", "Test Bank Ltd")).resolves.toBeUndefined();
    expect(state.snapshots).toHaveLength(0);
  });

  test("a Company-table failure in the transcript lane never blocks the lender lane (independent failure classes)", async () => {
    state.companies.push(company({ ticker: "TESTBANK", name: "Test Bank Ltd", companyType: "financial", industry: "Financials" }));
    searchHitsFor = (q) => (q.includes("NIM CASA CRAR") ? LENDER_HITS : TRANSCRIPT_HITS);
    state.failCompanyUpdate = true;

    await expect(runDeepResearchExtensions("TESTBANK", "Test Bank Ltd")).resolves.toBeUndefined();
    expect(state.snapshots).toHaveLength(1);
    expect(state.snapshots[0]!.nimPct).toBe(3.4);
  });
});
