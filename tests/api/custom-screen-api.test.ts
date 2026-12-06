import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const CUSTOM_METRICS = [{ key: "pe", label: "P/E", type: "number" }];

let screenerRows: Array<Record<string, unknown>> = [];
let screenFixture: { rows: Array<Record<string, unknown>>; matched: number; expression: string; note: string } = { rows: [], matched: 0, expression: "", note: "" };
let validateResults: Array<unknown> = [];
let screenCalls: Array<{ tree: unknown }> = [];
let rowsThrows = false;

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getScreenerRows: async () => {
    if (rowsThrows) throw new Error("screener cache cold");
    return screenerRows.map((r) => ({ ...r }));
  },
});

const realCustomFilterModule = await import("../../src/lib/engine/custom-filter");
const realCustomFilterModuleSnapshot = { ...realCustomFilterModule };
const customFilterModule = () => ({
  ...realCustomFilterModule,
  CUSTOM_METRICS,
  validateTree: (tree: unknown) => {
    validateResults.push(tree);
    return validateTreeResult;
  },
  runCustomScreen: (rows: Array<Record<string, unknown>>, tree: unknown) => {
    screenCalls.push({ tree });
    return { ...screenFixture, rows: [...screenFixture.rows] };
  },
});

let validateTreeResult = true;

mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
mock.module("@/lib/engine/custom-filter", customFilterModule);
mock.module(require.resolve("@/lib/engine/custom-filter"), customFilterModule);

const { GET, POST } = await import("../../src/app/api/custom-screen/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/engine/custom-filter", () => ({ ...realCustomFilterModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine/custom-filter"), () => ({ ...realCustomFilterModuleSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/custom-screen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  screenerRows = [
    { ticker: "AAA", pe: 12 },
    { ticker: "BBB", pe: 30 },
  ];
  screenFixture = { rows: [{ ticker: "AAA", pe: 12 }], matched: 1, expression: "pe <= 15", note: "one row matched" };
  validateResults = [];
  screenCalls = [];
  rowsThrows = false;
  validateTreeResult = true;
});

describe("GET /api/custom-screen", () => {
  test("the metric dictionary for the builder UI", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { metrics: Array<Record<string, unknown>> };
    expect(body.metrics).toEqual(CUSTOM_METRICS);
  });
});

describe("POST /api/custom-screen — the rule-tree runner", () => {
  test("valid tree → rows + matched + universe count + expression + note", async () => {
    const tree = { metric: "pe", op: "<=", value: 15 };
    const res = await POST(post({ tree }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Array<Record<string, unknown>>; matched: number; totalUniverse: number; expression: string; note: string };
    expect(body.rows).toEqual(screenFixture.rows);
    expect(body.matched).toBe(1);
    expect(body.totalUniverse).toBe(2);
    expect(body.expression).toBe("pe <= 15");
    expect(body.note).toBe("one row matched");
    expect(screenCalls).toEqual([{ tree }]);
  });

  test("null tree (no filter) → validator skipped, engine receives null", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    expect(validateResults).toHaveLength(0);
    expect(screenCalls).toEqual([{ tree: null }]);
  });

  test("invalid tree → honest 400 explaining the builder path", async () => {
    validateTreeResult = false;
    const res = await POST(post({ tree: { metric: "bogus" } }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("Invalid rule tree");
    expect(body.error).toContain("nesting too deep");
    expect(screenCalls).toHaveLength(0);
  });

  test("universe read failure → honest 500", async () => {
    rowsThrows = true;
    const res = await POST(post({}));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to run the custom screen");
  });
});

