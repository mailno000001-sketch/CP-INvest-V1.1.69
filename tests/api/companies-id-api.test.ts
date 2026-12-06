import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let detailFixture: Record<string, unknown> | null = null;
let detailCalls: Array<string> = [];
let detailThrows = false;

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getStockDetail: async (id: string) => {
    detailCalls.push(id);
    if (detailThrows) throw new Error("analytics exploded");
    return detailFixture;
  },
});

mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);

const { GET } = await import("../../src/app/api/companies/[id]/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
});


const req = (): Request => new Request("http://localhost/api/companies/abc");
const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  detailFixture = { profile: { ticker: "RELIANCE", name: "Reliance Industries" }, detail: { intelligentInvestor: { total: 72 } } };
  detailCalls = [];
  detailThrows = false;
});

describe("GET /api/companies/[id]", () => {
  test("known id → the analytics detail relayed verbatim", async () => {
    const res = await GET(req(), ctx("abc"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(detailFixture as Record<string, unknown>);
    expect(detailCalls).toEqual(["abc"]);
  });

  test("unknown id → honest 404", async () => {
    detailFixture = null;
    const res = await GET(req(), ctx("ghost"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Company not found");
  });

  test("service failure → honest 500 with generic copy", async () => {
    detailThrows = true;
    const res = await GET(req(), ctx("abc"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to build analytics");
  });
});

