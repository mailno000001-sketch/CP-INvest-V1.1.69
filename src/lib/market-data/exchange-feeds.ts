import { httpFetch, readBodyBounded } from "./http";

export interface ExchangeAnnouncement {
  title: string;
  date: string | null;
  url: string | null;
  category: string | null;
  scripCode: string | null;
  source: "bse-announcements" | "nse-announcements";
}

export const BSE_ANNOUNCEMENTS_URL =
  "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&strCat=-1&strSrc=notification&strSearch=";

export function bseCategoryAnnouncementsUrl(category: string): string {
  return `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&strCat=${encodeURIComponent(
    category,
  )}&strSrc=notification&strSearch=`;
}

export const BSE_CATEGORY_SAST = "Insider Trading / SAST";
export const BSE_CATEGORY_CREDIT_RATING = "Credit Rating";

export function parseFeedDateMs(raw: string): number | null {
  if (!raw) return null;
  const naive = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (naive) {

    return Date.UTC(+naive[1], +naive[2] - 1, +naive[3], +naive[4], +naive[5], naive[6] ? +naive[6] : 0) - 5.5 * 3_600_000;
  }
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? null : t;
}

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT_MS = 12_000;

interface BseRow {
  NEWSSUB?: string;
  SCRIP_CD?: string | number;
  news_submission_dt?: string;
  sb?: string;
  ATTACHMENTNAME?: string;
  URL?: string;
  Url?: string;
  [k: string]: unknown;
}

export async function tryBseAnnouncements(
  timeoutMs: number = REQUEST_TIMEOUT_MS,
  url: string = BSE_ANNOUNCEMENTS_URL,
): Promise<ExchangeAnnouncement[] | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs,
      headers: {
        "User-Agent": DESKTOP_UA,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.bseindia.com/corporates/ann.html",
      },
      cache: "no-store",
    });
    if (!res.ok) {

      console.warn(`[exchange-feeds] BSE announcements unavailable: HTTP ${res.status} (Akamai-blocked from datacenter IPs; may work from residential networks).`);
      return null;
    }
    const body = JSON.parse(await readBodyBounded(res, timeoutMs)) as { table?: BseRow[] };
    const rows = Array.isArray(body?.table) ? body.table : [];
    if (rows.length === 0) return null;

    return rows.map((r) => ({
      title: typeof r.NEWSSUB === "string" ? r.NEWSSUB : "",
      date: typeof (r.news_submission_dt ?? r.sb) === "string" ? ((r.news_submission_dt ?? r.sb) as string) : null,
      url: (typeof r.URL === "string" ? r.URL : typeof r.Url === "string" ? r.Url : null),
      category: typeof r.ATTACHMENTNAME === "string" ? r.ATTACHMENTNAME : null,
      scripCode: r.SCRIP_CD != null ? String(r.SCRIP_CD) : null,
      source: "bse-announcements" as const,
    })).filter((a) => a.title.length > 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[exchange-feeds] BSE announcements fetch failed (${msg.slice(0, 80)}) — degrading to search-only sweeps.`);
    return null;
  }
}

export async function tryExchangeAnnouncements(): Promise<{
  bse: ExchangeAnnouncement[] | null;
  note: string;
}> {
  const bse = await tryBseAnnouncements();
  const parts: string[] = [];
  parts.push(bse == null ? "BSE direct feed unreachable (blocked/timeout/empty payload)" : `BSE direct feed: ${bse.length} rows`);
  parts.push("NSE direct feed: not attempted (Akamai + cookie handshake — covered by site:nseindia.com search angles instead)");
  return { bse, note: parts.join(" · ") };
}
