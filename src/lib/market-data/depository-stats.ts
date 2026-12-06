import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { decodeEntities, httpGet } from "./official-parse-helpers";

const NSDL_MONSTAT_URL = "https://www.nsdl.co.in/monstat.php";

export const CDSL_STATS_URL_CANDIDATES: ReadonlyArray<string> = [
  "https://www.cdslindia.com/investors/statistics.html",
  "https://www.cdslindia.com/statistics.html",
];

const GAP_MS = 2_000;

export const NSDL_DEMAT_BAND: [number, number] = [0.001, 25];

const CDSL_DEMAT_BAND: [number, number] = [0.001, 40];

export interface DematMonthRow {
  periodLabel: string;
  accountsCr: number;
}

export interface DepositorySyncResult {
  depository: "NSDL" | "CDSL";
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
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

export function dematPeriodOfCell(cell: string): { year: number; month: number } | null {
  const t = cell.trim();
  if (!t) return null;
  const ok = (y: number, m: number) =>
    y >= 1996 && y <= 2100 && m >= 1 && m <= 12 ? { year: y, month: m } : null;
  let m = t.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return ok(Number(m[1]), Number(m[2]));
  m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return Number(m[3]) === 1 ? ok(Number(m[1]), Number(m[2])) : null;
  m = t.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return ok(Number(m[2]), Number(m[1]));
  m = t.match(/^([a-z]{3,9})[-/ '']?(\d{2})$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? ok(2000 + Number(m[2]), mo) : null;
  }
  m = t.match(/^([a-z]{3,9})[-/ ']+(\d{4})$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? ok(Number(m[2]), mo) : null;
  }
  return null;
}

export function parseNumberCell(cell: string | number): number | null {
  const t = decodeEntities(typeof cell === "number" ? String(cell) : cell).replace(/[₹,\s]/g, "").trim();
  if (!t) return null;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

export function htmlTablesToRows(html: string): string[][] {
  const out: string[][] = [];
  for (const tableMatch of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    for (const rowMatch of tableMatch.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = [...(rowMatch.match(/<t[hd][\s\S]*?<\/t[hd]>/gi) ?? [])].map((c) =>
        decodeEntities(c.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
      );
      if (cells.length > 0) out.push(cells);
    }
  }
  return out;
}

export function parseDematAccountsTable(
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
  band: [number, number],
): DematMonthRow[] {
  const byLabel = new Map<string, DematMonthRow>();

  let labelRowIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const first = String(rows[i]?.[0] ?? "").toLowerCase();
    if (/demat/.test(first) && /account/.test(first)) {
      labelRowIdx = i;
      break;
    }
  }
  if (labelRowIdx === -1) return [];

  {
    const row = rows[labelRowIdx] ?? [];
    for (let c = 1; c < row.length; c++) {
      const period = dematPeriodOfCell(String(row[c] ?? ""));
      if (period == null) continue;
      const raw = parseNumberCell(row[c + 1] ?? "");
      if (raw == null) continue;
      const v = raw > band[1] * 1e6 ? raw / 1e7 : raw;
      if (v < band[0] || v > band[1]) continue;
      const label = `${period.year}-${String(period.month).padStart(2, "0")}`;
      if (!byLabel.has(label)) byLabel.set(label, { periodLabel: label, accountsCr: v });
    }
  }

  if (labelRowIdx > 0) {
    const header = rows[labelRowIdx - 1] ?? [];
    const valueRow = rows[labelRowIdx] ?? [];
    for (let c = 1; c < header.length; c++) {
      const period = dematPeriodOfCell(String(header[c] ?? ""));
      if (period == null) continue;
      const raw = parseNumberCell(valueRow[c] ?? "");
      if (raw == null) continue;
      const v = raw > band[1] * 1e6 ? raw / 1e7 : raw;
      if (v < band[0] || v > band[1]) continue;
      const label = `${period.year}-${String(period.month).padStart(2, "0")}`;
      if (!byLabel.has(label)) byLabel.set(label, { periodLabel: label, accountsCr: v });
    }
  }
  return [...byLabel.values()];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function seriesRow(depository: "NSDL" | "CDSL", row: DematMonthRow, sourceUrl: string): RegulatorSeriesRow {
  return {
    regulator: depository,
    metricKey: `${depository}_DEMAT_ACCOUNTS_CR`,
    periodLabel: row.periodLabel,
    value: row.accountsCr,
    unit: "Cr accounts",
    band: depository === "NSDL" ? NSDL_DEMAT_BAND : CDSL_DEMAT_BAND,
    sourceUrl,
    sourceName: depository === "NSDL" ? "nsdl.co.in" : "cdslindia.com",
    note: `${depository} demat accounts (crore) — the monthly depository statistics, retail-participation series`,
  };
}

export async function syncNsdlDemat(): Promise<DepositorySyncResult> {
  try {
    const page = await httpGet(NSDL_MONSTAT_URL, "text");
    if (!page) {
      return { depository: "NSDL", ok: false, note: "nsdl.co.in monstat unreachable (network/timeout) — runs on the owner's machine", rowsWritten: 0 };
    }
    if (!page.ok) {
      return { depository: "NSDL", ok: false, note: `nsdl.co.in monstat refused (HTTP ${page.status}) — runs on the owner's machine`, rowsWritten: 0 };
    }
    const rows = parseDematAccountsTable(htmlTablesToRows(page.text), NSDL_DEMAT_BAND);
    if (!rows.length) {
      return { depository: "NSDL", ok: false, note: "the monstat page served no parseable demat-accounts row (layout changed or a bot-wall page) — documented shape, never a guess", rowsWritten: 0 };
    }
    const written = await upsertRegulatorSeries(rows.map((r) => seriesRow("NSDL", r, NSDL_MONSTAT_URL)));
    return {
      depository: "NSDL",
      ok: written.written > 0,
      note: written.written > 0 ? `${written.written} NSDL demat month(s) stored` : `all ${written.rejected.length} row(s) rejected by the writer gates`,
      rowsWritten: written.written,
      rejected: written.rejected.length,
    };
  } catch (err) {
    return { depository: "NSDL", ok: false, note: `NSDL demat sweep failed (${err instanceof Error ? err.message : String(err)})`, rowsWritten: 0 };
  }
}

export async function syncCdslDemat(): Promise<DepositorySyncResult> {
  try {
    for (const url of CDSL_STATS_URL_CANDIDATES) {
      const page = await httpGet(url, "text");
      if (!page || !page.ok) {
        continue;
      }
      const rows = parseDematAccountsTable(htmlTablesToRows(page.text), CDSL_DEMAT_BAND);
      if (!rows.length) continue;
      const written = await upsertRegulatorSeries(rows.map((r) => seriesRow("CDSL", r, url)));
      return {
        depository: "CDSL",
        ok: written.written > 0,
        note:
          written.written > 0
            ? `${written.written} CDSL demat month(s) stored via candidate ${url}`
            : `all ${written.rejected.length} row(s) rejected by the writer gates (${url})`,
        rowsWritten: written.written,
        rejected: written.rejected.length,
      };
    }
    return {
      depository: "CDSL",
      ok: false,
      note: `CDSL statistics unreachable/unparseable from this datacenter (tried ${CDSL_STATS_URL_CANDIDATES.length} candidate routes; the host refused the datacenter) — runs on the owner's machine`,
      rowsWritten: 0,
    };
  } catch (err) {
    return { depository: "CDSL", ok: false, note: `CDSL demat sweep failed (${err instanceof Error ? err.message : String(err)})`, rowsWritten: 0 };
  }
}

export async function syncDepositoryStats(): Promise<DepositorySyncResult[]> {
  const nsdl = await syncNsdlDemat();
  await sleep(GAP_MS);
  const cdsl = await syncCdslDemat();
  return [nsdl, cdsl];
}
