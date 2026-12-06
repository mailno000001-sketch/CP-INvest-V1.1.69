import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { decodeEntities, istDateKeyFrom, normObj } from "./official-parse-helpers";
import { httpFetch, readBodyBounded } from "./http";

export { istDateKeyFrom };

const CEA_LADDER = [
  { url: "https://cea.nic.in/dashboard/", label: "dashboard" },
  { url: "https://cea.nic.in/ftp/daily_report/", label: "documented daily-report path" },
  { url: "https://cea.nic.in/", label: "homepage" },
] as const;

const MAX_FETCHES = 3;
const TIMEOUT_MS = 12_000;

const GAP_MS = 2_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const DEMAND_BAND: [number, number] = [500, 8000];

const CEA_BLOCKED_NOTE =
  "CEA daily-report endpoints did not serve from this datacenter (root 200, dashboard 404) — documented ladder; runs on the owner's machine";

export interface CeaPowerRow {
  dateKey: string;
  demandMu: number;
  sourceUrl: string | null;
}

function textOf(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function normLabel(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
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

const ISO_DATE_SCAN = /(^|[^\d])(\d{4}-\d{1,2}-\d{1,2})(?!\d)/g;
const NUM_DATE_SCAN = /(^|[^\d])(\d{1,2}[.\-/_]\d{1,2}[.\-/_]\d{4})(?!\d)/g;
const TXT_DATE_SCAN =
  /(^|[^\d])(\d{1,2}(?:st|nd|rd|th)?[\s_]+(?:january|february|march|april|may|june|july|august|september|october|november|december)[\s_]+\d{4})(?!\d)/gi;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function validYyyyMmDd(yyyy: number, mm: number, dd: number): string | null {
  if (yyyy < 2000 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return `${yyyy}-${pad2(mm)}-${pad2(dd)}`;
}

function normalizeNumericDate(raw: string): string | null {
  const m = raw.match(/^(\d{1,2})[.\-/_](\d{1,2})[.\-/_](\d{4})$/);
  if (!m) return null;
  return validYyyyMmDd(Number(m[3]), Number(m[2]), Number(m[1]));
}

function normalizeIsoDate(raw: string): string | null {
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  return validYyyyMmDd(Number(m[1]), Number(m[2]), Number(m[3]));
}

function normalizeTextualDate(raw: string): string | null {
  const m = raw.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s_]+([a-z]+)[\s_]+(\d{4})$/i);
  if (!m) return null;
  const mm = MONTHS[m[2]!.toLowerCase()];
  if (!mm) return null;
  return validYyyyMmDd(Number(m[3]), mm, Number(m[1]));
}

function firstDateKeyIn(text: string): string | null {
  if (!text) return null;
  const iso = text.match(ISO_DATE_SCAN)?.[0]?.replace(/^[^\d]+/, "");
  if (iso) {
    const d = normalizeIsoDate(iso);
    if (d) return d;
  }
  const num = text.match(NUM_DATE_SCAN)?.[0]?.replace(/^[^\d]+/, "");
  if (num) {
    const d = normalizeNumericDate(num);
    if (d) return d;
  }
  const txt = text.match(TXT_DATE_SCAN)?.[0]?.replace(/^[^\d]+/, "");
  if (txt) {
    const d = normalizeTextualDate(txt);
    if (d) return d;
  }
  return null;
}

function newestOf(dates: string[]): string | null {
  return dates.length ? dates.reduce((a, b) => (a >= b ? a : b)) : null;
}

const MU_RE = /\bmu\b|\bmus\b|million\s*units?\b/i;

function muIn(text: string): boolean {
  return MU_RE.test(text);
}

function figureIn(token: string): number | null {
  const hadGrouping = /,\d/.test(token);
  const masked = token
    .replace(/,/g, "")
    .replace(ISO_DATE_SCAN, "$1 ")
    .replace(NUM_DATE_SCAN, "$1 ")
    .replace(TXT_DATE_SCAN, "$1 ");
  const m = masked.match(/(?:^|[^\d.])(\d{1,4}(?:\.\d+)?)(?![\d.])/);
  if (!m) return null;
  if (!m[1]!.includes(".") && !hadGrouping) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < DEMAND_BAND[0] || n > DEMAND_BAND[1]) return null;
  return n;
}

function isDemandLabel(norm: string, squash: string): boolean {
  if (/\b(?:peak|maximum)\b/.test(norm) || /(?:peak|maximum)/.test(squash)) return false;
  return (
    /demand\s+met|energy\s+met|total\s+energy/.test(norm) ||
    /\bdemand\b/.test(norm) ||
    /demandmet|energymet|totalenergy/.test(squash)
  );
}

const DEMAND_JSON_KEYS = ["demandmet", "energymet", "totalenergy", "totaldemand", "demand"] as const;

const DATE_JSON_KEYS = ["date", "asof", "reportdate", "datekey", "period"] as const;

const UNIT_JSON_KEYS = ["unit", "units", "unitlabel"] as const;

const WRAPPER_JSON_KEYS = ["data", "result", "records", "payload"] as const;

function looseFigureIn(s: string): number | null {
  const m = s
    .replace(/,/g, "")
    .replace(ISO_DATE_SCAN, "$1 ")
    .replace(NUM_DATE_SCAN, "$1 ")
    .replace(TXT_DATE_SCAN, "$1 ")
    .match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function rowFromFlatJson(flat: Record<string, unknown>): CeaPowerRow | null {
  for (const uk of UNIT_JSON_KEYS) {
    if (uk in flat) {
      const u = flat[uk];
      if (typeof u === "string" && !muIn(u)) return null;
      break;
    }
  }
  for (const k of DEMAND_JSON_KEYS) {
    if (!(k in flat)) continue;
    const v = flat[k];
    let n: number | null = null;
    if (typeof v === "number") n = Number.isFinite(v) ? v : null;
    else if (typeof v === "string") n = looseFigureIn(v);
    if (n === null || n < DEMAND_BAND[0] || n > DEMAND_BAND[1]) continue;
    let dateKey = "";
    for (const dk of DATE_JSON_KEYS) {
      const dv = flat[dk];
      if (typeof dv === "string") {
        const key = firstDateKeyIn(dv);
        if (key) {
          dateKey = key;
          break;
        }
      }
    }
    return { dateKey, demandMu: n, sourceUrl: null };
  }
  return null;
}

function rowFromJsonDepth(json: unknown, depth: number): CeaPowerRow | null {
  if (depth > 2) return null;
  if (Array.isArray(json)) {
    for (const item of json.slice(0, 50)) {
      const row = rowFromJsonDepth(item, depth + 1);
      if (row) return row;
    }
    return null;
  }
  const flat = normObj(json);
  if (!flat) return null;
  const own = rowFromFlatJson(flat);
  if (own) return own;
  for (const k of WRAPPER_JSON_KEYS) {
    if (k in flat) {
      const inner = rowFromJsonDepth(flat[k], depth + 1);
      if (inner) return inner;
    }
  }
  return null;
}

function rowFromJson(json: unknown): CeaPowerRow | null {
  return rowFromJsonDepth(json, 0);
}

const SCRIPT_RE = /<script[^>]*>([\s\S]*?)<\/script\s*>/gi;

function tokenizeBody(html: string): string[] {
  const body = html
    .replace(SCRIPT_RE, " ")
    .replace(/<style[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<noscript[^>]*>[\s\S]*?<\/noscript\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  return body
    .replace(/<[^>]+>/g, "\u0001")
    .split("\u0001")
    .map((t) => decodeEntities(t).replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 0);
}

function dateKeyNear(tokens: string[], i: number): string {
  for (let d = 0; d <= 8; d++) {
    for (const j of d === 0 ? [i] : [i + d, i - d]) {
      if (j < 0 || j >= tokens.length) continue;
      const key = firstDateKeyIn(tokens[j]!);
      if (key) return key;
    }
  }
  for (const t of tokens) {
    const key = firstDateKeyIn(t);
    if (key) return key;
  }
  return "";
}

function parseHtmlBody(html: string): CeaPowerRow | null {
  for (const s of [...html.matchAll(SCRIPT_RE)].slice(0, 12)) {
    const body = (s[1] ?? "").trim();
    if (!body.startsWith("{") && !body.startsWith("[")) continue;
    try {
      const row = rowFromJson(JSON.parse(body));
      if (row) return row;
    } catch {
    }
  }
  const tokens = tokenizeBody(html);
  for (let i = 0; i < tokens.length; i++) {
    const norm = normLabel(tokens[i]!);
    if (!norm) continue;
    if (!isDemandLabel(norm, norm.replace(/\s+/g, ""))) continue;
    for (const j of [i, i + 1, i + 2, i + 3, i - 1]) {
      if (j < 0 || j >= tokens.length) continue;
      const value = figureIn(tokens[j]!);
      if (value === null) continue;
      const lo = Math.min(i, j);
      const hi = Math.max(i, j) + 1;
      let mu = false;
      for (let k = lo; k <= hi && k < tokens.length; k++) {
        if (muIn(tokens[k]!)) {
          mu = true;
          break;
        }
      }
      if (!mu) continue;
      return { dateKey: dateKeyNear(tokens, i), demandMu: value, sourceUrl: null };
    }
  }
  return null;
}

export function parseCeaDailyReport(htmlOrJson: string): CeaPowerRow | null {
  try {
    if (!htmlOrJson || typeof htmlOrJson !== "string") return null;
    const trimmed = htmlOrJson.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return rowFromJson(JSON.parse(trimmed));
      } catch {
      }
    }
    return parseHtmlBody(htmlOrJson);
  } catch {
    return null;
  }
}

export function harvestCeaDailyLinks(html: string): Array<{ url: string; dateKey: string | null }> {
  try {
    if (!html || typeof html !== "string") return [];
    const out: Array<{ url: string; dateKey: string | null; pos: number }> = [];
    const seen = new Set<string>();
    const add = (rawHref: string, anchorText: string): void => {
      let abs: string;
      try {
        abs = new URL(decodeEntities(rawHref).trim(), "https://cea.nic.in/").toString();
      } catch {
        return;
      }
      let host = "";
      try {
        host = new URL(abs).hostname.replace(/^www\./, "");
      } catch {
        return;
      }
      if (host !== "cea.nic.in" && !host.endsWith(".cea.nic.in")) return;
      const u = abs.toLowerCase();
      const keyword = u.includes("daily") || u.includes("report");
      const kind = u.includes(".xls") || u.includes(".pdf") || u.includes("dashboard");
      if (!keyword || !kind) return;
      if (seen.has(abs)) return;
      seen.add(abs);
      const dates = [firstDateKeyIn(abs), firstDateKeyIn(anchorText)].filter((d): d is string => d !== null);
      out.push({ url: abs, dateKey: newestOf(dates), pos: out.length });
    };
    let m: RegExpExecArray | null;
    const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    while ((m = aRe.exec(html)) !== null) {
      const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
      if (href) add(href, textOf(m[2] ?? ""));
    }

    const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
    while ((m = bareRe.exec(html)) !== null) add(m[1]!, "");
    const dated = out.filter((l) => l.dateKey !== null);
    const undated = out.filter((l) => l.dateKey === null);
    dated.sort((a, b) => (a.dateKey! < b.dateKey! ? 1 : a.dateKey! > b.dateKey! ? -1 : a.pos - b.pos));
    return [...dated, ...undated].map(({ url, dateKey }) => ({ url, dateKey }));
  } catch {
    return [];
  }
}

export interface CeaSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchCeaPage(url: string): Promise<{ body: string; finalUrl: string } | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "text/html,application/json,application/xhtml+xml,*/*" },
    });
    if (!res.ok) return null;
    return { body: await readBodyBounded(res, TIMEOUT_MS), finalUrl: res.url || url };
  } catch {
    return null;
  }
}

async function syncCeaPowerUncached(): Promise<CeaSyncResult> {
  let fetches = 0;
  let dailyEndpointServed = false;
  let newestHarvestedLink: string | null = null;
  for (const rung of CEA_LADDER) {
    if (fetches >= MAX_FETCHES) break;
    if (fetches > 0) await sleep(GAP_MS);
    fetches += 1;
    const page = await fetchCeaPage(rung.url);
    if (!page) continue;
    if (rung.label !== "homepage") dailyEndpointServed = true;
    const row = parseCeaDailyReport(page.body);
    if (row) {

      const periodLabel = row.dateKey || istDateKeyFrom(Date.now());
      const seriesRow: RegulatorSeriesRow = {
        regulator: "CEA",
        metricKey: "POWER_DEMAND_MU",
        periodLabel,
        value: row.demandMu,
        unit: "MU",
        band: DEMAND_BAND,
        sourceUrl: page.finalUrl,
        sourceName: "cea.nic.in",
        note: `CEA daily all-India demand met (MU) for ${periodLabel}${row.dateKey ? "" : " (report date unreadable — labelled today IST)"} — ${rung.label}: ${page.finalUrl}`,
      };
      const res = await upsertRegulatorSeries([seriesRow]);
      if (res.written === 0) {
        return {
          ok: false,
          note: `row rejected (${res.rejected[0]?.reason ?? "unspecified"})`,
          rowsWritten: 0,
          rejected: res.rejected.length,
        };
      }
      return {
        ok: true,
        note: `CEA daily all-India demand met ${row.demandMu} MU (${periodLabel}) from the ${rung.label} (${page.finalUrl})`,
        rowsWritten: res.written,
        rejected: res.rejected.length,
      };
    }

    const harvested = harvestCeaDailyLinks(page.body);
    if (harvested.length) newestHarvestedLink = harvested[0]!.url;
  }
  return {
    ok: false,

    note: dailyEndpointServed
      ? `CEA daily-report endpoints served 200 but no all-India demand-met (MU) figure parsed from the documented ladder${newestHarvestedLink ? ` (newest daily-report link: ${newestHarvestedLink})` : ""}`
      : CEA_BLOCKED_NOTE,
    rowsWritten: 0,
  };
}

const CEA_CACHE_MS = 5 * 60_000;
const CEA_GLOBAL = globalThis as typeof globalThis & {
  __ccCeaPower?: { at: number; result: CeaSyncResult | null; inFlight: Promise<CeaSyncResult> | null };
};

export async function syncCeaPower(): Promise<CeaSyncResult> {
  const g = (CEA_GLOBAL.__ccCeaPower ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < CEA_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<CeaSyncResult> => {
    try {
      return await syncCeaPowerUncached();
    } catch (err) {
      return {
        ok: false,
        note: `cea power sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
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
