import { describe, expect, test } from "bun:test";
import {
  computeRiskAnalytics,
  type RiskPoint,
} from "../../src/lib/engine/risk-analytics";
import {
  computeTechnicalAnalysis,
  type TechnicalPoint,
} from "../../src/lib/engine/technical-analysis";
import { computeMomentumScore } from "../../src/lib/engine/momentum-score";
import { parseChartPoints } from "../../src/lib/market-data/yahoo";

const N = 260;

const SPLIT_IDX = 230;

function dk(i: number): string {
  return new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
}

function benchLog(i: number): number {
  return 0.001 * i + 0.0004 * Math.sin(i);
}

function B(i: number): number {
  return 100 * Math.exp(benchLog(i));
}

function A(i: number): number {
  return 100 * Math.exp(1.5 * benchLog(i));
}

function rawClose(i: number): number {
  return i < SPLIT_IDX ? 2 * A(i) : A(i);
}

const INDICES = Array.from({ length: N }, (_, i) => i);

const controlPoints: RiskPoint[] = INDICES.map((i) => ({ dateKey: dk(i), close: A(i) }));

const splitAdjustedPoints: RiskPoint[] = INDICES.map((i) => ({
  dateKey: dk(i),
  close: rawClose(i),
  adjustedClose: A(i),
}));

const splitNullAdjPoints: RiskPoint[] = INDICES.map((i) => ({
  dateKey: dk(i),
  close: rawClose(i),
  adjustedClose: null,
}));

const splitAbsentAdjPoints: RiskPoint[] = INDICES.map((i) => ({
  dateKey: dk(i),
  close: rawClose(i),
}));

const splitMixedPoints: RiskPoint[] = INDICES.map((i) => ({
  dateKey: dk(i),
  close: rawClose(i),
  adjustedClose: i >= SPLIT_IDX ? A(i) : null,
}));

const benchPoints: RiskPoint[] = INDICES.map((i) => ({ dateKey: dk(i), close: B(i) }));

const CONST_VOLUMES: Array<number | null> = INDICES.map(() => 1_000_000);

describe("T2.1 risk-analytics — a 2:1 split mid-series", () => {
  test("(a) adjusted basis: vol/drawdown/CAGR/Sharpe/Sortino/abs-return equal the NO-ACTION control EXACTLY", () => {
    const ctrl = computeRiskAnalytics(controlPoints);
    const adj = computeRiskAnalytics(splitAdjustedPoints);
    expect(ctrl.usable).toBe(true);
    expect(adj.usable).toBe(true);
    expect(adj.points).toBe(ctrl.points);

    expect(adj.absReturnPct).toBe(ctrl.absReturnPct);
    expect(adj.cagrPct).toBe(ctrl.cagrPct);
    expect(adj.annualVolPct).toBe(ctrl.annualVolPct);
    expect(adj.maxDrawdownPct).toBe(ctrl.maxDrawdownPct);
    expect(adj.sharpe).toBe(ctrl.sharpe);
    expect(adj.sortino).toBe(ctrl.sortino);
    expect(adj.rsi14).toBe(ctrl.rsi14);

    expect(adj.cagrPct).not.toBeNull();
    expect(adj.cagrPct as number).toBeGreaterThan(0);
    expect(adj.maxDrawdownPct).not.toBeNull();
    expect(adj.maxDrawdownPct as number).toBeGreaterThan(-5);
  });

  test("(a) raw basis: the same rows WITHOUT the adjusted leg carry the split artifact", () => {
    const adj = computeRiskAnalytics(splitAdjustedPoints);
    const raw = computeRiskAnalytics(splitNullAdjPoints);

    expect(raw.maxDrawdownPct).not.toBeNull();
    expect(raw.maxDrawdownPct as number).toBeLessThan(-40);
    expect(raw.maxDrawdownPct).not.toBe(adj.maxDrawdownPct);

    expect(raw.annualVolPct).not.toBeNull();
    expect(adj.annualVolPct).not.toBeNull();
    expect(raw.annualVolPct as number).toBeGreaterThan(5 * (adj.annualVolPct as number));

    expect(raw.cagrPct).not.toBeNull();
    expect(raw.cagrPct as number).toBeLessThan(0);
    expect(adj.cagrPct as number).toBeGreaterThan(0);
  });

  test("(a) beta on the adjusted basis is the EXACT 1.5 construction; the raw cliff corrupts it", () => {
    const opts = { benchmark: benchPoints, benchmarkLabel: "NIFTYBEES fixture (tracked)" };
    const adj = computeRiskAnalytics(splitAdjustedPoints, opts);
    const raw = computeRiskAnalytics(splitNullAdjPoints, opts);
    expect(adj.beta).not.toBeNull();

    expect(adj.beta as number).toBeCloseTo(1.5, 10);
    expect(raw.beta).not.toBeNull();

    expect(Math.abs((raw.beta as number) - 1.5)).toBeGreaterThan(0.5);
  });

  test("(b) DISPLAY stays raw: latestClose is the raw close even when the adjusted leg differs", () => {

    const points: RiskPoint[] = [
      { dateKey: "2025-01-01", close: 200, adjustedClose: 100 },
      { dateKey: "2025-01-02", close: 100, adjustedClose: 99.4 },
    ];
    const r = computeRiskAnalytics(points);
    expect(r.latestClose).toBe(100);
    expect(r.absReturnPct).not.toBeNull();
    expect(r.absReturnPct as number).toBeCloseTo((99.4 / 100 - 1) * 100, 10);
  });

  test("(c) null adjustedClose falls back honestly: null and ABSENT are the same input", () => {
    const withNulls = computeRiskAnalytics(splitNullAdjPoints);
    const absent = computeRiskAnalytics(splitAbsentAdjPoints);
    expect(withNulls).toEqual(absent);
  });

  test("(c) a HALF-healed history still shows the cliff at the null/adjusted boundary — why the re-backfill exists", () => {
    const mixed = computeRiskAnalytics(splitMixedPoints);
    const healed = computeRiskAnalytics(splitAdjustedPoints);

    expect(mixed.maxDrawdownPct).not.toBeNull();
    expect(mixed.maxDrawdownPct as number).toBeLessThan(-40);
    expect(mixed.maxDrawdownPct).not.toBe(healed.maxDrawdownPct);
  });
});

describe("T2.1 technical-analysis — indicators ride the adjusted basis", () => {
  const techAdj = computeTechnicalAnalysis(
    INDICES.map((i) => ({ dateKey: dk(i), close: rawClose(i), adjustedClose: A(i), volume: CONST_VOLUMES[i] })),
    { currentPrice: A(N - 1) },
  );
  const techRaw = computeTechnicalAnalysis(
    INDICES.map((i) => ({ dateKey: dk(i), close: rawClose(i), volume: CONST_VOLUMES[i] })),
    { currentPrice: A(N - 1) },
  );

  test("SMA-50 spans the split: raw carries the 2× pre-split legs, adjusted equals the true path's mean", () => {
    expect(techAdj.sma50Last).not.toBeNull();
    expect(techRaw.sma50Last).not.toBeNull();

    const expected = INDICES.slice(N - 50).reduce((s, i) => s + A(i), 0) / 50;
    expect(techAdj.sma50Last as number).toBeCloseTo(expected, 9);

    expect(techRaw.sma50Last as number).toBeGreaterThan(1.2 * (techAdj.sma50Last as number));
  });

  test("the 30-day change window spans the split: raw ≈ −48% fake loss, adjusted ≈ the true small gain", () => {
    expect(techRaw.chg30dPct).not.toBeNull();
    expect(techRaw.chg30dPct as number).toBeLessThan(-40);
    expect(techAdj.chg30dPct).not.toBeNull();
    expect(techAdj.chg30dPct as number).toBeGreaterThan(0);
  });

  test("MACD: the raw cliff drags the EMA structure below its signal; the adjusted structure stays bullish", () => {
    expect(techAdj.macd).not.toBeNull();
    expect(techRaw.macd).not.toBeNull();
    expect(techAdj.macd as { macd: number }).not.toBe(techRaw.macd as { macd: number });
    expect((techAdj.macd as { macd: number; signal: number }).macd).toBeGreaterThan(
      (techRaw.macd as { macd: number; signal: number }).macd,
    );
  });

  test("OBV: the split day's direction is DOWN on raw, UP on adjusted — the volume legs diverge", () => {
    expect(techAdj.obvTrendPct30d).not.toBeNull();
    expect(techRaw.obvTrendPct30d).not.toBeNull();
    expect(techRaw.obvTrendPct30d as number).toBeLessThan(techAdj.obvTrendPct30d as number);
  });

  test("RSI-14 with the split INSIDE its 14-bar window: raw crushed, adjusted near-100 smooth uptrend", () => {

    const M = 40;
    const SPLIT_M = 33;
    const ptsAdj: TechnicalPoint[] = Array.from({ length: M }, (_, i) => ({
      dateKey: dk(i),
      close: i < SPLIT_M ? 2 * A(i) : A(i),
      adjustedClose: A(i),
      volume: 1000,
    }));
    const ptsRaw: TechnicalPoint[] = ptsAdj.map((p) => ({ ...p, adjustedClose: undefined }));
    const rAdj = computeTechnicalAnalysis(ptsAdj);
    const rRaw = computeTechnicalAnalysis(ptsRaw);
    expect(rAdj.rsi14).not.toBeNull();
    expect(rRaw.rsi14).not.toBeNull();
    expect(rAdj.rsi14 as number).toBeGreaterThan(90);
    expect(rRaw.rsi14 as number).toBeLessThan(10);
  });
});

describe("T2.1 momentum-score — the 12−1 window crosses the split", () => {
  const closes = INDICES.map((i) => rawClose(i));
  const adjusted = INDICES.map((i) => A(i));

  test("adjustedCloses rescue the classic 12−1 window and the 52-week-high distance", () => {
    const raw = computeMomentumScore({ closes, volumes: CONST_VOLUMES, price: A(N - 1) });
    const adj = computeMomentumScore({ closes, adjustedCloses: adjusted, volumes: CONST_VOLUMES, price: A(N - 1) });
    expect(raw.usable).toBe(true);
    expect(adj.usable).toBe(true);

    expect(raw.mom12_1Pct).not.toBeNull();
    expect(raw.mom12_1Pct as number).toBeLessThan(-20);
    expect(adj.mom12_1Pct).not.toBeNull();
    expect(adj.mom12_1Pct as number).toBeGreaterThan(30);

    expect(raw.near52wHighPct).not.toBeNull();
    expect(raw.near52wHighPct as number).toBeLessThan(-40);
    expect(adj.near52wHighPct).not.toBeNull();
    expect(adj.near52wHighPct as number).toBeCloseTo(0, 6);

    expect(adj.score as number).toBeGreaterThan(raw.score as number);
  });

  test("(c) an all-null adjustedCloses array is the same input as no array at all", () => {
    const without = computeMomentumScore({ closes, volumes: CONST_VOLUMES, price: A(N - 1) });
    const withNulls = computeMomentumScore({
      closes,
      adjustedCloses: INDICES.map(() => null),
      volumes: CONST_VOLUMES,
      price: A(N - 1),
    });
    expect(withNulls).toEqual(without);
  });
});

describe("T2.1 the dividend leg — a total-return CAGR the raw series cannot see", () => {
  const M = 200;
  const DIV_IDX = 150;
  const DIV = 6;

  const P = (i: number): number => 100 * Math.exp(0.0015 * i);

  const divRaw = (i: number): number => (i < DIV_IDX ? P(i) + DIV : P(i));
  const idx = Array.from({ length: M }, (_, i) => i);
  const divAdjustedPoints: RiskPoint[] = idx.map((i) => ({ dateKey: dk(i), close: divRaw(i), adjustedClose: P(i) }));
  const divRawOnlyPoints: RiskPoint[] = idx.map((i) => ({ dateKey: dk(i), close: divRaw(i) }));

  test("CAGR on the adjusted basis is TOTAL return — the ₹6 dividend is a real gain the raw books as a loss", () => {
    const adj = computeRiskAnalytics(divAdjustedPoints);
    const raw = computeRiskAnalytics(divRawOnlyPoints);
    expect(adj.cagrPct).not.toBeNull();
    expect(raw.cagrPct).not.toBeNull();

    expect(adj.absReturnPct as number).toBeGreaterThan(raw.absReturnPct as number);
    expect((adj.cagrPct as number) - (raw.cagrPct as number)).toBeGreaterThan(5);
  });

  test("the ex-dividend drop reads as a drawdown on raw closes but not on the adjusted basis", () => {
    const adj = computeRiskAnalytics(divAdjustedPoints);
    const raw = computeRiskAnalytics(divRawOnlyPoints);

    expect(adj.maxDrawdownPct).not.toBeNull();
    expect(adj.maxDrawdownPct as number).toBeCloseTo(0, 9);

    expect(raw.maxDrawdownPct as number).toBeLessThan(-3);
  });
});

describe("T2.1 parseChartPoints — prefers adjclose, falls back per-point", () => {
  const T0 = Date.UTC(2025, 0, 2) / 1000;
  const DAY = 86_400;
  const ts = [T0, T0 + DAY, T0 + 2 * DAY];

  test("both legs parse: adjustedClose = adjclose wherever the serve carries one", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ close: [200, 202, 101], volume: [1000, null, 900] }],
      adjclose: [{ adjclose: [100, 101, 101] }],
    });
    expect(pts.length).toBe(3);
    expect(pts[0]).toEqual({ date: new Date(T0 * 1000).toISOString(), close: 200, adjustedClose: 100, volume: 1000 });
    expect(pts[1].close).toBe(202);
    expect(pts[1].adjustedClose).toBe(101);
    expect(pts[1].volume).toBeNull();
    expect(pts[2]).toEqual({ date: new Date((T0 + 2 * DAY) * 1000).toISOString(), close: 101, adjustedClose: 101, volume: 900 });
  });

  test("a NULL adjclose slot falls back to THAT bar's raw close (per-point, never whole-series)", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ close: [200, 202, 101] }],
      adjclose: [{ adjclose: [100, null, 101] }],
    });
    expect(pts[0].adjustedClose).toBe(100);
    expect(pts[1].adjustedClose).toBe(202);
    expect(pts[2].adjustedClose).toBe(101);
  });

  test("a serve with NO adjclose array pins every bar's adjustedClose to its raw close", () => {
    const pts = parseChartPoints(ts, { quote: [{ close: [200, 202, 101] }] });
    expect(pts.map((p) => p.adjustedClose)).toEqual([200, 202, 101]);
  });

  test("junk adjclose slots (0, NaN, negative) fall back to the raw close — never a non-positive adjusted leg", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ close: [200, 202, 101] }],
      adjclose: [{ adjclose: [0, Number.NaN, -5] }],
    });
    expect(pts.map((p) => p.adjustedClose)).toEqual([200, 202, 101]);
  });

  test("a bar without a raw close is skipped entirely (no orphan adjusted point)", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ close: [200, null, 101] }],
      adjclose: [{ adjclose: [100, 101, 101] }],
    });
    expect(pts.length).toBe(2);
    expect(pts.map((p) => p.close)).toEqual([200, 101]);

    expect(pts.map((p) => p.date)).toEqual([
      new Date(T0 * 1000).toISOString(),
      new Date((T0 + 2 * DAY) * 1000).toISOString(),
    ]);
  });

  test("an undefined indicators block parses to [] (the getChart no-serve path)", () => {
    expect(parseChartPoints(ts, undefined)).toEqual([]);
  });

  test("D1: a serve carrying open/high/low arrays sets all three legs per bar (values, not close-synthesized)", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ open: [198, 201, 100.2], high: [201, 203, 101], low: [197, 200, 99.5], close: [200, 202, 101] }],
    });
    expect(pts.length).toBe(3);
    expect(pts[0].open).toBe(198);
    expect(pts[0].high).toBe(201);
    expect(pts[0].low).toBe(197);
    expect(pts[2].open).toBe(100.2);
    expect(pts[2].high).toBe(101);
    expect(pts[2].low).toBe(99.5);
  });

  test("D1: a NULL ohlc slot stays an honest null — never a fabricated value, never a close-synthesized leg", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ open: [198, null, 100.2], high: [201, null, 101], low: [197, null, 99.5], close: [200, 202, 101] }],
    });
    expect(pts[1].open).toBeNull();
    expect(pts[1].high).toBeNull();
    expect(pts[1].low).toBeNull();

    expect(pts[0].high).toBe(201);
  });

  test("D1: junk ohlc slots (0, NaN, negative) read as null — the never-fabricate guard", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ open: [0, Number.NaN, -5], high: [201, 203, 101], low: [197, 200, 99.5], close: [200, 202, 101] }],
    });
    expect(pts[0].open).toBeNull();
    expect(pts[1].open).toBeNull();
    expect(pts[2].open).toBeNull();
    expect(pts.map((p) => p.high)).toEqual([201, 203, 101]);
  });

  test("D1: a serve WITHOUT ohlc arrays leaves the keys UNSET — the close-only pins stay byte-identical", () => {
    const pts = parseChartPoints(ts, {
      quote: [{ close: [200, 202, 101], volume: [1000, null, 900] }],
      adjclose: [{ adjclose: [100, 101, 101] }],
    });
    for (const p of pts) {
      expect("open" in p).toBe(false);
      expect("high" in p).toBe(false);
      expect("low" in p).toBe(false);
    }

    expect(pts[0]).toEqual({ date: new Date(T0 * 1000).toISOString(), close: 200, adjustedClose: 100, volume: 1000 });
  });
});
