import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";
import { httpFetch, readBodyBounded } from "./http";

const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const POLITE_GAP_MS = 1_200;

export const FNO_BAN_PAGE_URL = "https://www.nseindia.com/services-services/fao-information-list-of-securities-under-ban-for-the-next-day";
export const FNO_BAN_CSV_URL = "https://archives.nseindia.com/content/fo/fo_ban.csv";

const SYMBOL_MIN_LEN = 1;
const SYMBOL_MAX_LEN = 20;

export interface FnoBanParseResult {
  dateKey: string | null;
  symbols: string[];
}

export interface FnoBanListSyncResult {
  ok: boolean;
  rowsWritten: number;
  note: string;
}

const NON_SYMBOL_TOKENS = new Set([
  "SYMBOL", "SYM", "SL", "SR", "SNO", "SRNO", "SN", "SECURITY", "SECURITIES",
  "COMPANY", "NAME", "STATUS", "DATE", "SERIES", "REMARKS", "UNDERLYING",
  "INSTRUMENT", "SCRIP", "SCRIPT", "CODE", "BAN", "FNO", "FO", "NIL", "NA",
  "OPEN", "CLOSE", "QTY", "QUANTITY", "VALUE", "VOLUME", "PRICE", "PCT",
  "REASON", "ACTION", "NOTE", "DETAILS", "CURRENT", "NEXT", "PREVIOUS",
  "EXPIRY", "LOT", "LOTS", "MARKET", "EXCHANGE", "TYPE",
]);

function toNseSymbol(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (s.length < SYMBOL_MIN_LEN || s.length > SYMBOL_MAX_LEN) return null;
  if (!/^[A-Z0-9&\-_]+$/.test(s)) return null;
  if (!/[A-Z]/.test(s)) return null;
  if (NON_SYMBOL_TOKENS.has(s)) return null;
  return s;
}

function pageDateKey(text: string): string | null {
  const re = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${m[1]!}-${m[2]!}-${m[3]!}`;
  }
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function parseHtmlSymbols(text: string): string[] {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const rows: string[] = [];
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(text)) !== null) rows.push(rm[1]!);
  if (rows.length === 0) rows.push(text);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const tdRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    const cells: string[] = [];
    let headerRow = false;
    let cm: RegExpExecArray | null;
    while ((cm = tdRe.exec(row)) !== null) {
      const cell = decodeEntities(cm[1]!.replace(/<[^>]+>/g, "")).trim();
      cells.push(cell);
      if (cell !== "" && NON_SYMBOL_TOKENS.has(cell.toUpperCase())) headerRow = true;
    }
    if (headerRow) continue;
    for (const cell of cells) {
      const s = toNseSymbol(cell);
      if (s === null || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function normCell(c: string): string {
  return c.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function symbolHeaderIndex(headerCells: string[]): number {
  return headerCells.findIndex(
    (h) =>
      h === "SYMBOL" ||
      h === "SYM" ||
      h === "UNDERLYING" ||
      h === "SECURITY" ||
      h === "SCRIP" ||
      h.endsWith("SYMBOL") ||
      h.endsWith("UNDERLYING"),
  );
}

type LineSplitter = (line: string) => string[];

function parseCsvSymbols(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) return [];
  const head = lines.slice(0, 5);
  const commaMode = head.some((l) => l.includes(","));
  const tabMode = !commaMode && head.some((l) => l.includes("\t"));
  const split: LineSplitter = commaMode
    ? (l) => splitCsvLine(l, true)
    : tabMode
      ? (l) => l.split("\t").map((c) => c.trim())
      : (l) => l.split(/\s+/);
  for (let i = 0; i < head.length; i++) {
    const idx = symbolHeaderIndex(split(head[i]!).map(normCell));
    if (idx < 0) continue;
    const out: string[] = [];
    const seen = new Set<string>();
    for (let r = i + 1; r < lines.length; r++) {
      const s = toNseSymbol(split(lines[r]!)[idx] ?? "");
      if (s === null || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }
  return [];
}

export function parseFnoBanSymbols(text: string): FnoBanParseResult {
  const symbols = /<td\b/i.test(text) ? parseHtmlSymbols(text) : parseCsvSymbols(text);
  return { dateKey: pageDateKey(text), symbols };
}

interface BanAttempt {
  url: string;
  outcome: string;

  served: boolean;
}

export async function syncFnoBanList(): Promise<FnoBanListSyncResult> {
  const urls = [FNO_BAN_PAGE_URL, FNO_BAN_CSV_URL];
  const attempts: BanAttempt[] = [];
  let rowsWritten = 0;
  try {
    for (let u = 0; u < urls.length; u++) {
      const url = urls[u]!;
      if (u > 0) await new Promise((r) => setTimeout(r, POLITE_GAP_MS));
      const res = await httpFetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,text/csv,text/plain,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          Referer: "https://www.nseindia.com/",
        },
        timeoutMs: FETCH_TIMEOUT_MS,
      }).catch(() => null);
      if (res === null) {
        attempts.push({ url, outcome: "unreachable (network/timeout)", served: false });
        continue;
      }
      if (res.status === 403 || res.status === 401) {
        attempts.push({ url, outcome: `HTTP ${res.status} (the Akamai datacenter wall every NSE leg reports honestly — live-probe 2026-10-30)`, served: false });
        continue;
      }
      if (!res.ok) {
        attempts.push({ url, outcome: `HTTP ${res.status}`, served: false });
        continue;
      }
      const body = await readBodyBounded(res, FETCH_TIMEOUT_MS).catch(() => "");
      if (body === "") {
        attempts.push({ url, outcome: "served HTTP 200 with an empty body (possibly a zero-ban day — unverifiable from here)", served: true });
        continue;
      }
      const parsed = parseFnoBanSymbols(body);
      if (parsed.symbols.length === 0) {
        attempts.push({ url, outcome: "served HTTP 200 but no parsable ban rows (a zero-ban day, or a shape the parser refuses to guess at)", served: true });
        continue;
      }
      const stamped = parsed.dateKey === null;
      const dk = parsed.dateKey ?? istDateKey(new Date());
      for (const symbol of parsed.symbols) {
        await db.fnoBanRow.upsert({
          where: { symbol_dateKey: { symbol, dateKey: dk } },
          create: { dateKey: dk, symbol },
          update: {},
        });
        rowsWritten++;
      }
      return {
        ok: true,
        rowsWritten,
        note: `NSE F&O ban list stored — ${rowsWritten} symbol(s) under ${dk}${stamped ? " (the page carried no date — today's IST date stamped)" : " (the page's own date)"} from ${url}; ban-list membership blocks fresh F&O positions — a ban day matters for swing liquidity, nothing here is option-chain data`,
      };
    }

    const detail = attempts.map((a) => `${a.url}: ${a.outcome}`).join("; ");
    if (attempts.some((a) => a.served)) {
      return { ok: false, rowsWritten: 0, note: `the ban list was fetched but carried no parsable ban rows — nothing written, nothing guessed (possibly a zero-ban day; ${detail})` };
    }
    return { ok: false, rowsWritten: 0, note: `NSE ban-list unreachable from this network — the desktop build fetches it (${detail})` };
  } catch (e) {
    return { ok: false, rowsWritten, note: `ban-list sync failed: ${(e as Error)?.message ?? "unknown error"} — ${rowsWritten} row(s) had landed before the failure; nothing guessed` };
  }
}
