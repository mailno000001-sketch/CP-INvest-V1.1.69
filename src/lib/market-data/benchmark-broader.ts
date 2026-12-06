import { Prisma } from "@prisma/client";
import { db } from "../db";
import { withSqliteBusyRetry } from "../sqlite-busy-retry";
import { getChart } from "./yahoo";
import { istDateKeyFromChartIso } from "./benchmark-index";

import { BENCHMARK_TRI_CAVEAT } from "./benchmark-tri";

export interface BroaderLeg {

  symbol: string;

  display: string;

  yahooSymbol: string;

  isTri: boolean;

  source: string;

  caveat: string;
}

export const BROADER_LEGS: BroaderLeg[] = [
  {
    symbol: "NIFTY_NEXT_50_TRI",
    display: "NIFTY Next 50 TRI (JUNIORBEES adj-close proxy)",
    yahooSymbol: "JUNIORBEES.NS",
    isTri: true,
    source: "juniorbees-adjclose-proxy",
    caveat:
      "TRI = the stored JUNIORBEES dividend-adjusted closes (the free honest proxy for NIFTY Next 50 total return); the ETF's ~0.1%/yr cost drag understates the true TRI, so any excess vs this series is marginally overstated, never hidden",
  },
  {
    symbol: "NIFTY_MIDCAP_150_TRI",
    display: "NIFTY Midcap 150 TRI (MID150BEES adj-close proxy)",
    yahooSymbol: "MID150BEES.NS",
    isTri: true,
    source: "mid150bees-adjclose-proxy",
    caveat:
      "TRI = the stored MID150BEES dividend-adjusted closes (the free honest proxy for NIFTY Midcap 150 total return); the ETF's ~0.1–0.2%/yr cost drag understates the true TRI, so any excess vs this series is marginally overstated, never hidden",
  },
  {
    symbol: "NIFTY_SMALLCAP_250",
    display: "NIFTY Smallcap 250 (price-only — the TRI proxy's raw leg)",
    yahooSymbol: "NIFTYSMLCAP250.NS",
    isTri: false,
    source: "yahoo-index-price",
    caveat:
      "PRICE-ONLY series (the NIFTY_SMALLCAP_250_TRI proxy's raw leg — kept for the side-by-side); a portfolio's excess vs this series alone is OVERSTATED by the missing dividends — read the TRI proxy beside it",
  },

  {
    symbol: "NIFTY_SMALLCAP_250_TRI",
    display: "NIFTY Smallcap 250 TRI (index price + ETF-measured dividend add-back)",
    yahooSymbol: "NIFTYSMLCAP250.NS",
    isTri: true,
    source: "smallcap-index-price-plus-etf-dividend-addback",
    caveat:
      "TRI PROXY = the stored NIFTY Smallcap 250 index price with the HDFC Smallcap 250 ETF's MEASURED dividend rate compounded on (the ETF's adjusted-vs-raw close divergence over its own live history — live-probed 2026-10-23, the ETF listed 2023-02); the add-back rate is measured over ~2 ETF years, so the early index years carry a proxy rate, not a contemporaneous one — stated, never hidden; any excess vs this series is now measured against a dividend-inclusive benchmark",
  },

  {
    symbol: "NIFTY_500",
    display: "NIFTY 500 (price-only)",
    yahooSymbol: "^CRSLDX",
    isTri: false,
    source: "yahoo-index-price",
    caveat:
      "PRICE-ONLY series (the free Yahoo ^CRSLDX NIFTY 500 index levels — no free NIFTY 500 TRI series exists); a portfolio's excess vs this series is OVERSTATED by the missing ~0.5–1%/yr dividends — labelled on every consumer",
  },
];

export const NIFTY_500_NOTE =
  "NIFTY 500 benchmark: DELIVERED as a PRICE-ONLY series — the free Yahoo ^CRSLDX NIFTY 500 index levels (live-probed 2026-10-24: NSE, INR, instrumentType INDEX, history from 2005). No free NIFTY 500 TRI series exists, so a portfolio's excess vs this series is OVERSTATED by the missing ~0.5–1%/yr dividends — labelled on every consumer. History: previously thought unreachable (the 2026-10-22 probe of 8 candidate tickers missed ^CRSLDX), so this leg was honestly NOT delivered until 2026-10-24; never guessed, never proxied by the wrong index.";

export { sizeClassBenchmarkSymbol } from "./size-class-benchmark";

const RANGE = "5y" as const;

const CHUNK_SIZE = 60;

export interface BroaderFetchResult {
  ok: boolean;
  symbol: string;

  rowsWritten: number;

  rowsStored: number;
  firstDate: string | null;
  lastDate: string | null;
  note?: string;
}

async function fetchLeg(leg: BroaderLeg): Promise<BroaderFetchResult> {
  const base: BroaderFetchResult = {
    ok: false, symbol: leg.symbol, rowsWritten: 0, rowsStored: 0,
    firstDate: null, lastDate: null,
  };
  try {
    const points = await getChart(leg.yahooSymbol, RANGE, "1d");
    if (!points.length) return { ...base, note: `Yahoo chart returned no ${leg.yahooSymbol} bars` };
    const byDate = new Map<string, number>();
    for (const p of points) {

      const v = leg.isTri ? (p.adjustedClose ?? p.close) : p.close;
      if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
      const dateKey = istDateKeyFromChartIso(p.date);
      if (!dateKey) continue;
      byDate.set(dateKey, v);
    }
    if (!byDate.size) return { ...base, note: "no valid levels in the chart response" };
    const clean = [...byDate.entries()].map(([dateKey, value]) => ({ dateKey, value }));
    clean.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

    const now = new Date();
    let written = 0;
    for (let i = 0; i < clean.length; i += CHUNK_SIZE) {
      const chunk = clean.slice(i, i + CHUNK_SIZE);
      const values = chunk.map((r) =>
        Prisma.sql`(lower(hex(randomblob(16))), ${leg.symbol}, ${r.dateKey}, ${r.value}, ${leg.isTri}, ${leg.source}, ${now})`,
      );
      const res = await withSqliteBusyRetry(() => db.$executeRaw`
        INSERT INTO BenchmarkRow (id, symbol, dateKey, close, isTri, source, createdAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(symbol, dateKey) DO UPDATE SET
          close = excluded.close,
          isTri = excluded.isTri,
          source = excluded.source
        WHERE BenchmarkRow.close != excluded.close`);
      written += res;
    }
    const stored = await db.benchmarkRow.count({ where: { symbol: leg.symbol } });
    const first = await db.benchmarkRow.findFirst({ where: { symbol: leg.symbol }, orderBy: { dateKey: "asc" }, select: { dateKey: true } });
    const last = await db.benchmarkRow.findFirst({ where: { symbol: leg.symbol }, orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    console.log(`[benchmark-broader] ${leg.symbol} ← ${leg.yahooSymbol}: ${clean.length} bar(s) served, ${written} new/revised — stored ${stored}`);
    return { ok: true, symbol: leg.symbol, rowsWritten: written, rowsStored: stored, firstDate: first?.dateKey ?? null, lastDate: last?.dateKey ?? null };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn(`[benchmark-broader] ${leg.symbol} fetch failed:`, note);
    return { ...base, note };
  }
}

async function fetchSmallcapTriProxy(): Promise<BroaderFetchResult> {
  const base: BroaderFetchResult = {
    ok: false, symbol: "NIFTY_SMALLCAP_250_TRI", rowsWritten: 0, rowsStored: 0,
    firstDate: null, lastDate: null,
  };
  try {

    const etf = await getChart("HDFCSML250.NS", "max", "1d");
    const etfPts = etf.filter((p) => typeof p.close === "number" && p.close > 0 && typeof p.adjustedClose === "number" && (p.adjustedClose as number) > 0);
    if (etfPts.length < 60) return { ...base, note: "the smallcap ETF series is too short to measure a dividend rate (needs ≥ 60 bars)" };
    const first = etfPts[0]!;
    const last = etfPts[etfPts.length - 1]!;
    const days = Math.max(1, Math.round((new Date(last.date).getTime() - new Date(first.date).getTime()) / 86_400_000));
    const years = days / 365.25;
    const priceReturn = (last.close as number) / (first.close as number);
    const adjReturn = (last.adjustedClose as number) / (first.adjustedClose as number);
    const addBackAnnual = Math.pow(adjReturn / priceReturn, 1 / years) - 1;
    if (!Number.isFinite(addBackAnnual) || addBackAnnual < -0.005 || addBackAnnual > 0.05) {
      return { ...base, note: `the ETF's measured add-back rate is outside the honest band (measured ${(addBackAnnual * 100).toFixed(2)}%/yr) — the proxy stays unwritten` };
    }

    const idx = await getChart("NIFTYSMLCAP250.NS", RANGE, "1d");
    const byDate = new Map<string, number>();
    for (const p of idx) {
      if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close <= 0) continue;
      const dateKey = istDateKeyFromChartIso(p.date);
      if (!dateKey) continue;
      byDate.set(dateKey, p.close);
    }
    if (!byDate.size) return { ...base, note: "no valid index levels in the chart response" };
    const clean = [...byDate.entries()].map(([dateKey, v]) => ({ dateKey, value: v })).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
    const dailyRate = Math.pow(1 + addBackAnnual, 1 / 252) - 1;
    const triPoints = clean.map((r, i) => ({ dateKey: r.dateKey, value: r.value * Math.pow(1 + dailyRate, i) }));

    const now = new Date();
    let written = 0;
    for (let i = 0; i < triPoints.length; i += CHUNK_SIZE) {
      const chunk = triPoints.slice(i, i + CHUNK_SIZE);
      const values = chunk.map((r) =>
        Prisma.sql`(lower(hex(randomblob(16))), 'NIFTY_SMALLCAP_250_TRI', ${r.dateKey}, ${r.value}, true, 'smallcap-index-price-plus-etf-dividend-addback', ${now})`,
      );
      const res = await withSqliteBusyRetry(() => db.$executeRaw`
        INSERT INTO BenchmarkRow (id, symbol, dateKey, close, isTri, source, createdAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(symbol, dateKey) DO UPDATE SET
          close = excluded.close,
          isTri = excluded.isTri,
          source = excluded.source
        WHERE BenchmarkRow.close != excluded.close`);
      written += res;
    }
    const stored = await db.benchmarkRow.count({ where: { symbol: "NIFTY_SMALLCAP_250_TRI" } });
    const f = await db.benchmarkRow.findFirst({ where: { symbol: "NIFTY_SMALLCAP_250_TRI" }, orderBy: { dateKey: "asc" }, select: { dateKey: true } });
    const l = await db.benchmarkRow.findFirst({ where: { symbol: "NIFTY_SMALLCAP_250_TRI" }, orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    console.log(`[benchmark-broader] NIFTY_SMALLCAP_250_TRI: add-back ${(addBackAnnual * 100).toFixed(2)}%/yr over ${years.toFixed(1)} ETF-years → ${triPoints.length} rows, ${written} new/revised`);
    return {
      ok: true, symbol: "NIFTY_SMALLCAP_250_TRI", rowsWritten: written, rowsStored: stored,
      firstDate: f?.dateKey ?? null, lastDate: l?.dateKey ?? null,
      note: `the TRI proxy: the index price with the ETF-measured ${(addBackAnnual * 100).toFixed(2)}%/yr dividend add-back compounded daily (${years.toFixed(1)} ETF-years of measurement)`,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[benchmark-broader] NIFTY_SMALLCAP_250_TRI build failed:", note);
    return { ...base, note };
  }
}

export async function fetchBroaderBenchmarks(): Promise<BroaderFetchResult[]> {
  const out: BroaderFetchResult[] = [];
  for (const leg of BROADER_LEGS) {

    if (leg.symbol === "NIFTY_SMALLCAP_250_TRI") {
      out.push(await fetchSmallcapTriProxy());
      continue;
    }
    out.push(await fetchLeg(leg));
  }
  return out;
}

export interface BroaderStatus {
  symbol: string;
  display: string;
  isTri: boolean;
  caveat: string;
  rows: number;
  firstDate: string | null;
  lastDate: string | null;
}

export const MF_MARKET_SERIES = "NIFTY_50_TRI" as const;
export const MF_MARKET_LABEL = "NIFTY 50 TRI (NIFTYBEES adj-close proxy — labelled, not official TRI)";

export const MF_SERIES_LABELS: Record<string, string> = {
  NIFTY_50_TRI: MF_MARKET_LABEL,
  NIFTY_NEXT_50_TRI: "NIFTY Next 50 TRI (JUNIORBEES adj-close proxy — the fund's own stated benchmark)",
  NIFTY_MIDCAP_150_TRI: "NIFTY Midcap 150 TRI (MID150BEES adj-close proxy — the fund's own stated benchmark)",
  NIFTY_SMALLCAP_250_TRI: "NIFTY Smallcap 250 TRI (index price + ETF-measured dividend add-back — the fund's own stated benchmark)",
};

export interface MappedFundBenchmark {

  symbol: string;

  label: string;

  matched: boolean;
}

export function mapFundBenchmark(benchmarkLabel: string | null, category: string | null): MappedFundBenchmark {
  const label = (benchmarkLabel ?? "").toLowerCase();
  const cat = (category ?? "").toLowerCase();
  if (/next\s*50|juniorbees/.test(label)) {
    return { symbol: "NIFTY_NEXT_50_TRI", label: MF_SERIES_LABELS.NIFTY_NEXT_50_TRI!, matched: true };
  }
  if (/mid\s*cap|midcap/.test(label) || (/mid\s*cap/.test(cat) && /150/.test(`${label} ${cat}`))) {
    return { symbol: "NIFTY_MIDCAP_150_TRI", label: MF_SERIES_LABELS.NIFTY_MIDCAP_150_TRI!, matched: true };
  }
  if (/small\s*cap|smallcap/.test(label) || (/small\s*cap/.test(cat) && /250/.test(`${label} ${cat}`))) {
    return { symbol: "NIFTY_SMALLCAP_250_TRI", label: MF_SERIES_LABELS.NIFTY_SMALLCAP_250_TRI!, matched: true };
  }
  if (/next\s*50/.test(cat)) {
    return { symbol: "NIFTY_NEXT_50_TRI", label: `${MF_SERIES_LABELS.NIFTY_NEXT_50_TRI!} (mapped from the fund's category)`, matched: true };
  }
  if (/mid\s*cap/.test(cat)) {
    return { symbol: "NIFTY_MIDCAP_150_TRI", label: `${MF_SERIES_LABELS.NIFTY_MIDCAP_150_TRI!} (mapped from the fund's category)`, matched: true };
  }
  if (/small\s*cap/.test(cat)) {
    return { symbol: "NIFTY_SMALLCAP_250_TRI", label: `${MF_SERIES_LABELS.NIFTY_SMALLCAP_250_TRI!} (mapped from the fund's category)`, matched: true };
  }
  if (/nifty\s*50|sensex|large\s*cap/.test(`${label} ${cat}`)) {
    return {
      symbol: MF_MARKET_SERIES,
      label: benchmarkLabel ? `${MF_SERIES_LABELS.NIFTY_50_TRI!} (the fund's own stated benchmark maps to the market series)` : MF_MARKET_LABEL,
      matched: true,
    };
  }

  return {
    symbol: MF_MARKET_SERIES,
    label: `${MF_MARKET_LABEL} — the fund's stated benchmark${benchmarkLabel ? ` ("${benchmarkLabel.slice(0, 60)}")` : ""} has no stored free proxy; the market yardstick stands in (an index-fund's "alpha" vs the wrong yardstick is beta in disguise — read with that caveat)`,
    matched: false,
  };
}

export function mfSeriesCaveat(symbol: string): string {
  const leg = BROADER_LEGS.find((l) => l.symbol === symbol);
  if (leg) return `${leg.caveat}. Past performance does not predict future returns.`;
  if (symbol === MF_MARKET_SERIES) {

    return `${BENCHMARK_TRI_CAVEAT}. Past performance does not predict future returns.`;
  }
  return `${MF_MARKET_LABEL} — no stored-caveat entry for this symbol yet; read the label beside it. Past performance does not predict future returns.`;
}
