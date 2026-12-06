import { httpFetch, readBodyBounded } from "./http";

const FEEDS = [
  { url: "https://www.moneycontrol.com/rss/business.xml", label: "business" },
  { url: "https://www.moneycontrol.com/rss/latest.xml", label: "latest" },
] as const;

const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export interface MoneycontrolNewsItem {
  title: string;
  link: string;
  description: string;
  pubDate: string | null;
  feed: string;
}

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseRss(xml: string, feed: string): MoneycontrolNewsItem[] {
  const items: MoneycontrolNewsItem[] = [];

  const blocks = xml.match(/<item>([\s\S]*?)<\/item>/gi) ?? [];
  for (const b of blocks) {
    const title = decode(b.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const link = decode(b.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "");
    if (!title || !link) continue;
    items.push({
      title: title.slice(0, 300),
      link,
      description: decode(b.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? "").slice(0, 400),
      pubDate: b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? null,
      feed,
    });
  }
  return items;
}

const MC_CACHE_MS = 5 * 60_000;
const MC_GLOBAL = globalThis as typeof globalThis & {
  __ccMcNews?: { at: number; items: MoneycontrolNewsItem[]; inFlight: Promise<MoneycontrolNewsItem[]> | null };
};
function mcGlobal(): { at: number; items: MoneycontrolNewsItem[]; inFlight: Promise<MoneycontrolNewsItem[]> | null } {
  return (MC_GLOBAL.__ccMcNews ??= { at: 0, items: [], inFlight: null });
}

async function fetchBothFeedsUncached(): Promise<MoneycontrolNewsItem[]> {
  const out: MoneycontrolNewsItem[] = [];
  for (const feed of FEEDS) {
    try {

      const res = await httpFetch(feed.url, {
        timeoutMs: TIMEOUT_MS,
        cache: "no-store",
        headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
      });
      if (res.ok) out.push(...parseRss(await readBodyBounded(res, TIMEOUT_MS), feed.label));
    } catch {
    }
  }

  const seenLinks = new Set<string>();
  const deduped = out.filter((it) => {
    if (seenLinks.has(it.link)) return false;
    seenLinks.add(it.link);
    return true;
  });
  const ts = (d: string | null): number => {
    if (!d) return 0;
    const t = Date.parse(d);
    return Number.isFinite(t) ? t : 0;
  };
  return deduped.sort((a, b) => ts(b.pubDate) - ts(a.pubDate));
}

export async function fetchMoneycontrolNews(limit = 25): Promise<MoneycontrolNewsItem[]> {
  const g = mcGlobal();
  if (g.items.length && Date.now() - g.at < MC_CACHE_MS) {
    return g.items.slice(0, limit);
  }
  if (g.inFlight) return (await g.inFlight).slice(0, limit);
  const run = fetchBothFeedsUncached();
  g.inFlight = run;
  try {
    const items = await run;
    if (items.length) {
      g.items = items;
      g.at = Date.now();
    }
    return items.slice(0, limit);
  } finally {
    g.inFlight = null;
  }
}
