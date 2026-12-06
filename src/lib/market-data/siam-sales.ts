import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { decodeEntities, monthYearIn } from "./official-parse-helpers";
import { httpFetch, readBodyBounded } from "./http";

const SIAM_HOME_URL = "https://www.siam.in/";
const TIMEOUT_MS = 15_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const GAP_MS = 2_000;

const MAX_FETCHES = 4;

const MAX_HOME_FOLLOWS = 2;

const PV_DOMESTIC_BAND: [number, number] = [40_000, 450_000];

const DIRECT_LADDER: readonly string[] = [
  "https://www.siam.in/statistics.aspx?mpgid=8&pgidtrail=14",
  "https://www.siam.in/statistics.aspx?mpgid=8&pgidtrail=15",
  "https://www.siam.in/production-statistics",
  "https://www.siam.in/sales-statistics",
];

export interface SiamSalesRow {
  periodLabel: string;
  pvDomesticUnits: number;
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
  if (year < 2000 || year > 2100) return null;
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
  m = t.match(/^([a-z]{3,9})[-/,\u2019 ]*(\d{2})\b[^0-9]*$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(2000 + Number(m[2]), mo) : null;
  }
  m = t.match(/^([a-z]{3,9})[-/,\u2019 ]*(\d{4})\b[^0-9]*$/i);
  if (m) {
    const mo = MONTH_WORDS[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(Number(m[2]), mo) : null;
  }
  return null;
}

function monthLabel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function figureIn(cell: string): number | null {
  const m = cell.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function isPvNameCell(cell: string): boolean {
  return /passenger\s+vehicles?/i.test(cell);
}

function namesOtherCategory(cell: string): boolean {
  return /commercial\s+vehicles?|\b(?:two|three)[\s-]?wheelers?\b|quadricycle/i.test(cell);
}

function figuresAt(cells: string[], colMap: Map<number, string>): SiamSalesRow[] {
  const byLabel = new Map<string, number[]>();
  for (const [col, label] of colMap) {
    const n = figureIn(cells[col] ?? "");
    if (n === null || n < PV_DOMESTIC_BAND[0] || n > PV_DOMESTIC_BAND[1]) continue;
    byLabel.set(label, [...(byLabel.get(label) ?? []), n]);
  }
  const out: SiamSalesRow[] = [];
  for (const [label, figs] of byLabel) {
    if (figs.length > 1 && figs.some((f) => f !== figs[0])) continue;
    out.push({ periodLabel: label, pvDomesticUnits: figs[0]!, sourceUrl: null });
  }
  return out;
}

function gridsFromMarkup(html: string): string[][][] {
  const tables = html.match(/<table\b[\s\S]*?<\/table\s*>/gi) ?? [];
  if (tables.length) {
    return tables.map((t) => {
      const rows: string[][] = [];
      for (const tr of t.match(/<tr\b[\s\S]*?<\/tr\s*>/gi) ?? []) {
        rows.push((tr.match(/<t[dh]\b[\s\S]*?<\/t[dh]\s*>/gi) ?? []).map(textOf));
      }
      return rows;
    });
  }
  return [html.split(/\r?\n/).map((line) => line.split(/\t|\|/))];
}

function gridContext(grid: string[][]): "sales" | "other-series" | "neutral" {
  const text = grid
    .map((r) => r.join(" "))
    .join(" ")
    .toLowerCase();
  if (/(domestic|sale|sold|dispatch)/.test(text)) return "sales";
  if (/production|export/.test(text)) return "other-series";
  return "neutral";
}

function rowsFromGrid(grid: string[][]): SiamSalesRow[] {

  let colMap: Map<number, string> | null = null;
  for (const cells of grid) {
    const cm = new Map<number, string>();
    for (let i = 0; i < cells.length; i++) {
      const p = periodOfCell(cells[i]!);
      if (p) cm.set(i, monthLabel(p.year, p.month));
    }
    if (cm.size) {
      colMap = cm;
      break;
    }
  }
  if (!colMap) return [];

  for (let r = 0; r < grid.length; r++) {
    const cells = grid[r]!;
    if (!cells.some((c) => isPvNameCell(c))) continue;
    const direct = figuresAt(cells, colMap);
    if (direct.length) return direct;

    for (let s = r + 1; s < Math.min(grid.length, r + 13); s++) {
      const scan = grid[s]!;
      if (scan.some((c) => namesOtherCategory(c))) break;
      const label = scan.find((c) => c.trim() !== "") ?? "";
      if (!/\btotal\b/i.test(label)) continue;
      const tot = figuresAt(scan, colMap);
      if (tot.length) return tot;
    }
  }
  return [];
}

export function parseSiamSalesTable(html: string): SiamSalesRow[] {
  try {
    if (!html || typeof html !== "string") return [];
    const salesRows: SiamSalesRow[] = [];
    const neutralRows: SiamSalesRow[] = [];
    for (const grid of gridsFromMarkup(html)) {
      const rows = rowsFromGrid(grid);
      if (!rows.length) continue;
      const ctx = gridContext(grid);
      if (ctx === "other-series") continue;
      (ctx === "sales" ? salesRows : neutralRows).push(...rows);
    }

    const byLabel = new Map<string, SiamSalesRow>();
    for (const row of [...salesRows, ...neutralRows]) {
      if (!byLabel.has(row.periodLabel)) byLabel.set(row.periodLabel, row);
    }
    return [...byLabel.values()].sort((a, b) => (a.periodLabel < b.periodLabel ? 1 : a.periodLabel > b.periodLabel ? -1 : 0));
  } catch {
    return [];
  }
}

const PROSE_FIGURE_RE =
  /\b(?:dispatched|sold|sales of)\b[^.]{0,240}?\b(\d[\d,]{4,})\s*(?:units|vehicles)\b[^.]{0,160}?\b(?:in|for)\s+(?:the\s+month\s+of\s+)?([a-z]{3,9})[-/,\u2019 ]*(\d{2,4})(?!\d)(?![-/]\d)/i;

export function parseSiamFigureText(html: string): SiamSalesRow | null {
  try {
    if (!html || typeof html !== "string") return null;
    const text = textOf(html);
    if (!text) return null;
    if (!/passenger|\bPVs?\b/i.test(text)) return null;
    const re = new RegExp(PROSE_FIGURE_RE.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const figure = Number(m[1]!.replace(/,/g, ""));
      if (!Number.isFinite(figure)) continue;
      if (figure < PV_DOMESTIC_BAND[0] || figure > PV_DOMESTIC_BAND[1]) continue;
      const mo = MONTH_WORDS[m[2]!.toLowerCase()];
      if (mo === undefined) continue;
      const yRaw = m[3]!;
      const ym = okYearMonth(yRaw.length <= 2 ? 2000 + Number(yRaw) : Number(yRaw), mo);
      if (!ym) continue;
      return { periodLabel: monthLabel(ym.year, ym.month), pvDomesticUnits: figure, sourceUrl: null };
    }
    return null;
  } catch {
    return null;
  }
}

export interface SiamSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

function parseSiamStatisticLinks(html: string): string[] {
  try {
    if (!html || typeof html !== "string") return [];
    const out: Array<{ url: string; year: number; month: number; order: number }> = [];
    const seen = new Set<string>();
    let order = 0;
    let m: RegExpExecArray | null;
    const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    while ((m = aRe.exec(html)) !== null) {
      const rawHref = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
      if (!rawHref) continue;
      const href = decodeEntities(rawHref).trim();
      if (!href || href.startsWith("#") || /^(?:javascript|mailto|tel):/i.test(href)) continue;
      if (!/statistic/i.test(href)) continue;
      let url: string;
      try {
        url = new URL(href, SIAM_HOME_URL).toString();
      } catch {
        continue;
      }
      if (url === SIAM_HOME_URL || seen.has(url)) continue;
      seen.add(url);
      const date = monthYearIn(2000, href, textOf(m[2] ?? ""));
      out.push({ url, year: date?.year ?? 0, month: date?.month ?? 0, order: order++ });
    }
    return out
      .sort((a, b) => (a.year !== b.year ? b.year - a.year : a.month !== b.month ? b.month - a.month : a.order - b.order))
      .map((o) => o.url);
  } catch {
    return [];
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function httpGet(url: string): Promise<{ status: number; ok: boolean; text: string } | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*" },
    });
    if (!res.ok) return { status: res.status, ok: false, text: "" };
    return { status: res.status, ok: true, text: await readBodyBounded(res, TIMEOUT_MS) };
  } catch {
    return null;
  }
}

function rowsFromDocument(url: string, text: string): SiamSalesRow[] {
  const rows = parseSiamSalesTable(text);
  if (rows.length) return rows.map((r) => ({ ...r, sourceUrl: url }));
  const prose = parseSiamFigureText(text);
  return prose ? [{ ...prose, sourceUrl: url }] : [];
}

async function syncSiamSalesUncached(): Promise<SiamSyncResult> {
  let fetches = 0;
  const fetched = new Set<string>(DIRECT_LADDER);
  const skipped: string[] = [];
  const harvested = new Map<string, { row: SiamSalesRow; url: string }>();

  const visit = async (url: string): Promise<boolean> => {
    if (fetches >= MAX_FETCHES) return false;
    if (fetches > 0) await sleep(GAP_MS);
    fetches += 1;
    const res = await httpGet(url);
    if (!res) {
      skipped.push(`${url} unreachable (network/timeout)`);
      return false;
    }
    if (!res.ok) {
      skipped.push(`${url} refused (HTTP ${res.status})`);
      return false;
    }
    const rows = rowsFromDocument(url, res.text);
    if (!rows.length) {
      skipped.push(`${url} served no PV dispatch table/figure`);
      return false;
    }
    for (const row of rows) {
      if (!harvested.has(row.periodLabel)) harvested.set(row.periodLabel, { row, url });
    }
    return true;
  };

  for (const url of DIRECT_LADDER) {
    if (fetches >= MAX_FETCHES) break;
    if (await visit(url)) break;
  }

  if (!harvested.size && fetches < MAX_FETCHES) {
    if (fetches > 0) await sleep(GAP_MS);
    fetches += 1;
    const home = await httpGet(SIAM_HOME_URL);
    if (home?.ok) {
      const links = parseSiamStatisticLinks(home.text).filter((u) => !fetched.has(u));
      for (const link of links.slice(0, MAX_HOME_FOLLOWS)) {
        fetched.add(link);
        if (await visit(link)) break;
      }
    } else {
      skipped.push(`homepage unreachable/refused (HTTP ${home?.status ?? "network"})`);
    }
  }

  if (!harvested.size) {

    return {
      ok: false,
      note: "siam.in statistics pages did not serve from this datacenter (site reachable, stats URL reorganized) — runs on the owner's machine",
      rowsWritten: 0,
    };
  }

  const seriesRows: RegulatorSeriesRow[] = [...harvested.values()].map(({ row, url }) => ({
    regulator: "SIAM",
    metricKey: "PASSENGER_VEHICLES_DISPATCHES",
    periodLabel: row.periodLabel,
    value: row.pvDomesticUnits,
    unit: "units",
    band: PV_DOMESTIC_BAND,
    sourceUrl: url,
    sourceName: "siam.in",
    note: "SIAM monthly PV domestic dispatches — siam.in statistics (deterministic Wave D9 leg)",
  }));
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
    note: `SIAM PV domestic dispatches, ${[...harvested.keys()].join(", ")} (${harvested.size} month(s), ${fetches} fetch(es)): ${res.written} written, ${res.rejected.length} rejected${
      skipped.length ? `; skipped: ${skipped.join("; ")}` : ""
    }`,
    rowsWritten: res.written,
    rejected: res.rejected.length,
  };
}

const SIAM_CACHE_MS = 5 * 60_000;
const SIAM_GLOBAL = globalThis as typeof globalThis & {
  __ccSiamSales?: { at: number; result: SiamSyncResult | null; inFlight: Promise<SiamSyncResult> | null };
};

export async function syncSiamSales(): Promise<SiamSyncResult> {
  const g = (SIAM_GLOBAL.__ccSiamSales ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < SIAM_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<SiamSyncResult> => {
    try {
      return await syncSiamSalesUncached();
    } catch (err) {
      return {
        ok: false,
        note: `siam sales sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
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
