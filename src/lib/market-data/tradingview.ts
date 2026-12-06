import type { LiveQuote } from "./yahoo";
import { httpFetch, readBodyBounded } from "./http";

const SCAN_URL = "https://scanner.tradingview.com/india/scan";
const TIMEOUT_MS = 15_000;
const BATCH = 900;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

type ScanRow = { s: string; d: Array<number | string | null> };

const COLUMNS = [
  "name",
  "close",
  "change",
  "change_abs",
  "volume",
  "market_cap_basic",
  "price_52_week_high",
  "price_52_week_low",
  "currency",
];

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export async function tradingViewQuotes(tickers: string[]): Promise<LiveQuote[]> {
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase().replace(/\.(NS|BO)$/i, "")).filter(Boolean))];
  if (!clean.length) return [];
  const out: LiveQuote[] = [];
  for (let i = 0; i < clean.length; i += BATCH) {
    const batch = clean.slice(i, i + BATCH);
    let rows: ScanRow[] = [];
    try {
      const res = await httpFetch(SCAN_URL, {
        method: "POST",
        timeoutMs: TIMEOUT_MS,
        headers: { "Content-Type": "application/json", "User-Agent": UA, Accept: "application/json" },
        body: JSON.stringify({
          filter: [{ left: "name", operation: "in_range", right: batch }],
          columns: COLUMNS,
          range: [0, batch.length * 2 + 10],
        }),
      });
      if (res.ok) {
        const json = JSON.parse(await readBodyBounded(res, 12_000)) as { data?: ScanRow[] };
        rows = Array.isArray(json.data) ? json.data : [];
      } else {
        console.warn(`[tradingview] scanner HTTP ${res.status} — honest partial (no rows for this batch)`);
      }
    } catch (e) {
      console.warn("[tradingview] scanner unreachable:", (e as Error).message);
    }
    for (const row of rows) {

      const [name, close, changePct, changeAbs, volume, mcap, w52h, w52l, currency] = row.d ?? [];
      if (typeof name !== "string" || !row.s) continue;
      if (currency !== "INR") continue;
      const exchange: "NSE" | "BSE" = row.s.startsWith("NSE:") ? "NSE" : "BSE";
      const prevClose =
        num(close) != null && num(changeAbs) != null ? (num(close) as number) - (num(changeAbs) as number) : null;
      const quote: LiveQuote = {
        symbol: exchange === "NSE" ? `${name}.NS` : `${name}.BO`,
        ticker: name,
        exchange,
        name,
        price: num(close),
        prevClose: prevClose != null && prevClose > 0 ? prevClose : null,
        change: num(changeAbs),
        changePct: num(changePct),
        dayHigh: null,
        dayLow: null,
        volume: num(volume),
        marketCapCr: num(mcap) != null ? (num(mcap) as number) / 1e7 : null,
        trailingPE: null,
        dividendYieldPct: null,
        week52High: num(w52h),
        week52Low: num(w52l),
        currency: "INR",
        marketState: null,
        lastUpdated: new Date().toISOString(),
      };
      out.push(quote);
    }
  }
  return out;
}

export function tradingViewBestByTicker(quotes: LiveQuote[]): Map<string, LiveQuote> {
  const best = new Map<string, LiveQuote>();
  for (const q of quotes) {
    const cur = best.get(q.ticker);
    if (!cur) {
      if (q.price != null) best.set(q.ticker, q);
      continue;
    }

    if (cur.price == null && q.price != null) best.set(q.ticker, q);
    else if (cur.price != null && q.price != null && cur.exchange === "BSE" && q.exchange === "NSE") best.set(q.ticker, q);
  }
  return best;
}
