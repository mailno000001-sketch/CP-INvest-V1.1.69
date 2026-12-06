import { describe, expect, test } from "bun:test";
import {
  autocorrelationCorrection,
  computeRiskAnalytics,
  RISK_ENGINE_DISCLAIMER,
  VOL_AC_FACTOR_MIN,
  type RiskPoint,
} from "../../src/lib/engine/risk-analytics";
import {
  annualizedVolPct,
  downsideDeviation,
  ema,
  logReturns,
  mean,
  sampleStdev,
  sharpe as kernelSharpe,
  sortino as kernelSortino,
} from "../../src/lib/engine/math";

function dk(i: number): string {
  return new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
}

function series(closes: number[], startDay = 0): RiskPoint[] {
  return closes.map((close, i) => ({ dateKey: dk(startDay + i), close }));
}

function pricesFromRets(retsPct: number[]): number[] {
  const out = [100];
  for (const r of retsPct) out.push(out[out.length - 1] * Math.exp(r / 100));
  return out;
}

function lastNonNull(values: (number | null)[]): number | null {
  let out: number | null = null;
  for (const v of values) if (v !== null) out = v;
  return out;
}

describe("RISK ENGINE — input sanitisation & honesty floor", () => {
  test("empty input → unusable, every statistic null, honest notes", () => {
    const a = computeRiskAnalytics([]);
    expect(a.usable).toBe(false);
    expect(a.points).toBe(0);
    expect(a.firstDateKey).toBeNull();
    expect(a.lastDateKey).toBeNull();
    expect(a.days).toBeNull();
    expect(a.absReturnPct).toBeNull();
    expect(a.cagrPct).toBeNull();
    expect(a.annualVolPct).toBeNull();
    expect(a.maxDrawdownPct).toBeNull();
    expect(a.sharpe).toBeNull();
    expect(a.sortino).toBeNull();
    expect(a.rsi14).toBeNull();
    expect(a.sma50Last).toBeNull();
    expect(a.ema20Last).toBeNull();
    expect(a.trendSlopeMonthlyPct).toBeNull();
    expect(a.trendR2).toBeNull();
    expect(a.rangePositionPct).toBeNull();
    expect(a.latestClose).toBeNull();
    expect(a.beta).toBeNull();
    expect(a.betaBenchmark).toBeNull();
    expect(a.notes.some((n) => n === "Statistics appear from the 2nd recorded close")).toBe(true);
    expect(a.notes.some((n) => n.startsWith("Beta unavailable — the market benchmark does not have enough stored history yet"))).toBe(true);
    expect(a.notes.some((n) => n.startsWith("Real closes stored locally"))).toBe(false);
  });

  test("single point → unusable, latest close present, kernel-seeded EMA, notes mention the 2nd close", () => {
    const a = computeRiskAnalytics([{ dateKey: "2024-01-05", close: 137 }]);
    expect(a.usable).toBe(false);
    expect(a.points).toBe(1);
    expect(a.firstDateKey).toBe("2024-01-05");
    expect(a.lastDateKey).toBe("2024-01-05");
    expect(a.days).toBeNull();
    expect(a.absReturnPct).toBeNull();
    expect(a.cagrPct).toBeNull();
    expect(a.annualVolPct).toBeNull();
    expect(a.maxDrawdownPct).toBeNull();
    expect(a.sharpe).toBeNull();
    expect(a.sortino).toBeNull();
    expect(a.rsi14).toBeNull();
    expect(a.sma50Last).toBeNull();
    expect(a.ema20Last).toBe(137);
    expect(a.trendSlopeMonthlyPct).toBeNull();
    expect(a.trendR2).toBeNull();
    expect(a.latestClose).toBe(137);
    expect(a.notes).toContain("Statistics appear from the 2nd recorded close");
    expect(a.notes).toContain("Real closes stored locally since 2024-01-05 — 1 days of history");
  });

  test("invalid rows are filtered: bad dateKey, zero, negative and NaN closes", () => {
    const a = computeRiskAnalytics([
      { dateKey: "2024-01-03", close: 103 },
      { dateKey: "not-a-date", close: 999 },
      { dateKey: "2024-01-04", close: 0 },
      { dateKey: "2024-01-05", close: -5 },
      { dateKey: "2024-01-06", close: Number.NaN },
      { dateKey: "2024-01-01", close: 101 },
      { dateKey: "2024-01-02", close: 102 },
    ]);
    expect(a.points).toBe(3);
    expect(a.firstDateKey).toBe("2024-01-01");
    expect(a.lastDateKey).toBe("2024-01-03");
    expect(a.latestClose).toBe(103);
    expect(a.days).toBe(2);
    expect(a.absReturnPct).toBeCloseTo((103 / 101 - 1) * 100, 10);
  });

  test("unsorted input is sorted ascending; duplicate dateKeys resolve LAST-WINS", () => {
    const shuffled: RiskPoint[] = [
      { dateKey: "2024-01-03", close: 999 },
      { dateKey: "2024-01-01", close: 100 },
      { dateKey: "2024-01-03", close: 120 },
      { dateKey: "2024-01-02", close: 110 },
    ];
    const a = computeRiskAnalytics(shuffled);
    expect(a.points).toBe(3);
    expect(a.firstDateKey).toBe("2024-01-01");
    expect(a.lastDateKey).toBe("2024-01-03");
    expect(a.latestClose).toBe(120);
    expect(a.absReturnPct).toBeCloseTo(20, 10);
  });

  test("a messy input produces EXACTLY the analytics of its clean equivalent (deep equal)", () => {
    const clean: RiskPoint[] = [
      { dateKey: "2024-01-01", close: 100 },
      { dateKey: "2024-01-02", close: 110 },
      { dateKey: "2024-01-03", close: 120 },
    ];
    const messy: RiskPoint[] = [
      { dateKey: "2024-01-03", close: 5 },
      { dateKey: "2024-01-02", close: 110 },
      { dateKey: "2024-01-03", close: 120 },
      { dateKey: "2024-01-01", close: 100 },
    ];
    expect(computeRiskAnalytics(messy)).toEqual(computeRiskAnalytics(clean));
  });

  test("deterministic — the same input deep-equals across calls", () => {
    const pts = series([100, 102, 99, 101, 105, 98, 103, 107, 101, 100.5], 0);
    expect(computeRiskAnalytics(pts)).toEqual(computeRiskAnalytics(pts));
  });
});

describe("RISK ENGINE — tracked returns (abs return & CAGR)", () => {
  test("61-point series: absReturnPct exact, days and window dates exact", () => {
    const closes = Array.from({ length: 61 }, (_, i) => 100 + 0.35 * i);
    const a = computeRiskAnalytics(series(closes));
    expect(a.usable).toBe(true);
    expect(a.points).toBe(61);
    expect(a.days).toBe(60);
    expect(a.firstDateKey).toBe(dk(0));
    expect(a.lastDateKey).toBe(dk(60));
    expect(a.latestClose).toBe(121);
    expect(a.absReturnPct).toBeCloseTo(21, 10);
  });

  test("cagrPct matches the hand formula (geometric, 365.25-day year) once ≥ 30 days", () => {
    const closes = Array.from({ length: 61 }, (_, i) => 100 + 0.35 * i);
    const a = computeRiskAnalytics(series(closes));
    expect(a.cagrPct).not.toBeNull();
    expect(a.cagrPct as number).toBeCloseTo((Math.pow(121 / 100, 365.25 / 60) - 1) * 100, 6);

    expect(a.notes.some((n) => n.startsWith("Under 30 tracked days"))).toBe(false);
  });

  test("under 30 tracked days → cagrPct null, absReturnPct still honest, window flagged", () => {
    const a = computeRiskAnalytics(series([100, 110]));
    expect(a.absReturnPct).toBeCloseTo(10, 10);
    expect(a.cagrPct).toBeNull();
    expect(a.days).toBe(1);
    expect(a.notes.some((n) => n.startsWith("Under 30 tracked days"))).toBe(true);
  });

  test("the 30-day CAGR boundary is exact: 29 days → null, 30 days → computed", () => {
    const d29 = computeRiskAnalytics([
      { dateKey: dk(0), close: 100 },
      { dateKey: dk(29), close: 121 },
    ]);
    expect(d29.days).toBe(29);
    expect(d29.cagrPct).toBeNull();
    const d30 = computeRiskAnalytics([
      { dateKey: dk(0), close: 100 },
      { dateKey: dk(30), close: 121 },
    ]);
    expect(d30.days).toBe(30);
    expect(d30.cagrPct).not.toBeNull();
    expect(d30.cagrPct as number).toBeCloseTo((Math.pow(1.21, 365.25 / 30) - 1) * 100, 6);
  });
});

describe("RISK ENGINE — volatility, drawdown, Sharpe, Sortino", () => {
  test("flat series (≥ 30 days) → annualVolPct exactly 0; sharpe & sortino null (zero dispersion)", () => {
    const a = computeRiskAnalytics(series(new Array(35).fill(100)));
    expect(a.annualVolPct).toBe(0);
    expect(a.sharpe).toBeNull();
    expect(a.sortino).toBeNull();
    expect(a.maxDrawdownPct).toBe(0);
  });

  test("regression: annualised vol/Sharpe/Sortino honour the SAME ≥ 30-day rule as CAGR", () => {

    const short = computeRiskAnalytics(series(Array.from({ length: 29 }, (_, i) => 100 + i)));
    expect(short.annualVolPct).toBeNull();
    expect(short.sharpe).toBeNull();
    expect(short.sortino).toBeNull();

    const long = computeRiskAnalytics(series(Array.from({ length: 31 }, (_, i) => 100 + i)));
    expect(long.annualVolPct).not.toBeNull();
    expect(long.sharpe).not.toBeNull();
  });

  test("fewer than 2 returns (a single pair of closes) → vol/sharpe/sortino null", () => {
    const a = computeRiskAnalytics(series([100, 110]));
    expect(a.annualVolPct).toBeNull();
    expect(a.sharpe).toBeNull();
    expect(a.sortino).toBeNull();
  });

  test("annualVolPct and sharpe are exactly the kernel's direct computation", () => {
    const closes = [
      100, 102, 99.5, 101, 103.25, 100.75, 104, 102.5, 105.5, 103, 106, 104.5, 107, 105, 108.5,
      106.75, 109, 107, 110, 108.25, 111.5, 109.5, 112, 110, 113.5, 111.75, 114, 112.25, 115.5, 113.5, 116,
    ];
    const pts = series(closes);
    const a = computeRiskAnalytics(pts);
    const rets = logReturns(closes);
    const retsPct = rets.map((r) => r * 100);
    expect(a.annualVolPct).toBeCloseTo(annualizedVolPct(sampleStdev(rets)) as number, 12);
    expect(a.sharpe).toBeCloseTo(
      kernelSharpe(mean(retsPct), 7 / 252, sampleStdev(retsPct), 252) as number,
      12,
    );
  });

  test("sortino is the kernel's direct computation; the risk-free option is honoured", () => {
    const closes = [
      100, 102, 99.5, 101, 103.25, 100.75, 104, 102.5, 105.5, 103, 106, 104.5, 107, 105, 108.5,
      106.75, 109, 107, 110, 108.25, 111.5, 109.5, 112, 110, 113.5, 111.75, 114, 112.25, 115.5, 113.5, 116,
    ];
    const retsPct = logReturns(closes).map((r) => r * 100);
    const a7 = computeRiskAnalytics(series(closes));
    expect(a7.sortino).toBeCloseTo(
      kernelSortino(mean(retsPct), 7 / 252, downsideDeviation(retsPct), 252) as number,
      12,
    );
    const a5 = computeRiskAnalytics(series(closes), { riskFreeAnnualPct: 5 });
    expect(a5.sortino).toBeCloseTo(
      kernelSortino(mean(retsPct), 5 / 252, downsideDeviation(retsPct), 252) as number,
      12,
    );
    expect(a5.sharpe).not.toBe(a7.sharpe);
  });

  test("strictly rising (varied steps, ≥ 30 days) → sortino null (no downside), sharpe defined", () => {
    const closes: number[] = [];
    let c = 100;
    for (let i = 0; i < 35; i++) {
      c += i % 2 === 0 ? 2 : 3;
      closes.push(c);
    }
    const a = computeRiskAnalytics(series(closes));
    expect(a.sortino).toBeNull();
    expect(a.sharpe).not.toBeNull();
  });

  test("maxDrawdownPct on the [100, 120, 60, 90] pattern → exactly −50", () => {
    const a = computeRiskAnalytics(series([100, 120, 60, 90]));
    expect(a.maxDrawdownPct).toBeCloseTo(-50, 10);
  });

  test("maxDrawdownPct is 0 on an all-rising series and null with < 2 closes", () => {
    expect(computeRiskAnalytics(series([100, 110, 120, 130])).maxDrawdownPct).toBe(0);
    expect(computeRiskAnalytics(series([100])).maxDrawdownPct).toBeNull();
  });
});

describe("RISK ENGINE — technicals (RSI, SMA, EMA, trend)", () => {
  test("rsi14 = 100 on a strictly rising series (Wilder: zero average loss)", () => {
    const rising = Array.from({ length: 20 }, (_, i) => 100 + i);
    expect(computeRiskAnalytics(series(rising)).rsi14).toBe(100);
  });

  test("rsi14 null with < 15 closes, defined at exactly 15", () => {
    const fourteen = Array.from({ length: 14 }, (_, i) => 100 + i);
    expect(computeRiskAnalytics(series(fourteen)).rsi14).toBeNull();
    const fifteen = Array.from({ length: 15 }, (_, i) => 100 + i);
    expect(computeRiskAnalytics(series(fifteen)).rsi14).toBe(100);
  });

  test("sma50Last: null under 50 closes; exact window mean at 50 and at 60", () => {
    const fortyNine = Array.from({ length: 49 }, (_, i) => 100 + i);
    expect(computeRiskAnalytics(series(fortyNine)).sma50Last).toBeNull();
    const fifty = Array.from({ length: 50 }, (_, i) => 100 + i);
    expect(computeRiskAnalytics(series(fifty)).sma50Last).toBeCloseTo(124.5, 10);
    const sixty = Array.from({ length: 60 }, (_, i) => 200 + i);
    expect(computeRiskAnalytics(series(sixty)).sma50Last).toBeCloseTo(234.5, 10);
  });

  test("ema20Last is the kernel ema's last non-null value (seeded at the first close)", () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5 + i);
    const a = computeRiskAnalytics(series(closes));
    expect(a.ema20Last).toBeCloseTo(lastNonNull(ema(closes, 20)) as number, 10);

    expect(computeRiskAnalytics([{ dateKey: "2024-01-01", close: 137 }]).ema20Last).toBe(137);
  });

  test("trendSlopeMonthlyPct on a linear series matches the documented approximation; r² = 1", () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + 2 * i);
    const a = computeRiskAnalytics(series(closes));
    const meanClose = closes.reduce((s, x) => s + x, 0) / closes.length;
    expect(a.trendSlopeMonthlyPct).not.toBeNull();
    expect(a.trendSlopeMonthlyPct as number).toBeCloseTo(((2 * 30.44) / meanClose) * 100, 10);
    expect(a.trendR2).toBeCloseTo(1, 10);
  });

  test("trendSlopeMonthlyPct sign: positive on a rising series, negative on a falling one", () => {
    const rising = series(Array.from({ length: 30 }, (_, i) => 100 + i));
    expect(computeRiskAnalytics(rising).trendSlopeMonthlyPct as number).toBeGreaterThan(0);
    const falling = series(Array.from({ length: 30 }, (_, i) => 200 - i));
    expect(computeRiskAnalytics(falling).trendSlopeMonthlyPct as number).toBeLessThan(0);
  });

  test("trend fields null with < 2 points (nothing to fit)", () => {
    const a = computeRiskAnalytics([{ dateKey: "2024-01-01", close: 100 }]);
    expect(a.trendSlopeMonthlyPct).toBeNull();
    expect(a.trendR2).toBeNull();
  });
});

describe("RISK ENGINE — 52-week range position", () => {
  const pts = series([100, 105, 110, 115, 120]);

  test("computed from the latest tracked close against the given w52 range", () => {
    const a = computeRiskAnalytics(pts, { w52High: 200, w52Low: 100 });
    expect(a.rangePositionPct).toBeCloseTo(20, 10);
    expect(a.w52High).toBe(200);
    expect(a.w52Low).toBe(100);
  });

  test("currentPrice is preferred over the latest close; the result clamps into [0, 100]", () => {
    const mid = computeRiskAnalytics(pts, { currentPrice: 150, w52High: 200, w52Low: 100 });
    expect(mid.rangePositionPct).toBeCloseTo(50, 10);
    const above = computeRiskAnalytics(pts, { currentPrice: 250, w52High: 200, w52Low: 100 });
    expect(above.rangePositionPct).toBe(100);
    const below = computeRiskAnalytics(pts, { currentPrice: 50, w52High: 200, w52Low: 100 });
    expect(below.rangePositionPct).toBe(0);
  });

  test("no w52 range → null (never derived from a short tracked window)", () => {
    const a = computeRiskAnalytics(pts);
    expect(a.rangePositionPct).toBeNull();
    expect(a.w52High).toBeNull();
    expect(a.w52Low).toBeNull();

    const junk = computeRiskAnalytics(pts, { w52High: Number.NaN, w52Low: -10 });
    expect(junk.rangePositionPct).toBeNull();
  });
});

describe("RISK ENGINE — beta vs the tracked benchmark", () => {
  test("identical series → beta exactly 1, benchmark label surfaced", () => {

    const closes = Array.from({ length: 260 }, (_, i) => (i % 2 === 0 ? 100 : 110));
    const a = computeRiskAnalytics(series(closes), {
      benchmark: series(closes),
      benchmarkLabel: "TESTBENCH (tracked)",
    });
    expect(a.beta).toBeCloseTo(1, 8);
    expect(a.betaBenchmark).toBe("TESTBENCH (tracked)");
  });

  test("uncorrelated-ish series → beta clearly not 1", () => {
    const nRets = 259;
    const retsA: number[] = [];
    const retsB: number[] = [];
    for (let i = 0; i < nRets; i++) {
      retsA.push(i % 2 === 0 ? 1 : -1);
      retsB.push(Math.floor(i / 2) % 2 === 0 ? 1 : -1);
    }
    const a = computeRiskAnalytics(series(pricesFromRets(retsA)), {
      benchmark: series(pricesFromRets(retsB)),
      benchmarkLabel: "TESTBENCH (tracked)",
    });
    expect(a.beta).not.toBeNull();
    expect(Math.abs((a.beta as number) - 1)).toBeGreaterThan(0.5);
  });

  test("T4.4 hygiene gate: 249 common dates → beta NULL with the overlap note; 250 → computed (the exact edge)", () => {

    const stockCloses = Array.from({ length: 249 }, (_, i) => 100 + (i % 2));
    const benchCloses = [...stockCloses, ...Array.from({ length: 11 }, (_, i) => 100 + (i % 2))];
    const a249 = computeRiskAnalytics(series(stockCloses), {
      benchmark: series(benchCloses),
      benchmarkLabel: "TESTBENCH (tracked)",
    });
    expect(a249.beta).toBeNull();
    expect(a249.betaBenchmark).toBe("TESTBENCH (tracked)");
    expect(a249.notes.some((n) => n.startsWith("Beta unavailable — only 249 common tracked dates"))).toBe(true);

    const stock250 = Array.from({ length: 250 }, (_, i) => 100 + (i % 2));
    const a250 = computeRiskAnalytics(series(stock250), {
      benchmark: series(stock250),
      benchmarkLabel: "TESTBENCH (tracked)",
    });
    expect(a250.beta).not.toBeNull();
  });

  test("benchmark with < 250 own points → beta null + the no-benchmark honesty note", () => {
    const stock = series(Array.from({ length: 260 }, (_, i) => 100 + i));
    const tiny = series(Array.from({ length: 40 }, (_, i) => 100 + i));
    const a = computeRiskAnalytics(stock, { benchmark: tiny, benchmarkLabel: "TESTBENCH (tracked)" });
    expect(a.beta).toBeNull();
    expect(a.betaBenchmark).toBeNull();
    expect(a.notes.some((n) => n.startsWith("Beta unavailable — the market benchmark does not have enough stored history yet"))).toBe(true);
  });

  test("no benchmark passed at all → beta null + note", () => {
    const a = computeRiskAnalytics(series([100, 105]));
    expect(a.beta).toBeNull();
    expect(a.betaBenchmark).toBeNull();
    expect(a.notes.some((n) => n.startsWith("Beta unavailable — the market benchmark does not have enough stored history yet"))).toBe(true);
  });

  test("benchmark ≥ 250 own points but < 250 common dates → beta null + overlap note (T4.4 gate)", () => {

    const stock = series(Array.from({ length: 249 }, (_, i) => 100 + i), 100);
    const bench = series(Array.from({ length: 300 }, (_, i) => 100 + i), 90);
    const a = computeRiskAnalytics(stock, { benchmark: bench, benchmarkLabel: "TESTBENCH (tracked)" });
    expect(a.beta).toBeNull();
    expect(a.betaBenchmark).toBe("TESTBENCH (tracked)");
    expect(a.notes.some((n) => n.includes("only 249 common tracked dates"))).toBe(true);
  });
});

describe("T4.4 — autocorrelationCorrection (the √(1+2ρ₁) variance-ratio hygiene)", () => {
  test("perfectly alternating returns → ρ₁ = −(n−1)/n = −29/30, the naive ratio goes negative → the 0.5 floor engages, clamped=true", () => {

    const alt = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    const ac = autocorrelationCorrection(alt);
    expect(ac).not.toBeNull();
    expect(ac!.rho1).toBeCloseTo(-29 / 30, 12);
    expect(ac!.clamped).toBe(true);
    expect(ac!.factor).toBe(VOL_AC_FACTOR_MIN);
  });

  test("a period-2 trend (constant +1% returns → ρ₁ undefined, zero variance) → null (never a fabricated correction)", () => {
    const flat = Array.from({ length: 30 }, () => 1);
    expect(autocorrelationCorrection(flat)).toBeNull();
  });

  test("fewer than 20 returns → null; exactly 20 → computed (the exact edge)", () => {
    const nineteen = Array.from({ length: 19 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    expect(autocorrelationCorrection(nineteen)).toBeNull();
    const twenty = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    expect(autocorrelationCorrection(twenty)).not.toBeNull();
  });

  test("an i.i.d.-ish mixed series → |ρ₁| small, factor ≈ 1, not clamped", () => {

    let seed = 42;
    const rets = Array.from({ length: 200 }, () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648 > 0.5 ? 1 : -1;
    });
    const ac = autocorrelationCorrection(rets);
    expect(ac).not.toBeNull();
    expect(Math.abs(ac!.rho1)).toBeLessThan(0.25);
    expect(ac!.factor).toBeGreaterThan(0.8);
    expect(ac!.factor).toBeLessThan(1.25);
    expect(ac!.clamped).toBe(false);
  });

  test("a follow-through series (returns in blocks) → ρ₁ clearly positive, factor > 1 — the honest understatement named", () => {

    const rets: number[] = [];
    for (let block = 0; block < 10; block++) {
      for (let k = 0; k < 10; k++) rets.push(block % 2 === 0 ? 1 : -1);
    }
    const ac = autocorrelationCorrection(rets);
    expect(ac).not.toBeNull();
    expect(ac!.rho1).toBeGreaterThan(0.5);
    expect(ac!.factor).toBeGreaterThan(1.5);
  });
});

describe("T4.4 — the engine's corrected-vol companion + risk-free provenance notes", () => {
  test("annualVolAcPct = annualVolPct × factor and volLag1Autocorr named (zig-zag: ρ₁ = −129/130 → the floor engages)", () => {

    const closes = Array.from({ length: 131 }, (_, i) => (i % 2 === 0 ? 100 : 101));
    const a = computeRiskAnalytics(series(closes));
    expect(a.annualVolPct).not.toBeNull();
    expect(a.volLag1Autocorr).not.toBeNull();
    expect(a.volLag1Autocorr!).toBeCloseTo(-129 / 130, 6);
    expect(a.annualVolAcPct).not.toBeNull();
    expect(a.annualVolAcPct!).toBeCloseTo(a.annualVolPct! * VOL_AC_FACTOR_MIN, 9);

    expect(a.notes.some((n) => n.startsWith("Volatility autocorrelation: lag-1 ρ ="))).toBe(true);
  });

  test("the risk-free note: caller label echoed verbatim; no label → the documented 7% assumption named", () => {
    const pts = series(Array.from({ length: 40 }, (_, i) => 100 + (i % 3)));
    const labelled = computeRiskAnalytics(pts, {
      riskFreeAnnualPct: 6.74,
      riskFreeSourceLabel: "stored G-sec 10Y (6.74%, as of 2026-10-18) — the real Indian risk-free rate",
    });
    expect(labelled.notes).toContain("Sharpe/Sortino risk-free rate: stored G-sec 10Y (6.74%, as of 2026-10-18) — the real Indian risk-free rate");

    const unlabelled = computeRiskAnalytics(pts);
    expect(unlabelled.notes.some((n) => n === "Sharpe/Sortino risk-free rate: 7%/yr (the terminal's documented standard assumption)")).toBe(true);
    expect(labelled.sharpe).not.toBe(unlabelled.sharpe);
  });
});

describe("RISK ENGINE — disclaimer & note honesty", () => {
  test("RISK_ENGINE_DISCLAIMER is a non-empty line about locally stored real closes (tracked + backfilled), never estimates", () => {
    expect(typeof RISK_ENGINE_DISCLAIMER).toBe("string");
    expect(RISK_ENGINE_DISCLAIMER.trim().length).toBeGreaterThan(40);
    expect(RISK_ENGINE_DISCLAIMER).toContain("stored locally");
    expect(RISK_ENGINE_DISCLAIMER).toContain("recordings");
    expect(RISK_ENGINE_DISCLAIMER).toContain("backfilled");
    expect(RISK_ENGINE_DISCLAIMER).toContain("Nothing is estimated or guessed");
  });

  test("the history-window note carries the first dateKey and the point count", () => {
    const a = computeRiskAnalytics(series([100, 105, 110]));
    expect(a.notes).toContain("Real closes stored locally since 2024-01-01 — 3 days of history");
  });
});
