import { describe, expect, test } from "bun:test";
import {
  MF_DEEP_FIELDS,
  MF_SOURCE_CATALOG,
  RETIRED_SOURCE_IDS,
  STOCK_SOURCE_CATALOG,
  flagFromRow,
  nextFlagStates,
  planMultiSourceFetch,
  sourceCatalog,
  sourceIdForUrl,
  sourceIdForUrlKind,
  type PlannerConfig,
  type SourceFlagLite,
} from "../../src/lib/market-data/source-registry";

const NOW = 1_800_000_000_000;
const DAY = 24 * 3600_000;

function flag(partial: Partial<SourceFlagLite> & Pick<SourceFlagLite, "sourceId" | "fields">): SourceFlagLite {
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

const mfPlan = (args: {
  flags?: SourceFlagLite[];
  dbHas?: string[];
  nowMs?: number;
  config?: Partial<PlannerConfig>;
}) =>
  planMultiSourceFetch({
    kind: "mf",
    entityKey: "122639",
    requiredFields: MF_DEEP_FIELDS,
    flags: args.flags ?? [],
    dbHas: args.dbHas ?? [],
    nowMs: args.nowMs ?? NOW,
    config: args.config,
  });

describe("planner — R1 complete flag (the blacklist rule)", () => {
  test("FRESH complete flag → skipEntirely: no fetch, no other website, no AI", () => {
    const plan = mfPlan({
      flags: [flag({ sourceId: "groww", fields: [...MF_DEEP_FIELDS], complete: true, lastServedMs: NOW - DAY })],
    });
    expect(plan.skipEntirely).toBe(true);
    expect(plan.singleSource).toBeNull();
    expect(plan.sourcesToTry).toEqual([]);
    expect(plan.searchesSaved).toBe(2);
    expect(plan.fetchesSkipped).toBe(MF_SOURCE_CATALOG.filter((s) => s.structured).length);
    expect(plan.reasons[0]).toContain("R1");
  });

  test("STALE complete flag → singleSource: re-verify from THAT site alone, nothing else", () => {
    const plan = mfPlan({
      flags: [flag({ sourceId: "groww", fields: [...MF_DEEP_FIELDS], complete: true, lastServedMs: NOW - 30 * DAY })],
      dbHas: [...MF_DEEP_FIELDS],
    });
    expect(plan.skipEntirely).toBe(false);
    expect(plan.singleSource).toBe("groww");
    expect(plan.sourcesToTry).toEqual([]);
    expect(plan.targetFields).toEqual([...MF_DEEP_FIELDS]);
    expect(plan.fetchesSkipped).toBe(MF_SOURCE_CATALOG.filter((s) => s.structured && s.id !== "groww").length);
    expect(plan.reasons[0]).toContain("R1 complete");
  });

  test("complete flag on a NEGATIVE-blocked source is not trusted (R6 wins)", () => {
    const plan = mfPlan({
      flags: [
        flag({
          sourceId: "groww",
          fields: [...MF_DEEP_FIELDS],
          complete: true,
          lastServedMs: NOW - 2 * DAY,
          lastFailedMs: NOW - 2 * 3600_000,
        }),
      ],
    });
    expect(plan.singleSource).toBeNull();
    expect(plan.skipEntirely).toBe(false);
    expect(plan.reasons.some((r) => r.includes("R6 skip groww"))).toBe(true);
  });
});

describe("planner — R2/R3 partial flags + persisted fields", () => {
  test("no flags, no db data → ordered gap-fill; amfi skipped (serves none of the deep fields)", () => {
    const plan = mfPlan({});
    expect(plan.skipEntirely).toBe(false);
    expect(plan.singleSource).toBeNull();

    const plannedIds = plan.sourcesToTry.map((s) => s.sourceId);
    expect(plannedIds).toContain("groww");
    expect(plannedIds).toContain("tickertape-mf");
    expect(plannedIds).toContain("paisabazaar-mf");
    expect(plannedIds).not.toContain("amfi");
    expect(plannedIds).not.toContain("ai-web");

    const priorities = plannedIds.map((id) => MF_SOURCE_CATALOG.find((s) => s.id === id)!.priority);
    expect([...priorities].sort((a, b) => a - b)).toEqual(priorities);

    expect(plan.sourcesToTry[0]).toEqual({ sourceId: "groww", needs: [...MF_DEEP_FIELDS] });
    expect(plan.reasons.some((r) => r.includes("skip amfi"))).toBe(true);
  });

  test("dbHas covers 8 of 10 fields → targets are ONLY the 2 missing", () => {
    const dbHas = MF_DEEP_FIELDS.filter((f) => f !== "holdings" && f !== "fundManager");
    const plan = mfPlan({ dbHas });
    expect(plan.targetFields.sort()).toEqual(["fundManager", "holdings"].sort());
    for (const src of plan.sourcesToTry) {
      expect(src.needs.every((f) => ["fundManager", "holdings"].includes(f))).toBe(true);
    }
  });

  test("fresh partial ownership: fields owned by a fresh flag are NOT re-fetched", () => {
    const plan = mfPlan({
      flags: [flag({ sourceId: "paisabazaar-mf", fields: ["aumCr", "expenseRatioPct", "return1yPct"], lastServedMs: NOW - DAY })],
      dbHas: ["aumCr"],
    });
    expect(plan.targetFields).not.toContain("aumCr");
    expect(plan.targetFields).not.toContain("expenseRatioPct");
    expect(plan.targetFields).toContain("holdings");

    const pb = plan.sourcesToTry.find((s) => s.sourceId === "paisabazaar-mf");
    expect(pb).toBeDefined();
    expect(pb!.needs).not.toContain("aumCr");
    expect(pb!.needs).not.toContain("expenseRatioPct");
    expect(pb!.needs).not.toContain("return1yPct");
  });

  test("all fields fresh-owned → skipEntirely (zero fetches, zero searches)", () => {
    const plan = mfPlan({
      flags: [
        flag({ sourceId: "groww", fields: ["holdings", "aumCr", "expenseRatioPct", "portfolioTurnoverPct", "fundManager"], lastServedMs: NOW - DAY }),
        flag({ sourceId: "paisabazaar-mf", fields: ["return1yPct", "return3yCagrPct", "return5yCagrPct", "returnSiP5yXirrPct", "riskLevel", "inceptionDateKey"], lastServedMs: NOW - DAY }),
      ],
    });
    expect(plan.skipEntirely).toBe(true);
    expect(plan.searchesSaved).toBe(2);
    expect(plan.fetchesSkipped).toBe(MF_SOURCE_CATALOG.filter((s) => s.structured).length);
  });
});

describe("planner — R6 negative flags", () => {
  test("recently-failed source is skipped with a reason", () => {
    const plan = mfPlan({
      flags: [
        flag({ sourceId: "groww", fields: ["aumCr"], lastServedMs: NOW - 5 * DAY, lastFailedMs: NOW - 2 * 3600_000, failCount: 1 }),
      ],
      dbHas: ["aumCr"],
    });
    expect(plan.sourcesToTry.find((s) => s.sourceId === "groww")).toBeUndefined();
    expect(plan.reasons.some((r) => r.includes("R6 skip groww"))).toBe(true);
  });

  test("a failure older than failRetryMs no longer blocks the source", () => {
    const plan = mfPlan({
      flags: [flag({ sourceId: "groww", fields: ["aumCr"], lastServedMs: NOW - 5 * DAY, lastFailedMs: NOW - 3 * DAY, failCount: 1 })],
      dbHas: ["aumCr"],
    });
    expect(plan.sourcesToTry.find((s) => s.sourceId === "groww")).toBeDefined();
  });
});

describe("planner — refresh mode (the periodic re-sweep)", () => {
  test("refresh mode re-verifies EVERY field (dbHas ignored — values refresh from their flagged owners)", () => {
    const plan = planMultiSourceFetch({
      kind: "mf",
      entityKey: "x",
      requiredFields: MF_DEEP_FIELDS,
      flags: [flag({ sourceId: "paisabazaar-mf", fields: ["aumCr", "riskLevel"], lastServedMs: NOW - 30 * DAY })],
      dbHas: [...MF_DEEP_FIELDS],
      nowMs: NOW,
      mode: "refresh",
    });
    expect(plan.targetFields).toEqual([...MF_DEEP_FIELDS]);
    expect(plan.skipEntirely).toBe(false);
  });

  test("gap-fill mode trusts dbHas between refreshes (targets only true holes)", () => {
    const plan = planMultiSourceFetch({
      kind: "mf",
      entityKey: "x",
      requiredFields: MF_DEEP_FIELDS,
      flags: [flag({ sourceId: "paisabazaar-mf", fields: ["aumCr", "riskLevel"], lastServedMs: NOW - 30 * DAY })],
      dbHas: [...MF_DEEP_FIELDS],
      nowMs: NOW,
    });
    expect(plan.skipEntirely).toBe(true);
  });
});

describe("planner — stock catalog", () => {
  test("stock kind uses the stock catalog (screener-in first) and stock fields", () => {
    const plan = planMultiSourceFetch({
      kind: "stock",
      entityKey: "RELIANCE",
      requiredFields: ["quote", "profile", "fundamentals", "shareholding", "news", "deepDossier"],
      flags: [],
      dbHas: [],
      nowMs: NOW,
    });
    const ids = plan.sourcesToTry.map((s) => s.sourceId);
    expect(ids[0]).toBe("screener-in");
    expect(ids).toContain("yahoo");
    expect(ids).toContain("groww-stock");
    expect(plan.targetFields).toContain("deepDossier");
    expect(STOCK_SOURCE_CATALOG.find((s) => s.id === "ai-web")!.structured).toBe(false);
  });
});

describe("nextFlagStates — R1/R2 upserts", () => {
  test("full serve → complete=true, failCount reset, missing ledger empty", () => {
    const plan = mfPlan({});
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [],
      plan,
      outcomes: [{ sourceId: "groww", ok: true, servedFields: [...MF_DEEP_FIELDS], sourceUrl: "https://groww.in/mutual-funds/x" }],
      nowMs: NOW,
    });
    expect(update.upserts).toHaveLength(1);
    const u = update.upserts[0];
    expect(u.sourceId).toBe("groww");
    expect(u.complete).toBe(true);
    expect(u.fields).toHaveLength(MF_DEEP_FIELDS.length);
    expect(u.failCount).toBe(0);
    expect(u.lastFailedMs).toBeNull();
    expect(u.missing).toEqual([]);
    expect(update.stillMissing).toEqual([]);
    expect(update.deletes).toEqual([]);
    expect(update.savings.searchesSaved).toBe(2);
  });

  test("partial serve → complete=false; untouched prior flag retained with a refreshed missing ledger", () => {
    const plan = mfPlan({ dbHas: ["aumCr"] });
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [flag({ sourceId: "tickertape-mf", fields: ["riskLevel", "fundManager"], lastServedMs: NOW - 2 * DAY })],
      plan,
      outcomes: [{ sourceId: "groww", ok: true, servedFields: ["aumCr", "holdings", "expenseRatioPct"] }],
      nowMs: NOW,
    });
    const groww = update.upserts.find((u) => u.sourceId === "groww")!;
    expect(groww.complete).toBe(false);

    const tt = update.upserts.find((u) => u.sourceId === "tickertape-mf")!;
    expect(tt.fields).toEqual(["riskLevel", "fundManager"]);
    expect(tt.reason).toContain("not consulted");

    expect(update.stillMissing).toContain("return1yPct");
    expect(update.stillMissing).not.toContain("riskLevel");
    expect(update.stillMissing).not.toContain("aumCr");
  });
});

describe("nextFlagStates — R4 stale eviction", () => {
  test("a field the source previously served but no longer returns is EVICTED", () => {
    const prior = flag({ sourceId: "groww", fields: ["aumCr", "holdings", "expenseRatioPct"], lastServedMs: NOW - 10 * DAY });
    const plan = mfPlan({});
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [prior],
      plan,
      outcomes: [{ sourceId: "groww", ok: true, servedFields: ["holdings"] }],
      nowMs: NOW,
    });
    expect(update.evictedFields).toEqual(
      expect.arrayContaining([
        { sourceId: "groww", field: "aumCr" },
        { sourceId: "groww", field: "expenseRatioPct" },
      ]),
    );
    const groww = update.upserts.find((u) => u.sourceId === "groww")!;
    expect(groww.fields).toEqual(["holdings"]);
    expect(groww.evictions).toBe(2);
    expect(groww.complete).toBe(false);

    expect(update.stillMissing).toContain("aumCr");
  });

  test("an emptied row (nothing served any more) is DELETED", () => {
    const prior = flag({ sourceId: "paisabazaar-mf", fields: ["riskLevel"], lastServedMs: NOW - 10 * DAY });
    const plan = mfPlan({ dbHas: MF_DEEP_FIELDS.filter((f) => f !== "riskLevel") });
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [prior],
      plan,
      outcomes: [{ sourceId: "paisabazaar-mf", ok: true, servedFields: [] }],
      nowMs: NOW,
    });
    expect(update.upserts.find((u) => u.sourceId === "paisabazaar-mf")).toBeUndefined();
    expect(update.deletes).toEqual([{ sourceId: "paisabazaar-mf", reason: expect.stringContaining("R4") }]);
  });

  test("failure escalation: 3rd consecutive failure evicts the fields and deletes the row", () => {
    const prior = flag({ sourceId: "paisabazaar-mf", fields: ["aumCr", "riskLevel"], lastServedMs: NOW - 30 * DAY, lastFailedMs: NOW - 2 * DAY, failCount: 2 });
    const plan = mfPlan({});
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [prior],
      plan,
      outcomes: [{ sourceId: "paisabazaar-mf", ok: false, servedFields: [] }],
      nowMs: NOW,
    });
    expect(update.deletes.find((d) => d.sourceId === "paisabazaar-mf")).toBeDefined();
    expect(update.stillMissing).toContain("aumCr");
  });

  test("R6 negative: 1st/2nd failure KEEPS the fields (transient network errors are not evictions)", () => {
    const prior = flag({ sourceId: "paisabazaar-mf", fields: ["aumCr", "riskLevel"], lastServedMs: NOW - 30 * DAY, failCount: 0 });
    const plan = mfPlan({});
    const update = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags: [prior],
      plan,
      outcomes: [{ sourceId: "paisabazaar-mf", ok: false, servedFields: [] }],
      nowMs: NOW,
    });
    const pb2 = update.upserts.find((u) => u.sourceId === "paisabazaar-mf")!;
    expect(pb2.failCount).toBe(1);
    expect(pb2.fields).toEqual(["aumCr", "riskLevel"]);
    expect(pb2.lastFailedMs).toBe(NOW);
    expect(update.evictedFields).toEqual([]);
  });
});

describe("sourceIdForUrl — AI-sourced data flags to the website it came from", () => {
  test("fund URLs map to the MF source ids", () => {
    expect(sourceIdForUrl("https://www.paisabazaar.com/mutual-funds/hdfc-flexi-cap-fund-regular-growth-mfd/")).toBe("paisabazaar-mf");
    expect(sourceIdForUrl("https://groww.in/mutual-funds/testhouse-flexi-cap-fund-direct-growth")).toBe("groww");
    expect(sourceIdForUrl("https://api.mfapi.in/mf/122639")).toBe("mfapi-in");
    expect(sourceIdForUrl("https://www.tickertape.in/mutual-funds/testhouse-flexi-cap-fund-thfcf")).toBe("tickertape-mf");
    expect(sourceIdForUrl("https://economictimes.indiatimes.com/hdfc-flexi-cap-fund/articleshow/123.cms")).toBe("et-money");
    expect(sourceIdForUrl("https://www.advisorkhoj.com/mutual-funds/hdfc-flexi-cap-fund")).toBe("advisorkhoj");
    expect(sourceIdForUrl("https://www.amfiindia.com/spages/NAVAll.txt")).toBe("amfi");
  });

  test("V1.1.27 — the bot-blocked sites are gone from the map (moneycontrol / VRO / morningstar → null)", () => {
    expect(sourceIdForUrl("https://www.moneycontrol.com/mutual-funds/nav/hdfc-flexi-cap-fund-direct-growth/MHD010/")).toBeNull();
    expect(sourceIdForUrl("https://www.valueresearchonline.com/funds/17/hdfc-flexi-cap-fund-direct-plan-growth-option/")).toBeNull();
    expect(sourceIdForUrl("https://www.morningstar.in/funds/f00000hfhq")).toBeNull();
  });

  test("kind-aware mapping disambiguates the shared hosts", () => {
    expect(sourceIdForUrlKind("https://tickertape.in/stocks/reliance", "stock")).toBe("tickertape");
    expect(sourceIdForUrlKind("https://tickertape.in/mutual-funds/x", "mf")).toBe("tickertape-mf");
    expect(sourceIdForUrlKind("https://paisabazaar.com/mutual-funds/x", "mf")).toBe("paisabazaar-mf");
    expect(sourceIdForUrlKind("https://www.screener.in/company/RELIANCE/consolidated/", "stock")).toBe("screener-in");
    expect(sourceIdForUrlKind("https://finance.yahoo.com/quote/RELIANCE.NS/", "stock")).toBe("yahoo");
  });

  test("unknown hosts → null (the caller flags ai-web generically)", () => {
    expect(sourceIdForUrl("https://random-blog.example.com/post")).toBeNull();
    expect(sourceIdForUrl(null)).toBeNull();
    expect(sourceIdForUrl("not-a-url")).toBeNull();
  });
});

describe("catalog + row parsing", () => {
  test("MF catalog = scraping-friendly sources only (V1.1.27)", () => {
    const ids = MF_SOURCE_CATALOG.map((s) => s.id);
    for (const expected of ["amfi", "mfapi-in", "groww", "tickertape-mf", "et-money", "advisorkhoj", "paisabazaar-mf", "ai-web"]) {
      expect(ids).toContain(expected);
    }
    for (const retired of ["moneycontrol-mf", "moneycontrol-stock", "vro", "morningstar-in"]) {
      expect(ids).not.toContain(retired);
    }
    expect(MF_SOURCE_CATALOG.filter((s) => s.structured)).toHaveLength(MF_SOURCE_CATALOG.length - 1);
  });

  test("RETIRED_SOURCE_IDS pins the boot-cleanup list", () => {
    expect(RETIRED_SOURCE_IDS).toEqual(["moneycontrol-mf", "moneycontrol-stock", "vro", "morningstar-in"]);
  });

  test("stock catalog keeps the working legs, moneycontrol-stock removed", () => {
    const ids = STOCK_SOURCE_CATALOG.map((s) => s.id);
    expect(ids).toContain("screener-in");
    expect(ids).toContain("groww-stock");
    expect(ids).not.toContain("moneycontrol-stock");
  });

  test("flagFromRow parses JSON honestly (corrupt JSON → empty, not a throw)", () => {
    const row = {
      sourceId: "groww",
      fieldsJson: '["aumCr","holdings"]',
      missingJson: '["riskLevel"]',
      complete: false,
      sourceUrl: "https://groww.in/x",
      lastServedAt: new Date(NOW - DAY),
      lastFailedAt: null,
      failCount: 0,
      evictions: 1,
    } as unknown as Parameters<typeof flagFromRow>[0];
    const lite = flagFromRow(row);
    expect(lite.fields).toEqual(["aumCr", "holdings"]);
    expect(lite.missing).toEqual(["riskLevel"]);
    expect(lite.lastServedMs).toBe(NOW - DAY);
    expect(lite.evictions).toBe(1);

    const corrupt = { ...row, fieldsJson: "{corrupt" } as unknown as Parameters<typeof flagFromRow>[0];
    expect(flagFromRow(corrupt).fields).toEqual([]);
  });

  test("sourceCatalog resolves both kinds", () => {
    expect(sourceCatalog("mf")).toBe(MF_SOURCE_CATALOG);
    expect(sourceCatalog("stock")).toBe(STOCK_SOURCE_CATALOG);
  });
});
