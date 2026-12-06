import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

let previewCalls = 0;
let realizedCalls = 0;
let fifoFixture: Record<string, unknown> = {};
let realizedFixture: Record<string, unknown> | null = null;
let sellResult: Record<string, unknown> = {};
let sellThrows: Error | null = null;
let fifoInput: Array<Record<string, unknown>> = [];

const holdings: Row[] = [
  {
    id: "h-1",
    archivedAt: null,
    quantity: 10,
    purchasePrice: 100,
    purchaseDate: "2026-01-15",
    createdAt: new Date("2026-01-15T00:00:00Z"),
    companyId: "c-1",
    company: { ticker: "AAA", name: "A Ltd", price: 150 },
    lots: [
      { id: "lot-1", qty: 6, price: 100, feesInr: 0, dateKey: "2026-01-15" },
      { id: "lot-2", qty: 4, price: 120, feesInr: 12, dateKey: "2026-03-15" },
    ],
  },
  {
    id: "h-archived",
    archivedAt: new Date("2026-10-01T00:00:00Z"),
    quantity: 0,
    purchasePrice: 100,
    purchaseDate: "2026-01-15",
    createdAt: new Date("2026-01-15T00:00:00Z"),
    companyId: "c-1",
    company: { ticker: "AAA", name: "A Ltd", price: 150 },
    lots: [],
  },
];

const db = {
  holding: fakeTable(holdings),
};

const realLedgerModule = await import("../../src/lib/trade-ledger-service");
const realLedgerModuleSnapshot = { ...realLedgerModule };
const ledgerModule = () => ({
  ...realLedgerModule,
  matchFifoFragments: (lots: Array<Record<string, unknown>>, sale: Record<string, unknown>) => {
    previewCalls++;
    fifoInput = lots;
    return { ...fifoFixture, saleQty: sale.qty };
  },
  realizedThisFY: async () => {
    realizedCalls++;
    return realizedFixture ? { ...realizedFixture } : null;
  },
  sellHolding: async () => {
    if (sellThrows) throw sellThrows;
    return { ...sellResult };
  },
});

const realIndicatorsModule = await import("../../src/lib/market-data/market-indicators");
const realIndicatorsModuleSnapshot = { ...realIndicatorsModule };
const indicatorsModule = () => ({
  ...realIndicatorsModule,
  istDateKey: (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10),
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/trade-ledger-service", ledgerModule);
mock.module(require.resolve("@/lib/trade-ledger-service"), ledgerModule);
mock.module("@/lib/market-data/market-indicators", indicatorsModule);
mock.module(require.resolve("@/lib/market-data/market-indicators"), indicatorsModule);

const { GET, POST } = await import("../../src/app/api/holdings/[id]/sell/route");
afterAll(() => {
  mock.module("@/lib/trade-ledger-service", () => ({ ...realLedgerModuleSnapshot }));
  mock.module(require.resolve("@/lib/trade-ledger-service"), () => ({ ...realLedgerModuleSnapshot }));
  mock.module("@/lib/market-data/market-indicators", () => ({ ...realIndicatorsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/market-indicators"), () => ({ ...realIndicatorsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });
const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/holdings/h-1/sell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  previewCalls = 0;
  realizedCalls = 0;
  fifoFixture = { fragments: [{ lotId: "lot-1", qty: 4, costBasis: 400 }], realizedPct: 18.5 };
  realizedFixture = { realizedStcgRupees: 2500, realizedLtcgRupees: 0 };
  sellResult = { ok: true, archived: false, realizedPct: 18.5 };
  sellThrows = null;
  fifoInput = [];
});

describe("GET /api/holdings/[id]/sell — the preview-only read", () => {
  test("unknown holding → honest 404", async () => {
    const res = await GET(req("http://localhost/api/holdings/ghost/sell"), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Holding not found");
  });

  test("archived holding → 400, the ledger accepts no new sales", async () => {
    const res = await GET(req("http://localhost/api/holdings/h-archived/sell"), ctx("h-archived"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain("archived (fully sold)");
  });

  test("open lots + realizedFY + qty/price preview, nothing written", async () => {
    const res = await GET(req("http://localhost/api/holdings/h-1/sell?qty=4&price=150&feesInr=30"), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      holdingId: string;
      ticker: string;
      name: string;
      currentPrice: number | null;
      openQty: number;
      lots: Array<Record<string, unknown>>;
      backfillPlan: unknown;
      realizedFY: Record<string, unknown> | null;
      preview: Record<string, unknown>;
      note: string;
    };
    expect(body.holdingId).toBe("h-1");
    expect(body.ticker).toBe("AAA");
    expect(body.openQty).toBe(10);
    expect(body.lots).toHaveLength(2);
    expect(body.lots[0]).toEqual({ id: "lot-1", qty: 6, price: 100, feesInr: 0, dateKey: "2026-01-15" });
    expect(body.backfillPlan).toBeNull();
    expect(body.realizedFY).toEqual(realizedFixture);
    expect(body.preview).toMatchObject({ fragments: [{ lotId: "lot-1", qty: 4, costBasis: 400 }], realizedPct: 18.5, saleQty: 4 });
    expect(body.note).toContain("PREVIEW ONLY — nothing is written");
    expect(previewCalls).toBe(1);
    expect(fifoInput).toHaveLength(2);
    expect(realizedCalls).toBe(1);
  });

  test("no qty/price params → preview stays null (never a guessed sale)", async () => {
    const res = await GET(req("http://localhost/api/holdings/h-1/sell"), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { preview: null };
    expect(body.preview).toBeNull();
    expect(previewCalls).toBe(0);
  });

  test("lotless legacy holding → the backfill plan surfaces as the preview basis", async () => {
    const legacy: Row[] = [
      {
        id: "h-legacy",
        archivedAt: null,
        quantity: 8,
        purchasePrice: 95,
        purchaseDate: "2025-06-01",
        createdAt: new Date("2025-06-01T00:00:00Z"),
        companyId: "c-1",
        company: { ticker: "BBB", name: "B Ltd", price: 110 },
        lots: [],
      },
    ];
    const legacyDb = { holding: fakeTable(legacy) };
    mock.module("@/lib/db", () => ({ db: legacyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: legacyDb }));
    const fresh = await import(`../../src/app/api/holdings/[id]/sell/route?iso=${("legacy" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/holdings/h-legacy/sell?qty=8&price=110"), ctx("h-legacy"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { backfillPlan: Record<string, unknown> | null; openQty: number };
    expect(body.backfillPlan).toEqual({ qty: 8, price: 95, dateKey: "2025-06-01" });
    expect(body.openQty).toBe(0);
    expect(fifoInput).toEqual([{ id: "backfill", qty: 8, price: 95, dateKey: "2025-06-01" }]);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("POST /api/holdings/[id]/sell — the ledger write", () => {
  test("qty and price guards → 400 each, ledger untouched", async () => {
    const badQty = await POST(post({ qty: 0, price: 150 }), ctx("h-1"));
    expect(badQty.status).toBe(400);
    expect((await badQty.json() as { error: string }).error).toBe("qty must be a positive number of shares");
    const badPrice = await POST(post({ qty: 4, price: -1 }), ctx("h-1"));
    expect(badPrice.status).toBe(400);
    expect((await badPrice.json() as { error: string }).error).toBe("price must be a positive ₹ per share");
  });

  test("valid sale → result + the FIFO ledger note", async () => {
    const res = await POST(post({ qty: 4, price: 150, feesInr: 30, dateKey: "2026-12-04" }), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; realizedPct: number; note: string };
    expect(body.ok).toBe(true);
    expect(body.realizedPct).toBe(18.5);
    expect(body.note).toContain("Recorded in the trade ledger: FIFO across lots");
  });

  test("Holding not found → 404", async () => {
    sellThrows = new Error("Holding not found");
    const res = await POST(post({ qty: 4, price: 150 }), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("Holding not found");
  });

  test("overselling → the honest 400", async () => {
    sellThrows = new Error("Cannot sell 40 shares — only 10 open");
    const res = await POST(post({ qty: 40, price: 150 }), ctx("h-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Cannot sell 40 shares — only 10 open");
  });

  test("ledger disagreement → 400", async () => {
    sellThrows = new Error("Lot ledger and holding quantity disagree for AAA");
    const res = await POST(post({ qty: 4, price: 150 }), ctx("h-1"));
    expect(res.status).toBe(400);
  });

  test("prisma-shaped failure → honest 500", async () => {
    sellThrows = Object.assign(new Error("constraint failed"), { code: "P2003" });
    const res = await POST(post({ qty: 4, price: 150 }), ctx("h-1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Failed to record the sale");
  });
});

