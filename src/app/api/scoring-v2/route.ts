import { NextResponse } from "next/server";
import { computeMomentumScore } from "@/lib/engine/momentum-score";
import { annualizedVolPct, sampleStdev, correlation } from "@/lib/engine/math";
import { db } from "@/lib/db";
import { getScreenerRows, getAnnualVolMap } from "@/lib/analytics-service";
import { sectorRelativeScore, type SectorRelativeRow } from "@/lib/engine/sector-relative-score";
import { scoreEnsemble, type EnsembleEvidence } from "@/lib/engine/score-ensemble";
import { scoreRiskOverlay, type ScoreRiskRow } from "@/lib/engine/score-risk-overlay";
import { spearman } from "@/lib/engine/pillar-evidence";
import { readScoringOutcomeRows } from "@/lib/market-data/scoring-outcome-rows";
import { crossSectionalFactor, type CsFactorRow } from "@/lib/engine/cross-sectional-factor";
import { pooledScoreCalibration } from "@/lib/engine/pooled-score-calibration";
import { regimeConditionalWeights, type RegimeIcInput, type RegimeState } from "@/lib/engine/regime-conditional-prediction";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const keyRaw = (url.searchParams.get("scoreKey") ?? "compounder").trim().toLowerCase();
    const scoreKey = ["compounder", "ii", "bq", "ltis"].includes(keyRaw) ? keyRaw : "compounder";
    const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") ?? 50) || 50));

    const rows = await getScreenerRows();
    const read = (r: (typeof rows)[number]): number | null =>
      (scoreKey === "ii" ? r.iiScore : scoreKey === "bq" ? r.bqScore : scoreKey === "ltis" ? r.longTermScore ?? null : r.compounderScore ?? null) ?? null;

    const f1Rows: SectorRelativeRow[] = rows.map((r) => ({
      ticker: r.ticker,
      sector: typeof r.sector === "string" && r.sector.trim().length > 0 ? r.sector : null,
      rocePct: r.roce ?? null,
      epsCagr3yPct: r.epsCagr3y ?? null,
      ebitdaMarginPct: r.ebitdaMargin ?? null,
      debtToEquity: r.debtToEquity ?? null,
      pe: r.pe ?? null,
    }));
    const f1 = sectorRelativeScore(f1Rows);
    const sectorRelByTicker = new Map(f1.rows.map((r) => [r.ticker, r.sectorRelativeScore]));

    const top = [...rows]
      .map((r) => ({ r, s: read(r) ?? -1 }))
      .sort((a, b) => b.s - a.s || a.r.ticker.localeCompare(b.r.ticker, "en"))
      .slice(0, limit)
      .map((x) => x.r);

    const momentumByTicker = new Map<string, number>();
    const momentumPtsByTicker = new Map<string, Array<{ dateKey: string; close: number; adjustedClose: number | null; volume: number | null }>>();
    {

      const uniq = [...new Set([...top.map((r) => r.ticker), ...rows.map((r) => r.ticker)])].slice(0, 400);
      const byTicker = new Map<string, Array<{ dateKey: string; close: number; adjustedClose: number | null; volume: number | null }>>();
      for (const t of uniq) {
        const pts = await db.stockPricePoint.findMany({
          where: { ticker: t },
          orderBy: { dateKey: "desc" },
          take: 260,
          select: { dateKey: true, close: true, adjustedClose: true, volume: true },
        });
        byTicker.set(
          t,
          pts.map((p) => ({
            dateKey: p.dateKey,
            close: p.close,
            adjustedClose: p.adjustedClose,
            volume: p.volume == null ? null : Number(p.volume),
          })),
        );
      }
      const benchCloses: number[] = [];
      try {
        const benchPts = await db.benchmarkRow.findMany({
          where: { symbol: "NIFTY_50_TRI" },
          orderBy: { dateKey: "desc" },
          take: 260,
          select: { close: true },
        });
        for (const b of benchPts) {
          if (typeof b.close === "number" && Number.isFinite(b.close) && b.close > 0) benchCloses.push(b.close);
        }
      } catch {
      }
      for (const [t, pts] of byTicker) {
        momentumPtsByTicker.set(t, pts);
        if (pts.length < 60) continue;
        const asc = [...pts].reverse();
        const m = computeMomentumScore({
          closes: asc.map((p) => p.close),
          adjustedCloses: asc.map((p) => p.adjustedClose ?? p.close),
          volumes: asc.map((p) => (p.volume == null ? null : p.volume)),
          benchmarkCloses: [...benchCloses].reverse(),
        });
        if (m.score != null && Number.isFinite(m.score)) {

          const maxAchievable = m.scoreBreakdown.maxAchievable;
          const normalized = maxAchievable > 0 && maxAchievable !== 100 ? (m.score * 100) / maxAchievable : m.score;
          momentumByTicker.set(t, Number.isFinite(normalized) ? normalized : m.score);
        }
      }
    }

    const outcome = await readScoringOutcomeRows();
    const icOf = (pick: (r: (typeof outcome.rows)[number]) => number | null): { ic: number | null; n: number } => {
      const pairs: Array<{ x: number; y: number }> = [];
      for (const r of outcome.rows) {
        const x = pick(r);
        const y = r.realized12mPct;
        if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) pairs.push({ x, y });
      }
      if (pairs.length < 10) return { ic: null, n: pairs.length };
      const ic = spearman(
        pairs.map((p) => p.x),
        pairs.map((p) => p.y),
      );
      return { ic, n: pairs.length };
    };

    const sectorRelPairs: Array<{ x: number; y: number }> = [];
    for (const r of outcome.rows) {
      const x = sectorRelByTicker.get(r.ticker) ?? null;
      const y = r.realized12mPct;
      if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) sectorRelPairs.push({ x, y });
    }
    const evidence: EnsembleEvidence[] = [
      { member: "ii", ...icOf((r) => r.ii) },
      { member: "bq", ...icOf((r) => r.quality) },
      { member: "compounder", ...icOf((r) => r.compounder) },
      { member: "ltis", ...icOf((r) => r.ltis) },
      { member: "masters", ...icOf((r) => r.mastersConsensus) },
      {
        member: "sectorRel",
        ic:
          sectorRelPairs.length >= 10
            ? spearman(
                sectorRelPairs.map((p) => p.x),
                sectorRelPairs.map((p) => p.y),
              )
            : null,
        n: sectorRelPairs.length,
      },
    ];

    {
      const momentumPairs: Array<{ x: number; y: number }> = [];
      for (const r of outcome.rows) {
        const x = momentumByTicker.get(r.ticker) ?? null;
        const y = r.realized12mPct;
        if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) momentumPairs.push({ x, y });
      }
      const momentumIc = momentumPairs.length >= 10 ? spearman(momentumPairs.map((p) => p.x), momentumPairs.map((p) => p.y)) : null;
      evidence.push({ member: "momentum", ic: momentumIc, n: momentumPairs.length });
    }

    const f2 = scoreEnsemble({
      rows: top.map((r) => ({
        ticker: r.ticker,
        scores: {
          ii: r.iiScore ?? null,
          bq: r.bqScore ?? null,
          compounder: r.compounderScore ?? null,
          ltis: r.longTermScore ?? null,
          masters: r.investorConsensus ?? null,
          sectorRel: sectorRelByTicker.get(r.ticker) ?? null,
          momentum: momentumByTicker.get(r.ticker) ?? null,
        },
      })),
      evidence,
    });

    const tickers = top.map((r) => r.ticker);
    const closesByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
    for (const t of tickers) {

      const stored = momentumPtsByTicker.get(t);
      if (stored != null && stored.length >= 30) {
        closesByTicker.set(
          t,
          stored.map((p) => ({ dateKey: p.dateKey, close: p.close })).slice(0, 120),
        );
      }
    }
    if (closesByTicker.size === 0 && tickers.length) {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker: { in: tickers } },
        orderBy: { dateKey: "desc" },
        take: tickers.length * 120,
      });
      for (const p of pts) {
        const arr = closesByTicker.get(p.ticker) ?? [];
        if (arr.length < 120) arr.push({ dateKey: p.dateKey, close: p.close });
        closesByTicker.set(p.ticker, arr);
      }
    }
    const bench = await db.benchmarkRow.findMany({
      where: { symbol: "NIFTY_50_TRI" },
      orderBy: { dateKey: "desc" },
      take: 120,
      select: { dateKey: true, close: true },
    });

    const annualizedVol = (pts: Array<{ dateKey: string; close: number }>): number | null => {
      if (pts.length < 30) return null;
      const ordered = [...pts].reverse();
      const rets: number[] = [];
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1]!.close;
        const b = ordered[i]!.close;
        if (a > 0 && b > 0) rets.push(Math.log(b / a));
      }
      if (rets.length < 29) return null;
      const v = annualizedVolPct(sampleStdev(rets));
      return v == null ? null : Number(v.toFixed(2));
    };
    const betaVs = (pts: Array<{ dateKey: string; close: number }>): number | null => {
      if (pts.length < 30 || bench.length < 30) return null;
      const ordered = [...pts].reverse();
      const stockRets: Array<{ d: string; r: number }> = [];
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1]!;
        const b = ordered[i]!;
        if (a.close > 0 && b.close > 0) stockRets.push({ d: b.dateKey, r: Math.log(b.close / a.close) });
      }
      const benchRets = new Map<string, number>();
      for (let i = 1; i < bench.length; i++) {
        const a = bench[i - 1]!;
        const b = bench[i]!;
        if (a.close > 0 && b.close > 0) benchRets.set(b.dateKey, Math.log(b.close / a.close));
      }
      const joined: Array<{ s: number; m: number }> = [];
      for (const sr of stockRets) {
        const m = benchRets.get(sr.d);
        if (m != null) joined.push({ s: sr.r, m });
      }
      if (joined.length < 29) return null;

      const sArr = joined.map((j) => j.s);
      const mArr = joined.map((j) => j.m);
      const rho = correlation(sArr, mArr);
      const sdS = sampleStdev(sArr);
      const sdM = sampleStdev(mArr);
      if (rho == null || sdS == null || sdM == null || sdM <= 0) return null;
      return Number((rho * (sdS / sdM)).toFixed(2));
    };

    const listSectorCounts: Record<string, number> = {};
    const universeSectorCounts: Record<string, number> = {};
    for (const r of rows) {
      const k = (typeof r.sector === "string" && r.sector.trim()) || "Unknown";
      universeSectorCounts[k] = (universeSectorCounts[k] ?? 0) + 1;
    }
    for (const r of top) {
      const k = (typeof r.sector === "string" && r.sector.trim()) || "Unknown";
      listSectorCounts[k] = (listSectorCounts[k] ?? 0) + 1;
    }
    let annualVolByTicker: Map<string, number> = new Map();
    try {
      annualVolByTicker = await getAnnualVolMap();
    } catch {
      annualVolByTicker = new Map();
    }
    const f4Rows: ScoreRiskRow[] = top.map((r) => {
      const pts = closesByTicker.get(r.ticker) ?? [];
      return {
        ticker: r.ticker,
        sector: typeof r.sector === "string" && r.sector.trim() ? r.sector : null,
        marketCapCr: typeof r.marketCapCr === "number" && Number.isFinite(r.marketCapCr) ? r.marketCapCr : null,
        volPct: annualVolByTicker.get(r.ticker) ?? annualizedVol(pts),
        beta: betaVs(pts),
        headlineScore: read(r),
      };
    });
    const f4 = scoreRiskOverlay({ rows: f4Rows, sectorShares: { listSectorCounts, universeSectorCounts } });

    const benchRows = await db.benchmarkRow.findMany({
      where: { symbol: "NIFTY_50_TRI" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    const benchCloseByDate = new Map(benchRows.map((b) => [b.dateKey, b.close]));
    const nearestBench = (dk: string): number | null => {
      const exact = benchCloseByDate.get(dk);
      if (exact != null) return exact;
      let best: { gap: number; close: number } | null = null;
      for (const b of benchRows) {
        const gap = Math.abs(Date.parse(b.dateKey) - Date.parse(dk));
        if (best == null || gap < best.gap) best = { gap, close: b.close };
        if (best.gap === 0) break;
      }
      return best && best.gap <= 45 * 86_400_000 ? best.close : null;
    };
    const screenerByTicker = new Map(rows.map((r) => [r.ticker, r]));
    const regimeOf = (startKey: string, endKey: string): RegimeState | null => {
      const a = nearestBench(startKey);
      const b = nearestBench(endKey);
      if (a == null || b == null || a <= 0) return null;
      const ret = (b / a - 1) * 100;
      if (ret > 15) return "BULL";
      if (ret < -15) return "BEAR";
      return "SIDEWAYS";
    };
    const regimeIcs: RegimeIcInput[] = [];
    let techFamilyIcs: Array<{ regime: "BULL" | "SIDEWAYS" | "BEAR"; ic: number | null; n: number }> | null = null;
    try {
      const { buildRegimeConditionalInput } = await import("@/lib/prediction-inputs");
      const built = await buildRegimeConditionalInput(Date.now());
      if (built?.familyIcs) {
        techFamilyIcs = built.familyIcs
          .filter((e) => e.family === "technical")
          .map((e) => ({ regime: e.regime, ic: e.ic, n: e.n }));
      }
    } catch {
    }
    for (const state of ["BULL", "SIDEWAYS", "BEAR"] as const) {
      const bucket = outcome.rows.filter((r) => {
        const endMs = Date.parse(r.dateKey) + 12 * 30.44 * 86_400_000;
        return regimeOf(r.dateKey, new Date(endMs).toISOString().slice(0, 10)) === state;
      });
      const icIn = (pick: (r: (typeof outcome.rows)[number]) => number | null): { ic: number | null; n: number } => {
        const pairs = bucket
          .map((r) => ({ x: pick(r), y: r.realized12mPct }))
          .filter((p): p is { x: number; y: number } => p.x != null && p.y != null && Number.isFinite(p.x) && Number.isFinite(p.y));
        if (pairs.length < 10) return { ic: null, n: pairs.length };
        return { ic: spearman(pairs.map((p) => p.x), pairs.map((p) => p.y)), n: pairs.length };
      };

      regimeIcs.push({ family: "momentum", regime: state, ...icIn((r) => momentumByTicker.get(r.ticker) ?? null) });
      regimeIcs.push({
        family: "valuation",
        regime: state,
        ...icIn((r) => {
          const sc = screenerByTicker.get(r.ticker);
          return sc != null && sc.pe != null && sc.pe > 0 ? -sc.pe : null;
        }),
      });
      regimeIcs.push({ family: "quality", regime: state, ...icIn((r) => r.quality) });


      const techCell = techFamilyIcs?.find((t) => t.regime === state);
      regimeIcs.push({
        family: "technical",
        regime: state,
        ic: techCell?.ic ?? null,
        n: techCell?.n ?? 0,
      });
    }
    const g1 = regimeConditionalWeights(regimeIcs);

    const csRows: CsFactorRow[] = [];
    for (const r of outcome.rows) {
      const sc = screenerByTicker.get(r.ticker);
      if (!sc || r.realized12mPct == null) continue;
      csRows.push({
        ticker: r.ticker,
        value: sc.pe != null && sc.pe > 0 ? -sc.pe : null,
        quality: sc.bqScore ?? null,
        growth: sc.epsCagr3y ?? null,
        momentum: momentumByTicker.get(r.ticker) ?? null,
        size: sc.marketCapCr != null && sc.marketCapCr > 0 ? Math.log(sc.marketCapCr) : null,
        realizedForwardPct: r.realized12mPct,
      });
    }

    const g3 = crossSectionalFactor(csRows);

    const pairsOf = (pick: (r: (typeof outcome.rows)[number]) => number | null) =>
      outcome.rows
        .map((r) => ({ score: pick(r), realizedForwardPct: r.realized12mPct }))
        .filter((p): p is { score: number; realizedForwardPct: number } => p.score != null && p.realizedForwardPct != null);
    const g4 = {
      ii: pooledScoreCalibration(pairsOf((r) => r.ii)),
      bq: pooledScoreCalibration(pairsOf((r) => r.quality)),
      compounder: pooledScoreCalibration(pairsOf((r) => r.compounder)),
    };

    return NextResponse.json({
      scoreKey,
      limit,
      universeRows: rows.length,
      sectorRelative: f1,
      ensemble: f2,
      risk: f4,
      regimeConditional: g1,
      crossSectional: g3,
      pooledCalibration: g4,
      evidence: evidence.map((e) => ({ member: e.member, ic: e.ic == null ? null : Number(e.ic.toFixed(3)), n: e.n })),
      outcomeRead: {
        rowsRead: outcome.rowsRead,
        rowsRealized: outcome.rowsRealized,
        note: outcome.note,
      },
      note:
        "the Wave F+G lenses over the screener's own cross-section — the sector-relative percentiles rank the FULL universe; the ensemble and risk lenses describe the top-N by the chosen score · the Wave G lens set: the regime-conditional family multipliers (per-regime ICs measured on outcome windows regime-labelled from the stored NIFTY benchmark, ±15% thresholds), the cross-sectional ridge factor model (a challenger reading beside the drift stack), and the pooled isotonic score→return calibration · the momentum member is fully wired (12−1 momentum computed WITH volumes and the NIFTY benchmark, renormalized to the 0–100 scale when legs abstain; the cross-sectional factor carries a measured momentum column — never a zero-fill) · nothing here re-ranks the served lists or adjusts a served prediction silently (the C8 rule: these are lenses beside the headline scores)",
    });
  } catch (error) {
    console.error("scoring-v2 error", error);
    return NextResponse.json({ ok: false, error: "The scoring-v2 read failed" }, { status: 500 });
  }
}
