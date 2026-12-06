import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { httpFetch, readBodyBounded } from "./http";

const GOOGLE_NEWS_SEARCH_URL = "https://news.google.com/rss/search";
const TIMEOUT_MS = 15_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const MAX_ITEMS = 50;

const DEFAULT_MAX_ITEMS = 25;

const SOURCE_SUFFIX_MAX = 80;

const IST_OFFSET_MS = 5.5 * 3600_000;

export interface GoogleNewsItem {
  title: string;
  link: string | null;
  pubDateKey: string | null;
  source: string | null;
}

export interface GoogleNewsSyncResult {
  ok: boolean;
  rowsWritten: number;
  note: string;
}

export function googleNewsRssUrlFor(companyName: string): string {
  const phrase = companyName.trim().replace(/\s+/g, " ");
  const encoded = encodeURIComponent(phrase).replace(/%20/g, "+");
  return `${GOOGLE_NEWS_SEARCH_URL}?q=%22${encoded}%22+when:30d&hl=en-IN&gl=IN&ceid=IN:en`;
}

export function googleNewsQueryRssUrl(query: string): string {
  const q = query.trim().replace(/\s+/g, " ");
  const encoded = encodeURIComponent(q).replace(/%20/g, "+");
  return `${GOOGLE_NEWS_SEARCH_URL}?q=${encoded}+when:30d&hl=en-IN&gl=IN&ceid=IN:en`;
}

export type GoogleNewsQueryOutcome = { ok: true; items: GoogleNewsItem[] } | { ok: false };

export async function fetchGoogleNewsQueryItems(query: string, limit = 20): Promise<GoogleNewsQueryOutcome> {
  const trimmed = query.trim();
  if (!trimmed) return { ok: true, items: [] };
  try {
    const res = await httpFetch(googleNewsQueryRssUrl(trimmed), {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
    });
    if (!res.ok) return { ok: false };
    const items = parseGoogleNewsRss(await readBodyBounded(res, TIMEOUT_MS));
    return { ok: true, items: items.slice(0, Math.max(1, limit)) };
  } catch {
    return { ok: false };
  }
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

function pubDateKeyFrom(raw: string): string | null {
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return null;
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function splitTitleSource(rawTitle: string, elementSource: string | null): { title: string; source: string | null } {
  const idx = rawTitle.lastIndexOf(" - ");
  if (idx > 0) {
    const candidate = rawTitle.slice(idx + 3).trim();
    const remainder = rawTitle.slice(0, idx).trim();
    if (candidate.length > 0 && candidate.length <= SOURCE_SUFFIX_MAX && remainder.length > 0) {
      if (elementSource !== null) {
        if (candidate.toLowerCase() === elementSource.toLowerCase()) {
          return { title: remainder, source: elementSource };
        }
        return { title: rawTitle, source: elementSource };
      }
      return { title: remainder, source: candidate };
    }
  }
  return { title: rawTitle, source: elementSource };
}

export function parseGoogleNewsRss(xml: string): GoogleNewsItem[] {
  const items: GoogleNewsItem[] = [];

  const blocks = xml.match(/<item>([\s\S]*?)<\/item>/gi) ?? [];
  for (const b of blocks) {
    if (items.length >= MAX_ITEMS) break;
    const title = decode(b.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    if (!title) continue;
    const link = decode(b.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "");
    const elementSource = decode(b.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? "");
    const pubDate = b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? "";
    const split = splitTitleSource(title, elementSource.length > 0 ? elementSource : null);
    items.push({
      title: split.title.slice(0, 300),
      link: link.length > 0 ? link : null,
      pubDateKey: pubDateKeyFrom(pubDate),
      source: split.source !== null ? split.source.slice(0, 120) : null,
    });
  }
  return items;
}

type FeedOutcome = { ok: true; items: GoogleNewsItem[] } | { ok: false };

async function fetchCompanyFeedUncached(phrase: string): Promise<FeedOutcome> {
  try {
    const res = await httpFetch(googleNewsRssUrlFor(phrase), {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
    });
    if (!res.ok) return { ok: false };
    return { ok: true, items: parseGoogleNewsRss(await readBodyBounded(res, TIMEOUT_MS)) };
  } catch {
    return { ok: false };
  }
}

const GN_CACHE_MS = 5 * 60_000;
type GnCacheEntry = { at: number; items: GoogleNewsItem[]; inFlight: Promise<FeedOutcome> | null };
const GN_GLOBAL = globalThis as typeof globalThis & {
  __ccGoogleNewsRss?: Map<string, GnCacheEntry>;
};

async function fetchCompanyFeed(phrase: string): Promise<FeedOutcome> {
  const key = googleNewsRssUrlFor(phrase);
  const cache = (GN_GLOBAL.__ccGoogleNewsRss ??= new Map<string, GnCacheEntry>());
  const entry = cache.get(key) ?? { at: 0, items: [], inFlight: null };
  cache.set(key, entry);
  if (entry.items.length > 0 && Date.now() - entry.at < GN_CACHE_MS) {
    return { ok: true, items: entry.items };
  }
  if (entry.inFlight) return entry.inFlight;
  const run = fetchCompanyFeedUncached(phrase);
  entry.inFlight = run;
  try {
    const outcome = await run;
    if (outcome.ok && outcome.items.length > 0) {
      entry.items = outcome.items;
      entry.at = Date.now();
    }
    return outcome;
  } finally {
    entry.inFlight = null;
  }
}

function todayIstKey(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function normalizeMaxItems(raw: number | undefined): number {
  if (raw == null || !Number.isFinite(raw)) return DEFAULT_MAX_ITEMS;
  return Math.max(1, Math.min(MAX_ITEMS, Math.floor(raw)));
}

export async function syncGoogleNewsForCompany(
  companyName: string,
  ticker: string,
  opts?: { maxItems?: number },
): Promise<GoogleNewsSyncResult> {
  const phrase = companyName.trim().replace(/\s+/g, " ");
  const cleanTicker = ticker.trim();
  if (!phrase || !cleanTicker) {
    return {
      ok: false,
      rowsWritten: 0,
      note: "Google News RSS sync needs both a company name and a ticker — nothing fetched (an honest refuse, never a guess)",
    };
  }
  const maxItems = normalizeMaxItems(opts?.maxItems);
  const outcome = await fetchCompanyFeed(phrase);
  if (!outcome.ok) {
    return { ok: false, rowsWritten: 0, note: "Google News RSS unreachable from this network" };
  }
  const chosen = outcome.items.slice(0, maxItems);
  if (chosen.length === 0) {
    return {
      ok: false,
      rowsWritten: 0,
      note: `Google News RSS served no parsable news items for "${phrase}" in the 30-day window (an honest empty, never a guessed row)`,
    };
  }

  const links: string[] = [];
  let linkless = 0;
  for (const it of chosen) {
    if (it.link === null) linkless++;
    else links.push(it.link);
  }

  let existing: Array<{ ticker: string; dateKey: string; category: string; title: string; url: string | null }>;
  try {
    existing = await db.announcement.findMany({
      where: { OR: [{ ticker: cleanTicker, category: "news" }, { url: { in: links } }] },
      select: { ticker: true, dateKey: true, category: true, title: true, url: true },
    });
  } catch {
    return {
      ok: false,
      rowsWritten: 0,
      note: "Google News RSS could not read the existing announcements to dedupe against — nothing written (dedupe is sacred; a blind write risks a duplicate row)",
    };
  }

  const existingLinks = new Set<string>();
  const seenKeys = new Set<string>();
  for (const e of existing) {
    if (e.url !== null) existingLinks.add(e.url);
    seenKeys.add(`${e.ticker}|${e.dateKey}|${e.category}|${e.title}`);
  }
  const seenLinks = new Set<string>();
  const rows: Prisma.AnnouncementCreateManyInput[] = [];
  for (const it of chosen) {
    if (it.link === null) continue;
    if (existingLinks.has(it.link) || seenLinks.has(it.link)) continue;
    seenLinks.add(it.link);
    const dateKey = it.pubDateKey ?? todayIstKey();
    const key = `${cleanTicker}|${dateKey}|news|${it.title}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    rows.push({
      ticker: cleanTicker,
      companyName,
      dateKey,

      occurredAt: it.pubDateKey !== null ? new Date(`${it.pubDateKey}T00:00:00.000Z`) : new Date(),
      category: "news",
      title: it.title,
      snippet: it.source !== null ? `via ${it.source}`.slice(0, 400) : null,
      url: it.link,
      source: "Google News RSS",
      sourceRef: null,
    });
  }

  if (rows.length === 0) {
    return {
      ok: true,
      rowsWritten: 0,
      note: `Google News RSS (30-day window): ${chosen.length} items read for ${companyName}, 0 new announcement rows — every link is already announced (the dedupe held${linkless > 0 ? `; ${linkless} linkless item${linkless === 1 ? "" : "s"} skipped` : ""})`,
    };
  }
  let written = 0;
  try {
    written = (await db.announcement.createMany({ data: rows })).count;
  } catch {
    return {
      ok: false,
      rowsWritten: 0,
      note: "Google News RSS could not write its announcement rows (the database refused the batch) — nothing stored; try again later",
    };
  }
  return {
    ok: true,
    rowsWritten: written,
    note: `Google News RSS (30-day window): ${chosen.length} items read for ${companyName}, ${written} new announcement row${written === 1 ? "" : "s"} written (category "news") — a second deterministic lane; the AI dossier search keeps running regardless`,
  };
}
