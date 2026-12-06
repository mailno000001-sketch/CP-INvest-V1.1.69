import { db } from "@/lib/db";
import { httpFetch, readBodyBounded } from "./http";

const GOOGLE_TRENDS_URL = "https://trends.google.com/trending/rss?geo=IN";
const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const IST_OFFSET_MS = 5.5 * 3600_000;

export interface GoogleTrendItem {
  rank: number;
  query: string;
  score: number | null;
  dateKey: string;
}

export interface GoogleTrendsSyncResult {
  ok: boolean;
  note: string;

  rowsWritten: number;

  dateKey: string | null;
}

export function hasNonLatinScript(text: string): boolean {
  return (
    /[\u0900-\u097F]/.test(text) ||
    /[\u0980-\u09FF]/.test(text) ||
    /[\u0A00-\u0A7F]/.test(text) ||
    /[\u0A80-\u0AFF]/.test(text) ||
    /[\u0B00-\u0B7F]/.test(text) ||
    /[\u0B80-\u0BFF]/.test(text) ||
    /[\u0C00-\u0C7F]/.test(text) ||
    /[\u0C80-\u0CFF]/.test(text) ||
    /[\u0D00-\u0D7F]/.test(text) ||
    /[\u0600-\u06FF]/.test(text) ||
    /[\u0400-\u04FF]/.test(text) ||
    /[\u4E00-\u9FFF]/.test(text) ||
    /[\u3040-\u30FF]/.test(text)
  );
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

function parseApproxTraffic(raw: string): number | null {
  const m = raw.trim().match(/^(\d+)([KkMm])?\+?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  if (!m[2]) return n;
  return n * (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000);
}

export function istDateKeyFrom(d: Date): string {
  const t = d.getTime();
  if (!Number.isFinite(t)) return "";
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function istNow(): Date {
  return new Date(Date.now() + IST_OFFSET_MS);
}

export function parseTrendingRss(xml: string, nowIst: Date): GoogleTrendItem[] {
  const blocks = xml.match(/<item>([\s\S]*?)<\/item>/gi) ?? [];

  let dateKey: string | null = null;
  for (const b of blocks) {
    const pd = b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim();
    if (pd) {
      const t = Date.parse(pd);
      if (!Number.isNaN(t)) {
        dateKey = istDateKeyFrom(new Date(t));
        break;
      }
    }
  }
  if (dateKey === null) dateKey = istDateKeyFrom(nowIst);
  const items: GoogleTrendItem[] = [];
  for (const b of blocks) {
    const query = decode(b.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").slice(0, 300);
    if (!query) continue;

    if (hasNonLatinScript(query)) continue;
    const traffic = decode(b.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i)?.[1] ?? "");
    items.push({
      rank: items.length + 1,
      query,
      score: parseApproxTraffic(traffic),
      dateKey,
    });
  }
  return items;
}

const GOOGLE_TRENDS_CACHE_MS = 30 * 60_000;
const GOOGLE_TRENDS_GLOBAL = globalThis as typeof globalThis & {
  __ccGoogleTrends?: {
    at: number;
    result: GoogleTrendsSyncResult | null;
    inFlight: Promise<GoogleTrendsSyncResult> | null;
  };
};

async function syncGoogleTrendsUncached(): Promise<GoogleTrendsSyncResult> {
  let xml: string;
  try {
    const res = await httpFetch(GOOGLE_TRENDS_URL, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
    });
    if (!res.ok) {

      return {
        ok: false,
        note: `the Google Trends RSS refused the request (HTTP ${res.status}) — no trend rows were written; try again later`,
        rowsWritten: 0,
        dateKey: null,
      };
    }
    xml = await readBodyBounded(res, TIMEOUT_MS);
  } catch (err) {
    const why =
      err instanceof Error && err.name === "AbortError"
        ? `the Google Trends RSS timed out after ${TIMEOUT_MS / 1000}s`
        : `the Google Trends RSS was unreachable (${err instanceof Error ? err.message : "network error"})`;
    return { ok: false, note: `${why} — no trend rows were written`, rowsWritten: 0, dateKey: null };
  }

  const items = parseTrendingRss(xml, new Date());
  const dateKey = items[0]?.dateKey ?? null;
  if (items.length === 0 || !dateKey) {
    return {
      ok: false,
      note: "the Google Trends RSS yielded no English trending queries (an honest empty — nothing written, never cached)",
      rowsWritten: 0,
      dateKey: null,
    };
  }
  let rowsWritten = 0;
  try {
    for (const it of items) {
      const existing = await db.googleTrendRow.findUnique({
        where: { dateKey_rank: { dateKey: it.dateKey, rank: it.rank } },
        select: { query: true, score: true },
      });
      const unchanged = existing !== null && existing.query === it.query && (existing.score ?? null) === it.score;
      await db.googleTrendRow.upsert({
        where: { dateKey_rank: { dateKey: it.dateKey, rank: it.rank } },
        create: { dateKey: it.dateKey, rank: it.rank, query: it.query, score: it.score },
        update: { query: it.query, score: it.score },
      });
      if (!unchanged) rowsWritten++;
    }
  } catch (err) {
    return {
      ok: false,
      note: `the GoogleTrendRow write failed after ${rowsWritten} of ${items.length} rows (${err instanceof Error ? err.message : "db error"}) — the day is incomplete; re-running finishes it`,
      rowsWritten: 0,
      dateKey: null,
    };
  }
  return {
    ok: true,
    note: `the Google Trends India daily list (${dateKey}): ${items.length} trending queries read, ${rowsWritten} new or revised rows written (synced at ${istNow().toISOString().slice(11, 19)} IST — rank keyed on the IST day)`,
    rowsWritten,
    dateKey,
  };
}

export async function syncGoogleTrends(): Promise<GoogleTrendsSyncResult> {
  const g = (GOOGLE_TRENDS_GLOBAL.__ccGoogleTrends ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < GOOGLE_TRENDS_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = syncGoogleTrendsUncached();
  g.inFlight = run;
  try {
    const res = await run;
    if (res.ok && res.dateKey !== null) {

      g.result = res;
      g.at = Date.now();
    }
    return res;
  } finally {
    g.inFlight = null;
  }
}
