import { describe, expect, test } from "bun:test";
import {
  extractBalanceSheet,
  extractBalanceSheetTimeseries,
  type YahooBalanceSheetYear,
} from "../../src/lib/market-data/yahoo";
import { fillBalanceSheetGaps } from "../../src/lib/market-data/live-import";
import type { YearlyFinancials } from "../../src/lib/engine/types";

const CRORE = 1e7;

const RELIANCE_CASH: Record<number, number> = { 2023: 34156, 2024: 93540, 2025: 100645, 2026: 137327 };
const RELIANCE_GOODWILL: Record<number, number> = { 2023: 15270, 2024: 14989, 2025: 24530, 2026: 28462 };

describe("extractBalanceSheet — quoteSummary balanceSheetHistory module", () => {
  test("maps endDate.fmt to the FY-end year, sorted latest-first", () => {
    const out = extractBalanceSheet({
      balanceSheetStatements: [
        {
          maxAge: 1,
          endDate: { raw: 1680220800, fmt: "2023-03-31" },
          totalCurrentAssets: { raw: 425296 * CRORE, fmt: "4.25T" },
          totalCurrentLiabilities: { raw: 395743 * CRORE, fmt: "3.96T" },
          inventory: { raw: 140008 * CRORE, fmt: "1.40T" },
          totalAssets: { raw: 1607431 * CRORE, fmt: "16.07T" },
        },
        {
          maxAge: 1,
          endDate: { raw: 1774915200, fmt: "2026-03-31" },
          totalCurrentAssets: { raw: 594249 * CRORE, fmt: "5.94T" },
          totalCurrentLiabilities: { raw: 541254 * CRORE, fmt: "5.41T" },
          inventory: { raw: 166941 * CRORE, fmt: "1.67T" },
          totalAssets: { raw: 2178140 * CRORE, fmt: "21.78T" },
        },
      ],
    });
    expect(out.length).toBe(2);

    expect(out[0].year).toBe(2026);
    expect(out[1].year).toBe(2023);

    expect(out[0].currentAssetsCr).toBeCloseTo(594249, 6);
    expect(out[0].currentLiabilitiesCr).toBeCloseTo(541254, 6);
    expect(out[0].inventoryCr).toBeCloseTo(166941, 6);
    expect(out[0].totalAssetsCr).toBeCloseTo(2178140, 6);
    expect(out[1].currentAssetsCr).toBeCloseTo(425296, 6);
  });

  test("Task 18-b: cash + goodwill cells parse when the module carries them (historical cell names)", () => {

    const out = extractBalanceSheet({
      balanceSheetStatements: [
        {
          endDate: { fmt: "2026-03-31" },
          cash: { raw: 137327 * CRORE },
          goodwill: { raw: 28462 * CRORE },
        },
      ],
    });
    expect(out[0].cashCr).toBeCloseTo(137327, 6);
    expect(out[0].goodwillCr).toBeCloseTo(28462, 6);

    const stripped = extractBalanceSheet({
      balanceSheetStatements: [{ endDate: { fmt: "2026-03-31" } }],
    });
    expect(stripped[0].cashCr).toBeNull();
    expect(stripped[0].goodwillCr).toBeNull();
  });

  test("null-safety: missing statement cells stay null (never guessed)", () => {
    const out = extractBalanceSheet({
      balanceSheetStatements: [
        {
          endDate: { fmt: "2025-03-31" },

        },
      ],
    });
    expect(out).toEqual([
      {
        year: 2025,
        currentAssetsCr: null,
        currentLiabilitiesCr: null,
        inventoryCr: null,
        totalAssetsCr: null,
        cashCr: null,
        goodwillCr: null,
      },
    ]);
  });

  test("empty / absent / malformed module → [] (summary keeps working)", () => {
    expect(extractBalanceSheet(null)).toEqual([]);
    expect(extractBalanceSheet(undefined)).toEqual([]);
    expect(extractBalanceSheet({})).toEqual([]);
    expect(extractBalanceSheet({ balanceSheetStatements: [] })).toEqual([]);
    expect(extractBalanceSheet({ balanceSheetStatements: "not-an-array" })).toEqual([]);
    expect(extractBalanceSheet(42)).toEqual([]);
    expect(extractBalanceSheet("junk")).toEqual([]);
  });

  test("statements without a parseable end date are skipped (cannot map to an FY)", () => {
    const out = extractBalanceSheet({
      balanceSheetStatements: [
        { totalCurrentAssets: { raw: 123 * CRORE } },
        { endDate: {}, totalCurrentAssets: { raw: 456 * CRORE } },
        { endDate: { fmt: "not-a-date" }, totalCurrentAssets: { raw: 789 * CRORE } },
        { endDate: { fmt: "2026-03-31" }, totalCurrentAssets: { raw: 100 * CRORE } },
      ],
    });
    expect(out.length).toBe(1);
    expect(out[0].year).toBe(2026);
    expect(out[0].currentAssetsCr).toBeCloseTo(100, 6);
  });

  test("v4.16.6: EVERY served year kept, latest-first (the old 5-year tail cap is deleted)", () => {
    const statements = [2021, 2022, 2023, 2024, 2025, 2026, 2027].map((y) => ({
      endDate: { fmt: `${y}-03-31` },
      totalCurrentAssets: { raw: y * CRORE },
    }));
    const out = extractBalanceSheet({ balanceSheetStatements: statements });
    expect(out.map((o) => o.year)).toEqual([2027, 2026, 2025, 2024, 2023, 2022, 2021]);

    const dup = extractBalanceSheet({
      balanceSheetStatements: [
        { endDate: { fmt: "2026-03-31" }, totalCurrentAssets: { raw: 1 * CRORE } },
        { endDate: { fmt: "2026-03-31" }, totalCurrentAssets: { raw: 2 * CRORE } },
      ],
    });
    expect(dup.length).toBe(1);
    expect(dup[0].currentAssetsCr).toBeCloseTo(2, 6);
  });

  test("raw-unit convention: plain fmt numbers parse as raw INR; junk raw → null", () => {
    const out = extractBalanceSheet({
      balanceSheetStatements: [
        {
          endDate: { fmt: "2026-03-31" },
          totalCurrentAssets: { fmt: "5942490000000" },
          totalCurrentLiabilities: { raw: Number.NaN },
          inventory: { fmt: "1.67T" },
        },
      ],
    });
    expect(out[0].currentAssetsCr).toBeCloseTo(594249, 6);
    expect(out[0].currentLiabilitiesCr).toBeNull();
    expect(out[0].inventoryCr).toBeNull();
  });
    test("v4.16.6 NO CAP: 8 served years → ALL 8 kept (the old 5-year tail cap is deleted)", () => {

    const statements = Array.from({ length: 8 }, (_, i) => ({
      maxAge: 1,
      endDate: { raw: 1680220800, fmt: `${2019 + i}-03-31` },
      totalCurrentAssets: { raw: (400000 + i) * CRORE, fmt: "4T" },
      totalCurrentLiabilities: { raw: (300000 + i) * CRORE, fmt: "3T" },
      inventory: { raw: (100000 + i) * CRORE, fmt: "1T" },
      totalAssets: { raw: (1500000 + i) * CRORE, fmt: "1.5T" },
    }));
    const out = extractBalanceSheet({ balanceSheetStatements: statements });
    expect(out).toHaveLength(8);
    expect(out[0].year).toBe(2026);
    expect(out[7].year).toBe(2019);
  });
});

describe("extractBalanceSheetTimeseries — fundamentals-timeseries response", () => {

  const shapeA = {
    timeseries: {
      result: {
        financialFundamentals: [
          {
            symbol: "RELIANCE.NS",
            type: "annualCurrentAssets",
            timestamp: [1680220800, 1774915200],
            data: [
              {
                dataId: 123,
                asOfDate: "2023-03-31",
                periodType: "12M",
                currencyCode: "INR",
                reportedValue: { raw: 425296 * CRORE, fmt: "4.25T" },
              },
              {
                dataId: 123,
                asOfDate: "2026-03-31",
                periodType: "12M",
                currencyCode: "INR",
                reportedValue: { raw: 594249 * CRORE, fmt: "5.94T" },
              },
            ],
          },
          {
            symbol: "RELIANCE.NS",
            type: "annualCurrentLiabilities",
            data: [
              { asOfDate: "2023-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 395743 * CRORE } },
              { asOfDate: "2026-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 541254 * CRORE } },
            ],
          },
          {
            symbol: "RELIANCE.NS",
            type: "annualInventory",
            data: [
              { asOfDate: "2026-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 166941 * CRORE } },
            ],
          },
          {
            symbol: "RELIANCE.NS",
            type: "annualTotalAssets",
            data: [
              { asOfDate: "2026-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 2178140 * CRORE } },
            ],
          },
        ],
      },
    },
  };

  test("merges the four types into one row per FY, INR → ₹ crore, latest first", () => {
    const out = extractBalanceSheetTimeseries(shapeA);
    expect(out.length).toBe(2);
    expect(out[0].year).toBe(2026);
    expect(out[0].currentAssetsCr).toBeCloseTo(594249, 6);
    expect(out[0].currentLiabilitiesCr).toBeCloseTo(541254, 6);
    expect(out[0].inventoryCr).toBeCloseTo(166941, 6);
    expect(out[0].totalAssetsCr).toBeCloseTo(2178140, 6);

    expect(out[1]).toEqual({
      year: 2023,
      currentAssetsCr: 425296,
      currentLiabilitiesCr: 395743,
      inventoryCr: null,
      totalAssetsCr: null,
      cashCr: null,
      goodwillCr: null,
    });
  });

  test("Task 18-b: annualCashAndCashEquivalents + annualGoodwill merge per year (live-probed serve)", () => {

    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: {
          financialFundamentals: [
            {
              type: "annualCashAndCashEquivalents",
              data: [2023, 2024, 2025, 2026].map((y) => ({
                asOfDate: `${y}-03-31`,
                periodType: "12M",
                currencyCode: "INR",
                reportedValue: { raw: RELIANCE_CASH[y] * CRORE },
              })),
            },
            {
              type: "annualGoodwill",
              data: [2023, 2024, 2025, 2026].map((y) => ({
                asOfDate: `${y}-03-31`,
                periodType: "12M",
                currencyCode: "INR",
                reportedValue: { raw: RELIANCE_GOODWILL[y] * CRORE },
              })),
            },
            {
              type: "annualCurrentAssets",
              data: [{ asOfDate: "2026-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 594249 * CRORE } }],
            },
          ],
        },
      },
    });
    expect(out.map((o) => o.year)).toEqual([2026, 2025, 2024, 2023]);

    for (const row of out) {
      expect(row.cashCr).toBeCloseTo(RELIANCE_CASH[row.year], 6);
      expect(row.goodwillCr).toBeCloseTo(RELIANCE_GOODWILL[row.year], 6);
    }

    expect(out.find((o) => o.year === 2026)?.currentAssetsCr).toBeCloseTo(594249, 6);
    expect(out.find((o) => o.year === 2025)?.currentAssetsCr).toBeNull();
  });

  test("Task 18-b: a year where the goodwill type serves nothing keeps goodwill null (honest)", () => {
    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: {
          financialFundamentals: [
            {
              type: "annualCashAndCashEquivalents",
              data: [{ asOfDate: "2026-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 672.8 * CRORE } }],
            },

          ],
        },
      },
    });
    expect(out).toEqual([
      {
        year: 2026,
        currentAssetsCr: null,
        currentLiabilitiesCr: null,
        inventoryCr: null,
        totalAssetsCr: null,
        cashCr: 672.8,
        goodwillCr: null,
      },
    ]);
  });

  test("quarterly points (periodType 3M) are skipped — annual series only", () => {
    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: {
          financialFundamentals: [
            {
              type: "annualCurrentAssets",
              data: [
                { asOfDate: "2025-06-30", periodType: "3M", currencyCode: "INR", reportedValue: { raw: 5 * CRORE } },
                { asOfDate: "2025-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 4 * CRORE } },
              ],
            },
          ],
        },
      },
    });
    expect(out.length).toBe(1);
    expect(out[0].year).toBe(2025);
    expect(out[0].currentAssetsCr).toBeCloseTo(4, 6);
  });

  test("non-INR points are skipped (honest null — never converted, never guessed)", () => {
    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: {
          financialFundamentals: [
            {
              type: "annualCurrentAssets",
              data: [
                { asOfDate: "2025-03-31", periodType: "12M", currencyCode: "USD", reportedValue: { raw: 4 * CRORE } },
                { asOfDate: "2024-03-31", periodType: "12M", reportedValue: { raw: 3 * CRORE } },
              ],
            },
          ],
        },
      },
    });
    expect(out).toEqual([
      { year: 2024, currentAssetsCr: 3, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: null, goodwillCr: null },
    ]);
  });

  test("unknown / renamed types and malformed points are ignored", () => {
    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: {
          financialFundamentals: [
            { type: "annualSomethingNew", data: [{ asOfDate: "2025-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 1 } }] },
            { type: "annualInventory", data: "not-an-array" },
            { type: "annualInventory", data: [null, 42, { junk: true }] },
            { type: "annualInventory", data: [{ asOfDate: "no-year", reportedValue: { raw: 1 * CRORE } }] },
            { type: "annualInventory", data: [{ asOfDate: "1899-03-31", reportedValue: { raw: 1 * CRORE } }] },
            { type: "annualInventory", data: [{ asOfDate: "2025-03-31", reportedValue: {} }] },
          ],
        },
      },
    });
    expect(out).toEqual([
      { year: 2025, currentAssetsCr: null, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: null, goodwillCr: null },
    ]);
  });

  test("shape B (array of per-type results) is tolerated", () => {
    const out = extractBalanceSheetTimeseries({
      timeseries: {
        result: [
          {
            type: "annualCurrentAssets",
            annualCurrentAssets: [{ asOfDate: "2025-03-31", periodType: "12M", currencyCode: "INR", reportedValue: { raw: 2 * CRORE } }],
          },
        ],
      },
    });
    expect(out).toEqual([
      { year: 2025, currentAssetsCr: 2, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: null, goodwillCr: null },
    ]);
  });

  test("malformed / absent body → []", () => {
    expect(extractBalanceSheetTimeseries(null)).toEqual([]);
    expect(extractBalanceSheetTimeseries({})).toEqual([]);
    expect(extractBalanceSheetTimeseries({ timeseries: {} })).toEqual([]);
    expect(extractBalanceSheetTimeseries({ timeseries: { result: null } })).toEqual([]);
    expect(extractBalanceSheetTimeseries({ timeseries: { result: { financialFundamentals: null } } })).toEqual([]);
    expect(extractBalanceSheetTimeseries("junk")).toEqual([]);
  });

  test("v4.16.6: EVERY served FY kept, descending (the old 5-year tail cap is deleted)", () => {
    const data = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => ({
      asOfDate: `${y}-03-31`,
      periodType: "12M",
      currencyCode: "INR",
      reportedValue: { raw: y * CRORE },
    }));
    const out = extractBalanceSheetTimeseries({
      timeseries: { result: { financialFundamentals: [{ type: "annualCurrentAssets", data }] } },
    });
    expect(out.map((o) => o.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020]);
  });
});

describe("fillBalanceSheetGaps — screener-primary, null-only fill", () => {
  const row = (year: number, over: Partial<YearlyFinancials> = {}): YearlyFinancials => ({
    fiscalYear: `FY${year}`,
    year,
    currentAssets: null,
    currentLiabilities: null,
    inventory: null,
    cash: null,
    goodwill: null,
    ...over,
  });

  const bs: YahooBalanceSheetYear[] = [
    { year: 2026, currentAssetsCr: 594249, currentLiabilitiesCr: 541254, inventoryCr: 166941, totalAssetsCr: 2178140, cashCr: 137327, goodwillCr: 28462 },
    { year: 2025, currentAssetsCr: 499270, currentLiabilitiesCr: 453737, inventoryCr: 146062, totalAssetsCr: 1950121, cashCr: 100645, goodwillCr: 24530 },
    { year: 1999, currentAssetsCr: 1, currentLiabilitiesCr: 1, inventoryCr: 1, totalAssetsCr: 1, cashCr: 1, goodwillCr: 1 },
  ];

  test("fills ONLY null cells with the matching Yahoo FY values", () => {
    const rows = [row(2026), row(2025)];
    const res = fillBalanceSheetGaps(rows, bs);
    expect(res.rows[0].currentAssets).toBeCloseTo(594249, 6);
    expect(res.rows[0].currentLiabilities).toBeCloseTo(541254, 6);
    expect(res.rows[0].inventory).toBeCloseTo(166941, 6);
    expect(res.rows[1].currentAssets).toBeCloseTo(499270, 6);
    expect(res.filledYears).toEqual([2025, 2026]);
    expect(res.fieldsFilled).toEqual({ currentAssets: 2, currentLiabilities: 2, inventory: 2, cash: 2, goodwill: 2 });
    expect(res.caClFilledYears).toEqual([2025, 2026]);
    expect(res.cashFilledYears).toEqual([2025, 2026]);
    expect(res.goodwillFilledYears).toEqual([2025, 2026]);
  });

  test("screener stays PRIMARY — non-null values are never overwritten", () => {
    const rows = [
      row(2026, { currentAssets: 111 }),
      row(2025, { currentAssets: 222, currentLiabilities: 333, inventory: 444 }),
    ];
    const res = fillBalanceSheetGaps(rows, bs);
    expect(res.rows[0].currentAssets).toBe(111);
    expect(res.rows[0].currentLiabilities).toBeCloseTo(541254, 6);
    expect(res.rows[0].inventory).toBeCloseTo(166941, 6);
    expect(res.rows[1].currentAssets).toBe(222);
    expect(res.rows[1].currentLiabilities).toBe(333);
    expect(res.rows[1].inventory).toBe(444);
    expect(res.fieldsFilled).toEqual({ currentAssets: 0, currentLiabilities: 1, inventory: 1, cash: 2, goodwill: 2 });
    expect(res.filledYears).toEqual([2025, 2026]);
    expect(res.caClFilledYears).toEqual([2026]);
  });

  test("rows whose FY has no Yahoo statement are untouched", () => {
    const rows = [row(2012), row(1999)];
    const res = fillBalanceSheetGaps(rows, bs);
    expect(res.rows[0].currentAssets).toBeNull();
    expect(res.rows[1].currentAssets).toBeCloseTo(1, 6);
    expect(res.filledYears).toEqual([1999]);
  });

  test("empty Yahoo data → same rows, zero fills (honest nulls)", () => {
    const rows = [row(2026)];
    for (const empty of [[], null as unknown as YahooBalanceSheetYear[]]) {
      const res = fillBalanceSheetGaps(rows, empty);
      expect(res.rows).toBe(rows);
      expect(res.rows[0].currentAssets).toBeNull();
      expect(res.rows[0].cash).toBeNull();
      expect(res.rows[0].goodwill).toBeNull();
      expect(res.filledYears).toEqual([]);
      expect(res.fieldsFilled).toEqual({ currentAssets: 0, currentLiabilities: 0, inventory: 0, cash: 0, goodwill: 0 });
      expect(res.caClFilledYears).toEqual([]);
      expect(res.cashFilledYears).toEqual([]);
      expect(res.goodwillFilledYears).toEqual([]);
    }
  });

  test("pure: input rows are never mutated", () => {
    const rows = [row(2026), row(2025)];
    fillBalanceSheetGaps(rows, bs);
    expect(rows[0].currentAssets).toBeNull();
    expect(rows[0].currentLiabilities).toBeNull();
    expect(rows[0].inventory).toBeNull();
    expect(rows[0].cash).toBeNull();
    expect(rows[0].goodwill).toBeNull();
    expect(rows[1].currentAssets).toBeNull();
  });

  test("Yahoo cells that are themselves null leave the row honest-null", () => {
    const res = fillBalanceSheetGaps(
      [row(2024)],
      [{ year: 2024, currentAssetsCr: 100, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: null, goodwillCr: null }],
    );
    expect(res.rows[0].currentAssets).toBeCloseTo(100, 6);
    expect(res.rows[0].currentLiabilities).toBeNull();
    expect(res.rows[0].inventory).toBeNull();
    expect(res.rows[0].cash).toBeNull();
    expect(res.rows[0].goodwill).toBeNull();
    expect(res.fieldsFilled).toEqual({ currentAssets: 1, currentLiabilities: 0, inventory: 0, cash: 0, goodwill: 0 });
    expect(res.cashFilledYears).toEqual([]);
    expect(res.goodwillFilledYears).toEqual([]);
  });
});

describe("fillBalanceSheetGaps — Task 18-b per-year cash + goodwill", () => {
  const row = (year: number, over: Partial<YearlyFinancials> = {}): YearlyFinancials => ({
    fiscalYear: `FY${year}`,
    year,
    revenue: 1000,
    currentAssets: null,
    currentLiabilities: null,
    inventory: null,
    cash: null,
    goodwill: null,
    ...over,
  });

  const liveBs: YahooBalanceSheetYear[] = [2023, 2024, 2025, 2026].map((y) => ({
    year: y,
    currentAssetsCr: null,
    currentLiabilitiesCr: null,
    inventoryCr: null,
    totalAssetsCr: null,
    cashCr: RELIANCE_CASH[y],
    goodwillCr: RELIANCE_GOODWILL[y],
  }));

  test("per-year cash + goodwill fill EVERY served year, not just the latest FY", () => {

    const rows = [
      row(2023),
      row(2024),
      row(2025),
      row(2026, { cash: 137999 }),
    ];
    const res = fillBalanceSheetGaps(rows, liveBs);
    for (const r of res.rows) {
      if (r.year === 2026) {
        expect(r.cash).toBe(137999);
      } else {
        expect(r.cash).toBeCloseTo(RELIANCE_CASH[r.year], 6);
      }
      expect(r.goodwill).toBeCloseTo(RELIANCE_GOODWILL[r.year], 6);
    }
    expect(res.cashFilledYears).toEqual([2023, 2024, 2025]);
    expect(res.goodwillFilledYears).toEqual([2023, 2024, 2025, 2026]);
    expect(res.fieldsFilled.cash).toBe(3);
    expect(res.fieldsFilled.goodwill).toBe(4);
  });

  test("a stored value from ANY source (schedules / deep-history / curated) is never overwritten", () => {
    const rows = [
      row(2024, { cash: 93540.55 }),
      row(2025, { goodwill: 24999 }),
    ];
    const res = fillBalanceSheetGaps(rows, liveBs);
    expect(res.rows[0].cash).toBe(93540.55);
    expect(res.rows[1].goodwill).toBe(24999);
    expect(res.rows[0].goodwill).toBeCloseTo(RELIANCE_GOODWILL[2024], 6);
    expect(res.rows[1].cash).toBeCloseTo(RELIANCE_CASH[2025], 6);
    expect(res.cashFilledYears).toEqual([2025]);
    expect(res.goodwillFilledYears).toEqual([2024]);
  });

  test("years where Yahoo serves nothing stay null (honest)", () => {

    const rows = [row(2021), row(2022), row(2023)];
    const res = fillBalanceSheetGaps(rows, liveBs);
    expect(res.rows[0].cash).toBeNull();
    expect(res.rows[0].goodwill).toBeNull();
    expect(res.rows[1].cash).toBeNull();
    expect(res.rows[1].goodwill).toBeNull();
    expect(res.rows[2].cash).toBeCloseTo(RELIANCE_CASH[2023], 6);
    expect(res.rows[2].goodwill).toBeCloseTo(RELIANCE_GOODWILL[2023], 6);
    expect(res.filledYears).toEqual([2023]);
  });

  test("goodwill filled ONLY where served — a null Yahoo goodwill cell stays null", () => {
    const bs: YahooBalanceSheetYear[] = [
      { year: 2026, currentAssetsCr: null, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: 672.8, goodwillCr: null },
      { year: 2025, currentAssetsCr: null, currentLiabilitiesCr: null, inventoryCr: null, totalAssetsCr: null, cashCr: 444.6, goodwillCr: 219.6 },
    ];
    const res = fillBalanceSheetGaps([row(2026), row(2025)], bs);
    expect(res.rows[0].cash).toBeCloseTo(672.8, 6);
    expect(res.rows[0].goodwill).toBeNull();
    expect(res.rows[1].cash).toBeCloseTo(444.6, 6);
    expect(res.rows[1].goodwill).toBeCloseTo(219.6, 6);
    expect(res.goodwillFilledYears).toEqual([2025]);
  });

  test("scoped fill (the analysis-bundle fast path): ONLY cash/goodwill filled, CA/CL untouched", () => {
    const rows = [row(2026), row(2025)];
    const fullBs: YahooBalanceSheetYear[] = [
      { year: 2026, currentAssetsCr: 594249, currentLiabilitiesCr: 541254, inventoryCr: 166941, totalAssetsCr: 2178140, cashCr: 137327, goodwillCr: 28462 },
      { year: 2025, currentAssetsCr: 499270, currentLiabilitiesCr: 453737, inventoryCr: 146062, totalAssetsCr: 1950121, cashCr: 100645, goodwillCr: 24530 },
    ];
    const res = fillBalanceSheetGaps(rows, fullBs, ["cash", "goodwill"]);

    expect(res.rows[0].cash).toBeCloseTo(137327, 6);
    expect(res.rows[0].goodwill).toBeCloseTo(28462, 6);
    expect(res.rows[1].cash).toBeCloseTo(100645, 6);
    expect(res.rows[1].goodwill).toBeCloseTo(24530, 6);

    expect(res.rows[0].currentAssets).toBeNull();
    expect(res.rows[0].currentLiabilities).toBeNull();
    expect(res.rows[0].inventory).toBeNull();
    expect(res.rows[1].currentAssets).toBeNull();
    expect(res.fieldsFilled).toEqual({ currentAssets: 0, currentLiabilities: 0, inventory: 0, cash: 2, goodwill: 2 });
    expect(res.caClFilledYears).toEqual([]);
    expect(res.cashFilledYears).toEqual([2025, 2026]);
    expect(res.goodwillFilledYears).toEqual([2025, 2026]);

    const none = fillBalanceSheetGaps([row(2026)], fullBs, []);
    expect(none.rows[0].cash).toBeNull();
    expect(none.fieldsFilled).toEqual({ currentAssets: 0, currentLiabilities: 0, inventory: 0, cash: 0, goodwill: 0 });
  });

  test("scoped fill never overwrites even in scope: a stored cash/goodwill value wins", () => {
    const rows = [row(2026, { cash: 111, goodwill: 222 })];
    const res = fillBalanceSheetGaps(rows, liveBs.filter((b) => b.year === 2026), ["cash", "goodwill"]);
    expect(res.rows[0].cash).toBe(111);
    expect(res.rows[0].goodwill).toBe(222);
    expect(res.cashFilledYears).toEqual([]);
    expect(res.goodwillFilledYears).toEqual([]);
  });
});
