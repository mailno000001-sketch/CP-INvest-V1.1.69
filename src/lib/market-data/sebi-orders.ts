import { db } from "@/lib/db";

import { normalizeCompanyName } from "@/lib/market-data/company-resolver";
import { decodeEntities, httpGet, monthYearIn, normalizeNumericDate, visibleText } from "./official-parse-helpers";
import { httpFetch, readBodyBounded } from "./http";

export const SEBI_ORDER_LISTING_URL =
  "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9";

export const SEBI_ORDER_PAGE_AJAX_URL = "https://www.sebi.gov.in/sebiweb/ajax/home/getnewslistinfo.jsp";

const SEBI_SOURCE_NAME = "sebi.gov.in";

export interface SebiOrderListing {

  smid: number;

  label: string;
}

export const SEBI_ORDER_LISTINGS: readonly SebiOrderListing[] = [
  { smid: 2, label: "Orders of Chairperson/Members" },
  { smid: 1, label: "Orders of SAT" },
  { smid: 3, label: "Settlement Orders passed by the Board" },
];

const REQUEST_TIMEOUT_MS = 15_000;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const POLITENESS_MS = 500;

const DEFAULT_MAX_PAGES = 3;

const PAGE_FLOOR_BYTES = 500;

const SEBI_BASE = "https://www.sebi.gov.in";

export function parseSebiDateCell(raw: string): string | null {
  const s = raw.trim().replace(/\s+/g, " ");
  const numeric = normalizeNumericDate(s);
  if (numeric) return numeric;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const my = monthYearIn(1988, s);
  if (!my) return null;
  const dayMatch = s.match(/(?:^|\D)(\d{1,2})(?!\d)/);
  if (!dayMatch) return null;
  const day = Number(dayMatch[1]);
  if (day < 1 || day > 31) return null;
  return `${my.year}-${String(my.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function extractOrderNo(title: string): string | null {
  const t = title.replace(/\s+/g, " ").trim();

  const slash = t.match(/\b([A-Z]{2,6}(?:\/[A-Z0-9]{1,6}(?:-\d{1,3})?){2,4})\b/);
  if (slash) return slash[1];

  const dotted = t.match(/\bno\.\s*(\d{1,6}(?:\s+of\s+\d{4})?)/i);
  if (dotted) return dotted[1];
  return null;
}

const CATEGORY_CUT_RE =
  /\b(?:in\s+the\s+matter\s+of|in\s+respect\s+of|respect\s+of|in\s+re|under\s+section|under\s+the\s+provisions?\s+of|in\s+the\s+case\s+of)\b/i;

const TOPICAL_TAG_PHRASES: readonly string[] = [
  "insider trading",
  "front running",
  "front-running",
  "price manipulation",
  "manipulative trades",
  "fraud",
  "unregistered investment advisory",
  "unregistered portfolio management",
  "mps violation",
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function deriveCategoryLabel(title: string, fallbackLabel = "ORDER"): string {
  const t = title.replace(/\s+/g, " ").trim();
  const cut = t.search(CATEGORY_CUT_RE);
  let label = cut > 0 ? t.slice(0, cut).replace(/[\s,;:.]+$/, "").trim() : "";
  if (!label) label = fallbackLabel;
  const tags: string[] = [];
  for (const phrase of TOPICAL_TAG_PHRASES) {
    if (tags.length >= 3) break;
    const re = new RegExp(`(?:^|[^a-zA-Z])${escapeRegExp(phrase)}(?![a-zA-Z])`, "i");
    const hit = t.match(re);
    if (hit) tags.push(hit[0].trim().toUpperCase());
  }
  return tags.length > 0 ? `${label.toUpperCase()}; ${tags.join("; ")}` : label.toUpperCase();
}

const RESPONDENT_MARKER_RE =
  /\b(?:in\s+the\s+matter\s+of|in\s+respect\s+of|respect\s+of|in\s+the\s+case\s+of|in\s+re)\b/gi;

const TRAILING_NOISE_RES: readonly RegExp[] = [
  /\s+for\s+alleged\s+[\s\S]+$/i,
  /\s+and\s+\d+\s+other\s+scrips?\s*$/i,
  /\s+and\s+(?:others|ors\.?|etc\.?)\s*$/i,
];

const TOPIC_QUALIFIER_RE =
  /^(?:the\s+)?(?:ipo|buyback|buy\s*back|rights\s+issue|preferential\s+issue|open\s+offer|takeover|delisting(?:\s+proposal)?)\s+(?:of|in)\s+/i;

const SCRIP_OF_RE = /\bin\s+the\s+scrips?\s+of\s+/i;

const PARTY_SPLIT_RE = /\s+and\s+|\s+vs\.?\s+/i;

const PROPRIETOR_RE = /\s+-?\s*proprietor\b/i;

export function extractRespondents(title: string): string[] {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) return [];
  let matter = t;
  let markerEnd = -1;
  for (const m of t.matchAll(RESPONDENT_MARKER_RE)) markerEnd = m.index + m[0].length;
  if (markerEnd >= 0) matter = t.slice(markerEnd);
  for (const re of TRAILING_NOISE_RES) matter = matter.replace(re, " ");
  matter = matter.replace(/[\s,;:]+$/, "").trim();
  if (!matter) return [];
  const bases: string[] = [matter];
  const by = [...matter.matchAll(/\s+by\s+/gi)].pop();
  if (by) bases.push(matter.slice(by.index + by[0].length));
  if (SCRIP_OF_RE.test(matter)) bases.push(matter.split(SCRIP_OF_RE).pop() ?? "");
  const unqualified = matter.replace(TOPIC_QUALIFIER_RE, "");
  if (unqualified !== matter) bases.push(unqualified);
  const names: string[] = [];
  for (const base of bases) {
    for (const fragment of base.split(PARTY_SPLIT_RE)) {
      const frag = fragment.replace(/^[\s,;:]+/, "").replace(/[\s,;:]+$/, "");
      if (frag.length >= 3 && !/^(?:others|ors|etc)$/i.test(frag)) names.push(frag);
      if (PROPRIETOR_RE.test(frag)) {
        const head = frag.split(PROPRIETOR_RE)[0].replace(/[\s,;:]+$/, "").trim();
        if (head.length >= 3) names.push(head);
      }
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 6) break;
  }
  return out;
}

export function buildSummaryKey(summary: string): string {
  return summary.replace(/\s+/g, " ").trim().slice(0, 120).toUpperCase();
}

export interface CompanyTickerName {
  ticker: string;
  name: string;
}

export function matchRespondentToCompany(
  respondentName: string,
  companies: ReadonlyArray<CompanyTickerName>,
): CompanyTickerName | null {
  const needle = normalizeCompanyName(respondentName);
  if (!needle) return null;
  let match: CompanyTickerName | null = null;
  for (const c of companies) {
    if (normalizeCompanyName(c.name) !== needle) continue;
    if (match !== null && match.ticker !== c.ticker) return null;
    match = c;
  }
  return match;
}

export interface ParsedSebiOrder {

  orderNo: string | null;

  dateText: string;

  dateKey: string;

  summary: string;

  category: string;

  orderUrl: string | null;
}

function absolutiseSebiUrl(href: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith("//")) return `https:${href}`;
  if (href.startsWith("/")) return `${SEBI_BASE}${href}`;
  return `${SEBI_BASE}/${href}`;
}

export function parseSebiOrderListing(html: string, listingLabel?: string): ParsedSebiOrder[] {
  const rows: ParsedSebiOrder[] = [];
  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const inner = table[1];

    const headers = [...inner.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((h) => visibleText(h[1]).toLowerCase());
    if (headers.length < 2 || !headers[0].startsWith("date") || !headers[1].startsWith("title")) continue;
    for (const tr of inner.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {

      const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)(?:<\/td>|$)/gi)];
      if (cells.length < 2) continue;
      const dateText = visibleText(cells[0][1]);
      const dateKey = parseSebiDateCell(dateText);
      if (!dateKey) continue;
      const anchor = [...tr[1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find((a) =>
        /href\s*=\s*["'][^"']+["']/i.test(a[1]),
      );
      if (!anchor) continue;
      const hrefMatch = anchor[1].match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      let title = visibleText(anchor[2]);
      if (title.length < 10) {

        const tAttr = anchor[1].match(/title\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        if (tAttr) title = visibleText(tAttr[1] || tAttr[2] || "");
      }
      if (title.length < 10) continue;
      const href = (hrefMatch ? hrefMatch[1] || hrefMatch[2] || "" : "").trim();
      rows.push({
        orderNo: extractOrderNo(title),
        dateText,
        dateKey,
        summary: title,
        category: deriveCategoryLabel(title, listingLabel),
        orderUrl: href ? absolutiseSebiUrl(decodeEntities(href)) : null,
      });
    }
  }
  return rows;
}

async function postFormUrlEncoded(
  url: string,
  referer: string,
  params: Record<string, string>,
): Promise<{ status: number; ok: boolean; text: string; bytes: ArrayBuffer } | null> {

  try {
    const res = await httpFetch(url, {
      method: "POST",
      timeoutMs: REQUEST_TIMEOUT_MS,
      cache: "no-store",
      headers: {
        "User-Agent": BROWSER_UA,
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: referer,
        Accept: "text/html,*/*",
      },
      body: new URLSearchParams(params).toString(),
    });
    if (!res.ok) return { status: res.status, ok: false, text: "", bytes: new ArrayBuffer(0) };
    return { status: res.status, ok: true, text: await readBodyBounded(res, REQUEST_TIMEOUT_MS), bytes: new ArrayBuffer(0) };
  } catch {
    return null;
  }
}

async function fetchListingPage(
  listing: SebiOrderListing,
  page: number,
): Promise<{ html: string | null; failure: string | null }> {
  const listingUrl = `${SEBI_ORDER_LISTING_URL}&smid=${listing.smid}`;
  const res =
    page === 0
      ? await httpGet(listingUrl, "text")
      : await postFormUrlEncoded(SEBI_ORDER_PAGE_AJAX_URL, listingUrl, {

          nextValue: String(page),
          next: "n",
          search: "",
          fromDate: "",
          toDate: "",
          fromYear: "",
          toYear: "",
          deptId: "-1",
          sid: "2",
          ssid: "9",
          smid: String(listing.smid),
          ssidhidden: "9",
          intmid: "-1",
          sText: "Enforcement",
          ssText: "Orders",
          smText: listing.label,
          doDirect: String(page),
        });
  if (!res) return { html: null, failure: "unreachable (timeout or network refused)" };
  if (!res.ok) return { html: null, failure: `HTTP ${res.status}` };
  if (res.text.length < PAGE_FLOOR_BYTES) {
    return { html: null, failure: `served ${res.text.length} bytes — an empty page` };
  }
  return { html: res.text, failure: null };
}

export interface FetchSebiOrdersResult {

  fetched: number;

  ordersSeen: number;

  failures: string[];
}

interface NewSebiOrderRow {
  ticker: string;
  orderNo: string | null;
  dateKey: string;
  category: string;
  summary: string;
  summaryKey: string;
  partyName: string;
  orderUrl: string | null;
  sourceName: string;
  note: string;
}

type SebiFetchState = { inflight: Promise<FetchSebiOrdersResult> | null };
const g = globalThis as typeof globalThis & { __sebiOrdersFetchState?: SebiFetchState };
function sebiState(): SebiFetchState {
  g.__sebiOrdersFetchState ??= { inflight: null };
  return g.__sebiOrdersFetchState;
}

export async function fetchSebiOrders(opts?: { maxPages?: number }): Promise<FetchSebiOrdersResult> {
  const st = sebiState();
  if (st.inflight) return st.inflight;
  const maxPages = Math.max(1, Math.floor(opts?.maxPages ?? DEFAULT_MAX_PAGES));
  st.inflight = (async (): Promise<FetchSebiOrdersResult> => {
    const out: FetchSebiOrdersResult = { fetched: 0, ordersSeen: 0, failures: [] };
    type Collected = ParsedSebiOrder & { listingLabel: string };
    const collected: Collected[] = [];
    try {
      let httpCalls = 0;
      for (const listing of SEBI_ORDER_LISTINGS) {
        for (let page = 0; page < maxPages; page++) {
          if (httpCalls > 0) {

            await new Promise((resolve) => setTimeout(resolve, POLITENESS_MS));
          }
          httpCalls++;
          const { html, failure } = await fetchListingPage(listing, page);
          if (failure !== null) {
            out.failures.push(`${listing.label} page ${page + 1}: ${failure}`);
            break;
          }
          const rows = parseSebiOrderListing(html ?? "", listing.label);
          if (rows.length === 0) {
            out.failures.push(
              `${listing.label} page ${page + 1}: 0 order rows parsed (shape unmatched or page beyond the last)`,
            );
            break;
          }
          for (const row of rows) collected.push({ ...row, listingLabel: listing.label });
        }
      }
      out.ordersSeen = collected.length;
      if (collected.length > 0) {

        const companies: CompanyTickerName[] = await db.company.findMany({
          select: { ticker: true, name: true },
        });
        const dateKeys = [...new Set(collected.map((r) => r.dateKey))];
        const existing = await db.sebiOrderRow.findMany({
          where: { dateKey: { in: dateKeys } },
          select: { ticker: true, dateKey: true, summaryKey: true },
        });
        const seen = new Set(existing.map((e) => `${e.ticker}|${e.dateKey}|${e.summaryKey}`));
        const fresh: NewSebiOrderRow[] = [];
        for (const r of collected) {
          const summaryKey = buildSummaryKey(r.summary);
          for (const respondent of extractRespondents(r.summary)) {
            const match = matchRespondentToCompany(respondent, companies);
            if (!match) continue;
            const key = `${match.ticker}|${r.dateKey}|${summaryKey}`;
            if (seen.has(key)) continue;
            seen.add(key);
            fresh.push({
              ticker: match.ticker,
              orderNo: r.orderNo,
              dateKey: r.dateKey,
              category: r.category,
              summary: r.summary,
              summaryKey,
              partyName: respondent,
              orderUrl: r.orderUrl,
              sourceName: SEBI_SOURCE_NAME,
              note: `listing: ${r.listingLabel}`,
            });
          }
        }
        if (fresh.length > 0) {
          await db.sebiOrderRow.createMany({ data: fresh });
          out.fetched = fresh.length;
        }
      }
      return out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.failures.push(`sebi-orders fetch failed: ${msg.slice(0, 140)}`);
      return out;
    }
  })();
  try {
    return await st.inflight;
  } finally {
    st.inflight = null;
  }
}

import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";

const SEBI_SLOT: SlotSchedulerSpec = {
  label: "sebi-orders-sweep",
  slotMinutesIst: 22 * 60 + 10,
  windowMinutes: 240,
  tickMs: 15 * 60_000,
  bootGraceMs: 300_000,
  job: async () => {
    const res = await fetchSebiOrders({ maxPages: 3 });
    return {
      ok: true,
      summary: `SEBI orders: ${res.fetched} written / ${res.ordersSeen} seen${res.failures.length > 0 ? ` — ${res.failures.length} failure(s)` : ""}`,
    };
  },
};

export function ensureSebiOrdersScheduler(): void {
  armSlotScheduler(SEBI_SLOT);
}

export function getSebiOrdersSchedule() {
  return slotSchedulerInfo(SEBI_SLOT);
}
