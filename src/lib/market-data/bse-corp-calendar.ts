import type { Prisma } from "@prisma/client";

import { db } from "../db";
import { dedupeAndCreateMany, dedupeWhere } from "./persist-dedupe";

import { httpFetch, readBodyBounded } from "./http";
import {
  classifyActionKind,
  parseActionRatio,
  sanitizeActionRatio,
  type CorporateActionKind,
} from "../engine/corporate-actions";

const BSE_CORP_ACTION_CALENDAR_URL =
  (from: string, to: string) =>
    `https://api.bseindia.com/BseDataAPI/CorpAction/w?FromDate=${from}&ToDate=${to}`;
const BSE_ANN_CORP_ACTION_URL =
  "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&strCat=-1&strSrc=corporateaction&strSearch=";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 15_000;

const BSE_CORP_CALENDAR_WINDOW_DAYS = 45;

export const BSE_CORP_CALENDAR_SOURCE = "bse-corp-calendar";

export interface BseCorpActionEvent {
  scripCode: string;
  symbol: string | null;
  companyName: string | null;
  actionType: string;
  exDateKey: string | null;
  recordDateKey: string | null;
  details: string | null;
}

function isValidDateKey(key: string): boolean {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(key + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === key;
}

function normalizeCorpActionDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;

  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]|$)/);
  if (iso) {
    const key = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isValidDateKey(key) ? key : null;
  }

  const dm = t.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,})[-\s/](\d{4})/);
  if (dm) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mi = months.indexOf(dm[2].slice(0, 3).toLowerCase());
    if (mi >= 0) {
      const key = `${dm[3]}-${String(mi + 1).padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
      if (isValidDateKey(key)) return key;
    }
    return null;
  }

  const df = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (df) {
    const key = `${df[3]}-${df[2].padStart(2, "0")}-${df[1].padStart(2, "0")}`;
    return isValidDateKey(key) ? key : null;
  }

  const yf = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (yf) {
    const key = `${yf[1]}-${yf[2].padStart(2, "0")}-${yf[3].padStart(2, "0")}`;
    return isValidDateKey(key) ? key : null;
  }
  return null;
}

const CALENDAR_KIND_MAP: ReadonlyArray<{ re: RegExp; kind: CorporateActionKind }> = [
  { re: /\bdividend\b/i, kind: "DIVIDEND" },
  { re: /\bbonus\b/i, kind: "BONUS" },
  { re: /\bsplit\b|sub-?divis/i, kind: "SPLIT" },
  { re: /\brights?\b/i, kind: "RIGHTS" },
  { re: /\bbuy[- ]?back\b|\brepurchase\b/i, kind: "BUYBACK" },
  { re: /\bagm\b|\begm\b|general meeting|postal ballot|board meeting/i, kind: "AGM" },
  { re: /\bdelist\w*|exit offer/i, kind: "DELISTING" },
  { re: /name change|renam\w+|change of name/i, kind: "NAME-CHANGE" },
  { re: /\bacqui\w*|takeover|demerger/i, kind: "ACQUISITION" },
  { re: /\bdivest\w*|sale of (?:its |a )?(?:business|division|unit|subsidiary)/i, kind: "DIVESTMENT" },
];

function pickStr(r: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
}

function extractRows(json: unknown): unknown[] | null {
  if (Array.isArray(json)) return json;
  if (json == null || typeof json !== "object") return null;
  const r = json as Record<string, unknown>;
  for (const k of ["Table", "table", "Data", "data", "rows", "d"]) {
    const v = r[k];
    if (Array.isArray(v)) return v;
  }
  return null;
}

function deriveActionType(actionCol: string | null, details: string | null): string | null {
  if (actionCol) return actionCol;
  const text = details ?? "";
  const byEngine = classifyActionKind(text);
  if (byEngine) return byEngine;
  for (const m of CALENDAR_KIND_MAP) if (m.re.test(text)) return m.kind;
  return null;
}

export function parseBseCorpCalendar(json: unknown): BseCorpActionEvent[] {
  const out: BseCorpActionEvent[] = [];
  const arr = extractRows(json);
  if (!arr) return out;
  for (const raw of arr) {
    if (raw == null || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const scrip = pickStr(r, [
      "scrip_cd", "SCRIP_CD", "scripCode", "ScripCode", "scrip", "Scrip",
      "SC_CODE", "sc_code", "code", "Code", "securityCode", "SecurityCode",
    ]);
    const symbol = pickStr(r, [
      "symbol", "Symbol", "SYMBOL", "nseSymbol", "NSESymbol", "nse_symbol",
      "ticker", "Ticker", "tickerSymbol",
    ]);
    const name = pickStr(r, [
      "SLongName", "LongName", "longName", "SM_NAME", "sm_name", "COMPANY_NAME",
      "companyName", "CompanyName", "company", "securityName", "SecurityName", "Security Name",
    ]);
    const actionCol = pickStr(r, [
      "Action", "action", "ACTION", "ActionType", "actionType", "action_type",
    ]);
    const details = pickStr(r, [
      "Purpose", "purpose", "PURPOSE", "Details", "details", "DETAILS", "detail",
      "Narration", "narration", "Subject", "subject",
    ]);
    const exRaw = pickStr(r, [
      "ExDate", "exDate", "EX_DATE", "ex_date", "Ex_Date", "exdate", "ExDt", "Ex Date",
    ]);
    const recRaw = pickStr(r, [
      "RecordDate", "recordDate", "RECORD_DATE", "record_date", "Record_Date",
      "recdate", "RecDate", "Record Date",
    ]);
    const actionType = deriveActionType(actionCol, details);
    if (!actionType) continue;
    if (!name && !scrip) continue;
    out.push({
      scripCode: scrip ?? "",
      symbol,
      companyName: name,
      actionType: actionType.slice(0, 120),
      exDateKey: normalizeCorpActionDate(exRaw),
      recordDateKey: normalizeCorpActionDate(recRaw),
      details: details ? details.slice(0, 400) : null,
    });
  }
  return out;
}

export interface BseCorpCalendarSyncResult {
  ok: boolean;
  rowsWritten: number;
  note: string;
}

async function tryFetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: {
        "User-Agent": UA,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.bseindia.com/corporates/corpo_act.html",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(
        `[bse-corp-calendar] ${new URL(url).host}${new URL(url).pathname} → HTTP ${res.status} (Akamai-blocked from datacenter IPs; the owner's residential desktop typically reaches it)`,
      );
      return null;
    }
    const text = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

function mapCalendarKind(actionType: string, details: string | null): CorporateActionKind | null {
  const byEngine = classifyActionKind(`${actionType} ${details ?? ""}`.trim());
  if (byEngine) return byEngine;
  for (const m of CALENDAR_KIND_MAP) if (m.re.test(actionType)) return m.kind;
  return null;
}

async function persistCalendarRows(rows: Prisma.CorporateActionRowCreateManyInput[]): Promise<number> {
  return dedupeAndCreateMany(rows, {
    findExisting: () => db.corporateActionRow.findMany(dedupeWhere(rows)),
    createMany: (fresh) => db.corporateActionRow.createMany({ data: fresh }).then((r) => r.count),
  });
}

export async function syncBseCorpCalendar(): Promise<BseCorpCalendarSyncResult> {
  const out: BseCorpCalendarSyncResult = { ok: false, rowsWritten: 0, note: "" };
  try {
    const from = new Date();
    const to = new Date(from.getTime() + BSE_CORP_CALENDAR_WINDOW_DAYS * 86_400_000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const payload =
      (await tryFetchJson(BSE_CORP_ACTION_CALENDAR_URL(fmt(from), fmt(to)))) ??
      (await tryFetchJson(BSE_ANN_CORP_ACTION_URL));
    if (!payload) {
      out.note = "BSE corp-action calendar Akamai-blocked from this datacenter — runs on the owner's desktop build";
      return out;
    }
    const events = parseBseCorpCalendar(payload);
    if (!events.length) {
      out.note = "no corporate-action rows in the BSE calendar payload";
      return out;
    }
    const rows: Prisma.CorporateActionRowCreateManyInput[] = [];
    let skippedKind = 0;
    let skippedDate = 0;
    let skippedName = 0;
    for (const ev of events) {
      if (!ev.companyName) {
        skippedName++;
        continue;
      }
      const kind = mapCalendarKind(ev.actionType, ev.details);
      if (!kind) {
        skippedKind++;
        continue;
      }
      const dateKey = ev.exDateKey ?? ev.recordDateKey;
      if (!dateKey) {
        skippedDate++;
        continue;
      }
      const ratioKind = kind === "BONUS" || kind === "SPLIT" || kind === "RIGHTS";
      const ratio = ratioKind
        ? sanitizeActionRatio(parseActionRatio(ev.details ?? ""), ev.details ?? "")
        : null;
      rows.push({
        ticker: ev.symbol ?? null,
        companyName: ev.companyName,
        kind,
        dateKey,
        occurredAt: new Date(dateKey + "T00:00:00Z"),
        valueCr: null,
        ratio,
        recordDateKey: ev.recordDateKey,
        exDateKey: ev.exDateKey,
        title: `BSE corporate action: ${ev.actionType}`.slice(0, 240),
        snippet: ev.details,
        sourceUrl: null,
        source: BSE_CORP_CALENDAR_SOURCE,
        sector: null,
        marketCapCr: null,
      });
    }
    if (!rows.length) {
      out.note =
        `${events.length} calendar rows seen, 0 storable (skipped honestly: ${skippedKind} unmapped action types, ` +
        `${skippedDate} without a calendar date, ${skippedName} without a company name)`;
      return out;
    }
    out.rowsWritten = await persistCalendarRows(rows);
    out.ok = out.rowsWritten > 0;
    const skipped = events.length - rows.length;
    out.note = out.ok
      ? `${out.rowsWritten} corporate-action calendar rows stored (${skipped} skipped honestly — never guessed)`
      : `${rows.length} storable calendar rows, all duplicates of stored rows (deduped by company+date+title)`;
    if (out.ok) console.log(`[bse-corp-calendar] ${out.note}`);
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[bse-corp-calendar] sync failed:", out.note);
    return out;
  }
}
