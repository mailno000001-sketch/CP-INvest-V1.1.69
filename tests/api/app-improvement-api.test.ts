import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const APP_IMPROVEMENT_DESCRIPTION = "the improvement suggestion engine";

let statusFixture: { open: Array<Record<string, unknown>>; dismissed: number } = { open: [], dismissed: 0 };
let passFixture: Record<string, unknown> = {};
let runningFlag = false;
let dismissResult: boolean | null = null;
let restoreResult: boolean | null = null;
let runCalls: string[] = [];
let dismissCalls: string[] = [];
let restoreCalls: string[] = [];
let statusThrows = false;
let runThrows = false;

const realImprovementService = await import("../../src/lib/market-data/app-improvement-service");
const realImprovementServiceSnapshot = { ...realImprovementService };
const improvementService = () => ({
  ...realImprovementService,
  APP_IMPROVEMENT_DESCRIPTION,
  getImprovementStatus: async () => {
    if (statusThrows) throw new Error("suggestion table locked");
    return { ...statusFixture };
  },
  runImprovementPass: async (opts: { reason: string }) => {
    runCalls.push(opts.reason);
    if (runThrows) throw new Error("pass crashed");
    return { ...passFixture };
  },
  dismissSuggestion: async (id: string) => {
    dismissCalls.push(id);
    return dismissResult ?? false;
  },
  restoreSuggestion: async (id: string) => {
    restoreCalls.push(id);
    return restoreResult ?? false;
  },
  isImprovementPassRunning: () => runningFlag,
});

mock.module("@/lib/market-data/app-improvement-service", improvementService);
mock.module(require.resolve("@/lib/market-data/app-improvement-service"), improvementService);

const { GET, POST } = await import("../../src/app/api/app-improvement/route");
afterAll(() => {
  mock.module("@/lib/market-data/app-improvement-service", () => ({ ...realImprovementServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/app-improvement-service"), () => ({ ...realImprovementServiceSnapshot }));
});


const post = (body: unknown, headers?: Record<string, string>): Request =>
  new Request("http://localhost/api/app-improvement", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  statusFixture = { open: [{ id: "s1", title: "wire the X panel" }], dismissed: 2 };
  passFixture = { suggestions: 3, new: 1 };
  runningFlag = false;
  dismissResult = null;
  restoreResult = null;
  runCalls = [];
  dismissCalls = [];
  restoreCalls = [];
  statusThrows = false;
  runThrows = false;
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

afterEach(() => {
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("GET /api/app-improvement", () => {
  test("status + description + passRunning flag", async () => {
    runningFlag = true;
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { open: Array<Record<string, unknown>>; dismissed: number; description: string; passRunning: boolean };
    expect(body.open).toEqual(statusFixture.open);
    expect(body.dismissed).toBe(2);
    expect(body.description).toBe(APP_IMPROVEMENT_DESCRIPTION);
    expect(body.passRunning).toBe(true);
  });

  test("status failure → honest 500", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("suggestion table locked");
  });
});

describe("POST /api/app-improvement — dismiss / restore / run", () => {
  test("dismiss without id → 400", async () => {
    const res = await POST(post({ action: "dismiss" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("id required for dismiss");
    expect(dismissCalls).toHaveLength(0);
  });

  test("dismiss known id → ok:true with the stays-dismissed message", async () => {
    dismissResult = true;
    const res = await POST(post({ action: "dismiss", id: "s1" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; message: string };
    expect(body.ok).toBe(true);
    expect(body.message).toContain("stays dismissed even if re-detected");
    expect(dismissCalls).toEqual(["s1"]);
  });

  test("dismiss unknown id → ok:false with the not-found message", async () => {
    dismissResult = false;
    const res = await POST(post({ action: "dismiss", id: "ghost" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; message: string };
    expect(body.ok).toBe(false);
    expect(body.message).toBe("suggestion not found");
  });

  test("restore without id → 400; restore known id → back in the open list", async () => {
    const missing = await POST(post({ action: "restore" }));
    expect(missing.status).toBe(400);
    expect(restoreCalls).toHaveLength(0);

    restoreResult = true;
    const res = await POST(post({ action: "restore", id: "s1" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; message: string };
    expect(body.ok).toBe(true);
    expect(body.message).toContain("back in the open list");
  });

  test("unknown action → 400", async () => {
    const res = await POST(post({ action: "explode" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('unknown action "explode"');
  });

  test("run without admin header while the gate is armed → 403, pass never starts", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "improve";
    const res = await POST(post({ action: "run" }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("admin token required");
    expect(runCalls).toHaveLength(0);
  });

  test("run with the admin header → pass + fresh status, ok:true", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "improve";
    const res = await POST(post({ action: "run" }, { "x-admin-token": "improve" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; pass: Record<string, unknown>; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.pass).toEqual(passFixture);
    expect(body.status).toEqual(statusFixture);
    expect(runCalls).toEqual(["manual"]);
  });

  test("default action is run", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    expect(runCalls).toEqual(["manual"]);
  });

  test("pass crash → honest 500", async () => {
    runThrows = true;
    const res = await POST(post({ action: "run" }));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean }).ok).toBe(false);
  });
});

