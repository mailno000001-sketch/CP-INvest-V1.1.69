import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

let switchOn = true;

const fakeDb = {
  appSetting: {
    findUnique: async () => ({ key: "autoFetchEnabled", value: switchOn ? "true" : "false", updatedAt: new Date() }),
  },
  company: {
    findMany: async () => [
      { ticker: "HALTA", dataProvenance: null, marketCapCr: 100, price: 10 },
      { ticker: "HALTB", dataProvenance: null, marketCapCr: 100, price: 10 },
      { ticker: "HALTC", dataProvenance: null, marketCapCr: 100, price: 10 },
    ],

    findUnique: async () => null,
  },
  researchResult: {
    findMany: async () => [],
  },
  liveStock: {
    findMany: async () => [],
  },
};

const realDbModule = await import(require.resolve("@/lib/db"));
mock.module("@/lib/db", () => ({ ...realDbModule, db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModule, db: fakeDb }));

const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => switchOn,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));
mock.module(require.resolve("@/lib/auto-fetch-control"), () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => switchOn,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/live-import");
const SUT_FRESH = SUT_PATH + "?iso=live-import-halt-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { autoRunHaltRequested, startLiveImport, getSyncStatus } = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/live-import");

const realFetch = globalThis.fetch;
const fetchCalls: string[] = [];

beforeEach(() => {
  switchOn = true;
  fetchCalls.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchCalls.push(String(input));
    throw new Error(`hermetic guard: unexpected fetch ${String(input)}`);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function waitFor(pred: (s: ReturnType<typeof getSyncStatus>) => boolean, label: string, timeoutMs = 30_000): Promise<ReturnType<typeof getSyncStatus>> {
  const t0 = Date.now();
  for (;;) {
    const s = getSyncStatus();
    if (pred(s)) return s;
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor(${label}) timed out — last: ${JSON.stringify({ running: s.running, phase: s.phase, done: s.done, total: s.total })}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

describe("autoRunHaltRequested — the 4-combination truth table (owner's standing order)", () => {
  test("AUTO run + switch OFF → HALT (the order: flipping OFF stops an in-flight auto run)", async () => {
    switchOn = false;
    expect(await autoRunHaltRequested(true)).toBe(true);
  });

  test("AUTO run + switch ON → continue (the owner re-enables: pilot runs normally)", async () => {
    switchOn = true;
    expect(await autoRunHaltRequested(true)).toBe(false);
  });

  test("MANUAL run + switch OFF → NEVER halt (the owner's explicit click always completes)", async () => {
    switchOn = false;
    expect(await autoRunHaltRequested(false)).toBe(false);
  });

  test("MANUAL run + switch ON → never halt either", async () => {
    switchOn = true;
    expect(await autoRunHaltRequested(false)).toBe(false);
  });
});

describe("startLiveImport — auto-run halt at the company boundary", () => {
  test("AUTO run halts at the next company after the switch flips OFF (done=1 of 3, phase=halted, no fetches)", async () => {
    process.env.CC_IMPORT_WORKERS = "1";
    try {
      switchOn = true;
      const started = await startLiveImport({ auto: true, tickers: ["HALTA", "HALTB", "HALTC"] });
      expect(started.total).toBe(3);

      await waitFor((s) => s.done >= 1 && s.running, "first company done");

      switchOn = false;

      const final = await waitFor((s) => !s.running, "run finished");
      expect(final.phase).toBe("halted");
      expect(final.done).toBe(1);
      expect(final.total).toBe(3);
      expect(final.results).toHaveLength(1);
      expect(final.results[0]?.ticker).toBe("HALTA");
      expect(final.lastError).toBeNull();

      const companyFetches = fetchCalls.filter((u) => !u.includes("tickertape"));
      expect(companyFetches).toHaveLength(0);
    } finally {
      delete process.env.CC_IMPORT_WORKERS;
    }
  }, 40_000);

  test("MANUAL run with the switch OFF from the start still processes the whole queue (never halted)", async () => {
    switchOn = false;
    const started = await startLiveImport({ tickers: ["HALTA", "HALTB", "HALTC"] });
    expect(started.total).toBe(3);

    const final = await waitFor((s) => !s.running, "manual run finished", 60_000);
    expect(final.phase).toBe("done");
    expect(final.done).toBe(3);
    expect(final.failed).toBe(3);
    expect(fetchCalls).toHaveLength(0);
  }, 70_000);
});
