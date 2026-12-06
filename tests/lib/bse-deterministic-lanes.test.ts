import { beforeEach, describe, expect, mock, test } from "bun:test";
import { resetHttpStateForTests } from "../../src/lib/market-data/http";

type SastRow = {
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
};
type RatingRow = {
  ticker: string;
  agency: string;
  action: string;
  rating: string;
  outlook: string | null;
  dateKey: string;
  sourceUrl: string | null;
  rationale: string | null;
};

let sastRows: SastRow[] = [];
let ratingRows: RatingRow[] = [];
let liveStocks: Array<{ bseCode: string | null; ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];

let feedResponse: Array<{ title: string; date: string | null; url: string | null; category: string | null; scripCode: string | null }> | null = null;

let servedUrls: string[] = [];

const fakeDb = {
  sastTrade: {
    findMany: async () => sastRows.map((r) => ({ companyName: r.companyName, dateKey: r.dateKey, person: r.person, type: r.type, title: r.title })),
    createMany: async (args: { data: SastRow[] }) => {
      sastRows.push(...args.data.map((d) => ({ ...d })));
      return { count: args.data.length };
    },
  },
  ratingActionRow: {
    findMany: async () => ratingRows.map((r) => ({ ticker: r.ticker, agency: r.agency, dateKey: r.dateKey, rating: r.rating, action: r.action })),
    createMany: async (args: { data: RatingRow[] }) => {
      ratingRows.push(...args.data.map((d) => ({ ...d })));
      return { count: args.data.length };
    },
  },
  liveStock: {
    findMany: async () => liveStocks.map((l) => ({ ...l })),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const FRESH_FEEDS = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=bse-deterministic-lanes-feed-bind"
);
const exchangeFeedsMaskFactory = () => ({ ...FRESH_FEEDS });
mock.module(require.resolve("@/lib/market-data/exchange-feeds"), exchangeFeedsMaskFactory);
mock.module("@/lib/market-data/exchange-feeds", exchangeFeedsMaskFactory);

const SUT_PATH = require.resolve("../../src/lib/market-data/bse-deterministic-lanes");
const FEEDS_PATH = require.resolve("../../src/lib/market-data/exchange-feeds");

beforeEach(() => {
  resetHttpStateForTests();
  sastRows = [];
  ratingRows = [];
  liveStocks = [];
  feedResponse = null;
  servedUrls = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    servedUrls.push(url);
    if (feedResponse == null) {
      return new Response("", { status: 403 });
    }

    const table = feedResponse.map((a) => ({
      NEWSSUB: a.title,
      SCRIP_CD: a.scripCode ?? "",
      news_submission_dt: a.date,
      ATTACHMENTNAME: a.category ?? "",
      URL: a.url ?? undefined,
    }));
    return new Response(JSON.stringify({ table }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
  if (require.cache[FEEDS_PATH]) delete require.cache[FEEDS_PATH];
});

const SUT = (await import(SUT_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/bse-deterministic-lanes");
const FEEDS = (await import(FEEDS_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/exchange-feeds");

describe("bseCategoryAnnouncementsUrl — the category encoding (pure, real)", () => {
  test("the category rides strCat URL-encoded exactly once", () => {
    const url = FEEDS.bseCategoryAnnouncementsUrl("Insider Trading / SAST");
    expect(url).toContain("strCat=Insider%20Trading%20%2F%20SAST&");
    expect(url).toContain("strSrc=notification");
    expect(url).not.toContain("%2520");
  });
});

describe("fetchBseSastDirect — the deterministic insider/SAST leg", () => {
  test("ok path: scrip-code resolution + the pure parsers + unique-key dedupe; the category URL is served", async () => {
    liveStocks = [
      { bseCode: "500325", ticker: "RELIANCE", name: "Reliance Industries Limited", sector: "Energy", marketCapCr: 1_900_000 },
      { bseCode: "500470", ticker: "TATASTEEL", name: "Tata Steel Limited", sector: "Metals", marketCapCr: 200_000 },
    ];
    feedResponse = [
      {

        title: "Shri Mukesh Ambani acquired 5,00,000 equity shares of Reliance Industries Limited",
        date: "2026-01-10 18:30:00",
        url: "https://www.bseindia.com/xml-data/corpfiling/AttachLive/x1.pdf",
        category: "INSIDER TRADING",
        scripCode: "500325",
      },
      {

        title: "5,00,000 equity shares of Tata Steel Limited sold by Tata Sons",
        date: "2026-01-11 19:00:00",
        url: null,
        category: null,
        scripCode: "500470",
      },
      {

        title: "Disclosure under regulation 7(3) of SEBI (PIT) Regulations",
        date: "2026-01-12 10:00:00",
        url: null,
        category: null,
        scripCode: "500325",
      },
      {

        title: "Shri Unknown Person bought shares of Acme Ltd",
        date: "2026-01-12 11:00:00",
        url: null,
        category: null,
        scripCode: "999999",
      },
    ];
    const r = await SUT.fetchBseSastDirect();
    expect(r.ok).toBe(true);
    expect(servedUrls).toHaveLength(1);
    expect(servedUrls[0]).toContain("strCat=Insider%20Trading%20%2F%20SAST");
    expect(r.rowsSeen).toBe(4);
    expect(r.rowsWritten).toBe(2);
    expect(r.skippedUnparsed).toBe(1);
    expect(r.skippedUnresolved).toBe(1);
    const buy = sastRows.find((x) => x.ticker === "RELIANCE")!;
    expect(buy.companyName).toBe("Reliance Industries Limited");
    expect(buy.type).toBe("BUY");
    expect(buy.person).toBe("Mukesh Ambani");
    expect(buy.sharesLakh).toBe(5);
    expect(buy.source).toBe("BSE Insider/SAST category feed (deterministic)");
    expect(buy.dateKey).toBe("2026-01-10");
    const sell = sastRows.find((x) => x.ticker === "TATASTEEL")!;
    expect(sell.type).toBe("SELL");

    const again = await SUT.fetchBseSastDirect();
    expect(again.rowsWritten).toBe(0);
    expect(sastRows).toHaveLength(2);
  });

  test("blocked feed (the datacenter reality) → honest degrade, nothing written, the note names the fallback", async () => {
    feedResponse = null;
    const r = await SUT.fetchBseSastDirect();
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(sastRows).toHaveLength(0);
    expect(r.note).toContain("Akamai blocks datacenter IPs");
  });
});

describe("fetchBseCreditRatingDirect — the deterministic credit-rating leg", () => {
  test("ok path: agency + grade + action parsed, scrip-code resolved, outlook read; unparsable rows counted", async () => {
    liveStocks = [{ bseCode: "532540", ticker: "TATAPOWER", name: "Tata Power Company Limited", sector: "Utilities", marketCapCr: 130_000 }];
    feedResponse = [
      {
        title: "Credit rating revision - CARE has downgraded the long term rating to AA- with negative outlook",
        date: "2026-01-15 17:00:00",
        url: "https://www.bseindia.com/xml-data/corpfiling/AttachLive/x2.pdf",
        category: "CREDIT RATING",
        scripCode: "532540",
      },
      {
        title: "ICRA reaffirms rating at AAA (CE) - stable outlook",
        date: "2026-01-16 12:00:00",
        url: null,
        category: null,
        scripCode: "532540",
      },
      {

        title: "Rating announcement with no agency mentioned",
        date: "2026-01-17 09:00:00",
        url: null,
        category: null,
        scripCode: "532540",
      },
    ];
    const r = await SUT.fetchBseCreditRatingDirect();
    expect(r.ok).toBe(true);
    expect(servedUrls[0]).toContain("strCat=Credit%20Rating");
    expect(r.rowsWritten).toBe(2);
    expect(r.skippedUnparsed).toBe(1);
    const downgrade = ratingRows.find((x) => x.action === "DOWNGRADE")!;
    expect(downgrade.ticker).toBe("TATAPOWER");
    expect(downgrade.agency).toBe("CARE");
    expect(downgrade.rating).toBe("AA-");
    expect(downgrade.outlook).toBe("NEGATIVE");
    expect(downgrade.dateKey).toBe("2026-01-15");
    const reaffirm = ratingRows.find((x) => x.action === "RETAIN")!;
    expect(reaffirm.rating).toBe("AAA");
    expect(reaffirm.outlook).toBe("STABLE");

    expect((await SUT.fetchBseCreditRatingDirect()).rowsWritten).toBe(0);
  });

  test("blocked feed → honest degrade, never a throw", async () => {
    feedResponse = null;
    const r = await SUT.fetchBseCreditRatingDirect();
    expect(r.ok).toBe(false);
    expect(ratingRows).toHaveLength(0);
    expect(r.note).toContain("Akamai blocks datacenter IPs");
  });
});
