import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { normObj } from "./official-parse-helpers";
import { httpFetch, readBodyBounded } from "./http";

const IMD_ENDPOINTS = [
  "https://mausam.imd.gov.in/api/rainfall_information",
  "https://mausam.imd.gov.in/api/district-rainfall",
] as const;
const TIMEOUT_MS = 12_000;

const GAP_MS = 2_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const RAIN_BAND: [number, number] = [0, 2000];

const IMD_BLOCKED_NOTE = "IMD API 403 from this datacenter — runs on the owner's machine";

type ImdRegion = "ALLINDIA" | "NORTHWEST" | "CENTRAL" | "SOUTHPENINSULA" | "EASTNORTHEAST";

export interface ImdRainRow {
  region: string;
  periodLabel: string;
  rainMm: number;
}

export function isoWeekLabel(d: Date): string {
  try {
    if (!Number.isFinite(d.getTime())) return "";
    const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) + 3);
    const isoYear = date.getUTCFullYear();

    const jan4 = new Date(Date.UTC(isoYear, 0, 4));
    const week1Monday = new Date(jan4);
    week1Monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
    const week = 1 + Math.round((date.getTime() - week1Monday.getTime()) / (7 * 86_400_000));
    return `${isoYear}-W${String(week).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

function normRegionName(raw: string): string {
  return raw
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const REGION_ALIASES: ReadonlyArray<{ region: ImdRegion; aliases: ReadonlySet<string> }> = [
  { region: "ALLINDIA", aliases: new Set(["all india", "allindia", "india as a whole", "country as a whole"]) },
  {
    region: "EASTNORTHEAST",
    aliases: new Set([
      "east and northeast",
      "east northeast",
      "east and north east",
      "east north east",
      "northeast",
      "north east",
      "ne",
    ]),
  },
  { region: "SOUTHPENINSULA", aliases: new Set(["south peninsula", "south peninsular"]) },
  { region: "NORTHWEST", aliases: new Set(["northwest", "north west", "nw"]) },
  { region: "CENTRAL", aliases: new Set(["central"]) },
];

function canonicalRegion(raw: string): ImdRegion | null {
  const n = normRegionName(raw);
  if (!n) return null;
  for (const { region, aliases } of REGION_ALIASES) if (aliases.has(n)) return region;
  if (n.endsWith(" india")) {
    const stripped = n.slice(0, -" india".length).trim();
    for (const { region, aliases } of REGION_ALIASES) if (aliases.has(stripped)) return region;
  }
  return null;
}

const REGION_KEYS = ["region", "subdivision", "state", "district", "name"] as const;

const RAIN_KEYS = [
  "rainfall",
  "rain",
  "rfmm",
  "rainmm",
  "rainfallmm",
  "weeklyrainfall",
  "actualrainfall",
  "rf",
] as const;

const PERIOD_KEYS = [
  "date",
  "week",
  "period",
  "weekending",
  "weekendingdate",
  "weekenddate",
  "weekstartdate",
  "weekstart",
  "weekend",
] as const;

const WRAPPER_KEYS = ["data", "records"] as const;

const ALL_INDIA_KEYS = ["allindia", "allindiarainfall", "allindiafigure"] as const;

const REGIONS_KEYS = ["regions", "homogeneousregions"] as const;

function rainNumberOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const m = v.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function utcDateFrom(y: number, m: number, d: number): Date | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function periodLabelOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;

  const wk = s.match(/^(\d{4})-[Ww](\d{1,2})$/);
  if (wk) {
    const w = Number(wk[2]);
    if (w < 1 || w > 53) return null;
    return `${wk[1]}-W${String(w).padStart(2, "0")}`;
  }

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const dt = utcDateFrom(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return dt ? isoWeekLabel(dt) || null : null;
  }

  const inDate = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
  if (inDate) {
    const dt = utcDateFrom(Number(inDate[3]), Number(inDate[2]), Number(inDate[1]));
    return dt ? isoWeekLabel(dt) || null : null;
  }
  return null;
}

function regionOfRow(o: Record<string, unknown>): ImdRegion | null {
  for (const k of REGION_KEYS) {
    const v = o[k];
    if (typeof v === "string") {
      const r = canonicalRegion(v);
      if (r) return r;
    }
  }
  return null;
}

function rowFrom(o: Record<string, unknown>, forcedRegion: ImdRegion | null, fallbackPeriod: string | null): ImdRainRow | null {
  const region = forcedRegion ?? regionOfRow(o);
  if (!region) return null;
  let rain: number | null = null;
  for (const k of RAIN_KEYS) {
    if (k in o) {
      const n = rainNumberOf(o[k]);
      if (n !== null) {
        rain = n;
        break;
      }
    }
  }
  if (rain === null || rain < RAIN_BAND[0] || rain > RAIN_BAND[1]) return null;
  let periodLabel: string | null = null;
  for (const k of PERIOD_KEYS) {
    if (k in o) {
      const l = periodLabelOf(o[k]);
      if (l) {
        periodLabel = l;
        break;
      }
    }
  }
  if (periodLabel === null) periodLabel = fallbackPeriod;
  if (periodLabel === null) return null;
  return { region, periodLabel, rainMm: rain };
}

function valueRow(region: ImdRegion, val: unknown, fallbackPeriod: string | null): ImdRainRow | null {
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val < RAIN_BAND[0] || val > RAIN_BAND[1]) return null;
    return fallbackPeriod ? { region, periodLabel: fallbackPeriod, rainMm: val } : null;
  }
  const o = normObj(val);
  if (!o) return null;
  return rowFrom(o, region, fallbackPeriod);
}

function dedupeRows(rows: ImdRainRow[]): ImdRainRow[] {
  const seen = new Set<string>();
  const out: ImdRainRow[] = [];
  for (const r of rows) {
    const key = `${r.region}|${r.periodLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function parseRowArray(arr: unknown[]): ImdRainRow[] {
  const rows: ImdRainRow[] = [];
  for (const item of arr) {
    const o = normObj(item);
    if (!o) continue;
    const r = rowFrom(o, null, null);
    if (r) rows.push(r);
  }
  return dedupeRows(rows);
}

function parseNestedShape(o: Record<string, unknown>): ImdRainRow[] {
  let fallback: string | null = null;
  for (const k of PERIOD_KEYS) {
    if (k in o) {
      const l = periodLabelOf(o[k]);
      if (l) {
        fallback = l;
        break;
      }
    }
  }
  const rows: ImdRainRow[] = [];

  for (const k of ALL_INDIA_KEYS) {
    if (!(k in o)) continue;
    const r = valueRow("ALLINDIA", o[k], fallback);
    if (r) rows.push(r);
    break;
  }

  for (const k of REGIONS_KEYS) {
    if (!(k in o)) continue;
    const container = o[k];
    if (Array.isArray(container)) {
      for (const item of container) {
        const io = normObj(item);
        if (!io) continue;
        const r = rowFrom(io, null, fallback);
        if (r) rows.push(r);
      }
    } else if (container && typeof container === "object") {

      for (const [name, val] of Object.entries(container as Record<string, unknown>)) {
        const region = canonicalRegion(name);
        if (!region) continue;
        const r = valueRow(region, val, fallback);
        if (r) rows.push(r);
      }
    }
    break;
  }
  return dedupeRows(rows);
}

function parseInto(json: unknown, depth: number): ImdRainRow[] {
  if (depth > 4) return [];
  if (Array.isArray(json)) return parseRowArray(json);
  const o = normObj(json);
  if (!o) return [];

  for (const k of WRAPPER_KEYS) {
    if (k in o) {
      const inner = parseInto(o[k], depth + 1);
      if (inner.length) return inner;
    }
  }

  const nested = parseNestedShape(o);
  if (nested.length) return nested;

  const single = rowFrom(o, null, null);
  return single ? [single] : [];
}

export function parseImdRainfallJson(json: unknown): ImdRainRow[] {
  try {
    return parseInto(json, 0);
  } catch {
    return [];
  }
}

export interface ImdSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

const READABLE_REGION: Record<ImdRegion, string> = {
  ALLINDIA: "All India",
  NORTHWEST: "Northwest",
  CENTRAL: "Central",
  SOUTHPENINSULA: "South Peninsula",
  EASTNORTHEAST: "East & Northeast",
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchImdJson(url: string): Promise<{ json: unknown; finalUrl: string } | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      cache: "no-store",
      headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*" },
    });
    if (!res.ok) return null;
    try {
      const txt = await readBodyBounded(res, TIMEOUT_MS);
      return { json: JSON.parse(txt) as unknown, finalUrl: res.url || url };
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

async function syncImdMonsoonUncached(): Promise<ImdSyncResult> {
  let saw200 = false;
  for (let i = 0; i < IMD_ENDPOINTS.length; i++) {
    if (i > 0) await sleep(GAP_MS);
    const url = IMD_ENDPOINTS[i];
    const served = await fetchImdJson(url);
    if (!served) continue;
    saw200 = true;
    const rows = parseImdRainfallJson(served.json);
    if (!rows.length) continue;
    const seriesRows: RegulatorSeriesRow[] = rows.map((r) => ({
      regulator: "IMD",
      metricKey: `MONSOON_${r.region}_RAIN_MM`,
      periodLabel: r.periodLabel,
      value: r.rainMm,
      unit: "mm",
      band: RAIN_BAND,
      sourceUrl: served.finalUrl,
      sourceName: "mausam.imd.gov.in",
      note: `IMD weekly monsoon rainfall (mm) for ${READABLE_REGION[r.region as ImdRegion] ?? r.region}, ISO week ${r.periodLabel}`,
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
      note: `IMD weekly monsoon rainfall from ${served.finalUrl}: ${res.written} written, ${res.rejected.length} rejected`,
      rowsWritten: res.written,
      rejected: res.rejected.length,
    };
  }
  return {
    ok: false,

    note: saw200
      ? "IMD API served 200 but no documented-shape weekly rainfall rows parsed"
      : IMD_BLOCKED_NOTE,
    rowsWritten: 0,
  };
}

const IMD_CACHE_MS = 5 * 60_000;
const IMD_GLOBAL = globalThis as typeof globalThis & {
  __ccImdMonsoon?: { at: number; result: ImdSyncResult | null; inFlight: Promise<ImdSyncResult> | null };
};

export async function syncImdMonsoon(): Promise<ImdSyncResult> {
  const g = (IMD_GLOBAL.__ccImdMonsoon ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < IMD_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<ImdSyncResult> => {
    try {
      return await syncImdMonsoonUncached();
    } catch (err) {
      return {
        ok: false,
        note: `imd monsoon sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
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
