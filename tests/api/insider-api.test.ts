import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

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

const sastRows: SastRow[] = [];
const annRows: Array<{ id: string; ticker: string; companyName: string; dateKey: string; occurredAt: Date; category: string; title: string; snippet: string | null; url: string | null; source: string; sourceRef: string | null; createdAt: Date }> = [];
let sastSeq = 0;
let annSeq = 0;

const liveIndex = [
  { ticker: "DELTA", name: "Delta Corp Ltd", sector: "Consumer", marketCapCr: 4_000 },
  { ticker: "KPIT", name: "KPIT Technologies Ltd", sector: "IT", marketCapCr: 42_000 },
];

let dbThrows = false;

const db = {
  sastTrade: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; select?: unknown }) => {
      if (dbThrows) throw new Error("db exploded: SELECT * FROM SastTrade");
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...sastRows];
      if (where.dateKey && typeof where.dateKey === "object") {
        const gte = (where.dateKey as { gte?: string }).gte;
        if (gte) rows = rows.filter((r) => r.dateKey >= gte);
      }
      if (where.ticker) rows = rows.filter((r) => r.ticker === where.ticker);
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
      for (const d of data) sastRows.push({ ...d, id: `st-${++sastSeq}`, createdAt: new Date() } as SastRow);
      return { count: data.length };
    },
  },
  announcement: {
    findMany: async ({ where }: { where: { ticker: { in: string[] }; category: string } }) =>
      annRows.filter((a) => where.ticker.in.includes(a.ticker) && a.category === where.category),
    createMany: async ({ data }: { data: Array<Omit<(typeof annRows)[number], "id" | "createdAt">> }) => {
      for (const d of data) annRows.push({ ...d, id: `ann-${++annSeq}`, createdAt: new Date() });
      return { count: data.length };
    },
  },
  liveStock: {
    findMany: async (args?: { where?: { type?: string; ticker?: { in: string[] } } }) => {
      if (args?.where?.ticker?.in) return liveIndex.filter((l) => args.where!.ticker!.in.includes(l.ticker));
      return liveIndex.map((l) => ({ ...l, type: "stock" }));
    },
  },
  company: { findMany: async () => [] },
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
      functions: { invoke: async (_fn: string, _args: unknown) => searchHits },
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

const SERVICE_PATH = require.resolve("../../src/lib/market-data/insider-tracker");
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");

const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [SERVICE_PATH, RESOLVER_PATH, CACHE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const trackerService = (await import(SERVICE_PATH + "?iso=insider-api-service")) as typeof import("../../src/lib/market-data/insider-tracker");
mock.module("@/lib/market-data/insider-tracker", () => trackerService);

(globalThis as { __ccInsiderSweepClock?: number }).__ccInsiderSweepClock = 0;
(globalThis as { __ccInsiderSweepInFlight?: unknown }).__ccInsiderSweepInFlight = null;

const { GET: insiderGET, POST: insiderPOST } = await import("../../src/app/api/insider/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();
const RECENT = new Date().toISOString();
const TODAY = RECENT.slice(0, 10);

async function until(fn: () => boolean, ms = 45_000): Promise<boolean> {

  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return fn();
}

function seedSweepCannedData(): void {
  searchHits = [
    {
      url: "https://bseindia.com/api-1",
      name: "Promoter Rajiv Singh bought 2 lakh shares of Delta Corp worth Rs 10 crore",
      snippet: "SAST disclosure filed with the exchange",
      host_name: "bseindia.com",
      date: RECENT,
    },
  ];
  llmContent = JSON.stringify([
    { idx: 0, company: "Delta Corp", person: "Rajiv Singh", role: "Promoter", type: "BUY", valueCrore: 10, sharesLakh: 2 },
  ]);
}

beforeEach(() => {
  sastRows.length = 0;
  annRows.length = 0;
  sastSeq = 0;
  annSeq = 0;
  searchHits = [];
  llmContent = null;
  dbThrows = false;
});

describe("GET /api/insider — tracker state", () => {

  const T = 60_000;
  test("returns trades, stats, net scores and sweep metadata", async () => {
    sastRows.push({
      id: "st-seed", ticker: "DELTA", companyName: "Delta Corp", person: "Rajiv Singh", role: "Promoter",
      type: "BUY", valueCr: 10, sharesLakh: 2, dateKey: TODAY, occurredAt: new Date(),
      title: "Promoter Rajiv Singh bought shares of Delta Corp", sourceUrl: "https://bseindia.com/f1",
      source: "z-ai web search (bseindia.com)", sector: "Consumer", marketCapCr: 4_000, createdAt: new Date(),
    });
    const res = await insiderGET(req("http://localhost/api/insider?days=90"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.trades).toHaveLength(1);
    expect(d.trades[0].ticker).toBe("DELTA");
    expect(d.trades[0].significance).toBe("MATERIAL");
    expect(d.stats.total).toBe(1);
    expect(d.stats.buys).toBe(1);
    expect(d.stats.netValueCr).toBe(10);
    expect(d.netScores[0].ticker).toBe("DELTA");
    expect(d.netScores[0].label).toBe("STRONG NET BUYING");

    expect(d.netScores[0].seniorityScore).toBe(100);
    expect(d.netScores[0].seniorityLabel).toBe("STRONG SENIORITY-WEIGHTED BUYING");
    expect(d.netScores[0].seniorityWhy).toContain("Promoter 1.0 / Director 0.75 / Officer 0.5 / Other 0.25");
    expect(d.sweepMinIntervalMs).toBe(20 * 60_000);
    expect(d.schedule.dailyPass).toContain("18:45 IST");
    expect(d.lastSweepAt).not.toBeNull();
    expect(d.sweepStale).toBe(false);
  });

  test("v4.26.0 (10-d, E3): each trade carries its GRADE + one per-company quality row (the shared engine)", async () => {
    sastRows.push(
      {
        id: "st-grade-1", ticker: "DELTA", companyName: "Delta Corp", person: "Rajiv Singh", role: "Promoter",
        type: "BUY", valueCr: 10, sharesLakh: 2, dateKey: TODAY, occurredAt: new Date(),
        title: "Promoter buys Delta Corp", sourceUrl: null, source: "x", sector: "Consumer", marketCapCr: 4_000, createdAt: new Date(),
      },
      {
        id: "st-grade-2", ticker: "DELTA", companyName: "Delta Corp", person: "Anil Rao", role: "Director",
        type: "SELL", valueCr: 2, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(),
        title: "Director sells Delta Corp", sourceUrl: null, source: "x", sector: "Consumer", marketCapCr: 4_000, createdAt: new Date(),
      },
      {
        id: "st-grade-3", ticker: null, companyName: "Unresolved Co", person: "C", role: "Other",
        type: "SELL", valueCr: null, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(),
        title: "c", sourceUrl: null, source: "x", sector: null, marketCapCr: null, createdAt: new Date(),
      },
    );
    const d = await json(await insiderGET(req("http://localhost/api/insider?days=90")));

    const buy = d.trades.find((t: { id: string }) => t.id === "st-grade-1");
    expect(buy.grade).toBe("MODERATE");
    expect(buy.gradeWeight).toBe(1);

    const sell = d.trades.find((t: { id: string }) => t.id === "st-grade-2");
    expect(sell.grade).toBe("ROUTINE");
    expect(sell.gradeWeight).toBe(0.3);
    expect(sell.gradeReasons).toEqual(["small/routine sell"]);

    const un = d.trades.find((t: { id: string }) => t.id === "st-grade-3");
    expect(un.grade).toBe("UNKNOWN");
    expect(un.gradeWeight).toBe(0);

    const q = d.quality.find((x: { ticker: string | null }) => x.ticker === "DELTA");
    expect(q).toBeDefined();
    expect(q.netQualityScore).toBe(0.35);
    expect(q.summary).toContain("2 trades graded (1 buy, 1 sell)");

    const deltaNet = d.netScores.find((n: { ticker: string }) => n.ticker === "DELTA");
    expect(deltaNet.score).toBe(60);
    expect(deltaNet.seniorityScore).toBe(68);
    expect(deltaNet.seniorityLabel).toBe("STRONG SENIORITY-WEIGHTED BUYING");

    const unres = d.quality.find((x: { ticker: string | null; companyName: string }) => x.ticker === null && x.companyName === "Unresolved Co");
    expect(unres).toBeDefined();
    expect(unres.netQualityScore).toBeNull();
  });

  test("ticker + type filters narrow the window end-to-end", async () => {
    sastRows.push(
      {
        id: "st-1", ticker: "DELTA", companyName: "Delta Corp", person: "Rajiv Singh", role: "Promoter",
        type: "BUY", valueCr: 10, sharesLakh: 2, dateKey: TODAY, occurredAt: new Date(),
        title: "Promoter buys Delta Corp", sourceUrl: null, source: "x", sector: "Consumer", marketCapCr: 4_000, createdAt: new Date(),
      },
      {
        id: "st-2", ticker: "DELTA", companyName: "Delta Corp", person: "Rajiv Singh", role: "Promoter",
        type: "SELL", valueCr: 5, sharesLakh: 1, dateKey: TODAY, occurredAt: new Date(),
        title: "Promoter sells Delta Corp", sourceUrl: null, source: "x", sector: "Consumer", marketCapCr: 4_000, createdAt: new Date(),
      },
      {
        id: "st-3", ticker: "KPIT", companyName: "KPIT Technologies", person: "Anil Rao", role: "Director",
        type: "BUY", valueCr: 8, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(),
        title: "Director buys KPIT", sourceUrl: null, source: "x", sector: "IT", marketCapCr: 42_000, createdAt: new Date(),
      },
    );
    const sells = await json(await insiderGET(req("http://localhost/api/insider?ticker=DELTA&type=SELL")));
    expect(sells.trades).toHaveLength(1);
    expect(sells.trades[0].type).toBe("SELL");
    expect(sells.stats.total).toBe(1);
    const byName = await json(await insiderGET(req("http://localhost/api/insider?search=Anil")));
    expect(byName.trades).toHaveLength(1);
    expect(byName.trades[0].person).toBe("Anil Rao");
  });

  test("sort=value orders the biggest ₹ first, nulls last", async () => {
    sastRows.push(
      {
        id: "st-a", ticker: "DELTA", companyName: "Delta Corp", person: "A", role: "Promoter", type: "BUY",
        valueCr: 10, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(), title: "a", sourceUrl: null,
        source: "x", sector: null, marketCapCr: 4_000, createdAt: new Date(),
      },
      {
        id: "st-b", ticker: "KPIT", companyName: "KPIT Technologies", person: "B", role: "Director", type: "BUY",
        valueCr: 80, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(), title: "b", sourceUrl: null,
        source: "x", sector: null, marketCapCr: 42_000, createdAt: new Date(),
      },
      {
        id: "st-c", ticker: null, companyName: "Unresolved Co", person: "C", role: "Other", type: "SELL",
        valueCr: null, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(), title: "c", sourceUrl: null,
        source: "x", sector: null, marketCapCr: null, createdAt: new Date(),
      },
    );
    const d = await json(await insiderGET(req("http://localhost/api/insider?sort=value")));
    expect(d.trades.map((t: { valueCr: number | null }) => t.valueCr)).toEqual([80, 10, null]);
  });

  test("junk params never crash (clamped/degraded honestly, 200)", async () => {
    const res = await insiderGET(req("http://localhost/api/insider?days=4000&days=abc&limit=-3&sort=junk&type=swap&search="));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(Array.isArray(d.trades)).toBe(true);
    expect(typeof d.stats).toBe("object");
  });

  test("empty store → honest empty state with null lastSweepAt + stale flag", async () => {
    const d = await json(await insiderGET(req("http://localhost/api/insider")));
    expect(d.trades).toEqual([]);
    expect(d.stats.total).toBe(0);
    expect(d.lastSweepAt).toBeNull();
    expect(d.sweepStale).toBe(true);
  });

  test("service failure → honest 500 with generic copy (no internals leaked)", async () => {
    dbThrows = true;
    const res = await insiderGET(req("http://localhost/api/insider"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Insider tracker failed");
    expect(JSON.stringify(d)).not.toContain("SELECT");
  });

  test("stale + sweep=now → PURE READ: no ambient sweep fires (v1.7.1 auto-fetch-off order)", async () => {
    seedSweepCannedData();
    const res = await insiderGET(req("http://localhost/api/insider?sweep=now"));
    expect(res.status).toBe(200);

    await new Promise((r) => setTimeout(r, 600));
    expect(sastRows).toHaveLength(0);
    expect(annRows).toHaveLength(0);
  }, T);

  test("fresh store (rows just created) + sweep=now → still a pure read (GET never sweeps, stale or fresh)", async () => {
    sastRows.push({
      id: "st-fresh", ticker: "KPIT", companyName: "KPIT Technologies", person: "X", role: "Director",
      type: "BUY", valueCr: 1, sharesLakh: null, dateKey: TODAY, occurredAt: new Date(),
      title: "t", sourceUrl: null, source: "x", sector: null, marketCapCr: null, createdAt: new Date(),
    });
    await insiderGET(req("http://localhost/api/insider?sweep=now"));

    expect(annRows).toHaveLength(0);
  }, T);
});

describe("POST /api/insider — sweep now", () => {
  const T = 60_000;
  test("force → started:true, real background sweep lands rows + mirror", async () => {
    seedSweepCannedData();
    const res = await insiderPOST(req("http://localhost/api/insider", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, started: true });
    const landed = await until(() => sastRows.length > 0);
    expect(landed).toBe(true);
    expect(sastRows[0].person).toBe("Rajiv Singh");
    expect(annRows).toHaveLength(1);
  }, T);

  test("POST while a sweep is running → honest ride-along (started:false, inFlight:true)", async () => {
    seedSweepCannedData();
    const first = await insiderPOST(req("http://localhost/api/insider", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect((await json(first)).started).toBe(true);

    const second = await insiderPOST(req("http://localhost/api/insider", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    const d = await json(second);
    expect(d).toMatchObject({ ok: true, started: false, inFlight: true });
  }, T);

  test("POST without force right after a completed sweep → honestly rate-limited", async () => {
    seedSweepCannedData();
    await insiderPOST(req("http://localhost/api/insider", { method: "POST", body: JSON.stringify({ force: true }) }));
    await until(() => sastRows.length > 0);
    const res = await insiderPOST(req("http://localhost/api/insider", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, started: false, rateLimited: true });
    expect(d.error).toContain("rate-limited");
  }, T);

  test("invalid JSON body degrades to a non-forced (rate-checked) request", async () => {
    const res = await insiderPOST(req("http://localhost/api/insider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json {{",
    }));
    expect(res.status).toBe(200);
    const d = await json(res);

    expect(d.rateLimited).toBe(true);
    expect(d.started).toBe(false);
  }, T);
});
