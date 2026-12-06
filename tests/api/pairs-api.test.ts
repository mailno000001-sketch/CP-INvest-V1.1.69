import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const COINT_MIN_OBS = 3;

const companies: Row[] = [
  { ticker: "AAA", name: "A Ltd", sector: "IT", marketCapCr: 5000 },
  { ticker: "BBB", name: "B Ltd", sector: "IT", marketCapCr: 4000 },
  { ticker: "CCC", name: "C Ltd", sector: "Energy", marketCapCr: 9000 },
];

const dayKey = (i: number): string => new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

const priceRows: Row[] = [];
for (let i = 0; i < 6; i++) {
  priceRows.push({ ticker: "AAA", dateKey: dayKey(i), close: 100 + i, adjustedClose: 100 + i });
  priceRows.push({ ticker: "BBB", dateKey: dayKey(i), close: 200 + i * 2, adjustedClose: 200 + i * 2 });
}

let grangerResult: Record<string, unknown> = {};
let grangerCalls: Array<Array<number>> = [];
let persisted: Array<Record<string, unknown>> = [];
let persistThrows = false;

const db = {
  company: fakeTable(companies),
  stockPricePoint: fakeTable(priceRows),
};

const realCointEngine = await import("../../src/lib/engine/cointegration");
const realCointEngineSnapshot = { ...realCointEngine };
const cointEngine = () => ({
  ...realCointEngine,
  COINT_MIN_OBS,
  engleGranger: (yLogs: number[], xLogs: number[]) => {
    grangerCalls.push([yLogs.length, xLogs.length]);
    return { ...grangerResult };
  },
});

const realLedgerModule = await import("../../src/lib/signal-ledger-service");
const realLedgerModuleSnapshot = { ...realLedgerModule };
const ledgerModule = () => ({
  ...realLedgerModule,
  persistPairsReads: async (at: Date, reads: Array<Record<string, unknown>>) => {
    if (persistThrows) throw new Error("ledger write failed");
    persisted.push({ at, reads });
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/cointegration", cointEngine);
mock.module(require.resolve("@/lib/engine/cointegration"), cointEngine);
mock.module("@/lib/signal-ledger-service", ledgerModule);
mock.module(require.resolve("@/lib/signal-ledger-service"), ledgerModule);

const G = globalThis as typeof globalThis & { __pairsCointMemo?: { at: number; payload: unknown } };

afterAll(() => {
  mock.module("@/lib/engine/cointegration", () => ({ ...realCointEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/cointegration"), () => ({ ...realCointEngineSnapshot }));
  mock.module("@/lib/signal-ledger-service", () => ({ ...realLedgerModuleSnapshot }));
  mock.module(require.resolve("@/lib/signal-ledger-service"), () => ({ ...realLedgerModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});

const freshRoute = async (): Promise<typeof import("../../src/app/api/pairs/route")> => {
  return await import(`../../src/app/api/pairs/route?iso=${Math.random()}`);
};

beforeEach(() => {
  grangerResult = { cointegrated: true, hedgeRatio: 1.85, adfStat: -3.9, halfLifeDays: 12, spreadZ: -2.4, lastSpread: -0.4 };
  grangerCalls = [];
  persisted = [];
  persistThrows = false;
  delete G.__pairsCointMemo;
});

describe("GET /api/pairs — the same-sector cointegration screen", () => {
  test("no companies loaded → ok:false with the honest needs-data note", async () => {
    const emptyDb = { company: fakeTable([]), stockPricePoint: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/pairs/route?iso=${("nouniverse" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; pairs: Array<unknown>; nTested: number; note: string };
    expect(body.ok).toBe(false);
    expect(body.pairs).toEqual([]);
    expect(body.nTested).toBe(0);
    expect(body.note).toContain("no companies are loaded yet");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("eligible same-sector pair → survivor row + top-10 persist to the ledger", async () => {
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; nTested: number; capHit: boolean; pairs: Array<{ tickerA: string; tickerB: string; sector: string; hedgeRatio: number; halfLifeDays: number; spreadZ: number; laggingTicker: string; entryNote: string }>; note: string };
    expect(body.ok).toBe(true);
    expect(body.nTested).toBe(1);
    expect(body.capHit).toBe(false);
    expect(body.pairs).toHaveLength(1);
    const pair = body.pairs[0];
    expect(pair.tickerA).toBe("AAA");
    expect(pair.tickerB).toBe("BBB");
    expect(pair.sector).toBe("IT");
    expect(pair.hedgeRatio).toBe(1.85);
    expect(pair.spreadZ).toBe(-2.4);
    expect(pair.laggingTicker).toBe("AAA");
    expect(pair.entryNote).toContain("LAGGING side");
    expect(body.note).toContain("Engle-Granger over same-sector log-price pairs");
    expect(grangerCalls).toEqual([[6, 6]]);
    expect(persisted).toHaveLength(1);
    expect((persisted[0].reads as Array<Record<string, unknown>>)[0]).toMatchObject({ leaderTicker: "BBB", laggingTicker: "AAA" });
  });

  test("cointegration failure → ok:true with an empty pairs list, nothing persisted", async () => {
    grangerResult = { cointegrated: false, hedgeRatio: null, adfStat: null, halfLifeDays: null, spreadZ: null, lastSpread: null };
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; pairs: Array<unknown>; nTested: number };
    expect(body.ok).toBe(true);
    expect(body.pairs).toEqual([]);
    expect(body.nTested).toBe(1);
    expect(persisted).toHaveLength(0);
  });

  test("memo replay — the second read within TTL reuses the computed payload", async () => {
    const fresh = await freshRoute();
    const first = await fresh.GET();
    const second = await fresh.GET();
    const a = await first.json();
    const b = await second.json();
    expect(b).toEqual(a);
    expect(grangerCalls).toHaveLength(1);
  });

  test("persist failure never breaks the read", async () => {
    persistThrows = true;
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });
});

