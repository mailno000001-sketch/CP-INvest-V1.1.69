import { describe, expect, test } from "bun:test";
import { businessQualityScore } from "../../src/lib/engine/quality-score";
import { compounder, compounderProfile, bankYears, bankProfile, cyclicalYears, cyclicalProfile, lossMakerYears, gapperYears, fy, profile, meanOf, stdevOf } from "./fixtures";
import type { YearlyFinancials } from "../../src/lib/engine/types";

const band = (v: number, lo: number, hi: number, max: number): number =>
  Math.min(Math.max((v - lo) / (hi - lo), 0), 1) * max;

const invBand = (v: number, lo: number, hi: number, max: number): number =>
  max - band(v, lo, hi, max);

const geoCagr = (start: number, end: number, years: number): number =>
  (Math.pow(end / start, 1 / years) - 1) * 100;

const roeOf = (row: YearlyFinancials, prev?: YearlyFinancials): number | null => {
  const eq = prev ? (prev.equity! + row.equity!) / 2 : row.equity!;
  return (row.pat! / eq) * 100;
};

const roceOf = (row: YearlyFinancials, prev?: YearlyFinancials): number | null => {
  const ce = (r: YearlyFinancials) => r.totalDebt! + r.equity!;
  const avg = prev ? (ce(prev) + ce(row)) / 2 : ce(row);
  return (row.ebit! / avg) * 100;
};

const GRADE_LADDER = (t: number): "Excellent" | "Good" | "Average" | "Weak" | "Poor" =>
  t >= 85 ? "Excellent" : t >= 70 ? "Good" : t >= 55 ? "Average" : t >= 40 ? "Weak" : "Poor";

const EXPECTED_KEYS = [
  "growth-durability",
  "roce-roic",
  "cashflow-quality",
  "balance-sheet",
  "margin-stability",
  "competitive-advantage",
  "management",
];

describe("businessQualityScore — structure & invariants", () => {
  const r = businessQualityScore(compounderProfile(), compounder());

  test("seven documented components in weight order", () => {
    expect(r.components.map((c) => c.key)).toEqual(EXPECTED_KEYS);
    const maxes = r.components.map((c) => c.max);
    expect(maxes).toEqual([20, 20, 15, 15, 10, 10, 10]);
    expect(maxes.reduce((s, m) => s + m, 0)).toBe(100);
  });

  test("full data → every component is transparent and within bounds", () => {
    for (const c of r.components) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(c.max);
      expect(c.why.length).toBeGreaterThan(20);
      expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.missing).toBeUndefined();
    }
  });

  test("total = round(raw / applicableMax × 100) and grade follows the ladder", () => {
    const raw = r.components.reduce((s, c) => s + c.score, 0);
    const applicableMax = r.components.reduce((s, c) => s + c.max, 0);
    expect(applicableMax).toBe(100);
    expect(r.total).toBe(Math.round((raw / applicableMax) * 100));
    expect(r.grade).toBe(GRADE_LADDER(r.total));
  });

  test("summary measures the BUSINESS, names strongest/weakest, never a signal", () => {
    expect(r.summary).toContain("measures the BUSINESS, not the price");
    expect(r.summary).toContain("Strongest: Growth Durability");
    expect(r.summary).toContain("weakest: Competitive Advantage");

    expect(r.summary).toContain("not a buy");
    expect(r.summary).not.toContain("BUY");
    expect(r.summary).not.toContain("SELL");
    expect(r.missingData).toHaveLength(0);
  });
});

describe("businessQualityScore — the quality compounder (hand-computed pillars)", () => {
  const rows = compounder();
  const latest = rows[rows.length - 1];
  const r = businessQualityScore(compounderProfile(), rows);
  const comp = (key: string) => r.components.find((c) => c.key === key)!;

  test("growth durability: 10Y CAGR at the top anchor + 10/10 positive years = 20/20", () => {
    const revCagr = geoCagr(rows[0].revenue!, latest.revenue!, 10);
    const cagrPts = band(revCagr, 2, 15, 10);
    const growthYears: number[] = [];
    for (let i = 1; i < rows.length; i++) growthYears.push((rows[i].revenue! / rows[i - 1].revenue! - 1) * 100);
    const posPts = band((growthYears.filter((g) => g > 0).length / growthYears.length) * 100, 50, 100, 10);
    expect(comp("growth-durability").score).toBe(Math.round(cagrPts + posPts));
    expect(comp("growth-durability").score).toBe(20);
    expect(comp("growth-durability").max).toBe(20);
    expect(comp("growth-durability").evidence.join(" ")).toContain("Revenue grew in 10 of 10 years");
  });

  test("ROCE/ROIC: latest + 10-yr average bands, computed from the rows", () => {
    const series = rows.map((row, i) => roceOf(row, i > 0 ? rows[i - 1] : undefined));
    const latestR = series[series.length - 1]!;
    const avg = meanOf(series)!;
    const expected = Math.round(band(latestR, 8, 25, 12) + band(avg, 8, 25, 8));
    expect(comp("roce-roic").score).toBe(expected);
    expect(comp("roce-roic").score).toBe(19);
    expect(comp("roce-roic").label).toBe("ROCE / ROIC");
    expect(comp("roce-roic").evidence.join(" ")).toContain("Latest ROCE = 26.6%");
  });

  test("cash-flow quality: CFO/PAT = 1.00× and FCF/PAT = 60% bands", () => {
    const cfoPat = meanOf(rows.slice(-5).map((row) => row.cfo! / row.pat!))!;
    const fcfConv = meanOf(rows.slice(-3).map((row) => row.fcf! / row.pat!))!;
    const expected = Math.round(band(cfoPat, 0.5, 1.0, 8) + band(fcfConv * 100, 15, 75, 7));
    expect(comp("cashflow-quality").score).toBe(expected);
    expect(comp("cashflow-quality").score).toBe(13);
  });

  test("balance sheet: D/E band + net-debt zero credit + clamped interest cover", () => {
    const de = latest.totalDebt! / latest.equity!;
    const nd = latest.totalDebt! - (latest.cash ?? 0);
    const ic = latest.ebit! / latest.interestExpense!;
    const expected = Math.round(invBand(de, 0.05, 1.5, 7) + (nd < 0 ? 4 : 0) + band(ic, 1.5, 6, 4));
    expect(comp("balance-sheet").score).toBe(expected);
    expect(comp("balance-sheet").score).toBe(11);
    expect(comp("balance-sheet").evidence.join(" ")).toContain("Net debt ₹10 cr");
    expect(comp("balance-sheet").evidence.join(" ")).toContain("Interest coverage 40.5×");
  });

  test("margin stability: constant 25% EBITDA margins → full marks", () => {
    const margins = rows.map((row) => (row.ebitda! / row.revenue!) * 100);
    const m = meanOf(margins)!;
    const sd = stdevOf(margins)!;
    const expected = Math.round(band(m, 8, 25, 6) + invBand(sd, 3, 15, 4));
    expect(comp("margin-stability").score).toBe(expected);
    expect(comp("margin-stability").score).toBe(10);
    expect(comp("margin-stability").evidence.join(" ")).toContain("EBITDA margin avg 25.0%");
  });

  test("competitive advantage = the documented moat score, shown separately", () => {
    const c = comp("competitive-advantage");
    expect(c.score).toBe(6);
    expect(c.max).toBe(10);
    expect(c.evidence[0]).toContain("Documented moat score 6/10");
    expect(c.why).toContain("challenge it");
  });

  test("management: stable holding + zero pledge + zero dilution", () => {
    const drift = latest.promoterHolding! - rows[0].promoterHolding!;
    const pledgePts = invBand(latest.promoterPledge!, 0, 50, 3);
    const dilution = geoCagr(rows[0].shares!, latest.shares!, 10);
    const expected = Math.round(band(drift, -8, 4, 4) + pledgePts + invBand(dilution, 0, 6, 3));
    expect(comp("management").score).toBe(expected);
    expect(comp("management").score).toBe(9);
  });

  test("clean compounder grades Excellent (≥ 85)", () => {
    expect(r.total).toBeGreaterThanOrEqual(85);
    expect(r.grade).toBe("Excellent");
  });
});

describe("businessQualityScore — financial-company adjustment (lender)", () => {
  const rows = bankYears();
  const latest = rows[rows.length - 1];
  const r = businessQualityScore(bankProfile(), rows);
  const comp = (key: string) => r.components.find((c) => c.key === key)!;

  test("ROE replaces ROCE, on average book, computed from the rows", () => {
    const c = comp("roce-roic");
    expect(c.label).toBe("ROE (book returns)");
    const latestRoe = roeOf(latest, rows[rows.length - 2])!;
    const series = rows.map((row, i) => roeOf(row, i > 0 ? rows[i - 1] : undefined));
    const expected = Math.round(band(latestRoe, 8, 25, 12) + band(meanOf(series)!, 8, 25, 8));
    expect(c.score).toBe(expected);
    expect(c.evidence.join(" ")).toContain("Latest ROE = 19.2%");
    expect(c.evidence.join(" ")).not.toContain("ROCE");
  });

  test("balance sheet = book compounding + payout discipline; NO industrial ratios", () => {
    const c = comp("balance-sheet");
    const eqCagr = geoCagr(rows[0].equity!, latest.equity!, 10);
    const divYears = rows.filter((row) => (row.dividendPerShare ?? 0) > 0).length;
    const expected = Math.round(band(eqCagr, 0, 12, 10) + band(divYears, 0, 8, 5));
    expect(c.score).toBe(expected);
    expect(c.score).toBe(15);
    expect(c.evidence.join(" ")).toContain("Net worth CAGR 10Y = 14.4%");
    const ev = c.evidence.join(" ");
    expect(ev).not.toContain("Debt/Equity");
    expect(ev).not.toContain("Interest coverage");
    expect(ev).not.toContain("Net debt");
    expect(c.why).toContain("leverage itself is not penalised");
  });

  test("cash flow = payout-years proxy (CFO unavailable is listed, not guessed)", () => {
    const c = comp("cashflow-quality");
    const divYears = rows.filter((row) => (row.dividendPerShare ?? 0) > 0).length;
    expect(c.score).toBe(Math.round(band(divYears, 0, 8, 7)));
    expect(c.score).toBe(7);
    expect(c.evidence.join(" ")).toContain("Payout in 11/11 years (lender cash-return proxy)");
    expect(c.why).toContain("demonstrated payout capacity");
    expect(c.missing).toContain("CFO/PAT");
    expect(r.missingData.join(" ")).toContain("Cash-flow quality: CFO/PAT");
  });

  test("margin stability uses NET margin (EBITDA does not exist for lenders)", () => {
    const c = comp("margin-stability");
    const margins = rows.map((row) => (row.pat! / row.revenue!) * 100);
    const expected = Math.round(band(meanOf(margins)!, 5, 20, 6) + invBand(stdevOf(margins)!, 3, 15, 4));
    expect(c.score).toBe(expected);
    expect(c.score).toBe(10);
    const ev = c.evidence.join(" ");
    expect(ev).toContain("Net margin avg 28.0%");
    expect(ev).not.toContain("EBITDA");
  });

  test("lender grades within 0–100 on the ladder (18% ROE bank → Good)", () => {
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.grade).toBe(GRADE_LADDER(r.total));
    expect(r.grade).toBe("Good");
  });
});

describe("businessQualityScore — weakness, gaps and hostile inputs", () => {
  test("loss-maker: Poor grade, negative evidence, no fabricated data", () => {
    const rows = lossMakerYears();
    const r = businessQualityScore(profile(), rows);
    expect(r.total).toBeLessThan(40);
    expect(r.grade).toBe("Poor");
    const growth = r.components.find((c) => c.key === "growth-durability")!;
    expect(growth.evidence.join(" ")).toContain("Revenue grew in 0 of 5 years");
    const roce = r.components.find((c) => c.key === "roce-roic")!;
    expect(roce.why).toContain("below 10%");
    const bs = r.components.find((c) => c.key === "balance-sheet")!;
    expect(bs.why).toContain("net debt");
    expect(bs.evidence.join(" ")).toContain("Interest coverage 0.2×");
    const cash = r.components.find((c) => c.key === "cashflow-quality")!;
    expect(cash.score).toBe(0);
    expect(cash.missing).toContain("CFO/PAT");
    expect(cash.missing).toContain("FCF conversion");
  });

  test("cyclical: swinging margins are scored on volatility, computed from rows", () => {
    const rows = cyclicalYears();
    const r = businessQualityScore(cyclicalProfile(), rows);
    const margins = rows.map((row) => (row.ebitda! / row.revenue!) * 100);
    const expected = Math.round(band(meanOf(margins)!, 8, 25, 6) + invBand(stdevOf(margins)!, 3, 15, 4));
    const c = r.components.find((c) => c.key === "margin-stability")!;
    expect(c.score).toBe(expected);
    expect(stdevOf(margins)!).toBeGreaterThan(5);
    expect(r.total).toBeGreaterThan(0);
    expect(r.grade).toBe(GRADE_LADDER(r.total));
  });

  test("gapper: short/null record reduces the growth max to 17 and says why", () => {
    const rows = gapperYears();
    const r = businessQualityScore(profile(), rows);
    const growth = r.components.find((c) => c.key === "growth-durability")!;

    const revCagr5 = geoCagr(rows[0].revenue!, rows[4].revenue!, 4);
    expect(revCagr5).toBeCloseTo(14.18, 1);
    expect(growth.max).toBe(17);
    expect(growth.score).toBe(Math.round(band(revCagr5, 2, 15, 10) * 0.7 + 4));
    expect(growth.evidence.join(" ")).toContain("(10Y unavailable — short record)");
    expect(growth.missing).toContain("Revenue 10Y CAGR");
    expect(growth.missing).toContain("Growth-year count (short record)");
  });

  test("gapper: cash-flow pillars computed only from the years that have data", () => {
    const rows = gapperYears();
    const r = businessQualityScore(profile(), rows);
    const cash = r.components.find((c) => c.key === "cashflow-quality")!;
    const cfoPat = meanOf(
      rows.slice(-5).map((row) => (row.pat != null && row.pat > 0 ? (row.cfo ?? null) != null ? row.cfo! / row.pat : null : null)),
    )!;
    const fcfConv = meanOf(rows.slice(-3).map((row) => (row.pat! > 0 && row.fcf != null ? row.fcf! / row.pat! : null)))!;
    expect(cash.score).toBe(Math.round(band(cfoPat, 0.5, 1.0, 8) + band(fcfConv * 100, 15, 75, 7)));
    expect(cash.score).toBe(11);
  });

  test("all-null rows: nothing fabricated, applicable max shrinks, moat still shown", () => {
    const r = businessQualityScore(profile(), [fy(), fy(), fy(), fy(), fy(), fy()]);
    const applicableMax = r.components.reduce((s, c) => s + c.max, 0);
    expect(applicableMax).toBe(90);
    const growth = r.components.find((c) => c.key === "growth-durability")!;
    expect(growth.max).toBe(10);
    expect(growth.score).toBe(4);
    expect(growth.missing).toContain("Revenue CAGR");
    const moat = r.components.find((c) => c.key === "competitive-advantage")!;
    expect(moat.score).toBe(6);

    expect(r.total).toBe(Math.round((14.5 / 90) * 100));
    expect(r.total).toBe(16);
    expect(r.missingData.length).toBeGreaterThan(10);
    expect(r.missingData.join(" ")).toContain("Interest coverage");
    expect(r.missingData.join(" ")).toContain("CFO/PAT");
    expect(r.grade).toBe("Poor");
  });

  test("empty financials never crash the scorer", () => {
    expect(() => businessQualityScore(profile(), [])).not.toThrow();
    const r = businessQualityScore(profile(), []);
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.components).toHaveLength(7);
  });
});
