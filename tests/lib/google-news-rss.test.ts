import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { GoogleNewsItem } from "../../src/lib/market-data/google-news-rss";

type AnnRow = {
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
};

type AnnCreate = Omit<AnnRow, "id" | "createdAt">;

let annRows: AnnRow[] = [];
let findManyThrows = false;
let createManyThrows = false;

let fetchResponse: { status: number; body: string } | null = null;

const fetchedUrls: string[] = [];

type OrWhere = { ticker?: string; category?: string; url?: { in: string[] } };

const fakeDb = {
  announcement: {

    findMany: async (args: { where?: { OR?: OrWhere[] }; select?: Record<string, boolean> }) => {
      if (findManyThrows) throw new Error("db blip");
      const ors = args.where?.OR;
      if (!Array.isArray(ors)) return annRows.map((r) => ({ ...r }));
      return annRows
        .filter((r) =>
          ors.some(
            (c) =>
              (c.ticker === undefined || r.ticker === c.ticker) &&
              (c.category === undefined || r.category === c.category) &&
              (c.url === undefined || c.url.in.includes(r.url ?? "\u0000never-a-link")),
          ),
        )
        .map((r) => ({ ...r }));
    },
    createMany: async (args: { data: AnnCreate[] }) => {
      if (createManyThrows) throw new Error("db blip");
      let count = 0;
      for (const d of args.data) {
        annRows.push({ id: `ann${annRows.length}`, createdAt: new Date(0), ...d });
        count++;
      }
      return { count };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/google-news-rss");

beforeEach(() => {
  annRows = [];
  findManyThrows = false;
  createManyThrows = false;
  fetchResponse = null;
  fetchedUrls.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchedUrls.push(String(input));
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    return new Response(fetchResponse.body, {
      status: fetchResponse.status,
      headers: { "content-type": "application/rss+xml" },
    });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  bustCache();
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

function bustCache() {
  (globalThis as typeof globalThis & { __ccGoogleNewsRss?: unknown }).__ccGoogleNewsRss = undefined;
}

const SEED_ROW = (over: Partial<AnnRow>): AnnRow => ({
  id: `seed${annRows.length}`,
  ticker: "RELIANCE",
  companyName: "Reliance Industries",
  dateKey: "2026-01-01",
  occurredAt: new Date("2026-01-01T00:00:00.000Z"),
  category: "news",
  title: "seed row",
  snippet: null,
  url: null,
  source: "seed lane",
  sourceRef: null,
  createdAt: new Date(0),
  ...over,
});

const PUB_DATE_IST_CROSSING = "Mon, 02 Nov 2026 20:30:00 GMT";

const PUB_DATE_SAME_DAY = "Tue, 03 Nov 2026 03:15:00 GMT";

const LINK_1 = "https://news.google.com/rss/articles/CBMiR2VvZ2xlLU5ld3MtSVRDLTE?oc=5";
const LINK_2 = "https://news.google.com/rss/articles/CBMiR2VvZ2xlLU5ld3MtSVRDLTI?oc=5";
const LINK_3 = "https://news.google.com/rss/articles/CBMiR2VvZ2xlLU5ld3MtSVRDLTM?oc=5";

const ITEM = (o: { title: string; link: string | null; pubDate: string | null; source: string | null }): string => {
  const link = o.link === null ? "" : `<link>${o.link}</link>`;
  const pubDate = o.pubDate === null ? "" : `<pubDate>${o.pubDate}</pubDate>`;
  const source = o.source === null ? "" : `<source url="https://example.com/feed">${o.source}</source>`;
  return `
<item>
  <title>${o.title}</title>
  ${link}
  ${pubDate}
  ${source}
  <description>Google News search result.</description>
</item>`;
};

const FEED = (items: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Reliance Industries - Google News</title><link>https://news.google.com/rss/search</link><description>Google News</description>${items}</channel></rss>`;

const THREE_ITEM_FEED = FEED(
  ITEM({
    title: "Reliance Industries posts 12% rise in Q2 profit - Economic Times",
    link: LINK_1,
    pubDate: PUB_DATE_IST_CROSSING,
    source: "Economic Times",
  }) +
    ITEM({
      title: "Banks rally as RBI holds rates steady",
      link: LINK_2,
      pubDate: "not-a-date",
      source: null,
    }) +
    ITEM({
      title: "Reliance Retail to add 500 stores this fiscal - Moneycontrol",
      link: LINK_3,
      pubDate: PUB_DATE_SAME_DAY,
      source: null,
    }),
);

const EXPECTED_THREE: GoogleNewsItem[] = [
  {
    title: "Reliance Industries posts 12% rise in Q2 profit",
    link: LINK_1,
    pubDateKey: "2026-11-03",
    source: "Economic Times",
  },
  {
    title: "Banks rally as RBI holds rates steady",
    link: LINK_2,
    pubDateKey: null,
    source: null,
  },
  {
    title: "Reliance Retail to add 500 stores this fiscal",
    link: LINK_3,
    pubDateKey: "2026-11-03",
    source: "Moneycontrol",
  },
];

describe("googleNewsRssUrlFor — the ONE URL spelling", () => {
  test("the quoted phrase, the 30-day window, the India-English edition; entities encoded, whitespace collapsed", async () => {
    const SUT = await freshSut();
    expect(SUT.googleNewsRssUrlFor("Reliance Industries")).toBe(
      "https://news.google.com/rss/search?q=%22Reliance+Industries%22+when:30d&hl=en-IN&gl=IN&ceid=IN:en",
    );

    expect(SUT.googleNewsRssUrlFor("  Reliance   Industries ")).toBe(SUT.googleNewsRssUrlFor("Reliance Industries"));

    expect(SUT.googleNewsRssUrlFor("M&M")).toBe(
      "https://news.google.com/rss/search?q=%22M%26M%22+when:30d&hl=en-IN&gl=IN&ceid=IN:en",
    );
  });

  test("googleNewsQueryRssUrl (v1.0.109, the IPO discovery leg's keyless lane): a TOPIC phrase — unquoted (scattered words must match), same 30-day window + India-English edition", async () => {
    const SUT = await freshSut();
    expect(SUT.googleNewsQueryRssUrl("India IPO NSE BSE")).toBe(
      "https://news.google.com/rss/search?q=India+IPO+NSE+BSE+when:30d&hl=en-IN&gl=IN&ceid=IN:en",
    );

    expect(SUT.googleNewsQueryRssUrl("  India   IPO ")).toBe(SUT.googleNewsQueryRssUrl("India IPO"));

    expect(SUT.googleNewsQueryRssUrl("Reliance")).not.toContain("%22");
    expect(SUT.googleNewsRssUrlFor("Reliance")).toContain("%22");
  });
});

describe("parseGoogleNewsRss — the pure parse", () => {
  test("the 3-item fixture parsed exactly: suffix extracted, the element's spelling wins, malformed pubDate → null", async () => {
    const SUT = await freshSut();
    expect(SUT.parseGoogleNewsRss(THREE_ITEM_FEED)).toEqual(EXPECTED_THREE);
  });

  test("the suffix law's edges: element beats a disagreeing suffix, case-insensitive element match strips, over-length/empty-remainder suffixes stay in the title", async () => {
    const SUT = await freshSut();

    const disagreeing = SUT.parseGoogleNewsRss(
      FEED(ITEM({ title: "Q2 results: profit up - segment detail", link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: "Reuters" })),
    );
    expect(disagreeing[0]).toMatchObject({ title: "Q2 results: profit up - segment detail", source: "Reuters" });

    const caseMatch = SUT.parseGoogleNewsRss(
      FEED(ITEM({ title: "Headline - economic times", link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: "Economic Times" })),
    );
    expect(caseMatch[0]).toMatchObject({ title: "Headline", source: "Economic Times" });

    const long = SUT.parseGoogleNewsRss(
      FEED(ITEM({ title: `Headline - ${"x".repeat(81)}`, link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: null })),
    );
    expect(long[0]).toMatchObject({ title: `Headline - ${"x".repeat(81)}`, source: null });

    const lonely = SUT.parseGoogleNewsRss(
      FEED(ITEM({ title: " - Lonely Dash", link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: null })),
    );
    expect(lonely[0]).toMatchObject({ title: "- Lonely Dash", source: null });

    const midDash = SUT.parseGoogleNewsRss(
      FEED(ITEM({ title: "Nifty - Sensex", link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: null })),
    );
    expect(midDash[0]).toMatchObject({ title: "Nifty", source: "Sensex" });
  });

  test("the 50-item cap: 55 items in → 50 out (the first 50, document order)", async () => {
    const SUT = await freshSut();
    const xml = FEED(
      Array.from(
        { length: 55 },
        (_, i) => ITEM({ title: `Headline ${i}`, link: `https://news.google.com/rss/articles/h${i}?oc=5`, pubDate: PUB_DATE_SAME_DAY, source: null }),
      ).join(""),
    );
    const items = SUT.parseGoogleNewsRss(xml);
    expect(items.length).toBe(50);
    expect(items[49]!.title).toBe("Headline 49");
  });

  test("malformed XML → 0 items, never a crash; a titleless item is skipped; a linkless item is kept (link:null); CDATA + entities decode", async () => {
    const SUT = await freshSut();
    expect(SUT.parseGoogleNewsRss("")).toEqual([]);
    expect(SUT.parseGoogleNewsRss("<html>consent wall</html>")).toEqual([]);
    expect(SUT.parseGoogleNewsRss("<<<>>>&amp;")).toEqual([]);
    expect(SUT.parseGoogleNewsRss("<rss version=\"2.0\"><channel></channel></rss>")).toEqual([]);
    const mixed = SUT.parseGoogleNewsRss(
      FEED(

        ITEM({ title: "", link: LINK_1, pubDate: PUB_DATE_SAME_DAY, source: null }) +

          ITEM({ title: "A &amp; B announce merger", link: null, pubDate: null, source: null }) +

          `<item><title><![CDATA[CDATA headline - The Hindu]]></title><link>https://news.google.com/rss/articles/cdata?oc=5</link><pubDate>${PUB_DATE_SAME_DAY}</pubDate></item>`,
      ),
    );
    expect(mixed).toEqual([
      { title: "A & B announce merger", link: null, pubDateKey: null, source: null },
      { title: "CDATA headline", link: "https://news.google.com/rss/articles/cdata?oc=5", pubDateKey: "2026-11-03", source: "The Hindu" },
    ]);
  });
});

describe("syncGoogleNewsForCompany — the honest sync half (network POISONED, db mocked)", () => {
  test("an unreachable feed (network throw) and a refused feed (503) → {ok:false, 0 rows, the pinned note} — never a throw", async () => {
    fetchResponse = null;
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toBe("Google News RSS unreachable from this network");
    expect(annRows.length).toBe(0);
    fetchResponse = { status: 503, body: "server error" };
    const refused = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(refused.ok).toBe(false);
    expect(refused.rowsWritten).toBe(0);
    expect(refused.note).toBe("Google News RSS unreachable from this network");
    expect(annRows.length).toBe(0);
  });

  test("a served feed → one Announcement row per item, the ONE URL called, the row shape pinned (ticker/category/source/link/date context)", async () => {
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(3);
    expect(fetchedUrls.length).toBe(1);
    expect(fetchedUrls[0]).toBe(SUT.googleNewsRssUrlFor("Reliance Industries"));
    expect(annRows.length).toBe(3);
    expect(annRows[0]).toMatchObject({
      ticker: "RELIANCE",
      companyName: "Reliance Industries",
      dateKey: "2026-11-03",
      category: "news",
      title: "Reliance Industries posts 12% rise in Q2 profit",
      snippet: "via Economic Times",
      url: LINK_1,
      source: "Google News RSS",
      sourceRef: null,
    });
    expect(annRows[0]!.occurredAt).toEqual(new Date("2026-11-03T00:00:00.000Z"));

    const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    expect(annRows[1]).toMatchObject({ title: "Banks rally as RBI holds rates steady", url: LINK_2, snippet: null, dateKey: todayIst });
    expect(annRows[2]).toMatchObject({
      title: "Reliance Retail to add 500 stores this fiscal",
      url: LINK_3,
      snippet: "via Moneycontrol",
      dateKey: "2026-11-03",
    });
  });

  test("maxItems caps the write (the first N items only)", async () => {
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE", { maxItems: 2 });
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(annRows.length).toBe(2);
    expect(annRows.map((r) => r.url)).toEqual([LINK_1, LINK_2]);
  });

  test("the sacred dedupe: a link that already exists in Announcement (ANY ticker, any lane) is NEVER re-written; a re-fetch of the same feed writes 0", async () => {

    annRows.push(SEED_ROW({ ticker: "TCS", companyName: "Tata Consultancy Services", url: LINK_1, title: "Prior lane headline" }));
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(annRows.filter((r) => r.url === LINK_1).length).toBe(1);

    bustCache();
    const again = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(0);
    expect(annRows.length).toBe(3);
  });

  test("the unique-key belt: a same (ticker|dateKey|category|title) row from another lane blocks the write — never a constraint crash", async () => {

    annRows.push(
      SEED_ROW({
        ticker: "RELIANCE",
        dateKey: "2026-11-03",
        title: "Reliance Retail to add 500 stores this fiscal",
        url: "https://old-lane.example/other-link",
        source: "z-ai web search",
      }),
    );
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(annRows.filter((r) => r.title === "Reliance Retail to add 500 stores this fiscal").length).toBe(1);
  });

  test("a 200 body with no parsable items → the honest empty (ok:false), nothing written, never cached", async () => {
    fetchResponse = { status: 200, body: "<html>consent wall</html>" };
    const SUT = await freshSut();
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("no parsable news items");
    expect(annRows.length).toBe(0);

    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const again = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(3);
    expect(fetchedUrls.length).toBe(2);
  });

  test("the 5-minute per-company cache: a second call inside the window serves WITHOUT a second fetch (and writes 0 new rows)", async () => {
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    const first = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(first.ok).toBe(true);
    expect(first.rowsWritten).toBe(3);

    fetchResponse = null;
    const again = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(0);
    expect(fetchedUrls.length).toBe(1);
  });

  test("a dedupe-read failure → nothing written (dedupe is sacred — a blind write is refused); a refused batch → {ok:false, 0 rows}", async () => {
    fetchResponse = { status: 200, body: THREE_ITEM_FEED };
    const SUT = await freshSut();
    findManyThrows = true;
    const res = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("dedupe is sacred");
    expect(annRows.length).toBe(0);
    findManyThrows = false;
    createManyThrows = true;
    const writeFail = await SUT.syncGoogleNewsForCompany("Reliance Industries", "RELIANCE");
    expect(writeFail.ok).toBe(false);
    expect(writeFail.rowsWritten).toBe(0);
    expect(writeFail.note).toContain("refused the batch");
  });

  test("an honest refuse on an empty company name or ticker — nothing fetched", async () => {
    const SUT = await freshSut();
    const noName = await SUT.syncGoogleNewsForCompany("   ", "RELIANCE");
    expect(noName.ok).toBe(false);
    expect(noName.rowsWritten).toBe(0);
    expect(noName.note).toContain("needs both a company name and a ticker");
    const noTicker = await SUT.syncGoogleNewsForCompany("Reliance Industries", "  ");
    expect(noTicker.ok).toBe(false);
    expect(noTicker.rowsWritten).toBe(0);
    expect(fetchedUrls.length).toBe(0);
  });
});
