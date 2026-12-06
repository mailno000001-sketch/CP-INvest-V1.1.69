import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { decodeEntities, httpGet, loadExcelJs, monthYearIn } from "./official-parse-helpers";

const NPCI_STATS_URL = "https://www.npci.org.in/what-we-do/upi/product-statistics";

const GAP_MS = 2_000;

const MAX_REPORT_FILES = 2;

const VOLUME_BAND: [number, number] = [500, 40_000];

const VALUE_BAND: [number, number] = [100_000, 8_000_000];

export interface NpciUpiRow {
  periodLabel: string;
  volumeMn: number;
  valueCr: number | null;
  sourceUrl: string | null;
}

function textOf(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const MONTH_WORDS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function okYearMonth(year: number, month: number): { year: number; month: number } | null {
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  if (month < 1 || month > 12) return null;
  if (year < 2016 || year > 2100) return null;
  return { year, month };
}

function periodOfCell(cell: string): { year: number; month: number } | null {
  const t = cell.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return okYearMonth(Number(m[1]), Number(m[2]));
  m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return Number(m[3]) === 1 ? okYearMonth(Number(m[1]), Number(m[2])) : null;
  }
  m = t.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return okYearMonth(Number(m[2]), Number(m[1]));
  m = t.match(/^([a-z]{3,9})[-/ ']?(\d{2})$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(2000 + Number(m[2]), mo) : null;
  }
  m = t.match(/^([a-z]{3,9})[-/ ']+(\d{4})$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(Number(m[2]), mo) : null;
  }
  return null;
}

function monthLabel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function isUpiNameCell(cell: string): boolean {
  const t = cell.trim().toLowerCase();
  if (!t) return false;
  if (t.includes("unified payments interface")) return true;
  return t === "upi";
}

function figureIn(cell: string): number | null {
  const m = cell.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function absolute(href: string): string {
  try {
    return new URL(href, "https://www.npci.org.in/").toString();
  } catch {
    return href;
  }
}

export function parseNpciStatisticsLinks(html: string): Array<{ url: string; year: number; month: number }> {
  try {
    if (!html || typeof html !== "string") return [];
    const out: Array<{ url: string; year: number; month: number }> = [];
    const seen = new Set<string>();
    const add = (rawHref: string, anchorMarkup: string): void => {
      const href = decodeEntities(rawHref).trim();
      if (!href || href.startsWith("#") || /^(?:javascript|mailto):/i.test(href)) return;
      const anchorText = textOf(anchorMarkup);

      const isNpciFile = /npci\.org\.in\/.*\.xls(x)?/i.test(href);
      const hay = `${href} ${anchorText}`.toLowerCase();
      const namesUpiReport =
        hay.includes("upi") && (hay.includes("performance") || hay.includes("statistics") || hay.includes(".xls"));
      if (!isNpciFile && !namesUpiReport) return;
      const date = monthYearIn(2016, href, anchorText);
      if (!date) return;
      const url = absolute(href);
      if (seen.has(url)) return;
      seen.add(url);
      out.push({ url, year: date.year, month: date.month });
    };
    let m: RegExpExecArray | null;
    const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    while ((m = aRe.exec(html)) !== null) {
      const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
      if (href) add(href, m[2] ?? "");
    }

    const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
    while ((m = bareRe.exec(html)) !== null) add(m[1]!, "");

    return out.sort((a, b) => (a.year !== b.year ? b.year - a.year : b.month - a.month));
  } catch {
    return [];
  }
}

function volumeIn(cells: string[], volCol: number): number | null {

  const isDateLabel = (c: string): boolean => {
    const t = c.trim();
    return periodOfCell(t) !== null || /^\d{4}[-/]/.test(t);
  };
  if (volCol >= 0) {
    const cell = cells[volCol] ?? "";

    if (isDateLabel(cell)) return null;
    const n = figureIn(cell);
    if (n !== null) return n >= VOLUME_BAND[0] && n <= VOLUME_BAND[1] ? n : null;
  }
  for (const c of cells) {
    if (isDateLabel(c)) continue;
    const n = figureIn(c);
    if (n !== null && n >= VOLUME_BAND[0] && n <= VOLUME_BAND[1]) return n;
  }
  return null;
}

function valueIn(cells: string[], valCol: number, valueInBillion: boolean): number | null {
  const toBand = (n: number): number | null => (n >= VALUE_BAND[0] && n <= VALUE_BAND[1] ? n : null);
  if (valCol >= 0) {
    const n = figureIn(cells[valCol] ?? "");

    if (n !== null) return toBand(valueInBillion ? n * 100 : n);
  }
  for (let i = 0; i < cells.length; i++) {
    if (i === valCol) continue;
    const n = figureIn(cells[i]!);
    if (n !== null) {
      const cr = valueInBillion ? n * 100 : n;
      if (cr >= VALUE_BAND[0] && cr <= VALUE_BAND[1]) return cr;
    }
  }
  return null;
}

export function parseNpciUpiSheet(rows: string[][], sourceYear: number, sourceMonth: number): NpciUpiRow[] {
  try {
    if (!Array.isArray(rows)) return [];
    const grid = rows.map((r) =>
      Array.isArray(r) ? r.map((c) => (typeof c === "string" ? c : c == null ? "" : String(c))) : [],
    );

    let volCol = -1;
    let valCol = -1;
    let valueInBillion = false;
    for (const cells of grid) {
      const v = cells.findIndex((c) => /^\s*volumes?\b/i.test(c));
      const t = cells.findIndex((c) => /^\s*values?\b/i.test(c));
      if (v >= 0 && t >= 0 && v !== t) {
        volCol = v;
        valCol = t;
        valueInBillion = /billion|\bbn\b/i.test(cells[t]!);
        break;
      }
    }
    const sourceDated = okYearMonth(sourceYear, sourceMonth) !== null;
    const byLabel = new Map<string, NpciUpiRow>();

    for (const cells of grid) {

      let own: { year: number; month: number } | null = null;
      for (let i = 0; i < cells.length; i++) {
        const p = periodOfCell(cells[i]!);
        if (!p) continue;
        const precededByText = cells
          .slice(0, i)
          .some((c) => c.trim() !== "" && !/^\d+(?:\.\d+)?$/.test(c.trim()));
        if (!precededByText) own = p;
        break;
      }

      const namesUpi = cells.some((c) => isUpiNameCell(c));
      if (!own && !namesUpi) continue;
      const volume = volumeIn(cells, volCol);
      if (volume === null) continue;
      const label = own
        ? monthLabel(own.year, own.month)
        : sourceDated
          ? monthLabel(sourceYear, sourceMonth)
          : null;
      if (!label) continue;
      if (!byLabel.has(label)) {
        byLabel.set(label, {
          periodLabel: label,
          volumeMn: volume,
          valueCr: valueIn(cells, valCol, valueInBillion),
          sourceUrl: null,
        });
      }
    }
    return [...byLabel.values()];
  } catch {
    return [];
  }
}

export interface NpciSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  }
  if (typeof v === "object") {
    const o = v as { text?: unknown; result?: unknown; richText?: Array<{ text?: unknown }> };
    if (Array.isArray(o.richText)) return o.richText.map((r) => cellText(r.text)).join("");
    if (o.text !== undefined) return cellText(o.text);
    if (o.result !== undefined) return cellText(o.result);
    return "";
  }
  return String(v);
}

function worksheetToStringRows(ws: import("exceljs").Worksheet): string[][] {
  const out: string[][] = [];
  ws.eachRow((row) => {
    const vals = (row.values ?? []) as unknown[];
    const cells: string[] = [];
    for (let c = 1; c < vals.length; c++) cells.push(cellText(vals[c]));
    out.push(cells);
  });
  return out;
}

type XlsxLoadData = Parameters<import("exceljs").Workbook["xlsx"]["load"]>[0];

async function parseReportWorkbook(
  bytes: ArrayBuffer,
  year: number,
  month: number,
): Promise<{ rows: NpciUpiRow[]; error: string | null }> {
  try {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as unknown as XlsxLoadData);
    const byLabel = new Map<string, NpciUpiRow>();
    wb.eachSheet((ws) => {
      for (const row of parseNpciUpiSheet(worksheetToStringRows(ws), year, month)) {
        if (!byLabel.has(row.periodLabel)) byLabel.set(row.periodLabel, row);
      }
    });
    return { rows: [...byLabel.values()], error: null };
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : String(err) };
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function syncNpciUpiUncached(): Promise<NpciSyncResult> {

  const page = await httpGet(NPCI_STATS_URL, "text");
  if (!page) {
    return {
      ok: false,
      note: "NPCI statistics page unreachable (network/timeout) — runs on the owner's machine",
      rowsWritten: 0,
    };
  }
  if (page.status === 403) {

    return { ok: false, note: "NPCI 403 from this datacenter — runs on the owner's machine", rowsWritten: 0 };
  }
  if (!page.ok) {
    return {
      ok: false,
      note: `NPCI statistics page refused (HTTP ${page.status}) — runs on the owner's machine`,
      rowsWritten: 0,
    };
  }
  const links = parseNpciStatisticsLinks(page.text);
  if (!links.length) {
    return {
      ok: false,
      note: "statistics page served no dated UPI Performance/Statistics/.xls links (a bot-wall page can look like this too)",
      rowsWritten: 0,
    };
  }

  const harvested = new Map<string, { row: NpciUpiRow; url: string }>();
  const skipped: string[] = [];
  let filesUsed = 0;
  for (const link of links.slice(0, MAX_REPORT_FILES)) {
    await sleep(GAP_MS);
    const file = await httpGet(link.url, "bytes");
    if (!file || !file.ok) {
      skipped.push(`${link.url} unreachable (HTTP ${file?.status ?? "network"})`);
      continue;
    }
    const parsed = await parseReportWorkbook(file.bytes, link.year, link.month);
    if (parsed.error !== null) {
      skipped.push(
        /\.xls(?:\?|$)/i.test(link.url)
          ? `${link.url}: the legacy .xls binary — exceljs serves XLSX only, skipped (never a guessed figure)`
          : `${link.url}: unparseable workbook (${parsed.error})`,
      );
      continue;
    }
    if (!parsed.rows.length) {
      skipped.push(`${link.url}: no UPI volume/value rows in the grid`);
      continue;
    }
    filesUsed += 1;
    for (const row of parsed.rows) {
      if (!harvested.has(row.periodLabel)) harvested.set(row.periodLabel, { row, url: link.url });
    }
  }
  if (!harvested.size) {
    return {
      ok: false,
      note: `no UPI rows parsed from the newest ${Math.min(links.length, MAX_REPORT_FILES)} report file(s)${
        skipped.length ? ` — ${skipped.join("; ")}` : ""
      }`,
      rowsWritten: 0,
    };
  }

  const seriesRows: RegulatorSeriesRow[] = [];
  for (const { row, url } of harvested.values()) {
    seriesRows.push({
      regulator: "NPCI",
      metricKey: "UPI_VOLUME_MN",
      periodLabel: row.periodLabel,
      value: row.volumeMn,
      unit: "Mn",
      band: VOLUME_BAND,
      sourceUrl: url,
      sourceName: "npci.org.in",
      note: "UPI monthly volume — NPCI UPI Product Performance Report",
    });
    if (row.valueCr !== null) {
      seriesRows.push({
        regulator: "NPCI",
        metricKey: "UPI_VALUE_CR",
        periodLabel: row.periodLabel,
        value: row.valueCr,
        unit: "Cr",
        band: VALUE_BAND,
        sourceUrl: url,
        sourceName: "npci.org.in",
        note: "UPI monthly value — NPCI UPI Product Performance Report",
      });
    }
  }
  const res = await upsertRegulatorSeries(seriesRows);
  if (res.written === 0) {
    return {
      ok: false,
      note: `all ${res.rejected.length} rows rejected (${res.rejected[0]?.reason ?? "unspecified"})`,
      rowsWritten: 0,
      rejected: res.rejected.length,
    };
  }
  return {
    ok: true,
    note: `NPCI UPI monthly statistics, ${[...harvested.keys()].join(", ")} (${harvested.size} month(s) from ${filesUsed} report file(s)): ${res.written} written, ${res.rejected.length} rejected${
      skipped.length ? `; skipped: ${skipped.join("; ")}` : ""
    }`,
    rowsWritten: res.written,
    rejected: res.rejected.length,
  };
}

const NPCI_CACHE_MS = 5 * 60_000;
const NPCI_GLOBAL = globalThis as typeof globalThis & {
  __ccNpciUpi?: { at: number; result: NpciSyncResult | null; inFlight: Promise<NpciSyncResult> | null };
};

export async function syncNpciUpi(): Promise<NpciSyncResult> {
  const g = (NPCI_GLOBAL.__ccNpciUpi ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < NPCI_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<NpciSyncResult> => {
    try {
      return await syncNpciUpiUncached();
    } catch (err) {
      return {
        ok: false,
        note: `npci upi sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
        rowsWritten: 0,
      };
    }
  })();
  g.inFlight = run;
  try {
    const res = await run;
    if (res.ok && res.rowsWritten > 0) {
      g.result = res;
      g.at = Date.now();
    }
    return res;
  } finally {
    g.inFlight = null;
  }
}
