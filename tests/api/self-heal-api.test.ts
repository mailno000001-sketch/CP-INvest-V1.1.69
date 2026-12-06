import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const SELF_HEAL_DESCRIPTION = "the self-heal pass";

let statusFixture: Record<string, unknown> = {};
let healResult: Record<string, unknown> = {};
let runningFlag = false;
let healCalls: string[] = [];
let statusThrows = false;
let healThrows = false;

const realSelfHealService = await import("../../src/lib/market-data/self-heal-service");
const realSelfHealServiceSnapshot = { ...realSelfHealService };
const selfHealService = () => ({
  ...realSelfHealService,
  SELF_HEAL_DESCRIPTION,
  getSelfHealStatus: async () => {
    if (statusThrows) throw new Error("health probe failed");
    return { ...statusFixture };
  },
  runHealPass: async (reason: string) => {
    healCalls.push(reason);
    if (healThrows) throw new Error("heal crashed");
    return { ...healResult };
  },
  isHealPassRunning: () => runningFlag,
});

mock.module("@/lib/market-data/self-heal-service", selfHealService);
mock.module(require.resolve("@/lib/market-data/self-heal-service"), selfHealService);

const { GET, POST } = await import("../../src/app/api/self-heal/route");
afterAll(() => {
  mock.module("@/lib/market-data/self-heal-service", () => ({ ...realSelfHealServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/self-heal-service"), () => ({ ...realSelfHealServiceSnapshot }));
});


const post = (headers?: Record<string, string>): Request =>
  new Request("http://localhost/api/self-heal", { method: "POST", ...(headers ? { headers } : {}) });

const barePost = (): Request => new Request("http://localhost/api/self-heal", { method: "POST" });

beforeEach(() => {
  statusFixture = { lastRunAt: "2026-12-04T02:00:00Z", fixed: 2, openIssues: 1 };
  healResult = { checks: 10, repaired: 3 };
  runningFlag = false;
  healCalls = [];
  statusThrows = false;
  healThrows = false;
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

afterEach(() => {
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("GET /api/self-heal", () => {
  test("status read → ok:true envelope with description + status fields spread in", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; description: string; lastRunAt: string; fixed: number; openIssues: number };
    expect(body.ok).toBe(true);
    expect(body.description).toBe(SELF_HEAL_DESCRIPTION);
    expect(body.lastRunAt).toBe("2026-12-04T02:00:00Z");
    expect(body.fixed).toBe(2);
    expect(body.openIssues).toBe(1);
  });

  test("status failure → honest 500", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("health probe failed");
  });
});

describe("POST /api/self-heal — the admin-gated manual heal", () => {
  test("gate armed + no header → 403, heal never runs", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "token-x";
    const res = await POST(barePost());
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("admin token required");
    expect(healCalls).toHaveLength(0);
  });

  test("correct header → manual pass runs, result + busy flag relayed", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "token-x";
    runningFlag = true;
    const res = await POST(post({ "x-admin-token": "token-x" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; busy: boolean; result: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.busy).toBe(true);
    expect(body.result).toEqual(healResult);
    expect(healCalls).toEqual(["manual"]);
  });

  test("heal failure → honest 500", async () => {
    healThrows = true;
    const res = await POST(barePost());
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("heal crashed");
  });
});

