import { NextResponse } from "next/server";
import { getScreenerRows } from "@/lib/analytics-service";
import { factorExposure, type FactorExposureRow } from "@/lib/engine/factor-exposure";
import { computeMomentumScore } from "@/lib/engine/momentum-score";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const SCORE_KEYS: Record<string, (r: { iiScore: number | null; bqScore: number | null; compounderScore?: number | null; longTermScore?: number | null }) => number | null> = {
  compounder: (r) => r.compounderScore ?? null,
  ii: (r) => r.iiScore ?? null,
  bq: (r) => r.bqScore ?? null,
  ltis: (r) => r.longTermScore ?? null,
};

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const keyRaw = (url.searchParams.get("scoreKey") ?? "compounder").trim().toLowerCase();
    const scoreKey = keyRaw in SCORE_KEYS ? keyRaw : "compounder";
    const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") ?? 50) || 50));
    const rows = await getScreenerRows();
    const read = SCORE_KEYS[scoreKey]!;
    const mapped: FactorExposureRow[] = rows.map((r) => ({
      ticker: r.ticker,
      sector: typeof r.sector === "string" && r.sector.trim().length > 0 ? r.sector : null,
      marketCapCr: typeof r.marketCapCr === "number" && Number.isFinite(r.marketCapCr) ? r.marketCapCr : null,
      momentumScore: null,
      score: read(r as Parameters<typeof read>[0]) ?? -1,
    }));

    const top = [...mapped].sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker, "en")).slice(0, limit);

    const momentumByTicker = new Map<string, number>();
    try {
      const tickers = top.map((r) => r.ticker);
      const benchCloses: number[] = [];
      const benchPts = await db.benchmarkRow.findMany({
        where: { symbol: "NIFTY_50_TRI" },
        orderBy: { dateKey: "desc" },
        take: 260,
        select: { close: true },
      });
      for (const b of benchPts) {
        if (typeof b.close === "number" && Number.isFinite(b.close) && b.close > 0) benchCloses.push(b.close);
      }
      const benchAsc = [...benchCloses].reverse();
      for (const t of tickers) {
        const pts = await db.stockPricePoint.findMany({
          where: { ticker: t },
          orderBy: { dateKey: "desc" },
          take: 260,
          select: { close: true, adjustedClose: true, volume: true },
        });
        if (pts.length < 60) continue;
        const asc = [...pts].reverse();
        const m = computeMomentumScore({
          closes: asc.map((p) => p.close),
          adjustedCloses: asc.map((p) => p.adjustedClose ?? p.close),
          volumes: asc.map((p) => (p.volume == null ? null : Number(p.volume))),
          benchmarkCloses: benchAsc,
        });
        if (m.score != null && Number.isFinite(m.score)) {
          const maxAchievable = m.scoreBreakdown.maxAchievable;
          const normalized = maxAchievable > 0 && maxAchievable !== 100 ? (m.score * 100) / maxAchievable : m.score;
          momentumByTicker.set(t, Number.isFinite(normalized) ? normalized : m.score);
        }
      }
      for (const r of top) r.momentumScore = momentumByTicker.get(r.ticker) ?? null;
    } catch {
      for (const r of top) r.momentumScore = null;
    }

    const result = factorExposure({ rows: top });
    return NextResponse.json({
      result,
      scoreKey,
      limit,
      universeRows: mapped.length,
      momentumWired: momentumByTicker.size,
      note:
        "the X-ray over the screener's own cross-section, top " + limit + " by " + scoreKey + " — rankings can be silent sector/size bets; this panel makes the bet visible and shows the sector-neutral re-rank (the list itself never changes silently)" +
        (momentumByTicker.size > 0 ? ` · the momentum tilt is measured from 260-day price/volume history vs the NIFTY benchmark for ${momentumByTicker.size} of ${top.length} top rows (renormalized to the 0–100 scale when legs abstain — never a zero-fill)` : ""),
    });
  } catch (error) {
    console.error("factor-exposure error", error);
    return NextResponse.json({ ok: false, error: "The factor-exposure X-ray failed" }, { status: 500 });
  }
}
