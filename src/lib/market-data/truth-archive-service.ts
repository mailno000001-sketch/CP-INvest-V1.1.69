import { db } from "@/lib/db";
import { getArchiveStatus, getDelistedLedger } from "./bhavcopy-archive";
import { archiveEraLabel, pitAttrition, type PitAttritionResult } from "@/lib/engine/truth-archive";
import { benchmarkCagrBetween, type SeriesPoint } from "@/lib/engine/tri-backtest";
import { flowAdjustedReturns, timeSeriesRiskMetrics, type TimeSeriesRiskMetrics } from "@/lib/engine/timeseries-metrics";

export interface TruthArchiveGapWindow {
  label: string;
  years: number;
  priceCagrPct: number | null;
  triCagrPct: number | null;
  gapPp: number | null;
  note: string;
}

export interface TruthArchiveRead {
  generatedAtKey: string;
  archive: {
    status: Awaited<ReturnType<typeof getArchiveStatus>>;
    era: ReturnType<typeof archiveEraLabel>;
  };
  delisted: Awaited<ReturnType<typeof getDelistedLedger>>;
  pit: {
    freezeCount: number;
    firstFreezeKey: string | null;
    latestFreezeKey: string | null;

    attrition: PitAttritionResult | null;
    note: string;
  };
  portfolio: {

    months: number;

    returnsLinked: number;
    returnsSkipped: number;
    metrics: TimeSeriesRiskMetrics | null;

    triMetrics: TimeSeriesRiskMetrics | null;

    sharedMonths: number;
    note: string;
  };
  gapStrip: TruthArchiveGapWindow[];
  note: string;
}

function istTodayKey(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function keyMinusYears(key: string, years: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function monthKeyOf(dateKey: string): string {
  return dateKey.slice(0, 7);
}

function monthEndValues(rows: Array<{ dateKey: string; value: number }>): Array<{ periodKey: string; value: number }> {
  const byMonth = new Map<string, { periodKey: string; value: number }>();
  for (const r of rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1))) {
    byMonth.set(monthKeyOf(r.dateKey), { periodKey: monthKeyOf(r.dateKey), value: r.value });
  }
  return [...byMonth.values()];
}

function monthlyReturnsOf(monthEnd: Array<{ periodKey: string; value: number }>): number[] {
  const out: number[] = [];
  for (let i = 1; i < monthEnd.length; i++) {
    const prev = monthEnd[i - 1]!;
    const cur = monthEnd[i]!;
    if (prev.value > 0 && cur.value > 0) out.push((cur.value / prev.value - 1) * 100);
  }
  return out;
}

export async function buildTruthArchiveRead(): Promise<TruthArchiveRead> {
  const generatedAtKey = istTodayKey();

  const status = await getArchiveStatus();
  const era = archiveEraLabel({ firstDay: status.firstDay, lastDay: status.lastDay, dayCount: status.dayCount });
  const delisted = await getDelistedLedger();

  let pit: TruthArchiveRead["pit"] = {
    freezeCount: 0,
    firstFreezeKey: null,
    latestFreezeKey: null,
    attrition: null,
    note: "the PIT freeze ledger read failed — the reading abstains",
  };
  try {
    const freezes = await db.pITUniverseRow.groupBy({ by: ["asOfKey"] }).then((gs) => gs.map((g) => g.asOfKey).sort());
    if (freezes.length === 0) {
      pit = {
        freezeCount: 0,
        firstFreezeKey: null,
        latestFreezeKey: null,
        attrition: null,
        note: "no PIT freezes stored yet — the weekly freeze pass (Monday 20:30 IST, local compute) plants them; until then the survivorship read stays unsaid",
      };
    } else if (freezes.length === 1) {
      pit = {
        freezeCount: 1,
        firstFreezeKey: freezes[0]!,
        latestFreezeKey: freezes[0]!,
        attrition: null,
        note: `one freeze (${freezes[0]}) — attrition needs ≥ 2 freezes to compare; the ledger grows one honest week at a time`,
      };
    } else {
      const first = freezes[0]!;
      const latest = freezes[freezes.length - 1]!;
      const [firstRows, latestRows] = await Promise.all([
        db.pITUniverseRow.findMany({ where: { asOfKey: first }, select: { ticker: true } }),
        db.pITUniverseRow.findMany({ where: { asOfKey: latest }, select: { ticker: true } }),
      ]);
      const attrition = pitAttrition(
        firstRows.map((r) => r.ticker),
        latestRows.map((r) => r.ticker),
      );
      pit = {
        freezeCount: freezes.length,
        firstFreezeKey: first,
        latestFreezeKey: latest,
        attrition,
        note: `${freezes.length} weekly freeze(s) ${first} → ${latest}: ${attrition.note}`,
      };
    }
  } catch {
  }

  let pricePoints: SeriesPoint[] = [];
  let triPoints: SeriesPoint[] = [];
  try {
    const [priceRows, triRows] = await Promise.all([
      db.marketIndicatorPoint.findMany({ where: { name: "NIFTY_50" }, select: { dateKey: true, value: true }, orderBy: { dateKey: "asc" } }),
      db.benchmarkRow.findMany({ where: { symbol: "NIFTY_50_TRI" }, select: { dateKey: true, close: true }, orderBy: { dateKey: "asc" } }),
    ]);
    pricePoints = priceRows.filter((r) => Number.isFinite(r.value) && r.value > 0).map((r) => ({ dateKey: r.dateKey, value: r.value }));
    triPoints = triRows.filter((r) => Number.isFinite(r.close) && r.close > 0).map((r) => ({ dateKey: r.dateKey, value: r.close }));
  } catch {
  }

  const gapStrip: TruthArchiveGapWindow[] = [];
  const anchorKey = (() => {
    const lastPrice = pricePoints.length ? pricePoints[pricePoints.length - 1]!.dateKey : null;
    const lastTri = triPoints.length ? triPoints[triPoints.length - 1]!.dateKey : null;
    if (lastPrice == null && lastTri == null) return null;
    if (lastPrice == null) return lastTri;
    if (lastTri == null) return lastPrice;
    return lastPrice < lastTri ? lastPrice : lastTri;
  })();
  for (const years of [1, 3, 5]) {
    if (anchorKey == null) {
      gapStrip.push({ label: `${years}y`, years, priceCagrPct: null, triCagrPct: null, gapPp: null, note: "no benchmark series stored yet — FETCH ALL's market stage stores both legs" });
      continue;
    }
    const fromKey = keyMinusYears(anchorKey, years);
    const price = benchmarkCagrBetween(pricePoints, fromKey, anchorKey);
    const tri = benchmarkCagrBetween(triPoints, fromKey, anchorKey);
    const gap = price.cagrPct != null && tri.cagrPct != null ? Math.round((tri.cagrPct - price.cagrPct) * 100) / 100 : null;
    gapStrip.push({
      label: `${years}y`,
      years,
      priceCagrPct: price.cagrPct != null ? Math.round(price.cagrPct * 100) / 100 : null,
      triCagrPct: tri.cagrPct != null ? Math.round(tri.cagrPct * 100) / 100 : null,
      gapPp: gap,
      note:
        price.cagrPct == null && tri.cagrPct == null
          ? `the ${years}y window reaches before the stored series begin — the gap stays unsaid`
          : gap != null
            ? `the price index hides ${gap.toFixed(2)}pp/yr of dividends over this window`
            : `only one leg is stored for the ${years}y window — the gap needs both`,
    });
  }

  let portfolio: TruthArchiveRead["portfolio"] = {
    months: 0,
    returnsLinked: 0,
    returnsSkipped: 0,
    metrics: null,
    triMetrics: null,
    sharedMonths: 0,
    note: "the corpus ledger read failed — the reading abstains",
  };
  try {
    const snaps = await db.goalSnapshot.findMany({
      orderBy: { asOfKey: "asc" },
      select: { asOfKey: true, corpus: true, investedToDate: true },
    });

    const byMonth = new Map<string, { periodKey: string; value: number | null; investedToDate: number | null }>();
    for (const s of snaps) byMonth.set(monthKeyOf(s.asOfKey), { periodKey: monthKeyOf(s.asOfKey), value: s.corpus, investedToDate: s.investedToDate });
    const monthly = [...byMonth.values()];
    const twr = flowAdjustedReturns(monthly);
    const metrics = twr.returns.length >= 2 ? timeSeriesRiskMetrics(twr.returns.map((r) => r.returnPct), 12) : null;

    let triMetrics: TimeSeriesRiskMetrics | null = null;
    let sharedMonths = 0;
    if (triPoints.length > 0 && twr.returns.length > 0) {
      const triMonthEnd = monthEndValues(triPoints);
      const triByMonth = new Map(triMonthEnd.map((m) => [m.periodKey, m]));
      const shared = twr.returns.map((r) => r.periodKey).filter((mk) => triByMonth.has(mk));
      sharedMonths = shared.length;
      if (sharedMonths >= 3) {

        const sharedEnds = shared.map((mk) => triByMonth.get(mk)!).sort((a, b) => (a.periodKey < b.periodKey ? -1 : 1));

        const firstIdx = triMonthEnd.findIndex((m) => m.periodKey === sharedEnds[0]!.periodKey);
        if (firstIdx > 0) sharedEnds.unshift(triMonthEnd[firstIdx - 1]!);
        const triReturns = monthlyReturnsOf(sharedEnds);
        if (triReturns.length >= 2) triMetrics = timeSeriesRiskMetrics(triReturns, 12);
      }
    }
    portfolio = {
      months: monthly.length,
      returnsLinked: twr.returns.length,
      returnsSkipped: twr.skipped,
      metrics,
      triMetrics,
      sharedMonths,
      note:
        twr.returns.length < 2
          ? `${twr.returns.length} flow-adjusted monthly return(s) linked — the time-series metrics need ≥ 2 (the corpus ledger grows daily; the reading arrives with time)`
          : `${twr.returns.length} monthly return(s)${twr.skipped > 0 ? `, ${twr.skipped} unlinked (missing value/invested legs)` : ""}${triMetrics != null ? ` — beside the TRI's own metrics over the same ${sharedMonths} month(s)` : " — the TRI comparison needs the benchmark leg (FETCH ALL's market stage)"}`,
    };
  } catch {
  }

  return {
    generatedAtKey,
    archive: { status, era },
    delisted,
    pit,
    portfolio,
    gapStrip,
    note: "the truth archive — one honest record per archived day, per weekly freeze, per month; 2035's backtests are built from this",
  };
}
