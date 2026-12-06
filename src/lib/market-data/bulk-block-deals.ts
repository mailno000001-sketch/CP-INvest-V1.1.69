import { db } from "@/lib/db";
import { logVerificationRowForKind } from "./verification-service";
import { splitCsvLine as splitCsvLineShared } from "./csv-line";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";
import { valueAppearsInText } from "@/lib/engine/data-verification";
import { parseFeedDateMs } from "./exchange-feeds";
import { parseSetCookies } from "./yahoo";
import { httpFetch, readBodyBounded, logFetchFailure } from "./http";

export const NSE_BULK_DEALS_URL = "https://www.nseindia.com/api/bulk-deals";
export const NSE_BLOCK_DEALS_URL = "https://www.nseindia.com/api/eq-block-deals";
export const NSE_HOME_URL = "https://www.nseindia.com/";
export const BSE_BULK_DEALS_URL = "https://api.bseindia.com/BseIndiaAPI/api/GetBulkDeals/w";
export const BSE_BLOCK_DEALS_URL = "https://api.bseindia.com/BseIndiaAPI/api/GetBlockDeals/w";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 12_000;
const FETCH_ATTEMPTS = 2;
const FETCH_RETRY_GAP_MS = 750;

const DAY_FETCH_GAP_MS = (() => {
  const v = Number(process.env.CC_DEALS_FETCH_GAP_MS);
  return Number.isFinite(v) && v >= 0 ? v : 400;
})();

export const BULK_BLOCK_WINDOW_DAYS = 1095;

const ROLLING_WINDOW_DAYS = 3;

const BACKFILL_BLOCKED_STOP = 3;

const BULK_BLOCK_BACKFILL_SETTING_KEY = "bulk-block-deals-backfill-progress";

const VALUE_MATCH_TOL_PCT = 5;

const BULK_BLOCK_SWEEP_MIN_INTERVAL_MS = 20 * 60_000;
const BULK_BLOCK_SWEEP_SLOTS_IST: readonly string[] = ["20:15 IST"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RegisterFetchLeg {
  ok: boolean;

  status: number | null;
  text: string;
  note: string;
}

const NSE_GLOBAL = globalThis as typeof globalThis & {
  __ccNseDealCookies?: { cookies: string[]; at: number };
};

async function nseSessionCookies(force = false): Promise<string[]> {
  const g = NSE_GLOBAL;
  if (!force && g.__ccNseDealCookies && Date.now() - g.__ccNseDealCookies.at < 10 * 60_000) {
    return g.__ccNseDealCookies.cookies;
  }
  try {

    const res = await httpFetch(NSE_HOME_URL, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      noCircuit: true,
      cache: "no-store",
      headers: {
        "User-Agent": DESKTOP_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const cookies = parseSetCookies(res);
    g.__ccNseDealCookies = { cookies, at: Date.now() };
    return cookies;
  } catch {
    return [];
  }
}

async function fetchRegister(
  url: string,
  referer: string,
  cookies: string[] = [],
  accept: string = "application/json, text/plain, */*",
): Promise<RegisterFetchLeg> {
  const headers: Record<string, string> = {
    "User-Agent": DESKTOP_UA,
    Accept: accept,
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer,
  };
  if (cookies.length > 0) headers.Cookie = cookies.join("; ");
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    try {
      const res = await httpFetch(url, { timeoutMs: REQUEST_TIMEOUT_MS, cache: "no-store", headers });
      if (res.ok) {
        const text = await readBodyBounded(res, REQUEST_TIMEOUT_MS);
        return { ok: true, status: res.status, text, note: `HTTP ${res.status} — ${text.length} bytes` };
      }

      if (res.status === 403 || res.status === 401) {
        return {
          ok: false,
          status: res.status,
          text: "",
          note: `HTTP ${res.status} blocked at the edge (Akamai) — datacenter IPs are refused; the desktop build on a residential network may reach this register`,
        };
      }
      if (attempt < FETCH_ATTEMPTS) {
        await sleep(FETCH_RETRY_GAP_MS);
        continue;
      }
      return { ok: false, status: res.status, text: "", note: `HTTP ${res.status} after ${FETCH_ATTEMPTS} attempt(s)` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < FETCH_ATTEMPTS) {
        await sleep(FETCH_RETRY_GAP_MS);
        continue;
      }
      return { ok: false, status: null, text: "", note: `network error: ${msg.slice(0, 120)}` };
    }
  }
  return { ok: false, status: null, text: "", note: "unreachable" };
}

export interface ParsedBulkBlockDeal {
  dateKey: string;
  dealType: "BULK" | "BLOCK";
  ticker: string | null;
  companyName: string;
  buyerName: string | null;
  sellerName: string | null;
  quantity: bigint | null;
  priceRupees: number | null;
  valueCr: number | null;
  sourceUrl: string | null;
  source: string;
}

const SHORT_MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export function parseRegisterDateMs(raw: string): number | null {
  if (!raw) return null;
  const s = raw.trim();

  const dmy = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]\s*(\d{4})/);
  if (dmy) {
    const mo = SHORT_MONTHS[dmy[2].slice(0, 3).toLowerCase()];
    if (mo) return Date.UTC(+dmy[3], mo - 1, +dmy[1]);
  }
  const mdy = s.match(/^([A-Za-z]{3,9})[-\s](\d{1,2}),?\s*(\d{4})/);
  if (mdy) {
    const mo = SHORT_MONTHS[mdy[1].slice(0, 3).toLowerCase()];
    if (mo) return Date.UTC(+mdy[3], mo - 1, +mdy[2]);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  }
  return parseFeedDateMs(s);
}

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = keys.map(norm);
  for (const k of Object.keys(row)) {
    if (wanted.includes(norm(k))) return row[k];
  }
  return undefined;
}

const toStr = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
};
const toNum = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

export function mapRegisterJsonRow(
  row: Record<string, unknown>,
  dealType: "BULK" | "BLOCK",
  source: string,
  sourceUrl: string | null,
  fallbackDateKey: string | null,
): ParsedBulkBlockDeal | null {
  const companyName = toStr(pick(row, ["security", "securityName", "companyName", "company", "scrip", "instrument", "symbol"]));
  if (!companyName) return null;
  const ticker = toStr(pick(row, ["symbol", "nseSymbol", "ticker", "scripCode", "securityCode", "symbolColumn"]));
  const client = toStr(pick(row, ["clientName", "client", "nameOfClient", "brokerClient"]));
  const side = toStr(pick(row, ["buySell", "side", "buyOrSell", "transactionType"]));

  const sideBuys = side != null && /^b/i.test(side);
  const sideSells = side != null && /^s/i.test(side);
  const buyer = sideBuys && client != null ? client.slice(0, 160) : null;
  const seller = sideSells && client != null ? client.slice(0, 160) : null;
  const qtyNum = toNum(pick(row, ["qty", "quantity", "quantityTraded", "tradedQty", "quantityTradedShares"]));
  const quantity = qtyNum != null && qtyNum > 0 ? BigInt(Math.round(qtyNum)) : null;
  const priceRupees = (() => {
    const p = toNum(pick(row, ["price", "tradePrice", "wap", "avgPrice", "tradePricePerUnit"]));
    return p != null && p > 0 ? p : null;
  })();
  const rawDate = toStr(pick(row, ["date", "dealDate", "tradeDate", "date1", "transactionDate"]));
  const dateMs = rawDate != null ? parseRegisterDateMs(rawDate) : null;
  const dateKey = dateMs != null ? istDateKey(dateMs) : fallbackDateKey;
  if (dateKey == null) return null;

  const valueCandidate = toNum(pick(row, ["valueCr", "value", "tradeValue", "dealValue", "consideration"]));
  return {
    dateKey,
    dealType,
    ticker: ticker != null && ticker !== companyName ? ticker.toUpperCase().slice(0, 24) : null,
    companyName: companyName.slice(0, 160),
    buyerName: buyer,
    sellerName: seller,
    quantity,
    priceRupees,
    valueCr: valueCandidate != null && valueCandidate > 0 ? valueCandidate : null,
    sourceUrl,
    source,
  };
}

export function parseRegisterPayload(
  text: string,
  dealType: "BULK" | "BLOCK",
  source: string,
  sourceUrl: string | null,
  fallbackDateKey: string | null = null,
): { rows: ParsedBulkBlockDeal[]; skipped: number; format: "json" | "csv" | "unknown" } {
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const list: Record<string, unknown>[] = Array.isArray(parsed)
        ? (parsed as Record<string, unknown>[])
        : Array.isArray((parsed as { data?: unknown }).data)
          ? ((parsed as { data: Record<string, unknown>[] }).data)
          : Array.isArray((parsed as { Table?: unknown }).Table)
            ? ((parsed as { Table: Record<string, unknown>[] }).Table)
            : Array.isArray((parsed as { table?: unknown }).table)
              ? ((parsed as { table: Record<string, unknown>[] }).table)
              : [];
      const rows: ParsedBulkBlockDeal[] = [];
      let skipped = 0;
      for (const r of list) {
        if (r == null || typeof r !== "object") {
          skipped++;
          continue;
        }
        const mapped = mapRegisterJsonRow(r, dealType, source, sourceUrl, fallbackDateKey);
        if (mapped) rows.push(mapped);
        else skipped++;
      }
      return { rows, skipped, format: "json" };
    } catch {
    }
  }
  const csv = parseRegisterCsv(trimmed, dealType, source, sourceUrl, fallbackDateKey);
  return { rows: csv.rows, skipped: csv.skipped, format: csv.parsedAny ? "csv" : "unknown" };
}

function splitCsvLine(line: string): string[] {
  return splitCsvLineShared(line, true);
}

export function parseRegisterCsv(
  text: string,
  dealType: "BULK" | "BLOCK",
  source: string,
  sourceUrl: string | null,
  fallbackDateKey: string | null = null,
): { rows: ParsedBulkBlockDeal[]; skipped: number; parsedAny: boolean } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { rows: [], skipped: 0, parsedAny: false };
  const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const findCol = (names: string[]): number => {
    for (const n of names) {
      const idx = header.indexOf(n.toLowerCase().replace(/[^a-z0-9]/g, ""));
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const colDate = findCol(["date", "dealdate", "tradedate"]);
  const colSymbol = findCol(["symbol", "nseticker"]);
  const colCompany = findCol(["security", "securityname", "companyname", "company"]);
  const colClient = findCol(["clientname", "client", "name"]);
  const colSide = findCol(["buysell", "buyorsell", "side"]);
  const colQty = findCol(["quantitytraded", "quantity", "qty"]);
  const colPrice = findCol(["tradeprice", "price", "wap"]);
  const colValue = findCol(["tradevalue", "value", "dealvalue"]);
  const layoutKnown = colCompany >= 0 || colSymbol >= 0;
  if (!layoutKnown) return { rows: [], skipped: 0, parsedAny: false };
  const rows: ParsedBulkBlockDeal[] = [];
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]!);
    const at = (idx: number): string | null => (idx >= 0 && idx < cells.length ? cells[idx] || null : null);
    const companyName = at(colCompany) ?? at(colSymbol);
    if (!companyName) {
      skipped++;
      continue;
    }
    const client = at(colClient);
    const side = at(colSide);
    const sideBuys = side != null && /^b/i.test(side);
    const sideSells = side != null && /^s/i.test(side);
    const qtyNum = toNum(at(colQty));
    const price = toNum(at(colPrice));
    const rawDate = at(colDate);
    const dateMs = rawDate != null ? parseRegisterDateMs(rawDate) : null;
    const dateKey = dateMs != null ? istDateKey(dateMs) : fallbackDateKey;
    if (dateKey == null) {
      skipped++;
      continue;
    }
    const symbolCell = at(colSymbol);
    rows.push({
      dateKey,
      dealType,
      ticker:
        symbolCell != null && symbolCell !== companyName
          ? symbolCell.toUpperCase().slice(0, 24)
          : null,
      companyName: companyName.slice(0, 160),
      buyerName: sideBuys && client != null ? client.slice(0, 160) : null,
      sellerName: sideSells && client != null ? client.slice(0, 160) : null,
      quantity: qtyNum != null && qtyNum > 0 ? BigInt(Math.round(qtyNum)) : null,
      priceRupees: price != null && price > 0 ? price : null,
      valueCr: (() => {
        const v = toNum(at(colValue));
        return v != null && v > 0 ? v : null;
      })(),
      sourceUrl,
      source,
    });
  }

  return { rows, skipped, parsedAny: true };
}

export interface DealVerification {
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";

  valueCr: number | null;
  checks: Array<{ name: string; pass: boolean; detail: string }>;
}

export function verifyDealRow(
  row: ParsedBulkBlockDeal,
  opts: { nowMs: number; windowDays?: number; rawText?: string | null } = { nowMs: Date.now() },
): DealVerification {
  const checks: DealVerification["checks"] = [];
  const windowDays = opts.windowDays ?? BULK_BLOCK_WINDOW_DAYS;
  let rejected = false;
  const fail = (name: string, detail: string) => {
    checks.push({ name, pass: false, detail });
    rejected = true;
  };

  if (!row.companyName || row.companyName.trim().length < 2) fail("company", "no company name on the row");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dateKey)) fail("date", `dateKey "${row.dateKey}" is not YYYY-MM-DD`);

  const dateMs = parseRegisterDateMs(row.dateKey);
  if (dateMs == null) {
    fail("date-window", `dateKey "${row.dateKey}" unparseable`);
  } else {
    const ageDays = (opts.nowMs - dateMs) / 86_400_000;
    if (ageDays > windowDays) fail("date-window", `deal date ${row.dateKey} is older than the ${windowDays}-day reach-back window`);
    if (ageDays < -2) fail("date-window", `deal date ${row.dateKey} is more than 2 days in the future`);
  }

  if (row.priceRupees != null && (row.priceRupees <= 0 || row.priceRupees >= 1e7)) {
    fail("price", `price ₹${row.priceRupees} outside the sanity band (0, ₹1 crore)`);
  }

  if (row.quantity != null && row.quantity <= BigInt(0)) fail("quantity", `quantity ${row.quantity} not positive`);

  const derived = row.quantity != null && row.priceRupees != null
    ? (Number(row.quantity) * row.priceRupees) / 1e7
    : null;
  let valueCr = row.valueCr;
  if (row.valueCr != null && derived != null) {
    const agreesAsCr = Math.abs(row.valueCr - derived) <= (VALUE_MATCH_TOL_PCT / 100) * Math.max(row.valueCr, derived, 1e-9);
    const agreesAsRupees = Math.abs(row.valueCr / 1e7 - derived) <= (VALUE_MATCH_TOL_PCT / 100) * Math.max(row.valueCr / 1e7, derived, 1e-9);
    if (agreesAsCr) {
      checks.push({ name: "value", pass: true, detail: `published ₹${row.valueCr} cr agrees with qty × price` });
    } else if (agreesAsRupees) {

      valueCr = row.valueCr / 1e7;
      checks.push({ name: "value", pass: true, detail: `value column was ₹ rupees — ₹${valueCr.toFixed(2)} cr agrees with qty × price` });
    } else {
      fail("value", `published ₹${row.valueCr} cr disagrees with qty × price = ₹${derived.toFixed(3)} cr (beyond ${VALUE_MATCH_TOL_PCT}%)`);
    }
  } else if (row.valueCr == null && derived != null) {
    valueCr = derived;
    checks.push({ name: "value", pass: true, detail: `value derived from qty × price (₹${derived.toFixed(3)} cr) — single-source, honestly labelled` });
  }

  if (opts.rawText != null && valueCr != null) {
    const gate = valueAppearsInText(valueCr, opts.rawText);
    if (gate.pass) {
      checks.push({ name: "value-in-text", pass: true, detail: gate.detail });
    } else {
      fail("value-in-text", gate.detail);
    }
  }

  if (rejected) return { verdict: "REJECTED", valueCr: null, checks };

  let verdict: DealVerification["verdict"] = "UNVERIFIED";
  if (valueCr != null) {
    const crosschecked = row.valueCr != null && (row.quantity != null && row.priceRupees != null || opts.rawText != null);
    verdict = crosschecked ? "VERIFIED" : "PARTIAL";
  }
  return { verdict, valueCr, checks };
}

async function logDealVerification(entry: {
  entityKey: string;
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  field?: string | null;
  reason?: string | null;
  values?: Record<string, unknown> | null;
}): Promise<void> {
  await logVerificationRowForKind("bulk-block-deal", entry, "bulk-deals-sweep");
}

function dealKey(r: { dateKey: string; companyName: string; dealType: string; buyerName: string | null; sellerName: string | null; priceRupees: number | null; quantity: bigint | null }): string {

  return `${r.dateKey}|${r.companyName}|${r.dealType}|${r.buyerName ?? ""}|${r.sellerName ?? ""}|${r.priceRupees ?? ""}|${r.quantity != null ? String(r.quantity) : ""}`;
}

interface PersistOutcome {
  written: number;
  duplicates: number;
}

async function persistDeals(rows: ParsedBulkBlockDeal[]): Promise<PersistOutcome> {
  if (rows.length === 0) return { written: 0, duplicates: 0 };

  const unresolvedNames = [...new Set(rows.filter((r) => !r.ticker).map((r) => r.companyName))];
  if (unresolvedNames.length > 0) {
    try {
      const { resolveCompanies } = await import("./company-resolver");
      const resolutions = await resolveCompanies(unresolvedNames);
      for (const r of rows) {
        if (!r.ticker) {
          const res = resolutions.get(r.companyName) ?? null;
          if (res?.ticker) r.ticker = res.ticker;
        }
      }
      const resolvedCount = rows.filter((r) => r.ticker).length;
      console.log(
        `[bulk-deals-sweep] company resolution: ${resolvedCount}/${rows.length} deal row(s) carry a ticker (register symbol or name-resolved)`,
      );
    } catch (e) {
      console.warn(
        `[bulk-deals-sweep] name resolution unavailable (rows keep raw register names):`,
        (e as Error).message?.slice(0, 100),
      );
    }
  }
  const dateKeys = [...new Set(rows.map((r) => r.dateKey))];
  const companyNames = [...new Set(rows.map((r) => r.companyName))];
  const existing = await db.bulkBlockDeal.findMany({
    where: { dateKey: { in: dateKeys }, companyName: { in: companyNames } },
    select: { dateKey: true, companyName: true, dealType: true, buyerName: true, sellerName: true, priceRupees: true, quantity: true },
  });
  const seen = new Set(existing.map(dealKey));
  const fresh: Array<typeof rows[number]> = [];
  let duplicates = 0;
  for (const r of rows) {
    const k = dealKey(r);
    if (seen.has(k)) {
      duplicates++;
      continue;
    }
    seen.add(k);
    fresh.push(r);
  }
  if (fresh.length === 0) return { written: 0, duplicates };
  await db.bulkBlockDeal.createMany({
    data: fresh.map((r) => ({
      dateKey: r.dateKey,
      dealType: r.dealType,
      ticker: r.ticker,
      companyName: r.companyName,
      buyerName: r.buyerName,
      sellerName: r.sellerName,
      quantity: r.quantity,
      priceRupees: r.priceRupees,
      valueCr: r.valueCr,
      sourceUrl: r.sourceUrl,
      source: r.source,
    })),
  });
  return { written: fresh.length, duplicates };
}

export interface BulkBlockDealsSweepResult {
  ok: boolean;

  days: number;

  blockedDays: number;
  fetched: number;
  parsed: number;
  written: number;
  duplicates: number;

  rejected: number;

  verdicts: { verified: number; partial: number; unverified: number };
  legs: Array<{ label: string; ok: boolean; note: string; rows: number }>;

  backfill?: { walkedDays: number; oldestDoneKey: string | null } | null;
  error?: string;
}

interface BulkDealsGlobalState {
  sweepInFlight: Promise<BulkBlockDealsSweepResult> | null;
  lastSweepAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;
  bootDeferLogged?: boolean;
}
const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccBulkDealsSweep?: BulkDealsGlobalState };

function sweepGlobal(): BulkDealsGlobalState {
  return (SWEEP_GLOBAL.__ccBulkDealsSweep ??= {
    sweepInFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
  });
}

export function getLastBulkBlockSweepMs(): number {
  return sweepGlobal().lastSweepAtMs;
}

function dateKeyDaysAgo(days: number, nowMs: number): string {
  return istDateKey(nowMs - days * 86_400_000);
}

function nseQueryParam(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return `${d}-${m}-${y}`;
}
function bseQueryParam(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return `${d}/${m}/${y}`;
}

async function sweepOneDay(
  dateKey: string,
  nowMs: number,
  result: BulkBlockDealsSweepResult,
): Promise<boolean> {
  const nseCookies = await nseSessionCookies();
  let anyLegOk = false;
  const legs: Array<{ label: string; url: string; referer: string; dealType: "BULK" | "BLOCK"; source: string; cookies: string[] }> = [
    {
      label: "NSE bulk-deal register",
      url: `${NSE_BULK_DEALS_URL}?from=${nseQueryParam(dateKey)}&to=${nseQueryParam(dateKey)}`,
      referer: "https://www.nseindia.com/reports/bulk-deals",
      dealType: "BULK",
      source: "NSE bulk-deal register",
      cookies: nseCookies,
    },
    {
      label: "NSE block-deal register",
      url: `${NSE_BLOCK_DEALS_URL}?from=${nseQueryParam(dateKey)}&to=${nseQueryParam(dateKey)}`,
      referer: "https://www.nseindia.com/reports/block-deals",
      dealType: "BLOCK",
      source: "NSE block-deal register",
      cookies: nseCookies,
    },
    {
      label: "BSE bulk-deal register",
      url: `${BSE_BULK_DEALS_URL}?pageno=1&strGlDt=${bseQueryParam(dateKey)}&strToDate=${bseQueryParam(dateKey)}`,
      referer: "https://www.bseindia.com/",
      dealType: "BULK",
      source: "BSE bulk-deal register",
      cookies: [],
    },
    {
      label: "BSE block-deal register",
      url: `${BSE_BLOCK_DEALS_URL}?pageno=1&strGlDt=${bseQueryParam(dateKey)}&strToDate=${bseQueryParam(dateKey)}`,
      referer: "https://www.bseindia.com/",
      dealType: "BLOCK",
      source: "BSE block-deal register",
      cookies: [],
    },
  ];
  const dayRows: ParsedBulkBlockDeal[] = [];
  for (const leg of legs) {
    const res = await fetchRegister(leg.url, leg.referer, leg.cookies);
    result.fetched++;
    let rows = 0;
    if (res.ok) {
      anyLegOk = true;
      const parsed = parseRegisterPayload(res.text, leg.dealType, leg.source, leg.url.split("?")[0] ?? null, dateKey);
      rows = parsed.rows.length;
      result.parsed += rows;
      dayRows.push(...parsed.rows);
      if (parsed.skipped > 0) {
        console.warn(`[bulk-deals-sweep] ${leg.label} ${dateKey}: ${parsed.skipped} row(s) skipped (no company/date on the row — likely a shape rotation, never fabricated)`);
      }
    }
    result.legs.push({ label: `${leg.label} ${dateKey}`, ok: res.ok, note: res.note, rows });
    await sleep(DAY_FETCH_GAP_MS);
  }

  for (const row of dayRows) {
    const v = verifyDealRow(row, { nowMs });
    if (v.verdict === "REJECTED") {
      result.rejected++;
      void logDealVerification({
        entityKey: `${row.companyName} | ${row.dateKey} | ${row.dealType}`,
        verdict: "REJECTED",
        field: "valueCr",
        reason: v.checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`).join("; ").slice(0, 400),
        values: { publishedCr: row.valueCr, qty: row.quantity != null ? Number(row.quantity) : null, price: row.priceRupees },
      });
      continue;
    }

    void logDealVerification({
      entityKey: `${row.companyName} | ${row.dateKey} | ${row.dealType}`,
      verdict: v.verdict,
      field: "deal",
      reason: v.checks.map((c) => `${c.pass ? "pass" : "FAIL"} ${c.name}: ${c.detail}`).join("; ").slice(0, 400) || "no numeric fields to verify",
      values: { valueCr: v.valueCr },
    });
    if (v.verdict === "VERIFIED") result.verdicts.verified++;
    else if (v.verdict === "PARTIAL") result.verdicts.partial++;
    else result.verdicts.unverified++;
    row.valueCr = v.valueCr;
  }
  const persisted = await persistDeals(dayRows);
  result.written += persisted.written;
  result.duplicates += persisted.duplicates;
  return anyLegOk;
}

function pendingBackfillDayKeys(nowMs: number, progressKey: string | null): string[] {
  const oldestRolling = dateKeyDaysAgo(ROLLING_WINDOW_DAYS - 1, nowMs);
  const floor = dateKeyDaysAgo(BULK_BLOCK_WINDOW_DAYS, nowMs);
  const days: string[] = [];
  for (let cursor = oldestRolling; cursor > floor && cursor > (progressKey ?? ""); ) {

    const [y, m, d] = cursor.split("-").map(Number);
    const ms = Date.UTC(y, m - 1, d) - 86_400_000;
    const next = istDateKey(ms);
    if (next >= cursor) break;
    days.push(next);
    cursor = next;
  }
  return days;
}

export function runBulkBlockDealsSweep(options?: {
  force?: boolean;
  backfill?: boolean;
  resetBackfill?: boolean;
  backfillMaxDays?: number;
}): Promise<BulkBlockDealsSweepResult> {
  const force = options?.force === true;
  const g = sweepGlobal();
  if (g.sweepInFlight) return g.sweepInFlight;
  if (!force && Date.now() - g.lastSweepAtMs < BULK_BLOCK_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, days: 0, blockedDays: 0, fetched: 0, parsed: 0, written: 0, duplicates: 0, rejected: 0,
      verdicts: { verified: 0, partial: 0, unverified: 0 }, legs: [], backfill: null,
      error: "rate-limited (swept recently)",
    });
  }
  g.sweepInFlight = (async (): Promise<BulkBlockDealsSweepResult> => {
    const nowMs = Date.now();
    const result: BulkBlockDealsSweepResult = {
      ok: true, days: 0, blockedDays: 0, fetched: 0, parsed: 0, written: 0, duplicates: 0, rejected: 0,
      verdicts: { verified: 0, partial: 0, unverified: 0 }, legs: [],
    };
    try {

      if (options?.resetBackfill === true) {
        try {
          await db.appSetting.deleteMany({ where: { key: BULK_BLOCK_BACKFILL_SETTING_KEY } });
        } catch {
        }
      }

      for (let d = ROLLING_WINDOW_DAYS - 1; d >= 0; d--) {
        const key = dateKeyDaysAgo(d, nowMs);
        result.days++;
        const anyOk = await sweepOneDay(key, nowMs, result);
        if (!anyOk) result.blockedDays++;
      }

      let backfillInfo: BulkBlockDealsSweepResult["backfill"] = null;
      if (options?.backfill === true) {
        let progressKey: string | null = null;
        try {
          const row = await db.appSetting.findUnique({ where: { key: BULK_BLOCK_BACKFILL_SETTING_KEY } });
          progressKey = row?.value ?? null;
        } catch {
          progressKey = null;
        }
        const pending = pendingBackfillDayKeys(nowMs, progressKey);

        const maxDays = Number.isFinite(options?.backfillMaxDays) && (options?.backfillMaxDays ?? 0) > 0
          ? Math.floor(options?.backfillMaxDays as number)
          : null;
        const walkList = maxDays != null ? pending.slice(0, maxDays) : pending;
        let walked = 0;
        let consecutiveBlocked = 0;
        for (const dayKey of walkList) {
          result.days++;
          const anyOk = await sweepOneDay(dayKey, nowMs, result);
          walked++;
          if (anyOk) {
            consecutiveBlocked = 0;

            try {
              await db.appSetting.upsert({
                where: { key: BULK_BLOCK_BACKFILL_SETTING_KEY },
                update: { value: dayKey },
                create: { key: BULK_BLOCK_BACKFILL_SETTING_KEY, value: dayKey },
              });
            } catch {
            }
          } else {
            consecutiveBlocked++;
            result.blockedDays++;
            if (consecutiveBlocked >= BACKFILL_BLOCKED_STOP) {

              break;
            }
          }
        }
        let oldestDone: string | null = progressKey;
        try {
          const row = await db.appSetting.findUnique({ where: { key: BULK_BLOCK_BACKFILL_SETTING_KEY } });
          oldestDone = row?.value ?? progressKey;
        } catch {
        }
        backfillInfo = { walkedDays: walked, oldestDoneKey: oldestDone };
      }
      result.backfill = backfillInfo;
      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[bulk-deals-sweep] done: ${result.days} day(s) · ${result.fetched} register fetches · ${result.parsed} deal rows parsed · ${result.written} written · ${result.duplicates} duplicates · ${result.rejected} rejected (verify gates) · ${result.blockedDays} blocked day(s)`,
      );
      return result;
    } catch (err) {
      sweepGlobal().lastSweepAtMs = Date.now();
      const msg = (err as Error).message?.slice(0, 160) ?? "sweep failed";
      logFetchFailure("[bulk-deals-sweep] failed", msg);
      return { ...result, ok: false, error: msg };
    }
  })().finally(() => {
    sweepGlobal().sweepInFlight = null;
  });
  return g.sweepInFlight;
}

const SLOT_MINUTES_IST = 20 * 60 + 15;
const SLOT_WINDOW_MIN = 240;
const AUTO_TICK_MS = 15 * 60_000;

const LOCAL_BOOT_STAGGER_MS = 13 * 60_000;

function istMinutes(nowMs: number): number {
  const d = new Date(nowMs + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export async function bulkBlockDealsAutoTick(nowMs: number = Date.now()): Promise<{ ran: boolean }> {
  const g = sweepGlobal();
  try {
    if (!g.armed) return { ran: false };

    if (!(await autoFetchEnabled())) return { ran: false };

    if (continuousSweepCoordinatorAlive()) return { ran: false };

    const graceLeft = bootGraceRemainingMs(LOCAL_BOOT_STAGGER_MS);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("Bulk/block deal registers", graceLeft);
      }
      return { ran: false };
    }
    const key = istDateKey(nowMs);
    const mins = istMinutes(nowMs);
    const slotKey = `${key}#${SLOT_MINUTES_IST}`;
    if (mins >= SLOT_MINUTES_IST && mins < SLOT_MINUTES_IST + SLOT_WINDOW_MIN && g.lastSlotKey !== slotKey) {
      console.log("[bulk-deals-sweep] daily auto slot 20:15 IST — sweeping the exchange deal registers (rolling 3-day + a bounded 3-year backfill walk leg)…");

      const backfillLeg = process.env.CC_TEST_RUNNER === "1" ? false : true;
      const res = await runBulkBlockDealsSweep({ force: true, backfill: backfillLeg, backfillMaxDays: 25 });
      g.lastAutoSweepAtMs = Date.now();
      console.log(
        `[bulk-deals-sweep] auto sweep done: ${res.written} written · ${res.duplicates} duplicates · ${res.rejected} rejected · ${res.blockedDays} blocked day(s)${res.error ? ` · ${res.error}` : ""}`,
      );
      if (res.ok) g.lastSlotKey = slotKey;
      return { ran: true };
    }
    return { ran: false };
  } catch (err) {
    console.error("[bulk-deals-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false };
  } finally {
    const g2 = sweepGlobal();
    if (g2.armed) autoSchedule(AUTO_TICK_MS);
  }
}

function autoSchedule(ms: number): void {
  const g = sweepGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    sweepGlobal().timer = null;
    void bulkBlockDealsAutoTick();
  }, ms);
}

export function ensureBulkBlockDealsScheduler(): void {
  const g = sweepGlobal();
  g.armed = true;
  if (g.timer != null) return;
  autoSchedule(2_000);
}

export interface BulkBlockDealsSchedule {
  armed: boolean;
  slots: readonly string[];
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
  lastSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
  windowDays: number;
  backfillProgressKey: string | null;
}

export async function getBulkBlockDealsSchedule(): Promise<BulkBlockDealsSchedule> {
  const g = sweepGlobal();
  const nowMs = Date.now();
  const mins = istMinutes(nowMs);
  const msToNext =
    mins < SLOT_MINUTES_IST
      ? (SLOT_MINUTES_IST - mins) * 60_000
      : (24 * 60 - mins + SLOT_MINUTES_IST) * 60_000;
  let progressKey: string | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: BULK_BLOCK_BACKFILL_SETTING_KEY } });
    progressKey = row?.value ?? null;
  } catch {
    progressKey = null;
  }
  return {
    armed: g.armed,
    slots: BULK_BLOCK_SWEEP_SLOTS_IST,
    nextRunAt: g.armed ? new Date(nowMs + msToNext).toISOString() : null,
    lastAutoSweepAt: g.lastAutoSweepAtMs != null ? new Date(g.lastAutoSweepAtMs).toISOString() : null,
    lastSweepAt: g.lastSweepAtMs > 0 ? new Date(g.lastSweepAtMs).toISOString() : null,
    rateLimitMs: BULK_BLOCK_SWEEP_MIN_INTERVAL_MS,
    inFlight: g.sweepInFlight != null,
    windowDays: BULK_BLOCK_WINDOW_DAYS,
    backfillProgressKey: progressKey,
  };
}

export interface BulkBlockDealsStatus {
  totalRows: number;
  bulk: number;
  block: number;
  distinctCompanies: number;
  latestDateKey: string | null;
  oldestDateKey: string | null;
  totalValueCr: number;

  fetched: boolean;
}

export async function getBulkBlockDealsStatus(): Promise<BulkBlockDealsStatus> {
  const [totalRows, bulk, block, latest, oldest, valueAgg, byCompany] = await Promise.all([
    db.bulkBlockDeal.count(),
    db.bulkBlockDeal.count({ where: { dealType: "BULK" } }),
    db.bulkBlockDeal.count({ where: { dealType: "BLOCK" } }),
    db.bulkBlockDeal.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } }),
    db.bulkBlockDeal.findFirst({ orderBy: { dateKey: "asc" }, select: { dateKey: true } }),
    db.bulkBlockDeal.aggregate({ _sum: { valueCr: true } }),
    db.bulkBlockDeal.groupBy({ by: ["companyName"], _count: { companyName: true } }),
  ]);
  return {
    totalRows,
    bulk,
    block,
    distinctCompanies: byCompany.length,
    latestDateKey: latest?.dateKey ?? null,
    oldestDateKey: oldest?.dateKey ?? null,
    totalValueCr: valueAgg._sum.valueCr ?? 0,
    fetched: totalRows > 0,
  };
}
