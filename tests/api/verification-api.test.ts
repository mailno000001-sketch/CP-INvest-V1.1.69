import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let statsFixture: Record<string, unknown> = {};
let statsCalls = 0;
let statsThrows = false;

const realVerificationService = await import("../../src/lib/market-data/verification-service");
const realVerificationServiceSnapshot = { ...realVerificationService };
const verificationService = () => ({
  ...realVerificationService,
  getVerificationStats: async () => {
    statsCalls++;
    if (statsThrows) throw new Error("ledger unreadable");
    return statsFixture;
  },
});

mock.module("@/lib/market-data/verification-service", verificationService);
mock.module(require.resolve("@/lib/market-data/verification-service"), verificationService);

const { GET } = await import("../../src/app/api/verification/route");
afterAll(() => {
  mock.module("@/lib/market-data/verification-service", () => ({ ...realVerificationServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/verification-service"), () => ({ ...realVerificationServiceSnapshot }));
});


beforeEach(() => {
  statsFixture = { checks: 4, passed: 3, failed: 1, lastRunKey: "2026-12-03" };
  statsCalls = 0;
  statsThrows = false;
});

describe("GET /api/verification", () => {
  test("relays the verification service stats verbatim", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(statsFixture);
    expect(statsCalls).toBe(1);
  });

  test("service failure → honest 500 envelope with the sliced message", async () => {
    statsThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("ledger unreadable");
    statsThrows = false;
  });
});

