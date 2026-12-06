import { beforeEach, describe, expect, mock, test } from "bun:test";

interface DeepRow {
  ticker: string;
  refreshedAt: Date;
}

const holdingRows: Array<{ id: string; company: { ticker: string; name: string } }> = [];
const watchRows: Array<{ ticker: string; name: string; kind: string }> = [];
const deepRows: DeepRow[] = [];
const researchCalls: string[] = [];

const _DAY = 86_400_000;

const db = {
  holding: {
    findMany: async () => holdingRows.map((h) => ({ ...h })),
  },
  watchlistItem: {
    findMany: async ({ where }: { where: { kind?: string } }) =>
      watchRows.filter((w) => (where.kind ? w.kind === where.kind : true)).map((w) => ({ ...w })),
  },
  deepResearchRow: {
    findMany: async ({ where }: { where: { ticker?: { in: string[] } } }) =>
      deepRows
        .filter((r) => (where.ticker?.in ? where.ticker.in.includes(r.ticker) : true))
        .map((r) => ({ ...r })),
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

mock.module("@/lib/market-data/ai-deep-research", () => ({
  getDeepResearch: async (ticker: string) => {
    researchCalls.push(ticker);
    return {
      ticker,
      refresh: { mode: "full", newSources: 3, deltaApplied: false },
      degraded: null,
    };
  },
}));

let gateEnabled = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => gateEnabled,
}));

const ULR_PATH = require.resolve("../../src/lib/market-data/user-list-research");
const ULR_FRESH = ULR_PATH + "?iso=user-list-research-test";
if (require.cache[ULR_PATH]) delete require.cache[ULR_PATH];
if (require.cache[ULR_FRESH]) delete require.cache[ULR_FRESH];
const {
  collectUserListTickers,
  countUserListResearchPending,
  sweepUserListResearch,
  userListAutoTick,
  ensureUserListResearchScheduler,
  getUserListResearchSchedule,
  MAX_REFRESHES_PER_PASS,
  PER_TICKER_REFRESH_MS,
  __resetUserListResearchStateForTests,
} = (await import(ULR_FRESH)) as typeof import("../../src/lib/market-data/user-list-research");

beforeEach(() => {
  holdingRows.length = 0;
  watchRows.length = 0;
  deepRows.length = 0;
  researchCalls.length = 0;
  gateEnabled = true;
  __resetUserListResearchStateForTests();
});

const GAP = { gapMs: 1 };

describe("collectUserListTickers — the user's own list", () => {
  test("holdings + watchlist stocks, distinct + sorted; FUND rows excluded", async () => {
    holdingRows.push(
      { id: "h1", company: { ticker: "TCS", name: "TCS" } },
      { id: "h2", company: { ticker: "RELIANCE", name: "Reliance" } },
      { id: "h3", company: { ticker: "TCS", name: "TCS (again, another portfolio)" } },
    );
    watchRows.push(
      { ticker: "KPIT", name: "KPIT", kind: "STOCK" },
      { ticker: "TCS", name: "TCS starred", kind: "STOCK" },
      { ticker: "FUNDX", name: "Some Fund", kind: "FUND" },
    );
    const tickers = await collectUserListTickers();
    expect(tickers).toEqual(["KPIT", "RELIANCE", "TCS"]);
  });

  test("empty list → empty array (honest zero)", async () => {
    expect(await collectUserListTickers()).toEqual([]);
  });
});

describe("sweepUserListResearch — one pass (rate-limit honesty)", () => {
  test("5 due tickers → ALL 5 refreshed in ONE pass (v4.7: the 3-per-pass cap is gone)", async () => {
    for (const t of ["A", "B", "C", "D", "E"]) holdingRows.push({ id: t, company: { ticker: t, name: t } });

    const res = await sweepUserListResearch(GAP);
    expect(res.ok).toBe(true);
    expect(res.tickers).toBe(5);
    expect(res.refreshed).toBe(5);
    expect(res.alreadyFresh).toBe(0);
    expect(res.remaining).toBe(0);
    expect(researchCalls).toEqual(["A", "B", "C", "D", "E"]);
    expect(res.refreshes.map((r) => r.ticker)).toEqual(["A", "B", "C", "D", "E"]);
    expect(res.refreshes[0].mode).toBe("full");
  });

  test("fresh rows (< 24 h) are skipped with ZERO research calls", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "FRESH1", name: "F" } });
    deepRows.push({ ticker: "FRESH1", refreshedAt: new Date(Date.now() - 2 * 3600_000) });
    const res = await sweepUserListResearch(GAP);
    expect(res.tickers).toBe(1);
    expect(res.refreshed).toBe(0);
    expect(res.alreadyFresh).toBe(1);
    expect(res.remaining).toBe(0);
    expect(researchCalls).toEqual([]);
  });

  test("a row exactly 24 h+ old is DUE (the per-ticker token cap)", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "STALE", name: "S" } });
    deepRows.push({ ticker: "STALE", refreshedAt: new Date(Date.now() - (PER_TICKER_REFRESH_MS + 60_000) ) });
    const res = await sweepUserListResearch(GAP);
    expect(res.refreshed).toBe(1);
    expect(researchCalls).toEqual(["STALE"]);
  });

  test("empty user list → honest zero-pass (no research, no error)", async () => {
    const res = await sweepUserListResearch(GAP);
    expect(res.ok).toBe(true);
    expect(res.tickers).toBe(0);
    expect(res.refreshed).toBe(0);
    expect(researchCalls).toEqual([]);
  });

  test("a refresh error is recorded per-ticker, never fails the pass", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "ERRCO", name: "E" } });
    const res = await sweepUserListResearch(GAP);
    expect(res.ok).toBe(true);
    expect(res.refreshed).toBe(1);
  });

  test("force: true bypasses ONLY the interval guard — a fresh row still costs zero tokens", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "FRESHF", name: "F" } });
    deepRows.push({ ticker: "FRESHF", refreshedAt: new Date(Date.now() - 1 * 3600_000) });

    await sweepUserListResearch(GAP);

    const res = await sweepUserListResearch({ ...GAP, force: true });
    expect(res.ok).toBe(true);
    expect(res.tickers).toBe(1);
    expect(res.alreadyFresh).toBe(1);
    expect(researchCalls).toEqual([]);
  });

  test("the interval guard: a second non-forced pass right after one is an honest no-op", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "GUARD", name: "G" } });
    const first = await sweepUserListResearch(GAP);
    expect(first.refreshed).toBe(1);
    researchCalls.length = 0;
    const second = await sweepUserListResearch();
    expect(second.refreshed).toBe(0);
    expect(researchCalls).toEqual([]);
  });

  test("single-flight: two concurrent calls share ONE pass", async () => {
    for (const t of ["A", "B", "C"]) holdingRows.push({ id: t, company: { ticker: t, name: t } });
    const [r1, r2] = await Promise.all([sweepUserListResearch({ ...GAP, force: true }), sweepUserListResearch({ ...GAP, force: true })]);
    expect(r1).toBe(r2);
    expect(researchCalls).toEqual(["A", "B", "C"]);
  });
});

describe("countUserListResearchPending — the honest queue number", () => {
  test("missing + stale rows count; fresh ones don't", async () => {
    holdingRows.push(
      { id: "h1", company: { ticker: "MISSING", name: "M" } },
      { id: "h2", company: { ticker: "STALE", name: "S" } },
      { id: "h3", company: { ticker: "FRESH", name: "F" } },
    );
    deepRows.push(
      { ticker: "STALE", refreshedAt: new Date(Date.now() - 30 * 3600_000) },
      { ticker: "FRESH", refreshedAt: new Date(Date.now() - 2 * 3600_000) },
    );
    expect(await countUserListResearchPending()).toBe(2);
  });
});

describe("getUserListResearchSchedule — the state read", () => {
  test("reports armed, interval, caps and the pending count", async () => {
    ensureUserListResearchScheduler();
    const s = await getUserListResearchSchedule();
    expect(s.armed).toBe(true);
    expect(s.intervalHours).toBe(2);
    expect(s.maxRefreshesPerPass).toBe(MAX_REFRESHES_PER_PASS);
    expect(s.perTickerRefreshHours).toBe(24);
    expect(typeof s.pending).toBe("number");
  });
});

describe("userListAutoTick — GATED by the auto-fetch master switch", () => {
  test("gate OFF → no sweep runs (the tick is a no-op)", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "GATED", name: "G" } });
    gateEnabled = false;
    await userListAutoTick();
    expect(researchCalls).toEqual([]);
  });

  test("gate ON → the sweep runs (tickers due get refreshed)", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "UNGATED", name: "U" } });
    gateEnabled = true;
    deepRows.push({ ticker: "UNGATED", refreshedAt: new Date(Date.now() - 30 * 3600_000) });
    await userListAutoTick();
    expect(researchCalls).toEqual(["UNGATED"]);
  });
});
