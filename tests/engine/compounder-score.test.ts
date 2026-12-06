import { describe, expect, test } from "bun:test";
import { compounderScore, type CompounderValuationContext } from "../../src/lib/engine/compounder-score";
import { businessQualityScore } from "../../src/lib/engine/quality-score";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  gapperYears,
  fy,
  profile,
  meanOf,
  stdevOf,
} from "./fixtures";
import type { YearlyFinancials, CompanyProfile } from "../../src/lib/engine/types";

const band = (v: number, lo: number, hi: number, max: number): number =>
  Math.min(Math.max((v - lo) / (hi - lo), 0), 1) * max;
const invBand = (v: number, lo: number, hi: number, max: number): number =>
  max - band(v, lo, hi, max);

const geoCagr = (start: number, end: number, years: number): number =>
  (Math.pow(end / start, 1 / years) - 1) * 100;

const GRADE_LADDER = (t: number): "Excellent" | "Good" | "Average" | "Weak" | "Poor" =>
  t >= 85 ? "Excellent" : t >= 70 ? "Good" : t >= 55 ? "Average" : t >= 40 ? "Weak" : "Poor";

const FAIR: CompounderValuationContext = {
  currentPe: 25,
  medianPe5y: 25,
  medianPe10y: 25,
  fcfYieldPct: 5,
  mosBasePct: 20,
};
const CHEAP: CompounderValuationContext = {
  currentPe: 2,
  medianPe5y: 40,
  fcfYieldPct: 20,
  mosBasePct: 60,
};

const EXPECTED_KEYS = [
  "business-quality",
  "growth-durability",
  "capital-efficiency",
  "cashflow-quality",
  "financial-strength",
  "competitive-advantage",
  "management",
  "valuation",
];

describe("compounderScore — structure & invariants", () => {
  const rows = compounder();
  const r = compounderScore(compounderProfile(), rows, FAIR);

  test("eight documented pillars with the fixed spec weights", () => {
    expect(r.components.map((c) => c.key)).toEqual(EXPECTED_KEYS);
    const maxes = r.components.map((c) => c.max);
    expect(maxes).toEqual([20, 15, 15, 10, 10, 10, 10, 10]);
    expect(maxes.reduce((s, m) => s + m, 0)).toBe(100);
  });

  test("components are transparent and bounded; total is the RAW sum (no renormalisation)", () => {
    for (const c of r.components) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(c.max);
      expect(c.why.length).toBeGreaterThan(20);
      expect(c.evidence.length).toBeGreaterThan(0);
    }

    const raw = r.components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
    expect(r.total).toBe(Math.round(raw));
    expect(r.grade).toBe(GRADE_LADDER(r.total));
  });

  test("business-quality pillar reuses the Part-1 score scaled to 20 points", () => {
    const bq = businessQualityScore(compounderProfile(), rows);
    const bqComp = r.components.find((c) => c.key === "business-quality")!;
    expect(bqComp.score).toBe(Math.round((bq.total / 100) * 20));
    expect(bqComp.score).toBe(18);
    expect(bqComp.why).toContain("double-weights business quality");
    expect(bqComp.evidence.join(" ")).toContain("Growth Durability: 20/20");
    expect(bqComp.evidence.join(" ")).toContain("Management & Capital Allocation: 9/10");
  });

  test("summary asks CAN-this-compound, caps price at 10 points, no BUY/SELL verdict", () => {
    expect(r.summary).toContain("CAN this business compound?");
    expect(r.summary).toContain("Price contributes at most 10 points");
    expect(r.summary).toContain("strongest pillar:");
    expect(r.summary).toContain("weakest:");
    expect(r.summary).not.toContain("CAPPED");
    expect(r.summary).not.toContain("BUY");
    expect(r.summary).not.toContain("SELL");
  });
});

describe("compounderScore — the quality compounder (hand-computed pillars)", () => {
  const rows = compounder();
  const latest = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const r = compounderScore(compounderProfile(), rows, FAIR);
  const comp = (key: string) => r.components.find((c) => c.key === key)!;

  test("growth durability: revenue + EPS CAGR bands and double-digit consistency", () => {
    const revCagr = geoCagr(rows[0].revenue!, latest.revenue!, 10);
    const epsCagr = geoCagr(rows[0].eps!, latest.eps!, 10);
    let dd = 0;
    let n = 0;
    for (let i = 1; i < rows.length; i++) {
      n++;
      if ((rows[i].revenue! / rows[i - 1].revenue! - 1) * 100 >= 10) dd++;
    }
    const expected = Math.round(band(revCagr, 4, 18, 6) + band(epsCagr, 4, 18, 5) + band((dd / n) * 100, 0, 70, 4));
    expect(comp("growth-durability").score).toBe(expected);
    expect(comp("growth-durability").score).toBe(13);
    expect(comp("growth-durability").evidence.join(" ")).toContain("Double-digit growth in 10 of 10 years");
  });

  test("capital efficiency: 5-yr ROCE mean + ≥15% persistence + after-tax ROIC", () => {
    const roceAt = (i: number) => {
      const ce = (row: YearlyFinancials) => row.totalDebt! + row.equity!;
      const avg = i > 0 ? (ce(rows[i - 1]) + ce(rows[i])) / 2 : ce(rows[i]);
      return (rows[i].ebit! / avg) * 100;
    };
    const ret5 = meanOf([5, 6, 7, 8, 9, 10].slice(1).map((i) => roceAt(i)))!;
    const all = rows.map((_, i) => roceAt(i));
    const above = all.filter((x) => x >= 15).length;
    const persistencePts = band((above / all.length) * 100, 0, 90, 4);
    const etr = latest.tax! / (latest.pat! + latest.tax!);
    const nopat = latest.ebit! * (1 - etr);
    const ic = (row: YearlyFinancials) => row.equity! + row.totalDebt! - row.cash!;
    const avgIc = (ic(prev) + ic(latest)) / 2;
    const roic = (nopat / avgIc) * 100;
    const expected = Math.round(band(ret5, 8, 28, 8) + persistencePts + band(roic, 8, 25, 3));
    expect(comp("capital-efficiency").score).toBe(expected);
    expect(comp("capital-efficiency").score).toBe(13);
    expect(comp("capital-efficiency").label).toBe("Capital Efficiency (ROCE/ROIC)");
    expect(comp("capital-efficiency").evidence.join(" ")).toContain("≥15% in 11/11 tested years");
  });

  test("cash-flow quality: CFO/PAT band + positive-FCF years + FCF-keeps-pace credit", () => {
    const cfoPat5 = meanOf(rows.slice(-5).map((row) => row.cfo! / row.pat!))!;
    const fcfYears = rows.slice(-5).filter((row) => (row.fcf ?? 0) > 0).length;
    const fcfCagr5 = geoCagr(rows[rows.length - 5].fcf!, latest.fcf!, 5);
    const patCagr5 = geoCagr(rows[rows.length - 5].pat!, latest.pat!, 5);
    const expected = Math.round(
      band(cfoPat5, 0.5, 1.05, 5) + band(fcfYears, 0, 5, 3) + (fcfCagr5 >= patCagr5 - 3 ? 2 : 0),
    );
    expect(comp("cashflow-quality").score).toBe(expected);
    expect(comp("cashflow-quality").score).toBe(10);
    expect(comp("cashflow-quality").evidence.join(" ")).toContain("(cash keeps pace)");
  });

  test("financial strength: D/E + coverage + net-debt/EBITDA, computed from rows", () => {
    const de = latest.totalDebt! / latest.equity!;
    const ic = latest.ebit! / latest.interestExpense!;
    const ndEbitda = (latest.totalDebt! - (latest.cash ?? 0)) / latest.ebitda!;
    const expected = Math.round(invBand(de, 0.05, 1.5, 4) + band(ic, 1.5, 7, 3) + invBand(ndEbitda, 0, 3, 3));
    expect(comp("financial-strength").score).toBe(expected);
    expect(comp("financial-strength").score).toBe(10);
  });

  test("competitive advantage: moat halved + return persistence + margin stability", () => {
    const margins = rows.map((row) => (row.ebitda! / row.revenue!) * 100);
    const expected = Math.round(6 * 0.5 + band(100, 0, 90, 3) + invBand(stdevOf(margins)!, 2, 12, 2));
    expect(comp("competitive-advantage").score).toBe(expected);
    expect(comp("competitive-advantage").score).toBe(8);
    expect(comp("competitive-advantage").evidence.join(" ")).toContain("(moat corroboration)");
  });

  test("management: dilution + pledge + holding drift + dividends + clean audit", () => {
    const dil = geoCagr(rows[0].shares!, latest.shares!, 5);
    const drift = latest.promoterHolding! - rows[0].promoterHolding!;
    const divYears = rows.filter((row) => (row.dividendPerShare ?? 0) > 0).length;
    const expected = Math.round(
      invBand(dil, 0, 5, 3) +
        invBand(latest.promoterPledge!, 0, 40, 2) +
        band(drift, -8, 4, 2) +
        band(divYears, 0, rows.length, 2) +
        (latest.auditorQualification ? 0 : 1),
    );
    expect(comp("management").score).toBe(expected);
    expect(comp("management").score).toBe(9);
  });

  test("v4.16.2: no auditor on record → the clean-audit point is NOT awarded (honest miss, not a fabricated clean report)", () => {
    const noAudit = rows.map((row, i) => (i === rows.length - 1 ? { ...row, auditor: null } : row));
    const r2 = compounderScore(compounderProfile(), noAudit, FAIR);
    const mgmt = r2.components.find((c) => c.key === "management")!;
    expect(mgmt.score).toBe(8);
    expect(mgmt.missing ?? []).toContain("Clean audit (no auditor on record)");
  });

  test("valuation: at most 10 points from external price context", () => {
    const rel = ((FAIR.currentPe! - FAIR.medianPe5y!) / FAIR.medianPe5y!) * 100;
    const expected = Math.round(
      invBand(rel, -30, 40, 4) + band(FAIR.fcfYieldPct!, 0.5, 5, 3) + band(FAIR.mosBasePct!, -40, 30, 3),
    );
    expect(comp("valuation").score).toBe(expected);
    expect(comp("valuation").score).toBe(8);
    expect(comp("valuation").why).toContain("Only 10 of 100 points come from price");
  });

  test("clean compounder at a fair price grades Excellent", () => {
    expect(r.total).toBeGreaterThanOrEqual(85);
    expect(r.grade).toBe("Excellent");
    expect(r.missingData).toHaveLength(0);
  });
});

describe("compounderScore — valuation context is external and auditable", () => {
  const rows = compounder();
  const prof = compounderProfile();

  test("a silly price only drags the valuation pillar, never the business pillars", () => {
    const fair = compounderScore(prof, rows, FAIR);
    const rich = compounderScore(prof, rows, { currentPe: 90, medianPe5y: 25, fcfYieldPct: 0.5, mosBasePct: -40 });
    const fairVal = fair.components.find((c) => c.key === "valuation")!;
    const richVal = rich.components.find((c) => c.key === "valuation")!;
    expect(richVal.score).toBeLessThan(fairVal.score);
    expect(rich.total).toBeLessThan(fair.total);

    expect(rich.components.find((c) => c.key === "business-quality")!.score).toBe(
      fair.components.find((c) => c.key === "business-quality")!.score,
    );
    expect(rich.components.find((c) => c.key === "capital-efficiency")!.score).toBe(
      fair.components.find((c) => c.key === "capital-efficiency")!.score,
    );
  });

  test("absurdly cheap context earns the full 10 valuation points", () => {
    const r = compounderScore(prof, rows, CHEAP);
    const val = r.components.find((c) => c.key === "valuation")!;
    expect(val.score).toBe(10);
    expect(val.evidence.join(" ")).toContain("-95%");
  });

  test("empty valuation context → valuation pillar refuses with three named gaps", () => {
    const r = compounderScore(prof, rows, {});
    const val = r.components.find((c) => c.key === "valuation")!;
    expect(val.score).toBe(0);
    expect(val.missing).toEqual(["P/E vs history", "FCF yield", "DCF margin of safety"]);
    expect(r.missingData.join(" ")).toContain("Valuation: FCF yield");
  });
});

describe("compounderScore — financial-company adjustment (lender)", () => {
  const rows = bankYears();
  const r = compounderScore(bankProfile(), rows, {});
  const comp = (key: string) => r.components.find((c) => c.key === key)!;

  test("capital efficiency switches to the ROE lens; ROIC gets neutral credit", () => {
    const c = comp("capital-efficiency");
    expect(c.label).toBe("Capital Efficiency (ROE lens)");
    const roeAt = (i: number) => (rows[i].pat! / ((rows[i - 1].equity! + rows[i].equity!) / 2)) * 100;
    const ret5 = meanOf([6, 7, 8, 9, 10].map((i) => roeAt(i)))!;
    const roeAll = rows.map((_, i) => (i === 0 ? (rows[0].pat! / rows[0].equity!) * 100 : roeAt(i)));
    const above = roeAll.filter((x) => x >= 15).length;
    const expected = Math.round(band(ret5, 8, 28, 8) + band((above / roeAll.length) * 100, 0, 90, 4) + 1.5);
    expect(c.score).toBe(expected);
    expect(c.score).toBe(10);
    expect(c.evidence.join(" ")).toContain("ROIC not meaningful for lenders (interest is the raw material)");
  });

  test("cash-flow quality: FCF not applicable → documented partial credit, not silence", () => {
    const c = comp("cashflow-quality");
    expect(c.score).toBe(Math.round(2.5));
    expect(c.score).toBe(3);
    expect(c.missing).toContain("FCF (not applicable for lenders)");
    expect(c.evidence.join(" ")).toContain("not meaningful");
  });

  test("financial strength = book CAGR + ROE stability; leverage is the model", () => {
    const c = comp("financial-strength");
    const eqCagr = geoCagr(rows[0].equity!, rows[rows.length - 1].equity!, 10);

    const roeSd = stdevOf(rows.slice(-6).map((row, i, arr) => (i === 0 ? null : (row.pat! / ((arr[i - 1].equity! + row.equity!) / 2)) * 100)))!;
    const expected = Math.round(band(eqCagr, 2, 14, 6) + invBand(roeSd, 1, 6, 4));
    expect(c.score).toBe(expected);
    expect(c.why).toContain("leverage itself is the business model");
    expect(c.evidence.join(" ")).not.toContain("Net debt/EBITDA");
  });

  test("bank with no price context still yields a bounded, graded score", () => {
    expect(r.total).toBe(r.components.reduce((s, c) => s + c.score, 0));
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.grade).toBe(GRADE_LADDER(r.total));
    expect(r.missingData.join(" ")).toContain("FCF (not applicable for lenders)");
  });
});

function turnaroundYears(): YearlyFinancials[] {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const rows: YearlyFinancials[] = [];
  let revenue = 100;
  let equity = 100;
  for (let i = 0; i < 11; i++) {
    const year = 2015 + i;
    const boom = i >= 5;
    if (i > 0) revenue = revenue * (boom ? 1.25 : 0.9);
    const ebit = revenue * (boom ? 0.4 : 0.02);
    const interest = boom ? 18 : 1.5;
    const pbt = ebit - interest;
    const tax = Math.max(pbt, 0) * 0.25;
    const pat = pbt - tax;
    const cfo = pat * 0.6;
    const fcf = pat * 0.2;
    const ebitda = ebit * (i % 2 === 0 ? 1.1 : 1.05);
    rows.push(
      fy({
        fiscalYear: `FY${year}`,
        year,
        revenue: r2(revenue),
        ebitda: r2(ebitda),
        ebit: r2(ebit),
        interestExpense: interest,
        tax: r2(tax),
        pat: r2(pat),
        eps: r2(pat / 10),
        cfo: r2(cfo),
        capex: r2(cfo - fcf),
        fcf: r2(fcf),
        equity: r2(equity),
        totalDebt: 150,
        cash: 5,
        shares: 10,
        promoterHolding: boom ? 60 - (i - 4) * 4 : 60,
        promoterPledge: 50,
        dividendPerShare: r2((Math.max(pat, 0) * 0.9) / 10),
        currentAssets: r2(revenue * 0.5),
        currentLiabilities: r2(revenue * 0.3),
        totalAssets: r2(equity + 150 + revenue * 0.3),
      }),
    );
    equity += Math.max(pat, 0) * 0.1;
  }
  return rows;
}

const turnaroundProfile = (): CompanyProfile => profile({ moatScore: 0 });

describe("compounderScore — the poor-business cap (hard rule)", () => {
  const rows = turnaroundYears();

  test("weak business (< 40 BQ) + cheap price: raw > 50 is capped at exactly 50 and stated", () => {
    const bq = businessQualityScore(turnaroundProfile(), rows);
    expect(bq.total).toBeLessThan(40);
    const r = compounderScore(turnaroundProfile(), rows, CHEAP);
    const raw = r.components.reduce((s, c) => s + c.score, 0);
    expect(raw).toBeGreaterThan(50);
    expect(r.total).toBe(50);
    expect(r.grade).toBe(GRADE_LADDER(50));
    expect(r.grade).toBe("Weak");
    expect(r.summary).toContain("CAPPED AT 50");
    expect(r.summary).toContain("forbid cheap valuation from compensating");

    expect(r.components.find((c) => c.key === "valuation")!.score).toBe(10);
    expect(r.components.find((c) => c.key === "growth-durability")!.score).toBeGreaterThan(0);
  });

  test("same weak business at a rich price: raw ≤ 50 → cap never engages", () => {
    const rich: CompounderValuationContext = { currentPe: 200, medianPe5y: 20 };
    const r = compounderScore(turnaroundProfile(), rows, rich);

    const raw = r.components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
    expect(raw).toBeLessThanOrEqual(50);
    expect(r.total).toBe(Math.round(raw));
    expect(r.summary).not.toContain("CAPPED");
  });

  test("strong business (≥ 40 BQ): cheap price never triggers the cap", () => {
    const r = compounderScore(compounderProfile(), compounder(), CHEAP);
    const raw = r.components.reduce((s, c) => s + c.score, 0);
    expect(r.total).toBe(raw);
    expect(r.total).toBeGreaterThan(50);
    expect(r.summary).not.toContain("CAPPED");
    expect(r.grade).toBe("Excellent");
  });
});

describe("compounderScore — gaps and hostile inputs", () => {
  test("gapper: nulls propagate into missing lists, not into scores", () => {
    const rows = gapperYears();
    const r = compounderScore(profile(), rows, { currentPe: 20, medianPe5y: 22, fcfYieldPct: 3, mosBasePct: 10 });
    const growth = r.components.find((c) => c.key === "growth-durability")!;
    expect(growth.score).toBe(0);
    expect(growth.missing).toContain("Revenue 10Y CAGR");
    expect(growth.missing).toContain("EPS 10Y CAGR");
    expect(growth.missing).toContain("Growth consistency (short record)");
    const cap = r.components.find((c) => c.key === "capital-efficiency")!;
    expect(cap.missing).toContain("Return persistence");
    const mgmt = r.components.find((c) => c.key === "management")!;
    expect(mgmt.evidence.join(" ")).toContain("No promoter (professional ownership)");

    const rel = ((20 - 22) / 22) * 100;
    const expected = Math.round(invBand(rel, -30, 40, 4) + band(3, 0.5, 5, 3) + band(10, -40, 30, 3));
    expect(r.components.find((c) => c.key === "valuation")!.score).toBe(expected);
    expect(r.missingData.length).toBeGreaterThan(5);
  });

  test("all-null financials: price context alone still feeds the valuation pillar", () => {
    const valCtx: CompounderValuationContext = { currentPe: 10, medianPe5y: 10, fcfYieldPct: 4, mosBasePct: 0 };
    const r = compounderScore(profile(), [fy(), fy(), fy()], valCtx);
    const val = r.components.find((c) => c.key === "valuation")!;
    const rel = 0;
    const expected = Math.round(invBand(rel, -30, 40, 4) + band(4, 0.5, 5, 3) + band(0, -40, 30, 3));
    expect(val.score).toBe(expected);
    expect(val.score).toBe(6);
    expect(r.missingData.join(" ")).toContain("Revenue 10Y CAGR");
    expect(r.missingData.join(" ")).toContain("ROCE 5-yr average");
    expect(r.total).toBe(r.components.reduce((s, c) => s + c.score, 0));
  });

  test("empty financials never crash the scorer", () => {
    expect(() => compounderScore(profile(), [], CHEAP)).not.toThrow();
    expect(() => compounderScore(bankProfile(), [], {})).not.toThrow();
    const r = compounderScore(profile(), [], CHEAP);
    expect(r.components).toHaveLength(8);
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
  });
});
