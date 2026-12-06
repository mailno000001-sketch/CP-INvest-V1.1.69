import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeAnnRow {
  ticker: string;
  title: string;
  snippet: string | null;
  category: string;
  dateKey: string;
  source: string;
  url: string | null;
  occurredAt: Date;
}

interface FakeSnapRow {
  id: string;
  ticker: string;
  asOfDate: Date;
  dateKey: string;
  scorePct: number;
  label: string;
  driversJson: string;
  itemCount: number;
  createdAt: Date;
}

const state: {
  annRows: FakeAnnRow[];
  snaps: FakeSnapRow[];
  companies: Array<{ ticker: string; name: string }>;
} = { annRows: [], snaps: [], companies: [] };

const db = {
  announcement: {
    findMany: async ({ where }: { where?: { ticker?: string; dateKey?: { gte?: string } } }) =>
      state.annRows
        .filter((r) => !where?.ticker || r.ticker === where.ticker)
        .filter((r) => !where?.dateKey?.gte || r.dateKey >= where.dateKey.gte)
        .map((r) => ({
          title: r.title, snippet: r.snippet, category: r.category,
          dateKey: r.dateKey, source: r.source, url: r.url,
        })),
  },
  sentimentSnapshot: {
    findMany: async ({ where }: { where?: { ticker?: string } }) =>
      state.snaps.filter((s) => !where?.ticker || s.ticker === where.ticker).map((s) => ({ ...s })),
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { ticker_dateKey: { ticker: string; dateKey: string } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => {
      const key = where.ticker_dateKey;
      const existing = state.snaps.find((s) => s.ticker === key.ticker && s.dateKey === key.dateKey);
      const data = existing ? update : create;
      if (existing) {
        Object.assign(existing, data);
        return existing;
      }
      const row: FakeSnapRow = {
        id: `ss-${state.snaps.length + 1}`,
        ticker: key.ticker,
        asOfDate: (data.asOfDate as Date) ?? new Date(),
        dateKey: key.dateKey,
        scorePct: data.scorePct as number,
        label: data.label as string,
        driversJson: data.driversJson as string,
        itemCount: data.itemCount as number,
        createdAt: new Date(),
      };
      state.snaps.push(row);
      return row;
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

let llmContent: string | null = null;

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: { invoke: async () => [] },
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
  require.resolve("@/lib/ai/universal") + "?iso=sentiment-api-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/sentiment");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
for (const p of [SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

const { GET, POST } = await import("../../src/app/api/sentiment/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);

beforeEach(() => {
  state.annRows = [];
  state.snaps = [];
  state.companies = [{ ticker: "COALINDIA", name: "Coal India Ltd" }];
  llmContent = null;
});

describe("GET /api/sentiment — pure local read", () => {
  test("missing ticker → 400; unknown ticker → 404", async () => {
    expect((await GET(req("http://localhost/api/sentiment"))).status).toBe(400);
    expect((await GET(req("http://localhost/api/sentiment?ticker=NOPE"))).status).toBe(404);
  });

  test("no snapshot → honest note, fresh false", async () => {
    const res = await GET(req("http://localhost/api/sentiment?ticker=COALINDIA"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.latest).toBeNull();
    expect(body.history).toEqual([]);
    expect(body.fresh).toBe(false);
    expect(body.note).toContain("SCORE NOW");
  });

  test("stored snapshot → latest + history + drivers parsed; fresh flag true", async () => {
    state.snaps.push({
      id: "ss-1", ticker: "COALINDIA", asOfDate: new Date(), dateKey: new Date().toISOString().slice(0, 10),
      scorePct: 22.5, label: "POSITIVE",
      driversJson: JSON.stringify([
        { quote: "Wins ₹500 crore order", score: 70, date: "2026-09-01", source: "order sweep" },
        { quote: "Production dips", score: -30, date: "2026-09-02", source: "news sweep" },
      ]),
      itemCount: 9, createdAt: new Date(),
    });
    const res = await GET(req("http://localhost/api/sentiment?ticker=COALINDIA"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.latest.scorePct).toBe(22.5);
    expect(body.latest.label).toBe("POSITIVE");
    expect(body.latest.drivers).toHaveLength(2);
    expect(body.latest.drivers[0].quote).toContain("order");
    expect(body.fresh).toBe(true);
    expect(body.note).toBeNull();
  });

  test("a >30-day-old snapshot → fresh false + the stale-rescore note", async () => {
    state.snaps.push({
      id: "ss-1", ticker: "COALINDIA", asOfDate: new Date(Date.now() - 45 * 86_400_000),
      dateKey: "2026-08-20", scorePct: -10, label: "NEUTRAL", driversJson: "[]", itemCount: 3,
      createdAt: new Date(Date.now() - 45 * 86_400_000),
    });
    const body = await (await GET(req("http://localhost/api/sentiment?ticker=COALINDIA"))).json();
    expect(body.fresh).toBe(false);
    expect(body.note).toContain("stale");
    expect(body.note).toContain("SCORE NOW");
  });

  test("corrupt driversJson → honest empty drivers, never a 500", async () => {
    state.snaps.push({
      id: "ss-1", ticker: "COALINDIA", asOfDate: new Date(), dateKey: "2026-10-04",
      scorePct: 0, label: "NEUTRAL", driversJson: "{not json", itemCount: 1, createdAt: new Date(),
    });
    const res = await GET(req("http://localhost/api/sentiment?ticker=COALINDIA"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.latest.drivers).toEqual([]);
  });
});

describe("POST /api/sentiment — the manual score run", () => {
  test("stored news + the deterministic lexicon → scored snapshot + fresh state (zero AI calls since the 2026-11-13 pass)", async () => {
    const dayKey = (offsetDays: number) => new Date(Date.now() - offsetDays * 86_400_000).toISOString().slice(0, 10);
    state.annRows = [
      {
        ticker: "COALINDIA", title: "Coal India wins ₹500 crore contract", snippet: "order",
        category: "order", dateKey: dayKey(10), source: "order sweep", url: "https://bseindia.com/x",
        occurredAt: new Date(Date.now() - 10 * 86_400_000),
      },
      {
        ticker: "COALINDIA", title: "Coal India output falls 8%", snippet: "output",
        category: "news", dateKey: dayKey(1), source: "news sweep", url: null,
        occurredAt: new Date(Date.now() - 1 * 86_400_000),
      },
    ];
    const res = await POST(req("http://localhost/api/sentiment", { method: "POST", body: JSON.stringify({ ticker: "COALINDIA" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.score.ok).toBe(true);
    expect(body.score.status).toBe("scored");
    expect(body.score.itemCount).toBe(2);
    expect(body.score.reason).toContain("deterministic lexicon");

    expect(body.latest.scorePct).toBeCloseTo(27.5, 1);
    expect(body.latest.label).toBe("POSITIVE");
    expect(body.latest.drivers).toHaveLength(2);
    expect(body.fresh).toBe(true);
    expect(state.snaps).toHaveLength(1);
  });

  test("no stored news → honest status, no snapshot", async () => {
    const res = await POST(req("http://localhost/api/sentiment", { method: "POST", body: JSON.stringify({ ticker: "COALINDIA" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.score.ok).toBe(false);
    expect(body.score.status).toBe("no stored news");
    expect(body.score.reason).toContain("No stored announcements");
    expect(state.snaps).toHaveLength(0);
  });

  test("missing/unknown ticker → 400/404", async () => {
    expect((await POST(req("http://localhost/api/sentiment", { method: "POST", body: "x" }))).status).toBe(400);
    expect((await POST(req("http://localhost/api/sentiment", { method: "POST", body: JSON.stringify({ ticker: "NOPE" }) }))).status).toBe(404);
  });
});
