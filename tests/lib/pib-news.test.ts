import { beforeEach, describe, expect, mock, test } from "bun:test";

let fetchResponse: { status: number; body: string } | null = null;

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/pib-news");

beforeEach(() => {
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    if (fetchResponse.status !== 200) {
      return new Response("refused", { status: fetchResponse.status });
    }
    return new Response(fetchResponse.body, { status: 200, headers: { "content-type": "application/rss+xml" } });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccPibNews?: unknown }).__ccPibNews = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const ENGLISH_ITEM = `
<item>
  <title><![CDATA[Cabinet approves PLI scheme for pharmaceuticals worth Rs 15,000 crore]]></title>
  <link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=123456</link>
  <description><![CDATA[The Union Cabinet approved the production-linked incentive scheme for the pharma sector.]]></description>
  <pubDate>Thu, 30 Oct 2026 12:00:00 GMT</pubDate>
</item>`;

const HINDI_ITEM = `
<item>
  <title><![CDATA[कैबिनेट ने फार्मा क्षेत्र के लिए PLI योजना को मंजूरी दी]]></title>
  <link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=123457</link>
  <description><![CDATA[हिंदी विज्ञप्ति — यह आइटम फ़िल्टर होना चाहिए।]]></description>
  <pubDate>Thu, 30 Oct 2026 11:00:00 GMT</pubDate>
</item>`;

const FEED = (items: string) =>
  `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Press Information Bureau </title><description>Press Information Bureau</description>${items}</channel></rss>`;

describe("parsePibRss — the pure parse + the English-only filter", () => {
  test("an English item parses: title/link/description decoded, pubDate kept", async () => {
    const SUT = await freshSut();
    const items = SUT.parsePibRss(FEED(ENGLISH_ITEM));
    expect(items.length).toBe(1);
    expect(items[0]!.title).toBe("Cabinet approves PLI scheme for pharmaceuticals worth Rs 15,000 crore");
    expect(items[0]!.link).toBe("https://pib.gov.in/PressReleaseIframePage.aspx?PRID=123456");
    expect(items[0]!.description).toContain("production-linked incentive");
    expect(items[0]!.pubDate).toBe("Thu, 30 Oct 2026 12:00:00 GMT");
  });

  test("a Hindi-script item (title OR description) is SKIPPED whole — English-only (Rule 1)", async () => {
    const SUT = await freshSut();

    expect(SUT.parsePibRss(FEED(HINDI_ITEM)).length).toBe(0);

    const mixed = SUT.parsePibRss(FEED(HINDI_ITEM + ENGLISH_ITEM));
    expect(mixed.length).toBe(1);
    expect(mixed[0]!.link).toContain("PRID=123456");

    expect(SUT.hasDevanagari("कैबिनेट")).toBe(true);
    expect(SUT.hasDevanagari("Cabinet approves")).toBe(false);
    expect(SUT.hasDevanagari("English with देवनागरी mixed")).toBe(true);
  });

  test("items without a title or a link are skipped; HTML + entities decode; an empty/garbage XML is an honest []", async () => {
    const SUT = await freshSut();
    const noTitle = `<item><link>https://pib.gov.in/x</link></item>`;
    const noLink = `<item><title>Policy</title></item>`;
    expect(SUT.parsePibRss(FEED(noTitle + noLink)).length).toBe(0);
    const html = SUT.parsePibRss(
      FEED(`<item><title>PM addresses &lt;b&gt;tribunal&lt;/b&gt; event</title><link>https://pib.gov.in/y</link></item>`),
    );
    expect(html[0]!.title).toBe("PM addresses <b>tribunal</b> event");
    expect(SUT.parsePibRss("")).toEqual([]);
    expect(SUT.parsePibRss("<not-rss></not-rss>")).toEqual([]);
  });
});

describe("fetchPibNews — the honest-degrade fetch half (network POISONED)", () => {
  test("200 with a real feed → English items served, deduped by link", async () => {
    fetchResponse = { status: 200, body: FEED(ENGLISH_ITEM + ENGLISH_ITEM) };
    const SUT = await freshSut();
    const items = await SUT.fetchPibNews(25);
    expect(items.length).toBe(1);
    expect(items[0]!.title).toContain("PLI scheme");
  });

  test("a refused feed (500) → an honest empty, never a throw, and the empty is NEVER cached", async () => {
    fetchResponse = { status: 500, body: "error page" };
    const SUT = await freshSut();
    expect(await SUT.fetchPibNews(25)).toEqual([]);

    fetchResponse = { status: 200, body: FEED(ENGLISH_ITEM) };
    const again = await SUT.fetchPibNews(25);
    expect(again.length).toBe(1);
  });

  test("an unreachable feed (network throw) → an honest empty, never a throw", async () => {
    fetchResponse = null;
    const SUT = await freshSut();
    expect(await SUT.fetchPibNews(25)).toEqual([]);
  });

  test("the 5-minute shared cache: a served result is served again WITHOUT a second fetch", async () => {
    fetchResponse = { status: 200, body: FEED(ENGLISH_ITEM) };
    const SUT = await freshSut();
    expect((await SUT.fetchPibNews(25)).length).toBe(1);

    fetchResponse = null;
    expect((await SUT.fetchPibNews(25)).length).toBe(1);
  });
});
