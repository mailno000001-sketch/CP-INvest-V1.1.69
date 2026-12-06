import { db } from "@/lib/db";
import { fetchTextWithTimeout } from "./yahoo";
import { parseCcilIndicativeYields, type CcilYieldRow } from "./rbi-official";
import {
  GSEC_YIELD_MIN,
  GSEC_YIELD_MAX,
  persistIndicatorPoints,
  parseTeSeriesValue,
  istDateKey,
  type TeSeriesDef,
} from "./market-indicators";

export const CCIL_YIELDS_URL = "https://www.ccilindia.com/tenorwise-indicative-yields";

const GSEC_5Y_NAME = "GSEC_5Y";
const GSEC_15Y_NAME = "GSEC_15Y";
const GSEC_30Y_NAME = "GSEC_30Y";

const GSEC_3Y_NAME = "GSEC_3Y";

const GSEC_CURVE_CCIL_SOURCE = "ccil-indicative";

const GSEC_CURVE_TE_SOURCE = "tradingeconomics";

const GSEC_3Y_DEF: TeSeriesDef = {
  name: GSEC_3Y_NAME,
  label: "India 3Y G-sec yield",
  url: "https://tradingeconomics.com/india/3-year-note-yield",
  symbol: "GIND3Y:IND",
  metaNames: ["India 3Y", "India 3 Year Bond Yield"],
  descPatterns: [
    /yield on india 3 year bond yield (?:rose|fell|increased|decreased) to ([0-9]+(?:\.[0-9]+)?)/i,
  ],
  min: GSEC_YIELD_MIN,
  max: GSEC_YIELD_MAX,
};

export interface CcilCurveTenor {

  tenor: string;

  name: string;
}

export const GSEC_10Y_NAME = "GSEC_10Y";

export const CCIL_CURVE_TENORS: readonly CcilCurveTenor[] = [
  { tenor: "4Y-5Y", name: GSEC_5Y_NAME },
  { tenor: "13Y-15Y", name: GSEC_15Y_NAME },
  { tenor: "28Y-30Y", name: GSEC_30Y_NAME },
];

export interface PickedCurvePoint {
  name: string;
  row: CcilYieldRow;
}

export interface CcilCurvePickResult {
  points: PickedCurvePoint[];

  pageDateKey: string | null;
  missing: string[];
  note: string;
}

export function pickCcilCurveRows(rows: CcilYieldRow[]): CcilCurvePickResult {
  const points: PickedCurvePoint[] = [];
  const seen = new Set<string>();
  let pageDateKey: string | null = null;
  for (const r of rows) {
    if (pageDateKey === null) pageDateKey = r.dateKey;
    if (seen.size === CCIL_CURVE_TENORS.length) continue;
    const tenor = r.tenor.trim();
    const def = CCIL_CURVE_TENORS.find(
      (t) => t.tenor.toLowerCase() === tenor.toLowerCase() && !seen.has(t.name),
    );
    if (!def) continue;
    if (!/\d+(?:\.\d+)?%\s+GS\s+\d{4}/i.test(r.security)) continue;
    seen.add(def.name);
    points.push({ name: def.name, row: r });
  }
  const missing = CCIL_CURVE_TENORS.filter((t) => !seen.has(t.name)).map((t) => t.name);
  return {
    points,
    pageDateKey,
    missing,
    note: points.length ? "" : "no curve tenor rows parsed from the CCIL page",
  };
}

export interface GsecCurveSeriesResult {
  name: string;
  ok: boolean;
  value: number | null;

  asOfDateKey?: string;
  note: string;
}

export interface GsecCurveSweepResult {
  ok: boolean;

  dateKey: string;
  series: GsecCurveSeriesResult[];
  note: string;
}

const SWEEP_PAGE_GAP_MS = 750;

export async function sweepGsecCurve(opts?: { pageGapMs?: number }): Promise<GsecCurveSweepResult> {
  const pageGap = opts?.pageGapMs ?? SWEEP_PAGE_GAP_MS;
  const dateKey = istDateKey(new Date());
  const series: GsecCurveSeriesResult[] = [];

  try {
    const html = await fetchTextWithTimeout(CCIL_YIELDS_URL);
    const parsed = parseCcilIndicativeYields(html);
    const picked = pickCcilCurveRows(parsed.rows);
    if (picked.points.length === 0) {
      series.push({
        name: `${GSEC_5Y_NAME}/${GSEC_15Y_NAME}/${GSEC_30Y_NAME}`,
        ok: false,
        value: null,
        note: picked.note || "the CCIL page carried no central-GS curve tenor rows",
      });
    } else {
      const persisted = await persistIndicatorPoints(
        picked.points.map((p) => ({ name: p.name, value: p.row.yieldPct, source: GSEC_CURVE_CCIL_SOURCE })),
      );
      for (let i = 0; i < picked.points.length; i++) {
        const p = picked.points[i]!;
        const res = persisted[i];
        series.push({
          name: p.name,
          ok: res?.ok ?? false,
          value: p.row.yieldPct,
          asOfDateKey: p.row.dateKey,
          note: res?.ok
            ? `${p.row.yieldPct}% (${p.row.security}, tenor ${p.row.tenor}, page date ${p.row.dateKey}) — stored under ${dateKey} (the recording law)`
            : (res?.note.slice(0, 120) ?? "store failed"),
        });
      }
      if (picked.missing.length) {
        series.push({
          name: picked.missing.join("/"),
          ok: false,
          value: null,
          note: `the CCIL page did not carry ${picked.missing.join(" / ")} — surfaced, never guessed`,
        });
      }
    }
  } catch (e) {
    series.push({
      name: `${GSEC_5Y_NAME}/${GSEC_15Y_NAME}/${GSEC_30Y_NAME}`,
      ok: false,
      value: null,
      note: `CCIL unreachable (${(e as Error).message?.slice(0, 80) ?? "?"})`,
    });
  }

  if (pageGap > 0) await new Promise((r) => setTimeout(r, pageGap));

  try {
    const html = await fetchTextWithTimeout(GSEC_3Y_DEF.url);
    const value = parseTeSeriesValue(html, GSEC_3Y_DEF);
    if (value == null) {
      series.push({
        name: GSEC_3Y_NAME,
        ok: false,
        value: null,
        note: `could not parse ${GSEC_3Y_DEF.label} from the TradingEconomics page`,
      });
    } else {
      const [res] = await persistIndicatorPoints([{ name: GSEC_3Y_DEF.name, value, source: GSEC_CURVE_TE_SOURCE }]);
      series.push({
        name: GSEC_3Y_DEF.name,
        ok: res?.ok ?? false,
        value,
        note: res?.ok ? `${value}% (TEChartsMeta ${GSEC_3Y_DEF.symbol}) — stored under ${dateKey}` : (res?.note.slice(0, 120) ?? "store failed"),
      });
    }
  } catch (e) {
    series.push({
      name: GSEC_3Y_NAME,
      ok: false,
      value: null,
      note: `TradingEconomics unreachable (${(e as Error).message?.slice(0, 80) ?? "?"})`,
    });
  }

  const ok = series.some((s) => s.ok);
  const note =
    (ok ? "G-sec curve: " : "G-sec curve FAILED: ") +
    series
      .filter((s) => s.ok)
      .map((s) => `${s.name} ${s.value}`)
      .join(" · ") +
    (series.some((s) => !s.ok) ? `; failed/absent: ${series.filter((s) => !s.ok).map((s) => s.name).join(", ")}` : "");
  if (ok) console.log(`[gsec-curve] ${note}`);
  return { ok, dateKey, series, note };
}

export async function readGsecCurveLatest(): Promise<Record<string, number>> {
  try {
    const names = [GSEC_3Y_NAME, GSEC_5Y_NAME, "GSEC_10Y", "GSEC_15Y", "GSEC_30Y", "GSEC_2Y"];
    const rows = await db.marketIndicatorPoint.findMany({
      where: { name: { in: names } },
      orderBy: { dateKey: "desc" },
      select: { name: true, value: true },
    });
    const out: Record<string, number> = {};
    for (const r of rows) {
      if (out[r.name] === undefined && Number.isFinite(r.value)) out[r.name] = r.value;
    }
    return out;
  } catch {
    return {};
  }
}
