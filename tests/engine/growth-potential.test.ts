import { describe, expect, test } from "bun:test";
import { buildGrowthPotential } from "../../src/lib/engine/growth-potential";
import {
  profile,
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  gapperYears,
} from "./fixtures";
import type {
  CompanyProfile,
  YearlyFinancials,
  OrderBookAnalysis,
  GrowthPotentialResult,
} from "../../src/lib/engine/types";

const FACTOR_KEYS = [
  "rev-cagr", "eps-cagr", "ob-growth", "ob-rev", "capacity", "new-contracts",
  "industry", "opportunity", "capex-pipeline", "margin", "debt-capacity", "govt", "guidance",
];

const ob = (o: Partial<OrderBookAnalysis>): OrderBookAnalysis => ({
  status: "ORDER-DRIVEN",
  statusWhy: "test",
  latestFiscalYear: "FY2025",
  orderBookCr: null,
  prevOrderBookCr: null,
  orderBookGrowthPct: null,
  orderBookCagrPct: null,
  revenueCr: null,
  obToRevenuePct: null,
  orderIntakeCr: null,
  intakeToRevenuePct: null,
  revenueVisibilityYears: null,
  trend: [],
  orders: [],
  recent12mValueCr: null,
  recent12mCount: 0,
  recentWindowEndsAt: null,
  largestOrder: null,
  customerConcentrationPct: null,
  topCustomers: [],
  notes: [],
  ...o,
});

const mk = (n: number, f: (i: number) => Partial<YearlyFinancials> = () => ({})): YearlyFinancials[] =>
  Array.from({ length: n }, (_, i) => fy2020(i, f(i)));

const fy2020 = (i: number, over: Partial<YearlyFinancials>): YearlyFinancials => ({

  fiscalYear: `FY${2020 + i}`,
  year: 2020 + i,
  ...EMPTY_ROW,
  ...over,
} as YearlyFinancials);

const EMPTY_ROW: Record<string, unknown> = {
  reportingDate: null, revenue: null, ebitda: null, ebit: null, otherIncome: null,
  exceptionalItems: null, interestExpense: null, tax: null, pat: null, eps: null,
  cfo: null, capex: null, fcf: null, equity: null, totalDebt: null, cash: null,
  shares: null, receivables: null, inventory: null, goodwill: null,
  currentAssets: null, currentLiabilities: null, totalAssets: null, grossProfit: null,
  promoterHolding: null, promoterPledge: null, dividendPerShare: null,
  auditor: "Test & Co", auditorQualification: null, relatedPartyShare: null,
  nimPct: null, gnpaPct: null, nnpaPct: null, creditCostPct: null, crarPct: null,
  casaPct: null, provisionCoveragePct: null, loanBook: null, deposits: null,
  costOfFundsPct: null, employeeCostPct: null, clientTopPct: null,
};

const gp = (
  fys: YearlyFinancials[],
  orderBook: OrderBookAnalysis | null,
  sectorMedian: number | null,
  p: Partial<CompanyProfile> = {},
  capexPipelineCr: number | null = null,
): GrowthPotentialResult => buildGrowthPotential(profile(p), fys, orderBook, sectorMedian, capexPipelineCr);

const f = (r: GrowthPotentialResult, key: string) => r.factors.find((x) => x.key === key)!;
const r1 = (x: number) => Math.round(x * 10) / 10;

describe("growth-potential: structure & the 0–100 contract", () => {
  test("thirteen factors in the documented order, each with score ≤ max", () => {
    const r = gp(compounder(), null, null);
    expect(r.factors.map((x) => x.key)).toEqual(FACTOR_KEYS);
    for (const x of r.factors) {
      expect(x.score).toBeLessThanOrEqual(x.max);
      expect(x.max).toBeGreaterThan(0);
      expect(x.why.length).toBeGreaterThan(10);
    }
  });

  test("aggregate max honours the documented 0–100 scale", () => {
    const r = gp(compounder(), null, null);
    expect(r.max).toBe(100);
    expect(r.total).toBeLessThanOrEqual(r.max);
    expect(r.total).toBeLessThanOrEqual(100);
  });

  test("management guidance is structurally DATA UNAVAILABLE and never fabricated", () => {
    const r = gp(compounder(), null, null);
    const g = f(r, "guidance");
    expect(g.score).toBe(0);
    expect(g.max).toBe(5);
    expect(g.basis).toBe("DATA UNAVAILABLE");
    expect(g.why).toContain("NOT part of this dataset");
    expect(r.unavailableFactors).toContain("Management guidance");
  });

  test("every measurable input maxed out still caps the total at exactly 100", () => {

    const rows = mk(7, (i) => {
      const revenue = Math.round(100 * Math.pow(1.15, i) * 100) / 100;
      return {
        revenue,
        eps: r1(revenue * 0.1),
        ebitda: r1(revenue * (i === 6 ? 0.25 : 0.2)),
        capex: r1(revenue * (i < 4 ? 0.08 : 0.12)),
        pat: r1(revenue * 0.1),
        equity: 100,
        totalDebt: 0,
      };
    });
    const r = gp(
      rows,
      ob({ orderBookGrowthPct: 20, obToRevenuePct: 300, recent12mValueCr: 30, revenueCr: 100, recent12mCount: 1 }),
      15,
      { moatScore: 10, sector: "Defence", industry: "Defence" },
      60,
    );
    expect(r.total).toBe(100);
    expect(r.max).toBe(100);
    expect(r.grade).toBe("Strong");
    expect(r.unavailableFactors).toEqual(["Management guidance"]);
  });

  test("factor maxima version-controlled in rule config sum to 110 (the documented config-layer over-allocation)", () => {

    const r = gp(compounder(), null, null);
    const sum = r.factors.reduce((s, x) => s + x.max, 0);
    const nonGuidance = r.factors.filter((x) => x.key !== "guidance").reduce((s, x) => s + x.max, 0);
    expect(nonGuidance).toBe(105);
    expect(sum).toBe(110);
  });

  test("factor 8b — the announced capex pipeline: absent ⇒ DATA UNAVAILABLE; 25%+ of revenue ⇒ full 5 points; the ratio scales linearly", () => {
    const rows = mk(7, () => ({ revenue: 100, eps: 10, ebitda: 20, pat: 10, equity: 100 }));

    const absent = gp(rows, null, null);
    expect(f(absent, "capex-pipeline").score).toBe(0);
    expect(f(absent, "capex-pipeline").basis).toBe("DATA UNAVAILABLE");
    expect(absent.unavailableFactors).toContain("Announced capex pipeline");

    const half = gp(rows, null, null, {}, 12.5);
    expect(f(half, "capex-pipeline").score).toBe(2.5);
    expect(f(half, "capex-pipeline").basis).toBe("ESTIMATE");
    expect(f(half, "capex-pipeline").why).toContain("12.5% of latest annual revenue");

    const full = gp(rows, null, null, {}, 25);
    expect(f(full, "capex-pipeline").score).toBe(5);

    expect(f(gp(rows, null, null, {}, 90), "capex-pipeline").score).toBe(5);

    for (const bad of [0, -5, Number.NaN]) {
      const r = gp(rows, null, null, {}, bad);
      expect(f(r, "capex-pipeline").score).toBe(0);
      expect(f(r, "capex-pipeline").basis).toBe("DATA UNAVAILABLE");
    }

    const noRev = mk(3, () => ({ eps: 10, pat: 10, equity: 100 }));
    expect(f(gp(noRev, null, null, {}, 50), "capex-pipeline").basis).toBe("DATA UNAVAILABLE");
  });
});

describe("growth-potential: historical revenue & EPS CAGR factors", () => {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const grow = (g: number) =>
    mk(4, (i) => ({
      revenue: r2(100 * Math.pow(1 + g / 100, i)),
      eps: r2(10 * Math.pow(1 + g / 100, i)),
    }));

  test("15% CAGR earns full 15 points on both factors (MEASURED)", () => {
    const rows = grow(15);
    const revCagr = Math.pow(rows[3].revenue! / rows[0].revenue!, 1 / 3) - 1;
    expect(revCagr * 100).toBeCloseTo(15, 2);
    const r = gp(rows, null, null);
    expect(f(r, "rev-cagr").score).toBe(15);
    expect(f(r, "rev-cagr").max).toBe(15);
    expect(f(r, "rev-cagr").basis).toBe("MEASURED");
    expect(f(r, "eps-cagr").score).toBe(15);
    expect(f(r, "eps-cagr").basis).toBe("MEASURED");
  });

  test("7.5% CAGR earns half the points (linear ramp to 15%)", () => {
    const rows = grow(7.5);
    const r = gp(rows, null, null);
    expect(f(r, "rev-cagr").score).toBe(7.5);
    expect(f(r, "eps-cagr").score).toBe(7.5);
    expect(f(r, "rev-cagr").why).toContain("7.5%/yr");
  });

  test("losses at the window start make EPS CAGR DATA UNAVAILABLE (never guessed)", () => {
    const rows = mk(4, (i) => ({
      revenue: r1(100 * Math.pow(1.15, i)),
      eps: i === 0 ? -10 : r1(10 * Math.pow(1.15, i)),
    }));
    const r = gp(rows, null, null);
    expect(f(r, "eps-cagr").score).toBe(0);
    expect(f(r, "eps-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Historical EPS CAGR");
  });

  test("gapped first-year revenue makes revenue CAGR DATA UNAVAILABLE", () => {
    const rows = mk(4, (i) => ({ revenue: i === 0 ? null : r1(110 * Math.pow(1.1, i - 1)) }));
    const r = gp(rows, null, null);
    expect(f(r, "rev-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Historical revenue CAGR");
  });

  test("fewer than 4 rows of history: both CAGRs unavailable", () => {
    const r = gp(mk(3, (i) => ({ revenue: 100 + i, eps: 1 })), null, null);
    expect(f(r, "rev-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(f(r, "eps-cagr").basis).toBe("DATA UNAVAILABLE");
  });
});

describe("growth-potential: order-book factors", () => {
  test("order-book growth 40% (full points at 20%) ⇒ 10 points MEASURED", () => {
    const r = gp(mk(4), ob({ orderBookGrowthPct: 40 }), null);
    expect(f(r, "ob-growth").score).toBe(10);
    expect(f(r, "ob-growth").basis).toBe("MEASURED");
    expect(f(r, "ob-growth").why).toContain("full points at 20%");
  });

  test("negative order-book growth scores 0 but stays MEASURED (documented)", () => {
    const r = gp(mk(4), ob({ orderBookGrowthPct: -10 }), null);
    expect(f(r, "ob-growth").score).toBe(0);
    expect(f(r, "ob-growth").basis).toBe("MEASURED");
    expect(f(r, "ob-growth").why).toContain("negative growth scores 0");
  });

  test("undisclosed order book ⇒ 0 points, DATA UNAVAILABLE, listed as a gap", () => {
    const r = gp(mk(4), ob({}), null);
    expect(f(r, "ob-growth").score).toBe(0);
    expect(f(r, "ob-growth").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Order-book growth");
    expect(r.unavailableFactors).toContain("Order book ÷ revenue");
  });

  test("order book ÷ revenue ramps linearly to 3× (full points)", () => {
    expect(f(gp(mk(4), ob({ obToRevenuePct: 300 }), null), "ob-rev").score).toBe(10);
    expect(f(gp(mk(4), ob({ obToRevenuePct: 150 }), null), "ob-rev").score).toBe(5);
    const r = gp(mk(4), ob({ obToRevenuePct: 150 }), null);
    expect(f(r, "ob-rev").basis).toBe("MEASURED");
    expect(f(r, "ob-rev").why).toContain("1.50× one year's revenue");
  });

  test("12-month order intake = 30% of revenue ⇒ full 10 points", () => {
    const r = gp(mk(4), ob({ recent12mValueCr: 30, revenueCr: 100, recent12mCount: 2 }), null);
    expect(f(r, "new-contracts").score).toBe(10);
    expect(f(r, "new-contracts").basis).toBe("MEASURED");
    expect(f(r, "new-contracts").evidence[0]).toContain("2 orders");
  });

  test("order book without its own revenue falls back to the latest filed revenue", () => {
    const rows = mk(4, (i) => ({ revenue: r1(100 * Math.pow(1.15, i)) }));
    const r = gp(rows, ob({ recent12mValueCr: 50, recent12mCount: 1 }), null);
    expect(f(r, "new-contracts").score).toBe(10);
    expect(f(r, "new-contracts").why).toContain("32.9% of annual revenue");
  });

  test("no announcements recorded ⇒ DATA UNAVAILABLE, absence ≠ bad", () => {
    const r = gp(mk(4), null, null);
    expect(f(r, "new-contracts").score).toBe(0);
    expect(f(r, "new-contracts").basis).toBe("DATA UNAVAILABLE");
    expect(f(r, "new-contracts").why).toContain("absence of announcements ≠ absence of growth");
  });
});

describe("growth-potential: capacity expansion (capex trend, ESTIMATE)", () => {
  const capexRows = (recent: number, prior: number) =>
    mk(7, (i) => ({ revenue: 100, capex: i >= 4 ? recent : prior, ebitda: null }));

  test("heavy capex (12% of revenue) expanding from 8% ⇒ full 10 points, ESTIMATE basis", () => {
    const r = gp(capexRows(12, 8), null, null);
    expect(f(r, "capacity").score).toBe(10);
    expect(f(r, "capacity").basis).toBe("ESTIMATE");
    expect(f(r, "capacity").why).toContain("12.0% of revenue over the last 3 years vs 8.0%");
    expect(f(r, "capacity").why).toContain("an expanding investment phase");
  });

  test("harvested phase (5% vs 10%) ⇒ intensity 0.4167 × 0.6 + direction 0.25 × 0.4 = 3.5 points", () => {
    const r = gp(capexRows(5, 10), null, null);
    const expected = r1((Math.min(1, 0.05 / 0.12) * 0.6 + 0.25 * 0.4) * 10);
    expect(expected).toBe(3.5);
    expect(f(r, "capacity").score).toBe(3.5);
    expect(f(r, "capacity").why).toContain("a harvested/mature phase");
  });

  test("steady heavy reinvestment (12% vs 10%) ⇒ 8.4 points", () => {
    const r = gp(capexRows(12, 10), null, null);
    expect(f(r, "capacity").score).toBe(8.4);
    expect(f(r, "capacity").why).toContain("steady reinvestment");
  });

  test("no prior window (2 rows) ⇒ neutral direction 0.5 ⇒ 8 points", () => {
    const r = gp(mk(2, () => ({ revenue: 100, capex: 12 })), null, null);
    expect(f(r, "capacity").score).toBe(8);
  });

  test("capex undisclosed ⇒ DATA UNAVAILABLE", () => {
    const r = gp(mk(4, () => ({ revenue: 100 })), null, null);
    expect(f(r, "capacity").score).toBe(0);
    expect(f(r, "capacity").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Capacity expansion (capex trend)");
  });

  test("a single capex row is too short to read a trend ⇒ DATA UNAVAILABLE", () => {
    const r = gp(mk(1, () => ({ revenue: 100, capex: 12 })), null, null);
    expect(f(r, "capacity").basis).toBe("DATA UNAVAILABLE");
  });
});

describe("growth-potential: industry, moat, margin, debt & government factors", () => {
  test("sector median CAGR ramps to 15%/yr for full points", () => {
    expect(f(gp(mk(4), null, 15), "industry").score).toBe(10);
    expect(f(gp(mk(4), null, 7.5), "industry").score).toBe(5);
    const r = gp(mk(4), null, 12);
    expect(f(r, "industry").basis).toBe("MEASURED");
    expect(f(r, "industry").why).toContain("12.0%/yr");
    expect(r.unavailableFactors).not.toContain("Industry growth (sector median)");
  });

  test("sector median unavailable ⇒ factor not scored", () => {
    const r = gp(mk(4), null, null);
    expect(f(r, "industry").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Industry growth (sector median)");
  });

  test("market opportunity = moat/10 × 5, labelled QUALITATIVE INPUT", () => {
    const r = gp(mk(4), null, null);
    expect(f(r, "opportunity").score).toBe(3);
    expect(f(r, "opportunity").basis).toBe("QUALITATIVE INPUT");
    expect(f(r, "opportunity").why).toContain("Moat score 6/10");
    const r10 = gp(mk(4), null, null, { moatScore: 10 });
    expect(f(r10, "opportunity").score).toBe(5);
  });

  const marginRows = (latest: number, prior: number) =>
    mk(5, (i) => ({ revenue: 100, ebitda: i === 4 ? latest : prior }));

  test("margin ratio ≥ 1.15× of the 5Y average ⇒ full 5 points", () => {
    const r = gp(marginRows(25, 20), null, null);

    expect(f(r, "margin").score).toBe(5);
    expect(f(r, "margin").basis).toBe("MEASURED");
    expect(f(r, "margin").evidence).toContain("5Y avg: 21.0%");
  });

  test("margin at the 5Y average ⇒ half credit (ratio 1.0 ⇒ 0.5)", () => {
    const r = gp(marginRows(20, 20), null, null);
    expect(f(r, "margin").score).toBe(2.5);
  });

  test("compressed margins (ratio ≤ 0.85) ⇒ 0 points but MEASURED", () => {
    const r = gp(marginRows(15, 20), null, null);
    expect(f(r, "margin").score).toBe(0);
    expect(f(r, "margin").basis).toBe("MEASURED");
    expect(f(r, "margin").why).toContain("compressing");
  });

  test("latest EBITDA missing ⇒ margin factor DATA UNAVAILABLE", () => {
    const r = gp(mk(5, (i) => ({ revenue: 100, ebitda: i === 4 ? null : 20 })), null, null);
    expect(f(r, "margin").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Margin potential");
  });

  test("debt capacity: D/E 0 ⇒ 5, 0.5 ⇒ 2.5, ≥ 1 ⇒ 0 (MEASURED)", () => {
    const rows = (debt: number) => mk(4, () => ({ revenue: 100, equity: 100, totalDebt: debt }));
    expect(f(gp(rows(0), null, null), "debt-capacity").score).toBe(5);
    expect(f(gp(rows(50), null, null), "debt-capacity").score).toBe(2.5);
    expect(f(gp(rows(200), null, null), "debt-capacity").score).toBe(0);
    expect(f(gp(rows(0), null, null), "debt-capacity").evidence).toContain("D/E: 0.00×");
  });

  test("debt capacity for a financial company: neutral half credit, QUALITATIVE INPUT", () => {
    const r = gp(mk(4, () => ({ revenue: 100, equity: 100, totalDebt: 500 })), null, null, { companyType: "financial" });
    const d = f(r, "debt-capacity");
    expect(d.score).toBe(2.5);
    expect(d.basis).toBe("QUALITATIVE INPUT");
    expect(d.evidence).toContain("lender: D/E is not a headroom metric");
    expect(d.why).toContain("balance-sheet leverage is the business model");
  });

  test("leverage not computable (no equity) ⇒ DATA UNAVAILABLE", () => {
    const r = gp(mk(4, () => ({ revenue: 100, totalDebt: 20 })), null, null);
    expect(f(r, "debt-capacity").basis).toBe("DATA UNAVAILABLE");
  });

  test("government-linked sectors earn the full 5 points (case-insensitive)", () => {
    expect(f(gp([], null, null, { sector: "Defence" }), "govt").score).toBe(5);
    expect(f(gp([], null, null, { sector: "DEFENCE" }), "govt").score).toBe(5);
    expect(f(gp([], null, null, { sector: "Utilities", industry: "Power" }), "govt").score).toBe(5);
    expect(f(gp([], null, null, { sector: "Energy", industry: "Oil & Gas" }), "govt").score).toBe(5);
    expect(f(gp([], null, null, { sector: "PSU" }), "govt").score).toBe(5);
  });

  test("plain IT sector gets no government-spending credit", () => {
    const r = gp([], null, null);
    expect(f(r, "govt").score).toBe(0);
    expect(f(r, "govt").basis).toBe("QUALITATIVE INPUT");
    expect(f(r, "govt").why).toContain("not primarily government-capex driven");
  });

  test("lexical note: substring matching means 'Railway Equipment' does NOT match 'Railways'", () => {

    const r = gp([], null, null, { sector: "Industrials", industry: "Railway Equipment" });
    expect(f(r, "govt").score).toBe(0);
  });
});

describe("growth-potential: fixture companies", () => {
  test("quality compounder: 46/100 (Moderate) with independently computed factor scores", () => {
    const rows = compounder();
    const last = rows[rows.length - 1];
    const first = rows[0];

    const revCagr = (Math.pow(last.revenue! / first.revenue!, 1 / 10) - 1) * 100;
    const epsCagr = (Math.pow(last.eps! / first.eps!, 1 / 10) - 1) * 100;
    const capexRatio = (fs: YearlyFinancials[]) =>
      fs.map((x) => x.capex! / x.revenue!).reduce((s, x) => s + x, 0) / fs.length;
    const recent = capexRatio(rows.slice(-3));
    const prior = capexRatio(rows.slice(-7, -3));
    const intensity = Math.min(1, recent / 0.12);
    const direction = recent > prior * 1.25 ? 1 : recent < prior * 0.75 ? 0.25 : 0.6;
    const de = last.totalDebt! / last.equity!;
    const expected = {
      rev: r1(Math.min(1, Math.max(revCagr, 0) / 15) * 15),
      eps: r1(Math.min(1, Math.max(epsCagr, 0) / 15) * 15),
      capacity: r1((intensity * 0.6 + direction * 0.4) * 10),
      opportunity: r1((6 / 10) * 5),
      margin: r1(Math.max(0, Math.min(1, (1 - 0.85) / 0.3)) * 5),
      debt: r1(Math.max(0, Math.min(1, 1 - de)) * 5),
    };
    expect(expected.rev).toBe(15);
    expect(expected.eps).toBe(15);
    expect(expected.capacity).toBe(5.3);
    expect(expected.debt).toBe(4.7);

    const r = buildGrowthPotential(compounderProfile(), rows, null, null);
    expect(f(r, "rev-cagr").score).toBe(expected.rev);
    expect(f(r, "eps-cagr").score).toBe(expected.eps);
    expect(f(r, "capacity").score).toBe(expected.capacity);
    expect(f(r, "opportunity").score).toBe(expected.opportunity);
    expect(f(r, "margin").score).toBe(expected.margin);
    expect(f(r, "debt-capacity").score).toBe(expected.debt);
    expect(f(r, "capacity").basis).toBe("ESTIMATE");

    const sum = expected.rev + expected.eps + expected.capacity + expected.opportunity + expected.margin + expected.debt;
    expect(r.total).toBe(Math.round(sum));
    expect(r.total).toBe(46);
    expect(r.grade).toBe("Moderate");
  });

  test("compounder summary names the strongest factors and the honest gaps", () => {
    const r = buildGrowthPotential(compounderProfile(), compounder(), null, null);
    expect(r.summary).toContain("Growth potential 46/100 (Moderate)");
    expect(r.summary).toContain("Strongest factors: Historical revenue CAGR & Historical EPS CAGR");
    expect(r.summary).toContain("6 of 13 factors could not be measured");
    expect(r.summary).toContain("the score is honest, not conservative-guesswork");
    expect(r.note).toContain("not a forecast");

    expect(r.summary).not.toContain("All factors were measurable");
  });

  test("bank: debt-capacity gets neutral half credit; EBITDA/CFO factors honestly unavailable", () => {
    const rows = bankYears();
    const last = rows[rows.length - 1];
    const first = rows[0];
    const revCagr = (Math.pow(last.revenue! / first.revenue!, 1 / 10) - 1) * 100;
    const r = buildGrowthPotential(bankProfile(), rows, null, 12);
    expect(f(r, "rev-cagr").score).toBe(r1(Math.min(1, revCagr / 15) * 15));
    expect(f(r, "rev-cagr").score).toBe(14.4);
    expect(f(r, "eps-cagr").score).toBe(14.4);
    expect(f(r, "industry").score).toBe(8);
    expect(f(r, "debt-capacity").score).toBe(2.5);
    expect(f(r, "capacity").basis).toBe("DATA UNAVAILABLE");
    expect(f(r, "margin").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Margin potential");
    expect(r.total).toBe(42);
  });

  test("gapperYears: scattered nulls never fabricate scores", () => {

    const rows = gapperYears();
    const r = buildGrowthPotential(profile({ id: "gapper" }), rows, null, null);

    expect(Math.pow(rows[4].revenue! / rows[0].revenue!, 1 / 4) * 100 - 100).toBeCloseTo(14.19, 1);
    expect(f(r, "rev-cagr").score).toBe(14.2);
    expect(f(r, "rev-cagr").basis).toBe("MEASURED");

    expect(f(r, "eps-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Historical EPS CAGR");

    expect(f(r, "capacity").basis).toBe("DATA UNAVAILABLE");
    expect(f(r, "margin").basis).toBe("DATA UNAVAILABLE");

    expect(f(r, "debt-capacity").score).toBe(4);
    expect(f(r, "debt-capacity").basis).toBe("MEASURED");
    expect(r.total).toBe(21);
    expect(r.grade).toBe("Limited");
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.unavailableFactors).toContain("Management guidance");
  });
});

describe("growth-potential: grade thresholds", () => {
  const g4 = (epsFirst: number) =>
    mk(4, (i) => ({
      revenue: r1(100 * Math.pow(1.15, i)),
      eps: r1(epsFirst * Math.pow(1.15, i)),
    }));

  test("0 ⇒ Poor; 10 ⇒ Poor (below 15)", () => {
    expect(gp([], null, null, { moatScore: 0 }).total).toBe(0);
    expect(gp([], null, null, { moatScore: 0 }).grade).toBe("Poor");
    expect(gp([], null, null, { moatScore: 10, sector: "Defence" }).total).toBe(10);
    expect(gp([], null, null, { moatScore: 10, sector: "Defence" }).grade).toBe("Poor");
  });

  test("exactly 15 ⇒ Limited (moat 10 + Defence + sector median 7.5)", () => {
    const r = gp([], null, 7.5, { moatScore: 10, sector: "Defence" });
    expect(r.total).toBe(15);
    expect(r.grade).toBe("Limited");
  });

  test("exactly 35 ⇒ Moderate (unusable EPS history ⇒ 0, not fabricated)", () => {
    const rows = g4(-10);
    const r = gp(rows, null, 15, { moatScore: 10, sector: "Defence" });
    expect(f(r, "eps-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(r.total).toBe(35);
    expect(r.grade).toBe("Moderate");
  });

  test("exactly 55 ⇒ Solid", () => {
    const rows = mk(4, (i) => ({
      revenue: r1(100 * Math.pow(1.15, i)),
      eps: r1(10 * Math.pow(1.15, i)),
      equity: 100,
      totalDebt: 0,
    }));
    const r = gp(rows, null, 15, { moatScore: 10, sector: "Defence" });
    expect(r.total).toBe(55);
    expect(r.grade).toBe("Solid");
  });

  test("exactly 75 ⇒ Strong (order-book factors complete the climb)", () => {
    const rows = mk(4, (i) => ({
      revenue: r1(100 * Math.pow(1.15, i)),
      eps: r1(10 * Math.pow(1.15, i)),
      equity: 100,
      totalDebt: 0,
    }));
    const r = gp(rows, ob({ orderBookGrowthPct: 20, obToRevenuePct: 300 }), 15, { moatScore: 10, sector: "Defence" });
    expect(r.total).toBe(75);
    expect(r.grade).toBe("Strong");
  });
});

describe("growth-potential: hostile inputs never crash", () => {
  test("empty financials: only qualitative factors survive, total ≥ 0", () => {
    const r = gp([], null, null);
    expect(r.factors).toHaveLength(13);
    expect(r.total).toBe(3);
    expect(r.grade).toBe("Poor");
    expect(r.unavailableFactors).toHaveLength(11);
    expect(r.unavailableFactors).toContain("Debt capacity (funding headroom)");
    expect(r.unavailableFactors).toContain("Announced capex pipeline");
    expect(r.summary).toContain("11 of 13");
    expect(r.summary).toContain("the score is honest");
  });

  test("all-null rows: no crash, no fabricated scores", () => {
    const r = gp(mk(5), null, null);
    expect(r.factors).toHaveLength(13);
    expect(f(r, "rev-cagr").basis).toBe("DATA UNAVAILABLE");
    expect(f(r, "debt-capacity").basis).toBe("DATA UNAVAILABLE");
    expect(r.total).toBe(3);
  });

  test("null order book and null sector median are the documented no-data paths", () => {
    const r = gp(mk(4), null, null);
    expect(r.unavailableFactors).toContain("Order-book growth");
    expect(r.unavailableFactors).toContain("Order book ÷ revenue");
    expect(r.unavailableFactors).toContain("New contracts (12-mo announcements)");
    expect(r.unavailableFactors).toContain("Industry growth (sector median)");
    expect(r.unavailableFactors).toContain("Management guidance");
  });

  test("topDrivers are the two highest score/max factors", () => {
    const rows = mk(4, (i) => ({
      revenue: r1(100 * Math.pow(1.15, i)),
      eps: r1(10 * Math.pow(1.15, i)),
      equity: 100,
      totalDebt: 0,
    }));
    const r = gp(rows, null, null);

    expect(r.summary).toContain("Strongest factors: Historical revenue CAGR & Historical EPS CAGR");
  });
});

describe("growth-potential: factor 12 — management guidance (B3-c)", () => {
  const GUIDANCE_SUMMARY =
    "AI deep-research 2026-10-03: management guided to mid-teens revenue growth on the earnings call";

  test("no guidance fields → EXACTLY the old behaviour (deep-equal identity)", () => {
    const r1 = gp(compounder(), null, null);
    const r2 = gp(compounder(), null, null, {
      guidanceDirection: null, guidanceGrowthPct: null, guidanceSummary: null,
    });
    expect(r2).toEqual(r1);
    const g = f(r1, "guidance");
    expect(g.score).toBe(0);
    expect(g.basis).toBe("DATA UNAVAILABLE");
    expect(r1.unavailableFactors).toContain("Management guidance");
  });

  test("an invalid direction string ('upbeat') is treated as NO guidance (whitelist)", () => {
    const r = gp(compounder(), null, null, { guidanceDirection: "upbeat", guidanceGrowthPct: 20 });
    const g = f(r, "guidance");
    expect(g.score).toBe(0);
    expect(g.basis).toBe("DATA UNAVAILABLE");
    expect(r.unavailableFactors).toContain("Management guidance");
  });

  test("positive + stated 15% → the industry ramp at full credit → 5/5, QUALITATIVE INPUT, AI-EXTRACTED caveat + summary snippet", () => {
    const r = gp(compounder(), null, null, {
      guidanceDirection: "positive", guidanceGrowthPct: 15, guidanceSummary: GUIDANCE_SUMMARY,
    });
    const g = f(r, "guidance");
    expect(g.score).toBe(5);
    expect(g.max).toBe(5);
    expect(g.basis).toBe("QUALITATIVE INPUT");
    expect(g.why).toContain("AI-EXTRACTED");
    expect(g.why).toContain("management's stated outlook is a promise, not data");
    expect(g.why).toContain("mid-teens revenue growth");
    expect(g.why).not.toContain("AI deep-research 2026-10-03");
    expect(g.evidence).toContain("AI-extracted: positive");
    expect(g.evidence.join(" ")).toContain("15.0%");
    expect(r.unavailableFactors).not.toContain("Management guidance");
  });

  test("positive + stated 7.5% → half the ramp → 2.5/5", () => {
    const r = gp(compounder(), null, null, { guidanceDirection: "positive", guidanceGrowthPct: 7.5 });
    const g = f(r, "guidance");
    expect(g.score).toBe(2.5);
    expect(g.basis).toBe("QUALITATIVE INPUT");
  });

  test("positive WITHOUT a stated number → fixed direction-only 3/5 (never a ramp without a figure)", () => {
    const r = gp(compounder(), null, null, { guidanceDirection: "positive", guidanceSummary: GUIDANCE_SUMMARY });
    const g = f(r, "guidance");
    expect(g.score).toBe(3);
    expect(g.why).toContain("without stating a number");
    expect(g.evidence).toContain("no stated growth %");
    expect(r.unavailableFactors).not.toContain("Management guidance");
  });

  test("neutral → a real 1/5 on evidence (not 'no data')", () => {
    const r = gp(compounder(), null, null, { guidanceDirection: "neutral", guidanceSummary: GUIDANCE_SUMMARY });
    const g = f(r, "guidance");
    expect(g.score).toBe(1);
    expect(g.basis).toBe("QUALITATIVE INPUT");
    expect(g.why).toContain("NEUTRAL");
    expect(r.unavailableFactors).not.toContain("Management guidance");
  });

  test("negative → a REAL 0/5 with evidence — NOT 'unavailable', NOT listed in unavailableFactors", () => {
    const r = gp(compounder(), null, null, {
      guidanceDirection: "negative",
      guidanceSummary: "AI deep-research 2026-10-03: management warned of demand headwinds and margin pressure next year",
    });
    const g = f(r, "guidance");
    expect(g.score).toBe(0);
    expect(g.max).toBe(5);
    expect(g.basis).toBe("QUALITATIVE INPUT");
    expect(g.why).toContain("NEGATIVE");
    expect(g.why).toContain("real 0/5 on evidence");
    expect(g.why).toContain("demand headwinds");
    expect(r.unavailableFactors).not.toContain("Management guidance");
  });

  test("the clamp stays truthful: all measurable factors maxed + 5/5 guidance still caps at total 100", () => {
    const rows = mk(7, (i) => {
      const revenue = Math.round(100 * Math.pow(1.15, i) * 100) / 100;
      return {
        revenue,
        eps: r1(revenue * 0.1),
        ebitda: r1(revenue * (i === 6 ? 0.25 : 0.2)),
        capex: r1(revenue * (i < 4 ? 0.08 : 0.12)),
        pat: r1(revenue * 0.1),
        equity: 100,
        totalDebt: 0,
      };
    });
    const r = gp(
      rows,
      ob({ orderBookGrowthPct: 20, obToRevenuePct: 300, recent12mValueCr: 30, revenueCr: 100, recent12mCount: 1 }),
      15,
      { moatScore: 10, sector: "Defence", industry: "Defence", guidanceDirection: "positive", guidanceGrowthPct: 15, guidanceSummary: GUIDANCE_SUMMARY },
      60,
    );

    expect(r.total).toBe(100);
    expect(r.max).toBe(100);
    expect(r.unavailableFactors).toEqual([]);
    expect(f(r, "guidance").score).toBe(5);
  });

  test("a non-finite stated growth number is ignored (direction-only scoring)", () => {
    const r = gp(compounder(), null, null, { guidanceDirection: "positive", guidanceGrowthPct: Number.NaN });
    const g = f(r, "guidance");
    expect(g.score).toBe(3);
  });
});
