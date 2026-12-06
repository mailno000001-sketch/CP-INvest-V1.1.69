import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let suggestionRows: Array<{
  id: string; area: string; key: string; title: string; detail: string;
  impact: string; effort: string; status: string; updatedAt: Date;
}> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

let companyCount = 5440;
let withFyCount = 5300;
let researchDeep = 5300;
let withCloses = 120;
let fundCount = 14098;
let fundsWithHoldings = 3000;
let shallowNav = 400;
let openEngineErrors = 0;
let quoteVerifiedPartial = 400;
let quoteRejected = 0;
let quoteRejectedDerived = 0;
let orderVerifiedPartial = 3;
let orderRejected = 5;
let benchmarkSnapshots = 617;

let probeFailures: string[] = [];

let autoFetchOn = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

const fakeDb = {
  company: {
    count: async () => companyCount,
  },
  mutualFund: {
    count: async () => fundCount,
  },
  improvementSuggestion: {
    findUnique: async (args: { where: { id?: string; area_key?: { area: string; key: string } } }) => {

      if (args.where.id != null) return suggestionRows.find((r) => r.id === args.where.id) ?? null;
      const ak = args.where.area_key;
      return ak ? suggestionRows.find((r) => r.area === ak.area && r.key === ak.key) ?? null : null;
    },
    create: async (args: { data: Record<string, unknown> }) => {
      suggestionRows.push({
        id: `s${suggestionRows.length}`,
        area: String(args.data.area), key: String(args.data.key), title: String(args.data.title),
        detail: String(args.data.detail), impact: String(args.data.impact), effort: String(args.data.effort),
        status: String(args.data.status ?? "open"), updatedAt: new Date(),
      });
      return args.data;
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = suggestionRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, { ...args.data, updatedAt: new Date() });
      return args;
    },
    findMany: async (args?: { where?: { status?: { in?: string[] } | string }; select?: unknown; take?: number; orderBy?: Array<{ updatedAt?: "asc" | "desc" }> }) => {
      let rows = suggestionRows.slice();
      const w = args?.where as { status?: { in?: string[] } | string } | undefined;
      if (w?.status) {
        const allowed = typeof w.status === "string" ? [w.status] : w.status.in ?? [];
        rows = rows.filter((r) => allowed.includes(r.status));
      }

      if (args?.orderBy?.some((o) => o.updatedAt === "desc")) {
        rows.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      }
      return rows.slice(0, args?.take ?? 60);
    },
    count: async (args?: { where?: { status?: string } }) => {
      if (args?.where && args.where.status) return suggestionRows.filter((r) => r.status === (args.where as { status: string }).status).length;
      return suggestionRows.length;
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) => appSettingRows.find((r) => r.key === args.where.key) ?? null,
    findMany: async (args?: { where?: { key?: { in?: string[] } } }) => {
      const keys = args?.where?.key?.in;
      return keys ? appSettingRows.filter((r) => keys.includes(r.key)).map((r) => ({ key: r.key, value: r.value })) : appSettingRows.slice();
    },
    upsert: async (args: { where: { key: string }; create: { key: string; value: string } }) => {
      appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      appSettingRows.push({ key: args.create.key, value: args.create.value });
      return args.create;
    },
  },
  problemLog: {
    count: async (args?: { where?: { status?: string } }) =>
      args?.where?.status === "open" ? openEngineErrors : 0,
    findMany: async () => [],
  },
  verificationLog: {

    count: async (args?: { where?: { entityKind?: string; verdict?: string; field?: { contains?: string; not?: { contains?: string } } } }) => {
      const kind = args?.where?.entityKind;
      const verdict = args?.where?.verdict;
      const field = args?.where?.field;
      if (kind === "stock-quote") {
        if (verdict === "REJECTED") {
          if (field?.contains === "price") return Math.max(0, quoteRejected - quoteRejectedDerived);
          if (field?.not) return quoteRejectedDerived;
          return quoteRejected;
        }
        return quoteVerifiedPartial;
      }
      if (kind === "order") return verdict === "REJECTED" ? orderRejected : orderVerifiedPartial;
      return verdict === "REJECTED" ? quoteRejected + orderRejected : quoteVerifiedPartial + orderVerifiedPartial;
    },
  },
  peerBenchmarkSnapshot: {
    count: async () => benchmarkSnapshots,
  },
  $queryRawUnsafe: async (sql: string) => {
    if (sql.includes("COUNT(DISTINCT companyId)")) return [{ n: BigInt(withFyCount) }];
    if (sql.includes("deepJson IS NOT NULL")) return [{ n: BigInt(researchDeep) }];
    if (sql.includes("HAVING COUNT(*) >= 20")) return [{ n: BigInt(withCloses) }];
    if (sql.includes("COUNT(DISTINCT fundId)")) return [{ n: BigInt(fundsWithHoldings) }];
    if (sql.includes("900 >")) return [{ n: BigInt(shallowNav) }];
    return [{ n: BigInt(0) }];
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));

mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("http://127.0.0.1")) {
    const path = url.replace("http://127.0.0.1:3000", "");
    if (probeFailures.includes(path)) {
      return new Response(JSON.stringify({ error: "probe simulated failure" }), { status: 500 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  return realFetch(input as Parameters<typeof realFetch>[0], init as Parameters<typeof realFetch>[1]);
}) as typeof fetch;

const realMfNavBackfill = await import("../../src/lib/market-data/mf-nav-backfill");
let navBatchCalls = 0;
mock.module("@/lib/market-data/mf-nav-backfill", () => ({
  ...realMfNavBackfill,
  backfillNavBatch: async (limit: number) => {
    navBatchCalls++;
    return { scanned: 0, backfilled: 2, skipped: 0, pointsWritten: 50, errors: 0, remainingFunds: shallowNav, totalPoints: 1, limit };
  },
}));

const { runImprovementPass, getImprovementStatus, improvementAutoTick, ensureAppImprovementScheduler, dismissSuggestion, restoreSuggestion } = await import(
  "../../src/lib/market-data/app-improvement-service"
);

beforeEach(() => {
  suggestionRows = [];
  appSettingRows = [];
  probeFailures = [];
  navBatchCalls = 0;
  autoFetchOn = true;

  companyCount = 5440; withFyCount = 5300; researchDeep = 5300; withCloses = 120;
  fundCount = 14098; fundsWithHoldings = 3000; shallowNav = 0;
  openEngineErrors = 0; quoteVerifiedPartial = 400; quoteRejected = 0; quoteRejectedDerived = 0; orderVerifiedPartial = 3; orderRejected = 5;
  benchmarkSnapshots = 617;
});

describe("runImprovementPass — detect → suggest → persist", () => {
  test("healthy app → pass runs, feature ideas suggested, snapshot persisted", async () => {
    const pass = await runImprovementPass({ reason: "manual", dryRun: true });
    expect(pass.reason).toBe("manual");
    expect(pass.areaSummaries).toHaveLength(7);

    expect(pass.areaSummaries.find((a) => a.area === "api-health")?.note).toContain("all 9 core routes");

    const feature = suggestionRows.filter((r) => r.area === "feature-gap");
    expect(feature.length).toBe(0);
    expect(feature.find((r) => r.key === "peer-benchmark-history")).toBeUndefined();
    expect(pass.areaSummaries.find((a) => a.area === "feature-gap")?.note).toContain("617");

    expect(appSettingRows.some((r) => r.key === "app-improvement.status")).toBe(true);
  });

  test("v4.13: zero peer-benchmark snapshots → the feature-gap row fires (layer not producing)", async () => {
    benchmarkSnapshots = 0;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const s = suggestionRows.find((r) => r.area === "feature-gap" && r.key === "peer-benchmark-history");
    expect(s).toBeDefined();
    expect(s?.title).toContain("no snapshots yet");
  });

  test("2026-10-22 removal order: broker auto-sync + briefing delivery are GONE — their suggestion keys are never emitted", async () => {

    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.find((r) => r.key === "broker-auto-sync-activation")).toBeUndefined();
    expect(suggestionRows.find((r) => r.key === "exit-signal-delivery-outside-app")).toBeUndefined();
    expect(suggestionRows.filter((r) => r.area === "feature-gap").length).toBe(0);
  });

  test("v4.13: healthy verification (many verified quotes + order blocks with implemented sweeps) → NO rejection-rate suggestion", async () => {

    quoteVerifiedPartial = 400;
    quoteRejected = 0;
    orderVerifiedPartial = 3;
    orderRejected = 28;
    const pass = await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.find((r) => r.key === "verification-rejection-rate")).toBeUndefined();
    expect(suggestionRows.find((r) => r.key === "quote-feed-conflicts")).toBeUndefined();
    expect(suggestionRows.find((r) => r.key === "order-extraction-collapse")).toBeUndefined();
    expect(pass.areaSummaries.find((a) => a.area === "fetch-reliability")?.note ?? "").toContain("0 price conflicts");
  });

  test("v4.13: a genuine quote-feed conflict burst → quote-feed-conflicts suggestion", async () => {
    quoteVerifiedPartial = 8;
    quoteRejected = 12;
    quoteRejectedDerived = 0;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const s = suggestionRows.find((r) => r.key === "quote-feed-conflicts");
    expect(s).toBeDefined();
    expect(s?.title).toContain("60%");
    expect(s?.detail).toContain("PRICE");
  });

  test("v4.14: derived-field-only quote conflicts (price unverifiable) → NO quote-feed-conflicts burst", async () => {

    quoteVerifiedPartial = 8;
    quoteRejected = 12;
    quoteRejectedDerived = 12;
    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.find((r) => r.key === "quote-feed-conflicts")).toBeUndefined();
  });

  test("v4.13: an order-extraction collapse (blocks, zero implemented sweeps) → order-extraction-collapse suggestion", async () => {
    orderVerifiedPartial = 0;
    orderRejected = 25;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const s = suggestionRows.find((r) => r.key === "order-extraction-collapse");
    expect(s).toBeDefined();
    expect(s?.title).toContain("25 blocked");
  });

  test("v4.13: the legacy verification-rejection-rate row auto-resolves on the next pass (false alarm cured)", async () => {

    suggestionRows.push({ id: `s${suggestionRows.length}`, area: "fetch-reliability", key: "verification-rejection-rate", title: "Extraction rejection rate 95% over 48h", detail: "legacy row", impact: "medium", effort: "medium", status: "open", updatedAt: new Date() });
    quoteVerifiedPartial = 400; quoteRejected = 0; orderVerifiedPartial = 3; orderRejected = 28;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "verification-rejection-rate");
    expect(row?.status).toBe("resolved");
  });

  test("failing API route → HIGH-impact api-health suggestion naming the route", async () => {
    probeFailures = ["/api/companies"];
    const pass = await runImprovementPass({ reason: "manual", dryRun: true });
    const s = suggestionRows.find((r) => r.area === "api-health" && r.key === "route:/api/companies");
    expect(s).toBeDefined();
    expect(s?.impact).toBe("high");
    expect(s?.title).toContain("/api/companies");

    expect(pass.areaSummaries.find((a) => a.area === "api-health")?.note).toContain("1 of 9");
  });

  test("v4.12: incomplete fundamentals → NO suggestion (data completeness is status, never an improvement)", async () => {
    withFyCount = 2000;
    const pass = await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.filter((r) => r.area === "data-completeness")).toHaveLength(0);

    const note = pass.areaSummaries.find((a) => a.area === "data-completeness")?.note ?? "";
    expect(note).toContain("STATUS");
    expect(note).toContain("2,000");
    expect(note).toContain("5,440");
  });

  test("open engine errors → fetch-reliability suggestion (problems outside checks)", async () => {
    openEngineErrors = 2;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const s = suggestionRows.find((r) => r.key === "open-engine-errors");
    expect(s?.impact).toBe("high");
  });

  test("auto-apply fires the NAV batch when shallow funds exist", async () => {
    shallowNav = 40;
    const pass = await runImprovementPass({ reason: "manual" });
    expect(navBatchCalls).toBe(1);
    expect(pass.autoApplied).toBe(1);
  });

  test("dryRun never fires auto-apply", async () => {
    shallowNav = 40;
    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(navBatchCalls).toBe(0);
  });

  test("v4.12: recurring passes never create data-completeness rows (no duplicates possible)", async () => {
    withFyCount = 2000;
    await runImprovementPass({ reason: "manual", dryRun: true });
    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.filter((r) => r.area === "data-completeness")).toHaveLength(0);
  });

  test("v4.12: legacy data-completeness rows from the old engine auto-resolve on the next pass", async () => {

    suggestionRows.push({ id: `s${suggestionRows.length}`, area: "data-completeness", key: "fundamentals-coverage", title: "Fundamentals coverage 37%", detail: "legacy row", impact: "high", effort: "medium", status: "open", updatedAt: new Date() });
    withFyCount = 2000;
    await runImprovementPass({ reason: "manual", dryRun: true });

    const row = suggestionRows.find((r) => r.key === "fundamentals-coverage");
    expect(row?.status).toBe("resolved");
  });

  test("v4.14: getImprovementStatus ranks suggestions high → medium → low (highest impact first)", async () => {

    suggestionRows.length = 0;
    const now = Date.now();
    suggestionRows.push(
      { id: "s1", area: "fetch-reliability", key: "k-low", title: "low", detail: "d", impact: "low", effort: "small", status: "open", updatedAt: new Date(now) },
      { id: "s2", area: "feature-gap", key: "k-high", title: "high", detail: "d", impact: "high", effort: "large", status: "open", updatedAt: new Date(now - 1000) },
      { id: "s3", area: "website-integration", key: "k-med", title: "med", detail: "d", impact: "medium", effort: "medium", status: "open", updatedAt: new Date(now + 1000) },
    );
    const status = await getImprovementStatus();
    expect(status.suggestions.map((s) => s.impact)).toEqual(["high", "medium", "low"]);
  });
});

describe("getImprovementStatus — the score + verdict + scheduler state", () => {
  test("empty state → 100 EXCELLENT with no open suggestions", async () => {
    const st = await getImprovementStatus();
    expect(st.score).toBe(100);
    expect(st.verdict).toBe("EXCELLENT");
    expect(st.open).toBe(0);
    expect(st.suggestions).toHaveLength(0);
  });

  test("open HIGH suggestions drag the score honestly — but data gaps never do (v4.12)", async () => {
    probeFailures = ["/api/companies"];
    openEngineErrors = 1;
    withFyCount = 2000;
    benchmarkSnapshots = 0;
    await runImprovementPass({ reason: "manual", dryRun: true });
    const st = await getImprovementStatus();
    expect(st.score).toBeLessThan(95);
    expect(st.verdict).not.toBe("EXCELLENT");
    expect(st.suggestions.length).toBeGreaterThan(2);

    expect(st.suggestions[0].impact).toBe("high");

    expect(st.suggestions.filter((s) => s.area === "data-completeness")).toHaveLength(0);

    expect(st.suggestions.find((s) => s.area === "engine-automation")).toBeUndefined();
  });
});

describe("dismissSuggestion — the owner's decision is final", () => {
  test("dismissed stays dismissed even when re-detected", async () => {
    probeFailures = ["/api/companies"];
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "route:/api/companies");
    expect(row).toBeDefined();
    const ok = await dismissSuggestion(row!.id);
    expect(ok).toBe(true);
    expect(suggestionRows.find((r) => r.key === "route:/api/companies")?.status).toBe("dismissed");

    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.find((r) => r.key === "route:/api/companies")?.status).toBe("dismissed");
  });
});

describe("dismissedRows + restoreSuggestion — the owner's parking list (dismissed never returns on its own; restore brings it back on demand)", () => {
  test("dismiss → the row lands in dismissedRows with full fields, never in suggestions", async () => {
    probeFailures = ["/api/companies"];
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "route:/api/companies");
    expect(row).toBeDefined();
    await dismissSuggestion(row!.id);
    const st = await getImprovementStatus();

    const d = st.dismissedRows.find((x) => x.id === row!.id);
    expect(d).toBeDefined();
    expect(d).toMatchObject({
      id: row!.id, area: "api-health", key: "route:/api/companies",
      title: row!.title, detail: row!.detail,
      impact: "high", effort: "small", status: "dismissed",
    });
    expect(typeof d!.updatedAt).toBe("string");

    expect(st.suggestions.find((s) => s.id === row!.id)).toBeUndefined();
    expect(st.dismissed).toBe(1);

    expect(st.open).toBe(suggestionRows.filter((r) => r.status === "open").length);
  });

  test("restore → the row returns to open: back in suggestions, gone from dismissedRows, dismissed count drops", async () => {
    probeFailures = ["/api/companies"];
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "route:/api/companies")!;
    await dismissSuggestion(row.id);
    expect((await getImprovementStatus()).dismissed).toBe(1);

    const ok = await restoreSuggestion(row.id);
    expect(ok).toBe(true);
    const st = await getImprovementStatus();
    expect(st.dismissed).toBe(0);
    expect(st.dismissedRows).toHaveLength(0);
    const back = st.suggestions.find((s) => s.id === row.id);
    expect(back).toBeDefined();
    expect(back?.status).toBe("open");
    expect(suggestionRows.find((r) => r.id === row.id)?.status).toBe("open");
  });

  test("restore of a non-existent id → false, nothing changes", async () => {
    await runImprovementPass({ reason: "manual", dryRun: true });
    const before = suggestionRows.map((r) => ({ id: r.id, status: r.status }));
    const ok = await restoreSuggestion("no-such-id");
    expect(ok).toBe(false);
    expect(suggestionRows.map((r) => ({ id: r.id, status: r.status }))).toEqual(before);
    const st = await getImprovementStatus();
    expect(st.dismissed).toBe(0);
    expect(st.dismissedRows).toHaveLength(0);
  });

  test("restore of an OPEN (not dismissed) row → false, no status change (restore is only for dismissed)", async () => {
    probeFailures = ["/api/companies"];
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "route:/api/companies")!;
    expect(row.status).toBe("open");
    expect(await restoreSuggestion(row.id)).toBe(false);
    expect(suggestionRows.find((r) => r.id === row.id)?.status).toBe("open");
    expect((await getImprovementStatus()).dismissedRows).toHaveLength(0);
  });

  test("restored row survives the next pass as OPEN (re-detection refreshes it, never re-dismisses)", async () => {
    probeFailures = ["/api/companies"];
    await runImprovementPass({ reason: "manual", dryRun: true });
    const row = suggestionRows.find((r) => r.key === "route:/api/companies")!;
    await dismissSuggestion(row.id);
    expect(await restoreSuggestion(row.id)).toBe(true);

    await runImprovementPass({ reason: "manual", dryRun: true });
    expect(suggestionRows.find((r) => r.id === row.id)?.status).toBe("open");
    const st = await getImprovementStatus();
    expect(st.suggestions.find((s) => s.id === row.id)?.status).toBe("open");
    expect(st.dismissedRows.find((x) => x.id === row.id)).toBeUndefined();
  });

  test("dismissedRows is newest-first and capped at 100 (the dismissed COUNT stays honest and uncapped)", async () => {

    for (let i = 0; i < 105; i++) {
      suggestionRows.push({
        id: `d${i}`, area: "feature-gap", key: `dismissed-${i}`, title: `Dismissed ${i}`,
        detail: "d", impact: "low", effort: "small", status: "dismissed",
        updatedAt: new Date(1_700_000_000_000 + i * 60_000),
      });
    }
    const st = await getImprovementStatus();
    expect(st.dismissedRows).toHaveLength(100);
    expect(st.dismissedRows[0]?.id).toBe("d104");
    expect(st.dismissedRows[99]?.id).toBe("d5");
    expect(st.dismissed).toBe(105);
    expect(st.suggestions).toHaveLength(0);
    expect(st.open).toBe(0);
  });
});

describe("improvementAutoTick — the hourly heartbeat (v1.7.2: local-only under auto-fetch OFF)", () => {
  test("runs a scheduled pass when armed and auto-fetch is ON", async () => {
    ensureAppImprovementScheduler();
    const res = await improvementAutoTick();
    expect(res.ran).toBe(true);
  });

  test("v1.7.2: auto-fetch OFF → the pass still RUNS (local-only probing — the heartbeat never starves again) and the auto-apply FETCH repairs stay gated", async () => {
    ensureAppImprovementScheduler();
    autoFetchOn = false;
    shallowNav = 25;
    navBatchCalls = 0;
    const res = await improvementAutoTick();
    expect(res.ran).toBe(true);
    expect(navBatchCalls).toBe(0);

    expect(appSettingRows.some((r) => r.key === "app-improvement.status")).toBe(true);
  });
});

afterAll(() => {
  const s = (globalThis as unknown as { __appImprovement?: { timer: ReturnType<typeof setTimeout> | null; timerArmed: boolean } }).__appImprovement;
  if (!s) return;
  if (s.timer != null) clearTimeout(s.timer);
  s.timer = null;
  s.timerArmed = false;
});
