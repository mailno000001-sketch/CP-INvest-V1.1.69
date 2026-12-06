import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let sellFixture: Record<string, unknown> = {};
let sellThrows: Error | null = null;
let sellInput: Array<{ id: string; payload: Record<string, unknown> }> = [];

const realFundPositionService = await import("../../src/lib/fund-position-service");
const realFundPositionServiceSnapshot = { ...realFundPositionService };
const fundPositionService = () => ({
  ...realFundPositionService,
  sellFundUnits: async (id: string, payload: Record<string, unknown>) => {
    sellInput.push({ id, payload });
    if (sellThrows) throw sellThrows;
    return { ...sellFixture };
  },
});

mock.module("@/lib/fund-position-service", fundPositionService);
mock.module(require.resolve("@/lib/fund-position-service"), fundPositionService);

const { POST } = await import("../../src/app/api/fund-positions/[id]/sell/route");
afterAll(() => {
  mock.module("@/lib/fund-position-service", () => ({ ...realFundPositionServiceSnapshot }));
  mock.module(require.resolve("@/lib/fund-position-service"), () => ({ ...realFundPositionServiceSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const post = (body: unknown): Request =>
  new Request("http://localhost/api/fund-positions/pos-1/sell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  sellFixture = { ok: true, redeemedUnits: 10, realizedPct: 4.5, archived: false };
  sellThrows = null;
  sellInput = [];
});

describe("POST /api/fund-positions/[id]/sell — the redemption recorder", () => {
  test("units guard → 400, ledger untouched", async () => {
    const res = await POST(post({ units: 0, navRs: 145 }), ctx("pos-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("units must be a positive number of fund units");
    expect(sellInput).toHaveLength(0);
  });

  test("navRs guard → 400", async () => {
    const res = await POST(post({ units: 5, navRs: -1 }), ctx("pos-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("navRs must be a positive ₹ NAV per unit");
    expect(sellInput).toHaveLength(0);
  });

  test("valid redemption → payload forwarded (fees default 0) + the ledger note", async () => {
    const res = await POST(post({ units: 10, navRs: 145.5, dateKey: "2026-12-04" }), ctx("pos-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; redeemedUnits: number; note: string };
    expect(body.ok).toBe(true);
    expect(body.redeemedUnits).toBe(10);
    expect(body.note).toContain("FIFO across lots");
    expect(body.note).toContain("STCG/LTCG by the ONE tax table");
    expect(sellInput).toEqual([{ id: "pos-1", payload: { units: 10, navRs: 145.5, feesInr: 0, dateKey: "2026-12-04" } }]);
  });

  test("explicit fees ride through", async () => {
    await POST(post({ units: 2, navRs: 100, feesInr: 58.4 }), ctx("pos-1"));
    expect(sellInput[0].payload.feesInr).toBe(58.4);
  });

  test("unknown position → honest 404", async () => {
    sellThrows = new Error("Fund position not found");
    const res = await POST(post({ units: 1, navRs: 100 }), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("Fund position not found");
  });

  test("oversized redemption → the honest 400", async () => {
    sellThrows = new Error("Cannot redeem 500 units — only 120 open");
    const res = await POST(post({ units: 500, navRs: 100 }), ctx("pos-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Cannot redeem 500 units — only 120 open");
  });

  test("FIFO shortfall → the honest 400", async () => {
    sellThrows = new Error("FIFO could not cover the redemption quantity");
    const res = await POST(post({ units: 1, navRs: 100 }), ctx("pos-1"));
    expect(res.status).toBe(400);
  });

  test("prisma-shaped failure → honest 500", async () => {
    sellThrows = Object.assign(new Error("fk constraint"), { code: "P2003" });
    const res = await POST(post({ units: 1, navRs: 100 }), ctx("pos-1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Failed to record the redemption");
  });
});

