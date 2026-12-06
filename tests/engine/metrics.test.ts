import { describe, expect, test } from "bun:test";
import {
  pbtOf,
  effectiveTaxRate,
  capitalEmployed,
  roe,
  roce,
  roic,
  ebitdaMargin,
  ebitMargin,
  netMargin,
  cfoToPat,
  fcfToPat,
  currentRatio,
  quickRatio,
  workingCapital,
  totalLiabilities,
  roa,
  grossMargin,
  fcfMargin,
  bvps,
  tangibleBook,
  debtToFcf,
  cfoToDebt,
  debtToEquity,
  netDebt,
  netDebtToEbitda,
  interestCoverage,
  fcfYieldPct,
  dividendPayoutPct,
  workingCapitalDays,
  fieldCagr,
  marketValuation,
  computeYearlySeries,
  latestWith,
  sharesCagr,
} from "../../src/lib/engine/metrics";
import { fy, compounder, gapperYears, profile } from "./fixtures";

describe("pbtOf / effectiveTaxRate", () => {
  test("PBT = PAT + tax (missing tax treated as 0, documented)", () => {
    expect(pbtOf(fy({ pat: 75, tax: 25 }))).toBe(100);
    expect(pbtOf(fy({ pat: 80, tax: null }))).toBe(80);
  });
  test("PBT null when PAT missing", () => {
    expect(pbtOf(fy({ pat: null, tax: 25 }))).toBeNull();
  });
  test("effective tax rate = tax / PBT × 100", () => {
    expect(effectiveTaxRate(fy({ pat: 75, tax: 25 }))).toBeCloseTo(25, 6);
    expect(effectiveTaxRate(fy({ pat: 80, tax: 20 }))).toBeCloseTo(20, 6);
  });
  test("effective tax rate null when tax or PAT missing", () => {
    expect(effectiveTaxRate(fy({ pat: 75, tax: null }))).toBeNull();
    expect(effectiveTaxRate(fy({ pat: null, tax: 25 }))).toBeNull();
    expect(effectiveTaxRate(fy({ pat: 0, tax: 0 }))).toBeNull();
  });
  test("effective tax rate with negative PBT is still reported (sign preserved)", () => {

    expect(effectiveTaxRate(fy({ pat: -90, tax: 10 }))).toBeCloseTo(-12.5, 6);
  });
});

describe("capitalEmployed", () => {
  test("CE = total debt + equity", () => {
    expect(capitalEmployed(fy({ totalDebt: 20, equity: 100 }))).toBe(120);
  });
  test("null when either input missing", () => {
    expect(capitalEmployed(fy({ totalDebt: null, equity: 100 }))).toBeNull();
    expect(capitalEmployed(fy({ totalDebt: 20, equity: null }))).toBeNull();
  });
});

describe("roe (average equity)", () => {
  const prev = fy({ year: 2024, equity: 100 });
  const curr = fy({ year: 2025, equity: 120, pat: 22 });
  test("uses average of opening & closing equity when prev exists", () => {

    expect(roe(curr, prev)).toBeCloseTo(20, 6);
  });
  test("falls back to closing equity when no prev year", () => {

    expect(roe(curr, undefined)).toBeCloseTo(18.3333, 4);
  });
  test("null-safety: missing PAT or equity → null; avg2 falls back to the available side", () => {
    expect(roe(fy({ equity: 120, pat: null }), prev)).toBeNull();

    expect(roe(fy({ equity: null, pat: 22 }), prev)).toBeCloseTo(22, 6);
    expect(roe(fy({ equity: 120, pat: 22 }), fy({ equity: null }))).toBeCloseTo(18.3333, 4);
  });
});

describe("roce (average capital employed)", () => {
  const prev = fy({ year: 2024, totalDebt: 20, equity: 100 });
  const curr = fy({ year: 2025, totalDebt: 20, equity: 120, ebit: 25 });
  test("EBIT / average CE", () => {

    expect(roce(curr, prev)).toBeCloseTo(19.2308, 4);
  });
  test("closing CE when no prev", () => {
    expect(roce(curr, undefined)).toBeCloseTo((25 / 140) * 100, 4);
  });
  test("null when EBIT missing", () => {
    expect(roce(fy({ totalDebt: 20, equity: 100, ebit: null }), prev)).toBeNull();
  });
});

describe("roic (NOPAT / average invested capital)", () => {
  const prev = fy({ year: 2024, totalDebt: 20, equity: 100, cash: 5 });
  const curr = fy({ year: 2025, totalDebt: 20, equity: 120, ebit: 25, cash: 5, pat: 18, tax: 6 });
  test("uses effective tax when 0 ≤ etr ≤ 0.5; invested capital = equity + debt − cash", () => {

    expect(roic(curr, prev)).toBeCloseTo(15, 4);
  });
  test("effective tax outside [0, 0.5] falls back to 25%", () => {

    const c = fy({ year: 2025, totalDebt: 20, equity: 120, ebit: 25, cash: 5, pat: 10, tax: 60 });
    const p = fy({ year: 2024, totalDebt: 20, equity: 100, cash: 5 });

    expect(roic(c, p)).toBeCloseTo(15, 4);
  });
  test("missing tax → default 25% (documented)", () => {
    const c = fy({ year: 2025, totalDebt: 20, equity: 120, ebit: 25, cash: 5, tax: null });
    const p = fy({ year: 2024, totalDebt: 20, equity: 100, cash: 5 });
    expect(roic(c, p)).toBeCloseTo(15, 4);
  });
  test("missing EBIT → null", () => {
    expect(roic(fy({ equity: 120, ebit: null }), prev)).toBeNull();
  });
  test("missing totalDebt → null (no fabricated zero-debt company — overstates ROIC)", () => {
    expect(roic(fy({ equity: 120, ebit: 25, totalDebt: null }), prev)).toBeNull();
    expect(roic(fy({ equity: 120, ebit: 25, totalDebt: null, cash: 5 }), prev)).toBeNull();
  });
});

describe("margins", () => {
  const y = fy({ revenue: 200, ebitda: 50, ebit: 40, pat: 30, grossProfit: 90, fcf: 20 });
  test("percent margins on revenue", () => {
    expect(ebitdaMargin(y)).toBeCloseTo(25, 6);
    expect(ebitMargin(y)).toBeCloseTo(20, 6);
    expect(netMargin(y)).toBeCloseTo(15, 6);
    expect(grossMargin(y)).toBeCloseTo(45, 6);
    expect(fcfMargin(y)).toBeCloseTo(10, 6);
  });
  test("null revenue → null margins", () => {
    const n = fy({ revenue: null, ebitda: 50, ebit: 40, pat: 30, grossProfit: 90, fcf: 20 });
    expect(ebitdaMargin(n)).toBeNull();
    expect(ebitMargin(n)).toBeNull();
    expect(netMargin(n)).toBeNull();
    expect(grossMargin(n)).toBeNull();
    expect(fcfMargin(n)).toBeNull();
  });
  test("CFO/PAT and FCF/PAT ratios (×, not %)", () => {
    expect(cfoToPat(fy({ cfo: 90, pat: 100 }))).toBeCloseTo(0.9, 6);
    expect(fcfToPat(fy({ fcf: 60, pat: 100 }))).toBeCloseTo(0.6, 6);
    expect(cfoToPat(fy({ cfo: null, pat: 100 }))).toBeNull();
    expect(fcfToPat(fy({ fcf: 60, pat: null }))).toBeNull();
  });
});

describe("liquidity & balance-sheet", () => {
  const y = fy({ currentAssets: 150, currentLiabilities: 60, inventory: 30, totalAssets: 500, equity: 300 });
  test("current ratio", () => {
    expect(currentRatio(y)).toBeCloseTo(2.5, 6);
    expect(currentRatio(fy({ currentAssets: null, currentLiabilities: 60 }))).toBeNull();
  });
  test("quick ratio = (CA − inventory)/CL; missing inventory treated as 0", () => {
    expect(quickRatio(y)).toBeCloseTo(2, 6);
    expect(quickRatio(fy({ currentAssets: 150, currentLiabilities: 60, inventory: null }))).toBeCloseTo(2.5, 6);
    expect(quickRatio(fy({ currentAssets: null, currentLiabilities: 60 }))).toBeNull();
  });
  test("working capital = CA − CL", () => {
    expect(workingCapital(y)).toBe(90);
    expect(workingCapital(fy({ currentAssets: 150, currentLiabilities: null }))).toBeNull();
  });
  test("total liabilities = assets − equity (balance-sheet identity)", () => {
    expect(totalLiabilities(y)).toBe(200);
    expect(totalLiabilities(fy({ totalAssets: null, equity: 300 }))).toBeNull();
  });
  test("ROA = PAT / average total assets", () => {
    const prev = fy({ year: 2024, totalAssets: 400 });
    const curr = fy({ year: 2025, totalAssets: 500, pat: 45 });
    expect(roa(curr, prev)).toBeCloseTo((45 / 450) * 100, 4);
    expect(roa(curr, undefined)).toBeCloseTo((45 / 500) * 100, 4);
  });
});

describe("book-value", () => {
  test("BVPS = equity / shares", () => {
    expect(bvps(fy({ equity: 300, shares: 10 }))).toBeCloseTo(30, 6);
    expect(bvps(fy({ equity: 300, shares: null }))).toBeNull();
  });
  test("tangible book = equity − goodwill (missing goodwill = 0)", () => {
    expect(tangibleBook(fy({ equity: 300, goodwill: 50 }))).toBe(250);
    expect(tangibleBook(fy({ equity: 300, goodwill: null }))).toBe(300);
    expect(tangibleBook(fy({ equity: null }))).toBeNull();
  });
});

describe("debt & coverage", () => {
  const y = fy({ totalDebt: 100, equity: 200, cash: 30, ebitda: 70, ebit: 50, interestExpense: 10, fcf: 25, cfo: 40 });
  test("debt/equity", () => {
    expect(debtToEquity(y)).toBeCloseTo(0.5, 6);
    expect(debtToEquity(fy({ totalDebt: 100, equity: null }))).toBeNull();
  });
  test("v4.16.2: negative/zero book equity → null (a negative ratio must never auto-pass a max-bound rule)", () => {
    expect(debtToEquity(fy({ totalDebt: 50, equity: -100 }))).toBeNull();
    expect(debtToEquity(fy({ totalDebt: 50, equity: 0 }))).toBeNull();
  });
  test("net debt = debt − cash (missing cash = 0)", () => {
    expect(netDebt(y)).toBe(70);
    expect(netDebt(fy({ totalDebt: 100, cash: null }))).toBe(100);
    expect(netDebt(fy({ totalDebt: null }))).toBeNull();
  });
  test("net debt / EBITDA", () => {
    expect(netDebtToEbitda(y)).toBeCloseTo(1, 6);
    expect(netDebtToEbitda(fy({ totalDebt: 100, cash: 30, ebitda: null }))).toBeNull();
  });
  test("interest coverage = EBIT / interest", () => {
    expect(interestCoverage(y)).toBeCloseTo(5, 6);
    expect(interestCoverage(fy({ ebit: 50, interestExpense: null }))).toBeNull();
    expect(interestCoverage(fy({ ebit: 50, interestExpense: 0 }))).toBeNull();
  });
  test("debt/FCF and CFO/debt (years to repay)", () => {
    expect(debtToFcf(y)).toBeCloseTo(4, 6);
    expect(cfoToDebt(y)).toBeCloseTo(0.4, 6);
    expect(debtToFcf(fy({ totalDebt: 100, fcf: null }))).toBeNull();
  });
  test("FCF yield (%) vs market cap", () => {
    expect(fcfYieldPct(25, 500)).toBeCloseTo(5, 6);
    expect(fcfYieldPct(null, 500)).toBeNull();
    expect(fcfYieldPct(25, null)).toBeNull();
    expect(fcfYieldPct(-25, 500)).toBeCloseTo(-5, 6);
  });
});

describe("dividendPayoutPct", () => {
  test("payout = DPS × shares / PAT × 100", () => {
    expect(dividendPayoutPct(fy({ dividendPerShare: 3, shares: 10, pat: 100 }))).toBeCloseTo(30, 6);
  });
  test("null when DPS, shares or PAT missing; PAT ≤ 0 → null (payout meaningless)", () => {
    expect(dividendPayoutPct(fy({ dividendPerShare: null, shares: 10, pat: 100 }))).toBeNull();
    expect(dividendPayoutPct(fy({ dividendPerShare: 3, shares: null, pat: 100 }))).toBeNull();
    expect(dividendPayoutPct(fy({ dividendPerShare: 3, shares: 10, pat: 0 }))).toBeNull();
    expect(dividendPayoutPct(fy({ dividendPerShare: 3, shares: 10, pat: -50 }))).toBeNull();
  });
});

describe("workingCapitalDays (operating cycle approximation; a missing component contributes 0 days — documented v4.16.8)", () => {
  test("DSO + DIO with COGS proxied by revenue − EBITDA", () => {

    const y = fy({ revenue: 200, receivables: 50, inventory: 35, ebitda: 60 });
    expect(workingCapitalDays(y)).toBeCloseTo(182.5, 4);
  });
  test("missing inventory → DSO only; missing receivables → DIO only; both → null", () => {
    expect(workingCapitalDays(fy({ revenue: 200, receivables: 50, inventory: null, ebitda: 60 }))).toBeCloseTo(91.25, 4);
    expect(workingCapitalDays(fy({ revenue: 200, receivables: null, inventory: 35, ebitda: 60 }))).toBeCloseTo(91.25, 4);
    expect(workingCapitalDays(fy({ revenue: 200, receivables: null, inventory: null }))).toBeNull();
    expect(workingCapitalDays(fy({ revenue: null, receivables: 50, inventory: 35 }))).toBeNull();
  });
});

describe("fieldCagr", () => {
  test("10-yr CAGR on the compounder fixture ≈ 15%", () => {
    const fys = compounder();
    expect(fieldCagr(fys, "revenue", 10)).toBeCloseTo(15, 0);
    expect(fieldCagr(fys, "pat", 10)).not.toBeNull();
  });
  test("uses the LATEST year with data, not just the last row", () => {
    const fys = gapperYears();
    const c = fieldCagr(fys, "revenue", 4);

    expect(c).toBeCloseTo(14.17, 1);
  });
  test("year-aware baseline: datasets with fiscal-year GAPS still resolve CAGR", () => {

    const sparse = [
      fy({ year: 2020, revenue: 100 }),
      fy({ year: 2025, revenue: 200 }),
    ];
    expect(fieldCagr(sparse, "revenue", 5)).toBeCloseTo(14.87, 1);

    expect(fieldCagr(sparse, "revenue", 10)).toBeCloseTo(14.87, 1);

    const tiny = [fy({ year: 2023, revenue: 100 }), fy({ year: 2025, revenue: 110 })];
    expect(fieldCagr(tiny, "revenue", 10)).toBeNull();
  });
  test("null when fewer than 2 rows carry data", () => {
    expect(fieldCagr([fy({ revenue: 100 })], "revenue", 10)).toBeNull();
    expect(fieldCagr([fy({ revenue: null }), fy({ revenue: null })], "revenue", 5)).toBeNull();
  });
  test("null when the endpoint is non-positive", () => {
    const fys = [
      fy({ year: 2021, revenue: 100 }),
      fy({ year: 2022, revenue: 120 }),
      fy({ year: 2023, revenue: 140 }),
      fy({ year: 2024, revenue: 0 }),
    ];
    expect(fieldCagr(fys, "revenue", 3)).toBeNull();
  });
  test("sharesCagr delegates to fieldCagr (dilution detection input)", () => {
    const stable = compounder();
    expect(sharesCagr(stable, 10)).toBeCloseTo(0, 6);
    const diluting = [
      fy({ year: 2020, shares: 10, revenue: 100 }),
      fy({ year: 2025, shares: 20, revenue: 200 }),
    ];
    expect(sharesCagr(diluting, 5)).toBeCloseTo(14.87, 1);
  });
});

describe("latestWith", () => {
  test("finds the latest row with a non-null field", () => {
    const fys = gapperYears();
    const latest = latestWith(fys, "fcf");
    expect(latest?.year).toBe(2025);
    expect(latestWith(fys, "ebitda")?.year).toBe(2025);
    expect(latestWith(fys, "promoterHolding")).toBeUndefined();
  });
});

describe("marketValuation", () => {
  test("computes the full multiple set from latest FY + market cap", () => {
    const latest = fy({
      revenue: 1000, ebitda: 250, ebit: 200, pat: 150, equity: 800, fcf: 120,
      totalDebt: 300, cash: 100,
    });
    const p = profile({ marketCapCr: 3000 });
    const v = marketValuation(p, latest, 25);

    expect(v.pe).toBeCloseTo(20, 4);
    expect(v.pb).toBeCloseTo(3.75, 4);
    expect(v.evEbitda).toBeCloseTo(12.8, 4);
    expect(v.evEbit).toBeCloseTo(16, 4);
    expect(v.pFcf).toBeCloseTo(25, 4);
    expect(v.fcfYield).toBeCloseTo(4, 4);
    expect(v.evSales).toBeCloseTo(3.2, 4);
    expect(v.earningsYield).toBeCloseTo(5, 4);
    expect(v.peSectorMedian).toBe(25);
  });
  test("negative earnings → P/E null (never a negative multiple)", () => {
    const v = marketValuation(profile({ marketCapCr: 3000 }), fy({ pat: -100, equity: 500 }));
    expect(v.pe).toBeNull();
    expect(v.earningsYield).toBeNull();
    expect(v.pb).toBeCloseTo(6, 4);
  });
  test("v4.16.2: negative/zero book equity → P/B null (never a negative multiple that auto-passes V-5 / GD-7)", () => {
    const v = marketValuation(profile({ marketCapCr: 500 }), fy({ pat: 50, equity: -100 }));
    expect(v.pb).toBeNull();
    expect(v.pe).toBeCloseTo(10, 4);
    expect(marketValuation(profile({ marketCapCr: 500 }), fy({ pat: 50, equity: 0 })).pb).toBeNull();
  });
  test("net debt null → EV falls back to market cap alone", () => {
    const v = marketValuation(profile({ marketCapCr: 1000 }), fy({ ebitda: 100, totalDebt: null }));
    expect(v.evEbitda).toBeCloseTo(10, 4);
  });
  test("no latest year → all null", () => {
    const v = marketValuation(profile(), undefined);
    expect(v.pe).toBeNull();
    expect(v.evEbitda).toBeNull();
  });
});

describe("computeYearlySeries", () => {
  test("first year has null growth; later years carry YoY; notes flag missing data", () => {
    const fys = [
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 100, pat: 10, eps: 1, ebitda: 25, cfo: 12, promoterHolding: 50 }),
      fy({ fiscalYear: "FY2025", year: 2025, revenue: 120, pat: 13, eps: 1.3, ebitda: null, cfo: null, promoterHolding: null }),
    ];
    const series = computeYearlySeries(fys, 5000);
    expect(series).toHaveLength(2);
    expect(series[0].revenueGrowthPct).toBeNull();
    expect(series[1].revenueGrowthPct).toBeCloseTo(20, 4);
    expect(series[1].patGrowthPct).toBeCloseTo(30, 4);
    expect(series[1].epsGrowthPct).toBeCloseTo(30, 4);
    expect(series[1].ebitdaMarginPct).toBeNull();
    expect(series[1].fcfYieldPct).toBeNull();
    expect(series[1].notes).toContain("EBITDA not disclosed/not meaningful");
    expect(series[1].notes).toContain("CFO not available");
    expect(series[1].notes).toContain("No identifiable promoter / holding not disclosed");
    expect(series[0].notes).toBeUndefined();
  });
  test("full compounder series: margins constant, ROCE ≥ 15 every year", () => {
    const series = computeYearlySeries(compounder(), 5000);
    expect(series).toHaveLength(11);
    for (const row of series) {
      expect(row.ebitdaMarginPct).toBeCloseTo(25, 1);
      expect(row.ebitMarginPct).toBeCloseTo(20, 1);
      expect(row.rocePct).not.toBeNull();
      if (row.rocePct !== null) expect(row.rocePct).toBeGreaterThanOrEqual(15);
    }

    const last = series[series.length - 1];
    expect(last.fcfYieldPct).not.toBeNull();
    if (last.fcfYieldPct !== null) expect(last.fcfYieldPct).toBeGreaterThan(0.7);
    expect(last.fcfYieldPct).toBeLessThan(0.8);
  });
});
