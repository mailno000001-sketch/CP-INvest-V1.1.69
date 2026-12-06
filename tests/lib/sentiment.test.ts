import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  sentimentLabelFor,
  aggregateSentiment,
  isSentimentFresh,
  lexScoreItem,
  type StoredNewsItem,
} from "../../src/lib/market-data/sentiment";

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
  upserts: Array<{ where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown> }>;
  failRead: boolean;
  failWrite: boolean;
} = { annRows: [], snaps: [], upserts: [], failRead: false, failWrite: false };

const db = {
  announcement: {
    findMany: async ({ where }: { where?: { ticker?: string; dateKey?: { gte?: string } } }) => {
      if (state.failRead) throw new Error("simulated announcement-table failure");
      return state.annRows
        .filter((r) => !where?.ticker || r.ticker === where.ticker)
        .filter((r) => !where?.dateKey?.gte || r.dateKey >= where.dateKey.gte)
        .map((r) => ({
          title: r.title, snippet: r.snippet, category: r.category,
          dateKey: r.dateKey, source: r.source, url: r.url,
        }));
    },
  },
  sentimentSnapshot: {
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { ticker_dateKey: { ticker: string; dateKey: string } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => {
      if (state.failWrite) throw new Error("simulated snapshot-persist failure");
      state.upserts.push({ where, create, update });
      const key = where.ticker_dateKey;
      const existing = state.snaps.find((s) => s.ticker === key.ticker && s.dateKey === key.dateKey);
      const data = state.snaps.length && existing ? update : create;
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
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const SERVICE_PATH = require.resolve("../../src/lib/market-data/sentiment");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];
void (await import(SERVICE_PATH + "?iso=sentiment-test-sut"));

const DAYS = 86_400_000;

function seedAnnouncements(titles: string[], ticker = "COALINDIA"): void {
  state.annRows = titles.map((title, i) => ({
    ticker,
    title,
    snippet: "Exchange disclosure snippet",
    category: i % 2 === 0 ? "order" : "corporate-action",
    dateKey: new Date(Date.now() - (i + 1) * DAYS).toISOString().slice(0, 10),
    source: "order sweep (z-ai web search)",
    url: `https://bseindia.com/item-${i + 1}`,
    occurredAt: new Date(Date.now() - (i + 1) * DAYS),
  }));
}

const ORDER_HEADLINES = (n: number) =>
  Array.from({ length: n }, (_, i) => `Stored headline ${i + 1}: company wins ₹${100 + i} crore order`);

beforeEach(() => {
  state.annRows = [];
  state.snaps = [];
  state.upserts = [];
  state.failRead = false;
  state.failWrite = false;

  mock.module("@/lib/db", () => ({ db }));
  mock.module(require.resolve("@/lib/db"), () => ({ db }));
});

describe("sentimentLabelFor (boundaries)", () => {
  test("≥ +15 POSITIVE · ≤ −15 NEGATIVE · between NEUTRAL", () => {
    expect(sentimentLabelFor(15)).toBe("POSITIVE");
    expect(sentimentLabelFor(80)).toBe("POSITIVE");
    expect(sentimentLabelFor(14.9)).toBe("NEUTRAL");
    expect(sentimentLabelFor(0)).toBe("NEUTRAL");
    expect(sentimentLabelFor(-14.9)).toBe("NEUTRAL");
    expect(sentimentLabelFor(-15)).toBe("NEGATIVE");
    expect(sentimentLabelFor(-80)).toBe("NEGATIVE");
  });
});

describe("aggregateSentiment (pure)", () => {
  const items: StoredNewsItem[] = [
    { title: "Wins big order", snippet: null, category: "order", date: "2026-09-01", source: "sweep", url: null },
    { title: "Profit doubles", snippet: null, category: "result", date: "2026-09-02", source: "sweep", url: null },
    { title: "Penalty imposed", snippet: null, category: "regulatory", date: "2026-09-03", source: "sweep", url: null },
  ];

  test("mean of valid scores, label, top drivers by |score|", () => {
    const agg = aggregateSentiment(items, [80, 40, -70]);
    expect(agg.scoredCount).toBe(3);
    expect(agg.scorePct).toBeCloseTo(16.7, 1);
    expect(agg.label).toBe("POSITIVE");
    expect(agg.drivers).toHaveLength(3);
    expect(agg.drivers[0]).toMatchObject({ quote: "Wins big order", score: 80, date: "2026-09-01", source: "sweep" });
    expect(agg.drivers[1]!.score).toBe(-70);
  });

  test("null / NaN per-item scores are skipped and counted, never guessed", () => {
    const agg = aggregateSentiment(items, [null, 10, Number.NaN]);
    expect(agg.scoredCount).toBe(1);
    expect(agg.scorePct).toBe(10);
    expect(agg.label).toBe("NEUTRAL");
  });

  test("finite out-of-range scores are clamped (bounded transform, same as the lexicon path)", () => {
    expect(aggregateSentiment(items.slice(0, 1), [150]).scorePct).toBe(100);
    expect(aggregateSentiment(items.slice(0, 1), [-300]).scorePct).toBe(-100);
    expect(aggregateSentiment(items, [150, 10, Number.NaN]).scorePct).toBe(55);
    const empty = aggregateSentiment([], []);
    expect(empty).toEqual({ scorePct: 0, label: "NEUTRAL", drivers: [], scoredCount: 0 });
  });

  test("drivers cap at 5 (top by |score|)", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      title: `Item ${i + 1}`, snippet: null, category: "news", date: null, source: "s", url: null,
    }));
    const agg = aggregateSentiment(many, [5, -10, 15, -20, 25, -30, 35, -40]);
    expect(agg.drivers).toHaveLength(5);
    expect(agg.drivers.map((d) => d.score)).toEqual([-40, 35, -30, 25, -20]);
  });
});

describe("isSentimentFresh (pure)", () => {
  test("within 30 days → fresh; beyond → stale; invalid/missing → never fresh", () => {
    expect(isSentimentFresh({ asOfDate: new Date(Date.now() - 29 * DAYS) })).toBe(true);
    expect(isSentimentFresh({ asOfDate: new Date(Date.now() - 29.9 * DAYS) })).toBe(true);
    expect(isSentimentFresh({ asOfDate: new Date(Date.now() - 31 * DAYS) })).toBe(false);
    expect(isSentimentFresh({ asOfDate: new Date(Date.now() - 10 * DAYS) }, 5)).toBe(false);
    expect(isSentimentFresh({ asOfDate: "not-a-date" })).toBe(false);
    expect(isSentimentFresh(null)).toBe(false);
    expect(isSentimentFresh(undefined)).toBe(false);
  });
});

describe("lexScoreItem (pure — the 2026-11-13 deterministic lexicon)", () => {
  const item = (title: string, snippet: string | null = null) => ({ title, snippet });

  test("order-win vocabulary scores positive (the seeded headline shape included)", () => {
    expect(lexScoreItem(item("Company bags ₹450 crore order from NHAI"))).toBe(55);
    expect(lexScoreItem(item("Stored headline 1: company wins ₹100 crore order"))).toBe(55);
    expect(lexScoreItem(item("Order win: firm receives letter of intent"))).toBeGreaterThanOrEqual(50);
  });

  test("penalty / fraud / loss vocabulary scores negative", () => {
    expect(lexScoreItem(item("SEBI imposes penalty on company"))).toBe(-50);
    expect(lexScoreItem(item("Company reports net loss in Q2"))).toBe(-50);
    expect(lexScoreItem(item("Auditor resigns with adverse remarks"))).toBe(-45);
  });

  test("a negated phrase inverts at half magnitude — never the full weight", () => {

    expect(lexScoreItem(item("Company denies fraud allegations"))).toBe(35);
  });

  test("procedural filings score exactly 0 (the neutral-filing convention)", () => {
    expect(lexScoreItem(item("Outcome of the board meeting held on 30 October 2026"))).toBe(0);
    expect(lexScoreItem(item("Newspaper publication of the notice of the postal ballot"))).toBe(0);
  });

  test("the bounded sum clamps to ±100 and rounds to one decimal", () => {

    expect(lexScoreItem(item("Fraud alleged; penalty imposed; company faces insolvency; fire at plant"))).toBe(-100);
  });

  test("empty text never throws and scores 0", () => {
    expect(lexScoreItem(item("", null))).toBe(0);
    expect(lexScoreItem({ title: "", snippet: "" })).toBe(0);
  });
});

describe("scoreSentiment (manual run — deterministic, zero AI calls)", () => {

  const SERVICE_PATH = require.resolve("../../src/lib/market-data/sentiment");
  const score = async (ticker: string) =>
    ((await import(SERVICE_PATH + "?iso=sentiment-test-scored")) as typeof import("../../src/lib/market-data/sentiment")).scoreSentiment(ticker);
  test("ZERO stored items → honest 'no stored news', NO snapshot", async () => {
    const out = await score("RELIANCE");
    expect(out.status).toBe("no stored news");
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("No stored announcements");
    expect(state.snaps).toHaveLength(0);
  });

  test("45 order-win items → ONE upserted snapshot at the deterministic score (+55 → POSITIVE), every item processed", async () => {
    seedAnnouncements(ORDER_HEADLINES(45));
    const out = await score("COALINDIA");
    expect(out.status).toBe("scored");
    expect(out.ok).toBe(true);
    expect(out.itemCount).toBe(45);
    expect(out.snapshot!.scorePct).toBe(55);
    expect(out.snapshot!.label).toBe("POSITIVE");
    expect(out.snapshot!.itemCount).toBe(45);
    expect(out.snapshot!.drivers).toHaveLength(5);
    expect(state.upserts).toHaveLength(1);
    expect(out.reason).toContain("deterministic lexicon");
  });

  test("re-running the same day UPDATES the same (ticker, dateKey) row — no duplicates, fresh values", async () => {
    seedAnnouncements(ORDER_HEADLINES(3));
    await score("COALINDIA");
    seedAnnouncements(["SEBI imposes ₹10 crore penalty on company", "Company reports net loss", "Auditor resigns"]);
    const out = await score("COALINDIA");
    expect(out.status).toBe("scored");
    expect(state.snaps).toHaveLength(1);

    expect(state.snaps[0]!.scorePct).toBeCloseTo(-48.3, 1);
    expect(state.snaps[0]!.label).toBe("NEGATIVE");
    expect(state.upserts).toHaveLength(2);
  });

  test("snapshot persist failure → honest error, never a throw", async () => {
    seedAnnouncements(ORDER_HEADLINES(2));
    state.failWrite = true;
    const out = await score("COALINDIA");
    expect(out.status).toBe("error");
    expect(out.reason).toContain("snapshot persist failed");
  });

  test("stored-news read failure → honest error, never a throw", async () => {
    state.failRead = true;
    const out = await score("COALINDIA");
    expect(out.status).toBe("error");
    expect(out.reason).toContain("stored-news read failed");
  });
});
