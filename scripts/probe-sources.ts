import { DATA_SOURCE_DIRECTORY } from "../src/lib/market-data/data-source-directory";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TIMEOUT_MS = 9000;
const MAX_BYTES = 131072;

export interface ProbeRow {
  id: string;
  url: string;
  kind: "homepage" | "endpoint";
  status: number | null;
  ms: number;
  reachable: boolean;
  ok: boolean;
  bytes?: number;
  note?: string;
  attempts?: number;
}

async function timedFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {},
): Promise<{ res: Response | null; ms: number; bytes: number; aborted: boolean }> {
  const { timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, ...rest } = init;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { ...rest, signal: ac.signal });
    let bytes = 0;
    try {
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes >= maxBytes) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } else {
        const text = await res.text();
        bytes = text.length;
      }
    } catch {

    }
    const ms = Math.round(performance.now() - start);
    return { res, ms, bytes, aborted: false };
  } catch (e) {
    const ms = Math.round(performance.now() - start);
    void e;
    return { res: null, ms, bytes: 0, aborted: true };
  } finally {
    clearTimeout(t);
  }
}

const baseHeaders: Record<string, string> = {
  "user-agent": UA,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "accept-language": "en-IN,en;q=0.9",
};

async function probe(id: string, url: string, kind: "homepage" | "endpoint", extra: RequestInit & { maxBytes?: number; timeoutMs?: number } = {}): Promise<ProbeRow> {
  const { res, ms, bytes } = await timedFetch(url, {
    headers: { ...baseHeaders, ...(extra.headers as Record<string, string> | undefined) },
    redirect: "follow",
    ...extra,
  });
  const status = res ? res.status : null;
  const ok = status != null && status >= 200 && status < 300;
  return {
    id,
    url,
    kind,
    status,
    ms,
    reachable: status != null && status < 500 && status !== 403,
    ok,
    bytes,
    note: res ? `${res.headers.get("content-type") ?? "?"} ct=${Math.round(bytes / 1024)}kB` : "conn-fail/timeout",
  };
}

async function pool<T, R>(items: readonly T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    for (;;) {
      const idx = i++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function nseSession(): Promise<string> {
  try {
    const res = await fetch("https://www.nseindia.com", { headers: baseHeaders, redirect: "follow" });
    const cookies = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    return cookies.map((c) => c.split(";")[0]).join("; ");
  } catch {
    return "";
  }
}

async function main() {
  const rows: ProbeRow[] = [];
  const t0 = Date.now();

  console.log(`[probe] homepages: ${DATA_SOURCE_DIRECTORY.length} sites`);
  const homeRows = await pool(DATA_SOURCE_DIRECTORY, 6, async (d) => {
    const row = await probe(d.id, d.url, "homepage");
    return row;
  });
  rows.push(...homeRows);

  console.log("[probe] endpoints (real engine URLs)");
  type EndSpec = { id: string; url: string; method?: string; body?: string; json?: boolean; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number; needsNse?: boolean; note?: string };
  const endpoints: EndSpec[] = [

    { id: "yahoo-chart", url: "https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS?range=1d&interval=1d" },
    { id: "yahoo-search", url: "https://query2.finance.yahoo.com/v1/finance/search?q=RELIANCE&quotesCount=5" },
    { id: "yahoo-crumb", url: "https://query1.finance.yahoo.com/v1/test/getcrumb", note: "needs cookie+crumb session; 401/403 without" },
    { id: "yahoo-quotes-batch", url: "https://query1.finance.yahoo.com/v7/finance/quote?symbols=RELIANCE.NS,TCS.NS", note: "needs crumb; 401 without session" },

    { id: "nse-option-chain", url: "https://www.nseindia.com/api/option-chain-indices?symbol=NIFTY", needsNse: true, json: true },
    { id: "nse-bulk-deals", url: "https://www.nseindia.com/api/bulk-deals", needsNse: true, json: true },
    { id: "nse-pledge", url: "https://www.nseindia.com/api/corp-pledge", needsNse: true, json: true },
    { id: "nse-announcements", url: "https://www.nseindia.com/api/announcements", needsNse: true, json: true },

    { id: "nse-archives-fo-ban", url: "https://archives.nseindia.com/content/fo/fo_ban.csv" },
    { id: "nse-archives-nifty50", url: "https://archives.nseindia.com/content/indices/ind_nifty50list.csv" },

    { id: "bse-api-boardmeeting", url: "https://api.bseindia.com/BseDataAPI/BoardMeeting/wapp?FromDate=01-01-2025&ToDate=31-12-2025&OrderBy=&PageSize=5&StartIndex=0" },
    { id: "bse-api-announcements", url: "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&pagesize=5" },
    { id: "bse-ann-page", url: "https://www.bseindia.com/corporates/ann.html" },

    { id: "screener-company", url: "https://www.screener.in/company/RELIANCE/consolidated/" },

    {
      id: "tradingview-scanner",
      url: "https://scanner.tradingview.com/india/scan",
      method: "POST",
      json: true,
      body: JSON.stringify({ filter: [{ left: "name", operation: "nempty" }], symbols: { tickers: [] }, columns: ["name", "close"], range: [0, 5] }),
      headers: { "content-type": "application/json" },
    },

    { id: "google-finance-quote", url: "https://www.google.com/finance/quote/RELIANCE:NSE" },
    { id: "google-news-rss", url: "https://news.google.com/rss/search?q=RELIANCE+India&hl=en-IN&gl=IN&ceid=IN:en" },
    { id: "google-trends-rss", url: "https://trends.google.com/trending/rss?geo=IN" },

    { id: "moneycontrol-rss", url: "https://www.moneycontrol.com/rss/business.xml" },

    { id: "amfi-portal-navall", url: "https://portal.amfiindia.com/spages/NAVAll.txt" },
    { id: "amfi-www-navall", url: "https://www.amfiindia.com/spages/NAVAll.txt" },
    { id: "mfapi-scheme", url: "https://api.mfapi.in/mf/122639" },
    { id: "groww-entity-search", url: "https://groww.in/v1/api/search/v1/entity", method: "POST", json: true, body: JSON.stringify({ q: "axis", page: 0, size: 5, web: true }), headers: { "content-type": "application/json" } },
    { id: "tickertape-stocks-search", url: "https://api.tickertape.in/stocks/search?q=RELIANCE" },
    { id: "kite-instruments", url: "https://api.kite.trade/instruments", note: "big CSV, capped bytes" },

    { id: "trendlyne-ratings", url: "https://trendlyne.com/credit-ratings/?page=1" },

    { id: "valuepickr-search", url: "https://forum.valuepickr.com/search.json?q=RELIANCE" },

    { id: "fred-csv", url: "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10" },
    { id: "tradingeconomics-cpi", url: "https://tradingeconomics.com/india/inflation-cpi" },

    { id: "sebi-orders-page", url: "https://www.sebi.gov.in/enforcement/orders.html" },
    { id: "nsdl-monstat", url: "https://www.nsdl.co.in/monstat.php" },
    { id: "ibbi-orders", url: "https://ibbi.gov.in/orders/nclt" },
    { id: "sat-orders", url: "https://www.sat.gov.in/daily-order-slip" },
    { id: "ccil-yields", url: "https://www.ccilindia.com/tenorwise-indicative-yields" },
    { id: "fpi-nsdl-reports", url: "https://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx" },
    { id: "niftyindices-home", url: "https://www.niftyindices.com" },
    { id: "pib-rss", url: "https://www.pib.gov.in/RssMain.aspx?MinId=&lang=1" },
    { id: "fda-drugsfda", url: "https://api.fda.gov/drug/drugsfda.json?limit=1" },
    { id: "fda-enforcement", url: "https://api.fda.gov/drug/enforcement.json?limit=1" },
    { id: "imd-api-rainfall", url: "https://mausam.imd.gov.in/api/rainfall_information" },
    { id: "npci-upi-stats", url: "https://www.npci.org.in/what-we-do/upi/product-statistics" },
    { id: "rbi-home", url: "https://www.rbi.org.in" },
    { id: "et-money-fund", url: "https://economictimes.indiatimes.com/etfundfinder" },
    { id: "advisorkhoj-home", url: "https://www.advisorkhoj.com" },
    { id: "paisabazaar-mf-sitemap", url: "https://www.paisabazaar.com/wp-sitemap-posts-mf_fund_page-1.xml" },
    { id: "paisabazaar-mf-page", url: "https://www.paisabazaar.com/mutual-funds/testhouse-flexi-cap-regular-growth-mfd/" },
    { id: "tickertape-stocks-list", url: "https://api.tickertape.in/stocks/list?ex=nse" },
  ];

  const nseCookie = await nseSession();
  console.log(`[probe] nse cookie warm: ${nseCookie ? "got cookies" : "FAILED"}`);

  const endRows = await pool(endpoints, 4, async (e) => {
    const headers: Record<string, string> = { ...baseHeaders, ...(e.headers ?? {}) };
    if (e.needsNse && nseCookie) headers.cookie = nseCookie;
    if (e.needsNse) headers.referer = "https://www.nseindia.com/option-chain";
    if (e.id.startsWith("bse-")) headers.referer = "https://www.bseindia.com/";
    const row = await probe(e.id, e.url, "endpoint", {
      method: (e.method as "GET" | "POST") ?? "GET",
      body: e.body,
      headers,
      maxBytes: e.maxBytes,
      timeoutMs: e.timeoutMs,
    });
    row.note = e.note ?? row.note;
    return row;
  });
  rows.push(...endRows);

  let problemTop: Array<{ key: string; count: number }> = [];
  try {
    const { db } = await import("../src/lib/db");
    const recs = await db.problemLog.findMany({ orderBy: { id: "desc" }, take: 300 });
    const counts = new Map<string, number>();
    for (const r of recs) {
      const rec = r as unknown as Record<string, unknown>;
      const key = String(rec.source ?? rec.scope ?? rec.kind ?? rec.endpoint ?? "unknown");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    problemTop = [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, 25);
  } catch (e) {
    console.log("[probe] problemLog read skipped:", (e as Error).message);
  }

  const report = {
    scannedAt: new Date().toISOString(),
    totalMs: Date.now() - t0,
    homepages: rows.filter((r) => r.kind === "homepage"),
    endpoints: rows.filter((r) => r.kind === "endpoint"),
    problemLogTop: problemTop,
  };
  await Bun.write("/tmp/source-probe.json", JSON.stringify(report, null, 2));

  const sorted = [...rows].sort((a, b) => {
    const ra = a.ok ? 0 : a.reachable ? 1 : a.status != null ? 2 : 3;
    const rb = b.ok ? 0 : b.reachable ? 1 : b.status != null ? 2 : 3;
    if (ra !== rb) return ra - rb;
    return a.ms - b.ms;
  });
  console.log("\n=== SOURCES BEST -> WORST ===");
  for (const r of sorted) {
    console.log(
      `${r.ok ? "OK " : r.reachable ? "REACH" : r.status != null ? "BLOCK" : "DEAD"} ${String(r.ms).padStart(6)}ms ${String(r.status ?? "--").padStart(3)} ${r.id.padEnd(24)} ${r.url.slice(0, 90)}`,
    );
  }
  console.log(`\n[probe] done in ${((Date.now() - t0) / 1000).toFixed(1)}s -> /tmp/source-probe.json`);
  console.log(`[probe] OK=${rows.filter((r) => r.ok).length} REACH=${rows.filter((r) => !r.ok && r.reachable).length} BLOCK=${rows.filter((r) => !r.ok && !r.reachable && r.status != null).length} DEAD=${rows.filter((r) => r.status == null).length}/${rows.length}`);
  if (problemTop.length) {
    console.log("[probe] ProblemLog top:", JSON.stringify(problemTop.slice(0, 12)));
  }
}

main().catch((e) => {
  console.error("[probe] fatal:", e);
  process.exit(1);
});
