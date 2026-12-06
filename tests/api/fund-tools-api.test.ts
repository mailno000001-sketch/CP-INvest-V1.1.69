import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const funds: Row[] = [
  {
    id: "fund-1",
    schemeName: "Axis Bluechip Growth",
    exitLoadNote: "1% if redeemed within 365 days",
    benchmarkLabel: "NIFTY 100 TRI",
    termsSourceUrl: "https://example.com/terms",
    termsUpdatedAt: new Date("2026-11-01T00:00:00Z"),
  },
];

const navPoints: Row[] = Array.from({ length: 80 }, (_, i) => ({ fundId: "fund-1", dateKey: `2026-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, nav: 40 + i * 0.1 }));
const styleRows: Row[] = [
  { fundId: "fund-1", asOfKey: "2026-06-30", managerName: "Old Manager" },
  { fundId: "fund-1", asOfKey: "2026-09-30", managerName: "New Manager" },
];

let persistenceFixture: Record<string, unknown> = {};
let planType = "GROWTH";
let effectFixture: Record<string, unknown> = {};
let exitLoadPct = 1;
let termsFixture: { ok: boolean; exitLoadNote?: string; error?: string } = { ok: true };
let termsCalls: string[] = [];
let effectsCalls: Array<Record<string, unknown>> = [];
let termsThrows = false;

const db = {
  mutualFund: fakeTable(funds),
  fundNavPoint: fakeTable(navPoints),
  fundStyleSnapshot: fakeTable(styleRows),
};

const realFundRollingEngine = await import("../../src/lib/engine/fund-rolling");
const realFundRollingEngineSnapshot = { ...realFundRollingEngine };
const fundRollingEngine = () => ({
  ...realFundRollingEngine,
  persistenceMatrix: (rows: Array<Record<string, unknown>>, window: number) => {
    effectsCalls.push({ kind: "persistence", rows: rows.length, window });
    return { ...persistenceFixture };
  },
  planTypeOfSchemeName: (name: string) => (name.toUpperCase().includes("IDCW") ? "IDCW" : planType),
});

const realManagerEffectEngine = await import("../../src/lib/engine/manager-effect");
const realManagerEffectEngineSnapshot = { ...realManagerEffectEngine };
const managerEffectEngine = () => ({
  ...realManagerEffectEngine,
  managerChangeEffect: (input: Record<string, unknown>) => {
    effectsCalls.push({ kind: "manager", ...input });
    return { ...effectFixture };
  },
});

const realFundTermsModule = await import("../../src/lib/market-data/fund-terms");
const realFundTermsModuleSnapshot = { ...realFundTermsModule };
const fundTermsModule = () => ({
  ...realFundTermsModule,
  parseExitLoadPct: (note: string | null) => (note?.includes("1%") ? exitLoadPct : null),
  fetchFundTerms: async (fundId: string) => {
    termsCalls.push(fundId);
    if (termsThrows) throw new Error("terms fetch refused");
    return { ...termsFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/fund-rolling", fundRollingEngine);
mock.module(require.resolve("@/lib/engine/fund-rolling"), fundRollingEngine);
mock.module("@/lib/engine/manager-effect", managerEffectEngine);
mock.module(require.resolve("@/lib/engine/manager-effect"), managerEffectEngine);
mock.module("@/lib/market-data/fund-terms", fundTermsModule);
mock.module(require.resolve("@/lib/market-data/fund-terms"), fundTermsModule);

const { GET, POST } = await import("../../src/app/api/fund-tools/route");
afterAll(() => {
  mock.module("@/lib/engine/fund-rolling", () => ({ ...realFundRollingEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/fund-rolling"), () => ({ ...realFundRollingEngineSnapshot }));
  mock.module("@/lib/engine/manager-effect", () => ({ ...realManagerEffectEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/manager-effect"), () => ({ ...realManagerEffectEngineSnapshot }));
  mock.module("@/lib/market-data/fund-terms", () => ({ ...realFundTermsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/fund-terms"), () => ({ ...realFundTermsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/fund-tools", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  persistenceFixture = { persistence: "the past rarely predicts the future" };
  planType = "GROWTH";
  effectFixture = { beforeAfterPct: 3.2, note: "a reading, not a verdict" };
  exitLoadPct = 1;
  termsFixture = { ok: true, exitLoadNote: "1%" };
  termsCalls = [];
  effectsCalls = [];
  termsThrows = false;
});

describe("GET /api/fund-tools — the core-sleeve math panel", () => {
  test("missing ?id → honest 400", async () => {
    const res = await GET(req("http://localhost/api/fund-tools"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("?id= fund id is required");
  });

  test("unknown fund → honest 404", async () => {
    const res = await GET(req("http://localhost/api/fund-tools?id=ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("fund id does not resolve to a stored fund");
  });

  test("terms + persistence + manager effects + GROWTH plan note in one read", async () => {
    const res = await GET(req("http://localhost/api/fund-tools?id=fund-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      fundId: string;
      schemeName: string;
      terms: { exitLoadNote: string; exitLoadSuggestedPct: number | null; benchmarkLabel: string | null; sourceUrl: string | null; updatedAt: string | null; note: string };
      navPoints: number;
      persistence: Record<string, unknown>;
      managerEffects: Array<Record<string, unknown>>;
      planType: { type: string; note: string };
      note: string;
    };
    expect(body.fundId).toBe("fund-1");
    expect(body.terms).toMatchObject({ exitLoadNote: "1% if redeemed within 365 days", exitLoadSuggestedPct: 1, benchmarkLabel: "NIFTY 100 TRI" });
    expect(body.terms.note).toContain("AI-extracted");
    expect(body.navPoints).toBe(80);
    expect(body.persistence).toEqual(persistenceFixture);
    expect(body.managerEffects).toEqual([effectFixture]);
    expect(body.planType.type).toBe("GROWTH");
    expect(body.planType.note).toContain("already the total-return series");
    expect(body.note).toContain("persistence asks whether the past predicted the future");
    const persistenceCall = effectsCalls.find((c) => c.kind === "persistence");
    expect(persistenceCall).toMatchObject({ rows: 80, window: 36 });
    const managerCall = effectsCalls.find((c) => c.kind === "manager");
    expect(managerCall).toMatchObject({ fromManager: "Old Manager", toManager: "New Manager", changeDateKey: "2026-09-30" });
  });

  test("IDCW scheme → the understated-returns warning note", async () => {
    const idcwFunds: Row[] = [{ ...funds[0], id: "fund-idcw", schemeName: "Axis Bluechip IDCW" }];
    const idcwDb = {
      mutualFund: fakeTable(idcwFunds),
      fundNavPoint: fakeTable(navPoints.map((n) => ({ ...n, fundId: "fund-idcw" }))),
      fundStyleSnapshot: fakeTable([]),
    };
    mock.module("@/lib/db", () => ({ db: idcwDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: idcwDb }));
    const fresh = await import(`../../src/app/api/fund-tools/route?iso=${("idcw" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/fund-tools?id=fund-idcw"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { planType: { type: string; note: string }; managerEffects: Array<unknown> };
    expect(body.planType.type).toBe("IDCW");
    expect(body.planType.note).toContain("understates the holder's total return");
    expect(body.managerEffects).toEqual([]);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("db failure → honest 500", async () => {
    termsThrows = true;
    const res = await POST(post({ fundId: "fund-1" }));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Failed to fetch the fund terms");
  });
});

describe("POST /api/fund-tools — the terms fetch", () => {
  test("missing fundId → 400", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("fundId is required");
    expect(termsCalls).toHaveLength(0);
  });

  test("terms fetched → 200 with the service result", async () => {
    const res = await POST(post({ fundId: "fund-1" }));
    expect(res.status).toBe(200);
    expect(termsCalls).toEqual(["fund-1"]);
  });

  test("terms refusal → 502 with the service result", async () => {
    termsFixture = { ok: false, error: "no documents found" };
    const res = await POST(post({ fundId: "fund-1" }));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("no documents found");
  });
});

