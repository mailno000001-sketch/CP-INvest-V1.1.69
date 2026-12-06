import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const WALLED = [
  { ticker: "AAA", name: "Alpha Ltd", type: "stock", sector: "IT", exchange: "NSE", price: null, marketCapCr: null },
  { ticker: "BBB", name: "Beta Ltd", type: "stock", sector: "Auto", exchange: "NSE", price: null, marketCapCr: null },
  { ticker: "CCC", name: "Gamma Ltd", type: "stock", sector: "Banks", exchange: "BSE", price: null, marketCapCr: null },
];

const CAPPED = [
  { ticker: "ZZZ", name: "Zeta Ltd", type: "stock", sector: "IT", exchange: "NSE", price: 100, marketCapCr: 50000 },
  { ticker: "BBB", name: "Beta Ltd", type: "stock", sector: "Auto", exchange: "NSE", price: 20, marketCapCr: 4000 },
  { ticker: "AAA", name: "Alpha Ltd", type: "stock", sector: "IT", exchange: "NSE", price: 10, marketCapCr: 300 },
];

const createdCompanies: Array<{ ticker: string; name: string }> = [];

const fakeDb = {
  appSetting: {
    findUnique: async () => ({ key: "autoFetchEnabled", value: "true", updatedAt: new Date() }),
  },
  company: {
    findMany: async () => [],
    findUnique: async () => null,
    create: async ({ data }: { data: { ticker: string; name: string } }) => {
      createdCompanies.push({ ticker: data.ticker, name: data.name });
      return { id: `co-${data.ticker}`, ...data };
    },
  },
  researchResult: {
    findMany: async () => [],
  },
  liveStock: {

    findMany: async () => liveRows.slice(),
    findUnique: async () => null,
  },
};

let liveRows: Array<{ ticker: string; name: string; type: string; sector: string | null; exchange: string | null; price: number | null; marketCapCr: number | null }> = WALLED;

const realDbModule = await import(require.resolve("@/lib/db"));
mock.module("@/lib/db", () => ({ ...realDbModule, db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModule, db: fakeDb }));

const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => true,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));
mock.module(require.resolve("@/lib/auto-fetch-control"), () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => true,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/live-import");
const SUT_FRESH = SUT_PATH + "?iso=live-import-expansion-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { startLiveImport, getSyncStatus } = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/live-import");

const realFetch = globalThis.fetch;
beforeEach(() => {
  liveRows = WALLED.slice();
  createdCompanies.length = 0;
  globalThis.fetch = (async () => {
    throw new Error("hermetic guard: unexpected fetch");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function waitFor(pred: (s: ReturnType<typeof getSyncStatus>) => boolean, label: string, timeoutMs = 20_000): Promise<ReturnType<typeof getSyncStatus>> {
  const t0 = Date.now();
  for (;;) {
    const s = getSyncStatus();
    if (pred(s)) return s;
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor(${label}) timed out — last: ${JSON.stringify({ running: s.running, phase: s.phase, done: s.done, total: s.total })}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe("universe-expansion tier-2 fallback (the 2026-11-15 refetch-run fix)", () => {
  test("walled quotes (named, cap-less LiveStock) → the named securities are queued; Company rows land; the run's total/expanded carry them", async () => {
    const st = await startLiveImport({ force: true, expand: 10 });
    expect(st.total).toBe(3);
    expect((st as { expanded?: number }).expanded).toBe(3);

    expect(createdCompanies.map((c) => c.ticker).sort()).toEqual(["AAA", "BBB", "CCC"]);

    const s = await waitFor((x) => !x.running, "run finished");
    expect(s.total).toBe(3);
    expect(s.results.every((r: { ok?: boolean }) => r.ok === false)).toBe(true);
  }, 25_000);

  test("capped rows (tier-1) still win — the mcap ordering is a preference, never a gate", async () => {
    liveRows = CAPPED.slice();
    const st = await startLiveImport({ force: true, expand: 10 });
    expect(st.total).toBe(3);

    expect(createdCompanies.map((c) => c.ticker).sort()).toEqual(["AAA", "BBB", "ZZZ"]);
    await waitFor((x) => !x.running, "run finished");
  }, 25_000);

  test("no names at all (empty universe) → honest zero, never a throw", async () => {
    liveRows = [];
    const st = await startLiveImport({ force: true, expand: 10 });
    expect(st.total).toBe(0);
    await waitFor((x) => !x.running, "run finished");
  }, 25_000);
});
