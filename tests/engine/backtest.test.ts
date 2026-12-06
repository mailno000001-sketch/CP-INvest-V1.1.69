import { describe, expect, test } from "bun:test";
import {
  appendTrial,
  BACKTEST_DEFAULT_COSTS,
  BACKTEST_HONESTY_NOTE,
  BACKTEST_TRIALS_LEDGER_CAP,
  backtestBuyRatePct,
  backtestSellRatePct,
  crossSectionalSharpeStats,
  netCagrAfterCosts,
  parseTrialsLedger,
  runBacktest,
  strategyFyReturnSeries,
  TRIALS_LEDGER_SETTING_KEY,
  type BacktestEntryInput,
  type BacktestFyPathEntry,
  type BacktestTrialRecord,
} from "../../src/lib/engine/backtest";
import { inverseNormalCdf, normalCdf } from "../../src/lib/engine/skill-score";
import { approx } from "./fixtures";

const e = (over: Partial<Parameters<typeof runBacktest>[0][number]> = {}) => ({
  ticker: "TEST",
  name: "Test Co",
  strategyLabel: "Saurabh Mukherjea 10Y",
  entryPrice: 100,
  exitPrice: 200,
  yearsHeld: 10,
  ...over,
});

describe("BACKTEST — per-entry math", () => {
  test("doubling in 10 years → CAGR 7.18%", () => {
    const r = runBacktest([e()], []);
    const row = r.entries[0];
    expect(approx(row.cagrPct, 7.177, 0.01)).toBe(true);
    expect(approx(row.totalReturnPct, 100, 0.01)).toBe(true);
    expect(row.strategyLabel).toBe("Saurabh Mukherjea 10Y");
    expect(row.ticker).toBe("TEST");
  });

  test("vsUniversePct = entry CAGR − universe median", () => {
    const r = runBacktest([e()], [5, 10, 15]);
    expect(approx(r.entries[0].vsUniversePct, 7.177 - 10, 0.01)).toBe(true);
    expect(r.entries[0].beatUniverse).toBe(false);
    expect(r.summary.universeMedianCagrPct).toBe(10);
  });

  test("beating the universe → beatUniverse true", () => {
    const r = runBacktest([e({ exitPrice: 400 })], [1, 2, 3]);
    expect(r.entries[0].beatUniverse).toBe(true);
  });
});

describe("BACKTEST — summary statistics", () => {
  test("win rate and spread percentiles across entries", () => {

    const r = runBacktest(
      [
        e({ ticker: "A", entryPrice: 100, exitPrice: 200, yearsHeld: 10 }),
        e({ ticker: "B", entryPrice: 100, exitPrice: 100, yearsHeld: 10 }),
        e({ ticker: "C", entryPrice: 100, exitPrice: 1000, yearsHeld: 10 }),
      ],
      [4, 5, 6]
    );
    expect(r.summary.entries).toBe(3);
    expect(r.summary.skipped).toBe(0);
    expect(r.summary.winRatePct).toBe(66.7);
    expect(approx(r.summary.medianCagrPct, 7.18, 0.02)).toBe(true);
    expect(r.summary.universeMedianCagrPct).toBe(5);

    expect(approx(r.summary.medianSpreadPct, 2.18, 0.02)).toBe(true);
    expect(approx(r.summary.p25SpreadPct, -5 + 0.5 * (2.1773 + 5), 0.02)).toBe(true);
    expect(approx(r.summary.p75SpreadPct, 2.1773 + 0.5 * (20.8925 - 2.1773), 0.02)).toBe(true);
  });

  test("empty universe → win rate and spread null, never self-referential", () => {
    const r = runBacktest([e()], []);
    expect(r.summary.winRatePct).toBeNull();
    expect(r.summary.medianSpreadPct).toBeNull();
    expect(r.summary.p25SpreadPct).toBeNull();
    expect(r.summary.p75SpreadPct).toBeNull();
    expect(r.entries[0].beatUniverse).toBeNull();
    expect(r.entries[0].vsUniversePct).toBeNull();
    expect(r.honestyNote).toContain("No usable universe returns");
  });

  test("unusable entries are skipped and counted, never crash", () => {
    const r = runBacktest(
      [e({ entryPrice: 0 }), e({ exitPrice: -5 }), e({ yearsHeld: 0 }), e()],
      [5]
    );
    expect(r.summary.skipped).toBe(3);
    expect(r.summary.entries).toBe(1);
    expect(r.honestyNote).toContain("3 input entries dropped");
  });
});

describe("BACKTEST — honesty note", () => {
  test("the standing note covers costs, dividends, survivorship", () => {
    expect(BACKTEST_HONESTY_NOTE).toContain("FY-end closes");
    expect(BACKTEST_HONESTY_NOTE).toContain("no costs");
    expect(BACKTEST_HONESTY_NOTE).toContain("survivorship");
    expect(BACKTEST_HONESTY_NOTE).toContain("not a performance promise");
  });

  test("v4.16.7: the note states the AS-OF-TODAY selection bias (look-ahead honesty)", () => {
    expect(BACKTEST_HONESTY_NOTE).toContain("AS-OF-TODAY");
    expect(BACKTEST_HONESTY_NOTE).toContain("today's Saurabh Mukherjea status");
    expect(BACKTEST_HONESTY_NOTE).toContain("NOT the forward performance");
  });

  test("v4.16.8: the note discloses the row-based entry window (fiscal-gap approximation)", () => {

    expect(BACKTEST_HONESTY_NOTE).toContain("ENTRY WINDOWS ARE ROW-BASED");
    expect(BACKTEST_HONESTY_NOTE).toContain("actual fiscal-year span");
    expect(BACKTEST_HONESTY_NOTE).toContain("not necessarily start in the same calendar year");
  });

  test("every result carries the honesty note", () => {
    const r = runBacktest([], []);
    expect(r.honestyNote).toContain("FY-end closes");
    expect(r.entries).toHaveLength(0);
    expect(r.summary.entries).toBe(0);
  });

  test("no entries, but a real universe → winRate null (nothing to win)", () => {
    const r = runBacktest([], [5, 10]);
    expect(r.summary.winRatePct).toBeNull();
    expect(r.summary.universeMedianCagrPct).toBe(7.5);
  });
});

describe("BACKTEST — D14 · the Indian delivery cost model", () => {
  test("hand-derived round trip: buy 0.154023% + sell 0.239023% = 0.393045%", () => {

    expect(backtestBuyRatePct(BACKTEST_DEFAULT_COSTS)).toBeCloseTo(0.154023, 6);

    expect(backtestSellRatePct(BACKTEST_DEFAULT_COSTS)).toBeCloseTo(0.239023, 6);
    expect(backtestBuyRatePct(BACKTEST_DEFAULT_COSTS) + backtestSellRatePct(BACKTEST_DEFAULT_COSTS)).toBeCloseTo(0.393045, 6);
  });

  test("netCagrAfterCosts hand-pin: 100 → 121 over 2y (10% gross) ≈ 9.784% net", () => {

    const net = netCagrAfterCosts(100, 121, 2, BACKTEST_DEFAULT_COSTS)!;
    expect(net).toBeCloseTo(9.784, 2);
    expect(net).toBeLessThan(10);

    expect(netCagrAfterCosts(0, 100, 2, BACKTEST_DEFAULT_COSTS)).toBeNull();
    expect(netCagrAfterCosts(100, -5, 2, BACKTEST_DEFAULT_COSTS)).toBeNull();
    expect(netCagrAfterCosts(100, 121, 0, BACKTEST_DEFAULT_COSTS)).toBeNull();
  });

  test("overriding slippage to 0 lowers the round trip by exactly 0.2pp", () => {
    const noSlip = { ...BACKTEST_DEFAULT_COSTS, slippagePct: 0 };
    expect(backtestBuyRatePct(noSlip)).toBeCloseTo(0.154023 - 0.1, 6);
    expect(backtestSellRatePct(noSlip)).toBeCloseTo(0.239023 - 0.1, 6);
  });
});

describe("BACKTEST — D13 · crossSectionalSharpeStats (the deflated Sharpe)", () => {
  test("hand-derived pin: spreads [5,3,1,3] → SR 1.837, skew 0, xkurt 1.5, DSR ≈ 0.945 (no trials)", () => {

    const res = crossSectionalSharpeStats([5, 3, 1, 3])!;
    expect(res).not.toBeNull();
    expect(res.n).toBe(4);
    expect(res.sharpe).toBeCloseTo(1.83712, 4);
    expect(res.downsideDevPp).toBe(0);
    expect(res.skewness).toBeCloseTo(0, 10);
    expect(res.excessKurtosis).toBeCloseTo(1.5, 10);
    expect(res.sr0).toBe(0);
    expect(res.trialsCount).toBe(0);
    expect(res.deflatedSharpeP).toBeCloseTo(0.9453, 3);
    expect(res.verdict).toContain("plain P(SR > 0)");
  });

  test("hand-derived pin WITH trials: SRs [.5,.5,.5,.5,2] → SR₀ ≈ 0.800, DSR ≈ 0.817", () => {

    const res = crossSectionalSharpeStats([5, 3, 1, 3], [0.5, 0.5, 0.5, 0.5, 2.0])!;
    expect(res.trialsCount).toBe(5);
    expect(res.sr0).toBeCloseTo(0.800016, 5);
    expect(res.deflatedSharpeP).toBeCloseTo(0.8169, 3);
    expect(res.deflatedSharpeP).toBeLessThan(0.9453);
  });

  test("guards: < 4 spreads → null (the kernel's kurtosis floor); identical spreads → null; junk trials dropped", () => {
    expect(crossSectionalSharpeStats([5, 3, 1])).toBeNull();
    expect(crossSectionalSharpeStats([2, 2, 2, 2])).toBeNull();
    expect(crossSectionalSharpeStats([Number.NaN, 5, null, 3, 1, 3] as unknown as number[])).not.toBeNull();
    const res = crossSectionalSharpeStats([5, 3, 1, 3], [Number.NaN, "x", 0.5] as unknown as number[])!;
    expect(res.trialsCount).toBe(1);
    expect(res.sr0).toBe(0);
  });
});

describe("BACKTEST — D13 · the trials ledger", () => {
  const rec = (i: number): BacktestTrialRecord => ({
    strategyLabel: `s${i}`,
    atMs: 1_000 + i,
    entries: 10 + i,
    medianSpreadPct: 1 + i,
    sharpe: 0.5 + i / 10,
  });

  test("parse: valid round-trips; damaged → null; junk entries dropped", () => {
    const json = JSON.stringify([rec(1), rec(2)]);
    expect(parseTrialsLedger(json)).toEqual([rec(1), rec(2)]);
    expect(parseTrialsLedger("not json")).toBeNull();
    expect(parseTrialsLedger(null)).toBeNull();
    expect(parseTrialsLedger('{"a":1}')).toBeNull();
    expect(parseTrialsLedger(JSON.stringify([{ strategyLabel: "x" }, rec(1)]))).toEqual([rec(1)]);
  });

  test("append: newest last, capped at BACKTEST_TRIALS_LEDGER_CAP", () => {
    expect(BACKTEST_TRIALS_LEDGER_CAP).toBe(200);
    expect(TRIALS_LEDGER_SETTING_KEY).toBe("backtest-trials");
    let ledger: BacktestTrialRecord[] = [];
    for (let i = 0; i < 205; i++) ledger = appendTrial(ledger, rec(i));
    expect(ledger).toHaveLength(200);
    expect(ledger[0].strategyLabel).toBe("s5");
    expect(ledger[199].strategyLabel).toBe("s204");
  });

  test("v1.9.6 (Task 11) parse: returnSeries round-trips when present; absent stays absent (the old shape); junk → explicit null", () => {

    const withSeries: BacktestTrialRecord = { ...rec(1), returnSeries: [5.5, -3.7593, 0] };
    expect(parseTrialsLedger(JSON.stringify([withSeries]))).toEqual([withSeries]);

    const parsedOld = parseTrialsLedger(JSON.stringify([rec(2)]))!;
    expect(parsedOld[0]).toEqual(rec(2));
    expect(parsedOld[0]).not.toHaveProperty("returnSeries");

    const junk = (series: unknown): BacktestTrialRecord | undefined =>
      parseTrialsLedger(JSON.stringify([{ ...rec(3), returnSeries: series }]))![0];
    expect(junk("x")!.returnSeries).toBeNull();
    expect(junk([])!.returnSeries).toBeNull();
    expect(junk([1, Number.NaN, 3])!.returnSeries).toBeNull();
    expect(junk([1, Number.POSITIVE_INFINITY])!.returnSeries).toBeNull();
  });
});

describe("BACKTEST — Task 11 · strategyFyReturnSeries (the per-FY return series, the PBO data path)", () => {
  const path = (ticker: string, entryYear: number, exitYear: number, closes: Record<number, number>): BacktestFyPathEntry => ({
    ticker,
    entryYear,
    exitYear,
    closesByYear: new Map(Object.entries(closes).map(([y, c]) => [Number(y), c])),
  });

  test("the known-answer vector: staggered entries → the equal-weight per-FY path [10, 50/3, 160/3] (the convention pinned)", () => {

    const series = strategyFyReturnSeries([
      path("A", 2020, 2023, { 2020: 100, 2021: 120, 2022: 60, 2023: 130 }),
      path("B", 2021, 2023, { 2021: 50, 2022: 100, 2023: 90 }),
      path("C", 2020, 2022, { 2020: 200, 2021: 200, 2022: 200 }),
    ])!;
    expect(series).not.toBeNull();
    expect(series).toHaveLength(3);
    expect(series[0]).toBeCloseTo(10, 10);
    expect(series[1]).toBeCloseTo(50 / 3, 10);
    expect(series[2]).toBeCloseTo(160 / 3, 10);
  });

  test("a fiscal-row gap makes the entry ABSTAIN in the FYs it cannot price — a two-year return is never compressed into one FY", () => {

    const series = strategyFyReturnSeries([
      path("GAPS", 2020, 2022, { 2020: 100, 2022: 120 }),
      path("SOLID", 2020, 2022, { 2020: 100, 2021: 110, 2022: 121 }),
    ])!;
    expect(series).toHaveLength(2);
    expect(series[0]).toBeCloseTo(10, 10);
    expect(series[1]).toBeCloseTo(10, 10);
  });

  test("honest abstains: a lone gap entry (an FY nobody can price) → null; a 1-FY window → null; empty input → null", () => {
    expect(strategyFyReturnSeries([path("GAPS", 2020, 2022, { 2020: 100, 2022: 120 })])).toBeNull();
    expect(strategyFyReturnSeries([path("ONE", 2020, 2021, { 2020: 100, 2021: 110 })])).toBeNull();
    expect(strategyFyReturnSeries([])).toBeNull();
  });

  test("guards: an entry missing its own entry/exit close is dropped; a degenerate window is dropped — a usable neighbour still carries the series", () => {

    expect(strategyFyReturnSeries([path("X", 2020, 2022, { 2021: 110, 2022: 120 })])).toBeNull();
    expect(strategyFyReturnSeries([path("Y", 2022, 2022, { 2022: 100 })])).toBeNull();
    const series = strategyFyReturnSeries([
      path("JUNK", 2020, 2022, { 2021: 110, 2022: 120 }),
      path("GOOD", 2020, 2022, { 2020: 100, 2021: 110, 2022: 121 }),
    ])!;
    expect(series).toHaveLength(2);
    expect(series[0]).toBeCloseTo(10, 10);
  });
});

describe("BACKTEST — runBacktest opts (the additive D13+D14 blocks)", () => {
  const entries: BacktestEntryInput[] = [
    { ticker: "A", name: "A", strategyLabel: "L", entryPrice: 100, exitPrice: 130, yearsHeld: 2 },
    { ticker: "B", name: "B", strategyLabel: "L", entryPrice: 100, exitPrice: 110, yearsHeld: 2 },
    { ticker: "C", name: "C", strategyLabel: "L", entryPrice: 100, exitPrice: 90, yearsHeld: 2 },
    { ticker: "D", name: "D", strategyLabel: "L", entryPrice: 100, exitPrice: 120, yearsHeld: 2 },
  ];

  test("byte-compat: no opts → the EXACT legacy result shape (no risk/costs keys)", () => {
    const r = runBacktest(entries, [10]);
    expect(r.risk).toBeUndefined();
    expect(r.costs).toBeUndefined();
    expect(r.summary.entries).toBe(4);

    expect(r.summary.universeMedianCagrPct).toBe(10);
  });

  test("with opts: the risk + costs blocks ride along; the gross summary stays untouched", () => {
    const gross = runBacktest(entries, [10]);
    const withOpts = runBacktest(entries, [10], { costs: {}, trialsSharpeValues: [0.5, 0.6] });
    expect(withOpts.risk).not.toBeNull();
    expect(withOpts.risk!.n).toBe(4);
    expect(withOpts.risk!.trialsCount).toBe(2);
    expect(withOpts.costs).not.toBeNull();
    expect(withOpts.costs!.roundTripPct).toBeCloseTo(0.393045, 6);
    expect(withOpts.costs!.n).toBe(4);

    expect(withOpts.summary).toEqual(gross.summary);
    expect(withOpts.entries).toEqual(gross.entries);

    expect(withOpts.costs!.medianNetCagrPct!).toBeLessThan(withOpts.costs!.medianGrossCagrPct!);
    expect(withOpts.costs!.medianDragPp!).toBeGreaterThan(0);

    expect(withOpts.costs!.turnoverPctPerYear).toBeCloseTo(50, 6);
  });
});

describe("skill-score · inverseNormalCdf (Acklam — D13's Φ⁻¹)", () => {
  test("reference pins: Φ⁻¹(.5)=0, Φ⁻¹(.8)≈0.8416, Φ⁻¹(.975)≈1.9600", () => {
    expect(inverseNormalCdf(0.5)).toBeCloseTo(0, 10);
    expect(inverseNormalCdf(0.8)).toBeCloseTo(0.841621, 5);
    expect(inverseNormalCdf(0.975)).toBeCloseTo(1.959964, 5);
    expect(inverseNormalCdf(0.025)).toBeCloseTo(-1.959964, 5);

    expect(inverseNormalCdf(0.001)).toBeCloseTo(-3.0902, 4);
  });

  test("round-trip: normalCdf(inverseNormalCdf(p)) ≈ p across the range", () => {
    for (const p of [0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99]) {
      expect(normalCdf(inverseNormalCdf(p))).toBeCloseTo(p, 6);
    }
  });

  test("guards: the honest extremes", () => {
    expect(inverseNormalCdf(0)).toBe(-Infinity);
    expect(inverseNormalCdf(1)).toBe(Infinity);
    expect(inverseNormalCdf(-0.1)).toBe(-Infinity);
    expect(inverseNormalCdf(1.1)).toBe(Infinity);
    expect(Number.isNaN(inverseNormalCdf(Number.NaN))).toBe(true);
  });
});
