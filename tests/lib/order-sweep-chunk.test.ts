import { beforeEach, describe, expect, mock, test } from "bun:test";

interface WinRow {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  title: string;
  valueCr: number | null;
  [k: string]: unknown;
}

const winRows: WinRow[] = [];
const annRows: Array<Record<string, unknown>> = [];
const verificationRows: Array<Record<string, unknown>> = [];
let winSeq = 0;

const db = {
  orderWin: {

    findMany: async (args?: { where?: Record<string, unknown>; select?: unknown; take?: number }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...winRows] as Array<Record<string, unknown>>;
      if (where.importedAt && typeof where.importedAt === "object") {
        const gte = (where.importedAt as { gte?: Date }).gte;
        if (gte) rows = rows.filter((r) => new Date(r.createdAt as string) >= gte);
      }
      if (where.companyName && typeof where.companyName === "object") {
        const names = new Set((where.companyName as { in?: string[] }).in ?? []);
        rows = rows.filter((r) => names.has(r.companyName as string));
      }
      if (where.dateKey && typeof where.dateKey === "object") {
        const keys = new Set((where.dateKey as { in?: string[] }).in ?? []);
        rows = rows.filter((r) => keys.has(r.dateKey as string));
      }
      if (where.OR) {
        const clauses = where.OR as Array<Record<string, { contains?: string }>>;
        rows = rows.filter((r) => clauses.some((c) => String(r.title ?? "").includes(c.title?.contains ?? "\u0000")));
      }
      const select = (args?.select ?? {}) as Record<string, true>;
      const out = rows.map((r) => (Object.keys(select).length > 0 ? Object.fromEntries(Object.entries(r).filter(([k]) => k in select)) : r));
      return (args?.take != null ? out.slice(0, args.take) : out) as WinRow[];
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) winRows.push({ ...d, id: `w-${winSeq++}`, createdAt: new Date().toISOString() } as unknown as WinRow);
      return { count: data.length };
    },
    count: async () => winRows.length,
    update: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = winRows.find((r) => r.id === (args.where.id as string));
      if (row) Object.assign(row, args.data);
      return row as WinRow;
    },
  },
  announcement: {
    findMany: async (args?: { where?: Record<string, unknown>; take?: number }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...annRows] as Array<Record<string, unknown>>;
      if (where.category) rows = rows.filter((r) => r.category === where.category);
      if (where.occurredAt && typeof where.occurredAt === "object") {
        const gte = (where.occurredAt as { gte?: Date }).gte;
        if (gte) rows = rows.filter((r) => new Date(r.occurredAt as string) >= gte);
      }
      if (where.title && typeof where.title === "object") {
        const sw = (where.title as { startsWith?: string }).startsWith;
        if (sw) rows = rows.filter((r) => String(r.title ?? "").startsWith(sw));
      }
      return (args?.take != null ? rows.slice(0, args.take) : rows) as never[];
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) annRows.push({ ...d, id: `a-${annRows.length}` });
      return { count: data.length };
    },
    count: async () => annRows.length,
    deleteMany: async () => ({ count: 0 }),
  },
  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push(d);
      return { count: data.length };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      verificationRows.push(data);
      return data;
    },
    count: async () => verificationRows.length,
    deleteMany: async () => ({ count: 0 }),
  },
  company: {
    findMany: async () => [],
  },
  liveStock: {

    findMany: async () => [],
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=order-sweep-chunk-test"
);
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realExchangeFeeds,
  tryExchangeAnnouncements: async () => ({
    bse: null,
    note: "BSE direct feed unreachable (mocked off) · NSE direct feed: not attempted",
  }),
}));

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

let searchHits: Hit[] = [];
let llmQueue: string[] = [];
let llmCalls = 0;

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: {
        invoke: async (_fn: string, _args: unknown) => searchHits,
      },
      chat: {
        completions: {
          create: async () => {
            llmCalls++;
            const next = llmQueue.shift();
            if (next == null) throw new Error("LLM queue empty");
            return { choices: [{ message: { content: next } }] };
          },
        },
      },
    }),
  },
}));

const SERVICE_PATH = require.resolve("../../src/lib/market-data/order-tracker");
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [SERVICE_PATH, RESOLVER_PATH, CACHE_PATH, VERIFICATION_SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const UNIVERSAL_SPREAD = await import(
  require.resolve("@/lib/ai/universal") + "?iso=order-sweep-chunk-universal-spread"
);
const victimAiClient = async () => ({
  chat: {
    completions: {
      create: async () => {
        llmCalls++;
        const next = llmQueue.shift();
        if (next == null) throw new Error("LLM queue empty");
        return { choices: [{ message: { content: next } }] };
      },
    },
  },
  functions: {
    invoke: async (_fn: string, _args: unknown) => searchHits,
  },
});
const victimUniversalFactory = () => ({
  ...UNIVERSAL_SPREAD,
  aiClient: victimAiClient,
  sdkWebSearch: async (query: string, num = 8, recencyDays?: number): Promise<Hit[]> => {
    const args: { query: string; num: number; recency_days?: number } = { query, num };
    if (recencyDays) args.recency_days = recencyDays;
    const client = await victimAiClient();
    return (await client.functions.invoke("web_search", args)) as Hit[];
  },
});
mock.module(require.resolve("@/lib/ai/universal"), victimUniversalFactory);
mock.module("@/lib/ai/universal", victimUniversalFactory);

const { sweepOrderWins } = (await import(
  SERVICE_PATH + "?iso=order-sweep-chunk-test"
)) as typeof import("../../src/lib/market-data/order-tracker");

const RECENT = new Date(Date.now() - 3 * 86_400_000).toISOString();

beforeEach(() => {
  winRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  winSeq = 0;
  searchHits = [];
  llmQueue = [];
  llmCalls = 0;
});

describe("sweepOrderWins — v4.16.6 chunked extraction (no 24-candidate cap)", () => {

  const T = 60_000;

  test("30 fresh candidates → 2 LLM chunks (24+6) → rows from BOTH chunks persist; idx re-based onto the full batch", async () => {

    searchHits = Array.from({ length: 30 }, (_, i) => ({
      url: `https://news.example.com/order-${i}`,
      name: `Company${i} wins order worth Rs ${i + 1}00 crore`,
      snippet: `Company${i} secured the contract; the order is worth Rs ${i + 1}00 crore.`,
      host_name: "news.example.com",
      date: RECENT,
    }));

    llmQueue = [
      JSON.stringify([
        { idx: 0, company: "Company0", valueCrore: 100, client: null, executionMonths: null, announcedDate: null, completed: false },
        { idx: 23, company: "Company23", valueCrore: 2400, client: null, executionMonths: null, announcedDate: null, completed: false },
      ]),
      JSON.stringify([
        { idx: 0, company: "Company24", valueCrore: 2500, client: null, executionMonths: null, announcedDate: null, completed: false },
        { idx: 5, company: "Company29", valueCrore: 3000, client: null, executionMonths: null, announcedDate: null, completed: false },
      ]),
    ];

    const res = await sweepOrderWins({ force: true });

    expect(res.candidates).toBe(30);

    expect(llmCalls).toBe(2);
    expect(res.llm).toBe("used");

    expect(res.persisted).toBe(4);
    const names = winRows.map((r) => r.companyName).sort();
    expect(names).toEqual(["Company0", "Company23", "Company24", "Company29"]);

    expect(res.rejected).toBe(0);

    expect(winRows.every((r) => r.ticker === null)).toBe(true);

    const byName = new Map(winRows.map((r) => [r.companyName, r]));
    expect(byName.get("Company0")?.title).toContain("Company0 wins order worth Rs 100 crore");
    expect(byName.get("Company23")?.title).toContain("Company23 wins order worth Rs 2400 crore");
    expect(byName.get("Company24")?.title).toContain("Company24 wins order worth Rs 2500 crore");
    expect(byName.get("Company29")?.title).toContain("Company29 wins order worth Rs 3000 crore");
    expect(byName.get("Company24")?.valueCr).toBe(2500);
    expect(byName.get("Company29")?.valueCr).toBe(3000);
  }, T);

  test("a single chunk's worth of candidates (≤24) still makes exactly ONE LLM call (chunk shape unchanged below the chunk size)", async () => {
    searchHits = Array.from({ length: 5 }, (_, i) => ({
      url: `https://news.example.com/small-${i}`,
      name: `SmallCap${i} wins order worth Rs ${i + 1}0 crore`,
      snippet: `SmallCap${i} secured the order worth Rs ${i + 1}0 crore.`,
      host_name: "news.example.com",
      date: RECENT,
    }));
    llmQueue = [
      JSON.stringify([
        { idx: 2, company: "SmallCap2", valueCrore: 30, client: null, executionMonths: null, announcedDate: null, completed: false },
      ]),
    ];
    const res = await sweepOrderWins({ force: true });
    expect(res.candidates).toBe(5);
    expect(llmCalls).toBe(1);
    expect(res.persisted).toBe(1);
    expect(winRows[0].companyName).toBe("SmallCap2");
    expect(winRows[0].title).toContain("SmallCap2 wins order worth Rs 30 crore");
  }, T);
});
