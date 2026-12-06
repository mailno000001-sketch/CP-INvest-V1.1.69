import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { armAiTestConfig } from "../helpers/ai-config-fixture";
const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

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

const caRows: CaRow[] = [];
const annRows: Array<{ id: string; ticker: string; companyName: string; dateKey: string; occurredAt: Date; category: string; title: string; snippet: string | null; url: string | null; source: string; sourceRef: string | null; createdAt: Date }> = [];
let caSeq = 0;
let annSeq = 0;

const liveIndex = [
  { ticker: "TCS", name: "Tata Consultancy Services Ltd", sector: "IT", marketCapCr: 1_400_000 },
];
const liveMcap = new Map<string, number | null>();

let dbThrows = false;

const db = {
  corporateActionRow: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; select?: unknown }) => {
      if (dbThrows) throw new Error("db exploded: SELECT * FROM CorporateActionRow");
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
      for (const d of data) caRows.push({ ...d, id: `ca-${++caSeq}`, createdAt: new Date() } as CaRow);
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
      if (args?.where?.ticker?.in) {
        return args.where.ticker.in
          .map((t) => {
            const base = liveIndex.find((l) => l.ticker === t);
            return base ? { ticker: t, marketCapCr: liveMcap.has(t) ? liveMcap.get(t) : base.marketCapCr } : null;
          })
          .filter((x): x is { ticker: string; marketCapCr: number | null } => x != null);
      }
      return liveIndex.map((l) => ({ ...l, type: "stock" }));
    },
  },
  company: { findMany: async () => [] },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=corporate-actions-api-test"
);
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realExchangeFeeds,
  tryExchangeAnnouncements: async () => ({ bse: null, note: "BSE direct feed unreachable (mocked off) · NSE direct feed: not attempted" }),
}));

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

const SERVICE_PATH = require.resolve("../../src/lib/market-data/corporate-actions-tracker");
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

const trackerService = (await import(SERVICE_PATH + "?iso=corporate-actions-api-service")) as typeof import("../../src/lib/market-data/corporate-actions-tracker");
mock.module("@/lib/market-data/corporate-actions-tracker", () => trackerService);

(globalThis as { __ccCaSweepClock?: number }).__ccCaSweepClock = 0;
(globalThis as { __ccCaSweepInFlight?: unknown }).__ccCaSweepInFlight = null;

const { GET: caGET, POST: caPOST } = await import("../../src/app/api/corporate-actions/route");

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
      url: "https://bseindia.com/ca-api-1",
      name: "Tata Consultancy Services board approves Rs 16,000-crore buyback",
      snippet: "Tata Consultancy Services board approved a share buyback",
      host_name: "bseindia.com",
      date: RECENT,
    },
  ];
  llmContent = JSON.stringify([
    { idx: 0, company: "Tata Consultancy Services", kind: "BUYBACK", valueCrore: 16000, ratio: null },
  ]);
}

beforeEach(() => {
  caRows.length = 0;
  annRows.length = 0;
  caSeq = 0;
  annSeq = 0;
  searchHits = [];
  llmContent = null;
  dbThrows = false;
  liveMcap.clear();
});

describe("GET /api/corporate-actions — tracker state", () => {

  const T = 60_000;
  test("returns actions with REAL impact notes, stats and sweep metadata", async () => {
    caRows.push({
      id: "ca-seed", ticker: "TCS", companyName: "Tata Consultancy Services", kind: "BUYBACK",
      dateKey: TODAY, occurredAt: new Date(), valueCr: 16000, ratio: null,
      title: "TCS board approves Rs 16,000-crore buyback", snippet: "buyback approved",
      sourceUrl: "https://bseindia.com/a1", source: "z-ai web search (bseindia.com)",
      sector: "IT", marketCapCr: 1_400_000, createdAt: new Date(),
    });
    const res = await caGET(req("http://localhost/api/corporate-actions?days=90"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.actions).toHaveLength(1);
    expect(d.actions[0].kind).toBe("BUYBACK");

    expect(d.actions[0].impact.significance).toBe("MATERIAL");
    expect(d.actions[0].impact.note).toContain("1.14");
    expect(d.stats).toEqual({ total: 1, byKind: { BUYBACK: 1 }, last7d: 1 });
    expect(d.sweepMinIntervalMs).toBe(20 * 60_000);
    expect(d.schedule.dailyPass).toContain("18:45 IST");
    expect(d.lastSweepAt).not.toBeNull();
    expect(d.sweepStale).toBe(false);
  });

  test("kind + ticker + search filters narrow the window end-to-end", async () => {
    caRows.push(
      {
        id: "ca-1", ticker: "TCS", companyName: "Tata Consultancy Services", kind: "BUYBACK", dateKey: TODAY,
        occurredAt: new Date(), valueCr: 16000, ratio: null, title: "TCS buyback", snippet: null,
        sourceUrl: null, source: "x", sector: "IT", marketCapCr: 1_400_000, createdAt: new Date(),
      },
      {
        id: "ca-2", ticker: "TCS", companyName: "Tata Consultancy Services", kind: "DIVIDEND", dateKey: TODAY,
        occurredAt: new Date(), valueCr: null, ratio: null, title: "TCS dividend", snippet: null,
        sourceUrl: null, source: "x", sector: "IT", marketCapCr: 1_400_000, createdAt: new Date(),
      },
      {
        id: "ca-3", ticker: null, companyName: "Unlisted Co", kind: "SPLIT", dateKey: TODAY,
        occurredAt: new Date(), valueCr: null, ratio: "1:5", title: "Unlisted Co split", snippet: null,
        sourceUrl: null, source: "x", sector: null, marketCapCr: null, createdAt: new Date(),
      },
    );
    const tcs = await json(await caGET(req("http://localhost/api/corporate-actions?ticker=TCS")));
    expect(tcs.actions).toHaveLength(2);
    const divs = await json(await caGET(req("http://localhost/api/corporate-actions?kind=DIVIDEND")));
    expect(divs.actions).toHaveLength(1);
    expect(divs.actions[0].kind).toBe("DIVIDEND");
    expect(divs.stats.total).toBe(1);
    const byName = await json(await caGET(req("http://localhost/api/corporate-actions?search=Unlisted")));
    expect(byName.actions).toHaveLength(1);
  });

  test("junk params never crash (clamped/degraded honestly, 200)", async () => {
    const res = await caGET(req("http://localhost/api/corporate-actions?days=4000&limit=-3&kind=merger&search="));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(Array.isArray(d.actions)).toBe(true);
  });

  test("empty store → honest empty state with null lastSweepAt + stale flag", async () => {
    const d = await json(await caGET(req("http://localhost/api/corporate-actions")));
    expect(d.actions).toEqual([]);
    expect(d.stats.total).toBe(0);
    expect(d.lastSweepAt).toBeNull();
    expect(d.sweepStale).toBe(true);
  });

  test("service failure → honest 500 with generic copy (no internals leaked)", async () => {
    dbThrows = true;
    const res = await caGET(req("http://localhost/api/corporate-actions"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Corporate actions tracker failed");
    expect(JSON.stringify(d)).not.toContain("SELECT");
  });

  test("stale + sweep=now → PURE READ: no ambient sweep fires (v1.7.1 auto-fetch-off order)", async () => {
    seedSweepCannedData();
    const res = await caGET(req("http://localhost/api/corporate-actions?sweep=now"));
    expect(res.status).toBe(200);

    await new Promise((r) => setTimeout(r, 600));
    expect(caRows).toHaveLength(0);
    expect(annRows).toHaveLength(0);
  }, T);
});

describe("POST /api/corporate-actions — sweep now", () => {
  const T = 60_000;
  test("force → started:true, real background sweep lands rows + mirror", async () => {
    seedSweepCannedData();
    const res = await caPOST(req("http://localhost/api/corporate-actions", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, started: true });
    const landed = await until(() => caRows.length > 0);
    expect(landed).toBe(true);
    expect(caRows[0].kind).toBe("BUYBACK");
    expect(annRows).toHaveLength(1);
  }, T);

  test("POST while a sweep is running → honest ride-along (started:false, inFlight:true)", async () => {
    seedSweepCannedData();
    const first = await caPOST(req("http://localhost/api/corporate-actions", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect((await json(first)).started).toBe(true);
    const second = await caPOST(req("http://localhost/api/corporative-actions".replace("corporative", "corporate-actions"), {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    const d = await json(second);
    expect(d).toMatchObject({ ok: true, started: false, inFlight: true });
  }, T);

  test("POST without force right after a completed sweep → honestly rate-limited", async () => {
    seedSweepCannedData();
    await caPOST(req("http://localhost/api/corporate-actions", { method: "POST", body: JSON.stringify({ force: true }) }));
    await until(() => caRows.length > 0);
    const res = await caPOST(req("http://localhost/api/corporate-actions", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, started: false, rateLimited: true });
    expect(d.error).toContain("rate-limited");
  }, T);

  test("invalid JSON body degrades to a non-forced (rate-checked) request", async () => {
    const res = await caPOST(req("http://localhost/api/corporate-actions", {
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
