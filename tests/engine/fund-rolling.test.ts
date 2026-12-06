import { describe, expect, test } from "bun:test";
import { rollingReturns, persistenceMatrix, totalReturnSeries, planTypeOfSchemeName } from "../../src/lib/engine/fund-rolling";

describe("fund-rolling — the core sleeve's honest math", () => {
  const monthly = (n: number, annual: (yr: number) => number) => {
    const nav: Array<{ dateKey: string; nav: number }> = [];
    let level = 100;
    for (let m = 0; m < n; m++) {
      const yr = Math.floor(m / 12);
      level *= annual(yr) ** (1 / 12);
      nav.push({ dateKey: `${2020 + yr}-${String((m % 12) + 1).padStart(2, "0")}-01`, nav: level });
    }
    return nav;
  };

  test("rolling windows: one per start month, the CAGR is window-invariant on a smooth series", () => {
    const nav = monthly(60, () => 1.13);
    const wins = rollingReturns(nav, 12);
    expect(wins.length).toBeGreaterThanOrEqual(45);
    expect(wins.length).toBeLessThanOrEqual(48);
    for (const w of wins) expect(w.cagrPct).toBeCloseTo(13, 0);
  });

  test("persistence: accelerating drifts correlate positively; alternating years invert; thin history abstains", () => {
    const accel = monthly(96, (yr) => 1.05 + yr * 0.05);
    const p = persistenceMatrix(accel, 12);
    expect(p.usable).toBe(true);
    expect(p.correlation!).toBeGreaterThan(0.8);
    const anti: Array<{ dateKey: string; nav: number }> = [];
    {
      let level = 100;
      for (let m = 0; m < 96; m++) {
        const yr = Math.floor(m / 12);
        level *= (yr % 2 === 0 ? 1.3 : 1 / 1.3) ** (1 / 12);
        anti.push({ dateKey: `${2015 + yr}-${String((m % 12) + 1).padStart(2, "0")}-01`, nav: level });
      }
    }
    const a = persistenceMatrix(anti, 12);
    expect(a.usable).toBe(true);
    expect(a.topMinusBottomPp!).toBeLessThan(0);
    expect(persistenceMatrix(monthly(20, () => 1.1), 12).usable).toBe(false);
  });

  test("the IDCW total return: payouts reinvested at the ex-date NAV", () => {
    const flat = Array.from({ length: 24 }, (_, m) => ({ dateKey: `${2021 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`, nav: 100 }));
    const tr = totalReturnSeries(flat, [{ dateKey: "2022-06-01", amountPerUnit: 10 }]);
    expect(tr.series[tr.series.length - 1]!.valuePerUnit).toBeCloseTo(110, 2);
    expect(tr.reinvestedPayouts).toBe(1);
    expect((flat[flat.length - 1]!.nav / flat[0]!.nav - 1) * 100).toBe(0);
    expect(totalReturnSeries(flat, [{ dateKey: "2019-01-01", amountPerUnit: 10 }]).skippedPayouts).toBe(1);
  });

  test("the plan type from AMFI scheme names", () => {
    expect(planTypeOfSchemeName("Axis Bluechip Fund DIRECT IDCW")).toBe("IDCW");
    expect(planTypeOfSchemeName("HDFC Top 100 DIRECT GROWTH")).toBe("GROWTH");
    expect(planTypeOfSchemeName("HDFC Top 100 DIVIDEND")).toBe("IDCW");
    expect(planTypeOfSchemeName("Some Fund")).toBe("UNKNOWN");
  });
});
