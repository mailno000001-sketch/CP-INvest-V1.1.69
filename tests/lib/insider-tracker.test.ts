import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface SastRow {
  id: string;
  ticker: string | null;
  companyName: string;
  person: string;
  role: string;
  type: string;
  valueCr: number | null;
  sharesLakh: number | null;
  dateKey: string;
  occurredAt: Date;
  title: string;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  createdAt: Date;
}

interface AnnRow {
  id: string;
  ticker: string;
  companyName: string;
  dateKey: string;
  occurredAt: Date;
  category: string;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
  sourceRef: string | null;
  createdAt: Date;
}

const sastRows: SastRow[] = [];
const annRows: AnnRow[] = [];
const verificationRows: Array<Record<string, unknown>> = [];
let annSeq = 0;
let sastSeq = 0;

const liveIndex = [
  { ticker: "DELTA", name: "Delta Corp Ltd", sector: "Consumer", marketCapCr: 4_000 },
  { ticker: "KPIT", name: "KPIT Technologies Ltd", sector: "IT", marketCapCr: 42_000 },
  { ticker: "AFFORDABLE", name: "Affordable Robotic & Automation Ltd", sector: "Industrials", marketCapCr: 3_500 },
];
const companyIndex: Array<{ ticker: string; name: string; sector: string; marketCapCr: number | null }> = [];

const db = {

  verificationLog: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      verificationRows.push({ ...data, id: `vl-${verificationRows.length}`, createdAt: new Date() } as Record<string, unknown>);
      return data;
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) {
        verificationRows.push({ ...d, id: `vl-${verificationRows.length}`, createdAt: new Date() } as Record<string, unknown>);
      }
      return { count: data.length };
    },
  },
  sastTrade: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; select?: unknown }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...sastRows];
      if (where.dateKey && typeof where.dateKey === "object") {
        const gte = (where.dateKey as { gte?: string }).gte;
        if (gte) rows = rows.filter((r) => r.dateKey >= gte);
      }
      if (where.ticker) rows = rows.filter((r) => r.ticker === where.ticker);

      else if (where.ticker === null) rows = rows.filter((r) => r.ticker == null);
      if (where.type) rows = rows.filter((r) => r.type === where.type);
      if (where.OR) {
        const clauses = where.OR as Array<Record<string, { contains?: string }>>;
        rows = rows.filter((r) =>
          clauses.some((c) => {
            const [field, op] = Object.entries(c)[0];
            const v = (r as unknown as Record<string, unknown>)[field];
            return typeof v === "string" && v.includes(op.contains as string);
          }),
        );
      }
      rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.occurredAt.getTime() - a.occurredAt.getTime());
      if (args?.take) rows = rows.slice(0, args.take);
      return rows;
    },
    findFirst: async () => (sastRows.length ? { createdAt: sastRows[sastRows.length - 1].createdAt } : null),
    createMany: async ({ data }: { data: Omit<SastRow, "id" | "createdAt">[] }) => {
      for (const d of data) {
        sastRows.push({ ...d, id: `st-${++sastSeq}`, createdAt: new Date() } as SastRow);
      }
      return { count: data.length };
    },

    update: async (args: { where: { id: string }; data: Partial<SastRow> }) => {
      const row = sastRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data);
      return row ?? null;
    },
  },
  announcement: {
    findMany: async ({ where }: { where: { ticker: { in: string[] }; category: string } }) => {
      return annRows.filter((a) => where.ticker.in.includes(a.ticker) && a.category === where.category);
    },
    createMany: async ({ data }: { data: Omit<AnnRow, "id" | "createdAt">[] }) => {
      for (const d of data) {
        annRows.push({ ...d, id: `ann-${++annSeq}`, createdAt: new Date() } as AnnRow);
      }
      return { count: data.length };
    },
  },
  liveStock: {
    findMany: async () => liveIndex.map((l) => ({ ...l, type: "stock" })),
  },
  company: {
    findMany: async () => companyIndex,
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
let _llmCalls = 0;

const searchArgs: Array<{ query: string; num: number; recency_days?: number }> = [];

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: {
        invoke: async (_fn: string, args: { query: string; num: number; recency_days?: number }) => {
          searchArgs.push(args);
          return searchHits;
        },
      },
      chat: {
        completions: {
          create: async () => {
            _llmCalls++;
            if (llmContent == null) throw new Error("LLM down");
            return { choices: [{ message: { content: llmContent } }] };
          },
        },
      },
    }),
  },
}));

const universalForThisSuite = (await import(
  require.resolve("@/lib/ai/universal") + "?iso=insider-tracker-universal-bind"
)) as typeof import("../../src/lib/ai/universal");
const universalFactory = () => ({
  ...universalForThisSuite,
  aiClient: async () => ({
    provider: { id: "zai", label: "Z.AI (test)" },
    model: "test-model",
    chat: {
      completions: {
        create: async () => {
          _llmCalls++;
          if (llmContent == null) throw new Error("LLM down");
          return { choices: [{ message: { content: llmContent } }] };
        },
      },
    },
  }),
});
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/insider-tracker");
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");

const ANNOUNCEMENT_MIRROR_PATH = require.resolve("../../src/lib/market-data/announcement-mirror");

const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [SERVICE_PATH, RESOLVER_PATH, CACHE_PATH, VERIFICATION_SERVICE_PATH, ANNOUNCEMENT_MIRROR_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const FRESH_RESOLVER = await import(RESOLVER_PATH + "?iso=insider-tracker-resolver-bind");
FRESH_RESOLVER.resetResolverCacheForTests();
const resolverMaskFactory = () => ({ ...FRESH_RESOLVER });
mock.module(RESOLVER_PATH, resolverMaskFactory);
mock.module("@/lib/market-data/company-resolver", resolverMaskFactory);
const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=insider-tracker-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const FRESH_AM = await import(
  require.resolve("@/lib/market-data/announcement-mirror") + "?iso=insider-tracker-am-bind"
);
const amMaskFactory = () => ({ ...FRESH_AM });
mock.module(require.resolve("@/lib/market-data/announcement-mirror"), amMaskFactory);
mock.module("@/lib/market-data/announcement-mirror", amMaskFactory);
const {
  sweepInsiderTrades,
  getInsiderState,
  getInsiderSchedule,
  INSIDER_SWEEP_MIN_INTERVAL_MS,
  getLastSweepMs,
  reResolveUnresolvedSastTrades,
} = (await import(SERVICE_PATH + "?iso=insider-tracker-test")) as typeof import("../../src/lib/market-data/insider-tracker");

const RECENT = new Date().toISOString();

beforeEach(() => {
  sastRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  annSeq = 0;
  sastSeq = 0;
  searchHits = [];
  llmContent = null;
  _llmCalls = 0;
  searchArgs.length = 0;
});

const SWEEP_TEST_TIMEOUT_MS = 60_000;

describe("sweepInsiderTrades — LLM extraction path", () => {
  test("persists trades + mirrors announcements for resolved tickers", async () => {
    searchHits = [
      {
        url: "https://bseindia.com/f1",
        name: "Promoter Rajiv Singh bought 2 lakh shares of Delta Corp worth Rs 10 crore",
        snippet: "SAST disclosure filed with the exchange",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 10, sharesLakh: 2 },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.persisted).toBe(1);
    expect(res.announcements).toBe(1);
    expect(sastRows).toHaveLength(1);
    expect(sastRows[0].ticker).toBe("DELTA");
    expect(sastRows[0].person).toBe("Rajiv Singh");
    expect(sastRows[0].type).toBe("BUY");
    expect(sastRows[0].valueCr).toBe(10);
    expect(verificationRows).toHaveLength(0);
    expect(annRows).toHaveLength(1);
    expect(annRows[0].category).toBe("insider");
    expect(annRows[0].ticker).toBe("DELTA");
    expect(annRows[0].snippet).toContain("Rajiv Singh");
  }, SWEEP_TEST_TIMEOUT_MS);

  test("v4.14 RULE-11 VALUE GATE: an LLM ₹-crore value NOT written in the source text is nulled (trade kept) + REJECTED logged", async () => {

    searchHits = [
      {
        url: "https://bseindia.com/f2",
        name: "Promoter Rajiv Singh bought 2 lakh shares of Delta Corp worth Rs 10 crore",
        snippet: "SAST disclosure filed with the exchange",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 85, sharesLakh: 2 },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.persisted).toBe(1);
    expect(sastRows).toHaveLength(1);

    expect(sastRows[0].valueCr).toBe(10);
    expect(sastRows[0].person).toBe("Rajiv Singh");
    expect(sastRows[0].type).toBe("BUY");

    expect(verificationRows).toHaveLength(1);
    expect(verificationRows[0].entityKind).toBe("insider");
    expect(verificationRows[0].verdict).toBe("REJECTED");
    expect(verificationRows[0].field).toBe("valueCr");
    expect(String(verificationRows[0].reason)).toContain("85");
    expect(String(verificationRows[0].reason)).toContain("NOT implemented");
  }, SWEEP_TEST_TIMEOUT_MS);

  test("unresolved company → NULL ticker, row still persisted", async () => {
    searchHits = [
      {
        url: "https://x.com/f2",
        name: "Director of Tiny Pvt Co sold shares of Tiny Pvt Co",
        snippet: "insider sold shares",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tiny Pvt Co", person: "Some Director", role: "Director", type: "SELL", valueCrore: null, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.unresolved).toBe(1);
    expect(sastRows[0].ticker).toBeNull();
    expect(annRows).toHaveLength(0);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("pre-filter drops non-insider items (no candidates → nothing persisted)", async () => {
    searchHits = [
      { url: "https://x.com/o1", name: "KPIT bags ₹250 crore order from Bosch", snippet: "order win", host_name: "x.com", date: RECENT },
    ];
    llmContent = "[]";
    const res = await sweepInsiderTrades({ force: true });
    expect(res.candidates).toBe(0);
    expect(res.persisted).toBe(0);
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("sweepInsiderTrades — quality guards (task 25-a)", () => {
  test("person === company → row DROPPED with an honest rejected count (the live Happiest Minds bug)", async () => {
    searchHits = [
      {
        url: "https://bseindia.com/q1",
        name: "Happiest Minds promoter sells shares worth Rs 5 crore",
        snippet: "SAST disclosure filed with the exchange",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];

    llmContent = JSON.stringify([
      { idx: 0, company: "Happiest Minds", person: "Happiest Minds", role: "Other", type: "SELL", valueCrore: 5, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.rejected).toBe(1);
    expect(res.persisted).toBe(0);
    expect(sastRows).toHaveLength(0);
    expect(annRows).toHaveLength(0);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("company-in-person + person-in-company → fields SWAPPED back, row kept", async () => {
    searchHits = [
      {
        url: "https://bseindia.com/q2",
        name: "Ashok Soota sold shares of Happiest Minds Technologies Ltd worth Rs 12 crore",
        snippet: "promoter SAST disclosure",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];

    llmContent = JSON.stringify([
      { idx: 0, company: "Ashok Soota", person: "Happiest Minds Technologies Ltd", role: "Promoter", type: "SELL", valueCrore: 12, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.rejected).toBe(0);
    expect(res.persisted).toBe(1);
    expect(sastRows[0].person).toBe("Ashok Soota");
    expect(sastRows[0].companyName).toBe("Happiest Minds Technologies Ltd");
    expect(sastRows[0].role).toBe("Other");
    expect(sastRows[0].type).toBe("SELL");
    expect(sastRows[0].valueCr).toBe(12);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("news-fragment company name ('Man Infraconstruction Share Price Jumps After') → DROPPED", async () => {
    searchHits = [
      {
        url: "https://x.com/q3",
        name: "Man Infraconstruction Share Price Jumps After promoter bought stake",
        snippet: "promoter buying shares",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Man Infraconstruction Share Price Jumps After", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: null, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.rejected).toBe(1);
    expect(res.persisted).toBe(0);
    expect(sastRows).toHaveLength(0);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("headline-descriptor company name ('The') → DROPPED, never written", async () => {
    searchHits = [
      {
        url: "https://x.com/q4",
        name: "The promoter of a smallcap bought shares worth Rs 3 crore",
        snippet: "promoter buying shares",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "The", person: "Ramesh Kumar", role: "Promoter", type: "BUY", valueCrore: 3, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.rejected).toBe(1);
    expect(sastRows).toHaveLength(0);
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("sweepInsiderTrades — regex fallback path", () => {
  test("LLM down → pure parsers still build the row", async () => {
    searchHits = [
      {
        url: "https://nseindia.com/f3",
        name: "Mr. Rajiv Singh bought 12.5 lakh shares of Delta Corp worth ₹10 crore",
        snippet: "promoter acquisition disclosed",
        host_name: "nseindia.com",
        date: RECENT,
      },
    ];
    llmContent = null;
    const res = await sweepInsiderTrades({ force: true });
    expect(res.llm).toBe("fallback");
    expect(res.persisted).toBe(1);
    expect(sastRows[0].person).toBe("Rajiv Singh");
    expect(sastRows[0].type).toBe("BUY");
    expect(sastRows[0].valueCr).toBe(10);
    expect(sastRows[0].sharesLakh).toBe(12.5);
    expect(sastRows[0].ticker).toBe("DELTA");
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("sweepInsiderTrades — rate limit + single-flight", () => {
  test("immediate re-sweep without force → rate-limited (honest result, no searches)", async () => {
    await sweepInsiderTrades({ force: true });
    const res = await sweepInsiderTrades();
    expect(res.llm).toBe("skipped");
    expect(res.error).toContain("rate-limited");
    expect(res.searches).toBe(0);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("force bypasses the rate limit", async () => {
    await sweepInsiderTrades({ force: true });
    const res = await sweepInsiderTrades({ force: true });
    expect(res.llm).not.toBe("skipped");
  }, SWEEP_TEST_TIMEOUT_MS);

  test("getLastSweepMs moves after a sweep; schedule reports it", async () => {
    const before = getLastSweepMs();
    await sweepInsiderTrades({ force: true });
    expect(getLastSweepMs()).toBeGreaterThanOrEqual(before);
    const schedule = getInsiderSchedule();
    expect(schedule.rateLimitMs).toBe(INSIDER_SWEEP_MIN_INTERVAL_MS);
    expect(schedule.dailyPass).toContain("18:45 IST");
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("getInsiderState — filters, stats, net scores", () => {
  beforeEach(async () => {
    searchHits = [
      {
        url: "https://bseindia.com/b1",
        name: "Promoter Rajiv Singh bought 2 lakh shares of Delta Corp worth Rs 10 crore",
        snippet: "SAST disclosure",
        host_name: "bseindia.com",
        date: RECENT,
      },
      {
        url: "https://bseindia.com/b2",
        name: "Promoter Rajiv Singh sold 1 lakh shares of Delta Corp worth Rs 5 crore",
        snippet: "SAST disclosure",
        host_name: "bseindia.com",
        date: RECENT,
      },
      {
        url: "https://bseindia.com/b3",
        name: "Director Anil Rao bought shares of KPIT Technologies worth Rs 8 crore",
        snippet: "insider buying at KPIT",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 10, sharesLakh: 2 },
      { idx: 1, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "SELL", valueCrore: 5, sharesLakh: 1 },
      { idx: 2, company: "KPIT Technologies", person: "Anil Rao", role: "Director", type: "BUY", valueCrore: 8, sharesLakh: null },
    ]);
    await sweepInsiderTrades({ force: true });
  }, SWEEP_TEST_TIMEOUT_MS);

  test("full state: trades, stats, per-company net scores", async () => {
    const state = await getInsiderState({ days: 90, ticker: null, type: null, search: null, sort: "date", limit: 250 });
    expect(state.trades).toHaveLength(3);
    expect(state.stats.total).toBe(3);
    expect(state.stats.buys).toBe(2);
    expect(state.stats.sells).toBe(1);
    expect(state.stats.netValueCr).toBe(13);
    expect(state.stats.last7d).toBe(3);

    const delta = state.netScores.find((n) => n.ticker === "DELTA");
    expect(delta).toBeDefined();
    expect(delta!.buys).toBe(1);
    expect(delta!.sells).toBe(1);
    expect(delta!.label).toBe("NET BUYING");
    expect(delta!.score).toBe(30);

    expect(delta!.seniorityScore).toBe(30);
    expect(delta!.seniorityLabel).toBe("SENIORITY-WEIGHTED NET BUYING");
    expect(delta!.seniorityWhy).toContain("Promoter 1.0 / Director 0.75 / Officer 0.5 / Other 0.25");
    const kpit = state.netScores.find((n) => n.ticker === "KPIT");
    expect(kpit!.score).toBeGreaterThan(0);

    expect(kpit!.seniorityScore).toBe(100);
    expect(kpit!.seniorityLabel).toBe("STRONG SENIORITY-WEIGHTED BUYING");

    const deltaRow = state.trades.find((t) => t.ticker === "DELTA" && t.type === "BUY");
    expect(deltaRow!.significance).toBe("MATERIAL");
    expect(state.sweepStale).toBe(false);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("ticker + type filters narrow the window", async () => {
    const sells = await getInsiderState({ days: 90, ticker: "DELTA", type: "SELL", search: null, sort: "date", limit: 250 });
    expect(sells.trades).toHaveLength(1);
    expect(sells.trades[0].type).toBe("SELL");
    expect(sells.stats.total).toBe(1);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("search matches person names", async () => {
    const state = await getInsiderState({ days: 90, ticker: null, type: null, search: "Anil", sort: "date", limit: 250 });
    expect(state.trades).toHaveLength(1);
    expect(state.trades[0].person).toBe("Anil Rao");
  }, SWEEP_TEST_TIMEOUT_MS);

  test("value sort: biggest ₹ first, nulls last", async () => {
    searchHits.push({
      url: "https://bseindia.com/b4",
      name: "Promoter of Unlisted Co bought shares",
      snippet: "promoter buying shares",
      host_name: "bseindia.com",
      date: RECENT,
    });
    llmContent = JSON.stringify([
      { idx: 3, company: "Unlisted Co", person: "X Y", role: "Promoter", type: "BUY", valueCrore: null, sharesLakh: null },
    ]);
    await sweepInsiderTrades({ force: true });
    const state = await getInsiderState({ days: 90, ticker: null, type: null, search: null, sort: "value", limit: 250 });
    const values = state.trades.map((t) => t.valueCr);
    expect(values[0]).toBe(10);
    expect(values[values.length - 1]).toBeNull();
  }, SWEEP_TEST_TIMEOUT_MS);

  test("net scores cap at 20 entries", async () => {
    const state = await getInsiderState({ days: 90, ticker: null, type: null, search: null, sort: "date", limit: 250 });
    expect(state.netScores.length).toBeLessThanOrEqual(20);
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("sweepInsiderTrades — the owner's 3-year history window (Task 17 #20 order 2026-10-03 → widened 2026-10-12 old-data order)", () => {
  const DAY = 86_400_000;
  const HEADLINE = "Promoter Rajiv Singh bought 2 lakh shares of Delta Corp worth Rs 10 crore";

  test("search windows: primary angles at 90 days, core (non-site:) angles re-run at the FULL 1095-day owner window (3 years — the 2026-10-12 old-data order)", async () => {

    searchHits = [];
    llmContent = "[]";
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.searches).toBe(searchArgs.length);
    expect(res.searches).toBeGreaterThan(0);
    for (const a of searchArgs) {
      expect(a.num).toBe(10);
    }

    const recencies = new Set(searchArgs.map((a) => a.recency_days));
    expect(recencies.has(90)).toBe(true);
    expect(recencies.has(1095)).toBe(true);
    expect(recencies.size).toBe(2);

    for (const a of searchArgs) {
      if (a.recency_days === 1095) expect(a.query.includes("site:")).toBe(false);
      if (a.query.includes("site:")) expect(a.recency_days).toBe(90);
    }
  }, SWEEP_TEST_TIMEOUT_MS);

  test("hit dated 300 days ago → ACCEPTED: the trade persists with its true article date (< 1095 — the 3-year window)", async () => {
    const hitMs = Date.now() - 300 * DAY;
    searchHits = [
      { url: "https://bseindia.com/old-trade", name: HEADLINE, snippet: "SAST disclosure filed with the exchange", host_name: "bseindia.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 10, sharesLakh: 2 },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.persisted).toBe(1);
    expect(sastRows).toHaveLength(1);

    expect(sastRows[0].dateKey).toBe(istDateKey(hitMs));
    expect(sastRows[0].occurredAt.getTime()).toBe(hitMs);
    expect(sastRows[0].person).toBe("Rajiv Singh");
    expect(sastRows[0].valueCr).toBe(10);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("hit dated 1200 days ago → date REJECTED (> 1095): the trade is WITHHELD, never stamped with the import date (a wrong date is wrong data — owner order 2026-12-02)", async () => {
    const hitMs = Date.now() - 1200 * DAY;
    searchHits = [
      { url: "https://bseindia.com/ancient-trade", name: HEADLINE, snippet: "SAST disclosure filed with the exchange", host_name: "bseindia.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 10, sharesLakh: 2 },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);

    expect(res.persisted).toBe(0);
    expect(sastRows).toHaveLength(0);

    expect(verificationRows.length).toBeGreaterThanOrEqual(1);
    const dateReject = verificationRows.find((v) => v.verdict === "REJECTED");
    expect(dateReject).toBeTruthy();
    expect(String(dateReject?.reason)).toContain("WITHHELD");
  }, SWEEP_TEST_TIMEOUT_MS);
});

describe("sweepInsiderTrades — v1.7.7 post-resolution swap + non-trade filter + stored-row heal", () => {
  test("POST-RESOLUTION SWAP: a person-shaped company + resolvable person in the fields is swapped back (live Milind-Padole class)", async () => {

    searchHits = [
      {
        url: "https://tradebrains.in/f10",
        name: "2 Stocks jump after promoter and other investors bought & sold — SAST disclosures",
        snippet: "Milind Manohar Padole dealt in Affordable Robotic shares; SAST disclosure filed",
        host_name: "tradebrains.in",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Milind Manohar Padole", person: "Affordable Robotic", role: "Other", type: "SELL", valueCrore: null, sharesLakh: 1.6 },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.ok).toBe(true);
    expect(res.persisted).toBe(1);
    expect(sastRows).toHaveLength(1);
    expect(sastRows[0].companyName).toBe("Affordable Robotic");
    expect(sastRows[0].person).toBe("Milind Manohar Padole");
    expect(sastRows[0].ticker).toBe("AFFORDABLE");
    expect(sastRows[0].role).toBe("Promoter");
    expect(sastRows[0].type).toBe("SELL");
    expect(sastRows[0].marketCapCr).toBe(3_500);
    expect(res.unresolved).toBe(0);

    expect(annRows).toHaveLength(1);
    expect(annRows[0].ticker).toBe("AFFORDABLE");
  }, SWEEP_TEST_TIMEOUT_MS);

  test("NON-TRADE FILTER: a SEBI-fine headline never enters the pipeline (no candidates)", async () => {

    searchHits = [
      {
        url: "https://pgurus.com/f11",
        name: "SEBI imposes Rs.27 crores fine on NDTV promoter for violation of insider trading norms",
        snippet: "he had sold shares without making the requisite disclosure — disgorgement and penalty ordered",
        host_name: "pgurus.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "NDTV", person: "Prannoy Roy", role: "Promoter", type: "SELL", valueCrore: 27, sharesLakh: null },
    ]);
    const res = await sweepInsiderTrades({ force: true });
    expect(res.candidates).toBe(0);
    expect(res.persisted).toBe(0);
    expect(sastRows).toHaveLength(0);
  }, SWEEP_TEST_TIMEOUT_MS);

  test("STORED-ROW HEAL: reResolveUnresolvedSastTrades fills a NULL ticker from the current index", async () => {

    sastRows.push({
      id: "st-heal-1",
      ticker: null,
      companyName: "Delta Corp",
      person: "Rajiv Singh",
      role: "Promoter",
      type: "BUY",
      valueCr: 10,
      sharesLakh: 2,
      dateKey: "2026-10-01",
      occurredAt: new Date(),
      title: "stored during the thin-index window",
      sourceUrl: "https://bseindia.com/h1",
      source: "z-ai web search (test)",
      sector: null,
      marketCapCr: null,
      createdAt: new Date(),
    } as SastRow);
    const healed = await reResolveUnresolvedSastTrades();
    expect(healed).toBe(1);
    expect(sastRows[0].ticker).toBe("DELTA");
    expect(sastRows[0].sector).toBe("Consumer");
    expect(sastRows[0].marketCapCr).toBe(4_000);

    sastRows.push({
      id: "st-heal-2",
      ticker: null,
      companyName: "Tiny Pvt Co",
      person: "Some Director",
      role: "Director",
      type: "SELL",
      valueCr: null,
      sharesLakh: null,
      dateKey: "2026-10-01",
      occurredAt: new Date(),
      title: "genuinely unresolvable",
      sourceUrl: null,
      source: "z-ai web search (test)",
      sector: null,
      marketCapCr: null,
      createdAt: new Date(),
    } as SastRow);
    const healed2 = await reResolveUnresolvedSastTrades();
    expect(healed2).toBe(0);
    expect(sastRows[1].ticker).toBeNull();
  }, SWEEP_TEST_TIMEOUT_MS);
});
