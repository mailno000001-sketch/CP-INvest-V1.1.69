import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface IpoRow {
  id: string;
  companyName: string;
  ticker: string | null;
  status: string;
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
  researchResult: { upsert: async (args: { create: Record<string, unknown> }) => args.create },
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
  liveStock: { findMany: async () => [] },
  company: { findMany: async () => [] },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

let searchHits: Array<{ url: string; name: string; snippet: string; host_name: string; date: string }> = [];
mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: { invoke: async (_fn: string, _args: unknown) => searchHits },
      chat: {
        completions: {
          create: async () => {
            throw new Error("LLM down — the keyless path must not need it");
          },
        },
      },
    }),
  },
}));

interface FeedRow {
  title: string;
  date: string | null;
  url: string | null;
  category: string | null;
  scripCode: string | null;
}

let bseFeed: FeedRow[] | null = null;
let googleNewsItems: Array<{ title: string; link: string | null; pubDateKey: string | null; source: string | null }> | null =
  null;

const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=ipo-deterministic-lanes-test"
);
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realExchangeFeeds,
  tryBseAnnouncements: async () =>
    bseFeed == null
      ? null
      : bseFeed.map((r) => ({
          title: r.title,
          date: r.date,
          url: r.url,
          category: r.category,
          scripCode: r.scripCode,
          source: "bse-announcements" as const,
        })),
}));

const realGoogleNewsRss = await import(
  require.resolve("@/lib/market-data/google-news-rss") + "?iso=ipo-deterministic-lanes-test"
);
mock.module("@/lib/market-data/google-news-rss", () => ({
  ...realGoogleNewsRss,
  fetchGoogleNewsQueryItems: async () =>
    googleNewsItems == null ? { ok: false } : { ok: true, items: googleNewsItems },
}));

const FRESH_UNIVERSAL = await import(
  require.resolve("@/lib/ai/universal") + "?iso=ipo-deterministic-lanes-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const TRACKER_PATH = require.resolve("../../src/lib/market-data/ipo-tracker");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
for (const p of [TRACKER_PATH, UNIVERSAL_PATH, RESOLVER_PATH, CACHE_PATH, VERIFICATION_SERVICE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const { bseAnnouncementToIpoCandidate, deterministicIpoCandidateLegs, sweepIpos } = (await import(
  TRACKER_PATH + "?iso=ipo-deterministic-lanes-test"
)) as typeof import("../../src/lib/market-data/ipo-tracker");

beforeEach(() => {
  ipoRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  ipoSeq = 0;
  searchHits = [];
  bseFeed = null;
  googleNewsItems = null;

  const g = (globalThis as unknown as { __ccIpoSweep?: { sweepInFlight: unknown; lastSweepAtMs: number } }).__ccIpoSweep;
  if (g) {
    g.sweepInFlight = null;
    g.lastSweepAtMs = 0;
  }
});

afterAll(() => {
  const g = (globalThis as unknown as { __ccIpoSweep?: { sweepInFlight: unknown; lastSweepAtMs: number } }).__ccIpoSweep;
  if (g) {
    g.sweepInFlight = null;
    g.lastSweepAtMs = 0;
  }
});

describe("bseAnnouncementToIpoCandidate (pure)", () => {
  test("the exchange's own title + category ride through; the naive IST feed date becomes a day-correct ISO date", () => {
    const hit = bseAnnouncementToIpoCandidate({
      title: "Viviana Power IPO Committee approved basis of allotment",
      date: "2026-11-18 19:30:00",
      url: "https://www.bseindia.com/xml/corporate/announcements/x.pdf",
      category: "IPO",
      scripCode: "544099",
      source: "bse-announcements",
    });
    expect(hit.name).toBe("Viviana Power IPO Committee approved basis of allotment");
    expect(hit.snippet).toBe("IPO");
    expect(hit.host_name).toBe("bseindia.com");
    expect(hit.url).toBe("https://www.bseindia.com/xml/corporate/announcements/x.pdf");

    expect(hit.date).toContain("2026-11-18T14:00:00");

    const late = bseAnnouncementToIpoCandidate({
      title: "x IPO",
      date: "2026-11-19 00:30:00",
      url: null,
      category: null,
      scripCode: null,
      source: "bse-announcements",
    });
    expect(late.date).toContain("2026-11-18T19:00:00");
    expect(late.url).toBe("");
    expect(late.snippet).toBe("");
  });

  test("an unparseable/missing feed date → honest empty string (never a guessed date)", () => {
    const hit = bseAnnouncementToIpoCandidate({
      title: "IPO",
      date: null,
      url: null,
      category: null,
      scripCode: null,
      source: "bse-announcements",
    });
    expect(hit.date).toBe("");
  });
});

describe("deterministicIpoCandidateLegs", () => {
  test("IPO-looking filings/items are classified IN, non-IPO noise drops OUT; per-leg verdicts + note are honest", async () => {
    bseFeed = [
      { title: "Viviana Power IPO Committee approved basis of allotment", date: "2026-11-18 19:30:00", url: "https://bseindia.com/a1", category: "IPO", scripCode: "544099" },
      { title: "Board meeting intimation for quarterly results", date: "2026-11-18 18:00:00", url: "https://bseindia.com/a2", category: "Board Meeting", scripCode: "500325" },
    ];
    googleNewsItems = [
      { title: "Tata Technologies IPO subscribed 3x on day one", link: "https://news.google.com/xyz1", pubDateKey: "2026-11-18", source: "Economic Times" },
      { title: "Sensex closes flat as banks drag", link: "https://news.google.com/xyz2", pubDateKey: "2026-11-18", source: "Mint" },
    ];
    const legs = await deterministicIpoCandidateLegs();
    expect(legs.bse).toBe("rows");
    expect(legs.bseFilings).toBe(2);
    expect(legs.googleNews).toBe("rows");
    expect(legs.googleNewsItems).toBe(2);
    expect(legs.hits).toHaveLength(2);
    expect(legs.hits[0]!.name).toContain("Viviana Power IPO");
    expect(legs.hits[1]!.name).toContain("Tata Technologies IPO");
    expect(legs.hits[1]!.host_name).toBe("Economic Times");
    expect(legs.note).toContain("2 filing(s)");
    expect(legs.note).toContain("1 IPO-classified");
    expect(legs.note).toContain("2 item(s)");
    expect(legs.note).toContain("1 IPO-classified");
  });

  test("unreachable legs (BSE null / Google News ok:false) contribute ZERO candidates — never fabricated", async () => {
    bseFeed = null;
    googleNewsItems = null;
    const legs = await deterministicIpoCandidateLegs();
    expect(legs.bse).toBe("unreachable");
    expect(legs.googleNews).toBe("unreachable");
    expect(legs.hits).toEqual([]);
    expect(legs.note).toContain("BSE announcements feed unreachable");
    expect(legs.note).toContain("Google News RSS query lane unreachable");
  });
});

describe("sweepIpos × deterministic legs — the gating law (deterministic-first, AI-last)", () => {
  const T = 30_000;

  test("legs yield candidates → the search battery is SKIPPED (searches 0) and the regex fallback persists the events keyless", async () => {
    bseFeed = [
      { title: "Viviana Power IPO opens subscription", date: "2026-11-18 19:30:00", url: "https://bseindia.com/viviana", category: "IPO", scripCode: "544099" },
    ];
    googleNewsItems = [
      { title: "Tata Technologies IPO subscribed 3x", link: "https://news.google.com/tt1", pubDateKey: "2026-11-17", source: "ET" },
    ];
    const res = await sweepIpos({ force: true });
    expect(res.ok).toBe(true);
    expect(res.deterministicCandidates).toBe(2);
    expect(res.searches).toBe(0);
    expect(res.llm).toBe("fallback");
    expect(res.created).toBe(2);
    expect(ipoRows.map((r) => r.companyName).sort()).toEqual(["Tata Technologies", "Viviana Power"]);
    expect(res.deterministicNote).toContain("1 IPO-classified");
  }, T);

  test("legs yield NOTHING → the battery runs exactly as before (the legacy path intact)", async () => {
    bseFeed = [];
    googleNewsItems = [];
    searchHits = [
      {
        url: "https://chittorgarh.com/ipo/fresh",
        name: "Aether Industries IPO opens subscription",
        snippet: "Aether Industries files for its IPO",
        host_name: "chittorgarh.com",
        date: new Date().toISOString(),
      },
    ];
    const res = await sweepIpos({ force: true });
    expect(res.ok).toBe(true);
    expect(res.deterministicCandidates).toBe(0);
    expect(res.searches).toBe(9);
    expect(res.candidates).toBe(1);
    expect(res.created).toBe(1);
    expect(ipoRows[0]!.companyName).toBe("Aether Industries");
  }, T);
});
