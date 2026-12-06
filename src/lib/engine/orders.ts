import type {
  CompanyProfile,
  YearlyFinancials,
  OrderRecord,
  OrderBookYearRecord,
  OrderAssessment,
  OrderBookAnalysis,
  OrderBookTrend,
  OrderSignificance,
} from "./types";
import { mean } from "./math";
import { DEFAULT_RULE_CONFIG } from "./rules/config";

const c = DEFAULT_RULE_CONFIG.orderSignificance;

function pct(a: number, b: number | null | undefined): number | null {
  if (b === null || b === undefined || b === 0) return null;
  return (a / b) * 100;
}

function disclosedOrderBookCr(o: OrderBookYearRecord): number | null {
  const v = (o as { orderBookCr: number | null }).orderBookCr;
  return v == null ? null : v;
}

export function classifyOrderSignificance(
  orderToRevenuePct: number | null,
  orderToMarketCapPct: number | null
): OrderSignificance {

  if (orderToRevenuePct === null) return "DATA UNAVAILABLE";
  const r = orderToRevenuePct;
  if (r >= c.verySignificantPctOfRevenue) return "VERY SIGNIFICANT";
  if ((orderToMarketCapPct ?? -Infinity) >= c.verySignificantPctOfMcap && r >= c.significantPctOfRevenue)
    return "VERY SIGNIFICANT";
  if (r >= c.significantPctOfRevenue) return "SIGNIFICANT";
  if (r >= c.moderatePctOfRevenue) return "MODERATE";
  return "SMALL";
}

export function assessOrder(
  order: OrderRecord,
  revenueCr: number | null,
  marketCapCr: number | null,
  latestOrderBookCr: number | null,
  ebitdaMargin5yPct: number | null,
  dsoDays: number | null
): OrderAssessment {
  const orderToRevenuePct = revenueCr && revenueCr > 0 ? pct(order.orderValueCr, revenueCr) : null;
  const orderToMarketCapPct = marketCapCr && marketCapCr > 0 ? pct(order.orderValueCr, marketCapCr) : null;
  const orderToOrderBookPct = latestOrderBookCr && latestOrderBookCr > 0 ? pct(order.orderValueCr, latestOrderBookCr) : null;
  const significance = classifyOrderSignificance(orderToRevenuePct, orderToMarketCapPct);

  const ratioWord = orderToRevenuePct !== null
    ? `Order ₹${order.orderValueCr.toLocaleString("en-IN")} cr ÷ annual revenue ₹${(revenueCr ?? 0).toLocaleString("en-IN")} cr = ${orderToRevenuePct.toFixed(1)}% of revenue`
    : "Annual revenue unavailable — ratio not computable";
  const significanceWhy =
    `${ratioWord}. Thresholds: ≥ ${c.verySignificantPctOfRevenue}% VERY SIGNIFICANT · ≥ ${c.significantPctOfRevenue}% SIGNIFICANT · ≥ ${c.moderatePctOfRevenue}% MODERATE · below ${c.moderatePctOfRevenue}% SMALL.` +
    (orderToMarketCapPct !== null ? ` Order ÷ market cap = ${orderToMarketCapPct.toFixed(1)}%.` : "");

  const estimatedMarginPct = ebitdaMargin5yPct;
  const estimatedMarginNote =
    estimatedMarginPct !== null
      ? `ESTIMATE — assuming the order earns close to the company's 5-year average EBITDA margin (${estimatedMarginPct.toFixed(1)}%), not a disclosed contract margin.`
      : "Margin expectation not estimable — the company's own margin history is unavailable.";

  const riskNotes: string[] = [];
  if (order.executionMonths !== null) {
    const annualRecognisablePct = orderToRevenuePct !== null && order.executionMonths > 0
      ? (orderToRevenuePct * 12) / order.executionMonths
      : null;
    riskNotes.push(
      `Execution period ${order.executionMonths} months${annualRecognisablePct !== null ? ` — revenue would flow at roughly ${annualRecognisablePct.toFixed(1)}% of one year's revenue per year if spread evenly (ESTIMATE)` : ""}.`
    );
  } else {
    riskNotes.push("Execution period undisclosed — revenue timing cannot be estimated.");
  }
  if (orderToOrderBookPct !== null) {
    riskNotes.push(`Order adds ${orderToOrderBookPct.toFixed(1)}% to the disclosed order book.`);
  }
  if (dsoDays !== null && dsoDays > 60) {
    riskNotes.push(
      `Working capital: receivable days run at ${Math.round(dsoDays)} — government/infra customers typically stretch payment cycles further; execution may need upfront working capital.`
    );
  }
  if (order.customerType === "government" || order.customerType === "PSU") {
    riskNotes.push(`Customer is ${order.customerType === "government" ? "a government entity" : "a PSU"} — payment and approval cycles can delay execution (this is a concentration/timing risk, not a quality judgement).`);
  }
  if (order.flaggedEstimate) {
    riskNotes.push("Order value includes a company-stated estimate (flagged ESTIMATE in the source).");
  }

  return {
    ...order,
    orderToRevenuePct,
    orderToMarketCapPct,
    orderToOrderBookPct,
    significance,
    significanceWhy,
    estimatedMarginPct,
    estimatedMarginNote,
    riskNotes,
  };
}

export function buildOrderBookAnalysis(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  orders: OrderRecord[],
  obYears: OrderBookYearRecord[]
): OrderBookAnalysis {
  const latest = financials[financials.length - 1] ?? null;
  const revenueCr = latest?.revenue ?? null;
  const marketCapCr = profile.marketCapCr ?? null;

  const isFinancial = profile.companyType === "financial";
  const ebitdaMargins = financials
    .slice(-5)
    .map((f) => (f.revenue && f.revenue > 0 && f.ebitda !== null ? ((f.ebitda as number) / f.revenue) * 100 : null))
    .filter((v): v is number => v !== null);
  const ebitdaMargin5yPct = !isFinancial && ebitdaMargins.length ? mean(ebitdaMargins) : null;

  const dso = latest && latest.revenue && latest.revenue > 0 && latest.receivables !== null
    ? ((latest.receivables as number) / latest.revenue) * 365
    : null;

  const notes: string[] = [];

  const sortedOb = [...obYears].sort((a, b) => a.year - b.year);

  const bookRows = sortedOb.filter((o) => disclosedOrderBookCr(o) !== null);
  if (bookRows.length < sortedOb.length) {
    notes.push("Order-book level not disclosed for some years (news-announced intake only) — those years are excluded from book-level growth/coverage math; their order intake still counts.");
  }
  const revenueByYear = new Map<number, number>();
  for (const f of financials) revenueByYear.set(f.year, f.revenue ?? 0);

  const trend: OrderBookTrend[] = bookRows.map((o, i) => {
    const prev = i > 0 ? bookRows[i - 1] : null;
    const rev = revenueByYear.get(o.year) ?? null;
    return {
      fiscalYear: o.fiscalYear,
      year: o.year,
      orderBookCr: o.orderBookCr,
      orderIntakeCr: o.orderIntakeCr,
      growthPct: prev ? pct(o.orderBookCr - prev.orderBookCr, prev.orderBookCr) : null,
      bookToRevenuePct: rev && rev > 0 ? pct(o.orderBookCr, rev) : null,
      intakeToRevenuePct: o.orderIntakeCr !== null && rev && rev > 0 ? pct(o.orderIntakeCr, rev) : null,
    };
  });

  const latestRow = sortedOb.length ? sortedOb[sortedOb.length - 1] : null;
  const latestOb = bookRows.length ? bookRows[bookRows.length - 1] : null;
  const prevOb = bookRows.length > 1 ? bookRows[bookRows.length - 2] : null;
  const orderBookCr = latestOb != null ? disclosedOrderBookCr(latestOb) : null;
  const prevOrderBookCr = prevOb != null ? disclosedOrderBookCr(prevOb) : null;
  const orderBookGrowthPct = orderBookCr !== null && prevOrderBookCr !== null
    ? pct(orderBookCr - prevOrderBookCr, prevOrderBookCr)
    : null;

  const orderBookCagrPct = (() => {
    if (bookRows.length < 3) return null;
    const first = bookRows[0];
    const last = bookRows[bookRows.length - 1];
    const yrs = last.year - first.year;
    const firstLevel = disclosedOrderBookCr(first);
    const lastLevel = disclosedOrderBookCr(last);

    if (yrs <= 0 || firstLevel === null || firstLevel <= 0 || lastLevel === null || lastLevel <= 0) return null;
    return (Math.pow(lastLevel / firstLevel, 1 / yrs) - 1) * 100;
  })();

  const obToRevenuePct = orderBookCr !== null && revenueCr && revenueCr > 0 ? pct(orderBookCr, revenueCr) : null;
  const orderIntakeCr = latestRow?.orderIntakeCr ?? null;
  const intakeToRevenuePct =
    orderIntakeCr !== null && revenueCr && revenueCr > 0 ? pct(orderIntakeCr, revenueCr) : null;

  const revenueVisibilityYears =
    orderBookCr !== null && revenueCr && revenueCr > 0 ? orderBookCr / revenueCr : null;

  if (sortedOb.some((o) => o.orderIntakeCr === null)) {
    notes.push("Order intake for some years was not disclosed — those cells stay empty rather than being assumed zero.");
  }

  const assessed = orders
    .map((o) => assessOrder(o, revenueCr, marketCapCr, orderBookCr, ebitdaMargin5yPct, dso))

    .sort((a, b) => b.announcedOn.localeCompare(a.announcedOn));

  const asOfRaw = profile.dataProvenance?.asOf;
  const asOfDate = asOfRaw ? new Date(asOfRaw) : null;
  const AS_OF = asOfDate && !Number.isNaN(asOfDate.getTime()) ? asOfDate : null;
  const recent = AS_OF
    ? (() => {
        const yearAgo = new Date(AS_OF);
        yearAgo.setFullYear(yearAgo.getFullYear() - 1);
        return assessed.filter((o) => {
          const d = new Date(o.announcedOn);
          return !Number.isNaN(d.getTime()) && d >= yearAgo && d <= AS_OF;
        });
      })()
    : [];
  if (!AS_OF) {
    notes.push("Order recency window not assessable — data as-of date unknown.");
  }
  const recent12mValueCr = AS_OF && recent.length ? recent.reduce((s, o) => s + o.orderValueCr, 0) : null;

  const byCustomer = new Map<string, number>();
  for (const o of assessed) {
    const key = o.customer.trim();
    if (!key) continue;
    byCustomer.set(key, (byCustomer.get(key) ?? 0) + o.orderValueCr);
  }
  const totalAnnounced = assessed.reduce((s, o) => s + o.orderValueCr, 0);
  const topCustomers = [...byCustomer.entries()]
    .map(([name, valueCr]) => ({ name, valueCr, sharePct: totalAnnounced > 0 ? (valueCr / totalAnnounced) * 100 : 0 }))
    .sort((a, b) => b.valueCr - a.valueCr)
    .slice(0, 5);
  const customerConcentrationPct = topCustomers.length && totalAnnounced > 0 ? topCustomers[0].sharePct : null;

  const largestOrder = assessed.length
    ? assessed.reduce((m, o) => (o.orderValueCr > m.orderValueCr ? o : m), assessed[0])
    : null;

  let status: OrderBookAnalysis["status"];
  let statusWhy: string;
  if (orders.length === 0 && sortedOb.length === 0) {

    const consumerLike = ["Consumer", "IT", "Information Technology", "Pharma", "Financials"].includes(profile.sector);
    status = "NO ORDER DATA";
    statusWhy = consumerLike
      ? `No order/contract announcements recorded for ${profile.ticker}. ${profile.sector} businesses of this type usually do not run on a disclosed order book — revenue is recurring/retail rather than contract-driven. This is marked honestly rather than scored as zero potential.`
      : `No order/contract announcements recorded for ${profile.ticker} in the collected sources. Order-driven analysis is therefore not available — no order book is invented.`;
    notes.push("Order data: NONE FOUND in the collected sources (imported as-is; the absence is displayed, not penalised).");
  } else if (orders.length > 0 && sortedOb.length === 0) {
    status = "ORDER-DRIVEN";
    statusWhy = `${orders.length} order announcements collected, but no full order-book disclosure found in the sources — order-book growth and coverage cannot be computed (shown as not available, never estimated from announcements alone).`;
    notes.push("Order book total not disclosed in collected sources — coverage/visibility ratios stay unavailable.");
  } else {
    status = "ORDER-DRIVEN";
    statusWhy = `${orders.length} order announcements + ${sortedOb.length} order-book disclosures collected from exchange filings, investor presentations and verified press.`;
  }

  return {
    status,
    statusWhy,
    latestFiscalYear: latestRow?.fiscalYear ?? (latest?.fiscalYear ?? null),
    orderBookCr,
    prevOrderBookCr,
    orderBookGrowthPct,
    orderBookCagrPct,
    revenueCr,
    obToRevenuePct,
    orderIntakeCr,
    intakeToRevenuePct,
    revenueVisibilityYears,
    trend,
    orders: assessed,
    recent12mValueCr,
    recent12mCount: recent.length,

    recentWindowEndsAt: AS_OF ? AS_OF.toISOString().slice(0, 10) : null,
    largestOrder,
    customerConcentrationPct,
    topCustomers,
    notes,
  };
}
