import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const dayKey = (i: number): string => new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

const companies: Row[] = [
  { ticker: "AAA", name: "A Ltd", sector: "IT", price: 150 },
  { ticker: "BBB", name: "B Ltd", sector: "Energy", price: 200 },
];

const holdings: Row[] = [
  { quantity: 10, purchasePrice: 100, purchaseDate: "2026-01-05", archivedAt: null, companyId: "c1", company: companies[0] },
  { quantity: 5, purchasePrice: 150, purchaseDate: "2026-02-05", archivedAt: null, companyId: "c2", company: companies[1] },
];

const priceRows: Row[] = [];
for (let i = 0; i < 201; i++) {
  priceRows.push({ ticker: "AAA", dateKey: dayKey(i), close: 100 + i * 0.5, adjustedClose: 100 + i * 0.5 });
  priceRows.push({ ticker: "BBB", dateKey: dayKey(i), close: 150 + i * 0.4, adjustedClose: 150 + i * 0.4 });
}

const goalSnapshots: Row[] = Array.from({ length: 100 }, (_, i) => ({ asOfKey: dayKey(i * 2), corpus: 1500000 + i * 2500 }));

let realizedFixture: Record<string, unknown> | null = null;
let harvestFixture: Record<string, unknown> = {};
let ledgerCalls = 0;
let harvestCalls: Array<Record<string, unknown>> = [];

const db = {
  holding: fakeTable(holdings),
  goalProfile: fakeTable([{ isActive: true, createdAt: new Date("2026-01-01T00:00:00Z"), cashNow: 250000, constitutionJson: JSON.stringify({ maxPositionPct: 40, maxSectorPct: 50 }) }]),
  stockPricePoint: fakeTable(priceRows),
  goalSnapshot: fakeTable(goalSnapshots),
};

const realLedgerModule = await import("../../src/lib/trade-ledger-service");
const realLedgerModuleSnapshot = { ...realLedgerModule };
const ledgerModule = () => ({
  ...realLedgerModule,
  realizedThisFY: async () => {
    ledgerCalls++;
    return realizedFixture ? { ...realizedFixture } : null;
  },
});

const realTaxEngine = await import("../../src/lib/engine/indian-tax");
const realTaxEngineSnapshot = { ...realTaxEngine };
const taxEngine = () => ({
  ...realTaxEngine,
  buildTaxLotLedger: (lots: Array<Record<string, unknown>>) => {
    harvestCalls.push({ kind: "ledger", lots: lots.length });
    return lots;
  },
  harvestPlan: (lots: Array<Record<string, unknown>>, opts: Record<string, unknown>) => {
    harvestCalls.push({ kind: "plan", lots: lots.length, opts });
    return { ...harvestFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/trade-ledger-service", ledgerModule);
mock.module(require.resolve("@/lib/trade-ledger-service"), ledgerModule);
mock.module("@/lib/engine/indian-tax", taxEngine);
mock.module(require.resolve("@/lib/engine/indian-tax"), taxEngine);

afterAll(() => {
  mock.module("@/lib/trade-ledger-service", () => ({ ...realLedgerModuleSnapshot }));
  mock.module(require.resolve("@/lib/trade-ledger-service"), () => ({ ...realLedgerModuleSnapshot }));
  mock.module("@/lib/engine/indian-tax", () => ({ ...realTaxEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/indian-tax"), () => ({ ...realTaxEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const freshRoute = async (): Promise<typeof import("../../src/app/api/risk/portfolio/route")> => {
  return await import(`../../src/app/api/risk/portfolio/route?iso=${Math.random()}`);
};

beforeEach(() => {
  realizedFixture = { realizedLtcgRupees: 0, realizedStcgRupees: 0 };
  harvestFixture = { usable: false, taxSavedRupees: 0 };
  ledgerCalls = 0;
  harvestCalls = [];
});

describe("GET /api/risk/portfolio — the value-weighted risk read", () => {
  test("empty book → the honest degrade with null metrics and the add-holdings note", async () => {
    const emptyDb = {
      holding: fakeTable([]),
      goalProfile: fakeTable([]),
      stockPricePoint: fakeTable([]),
      goalSnapshot: fakeTable([]),
    };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/risk/portfolio/route?iso=${("empty" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; holdings: number; concentration: null; sectors: null; correlation: null; varCvar: null; drawdown: null; emptyNote: string };
    expect(body.ok).toBe(true);
    expect(body.holdings).toBe(0);
    expect(body.concentration).toBeNull();
    expect(body.emptyNote).toContain("No valued holdings");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("valued book → corpus, HHI, sector caps, pairwise correlation, var/cvar, drawdown", async () => {
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      asOfKey: string;
      holdings: number;
      corpusRupees: number;
      concentration: { hhi: number; effectiveNames: number | null; largest: Array<{ ticker: string; weightPct: number }>; maxPositionCapPct: number | null; positionBreaches: string[] };
      sectors: Array<{ sector: string; weightPct: number; capPct: number | null; breach: boolean | null }>;
      correlation: { avgRho: number | null; pairs: Array<{ a: string; b: string; rho: number | null; n: number }> };
      varCvar: Record<string, unknown> | null;
      drawdown: Record<string, unknown> | null;
      realizedThisFY: Record<string, unknown> | null;
      harvestHeadroomRupees: number;
      cashNowRupees: number;
    };
    expect(body.ok).toBe(true);
    expect(body.holdings).toBe(2);
    expect(body.corpusRupees).toBe(2500);
    expect(body.concentration.hhi).toBeCloseTo(0.36 + 0.16, 4);
    expect(body.concentration.effectiveNames).toBeCloseTo(1 / 0.52, 1);
    expect(body.concentration.largest[0]).toMatchObject({ ticker: "AAA", weightPct: 60 });
    expect(body.concentration.maxPositionCapPct).toBe(40);
    expect(body.concentration.positionBreaches).toEqual(["AAA"]);
    expect(body.sectors).toHaveLength(2);
    expect(body.sectors[0]).toMatchObject({ sector: "IT", weightPct: 60, capPct: 50, breach: true });
    expect(body.correlation.pairs).toHaveLength(1);
    expect(body.correlation.pairs[0]).toMatchObject({ a: "AAA", b: "BBB", n: 200 });
    expect(body.correlation.avgRho).not.toBeNull();
    expect(body.varCvar).not.toBeNull();
    expect(body.varCvar).toMatchObject({ observations: 200 });
    expect(body.drawdown).not.toBeNull();
    expect(body.drawdown).toMatchObject({ points: 100 });
    expect(body.realizedThisFY).toEqual(realizedFixture);
    expect(body.cashNowRupees).toBe(250000);
    expect(ledgerCalls).toBe(1);
    expect(harvestCalls).toHaveLength(2);
    expect(harvestCalls[1]).toMatchObject({ kind: "plan", lots: 2 });
  });

  test("memo TTL — a second read within 5 minutes replays the same payload without recomputing", async () => {
    const fresh = await freshRoute();
    const first = await fresh.GET();
    const second = await fresh.GET();
    const a = (await first.json()) as { holdings: number; computedAt?: string };
    const b = (await second.json()) as { holdings: number };
    expect(a.holdings).toBe(2);
    expect(b).toEqual(a);
    expect(ledgerCalls).toBe(1);
  });
});

