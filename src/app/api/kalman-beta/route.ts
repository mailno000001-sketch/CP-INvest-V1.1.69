import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { cached, cacheDelete } from "@/lib/market-data/cache";
import { kalmanBeta } from "@/lib/engine/kalman-beta";
import { mean, roundTo } from "@/lib/engine/math";

export const dynamic = "force-dynamic";

const MIN_ALIGNED_PAIRS = 60;

const CACHE_TTL_MS = 10 * 60 * 1000;

interface KalmanBetaPayload {
  ok: boolean;
  ticker: string;
  nPairs: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  betaFinal: number | null;
  betaMean: number | null;
  alphaFinal: number | null;
  innovationVar: number | null;
  earlyMean: number | null;
  lateMean: number | null;
  note: string;
}

async function computeKalmanBeta(ticker: string): Promise<KalmanBetaPayload> {
  const abstain = (note: string, nPairs = 0): KalmanBetaPayload => ({
    ok: false,
    ticker,
    nPairs,
    firstDateKey: null,
    lastDateKey: null,
    betaFinal: null,
    betaMean: null,
    alphaFinal: null,
    innovationVar: null,
    earlyMean: null,
    lateMean: null,
    note,
  });

  let stockRows: Array<{ dateKey: string; close: number; adjustedClose: number | null }> = [];
  let benchRows: Array<{ dateKey: string; value: number }> = [];
  try {
    [stockRows, benchRows] = await Promise.all([
      db.stockPricePoint.findMany({
        where: { ticker },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true, adjustedClose: true },
      }),
      db.marketIndicatorPoint.findMany({
        where: { name: "NIFTY_50" },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, value: true },
      }),
    ]);
  } catch (err) {
    const why = (err as Error).message?.slice(0, 120) ?? "unknown error";
    return abstain(`abstained — the stored price history could not be read (${why}); nothing is guessed`);
  }

  const stockByDate = new Map<string, number>();
  for (const r of stockRows) {
    const basis =
      typeof r.adjustedClose === "number" && Number.isFinite(r.adjustedClose) && r.adjustedClose > 0 ? r.adjustedClose : r.close;
    if (Number.isFinite(basis) && basis > 0) stockByDate.set(r.dateKey, basis);
  }
  const benchByDate = new Map<string, number>();
  for (const r of benchRows) {
    if (Number.isFinite(r.value) && r.value > 0) benchByDate.set(r.dateKey, r.value);
  }

  const commonKeys = [...stockByDate.keys()].filter((k) => benchByDate.has(k)).sort();

  const marketReturns: number[] = [];
  const stockReturns: number[] = [];
  const pairDateKeys: string[] = [];
  for (let i = 1; i < commonKeys.length; i++) {
    const prevKey = commonKeys[i - 1];
    const curKey = commonKeys[i];
    const sp = stockByDate.get(prevKey);
    const sc = stockByDate.get(curKey);
    const mp = benchByDate.get(prevKey);
    const mc = benchByDate.get(curKey);
    if (sp === undefined || sc === undefined || mp === undefined || mc === undefined) continue;
    if (sp <= 0 || sc <= 0 || mp <= 0 || mc <= 0) continue;
    marketReturns.push(mc / mp - 1);
    stockReturns.push(sc / sp - 1);
    pairDateKeys.push(curKey);
  }

  if (pairDateKeys.length < MIN_ALIGNED_PAIRS) {
    return abstain(
      `abstained — only ${pairDateKeys.length} aligned daily-return pair(s) from ${stockRows.length} stored ${ticker} close(s) ∩ ${benchRows.length} stored NIFTY_50 level(s) (need ≥ ${MIN_ALIGNED_PAIRS}); a beta tracked on less is the prior wearing a filter's clothes`,
      pairDateKeys.length,
    );
  }

  const result = kalmanBeta(marketReturns, stockReturns);
  if (result.betaFinal === null || result.betaMean === null) {

    return abstain(result.note, pairDateKeys.length);
  }

  const n = result.betaSeries.length;
  const q = Math.max(1, Math.floor(n / 4));
  const earlyMean = roundTo(mean(result.betaSeries.slice(0, q)), 6);
  const lateMean = roundTo(mean(result.betaSeries.slice(n - q)), 6);

  return {
    ok: true,
    ticker,
    nPairs: pairDateKeys.length,
    firstDateKey: pairDateKeys[0] ?? null,
    lastDateKey: pairDateKeys[pairDateKeys.length - 1] ?? null,
    betaFinal: result.betaFinal,
    betaMean: result.betaMean,
    alphaFinal: result.alphaFinal,
    innovationVar: result.innovationVar,
    earlyMean,
    lateMean,
    note: result.note,
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }

    const { value: payload } = await cached<KalmanBetaPayload>(`kalman-beta:${ticker}`, CACHE_TTL_MS, () =>
      computeKalmanBeta(ticker),
    );

    if (!payload.ok) cacheDelete(`kalman-beta:${ticker}`);

    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("kalman-beta error", error);
    return NextResponse.json({ ok: false, note: "Kalman beta computation failed" }, { status: 500 });
  }
}
