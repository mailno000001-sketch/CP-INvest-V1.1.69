import { httpFetch, readBodyBounded } from "./http";

const PIB_FEED_URL = "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1";
const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export interface PibNewsItem {
  title: string;
  link: string;
  description: string;
  pubDate: string | null;
}

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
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

export function parsePibRss(xml: string): PibNewsItem[] {
  const items: PibNewsItem[] = [];
  const blocks = xml.match(/<item>([\s\S]*?)<\/item>/gi) ?? [];
  for (const b of blocks) {
    const title = decode(b.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const link = decode(b.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "");
    if (!title || !link) continue;
    const description = decode(b.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? "");

    if (hasDevanagari(title) || hasDevanagari(description)) continue;
    items.push({
      title: title.slice(0, 300),
      link,
      description: description.slice(0, 400),
      pubDate: b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? null,
    });
  }
  return items;
}

const PIB_CACHE_MS = 5 * 60_000;
const PIB_GLOBAL = globalThis as typeof globalThis & {
  __ccPibNews?: { at: number; items: PibNewsItem[]; inFlight: Promise<PibNewsItem[]> | null };
};

async function fetchPibFeedUncached(): Promise<PibNewsItem[]> {
  try {

    const res = await httpFetch(PIB_FEED_URL, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
    });
    if (!res.ok) return [];
    const parsed = parsePibRss(await readBodyBounded(res, TIMEOUT_MS));
    const seenLinks = new Set<string>();
    return parsed.filter((it) => {
      if (seenLinks.has(it.link)) return false;
      seenLinks.add(it.link);
      return true;
    });
  } catch {
    return [];
  }
}

export async function fetchPibNews(limit = 25): Promise<PibNewsItem[]> {
  const g = (PIB_GLOBAL.__ccPibNews ??= { at: 0, items: [], inFlight: null });
  if (g.items.length && Date.now() - g.at < PIB_CACHE_MS) {
    return g.items.slice(0, limit);
  }
  if (g.inFlight) return (await g.inFlight).slice(0, limit);
  const run = fetchPibFeedUncached();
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
