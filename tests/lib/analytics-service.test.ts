import { describe, expect, mock, test } from "bun:test";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const { toFinancials } = (await import(
  require.resolve("@/lib/analytics-service") + "?iso=analytics-mapper-test"
)) as typeof import("../../src/lib/analytics-service");

const RAW_FULL: Record<string, unknown> = {
  fiscalYear: "FY2026",
  year: 2026,
  revenue: 4603,
  ebitda: 701,
  ebit: 227,
  pat: 231,
  eps: 33.86,
  cfo: 602,
  capex: 268,
  fcf: 334,
  equity: 7435,
  totalDebt: 4921,
  cash: 149,
  shares: 6.83,
  receivables: 940,
  inventory: 855,
  goodwill: 0,
  currentAssets: 2371,
  currentLiabilities: 2448,
  totalAssets: 13300,
  grossProfit: 1690,
  promoterHolding: 54.14,
  promoterPledge: 0,
  dividendPerShare: 5,
  auditor: "S R B C & Co LLP",
  auditorQualification: null,
  relatedPartyShare: null,
  histPe: 27.2,
  histPb: 4.1,

  nimPct: null,
  gnpaPct: null,
  nnpaPct: null,
  creditCostPct: null,
  crarPct: null,
  casaPct: null,
  provisionCoveragePct: null,
  loanBook: null,
  deposits: null,
  costOfFundsPct: null,
  employeeCostPct: 7.8,
  clientTopPct: null,

  depreciation: 474,
  fixedAssets: 6399,
  grossBlock: 8932,
  accumulatedDepreciation: 2533,
  totalLiabilities: 13300,
  otherCostPct: null,
  materialCostPct: 59,
  manufacturingCostPct: null,
  tradePayables: 1841,
  shortTermDebt: 2733,
  longTermDebt: 2188,

  cwip: 531,
};

describe("toFinancials — the Part-5 schedule columns (the 2026-11-07 audit fix)", () => {
  test("every Part-5 column now maps from the raw Prisma row (the drop is cured)", () => {
    const f = toFinancials(RAW_FULL);
    expect(f.depreciation).toBe(474);
    expect(f.fixedAssets).toBe(6399);
    expect(f.grossBlock).toBe(8932);
    expect(f.accumulatedDepreciation).toBe(2533);
    expect(f.totalLiabilities).toBe(13300);
    expect(f.otherCostPct).toBeNull();
    expect(f.materialCostPct).toBe(59);
    expect(f.manufacturingCostPct).toBeNull();
    expect(f.tradePayables).toBe(1841);
    expect(f.shortTermDebt).toBe(2733);
    expect(f.longTermDebt).toBe(2188);
    expect(f.cwip).toBe(531);
  });

  test("null-honesty: an absent Part-5 cell maps to null, never 0 and never undefined", () => {
    const f = toFinancials({
      fiscalYear: "FY2026",
      year: 2026,

    });
    expect(f.depreciation).toBeNull();
    expect(f.fixedAssets).toBeNull();
    expect(f.grossBlock).toBeNull();
    expect(f.accumulatedDepreciation).toBeNull();
    expect(f.totalLiabilities).toBeNull();
    expect(f.otherCostPct).toBeNull();
    expect(f.materialCostPct).toBeNull();
    expect(f.manufacturingCostPct).toBeNull();
    expect(f.tradePayables).toBeNull();
    expect(f.shortTermDebt).toBeNull();
    expect(f.longTermDebt).toBeNull();
    expect(f.cwip).toBeNull();
  });

  test("type discipline: a string-typed cell (a mis-serialized row) maps to null, never NaN", () => {
    const f = toFinancials({
      fiscalYear: "FY2026",
      year: 2026,
      depreciation: "474",
      fixedAssets: true,
      totalLiabilities: null,
    });
    expect(f.depreciation).toBeNull();
    expect(f.fixedAssets).toBeNull();
    expect(f.totalLiabilities).toBeNull();
  });

  test("the core + sector-aware columns still map unchanged (no regression)", () => {
    const f = toFinancials(RAW_FULL);
    expect(f.fiscalYear).toBe("FY2026");
    expect(f.year).toBe(2026);
    expect(f.revenue).toBe(4603);
    expect(f.pat).toBe(231);
    expect(f.equity).toBe(7435);
    expect(f.totalDebt).toBe(4921);
    expect(f.promoterHolding).toBe(54.14);
    expect(f.auditor).toBe("S R B C & Co LLP");
    expect(f.histPe).toBe(27.2);
    expect(f.employeeCostPct).toBe(7.8);
    expect(f.clientTopPct).toBeNull();
  });
});
