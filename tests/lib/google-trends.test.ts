import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { GoogleTrendItem } from "../../src/lib/market-data/google-trends";

type TrendRow = { id: string; dateKey: string; rank: number; query: string; score: number | null };

let trendRows: TrendRow[] = [];

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  googleTrendRow: {
    findUnique: async (args: { where: { dateKey_rank: { dateKey: string; rank: number } } }) =>
      trendRows.find(
        (r) => r.dateKey === args.where.dateKey_rank.dateKey && r.rank === args.where.dateKey_rank.rank,
      ) ?? null,
    upsert: async (args: {
      where: { dateKey_rank: { dateKey: string; rank: number } };
      create: Omit<TrendRow, "id">;
      update: Partial<TrendRow>;
    }) => {
      const existing = trendRows.find(
        (r) => r.dateKey === args.where.dateKey_rank.dateKey && r.rank === args.where.dateKey_rank.rank,
      );
      if (existing) {
        Object.assign(existing, args.update);
        return { ...existing };
      }
      const row = { id: `gt${trendRows.length}`, ...args.create } as TrendRow;
      trendRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/google-trends");

beforeEach(() => {
  trendRows = [];
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    return new Response(fetchResponse.body, { status: fetchResponse.status, headers: { "content-type": "application/rss+xml" } });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  bustCache();
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

function bustCache() {
  (globalThis as typeof globalThis & { __ccGoogleTrends?: unknown }).__ccGoogleTrends = undefined;
}

const PUB_DATE = "Fri, 30 Oct 2026 00:30:00 -0700";

const ITEM = (opts: { title?: string | null; traffic?: string | null; pubDate?: string | null }): string => {
  const title = opts.title ? `<title>${opts.title}</title>` : "";
  const traffic = opts.traffic ? `<ht:approx_traffic>${opts.traffic}</ht:approx_traffic>` : "";
  const pubDate = opts.pubDate ? `<pubDate>${opts.pubDate}</pubDate>` : "";
  return `
<item>
  ${title}
  ${traffic}
  <description/>
  <link>https://trends.google.com/trending/rss?geo=IN</link>
  ${pubDate}
  <ht:picture>https://t3.gstatic.com/trends/picture.jpg</ht:picture>
  <ht:picture_source>NDTV Sports</ht:picture_source>
  <ht:news_item>
    <ht:news_item_title>Arshdeep Singh On Verge Of History</ht:news_item_title>
    <ht:news_item_snippet/>
    <ht:news_item_url>https://sports.ndtv.com/arshdeep-singh-verge-history</ht:news_item_url>
    <ht:news_item_picture>https://sports.ndtv.com/arshdeep-picture.jpg</ht:news_item_picture>
    <ht:news_item_source>NDTV Sports</ht:news_item_source>
  </ht:news_item>
</item>`;
};

const FEED = (items: string) =>
  `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Google Trends - Trending Now</title><description>Daily trending searches for India</description>${items}</channel></rss>`;

describe("parseTrendingRss — the pure parse: rank law, English-only filter, the approx_traffic multiplier law", () => {
  test("the live-probe day: 2 English kept (ranks 1..2, verbatim queries), the Devanagari + titleless items skipped", async () => {
    const SUT = await freshSut();
    const items: GoogleTrendItem[] = SUT.parseTrendingRss(
      FEED(
        ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE }) +
          ITEM({ title: "world cup 2026 schedule", traffic: "500K+", pubDate: PUB_DATE }) +
          ITEM({ title: "क्रिकेट", traffic: "1M+", pubDate: PUB_DATE }) +
          ITEM({ title: null, traffic: null, pubDate: PUB_DATE }),
      ),
      new Date("2026-10-30T18:30:00.000Z"),
    );
    expect(items.length).toBe(2);
    expect(items.map((i) => i.rank)).toEqual([1, 2]);
    expect(items[0]!.query).toBe("arshdeep singh");
    expect(items[1]!.query).toBe("world cup 2026 schedule");
    expect(items[0]!.score).toBe(5000);
    expect(items[1]!.score).toBe(500000);
    expect(items[0]!.dateKey).toBe("2026-10-30");
    expect(items[1]!.dateKey).toBe("2026-10-30");
  });

  test("the approx_traffic multiplier law: '5000+'→5000, '500K+'→500000, '1M+'→1000000, missing/unparseable→null", async () => {
    const SUT = await freshSut();
    const items: GoogleTrendItem[] = SUT.parseTrendingRss(
      FEED(
        ITEM({ title: "M S Dhoni", traffic: "5000+", pubDate: PUB_DATE }) +
          ITEM({ title: "irfc share price", traffic: "500K+", pubDate: PUB_DATE }) +
          ITEM({ title: "chennai super kings", traffic: "1M+", pubDate: PUB_DATE }) +
          ITEM({ title: "stock market today", traffic: null, pubDate: PUB_DATE }) +
          ITEM({ title: "new zealand vs india", traffic: "Breakout", pubDate: PUB_DATE }),
      ),
      new Date("2026-10-30T18:30:00.000Z"),
    );
    expect(items.length).toBe(5);
    expect(items.map((i) => i.score)).toEqual([5000, 500000, 1000000, null, null]);
    expect(items.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  test("entities decode (the pib-news decode law); a query is capped at 300 chars; the Devanagari detector is the filter's own pure law", async () => {
    const SUT = await freshSut();
    const items = SUT.parseTrendingRss(
      FEED(
        ITEM({ title: "GST &amp; Laapataa Ladies", traffic: "200+", pubDate: PUB_DATE }) +
          ITEM({ title: "x".repeat(350), traffic: "100+", pubDate: PUB_DATE }),
      ),
      new Date("2026-10-30T18:30:00.000Z"),
    );
    expect(items[0]!.query).toBe("GST & Laapataa Ladies");
    expect(items[1]!.query.length).toBe(300);
    expect(SUT.hasNonLatinScript("क्रिकेट")).toBe(true);
    expect(SUT.hasNonLatinScript("arshdeep singh")).toBe(false);
    expect(SUT.hasNonLatinScript("English with देवनागरी mixed")).toBe(true);

    expect(SUT.hasNonLatinScript("అన్నదాత")).toBe(true);
    expect(SUT.hasNonLatinScript("ஓய்வூதியர்")).toBe(true);
    expect(SUT.hasNonLatinScript("ദുബായ്")).toBe(true);
    expect(SUT.hasNonLatinScript("cricbuzz live")).toBe(false);
  });
});

describe("the IST date arithmetic — the single +5:30 shift (never the runtime's locale)", () => {
  test("the feed's pubDate read as IST: 'Fri, 30 Oct 2026 00:30:00 -0700' → 07:30 UTC → 13:00 IST same day → '2026-10-30'", async () => {
    const SUT = await freshSut();
    const items = SUT.parseTrendingRss(
      FEED(ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE })),
      new Date("2026-10-30T18:30:00.000Z"),
    );
    expect(items[0]!.dateKey).toBe("2026-10-30");
  });

  test("a feed with NO pubDate falls back to the caller-injected nowIst instant — the +5:30 crossing pinned", async () => {
    const SUT = await freshSut();
    const items = SUT.parseTrendingRss(
      FEED(ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: null })),
      new Date("2026-02-15T18:30:00.000Z"),
    );
    expect(items[0]!.dateKey).toBe("2026-02-16");
  });

  test("istDateKeyFrom: a raw UTC instant → the IST YYYY-MM-DD (the daily-engine istDateKey law)", async () => {
    const SUT = await freshSut();
    expect(SUT.istDateKeyFrom(new Date("2026-02-15T18:30:00.000Z"))).toBe("2026-02-16");
    expect(SUT.istDateKeyFrom(new Date("2026-02-15T18:29:59.000Z"))).toBe("2026-02-15");
    expect(SUT.istDateKeyFrom(new Date("2026-10-30T07:30:00.000Z"))).toBe("2026-10-30");
    expect(SUT.istDateKeyFrom(new Date("2026-12-31T18:30:00.000Z"))).toBe("2027-01-01");
  });

  test("istNow: the IST wall clock — exact +5:30 arithmetic off a frozen UTC instant", async () => {
    const SUT = await freshSut();
    const FROZEN = Date.parse("2026-02-15T18:30:00.000Z");
    const realNow = Date.now;
    try {
      Date.now = () => FROZEN;
      const ist = SUT.istNow();
      expect(ist.getTime()).toBe(FROZEN + 5.5 * 3600_000);
      expect(ist.toISOString()).toBe("2026-02-16T00:00:00.000Z");

      expect(ist.toISOString().slice(0, 10)).toBe(SUT.istDateKeyFrom(new Date(FROZEN)));
    } finally {
      Date.now = realNow;
    }
  });
});

describe("empty/garbage XML → the honest [] (never a throw)", () => {
  test("empty string, garbage, an all-Devanagari day, an all-titleless day → []", async () => {
    const SUT = await freshSut();
    const now = new Date("2026-10-30T18:30:00.000Z");
    expect(SUT.parseTrendingRss("", now)).toEqual([]);
    expect(SUT.parseTrendingRss("<not-rss></not-rss>", now)).toEqual([]);
    expect(SUT.parseTrendingRss("<<<>>>&amp;", now)).toEqual([]);
    expect(SUT.parseTrendingRss(FEED(ITEM({ title: "क्रिकेट", traffic: "1M+", pubDate: PUB_DATE })), now)).toEqual([]);
    expect(SUT.parseTrendingRss(FEED(ITEM({ title: null, traffic: "2000+", pubDate: PUB_DATE })), now)).toEqual([]);
  });
});

describe("syncGoogleTrends — the honest-degrade sync half (network POISONED, db mocked)", () => {
  test("a served day upserts every kept row on {dateKey, rank} — ok:true, the day's dateKey reported", async () => {
    fetchResponse = {
      status: 200,
      body: FEED(
        ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE }) +
          ITEM({ title: "world cup 2026 schedule", traffic: "500K+", pubDate: PUB_DATE }) +
          ITEM({ title: "क्रिकेट", traffic: "1M+", pubDate: PUB_DATE }),
      ),
    };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleTrends();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(res.dateKey).toBe("2026-10-30");
    expect(trendRows.length).toBe(2);
    expect(trendRows[0]).toMatchObject({ dateKey: "2026-10-30", rank: 1, query: "arshdeep singh", score: 5000 });
    expect(trendRows[1]).toMatchObject({ dateKey: "2026-10-30", rank: 2, query: "world cup 2026 schedule", score: 500000 });
  });

  test("an unchanged re-fetch = 0 written; a re-ranked day revises the touched ranks", async () => {
    fetchResponse = {
      status: 200,
      body: FEED(
        ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE }) +
          ITEM({ title: "world cup 2026 schedule", traffic: "500K+", pubDate: PUB_DATE }),
      ),
    };
    const SUT = await freshSut();
    await SUT.syncGoogleTrends();

    bustCache();
    const same = await SUT.syncGoogleTrends();
    expect(same.ok).toBe(true);
    expect(same.rowsWritten).toBe(0);

    bustCache();
    fetchResponse = {
      status: 200,
      body: FEED(
        ITEM({ title: "world cup 2026 schedule", traffic: "500K+", pubDate: PUB_DATE }) +
          ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE }),
      ),
    };
    const revised = await SUT.syncGoogleTrends();
    expect(revised.ok).toBe(true);
    expect(revised.rowsWritten).toBe(2);
    expect(trendRows.find((r) => r.rank === 1)!.query).toBe("world cup 2026 schedule");
  });

  test("a refused feed (500) → {ok:false, rowsWritten:0, dateKey:null} — never a throw, and the failure is NEVER cached", async () => {
    fetchResponse = { status: 500, body: "server error" };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleTrends();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.dateKey).toBeNull();
    expect(res.note).toContain("refused");
    expect(trendRows.length).toBe(0);

    fetchResponse = { status: 200, body: FEED(ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE })) };
    const again = await SUT.syncGoogleTrends();
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(1);
  });

  test("an unreachable feed (network throw) → {ok:false, rowsWritten:0, dateKey:null} — never a throw", async () => {
    fetchResponse = null;
    const SUT = await freshSut();
    const res = await SUT.syncGoogleTrends();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.dateKey).toBeNull();
    expect(res.note).toContain("unreachable");
  });

  test("a 200 body with no parsable items → the honest empty (ok:false), never cached", async () => {
    fetchResponse = { status: 200, body: "<html>consent wall</html>" };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleTrends();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.dateKey).toBeNull();
    expect(res.note).toContain("no English trending queries");

    fetchResponse = { status: 200, body: FEED(ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE })) };
    expect((await SUT.syncGoogleTrends()).ok).toBe(true);
  });

  test("the 30-minute shared cache: a served day is served again WITHOUT a second fetch", async () => {
    fetchResponse = { status: 200, body: FEED(ITEM({ title: "arshdeep singh", traffic: "5000+", pubDate: PUB_DATE })) };
    const SUT = await freshSut();
    const first = await SUT.syncGoogleTrends();
    expect(first.ok).toBe(true);

    fetchResponse = null;
    const again = await SUT.syncGoogleTrends();
    expect(again.ok).toBe(true);
    expect(again.dateKey).toBe("2026-10-30");
  });
});
