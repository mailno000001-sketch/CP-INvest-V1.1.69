import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";
import { toIsoDateKey as sharedToIsoDateKey } from "./nse-csv-dates";
import { httpFetch, readBodyBounded } from "./http";

const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const BACKFILL_GAP_MS = 1_500;

export function participantOiUrlFor(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yr = d.getUTCFullYear();
  return `https://archives.nseindia.com/content/fo/participant_oi_${day}${mon}${yr}.csv`;
}

const toIsoDateKey = sharedToIsoDateKey;

function toContracts(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === "" || t === "-") return null;
  const n = Number.parseInt(t.replace(/,/g, ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function normCell(c: string): string {
  return c.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const SEGMENTS = ["INDEXFUTURES", "INDEXOPTIONS", "STOCKFUTURES", "STOCKOPTIONS"] as const;
type Segment = (typeof SEGMENTS)[number];

type ContractKey = `${Segment}|${"LONG" | "SHORT"}`;

const CLIENT_TYPES: Record<string, string> = {
  "FII/FPI": "FII/FPI",
  DII: "DII",
  PRO: "PRO",
  CLIENT: "CLIENT",
  TPL: "TPL",
};

export interface ParsedParticipantOiRow {

  clientType: string;
  indexFutLong: number | null;
  indexFutShort: number | null;
  indexOptLong: number | null;
  indexOptShort: number | null;
  stockFutLong: number | null;
  stockFutShort: number | null;
  stockOptLong: number | null;
  stockOptShort: number | null;
}

export interface ParticipantOiParseResult {
  rows: ParsedParticipantOiRow[];

  fileDateKey: string | null;
  rowsSeen: number;

  skippedUnknownClient: number;

  valueColumnsFound: number;
  note: string;
}

function classifyHeader(header: string[]): {
  iDate: number;
  iClient: number;
  contracts: Partial<Record<ContractKey, number>>;
  valueColumnsFound: number;
} | null {
  const iDate = header.indexOf("DATE");
  const iClient = header.indexOf("CLIENTTYPE");
  if (iDate < 0 || iClient < 0) return null;
  const contracts: Partial<Record<ContractKey, number>> = {};
  let valueColumnsFound = 0;
  for (let i = 0; i < header.length; i++) {
    if (i === iDate || i === iClient) continue;
    const h = header[i]!;
    const seg = SEGMENTS.find((s) => h.includes(s));
    if (!seg) continue;
    const isLong = h.includes("LONG");
    const isShort = h.includes("SHORT");
    if (isLong === isShort) continue;
    if (/CONTRACT/.test(h)) {
      contracts[`${seg}|${isLong ? "LONG" : "SHORT"}`] = i;
    } else if (/VALUE|PREMIUM/.test(h)) {
      valueColumnsFound++;
    }
  }
  const found = Object.keys(contracts).length;
  if (found === 0) return null;
  return { iDate, iClient, contracts, valueColumnsFound };
}

export function parseParticipantOiCsv(csv: string): ParticipantOiParseResult {
  const refuse = (note: string): ParticipantOiParseResult => ({ rows: [], fileDateKey: null, rowsSeen: 0, skippedUnknownClient: 0, valueColumnsFound: 0, note });
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return refuse("the file had no data rows");
  const header = splitCsvLine(lines[0]!, true).map(normCell);
  const map = classifyHeader(header);
  if (!map) {
    return refuse("the CSV header did not match the documented participant-OI format (no Date/Client Type or no contract columns) — parse refused rather than mis-stored");
  }
  const maxIdx = Math.max(map.iDate, map.iClient, ...Object.values(map.contracts), -1);
  const rows: ParsedParticipantOiRow[] = [];
  const seen = new Set<string>();
  let rowsSeen = 0;
  let skippedUnknownClient = 0;
  let fileDateKey: string | null = null;
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!, true);
    if (cols.length <= maxIdx) continue;
    rowsSeen++;
    const rawClient = cols[map.iClient]!.trim();
    const clientType = CLIENT_TYPES[rawClient.toUpperCase()];
    if (!clientType) {
      skippedUnknownClient++;
      continue;
    }
    if (fileDateKey === null) fileDateKey = toIsoDateKey(cols[map.iDate]);
    if (seen.has(clientType)) continue;
    seen.add(clientType);
    const at = (k: ContractKey): number | null => {
      const idx = map.contracts[k];
      return idx !== undefined ? toContracts(cols[idx]) : null;
    };
    rows.push({
      clientType,
      indexFutLong: at("INDEXFUTURES|LONG"),
      indexFutShort: at("INDEXFUTURES|SHORT"),
      indexOptLong: at("INDEXOPTIONS|LONG"),
      indexOptShort: at("INDEXOPTIONS|SHORT"),
      stockFutLong: at("STOCKFUTURES|LONG"),
      stockFutShort: at("STOCKFUTURES|SHORT"),
      stockOptLong: at("STOCKOPTIONS|LONG"),
      stockOptShort: at("STOCKOPTIONS|SHORT"),
    });
  }
  if (rows.length === 0) {
    return { rows, fileDateKey, rowsSeen, skippedUnknownClient, valueColumnsFound: map.valueColumnsFound, note: `no participant rows parsed (${rowsSeen} seen, ${skippedUnknownClient} unknown-class skip(s)) — parse refused rather than mis-stored` };
  }
  return { rows, fileDateKey, rowsSeen, skippedUnknownClient, valueColumnsFound: map.valueColumnsFound, note: "" };
}

export interface ParticipantOiFetchResult {
  ok: boolean;

  dateKey: string;

  storedDateKey: string | null;
  rowsSeen: number;
  rowsWritten: number;
  skippedUnknownClient: number;
  valueColumnsFound: number;
  note: string;
}

export async function fetchParticipantOi(dateKey?: string): Promise<ParticipantOiFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  const fail = (note: string): ParticipantOiFetchResult => ({ ok: false, dateKey: key, storedDateKey: null, rowsSeen: 0, rowsWritten: 0, skippedUnknownClient: 0, valueColumnsFound: 0, note });
  try {
    const res = await httpFetch(participantOiUrlFor(key), {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/csv,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.nseindia.com/",
      },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return fail(`NSE archives refused the request (HTTP ${res.status}) — the Akamai datacenter wall every NSE leg reports honestly (live-probe 2026-11-03); the desktop build fetches this leg; the day stays honestly absent`);
    }
    if (res.status === 404) {
      return fail("no participant-OI file for this date (a weekend/holiday or ahead of publication) — nothing stored, nothing guessed");
    }
    if (!res.ok) {
      return fail(`NSE archives returned HTTP ${res.status}`);
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const parsed = parseParticipantOiCsv(csv);
    if (parsed.rows.length === 0) {
      return fail(parsed.note);
    }

    const stamped = parsed.fileDateKey === null;
    const storeKey = parsed.fileDateKey ?? key;
    let rowsWritten = 0;
    for (const r of parsed.rows) {
      await db.participantOiRow.upsert({
        where: { dateKey_clientType: { dateKey: storeKey, clientType: r.clientType } },
        create: { dateKey: storeKey, source: "nse-participant-oi", ...r },
        update: {
          indexFutLong: r.indexFutLong,
          indexFutShort: r.indexFutShort,
          indexOptLong: r.indexOptLong,
          indexOptShort: r.indexOptShort,
          stockFutLong: r.stockFutLong,
          stockFutShort: r.stockFutShort,
          stockOptLong: r.stockOptLong,
          stockOptShort: r.stockOptShort,
        },
      });
      rowsWritten++;
    }
    const valueNote = parsed.valueColumnsFound > 0 ? `; the file's ${parsed.valueColumnsFound} ₹ value/premium column(s) counted but NOT stored (units unverified from this datacenter — the module header's decision)` : "";
    const skippedNote = parsed.skippedUnknownClient > 0 ? `; ${parsed.skippedUnknownClient} unknown-class row(s) skipped` : "";
    return {
      ok: true,
      dateKey: key,
      storedDateKey: storeKey,
      rowsSeen: parsed.rowsSeen,
      rowsWritten,
      skippedUnknownClient: parsed.skippedUnknownClient,
      valueColumnsFound: parsed.valueColumnsFound,
      note: `${rowsWritten} participant class(es) stored for ${storeKey}${stamped ? " (the file carried no parsable date — the requested date stamped and labelled)" : " (the file's own date)"}${skippedNote}${valueNote}`,
    };
  } catch (e) {
    return fail(`participant-OI fetch failed: ${(e as Error)?.message ?? "unknown error"}`);
  }
}

export async function backfillParticipantOi(days = 3): Promise<ParticipantOiFetchResult[]> {
  const out: ParticipantOiFetchResult[] = [];
  const today = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push(await fetchParticipantOi(key));
    if (i < days - 1) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
  }
  return out;
}
