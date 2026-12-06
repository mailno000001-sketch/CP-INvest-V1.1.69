import { aiClient, sdkWebSearch, isAiNotConfigured, type SearchHit } from "@/lib/ai/universal";
import { cached, TTL } from "./cache";

export interface NewsItem {
  title: string;
  url: string;
  source: string;
  date: string | null;
  snippet: string;
  category: "order" | "plan" | "outlook" | "news" | "result" | "regulatory";
}

export interface CompanyIntelligence {
  ticker: string;
  companyName: string;
  orders: {
    summary: string;
    items: NewsItem[];
  };
  plans: {
    summary: string;
    items: NewsItem[];
  };
  future: {
    outlook: string;
    growthDrivers: string[];
    risks: string[];
    analystView: string | null;
  };
  latestNews: NewsItem[];
  fetchedAt: string;

  degraded?: boolean;
  degradedNote?: string;
}

const CATEGORY_HINTS: Array<{ cat: NewsItem["category"]; re: RegExp }> = [
  { cat: "order", re: /\border\b|order win|contract|bag[s]?|wins|receives|secures|award|LoA|purchase order|\.?\s?₹?\s?[\d,.]+\s?(cr|crore)/i },
  { cat: "plan", re: /plan|capex|expansion|invest|greenfield|brownfield|new plant|capacity|acquisition|acquire|JV|joint venture|partnership|moU|foray|launch/i },
  { cat: "outlook", re: /outlook|guidance|forecast|target price|analyst|upside|downgrade|upgrade|estimate|vision|growth|projections?|future/i },
  { cat: "result", re: /Q[1-4]\s?results|quarterly|quarter|PAT|revenue up|earnings|net profit|EBITDA|annual results/i },
  { cat: "regulatory", re: /SEBI|regulator|show\s?cause|penalty|fine|GSTM|GST|IT notice|insider|FPO|IPO|rights issue|delist/i },
];

function categorize(title: string, snippet: string): NewsItem["category"] {
  const text = `${title} ${snippet}`;
  for (const { cat, re } of CATEGORY_HINTS) if (re.test(text)) return cat;
  return "news";
}

function toNewsItems(hits: SearchHit[], limit: number): NewsItem[] {
  const seen = new Set<string>();
  const items: NewsItem[] = [];
  for (const h of hits) {
    if (!h.url || seen.has(h.url)) continue;
    seen.add(h.url);
    items.push({
      title: h.name ?? "",
      url: h.url,
      source: h.host_name ?? new URL(h.url, "https://x.example").hostname,
      date: h.date || null,
      snippet: (h.snippet ?? "").slice(0, 500),
      category: categorize(h.name ?? "", h.snippet ?? ""),
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function zai() {
  return aiClient();
}

export const ZAI_NOT_CONFIGURED_NOTE =
  "AI news service not configured — paste ANY provider's API key in Settings → AI API key (Z.AI, OpenRouter, OpenAI, Groq, DeepSeek and any OpenAI-compatible provider).";

export const ZAI_RATE_LIMITED_NOTE =
  "Live web search is rate-limited right now — the news/orders/plans briefing returns automatically once the limit clears (usually within a few minutes). Everything else on this page is fresh.";

function degradedIntelligence(
  ticker: string,
  companyName: string,
  liveNews: CompanyIntelligence["latestNews"] = [],
  note: string = ZAI_NOT_CONFIGURED_NOTE,
): CompanyIntelligence {
  return {
    ticker,
    companyName,
    orders: { summary: note, items: [] },
    plans: { summary: note, items: [] },
    future: { outlook: note, growthDrivers: [], risks: [], analystView: null },
    latestNews: liveNews,
    fetchedAt: new Date().toISOString(),
    degraded: true,
    degradedNote: note,
  };
}

const RATE_LIMIT_MEMO_MS = 90_000;
const rateLimitedUntil = new Map<string, number>();

export function clearRateLimitMemoForTests(): void {
  rateLimitedUntil.clear();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>

  sdkWebSearch(query, num, recencyDays, { tag: "[intel]", propagateNotConfigured: true });

async function matchLiveNews(q: string, ticker: string): Promise<CompanyIntelligence["latestNews"]> {
  const { fetchMoneycontrolNews } = await import("./moneycontrol-news");
  const mcNews = await fetchMoneycontrolNews(40).catch(() => [] as Awaited<ReturnType<typeof fetchMoneycontrolNews>>);
  const nameWords = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
  const mcMatched = mcNews.filter((n) => {
    const hay = `${n.title} ${n.description}`.toLowerCase();
    return nameWords.length > 0 && nameWords.some((w) => hay.includes(w));
  });
  const items: CompanyIntelligence["latestNews"] = mcMatched.slice(0, 12).map((m) => ({
    title: m.title,
    snippet: m.description,
    url: m.link,
    source: "Moneycontrol (live RSS)",
    date: m.pubDate,
    category: "news" as const,
  }));

  const { fetchPibNews } = await import("./pib-news");
  const pibNews = await fetchPibNews(40).catch(() => [] as Awaited<ReturnType<typeof fetchPibNews>>);
  const pibMatched = pibNews.filter((n) => {
    const hay = `${n.title} ${n.description}`.toLowerCase();
    return nameWords.length > 0 && nameWords.some((w) => hay.includes(w));
  });
  for (const p of pibMatched.slice(0, 6)) {
    items.push({
      title: p.title,
      snippet: p.description,
      url: p.link,
      source: "PIB (live RSS — the Government of India's press channel)",
      date: p.pubDate,
      category: "news" as const,
    });
  }
  const { getFdaRecallsMatching } = await import("./fda-recalls");
  const fdaMatched = await getFdaRecallsMatching(nameWords, 6).catch(() => []);
  for (const f of fdaMatched) {
    items.push({
      title: `US FDA ${f.classification ?? "recall"} recall ${f.recallNumber}: ${f.recallingFirm}${f.brandName ? ` — ${f.brandName}` : ""}`.slice(0, 300),
      snippet: f.reasonForRecall ?? f.productDescription ?? "US FDA drug-enforcement recall record (openFDA — the FDA's own record, matched by firm name)",
      url: `https://open.fda.gov/data/recalls/`,
      source: "US FDA openFDA (stored recall table)",
      date: f.reportDateKey,
      category: "news" as const,
    });
  }

  const storedLead = await readStoredTickerNews(ticker);
  const liveUrls = new Set(items.map((i) => i.url).filter((u) => u !== ""));
  const storedKept = storedLead.filter((s) => {
    if (s.url !== "" && liveUrls.has(s.url)) return false;
    if (s.url !== "") liveUrls.add(s.url);
    return true;
  });
  return [...storedKept, ...items].slice(0, 16);
}

export interface StoredAnnouncementNewsRow {
  title: string;
  snippet: string | null;
  url: string | null;
  dateKey: string | null;
  source: string;
}

export function storedNewsToItems(rows: ReadonlyArray<StoredAnnouncementNewsRow>): CompanyIntelligence["latestNews"] {
  const out: CompanyIntelligence["latestNews"] = [];
  for (const r of rows) {
    if (r == null || typeof r.title !== "string" || r.title.trim() === "") continue;
    out.push({
      title: r.title.slice(0, 300),
      snippet: r.snippet ?? "",
      url: typeof r.url === "string" && r.url.length > 0 ? r.url : "",
      source: `${r.source} (stored)`,
      date: r.dateKey ?? null,
      category: "news" as const,
    });
    if (out.length >= 12) break;
  }
  return out;
}

async function readStoredTickerNews(ticker: string): Promise<CompanyIntelligence["latestNews"]> {
  try {
    const { db } = await import("@/lib/db");
    const sinceKey = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.announcement.findMany({
      where: { ticker, category: "news", dateKey: { gte: sinceKey } },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: 12,
      select: { title: true, snippet: true, url: true, dateKey: true, source: true },
    });
    return storedNewsToItems(rows as StoredAnnouncementNewsRow[]);
  } catch {
    return [];
  }
}

export async function getCompanyIntelligence(ticker: string, companyName: string): Promise<CompanyIntelligence> {
  const q = companyName.replace(/\s*\(.*\)\s*/g, " ").trim() || ticker;

  try {
    await zai();
  } catch (err) {
    if (isAiNotConfigured(err)) return degradedIntelligence(ticker, q, await matchLiveNews(q, ticker));
    throw err;
  }

  const rlUntil = rateLimitedUntil.get(ticker);
  if (rlUntil != null) {
    if (Date.now() < rlUntil) {
      return degradedIntelligence(ticker, q, await matchLiveNews(q, ticker), ZAI_RATE_LIMITED_NOTE);
    }
    rateLimitedUntil.delete(ticker);
  }
  try {
    return await cached(`intel:${ticker}`, TTL.news, async () => {

    const { fetchMoneycontrolNews } = await import("./moneycontrol-news");
    const mcNews = await fetchMoneycontrolNews(40).catch(() => [] as Awaited<ReturnType<typeof fetchMoneycontrolNews>>);
    const nameWords = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
    const mcMatched = mcNews.filter((n) => {
      const hay = `${n.title} ${n.description}`.toLowerCase();
      return nameWords.length > 0 && nameWords.some((w) => hay.includes(w));
    });

    const orderHits = await webSearch(`${q} order win contract secured`, 8, 180);
    await sleep(400);
    const planHits = await webSearch(`${q} expansion plan capex investment future`, 8, 180);
    await sleep(400);
    const outlookHits = await webSearch(`${q} analyst target price outlook growth`, 8, 120);
    await sleep(400);
    const newsHits = mcMatched.length >= 4 ? [] : await webSearch(`${q} latest news`, 10, 30);

    const orderItems = toNewsItems(orderHits, 8);
    const planItems = toNewsItems(planHits, 8);
    const outlookItems = toNewsItems(outlookHits, 6);

    let newsItems: CompanyIntelligence["latestNews"] = mcMatched.slice(0, 12).map((m) => ({
      title: m.title,
      snippet: m.description,
      url: m.link,
      source: "Moneycontrol (live RSS)",
      date: m.pubDate,
      category: "news" as const,
    }));

    const { fetchPibNews } = await import("./pib-news");
    const pibNews = await fetchPibNews(40).catch(() => [] as Awaited<ReturnType<typeof fetchPibNews>>);
    const pibMatched = pibNews.filter((n) => {
      const hay = `${n.title} ${n.description}`.toLowerCase();
      return nameWords.length > 0 && nameWords.some((w) => hay.includes(w));
    });
    for (const p of pibMatched.slice(0, 6)) {
      newsItems.push({
        title: p.title,
        snippet: p.description,
        url: p.link,
        source: "PIB (live RSS — the Government of India's press channel)",
        date: p.pubDate,
        category: "news" as const,
      });
    }
    const { getFdaRecallsMatching } = await import("./fda-recalls");
    const fdaMatched = await getFdaRecallsMatching(nameWords, 6).catch(() => []);
    for (const f of fdaMatched) {
      newsItems.push({
        title: `US FDA ${f.classification ?? "recall"} recall ${f.recallNumber}: ${f.recallingFirm}${f.brandName ? ` — ${f.brandName}` : ""}`.slice(0, 300),
        snippet: f.reasonForRecall ?? f.productDescription ?? "US FDA drug-enforcement recall record (openFDA — the FDA's own record, matched by firm name)",
        url: `https://open.fda.gov/data/recalls/`,
        source: "US FDA openFDA (stored recall table)",
        date: f.reportDateKey,
        category: "news" as const,
      });
    }

    const storedItems = await readStoredTickerNews(ticker);
    const liveUrls = new Set(newsItems.map((i) => i.url).filter((u) => u !== ""));
    const storedKept: typeof storedItems = [];
    for (const s of storedItems) {
      if (s.url !== "" && liveUrls.has(s.url)) continue;
      if (s.url !== "") liveUrls.add(s.url);
      storedKept.push(s);
    }
    newsItems = [...storedKept, ...newsItems];
    if (newsItems.length > 16) newsItems = newsItems.slice(0, 16);
    const newsUrls = new Set(newsItems.map((i) => i.url));
    for (const item of [...toNewsItems(newsHits, 10), ...toNewsItems(outlookHits, 6)]) {
      if (newsUrls.has(item.url)) continue;
      newsUrls.add(item.url);
      newsItems.push(item);
      if (newsItems.length >= 16) break;
    }

    if (!orderItems.length && !planItems.length && !outlookItems.length && !newsItems.length) {
      rateLimitedUntil.set(ticker, Date.now() + RATE_LIMIT_MEMO_MS);
      throw new Error(`no search results for ${q} (possibly rate-limited)`);
    }

    const ctx = JSON.stringify(
      {
        company: q,
        orders: orderItems.slice(0, 6).map((i) => ({ t: i.title, s: i.snippet.slice(0, 160), d: i.date })),
        plans: planItems.slice(0, 6).map((i) => ({ t: i.title, s: i.snippet.slice(0, 160), d: i.date })),
        outlook: outlookItems.slice(0, 6).map((i) => ({ t: i.title, s: i.snippet.slice(0, 160), d: i.date })),
      },
      null,
      0,
    ).slice(0, 6000);

    let ordersSummary = "";
    let plansSummary = "";
    let outlook = "";
    let growthDrivers: string[] = [];
    let risks: string[] = [];
    let analystView: string | null = null;

    try {
      const client = await zai();
      const completion = await client.chat.completions.create({
        messages: [
          {
            role: "system",
            content:
              "You are a precise equity research assistant for Indian markets (NSE/BSE). " +
              "You only use the provided search snippets — never invent facts, numbers, or events. " +
              "If snippets lack information, say so explicitly. Respond with STRICT JSON only, no markdown fences.",
          },
          {
            role: "user",
            content:
              `Company: ${q}\nRecent search snippets (JSON):\n${ctx}\n\n` +
              "Return JSON with this exact shape:\n" +
              '{"ordersSummary": "2-4 sentences on recent order wins/contracts with ₹ values ONLY if present in snippets", ' +
              '"plansSummary": "2-4 sentences on expansion/capex/acquisition plans", ' +
              '"outlook": "3-5 sentences on future growth outlook, guidance, and what to watch", ' +
              '"growthDrivers": ["3-6 bullet growth drivers, each <=90 chars, strictly from snippets"], ' +
              '"risks": ["2-4 key risks mentioned or implied, each <=90 chars"], ' +
              '"analystView": "1-2 sentence consensus analyst view if snippets contain target prices/recommendations, else null"}',
          },
        ],
        temperature: 0.2,
        thinking: { type: "disabled" },
      });
      const raw = completion.choices[0]?.message?.content ?? "";
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          ordersSummary?: string;
          plansSummary?: string;
          outlook?: string;
          growthDrivers?: string[];
          risks?: string[];
          analystView?: string | null;
        };
        ordersSummary = parsed.ordersSummary ?? "";
        plansSummary = parsed.plansSummary ?? "";
        outlook = parsed.outlook ?? "";
        growthDrivers = (parsed.growthDrivers ?? []).slice(0, 6);
        risks = (parsed.risks ?? []).slice(0, 4);
        analystView = parsed.analystView ?? null;
      }
    } catch (err) {
      console.error("[intel] LLM synthesis failed:", (err as Error).message);
    }

    return {
      ticker,
      companyName: q,
      orders: { summary: ordersSummary || "No recent order announcements found in live search.", items: orderItems },
      plans: { summary: plansSummary || "No public expansion/capex plans found in live search.", items: planItems },
      future: {
        outlook: outlook || "No forward-looking commentary found in live search.",
        growthDrivers,
        risks,
        analystView,
      },
      latestNews: newsItems,
      fetchedAt: new Date().toISOString(),
    } satisfies CompanyIntelligence;
    }).then(({ value }) => value);
  } catch (err) {
    if (isAiNotConfigured(err)) return degradedIntelligence(ticker, q);
    throw err;
  }
}
