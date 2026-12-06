import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let readFixture: Record<string, unknown> = {};
let readCalls = 0;
let readThrows = false;

const realTruthArchiveService = await import("../../src/lib/market-data/truth-archive-service");
const realTruthArchiveServiceSnapshot = { ...realTruthArchiveService };
const truthArchiveService = () => ({
  ...realTruthArchiveService,
  buildTruthArchiveRead: async () => {
    readCalls++;
    if (readThrows) throw new Error("archive scan failed");
    return readFixture;
  },
});

mock.module("@/lib/market-data/truth-archive-service", truthArchiveService);
mock.module(require.resolve("@/lib/market-data/truth-archive-service"), truthArchiveService);

const { GET } = await import("../../src/app/api/truth-archive/route");
afterAll(() => {
  mock.module("@/lib/market-data/truth-archive-service", () => ({ ...realTruthArchiveServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/truth-archive-service"), () => ({ ...realTruthArchiveServiceSnapshot }));
});


beforeEach(() => {
  readFixture = { rows: [{ ticker: "RELIANCE", dateKey: "2026-12-01", kind: "price" }], rowsRead: 1 };
  readCalls = 0;
  readThrows = false;
});

describe("GET /api/truth-archive", () => {
  test("relays the truth-archive read payload verbatim", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(readFixture);
    expect(readCalls).toBe(1);
  });

  test("service failure → honest 500 envelope naming the failed read", async () => {
    readThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("the truth-archive read failed: archive scan failed");
  });
});

