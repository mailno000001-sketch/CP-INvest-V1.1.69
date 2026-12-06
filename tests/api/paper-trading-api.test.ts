import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let readFixture: { account: Record<string, unknown>; orders: Array<Record<string, unknown>> } = { account: {}, orders: [] };
let placedFixture: { ok: boolean; placed?: Record<string, unknown>; read?: { account: Record<string, unknown> }; error?: string } = { ok: true };
let resetFixture: { ok: boolean; read?: Record<string, unknown>; error?: string } = { ok: true };
let livePrice: { priceInr: number; source: string } | null = null;
let placedCalls: Array<Record<string, unknown>> = [];
let resetCalls: Array<number | null> = [];
let liveCalls: string[] = [];
let readThrows = false;
let placedThrows: Error | null = null;

const realPaperService = await import("../../src/lib/paper-trading-service");
const realPaperServiceSnapshot = { ...realPaperService };
const paperService = () => ({
  ...realPaperService,
  readPaperTrading: async () => {
    if (readThrows) throw new Error("paper db locked");
    return { ...readFixture };
  },
  placePaperOrder: async (order: Record<string, unknown>) => {
    placedCalls.push(order);
    if (placedThrows) throw placedThrows;
    return { ...placedFixture };
  },
  resetPaperAccount: async (cash: number | null) => {
    resetCalls.push(cash);
    return { ...resetFixture };
  },
  resolveLiveFillPrice: async (ticker: string) => {
    liveCalls.push(ticker);
    return livePrice ? { ...livePrice } : null;
  },
});

mock.module("@/lib/paper-trading-service", paperService);
mock.module(require.resolve("@/lib/paper-trading-service"), paperService);

const { GET, POST } = await import("../../src/app/api/paper-trading/route");
afterAll(() => {
  mock.module("@/lib/paper-trading-service", () => ({ ...realPaperServiceSnapshot }));
  mock.module(require.resolve("@/lib/paper-trading-service"), () => ({ ...realPaperServiceSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/paper-trading", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  readFixture = { account: { cashInr: 100000 }, orders: [] };
  placedFixture = { ok: true, placed: { id: "po-1", ticker: "RELIANCE", side: "BUY" }, read: { account: { cashInr: 90000 } } };
  resetFixture = { ok: true, read: { account: { cashInr: 250000 }, orders: [] } };
  livePrice = null;
  placedCalls = [];
  resetCalls = [];
  liveCalls = [];
  readThrows = false;
  placedThrows = null;
});

describe("GET /api/paper-trading", () => {
  test("the paper account read → ok:true + account + orders", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; account: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.account).toEqual(readFixture.account);
  });

  test("read failure → honest 500", async () => {
    readThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Paper trading read failed");
  });
});

describe("POST /api/paper-trading — orders, resets and live fills", () => {
  test("missing order fields → 400 demanding every field, never guessed", async () => {
    const res = await POST(post({ action: "order", ticker: "RELIANCE" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain("An order needs ticker, side (BUY/SELL), qty and priceInr");
    expect(placedCalls).toHaveLength(0);
  });

  test("complete limit order → placed + fresh account, fee and note ride through", async () => {
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "BUY", qty: 10, priceInr: 1290, feeInr: 20, note: "thesis entry" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; placed: Record<string, unknown>; fillSource: string | null };
    expect(body.ok).toBe(true);
    expect(body.placed).toEqual(placedFixture.placed ?? {});
    expect(body.fillSource).toBeNull();
    expect(placedCalls).toEqual([{ ticker: "RELIANCE", side: "BUY", qty: 10, priceInr: 1290, feeInr: 20, note: "thesis entry", dateKey: null }] as Array<Record<string, unknown>>);
  });

  test("unknown action → 400 naming the two legal actions", async () => {
    const res = await POST(post({ action: "short" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('Unknown action "short" — use "order" or "reset"');
  });

  test("reset with starting cash → ok:true + the fresh read", async () => {
    const res = await POST(post({ action: "reset", startingCashInr: 250000 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; account: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(resetCalls).toEqual([250000]);
  });

  test("reset refused by the service → 400 with the refusal", async () => {
    resetFixture = { ok: false, error: "starting cash must be positive" };
    const res = await POST(post({ action: "reset", startingCashInr: -5 }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("starting cash must be positive");
  });

  test("market order without a live price → 400 refusing a guessed fill", async () => {
    livePrice = null;
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "BUY", qty: 5, fill: "live" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain("No live price is available for RELIANCE");
    expect(body.error).toContain("never a guessed fill");
    expect(placedCalls).toHaveLength(0);
  });

  test("market order with a live price → fill price + source + the marker note", async () => {
    livePrice = { priceInr: 1295.5, source: "yahoo-chart-live" };
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "BUY", qty: 5, fill: "live" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; fillSource: string };
    expect(body.fillSource).toBe("yahoo-chart-live");
    expect(placedCalls[0]).toMatchObject({ priceInr: 1295.5, qty: 5 });
    expect(String(placedCalls[0].note)).toContain("[market fill · yahoo-chart-live · live at submit]");
  });

  test("market order without a ticker → 400 first", async () => {
    const res = await POST(post({ action: "order", side: "BUY", qty: 5, fill: "live" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("A market order needs a ticker first");
  });

  test("order rejected by the service → 400 with the rejection reason", async () => {
    placedFixture = { ok: false, error: "insufficient paper cash" };
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "BUY", qty: 99999, priceInr: 1290 }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("insufficient paper cash");
  });

  test("OrderRejectedError from the service → 400 (not 500)", async () => {
    const rejected = new Error("sell qty exceeds the open paper position");
    rejected.name = "OrderRejectedError";
    placedThrows = rejected;
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "SELL", qty: 500, priceInr: 1290 }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("sell qty exceeds the open paper position");
  });

  test("unexpected crash → honest 500", async () => {
    placedThrows = new Error("ledger corrupted");
    const res = await POST(post({ action: "order", ticker: "RELIANCE", side: "BUY", qty: 1, priceInr: 1290 }));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Paper trading order failed");
  });
});

