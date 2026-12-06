const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const TIMEOUT_MS = 15_000;

import { httpFetch, readBodyBounded, logFetchFailure } from "./http";

export interface TTSecurity {
  sid: string;
  name: string;
  ticker: string;
  type: "stock" | "etf";
  slug: string;
  isin: string | null;
}

export interface TTQuote {
  sid: string;
  price: number | null;
  close: number | null;
  change: number | null;
  changePct: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  date: string | null;
}

export interface TTSearchHit {
  sid: string;
  ticker: string;
  name: string;
  sector: string | null;
  exchange: string | null;
  description: string | null;
}

async function ttFetch<T>(url: string): Promise<T> {

  const res = await httpFetch(url, {
    timeoutMs: TIMEOUT_MS,
    headers: { "User-Agent": UA, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`tickertape HTTP ${res.status}`);
  const json = JSON.parse(await readBodyBounded(res, TIMEOUT_MS)) as { success?: boolean; data?: T; error?: string };
  if (json.success === false) throw new Error(`tickertape error: ${json.error ?? "unknown"}`);

  if (json.data == null) throw new Error(`tickertape no-data payload (success flag ${json.success ?? "absent"})`);
  return json.data as T;
}

export async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let idx = 0;
  const n = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: n }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

interface TTRawEntry {
  sid?: string;
  name?: string;
  ticker?: string;
  type?: string;
  slug?: string;
  isin?: string;
}

let universeCache: { at: number; data: TTSecurity[] } | null = null;
const UNIVERSE_TTL = 12 * 3600_000;

export async function fetchTickertapeUniverse(): Promise<TTSecurity[]> {
  if (universeCache && Date.now() - universeCache.at < UNIVERSE_TTL) return universeCache.data;
  const raw = await ttFetch<TTRawEntry[]>("https://api.tickertape.in/stocks/list?ex=nse");
  const seen = new Set<string>();
  const data: TTSecurity[] = [];
  for (const r of raw) {
    const ticker = String(r.ticker ?? "").trim().toUpperCase();
    const sid = String(r.sid ?? "").trim();
    if (!ticker || !sid || seen.has(sid)) continue;
    seen.add(sid);
    data.push({
      sid,
      name: String(r.name ?? ticker),
      ticker,
      type: r.type === "etf" ? "etf" : "stock",
      slug: String(r.slug ?? ""),
      isin: r.isin ? String(r.isin) : null,
    });
  }
  universeCache = { at: Date.now(), data };
  return data;
}

interface TTRawQuote {
  sid?: string;
  price?: number;
  close?: number;
  change?: number;
  high?: number;
  low?: number;
  volume?: number;
  date?: string;
}

export async function fetchTickertapeQuotes(sids: string[]): Promise<Map<string, TTQuote>> {
  const out = new Map<string, TTQuote>();
  const batches = chunk(sids, 200);
  await mapConcurrent(batches, 8, async (batch) => {
    try {
      const url = `https://api.tickertape.in/stocks/quotes?sids=${batch.join(",")}`;
      const raw = await ttFetch<TTRawQuote[]>(url);
      for (const q of raw ?? []) {
        const sid = String(q.sid ?? "");
        if (!sid) continue;
        const price = q.price ?? null;
        const close = q.close ?? null;
        out.set(sid, {
          sid,
          price,
          close,
          change: q.change ?? null,
          changePct:
            price != null && close != null && close > 0 ? ((price - close) / close) * 100 : null,
          high: q.high ?? null,
          low: q.low ?? null,
          volume: q.volume ?? null,
          date: q.date ?? null,
        });
      }
    } catch (err) {
      logFetchFailure("[tickertape] quotes batch failed", (err as Error).message);
    }
  });
  return out;
}

interface TTRawSearch {
  sid?: string;
  stock?: {
    info?: {
      name?: string;
      sector?: string;
      ticker?: string;
      exchange?: string;
      description?: string;
    };
  };
}

export async function searchTickertape(text: string): Promise<TTSearchHit[]> {
  const q = text.trim();
  if (!q) return [];
  try {
    const raw = await ttFetch<{ searchResults?: TTRawSearch[] }>(
      `https://api.tickertape.in/stocks/search?text=${encodeURIComponent(q)}`,
    );
    const hits: TTSearchHit[] = [];
    for (const r of raw.searchResults ?? []) {
      const info = r.stock?.info;
      if (!info) continue;
      hits.push({
        sid: String(r.sid ?? ""),
        ticker: String(info.ticker ?? "").toUpperCase(),
        name: String(info.name ?? ""),
        sector: info.sector ? String(info.sector) : null,
        exchange: info.exchange ? String(info.exchange) : null,
        description: info.description ? String(info.description) : null,
      });
    }
    return hits;
  } catch (err) {
    logFetchFailure("[tickertape] search failed", (err as Error).message);
    return [];
  }
}
