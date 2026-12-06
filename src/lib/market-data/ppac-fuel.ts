import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { decodeEntities, istDateKeyFrom, normalizeNumericDate } from "./official-parse-helpers";
import { httpFetch, readBodyBounded, readBodyBoundedAsBytes } from "./http";

export { istDateKeyFrom };

const PPAC_LANDING_URL = "https://ppac.gov.in/daily-price-revision";

const PPAC_METRO_PAGE_URL =
  "https://ppac.gov.in/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-in-metro-cities-since-16-6-2017";
const PPAC_PDF_MAX_DATES = 60;

const RSP_LINK_MARKER = "/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg";
const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const MAX_RSP_CANDIDATES = 2;

const MIN_ROWS_FOR_USE = 4;

const PRICE_BAND: [number, number] = [40, 150];
const METRO_CITIES = ["Delhi", "Mumbai", "Chennai", "Kolkata"] as const;

export interface PpacPriceRow {
  city: string;
  fuel: "PETROL" | "DIESEL";
  pricePerLitre: number;
  dateKey: string;
}

function textOf(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const CITY_WORD = new RegExp(`\\b(${METRO_CITIES.map((c) => c.toLowerCase()).join("|")})\\b`, "i");

function metroCityOf(text: string): string | null {
  const hit = text.match(CITY_WORD)?.[1]?.toLowerCase();
  if (!hit) return null;
  for (const c of METRO_CITIES) if (c.toLowerCase() === hit) return c;
  return null;
}

function fuelLabelOf(text: string): "PETROL" | "DIESEL" | null {
  const p = /\bpetrol\b/i.test(text);
  const d = /\bdiesel\b/i.test(text);
  return p && !d ? "PETROL" : d && !p ? "DIESEL" : null;
}

function priceIn(text: string): number | null {
  const m = text.replace(/,/g, "").match(/(?:^|[^\d.])(\d{1,3}\.\d{1,3})(?![\d.])/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= PRICE_BAND[0] && n <= PRICE_BAND[1] ? n : null;
}

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function normalizeTextualDate(raw: string): string | null {
  const m = raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
  if (!m) return null;
  const mm = MONTHS[m[2]!.toLowerCase()];
  const dd = Number(m[1]);
  const yyyy = Number(m[3]);
  if (!mm || dd < 1 || dd > 31 || yyyy < 2000 || yyyy > 2100) return null;
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function firstDateKeyIn(text: string): string | null {
  if (!text) return null;
  const num = text.match(/\b(\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4})\b/);
  if (num) {
    const d = normalizeNumericDate(num[1]!);
    if (d) return d;
  }
  const txt = text.match(
    /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/i,
  );
  if (txt) {
    const d = normalizeTextualDate(txt[0]);
    if (d) return d;
  }
  return null;
}

function newestOf(dates: string[]): string | null {
  return dates.length ? dates.reduce((a, b) => (a >= b ? a : b)) : null;
}

function wefDatesIn(text: string): string[] {
  const out: string[] = [];
  const re = /\bw\.?e\.?f\.?|with\s+effect\s+from/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const tail = text.slice(m.index + m[0].length, m.index + m[0].length + 80);
    const d = firstDateKeyIn(decodeEntities(tail));
    if (d) out.push(d);
  }
  return out;
}

function titleAndHeadingText(html: string): string[] {
  const out: string[] = [];
  const re = /<(title|h[1-3])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.push(textOf(m[2] ?? ""));
  return out;
}

function effectiveDateKeyFromHtml(html: string): string | null {
  const own = titleAndHeadingText(html);
  for (const block of own) {
    const d = newestOf(wefDatesIn(block));
    if (d) return d;
  }
  const anywhere = newestOf(wefDatesIn(decodeEntities(html)));
  if (anywhere) return anywhere;
  for (const block of own) {
    const d = firstDateKeyIn(block);
    if (d) return d;
  }
  let newestHref: string | null = null;
  const hrefRe = /href\s*=\s*["']([^"']*)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(html)) !== null) {
    if (!m[1]!.includes(RSP_LINK_MARKER)) continue;
    const d = firstDateKeyIn(decodeEntities(m[1]!));
    if (d && (!newestHref || d > newestHref)) newestHref = d;
  }
  return newestHref;
}

function rowCells(tr: string): string[] {
  return (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]\s*>/gi) ?? []).map(textOf);
}

function parseTableVariant(html: string, dateKey: string): PpacPriceRow[] {
  const rows: PpacPriceRow[] = [];
  const tables = html.match(/<table[^>]*>[\s\S]*?<\/table\s*>/gi) ?? [];
  for (const table of tables) {
    const trs = table.match(/<tr[^>]*>[\s\S]*?<\/tr\s*>/gi) ?? [];

    let petrolCol = -1;
    let dieselCol = -1;
    for (const tr of trs) {
      const cells = rowCells(tr);
      petrolCol = cells.findIndex((c) => /\bpetrol\b/i.test(c));
      dieselCol = cells.findIndex((c) => /\bdiesel\b/i.test(c));
      if (petrolCol >= 0 && dieselCol >= 0 && petrolCol !== dieselCol) break;
      petrolCol = -1;
      dieselCol = -1;
    }
    if (petrolCol < 0 || dieselCol < 0) continue;

    for (const tr of trs) {
      const cells = rowCells(tr);
      let city: string | null = null;
      for (let i = 0; i < cells.length; i++) {
        if (i === petrolCol || i === dieselCol) continue;
        const c = metroCityOf(cells[i]!);
        if (c) {
          city = c;
          break;
        }
      }
      if (!city) continue;
      const petrol = priceIn(cells[petrolCol] ?? "");
      const diesel = priceIn(cells[dieselCol] ?? "");
      if (petrol !== null) rows.push({ city, fuel: "PETROL", pricePerLitre: petrol, dateKey });
      if (diesel !== null) rows.push({ city, fuel: "DIESEL", pricePerLitre: diesel, dateKey });
    }
  }
  return rows;
}

function priceNearLabel(tokens: string[], i: number, fuel: "PETROL" | "DIESEL"): number | null {
  const tok = tokens[i]!;
  const at = tok.toLowerCase().indexOf(fuel.toLowerCase());
  if (at >= 0) {
    const same = priceIn(tok.slice(at));
    if (same !== null) return same;
  }
  for (let j = i + 1; j <= Math.min(i + 2, tokens.length - 1); j++) {
    const t = tokens[j]!;
    if (metroCityOf(t) || fuelLabelOf(t)) break;
    const v = priceIn(t);
    if (v !== null) return v;
  }
  return null;
}

function parseCardVariant(html: string, dateKey: string): PpacPriceRow[] {
  const rows: PpacPriceRow[] = [];
  const body = html
    .replace(/<script[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<noscript[^>]*>[\s\S]*?<\/noscript\s*>/gi, " ")
    .replace(/<head[^>]*>[\s\S]*?<\/head\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const tokens = body
    .replace(/<[^>]+>/g, "\u0001")
    .split("\u0001")
    .map((t) => decodeEntities(t).replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 0);
  let currentCity: string | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const city = metroCityOf(tok);
    if (city) currentCity = metroCityOf(tokens[i + 1] ?? "") ? null : city;
    const fuel = fuelLabelOf(tok);
    if (!fuel || !currentCity) continue;
    const price = priceNearLabel(tokens, i, fuel);
    if (price !== null) rows.push({ city: currentCity, fuel, pricePerLitre: price, dateKey });
  }
  return rows;
}

export function parsePpacPriceTable(html: string): PpacPriceRow[] {
  try {
    if (!html || typeof html !== "string") return [];
    const dateKey = effectiveDateKeyFromHtml(html) ?? istDateKeyFrom(Date.now());
    const tableRows = parseTableVariant(html, dateKey);
    const cardRows = parseCardVariant(html, dateKey);
    if (!tableRows.length && !cardRows.length) return [];

    const byKey = new Map<string, PpacPriceRow>();
    for (const r of [...tableRows, ...cardRows]) {
      const key = `${r.city}|${r.fuel}`;
      if (!byKey.has(key)) byKey.set(key, r);
    }
    return [...byKey.values()];
  } catch {
    return [];
  }
}

interface RspLink {
  href: string;
  dateKey: string | null;
  pos: number;
}

function collectRspLinks(html: string): RspLink[] {
  const out: RspLink[] = [];
  const seen = new Set<string>();
  const add = (rawHref: string, anchorMarkup: string): void => {
    const href = rawHref.trim();
    if (!href.includes(RSP_LINK_MARKER)) return;
    if (seen.has(href)) return;
    seen.add(href);
    const dates = [firstDateKeyIn(href), firstDateKeyIn(textOf(anchorMarkup))].filter(
      (d): d is string => d !== null,
    );
    out.push({ href, dateKey: newestOf(dates), pos: out.length });
  };
  let m: RegExpExecArray | null;
  const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  while ((m = aRe.exec(html)) !== null) {
    const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
    if (href) add(decodeEntities(href), m[2] ?? "");
  }

  const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
  while ((m = bareRe.exec(html)) !== null) add(decodeEntities(m[1]!), "");
  const dated = out.filter((l) => l.dateKey !== null);
  const undated = out.filter((l) => l.dateKey === null);
  dated.sort((a, b) => (a.dateKey! < b.dateKey! ? 1 : a.dateKey! > b.dateKey! ? -1 : a.pos - b.pos));
  return [...dated, ...undated];
}

export function parsePpacPdfText(text: string): PpacPriceRow[] {
  const rows: PpacPriceRow[] = [];
  const METROS = ["DELHI", "MUMBAI", "CHENNAI", "KOLKATA"] as const;
  const MON: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
  };
  for (const line of text.split(/\r?\n/)) {

    const mA = line.match(/^(\d{2})-([A-Za-z]{3,4})-(\d{2,4})\s+/);
    let dd = "", mm = "", yy = "";
    if (mA) {
      dd = mA[1]!;
      mm = MON[mA[2]!.toLowerCase()] ?? "";
      yy = mA[3]!.length === 2 ? `20${mA[3]}` : mA[3]!;
    } else {

      const mB = line.match(/^(\d{2})[-./](\d{2})[-./](\d{4})\s+/);
      if (!mB) continue;
      dd = mB[1]!; mm = mB[2]!; yy = mB[3]!;
    }
    if (!mm) continue;

    const rest = line.replace(/^\s*\d{2}[-./][A-Za-z0-9]{2,4}[-./]\d{2,4}\s+/, "");
    const nums = rest.match(/\b\d{2,3}\.\d{1,2}\b/g);
    if (!nums || nums.length < 8) continue;
    const petrol = nums.slice(0, 4).map(Number);
    const diesel = nums.slice(nums.length - 4).map(Number);
    const dateKey = `${yy}-${mm}-${dd}`;
    for (let i = 0; i < 4; i += 1) {
      if (petrol[i]! >= 40 && petrol[i]! <= 150) {
        rows.push({ city: METROS[i]!, fuel: "PETROL", pricePerLitre: petrol[i]!, dateKey });
      }
      if (diesel[i]! >= 40 && diesel[i]! <= 150) {
        rows.push({ city: METROS[i]!, fuel: "DIESEL", pricePerLitre: diesel[i]!, dateKey });
      }
    }
  }
  return rows;
}

export function pickLatestRspLink(html: string): string | null {
  try {
    if (!html || typeof html !== "string") return null;
    return collectRspLinks(html)[0]?.href ?? null;
  } catch {
    return null;
  }
}

export interface PpacSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

async function fetchPage(url: string): Promise<{ html: string; finalUrl: string } | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*" },
    });
    if (!res.ok) return null;
    return { html: await readBodyBounded(res, TIMEOUT_MS), finalUrl: res.url || url };
  } catch {
    return null;
  }
}

function absolute(href: string): string {
  try {
    return new URL(href, "https://ppac.gov.in/").toString();
  } catch {
    return href;
  }
}

async function syncPpacFuelPricesUncached(): Promise<PpacSyncResult> {

  const landing = await fetchPage(PPAC_LANDING_URL);
  if (!landing) {
    return { ok: false, note: `landing page unreachable (${PPAC_LANDING_URL})`, rowsWritten: 0 };
  }

  let rows: PpacPriceRow[] = parsePpacPriceTable(landing.html);
  let sourceUrl = landing.finalUrl;
  let origin = "inline block on the landing page";

  if (rows.length < MIN_ROWS_FOR_USE) {
    rows = [];
    const candidates = collectRspLinks(landing.html)
      .slice(0, MAX_RSP_CANDIDATES)
      .map((l) => absolute(l.href));
    for (const url of candidates) {
      const page = await fetchPage(url);
      if (!page) continue;
      const parsed = parsePpacPriceTable(page.html);
      if (parsed.length >= MIN_ROWS_FOR_USE) {
        rows = parsed;
        sourceUrl = page.finalUrl;
        origin = "RSP page linked from the landing page";
        break;
      }
    }
    if (rows.length < MIN_ROWS_FOR_USE) {

      const pdfAttempt = await tryPpacMetroPdfLeg();
      if (pdfAttempt) return pdfAttempt;
      return {
        ok: false,
        note:
          candidates.length === 0
            ? "landing page served no four-metro prices inline and no /retail-selling-price…/ links"
            : `no four-metro petrol/diesel table on the landing page or its ${candidates.length} newest RSP pages${await pdftotextAvailable() ? "" : " (the metro-history PDF leg needs the system pdftotext binary — not found)"}`,
        rowsWritten: 0,
      };
    }
  }

  const byMetric = new Map<string, PpacPriceRow>();
  for (const r of rows) byMetric.set(`${r.fuel}_${r.city.toUpperCase()}`, r);
  const seriesRows: RegulatorSeriesRow[] = [...byMetric.entries()].map(([metricKey, r]) => ({
    regulator: "PPAC",
    metricKey,
    periodLabel: r.dateKey,
    value: r.pricePerLitre,
    unit: "₹/L",
    band: PRICE_BAND,
    sourceUrl,
    sourceName: "ppac.gov.in",
    note: `four-metro OMC retail selling price effective ${r.dateKey} (${origin})`,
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
    note: `PPAC four-metro pump prices from ${origin} (${sourceUrl}): ${res.written} written, ${res.rejected.length} rejected`,
    rowsWritten: res.written,
    rejected: res.rejected.length,
  };
}

const PPAC_CACHE_MS = 5 * 60_000;
const PPAC_GLOBAL = globalThis as typeof globalThis & {
  __ccPpacFuel?: { at: number; result: PpacSyncResult | null; inFlight: Promise<PpacSyncResult> | null };
};

async function pdftotextAvailable(): Promise<boolean> {
  try {
    const proc = Bun.spawn(["pdftotext", "-v"], { stdout: "ignore", stderr: "ignore" });
    const code = await proc.exited;
    return code === 0 || code === 99;
  } catch {
    return false;
  }
}

async function tryPpacMetroPdfLeg(): Promise<PpacSyncResult | null> {
  try {
    const page = await fetchPage(PPAC_METRO_PAGE_URL);
    if (!page) return null;
    const pdfMatch = page.html.match(/href="([^"]*DailyPriceMSHSD_Metro[^"]*\.pdf[^"]*)"/i);
    if (!pdfMatch) return null;
    const pdfUrl = absolute(pdfMatch[1]!.replace(/&amp;/g, "&"));

    const res = await httpFetch(pdfUrl, { timeoutMs: 25_000, headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const pdfBytes = await readBodyBoundedAsBytes(res, 25_000);
    if (!(await pdftotextAvailable())) return null;
    const proc = Bun.spawn(["pdftotext", "-layout", "-", "-"], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    proc.stdin.write(new Uint8Array(pdfBytes));
    await proc.stdin.end();
    const text = await new Response(proc.stdout).text();
    const code = await proc.exited;
    if (code !== 0 || !text) return null;
    const rows = parsePpacPdfText(text).slice(0, PPAC_PDF_MAX_DATES * 8);
    if (rows.length === 0) return null;

    const dates: string[] = [];
    for (const r of rows) if (!dates.includes(r.dateKey)) dates.push(r.dateKey);
    const keep = new Set(dates.slice(0, PPAC_PDF_MAX_DATES));
    const series = rows
      .filter((r) => keep.has(r.dateKey))
      .map((r): RegulatorSeriesRow => ({
        regulator: "PPAC",
        metricKey: `${r.fuel}_${r.city}`,
        periodLabel: r.dateKey,
        value: r.pricePerLitre,
        unit: "\u20B9/L",
        band: [40, 150],
        sourceUrl: pdfUrl,
        sourceName: "ppac.gov.in",
        note: "the metro-cities price PDF (the official daily history)",
      }));
    const up = await upsertRegulatorSeries(series);
    return {
      ok: up.written > 0,
      note:
        up.written > 0
          ? `the metro-history PDF leg: ${up.written} price row(s) across the newest ${keep.size} day(s) (${[...keep][0]} → ${[...keep][Math.min(keep.size - 1, PPAC_PDF_MAX_DATES - 1)]})`
          : `the metro-history PDF leg wrote nothing (${up.rejected.slice(0, 3).map((x) => x.reason).join("; ") || "no usable rows"})`,
      rowsWritten: up.written,
      rejected: up.rejected.length,
    };
  } catch {
    return null;
  }
}

export async function syncPpacFuelPrices(): Promise<PpacSyncResult> {
  const g = (PPAC_GLOBAL.__ccPpacFuel ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < PPAC_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<PpacSyncResult> => {
    try {
      return await syncPpacFuelPricesUncached();
    } catch (err) {
      return {
        ok: false,
        note: `ppac fuel sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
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
