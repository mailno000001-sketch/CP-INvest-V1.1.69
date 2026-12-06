import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";
import { httpFetch, readBodyBounded } from "./http";

const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const POLITE_GAP_MS = 1_200;

const NSE_HOME_URL = "https://www.nseindia.com/";
const SHORT_SELLING_API_URL = "https://www.nseindia.com/api/reporting?reportType=short_selling";
const SHORT_SELLING_REPORT_PAGE = "https://www.nseindia.com/report-detail/short-selling";

const QTY_MAX = 1e10;

export interface ShortInterestItem {
  symbol: string;
  shortQty: number;
  shortValueCr: number | null;
  pctOfEquity: number | null;
}

export interface ShortSellingSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  dateKey: string | null;
}

function asNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const s = v.trim().replace(/[₹,%\s]/g, "");
    if (s === "" || s === "-") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normKey(k: string): string {
  return k.toLowerCase().replace(/_/g, "");
}

const SYMBOL_KEYS = ["symbol"];
const QTY_KEYS = ["shortqty", "shortquantity"];
const VALUE_KEYS = ["shortvalue", "valuecr", "shortvaluecr"];
const PCT_KEYS = ["pctofequity", "pctequity", "percentofequity"];

function pickRaw(row: Record<string, unknown>, keys: string[]): unknown {
  for (const [k, v] of Object.entries(row)) {
    if (keys.includes(normKey(k))) return v;
  }
  return undefined;
}

function pickNumber(row: Record<string, unknown>, keys: string[]): number | null {
  for (const [k, v] of Object.entries(row)) {
    if (!keys.includes(normKey(k))) continue;
    const n = asNumber(v);
    if (n !== null) return n;
  }
  return null;
}

function toItem(symbol: unknown, qty: number | null, value: number | null, pct: number | null): ShortInterestItem | null {
  if (typeof symbol !== "string") return null;
  const s = symbol.trim().toUpperCase();
  if (s === "") return null;
  if (qty === null || qty <= 0 || qty > QTY_MAX) return null;
  return {
    symbol: s,
    shortQty: qty,
    shortValueCr: value !== null && value > 0 ? value : null,
    pctOfEquity: pct !== null && pct >= 0 && pct <= 100 ? pct : null,
  };
}

export function parseShortSellingJson(json: unknown, _dateKey: string): ShortInterestItem[] {
  let rows: unknown[] | null = null;
  if (Array.isArray(json)) rows = json;
  else if (typeof json === "object" && json !== null) {
    const doc = json as Record<string, unknown>;
    if (Array.isArray(doc.data)) rows = doc.data;
    else if (Array.isArray(doc.rows)) rows = doc.rows;
  }
  if (rows === null) return [];
  const out: ShortInterestItem[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (typeof r !== "object" || r === null || Array.isArray(r)) continue;
    const row = r as Record<string, unknown>;
    const item = toItem(
      pickRaw(row, SYMBOL_KEYS),
      pickNumber(row, QTY_KEYS),
      pickNumber(row, VALUE_KEYS),
      pickNumber(row, PCT_KEYS),
    );
    if (item === null || seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    out.push(item);
  }
  return out;
}

function normCell(c: string): string {
  return c.toUpperCase().replace(/[^A-Z0-9%]/g, "");
}

function mergeSplitHeader(cells: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < cells.length; i++) {
    const next = i + 1 < cells.length ? cells[i + 1]! : null;
    if (cells[i] === "SHORT" && next !== null && (next === "QTY" || next === "QUANTITY" || next === "VALUE")) {
      out.push(cells[i]! + next);
      i++;
    } else {
      out.push(cells[i]!);
    }
  }
  return out;
}

export function parseShortSellingCsv(text: string): ShortInterestItem[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) return [];
  const commaMode = lines[0]!.includes(",");

  const splitLine = (line: string): string[] => (commaMode ? splitCsvLine(line, true) : line.split(/\s+/));
  const rawHeader = splitLine(lines[0]!).map(normCell);
  const header = commaMode ? rawHeader : mergeSplitHeader(rawHeader);
  const idx = {
    symbol: header.findIndex((h) => h === "SYMBOL" || h === "SYM" || h.endsWith("SYMBOL")),
    qty: header.findIndex((h) => h.includes("QTY") || h.includes("QUANTITY")),
    value: header.findIndex((h) => h.includes("VALUE")),
    pct: header.findIndex((h) => h.includes("PCT") || h.includes("PERCENT") || h.includes("%")),
  };
  if (idx.symbol < 0 || idx.qty < 0) return [];
  const at = (cols: string[], i: number): string | undefined => (i >= 0 && i < cols.length ? cols[i] : undefined);
  const out: ShortInterestItem[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]!);
    const item = toItem(at(cols, idx.symbol), asNumber(at(cols, idx.qty)), asNumber(at(cols, idx.value)), asNumber(at(cols, idx.pct)));
    if (item === null || seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    out.push(item);
  }
  return out;
}

export function istTradingDateKeys(days: number, nowUtc: Date): string[] {
  const n = Math.max(0, Math.trunc(days));
  const keys: string[] = [];
  for (let i = 0; i < n; i++) {
    const key = istDateKey(new Date(nowUtc.getTime() - i * 86_400_000));
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) keys.push(key);
  }
  return keys;
}

function cookiePairFrom(res: Response): string {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  let raw: string[] = [];
  if (typeof h.getSetCookie === "function") raw = h.getSetCookie();
  else {
    const single = h.get("set-cookie");
    if (single) raw = single.split(/,(?=[^;]+?=)/g);
  }
  return raw.map((c) => c.split(";")[0]!.trim()).filter((c) => c.includes("=")).join("; ");
}

function docDateKey(doc: Record<string, unknown>, fallback: string): string {
  const v = doc["date"] ?? doc["Date"];
  if (typeof v !== "string") return fallback;
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31 && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    return `${m[3]}-${m[2]}-${m[1]}`;
  }
  return fallback;
}

function qtyBigInt(q: number): bigint | null {
  if (!Number.isFinite(q) || q <= 0 || q > QTY_MAX) return null;
  return BigInt(Math.trunc(q));
}

export async function syncNseShortSelling(days = 1): Promise<ShortSellingSyncResult> {
  let rowsWritten = 0;
  let dateKey: string | null = null;
  const notes: string[] = [];
  try {
    const candidates = istTradingDateKeys(Math.max(0, Math.trunc(days)), new Date());
    if (candidates.length === 0) {
      return { ok: false, note: "no candidate trading dates in the window (a weekend, or days<=0) — nothing fetched, nothing stored", rowsWritten: 0, dateKey: null };
    }
    for (let c = 0; c < candidates.length; c++) {
      const candidate = candidates[c]!;

      const warm = await httpFetch(NSE_HOME_URL, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" },
        timeoutMs: FETCH_TIMEOUT_MS,
        noCircuit: true,
      }).catch(() => null);
      const cookies = warm !== null ? cookiePairFrom(warm) : "";

      const res = await httpFetch(SHORT_SELLING_API_URL, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          Referer: SHORT_SELLING_REPORT_PAGE,
          ...(cookies !== "" ? { Cookie: cookies } : {}),
        },
        timeoutMs: FETCH_TIMEOUT_MS,
      }).catch(() => null);
      if (res === null) {
        notes.push(`${candidate}: unreachable (network/timeout) — nothing stored`);
        continue;
      }
      if (res.status === 403 || res.status === 401) {
        notes.push(`${candidate}: NSE ${res.status} from this datacenter — runs on the owner's machine (the same Akamai guard every NSE leg reports honestly; live-probe 2026-10-30) — nothing stored, nothing guessed`);
        continue;
      }
      if (!res.ok) {
        notes.push(`${candidate}: NSE served HTTP ${res.status} — nothing stored`);
        continue;
      }
      const body = await readBodyBounded(res, FETCH_TIMEOUT_MS).catch(() => "");
      let doc: unknown = null;
      let items: ShortInterestItem[] = [];
      let jsonParsed = false;
      if (body !== "") {
        try {
          doc = JSON.parse(body);
          items = parseShortSellingJson(doc, candidate);
          jsonParsed = true;
        } catch {
          items = [];
        }
      }
      if (items.length === 0 && !jsonParsed) items = parseShortSellingCsv(body);
      if (items.length === 0) {

        const recognized =
          doc !== null &&
          (Array.isArray(doc) ||
            (typeof doc === "object" &&
              (Array.isArray((doc as Record<string, unknown>).data) || Array.isArray((doc as Record<string, unknown>).rows))));
        notes.push(
          recognized
            ? `${candidate}: the report served no short-selling rows (empty — a holiday or ahead of publication) — nothing stored`
            : `${candidate}: the report body was unparseable (neither the documented JSON shapes nor the CSV fallback) — nothing stored, nothing guessed`,
        );
        continue;
      }
      const dk = typeof doc === "object" && doc !== null ? docDateKey(doc as Record<string, unknown>, candidate) : candidate;
      let written = 0;
      for (const item of items) {
        const q = qtyBigInt(item.shortQty);
        if (q === null) continue;
        await db.shortInterestRow.upsert({
          where: { dateKey_symbol: { dateKey: dk, symbol: item.symbol } },
          create: { dateKey: dk, symbol: item.symbol, shortQty: q, shortValueCr: item.shortValueCr, pctOfEquity: item.pctOfEquity, sourceUrl: SHORT_SELLING_API_URL },
          update: { shortQty: q, shortValueCr: item.shortValueCr, pctOfEquity: item.pctOfEquity, sourceUrl: SHORT_SELLING_API_URL },
        });
        written++;
      }
      rowsWritten += written;
      if (written > 0 && dateKey === null) dateKey = dk;
      notes.push(`${candidate}: ${written} short-selling row(s) stored (of ${items.length} parsed)${dk !== candidate ? ` under the file's own date ${dk}` : ""}`);
      if (c < candidates.length - 1) await new Promise((r) => setTimeout(r, POLITE_GAP_MS));
    }
    const ok = rowsWritten > 0;
    return {
      ok,
      note: ok ? `NSE short-selling disclosure stored — ${notes.join("; ")}` : `no short-selling rows stored — ${notes.join("; ")}`,
      rowsWritten,
      dateKey,
    };
  } catch (e) {
    return { ok: false, note: `short-selling sync failed: ${(e as Error)?.message ?? "unknown error"}`, rowsWritten, dateKey };
  }
}
