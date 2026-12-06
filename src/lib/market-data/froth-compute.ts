import { db } from "@/lib/db";
import { median } from "@/lib/engine/math";
import { closeNear, type PricePointLite } from "@/lib/engine/event-price-impact";
import { computeFrothGauge, type FrothGaugeResult } from "@/lib/engine/froth-gauge";

const FROTH_MIN_52W_CLOSES = 253;

const FROTH_NEW_EXTREME_PROXIMITY = 0.95;

const FROTH_RETURN_WINDOW_DAYS = 90;

const FROTH_SMALLCAP_MCAP_CR = 5_000;

const RETURN_TOLERANCE_DAYS = 14;

export interface FrothGaugeSection {

  inputs: {
    newHighs52w: number | null;
    newLows52w: number | null;
    universeCount: number | null;
    topSectorSharePct: number | null;
    smallcapMinusNifty90dPct: number | null;
  };

  gauge: FrothGaugeResult | null;

  notes: string[];
}

function addDaysKey(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function return90dPct(series: readonly PricePointLite[], latestKey: string): number | null {
  if (series.length === 0) return null;
  const latest = series[series.length - 1];
  const base = closeNear(series, addDaysKey(latestKey, -FROTH_RETURN_WINDOW_DAYS), RETURN_TOLERANCE_DAYS);
  if (base == null || base.dateKey >= latest.dateKey || base.close <= 0) return null;
  return (latest.close / base.close - 1) * 100;
}

export async function computeFrothGaugeSection(): Promise<FrothGaugeSection> {
  const notes: string[] = [];

  let latestKey: string | null = null;
  let windowRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
  try {
    const latest = await db.stockPricePoint.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    latestKey = latest?.dateKey ?? null;
    if (latestKey != null) {
      const cutoff = addDaysKey(latestKey, -(FROTH_MIN_52W_CLOSES + 117));
      windowRows = await db.stockPricePoint.findMany({
        where: { dateKey: { gte: cutoff } },
        orderBy: { dateKey: "asc" },
        select: { ticker: true, dateKey: true, close: true },
      });
    }
  } catch {
    latestKey = null;
    windowRows = [];
  }
  if (latestKey == null || windowRows.length === 0) {
    notes.push("No stored price history yet — the froth gauge needs at least a 52-week universe of stored closes (accumulates as the owner fetches).");
    return {
      inputs: { newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: null, smallcapMinusNifty90dPct: null },
      gauge: null,
      notes,
    };
  }

  const byTicker = new Map<string, PricePointLite[]>();
  for (const r of windowRows) {
    if (!(r.close > 0)) continue;
    const list = byTicker.get(r.ticker) ?? [];
    list.push({ dateKey: r.dateKey, close: r.close });
    byTicker.set(r.ticker, list);
  }

  let newHighs = 0;
  let newLows = 0;
  let universeCount = 0;
  const ret90ByTicker = new Map<string, number>();
  for (const [ticker, series] of byTicker) {
    if (ticker === "NIFTYBEES") continue;
    if (series.length < FROTH_MIN_52W_CLOSES) continue;
    universeCount++;
    const high = Math.max(...series.map((p) => p.close));
    const low = Math.min(...series.map((p) => p.close));
    const latestClose = series[series.length - 1].close;
    if (latestClose >= FROTH_NEW_EXTREME_PROXIMITY * high) newHighs++;
    if (latestClose > 0 && low > 0 && latestClose <= (1 / FROTH_NEW_EXTREME_PROXIMITY) * low) newLows++;
    const r90 = return90dPct(series, latestKey);
    if (r90 !== null) ret90ByTicker.set(ticker, r90);
  }

  let sectorByTicker = new Map<string, string>();
  let mcapByTicker = new Map<string, number>();
  try {
    const companies = await db.company.findMany({ select: { ticker: true, sector: true, marketCapCr: true } });
    sectorByTicker = new Map(companies.filter((c) => c.sector != null && c.sector.trim().length > 0).map((c) => [c.ticker, (c.sector as string).trim()]));
    mcapByTicker = new Map(companies.filter((c) => c.marketCapCr != null && c.marketCapCr > 0).map((c) => [c.ticker, c.marketCapCr as number]));
  } catch (err) {
    console.debug("froth sector read:", err);
  }

  let topSectorSharePct: number | null = null;
  {
    const bySector = new Map<string, number[]>();
    for (const [ticker, r90] of ret90ByTicker) {
      const sector = sectorByTicker.get(ticker);
      if (sector == null) continue;
      const list = bySector.get(sector) ?? [];
      list.push(r90);
      bySector.set(sector, list);
    }
    const sectorReturns: { sector: string; ret: number }[] = [];
    for (const [sector, list] of bySector) {
      if (list.length < 3) continue;
      const m = median(list);
      if (m !== null) sectorReturns.push({ sector, ret: m });
    }
    const positives = sectorReturns.filter((s) => s.ret > 0);
    if (positives.length >= 3) {
      positives.sort((a, b) => b.ret - a.ret);
      const top3 = positives.slice(0, 3).reduce((s, x) => s + x.ret, 0);
      const all = positives.reduce((s, x) => s + x.ret, 0);
      if (all > 0) topSectorSharePct = Math.round((top3 / all) * 1000) / 10;
    }
  }

  let smallcapMinusNifty90dPct: number | null = null;
  {
    const benchSeries = byTicker.get("NIFTYBEES") ?? [];
    const nifty90 = benchSeries.length >= FROTH_MIN_52W_CLOSES ? return90dPct(benchSeries, latestKey) : null;
    if (nifty90 === null) {
      notes.push("NIFTYBEES benchmark history is under a year old (or the 90-day window is missing) — the smallcap−Nifty divergence leg is honestly absent.");
    }
    const smallcapRets: number[] = [];
    for (const [ticker, r90] of ret90ByTicker) {
      const mcap = mcapByTicker.get(ticker);
      if (mcap == null) continue;
      if (mcap < FROTH_SMALLCAP_MCAP_CR) smallcapRets.push(r90);
    }
    const medianSmallcap = median(smallcapRets);
    if (medianSmallcap === null) {
      notes.push("No smallcap (market cap < ₹5,000 cr) with a measured 90-day return yet — the divergence leg is honestly absent.");
    } else if (nifty90 !== null) {
      smallcapMinusNifty90dPct = Math.round((medianSmallcap - nifty90) * 10) / 10;
    }
  }

  if (universeCount === 0) {
    notes.push(`No ticker has ≥${FROTH_MIN_52W_CLOSES} stored closes in the trailing window yet — the breadth leg is honestly absent (the gauge fills as the owner fetches more price history).`);
  } else {
    notes.push(`${universeCount} ticker(s) with ≥${FROTH_MIN_52W_CLOSES} stored closes in the trailing window — a name counts as at new highs within 5% of its 52-week high (same for lows); ${newHighs} at highs vs ${newLows} at lows.`);
  }

  const inputs = {
    newHighs52w: universeCount > 0 ? newHighs : null,
    newLows52w: universeCount > 0 ? newLows : null,
    universeCount: universeCount > 0 ? universeCount : null,
    topSectorSharePct,
    smallcapMinusNifty90dPct,
  };
  const gauge = computeFrothGauge(inputs);
  if (gauge === null) {
    notes.push("No froth leg was computable yet — the gauge stays honestly silent until at least one leg has data.");
  }
  return { inputs, gauge, notes };
}
