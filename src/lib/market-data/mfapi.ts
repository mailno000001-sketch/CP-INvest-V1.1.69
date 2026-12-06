export interface MfapiNavPoint {
  dateKey: string;
  nav: number;
}

import { httpFetch, readBodyBounded } from "./http";

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

export function mfapiDateToKey(raw: string): string | null {
  const m = /^(\d{1,2})-(\d{1,2}|[A-Za-z]{3,5})-(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const day = m[1].padStart(2, "0");
  let mon: string | null;
  if (/^\d+$/.test(m[2])) {
    const n = Number(m[2]);
    mon = n >= 1 && n <= 12 ? String(n).padStart(2, "0") : null;
  } else {
    mon = MONTHS[m[2].toLowerCase()] ?? null;
  }
  if (!mon) return null;
  return `${m[3]}-${mon}-${day}`;
}

export function parseMfapiNavHistory(json: unknown, todayKey: string): MfapiNavPoint[] {
  const body = json as { data?: Array<{ date?: unknown; nav?: unknown }> } | null;
  if (!body || !Array.isArray(body.data)) return [];
  const out: MfapiNavPoint[] = [];
  for (const row of body.data) {
    if (typeof row?.date !== "string" || typeof row?.nav !== "string") continue;
    const dateKey = mfapiDateToKey(row.date);
    if (dateKey === null) continue;
    const nav = Number(row.nav);
    if (!Number.isFinite(nav) || nav <= 0) continue;
    if (dateKey > todayKey) continue;
    out.push({ dateKey, nav });
  }

  out.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
  return out;
}

export function istTodayKey(): string {
  const ist = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ist.getUTCFullYear()}-${p(ist.getUTCMonth() + 1)}-${p(ist.getUTCDate())}`;
}

export async function fetchMfapiNavHistory(schemeCode: string): Promise<MfapiNavPoint[]> {
  const code = String(schemeCode).trim();
  if (!/^\d+$/.test(code)) return [];
  try {
    const res = await httpFetch(`https://api.mfapi.in/mf/${code}`, {
      headers: { accept: "application/json", "user-agent": "cp-invest/1.0 (fund nav history import)" },
      timeoutMs: 20_000,
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(`[mfapi] scheme ${code}: HTTP ${res.status} — history not backfilled (tracked NAVs kept)`);
      return [];
    }
    const json: unknown = JSON.parse(await readBodyBounded(res, 20_000));
    const points = parseMfapiNavHistory(json, istTodayKey());
    if (points.length === 0) {
      console.warn(`[mfapi] scheme ${code}: response had no usable NAV rows — nothing written`);
    }
    return points;
  } catch (err) {
    console.warn(`[mfapi] scheme ${code}: fetch failed (${(err as Error).message}) — tracked NAVs kept`);
    return [];
  }
}
