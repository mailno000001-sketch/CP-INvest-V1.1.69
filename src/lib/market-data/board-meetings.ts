import { db } from "../db";
import { httpFetch, readBodyBounded } from "./http";

const BSE_BOARD_URL =
  (from: string, to: string) =>
    `https://api.bseindia.com/BseDataAPI/BoardMeeting/wapp?FromDate=${from}&ToDate=${to}`;
const BSE_ANN_BOARD_URL =
  "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&strCat=-1&strSrc=board&strSearch=";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 12_000;

const BOARD_MEETING_WINDOW_DAYS = 45;

export interface BoardMeetingParseRow {
  scripCode: string | null;
  companyName: string | null;
  meetingDateKey: string;
  purpose: string | null;
}

export interface BoardMeetingParseResult {
  rows: BoardMeetingParseRow[];
  skipped: number;
  note: string;
}

function isValidDateKey(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function normalizeBseDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso && isValidDateKey(iso[1])) return iso[1];
  const dm = raw.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{4})/);
  if (dm) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mi = months.indexOf(dm[2].toLowerCase());
    if (mi >= 0) {
      const key = `${dm[3]}-${String(mi + 1).padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
      if (isValidDateKey(key)) return key;
    }
  }
  return null;
}

export function parseBseBoardMeetings(payload: unknown): BoardMeetingParseResult {
  const rows: BoardMeetingParseRow[] = [];
  let skipped = 0;
  let note = "";
  const arr = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { Table?: unknown })?.Table)
      ? (payload as { Table: unknown[] }).Table
      : Array.isArray((payload as { table?: unknown })?.table)
        ? (payload as { table: unknown[] }).table
        : null;
  if (!arr) return { rows, skipped, note: "payload carries no board-meeting array" };
  for (const raw of arr) {
    if (raw == null || typeof raw !== "object") {
      skipped++;
      continue;
    }
    const r = raw as Record<string, unknown>;
    const scrip =
      r.SCRIP_CD ?? r.scrip_cd ?? r.scripCode ?? r.scrip ?? null;
    const name =
      r.SLongName ?? r.LongName ?? r.longName ?? r.COMPANY_NAME ?? r.companyName ?? r.SM_NAME ?? null;
    const dateRaw =
      r.MeetingDate ?? r.meetingDate ?? r.MEETING_DATE ?? r.m_date ?? r.date ?? null;
    const purpose = r.Purpose ?? r.purpose ?? r.Subject ?? r.subject ?? null;
    const dateKey = normalizeBseDate(typeof dateRaw === "string" ? dateRaw : null);
    if (!dateKey) {
      skipped++;
      continue;
    }
    rows.push({
      scripCode: scrip != null ? String(scrip) : null,
      companyName: typeof name === "string" && name.trim() ? name.trim() : null,
      meetingDateKey: dateKey,
      purpose: typeof purpose === "string" && purpose.trim() ? purpose.trim().slice(0, 240) : null,
    });
  }
  if (!rows.length) note = "no dated rows in the board-meeting payload";
  return { rows, skipped, note };
}

export interface BoardMeetingSweepResult {
  ok: boolean;
  rowsSeen: number;
  rowsWritten: number;
  unresolved: number;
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
        Referer: "https://www.bseindia.com/corporates/brdmeet.html",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(
        `[board-meetings] ${new URL(url).host}${new URL(url).pathname} → HTTP ${res.status} (Akamai-blocked from datacenter IPs; the owner's residential desktop typically reaches it)`,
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

export async function sweepBoardMeetings(): Promise<BoardMeetingSweepResult> {
  const out: BoardMeetingSweepResult = { ok: false, rowsSeen: 0, rowsWritten: 0, unresolved: 0, note: "" };
  try {
    const from = new Date();
    const to = new Date(from.getTime() + BOARD_MEETING_WINDOW_DAYS * 86_400_000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const payload =
      (await tryFetchJson(BSE_BOARD_URL(fmt(from), fmt(to)))) ??
      (await tryFetchJson(BSE_ANN_BOARD_URL));
    if (!payload) {
      out.note = "BSE structured endpoints unreachable from this network (403 Akamai) — the AI calendar leg stays the working path";
      return out;
    }
    const parsed = parseBseBoardMeetings(payload);
    out.rowsSeen = parsed.rows.length;
    if (!parsed.rows.length) {
      out.note = parsed.note;
      return out;
    }

    const codes = parsed.rows.map((r) => r.scripCode).filter((c): c is string => !!c);
    const codeMap = new Map<string, string>();
    if (codes.length) {
      const stocks = await db.liveStock.findMany({
        where: { bseCode: { in: codes } },
        select: { ticker: true, bseCode: true },
      });
      for (const s of stocks) if (s.bseCode) codeMap.set(s.bseCode, s.ticker);
    }
    for (const r of parsed.rows) {
      const ticker = r.scripCode ? codeMap.get(r.scripCode) ?? null : null;
      if (!ticker) {
        out.unresolved++;
        continue;
      }

      const existing = await db.earningsDate.findFirst({
        where: { ticker, expectedDate: new Date(r.meetingDateKey + "T00:00:00Z"), source: "bse-board-meeting" },
      });
      if (existing) {
        await db.earningsDate.update({ where: { id: existing.id }, data: { confirmed: true } });
        out.rowsWritten++;
        continue;
      }
      await db.earningsDate.create({
        data: {
          ticker,
          expectedDate: new Date(r.meetingDateKey + "T00:00:00Z"),
          quarterLabel: null,
          confirmed: true,
          source: "bse-board-meeting",
        },
      });
      out.rowsWritten++;
    }
    out.ok = out.rowsWritten > 0;
    out.note = out.ok
      ? `${out.rowsWritten} confirmed board-meeting dates stored (${out.unresolved} unresolved scrip codes skipped honestly)`
      : `no rows resolved to stored tickers (${out.unresolved} unresolved)`;
    if (out.ok) console.log(`[board-meetings] ${out.note}`);
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[board-meetings] sweep failed:", out.note);
    return out;
  }
}
