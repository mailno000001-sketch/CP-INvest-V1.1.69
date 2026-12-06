import { fetchWithTimeout, ensureCrumb } from "./yahoo";
import { readBodyBounded } from "./http";
import { persistIndicatorPoints, istDateKey } from "./market-indicators";

const OPT_SOURCE_NSE = "nse-option-chain";

const OPT_SOURCE_BUILDUP_NSE = "nse-option-chain-buildup";
const BUILDUP_CODE: Record<OiBuildup, number> = { UNKNOWN: 0, LONG_BUILDUP: 1, SHORT_COVERING: 2, LONG_UNWINDING: 3, SHORT_BUILDUP: 4 };
const BUILDUP_WORD: Record<number, string> = { 0: "UNKNOWN", 1: "LONG_BUILDUP", 2: "SHORT_COVERING", 3: "LONG_UNWINDING", 4: "SHORT_BUILDUP" };

export function buildupWordOf(code: number): OiBuildup {
  return ((BUILDUP_WORD[Math.round(code)] ?? "UNKNOWN") as OiBuildup);
}

async function computeAndStoreBuildup(symbol: string, agg: ChainAggregates & { spot: number | null }): Promise<OiBuildup> {
  try {
    let priceChangePct: number | null = null;
    if (agg.spot != null && Number.isFinite(agg.spot) && agg.spot > 0) {
      const { db } = await import("../db");
      const prev = await db.marketIndicatorPoint.findFirst({
        where: { name: "NIFTY_50", dateKey: { lt: istDateKey(new Date()) } },
        orderBy: { dateKey: "desc" },
        select: { value: true },
      });
      if (prev != null && Number.isFinite(prev.value) && prev.value > 0) {
        priceChangePct = (agg.spot / prev.value - 1) * 100;
      }
    }
    const totalOi = agg.callOi + agg.putOi;
    const totalOiChange = agg.callOiChange + agg.putOiChange;
    const oiChangePct = totalOi - totalOiChange > 0 ? (totalOiChange / (totalOi - totalOiChange)) * 100 : null;
    const buildup = classifyBuildup(priceChangePct, oiChangePct);
    await persistIndicatorPoints([{ name: `OPT_BUILDUP_${symbol}`, value: BUILDUP_CODE[buildup], source: OPT_SOURCE_BUILDUP_NSE }]);
    return buildup;
  } catch {
    return "UNKNOWN";
  }
}

const OPT_SOURCE_YAHOO = "yahoo-v7-options";

export const PCR_BAND = { min: 0.05, max: 20 } as const;

export type OiBuildup =
  | "LONG_BUILDUP"
  | "SHORT_COVERING"
  | "LONG_UNWINDING"
  | "SHORT_BUILDUP"
  | "UNKNOWN";

export interface ChainAggregates {
  callOi: number;
  putOi: number;
  callOiChange: number;
  putOiChange: number;
  spot: number | null;
}

export function pcrAndBuildup(agg: ChainAggregates): {
  pcr: number | null;
  buildup: OiBuildup;
  note: string;
} {
  if (agg.callOi <= 0) {
    return { pcr: null, buildup: "UNKNOWN", note: "no call open interest — the ratio is undefined, never guessed" };
  }
  const pcr = agg.putOi / agg.callOi;
  if (!Number.isFinite(pcr) || pcr < PCR_BAND.min || pcr > PCR_BAND.max) {
    return { pcr: null, buildup: "UNKNOWN", note: "the aggregate ratio sits outside the plausible band — a parse of the wrong table" };
  }
  const note = `PCR ${pcr.toFixed(2)} — put OI ${Math.round(agg.putOi).toLocaleString("en-IN")} vs call OI ${Math.round(agg.callOi).toLocaleString("en-IN")}`;
  return { pcr, buildup: "UNKNOWN", note };
}

export function classifyBuildup(priceChangePct: number | null, oiChangePct: number | null): OiBuildup {
  if (priceChangePct == null || oiChangePct == null) return "UNKNOWN";
  if (!Number.isFinite(priceChangePct) || !Number.isFinite(oiChangePct)) return "UNKNOWN";
  const p = priceChangePct >= 0;
  const o = oiChangePct >= 0;
  if (p && o) return "LONG_BUILDUP";
  if (p && !o) return "SHORT_COVERING";
  if (!p && !o) return "LONG_UNWINDING";
  return "SHORT_BUILDUP";
}

export interface OptionsSweepResult {
  ok: boolean;
  symbol: string;
  leg: "nse" | "yahoo" | "none";
  pcr: number | null;
  buildup: OiBuildup;
  note: string;
}

interface NseChainRow {
  CE?: { openInterest?: number; changeinOpenInterest?: number; lastPrice?: number };
  PE?: { openInterest?: number; changeinOpenInterest?: number; lastPrice?: number };
}

function aggregateNseChain(json: unknown): ChainAggregates & { spot: number | null } {
  const data =
    (json as { records?: { data?: NseChainRow[] } })?.records?.data ??
    (json as { data?: NseChainRow[] })?.data ??
    [];
  let callOi = 0, putOi = 0, callCh = 0, putCh = 0;
  for (const row of data) {
    callOi += row.CE?.openInterest ?? 0;
    putOi += row.PE?.openInterest ?? 0;
    callCh += row.CE?.changeinOpenInterest ?? 0;
    putCh += row.PE?.changeinOpenInterest ?? 0;
  }
  const spot = (json as { records?: { underlyingValue?: number } })?.records?.underlyingValue ?? null;
  return { callOi, putOi, callOiChange: callCh, putOiChange: putCh, spot };
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

async function fetchNseChain(symbol: string): Promise<{ ok: true; agg: ChainAggregates } | { ok: false; note: string }> {
  try {
    const api = symbol === "NIFTY"
      ? "https://www.nseindia.com/api/option-chain-indices?symbol=NIFTY"
      : `https://www.nseindia.com/api/option-chain-equities?symbol=${encodeURIComponent(symbol)}`;
    const res = await fetchWithTimeout(api, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!res.ok) return { ok: false, note: `NSE option-chain answered HTTP ${res.status} (Akamai-guarded from this network)` };
    const json = JSON.parse(await readBodyBounded(res, 12_000));
    const agg = aggregateNseChain(json);
    if (agg.callOi <= 0 && agg.putOi <= 0) return { ok: false, note: "NSE chain parsed but carries no open interest" };
    return { ok: true, agg };
  } catch (err) {
    return { ok: false, note: `NSE leg failed: ${(err as Error).message?.slice(0, 120)}` };
  }
}

interface YahooOptionContract {
  strike?: number;
  openInterest?: number;
}

async function fetchYahooChain(symbol: string): Promise<{ ok: true; agg: ChainAggregates } | { ok: false; note: string }> {
  try {
    const crumb = await ensureCrumb();
    const yahooSym = symbol === "NIFTY" ? "%5ENSEI" : encodeURIComponent(`${symbol}.NS`);
    const res = await fetchWithTimeout(
      `https://query2.finance.yahoo.com/v7/finance/options/${yahooSym}?crumb=${encodeURIComponent(crumb)}`,
      { headers: { "User-Agent": UA, Accept: "application/json" } },
    );
    if (!res.ok) return { ok: false, note: `Yahoo options answered HTTP ${res.status} (the free options endpoint is crumb-narrowed — live-probed 2026-10-22)` };
    const json = JSON.parse(await readBodyBounded(res, 12_000)) as {
      optionChain?: { result?: Array<{ options?: Array<{ calls?: YahooOptionContract[]; puts?: YahooOptionContract[] }> }> };
    };
    const near = json.optionChain?.result?.[0]?.options?.[0];
    const calls = near?.calls ?? [];
    const puts = near?.puts ?? [];
    const callOi = calls.reduce((s, c) => s + (c.openInterest ?? 0), 0);
    const putOi = puts.reduce((s, p) => s + (p.openInterest ?? 0), 0);
    if (callOi <= 0 && putOi <= 0) return { ok: false, note: "Yahoo chain parsed but carries no open interest" };

    return { ok: true, agg: { callOi, putOi, callOiChange: 0, putOiChange: 0, spot: null } };
  } catch (err) {
    return { ok: false, note: `Yahoo leg failed: ${(err as Error).message?.slice(0, 120)}` };
  }
}

export async function sweepOptionsOi(symbol = "NIFTY"): Promise<OptionsSweepResult> {
  const base = { symbol, pcr: null as number | null, buildup: "UNKNOWN" as OiBuildup };
  try {
    const nse = await fetchNseChain(symbol);
    if (nse.ok) {
      const { pcr } = pcrAndBuildup(nse.agg);
      if (pcr == null) return { ...base, ok: false, leg: "nse", note: "NSE chain answered but the PCR failed its gate" };
      await persistIndicatorPoints([{ name: `OPT_PCR_${symbol}`, value: pcr, source: OPT_SOURCE_NSE }]);

      const buildup = await computeAndStoreBuildup(symbol, nse.agg);
      console.log(`[options-oi] ${symbol} PCR ${pcr.toFixed(2)} via NSE (CE ${Math.round(nse.agg.callOi)} / PE ${Math.round(nse.agg.putOi)} · build-up ${buildup})`);
      return { ...base, ok: true, leg: "nse", pcr, buildup, note: `PCR ${pcr.toFixed(2)} — NSE option-chain, nearest strikes aggregated · build-up ${buildup}` };
    }
    const yh = await fetchYahooChain(symbol);
    if (yh.ok) {
      const { pcr } = pcrAndBuildup(yh.agg);
      if (pcr == null) return { ...base, ok: false, leg: "yahoo", note: "Yahoo chain answered but the PCR failed its gate" };
      await persistIndicatorPoints([{ name: `OPT_PCR_${symbol}`, value: pcr, source: OPT_SOURCE_YAHOO }]);
      console.log(`[options-oi] ${symbol} PCR ${pcr.toFixed(2)} via Yahoo (nearest expiry)`);
      return { ...base, ok: true, leg: "yahoo", pcr, note: `PCR ${pcr.toFixed(2)} — Yahoo nearest-expiry chain (no OI-change: build-up class unavailable on this leg)` };
    }
    console.warn(`[options-oi] ${symbol}: both legs unreachable from this network — NSE: ${nse.note} · Yahoo: ${yh.note}`);
    return { ...base, ok: false, leg: "none", note: `both legs unreachable from this network — NSE: ${nse.note} · Yahoo: ${yh.note} (the module stays wired; a network that reaches either leg will store the reading)` };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    return { ...base, ok: false, leg: "none", note };
  }
}

export async function getStoredPcrSeries(symbol = "NIFTY", limitDays = 365): Promise<Array<{ dateKey: string; value: number }>> {
  try {
    const { db } = await import("../db");
    const rows = await db.marketIndicatorPoint.findMany({
      where: { name: `OPT_PCR_${symbol}` },
      orderBy: { dateKey: "desc" },
      take: limitDays,
      select: { dateKey: true, value: true },
    });
    return rows.reverse().map((r) => ({ dateKey: r.dateKey, value: r.value }));
  } catch {
    return [];
  }
}
