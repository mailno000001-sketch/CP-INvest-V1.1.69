import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { FlagUpdatePlan, SourceFlagLite } from "../../src/lib/market-data/source-registry";
import type { StockDbContext } from "../../src/lib/market-data/stock-source-flags";

interface FlagRow {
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

const T = {
  flags: [] as FlagRow[],
  company: null as ({ id: string; dataProvenance: unknown } | null),
  financialYearCount: 0,
  liveStock: null as ({ price: number | null; feed: string | null; yahooSymbol: string | null } | null),
  researchResult: null as ({ deepJson: string | null; verdict: string | null } | null),
  failTransaction: false,
  throwLiveStock: false,
  deepResearchRow: null as { refreshedAt: Date } | null,
};

let flagSeq = 0;

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      where.ticker === "TESTCO" ? T.company : null,
  },
  financialYear: {
    count: async () => T.financialYearCount,
  },
  liveStock: {
    findUnique: async () => {
      if (T.throwLiveStock) throw new Error("table missing");
      return T.liveStock;
    },
  },
  researchResult: {
    findUnique: async () => T.researchResult,
  },
  deepResearchRow: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      T.deepResearchRow && where.ticker === "TESTCO" ? { ...T.deepResearchRow } : null,
  },
  dataSourceFlag: {
    findMany: async ({ where }: { where: { entityKind: string; entityKey: string } }) =>
      T.flags.filter((f) => f.entityKind === where.entityKind && f.entityKey === where.entityKey).map((f) => ({ ...f })),
    upsert: async ({
      where,
      create,
    }: {
      where: { entityKind_entityKey_sourceId: { entityKind: string; entityKey: string; sourceId: string } };
      create: Omit<FlagRow, "id">;
    }) => {
      const key = where.entityKind_entityKey_sourceId;
      const existing = T.flags.find(
        (f) => f.entityKind === key.entityKind && f.entityKey === key.entityKey && f.sourceId === key.sourceId,
      );
      if (existing) {
        Object.assign(existing, { ...create, id: existing.id });
        return existing;
      }
      const row: FlagRow = { ...create, id: `flag-${++flagSeq}` } as FlagRow;
      T.flags.push(row);
      return row;
    },
    deleteMany: async ({
      where,
    }: {
      where: { entityKind: string; entityKey: string; sourceId: string };
    }) => {
      const before = T.flags.length;
      T.flags = T.flags.filter(
        (f) => !(f.entityKind === where.entityKind && f.entityKey === where.entityKey && f.sourceId === where.sourceId),
      );
      return { count: before - T.flags.length };
    },
  },

  $transaction: async (opsOrFn: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>), _opts?: unknown) => {
    if (T.failTransaction) throw new Error("transaction failed");
    if (typeof opsOrFn === "function") return opsOrFn(db);
    return Promise.all(opsOrFn);
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const REGISTRY_PATH = require.resolve("../../src/lib/market-data/source-registry");
const FLAGS_PATH = require.resolve("../../src/lib/market-data/stock-source-flags");
for (const p of [REGISTRY_PATH, FLAGS_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

const freshRegistry = await import(REGISTRY_PATH + "?iso=stock-source-flags-test");
mock.module(REGISTRY_PATH, () => freshRegistry);
const { STOCK_SOURCE_CATALOG } = freshRegistry as typeof import("../../src/lib/market-data/source-registry");
const {
  computeStockDbHas,
  getStockFetchPlan,
  planStockSourceFetch,
  recordStockImportSources,
  recordStockResearchSources,
  stockDbHasFrom,
  stockResearchOutcomes,
} = (await import(
  FLAGS_PATH + "?iso=stock-source-flags-test"
)) as typeof import("../../src/lib/market-data/stock-source-flags");

const NOW = 1_800_000_000_000;
const DAY = 24 * 3600_000;

function flagLite(partial: Partial<SourceFlagLite> & Pick<SourceFlagLite, "sourceId" | "fields">): SourceFlagLite {
  return {
    missing: [],
    complete: false,
    sourceUrl: null,
    lastServedMs: NOW - DAY,
    lastFailedMs: null,
    failCount: 0,
    evictions: 0,
    ...partial,
  };
}

function flagRow(partial: Partial<FlagRow> & Pick<FlagRow, "sourceId" | "fieldsJson" | "lastServedAt">): FlagRow {
  return {
    id: `flag-${++flagSeq}`,
    entityKind: "stock",
    entityKey: "TESTCO",
    entityName: "Test Company Ltd",
    missingJson: null,
    complete: false,
    sourceUrl: null,
    lastValueHash: null,
    lastFailedAt: null,
    failCount: 0,
    evictions: 0,
    ...partial,
  } as FlagRow;
}

function fullCtx(overrides: Partial<StockDbContext> = {}): StockDbContext {
  return {
    ticker: "TESTCO",
    company: {
      id: "c-1",
      dataProvenance: { source: "Live import — Screener.in consolidated + Yahoo Finance live quote" },
    },
    financialYears: 10,
    liveStock: { price: 1234.5, feed: "yahoo", yahooSymbol: "TESTCO.NS" },
    researchResult: { deepJson: null, verdict: null },
    deepResearchRow: null,
    ...overrides,
  };
}

beforeEach(() => {
  T.flags = [];
  T.company = null;
  T.financialYearCount = 0;
  T.liveStock = null;
  T.researchResult = null;
  T.deepResearchRow = null;
  T.failTransaction = false;
  T.throwLiveStock = false;
});

describe("planStockSourceFetch — the stock-kind planner wrapper", () => {
  const SIX = ["quote", "profile", "fundamentals", "shareholding", "news", "deepDossier"];

  test("no flags, no db data → ordered gap-fill; screener.in FIRST; ai-web never a structured source", () => {
    const plan = planStockSourceFetch("TESTCO", [], [], "gap-fill", NOW);
    expect(plan.skipEntirely).toBe(false);
    expect(plan.sourcesToTry[0]!.sourceId).toBe("screener-in");

    expect(plan.sourcesToTry[0]!.needs).toEqual(["profile", "fundamentals", "shareholding"]);
    expect(plan.sourcesToTry.map((s) => s.sourceId)).not.toContain("ai-web");
    expect(plan.targetFields.slice().sort()).toEqual([...SIX].sort());
  });

  test("all six field groups fresh-owned across sources → skipEntirely (R1: zero fetch, zero search)", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [
        flagLite({ sourceId: "screener-in", fields: ["fundamentals", "shareholding", "profile"] }),
        flagLite({ sourceId: "yahoo", fields: ["quote"] }),
        flagLite({ sourceId: "ai-web", fields: ["news", "deepDossier"] }),
      ],
      [],
      "gap-fill",
      NOW,
    );
    expect(plan.skipEntirely).toBe(true);
    expect(plan.searchesSaved).toBe(2);
    expect(plan.fetchesSkipped).toBe(STOCK_SOURCE_CATALOG.filter((s) => s.structured).length);
  });

  test("refresh mode re-verifies stale-owned fields (dbHas is trusted only in gap-fill)", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [flagLite({ sourceId: "screener-in", fields: ["fundamentals", "shareholding", "profile"], lastServedMs: NOW - 10 * DAY })],
      [...SIX],
      "refresh",
      NOW,
    );
    expect(plan.skipEntirely).toBe(false);
    expect(plan.targetFields.slice().sort()).toEqual([...SIX].sort());
  });
});

describe("planner-skip gate — the exact condition ai-deep-research consults", () => {
  const gateSkips = (plan: { skipEntirely: boolean; targetFields: string[] }) =>
    plan.skipEntirely || (!plan.targetFields.includes("deepDossier") && !plan.targetFields.includes("news"));

  test("dossier + news fresh-owned (ai-web flag) + rest in the DB → SKIP the searches", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [flagLite({ sourceId: "ai-web", fields: ["news", "deepDossier"] })],
      ["quote", "profile", "fundamentals", "shareholding"],
      "gap-fill",
      NOW,
    );
    expect(gateSkips(plan)).toBe(true);
  });

  test("ai-web flag STALE (older than fieldFreshMs) → dossier IS a target → searches run", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [flagLite({ sourceId: "ai-web", fields: ["news", "deepDossier"], lastServedMs: NOW - 10 * DAY })],
      ["quote", "profile", "fundamentals", "shareholding"],
      "gap-fill",
      NOW,
    );
    expect(plan.targetFields).toContain("deepDossier");
    expect(gateSkips(plan)).toBe(false);
  });

  test("dbHas covers deepDossier (persisted row + fresh flags cover news) → skipEntirely", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [flagLite({ sourceId: "ai-web", fields: ["news"] })],
      ["quote", "profile", "fundamentals", "shareholding", "deepDossier"],
      "gap-fill",
      NOW,
    );
    expect(plan.skipEntirely).toBe(true);
    expect(gateSkips(plan)).toBe(true);
  });

  test("REGRESSION (the freeze-forever gate bug): researchResult deepJson/verdict alone NO LONGER cover dossier+news — no flags → the gate does NOT skip", () => {

    const plan = planStockSourceFetch(
      "TESTCO",
      [],
      ["quote", "profile", "fundamentals", "shareholding"],
      "gap-fill",
      NOW,
    );
    expect(plan.targetFields).toContain("news");
    expect(gateSkips(plan)).toBe(false);
  });

  test("dossier + news fresh but fundamentals missing everywhere → the SEARCHES still skip (fundamentals is the import pilot's job, not the six searches')", () => {
    const plan = planStockSourceFetch(
      "TESTCO",
      [flagLite({ sourceId: "ai-web", fields: ["news", "deepDossier"] })],
      [],
      "gap-fill",
      NOW,
    );
    expect(plan.targetFields.slice().sort()).toEqual(["fundamentals", "profile", "quote", "shareholding"].sort());
    expect(plan.targetFields).not.toContain("deepDossier");
    expect(plan.targetFields).not.toContain("news");
    expect(gateSkips(plan)).toBe(true);
  });
});

describe("dbHas — what the DB already holds as stock field groups", () => {
  test("full context (incl. persisted dossier row) → five groups — news is NEVER db-owned", () => {
    expect(
      stockDbHasFrom(fullCtx({ deepResearchRow: { refreshedAt: new Date(NOW) } })).sort(),
    ).toEqual(["quote", "profile", "fundamentals", "shareholding", "deepDossier"].sort());
  });

  test("Company row exists but zero FinancialYears → profile ONLY (no fabricated fundamentals)", () => {
    expect(stockDbHasFrom(fullCtx({ financialYears: 0, liveStock: null, researchResult: null }))).toEqual(["profile"]);
  });

  test("no Company row → nothing (financialYears are counted per company)", () => {
    expect(stockDbHasFrom(fullCtx({ company: null, financialYears: 0, liveStock: null, researchResult: null }))).toEqual([]);
  });

  test("LiveStock price null → no quote; price set → quote", () => {
    expect(stockDbHasFrom(fullCtx({ liveStock: { price: null, feed: "tt", yahooSymbol: null } }))).not.toContain("quote");
    expect(stockDbHasFrom(fullCtx({ liveStock: { price: 1, feed: "tt", yahooSymbol: null } }))).toContain("quote");
  });

  test("REGRESSION: researchResult deepJson/verdict no longer contribute — deepDossier comes from the persisted DeepResearchRow only, news from nowhere", () => {

    const withEngineRows = stockDbHasFrom(
      fullCtx({ researchResult: { deepJson: "{}", verdict: "Quality Compounder" } }),
    );
    expect(withEngineRows).not.toContain("deepDossier");
    expect(withEngineRows).not.toContain("news");
    const withPersisted = stockDbHasFrom(
      fullCtx({ deepResearchRow: { refreshedAt: new Date(NOW) }, researchResult: { deepJson: "{}", verdict: "ok band" } }),
    );
    expect(withPersisted).toContain("deepDossier");
    expect(withPersisted).not.toContain("news");
  });

  test("a BROKEN table is an honest absence — computeStockDbHas never throws", async () => {
    T.company = { id: "c-1", dataProvenance: {} };
    T.financialYearCount = 10;
    T.throwLiveStock = true;
    T.researchResult = null;
    T.deepResearchRow = null;
    const has = await computeStockDbHas("TESTCO");
    expect(has.sort()).toEqual(["fundamentals", "profile", "shareholding"].sort());
  });

  test("getStockFetchPlan integrates the flag table + the DB rows", async () => {
    T.company = { id: "c-1", dataProvenance: { source: "Live import — Screener.in consolidated" } };
    T.financialYearCount = 10;
    T.liveStock = { price: 100, feed: "yahoo", yahooSymbol: "TESTCO.NS" };
    T.researchResult = null;
    T.flags = [
      flagRow({
        sourceId: "ai-web",
        fieldsJson: JSON.stringify(["news", "deepDossier"]),
        lastServedAt: new Date(Date.now() - DAY),
      }),
    ];
    const plan = await getStockFetchPlan("TESTCO");
    expect(plan.skipEntirely).toBe(true);
    expect(plan.reasons[0]).toContain("R1");
  });
});

describe("stockResearchOutcomes — URL → source grouping + honesty gates", () => {
  const MC = "https://www.moneycontrol.com/news/business/testco-q1-results";
  const SCR = "https://www.screener.in/company/TESTCO/consolidated/";
  const BLOG = "https://random-blog.example.com/post";

  test("retired moneycontrol host → ai-web (V1.1.27 source removal); screener URL → screener-in; unknown host → ai-web", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [MC, SCR, BLOG],
      deepDossierServed: true,
      newsServed: true,
      ctx: fullCtx(),
    });
    const byId = new Map(outcomes.map((o) => [o.sourceId, o]));
    expect(byId.has("moneycontrol-stock")).toBe(false);
    expect(byId.has("screener-in")).toBe(true);
    expect(byId.has("ai-web")).toBe(true);

    expect(byId.get("ai-web")!.servedFields.slice().sort()).toEqual(["deepDossier", "news"].sort());
    expect(byId.get("ai-web")!.sourceUrl).toBe(MC);
    expect(byId.get("screener-in")!.servedFields.slice().sort()).toEqual([
      "fundamentals",
      "news",
      "profile",
      "shareholding",
    ].sort());
  });

  test("no unknown-host URLs → the ai-web layer STILL gets its outcome (the searches themselves are that layer)", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [SCR],
      deepDossierServed: true,
      newsServed: true,
      ctx: fullCtx(),
    });
    const aiWeb = outcomes.find((o) => o.sourceId === "ai-web")!;
    expect(aiWeb.servedFields).toContain("deepDossier");
    expect(aiWeb.sourceUrl).toBeNull();
  });

  test("deepDossierServed=false → no deepDossier anywhere; news-only groups still flagged", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [MC, BLOG],
      deepDossierServed: false,
      newsServed: true,
      ctx: fullCtx(),
    });
    for (const o of outcomes) expect(o.servedFields).not.toContain("deepDossier");
    expect(outcomes.some((o) => o.sourceId === "ai-web")).toBe(true);
  });

  test("provenance does NOT say screener → NO screener-in outcome (never fabricated)", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [BLOG],
      deepDossierServed: true,
      newsServed: true,
      ctx: fullCtx({
        company: { id: "c-1", dataProvenance: { source: "Seed dataset (ILLUSTRATIVE reference data)" } },
        financialYears: 10,
      }),
    });
    expect(outcomes.find((o) => o.sourceId === "screener-in")).toBeUndefined();
  });

  test("screener provenance but ZERO financial years → no screener-in outcome (no statements to credit)", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [BLOG],
      deepDossierServed: true,
      newsServed: true,
      ctx: fullCtx({ financialYears: 0 }),
    });
    expect(outcomes.find((o) => o.sourceId === "screener-in")).toBeUndefined();
  });

  test("LiveStock feed 'tt' → tickertape serves quote; 'yahoo' → yahoo; 'kite' → NO quote flag (honest)", () => {
    const noScreener = { company: null, financialYears: 0 };
    const tt = stockResearchOutcomes({
      sourceUrls: [],
      deepDossierServed: false,
      newsServed: false,
      ctx: fullCtx({ ...noScreener, liveStock: { price: 100, feed: "tt", yahooSymbol: null } }),
    });
    expect(tt).toEqual([{ sourceId: "tickertape", ok: true, servedFields: ["quote"], sourceUrl: null }]);

    const yh = stockResearchOutcomes({
      sourceUrls: [],
      deepDossierServed: false,
      newsServed: false,
      ctx: fullCtx({ ...noScreener, liveStock: { price: 100, feed: "yahoo", yahooSymbol: "TESTCO.NS" } }),
    });
    expect(yh).toEqual([{ sourceId: "yahoo", ok: true, servedFields: ["quote"], sourceUrl: "https://finance.yahoo.com/quote/TESTCO.NS" }]);

    const kite = stockResearchOutcomes({
      sourceUrls: [],
      deepDossierServed: false,
      newsServed: false,
      ctx: fullCtx({ ...noScreener, liveStock: { price: 100, feed: "kite", yahooSymbol: null } }),
    });
    expect(kite).toEqual([]);
  });

  test("LiveStock price null → no quote outcome even on a known feed", () => {
    const outcomes = stockResearchOutcomes({
      sourceUrls: [],
      deepDossierServed: false,
      newsServed: false,
      ctx: fullCtx({ company: null, financialYears: 0, liveStock: { price: null, feed: "yahoo", yahooSymbol: "TESTCO.NS" } }),
    });
    expect(outcomes).toEqual([]);
  });
});

describe("recordStockResearchSources — the persisted writeback", () => {
  const MC = "https://www.moneycontrol.com/news/business/testco-q1";
  const BLOG = "https://random-blog.example.com/post";

  beforeEach(() => {
    T.company = { id: "c-1", dataProvenance: { source: "Live import — Screener.in consolidated + Yahoo Finance live quote" } };
    T.financialYearCount = 10;
    T.liveStock = { price: 1234.5, feed: "tt", yahooSymbol: null };
    T.researchResult = null;
  });

  test("persists ai-web + website + feed flags into DataSourceFlag rows (fields, entityKey, entityName, ledger)", async () => {
    const update = await recordStockResearchSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      sourceUrls: [MC, BLOG],
      deepDossierServed: true,
      newsServed: true,
      nowMs: NOW,
    });
    expect(update).not.toBeNull();
    const byId = new Map(T.flags.map((f) => [f.sourceId, f]));
    expect(byId.size).toBe(3);
    expect(JSON.parse(byId.get("ai-web")!.fieldsJson).sort()).toEqual(["deepDossier", "news"].sort());
    expect(byId.has("moneycontrol-stock")).toBe(false);
    expect(JSON.parse(byId.get("screener-in")!.fieldsJson).sort()).toEqual(["fundamentals", "profile", "shareholding"].sort());
    expect(byId.get("tickertape")!.fieldsJson).toBe(JSON.stringify(["quote"]));
    for (const f of T.flags) {
      expect(f.entityKind).toBe("stock");
      expect(f.entityKey).toBe("TESTCO");
      expect(f.entityName).toBe("Test Company Ltd");
      expect(f.lastServedAt.getTime()).toBe(NOW);

      expect(JSON.parse(f.missingJson ?? "[]")).toEqual([]);
    }
  });

  test("a pre-existing ai-web flag is REFRESHED (lastServedAt now) — not duplicated", async () => {
    T.flags = [
      flagRow({
        sourceId: "ai-web",
        fieldsJson: JSON.stringify(["news", "deepDossier"]),
        lastServedAt: new Date(NOW - 5 * DAY),
      }),
    ];
    await recordStockResearchSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      sourceUrls: [BLOG],
      deepDossierServed: true,
      newsServed: true,
      nowMs: NOW,
    });
    expect(T.flags.filter((f) => f.sourceId === "ai-web")).toHaveLength(1);
    expect(T.flags.find((f) => f.sourceId === "ai-web")!.lastServedAt.getTime()).toBe(NOW);
  });

  test("a transaction failure returns null — NEVER throws (the research must not fail)", async () => {
    T.failTransaction = true;
    const update = await recordStockResearchSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      sourceUrls: [BLOG],
      deepDossierServed: true,
      newsServed: true,
      nowMs: NOW,
    });
    expect(update).toBeNull();
  });

  test("nothing honest to record (no URLs, no layers served, no DB context) → null, table untouched", async () => {
    T.company = null;
    T.financialYearCount = 0;
    T.liveStock = null;
    const update = await recordStockResearchSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      sourceUrls: [],
      deepDossierServed: false,
      newsServed: false,
      nowMs: NOW,
    });
    expect(update).toBeNull();
    expect(T.flags).toEqual([]);
  });
});

describe("recordStockImportSources — the live-import pilot writeback", () => {
  test("screener + yahoo outcomes persist with their exact served fields + provenance URLs", async () => {
    const update = await recordStockImportSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      screenerOk: true,
      screenerUrl: "https://www.screener.in/company/TESTCO/",
      yahooServedFields: ["quote", "fundamentals", "profile"],
      yahooUrl: "https://finance.yahoo.com/quote/TESTCO.NS",
      nowMs: NOW,
    });
    expect(update).not.toBeNull();
    const byId = new Map(T.flags.map((f) => [f.sourceId, f]));
    expect(JSON.parse(byId.get("screener-in")!.fieldsJson).sort()).toEqual(["fundamentals", "profile", "shareholding"].sort());
    expect(byId.get("screener-in")!.sourceUrl).toBe("https://www.screener.in/company/TESTCO/");
    expect(JSON.parse(byId.get("yahoo")!.fieldsJson).sort()).toEqual(["fundamentals", "profile", "quote"].sort());
    expect(byId.get("yahoo")!.sourceUrl).toBe("https://finance.yahoo.com/quote/TESTCO.NS");
  });

  test("v4.15 tier-honest quote credit: a TradingView-served quote lands under tradingview (its own row + URL), yahoo keeps only the groups it served", async () => {
    await recordStockImportSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      screenerOk: true,
      screenerUrl: "https://www.screener.in/company/TESTCO/",
      yahooServedFields: ["quote", "fundamentals"],
      yahooUrl: "https://finance.yahoo.com/quote/TESTCO.NS",
      quoteSourceId: "tradingview",
      nowMs: NOW,
    });
    const byId = new Map(T.flags.map((f) => [f.sourceId, f]));

    expect(JSON.parse(byId.get("yahoo")!.fieldsJson).sort()).toEqual(["fundamentals"]);
    expect(byId.get("yahoo")!.sourceUrl).toBe("https://finance.yahoo.com/quote/TESTCO.NS");

    expect(byId.get("tradingview")).toBeDefined();
    expect(JSON.parse(byId.get("tradingview")!.fieldsJson)).toEqual(["quote"]);
    expect(byId.get("tradingview")!.sourceUrl).toBe("https://in.tradingview.com/symbols/");

    expect(JSON.parse(byId.get("screener-in")!.fieldsJson).sort()).toEqual(["fundamentals", "profile", "shareholding"].sort());
  });

  test("nothing served → null and the table untouched", async () => {
    const update = await recordStockImportSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      screenerOk: false,
      yahooServedFields: [],
      nowMs: NOW,
    });
    expect(update).toBeNull();
    expect(T.flags).toEqual([]);
  });

  test("unknown field ids in yahooServedFields are dropped (never fabricated)", async () => {
    await recordStockImportSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      screenerOk: true,
      yahooServedFields: ["quote", "made-up-field"],
      nowMs: NOW,
    });
    const yahoo = T.flags.find((f) => f.sourceId === "yahoo")!;
    expect(JSON.parse(yahoo.fieldsJson)).toEqual(["quote"]);
  });

  test("field OWNERSHIP moves honestly: yahoo's row reflects only what it served THIS sweep; screener's outcome keeps the data covered (nothing goes missing)", async () => {
    T.flags = [
      flagRow({
        sourceId: "yahoo",
        fieldsJson: JSON.stringify(["quote", "fundamentals", "profile"]),
        lastServedAt: new Date(NOW - 10 * DAY),
      }),
    ];
    const update = await recordStockImportSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      screenerOk: true,
      yahooServedFields: ["quote"],
      nowMs: NOW,
    });

    expect(update!.evictedFields).toEqual([]);
    expect(update!.stillMissing).not.toContain("fundamentals");
    const yahoo = T.flags.find((f) => f.sourceId === "yahoo")!;
    expect(JSON.parse(yahoo.fieldsJson)).toEqual(["quote"]);
    const screener = T.flags.find((f) => f.sourceId === "screener-in")!;
    expect(JSON.parse(screener.fieldsJson).sort()).toEqual(["fundamentals", "profile", "shareholding"].sort());
  });
});

describe("recordStockResearchSources return type", () => {
  test("returns the FlagUpdatePlan shape (upserts + ledger) for the UI/audit trail", async () => {
    T.company = { id: "c-1", dataProvenance: { source: "screener" } };
    T.financialYearCount = 5;
    const update = (await recordStockResearchSources({
      ticker: "TESTCO",
      companyName: "Test Company Ltd",
      sourceUrls: ["https://random-blog.example.com/a"],
      deepDossierServed: true,
      newsServed: true,
      nowMs: NOW,
    })) as FlagUpdatePlan;
    expect(update.upserts.length).toBeGreaterThanOrEqual(1);
    expect(update.deletes).toEqual([]);
    expect(typeof update.savings.searchesSaved).toBe("number");
  });
});
