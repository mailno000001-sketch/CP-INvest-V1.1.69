import { afterEach, afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear } from "../../src/lib/market-data/cache";
import type { SearchHit } from "../../src/lib/ai/universal";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

const FRONT = "FRONT_MARKER_XYZ";
const TAIL = "TAIL_MARKER_QQQ";

const LONG_ORDER_SNIPPET = "A".repeat(80) + FRONT + "B".repeat(64) + "C".repeat(40) + TAIL + "D".repeat(500);

const ORDER_HITS: SearchHit[] = [
  {
    url: "https://et.example/hal-order-83-lca",
    name: "HAL wins ₹5,400 crore order for 83 LCA Mk1A jets",
    snippet: LONG_ORDER_SNIPPET,
    host_name: "et.example",
    date: "2026-09-02",
  },
  {
    url: "https://et.example/hal-loa-shakti",
    name: "HAL receives LoA for 25 Shakti helicopter engines",
    snippet: "Letter of award signed with the defence ministry for engine overhauls.",
    host_name: "et.example",
    date: "",
  },
  { url: "", name: "junk hit without a URL", snippet: "dropped by toNewsItems", host_name: "x.example", date: "" },
];
ORDER_HITS.push({ ...ORDER_HITS[0]! });

const PLAN_HITS: SearchHit[] = [
  {
    url: "https://bs.example/hal-capex-nagpur",

    name: "HAL board approves capex plan for Nagpur greenfield helicopter plant",
    snippet: "The investment adds a new factory under Make in India; production starts in two years.",
    host_name: "bs.example",
    date: "2026-08-21",
  },
];

const OUTLOOK_HITS: SearchHit[] = [
  {

    url: "https://jb.example/hal-target-raised",
    name: "HAL target price raised to ₹5,200 on strong demand outlook",
    snippet: "Jefferies raised the target citing margin tailwinds and demand visibility.",
    host_name: "jb.example",
    date: "2026-09-10",
  },
];

const NEWS_HITS: SearchHit[] = [
  {
    url: "https://mc.example/hal-q2-results",
    name: "HAL Q2 results: net profit rises 12%",

    snippet: "Quarterly earnings beat street views on higher other income.",
    host_name: "mc.example",
    date: "2026-09-14",
  },
  {
    url: "https://bs.example/hal-sebi-notice",
    name: "SEBI seeks clarification from HAL on disclosure delays",
    snippet: "The regulator issued a notice on delayed intimation of a board meeting.",
    host_name: "bs.example",
    date: "2026-09-12",
  },
  {

    url: "https://jb.example/hal-target-raised",
    name: "HAL outlook after results — what analysts say",
    snippet: "Post-result analyst commentary on the defence major.",
    host_name: "jb.example",
    date: "2026-09-11",
  },
];

function defaultHitsFor(query: string): SearchHit[] {
  if (query.endsWith("order win contract secured")) return ORDER_HITS;
  if (query.endsWith("expansion plan capex investment future")) return PLAN_HITS;
  if (query.endsWith("analyst target price outlook growth")) return OUTLOOK_HITS;
  if (query.endsWith("latest news")) return NEWS_HITS;
  return [];
}

const mcItem = (title: string, link: string) =>
  `<item><title>${title}</title><link>${link}</link><description>Live feed description for the story.</description><pubDate>Wed, 10 Sep 2026 09:30:00 +0530</pubDate></item>`;
const rss = (items: string[]) => `<rss><channel>${items.join("")}</channel></rss>`;

const MC_MATCHED = [
  mcItem("Hindustan Aeronautics shares hit 52-week high on defence rally", "https://m.example/hal-52w"),
  mcItem("Hindustan Aeronautics board approves final dividend of ₹25", "https://m.example/hal-div"),
];
const MC_UNMATCHED = [
  mcItem("Sensex falls 400 points as global cues weaken", "https://m.example/sensex"),
  mcItem("RBI holds repo rate steady at 5.5 per cent", "https://m.example/rbi"),
];
const MC_RICH = [
  mcItem("Hindustan Aeronautics shares hit 52-week high", "https://m.example/hal-52w"),
  mcItem("Hindustan Aeronautics board approves dividend", "https://m.example/hal-div"),
  mcItem("Hindustan Aeronautics to consider fund raise", "https://m.example/hal-raise"),
  mcItem("Hindustan Aeronautics stock in focus post results", "https://m.example/hal-focus"),
  mcItem("Hindustan Aeronautics announces record date", "https://m.example/hal-record"),
];
let mcBusinessXml = rss([...MC_MATCHED, ...MC_UNMATCHED]);

const DDG_HTML =
  "<html><body>" +
  '<a class="result__a" href="https://ddg.example/hal-ddg-order">HAL wins engine overhaul order via keyless fallback</a>' +
  '<div class="result__snippet">The keyless fallback surfaced an order win announcement for the defence major.</div>' +
  "</body></html>";

const LLM_GOOD = JSON.stringify({
  ordersSummary: "HAL secured a repeat order for 83 LCA Mk1A fighters worth about ₹5,400 crore, adding to the order book.",
  plansSummary: "The board approved roughly ₹8,000 crore of capex for a greenfield helicopter plant at Nagpur.",
  outlook: "Analysts raised targets on order book visibility. Watch execution milestones and working capital through FY27.",
  growthDrivers: [
    "Fighter jet order pipeline",
    "Helicopter MRO growth",
    "Export ambitions",
    "Operating leverage",
    "Monetisation of non-core land",
    "Sixth driver that survives the cap",
    "Seventh driver",
    "Eighth driver",
  ],
  risks: ["Execution delays", "Working capital spikes", "Client concentration", "Fourth risk", "Fifth risk"],
  analystView: "Jefferies raised its target to ₹5,200.",
});

interface InvokeArgs {
  query: string;
  num?: number;
  recency_days?: number;
}

let sdkCreateHook: () => Promise<void> = async () => {};
let sdkInvokeImpl: (args: InvokeArgs) => Promise<unknown> = async (args) => defaultHitsFor(args.query);
let llmContent: string | null = LLM_GOOD;
let llmCreateCalls = 0;
let llmMessages: Array<{ role?: string; content?: string }> = [];
let llmParams: Record<string, unknown> | null = null;
let searchCalls = 0;
let searchQueries: string[] = [];
let searchArgs: InvokeArgs[] = [];

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => {
      await sdkCreateHook();
      return {
        chat: {
          completions: {
            create: async (params: { messages?: Array<{ role?: string; content?: string }> } & Record<string, unknown>) => {
              llmCreateCalls++;
              llmParams = params;
              llmMessages = params.messages ?? [];
              if (llmContent == null) throw new Error("LLM synthesis unavailable (test fixture)");
              return { choices: [{ message: { role: "assistant", content: llmContent } }] };
            },
          },
        },
        functions: {
          invoke: async (name: string, args: InvokeArgs) => {
            if (name !== "web_search") throw new Error(`unexpected function invoke: ${name}`);
            searchCalls++;
            searchQueries.push(args.query);
            searchArgs.push({ query: args.query, num: args.num, recency_days: args.recency_days });
            return sdkInvokeImpl(args);
          },
        },
      };
    },
  },
}));

let announcementRows: Array<Record<string, unknown>> = [];
let announcementThrows = false;
const dayKeyAgoIntel = (days: number): string =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const __dbFactory = () => ({
  db: {
    appSetting: {

      findUnique: async () => null,
    },
    announcement: {
      findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number }) => {
        if (announcementThrows) throw new Error("db exploded: SELECT * FROM Announcement");
        const where = (args?.where ?? {}) as Record<string, unknown>;
        let rows = announcementRows.filter((r) => {
          if (where.ticker != null && r.ticker !== where.ticker) return false;
          if (where.category != null && r.category !== where.category) return false;
          const dk = where.dateKey as { gte?: string } | undefined;
          if (dk != null && dk.gte != null && String(r.dateKey) < dk.gte) return false;
          return true;
        });
        rows = [...rows].sort(
          (a, b) =>
            String(b.dateKey).localeCompare(String(a.dateKey)) ||
            new Date(b.createdAt as string).getTime() - new Date(a.createdAt as string).getTime(),
        );
        if (typeof args?.take === "number") rows = rows.slice(0, args.take);
        return rows.map((r) => ({ ...r }));
      },
    },
  },
});
mock.module("@/lib/db", __dbFactory);

mock.module(require.resolve("@/lib/db"), __dbFactory);

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=intelligence-prompt-universal-real"
)) as typeof import("../../src/lib/ai/universal");
const universalFactory = () => ({ ...realUniversal });
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);

const INTEL_PATH = require.resolve("../../src/lib/market-data/intelligence");
if (require.cache[INTEL_PATH]) delete require.cache[INTEL_PATH];
const { getCompanyIntelligence, storedNewsToItems, ZAI_NOT_CONFIGURED_NOTE, ZAI_RATE_LIMITED_NOTE, clearRateLimitMemoForTests } = (await import(
  INTEL_PATH + "?iso=intelligence-prompt-test"
)) as typeof import("../../src/lib/market-data/intelligence");

const realFetch = globalThis.fetch;
let fetchCalls: string[] = [];
let ddgHtml: string | null = null;

const MC_GLOBAL = globalThis as typeof globalThis & { __ccMcNews?: unknown };

function stubFetch(): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push(u);
    if (u.includes("moneycontrol.com/rss/business.xml")) return new Response(mcBusinessXml, { status: 200 });
    if (u.includes("moneycontrol.com/rss/latest.xml")) return new Response(rss([]), { status: 200 });
    if (u.includes("html.duckduckgo.com")) {
      if (ddgHtml) return new Response(ddgHtml, { status: 200 });
      return new Response("", { status: 404 });
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

beforeEach(() => {
  cacheClear("intel:");
  clearRateLimitMemoForTests();
  MC_GLOBAL.__ccMcNews = undefined;
  fetchCalls = [];
  ddgHtml = null;
  mcBusinessXml = rss([...MC_MATCHED, ...MC_UNMATCHED]);
  announcementRows = [];
  announcementThrows = false;
  sdkCreateHook = async () => {};
  sdkInvokeImpl = async (args) => defaultHitsFor(args.query);
  llmContent = LLM_GOOD;
  llmCreateCalls = 0;
  llmMessages = [];
  llmParams = null;
  searchCalls = 0;
  searchQueries = [];
  searchArgs = [];
  realUniversal.invalidateAiClientCache();
  globalThis.fetch = stubFetch();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  cacheClear("intel:");
  MC_GLOBAL.__ccMcNews = undefined;

  sdkCreateHook = async () => {};
  sdkInvokeImpl = async () => [];
  llmContent = null;
});

describe("getCompanyIntelligence — prompt shaping (the LLM synthesis context)", () => {
  test("the prompt carries the company, ONLY the orders/plans/outlook sections, the strict-JSON shape, and the bounded snippets", async () => {
    await getCompanyIntelligence("HAL", "Hindustan Aeronautics (HAL)");

    expect(llmCreateCalls).toBe(1);
    expect(llmMessages).toHaveLength(2);

    const sys = llmMessages[0] as { role?: string; content: string };
    expect(sys.role).toBe("system");
    expect(sys.content).toContain("precise equity research assistant for Indian markets (NSE/BSE)");
    expect(sys.content).toContain("never invent facts, numbers, or events");
    expect(sys.content).toContain("STRICT JSON only, no markdown fences");

    const user = llmMessages[1] as { role?: string; content: string };
    expect(user.role).toBe("user");

    expect(user.content).toContain("Company: Hindustan Aeronautics\n");
    expect(user.content).toContain("Recent search snippets (JSON):");

    expect(user.content).toContain("HAL wins ₹5,400 crore order for 83 LCA Mk1A jets");
    expect(user.content).toContain("HAL board approves capex plan for Nagpur greenfield helicopter plant");
    expect(user.content).toContain("HAL target price raised to ₹5,200 on strong demand outlook");

    expect(user.content).toContain('"ordersSummary"');
    expect(user.content).toContain('"plansSummary"');
    expect(user.content).toContain('"outlook"');
    expect(user.content).toContain('"growthDrivers"');
    expect(user.content).toContain('"risks"');
    expect(user.content).toContain('"analystView"');

    expect(user.content).toContain(FRONT);

    expect(user.content).not.toContain(TAIL);

    expect(user.content).not.toContain("HAL Q2 results: net profit rises 12%");
    expect(user.content).not.toContain("SEBI seeks clarification");

    expect(llmParams?.temperature).toBe(0.2);
    expect(llmParams?.thinking).toEqual({ type: "disabled" });
  }, 10_000);

  test("a blank company name honestly falls back to the ticker — for the queries AND the prompt", async () => {
    const r = await getCompanyIntelligence("TATATECH", "   ");
    expect(searchQueries[0]).toBe("TATATECH order win contract secured");
    const user = llmMessages[1] as { content: string };
    expect(user.content).toContain("Company: TATATECH\n");
    expect(r.companyName).toBe("TATATECH");
    expect(r.ticker).toBe("TATATECH");
  }, 10_000);
});

describe("getCompanyIntelligence — the four search angles + result folding", () => {
  test("sequential angle searches with their exact num/recency windows; hits folded, deduped and categorised", async () => {
    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");

    expect(searchQueries).toEqual([
      "Hindustan Aeronautics order win contract secured",
      "Hindustan Aeronautics expansion plan capex investment future",
      "Hindustan Aeronautics analyst target price outlook growth",
      "Hindustan Aeronautics latest news",
    ]);
    expect(searchArgs.map((a) => a.num)).toEqual([8, 8, 8, 10]);
    expect(searchArgs.map((a) => a.recency_days)).toEqual([180, 180, 120, 30]);

    expect(r.orders.items).toHaveLength(2);
    const o0 = r.orders.items[0]!;
    expect(o0.title).toBe("HAL wins ₹5,400 crore order for 83 LCA Mk1A jets");
    expect(o0.url).toBe("https://et.example/hal-order-83-lca");
    expect(o0.source).toBe("et.example");
    expect(o0.date).toBe("2026-09-02");
    expect(o0.category).toBe("order");

    expect(o0.snippet).toHaveLength(500);
    expect(o0.snippet).toContain(FRONT);
    expect(o0.snippet).toContain(TAIL);
    expect(r.orders.items[1]!.date).toBeNull();

    expect(r.plans.items).toHaveLength(1);
    expect(r.plans.items[0]!.category).toBe("plan");

    const byUrl = (u: string) => r.latestNews.find((i) => i.url === u);
    expect(byUrl("https://mc.example/hal-q2-results")!.category).toBe("result");
    expect(byUrl("https://bs.example/hal-sebi-notice")!.category).toBe("regulatory");

    expect(byUrl("https://jb.example/hal-target-raised")!.category).toBe("outlook");

    expect(r.latestNews[0]!.source).toBe("Moneycontrol (live RSS)");
    expect(r.latestNews[0]!.category).toBe("news");
    expect(r.latestNews[0]!.url).toBe("https://m.example/hal-52w");
    expect(r.latestNews[0]!.date).toBeTruthy();
    expect(r.latestNews[1]!.source).toBe("Moneycontrol (live RSS)");

    const dupCount = r.latestNews.filter((i) => i.url === "https://jb.example/hal-target-raised").length;
    expect(dupCount).toBe(1);

    const urls = r.latestNews.map((i) => i.url);
    expect(new Set(urls).size).toBe(urls.length);

    expect(r.latestNews).toHaveLength(5);

    expect(r.ticker).toBe("HAL");
    expect(r.companyName).toBe("Hindustan Aeronautics");
    expect(r.degraded).toBeUndefined();
    expect(r.fetchedAt).toBeTruthy();
  }, 10_000);
});

describe("getCompanyIntelligence — the Moneycontrol live leg (v4.15 missing-only cascade)", () => {
  test("rich live coverage (>=4 matched) -> the 'latest news' AI search is SKIPPED and the live items LEAD", async () => {
    mcBusinessXml = rss(MC_RICH);
    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");

    expect(searchQueries).toHaveLength(3);
    expect(searchQueries.some((q) => q.endsWith("latest news"))).toBe(false);

    expect(r.latestNews.slice(0, 5).map((i) => i.source)).toEqual([
      "Moneycontrol (live RSS)",
      "Moneycontrol (live RSS)",
      "Moneycontrol (live RSS)",
      "Moneycontrol (live RSS)",
      "Moneycontrol (live RSS)",
    ]);
    expect(r.latestNews[0]!.url).toBe("https://m.example/hal-52w");

    expect(r.latestNews.some((i) => i.url === "https://jb.example/hal-target-raised")).toBe(true);
    expect(r.latestNews).toHaveLength(6);
    expect(llmCreateCalls).toBe(1);
  }, 10_000);

  test("thin live coverage (<4 matched) -> the 'latest news' AI search still runs (pinned by the default fixture)", async () => {

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(searchQueries.some((q) => q.endsWith("latest news"))).toBe(true);
    expect(searchQueries).toHaveLength(4);
    expect(r.latestNews.some((i) => i.url === "https://mc.example/hal-q2-results")).toBe(true);
  }, 10_000);
});

describe("getCompanyIntelligence — honest degradation", () => {
  test("LLM synthesis throwing -> the dossier still returns with the honest fallback summaries — NEVER throws", async () => {
    llmContent = null;
    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");

    expect(llmCreateCalls).toBe(1);
    expect(r.orders.summary).toBe("No recent order announcements found in live search.");
    expect(r.plans.summary).toBe("No public expansion/capex plans found in live search.");
    expect(r.future.outlook).toBe("No forward-looking commentary found in live search.");
    expect(r.future.growthDrivers).toEqual([]);
    expect(r.future.risks).toEqual([]);
    expect(r.future.analystView).toBeNull();
    expect(r.degraded).toBeUndefined();

    expect(r.orders.items).toHaveLength(2);
    expect(r.latestNews).toHaveLength(5);
    expect(r.fetchedAt).toBeTruthy();
  }, 10_000);

  test("one search angle failing -> the keyless DuckDuckGo fallback is consulted and its hit keeps the section alive", async () => {
    sdkInvokeImpl = async (args) => {
      if (args.query.endsWith("order win contract secured")) throw new Error("web_search 429 Too Many Requests");
      return defaultHitsFor(args.query);
    };
    ddgHtml = DDG_HTML;

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");

    const ddg = fetchCalls.filter((u) => u.includes("html.duckduckgo.com"));
    expect(ddg.length).toBeGreaterThanOrEqual(1);
    expect(ddg[0]).toContain("html.duckduckgo.com/html");
    expect(ddg[0]).toContain("df=y");
    expect(ddg[0]).toContain("order+win+contract+secured");

    const ddgItem = r.orders.items.find((i) => i.url === "https://ddg.example/hal-ddg-order");
    expect(ddgItem).toBeDefined();
    expect(ddgItem!.source).toBe("ddg.example");
    expect(ddgItem!.category).toBe("order");
    expect(ddgItem!.date).toBeNull();

    expect(r.plans.items[0]!.url).toBe("https://bs.example/hal-capex-nagpur");

    const user = llmMessages[1] as { content: string };
    expect(user.content).toContain("keyless fallback surfaced an order win announcement");
    expect(llmCreateCalls).toBe(1);
  }, 10_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("every search empty + no live RSS match -> an honest 'no search results' REJECTION, never cached as a shell (the 90s memo degrades the immediate retry honestly)", async () => {
    sdkInvokeImpl = async () => [];
    mcBusinessXml = rss(MC_UNMATCHED);

    await expect(getCompanyIntelligence("HAL", "Hindustan Aeronautics")).rejects.toThrow(
      /no search results for Hindustan Aeronautics \(possibly rate-limited\)/,
    );
    expect(searchCalls).toBe(4);
    expect(llmCreateCalls).toBe(0);

    const afterFirst = searchCalls;
    const second = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(searchCalls).toBe(afterFirst);
    expect(second.degradedNote).toContain(ZAI_RATE_LIMITED_NOTE);
  }, 15_000);

  test("no AI key anywhere -> the designed degraded dossier (honest note in every section, nothing fabricated)", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    mcBusinessXml = rss(MC_UNMATCHED);

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.degraded).toBe(true);
    expect(r.degradedNote).toContain("Settings");
    expect(r.orders.summary).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.plans.summary).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.future.outlook).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.latestNews).toEqual([]);
    expect(llmCreateCalls).toBe(0);
    expect(ZAI_NOT_CONFIGURED_NOTE).toContain("API key");
  }, 10_000);

  test("no AI key + rich live RSS coverage -> the degraded dossier KEEPS the keyless live news (Rule 15: fetched data is never dropped)", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    mcBusinessXml = rss(MC_RICH);

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.degraded).toBe(true);
    expect(r.latestNews.slice(0, 5).every((i) => i.source === "Moneycontrol (live RSS)")).toBe(true);
    expect(r.orders.summary).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.plans.summary).toBe(ZAI_NOT_CONFIGURED_NOTE);
    expect(r.orders.items).toEqual([]);
    expect(r.future.growthDrivers).toEqual([]);
    expect(r.future.analystView).toBeNull();
    expect(llmCreateCalls).toBe(0);
  }, 10_000);
});

describe("getCompanyIntelligence — the stored per-company news lane (Round-3 Wave 4 A)", () => {

  function seedStoredNews(): void {
    announcementRows = [
      {
        ticker: "HAL",
        category: "news",
        dateKey: dayKeyAgoIntel(3),
        createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        title: "HAL bags ₹2,000 crore missile order from Indian Air Force",
        snippet: "The order win lifts the order book to record levels.",
        url: "https://gn.example/hal-missile-order",
        source: "google-news-rss",
      },
      {
        ticker: "HAL",
        category: "news",
        dateKey: dayKeyAgoIntel(6),
        createdAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
        title: "HAL Q2 profit rises 14% on defence demand",
        snippet: null,
        url: "https://gn.example/hal-q2-profit",
        source: "google-news-rss",
      },
      {
        ticker: "HAL",
        category: "news",
        dateKey: dayKeyAgoIntel(9),
        createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
        title: "HAL announces dividend of ₹25 per share",
        snippet: "Record date next month.",
        url: null,
        source: "google-news-rss",
      },
    ];
  }

  test("PURE storedNewsToItems: rows map to NewsItems labelled \"(stored)\", null snippet → \"\", linkless → \"\", blank title dropped, cap 12", () => {
    const rows = [
      { title: "Headline one", snippet: "Snippet one", url: "https://x.example/1", dateKey: "2026-11-01", source: "google-news-rss" },
      { title: "Headline two", snippet: null, url: null, dateKey: null, source: "google-news-rss" },
      { title: "   ", snippet: "blank titles are never items", url: "https://x.example/3", dateKey: "2026-11-02", source: "google-news-rss" },
      ...Array.from({ length: 14 }, (_, i) => ({
        title: `Filler headline ${i + 1}`,
        snippet: "s",
        url: `https://x.example/f${i}`,
        dateKey: "2026-11-03",
        source: "google-news-rss",
      })),
    ];
    const items = storedNewsToItems(rows);
    expect(items).toHaveLength(12);
    expect(items[0]).toEqual({
      title: "Headline one",
      snippet: "Snippet one",
      url: "https://x.example/1",
      source: "google-news-rss (stored)",
      date: "2026-11-01",
      category: "news",
    });
    expect(items[1]!.snippet).toBe("");
    expect(items[1]!.url).toBe("");
    expect(items[1]!.date).toBeNull();
    expect(items.every((i) => i.source.endsWith(" (stored)"))).toBe(true);
    expect(items.some((i) => i.title.includes("blank"))).toBe(false);
  });

  test("degraded path (no AI key): the stored rows LEAD the keyless live news, newest first, labelled with the lane that wrote them", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    mcBusinessXml = rss(MC_MATCHED);
    seedStoredNews();

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.degraded).toBe(true);
    expect(r.latestNews).toHaveLength(5);

    expect(r.latestNews.slice(0, 3).map((i) => i.title)).toEqual([
      "HAL bags ₹2,000 crore missile order from Indian Air Force",
      "HAL Q2 profit rises 14% on defence demand",
      "HAL announces dividend of ₹25 per share",
    ]);
    expect(r.latestNews.slice(0, 3).every((i) => i.source === "google-news-rss (stored)")).toBe(true);
    expect(r.latestNews.slice(0, 3).every((i) => i.category === "news")).toBe(true);

    expect(r.latestNews.slice(3).every((i) => i.source === "Moneycontrol (live RSS)")).toBe(true);
  });

  test("degraded path: a stored row whose URL matches a live item never repeats the story (URL dedupe, both directions)", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    mcBusinessXml = rss(MC_MATCHED);
    announcementRows = [
      {
        ticker: "HAL",
        category: "news",
        dateKey: dayKeyAgoIntel(2),
        createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        title: "Stored headline repeating the 52-week-high story",
        snippet: "Same story, stored lane.",
        url: "https://m.example/hal-52w",
        source: "google-news-rss",
      },
      {
        ticker: "HAL",
        category: "news",
        dateKey: dayKeyAgoIntel(2),
        createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        title: "Stored duplicate of itself (same URL twice in the lane)",
        snippet: "A duplicate stored row never repeats either.",
        url: "https://m.example/hal-52w",
        source: "google-news-rss",
      },
    ];

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");

    expect(r.latestNews).toHaveLength(2);
    expect(r.latestNews.every((i) => i.source === "Moneycontrol (live RSS)")).toBe(true);
  });

  test("the stored read is honest about scope: another ticker's rows, non-news categories and >30-day-old rows never surface", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    mcBusinessXml = rss(MC_UNMATCHED);
    announcementRows = [
      { ticker: "HAL", category: "news", dateKey: dayKeyAgoIntel(3), createdAt: new Date().toISOString(), title: "In-scope stored row", snippet: "s", url: "https://gn.example/in", source: "google-news-rss" },
      { ticker: "OTHERCO", category: "news", dateKey: dayKeyAgoIntel(3), createdAt: new Date().toISOString(), title: "Another company's stored row", snippet: "s", url: "https://gn.example/other", source: "google-news-rss" },
      { ticker: "HAL", category: "board-meeting", dateKey: dayKeyAgoIntel(3), createdAt: new Date().toISOString(), title: "A non-news category row", snippet: "s", url: "https://gn.example/board", source: "bse-corp-calendar" },
      { ticker: "HAL", category: "news", dateKey: dayKeyAgoIntel(40), createdAt: new Date().toISOString(), title: "A 40-day-old stored row", snippet: "s", url: "https://gn.example/old", source: "google-news-rss" },
    ];

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.latestNews).toHaveLength(1);
    expect(r.latestNews[0]!.title).toBe("In-scope stored row");
    expect(r.latestNews[0]!.source).toBe("google-news-rss (stored)");
  });

  test("an unreadable Announcement table is an honest empty — the stored lane NEVER breaks the briefing (never throws)", async () => {
    sdkCreateHook = async () => {
      throw new Error("zai configuration file not found at .z-ai-config");
    };
    announcementThrows = true;
    const r = await getCompanyIntelligence("HALN1", "Hindustan Aeronautics");
    expect(r.degraded).toBe(true);

    expect(r.latestNews).toHaveLength(2);
    expect(r.latestNews.every((i) => i.source === "Moneycontrol (live RSS)")).toBe(true);
  });

  test("normal cached path: the stored rows LEAD the live-first merge ahead of the Moneycontrol matches, then the searched items", async () => {
    seedStoredNews();

    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.degraded).toBeFalsy();
    expect(r.latestNews.slice(0, 3).every((i) => i.source === "google-news-rss (stored)")).toBe(true);
    expect(r.latestNews.slice(3, 5).every((i) => i.source === "Moneycontrol (live RSS)")).toBe(true);

    const urls = r.latestNews.map((i) => i.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(r.latestNews.length).toBeGreaterThan(5);
  }, 15_000);
});

describe("getCompanyIntelligence — LLM output parsing + caching", () => {

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("valid strict JSON -> structured mapping with the documented caps (growthDrivers <= 6, risks <= 4)", async () => {
    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.orders.summary).toContain("83 LCA Mk1A");
    expect(r.plans.summary).toContain("₹8,000 crore");
    expect(r.future.outlook).toContain("order book");
    expect(r.future.growthDrivers).toHaveLength(6);
    expect(r.future.growthDrivers[0]).toBe("Fighter jet order pipeline");
    expect(r.future.risks).toHaveLength(4);
    expect(r.future.analystView).toBe("Jefferies raised its target to ₹5,200.");
  }, 10_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("markdown-fenced JSON still parses (the {...} extraction)", async () => {
    llmContent = "Sure — here is the briefing:\n```json\n" + LLM_GOOD + "\n```\nThanks.";
    const r = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(r.orders.summary).toContain("83 LCA Mk1A");
    expect(r.future.growthDrivers).toHaveLength(6);
    expect(r.future.analystView).toBe("Jefferies raised its target to ₹5,200.");
  }, 10_000);

  test("junk output -> honest fallback (never throws); partial JSON maps only what it has", async () => {
    llmContent = "I cannot answer in JSON, sorry.";
    const a = await getCompanyIntelligence("HALP1", "Hindustan Aeronautics");
    expect(a.orders.summary).toBe("No recent order announcements found in live search.");
    expect(a.plans.summary).toBe("No public expansion/capex plans found in live search.");
    expect(a.future.growthDrivers).toEqual([]);

    llmContent = '{"ordersSummary": "Only the orders section parsed."}';
    const b = await getCompanyIntelligence("HALP2", "Hindustan Aeronautics");
    expect(b.orders.summary).toBe("Only the orders section parsed.");
    expect(b.plans.summary).toBe("No public expansion/capex plans found in live search.");
    expect(b.future.outlook).toBe("No forward-looking commentary found in live search.");
    expect(b.future.analystView).toBeNull();
  }, 15_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("a successful dossier is cached (TTL.news) — the second call re-searches nothing, re-synthesises nothing, returns the SAME object", async () => {
    const a = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(llmCreateCalls).toBe(1);
    expect(searchCalls).toBe(4);

    llmContent = null;
    const b = await getCompanyIntelligence("HAL", "Hindustan Aeronautics");
    expect(b).toBe(a);
    expect(llmCreateCalls).toBe(1);
    expect(searchCalls).toBe(4);

    await getCompanyIntelligence("HALX9", "Hindustan Aeronautics");
    expect(searchCalls).toBe(8);
  }, 15_000);
});
