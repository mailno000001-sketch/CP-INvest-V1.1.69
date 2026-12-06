import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let summaryFixture: Record<string, unknown> = {};
let salesFixture: Array<Record<string, unknown>> = [];
let buyFixture: Record<string, unknown> = {};
let summaryThrows = false;
let buyThrows: Error | null = null;
let salesLimitCalls: number[] = [];

const realFundPositionService = await import("../../src/lib/fund-position-service");
const realFundPositionServiceSnapshot = { ...realFundPositionService };
const fundPositionService = () => ({
  ...realFundPositionService,
  getFundPositions: async () => {
    if (summaryThrows) throw new Error("ledger unreadable");
    return { ...summaryFixture };
  },
  recentFundSales: async (limit: number) => {
    salesLimitCalls.push(limit);
    return salesFixture.map((s) => ({ ...s }));
  },
  buyFundUnits: async () => {
    if (buyThrows) throw buyThrows;
    return { ...buyFixture };
  },
});

mock.module("@/lib/fund-position-service", fundPositionService);
mock.module(require.resolve("@/lib/fund-position-service"), fundPositionService);

const { GET, POST } = await import("../../src/app/api/fund-positions/route");
afterAll(() => {
  mock.module("@/lib/fund-position-service", () => ({ ...realFundPositionServiceSnapshot }));
  mock.module(require.resolve("@/lib/fund-position-service"), () => ({ ...realFundPositionServiceSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/fund-positions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  summaryFixture = { openPositions: 2, valueRs: 8000, investedRs: 5000, unvaluedPositions: 1, navAsOfKey: "2026-12-03" };
  salesFixture = [{ id: "sale-1", fundId: "fund-1", units: 10, realizedPct: 4.2 }];
  buyFixture = { ok: true, lotId: "lot-9", openUnits: 110 };
  summaryThrows = false;
  buyThrows = null;
  salesLimitCalls = [];
});

describe("GET /api/fund-positions — the ledger summary", () => {
  test("summary + last 50 sales in one payload", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { openPositions: number; recentSales: Array<Record<string, unknown>> };
    expect(body.openPositions).toBe(2);
    expect(body.recentSales).toEqual(salesFixture);
    expect(salesLimitCalls).toEqual([50]);
  });

  test("ledger failure → honest 500 that refuses to fabricate", async () => {
    summaryThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Could not read the fund positions ledger — nothing is fabricated.");
  });
});

describe("POST /api/fund-positions — the buy recorder", () => {
  test("missing action → honest 400 with the expected shape", async () => {
    const res = await POST(post({ amfiCode: "123456" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('expected { action: "buy"');
  });

  test("action buy → result + the FIFO ledger note", async () => {
    const res = await POST(post({ action: "buy", amfiCode: "123456", units: 10, navRs: 145.5 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; lotId: string; note: string };
    expect(body.ok).toBe(true);
    expect(body.lotId).toBe("lot-9");
    expect(body.note).toContain("one lot per purchase");
    expect(body.note).toContain("FIFO on redemption");
  });

  test("validation rejection from the service → honest 400", async () => {
    buyThrows = new Error("units must be a positive number of fund units");
    const res = await POST(post({ action: "buy", amfiCode: "123456", units: -1 }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("units must be a positive number of fund units");
  });

  test("unknown AMFI scheme → honest 400", async () => {
    buyThrows = new Error("No scheme with that AMFI code exists: 999999");
    const res = await POST(post({ action: "buy", amfiCode: "999999", units: 1, navRs: 100 }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("No scheme with that AMFI code exists: 999999");
  });

  test("prisma-shaped failure → honest 500", async () => {
    buyThrows = Object.assign(new Error("db write failed"), { code: "P2003" });
    const res = await POST(post({ action: "buy", amfiCode: "123456", units: 1, navRs: 100 }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("Failed to record the purchase");
  });
});

