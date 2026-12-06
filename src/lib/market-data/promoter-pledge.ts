import { db } from "@/lib/db";

import { logVerificationBatchForKind } from "@/lib/market-data/verification-service";
import { fetchWithTimeout, parseSetCookies } from "./yahoo";
import { readBodyBounded } from "./http";
import { cached, TTL, cacheClear, cacheDelete } from "./cache";
import { rowCells } from "./surveillance";
import { parseQuarterLabel } from "./lender-metrics";
import { periodEndKeyFor } from "./quarterly-results";
import { trendlyneSlugFor, parseSegmentCell } from "./segment-results";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { isoWeekKey } from "@/lib/engine/peer-benchmark-history";

const PROMOTER_PLEDGE_SWEEP_MIN_INTERVAL_MS = 6 * 3600_000;

const PROMOTER_PLEDGE_SWEEP_WAVE_SIZE = 25;

const PROMOTER_PLEDGE_FETCH_GAP_MS = 1_200;

export const PROMOTER_PLEDGE_FRESH_DAYS = 200;

const TWO_DECIMAL_TOL = 0.005;

export const PLEDGE_CROSS_SOURCE_TOL_PP = 0.5;

const PROMOTER_PLEDGE_COMPLETED_WEEK_SETTING = "promoterPledge.completedWeek";

const PLEDGE_TL_CACHE_PREFIX = "pledge:tl:";
const PLEDGE_NSE_CACHE_PREFIX = "pledge:nse:";

export const PROMOTER_PLEDGE_SANITY_BANDS = {
  pledgePct: { min: 0, max: 100, label: "Promoter pledge % of promoter holding band" },

  promoterPct: { min: 0, max: 100, label: "Promoter holding % of total shares band" },
} as const;

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function trendlynePledgeUrls(nseCode: string, companySlug?: string): string[] {
  const code = nseCode.trim().toUpperCase();
  const slug = companySlug?.trim().toLowerCase();
  const paths = ["pledge", "shareholding"];
  const urls: string[] = [];
  for (const path of paths) {
    if (slug) urls.push(`https://trendlyne.com/stocks/${slug}/${code}/${path}/`);
    urls.push(`https://trendlyne.com/stocks/${code}/${path}/`);
  }
  return [...new Set(urls)];
}

export function nsePledgeApiUrl(nseCode: string): string {
  return `https://www.nseindia.com/api/corp-pledge?symbol=${encodeURIComponent(nseCode.trim().toUpperCase())}`;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function normalizeQuarterLabel(label: string): string | null {
  const parsed = parseQuarterLabel(label);
  if (!parsed) return null;
  return `${MONTH_ABBR[parsed.month - 1]} ${parsed.year}`;
}

export function quarterEndLabelFor(month: number, year: number): string {
  if (month <= 2) return `Dec ${year - 1}`;
  if (month <= 5) return `Mar ${year}`;
  if (month <= 8) return `Jun ${year}`;
  if (month <= 11) return `Sep ${year}`;
  return `Dec ${year}`;
}

export function quarterLabelSortKey(label: string): string | null {
  const parsed = parseQuarterLabel(label);
  if (!parsed) return null;
  return `${parsed.year}-${String(parsed.month).padStart(2, "0")}`;
}

export interface ParsedPledgeQuarter {

  quarterLabel: string;

  pledgePct: number | null;

  promoterPct: number | null;
}

export interface PledgeParseResult {
  quarters: ParsedPledgeQuarter[];

  skipped: number;

  tables: number;

  tileLatest: number | null;
}

const PLEDGE_ROW_RE = /pledg/i;

const PROMOTER_ROW_RE = /promot/i;

const NON_QUARTER_HEADER_CELLS = /^(?:12\s*m|ttm|total|company|symbol|name|quarter|period|particulars)$/i;

export function parseTrendlynePledgeHtml(html: string): PledgeParseResult {
  const quarters: ParsedPledgeQuarter[] = [];
  let skipped = 0;
  let tables = 0;

  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (trs.length < 2) continue;

    const header = rowCells(trs[0][1]);
    const cols: Array<{ index: number; label: string }> = [];
    for (let i = 1; i < header.length; i++) {
      const cell = header[i].trim();
      if (!cell || NON_QUARTER_HEADER_CELLS.test(cell)) continue;
      const normalized = normalizeQuarterLabel(cell);
      if (!normalized) continue;
      cols.push({ index: i, label: normalized });
    }
    if (cols.length < 2) continue;
    tables++;

    let pledgeRow: string[] | null = null;
    let promoterRow: string[] | null = null;
    for (let r = 1; r < trs.length && !(pledgeRow && promoterRow); r++) {
      const cells = rowCells(trs[r][1]);
      const first = (cells[0] ?? "").trim();
      if (!first) continue;
      if (!pledgeRow && PLEDGE_ROW_RE.test(first)) {
        pledgeRow = cells;
      } else if (!promoterRow && PROMOTER_ROW_RE.test(first)) {
        promoterRow = cells;
      }
    }
    const byLabel = new Map<string, { pledge: number | null; promoter: number | null }>();
    for (const [row, field] of [
      [pledgeRow, "pledge"],
      [promoterRow, "promoter"],
    ] as Array<[string[] | null, "pledge" | "promoter"]>) {
      if (!row) continue;
      for (const col of cols) {
        const value = parseSegmentCell(row[col.index] ?? "");
        if (value == null) {
          skipped++;
          continue;
        }
        const e = byLabel.get(col.label) ?? { pledge: null, promoter: null };
        e[field] = value;
        byLabel.set(col.label, e);
      }
    }
    for (const [label, e] of byLabel) {

      quarters.push({ quarterLabel: label, pledgePct: e.pledge, promoterPct: e.promoter });
    }
  }

  let tileLatest: number | null = null;
  if (quarters.length === 0 && tables === 0) {
    const text = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ");
    const tile = text.match(/\bpledges?d?\b[^0-9%\n]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i);
    if (tile) {
      const v = Number(tile[1]);
      if (Number.isFinite(v)) tileLatest = v;
    }
  }

  return { quarters, skipped, tables, tileLatest };
}

export interface NsePledgeParseResult {
  quarters: ParsedPledgeQuarter[];

  rejected: number;

  symbolMismatch: boolean;
}

export function parseNsePledgeJson(raw: string, ticker: string): NsePledgeParseResult {
  const out: NsePledgeParseResult = { quarters: [], rejected: 0, symbolMismatch: false };
  const t = ticker.trim().toUpperCase();
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return out;
  }

  let rows: Array<Record<string, unknown>> | null = null;
  if (Array.isArray(payload)) {
    rows = payload as Array<Record<string, unknown>>;
  } else if (payload && typeof payload === "object") {
    for (const v of Object.values(payload as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length > 0 && typeof v[0] === "object" && v[0] != null) {
        rows = v as Array<Record<string, unknown>>;
        break;
      }
    }
  }
  if (!rows) return out;

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const entries = Object.entries(row);

    const symbolEntry = entries.find(([k, v]) => /symbol|sym|nsecode/i.test(k) && typeof v === "string" && v.trim());
    if (symbolEntry && String(symbolEntry[1]).trim().toUpperCase() !== t) {
      out.symbolMismatch = true;
      out.rejected++;
      continue;
    }

    const dateEntry = entries.find(([k]) => /date|period|quarter|month|ason|as_on/i.test(k));
    let label: string | null = null;
    if (dateEntry) {
      const raw = String(dateEntry[1] ?? "").trim();
      label = normalizeQuarterLabel(raw);
      if (!label) {
        const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) label = quarterEndLabelFor(Number(iso[2]), Number(iso[1]));
      }
      if (!label) {
        const dmy = raw.match(/^(\d{1,2})-([A-Za-z]{3,9})-(\d{4})/);
        if (dmy) {
          const parsed = parseQuarterLabel(`${dmy[2]} ${dmy[3]}`);
          if (parsed) label = quarterEndLabelFor(parsed.month, parsed.year);
        }
      }
    }
    if (!label) {
      out.rejected++;
      continue;
    }

    const pledgeEntries = entries.filter(([k]) => /pledge|encumb/i.test(k));
    if (!pledgeEntries.length) {
      out.rejected++;
      continue;
    }
    const pctEntry = pledgeEntries.find(([k]) => /%|percent|pct/i.test(k)) ?? pledgeEntries[0];
    const value = parseSegmentCell(String(pctEntry[1] ?? ""));
    if (value == null) {
      out.rejected++;
      continue;
    }
    out.quarters.push({ quarterLabel: label, pledgePct: value, promoterPct: null });
  }
  return out;
}

export function pledgeValueInText(value: number, rawText: string): boolean {
  if (!Number.isFinite(value)) return false;
  const hay = rawText.replace(/,/g, "");
  const candidates = new Set([String(value), value.toFixed(2), value.toFixed(1)]);
  for (const c of candidates) {
    if (hay.includes(c)) return true;
  }
  return false;
}

export interface PledgeFieldReject {
  ticker: string;
  quarterLabel: string;
  value: number;
  band: string;
}

export interface PledgeSanityResult {
  quarters: ParsedPledgeQuarter[];
  rejects: PledgeFieldReject[];
}

export function applyPledgeSanity(ticker: string, quarters: ParsedPledgeQuarter[]): PledgeSanityResult {
  const rejects: PledgeFieldReject[] = [];
  const kept: ParsedPledgeQuarter[] = [];
  for (const q of quarters) {
    let pledgePct = q.pledgePct;
    let promoterPct = q.promoterPct;
    const pBand = PROMOTER_PLEDGE_SANITY_BANDS.pledgePct;
    if (pledgePct != null && (!Number.isFinite(pledgePct) || pledgePct < pBand.min || pledgePct > pBand.max)) {
      rejects.push({ ticker, quarterLabel: q.quarterLabel, value: pledgePct, band: `${pBand.label} ${pBand.min}–${pBand.max}` });
      pledgePct = null;
    }
    const mBand = PROMOTER_PLEDGE_SANITY_BANDS.promoterPct;
    if (promoterPct != null && (!Number.isFinite(promoterPct) || promoterPct < mBand.min || promoterPct > mBand.max)) {
      rejects.push({ ticker, quarterLabel: q.quarterLabel, value: promoterPct, band: `${mBand.label} ${mBand.min}–${mBand.max}` });
      promoterPct = null;
    }
    if (pledgePct == null && promoterPct == null) continue;
    kept.push({ quarterLabel: q.quarterLabel, pledgePct, promoterPct });
  }
  return { quarters: kept, rejects };
}

export interface PledgeLegOutcome {
  source: "trendlyne" | "nse";
  quarters: ParsedPledgeQuarter[];

  tileLatest: number | null;

  note: string;
}

export interface CombinedPledgeQuarters {
  quarters: Array<ParsedPledgeQuarter & { verified: boolean }>;

  conflicts: Array<{ quarterLabel: string; trendlyne: number; nse: number }>;

  crossChecked: number;

  latest: { quarterLabel: string; pledgePct: number | null; verified: boolean } | null;
}

export function combinePledgeLegs(
  trendlyne: PledgeLegOutcome | null,
  nse: PledgeLegOutcome | null,
): CombinedPledgeQuarters {

  const byLabel = new Map<string, ParsedPledgeQuarter & { verified: boolean }>();
  const conflicts: Array<{ quarterLabel: string; trendlyne: number; nse: number }> = [];
  let crossChecked = 0;

  for (const q of trendlyne?.quarters ?? []) byLabel.set(q.quarterLabel, { ...q, verified: false });
  for (const q of nse?.quarters ?? []) {
    if (q.pledgePct == null) continue;
    const prior = byLabel.get(q.quarterLabel);
    if (prior == null) {
      byLabel.set(q.quarterLabel, { ...q, verified: false });
      continue;
    }
    if (prior.pledgePct == null) {

      prior.pledgePct = q.pledgePct;
      continue;
    }
    if (Math.abs(prior.pledgePct - q.pledgePct) <= PLEDGE_CROSS_SOURCE_TOL_PP) {
      prior.verified = true;
      crossChecked++;
    } else {
      conflicts.push({ quarterLabel: q.quarterLabel, trendlyne: prior.pledgePct, nse: q.pledgePct });
      byLabel.delete(q.quarterLabel);
    }
  }

  const quarters = [...byLabel.values()].sort((a, b) => {
    const ka = quarterLabelSortKey(a.quarterLabel) ?? "0000-00";
    const kb = quarterLabelSortKey(b.quarterLabel) ?? "0000-00";
    return ka.localeCompare(kb);
  });
  const newest = quarters.length ? quarters[quarters.length - 1]! : null;
  const latest = newest
    ? { quarterLabel: newest.quarterLabel, pledgePct: newest.pledgePct, verified: newest.verified }
    : null;
  return { quarters, conflicts, crossChecked, latest };
}

export function quarterLabelFy(quarterLabel: string): number | null {
  const parsed = parseQuarterLabel(quarterLabel);
  if (!parsed) return null;
  return parsed.month >= 1 && parsed.month <= 3 ? parsed.year : parsed.year + 1;
}

export function isPromoterPledgeFresh(latestQuarterLabel: string | null, nowKey: string): boolean {
  if (latestQuarterLabel == null) return false;
  const parsed = parseQuarterLabel(latestQuarterLabel);
  if (!parsed) return false;
  const endKey = periodEndKeyFor(parsed.month, parsed.year);
  const end = Date.parse(endKey);
  const now = Date.parse(nowKey);
  if (!Number.isFinite(end) || !Number.isFinite(now)) return false;
  const days = (now - end) / 86_400_000;
  if (days < 0) return true;
  return days <= PROMOTER_PLEDGE_FRESH_DAYS;
}

const ENTITY_KIND = "promoter-pledge";

interface PledgeVerificationEntry {
  entityKey: string;
  field?: string | null;
  verdict: "VERIFIED" | "REJECTED" | "UNVERIFIED";
  reason: string;
  values?: Record<string, unknown> | null;
}

async function logPledgeVerification(entries: PledgeVerificationEntry[]): Promise<void> {
  await logVerificationBatchForKind(ENTITY_KIND, entries, "promoter-pledge");
}

async function previouslyVerifiedKeys(ticker: string): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    const rows = await db.verificationLog.findMany({
      where: { entityKind: ENTITY_KIND, entityKey: { startsWith: `${ticker}|` }, verdict: "VERIFIED" },
      select: { entityKey: true },
    });
    for (const r of rows) keys.add(r.entityKey);
  } catch {
  }
  return keys;
}

export interface PledgeLegFetch {
  text: string | null;
  url: string | null;
  note: string | null;
}

const TL_PAGE_MIN_BYTES = 2_000;
const NSE_BODY_MIN_BYTES = 40;

async function fetchPledgePageOnce(
  url: string,
  referer: string,
  accept: string,
  cookies: string[] = [],
): Promise<{ status: number; body: string | null }> {
  try {
    const headers: Record<string, string> = { Accept: accept, Referer: referer };
    if (cookies.length > 0) headers.Cookie = cookies.join("; ");
    const res = await fetchWithTimeout(url, { headers });
    const body = res.ok ? await readBodyBounded(res, 12_000) : null;
    return { status: res.status, body };
  } catch {
    return { status: -1, body: null };
  }
}

export async function fetchTrendlynePledge(
  ticker: string,
  companyName?: string | null,
  opts?: { force?: boolean },
): Promise<PledgeLegFetch> {
  const t = ticker.trim().toUpperCase();
  const slug = companyName ? trendlyneSlugFor(companyName) : undefined;
  const urls = trendlynePledgeUrls(t, slug);
  const cacheKey = `${PLEDGE_TL_CACHE_PREFIX}${t}`;

  const load = async (): Promise<PledgeLegFetch> => {
    let lastStatus: number | null = null;
    for (const url of urls) {
      let attempt = await fetchPledgePageOnce(url, "https://trendlyne.com/", "text/html,application/xhtml+xml,*/*");
      if (attempt.status >= 500 || attempt.status === -1) {
        await sleepMs(800);
        attempt = await fetchPledgePageOnce(url, "https://trendlyne.com/", "text/html,application/xhtml+xml,*/*");
      }
      if (attempt.status === 200 && attempt.body && attempt.body.length >= TL_PAGE_MIN_BYTES) {
        return { text: attempt.body, url, note: null };
      }
      if (attempt.status !== 200) lastStatus = attempt.status;

    }
    const wall =
      lastStatus === 405 || lastStatus === 403
        ? `HTTP ${lastStatus} bot-challenge wall (AWS WAF) — datacenter IPs get the Human Verification page; the desktop build on a residential network may reach it (live-probed 2026-10-19, see rating-actions.ts)`
        : "page unreachable from this network (blocked/timeout/empty)";
    return { text: null, url: urls[0] ?? null, note: `Trendlyne pledge page: ${wall}` };
  };

  try {
    if (opts?.force) cacheDelete(cacheKey);
    const hit = await cached(cacheKey, TTL.fundamentals, load);
    return hit.value;
  } catch (err) {
    return {
      text: null,
      url: urls[0] ?? null,
      note: `Trendlyne pledge page: fetch failed: ${(err as Error).message?.slice(0, 120)}`,
    };
  }
}

const NSE_GLOBAL = globalThis as typeof globalThis & {
  __ccPledgeNseCookies?: { cookies: string[]; at: number };
};

async function nseSessionCookies(): Promise<string[]> {
  const g = NSE_GLOBAL;
  if (g.__ccPledgeNseCookies && Date.now() - g.__ccPledgeNseCookies.at < 10 * 60_000) {
    return g.__ccPledgeNseCookies.cookies;
  }
  try {
    const res = await fetchWithTimeout("https://www.nseindia.com/", {
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const cookies = parseSetCookies(res);
    g.__ccPledgeNseCookies = { cookies, at: Date.now() };
    return cookies;
  } catch {
    return [];
  }
}

export async function fetchNsePledge(ticker: string, opts?: { force?: boolean }): Promise<PledgeLegFetch> {
  const t = ticker.trim().toUpperCase();
  const url = nsePledgeApiUrl(t);
  const cacheKey = `${PLEDGE_NSE_CACHE_PREFIX}${t}`;

  const load = async (): Promise<PledgeLegFetch> => {
    const cookies = await nseSessionCookies();
    let attempt = await fetchPledgePageOnce(url, "https://www.nseindia.com/", "application/json, text/plain, */*", cookies);
    if (attempt.status >= 500 || attempt.status === -1) {
      await sleepMs(800);
      attempt = await fetchPledgePageOnce(url, "https://www.nseindia.com/", "application/json, text/plain, */*", cookies);
    }
    if (attempt.status === 200 && attempt.body && attempt.body.length >= NSE_BODY_MIN_BYTES) {
      return { text: attempt.body, url, note: null };
    }
    if (attempt.status === 403 || attempt.status === 401) {
      return {
        text: null,
        url,
        note: "NSE corp-pledge API: HTTP 403 blocked at the edge (Akamai) — datacenter IPs are refused (the desktop build on a residential network may reach this endpoint; exchange-feeds.ts probes agree)",
      };
    }
    if (attempt.status === 200) {
      return { text: null, url, note: "NSE corp-pledge API: reachable but the payload was empty/too small — nothing to parse" };
    }
    return { text: null, url, note: `NSE corp-pledge API: HTTP ${attempt.status} / unreachable from this network` };
  };

  try {
    if (opts?.force) cacheDelete(cacheKey);
    const hit = await cached(cacheKey, TTL.fundamentals, load);
    return hit.value;
  } catch (err) {
    return {
      text: null,
      url,
      note: `NSE corp-pledge API: fetch failed: ${(err as Error).message?.slice(0, 120)}`,
    };
  }
}

export interface PledgePersistResult {
  ok: boolean;

  written: number;

  updated: number;

  unchanged: number;

  protectedVerified: number;

  fyCellsWritten: number;

  promoterCellsFilled: number;

  promoterConflicts: number;

  promoterFyCells: number;
}

export async function persistPromoterPledge(
  ticker: string,
  combined: CombinedPledgeQuarters,
  sourceUrls: { trendlyne: string | null; nse: string | null },
): Promise<PledgePersistResult> {
  const out: PledgePersistResult = {
    ok: true,
    written: 0,
    updated: 0,
    unchanged: 0,
    protectedVerified: 0,
    fyCellsWritten: 0,
    promoterCellsFilled: 0,
    promoterConflicts: 0,
    promoterFyCells: 0,
  };
  if (!combined.quarters.length) return out;
  try {
    const t = ticker.trim().toUpperCase();
    const existing = await db.shareholdingSnapshot.findMany({ where: { ticker: t } });
    const byLabel = new Map(existing.map((r) => [r.quarterLabel, r]));
    const verifiedKeys = await previouslyVerifiedKeys(t);
    const logEntries: PledgeVerificationEntry[] = [];
    const primarySourceUrl = sourceUrls.trendlyne ?? sourceUrls.nse;

    const effectiveByLabel = new Map<string, number>();

    const promoterEffectiveByLabel = new Map<string, number>();

    for (const q of combined.quarters) {
      const prior = byLabel.get(q.quarterLabel);
      const entityKey = `${t}|${q.quarterLabel}`;

      if (!prior) {

        await db.shareholdingSnapshot.upsert({
          where: { ticker_quarterLabel: { ticker: t, quarterLabel: q.quarterLabel } },
          create: {
            ticker: t,
            quarterLabel: q.quarterLabel,
            promoterPct: q.promoterPct,
            fiiPct: null,
            diiPct: null,
            govtPct: null,
            publicPct: null,
            pledgePct: q.pledgePct,
            shareholdersCount: null,
            sourceUrl: primarySourceUrl,
          },
          update: {},
        });
        out.written++;
        if (q.pledgePct != null) effectiveByLabel.set(q.quarterLabel, q.pledgePct);
        if (q.promoterPct != null) promoterEffectiveByLabel.set(q.quarterLabel, q.promoterPct);
        logEntries.push({
          entityKey,
          field: "shareholding-snapshot",

          verdict: q.verified ? "VERIFIED" : "UNVERIFIED",
          reason: `row created for ${q.quarterLabel} (pledge ${q.pledgePct ?? "—"}% · promoter ${q.promoterPct ?? "—"}%) — the other cells stay null for the screener's same-key persist`,
          values: { pledgePct: q.pledgePct, promoterPct: q.promoterPct, verified: q.verified },
        });
        continue;
      }

      if (q.pledgePct != null) {
        let effective = q.pledgePct;
        if (prior.pledgePct == null) {

          await db.shareholdingSnapshot.update({ where: { id: prior.id }, data: { pledgePct: q.pledgePct } });
          out.updated++;
        } else if (Math.abs(q.pledgePct - prior.pledgePct) <= TWO_DECIMAL_TOL) {
          out.unchanged++;
          effective = prior.pledgePct;
        } else if (q.verified) {
          await db.shareholdingSnapshot.update({ where: { id: prior.id }, data: { pledgePct: q.pledgePct } });
          out.updated++;
        } else if (verifiedKeys.has(entityKey)) {

          out.protectedVerified++;
          effective = prior.pledgePct;
          logEntries.push({
            entityKey,
            field: "pledgePct",
            verdict: "REJECTED",
            reason: `single-source fresh value ${q.pledgePct} differs from the stored VERIFIED ${prior.pledgePct} — the stored value was KEPT (a verified row is never overwritten by an unverified one)`,
            values: { stored: prior.pledgePct, fresh: q.pledgePct },
          });
        } else {

          await db.shareholdingSnapshot.update({ where: { id: prior.id }, data: { pledgePct: q.pledgePct } });
          out.updated++;
        }
        effectiveByLabel.set(q.quarterLabel, effective);

        logEntries.push({
          entityKey,
          field: "pledgePct",
          verdict: q.verified ? "VERIFIED" : "UNVERIFIED",
          reason: q.verified
            ? `pledge ${q.pledgePct}% for ${q.quarterLabel} — Trendlyne + NSE corp-pledge agree within ${PLEDGE_CROSS_SOURCE_TOL_PP} pp (cross-checked)`
            : `pledge ${q.pledgePct}% for ${q.quarterLabel} from a single source (in-text + [0,100] band gates passed; unverifiable ≠ wrong)`,
          values: { pledgePct: q.pledgePct, verified: q.verified },
        });
      }

      if (q.promoterPct != null) {
        if (prior.promoterPct == null) {
          await db.shareholdingSnapshot.update({ where: { id: prior.id }, data: { promoterPct: q.promoterPct } });
          out.promoterCellsFilled++;
          promoterEffectiveByLabel.set(q.quarterLabel, q.promoterPct);
          logEntries.push({
            entityKey,
            field: "promoterPct",
            verdict: "UNVERIFIED",
            reason: `promoter ${q.promoterPct}% for ${q.quarterLabel} — Trendlyne shareholding row, in-text + [0,100] band gates passed; single-source fill into a null cell`,
            values: { promoterPct: q.promoterPct },
          });
        } else if (Math.abs(q.promoterPct - prior.promoterPct) <= TWO_DECIMAL_TOL) {
          promoterEffectiveByLabel.set(q.quarterLabel, prior.promoterPct);
        } else {
          out.promoterConflicts++;
          promoterEffectiveByLabel.set(q.quarterLabel, prior.promoterPct);
          logEntries.push({
            entityKey,
            field: "promoterPct",
            verdict: "REJECTED",
            reason: `fresh Trendlyne promoter ${q.promoterPct}% differs from the stored ${prior.promoterPct}% — the stored (screener) reading was KEPT (two sources disagreeing is a fact to surface, never a coin to flip)`,
            values: { stored: prior.promoterPct, fresh: q.promoterPct },
          });
        }
      }
    }

    if (effectiveByLabel.size > 0) {
      const company = await db.company.findFirst({ where: { ticker: t }, select: { id: true } });
      if (company) {
        for (const [label, effective] of effectiveByLabel) {
          const fy = quarterLabelFy(label);
          if (fy == null) continue;
          const res = await db.financialYear.updateMany({
            where: {
              companyId: company.id,
              year: fy,
              OR: [{ promoterPledge: null }, { promoterPledge: { not: effective } }],
            },
            data: { promoterPledge: effective },
          });
          out.fyCellsWritten += res?.count ?? 0;
        }
      }
    }

    if (promoterEffectiveByLabel.size > 0) {
      const company = await db.company.findFirst({ where: { ticker: t }, select: { id: true } });
      if (company) {
        for (const [label, effective] of promoterEffectiveByLabel) {
          const fy = quarterLabelFy(label);
          if (fy == null) continue;
          const res = await db.financialYear.updateMany({
            where: { companyId: company.id, year: fy, promoterHolding: null },
            data: { promoterHolding: effective },
          });
          out.promoterFyCells += res?.count ?? 0;
        }
      }
    }

    if (out.written || out.updated || out.promoterCellsFilled) {
      console.log(
        `[promoter-pledge] ${t}: ${out.written} written, ${out.updated} updated, ${out.unchanged} unchanged, ${out.fyCellsWritten} FY pledge cell(s), +lane 7: ${out.promoterCellsFilled} promoter cell(s) filled, ${out.promoterConflicts} conflict(s) kept, ${out.promoterFyCells} FY promoter cell(s) filled (Trendlyne + NSE corp-pledge legs)`,
      );
    }
    await logPledgeVerification(logEntries);
  } catch (err) {
    console.warn(
      `[promoter-pledge] persist failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false };
  }
  return out;
}

export interface PledgeSweepCandidate {
  ticker: string;
  name: string;
  marketCapCr: number | null;
}

export interface PledgeSweepPlan {

  due: PledgeSweepCandidate[];

  fresh: number;

  universe: number;
}

async function planPromoterPledgeSweep(nowKey?: string): Promise<PledgeSweepPlan> {
  const key = nowKey ?? new Date().toISOString().slice(0, 10);
  const companies = await db.company.findMany({
    select: { ticker: true, name: true, marketCapCr: true },
  });
  const snapRows = await db.shareholdingSnapshot.findMany({
    where: { pledgePct: { not: null } },
    select: { ticker: true, quarterLabel: true },
  });
  const latestByTicker = new Map<string, string>();
  for (const r of snapRows) {
    const prior = latestByTicker.get(r.ticker);
    if (prior == null || (quarterLabelSortKey(r.quarterLabel) ?? "0000-00") > (quarterLabelSortKey(prior) ?? "0000-00")) {
      latestByTicker.set(r.ticker, r.quarterLabel);
    }
  }
  const due = companies
    .filter((c) => !isPromoterPledgeFresh(latestByTicker.get(c.ticker) ?? null, key))
    .sort((a, b) => {
      const am = a.marketCapCr ?? -1;
      const bm = b.marketCapCr ?? -1;
      if (bm !== am) return bm - am;
      return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
    });
  return { due, fresh: companies.length - due.length, universe: companies.length };
}

export interface PromoterPledgeSweepResult {
  ok: boolean;

  planned: number;

  swept: number;

  parsed: number;
  written: number;
  updated: number;
  unchanged: number;

  rejected: number;

  conflicts: number;

  crossChecked: number;

  protectedVerified: number;

  fyCellsWritten: number;
  universe: number;

  remaining: number;

  notes: string[];
  error?: string;
}

interface PledgeSweepState {
  inFlight: Promise<PromoterPledgeSweepResult> | null;
  lastSweepAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  bootDeferLogged?: boolean;
}

const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccPledgeSweep?: PledgeSweepState };

function sweepGlobal(): PledgeSweepState {
  return (SWEEP_GLOBAL.__ccPledgeSweep ??= {
    inFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
  });
}

export function __resetPromoterPledgeStateForTests(): void {
  const g = SWEEP_GLOBAL.__ccPledgeSweep;
  if (g) {
    g.inFlight = null;
    g.lastSweepAtMs = 0;
    g.timer = null;
    g.armed = false;
    g.bootDeferLogged = false;
  }
  cacheClear(PLEDGE_TL_CACHE_PREFIX);
  cacheClear(PLEDGE_NSE_CACHE_PREFIX);
}

async function gateAndBuildLeg(
  ticker: string,
  source: "trendlyne" | "nse",
  text: string | null,
  note: string | null,
  log: PledgeVerificationEntry[],
  counters: { rejected: number },
): Promise<PledgeLegOutcome> {
  const label = source === "trendlyne" ? "Trendlyne pledge page" : "NSE corp-pledge API";
  if (text == null) {
    return { source, quarters: [], tileLatest: null, note: note ?? `${label}: unreachable` };
  }

  let quarters: ParsedPledgeQuarter[];
  let tileLatest: number | null = null;
  let extraNote = "";
  if (source === "trendlyne") {
    const p = parseTrendlynePledgeHtml(text);
    quarters = p.quarters;
    tileLatest = p.tileLatest;
  } else {
    const p = parseNsePledgeJson(text, ticker);
    quarters = p.quarters;
    if (p.symbolMismatch) extraNote = " (payload symbol mismatch — rows rejected)";
  }

  const inTextKept: ParsedPledgeQuarter[] = [];
  for (const q of quarters) {

    let pledgePct = q.pledgePct;
    let promoterPct = q.promoterPct;
    if (pledgePct != null && !pledgeValueInText(pledgePct, text)) {
      counters.rejected++;
      log.push({
        entityKey: `${ticker}|${q.quarterLabel}`,
        field: "pledgePct",
        verdict: "REJECTED",
        reason: `parsed ${pledgePct}% does not appear in the source's raw text — a value the source never printed is never written`,
        values: { value: pledgePct, source },
      });
      pledgePct = null;
    }
    if (promoterPct != null && !pledgeValueInText(promoterPct, text)) {
      counters.rejected++;
      log.push({
        entityKey: `${ticker}|${q.quarterLabel}`,
        field: "promoterPct",
        verdict: "REJECTED",
        reason: `parsed promoter ${promoterPct}% does not appear in the source's raw text — a value the source never printed is never written`,
        values: { value: promoterPct, source },
      });
      promoterPct = null;
    }
    if (pledgePct == null && promoterPct == null) continue;
    inTextKept.push({ quarterLabel: q.quarterLabel, pledgePct, promoterPct });
  }

  const sane = applyPledgeSanity(ticker, inTextKept);
  for (const r of sane.rejects) {
    counters.rejected++;
    log.push({
      entityKey: `${ticker}|${r.quarterLabel}`,

      field: r.band === PROMOTER_PLEDGE_SANITY_BANDS.promoterPct.label ? "promoterPct" : "pledgePct",
      verdict: "REJECTED",
      reason: `${r.band} — the parsed ${r.value} is outside it (likely a unit/table misread); rejected, not written`,
      values: { value: r.value, band: r.band, source },
    });
  }

  if (tileLatest != null) {
    const saneTile = applyPledgeSanity(ticker, [{ quarterLabel: "", pledgePct: tileLatest, promoterPct: null }]);
    if (saneTile.rejects.length > 0) {
      counters.rejected++;
      log.push({
        entityKey: `${ticker}|tile`,
        field: "pledgePct",
        verdict: "REJECTED",
        reason: `${saneTile.rejects[0].band} — the parsed tile ${tileLatest} is outside it; rejected, not written`,
        values: { value: tileLatest, source },
      });
      tileLatest = null;
    }
  }

  const servedNote =
    sane.quarters.length > 0
      ? `${label} served ${sane.quarters.length} quarter(s)${extraNote}`
      : tileLatest != null
        ? `${label} served a latest-only tile${extraNote}`
        : `${label} reachable but no quarterly pledge data parsed${extraNote} (no pledge disclosure or a shape drift — nothing fabricated)`;
  return { source, quarters: sane.quarters, tileLatest, note: servedNote };
}

export function runPromoterPledgeSweep(
  options?: { tickers?: string[]; force?: boolean; gapMs?: number },
): Promise<PromoterPledgeSweepResult> {
  const force = options?.force === true;
  const gap = options?.gapMs ?? PROMOTER_PLEDGE_FETCH_GAP_MS;
  const g = sweepGlobal();
  if (g.inFlight) return g.inFlight;
  if (!force && g.lastSweepAtMs && Date.now() - g.lastSweepAtMs < PROMOTER_PLEDGE_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, planned: 0, swept: 0, parsed: 0, written: 0, updated: 0, unchanged: 0,
      rejected: 0, conflicts: 0, crossChecked: 0, protectedVerified: 0, fyCellsWritten: 0,
      universe: 0, remaining: 0, notes: [], error: "rate-limited (swept recently — force bypasses)",
    });
  }
  g.inFlight = (async (): Promise<PromoterPledgeSweepResult> => {
    const result: PromoterPledgeSweepResult = {
      ok: true, planned: 0, swept: 0, parsed: 0, written: 0, updated: 0, unchanged: 0,
      rejected: 0, conflicts: 0, crossChecked: 0, protectedVerified: 0, fyCellsWritten: 0,
      universe: 0, remaining: 0, notes: [],
    };
    try {
      const plan = await planPromoterPledgeSweep();
      result.universe = plan.universe;

      let wave: PledgeSweepCandidate[];
      if (options?.tickers?.length) {
        const wanted = [...new Set(options.tickers.map((t) => t.trim().toUpperCase()))];
        const known = await db.company.findMany({
          where: { ticker: { in: wanted } },
          select: { ticker: true, name: true, marketCapCr: true },
        });
        const universeByTicker = new Map(known.map((c) => [c.ticker, c]));

        wave = wanted
          .map((t) => universeByTicker.get(t))
          .filter((c): c is PledgeSweepCandidate => c != null);
        for (const t of wanted) {
          if (!universeByTicker.has(t)) result.notes.push(`${t}: not in the terminal's company universe — skipped`);
        }
        const sweptDue = wave.filter((c) => plan.due.some((d) => d.ticker === c.ticker)).length;
        result.remaining = Math.max(0, plan.due.length - sweptDue);
      } else {
        wave = plan.due.slice(0, PROMOTER_PLEDGE_SWEEP_WAVE_SIZE);
        result.remaining = Math.max(0, plan.due.length - wave.length);
      }
      result.planned = wave.length;

      for (const cand of wave) {
        const logEntries: PledgeVerificationEntry[] = [];
        const counters = { rejected: 0 };

        const tlFetch = await fetchTrendlynePledge(cand.ticker, cand.name);
        const tlLeg = await gateAndBuildLeg(cand.ticker, "trendlyne", tlFetch.text, tlFetch.note, logEntries, counters);
        const nseFetch = await fetchNsePledge(cand.ticker);
        const nseLeg = await gateAndBuildLeg(cand.ticker, "nse", nseFetch.text, nseFetch.note, logEntries, counters);

        result.swept++;
        result.rejected += counters.rejected;

        const combined = combinePledgeLegs(tlLeg, nseLeg);

        const tileObserved = combined.quarters.length === 0 && tlLeg.tileLatest != null;
        if (combined.quarters.length > 0 || tileObserved) result.parsed++;
        for (const c of combined.conflicts) {
          result.conflicts++;
          logEntries.push({
            entityKey: `${cand.ticker}|${c.quarterLabel}`,
            field: "pledgePct",
            verdict: "REJECTED",
            reason: `Trendlyne ${c.trendlyne}% vs NSE ${c.nse}% for ${c.quarterLabel} disagree beyond ${PLEDGE_CROSS_SOURCE_TOL_PP} pp — NOT written (the mf-nav crosscheck convention: log, never write)`,
            values: c,
          });
        }
        result.crossChecked += combined.crossChecked;

        const persist = await persistPromoterPledge(
          cand.ticker,
          combined,
          { trendlyne: tlFetch.url, nse: nseFetch.url },
        );
        result.written += persist.written;
        result.updated += persist.updated;
        result.unchanged += persist.unchanged;
        result.protectedVerified += persist.protectedVerified;
        result.fyCellsWritten += persist.fyCellsWritten;

        result.notes.push(
          `${cand.ticker}: ${tlLeg.note}; ${nseLeg.note}` +
            (tileObserved ? ` — latest-only tile ${tlLeg.tileLatest}% observed, NOT persisted (no quarter label — the quarter would be a guess)` : ""),
        );

        const wrote = combined.quarters.length > 0;
        await logPledgeVerification([
          ...logEntries,
          {
            entityKey: cand.ticker,
            verdict: "UNVERIFIED",
            reason: wrote
              ? `pledge wave: ${persist.written} written, ${persist.updated} updated, ${persist.unchanged} unchanged, ${persist.fyCellsWritten} FY cell(s)${combined.crossChecked ? `, ${combined.crossChecked} cross-checked` : ""}${combined.conflicts.length ? `, ${combined.conflicts.length} conflict(s) not written` : ""}`
              : tileObserved
                ? `pledge wave: latest-only tile ${tlLeg.tileLatest}% observed, NOT persisted (no quarter label — the quarter would be a guess; ${tlLeg.note}; ${nseLeg.note})`
                : `pledge wave: no quarter parsed this pass (${tlLeg.note}; ${nseLeg.note}) — nothing written, honestly retried on a later sweep`,
            values: { trendlyne: tlLeg.note, nse: nseLeg.note },
          },
        ]);
        if (gap > 0) await sleepMs(gap);
      }

      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[promoter-pledge] wave done: ${result.swept} swept · ${result.parsed} parsed · ${result.written} written · ${result.updated} updated · ${result.crossChecked} cross-checked · ${result.conflicts} conflict(s) · ${result.rejected} gate reject(s) · ${result.remaining} remaining` +
          (result.notes.length ? ` — ${result.notes.length} note(s)` : ""),
      );
      return result;
    } catch (err) {
      result.ok = false;
      result.error = (err as Error).message?.slice(0, 160) ?? "unknown error";
      console.warn("[promoter-pledge] sweep failed:", result.error);
      return result;
    } finally {
      sweepGlobal().lastSweepAtMs = Date.now();
      sweepGlobal().inFlight = null;
    }
  })();
  return g.inFlight;
}

export interface PromoterPledgeStatus {

  rows: number;
  companies: number;
  latestQuarterLabel: string | null;

  fyCellsFilled: number;
  lastSweepAt: string | null;
  inFlight: boolean;
}

export async function getPromoterPledgeStatus(): Promise<PromoterPledgeStatus> {
  try {
    const [rows, byTicker, fyCellsFilled] = await Promise.all([
      db.shareholdingSnapshot.count({ where: { pledgePct: { not: null } } }),
      db.shareholdingSnapshot.groupBy({
        by: ["ticker"],
        where: { pledgePct: { not: null } },
        _count: { _all: true },
      }),
      db.financialYear.count({ where: { promoterPledge: { not: null } } }),
    ]);
    let latestQuarterLabel: string | null = null;
    let latestKey: string | null = null;
    if (byTicker.length) {
      const latestRows = await db.shareholdingSnapshot.findMany({
        where: { pledgePct: { not: null } },
        select: { quarterLabel: true },
      });
      for (const r of latestRows) {
        const k = quarterLabelSortKey(r.quarterLabel);
        if (k && (latestKey == null || k > latestKey)) {
          latestKey = k;
          latestQuarterLabel = r.quarterLabel;
        }
      }
    }
    return {
      rows,
      companies: byTicker.length,
      latestQuarterLabel,
      fyCellsFilled,
      lastSweepAt: sweepGlobal().lastSweepAtMs ? new Date(sweepGlobal().lastSweepAtMs).toISOString() : null,
      inFlight: sweepGlobal().inFlight != null,
    };
  } catch (err) {
    console.warn("[promoter-pledge] status read failed:", (err as Error).message?.slice(0, 120));
    return { rows: 0, companies: 0, latestQuarterLabel: null, fyCellsFilled: 0, lastSweepAt: null, inFlight: false };
  }
}

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;

const WEEKLY_DUE_MINUTES = 21 * 60 + 30;
const IST_OFFSET_MS = 5.5 * 3600_000;

export function istMinutesSinceWeekStart(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = (ist.getUTCDay() + 6) % 7 + 1;
  return (isoWeekday - 1) * 1440 + ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function isPromoterPledgeSweepDue(now: Date = new Date()): boolean {
  return istMinutesSinceWeekStart(now) >= WEEKLY_DUE_MINUTES;
}

export async function getPromoterPledgeCompletedWeek(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: PROMOTER_PLEDGE_COMPLETED_WEEK_SETTING } });
  return row?.value ?? null;
}

async function setCompletedWeek(weekKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: PROMOTER_PLEDGE_COMPLETED_WEEK_SETTING },
    create: { key: PROMOTER_PLEDGE_COMPLETED_WEEK_SETTING, value: weekKey },
    update: { value: weekKey },
  });
}

export async function promoterPledgeSchedTick(now: Date = new Date()): Promise<void> {
  const g = sweepGlobal();
  try {

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.deepHistory);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("promoter-pledge weekly wave", graceLeft);
      }
      return;
    }
    const weekKey = isoWeekKey(now);
    const completed = await getPromoterPledgeCompletedWeek();
    if (completed !== weekKey && isPromoterPledgeSweepDue(now)) {
      console.log("[pledge-sweep] weekly slot Monday 21:30 IST — sweeping one promoter-pledge wave…");
      const res = await runPromoterPledgeSweep();

      if (res.ok && res.universe > 0) await setCompletedWeek(weekKey);
    }
  } catch (err) {
    console.error("[pledge-sweep] scheduler tick error (re-arming anyway):", (err as Error)?.message ?? err);
  } finally {
    if (sweepGlobal().armed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  const g = sweepGlobal();
  if (g.timer) clearTimeout(g.timer);
  g.timer = setTimeout(() => void promoterPledgeSchedTick(), delayMs);
  g.armed = true;
}

export interface PromoterPledgeSchedule {
  armed: boolean;
  slot: string;
  nextRunAt: string | null;
  lastSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
}

export function ensurePromoterPledgeScheduler(): void {
  const g = sweepGlobal();
  if (g.armed) return;
  g.armed = true;
  console.log(
    `[pledge-sweep] weekly promoter-pledge scheduler armed (Monday 21:30 IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · auto-fetch gated, wave size ${PROMOTER_PLEDGE_SWEEP_WAVE_SIZE})`,
  );
  setTimeout(() => void promoterPledgeSchedTick(), FIRST_TICK_DELAY_MS);
}
