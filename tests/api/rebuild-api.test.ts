import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

let statusFixture: Record<string, unknown> = {};
let startResult: Record<string, unknown> = {};
let startCalls: Array<{ confirm: string }> = [];
let statusThrows = false;
let startThrows = false;

const REBUILD_NOTE = "rebuild is manual-only";

const realRebuildService = await import("../../src/lib/market-data/rebuild-service");
const realRebuildServiceSnapshot = { ...realRebuildService };
const rebuildService = () => ({
  ...realRebuildService,
  REBUILD_NOTE,
  getRebuildStatus: async () => {
    if (statusThrows) throw new Error("status unreadable");
    return statusFixture;
  },
  startRebuild: (opts: { confirm: string }) => {
    startCalls.push(opts);
    if (startThrows) throw new Error("rebuild refused");
    return { ...startResult };
  },
});

mock.module("@/lib/market-data/rebuild-service", rebuildService);
mock.module(require.resolve("@/lib/market-data/rebuild-service"), rebuildService);

const { GET, POST } = await import("../../src/app/api/rebuild/route");
afterAll(() => {
  mock.module("@/lib/market-data/rebuild-service", () => ({ ...realRebuildServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/rebuild-service"), () => ({ ...realRebuildServiceSnapshot }));
});


const post = (body: unknown, headers?: Record<string, string>): Request =>
  new Request("http://localhost/api/rebuild", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  statusFixture = { running: false, lastRebuildAt: "2026-12-01T18:00:00Z", stepsDone: 3 };
  startResult = { started: true, queued: ["cache", "derived"] };
  startCalls = [];
  statusThrows = false;
  startThrows = false;
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

afterEach(() => {
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("GET /api/rebuild", () => {
  test("status read → ok:true envelope with note + status", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; note: string; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.note).toBe(REBUILD_NOTE);
    expect(body.status).toEqual(statusFixture);
  });

  test("status failure → honest 500", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("status unreadable");
  });
});

describe("POST /api/rebuild — the admin-gated manual rebuild", () => {
  test("gate armed + no header → 403, nothing started", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "secret";
    const res = await POST(post({ confirm: "REBUILD" }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("admin token required");
    expect(startCalls).toHaveLength(0);
  });

  test("gate armed + correct header → rebuild starts with the confirm word", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "secret";
    const res = await POST(post({ confirm: "REBUILD" }, { "x-admin-token": "secret" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; note: string; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.note).toBe(REBUILD_NOTE);
    expect(body.status).toEqual(startResult);
    expect(startCalls).toEqual([{ confirm: "REBUILD" }]);
  });

  test("missing confirm body → startRebuild receives the empty string", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    expect(startCalls).toEqual([{ confirm: "" }]);
  });

  test("service refusal → honest 400", async () => {
    startThrows = true;
    const res = await POST(post({ confirm: "REBUILD" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("rebuild refused");
  });
});

