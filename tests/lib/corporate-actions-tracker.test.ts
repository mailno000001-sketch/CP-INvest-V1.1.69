import { beforeEach, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "../../src/lib/engine/order-tracking";

interface CaRow {
  id: string;
  ticker: string | null;
  companyName: string;
  kind: string;
  dateKey: string;
  occurredAt: Date;
  valueCr: number | null;
  ratio: string | null;
  title: string;
  snippet: string | null;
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

const caRows: CaRow[] = [];
const annRows: AnnRow[] = [];
const verificationRows: Array<Record<string, unknown>> = [];
let caSeq = 0;
let annSeq = 0;

const liveIndex = [
  { ticker: "TCS", name: "Tata Consultancy Services Ltd", sector: "IT", marketCapCr: 1_400_000 },
  { ticker: "KALYANKJIL", name: "Kalyan Jewellers India Ltd", sector: "Consumer", marketCapCr: 60_000 },
];

const liveMcapOverrides = new Map<string, number | null>();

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
  corporateActionRow: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; select?: unknown }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...caRows];
      if (where.dateKey && typeof where.dateKey === "object") {
        const gte = (where.dateKey as { gte?: string }).gte;
        if (gte) rows = rows.filter((r) => r.dateKey >= gte);
      }
      if (where.ticker) rows = rows.filter((r) => r.ticker === where.ticker);
      if (where.kind) rows = rows.filter((r) => r.kind === where.kind);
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
    findFirst: async () => (caRows.length ? { createdAt: caRows[caRows.length - 1].createdAt } : null),
    createMany: async ({ data }: { data: Omit<CaRow, "id" | "createdAt">[] }) => {
      for (const d of data) {
        caRows.push({ ...d, id: `ca-${++caSeq}`, createdAt: new Date() } as CaRow);
      }
      return { count: data.length };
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
    findMany: async (args?: { where?: { ticker?: { in?: string[] } }; select?: unknown }) => {
      const want = args?.where?.ticker?.in;
      if (want) {

        return want
          .map((t) => {
            const base = liveIndex.find((l) => l.ticker === t);
            if (!base) return null;
            const mcap = liveMcapOverrides.has(t) ? liveMcapOverrides.get(t) : base.marketCapCr;
            return { ticker: t, marketCapCr: mcap ?? null };
          })
          .filter((x): x is { ticker: string; marketCapCr: number | null } => x != null);
      }
      return liveIndex.map((l) => ({ ...l, type: "stock" }));
    },
  },
  company: {
    findMany: async () => [],
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=corporate-actions-tracker-test"
);
let exchangeFeedRows: Array<{ title: string; date: string | null; url: string | null; category: string | null; scripCode: string | null; source: "bse-announcements" }> | null = null;
const exchangeFeedsFactory = () => ({
  ...realExchangeFeeds,
  tryExchangeAnnouncements: async () =>
    exchangeFeedRows == null
      ? { bse: null, note: "BSE direct feed unreachable (mocked off) · NSE direct feed: not attempted" }
      : { bse: exchangeFeedRows, note: `BSE direct feed: ${exchangeFeedRows.length} rows · NSE direct feed: not attempted` },
});
mock.module("@/lib/market-data/exchange-feeds", exchangeFeedsFactory);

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

const zAiSdkFactory = () => ({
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
});
mock.module("z-ai-web-dev-sdk", zAiSdkFactory);

const universalForThisSuite = (await import(
  require.resolve("@/lib/ai/universal") + "?iso=corporate-actions-tracker-universal-bind"
)) as typeof import("../../src/lib/ai/universal");
const universalFactory = () => ({
  ...universalForThisSuite,

  sdkWebSearch: async (
    query: string,
    num = 8,
    recencyDays?: number,
    _opts?: { tag?: string; propagateNotConfigured?: boolean },
  ): Promise<Hit[]> => {
    searchArgs.push({ query, num, ...(recencyDays ? { recency_days: recencyDays } : {}) });
    return searchHits.map((h) => ({ ...h }));
  },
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

const SERVICE_PATH = require.resolve("../../src/lib/market-data/corporate-actions-tracker");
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

const freshResolver = (await import(RESOLVER_PATH + "?iso=corporate-actions-tracker-resolver")) as typeof import("../../src/lib/market-data/company-resolver");
freshResolver.resetResolverCacheForTests();
mock.module(RESOLVER_PATH, () => ({ ...freshResolver }));
mock.module("@/lib/market-data/company-resolver", () => ({ ...freshResolver }));

const VS_PATH = require.resolve("../../src/lib/market-data/verification-service");
const AM_PATH = require.resolve("../../src/lib/market-data/announcement-mirror");
const HB_PATH = require.resolve("../../src/lib/market-data/history-backfill");
const freshVS = (await import(VS_PATH + "?iso=corporate-actions-tracker-vs")) as typeof import("../../src/lib/market-data/verification-service");
const freshAM = (await import(AM_PATH + "?iso=corporate-actions-tracker-am")) as typeof import("../../src/lib/market-data/announcement-mirror");
const freshHB = (await import(HB_PATH + "?iso=corporate-actions-tracker-hb")) as typeof import("../../src/lib/market-data/history-backfill");
mock.module(VS_PATH, () => ({ ...freshVS }));
mock.module("@/lib/market-data/verification-service", () => ({ ...freshVS }));
mock.module(AM_PATH, () => ({ ...freshAM }));
mock.module("@/lib/market-data/announcement-mirror", () => ({ ...freshAM }));
mock.module(HB_PATH, () => ({ ...freshHB }));
mock.module("@/lib/market-data/history-backfill", () => ({ ...freshHB }));

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);
mock.module("@/lib/market-data/exchange-feeds", exchangeFeedsFactory);
mock.module("z-ai-web-dev-sdk", zAiSdkFactory);

const {
  sweepCorporateActions,
  getCorporateActionsState,
  getCorporateActionsSchedule,
  CA_SWEEP_MIN_INTERVAL_MS,
  getLastSweepMs,
  SWEEP_QUERIES,
} = (await import(SERVICE_PATH + "?iso=corporate-actions-tracker-test")) as typeof import("../../src/lib/market-data/corporate-actions-tracker");

const RECENT = new Date().toISOString();

const realNseCorpActions = await import(
  require.resolve("@/lib/market-data/nse-corp-actions") + "?iso=corporate-actions-tracker-test-nca"
);
const nseCorpActionsOff = () => ({
  ...realNseCorpActions,
  fetchNseCorpActionsDirect: async () => ({
    ok: false,
    rowsSeen: 0,
    rowsWritten: 0,
    note: "NSE corp-actions CSV leg: mocked off in this suite (the search battery is the sweep under test)",
  }),
});

beforeEach(() => {
  caRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  caSeq = 0;
  annSeq = 0;
  searchHits = [];
  exchangeFeedRows = null;
  llmContent = null;
  _llmCalls = 0;
  searchArgs.length = 0;
  liveMcapOverrides.clear();

  mock.module("@/lib/market-data/nse-corp-actions", nseCorpActionsOff);
  mock.module(require.resolve("@/lib/market-data/nse-corp-actions"), nseCorpActionsOff);
});

describe("sweepCorporateActions — LLM extraction path", () => {

  const T = 60_000;
  test("persists actions + mirrors announcements for resolved tickers", async () => {

    searchHits = [
      {
        url: "https://bseindia.com/a1",
        name: "Tata Consultancy Services board approves Rs 16,000 crore buyback",
        snippet: "Tata Consultancy Services board approved a share buyback",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.persisted).toBe(1);
    expect(res.announcements).toBe(1);
    expect(caRows).toHaveLength(1);
    expect(caRows[0].ticker).toBe("TCS");
    expect(caRows[0].kind).toBe("BUYBACK");
    expect(caRows[0].valueCr).toBe(16000);
    expect(verificationRows).toHaveLength(0);
    expect(annRows).toHaveLength(1);
    expect(annRows[0].category).toBe("corporate-action");
    expect(annRows[0].ticker).toBe("TCS");
    expect(annRows[0].snippet).toContain("BUYBACK");
  }, T);

  test("v4.15 LIVE-FIRST: the BSE feed runs BEFORE the searches — a feed row duplicated by a search keeps the live-feed label (URL-dedupe, feed-first)", async () => {

    exchangeFeedRows = [
      {
        title: "Tata Consultancy Services board approves Rs 16,000 crore buyback",
        date: RECENT,
        url: "https://bseindia.com/xml-live/a1",
        category: "board meeting",
        scripCode: "532540",
        source: "bse-announcements",
      },
    ];
    searchHits = [
      {

        url: "https://bseindia.com/xml-live/a1",
        name: "Tata Consultancy Services board approves Rs 16,000 crore buyback",
        snippet: "Tata Consultancy Services board approved a share buyback",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.ok).toBe(true);
    expect(res.exchangeFeed).toContain("BSE direct feed: 1 rows");
    expect(res.persisted).toBe(1);
    expect(caRows).toHaveLength(1);
    expect(caRows[0].ticker).toBe("TCS");
    expect(caRows[0].kind).toBe("BUYBACK");

    expect(caRows[0].source).toBe("BSE announcements (live feed)");
    expect(caRows[0].sourceUrl).toBe("https://bseindia.com/xml-live/a1");
    expect(caRows[0].valueCr).toBe(16000);
  }, T);

  test("v4.14 RULE-11 VALUE GATE: an LLM ₹-crore value NOT written in the source text is nulled (action kept) + REJECTED logged", async () => {

    searchHits = [
      {
        url: "https://bseindia.com/v1",
        name: "Tata Consultancy Services board approves Rs 150 crore buyback",
        snippet: "Tata Consultancy Services board approved a share buyback",
        host_name: "bseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 900, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.ok).toBe(true);
    expect(res.persisted).toBe(1);
    expect(caRows).toHaveLength(1);

    expect(caRows[0].valueCr).toBe(150);
    expect(caRows[0].ticker).toBe("TCS");
    expect(caRows[0].kind).toBe("BUYBACK");

    expect(res.rejected).toBe(1);

    expect(verificationRows).toHaveLength(1);
    expect(verificationRows[0].entityKind).toBe("corporate-action");
    expect(verificationRows[0].verdict).toBe("REJECTED");
    expect(verificationRows[0].field).toBe("valueCr");
    expect(String(verificationRows[0].reason)).toContain("900");
    expect(String(verificationRows[0].reason)).toContain("NOT implemented");
  }, T);

  test("unresolved company → NULL ticker, row still persisted, no mirror", async () => {
    searchHits = [
      {
        url: "https://x.com/a2",
        name: "Obscure Microcap board announces bonus issue 1:2",
        snippet: "bonus issue announced",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Obscure Microcap", kind: "BONUS", valueCrore: null, ratio: "1:2" },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.unresolved).toBe(1);
    expect(caRows[0].ticker).toBeNull();
    expect(annRows).toHaveLength(0);
  }, T);

  test("all-suffix descriptor ('India Inc') is DROPPED — never a company (v4.6 hardening of the live-sweep bug pin)", async () => {

    searchHits = [
      {
        url: "https://facebook.com/a9",
        name: "India Inc is on a buyback spree since April",
        snippet: "buybacks announced across corporate India this fiscal",
        host_name: "facebook.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "India Inc", kind: "BUYBACK", valueCrore: 2500, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.rejected).toBe(1);
    expect(res.unresolved).toBe(0);
    expect(caRows).toHaveLength(0);
    expect(annRows).toHaveLength(0);
  }, T);

  test("single-word ticker-as-name ('TCS') resolves via the direct ticker lookup", async () => {

    searchHits = [
      {
        url: "https://x.com/a10",
        name: "TCS board approves buyback",
        snippet: "TCS announced a share buyback",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "TCS", kind: "BUYBACK", valueCrore: null, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.unresolved).toBe(0);
    expect(caRows[0].ticker).toBe("TCS");
    expect(caRows[0].marketCapCr).toBe(1_400_000);
    expect(annRows).toHaveLength(1);
  }, T);

  test("pre-filter drops non-action items (no candidates → nothing persisted)", async () => {
    searchHits = [
      { url: "https://x.com/o1", name: "KPIT bags ₹250 crore order from Bosch", snippet: "order win", host_name: "x.com", date: RECENT },
    ];
    llmContent = "[]";
    const res = await sweepCorporateActions({ force: true });
    expect(res.candidates).toBe(0);
    expect(res.persisted).toBe(0);
  }, T);
});

describe("sweepCorporateActions — quality guards + task 25-a kinds (ratio timestamp, fragment names, delisting)", () => {
  const T = 60_000;
  test("timestamp-shaped ratio ('10:36' + IST in the text) → ratio NULLED, row kept (the live Cairn bug)", async () => {
    searchHits = [
      {
        url: "https://x.com/t1",
        name: "Cairn board meeting at 10:36 IST approves buyback",
        snippet: "buyback considered at the board meeting",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Cairn", kind: "BUYBACK", valueCrore: null, ratio: "10:36" },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.llm).toBe("used");
    expect(res.rejected).toBe(0);
    expect(res.persisted).toBe(1);
    expect(caRows).toHaveLength(1);
    expect(caRows[0].kind).toBe("BUYBACK");
    expect(caRows[0].ratio).toBeNull();
    expect(res.exchangeFeed).toContain("BSE direct feed unreachable");
  }, T);

  test("news-fragment company ('The' and '… Share Price Jumps After') → DROPPED with an honest rejected count (live bugs)", async () => {
    searchHits = [
      {
        url: "https://x.com/t2",
        name: "The board approved a stock split 5:1",
        snippet: "stock split approved",
        host_name: "x.com",
        date: RECENT,
      },
      {
        url: "https://x.com/t3",
        name: "Man Infraconstruction Share Price Jumps After buyback approval",
        snippet: "buyback approved",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "The", kind: "SPLIT", valueCrore: null, ratio: "5:1" },
      { idx: 1, company: "Man Infraconstruction Share Price Jumps After", kind: "BUYBACK", valueCrore: 5015, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.rejected).toBe(2);
    expect(res.persisted).toBe(0);
    expect(caRows).toHaveLength(0);
    expect(annRows).toHaveLength(0);
  }, T);

  test("task 25-a kind: DELISTING announcement persists, reads back and impacts honestly", async () => {
    searchHits = [
      {
        url: "https://x.com/t4",
        name: "Voluntary delisting: company board approves delist proposal",
        snippet: "delisting from the exchanges announced",
        host_name: "x.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Kalyan Jewellers", kind: "DELISTING", valueCrore: null, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.rejected).toBe(0);
    expect(res.persisted).toBe(1);
    expect(caRows[0].kind).toBe("DELISTING");
    expect(caRows[0].ticker).toBe("KALYANKJIL");
    const state = await getCorporateActionsState({ days: 90, kind: null, ticker: null, search: null, limit: 250 });
    expect(state.actions[0].kind).toBe("DELISTING");
    expect(state.actions[0].impact.significance).toBe("NOTABLE");
    expect(state.actions[0].impact.note).toContain("EXIT route");
  }, T);
});

describe("sweepCorporateActions — regex fallback path", () => {
  const T = 30_000;
  test("LLM down → pure parsers still build the row (kind, ratio, value)", async () => {
    searchHits = [
      {
        url: "https://nseindia.com/a3",
        name: "Kalyan Jewellers board approves sub-division of shares 1:5",
        snippet: "stock split announced — face value subdivision",
        host_name: "nseindia.com",
        date: RECENT,
      },
    ];
    llmContent = null;
    const res = await sweepCorporateActions({ force: true });
    expect(res.llm).toBe("fallback");
    expect(res.persisted).toBe(1);
    expect(caRows[0].kind).toBe("SPLIT");
    expect(caRows[0].ratio).toBe("1:5");
    expect(caRows[0].valueCr).toBeNull();
    expect(caRows[0].ticker).toBe("KALYANKJIL");
  }, T);
});

describe("sweepCorporateActions — rate limit + single-flight", () => {
  const T = 60_000;
  test("immediate re-sweep without force → rate-limited (honest result, no searches)", async () => {
    await sweepCorporateActions({ force: true });
    const res = await sweepCorporateActions();
    expect(res.llm).toBe("skipped");
    expect(res.error).toContain("rate-limited");
    expect(res.searches).toBe(0);
  }, T);

  test("force bypasses the rate limit", async () => {
    await sweepCorporateActions({ force: true });
    const res = await sweepCorporateActions({ force: true });
    expect(res.llm).not.toBe("skipped");
  }, T);

  test("getLastSweepMs moves after a sweep; schedule reports it", async () => {
    const before = getLastSweepMs();
    await sweepCorporateActions({ force: true });
    expect(getLastSweepMs()).toBeGreaterThanOrEqual(before);
    const schedule = getCorporateActionsSchedule();
    expect(schedule.rateLimitMs).toBe(CA_SWEEP_MIN_INTERVAL_MS);
    expect(schedule.dailyPass).toContain("18:45 IST");
  }, T);
});

describe("getCorporateActionsState — filters, stats, impact notes", () => {
  const T = 30_000;
  beforeEach(async () => {
    searchHits = [
      {
        url: "https://bseindia.com/b1",
        name: "Tata Consultancy Services board approves Rs 16,000-crore buyback",
        snippet: "buyback approved",
        host_name: "bseindia.com",
        date: RECENT,
      },
      {
        url: "https://bseindia.com/b2",
        name: "Tata Consultancy Services declares dividend of Rs 25 per share",
        snippet: "dividend declared by the board",
        host_name: "bseindia.com",
        date: RECENT,
      },
      {
        url: "https://nseindia.com/b3",
        name: "Kalyan Jewellers board approves sub-division of shares 1:5",
        snippet: "stock split announced",
        host_name: "nseindia.com",
        date: RECENT,
      },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
      { idx: 1, company: "Tata Consultancy Services", kind: "DIVIDEND", valueCrore: null, ratio: null },
      { idx: 2, company: "Kalyan Jewellers", kind: "SPLIT", valueCrore: null, ratio: "1:5" },
    ]);
    await sweepCorporateActions({ force: true });
  }, T);

  test("full state: actions, stats by kind, staleness fresh", async () => {
    const state = await getCorporateActionsState({ days: 90, kind: null, ticker: null, search: null, limit: 250 });
    expect(state.actions).toHaveLength(3);
    expect(state.stats.total).toBe(3);
    expect(state.stats.byKind).toEqual({ BUYBACK: 1, DIVIDEND: 1, SPLIT: 1 });
    expect(state.stats.last7d).toBe(3);
    expect(state.sweepStale).toBe(false);
  }, T);

  test("impact note: big buyback vs mcap → MATERIAL with the % quoted", async () => {
    const state = await getCorporateActionsState({ days: 90, kind: "BUYBACK", ticker: null, search: null, limit: 250 });
    expect(state.actions).toHaveLength(1);
    const a = state.actions[0];
    expect(a.impact.significance).toBe("MATERIAL");
    expect(a.impact.note).toContain("1.14");
  }, T);

  test("impact note prefers the FRESHEST live m-cap over capture m-cap", async () => {
    liveMcapOverrides.set("TCS", 900_000);
    const state = await getCorporateActionsState({ days: 90, kind: "BUYBACK", ticker: null, search: null, limit: 250 });
    expect(state.actions[0].marketCapCr).toBe(900_000);
    expect(state.actions[0].impact.significance).toBe("MATERIAL");
    liveMcapOverrides.clear();
  }, T);

  test("impact note: split is always COSMETIC (capital-structure action)", async () => {
    const state = await getCorporateActionsState({ days: 90, kind: "SPLIT", ticker: null, search: null, limit: 250 });
    expect(state.actions[0].impact.significance).toBe("COSMETIC");
    expect(state.actions[0].impact.note).toContain("face value");
  }, T);

  test("kind + ticker filters narrow the window", async () => {
    const tcs = await getCorporateActionsState({ days: 90, kind: null, ticker: "TCS", search: null, limit: 250 });
    expect(tcs.actions).toHaveLength(2);
    const divs = await getCorporateActionsState({ days: 90, kind: "DIVIDEND", ticker: "TCS", search: null, limit: 250 });
    expect(divs.actions).toHaveLength(1);
    expect(divs.actions[0].kind).toBe("DIVIDEND");
    expect(divs.stats.total).toBe(1);
  }, T);

  test("search matches company names", async () => {
    const state = await getCorporateActionsState({ days: 90, kind: null, ticker: null, search: "Kalyan", limit: 250 });
    expect(state.actions).toHaveLength(1);
    expect(state.actions[0].ticker).toBe("KALYANKJIL");
  }, T);
});

describe("SWEEP_QUERIES battery — the v4.15.1 restored full set", () => {
  test("the NSE buyback angle the v4.15 reorder dropped is present", () => {

    expect(SWEEP_QUERIES).toContain("site:nseindia.com corporate action buyback bonus split dividend");
  });

  test("no angle is duplicated and the exchange disclosures lead the battery", () => {
    const unique = new Set(SWEEP_QUERIES);
    expect(unique.size).toBe(SWEEP_QUERIES.length);

    expect(SWEEP_QUERIES.slice(0, 4).every((q) => q.startsWith("site:bseindia.com") || q.startsWith("site:nseindia.com"))).toBe(true);
  });
});

describe("sweepCorporateActions — the owner's 3-year history window (Task 17 #21 order 2026-10-03 → widened 2026-10-12 old-data order)", () => {
  const DAY = 86_400_000;
  const HEADLINE = "Tata Consultancy Services board approves Rs 16,000 crore buyback";

  const T = 60_000;

  test("search windows: primary angles at 90 days, core (non-site:) angles re-run at the FULL 1095-day owner window (3 years — the 2026-10-12 old-data order)", async () => {

    searchHits = [];
    llmContent = "[]";
    const res = await sweepCorporateActions({ force: true });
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
  }, T);

  test("hit dated 700 days ago → ACCEPTED: the action persists with its true article date (< 1095 — the 3-year window)", async () => {
    const hitMs = Date.now() - 700 * DAY;
    searchHits = [
      { url: "https://bseindia.com/old-buyback", name: HEADLINE, snippet: "Tata Consultancy Services board approved a share buyback", host_name: "bseindia.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.persisted).toBe(1);
    expect(caRows).toHaveLength(1);

    expect(caRows[0].dateKey).toBe(istDateKey(hitMs));
    expect(caRows[0].occurredAt.getTime()).toBe(hitMs);
    expect(caRows[0].kind).toBe("BUYBACK");
    expect(caRows[0].valueCr).toBe(16000);
  }, T);

  test("hit dated 1200 days ago → date REJECTED (> 1095): the action is WITHHELD, never stamped with the import date (a wrong date is wrong data — owner order 2026-12-02)", async () => {
    const hitMs = Date.now() - 1200 * DAY;
    searchHits = [
      { url: "https://bseindia.com/ancient-buyback", name: HEADLINE, snippet: "Tata Consultancy Services board approved a share buyback", host_name: "bseindia.com", date: new Date(hitMs).toISOString() },
    ];
    llmContent = JSON.stringify([
      { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
    ]);
    const res = await sweepCorporateActions({ force: true });
    expect(res.ok).toBe(true);

    expect(res.persisted).toBe(0);
    expect(caRows).toHaveLength(0);

    expect(verificationRows.length).toBeGreaterThanOrEqual(1);
    const dateReject = verificationRows.find((v) => v.verdict === "REJECTED");
    expect(dateReject).toBeTruthy();
    expect(String(dateReject?.reason)).toContain("WITHHELD");
  }, T);
});
