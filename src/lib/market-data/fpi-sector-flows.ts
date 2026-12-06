import { db } from "../db";
import { fetchTextWithTimeout } from "./yahoo";

const SELECTION_URL = "https://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx";
const STATIC_BASE = "https://www.fpi.nsdl.co.in/web";

const INTER_FILE_DELAY_MS = 1_500;

const FPI_FILES_PER_PASS = 8;

export interface FpiSectorParseRow {
  sector: string;

  netCr: number | null;

  prevNetCr: number | null;

  aucEndCr: number | null;

  aucStartCr: number | null;
}

export interface FpiReportParseResult {

  endDateKey: string | null;

  prevEndDateKey: string | null;
  rows: FpiSectorParseRow[];
  skipped: number;
  note: string;
}

export function parseIndianAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/,/g, "").trim();
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function trCells(trHtml: string): string[] {
  const cells = trHtml.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? [];
  return cells.map((c) =>
    c
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function measureHeaders(tableHtml: string): string[] {
  const trs = tableHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  for (const tr of trs.slice(0, 4)) {
    if (!/colspan="24"/i.test(tr)) continue;
    return trCells(tr).filter((t) => t.length > 0);
  }
  return [];
}

export function periodEndKey(headerText: string): string | null {
  const m = headerText.match(
    /([A-Z][a-z]+)\s+(\d{1,2})(?:\s*-\s*(\d{1,2}))?,?\s+(\d{4})/,
  );
  if (!m) return null;
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const mi = months.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
  if (mi < 0) return null;
  const day = m[3] ? Number(m[3]) : Number(m[2]);
  const year = Number(m[4]);
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;
  return `${year}-${String(mi + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseNsdlFpiReport(html: string): FpiReportParseResult {
  const empty: FpiReportParseResult = { endDateKey: null, prevEndDateKey: null, rows: [], skipped: 0, note: "" };
  const tableMatch = html.match(/<table[^>]*>[\s\S]*<\/table>/i);
  if (!tableMatch) return { ...empty, note: "no table in report html" };
  const table = tableMatch[0];
  const headers = measureHeaders(table);
  if (headers.length < 4) {
    return { ...empty, note: `expected 4 measure headers, found ${headers.length}` };
  }
  const prevEndKey = periodEndKey(headers[1] ?? "");
  const latestEndKey = periodEndKey(headers[2] ?? "");
  if (!latestEndKey || !prevEndKey) {
    return { ...empty, note: "measure headers carry no parseable dates" };
  }

  const trs = table.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const rows: FpiSectorParseRow[] = [];
  let skipped = 0;
  for (const tr of trs) {
    if (/colspan=/i.test(tr)) continue;
    const cells = trCells(tr);
    if (cells.length < 20) continue;
    const sr = cells[0]?.trim() ?? "";
    const sector = (cells[1] ?? "").trim();
    if (!/^\d+$/.test(sr) || !sector) {
      skipped++;
      continue;
    }
    if (/^total$/i.test(sector)) {
      skipped++;
      continue;
    }
    rows.push({
      sector,

      netCr: parseIndianAmount(cells[2 + 24 * 2]),
      prevNetCr: parseIndianAmount(cells[2 + 24 * 1]),
      aucStartCr: parseIndianAmount(cells[2 + 24 * 0]),
      aucEndCr: parseIndianAmount(cells[2 + 24 * 3]),
    });
  }
  return {
    endDateKey: latestEndKey,
    prevEndDateKey: prevEndKey,
    rows,
    skipped,
    note: rows.length ? "" : "no sector data rows parsed",
  };
}

export function parseFortnightFileList(html: string): string[] {
  const opts = html.match(/<option[^>]*value="([^"]*)"[^>]*>/gi) ?? [];
  const files: string[] = [];
  for (const o of opts) {
    const m = o.match(/value="([^"]*)"/i);
    if (!m) continue;
    const v = m[1].trim();
    if (/FIIInvestSector_\w+\.html?$/i.test(v)) {

      files.push(v.startsWith("~") ? STATIC_BASE + v.slice(1) : v.startsWith("/") ? STATIC_BASE + v : v);
    }
  }
  return files;
}

export interface FpiSectorSweepResult {
  ok: boolean;
  filesSeen: number;
  rowsWritten: number;
  skipped: number;
  crosscheck: { windowDaysCompared: number; mcSumCr: number | null; fpiSumCr: number | null; note: string };
  note: string;
}

export async function sweepFpiSectorFlows(options?: { fileLimit?: number }): Promise<FpiSectorSweepResult> {
  const limit = Math.max(1, Math.min(options?.fileLimit ?? FPI_FILES_PER_PASS, 24));
  const out: FpiSectorSweepResult = {
    ok: false,
    filesSeen: 0,
    rowsWritten: 0,
    skipped: 0,
    crosscheck: { windowDaysCompared: 0, mcSumCr: null, fpiSumCr: null, note: "not run" },
    note: "",
  };
  try {
    const selectionHtml = await fetchTextWithTimeout(SELECTION_URL);
    const files = parseFortnightFileList(selectionHtml);
    out.filesSeen = files.length;
    if (!files.length) {
      out.note = "selection page carried no fortnight report files";
      return out;
    }

    let filesFetched = 0;
    let firstStoredDateKey: string | null = null;
    for (const url of files) {
      if (filesFetched >= limit) break;
      const html = await fetchTextWithTimeout(url);
      filesFetched++;
      const parsed = parseNsdlFpiReport(html);
      out.skipped += parsed.skipped;
      if (!parsed.rows.length || !parsed.endDateKey) continue;
      if (!firstStoredDateKey) firstStoredDateKey = parsed.endDateKey;

      for (const r of parsed.rows) {
        if (r.netCr == null && r.aucEndCr == null && r.aucStartCr == null) continue;
        await upsertSectorRow(parsed.endDateKey, r, url, r.netCr, true);
      }

      for (const r of parsed.rows) {
        if (r.prevNetCr == null) continue;
        await upsertSectorRow(parsed.prevEndDateKey!, r, url, r.prevNetCr, false);
      }

      const existing = await db.fpiSectorFlowDay.count({ where: { dateKey: parsed.endDateKey } });
      if (existing >= parsed.rows.length && filesFetched >= 1 && url !== files[0]) {
        break;
      }
      await new Promise((res) => setTimeout(res, INTER_FILE_DELAY_MS));
    }
    const total = await db.fpiSectorFlowDay.count();
    out.rowsWritten = total;
    out.ok = total > 0;
    out.note = out.ok
      ? `${filesFetched} file(s) fetched · ${total} sector-fortnight rows stored (latest ${firstStoredDateKey ?? "?"})`
      : "no sector rows could be stored";

    out.crosscheck = await crosscheckVsMoneycontrol(firstStoredDateKey);
    if (out.ok) {
      console.log(`[fpi-sector-flows] ${out.note}`);
    }
    return out;
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[fpi-sector-flows] sweep failed:", note);
    out.note = note;
    return out;
  }
}

async function upsertSectorRow(
  dateKey: string,
  r: FpiSectorParseRow,
  sourceUrl: string,
  netCr: number | null,
  isLatestPeriod: boolean,
): Promise<void> {

  const aucEquityCr = isLatestPeriod ? r.aucEndCr : r.aucStartCr;
  const aucPrevCr = isLatestPeriod ? r.aucStartCr : null;
  try {
    await db.fpiSectorFlowDay.upsert({
      where: { dateKey_sector: { dateKey, sector: r.sector } },
      create: {
        dateKey,
        sector: r.sector,
        equityNetCr: netCr,
        aucEquityCr,
        aucPrevCr,
        sourceUrl,
      },
      update: {
        equityNetCr: netCr,
        sourceUrl,
        ...(aucEquityCr != null ? { aucEquityCr } : {}),
        ...(aucPrevCr != null ? { aucPrevCr } : {}),
      },
    });
  } catch (err) {
    console.debug("fpi-sector row skip:", err);
  }
}

async function crosscheckVsMoneycontrol(
  latestEndKey: string | null,
): Promise<FpiSectorSweepResult["crosscheck"]> {
  try {
    if (!latestEndKey) return { windowDaysCompared: 0, mcSumCr: null, fpiSumCr: null, note: "no latest fortnight" };
    const end = new Date(latestEndKey + "T00:00:00Z").getTime();
    const start = end - 15 * 86_400_000;
    const startKey = new Date(start).toISOString().slice(0, 10);
    const fpiRows = await db.fpiSectorFlowDay.findMany({
      where: { dateKey: latestEndKey },
      select: { equityNetCr: true },
    });
    const fpiSum = fpiRows.reduce((a, r) => a + (r.equityNetCr ?? 0), 0);
    const mcRows = await db.marketFlowDay.findMany({
      where: { dateKey: { gte: startKey, lte: latestEndKey } },
      select: { fiiNetCr: true },
    });
    if (!fpiRows.length) {
      return { windowDaysCompared: mcRows.length, mcSumCr: null, fpiSumCr: null, note: "no FPI rows" };
    }
    const mcSum = mcRows.reduce((a, r) => a + (r.fiiNetCr ?? 0), 0);
    return {
      windowDaysCompared: mcRows.length,
      mcSumCr: Number.isFinite(mcSum) ? mcSum : null,
      fpiSumCr: Number.isFinite(fpiSum) ? fpiSum : null,
      note:
        "NSDL FPI fortnight equity net vs the same window's stored Moneycontrol FII cash days — different measures by design (FPI includes primary-market), direction context only",
    };
  } catch {
    return { windowDaysCompared: 0, mcSumCr: null, fpiSumCr: null, note: "crosscheck unreadable" };
  }
}
