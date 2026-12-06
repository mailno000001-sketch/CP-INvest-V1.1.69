import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mapScreenerToFinancials, fyEndQuarterValueByYear } from "../../src/lib/market-data/live-fundamentals";
import type { ScreenerData, TableData } from "../../src/lib/market-data/screener";

const screener = (await import(
  require.resolve("../../src/lib/market-data/screener") + "?screener-lender-metrics-test"
)) as typeof import("../../src/lib/market-data/screener");
const { parseSchedulesPayload, getScreenerSchedules } = screener;

const emptyTable: TableData = { headers: [], rows: [] };

function table(headers: string[], rows: [string, ...(number | null)[]][]): TableData {
  return { headers, rows: rows.map(([label, ...values]) => ({ label, values })) };
}

function bankAnnualPnL(): TableData {
  return table(
    ["Mar 2024", "Mar 2025", "Mar 2026"],
    [
      ["Revenue", 79434, 77460, 76610],
      ["Interest", 43692, 45394, 43528],
      ["Expenses", 62938, 20750, 21087],
      ["Financing Profit", -27196, 11316, 11994],
      ["Financing Margin %", -34, 15, 16],
      ["Other Income", 44958, 12028, 13199],
      ["Depreciation", 0, 0, 0],
      ["Profit before tax", 17761, 23344, 25193],
      ["Tax %", -1, 25, 24],
      ["Net Profit", 18013, 17616, 19221],
      ["EPS in Rs", 11.6, 11.51, 12.49],
    ],
  );
}

function bankAnnualBS(): TableData {
  return table(
    ["Mar 2024", "Mar 2025", "Mar 2026"],
    [
      ["Equity Capital", 766,  773, 782],
      ["Reserves", 735575, 793066, 855000],
      ["Deposits", 2528139, 2652436, 2780000],
      ["Borrowing", 191267, 179665, 172000],
      ["Total Assets", 3618382, 3810438, 4000000],
    ],
  );
}

const KOTAKBANK_QUARTERS: TableData = table(
  ["Jun 2023", "Sep 2023", "Dec 2023", "Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "Mar 2026"],
  [
    ["Revenue", 7824, 8558, 9100, 9267, 9516, 10043, 10517, 11221, 11071, 11063, 11529, 11824],
    ["Gross NPA %", 1.75, 1.69, 1.68, 1.38, 1.39, 1.48, 1.51, 1.45, null, null, null, null],
    ["Net NPA %", 0.43, 0.39, 0.36, 0.36, 0.38, 0.45, 0.44, 0.36, null, null, null, null],
  ],
);

const INDUSINDBK_QUARTERS: TableData = table(
  ["Jun 2023", "Sep 2023", "Dec 2023", "Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "Mar 2026", "Jun 2026"],
  [
    ["Gross NPA %", 1.94, 1.93, 1.92, 1.92, 2.02, 2.11, 2.25, 3.13, 3.64, 3.60, 3.56, 3.43, 3.25],
    ["Net NPA %", 0.58, 0.57, 0.57, 0.57, 0.60, 0.64, 0.68, 0.95, 1.12, 1.04, 1.04, 1.00, 0.95],
  ],
);

const HDFCBANK_BLANK_QUARTERS: TableData = table(
  ["Jun 2023", "Sep 2023", "Dec 2023", "Mar 2024", "Mar 2025", "Mar 2026"],
  [
    ["Gross NPA %", null, null, null, null, null, null],
    ["Net NPA %", null, null, null, null, null, null],
  ],
);

const SBIN_SPARSE_QUARTERS: TableData = table(
  ["Jun 2023", "Sep 2023", "Dec 2023", "Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025"],
  [
    ["Gross NPA %", null, 2.53, null, null, null, 2.13, null, null],
    ["Net NPA %", null, 0.63, null, null, null, 0.52, null, null],
  ],
);

const BAJFINANCE_QUARTERS: TableData = table(
  ["Jun 2023", "Sep 2023", "Dec 2023", "Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "Mar 2026", "Jun 2026"],
  [
    ["Gross NPA %", 0.87, 0.91, 0.95, 0.85, 0.86, 1.06, 1.12, 0.96, 1.03, 1.24, 1.21, 1.01, 0.96],
    ["Net NPA %", 0.31, 0.31, 0.37, 0.37, 0.38, 0.46, 0.48, 0.44, 0.50, 0.60, 0.47, 0.41, 0.39],
  ],
);

const ASIANPAINT_OTHER_INCOME_JSON = {
  "Exceptional items": {
    "Mar 2015": "7", "Mar 2016": "20", "Mar 2017": "1", "Mar 2018": "0",
    "Mar 2019": "14", "Mar 2020": "9", "Mar 2021": "18", "Mar 2022": "-71",
    "Mar 2023": "-37", "Mar 2024": "2", "Mar 2025": "-360", "Mar 2026": "-161",
  },
  "Other income normal": {
    "Mar 2015": "135", "Mar 2016": "194", "Mar 2017": "337", "Mar 2018": "336",
    "Mar 2019": "260", "Mar 2020": "341", "Mar 2021": "313", "Mar 2022": "367",
    "Mar 2023": "469", "Mar 2024": "819", "Mar 2025": "710", "Mar 2026": "889",
  },
};

const ASIANPAINT_SHAREHOLDING = {
  periods: ["Sep 2023", "Dec 2023", "Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025"],
  promoter: [52.63, 52.63, 52.63, 52.63, 52.63, 52.63, 52.63],
  fii: [17.65, 17.32, 15.89, 15.27, 15.28, 13.61, 12.23],
  dii: [10.01, 10.52, 11.61, 12.30, 13.10, 13.98, 15.51],
  publicPct: [19.64, 19.44, 19.78, 19.68, 18.88, 19.66, 19.51],
  government: [0.05, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06],
};

function bankPage(quarterly: TableData, withDeposits = true): ScreenerData {
  return {
    ticker: "BNKSY",
    name: "Bank Syndicate Ltd",
    url: "https://screener.in/company/BNKSY/",
    variant: "consolidated",
    companyId: 1298,
    about: "A lender",
    website: "https://bnksy.example",
    nseCode: "BNKSY",
    bseCode: "500180",
    ratios: {
      marketCapCr: 900000, currentPrice: 1200, high52: 1400, low52: 900,
      stockPE: 18, bookValue: 600, dividendYieldPct: 1.1, rocePct: null, roePct: 16, faceValue: 1,
    },
    quarterly,
    profitLoss: bankAnnualPnL(),
    balanceSheet: withDeposits
      ? bankAnnualBS()
      : table(
          ["Mar 2024", "Mar 2025", "Mar 2026"],
          [
            ["Equity Capital", 62, 63, 63],
            ["Reserves", 64582, 79544, 95000],
            ["Borrowing", 101588, 110000, 120000],
            ["Total Assets", 166232, 189607, 215000],
          ],
        ),
    cashFlow: emptyTable,
    ratiosTable: table(["Mar 2024", "Mar 2025", "Mar 2026"], [["ROE %", 17, 16, 15]]),
    shareholding: null,
    peers: [],
    documents: [],
    fetchedAt: "2026-10-03T00:00:00.000Z",
  };
}

describe("fyEndQuarterValueByYear — the FY-end (March) quarter read", () => {
  test("reads ONLY the March-ending quarter of each FY (KOTAKBANK captured rows)", () => {
    const m = fyEndQuarterValueByYear(KOTAKBANK_QUARTERS, "Gross NPA %", "Gross NPA");
    expect(m.get(2024)).toBe(1.38);
    expect(m.get(2025)).toBe(1.45);
    expect(m.has(2026)).toBe(false);
    expect(m.size).toBe(2);
  });

  test("the \"%\"-less alias matches the same row (label drift tolerance)", () => {
    const withAlias = table(["Mar 2024"], [["Gross NPA", 2.1]]);
    expect(fyEndQuarterValueByYear(withAlias, "Gross NPA %", "Gross NPA").get(2024)).toBe(2.1);
  });

  test("absent row / empty table → empty map (never fabricated)", () => {
    expect(fyEndQuarterValueByYear(table(["Mar 2024"], [["Sales", 100]]), "Gross NPA %").size).toBe(0);
    expect(fyEndQuarterValueByYear(emptyTable, "Gross NPA %").size).toBe(0);
  });

  test("Sep-only disclosure (SBIN captured shape) maps NOTHING — no interpolation into FY ends", () => {
    const m = fyEndQuarterValueByYear(SBIN_SPARSE_QUARTERS, "Gross NPA %", "Gross NPA");
    expect(m.size).toBe(0);
  });
});

describe("mapScreenerToFinancials — lender asset quality per FY (Task 18-a, B2-a)", () => {
  test("KOTAKBANK shape: FY2024/FY2025 land, the blank Mar 2026 cell stays null", () => {
    const res = mapScreenerToFinancials(bankPage(KOTAKBANK_QUARTERS));
    expect(res.bankLike).toBe(true);
    const fy2024 = res.financials.find((f) => f.year === 2024)!;
    const fy2025 = res.financials.find((f) => f.year === 2025)!;
    const fy2026 = res.financials.find((f) => f.year === 2026)!;
    expect(fy2024.gnpaPct).toBe(1.38);
    expect(fy2024.nnpaPct).toBe(0.36);
    expect(fy2025.gnpaPct).toBe(1.45);
    expect(fy2025.nnpaPct).toBe(0.36);
    expect(fy2026.gnpaPct).toBeNull();
    expect(fy2026.nnpaPct).toBeNull();

    expect(res.notes.join(" ")).toContain("GNPA/NNPA from the quarterly table's March-ending (FY-end) quarters");
    expect(res.notes.join(" ")).toContain("FY2024, FY2025");
  });

  test("INDUSINDBK shape: every FY-end lands through Mar 2026", () => {
    const res = mapScreenerToFinancials(bankPage(INDUSINDBK_QUARTERS));
    expect(res.financials.find((f) => f.year === 2024)!.gnpaPct).toBe(1.92);
    expect(res.financials.find((f) => f.year === 2024)!.nnpaPct).toBe(0.57);
    expect(res.financials.find((f) => f.year === 2025)!.gnpaPct).toBe(3.13);
    expect(res.financials.find((f) => f.year === 2025)!.nnpaPct).toBe(0.95);
    expect(res.financials.find((f) => f.year === 2026)!.gnpaPct).toBe(3.43);
    expect(res.financials.find((f) => f.year === 2026)!.nnpaPct).toBe(1.00);
  });

  test("HDFCBANK consolidated shape: rows present but ALL BLANK → honest nulls, no GNPA note", () => {
    const res = mapScreenerToFinancials(bankPage(HDFCBANK_BLANK_QUARTERS));
    for (const f of res.financials) {
      expect(f.gnpaPct).toBeNull();
      expect(f.nnpaPct).toBeNull();
    }
    expect(res.notes.join(" ")).not.toContain("GNPA/NNPA from the quarterly table");
  });

  test("SBIN shape: Sep-quarter values are NEVER read as FY-end (all FYs null)", () => {
    const res = mapScreenerToFinancials(bankPage(SBIN_SPARSE_QUARTERS));
    for (const f of res.financials) {
      expect(f.gnpaPct).toBeNull();
      expect(f.nnpaPct).toBeNull();
    }
  });

  test("every UNSERVED lender metric stays null (NIM/CRAR/CASA/credit-cost/PCR/CoF/loanBook)", () => {

    const res = mapScreenerToFinancials(bankPage(BAJFINANCE_QUARTERS, false));
    for (const f of res.financials) {
      expect(f.nimPct).toBeNull();
      expect(f.crarPct).toBeNull();
      expect(f.casaPct).toBeNull();
      expect(f.creditCostPct).toBeNull();
      expect(f.provisionCoveragePct).toBeNull();
      expect(f.costOfFundsPct).toBeNull();
      expect(f.loanBook).toBeNull();
    }
  });

  test("deposits: bank BS row lands per FY; the NBFC page (no Deposits row) stays null", () => {
    const bank = mapScreenerToFinancials(bankPage(INDUSINDBK_QUARTERS));
    expect(bank.financials.find((f) => f.year === 2025)!.deposits).toBe(2652436);
    const nbfc = mapScreenerToFinancials(bankPage(BAJFINANCE_QUARTERS, false));
    for (const f of nbfc.financials) expect(f.deposits).toBeNull();
  });

  test("industrial page: no NPA rows → gnpaPct/nnpaPct null (no sector guessing either way)", () => {
    const industrial: ScreenerData = {
      ...bankPage(emptyTable, false),
      profitLoss: table(
        ["Mar 2024", "Mar 2025"],
        [
          ["Sales", 1000, 1200],
          ["Expenses", 800, 960],
          ["Operating Profit", 200, 240],
          ["OPM %", 20, 20],
          ["Depreciation", 40, 48],
          ["Profit before tax", 190, 230],
          ["Tax %", 20, 20],
          ["Net Profit", 152, 184],
          ["EPS in Rs", 15.2, 18.4],
        ],
      ),
      balanceSheet: table(
        ["Mar 2024", "Mar 2025"],
        [
          ["Equity Capital", 10, 10],
          ["Reserves", 390, 540],
          ["Borrowings", 100, 90],
          ["Total Liabilities", 560, 710],
          ["Total Assets", 720, 880],
        ],
      ),
      quarterly: table(
        ["Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025"],
        [
          ["Sales", 300, 310, 320, 330],
          ["Net Profit", 40, 41, 42, 43],

        ],
      ),
    };
    const res = mapScreenerToFinancials(industrial);
    expect(res.bankLike).toBe(false);
    for (const f of res.financials) {
      expect(f.gnpaPct).toBeNull();
      expect(f.nnpaPct).toBeNull();
      expect(f.deposits).toBeNull();
    }
  });
});

describe("mapScreenerToFinancials — promoter pledge honesty (Task 18-a, B2-b)", () => {
  test("the REAL served shareholding rows yield NO pledge (screener.in removed pledge data)", () => {
    const page = bankPage(KOTAKBANK_QUARTERS);
    page.shareholding = ASIANPAINT_SHAREHOLDING;
    const res = mapScreenerToFinancials(page);
    const fy2025 = res.financials.find((f) => f.year === 2025)!;

    expect(fy2025.promoterHolding).toBe(52.63);

    expect(fy2025.promoterPledge).toBeNull();

    expect(res.notes.join(" ")).toContain("screener.in serves no pledge data");
  });
});

describe("parseSchedulesPayload — the live Other-Income payload (ASIANPAINT, captured)", () => {
  test("the Exceptional items row parses with SIGNS, commas and every year", () => {
    const rows = parseSchedulesPayload(ASIANPAINT_OTHER_INCOME_JSON);
    const exceptional = rows.find((r) => r.label === "Exceptional items")!;
    expect(exceptional.values.get("Mar 2015")).toBe(7);
    expect(exceptional.values.get("Mar 2022")).toBe(-71);
    expect(exceptional.values.get("Mar 2025")).toBe(-360);
    expect(exceptional.values.get("Mar 2026")).toBe(-161);
    expect(exceptional.values.size).toBe(12);
    const normal = rows.find((r) => r.label === "Other income normal")!;
    expect(normal.values.get("Mar 2024")).toBe(819);
  });

  test("the live \"-0\" cells (BAJFINANCE Mar 2015-2018) parse to a finite value", () => {
    const rows = parseSchedulesPayload({
      "Exceptional items": { "Mar 2015": "-0", "Mar 2016": "-0", "Mar 2019": "3", isExpandable: "…" },
    });
    const exceptional = rows.find((r) => r.label === "Exceptional items")!;
    expect(exceptional.values.get("Mar 2015")).toBe(-0);
    expect(exceptional.values.get("Mar 2019")).toBe(3);

  });
});

describe("getScreenerSchedules — the six schedules incl. Other Income (Task 18-a)", () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("calls all six parents in order and parses the Other-Income schedule", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      calls.push(u);
      if (u === "https://screener.in/") {
        return new Response("<html></html>", { status: 200 });
      }
      if (u.includes("/api/company/295/schedules/")) {
        if (u.includes("parent=Other%20Income")) {
          return new Response(JSON.stringify(ASIANPAINT_OTHER_INCOME_JSON), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("404", { status: 404 });
    }) as typeof fetch;

    const res = await getScreenerSchedules({ ticker: "ASIANPAINT", companyId: 295 });
    expect(res).not.toBeNull();

    const schedCalls = calls.filter((u) => u.includes("/schedules/"));
    expect(schedCalls).toHaveLength(6);
    expect(schedCalls[1]).toContain("parent=Other%20Income");
    expect(schedCalls[1]).toContain("section=profit-loss");
    expect(schedCalls[1]).toContain("consolidated=");

    const exceptional = res!.otherIncome.find((r) => r.label === "Exceptional items")!;
    expect(exceptional.values.get("Mar 2025")).toBe(-360);
  }, 20000);

  test("a failing Other-Income schedule degrades to empty + note (never aborts the rest)", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (u === "https://screener.in/") return new Response("<html></html>", { status: 200 });
      if (u.includes("/api/company/295/schedules/")) {
        if (u.includes("parent=Other%20Income")) return new Response("500", { status: 500 });
        return new Response(JSON.stringify({ "Gross Block": { "Mar 2025": "51,546" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("404", { status: 404 });
    }) as typeof fetch;

    const res = await getScreenerSchedules({ ticker: "ASIANPAINT", companyId: 295 });
    expect(res).not.toBeNull();
    expect(res!.otherIncome).toEqual([]);
    expect(res!.notes.join(" ")).toContain("Other Income schedule unavailable (HTTP 500)");
    expect(res!.fixedAssets.length).toBe(1);
  }, 20000);
});
