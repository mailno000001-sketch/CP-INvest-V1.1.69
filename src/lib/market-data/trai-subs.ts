import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { httpGet, isLegacyXls, visibleText, workbookGrid } from "./official-parse-helpers";

const TRAI_PRESS_URL = "https://www.trai.gov.in/press-releases";
const TRAI_DOCS_URL = "https://www.trai.gov.in/documents";
const TRAI_BASE = "https://www.trai.gov.in/";

const GAP_MS = 2_000;

const MAX_FETCHES = 3;

const WIRELESS_BAND: [number, number] = [700, 1300];

const BROADBAND_BAND: [number, number] = [400, 1300];
const SOURCE_NAME = "trai.gov.in";
const ALL_FAIL_NOTE =
  "trai.gov.in deep pages did not serve from this datacenter (root 200) — runs on the owner's machine";

export interface TraiSubsRow {
  periodLabel: string;
  wirelessMn: number | null;
  broadbandMn: number | null;
  sourceUrl: string | null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "\u2013")
    .replace(/&mdash;/gi, "\u2014")
    .replace(/&rsquo;/g, "\u2019")
    .replace(/&lsquo;/g, "\u2018");
}

function textOf(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const MONTH_ALT =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTH_INDEX: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const MONTH_YEAR_4 = new RegExp(`\\b(${MONTH_ALT})[\\s,_\\u2013\\u2014-]*(\\d{4})\\b`, "gi");

const MONTH_YEAR_2 = new RegExp(`\\b(${MONTH_ALT})[\\-/'_]?(\\d{2})\\b`, "gi");

const Q_LABEL_RE = /\bQ\s*([1-4])\s*(?:FY|F\.Y\.)\s*'?\s*(\d{2,4})(?!\d)/gi;

const Q_LABEL_REV_RE = /\bFY\s*'?\s*(\d{2,4})(?!\d)\s*Q\s*([1-4])\b/gi;

const QUARTER_END_MONTH = [6, 9, 12, 3] as const;

const MONTH_TO_QUARTER: Readonly<Record<number, number>> = { 3: 4, 6: 1, 9: 2, 12: 3 };

function monthLabel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function okYearMonth(year: number, month: number): { year: number; month: number } | null {
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  if (month < 1 || month > 12) return null;
  if (year < 2000 || year > 2100) return null;
  return { year, month };
}

function quarterEndOf(quarter: number, yy: number): { year: number; month: number } | null {
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) return null;
  if (!Number.isFinite(yy)) return null;
  const year = yy < 100 ? 2000 + yy : yy;
  if (year < 2000 || year > 2100) return null;
  const endYear = quarter === 4 ? year + 1 : year;
  if (endYear > 2100) return null;
  return { year: endYear, month: QUARTER_END_MONTH[quarter - 1]! };
}

function sourceQuarterLabel(year: number, quarter: number): string | null {
  if (!Number.isFinite(year) || !Number.isFinite(quarter)) return null;
  const q = Math.round(quarter);
  if (q < 1 || q > 4) return null;
  return okYearMonth(year, QUARTER_END_MONTH[q - 1]!) ? monthLabel(year, QUARTER_END_MONTH[q - 1]!) : null;
}

interface PeriodMention {
  year: number;
  month: number;
  start: number;
  end: number;
}

function periodMentionsIn(text: string): PeriodMention[] {
  const out: PeriodMention[] = [];
  const seenStarts = new Set<number>();
  const push = (year: number, month: number, start: number, end: number): void => {
    if (year < 2000 || year > 2100 || month < 1 || month > 12) return;
    if (seenStarts.has(start)) return;
    seenStarts.add(start);
    out.push({ year, month, start, end });
  };
  let m: RegExpExecArray | null;
  MONTH_YEAR_4.lastIndex = 0;
  while ((m = MONTH_YEAR_4.exec(text)) !== null) {
    push(Number(m[2]), MONTH_INDEX[m[1]!.toLowerCase()] ?? 0, m.index, m.index + m[0].length);
  }
  MONTH_YEAR_2.lastIndex = 0;
  while ((m = MONTH_YEAR_2.exec(text)) !== null) {
    push(2000 + Number(m[2]), MONTH_INDEX[m[1]!.toLowerCase()] ?? 0, m.index, m.index + m[0].length);
  }
  Q_LABEL_RE.lastIndex = 0;
  while ((m = Q_LABEL_RE.exec(text)) !== null) {
    const e = quarterEndOf(Number(m[1]), Number(m[2]));
    if (e) push(e.year, e.month, m.index, m.index + m[0].length);
  }
  Q_LABEL_REV_RE.lastIndex = 0;
  while ((m = Q_LABEL_REV_RE.exec(text)) !== null) {
    const e = quarterEndOf(Number(m[2]), Number(m[1]));
    if (e) push(e.year, e.month, m.index, m.index + m[0].length);
  }
  return out;
}

function bestDateKeyIn(text: string): string | null {
  const mention = periodMentionsIn(text)[0];
  if (mention) return monthLabel(mention.year, mention.month);
  const m = text.match(/\b\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4}\b/);
  if (!m) return null;
  const parts = m[0].match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/);
  if (!parts) return null;
  const dd = Number(parts[1]);
  const mm = Number(parts[2]);
  const yyyy = Number(parts[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 2000 || yyyy > 2100) return null;
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?](?:\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const end = m.index + 1;
    out.push(text.slice(start, end).trim());
    start = end;
  }
  if (start < text.length) out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

const WIRELESS_TERM_RE = /\bwireless\s+(?:[a-z]+\s+){0,2}subscri(?:ber|ption)s?\b/gi;
const BROADBAND_TERM_RE = /\bbroadband\s+(?:[a-z]+\s+){0,2}subscri(?:ber|ption)s?\b/gi;

const FIGURE_MN_RE = /(\d[\d,]*(?:\.\d+)?)\s*(?:millions?|mn)\b/gi;

interface Span {
  start: number;
  end: number;
}

function spanDist(a: Span, b: Span): number {
  if (a.end <= b.start) return b.start - a.end;
  if (b.end <= a.start) return a.start - b.end;
  return 0;
}

interface FigureCand {
  raw: string;
  value: number;
  start: number;
  end: number;
  series: "wireless" | "broadband";
  afterFrom: boolean;
  binding: PeriodMention | null;
}

interface SeriesPick {
  value: number;
  binding: PeriodMention | null;
  start: number;
}

interface TraiSentenceParse {
  wireless: SeriesPick | null;
  broadband: SeriesPick | null;
  period: { year: number; month: number } | null;
}

function parseTraiSentence(sentence: string): TraiSentenceParse | null {
  const kws = [
    ...[...sentence.matchAll(WIRELESS_TERM_RE)].map((m) => ({
      series: "wireless" as const,
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    })),
    ...[...sentence.matchAll(BROADBAND_TERM_RE)].map((m) => ({
      series: "broadband" as const,
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    })),
  ].sort((a, b) => a.start - b.start);
  if (!kws.length) return null;
  const mentions = periodMentionsIn(sentence);
  const cands: FigureCand[] = [];
  for (const f of sentence.matchAll(FIGURE_MN_RE)) {
    const raw = f[1] ?? "";
    const value = Number(raw.replace(/,/g, ""));
    if (!raw || !Number.isFinite(value)) continue;
    const start = f.index ?? 0;
    const numEnd = start + raw.length;

    let series: "wireless" | "broadband" | null = null;
    let bestDist = Infinity;
    for (const kw of kws) {
      const d = spanDist({ start, end: numEnd }, kw);
      if (d < bestDist) {
        bestDist = d;
        series = kw.series;
      }
    }
    if (!series) continue;
    const band = series === "wireless" ? WIRELESS_BAND : BROADBAND_BAND;
    if (value < band[0] || value > band[1]) continue;

    const afterFrom = /\bfrom\s*$/i.test(sentence.slice(Math.max(0, start - 12), start));

    let binding: PeriodMention | null = null;
    let bindDist = Infinity;
    for (const pm of mentions) {
      const d = spanDist({ start, end: numEnd }, pm);
      if (d < bindDist) {
        bindDist = d;
        binding = pm;
      }
    }
    cands.push({ raw, value, start, end: numEnd, series, afterFrom, binding });
  }
  const pick = (series: "wireless" | "broadband"): SeriesPick | null => {
    const mine = cands.filter((c) => c.series === series);
    if (!mine.length) return null;
    let best = mine[0]!;
    for (const c of mine) {

      if (c.afterFrom !== best.afterFrom) {
        if (!c.afterFrom) best = c;
        continue;
      }
      const ck = c.binding ? c.binding.year * 12 + c.binding.month : -Infinity;
      const bk = best.binding ? best.binding.year * 12 + best.binding.month : -Infinity;
      if (ck !== bk) {
        if (ck > bk) best = c;
        continue;
      }
      if (c.start > best.start) best = c;
    }

    const digits = best.raw.replace(/,/g, "");
    if (!digits || !sentence.replace(/,/g, "").includes(digits)) return null;
    return {
      value: best.value,
      binding: best.binding ? { year: best.binding.year, month: best.binding.month, start: 0, end: 0 } : null,
      start: best.start,
    };
  };
  const wireless = pick("wireless");
  const broadband = pick("broadband");
  const chosen = [wireless, broadband].filter((p): p is SeriesPick => p !== null).sort((a, b) => a.start - b.start);
  const firstBound = chosen.find((c) => c.binding !== null);
  return { wireless, broadband, period: firstBound?.binding ?? null };
}

export function parseTraiPressRelease(html: string): TraiSubsRow | null {
  try {
    if (!html || typeof html !== "string") return null;
    const text = visibleText(html, decodeEntities);
    if (!text) return null;
    let wireless: number | null = null;
    let broadband: number | null = null;
    let period: { year: number; month: number } | null = null;
    for (const sentence of sentencesOf(text)) {
      const p = parseTraiSentence(sentence);
      if (!p) continue;
      if (wireless === null && p.wireless !== null) wireless = p.wireless.value;
      if (broadband === null && p.broadband !== null) broadband = p.broadband.value;
      if (!period && p.period) period = p.period;
      if (wireless !== null && broadband !== null && period) break;
    }
    if (wireless === null && broadband === null) return null;
    if (!period) return null;
    return {
      periodLabel: monthLabel(period.year, period.month),
      wirelessMn: wireless,
      broadbandMn: broadband,
      sourceUrl: null,
    };
  } catch {
    return null;
  }
}

function figureInCell(cell: string): number | null {
  if (typeof cell !== "string") return null;
  let s = cell.trim();
  if (!s) return null;
  let neg = false;
  if (/^\([^)]*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1).trim();
  } else if (/^\(\s*[-−]\s*\)/.test(s)) {
    neg = true;
    s = s.replace(/^\(\s*[-−]\s*\)/, "").trim();
  }
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s.replace(/^\s*(?:₹|rs\.?|inr)\s*/i, "");
    if (/^[-−]/.test(s)) {
      neg = !neg;
      s = s.replace(/^\s*[-−]\s*/, "");
    }
    if (s === before) break;
  }
  s = s
    .replace(/\s*(?:millions?|mn|crores?|cr)\s*$/i, "")
    .trim();
  if (!/^\d[\d,]*(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

function periodOfCell(rawCell: string): { year: number; month: number } | null {
  const t = rawCell
    .trim()
    .replace(/\s*[(]?[Pp*#][)]?\s*$/, "")
    .trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return okYearMonth(Number(m[1]), Number(m[2]));
  m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return okYearMonth(Number(m[1]), Number(m[2]));
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return okYearMonth(Number(m[3]), Number(m[2]));
  m = t.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return okYearMonth(Number(m[2]), Number(m[1]));
  m = t.match(/^([a-z]{3,9})[-/ ']?(\d{2})$/i);
  if (m) {
    const mo = MONTH_INDEX[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(2000 + Number(m[2]), mo) : null;
  }
  m = t.match(/^([a-z]{3,9})[-/ ']+(\d{4})$/i);
  if (m) {
    const mo = MONTH_INDEX[m[1]!.toLowerCase()];
    return mo !== undefined ? okYearMonth(Number(m[2]), mo) : null;
  }
  m = t.match(/^Q\s*([1-4])\s*(?:FY|F\.Y\.)\s*'?\s*(\d{2,4})$/i);
  if (m) return quarterEndOf(Number(m[1]), Number(m[2]));
  return null;
}

function rowLabelOf(cells: string[]): string | null {
  for (const c of cells) {
    const t = c.trim();
    if (!t) continue;
    if (figureInCell(t) !== null) continue;
    return t;
  }
  return null;
}

export function parseTraiIndicatorSheet(rows: string[][], sourceYear: number, sourceQuarter: number): TraiSubsRow[] {
  try {
    if (!Array.isArray(rows)) return [];
    const grid = rows.map((r) =>
      Array.isArray(r) ? r.map((c) => (typeof c === "string" ? c : c == null ? "" : String(c))) : [],
    );

    const colPeriods = new Map<number, { year: number; month: number }>();
    for (const cells of grid) {
      for (let c = 0; c < cells.length; c++) {
        if (colPeriods.has(c)) continue;
        const p = periodOfCell(cells[c]!);
        if (p) colPeriods.set(c, p);
      }
    }
    const dated = colPeriods.size > 0;
    const fallbackLabel = sourceQuarterLabel(sourceYear, sourceQuarter);

    const wirelessT1: string[][] = [];
    const wirelessT2: string[][] = [];
    const broadbandRows: string[][] = [];
    for (const cells of grid) {
      const label = rowLabelOf(cells);
      if (!label) continue;
      if (periodOfCell(label)) continue;
      const low = label.toLowerCase();
      if (/teledensity|density|\barpu\b|\bmbps\b|\bkbps\b|speed|tariff/.test(low)) continue;
      const hasSub = /subscri/.test(low);
      const saysWireless = /wireless/.test(low);
      const saysWireline = /wireline/.test(low);
      const combo = /wireline\s*(?:\+|&|and)\s*wireless|wireless\s*(?:\+|&|and)\s*wireline/.test(low);
      if (/broadband/.test(low) && (hasSub || /^(?:total\s+)?broadband\b/.test(low))) {
        broadbandRows.push(cells);
      } else if (saysWireless && !saysWireline && (hasSub || /^(?:total\s+)?wireless\b/.test(low))) {
        wirelessT1.push(cells);
      } else if (combo) {
        wirelessT2.push(cells);
      }
    }

    const wirelessByPeriod = new Map<string, number>();
    const broadbandByPeriod = new Map<string, number>();
    const fill = (target: Map<string, number>, rowCells: string[], band: [number, number]): void => {
      if (dated) {
        for (const [c, p] of colPeriods) {
          const n = figureInCell(rowCells[c] ?? "");
          if (n === null || n < band[0] || n > band[1]) continue;
          const lbl = monthLabel(p.year, p.month);
          if (!target.has(lbl)) target.set(lbl, n);
        }
      } else if (fallbackLabel) {
        for (const cell of rowCells) {
          const n = figureInCell(cell);
          if (n === null || n < band[0] || n > band[1]) continue;
          if (!target.has(fallbackLabel)) target.set(fallbackLabel, n);
          break;
        }
      }
    };
    for (const cells of wirelessT1) fill(wirelessByPeriod, cells, WIRELESS_BAND);
    for (const cells of wirelessT2) fill(wirelessByPeriod, cells, WIRELESS_BAND);
    for (const cells of broadbandRows) fill(broadbandByPeriod, cells, BROADBAND_BAND);
    const labels = new Set([...wirelessByPeriod.keys(), ...broadbandByPeriod.keys()]);
    if (!labels.size) return [];
    return [...labels].sort().map((lbl) => ({
      periodLabel: lbl,
      wirelessMn: wirelessByPeriod.get(lbl) ?? null,
      broadbandMn: broadbandByPeriod.get(lbl) ?? null,
      sourceUrl: null,
    }));
  } catch {
    return [];
  }
}

export interface TraiSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

function absoluteTrai(href: string): string | null {
  try {
    let h = href.trim();
    if (/^[\w.-]*trai\.gov\.in\//i.test(h)) h = `https://${h}`;
    const u = new URL(h, TRAI_BASE);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host !== "trai.gov.in" && !host.endsWith(".trai.gov.in")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

interface TrxLink {
  url: string;
  dateKey: string | null;
  endYear: number | null;
  endMonth: number | null;
  pos: number;
}

function harvestLinks(
  html: string,
  qualify: (href: string, anchorText: string) => boolean,
): Array<{ href: string; anchorText: string; pos: number }> {
  const out: Array<{ href: string; anchorText: string; pos: number }> = [];
  const seen = new Set<string>();
  const add = (rawHref: string, anchorText: string): void => {
    const href = decodeEntities(rawHref).trim();
    if (!href || href.startsWith("#") || /^(?:javascript|mailto|tel):/i.test(href)) return;
    if (!qualify(href, anchorText)) return;
    if (seen.has(href)) return;
    seen.add(href);
    out.push({ href, anchorText, pos: out.length });
  };
  let m: RegExpExecArray | null;
  const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  while ((m = aRe.exec(html)) !== null) {
    const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
    if (href) add(href, textOf(m[2] ?? ""));
  }

  const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
  while ((m = bareRe.exec(html)) !== null) add(m[1]!, "");
  return out;
}

function collectSubscriberReleaseLinks(html: string): TrxLink[] {
  const harvested = harvestLinks(html, (href, anchorText) => {
    if (/\.(?:pdf|xlsx?|docx?|zip|csv)(?=[?#&]|$)/i.test(href)) return false;
    return /subscri|telecom|wireless|broadband|telephone|indicator/i.test(`${href} ${anchorText}`);
  });
  const out: TrxLink[] = [];
  const seen = new Set<string>();
  for (const h of harvested) {
    const abs = absoluteTrai(h.href);
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    const dateKey = bestDateKeyIn(`${h.href} ${h.anchorText}`);
    out.push({
      url: abs,
      dateKey,
      endYear: dateKey ? Number(dateKey.slice(0, 4)) : null,
      endMonth: dateKey ? Number(dateKey.slice(5, 7)) : null,
      pos: out.length,
    });
  }
  const dated = out.filter((l) => l.dateKey !== null);
  const undated = out.filter((l) => l.dateKey === null);
  dated.sort((a, b) => (a.dateKey! < b.dateKey! ? 1 : a.dateKey! > b.dateKey! ? -1 : a.pos - b.pos));
  return [...dated, ...undated];
}

function collectIndicatorXlsxLinks(html: string): TrxLink[] {
  const harvested = harvestLinks(html, (href, anchorText) => {
    if (!/\.xlsx?(?=[?#&]|$)/i.test(href)) return false;
    return /indicator|subscri|telecom|performance|wireless|broadband/i.test(`${href} ${anchorText}`);
  });
  const out: TrxLink[] = [];
  const seen = new Set<string>();
  for (const h of harvested) {
    const abs = absoluteTrai(h.href);
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    const dateKey = bestDateKeyIn(`${h.href} ${h.anchorText}`);
    out.push({
      url: abs,
      dateKey,
      endYear: dateKey ? Number(dateKey.slice(0, 4)) : null,
      endMonth: dateKey ? Number(dateKey.slice(5, 7)) : null,
      pos: out.length,
    });
  }
  return rankXlsxLinks(out);
}

function rankXlsxLinks(links: TrxLink[]): TrxLink[] {
  const dated = links.filter((l) => l.dateKey !== null);
  const undated = links.filter((l) => l.dateKey === null);
  dated.sort((a, b) => (a.dateKey! < b.dateKey! ? 1 : a.dateKey! > b.dateKey! ? -1 : a.pos - b.pos));
  return [...dated, ...undated];
}

function mergeXlsxLinks(a: TrxLink[], b: TrxLink[]): TrxLink[] {
  const seen = new Set<string>();
  const out: TrxLink[] = [];
  for (const l of [...a, ...b]) {
    if (seen.has(l.url)) continue;
    seen.add(l.url);
    out.push(l);
  }
  return rankXlsxLinks(out);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface CollectedRow {
  row: TraiSubsRow;
  origin: string;
}

async function syncTraiSubsUncached(): Promise<TraiSyncResult> {
  let fetches = 0;
  let anyServed = false;
  const origins: string[] = [];
  const collected: CollectedRow[] = [];

  const get = async (
    url: string,
    read: "text" | "bytes",
  ): Promise<{ status: number; ok: boolean; text: string; bytes: ArrayBuffer } | null> => {
    if (fetches >= MAX_FETCHES) return null;
    if (fetches > 0) await sleep(GAP_MS);
    fetches += 1;
    const res = await httpGet(url, read);
    if (res && res.ok) anyServed = true;
    return res;
  };

  let xlsxLinks: TrxLink[] = [];
  let releaseUrl: string | null = null;
  const listing = await get(TRAI_PRESS_URL, "text");
  if (listing && listing.ok) {
    const releases = collectSubscriberReleaseLinks(listing.text);
    xlsxLinks = collectIndicatorXlsxLinks(listing.text);
    if (releases.length) releaseUrl = releases[0]!.url;
    else origins.push("press listing carried no dated subscriber/indicator release links");
  } else {
    origins.push(`press-release listing did not serve (HTTP ${listing?.status ?? "network"})`);
  }

  let spentReleaseFetch = false;
  if (releaseUrl) {
    spentReleaseFetch = true;
    const rel = await get(releaseUrl, "text");
    if (rel && rel.ok) {
      const row = parseTraiPressRelease(rel.text);
      if (row) {
        collected.push({ row: { ...row, sourceUrl: releaseUrl }, origin: "monthly press release" });
        origins.push(`press release → ${row.periodLabel}`);
      } else {
        origins.push(`press release carried no parseable wireless/broadband figure sentences`);

        xlsxLinks = mergeXlsxLinks(collectIndicatorXlsxLinks(rel.text), xlsxLinks);
      }
    } else {
      origins.push(`press release page did not serve (HTTP ${rel?.status ?? "network"})`);
    }
  }

  if (!collected.length) {
    if (!xlsxLinks.length && !spentReleaseFetch) {

      const docs = await get(TRAI_DOCS_URL, "text");
      if (docs && docs.ok) {
        xlsxLinks = collectIndicatorXlsxLinks(docs.text);
        if (!xlsxLinks.length) origins.push("documents listing carried no performance-indicator XLS(X) links");
      } else {
        origins.push(`documents listing did not serve (HTTP ${docs?.status ?? "network"})`);
      }
    }
    const newest = xlsxLinks[0] ?? null;
    if (newest) {
      const file = await get(newest.url, "bytes");
      if (file && file.ok) {
        if (isLegacyXls(file.bytes)) {
          origins.push(
            `${newest.url}: the legacy .xls binary — exceljs serves XLSX only, skipped (never a guessed figure)`,
          );
        } else {
          const grid = await workbookGrid(file.bytes);

          const quarter = newest.endMonth !== null ? MONTH_TO_QUARTER[newest.endMonth] ?? Number.NaN : Number.NaN;
          const rows = grid ? parseTraiIndicatorSheet(grid, newest.endYear ?? Number.NaN, quarter) : [];
          if (rows.length) {
            for (const r of rows) {
              collected.push({ row: { ...r, sourceUrl: newest.url }, origin: "performance-indicators workbook" });
            }
            origins.push(`workbook → ${rows.map((r) => r.periodLabel).join(", ")}`);
          } else {
            origins.push(`${newest.url}: no wireless/broadband subscriber rows parsed from the workbook grid`);
          }
        }
      } else {
        origins.push(`${newest.url} did not serve (HTTP ${file?.status ?? "network"})`);
      }
    } else if (spentReleaseFetch) {
      origins.push(
        "no performance-indicator XLS(X) link on the press listing or the release page (the /documents entry would exceed the 3-fetch budget)",
      );
    }
  }

  if (!collected.length) {
    return {
      ok: false,
      note: anyServed
        ? `no TRAI subscriber figures parsed (${origins.join("; ")})`
        : ALL_FAIL_NOTE,
      rowsWritten: 0,
    };
  }

  const seriesRows: RegulatorSeriesRow[] = [];
  const seen = new Set<string>();
  for (const { row, origin } of collected) {
    if (row.wirelessMn !== null) {
      const key = `WIRELESS_SUBS_MN|${row.periodLabel}`;
      if (!seen.has(key)) {
        seen.add(key);
        seriesRows.push({
          regulator: "TRAI",
          metricKey: "WIRELESS_SUBS_MN",
          periodLabel: row.periodLabel,
          value: row.wirelessMn,
          unit: "Mn",
          band: WIRELESS_BAND,
          sourceUrl: row.sourceUrl,
          sourceName: SOURCE_NAME,
          note: `TRAI wireless subscribers, Mn (${origin})`,
        });
      }
    }
    if (row.broadbandMn !== null) {
      const key = `BROADBAND_SUBS_MN|${row.periodLabel}`;
      if (!seen.has(key)) {
        seen.add(key);
        seriesRows.push({
          regulator: "TRAI",
          metricKey: "BROADBAND_SUBS_MN",
          periodLabel: row.periodLabel,
          value: row.broadbandMn,
          unit: "Mn",
          band: BROADBAND_BAND,
          sourceUrl: row.sourceUrl,
          sourceName: SOURCE_NAME,
          note: `TRAI broadband subscribers, Mn (${origin})`,
        });
      }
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
  const periods = [...new Set(collected.map((c) => c.row.periodLabel))].sort();
  return {
    ok: true,
    note: `TRAI telecom subscribers, ${periods.join(", ")}: ${res.written} written, ${res.rejected.length} rejected (${origins.join("; ")})`,
    rowsWritten: res.written,
    rejected: res.rejected.length,
  };
}

const TRAI_CACHE_MS = 5 * 60_000;
const TRAI_GLOBAL = globalThis as typeof globalThis & {
  __ccTraiSubs?: { at: number; result: TraiSyncResult | null; inFlight: Promise<TraiSyncResult> | null };
};

export async function syncTraiSubs(): Promise<TraiSyncResult> {
  const g = (TRAI_GLOBAL.__ccTraiSubs ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < TRAI_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<TraiSyncResult> => {
    try {
      return await syncTraiSubsUncached();
    } catch (err) {
      return {
        ok: false,
        note: `trai subs sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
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
