import { describe, expect, test } from "bun:test";
import { flowAdjustedReturns, timeSeriesRiskMetrics } from "../../src/lib/engine/timeseries-metrics";

describe("timeseries-metrics — the flow-adjusted (TWR) return series", () => {
  test("a SIP arriving at month-end earns nothing that month: (120 − 20)/100 − 1 = 0%, then (132 − 0)/120 − 1 = +10%", () => {
    const r = flowAdjustedReturns([
      { periodKey: "2026-01", value: 100, investedToDate: 0 },
      { periodKey: "2026-02", value: 120, investedToDate: 20 },
      { periodKey: "2026-03", value: 132, investedToDate: 20 },
    ]);
    expect(r.returns).toHaveLength(2);
    expect(r.returns[0]?.returnPct).toBeCloseTo(0, 9);
    expect(r.returns[1]?.returnPct).toBeCloseTo(10, 9);
    expect(r.skipped).toBe(0);
  });

  test("a withdrawal is a negative flow, not a loss: (190 + 10)/200 − 1 = 0%", () => {
    const r = flowAdjustedReturns([
      { periodKey: "2026-01", value: 200, investedToDate: 50 },
      { periodKey: "2026-02", value: 190, investedToDate: 40 },
    ]);
    expect(r.returns[0]?.returnPct).toBeCloseTo(0, 6);
  });

  test("an unvalued middle month breaks BOTH links (0 returns survive, 2 skipped)", () => {
    const r = flowAdjustedReturns([
      { periodKey: "2026-01", value: 100, investedToDate: 0 },
      { periodKey: "2026-02", value: null, investedToDate: 10 },
      { periodKey: "2026-03", value: 130, investedToDate: 10 },
    ]);
    expect(r.returns).toEqual([]);
    expect(r.skipped).toBe(2);
  });

  test("input order does not matter (sorted by periodKey internally)", () => {
    const r = flowAdjustedReturns([
      { periodKey: "2026-03", value: 132, investedToDate: 20 },
      { periodKey: "2026-01", value: 100, investedToDate: 0 },
      { periodKey: "2026-02", value: 120, investedToDate: 20 },
    ]);
    expect(r.returns[1]?.returnPct).toBeCloseTo(10, 6);
  });

  test("a corpus falling below the month's flow is an honest negative return, never clipped", () => {
    const r = flowAdjustedReturns([
      { periodKey: "2026-01", value: 100, investedToDate: 0 },
      { periodKey: "2026-02", value: 90, investedToDate: 20 },
    ]);

    expect(r.returns[0]?.returnPct).toBeCloseTo(-30, 6);
  });
});

describe("timeseries-metrics — the annualized risk metrics", () => {
  test("[10, 10]: total 21%, CAGR √1.21 − 1 = 10% exactly, and the degenerate nulls (Sharpe/Sortino/Calmar)", () => {
    const r = timeSeriesRiskMetrics([10, 10], 1);
    expect(r.totalReturnPct).toBeCloseTo(21, 6);
    expect(r.cagrPct).toBeCloseTo(10, 6);
    expect(r.sharpe).toBeNull();
    expect(r.sortino).toBeNull();
    expect(r.calmar).toBeNull();
    expect(r.maxDrawdownPct).toBe(0);
  });

  test("[10, −10, 10, −10] at 2/yr: CAGR √0.9801 − 1 = −1% exactly, maxDD −10.9%, vol 10√2, mean-0 Sharpe = 0", () => {
    const r = timeSeriesRiskMetrics([10, -10, 10, -10], 2);
    expect(r.totalReturnPct).toBeCloseTo(-1.99, 6);
    expect(r.cagrPct).toBeCloseTo(-1, 6);
    expect(r.maxDrawdownPct).toBeCloseTo(-10.9, 3);
    expect(r.volPct).toBeCloseTo(14.1421, 3);
    expect(r.sharpe).toBeCloseTo(0, 9);
    expect(r.sortino).toBeCloseTo(0, 9);
    expect(r.calmar).toBeCloseTo(-0.091743, 5);
  });

  test("monthly Sharpe: mean 1 / stdev 2 × √12 = 1.7321", () => {
    const r = timeSeriesRiskMetrics([3, -1, 3, -1, 3, -1, 3, -1, 3, -1, 3, -1], 12);
    expect(r.sharpe).toBeCloseTo(1.7321, 3);
  });

  test("honesty floors: < 2 returns abstains; a −100% leg cannot cross zero wealth", () => {
    const thin = timeSeriesRiskMetrics([5], 12);
    expect(thin.cagrPct).toBeNull();
    expect(thin.note).toContain("≥ 2");
    const wipe = timeSeriesRiskMetrics([-100, 10], 1);
    expect(wipe.n).toBe(1);
  });

  test("all ratios ride the kernel's definitions (risk-free 0, stated in the note)", () => {
    const r = timeSeriesRiskMetrics([5, 1, 4, 2], 12);
    expect(r.note).toContain("risk-free 0");
    expect(r.note).toContain("wealth path");
  });
});
