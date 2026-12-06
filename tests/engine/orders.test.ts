import { describe, expect, test } from "bun:test";
import { classifyOrderSignificance, assessOrder, buildOrderBookAnalysis } from "../../src/lib/engine/orders";
import type { OrderRecord, OrderBookYearRecord } from "../../src/lib/engine/types";
import { compounder, compounderProfile, bankYears, bankProfile, gapperYears, profile, fy, approx } from "./fixtures";

function order(over: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: "o-1",
    announcedOn: "2024-06-01",
    orderValueCr: 50,
    customer: "Ministry of Defence",
    customerType: "government",
    orderType: "supply contract",
    executionMonths: 12,
    expectedCompletion: null,
    source: "exchange filing",
    sourceRef: null,
    note: null,
    flaggedEstimate: false,
    ...over,
  };
}

function obYear(year: number, orderBookCr: number, orderIntakeCr: number | null = null): OrderBookYearRecord {
  return { year, fiscalYear: `FY${year}`, orderBookCr, orderIntakeCr, source: "annual report" };
}

function intakeOnlyYear(year: number, orderIntakeCr: number | null): OrderBookYearRecord {
  return {
    year,
    fiscalYear: `FY${year}`,
    orderBookCr: null as unknown as number,
    orderIntakeCr,
    source: "order-tracker bridge (news-announced intake)",
  };
}

describe("classifyOrderSignificance — bands from the revenue ratio", () => {
  test("revenue-ratio ladder: ≥20 VERY SIGNIFICANT, ≥10 SIGNIFICANT, ≥3 MODERATE, else SMALL", () => {
    expect(classifyOrderSignificance(25, 5)).toBe("VERY SIGNIFICANT");
    expect(classifyOrderSignificance(20, null)).toBe("VERY SIGNIFICANT");
    expect(classifyOrderSignificance(19.9, 5)).toBe("SIGNIFICANT");
    expect(classifyOrderSignificance(10, null)).toBe("SIGNIFICANT");
    expect(classifyOrderSignificance(3, null)).toBe("MODERATE");
    expect(classifyOrderSignificance(2.9, 5)).toBe("SMALL");
  });

  test("market-cap ratio can ESCALATE a SIGNIFICANT order to VERY SIGNIFICANT", () => {

    expect(classifyOrderSignificance(12, 15)).toBe("VERY SIGNIFICANT");

    expect(classifyOrderSignificance(12, 9.9)).toBe("SIGNIFICANT");
  });

  test("market-cap ratio can never DEMOTE a band", () => {
    expect(classifyOrderSignificance(25, 0.5)).toBe("VERY SIGNIFICANT");
    expect(classifyOrderSignificance(12, 0.5)).toBe("SIGNIFICANT");
  });

  test("escalation still requires the revenue ratio to be ≥10% — mcap alone cannot classify", () => {
    expect(classifyOrderSignificance(9.9, 100)).toBe("MODERATE");
  });

  test("both ratios null → DATA UNAVAILABLE", () => {
    expect(classifyOrderSignificance(null, null)).toBe("DATA UNAVAILABLE");
  });

  test("revenue ratio missing but market cap present → DATA UNAVAILABLE (never a fabricated SMALL)", () => {

    expect(classifyOrderSignificance(null, 50)).toBe("DATA UNAVAILABLE");
  });
});

describe("assessOrder — one order vs company size", () => {
  test("computes all three ratios and spreads the original order fields", () => {
    const a = assessOrder(order({ orderValueCr: 50, id: "x9", customer: "Indian Railways" }), 200, 500, 250, 18.5, 30);
    expect(a.orderToRevenuePct).toBe(25);
    expect(a.orderToMarketCapPct).toBe(10);
    expect(a.orderToOrderBookPct).toBe(20);
    expect(a.id).toBe("x9");
    expect(a.customer).toBe("Indian Railways");
    expect(a.orderValueCr).toBe(50);
    expect(a.executionMonths).toBe(12);
    expect(a.flaggedEstimate).toBe(false);
  });

  test("significance verdict + significanceWhy states formula, actual and thresholds in words", () => {
    const a = assessOrder(order({ orderValueCr: 50 }), 200, 500, 250, null, null);
    expect(a.significance).toBe("VERY SIGNIFICANT");
    expect(a.significanceWhy).toContain("Order ₹50 cr ÷ annual revenue ₹200 cr = 25.0% of revenue");
    expect(a.significanceWhy).toContain("Thresholds: ≥ 20% VERY SIGNIFICANT · ≥ 10% SIGNIFICANT · ≥ 3% MODERATE · below 3% SMALL");
    expect(a.significanceWhy).toContain("Order ÷ market cap = 10.0%");
  });

  test("margin expectation comes from the company's own EBITDA margin, labelled ESTIMATE", () => {
    const a = assessOrder(order(), 200, 500, null, 18.5, null);
    expect(a.estimatedMarginPct).toBe(18.5);
    expect(a.estimatedMarginNote).toContain("ESTIMATE");
    expect(a.estimatedMarginNote).toContain("5-year average EBITDA margin (18.5%)");
    expect(a.estimatedMarginNote).toContain("not a disclosed contract margin");
  });

  test("margin history unavailable → honest refusal, no invented margin", () => {
    const a = assessOrder(order(), 200, 500, null, null, null);
    expect(a.estimatedMarginPct).toBeNull();
    expect(a.estimatedMarginNote).toContain("Margin expectation not estimable");
  });

  test("execution period converts the order into per-year revenue flow (ESTIMATE)", () => {

    const a = assessOrder(order({ orderValueCr: 30, executionMonths: 24 }), 100, 500, null, null, null);
    expect(a.riskNotes.join(" ")).toContain("Execution period 24 months");
    expect(a.riskNotes.join(" ")).toContain("roughly 15.0% of one year's revenue per year if spread evenly (ESTIMATE)");
  });

  test("execution months = 0 → no per-year estimate, just the period note", () => {
    const a = assessOrder(order({ executionMonths: 0 }), 100, 500, null, null, null);
    expect(a.riskNotes.join(" ")).toContain("Execution period 0 months");
    expect(a.riskNotes.join(" ")).not.toContain("per year");
  });

  test("execution period undisclosed → timing cannot be estimated", () => {
    const a = assessOrder(order({ executionMonths: null }), 100, 500, null, null, null);
    expect(a.riskNotes.join(" ")).toContain("Execution period undisclosed — revenue timing cannot be estimated");
  });

  test("order-book contribution note only when a disclosed order book exists", () => {
    const withOb = assessOrder(order({ orderValueCr: 50 }), 200, 500, 250, null, null);
    expect(withOb.orderToOrderBookPct).toBe(20);
    expect(withOb.riskNotes.join(" ")).toContain("Order adds 20.0% to the disclosed order book");

    const noOb = assessOrder(order(), 200, 500, null, null, null);
    expect(noOb.orderToOrderBookPct).toBeNull();
    expect(noOb.riskNotes.join(" ")).not.toContain("disclosed order book");

    const zeroOb = assessOrder(order(), 200, 500, 0, null, null);
    expect(zeroOb.orderToOrderBookPct).toBeNull();
  });

  test("working-capital note only when receivable days exceed 60", () => {
    const slow = assessOrder(order(), 200, 500, null, null, 100);
    expect(slow.riskNotes.join(" ")).toContain("Working capital: receivable days run at 100");
    expect(slow.riskNotes.join(" ")).toContain("upfront working capital");

    const fast = assessOrder(order(), 200, 500, null, null, 30);
    expect(fast.riskNotes.join(" ")).not.toContain("Working capital");

    const unknown = assessOrder(order(), 200, 500, null, null, null);
    expect(unknown.riskNotes.join(" ")).not.toContain("Working capital");
  });

  test("government / PSU customers carry a timing-risk note; private does not", () => {
    expect(assessOrder(order({ customerType: "government" }), 200, 500, null, null, null).riskNotes.join(" ")).toContain(
      "Customer is a government entity"
    );
    expect(assessOrder(order({ customerType: "PSU" }), 200, 500, null, null, null).riskNotes.join(" ")).toContain("Customer is a PSU");
    const priv = assessOrder(order({ customerType: "private", customer: "Tata Motors" }), 200, 500, null, null, null);
    expect(priv.riskNotes.join(" ")).not.toContain("government entity");
    expect(priv.riskNotes.join(" ")).not.toContain("Customer is a PSU");
  });

  test("company-stated estimate orders are flagged", () => {
    const a = assessOrder(order({ flaggedEstimate: true }), 200, 500, null, null, null);
    expect(a.riskNotes.join(" ")).toContain("company-stated estimate (flagged ESTIMATE");
  });

  test("revenue unavailable → ratio null (never 0), honest DATA UNAVAILABLE significance", () => {
    const a = assessOrder(order(), null, 500, null, null, null);
    expect(a.orderToRevenuePct).toBeNull();
    expect(a.significance).toBe("DATA UNAVAILABLE");
    expect(a.significanceWhy).toContain("Annual revenue unavailable — ratio not computable");
    expect(a.significanceWhy).not.toContain("÷ annual revenue");
  });

  test("zero or missing market cap → mcap ratio null and not claimed in the why", () => {
    const zero = assessOrder(order(), 200, 0, null, null, null);
    expect(zero.orderToMarketCapPct).toBeNull();
    expect(zero.significanceWhy).not.toContain("Order ÷ market cap");
    const missing = assessOrder(order(), 200, null, null, null, null);
    expect(missing.orderToMarketCapPct).toBeNull();
  });

  test("SMALL order: risk note set stays minimal but always explains the execution period", () => {
    const a = assessOrder(order({ orderValueCr: 1, customerType: "private", customer: "Acme Pvt Ltd" }), 200, 500, null, null, 30);
    expect(a.significance).toBe("SMALL");
    expect(a.riskNotes.length).toBe(1);
    expect(a.riskNotes[0]).toContain("Execution period 12 months");
  });
});

describe("buildOrderBookAnalysis — order-driven company with disclosures", () => {
  const financials = compounder();
  const orders = [
    order({ id: "o1", announcedOn: "2024-06-01", orderValueCr: 60, customer: "Ministry of Defence", customerType: "government" }),
    order({ id: "o2", announcedOn: "2023-10-15", orderValueCr: 40, customer: "Ministry of Defence", customerType: "PSU" }),
    order({ id: "o3", announcedOn: "2022-01-05", orderValueCr: 200, customer: "Tata Motors", customerType: "private", executionMonths: null }),
    order({ id: "o4", announcedOn: "2025-03-01", orderValueCr: 15, customer: "Export Co", customerType: "export" }),
  ];

  const obYears = [obYear(2025, 500, 200), obYear(2023, 300, 100), obYear(2024, 400, null)];
  const r = buildOrderBookAnalysis(compounderProfile(), financials, orders, obYears);

  test("status ORDER-DRIVEN with counts of both sources", () => {
    expect(r.status).toBe("ORDER-DRIVEN");
    expect(r.statusWhy).toContain("4 order announcements + 3 order-book disclosures");
  });

  test("latest fiscal year, order book, growth and geometric CAGR", () => {
    expect(r.latestFiscalYear).toBe("FY2025");
    expect(r.orderBookCr).toBe(500);
    expect(r.prevOrderBookCr).toBe(400);
    expect(r.orderBookGrowthPct).toBe(25);

    expect(approx(r.orderBookCagrPct, 29.1, 0.05)).toBe(true);
  });

  test("§11 coverage ratios and revenue visibility (ESTIMATE) against latest revenue", () => {
    expect(r.revenueCr).toBe(404.56);
    expect(approx(r.obToRevenuePct, (500 / 404.56) * 100, 0.05)).toBe(true);
    expect(approx(r.intakeToRevenuePct, (200 / 404.56) * 100, 0.05)).toBe(true);
    expect(approx(r.revenueVisibilityYears, 500 / 404.56, 0.001)).toBe(true);
    expect(r.orderIntakeCr).toBe(200);
  });

  test("trend is year-sorted with per-year growth, book/revenue and intake/revenue", () => {
    expect(r.trend.map((t) => t.year)).toEqual([2023, 2024, 2025]);
    expect(r.trend[0].growthPct).toBeNull();
    expect(approx(r.trend[1].growthPct, 33.333, 0.01)).toBe(true);
    expect(approx(r.trend[2].growthPct, 25, 0.01)).toBe(true);

    expect(approx(r.trend[0].bookToRevenuePct, (300 / 305.9) * 100, 0.05)).toBe(true);
    expect(approx(r.trend[1].bookToRevenuePct, (400 / 351.79) * 100, 0.05)).toBe(true);
    expect(approx(r.trend[2].bookToRevenuePct, (500 / 404.56) * 100, 0.05)).toBe(true);

    expect(r.trend[1].orderIntakeCr).toBeNull();
    expect(r.trend[1].intakeToRevenuePct).toBeNull();
    expect(approx(r.trend[0].intakeToRevenuePct, (100 / 305.9) * 100, 0.05)).toBe(true);
  });

  test("undisclosed intake triggers an honesty note", () => {
    expect(r.notes.some((n) => n.includes("not disclosed"))).toBe(true);
    expect(r.notes.some((n) => n.includes("empty rather than being assumed zero"))).toBe(true);
  });

  test("assessments inherit the company-level inputs: EBITDA margin (ESTIMATE) and receivable days", () => {
    expect(r.orders.length).toBe(4);
    for (const a of r.orders) {
      expect(approx(a.estimatedMarginPct, 25, 0.01)).toBe(true);
      expect(a.riskNotes.join(" ")).toContain("Working capital");
    }
  });

  test("assessments are ordered most-recent-first", () => {
    expect(r.orders.map((o) => o.id)).toEqual(["o4", "o1", "o2", "o3"]);
  });

  test("recent 12-month window ends at the data's asOf 2025-03-31 (pre-window orders excluded)", () => {

    expect(r.recent12mCount).toBe(2);
    expect(r.recent12mValueCr).toBe(75);

    expect(r.largestOrder?.id).toBe("o3");
    expect(r.largestOrder?.orderValueCr).toBe(200);

    expect(r.recentWindowEndsAt).toBe("2025-03-31");
  });

  test("customer concentration across named announced orders", () => {
    expect(r.topCustomers.map((c) => c.name)).toEqual(["Tata Motors", "Ministry of Defence", "Export Co"]);
    expect(r.topCustomers[0].valueCr).toBe(200);
    expect(approx(r.customerConcentrationPct, (200 / 315) * 100, 0.05)).toBe(true);
  });
});

describe("buildOrderBookAnalysis — orders without order-book disclosure", () => {
  const r = buildOrderBookAnalysis(
    compounderProfile(),
    compounder(),
    [order({ orderValueCr: 60 }), order({ orderValueCr: 40, announcedOn: "2023-10-15" })],
    []
  );

  test("ORDER-DRIVEN status with the honest 'no order-book disclosure' explanation", () => {
    expect(r.status).toBe("ORDER-DRIVEN");
    expect(r.statusWhy).toContain("2 order announcements collected, but no full order-book disclosure");
    expect(r.statusWhy).toContain("never estimated from announcements alone");
    expect(r.notes.some((n) => n.includes("coverage/visibility ratios stay unavailable"))).toBe(true);
  });

  test("order-book metrics stay null — never estimated from announcements", () => {
    expect(r.orderBookCr).toBeNull();
    expect(r.prevOrderBookCr).toBeNull();
    expect(r.orderBookGrowthPct).toBeNull();
    expect(r.orderBookCagrPct).toBeNull();
    expect(r.obToRevenuePct).toBeNull();
    expect(r.revenueVisibilityYears).toBeNull();
    expect(r.orderIntakeCr).toBeNull();
    expect(r.intakeToRevenuePct).toBeNull();
    expect(r.trend).toEqual([]);
    expect(r.orders[0].orderToOrderBookPct).toBeNull();
  });
});

describe("buildOrderBookAnalysis — no order data at all", () => {
  test("consumer-style sector gets the 'not contract-driven' wording, never a zero score", () => {
    const r = buildOrderBookAnalysis(profile({ sector: "IT" }), compounder(), [], []);
    expect(r.status).toBe("NO ORDER DATA");
    expect(r.statusWhy).toContain("usually do not run on a disclosed order book");
    expect(r.statusWhy).toContain("rather than scored as zero potential");
    expect(r.notes.some((n) => n.includes("NONE FOUND"))).toBe(true);
  });

  test("the production sector spelling 'Information Technology' (TCS/INFY) gets the SAME consumer-style wording (review F7)", () => {
    const r = buildOrderBookAnalysis(profile({ sector: "Information Technology" }), compounder(), [], []);
    expect(r.status).toBe("NO ORDER DATA");
    expect(r.statusWhy).toContain("usually do not run on a disclosed order book");
    expect(r.statusWhy).toContain("rather than scored as zero potential");
    expect(r.statusWhy).toContain("Information Technology businesses of this type");
  });

  test("other sectors get the generic wording — no order book is invented", () => {
    const r = buildOrderBookAnalysis(profile({ sector: "Materials" }), compounder(), [], []);
    expect(r.status).toBe("NO ORDER DATA");
    expect(r.statusWhy).toContain("no order book is invented");
  });

  test("everything empty → no crash, honest nulls throughout", () => {
    const r = buildOrderBookAnalysis(profile(), [], [], []);
    expect(r.status).toBe("NO ORDER DATA");
    expect(r.revenueCr).toBeNull();
    expect(r.latestFiscalYear).toBeNull();
    expect(r.orders).toEqual([]);
    expect(r.recent12mValueCr).toBeNull();
    expect(r.recent12mCount).toBe(0);
    expect(r.largestOrder).toBeNull();
    expect(r.topCustomers).toEqual([]);
    expect(r.customerConcentrationPct).toBeNull();
    expect(r.orderBookCagrPct).toBeNull();
  });
});

describe("buildOrderBookAnalysis — CAGR honesty rules", () => {
  test("fewer than 3 disclosed points → CAGR null (not a 2-point ratio)", () => {
    const r = buildOrderBookAnalysis(profile(), compounder(), [], [obYear(2024, 300), obYear(2025, 400)]);
    expect(r.orderBookCr).toBe(400);
    expect(r.orderBookCagrPct).toBeNull();
    expect(approx(r.orderBookGrowthPct, 33.33, 0.01)).toBe(true);
  });

  test("zero starting book → growth and CAGR null (division by zero is refused, not Infinity)", () => {
    const r = buildOrderBookAnalysis(profile(), compounder(), [], [obYear(2023, 0), obYear(2024, 50), obYear(2025, 60)]);
    expect(r.orderBookCagrPct).toBeNull();
    expect(r.trend[1].growthPct).toBeNull();
    expect(approx(r.trend[2].growthPct, 20, 0.01)).toBe(true);
  });
});

describe("buildOrderBookAnalysis — missing / hostile data", () => {
  test("latest revenue null → all revenue-based ratios null, order sizing refused", () => {
    const financials = [fy({ fiscalYear: "FY2024", year: 2024, revenue: 100 }), fy({ fiscalYear: "FY2025", year: 2025, revenue: null })];
    const r = buildOrderBookAnalysis(profile(), financials, [order({ orderValueCr: 60 })], [obYear(2025, 400, 100)]);
    expect(r.revenueCr).toBeNull();
    expect(r.obToRevenuePct).toBeNull();
    expect(r.intakeToRevenuePct).toBeNull();
    expect(r.revenueVisibilityYears).toBeNull();
    expect(r.trend[0].bookToRevenuePct).toBeNull();
    expect(r.orders[0].orderToRevenuePct).toBeNull();
    expect(r.orders[0].significance).toBe("DATA UNAVAILABLE");
  });

  test("lenders never get an EBITDA-margin estimate (a spread is not a margin)", () => {
    const r = buildOrderBookAnalysis(bankProfile(), bankYears(), [order({ orderValueCr: 60 })], [obYear(2025, 400)]);
    expect(r.orders[0].estimatedMarginPct).toBeNull();
    expect(r.orders[0].estimatedMarginNote).toContain("Margin expectation not estimable");
  });

  test("gapper fixture — null EBITDA years are skipped, margin computed only from available rows", () => {

    const r = buildOrderBookAnalysis(profile(), gapperYears(), [order({ orderValueCr: 30 })], []);
    expect(approx(r.orders[0].estimatedMarginPct, 16.235294, 0.001)).toBe(true);

    expect(r.orders[0].riskNotes.join(" ")).not.toContain("Working capital");
  });

  test("orders announced exactly at the window edge are included", () => {
    const r = buildOrderBookAnalysis(
      profile(),
      compounder(),
      [order({ announcedOn: "2024-03-31", orderValueCr: 10 }), order({ announcedOn: "2025-03-31", orderValueCr: 20 })],
      []
    );
    expect(r.recent12mCount).toBe(2);
    expect(r.recent12mValueCr).toBe(30);
  });

  test("empty customer names do not create customer-concentration entries", () => {
    const r = buildOrderBookAnalysis(
      profile(),
      compounder(),
      [order({ customer: "  ", orderValueCr: 10 }), order({ customer: "", orderValueCr: 10 })],
      []
    );
    expect(r.topCustomers).toEqual([]);
    expect(r.customerConcentrationPct).toBeNull();
  });

  test("orders present but none in the recent window → recent value null, count 0", () => {
    const r = buildOrderBookAnalysis(
      profile(),
      compounder(),
      [order({ announcedOn: "2021-01-01", orderValueCr: 10 })],
      [obYear(2025, 400)]
    );
    expect(r.recent12mCount).toBe(0);
    expect(r.recent12mValueCr).toBeNull();
  });
});

describe("buildOrderBookAnalysis — null-level (intake-only) years never fabricate book math", () => {
  test("intake-only years are excluded from trend/growth/CAGR/book-to-revenue; their intake still counts", () => {
    const obYears = [obYear(2023, 300, 100), obYear(2024, 400, 150), intakeOnlyYear(2025, 220)];
    const r = buildOrderBookAnalysis(profile(), compounder(), [], obYears);

    expect(r.trend.map((t) => t.year)).toEqual([2023, 2024]);

    expect(r.orderBookCr).toBe(400);
    expect(r.prevOrderBookCr).toBe(300);
    expect(approx(r.orderBookGrowthPct, 33.333, 0.01)).toBe(true);
    expect(r.orderBookCagrPct).toBeNull();
    expect(approx(r.obToRevenuePct, (400 / 404.56) * 100, 0.05)).toBe(true);
    expect(approx(r.revenueVisibilityYears, 400 / 404.56, 0.001)).toBe(true);

    expect(r.orderIntakeCr).toBe(220);
    expect(approx(r.intakeToRevenuePct, (220 / 404.56) * 100, 0.05)).toBe(true);
    expect(r.latestFiscalYear).toBe("FY2025");

    expect(r.notes.some((n) => n.includes("Order-book level not disclosed for some years"))).toBe(true);
  });

  test("only intake-only years → every book-level metric honestly null (never zero/fabricated)", () => {
    const obYears = [intakeOnlyYear(2025, 180)];
    const r = buildOrderBookAnalysis(profile(), compounder(), [order({ orderValueCr: 60 })], obYears);
    expect(r.orderBookCr).toBeNull();
    expect(r.prevOrderBookCr).toBeNull();
    expect(r.orderBookGrowthPct).toBeNull();
    expect(r.orderBookCagrPct).toBeNull();
    expect(r.obToRevenuePct).toBeNull();
    expect(r.revenueVisibilityYears).toBeNull();
    expect(r.trend).toEqual([]);

    expect(r.orderIntakeCr).toBe(180);
    expect(approx(r.intakeToRevenuePct, (180 / 404.56) * 100, 0.05)).toBe(true);
    expect(r.latestFiscalYear).toBe("FY2025");

    expect(r.orders[0].orderToOrderBookPct).toBeNull();
    expect(r.orders[0].riskNotes.join(" ")).not.toContain("adds");
  });

  test("a null-level year inside the window: growth and CAGR span the DISCLOSED endpoints", () => {
    const obYears = [obYear(2022, 200), obYear(2023, 300), intakeOnlyYear(2024, 120), obYear(2025, 486)];
    const r = buildOrderBookAnalysis(profile(), compounder(), [], obYears);
    expect(r.trend.map((t) => t.year)).toEqual([2022, 2023, 2025]);

    expect(approx(r.orderBookCagrPct, 34.44, 0.05)).toBe(true);

    expect(approx(r.trend[2].growthPct, 62, 0.01)).toBe(true);

    expect(r.orderBookCr).toBe(486);
    expect(r.prevOrderBookCr).toBe(300);
  });

  test("all years disclosed (the seeded shape) behave EXACTLY as before — the guard changes nothing", () => {
    const obYears = [obYear(2023, 300, 100), obYear(2024, 400, null), obYear(2025, 500, 200)];
    const r = buildOrderBookAnalysis(profile(), compounder(), [], obYears);
    expect(r.trend.map((t) => t.year)).toEqual([2023, 2024, 2025]);
    expect(r.orderBookCr).toBe(500);
    expect(r.prevOrderBookCr).toBe(400);
    expect(approx(r.orderBookGrowthPct, 25, 0.01)).toBe(true);
    expect(approx(r.orderBookCagrPct, 29.1, 0.05)).toBe(true);

    expect(r.notes.some((n) => n.includes("Order-book level not disclosed for some years"))).toBe(false);
  });
});
