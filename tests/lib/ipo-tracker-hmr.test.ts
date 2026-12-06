import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

const trackerPath = require.resolve("../../src/lib/market-data/ipo-tracker");

const mod1 = (await import(trackerPath + "?iso=ipo-hmr-a")) as typeof import("../../src/lib/market-data/ipo-tracker");

const mod2 = (await import(trackerPath + "?iso=ipo-hmr-b")) as typeof import("../../src/lib/market-data/ipo-tracker");

describe("ipo-tracker — v4.16.2 sweep state lives on globalThis (HMR-safe)", () => {
  test("a hot-reloaded module record sees the SAME sweep clock and in-flight guard", () => {

    expect(mod1.getLastIpoSweepMs()).toBe(0);

    const g = (globalThis as unknown as { __ccIpoSweep?: { sweepInFlight: unknown; lastSweepAtMs: number } }).__ccIpoSweep;
    expect(g).toBeDefined();
    expect(g!.sweepInFlight).toBeNull();
    expect(typeof g!.lastSweepAtMs).toBe("number");

    g!.lastSweepAtMs = 12345;
    expect(mod2.getLastIpoSweepMs()).toBe(12345);
    expect(mod1.getLastIpoSweepMs()).toBe(12345);

    g!.lastSweepAtMs = 0;
  });
});

interface IpoRow {
  id: string;
  companyName: string;
  ticker: string | null;
  status: string;
  announcedDateKey: string | null;
  openDateKey: string | null;
  closeDateKey: string | null;
  listingDateKey: string | null;
  issueSizeCr: number | null;
  category: string | null;
  exchange: string | null;
  [k: string]: unknown;
}

const ipoRows: IpoRow[] = [];
const annRows: Array<Record<string, unknown>> = [];
const verificationRows: Array<Record<string, unknown>> = [];
let ipoSeq = 0;

const db = {
  ipoEvent: {
    findMany: async () => [...ipoRows],
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { ...data, id: `ipo-${++ipoSeq}`, updatedAt: new Date() } as unknown as IpoRow;
      ipoRows.push(row);
      return row;
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = ipoRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data);
      return row as IpoRow;
    },
    count: async () => ipoRows.length,
  },
  announcement: {
    upsert: async (args: { create: Record<string, unknown> }) => {
      annRows.push({ ...args.create, id: `ann-${annRows.length}` });
      return args.create;
    },
    findMany: async () => [...annRows] as never[],
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) annRows.push(d);
      return { count: data.length };
    },
    count: async () => annRows.length,
  },

  researchResult: {
    upsert: async (args: { create: Record<string, unknown> }) => args.create,
  },

  verificationLog: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      verificationRows.push(data);
      return data;
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push(d);
      return { count: data.length };
    },
    count: async () => verificationRows.length,
    deleteMany: async () => ({ count: 0 }),
  },
  liveStock: {

    findMany: async () => [],
  },
  company: {
    findMany: async () => [],
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

let searchHits: Hit[] = [];
let llmContent: string | null = null;

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: {
        invoke: async (_fn: string, _args: unknown) => searchHits,
      },
      chat: {
        completions: {
          create: async () => {
            if (llmContent == null) throw new Error("LLM down");
            return { choices: [{ message: { content: llmContent } }] };
          },
        },
      },
    }),
  },
}));

let bseFeedMockedOff = true;
const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=ipo-tracker-hmr-test"
);
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realExchangeFeeds,
  tryBseAnnouncements: (async (timeoutMs?: number, url?: string) =>
    bseFeedMockedOff ? null : realExchangeFeeds.tryBseAnnouncements(timeoutMs, url)) as typeof realExchangeFeeds.tryBseAnnouncements,
}));
afterAll(() => {
  bseFeedMockedOff = false;
});
const realGoogleNewsRss = await import(
  require.resolve("@/lib/market-data/google-news-rss") + "?iso=ipo-tracker-hmr-test"
);
mock.module("@/lib/market-data/google-news-rss", () => ({
  ...realGoogleNewsRss,
  fetchGoogleNewsQueryItems: async () => ({ ok: true, items: [] }),
}));

const universalForThisSuite = (await import(
  require.resolve("@/lib/ai/universal") + "?iso=ipo-tracker-hmr-universal-bind"
)) as typeof import("../../src/lib/ai/universal");
const universalFactory = () => ({
  ...universalForThisSuite,
  aiClient: async () => ({
    provider: { id: "zai", label: "Z.AI (test)" },
    model: "test-model",
    chat: {
      completions: {
        create: async () => {
          if (llmContent == null) throw new Error("LLM down");
          return { choices: [{ message: { content: llmContent } }] };
        },
      },
    },
  }),
});
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);

const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [trackerPath, RESOLVER_PATH, CACHE_PATH, VERIFICATION_SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const { sweepIpos } = (await import(
  trackerPath + "?iso=ipo-tracker-window-test"
)) as typeof import("../../src/lib/market-data/ipo-tracker");

const DAY = 86_400_000;
const HEADLINE = "Viviana Power IPO opens subscription NSE mainboard";
const SNIPPET = "Viviana Power files for its IPO; the total issue size is ₹1,200 crore.";
const LLM_EXTRACTION = JSON.stringify([
  { idx: 0, company: "Viviana Power", ticker: null, status: "announced", openDate: null, closeDate: null, listingDate: null, allotmentDate: null, issueSizeCr: 1200, freshIssueCr: null, priceBandLow: null, priceBandHigh: null, lotSize: null, subscriptionX: null, gmpRs: null, listingGainPct: null, cutoffPrice: null, listingClose: null, exchange: "NSE", category: "mainboard", notes: null },
]);

beforeEach(() => {
  ipoRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  ipoSeq = 0;
  searchHits = [];
  llmContent = null;
});

describe("sweepIpos — the owner's 1-month history window (Task 17 #22, order 2026-10-03)", () => {

  const T = 60_000;

  test("hit dated 25 days ago → ACCEPTED: the event persists with its true article date (< 31 — the 1-month window)", async () => {
    const hitMs = Date.now() - 25 * DAY;
    searchHits = [
      { url: "https://chittorgarh.com/ipo/fresh", name: HEADLINE, snippet: SNIPPET, host_name: "chittorgarh.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = LLM_EXTRACTION;
    const res = await sweepIpos({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.candidates).toBe(1);
    expect(res.created).toBe(1);
    expect(verificationRows).toHaveLength(0);
    expect(ipoRows).toHaveLength(1);

    expect(ipoRows[0].announcedDateKey).toBe(istDateKey(hitMs));
    expect(ipoRows[0].companyName).toBe("Viviana Power");
    expect(ipoRows[0].issueSizeCr).toBe(1200);
    expect(ipoRows[0].status).toBe("announced");
  }, T);

  test("hit dated 40 days ago → date REJECTED (> 31): the event keeps its facts but the announced date honestly falls back to the sweep day", async () => {
    const hitMs = Date.now() - 40 * DAY;
    searchHits = [
      { url: "https://chittorgarh.com/ipo/stale", name: HEADLINE, snippet: SNIPPET, host_name: "chittorgarh.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = LLM_EXTRACTION;
    const t0 = Date.now();
    const res = await sweepIpos({ force: true });
    expect(res.ok).toBe(true);
    expect(res.created).toBe(1);
    expect(ipoRows).toHaveLength(1);

    expect(ipoRows[0].announcedDateKey).not.toBe(istDateKey(hitMs));
    expect(ipoRows[0].announcedDateKey !== null && ipoRows[0].announcedDateKey >= istDateKey(t0)).toBe(true);
    expect(ipoRows[0].issueSizeCr).toBe(1200);
  }, T);
});
