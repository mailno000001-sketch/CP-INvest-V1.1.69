import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

let bundleFixture: Record<string, unknown> | null = null;
let bundleCalls: string[] = [];
let dcfFixture: Record<string, unknown> = {};
let dcfCalls: Array<{ profile: unknown; financials: unknown; overrides: unknown; gsec: number | null }> = [];
let bundleThrows = false;

const gsecPoints: Row[] = [{ name: "GSEC_10Y", dateKey: "2026-12-03", value: 6.85 }];

const db = {
  marketIndicatorPoint: fakeTable(gsecPoints),
};

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getCompanyBundle: async (id: string) => {
    bundleCalls.push(id);
    if (bundleThrows) throw new Error("bundle explode");
    return bundleFixture ? { ...bundleFixture } : null;
  },
});

const realEngineModule = await import("../../src/lib/engine");
const realEngineModuleSnapshot = { ...realEngineModule };
const engineModule = () => ({
  ...realEngineModule,
  buildDcfBundle: (profile: unknown, financials: unknown, overrides: unknown, gsec: number | null) => {
    dcfCalls.push({ profile, financials, overrides, gsec });
    return { ...dcfFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
mock.module("@/lib/engine", engineModule);
mock.module(require.resolve("@/lib/engine"), engineModule);

const { POST } = await import("../../src/app/api/valuation/dcf/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/engine", () => ({ ...realEngineModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine"), () => ({ ...realEngineModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/valuation/dcf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  bundleFixture = { profile: { ticker: "RELIANCE", id: "c1" }, financials: [{ fiscalYear: "FY26" }] };
  dcfFixture = { scenarios: { bear: { fairValue: 900 }, base: { fairValue: 1300 }, bull: { fairValue: 1800 } } };
  bundleCalls = [];
  dcfCalls = [];
  bundleThrows = false;
});

describe("POST /api/valuation/dcf", () => {
  test("missing id → honest 400", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Company id required");
    expect(bundleCalls).toHaveLength(0);
  });

  test("unknown id → honest 404", async () => {
    bundleFixture = null;
    const res = await POST(post({ id: "ghost" }));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Company not found");
  });

  test("bundle + gsec yield + finite scenario overrides reach the kernel; result relayed", async () => {
    const res = await POST(
      post({
        id: "c1",
        scenarios: { base: { waccPct: 11, terminalGrowthPct: 4, growthPct: 8 }, bear: { waccPct: "junk" } },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(dcfFixture);
    expect(bundleCalls).toEqual(["c1"]);
    expect(dcfCalls).toHaveLength(1);
    expect(dcfCalls[0].gsec).toBe(6.85);
    expect(dcfCalls[0].overrides).toEqual({
      bear: undefined,
      base: { waccPct: 11, terminalGrowthPct: 4, growthPct: 8 },
      bull: undefined,
    });
  });

  test("gsec row missing or unreadable → null reaches the kernel (never guessed)", async () => {
    const emptyDb = { marketIndicatorPoint: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/valuation/dcf/route?iso=${("nogsec" as string)}`);
    const res = await fresh.POST(post({ id: "c1" }));
    expect(res.status).toBe(200);
    expect(dcfCalls[dcfCalls.length - 1].gsec).toBeNull();
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("kernel failure → honest 500", async () => {
    bundleThrows = true;
    const res = await POST(post({ id: "c1" }));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("DCF failed");
  });
});

