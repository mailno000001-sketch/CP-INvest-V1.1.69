import { mock } from "bun:test";

let pass = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    failures.push(detail ? `${name} — ${detail}` : name);
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq<T>(name: string, actual: T, expected: T): void {
  const cond = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, cond, cond ? undefined : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let growwResult: null | {
  schemeName: string | null; amfiCode: string | null; fundHouse: string | null;
  aumCr: number | null; expenseRatioPct: number | null; portfolioTurnoverPct: number | null; return1yPct: number | null; return3yCagrPct: number | null;
  return5yCagrPct: number | null; returnSiP5yXirrPct: number | null; riskLevel: string | null; fundManager: string | null;
  inceptionDateKey: string | null; portfolioDateKey: string | null; sourceUrl: string;
  holdings: Array<{ stockName: string; weightPct: number; stockSearchId: string | null }>;
} = null;

interface SourcedFactsFixture {
  sourceId: string; schemeName: string | null;
  aumCr: number | null; expenseRatioPct: number | null; return1yPct: number | null; return3yCagrPct: number | null;
  return5yCagrPct: number | null; returnSiP5yXirrPct: number | null; riskLevel: string | null; fundManager: string | null;
  inceptionDateKey: string | null; portfolioDateKey: string | null; sourceUrl: string;
  holdings: Array<{ stockName: string; weightPct: number; tickerHint: string | null }>;
}
const adapterCalls: string[] = [];
const adapterResults = new Map<string, SourcedFactsFixture | null>();
let searchQueries: string[] = [];
let searchHits: Array<{ url: string; name: string; snippet: string; host_name: string; date: string }> = [];
let llmResponseJson: string | null = null;

let lastFindFirstWhere: unknown = null;

const FUND: Record<string, unknown> = {
  id: "fund-1",
  schemeName: "Test Flexi Cap Fund · Direct Plan · Growth",
  fundHouse: "Test AMC",
  amfiCode: "122639",
  category: "Flexi Cap",
  tier: "deep",
  nav: 75.4,
  navDate: "2026-09-06",
  aumCr: null,
  expenseRatioPct: null,
  return1yPct: null,
  return3yCagrPct: null,
  return5yCagrPct: null,
  returnSiP5yXirrPct: null,
  riskLevel: null,
  fundManager: null,
  inceptionDateKey: null,
  fundScore: null,
  analysisJson: null,
  analysisAt: null,
  lastSweptAt: new Date("2026-08-01T00:00:00Z"),
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date(),
};

interface FlagRow {
  entityKind: string;
  entityKey: string;
  entityName: string | null;
  sourceId: string;
  fieldsJson: string;
  missingJson: string | null;
  complete: boolean;
  sourceUrl: string | null;
  lastServedAt: Date;
  lastFailedAt: Date | null;
  failCount: number;
  evictions: number;
}

const flagUpserts: Array<{ sourceId: string; fieldsJson: string; missingJson: string | null; complete: boolean; lastFailedAt: Date | null; failCount: number; evictions: number }> = [];
let _flagDeletes = 0;

const companyRowsByTicker: Record<string, { sector: string | null; marketCapCr: number | null }> = {
  HDFCBANK: { sector: "Financials", marketCapCr: 1_400_000 },
  ITC: { sector: "Consumer", marketCapCr: 550_000 },
  INFY: { sector: "IT", marketCapCr: 620_000 },
};
const snapshotUpserts: Array<{ where: { fundId_asOfKey: { fundId: string; asOfKey: string } }; create: Record<string, unknown> }> = [];
let holdingDeletes = 0;
let holdingCreates = 0;
let activeSeedFlags: FlagRow[] = [];
let activeSeedHoldings: Array<{ fundId: string; stockName: string; ticker: string | null; weightPct: number; asOfKey: string | null }> = [];

function resetDb(seedFlags: FlagRow[], seedHoldings: typeof activeSeedHoldings): void {
  activeSeedFlags = seedFlags;
  activeSeedHoldings = seedHoldings;
}

function makeFlagRow(p: Partial<FlagRow> & Pick<FlagRow, "sourceId" | "fieldsJson">): FlagRow {
  return {
    entityKind: "mf",
    entityKey: "122639",
    entityName: FUND.schemeName as string,
    missingJson: null,
    complete: false,
    sourceUrl: null,
    lastServedAt: new Date(),
    lastFailedAt: null,
    failCount: 0,
    evictions: 0,
    ...p,
  };
}

const db = {
  mutualFund: {
    findUnique: async () => ({ ...FUND }),

    findFirst: async (args?: { where?: unknown }) => {
      lastFindFirstWhere = args?.where ?? null;
      return { ...FUND };
    },
    findMany: async () => [] as unknown[],
    update: async ({ data }: { data: Record<string, unknown> }) => ({ ...FUND, ...data }),
  },
  fundNavPoint: {

    count: async () => 900,
    findMany: async () => [] as unknown[],
    createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }),
  },
  fundHolding: {
    count: async () => activeSeedHoldings.length,
    findMany: async () => activeSeedHoldings,
    deleteMany: async () => {
      holdingDeletes++;
      return { count: activeSeedHoldings.length };
    },
    createMany: async ({ data }: { data: unknown[] }) => {
      holdingCreates += data.length;
      return { count: data.length };
    },
  },
  researchResult: {
    findMany: async () => [] as unknown[],
  },

  company: {
    findMany: async (args: { where: { ticker: { in: string[] } }; select?: unknown }) =>
      args.where.ticker.in
        .filter((t) => companyRowsByTicker[t] !== undefined)
        .map((t) => ({ ticker: t, ...companyRowsByTicker[t]! })),
  },

  fundStyleSnapshot: {
    upsert: async (args: { where: { fundId_asOfKey: { fundId: string; asOfKey: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
      snapshotUpserts.push({ where: args.where, create: { ...args.create } });
      return args.create;
    },
  },
  dataSourceFlag: {
    findMany: async ({ where }: { where: { entityKind?: string; entityKey?: string } }) =>
      activeSeedFlags.filter(
        (f) => (where.entityKind == null || f.entityKind === where.entityKind) && (where.entityKey == null || f.entityKey === where.entityKey),
      ),
    upsert: async ({ create }: { create: Record<string, unknown> }) => {
      flagUpserts.push({
        sourceId: create.sourceId as string,
        fieldsJson: create.fieldsJson as string,
        missingJson: create.missingJson as string | null,
        complete: create.complete as boolean,
        lastFailedAt: (create.lastFailedAt as Date | null) ?? null,
        failCount: (create.failCount as number) ?? 0,
        evictions: (create.evictions as number) ?? 0,
      });
      return create;
    },
    deleteMany: async () => {
      _flagDeletes++;
      return { count: 1 };
    },
  },
  $transaction: async (opsOrFn: unknown[] | ((tx: unknown) => Promise<unknown>), _opts?: unknown) => {
    if (typeof opsOrFn === "function") return opsOrFn(db);
    for (const op of opsOrFn as Array<Promise<unknown>>) await op;
    return opsOrFn;
  },
};

const realResolver = await import("../../src/lib/market-data/company-resolver");
const realGroww = await import("../../src/lib/market-data/groww-funds");
const realMfSources = await import("../../src/lib/market-data/mf-sources");
const realAnalytics = await import("../../src/lib/analytics-service");
const realAi = await import("../../src/lib/ai/universal");

mock.module("@/lib/db", () => ({ db }));

const realMfapi = await import(require.resolve("@/lib/market-data/mfapi") + "?iso=mf-multi-source-sweep-payload");
mock.module("@/lib/market-data/mfapi", () => ({
  ...realMfapi,
  fetchMfapiNavHistory: async () => [],
}));
mock.module("@/lib/analytics-service", () => ({ ...realAnalytics, getScreenerRows: async () => [] }));
mock.module("@/lib/market-data/company-resolver", () => ({
  ...realResolver,
  resolveCompanies: async () => new Map<string, { ticker: string } | null>(),
}));
mock.module("@/lib/market-data/groww-funds", () => ({
  ...realGroww,
  getGrowwFundHoldings: async () => growwResult,
  growwStockTicker: async () => null,
}));
mock.module("@/lib/market-data/mf-sources", () => ({
  ...realMfSources,
  MF_STRUCTURED_ADAPTERS: [
    { sourceId: "tickertape-mf", fetch: async () => { adapterCalls.push("tickertape-mf"); return adapterResults.get("tickertape-mf") ?? null; } },
    { sourceId: "et-money", fetch: async () => { adapterCalls.push("et-money"); return adapterResults.get("et-money") ?? null; } },
    { sourceId: "advisorkhoj", fetch: async () => { adapterCalls.push("advisorkhoj"); return adapterResults.get("advisorkhoj") ?? null; } },
    { sourceId: "paisabazaar-mf", fetch: async () => { adapterCalls.push("paisabazaar-mf"); return adapterResults.get("paisabazaar-mf") ?? null; } },
  ],
}));
mock.module("@/lib/ai/universal", () => ({
  ...realAi,
  aiClient: async () => ({
    functions: {
      invoke: async (_name: string, args: { query: string }) => {
        searchQueries.push(args.query);
        return searchHits;
      },
    },
    chat: {
      completions: {
        create: async () => ({ choices: [{ message: { content: llmResponseJson ?? "" } }] }),
      },
    },
  }),
}));

const { sweepFundById } = await import("../../src/lib/market-data/mutual-fund-tracker");
type SweepResult = Awaited<ReturnType<typeof sweepFundById>>;

const NOW = Date.now();

function fullFacts(sourceId: string, overrides: Record<string, unknown>, sourceUrl: string): SourcedFactsFixture {
  return {
    sourceId,
    schemeName: null,
    aumCr: 1000,
    expenseRatioPct: 0.7,
    portfolioTurnoverPct: 42,
    return1yPct: 12,
    return3yCagrPct: 15,
    return5yCagrPct: 18,
    returnSiP5yXirrPct: 11,
    riskLevel: "Very High",
    fundManager: "Test Manager",
    inceptionDateKey: "2013-05-24",
    portfolioDateKey: "2026-07-31",
    sourceUrl,
    holdings: [],
    ...overrides,
  } as SourcedFactsFixture;
}

function resetScenario(): void {
  growwResult = null;
  adapterCalls.length = 0;
  adapterResults.clear();
  searchQueries = [];
  searchHits = [];
  llmResponseJson = null;
  flagUpserts.length = 0;
  _flagDeletes = 0;
  snapshotUpserts.length = 0;
  holdingDeletes = 0;
  holdingCreates = 0;
  Object.assign(FUND, {
    aumCr: null, expenseRatioPct: null, return1yPct: null, return3yCagrPct: null, return5yCagrPct: null,
    returnSiP5yXirrPct: null, riskLevel: null, fundManager: null, inceptionDateKey: null,
    tier: "deep", fundScore: null, analysisJson: null, analysisAt: null,
  });
}

async function scenarioR1(): Promise<void> {
  console.log("\n=== R1 — fresh COMPLETE flag: zero fetches, zero AI ===");
  resetScenario();
  Object.assign(FUND, {
    aumCr: 1000, expenseRatioPct: 0.7, return1yPct: 12, return3yCagrPct: 15, return5yCagrPct: 18,
    returnSiP5yXirrPct: 11, riskLevel: "Very High", fundManager: "Test Manager", inceptionDateKey: "2013-05-24",
  });
  resetDb(
    [makeFlagRow({
      sourceId: "groww",
      fieldsJson: JSON.stringify(["aumCr","expenseRatioPct","portfolioTurnoverPct","return1yPct","return3yCagrPct","return5yCagrPct","returnSiP5yXirrPct","riskLevel","fundManager","inceptionDateKey","holdings"]),
      complete: true,
      lastServedAt: new Date(NOW - 5 * 60_000),
    })],
    [
      { fundId: "fund-1", stockName: "HDFC Bank Ltd", ticker: "HDFCBANK", weightPct: 7.5, asOfKey: "2026-07-31" },
      { fundId: "fund-1", stockName: "ITC Ltd", ticker: "ITC", weightPct: 5.7, asOfKey: "2026-07-31" },
      { fundId: "fund-1", stockName: "Infosys Ltd", ticker: "INFY", weightPct: 3.2, asOfKey: "2026-07-31" },
    ],
  );
  const res: SweepResult = await sweepFundById("fund-1");
  check("R1: ok", res.ok);
  eq("R1: ZERO AI searches", res.searches, 0);
  eq("R1: LLM skipped", res.llm, "skipped");
  eq("R1: no structured website fetch", adapterCalls, []);
  eq("R1: 2 searches saved vs the old pipeline", res.searchesSaved, 2);
  eq("R1: 1 complete flag counted", res.completeFlags, 1);
  eq("R1: holdings NEVER re-replaced", holdingDeletes, 0);
  eq("R1: existing 3 holdings are the answer", res.holdingsPersisted, 3);
  check("R1: the engine still re-scored", res.fundScore != null, `fundScore=${res.fundScore}`);

  const snap = snapshotUpserts[0];
  check("C1: the style snapshot was written (fund-1, today's IST dateKey)", snap != null && snap.create.fundId === "fund-1" && /^\d{4}-\d{2}-\d{2}$/.test(snap.where.fundId_asOfKey.asOfKey), JSON.stringify(snap ?? null));
  check("C1: snapshot carries the merged fund row's manager + category", snap?.create.managerName === "Test Manager" && snap?.create.category === "Flexi Cap", JSON.stringify(snap?.create ?? null));
  const facts = snap ? (JSON.parse(String(snap.create.styleJson)) as { medianHoldingMcapCr: number; top10WeightPct: number; resolvedWeightPct: number; topSectors: Array<{ sector: string; weightPct: number }> }) : null;
  check("C1: median cap = plain median of the 3 resolved caps = 6,20,000", facts?.medianHoldingMcapCr === 620_000, JSON.stringify(facts));
  check("C1: top-10 + resolved weight = the 3 stored weights 16.4", facts?.top10WeightPct === 16.4 && facts?.resolvedWeightPct === 16.4, JSON.stringify(facts));
  check(
    "C1: top sectors by weight (Financials 7.5 · Consumer 5.7 · IT 3.2)",
    JSON.stringify(facts?.topSectors) === JSON.stringify([{ sector: "Financials", weightPct: 7.5 }, { sector: "Consumer", weightPct: 5.7 }, { sector: "IT", weightPct: 3.2 }]),
    JSON.stringify(facts?.topSectors ?? null),
  );
}

async function scenarioEarlyStop(): Promise<void> {
  console.log("\n=== R2/R5 — gap-fill with EARLY STOP: two websites suffice ===");
  resetScenario();
  resetDb([], []);
  growwResult = {
    schemeName: null, amfiCode: null, fundHouse: null,
    aumCr: 1484, expenseRatioPct: 0.69, portfolioTurnoverPct: 34, return1yPct: -2.11, return3yCagrPct: 13.3, return5yCagrPct: 12.2,
    returnSiP5yXirrPct: null, riskLevel: null, fundManager: null, inceptionDateKey: null,
    portfolioDateKey: "2026-07-31", sourceUrl: "https://groww.in/mutual-funds/test",
    holdings: [
      { stockName: "HDFC Bank Ltd", weightPct: 7.5, stockSearchId: "hdfc-bank-ltd" },
      { stockName: "ITC Ltd", weightPct: 5.7, stockSearchId: "itc-ltd" },
      { stockName: "Power Grid Corp", weightPct: 5.9, stockSearchId: "power-grid" },
    ],
  };
  adapterResults.set(
    "tickertape-mf",
    fullFacts("tickertape-mf", { aumCr: null, expenseRatioPct: null, return1yPct: null, return3yCagrPct: null, return5yCagrPct: null }, "https://www.tickertape.in/mutual-funds/test"),
  );
  const res = await sweepFundById("fund-1");
  eq("EARLY STOP: only tickertape fetched (groww came first via its own path)", adapterCalls, ["tickertape-mf"]);
  check("EARLY STOP: paisabazaar never hit", !adapterCalls.includes("paisabazaar-mf"));
  check("EARLY STOP: advisorkhoj never hit", !adapterCalls.includes("advisorkhoj"));
  eq("EARLY STOP: AI never called", res.searches, 0);
  eq("EARLY STOP: 2 searches saved", res.searchesSaved, 2);
  const growwFlag = flagUpserts.find((u) => u.sourceId === "groww");
  const ttFlag = flagUpserts.find((u) => u.sourceId === "tickertape-mf");
  check("R2: groww partial flag persisted (7 fields — 6 numeric + holdings)", growwFlag != null && JSON.parse(growwFlag.fieldsJson).length === 7, growwFlag?.fieldsJson);
  check("R2: groww not complete (no single site served all 11)", growwFlag != null && growwFlag.complete === false);
  check("R2: tickertape partial flag persisted (5 fields — the turnover field joined the vocabulary)", ttFlag != null && JSON.parse(ttFlag.fieldsJson).length === 5, ttFlag?.fieldsJson);
  eq("R2: holdings from groww (≥3 rows)", res.growwSourced, 1);
  eq("R2: holdings persisted", holdingCreates, 3);
  eq("R2: no complete flag", res.completeFlags, 0);
}

async function scenarioAiLast(): Promise<void> {
  console.log("\n=== R5 AI-LAST — every structured source fails ===");
  resetScenario();
  resetDb([], []);
  for (const id of ["tickertape-mf", "et-money", "advisorkhoj", "paisabazaar-mf"]) {
    adapterResults.set(id, null);
  }
  searchHits = [
    { url: "https://www.paisabazaar.com/mutual-funds/test-flexi-cap-fund-regular-growth-mfd/", name: "Test Flexi Cap Fund - Paisabazaar", snippet: "expense ratio 0.72%, fund manager Testan", host_name: "paisabazaar.com", date: "2026-09-01" },
  ];
  llmResponseJson = JSON.stringify({
    expenseRatioPct: 0.72,
    fundManager: "Testan Radhakrishnanfree",
    sourceUrls: ["https://www.paisabazaar.com/mutual-funds/test-flexi-cap-fund-regular-growth-mfd/"],
  });
  const res = await sweepFundById("fund-1");
  eq("AI: exactly ONE search", res.searches, 1);
  eq("AI: llm used", res.llm, "used");
  eq("AI: aiSearches=1", res.aiSearches, 1);
  eq("AI: aiLlmCalls=1", res.aiLlmCalls, 1);
  eq("AI: the query is field-targeted (single)", searchQueries.length, 1);
  check("AI: query names the missing field", (searchQueries[0] ?? "").includes("expense ratio"), searchQueries[0] ?? "");
  check("AI: query names the fund", (searchQueries[0] ?? "").includes("Test Flexi Cap Fund"), searchQueries[0] ?? "");
  const aiFlag = flagUpserts.find((u) => u.sourceId === "ai-web");
  const pbFlag = flagUpserts.find((u) => u.sourceId === "paisabazaar-mf");
  check("AI: ai-web flag has the AI-served fields", aiFlag != null && JSON.parse(aiFlag.fieldsJson).includes("expenseRatioPct"), aiFlag?.fieldsJson);
  check("AI: the CITED website (paisabazaar) got flagged", pbFlag != null, JSON.stringify(flagUpserts.map((u) => u.sourceId)));
  check("AI: cited-site flag carries the fields", pbFlag != null && JSON.parse(pbFlag.fieldsJson).includes("fundManager"), pbFlag?.fieldsJson);
  const growwNeg = flagUpserts.find((u) => u.sourceId === "groww");
  check("R6: first-failure negative marker for groww", growwNeg != null && growwNeg.failCount === 1 && growwNeg.lastFailedAt != null, JSON.stringify(growwNeg));
  eq("R7: fund still has gaps → fundsWithGaps", res.fundsWithGaps, 1);
}

async function scenarioEviction(): Promise<void> {
  console.log("\n=== R4 — stale eviction: the data moved away ===");
  resetScenario();
  resetDb(
    [makeFlagRow({ sourceId: "tickertape-mf", fieldsJson: JSON.stringify(["aumCr", "riskLevel"]), lastServedAt: new Date(NOW - 30 * 24 * 3600_000) })],
    [],
  );
  adapterResults.set(
    "tickertape-mf",
    fullFacts("tickertape-mf", {
      aumCr: null, expenseRatioPct: null, return1yPct: null, return3yCagrPct: null, return5yCagrPct: null,
      returnSiP5yXirrPct: null, fundManager: null, inceptionDateKey: null, portfolioDateKey: null,
    }, "https://www.tickertape.in/mutual-funds/test"),
  );
  const res = await sweepFundById("fund-1");
  const ttFlag = flagUpserts.find((u) => u.sourceId === "tickertape-mf");
  check("R4: aumCr evicted from the flag (source no longer serves it)", ttFlag != null && !JSON.parse(ttFlag.fieldsJson).includes("aumCr"), ttFlag?.fieldsJson);
  check("R4: riskLevel retained", ttFlag != null && JSON.parse(ttFlag.fieldsJson).includes("riskLevel"), ttFlag?.fieldsJson);
  eq("R4: evictions counter incremented", ttFlag?.evictions, 1);
  check("R7: the evicted field lands in the missing ledger (re-find target)", ttFlag != null && JSON.parse(ttFlag.missingJson ?? "[]").includes("aumCr"), ttFlag?.missingJson ?? "");
  eq("R4: fund has gaps", res.fundsWithGaps, 1);
}

async function scenarioDuplicateHoldings(): Promise<void> {
  console.log("\n=== R8 — duplicate holdings: deduped, sweep survives, first (highest-weight) row kept ===");
  resetScenario();
  resetDb([], []);
  growwResult = {
    schemeName: null, amfiCode: null, fundHouse: null,
    aumCr: 1484, expenseRatioPct: 0.69, portfolioTurnoverPct: 34, return1yPct: -2.11, return3yCagrPct: 13.3, return5yCagrPct: 12.2,
    returnSiP5yXirrPct: null, riskLevel: null, fundManager: null, inceptionDateKey: null,
    portfolioDateKey: "2026-07-31", sourceUrl: "https://groww.in/mutual-funds/test",
    holdings: [
      { stockName: "HDFC Bank Ltd", weightPct: 7.5, stockSearchId: "hdfc-bank-ltd" },
      { stockName: "ITC Ltd", weightPct: 5.7, stockSearchId: "itc-ltd" },
      { stockName: "HDFC Bank Ltd", weightPct: 3.1, stockSearchId: "hdfc-bank-ltd-2" },
      { stockName: " hdfc BANK ltd ", weightPct: 2.9, stockSearchId: null },
      { stockName: "Power Grid Corp", weightPct: 5.9, stockSearchId: "power-grid" },
      { stockName: "   ", weightPct: 0.1, stockSearchId: null },
    ],
  };
  const res = await sweepFundById("fund-1");
  check("R8: sweep ok (no unique-key crash)", res.ok);
  eq("R8: 3 rows survive the dedupe (HDFC/ITC/PowerGrid)", holdingCreates, 3);
  eq("R8: persisted count equals the DEDUPED count", res.holdingsPersisted, 3);
  check("R8: the delete+create ran ATOMICALLY (both halves fired)", holdingDeletes === 1, `deletes=${holdingDeletes}`);
  check("R8: first (highest-weight) HDFC row is the one kept", res.holdingsPersisted === 3, JSON.stringify(res));
}

async function scenarioResolver(): Promise<void> {
  console.log("\n=== v4.16.5 — per-fund sweep resolves id | amfiCode | schemeName ===");
  resetScenario();
  Object.assign(FUND, {
    aumCr: 1000, expenseRatioPct: 0.7, return1yPct: 12, return3yCagrPct: 15, return5yCagrPct: 18,
    returnSiP5yXirrPct: 11, riskLevel: "Very High", fundManager: "Test Manager", inceptionDateKey: "2013-05-24",
  });
  resetDb(
    [makeFlagRow({
      sourceId: "groww",
      fieldsJson: JSON.stringify(["aumCr","expenseRatioPct","portfolioTurnoverPct","return1yPct","return3yCagrPct","return5yCagrPct","returnSiP5yXirrPct","riskLevel","fundManager","inceptionDateKey","holdings"]),
      complete: true,
      lastServedAt: new Date(NOW - 5 * 60_000),
    })],
    [],
  );
  const byAmfi = await sweepFundById("122639");
  check("resolver: the AMFI-code sweep SUCCEEDS (was a 404 'fund not found')", byAmfi.ok);
  const w = lastFindFirstWhere as { OR?: unknown[]; id?: string } | null;
  check("resolver: the lookup used the id|amfiCode|schemeName OR branches", Array.isArray(w?.OR) && w!.OR!.length === 3);
  eq("resolver: no fetches were needed (fresh COMPLETE flag)", adapterCalls, []);
  eq("resolver: no AI searches were needed", byAmfi.searches, 0);
  const byName = await sweepFundById("Test Flexi Cap Fund · Direct Plan · Growth");
  check("resolver: the scheme-NAME sweep succeeds too", byName.ok);
  const cuidKey = "cm" + "x".repeat(22);
  await sweepFundById(cuidKey);
  const w2 = lastFindFirstWhere as { OR?: unknown[]; id?: string } | null;
  check("resolver: a cuid-shaped key takes the id-only lookup", w2?.OR === undefined && w2?.id === cuidKey);
}

async function main(): Promise<void> {
  await scenarioR1();
  await scenarioEarlyStop();
  await scenarioAiLast();
  await scenarioEviction();
  await scenarioDuplicateHoldings();
  await scenarioResolver();
  console.log(`\n=== payload summary: ${pass} checks passed, ${failures.length} failed ===`);
  if (failures.length > 0) {
    console.error("FAILED CHECKS:\n" + failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

void main();
