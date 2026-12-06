import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { armAiTestConfig } from "../helpers/ai-config-fixture";
const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface FakeRatingRow {
  id: string;
  ticker: string;
  agency: string;
  rating: string;
  action: string;
  ratingDate: Date | null;
  note: string | null;
  sourceUrl: string | null;
  createdAt: Date;
}

const state: {
  seq: number;
  rows: FakeRatingRow[];
  companies: Array<{ ticker: string; name: string }>;
  rejects: number;
} = { seq: 0, rows: [], companies: [], rejects: 0 };

const db = {
  creditRatingSnapshot: {
    findMany: async ({ where }: { where?: { ticker?: string } }) =>
      state.rows
        .filter((r) => !where?.ticker || r.ticker === where.ticker)
        .map((r) => ({ ...r }))

        .sort((a, b) => {
          const am = a.ratingDate?.getTime() ?? 0;
          const bm = b.ratingDate?.getTime() ?? 0;
          return (bm - am) || (b.createdAt.getTime() - a.createdAt.getTime());
        }),
    findFirst: async ({ where }: { where?: { ticker?: string; agency?: string; ratingDate?: Date } }) =>
      state.rows.find(
        (r) =>
          (!where?.ticker || r.ticker === where.ticker) &&
          (!where?.agency || r.agency === where.agency) &&
          (!where?.ratingDate || (r.ratingDate && r.ratingDate.getTime() === where.ratingDate.getTime())),
      ) ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row: FakeRatingRow = {
        id: `cr-${++state.seq}`,
        ticker: data.ticker as string,
        agency: data.agency as string,
        rating: data.rating as string,
        action: data.action as string,
        ratingDate: (data.ratingDate as Date) ?? null,
        note: (data.note as string | null) ?? null,
        sourceUrl: (data.sourceUrl as string | null) ?? null,
        createdAt: new Date(),
      };
      state.rows.push(row);
      return row;
    },
  },
  verificationLog: {
    create: async () => {
      state.rejects++;
      return {};
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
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

const FRESH_UNIVERSAL = await import(
  require.resolve("@/lib/ai/universal") + "?iso=credit-rating-api-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/credit-ratings");
const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const { GET, POST } = await import("../../src/app/api/credit-rating/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const DAYS = 86_400_000;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * DAYS).toISOString().slice(0, 10);

const HITS: Hit[] = [
  {
    url: "https://www.crisil.com/press",
    name: "CRISIL upgrades Reliance Industries to AAA",
    snippet: "The rating has been upgraded from AA+ to AAA; outlook stable.",
    host_name: "crisil.com",
    date: iso(25),
  },
];

beforeEach(() => {
  state.seq = 0;
  state.rows.length = 0;
  state.companies = [{ ticker: "RELIANCE", name: "Reliance Industries Ltd" }];
  state.rejects = 0;
  searchHits = [];
  llmContent = null;
});

describe("GET /api/credit-rating — pure local read", () => {
  test("missing ticker → 400; unknown ticker → 404", async () => {
    expect((await GET(req("http://localhost/api/credit-rating"))).status).toBe(400);
    expect((await GET(req("http://localhost/api/credit-rating?ticker=NOPE"))).status).toBe(404);
  });

  test("empty store → honest note, UNKNOWN direction", async () => {
    const res = await GET(req("http://localhost/api/credit-rating?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.history).toEqual([]);
    expect(body.change).toEqual({ latest: null, previous: null, direction: "UNKNOWN", daysSince: null });
    expect(body.note).toContain("No rating on record");
  });

  test("stored rows → newest-first history + the change readout", async () => {
    state.rows.push(
      {
        id: "cr-1", ticker: "RELIANCE", agency: "CRISIL", rating: "AA+", action: "REAFFIRM",
        ratingDate: new Date("2026-03-15"), note: null, sourceUrl: "https://crisil.com/old", createdAt: new Date("2026-03-15"),
      },
      {
        id: "cr-2", ticker: "RELIANCE", agency: "CRISIL", rating: "AAA", action: "UPGRADE",
        ratingDate: new Date(iso(25)), note: "Outlook stable", sourceUrl: "https://crisil.com/press", createdAt: new Date(),
      },
    );
    const res = await GET(req("http://localhost/api/credit-rating?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.history).toHaveLength(2);
    expect(body.history[0].rating).toBe("AAA");
    expect(body.change.latest.rating).toBe("AAA");
    expect(body.change.previous.rating).toBe("AA+");
    expect(body.change.direction).toBe("UPGRADE");
    expect(body.change.daysSince).toBe(25);
  });
});

describe("POST /api/credit-rating — the manual fetch", () => {
  test("valid extraction → stored + fresh state", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "UPGRADE",
      ratingDate: iso(25), note: "Upgraded from AA+", sourceIdx: 0,
    });
    const res = await POST(req("http://localhost/api/credit-rating", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fetch.ok).toBe(true);
    expect(body.fetch.status).toBe("stored");
    expect(body.fetch.row.agency).toBe("CRISIL");
    expect(body.fetch.row.sourceUrl).toBe(HITS[0]!.url);
    expect(body.history).toHaveLength(1);
    expect(body.change.direction).toBe("UNKNOWN");
  });

  test("gate-rejected extraction → rejected + reason, NOTHING written", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "Some Blog", rating: "AAA", action: "UPGRADE",
      ratingDate: iso(25), note: null, sourceIdx: 0,
    });
    const res = await POST(req("http://localhost/api/credit-rating", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fetch.ok).toBe(false);
    expect(body.fetch.status).toBe("rejected");
    expect(body.fetch.reason).toContain("not a known rating agency");
    expect(body.history).toHaveLength(0);
    expect(state.rejects).toBe(1);
  });

  test("no search results → honest status, never a throw", async () => {
    searchHits = [];
    const res = await POST(req("http://localhost/api/credit-rating", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fetch.status).toBe("no-search-results");
    expect(body.fetch.ok).toBe(false);
  });

  test("missing/unknown ticker → 400/404", async () => {
    expect((await POST(req("http://localhost/api/credit-rating", { method: "POST", body: "nope" }))).status).toBe(400);
    expect((await POST(req("http://localhost/api/credit-rating", { method: "POST", body: JSON.stringify({ ticker: "NOPE" }) }))).status).toBe(404);
  });
});
