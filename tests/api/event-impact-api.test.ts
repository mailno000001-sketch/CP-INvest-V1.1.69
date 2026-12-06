import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const IMPACT_HORIZON_DAYS = [1, 5, 20];
const HORIZON_MATCH_TOLERANCE_DAYS = 3;

const points: Row[] = Array.from({ length: 60 }, (_, i) => ({
  ticker: "AAA",
  dateKey: new Date(Date.parse("2026-06-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10),
  close: 100 + i,
}));

const bench: Row[] = points.map((p) => ({ ticker: "NIFTYBEES", dateKey: p.dateKey, close: 500 }));

const orderWins: Row[] = [{ id: "ow-1", ticker: "AAA", title: "MEGA order win", occurredAt: new Date("2026-09-01T00:00:00Z"), url: "https://x/1", valueCr: 500 }];
const sastTrades: Row[] = [{ id: "st-1", ticker: "AAA", title: "PROM bulk deal", occurredAt: new Date("2026-09-10T00:00:00Z"), sourceUrl: "https://x/2", person: "Promoter X", type: "SELL", valueCr: 40 }];
const corpActions: Row[] = [{ id: "ca-1", ticker: "AAA", title: "Buyback announced", occurredAt: new Date("2026-09-20T00:00:00Z"), sourceUrl: "https://x/3", kind: "Buyback" }];

let impactResult: Record<string, unknown> = {};
let impactCalls: Array<Record<string, unknown>> = [];
let aggregateFixture: Record<string, unknown> = {};
let backfillCalls: string[] = [];
let autoRunCalls = 0;

const db = {
  stockPricePoint: fakeTable([...points, ...bench]),
  orderWin: fakeTable(orderWins),
  sastTrade: fakeTable(sastTrades),
  corporateActionRow: fakeTable(corpActions),
};

const realImpactEngine = await import("../../src/lib/engine/event-price-impact");
const realImpactEngineSnapshot = { ...realImpactEngine };
const impactEngine = () => ({
  ...realImpactEngine,
  IMPACT_HORIZON_DAYS,
  HORIZON_MATCH_TOLERANCE_DAYS,
  computeEventImpact: (event: Record<string, unknown>, series: Array<Record<string, unknown>>, benchmark: Array<Record<string, unknown>>) => {
    impactCalls.push({ event, series: series.length, benchmark: benchmark.length });
    return { ...impactResult, event };
  },
  aggregateEventImpacts: (impacts: Array<Record<string, unknown>>, skipped: Record<string, number>) => {
    aggregateFixture = { ...aggregateFixture, studied: impacts.length, skippedKinds: Object.keys(skipped) };
    return { ...aggregateFixture };
  },
});

const realBackfillModule = await import("../../src/lib/market-data/price-backfill");
const realBackfillModuleSnapshot = { ...realBackfillModule };
const backfillModule = () => ({
  ...realBackfillModule,
  backfillTickerPriceHistory: async (ticker: string) => {
    backfillCalls.push(ticker);
    return { ok: true, pointsWritten: 0 };
  },
  backfillBenchmark: async () => ({ pointsWritten: 0 }),
  markAutoRun: () => {
    autoRunCalls++;
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/event-price-impact", impactEngine);
mock.module(require.resolve("@/lib/engine/event-price-impact"), impactEngine);
mock.module("@/lib/market-data/price-backfill", backfillModule);
mock.module(require.resolve("@/lib/market-data/price-backfill"), backfillModule);

const { GET } = await import("../../src/app/api/event-impact/route");
afterAll(() => {
  mock.module("@/lib/engine/event-price-impact", () => ({ ...realImpactEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/event-price-impact"), () => ({ ...realImpactEngineSnapshot }));
  mock.module("@/lib/market-data/price-backfill", () => ({ ...realBackfillModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/price-backfill"), () => ({ ...realBackfillModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  impactResult = { baseClose: 148, movePctByHorizon: { 1: 1.2, 5: 3.1, 20: 5.4 } };
  aggregateFixture = { byKind: {} };
  impactCalls = [];
  backfillCalls = [];
  autoRunCalls = 0;
});

describe("GET /api/event-impact?ticker — the single-name event study", () => {
  test("order + sast + corporate-action events merged and studied with the ticker series", async () => {
    const res = await GET(req("http://localhost/api/event-impact?ticker=aaa&limit=50"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ticker: string;
      events: number;
      studied: number;
      skipped: number;
      pricePoints: number;
      backfillNote: string | null;
      impacts: Array<Record<string, unknown>>;
      baseRates: Record<string, unknown>;
    };
    expect(body.ok).toBe(true);
    expect(body.ticker).toBe("AAA");
    expect(body.events).toBe(3);
    expect(body.studied).toBe(3);
    expect(body.skipped).toBe(0);
    expect(body.pricePoints).toBe(60);
    expect(body.impacts).toHaveLength(3);
    expect(impactCalls).toHaveLength(3);
    for (const call of impactCalls) {
      expect(call.series).toBe(60);
      expect(call.benchmark).toBe(60);
    }
    const kinds = impactCalls.map((c) => (c.event as { kind: string }).kind).sort();
    expect(kinds).toEqual(["corporate-action", "insider-sell", "order"]);
  });

  test("baseClose null impacts are counted as skipped, never studied", async () => {
    impactResult = { baseClose: null };
    const res = await GET(req("http://localhost/api/event-impact?ticker=AAA"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: number; studied: number; skipped: number };
    expect(body.events).toBe(3);
    expect(body.studied).toBe(0);
    expect(body.skipped).toBe(3);
  });

  test("thin stored history triggers the lazy backfill once", async () => {
    const thinDb = {
      stockPricePoint: fakeTable([{ ticker: "AAA", dateKey: "2026-09-05", close: 100 }]),
      orderWin: fakeTable(orderWins),
      sastTrade: fakeTable([]),
      corporateActionRow: fakeTable([]),
    };
    mock.module("@/lib/db", () => ({ db: thinDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: thinDb }));
    const fresh = await import(`../../src/app/api/event-impact/route?iso=${("thin" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/event-impact?ticker=AAA"));
    expect(res.status).toBe(200);
    expect(backfillCalls).toEqual(["AAA"]);
    expect(autoRunCalls).toBe(1);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("GET /api/event-impact (no ticker) — the market-wide base rates", () => {
  test("cross-ticker read aggregates events across tickers", async () => {
    const res = await GET(req("http://localhost/api/event-impact"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; events: number; studied: number; skipped: number; tickersWithSeries: number; baseRates: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.events).toBe(3);
    expect(body.tickersWithSeries).toBe(1);
    expect(body.baseRates).toMatchObject({ studied: 3 });
  });

  test("empty event tables → the honest no-event read", async () => {
    const emptyDb = {
      stockPricePoint: fakeTable(bench),
      orderWin: fakeTable([]),
      sastTrade: fakeTable([]),
      corporateActionRow: fakeTable([]),
    };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/event-impact/route?iso=${("noevents" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/event-impact"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; events: number };
    expect(body.events).toBe(0);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

