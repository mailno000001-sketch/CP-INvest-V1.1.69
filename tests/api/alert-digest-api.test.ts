import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const DIGEST_DISCLAIMER = "informational only — decisions stay with you";

let storedFixture: { digest: Record<string, unknown> | null; createdAt: string } | null = null;
let digestFixture: Record<string, unknown> = {};
let storedCalls: string[] = [];
let generateCalls: string[] = [];
let storedThrows = false;
let generateThrows = false;

const realAlertDigestEngineModule = await import("../../src/lib/engine/alert-digest");
const realAlertDigestEngineModuleSnapshot = { ...realAlertDigestEngineModule };
const alertDigestEngineModule = () => ({ ...realAlertDigestEngineModule, DIGEST_DISCLAIMER });

const realDigestServiceModule = await import("../../src/lib/market-data/alert-digest-service");
const realDigestServiceModuleSnapshot = { ...realDigestServiceModule };
const digestServiceModule = () => ({
  ...realDigestServiceModule,
  getStoredDigest: async (dateKey: string) => {
    storedCalls.push(dateKey);
    if (storedThrows) throw new Error("digest row locked");
    return storedFixture ? { digest: storedFixture.digest, createdAt: storedFixture.createdAt } : null;
  },
  generateDailyDigest: async (reason: string) => {
    generateCalls.push(reason);
    if (generateThrows) throw new Error("digest generation failed");
    return JSON.parse(JSON.stringify(digestFixture));
  },
});

mock.module("@/lib/engine/alert-digest", alertDigestEngineModule);
mock.module(require.resolve("@/lib/engine/alert-digest"), alertDigestEngineModule);
mock.module("@/lib/market-data/alert-digest-service", digestServiceModule);
mock.module(require.resolve("@/lib/market-data/alert-digest-service"), digestServiceModule);

const { GET, POST } = await import("../../src/app/api/alert-digest/route");
afterAll(() => {
  mock.module("@/lib/engine/alert-digest", () => ({ ...realAlertDigestEngineModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine/alert-digest"), () => ({ ...realAlertDigestEngineModuleSnapshot }));
  mock.module("@/lib/market-data/alert-digest-service", () => ({ ...realDigestServiceModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/alert-digest-service"), () => ({ ...realDigestServiceModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/alert-digest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  storedFixture = null;
  digestFixture = { date: "2026-12-04", sections: [], nothingNeedsAttention: true, emptyStateText: "a quiet day" };
  storedCalls = [];
  generateCalls = [];
  storedThrows = false;
  generateThrows = false;
});

describe("GET /api/alert-digest — the daily briefing read", () => {
  test("nothing stored, no date param → honest not-written-yet note", async () => {
    const res = await GET(req("http://localhost/api/alert-digest"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { date: string; digest: null; disclaimer: string; note: string };
    expect(body.digest).toBeNull();
    expect(body.disclaimer).toBe(DIGEST_DISCLAIMER);
    expect(body.note).toContain("Today's briefing is not written yet");
    expect(body.note).toContain("Regenerate now");
    expect(storedCalls).toHaveLength(1);
    expect(/^\d{4}-\d{2}-\d{2}$/.test(storedCalls[0]!)).toBe(true);
    expect(/^\d{4}-\d{2}-\d{2}$/.test(body.date)).toBe(true);
  });

  test("explicit date with nothing stored → the dated refusal", async () => {
    const res = await GET(req("http://localhost/api/alert-digest?date=2026-11-01"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { date: string; digest: null; note: string };
    expect(body.date).toBe("2026-11-01");
    expect(body.note).toBe("No briefing stored for that date.");
    expect(storedCalls).toEqual(["2026-11-01"]);
  });

  test("stored digest → digest + createdAt + disclaimer", async () => {
    storedFixture = { digest: { date: "2026-12-03", sections: ["prices"] }, createdAt: "2026-12-03T19:30:00Z" };
    const res = await GET(req("http://localhost/api/alert-digest?date=2026-12-03"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { date: string; digest: Record<string, unknown>; createdAt: string; disclaimer: string };
    expect(body.digest).toEqual({ date: "2026-12-03", sections: ["prices"] });
    expect(body.createdAt).toBe("2026-12-03T19:30:00Z");
    expect(body.disclaimer).toBe(DIGEST_DISCLAIMER);
  });

  test("read failure → honest 500", async () => {
    storedThrows = true;
    const res = await GET(req("http://localhost/api/alert-digest"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Daily digest load failed");
  });
});

describe("POST /api/alert-digest — the manual regeneration", () => {
  test("action generate → digest + disclaimer + the nothing-to-fake note", async () => {
    const res = await POST(post({ action: "generate" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; date: string; digest: Record<string, unknown>; disclaimer: string; note: string };
    expect(body.ok).toBe(true);
    expect(body.digest).toEqual(digestFixture);
    expect(body.disclaimer).toBe(DIGEST_DISCLAIMER);
    expect(body.note).toContain("a quiet day");
    expect(generateCalls).toEqual(["manual"]);
  });

  test("attention-needed digest → the decisions-stay-with-you note", async () => {
    digestFixture = { date: "2026-12-04", sections: ["falls"], nothingNeedsAttention: false, emptyStateText: null };
    const res = await POST(post({ action: "generate" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { note: string };
    expect(body.note).toContain("decisions stay with you; nothing is ever auto-sold");
  });

  test("any other action → honest 400", async () => {
    const res = await POST(post({ action: "destroy" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe('Expected { action: "generate" }');
    expect(generateCalls).toHaveLength(0);
  });

  test("generation failure → honest 500 that refuses to fake", async () => {
    generateThrows = true;
    const res = await POST(post({ action: "generate" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("The action failed — nothing was faked. Try again in a moment.");
  });
});

