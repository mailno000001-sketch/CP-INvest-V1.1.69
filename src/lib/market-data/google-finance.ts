const TIMEOUT_MS = 10_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

import { httpFetch, readBodyBounded } from "./http";

export interface GoogleFinanceQuote {
  ticker: string;
  exchange: "NSE" | "BSE";
  price: number | null;
  prevClose: number | null;
  week52High: number | null;
  week52Low: number | null;

  fetchedAt: string;
}

function numAttr(html: string, attr: string): number | null {
  const m = html.match(new RegExp(`${attr}="([\\d.,]+)"`));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function googleFinanceQuote(
  ticker: string,
  exchange: "NSE" | "BSE" = "NSE",
): Promise<GoogleFinanceQuote | null> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  if (!t) return null;
  const url = `https://www.google.com/finance/quote/${encodeURIComponent(t)}:${exchange === "NSE" ? "NSE" : "BSE"}`;
  try {

    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" },
    });
    if (!res.ok) return null;
    const html = await readBodyBounded(res, TIMEOUT_MS);
    const price = numAttr(html, "data-last-price");
    if (price == null) return null;
    const prevClose = numAttr(html, "data-previous-close");

    return {
      ticker: t,
      exchange,
      price,
      prevClose,
      week52High: null,
      week52Low: null,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
