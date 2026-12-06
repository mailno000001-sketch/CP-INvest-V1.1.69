import { describe, expect, test } from "bun:test";
import { mapScreenerToFinancials, mergeWithSeed, deriveGrossProfitCr } from "../../src/lib/market-data/live-fundamentals";
import { parseSchedulesPayload, type ScreenerData, type ScreenerSchedules, type TableData } from "../../src/lib/market-data/screener";
import type { YearlyFinancials } from "../../src/lib/engine/types";
import { fy } from "../engine/fixtures";

const emptyTable: TableData = { headers: [], rows: [] };

function table(headers: string[], rows: [string, ...(number | null)[]][]): TableData {
  return { headers, rows: rows.map(([label, ...values]) => ({ label, values })) };
}

function industrialPage(): ScreenerData {
  return {
    ticker: "CMPND",
    name: "Compounder Industries Ltd",
    url: "https://screener.in/company/CMPND/",
    variant: "consolidated",
    companyId: 3365,
    about: "Industrial widget maker",
    website: "https://cmpnd.example",
    nseCode: "CMPND",
    bseCode: "543210",
    ratios: {
      marketCapCr: 5520, currentPrice: 552, high52: 610, low52: 300,
      stockPE: 30, bookValue: 71, dividendYieldPct: 0.83, rocePct: 33, roePct: 26, faceValue: 1,
    },
    quarterly: emptyTable,
    profitLoss: table(
      ["Mar 2024", "Mar 2025", "TTM"],
      [
        ["Sales", 1000, 1200, 1300],
        ["Expenses", 800, 960, 1040],
        ["Operating Profit", 200, 240, 260],
        ["OPM %", 20, 20, 20],
        ["Other Income", 10, 10, 10],
        ["Interest", 20, 20, 20],
        ["Depreciation", 40, 48, 52],
        ["Profit before tax", 190, 230, 250],
        ["Tax %", 20, 20, 20],
        ["Net Profit", 152, 184, 200],
        ["EPS in Rs", 15.2, 18.4, 20],
        ["Dividend Payout %", 20, 25, 25],
      ],
    ),
    balanceSheet: table(
      ["Mar 2023", "Mar 2024", "Mar 2025"],
      [
        ["Equity Capital", 10, 10, 10],
        ["Reserves", 390, 540, 700],
        ["Borrowings", 100, 90, 80],
        ["Other Liabilities", 60, 80, 90],
        ["Total Liabilities", 560, 710, 870],
        ["Fixed Assets", 300, 320, 350],
        ["CWIP", 0, 30, 0],
        ["Total Assets", 560, 720, 880],
      ],
    ),
    cashFlow: table(
      ["Mar 2024", "Mar 2025"],
      [
        ["Cash from Operating Activity", 180, 220],
        ["Free Cash Flow", 100, 140],
        ["Cash from Investing Activity", -80, -80],
      ],
    ),
    ratiosTable: table(
      ["Mar 2024", "Mar 2025"],
      [
        ["Debtor Days", 60, 60],
        ["ROCE %", 33, 33],
        ["ROE %", 26, 26],
      ],
    ),
    shareholding: {
      periods: ["Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025", "Jun 2025"],
      promoter: [50, 50, 51, 52, 52],
      fii: [20, 20, 20, 20, 20],
      dii: [10, 10, 10, 10, 10],
      publicPct: [20, 20, 19, 18, 18],
      government: [0, 0, 0, 0, 0],
    },
    peers: [],
    documents: [],
    fetchedAt: "2026-03-01T00:00:00.000Z",
  };
}

function bankPage(): ScreenerData {
  const base = industrialPage();
  return {
    ...base,
    ticker: "BNKSY",
    profitLoss: table(
      ["Mar 2024", "Mar 2025"],
      [
        ["Revenue", 500, 600],
        ["Interest", 300, 340],
        ["Expenses", 130, 150],
        ["Financing Profit", 200, 240],
        ["Other Income", 10, 12],
        ["Depreciation", 5, 6],
        ["Profit before tax", 130, 155],
        ["Tax %", 23, 23],
        ["Net Profit", 100, 120],
        ["EPS in Rs", 10, 12],
      ],
    ),
    balanceSheet: table(
      ["Mar 2023", "Mar 2024", "Mar 2025"],
      [
        ["Equity Capital", 10, 10, 10],
        ["Reserves", 390, 490, 600],
        ["Deposits", 8000, 9000, 10000],
        ["Borrowing", 500, 600, 700],
        ["Total Assets", 9400, 11000, 13000],
      ],
    ),
    cashFlow: emptyTable,
    ratiosTable: table(
      ["Mar 2024", "Mar 2025"],
      [["ROE %", 18, 18]],
    ),
    shareholding: null,
  };
}

describe("mapScreenerToFinancials — industrial page", () => {
  const res = mapScreenerToFinancials(industrialPage());
  const fy2025 = res.financials.find((f) => f.year === 2025)!;
  const fy2024 = res.financials.find((f) => f.year === 2024)!;
  const fy2023 = res.financials.find((f) => f.year === 2023)!;

  test("annual years from every table, ascending; TTM column EXCLUDED", () => {
    expect(res.financials.map((f) => f.year)).toEqual([2023, 2024, 2025]);
    expect(res.financials.map((f) => f.fiscalYear)).toEqual(["FY2023", "FY2024", "FY2025"]);

    for (const f of res.financials) expect(f.revenue).not.toBe(1300);
  });
  test("not bank-like; meta fields honest", () => {
    expect(res.bankLike).toBe(false);
    expect(res.firstLiveYear).toBe(2023);
    expect(res.latestFy).toBe("FY2025");
  });
  test("income statement passes through; ebitda = OP + Dep identity", () => {
    expect(fy2025.revenue).toBe(1200);
    expect(fy2025.ebit).toBe(240);
    expect(fy2025.ebitda).toBe(240 + 48);
    expect(fy2025.otherIncome).toBe(10);
    expect(fy2025.interestExpense).toBe(20);
    expect(fy2024.ebitda).toBe(200 + 40);
  });
  test("tax = PBT − Net Profit (screener's Tax % row is a RATE, never read as ₹)", () => {
    expect(fy2025.tax).toBe(230 - 184);
    expect(fy2024.tax).toBe(190 - 152);
  });
  test("capex = CFO − Free Cash Flow", () => {
    expect(fy2025.capex).toBe(220 - 140);
    expect(fy2024.capex).toBe(180 - 100);
  });
  test("fcf prefers the screener row; falls back to CFO − capex only when absent", () => {
    expect(fy2025.fcf).toBe(140);
  });
  test("shares = PAT / EPS", () => {
    expect(fy2025.shares).toBeCloseTo(184 / 18.4, 6);
    expect(fy2024.shares).toBeCloseTo(152 / 15.2, 6);
  });
  test("DPS = payout% × EPS / 100", () => {
    expect(fy2025.dividendPerShare).toBeCloseTo((25 / 100) * 18.4, 6);
    expect(fy2024.dividendPerShare).toBeCloseTo((20 / 100) * 15.2, 6);
  });
  test("equity = Equity Capital + Reserves; debt = Borrowings", () => {
    expect(fy2025.equity).toBe(10 + 700);
    expect(fy2025.totalDebt).toBe(80);
    expect(fy2023.equity).toBe(10 + 390);
  });
  test("receivables = Debtor Days × revenue / 365 (DSO identity)", () => {
    expect(fy2025.receivables).toBeCloseTo((60 / 365) * 1200, 4);
    expect(fy2024.receivables).toBeCloseTo((60 / 365) * 1000, 4);
    expect(fy2023.receivables).toBeNull();
  });
  test("BS-only year: P&L/CF fields stay null — never guessed", () => {
    expect(fy2023.revenue).toBeNull();
    expect(fy2023.pat).toBeNull();
    expect(fy2023.cfo).toBeNull();
    expect(fy2023.capex).toBeNull();
    expect(fy2023.totalAssets).toBe(560);
  });
  test("historical multiples from FY-end prices (histPe / histPb)", () => {
    const withPrices = mapScreenerToFinancials(industrialPage(), {
      fyEndPrice: (y) => (y === 2025 ? 552 : y === 2024 ? 460 : null),
    });
    const f25 = withPrices.financials.find((f) => f.year === 2025)!;
    const f24 = withPrices.financials.find((f) => f.year === 2024)!;
    expect(f25.histPe).toBeCloseTo(552 / 18.4, 4);
    expect(f25.histPb).toBeCloseTo(552 / (710 / 10), 4);
    expect(f24.histPe).toBeCloseTo(460 / 15.2, 4);
    expect(withPrices.financials.find((f) => f.year === 2023)!.histPe).toBeNull();
  });
  test("latestCashCr applies to the LATEST FY only", () => {
    const withCash = mapScreenerToFinancials(industrialPage(), { latestCashCr: 50 });
    expect(withCash.financials.find((f) => f.year === 2025)!.cash).toBe(50);
    expect(withCash.financials.find((f) => f.year === 2024)!.cash).toBeNull();
    expect(withCash.financials.find((f) => f.year === 2023)!.cash).toBeNull();
  });
  test("promoter holding from the March quarter of each FY", () => {
    expect(fy2025.promoterHolding).toBe(52);
    expect(fy2024.promoterHolding).toBeNull();
  });
  test("undisclosed engine fields stay null (no fabrication)", () => {
    for (const f of res.financials) {
      expect(f.inventory).toBeNull();
      expect(f.goodwill).toBeNull();
      expect(f.currentAssets).toBeNull();
      expect(f.auditor).toBeNull();
      expect(f.promoterPledge).toBeNull();
      expect(f.nimPct).toBeNull();
      expect(f.gnpaPct).toBeNull();

      expect(f.grossProfit).toBeNull();
    }
  });
  test("notes document every derivation performed", () => {
    expect(res.notes.join(" ")).toContain("TTM columns excluded");
    expect(res.notes.join(" ")).toContain("capex");
  });
});

describe("mapScreenerToFinancials — lender page", () => {
  const res = mapScreenerToFinancials(bankPage());
  const fy2025 = res.financials.find((f) => f.year === 2025)!;

  test("bank-like detection: Financing Profit P&L and Deposits on the BS", () => {
    expect(res.bankLike).toBe(true);
    expect(res.notes.join(" ")).toContain("Lender");
  });
  test("EBITDA/EBIT left null — lenders are judged on ROE/P/B, not margins", () => {
    expect(fy2025.ebitda).toBeNull();
    expect(fy2025.ebit).toBeNull();
    expect(fy2025.revenue).toBe(600);
    expect(fy2025.pat).toBe(120);
  });
  test("deposits populated for the lender; receivables NOT derived (bankLike skips DSO)", () => {
    expect(fy2025.deposits).toBe(10000);
    expect(fy2025.receivables).toBeNull();
  });
  test("'Borrowing' (singular) is read as debt — bank phrasing", () => {
    expect(fy2025.totalDebt).toBe(700);
  });
  test("promoter holding null when no shareholding series", () => {
    expect(fy2025.promoterHolding).toBeNull();
  });
});

describe("mapScreenerToFinancials — literal ₹ Tax row overrides the PBT−PAT derivation", () => {
  test("when a literal 'Tax' rupee row exists, it wins", () => {
    const page = industrialPage();
    page.profitLoss = table(
      ["Mar 2024", "Mar 2025"],
      [
        ["Sales", 1000, 1200],
        ["Operating Profit", 200, 240],
        ["Depreciation", 40, 48],
        ["Profit before tax", 190, 230],
        ["Tax", 40, 50],
        ["Net Profit", 152, 184],
        ["EPS in Rs", 15.2, 18.4],
      ],
    );
    const res = mapScreenerToFinancials(page);
    const f25 = res.financials.find((f) => f.year === 2025)!;
    expect(f25.tax).toBe(50);
  });
  test("'Tax %' (the usual rate row) is never mistaken for a rupee row", () => {
    const res = mapScreenerToFinancials(industrialPage());
    expect(res.financials.find((f) => f.year === 2025)!.tax).toBe(46);
  });
});

describe("deriveGrossProfitCr — pure schedules-COGS derivation (Task 17 batch 1)", () => {
  test("valid derivation: revenue × (1 − (material% + manufacturing%)/100)", () => {
    expect(deriveGrossProfitCr(1000, 30, 20)).toBe(500);
    expect(deriveGrossProfitCr(1200, 1, 5)).toBe(1128);
    expect(deriveGrossProfitCr(1000, 0, 2)).toBe(980);
  });
  test("rounds to 2 decimals", () => {
    expect(deriveGrossProfitCr(333.33, 10, 15)).toBeCloseTo(333.33 * 0.75, 2);
    expect(deriveGrossProfitCr(101.01, 33.33, 16.67)).toBeCloseTo(101.01 * 0.5, 2);
  });
  test("null when any leg is missing — never a guess", () => {
    expect(deriveGrossProfitCr(1000, null, 20)).toBeNull();
    expect(deriveGrossProfitCr(1000, 30, null)).toBeNull();
    expect(deriveGrossProfitCr(1000, null, null)).toBeNull();
    expect(deriveGrossProfitCr(null, 30, 20)).toBeNull();
  });
  test("null on a COGS sum ≥ 100 — a parse anomaly, not a business", () => {
    expect(deriveGrossProfitCr(1000, 60, 40)).toBeNull();
    expect(deriveGrossProfitCr(1000, 60, 40.01)).toBeNull();
  });
  test("null on a COGS sum ≤ 0 — nothing was actually published", () => {
    expect(deriveGrossProfitCr(1000, 0, 0)).toBeNull();
    expect(deriveGrossProfitCr(1000, -5, 5)).toBeNull();
  });
  test("null on revenue ≤ 0", () => {
    expect(deriveGrossProfitCr(0, 30, 20)).toBeNull();
    expect(deriveGrossProfitCr(-100, 30, 20)).toBeNull();
  });
});

function tcsLikeSchedules(): ScreenerSchedules {
  return {
    ticker: "CMPND",
    companyId: 3365,
    expenses: parseSchedulesPayload({
      "Material Cost %": {
        "Mar 2024": "0%", "Mar 2025": "1%",
        isExpandable: 'Company.showSchedule("Material Cost %", "profit-loss", this)',
      },
      "Manufacturing Cost %": { "Mar 2024": "2%", "Mar 2025": "5%", isExpandable: "…" },
      "Employee Cost %": { "Mar 2023": "56%", "Mar 2024": "58%", "Mar 2025": "57%", isExpandable: "…" },
      "Other Cost %": { "Mar 2024": "14%", "Mar 2025": "12%", isExpandable: "…" },
    }),

    otherIncome: parseSchedulesPayload({
      "Exceptional items": { "Mar 2024": "2", "Mar 2025": "-360", isExpandable: "…" },
      "Other income normal": { "Mar 2024": "819", "Mar 2025": "710", isExpandable: "…" },
    }),
    fixedAssets: parseSchedulesPayload({
      "Land": { "Mar 2025": "2,873", "Mar 2024": "1,294", isExpandable: "…" },
      "Gross Block": { "Mar 2025": "51,546", "Mar 2024": "47,418", isExpandable: "…" },
      "Accumulated Depreciation": { "Mar 2025": "28,493", "Mar 2024": "27,814", isExpandable: "…" },
    }),
    otherAssets: parseSchedulesPayload({
      "Inventories": { "Mar 2025": "21", "Mar 2024": "28", isExpandable: "…" },
      "Trade receivables": { "Mar 2025": "59,046", "Mar 2024": "53,577", isExpandable: "…" },
      "Cash Equivalents": { "Mar 2025": "15,463", "Mar 2024": "13,286", isExpandable: "…" },
      "Loans n Advances": { "Mar 2025": "4,612", "Mar 2024": "3,989", isExpandable: "…" },
    }),
    otherLiabilities: parseSchedulesPayload({
      "Trade Payables": { "Mar 2025": "13,909", "Mar 2024": "9,981", isExpandable: "…" },
      "Non controlling int": { "Mar 2025": "1,015", "Mar 2024": "830", isExpandable: "…" },
    }),
    borrowings: parseSchedulesPayload({
      "Long term Borrowings": { "Mar 2025": "0", "Mar 2024": "0.00", isExpandable: "…" },
      "Short term Borrowings": { "Mar 2025": "0", "Mar 2024": "0.00", isExpandable: "…" },
      "Lease Liabilities": { "Mar 2025": "9,392", "Mar 2024": "8,021", isExpandable: "…" },
    }),
    notes: [],
    fetchedAt: "2026-09-19T00:00:00.000Z",
  };
}

describe("parseSchedulesPayload — wire-format parsing", () => {
  test("parses the exact live payload: string values, % and commas, isExpandable skipped", () => {
    const rows = parseSchedulesPayload({
      "Employee Cost %": {
        "Mar 2024": "58%",
        "Mar 2025": "57.5%",
        isExpandable: 'Company.showSchedule("Employee Cost %", "profit-loss", this)',
      },
      "Gross Block": { "Mar 2024": "47,418", "Mar 2025": "51,546", isExpandable: "…" },
    });
    expect(rows.map((r) => r.label)).toEqual(["Employee Cost %", "Gross Block"]);
    const emp = rows[0];
    expect(emp.values.get("Mar 2024")).toBe(58);
    expect(emp.values.get("Mar 2025")).toBe(57.5);
    expect(emp.values.has("isExpandable")).toBe(false);
    expect(rows[1].values.get("Mar 2025")).toBe(51546);
  });
  test("empty / dash / null cells are OMITTED — a missing year is never a 0", () => {
    const rows = parseSchedulesPayload({
      "Trade receivables": { "Mar 2023": "", "Mar 2024": "-", "Mar 2025": "826", isExpandable: "…" },
      "Junk row": { notAColumn: "826" },
    });
    const recv = rows.find((r) => r.label === "Trade receivables")!;
    expect(recv.values.size).toBe(1);
    expect(recv.values.get("Mar 2025")).toBe(826);
    expect(recv.values.has("Mar 2023")).toBe(false);
    expect(recv.values.has("Mar 2024")).toBe(false);

    expect(rows.find((r) => r.label === "Junk row")).toBeUndefined();
  });
  test("numeric JSON values pass through; non-numeric strings are dropped", () => {
    const rows = parseSchedulesPayload({
      "Mixed row": { "Mar 2024": 42, "Mar 2025": "n.a.", isExpandable: "…" },
    });
    const row = rows[0];
    expect(row.values.get("Mar 2024")).toBe(42);
    expect(row.values.has("Mar 2025")).toBe(false);
  });
});

describe("mapScreenerToFinancials — schedules merge (PART-5 deep fundamentals)", () => {
  const res = mapScreenerToFinancials(industrialPage(), { schedules: tcsLikeSchedules() });
  const fy2025 = res.financials.find((f) => f.year === 2025)!;
  const fy2024 = res.financials.find((f) => f.year === 2024)!;
  const fy2023 = res.financials.find((f) => f.year === 2023)!;

  test("expense-cost % rows land per year (the cost-structure schedule inputs)", () => {
    expect(fy2025.employeeCostPct).toBe(57);
    expect(fy2025.otherCostPct).toBe(12);
    expect(fy2025.materialCostPct).toBe(1);
    expect(fy2025.manufacturingCostPct).toBe(5);
    expect(fy2024.employeeCostPct).toBe(58);
    expect(fy2024.otherCostPct).toBe(14);

    expect(fy2023.employeeCostPct).toBe(56);
  });
  test("gross profit DERIVED from the two COGS legs per year (Task 17 batch 1)", () => {

    expect(fy2025.grossProfit).toBe(1128);
    expect(fy2024.grossProfit).toBe(980);

    expect(fy2023.grossProfit).toBeNull();

    expect(res.notes.join(" ")).toContain("gross profit DERIVED (not reported) on FY2024, FY2025");
  });
  test("COGS sum ≥ 100 is a parse anomaly → gross profit stays null (never a negative GP)", () => {
    const sched = tcsLikeSchedules();
    sched.expenses = parseSchedulesPayload({
      "Material Cost %": { "Mar 2025": "60%", isExpandable: "…" },
      "Manufacturing Cost %": { "Mar 2025": "45%", isExpandable: "…" },
    });
    const out = mapScreenerToFinancials(industrialPage(), { schedules: sched });
    expect(out.financials.find((f) => f.year === 2025)!.grossProfit).toBeNull();
    expect(out.financials.find((f) => f.year === 2025)!.materialCostPct).toBe(60);
    expect(out.financials.find((f) => f.year === 2025)!.manufacturingCostPct).toBe(45);
  });
  test("fixed-asset block rows land (gross block / accumulated depreciation)", () => {
    expect(fy2025.grossBlock).toBe(51546);
    expect(fy2025.accumulatedDepreciation).toBe(28493);
    expect(fy2024.grossBlock).toBe(47418);
    expect(fy2024.accumulatedDepreciation).toBe(27814);

    expect(fy2025.fixedAssets).toBe(350);
    expect(fy2024.fixedAssets).toBe(320);
  });
  test("trade payables + borrowings LT/ST split land exactly as published", () => {
    expect(fy2025.tradePayables).toBe(13909);
    expect(fy2025.shortTermDebt).toBe(0);
    expect(fy2025.longTermDebt).toBe(0);
    expect(fy2024.shortTermDebt).toBe(0);

    expect((fy2025.shortTermDebt ?? 0) + (fy2025.longTermDebt ?? 0)).toBe(0);
  });
  test("schedule-exact trade receivables REPLACES the Debtor-Days derivation", () => {

    expect(fy2025.receivables).toBe(59046);
    expect(fy2024.receivables).toBe(53577);
    expect(res.notes.join(" ")).toContain("replaced the Debtor-Days derivation");
  });
  test("inventories + cash equivalents land; schedule cash beats Yahoo latestCashCr", () => {
    const withBoth = mapScreenerToFinancials(industrialPage(), {
      schedules: tcsLikeSchedules(),
      latestCashCr: 50,
    });
    const f25 = withBoth.financials.find((f) => f.year === 2025)!;
    const f24 = withBoth.financials.find((f) => f.year === 2024)!;
    expect(f25.inventory).toBe(21);
    expect(f25.cash).toBe(15463);
    expect(f24.cash).toBe(13286);

    expect(withBoth.financials.find((f) => f.year === 2023)!.cash).toBeNull();
  });
  test("depreciation stored from the P&L row; totalLiabilities from the BS row", () => {
    expect(fy2025.depreciation).toBe(48);
    expect(fy2024.depreciation).toBe(40);
    expect(fy2025.totalLiabilities).toBe(870);
    expect(fy2024.totalLiabilities).toBe(710);
    expect(fy2023.totalLiabilities).toBe(560);
  });
  test("scheduleYears lists every year a schedule value landed on", () => {
    expect(res.scheduleYears).toEqual([2023, 2024, 2025]);
  });
  test("a schedule year with NO main-table row never fabricates a row", () => {
    const sched = tcsLikeSchedules();

    sched.expenses = parseSchedulesPayload({
      "Employee Cost %": { "Mar 2022": "55%", "Mar 2025": "57%", isExpandable: "…" },
    });
    const out = mapScreenerToFinancials(industrialPage(), { schedules: sched });
    expect(out.financials.map((f) => f.year)).toEqual([2023, 2024, 2025]);
    expect(out.scheduleYears).not.toContain(2022);
    expect(out.scheduleYears).toEqual([2024, 2025]);
    expect(out.financials.find((f) => f.year === 2023)!.employeeCostPct).toBeNull();
  });
  test("no schedules → the deep fields stay null (never guessed)", () => {
    const base = mapScreenerToFinancials(industrialPage());
    for (const f of base.financials) {
      expect(f.grossBlock).toBeNull();
      expect(f.accumulatedDepreciation).toBeNull();
      expect(f.tradePayables).toBeNull();
      expect(f.shortTermDebt).toBeNull();
      expect(f.longTermDebt).toBeNull();
      expect(f.otherCostPct).toBeNull();
      expect(f.materialCostPct).toBeNull();
      expect(f.manufacturingCostPct).toBeNull();
      expect(f.grossProfit).toBeNull();
    }

    expect(base.financials.find((f) => f.year === 2025)!.receivables).toBeCloseTo((60 / 365) * 1200, 4);

    expect(base.financials.find((f) => f.year === 2025)!.depreciation).toBe(48);
    expect(base.financials.find((f) => f.year === 2025)!.totalLiabilities).toBe(870);
    expect(base.financials.find((f) => f.year === 2025)!.fixedAssets).toBe(350);
    expect(base.scheduleYears).toEqual([]);
  });
  test("schedule failure notes flow into the result notes", () => {
    const sched = tcsLikeSchedules();
    sched.notes.push("Borrowings schedule failed (timeout)");
    const out = mapScreenerToFinancials(industrialPage(), { schedules: sched });
    expect(out.notes.join(" ")).toContain("Borrowings schedule failed");
    expect(out.notes.join(" ")).toContain("screener.in schedules merged");
  });
});

describe("mergeWithSeed — live-first merge onto seed rows", () => {
  const seed: YearlyFinancials[] = [
    fy({ fiscalYear: "FY2022", year: 2022, revenue: 800, pat: 120, inventory: 40, auditor: "Old & Co", promoterPledge: 2 }),
    fy({ fiscalYear: "FY2023", year: 2023, revenue: 900, pat: 140, inventory: 42, auditor: "Old & Co", promoterPledge: 2 }),
    fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, pat: 152, inventory: 45, auditor: "Old & Co", histPe: 30.3, promoterHolding: 51 }),
    fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, pat: 170, inventory: 48, auditor: "Old & Co", promoterHolding: 51 }),
  ];
  const live: YearlyFinancials[] = [
    fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, pat: 152, inventory: null, auditor: null }),
    fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, pat: 184, inventory: null, auditor: null }),
    fy({ fiscalYear: "FY2026", year: 2026, revenue: 1400, pat: 220, inventory: null, auditor: null }),
  ];

  test("seed years strictly BEFORE the live window survive untouched", () => {
    const merged = mergeWithSeed(live, seed);
    const fy2022 = merged.find((f) => f.year === 2022)!;
    expect(fy2022.revenue).toBe(800);
    expect(fy2022.auditor).toBe("Old & Co");
    const fy2023 = merged.find((f) => f.year === 2023)!;
    expect(fy2023.revenue).toBe(900);
  });
  test("live values WIN on shared years (that's the point of the refresh)", () => {
    const merged = mergeWithSeed(live, seed);
    expect(merged.find((f) => f.year === 2025)!.revenue).toBe(1200);
    expect(merged.find((f) => f.year === 2025)!.pat).toBe(184);
  });
  test("live-only years are appended (rolling window growth)", () => {
    const merged = mergeWithSeed(live, seed);
    expect(merged.find((f) => f.year === 2026)!.revenue).toBe(1400);
  });
  test("seed-only enrichment fills where live is null (auditor, pledge, histPe, promoter…)", () => {
    const merged = mergeWithSeed(live, seed);

    for (const y of [2024, 2025]) {
      expect(merged.find((f) => f.year === y)!.auditor).toBe("Old & Co");
    }
    expect(merged.find((f) => f.year === 2026)!.auditor).toBeNull();
    expect(merged.find((f) => f.year === 2024)!.histPe).toBe(30.3);
    expect(merged.find((f) => f.year === 2025)!.promoterHolding).toBe(51);
    expect(merged.find((f) => f.year === 2022)!.promoterPledge).toBe(2);
  });
  test("live NON-null values are never overwritten by seed enrichment", () => {
    const liveNonNull = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, inventory: 99 })];
    const seed2025 = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, inventory: 48 })];
    const m = mergeWithSeed(liveNonNull, seed2025);
    expect(m[0].inventory).toBe(99);
    expect(m[0].revenue).toBe(1200);
  });
  test("output is chronologically sorted, never mixing years", () => {
    const merged = mergeWithSeed(live, seed);
    expect(merged.map((f) => f.year)).toEqual([2022, 2023, 2024, 2025, 2026]);
  });
  test("empty live window → seed returned unchanged", () => {
    expect(mergeWithSeed([], seed)).toEqual(seed);
  });
  test("empty seed → live returned as-is", () => {
    expect(mergeWithSeed(live, [])).toEqual(live);
  });
  test("CORE engine fields: live null is preserved (live says 'not disclosed')", () => {

    const liveNull = [fy({ fiscalYear: "FY2025", year: 2025, revenue: null, pat: 184, cfo: null })];
    const seed2025 = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, pat: 170, cfo: 130 })];
    const m = mergeWithSeed(liveNull, seed2025);
    expect(m[0].revenue).toBeNull();
    expect(m[0].cfo).toBeNull();
    expect(m[0].pat).toBe(184);
  });
});

describe("mergeWithSeed — gross-profit priority (Task 17 batch 1, 2026-10-03)", () => {

  const reportedSeedRow = (gp: number, year = 2024) => {
    const row = fy({ fiscalYear: `FY${year}`, year, revenue: 1000, grossProfit: gp });
    (row as YearlyFinancials & { sourceRef?: unknown }).sourceRef =
      "Yahoo Finance fundamentals-timeseries — deep-history fill (create-only, screener rows stay primary)";
    return row;
  };

  test("live DERIVED gross profit fills a null seed cell", () => {

    const live = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 500 })];
    const seedRow = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: null })];
    const m = mergeWithSeed(live, seedRow);
    expect(m[0].grossProfit).toBe(500);
  });

  test("a REPORTED seed gross profit (Yahoo deep-history row) WINS over the live derivation", () => {

    const live = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 500 })];
    const seedRow = [reportedSeedRow(700)];
    const m = mergeWithSeed(live, seedRow);
    expect(m[0].grossProfit).toBe(700);
  });

  test("a stored DERIVED value (live-import sourceRef) never blocks a FRESH derivation — live-first", () => {

    const live = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 510 })];
    const staleDerived = fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 490 });
    (staleDerived as YearlyFinancials & { sourceRef?: unknown }).sourceRef =
      "Live import — screener.in consolidated, 2026-09-01 + schedules";
    const m = mergeWithSeed(live, [staleDerived]);
    expect(m[0].grossProfit).toBe(510);
  });

  test("live null leg + stored value → the stored value survives (the enrichment rule)", () => {

    const live = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: null })];
    const seedRow = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 700 })];
    const m = mergeWithSeed(live, seedRow);
    expect(m[0].grossProfit).toBe(700);
  });

  test("a foreign/absent sourceRef is never mistaken for a reported one", () => {
    const live = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 500 })];
    const noRef = fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 700 });

    expect(mergeWithSeed(live, [noRef])[0].grossProfit).toBe(500);
    const oddRef = fy({ fiscalYear: "FY2024", year: 2024, revenue: 1000, grossProfit: 700 });
    (oddRef as YearlyFinancials & { sourceRef?: unknown }).sourceRef = "Live import — screener.in consolidated, 2026-10-03 + schedules";
    expect(mergeWithSeed(live, [oddRef])[0].grossProfit).toBe(500);
  });
});

describe("mapScreenerToFinancials — exceptional items from the Other-Income schedule (Task 18-a)", () => {
  test("the per-year Exceptional items row lands with its SIGN (₹ cr)", () => {
    const res = mapScreenerToFinancials(industrialPage(), { schedules: tcsLikeSchedules() });

    expect(res.financials.find((f) => f.year === 2024)!.exceptionalItems).toBe(2);
    expect(res.financials.find((f) => f.year === 2025)!.exceptionalItems).toBe(-360);

    expect(res.financials.find((f) => f.year === 2023)!.exceptionalItems).toBeNull();

    expect(res.notes.join(" ")).toContain("exceptional items stored as published (₹ cr, sign included) on FY2024, FY2025");
  });

  test("the live-probed \"-0\" cells (BAJFINANCE early years) normalize to plain 0", () => {
    const sched = tcsLikeSchedules();
    sched.otherIncome = parseSchedulesPayload({
      "Exceptional items": { "Mar 2025": "-0", isExpandable: "…" },
    });
    const res = mapScreenerToFinancials(industrialPage(), { schedules: sched });
    const f25 = res.financials.find((f) => f.year === 2025)!;
    expect(f25.exceptionalItems).toBe(0);
    expect(Object.is(f25.exceptionalItems, -0)).toBe(false);
  });

  test("no otherIncome schedule → exceptionalItems stays null (the annual P&L serves no such row)", () => {
    const res = mapScreenerToFinancials(industrialPage());
    for (const f of res.financials) expect(f.exceptionalItems).toBeNull();
    expect(res.notes.join(" ")).not.toContain("exceptional items stored as published");
  });

  test("a year where ONLY the exceptional row landed still counts as a schedule year", () => {
    const sched = tcsLikeSchedules();

    sched.expenses = [];
    sched.fixedAssets = [];
    sched.otherAssets = [];
    sched.otherLiabilities = [];
    sched.borrowings = [];
    const res = mapScreenerToFinancials(industrialPage(), { schedules: sched });
    expect(res.scheduleYears).toEqual([2024, 2025]);
    expect(res.financials.find((f) => f.year === 2025)!.exceptionalItems).toBe(-360);
  });
});

describe("mergeWithSeed — Task 18-a lender/exceptional merge priority (2026-10-03)", () => {
  test("live exceptionalItems / gnpaPct / nnpaPct WIN on shared years", () => {
    const live = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, exceptionalItems: -360, gnpaPct: 1.01, nnpaPct: 0.39 })];
    const seed = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, exceptionalItems: -120, gnpaPct: 1.35, nnpaPct: 0.52 })];
    const m = mergeWithSeed(live, seed);
    expect(m[0].exceptionalItems).toBe(-360);
    expect(m[0].gnpaPct).toBe(1.01);
    expect(m[0].nnpaPct).toBe(0.39);
  });

  test("live null (not served this pass) keeps the stored value — never erases", () => {
    const live = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, exceptionalItems: null, gnpaPct: null, nnpaPct: null })];
    const seed = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, exceptionalItems: -120, gnpaPct: 1.35, nnpaPct: 0.52 })];
    const m = mergeWithSeed(live, seed);
    expect(m[0].exceptionalItems).toBe(-120);
    expect(m[0].gnpaPct).toBe(1.35);
    expect(m[0].nnpaPct).toBe(0.52);
  });

  test("deposits: a live null (no Deposits row served that year) never ERASES a stored value (Task 18-a merge line)", () => {
    const live = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, deposits: null })];
    const seed = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, deposits: 9000 })];
    const m = mergeWithSeed(live, seed);
    expect(m[0].deposits).toBe(9000);
  });

  test("deposits: a live value still wins (live-first on the served row)", () => {
    const live = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1200, deposits: 10000 })];
    const seed = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1100, deposits: 9000 })];
    const m = mergeWithSeed(live, seed);
    expect(m[0].deposits).toBe(10000);
  });
});

describe("periodColumns — screener.in (S) standalone markers (2026-11-24 fix)", () => {
  const marked = industrialPage();
  marked.profitLoss = table(
    ["Mar 2024 (S)", "Mar 2025 (S)"],
    [
      ["Sales", 1000, 1200],
      ["Expenses", 800, 960],
      ["Operating Profit", 200, 240],
      ["Profit before tax", 190, 230],
      ["Net Profit", 152, 184],
      ["EPS in Rs", 15.2, 18.4],
    ],
  );
  marked.balanceSheet = table(
    ["Mar 2024 (S)", "Mar 2025 (S)"],
    [
      ["Equity Capital", 10, 10],
      ["Reserves", 540, 700],
      ["Borrowings", 90, 80],
      ["Total Liabilities", 710, 870],
      ["Total Assets", 720, 880],
    ],
  );
  marked.cashFlow = table(
    ["Mar 2024 (S)", "Mar 2025 (S)"],
    [["Cash from Operating Activity", 180, 210], ["Free Cash Flow", 100, 120]],
  );

  test("marked headers still produce mapped financials with revenue and PAT", () => {
    const r = mapScreenerToFinancials(marked);
    expect(r.financials.length).toBeGreaterThanOrEqual(2);
    const fy2025 = r.financials.find((f) => f.year === 2025);
    expect(fy2025).toBeDefined();
    expect(fy2025!.revenue).toBe(1200);
    expect(fy2025!.pat).toBe(184);
    const fy2024 = r.financials.find((f) => f.year === 2024);
    expect(fy2024!.revenue).toBe(1000);
    expect(fy2024!.pat).toBe(152);
  });

  test("(C) consolidated markers and stray whitespace are tolerated too", () => {
    const cMarked = industrialPage();
    cMarked.profitLoss = table(
      ["Mar 2024 (C) ", "Mar 2025"],
      [
        ["Sales", 900, 1100],
        ["Net Profit", 130, 160],
      ],
    );
    cMarked.balanceSheet = table(["Mar 2024"], [["Equity Capital", 10], ["Reserves", 500]]);
    cMarked.cashFlow = emptyTable;
    const r = mapScreenerToFinancials(cMarked);
    expect(r.financials.find((f) => f.year === 2024)?.revenue).toBe(900);
    expect(r.financials.find((f) => f.year === 2025)?.revenue).toBe(1100);
    expect(r.financials.find((f) => f.year === 2025)?.pat).toBe(160);
  });
});
