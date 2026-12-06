import { cagr, mean, roundTo } from "./math";
import { classifyOrderSignificance } from "./orders";

export interface ImpactFinancialYear {
  fiscalYear: string;
  year: number;
  revenue?: number | null;
  pat?: number | null;
  ebitda?: number | null;
  ebit?: number | null;
  interestExpense?: number | null;
  equity?: number | null;
  totalDebt?: number | null;
  receivables?: number | null;
  shares?: number | null;
}

export interface OrderImpactInput {
  companyName: string;
  ticker: string | null;
  orderValueCr: number | null;
  receivedMs: number;
  executionMonths: number | null;
  marketCapCr: number | null;
  financials: ImpactFinancialYear[];
  clientName?: string | null;
  nowMs?: number;
}

export type OrderStatus =
  | "COMPLETED"
  | "EXECUTING"
  | "DUE SOON"
  | "OVERDUE"
  | "PERIOD UNDISCLOSED";

export interface OrderTimeline {
  receivedOn: string;
  dueOn: string | null;
  monthsTotal: number | null;
  monthsElapsed: number | null;
  monthsRemaining: number | null;
  status: OrderStatus;
  statusWhy: string;
}

const DUE_SOON_DAYS = 90;

const DAYS_PER_MONTH = 30.44;

const istDateKey = (ms: number): string => (Number.isFinite(ms) ? new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10) : "");

export function orderTimeline(
  receivedMs: number,
  executionMonths: number | null,
  nowMs: number = Date.now(),
): OrderTimeline {
  const receivedOn = istDateKey(receivedMs);
  if (executionMonths == null || !(executionMonths > 0)) {
    return {
      receivedOn,
      dueOn: null,
      monthsTotal: null,
      monthsElapsed: null,
      monthsRemaining: null,
      status: "PERIOD UNDISCLOSED",
      statusWhy:
        "Execution period not disclosed in the source — no deadline can be derived (never guessed).",
    };
  }
  const msPerMonth = DAYS_PER_MONTH * 86_400_000;
  const dueMs = receivedMs + executionMonths * msPerMonth;
  const dueOn = istDateKey(dueMs);
  const elapsedM = Math.max(0, (nowMs - receivedMs) / msPerMonth);
  const monthsElapsed = Math.min(elapsedM, executionMonths);
  const monthsRemaining = Math.max(0, executionMonths - elapsedM);
  const daysRemaining = Math.round((dueMs - nowMs) / 86_400_000);
  const overdueMonths = Math.max(0, elapsedM - executionMonths);
  let status: OrderStatus;
  let statusWhy: string;
  if (daysRemaining < 0) {
    status = "OVERDUE";
    statusWhy = `Deadline was ${dueOn} — ${Math.abs(daysRemaining)} days past due${overdueMonths >= 1 ? ` (≈${Math.floor(overdueMonths)} month${Math.floor(overdueMonths) === 1 ? "" : "s"} overdue)` : ""}. Completion is only knowable from company disclosure — the tracker does not assume it; watch for completion, extension or re-scope announcements.`;
  } else if (daysRemaining <= DUE_SOON_DAYS) {
    status = "DUE SOON";
    statusWhy = `Due ${dueOn} — ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} left (${Math.round(monthsRemaining)} of ${executionMonths} months remaining). Watch for completion or extension disclosures.`;
  } else {
    status = "EXECUTING";
    statusWhy = `Executing — due ${dueOn}, ${Math.round(monthsRemaining)} of ${executionMonths} months remaining.`;
  }
  return {
    receivedOn,
    dueOn,
    monthsTotal: executionMonths,
    monthsElapsed: roundTo(monthsElapsed, 1),
    monthsRemaining: roundTo(monthsRemaining, 1),
    status,
    statusWhy,
  };
}

export function parseExecutionMonths(text: string): number | null {
  if (!text) return null;
  const months = text.match(
    /\b(?:within|in|over|across|of|spanning|spread (?:over|across))\s+(?:a\s+period\s+of\s+|the\s+next\s+)?(\d{1,3})\s*(?:\+\s*\d{1,2}\s*)?months?\b/i,
  );
  if (months) {
    const n = Number(months[1]);
    if (Number.isFinite(n) && n > 0 && n <= 120) return n;
  }
  const years = text.match(
    /\b(?:within|in|over|across|of|spanning|spread (?:over|across))\s+(?:a\s+period\s+of\s+|the\s+next\s+)?(\d{1,2})(?:\.(\d))?\s*years?\b/i,
  );
  if (years) {
    const y = Number(years[1]) + (years[2] ? Number(years[2]) / 10 : 0);
    if (Number.isFinite(y) && y > 0 && y <= 10) return Math.round(y * 12);
  }
  return null;
}

export interface CompanyBeforeSnapshot {
  latestFiscalYear: string | null;
  revenueLatestCr: number | null;
  patLatestCr: number | null;
  netMarginPct: number | null;
  ebitdaMargin5yPct: number | null;
  revenueCagr3yPct: number | null;
  revenueCagr5yPct: number | null;
  patCagr3yPct: number | null;
  roceLatestPct: number | null;
  debtEquity: number | null;
  dsoDays: number | null;
  growthTrend: "ACCELERATING" | "STEADY" | "SLOWING" | "INSUFFICIENT DATA";
  growthTrendWhy: string;
  fiscalYearsAvailable: number;
}

function sortedFinancials(fin: ImpactFinancialYear[]): ImpactFinancialYear[] {
  return [...fin].filter((f) => f && Number.isFinite(f.year)).sort((a, b) => a.year - b.year);
}

function cagrOver(fin: ImpactFinancialYear[], years: number, key: "revenue" | "pat"): number | null {
  if (fin.length < 2) return null;
  const last = fin[fin.length - 1];
  let target = fin.find((f) => f.year === last.year - years);
  if (!target) {
    const inWindow = fin.filter((f) => f.year >= last.year - years && f.year < last.year);
    target = inWindow[0];
  }
  if (!target || target.year >= last.year) return null;
  return cagr(target[key] ?? null, last[key] ?? null, last.year - target.year);
}

export function buildBeforeSnapshot(fin: ImpactFinancialYear[]): CompanyBeforeSnapshot | null {
  const fs = sortedFinancials(fin);
  if (fs.length === 0) return null;
  const latest = fs[fs.length - 1];
  const revenue = latest.revenue ?? null;
  const pat = latest.pat ?? null;
  const netMarginPct = revenue && revenue > 0 && pat != null ? (pat / revenue) * 100 : null;

  const ebitdaMargins = fs
    .slice(-5)
    .map((f) => (f.revenue && f.revenue > 0 && f.ebitda != null ? ((f.ebitda as number) / f.revenue) * 100 : null))
    .filter((v): v is number => v !== null);
  const ebitdaMargin5yPct = ebitdaMargins.length ? mean(ebitdaMargins) : null;

  const capital = latest.equity != null && latest.totalDebt != null ? latest.equity + latest.totalDebt : null;
  const operatingProfit =
    latest.ebit != null
      ? latest.ebit
      : latest.pat != null && latest.interestExpense != null
        ? latest.pat + latest.interestExpense
        : null;
  const roceLatestPct = capital && capital > 0 && operatingProfit != null ? (operatingProfit / capital) * 100 : null;

  const debtEquity = latest.equity && latest.equity > 0 && latest.totalDebt != null ? latest.totalDebt / latest.equity : null;
  const dsoDays = revenue && revenue > 0 && latest.receivables != null ? (latest.receivables / revenue) * 365 : null;

  const cagr3 = cagrOver(fs, 3, "revenue");
  const prior3 = fs.length >= 6 ? cagrOver(fs.slice(0, fs.length - 1), 3, "revenue") : null;
  let growthTrend: CompanyBeforeSnapshot["growthTrend"] = "INSUFFICIENT DATA";
  let growthTrendWhy = "Fewer than 6 filed years — prior-period comparison unavailable (no trend inferred).";
  if (cagr3 == null) {
    growthTrendWhy = "Revenue history insufficient to compute a 3-year CAGR (no trend inferred).";
  } else if (prior3 != null) {
    const gap = cagr3 - prior3;
    if (gap > 3) {
      growthTrend = "ACCELERATING";
      growthTrendWhy = `Recent 3-year revenue CAGR ${cagr3.toFixed(1)}% vs prior 3-year ${prior3.toFixed(1)}% — growth was accelerating BEFORE this order (the order lands on an already-strong base).`;
    } else if (gap < -3) {
      growthTrend = "SLOWING";
      growthTrendWhy = `Recent 3-year revenue CAGR ${cagr3.toFixed(1)}% vs prior 3-year ${prior3.toFixed(1)}% — growth was slowing before this order; the win can mark a re-acceleration IF executed.`;
    } else {
      growthTrend = "STEADY";
      growthTrendWhy = `Recent 3-year revenue CAGR ${cagr3.toFixed(1)}% vs prior 3-year ${prior3.toFixed(1)}% — growth was steady before this order.`;
    }
  } else {
    growthTrendWhy = `Recent 3-year revenue CAGR ${cagr3.toFixed(1)}% (insufficient history for a prior-period comparison).`;
  }

  return {
    latestFiscalYear: latest.fiscalYear ?? null,
    revenueLatestCr: revenue,
    patLatestCr: pat,
    netMarginPct: roundTo(netMarginPct, 1),
    ebitdaMargin5yPct: roundTo(ebitdaMargin5yPct, 1),
    revenueCagr3yPct: roundTo(cagr3, 1),
    revenueCagr5yPct: roundTo(cagrOver(fs, 5, "revenue"), 1),
    patCagr3yPct: roundTo(cagrOver(fs, 3, "pat"), 1),
    roceLatestPct: roundTo(roceLatestPct, 1),
    debtEquity: roundTo(debtEquity, 2),
    dsoDays: roundTo(dsoDays, 0),
    growthTrend,
    growthTrendWhy,
    fiscalYearsAvailable: fs.length,
  };
}

export interface OrderSizeAssessment {
  orderValueCr: number | null;
  orderToRevenuePct: number | null;
  orderToMcapPct: number | null;
  significance: ReturnType<typeof classifyOrderSignificance>;
  significanceWhy: string;
}

export interface OrderImpactEstimate {
  executionYears: number | null;
  annualRevenueFromOrderCr: number | null;
  annualRevenueUpliftPct: number | null;
  estimatedAnnualPatCr: number | null;
  estimatedPatUpliftPct: number | null;
  cumulativePatCr: number | null;
  note: string;
}

export interface GrowthScenarioYear {
  yearOffset: 1 | 2 | 3;
  revenueWithoutOrderCr: number | null;
  revenueWithOrderCr: number | null;
  upliftPct: number | null;
}

export interface GrowthScenario {
  name: "BEAR" | "BASE" | "BULL";
  assumptions: string[];
  years: GrowthScenarioYear[];
}

export interface GrowthProjection {
  baseCagrPct: number | null;
  scenarios: GrowthScenario[];
  verdict: string;
  honesty: string[];
}

export interface OrderImpactResult {
  companyName: string;
  ticker: string | null;
  clientName: string | null;
  timeline: OrderTimeline;
  before: CompanyBeforeSnapshot | null;
  beforeWhy: string;
  size: OrderSizeAssessment;
  impact: OrderImpactEstimate;
  growth: GrowthProjection;
  riskNotes: string[];
  honestyNotes: string[];
  verdict: string;
}

const fmt = (v: number | null | undefined, dp = 1): string =>
  v == null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: dp });

export function buildOrderImpact(input: OrderImpactInput): OrderImpactResult {
  const nowMs = input.nowMs ?? Date.now();
  const timeline = orderTimeline(input.receivedMs, input.executionMonths, nowMs);
  const before = buildBeforeSnapshot(input.financials);
  const beforeWhy = before
    ? `${before.fiscalYearsAvailable} filed fiscal years on record (latest ${before.latestFiscalYear ?? "—"}).`
    : "No filed fundamentals for this company in the research universe — the before/after and growth layers stay unavailable (never estimated from the order alone).";

  const revenue = before?.revenueLatestCr ?? null;
  const orderToRevenuePct =
    input.orderValueCr != null && revenue != null && revenue > 0 ? (input.orderValueCr / revenue) * 100 : null;
  const orderToMcapPct =
    input.orderValueCr != null && input.marketCapCr != null && input.marketCapCr > 0
      ? (input.orderValueCr / input.marketCapCr) * 100
      : null;
  const significance = classifyOrderSignificance(
    orderToRevenuePct != null ? roundTo(orderToRevenuePct, 2) : null,
    orderToMcapPct != null ? roundTo(orderToMcapPct, 2) : null,
  );
  const significanceWhy =
    orderToRevenuePct != null
      ? `Order ₹${fmt(input.orderValueCr, 0)} cr ÷ latest annual revenue ₹${fmt(revenue, 0)} cr = ${orderToRevenuePct.toFixed(1)}% of a full year's revenue.`
      : input.orderValueCr != null
        ? "Annual revenue unavailable — the order cannot be sized against the company's own revenue (market-cap ratio only)."
        : "Order value undisclosed in the source — size cannot be assessed (never guessed).";
  const size: OrderSizeAssessment = {
    orderValueCr: input.orderValueCr,
    orderToRevenuePct: roundTo(orderToRevenuePct, 1),
    orderToMcapPct: roundTo(orderToMcapPct, 1),
    significance,
    significanceWhy,
  };

  const executionYears = input.executionMonths != null && input.executionMonths > 0 ? input.executionMonths / 12 : null;
  const annualRevenueFromOrderCr =
    input.orderValueCr != null && executionYears != null ? input.orderValueCr / executionYears : null;
  const annualRevenueUpliftPct =
    annualRevenueFromOrderCr != null && revenue != null && revenue > 0 ? (annualRevenueFromOrderCr / revenue) * 100 : null;
  const netMargin = before?.netMarginPct ?? null;
  const estimatedAnnualPatCr =
    annualRevenueFromOrderCr != null && netMargin != null ? (annualRevenueFromOrderCr * netMargin) / 100 : null;
  const latestPat = before?.patLatestCr ?? null;
  const estimatedPatUpliftPct =
    estimatedAnnualPatCr != null && latestPat != null && latestPat > 0 ? (estimatedAnnualPatCr / latestPat) * 100 : null;
  const cumulativePatCr = input.orderValueCr != null && netMargin != null ? (input.orderValueCr * netMargin) / 100 : null;
  const impact: OrderImpactEstimate = {
    executionYears: executionYears != null ? roundTo(executionYears, 2) : null,
    annualRevenueFromOrderCr: roundTo(annualRevenueFromOrderCr, 0),
    annualRevenueUpliftPct: roundTo(annualRevenueUpliftPct, 1),
    estimatedAnnualPatCr: roundTo(estimatedAnnualPatCr, 0),
    estimatedPatUpliftPct: roundTo(estimatedPatUpliftPct, 1),
    cumulativePatCr: roundTo(cumulativePatCr, 0),
    note:
      input.orderValueCr == null
        ? "Impact not computable — order value undisclosed."
        : input.executionMonths == null
          ? "Impact not computable — execution period undisclosed, so revenue timing (annual uplift) cannot be estimated; only the cumulative whole-order numbers are shown."
          : netMargin == null
            ? "Revenue timing estimated from the disclosed period; PAT impact not computable — the company's net margin is unavailable (no margin is assumed)."
            : "ESTIMATES — assumes even revenue recognition across the disclosed execution period and the company's OWN latest net margin. Contract margins, execution slippage and payment cycles are NOT known.",
  };

  const baseCagrPct = before?.revenueCagr3yPct ?? before?.revenueCagr5yPct ?? null;
  const growth = buildGrowthProjection({
    revenueLatestCr: revenue,
    baseCagrPct,
    orderValueCr: input.orderValueCr,
    executionMonths: input.executionMonths,
    monthsElapsed: timeline.monthsTotal != null ? timeline.monthsElapsed ?? 0 : 0,
    nowMs,
  });

  const riskNotes: string[] = [];
  if (input.executionMonths != null && input.executionMonths > 24) {
    riskNotes.push(
      `Execution window is ${input.executionMonths} months — long-dated orders carry scope/price revision and cancellation risk; milestones matter more than the headline value.`,
    );
  }
  if (input.executionMonths == null && input.orderValueCr != null) {
    riskNotes.push("Execution period undisclosed — revenue timing cannot be estimated (impact stays cumulative-only).");
  }
  if (before?.dsoDays != null && before.dsoDays > 60) {
    riskNotes.push(
      `Receivable days already at ${Math.round(before.dsoDays)} before this order — execution will demand more working capital (cash conversion, not just revenue).`,
    );
  }
  if (before?.debtEquity != null && before.debtEquity > 1.5) {
    riskNotes.push(
      `Debt/equity at ${before.debtEquity.toFixed(2)}× pre-order — a leveraged balance sheet has less room to fund execution.`,
    );
  }
  if (input.clientName) {
    riskNotes.push(
      `Customer is ${input.clientName} — a single named counterparty concentrates execution and payment risk on one relationship.`,
    );
  }

  const honestyNotes: string[] = [];
  if (input.orderValueCr == null) honestyNotes.push("Order value not disclosed — shown as —, never guessed.");
  if (input.executionMonths == null) honestyNotes.push("Execution period not disclosed — due date and annual pacing unavailable.");
  if (!before) honestyNotes.push("Company fundamentals not on file — before/after and growth layers are honest nulls.");
  honestyNotes.push("All forward numbers are arithmetic ESTIMATES on disclosed data — not company guidance and not a recommendation.");

  const verdict = composeVerdict(input, before, size, impact, timeline);

  return {
    companyName: input.companyName,
    ticker: input.ticker,
    clientName: input.clientName ?? null,
    timeline,
    before,
    beforeWhy,
    size,
    impact,
    growth,
    riskNotes,
    honestyNotes,
    verdict,
  };
}

interface GrowthInput {
  revenueLatestCr: number | null;
  baseCagrPct: number | null;
  orderValueCr: number | null;
  executionMonths: number | null;
  monthsElapsed: number;
  nowMs: number;
}

function buildGrowthProjection(g: GrowthInput): GrowthProjection {
  const honesty: string[] = [];
  const scenarios: GrowthScenario[] = [];
  const canProject = g.revenueLatestCr != null && g.revenueLatestCr > 0 && g.baseCagrPct != null;

  if (!canProject) {
    honesty.push(
      g.revenueLatestCr == null || g.revenueLatestCr <= 0
        ? "Latest annual revenue unavailable — no revenue trajectory can be projected (never estimated)."
        : "Historical revenue CAGR unavailable — growth scenarios need a base growth rate and stay blank.",
    );
    return {
      baseCagrPct: g.baseCagrPct,
      scenarios: [],
      verdict:
        "Growth projection unavailable — the company's dated revenue history is not on file. The order's size and (where disclosed) value/m-cap ratios above are the honest inputs available.",
      honesty,
    };
  }

  const revenue = g.revenueLatestCr as number;
  const baseG = g.baseCagrPct as number / 100;
  const growthRate = (mult: number) => baseG * mult;

  const projectRow = (
    yearOffset: 1 | 2 | 3,
    growthPct: number,
    orderAnnualCr: number | null,
    delayMonths: number,
    haircut: number,
  ): GrowthScenarioYear => {
    const withoutCr = revenue * Math.pow(1 + growthPct, yearOffset);
    let withCr = withoutCr;
    let upliftPct: number | null = null;
    if (orderAnnualCr != null && orderAnnualCr > 0) {
      const startM = (yearOffset - 1) * 12;
      const endM = yearOffset * 12;

      const execM = g.executionMonths ?? 0;
      const winStart = delayMonths - g.monthsElapsed;
      const winEnd = winStart + execM;
      const overlap = Math.max(0, Math.min(endM, winEnd) - Math.max(startM, winStart));
      withCr = withoutCr + (orderAnnualCr * (overlap / 12)) * haircut;
      upliftPct = ((withCr - withoutCr) / withoutCr) * 100;
    }
    return {
      yearOffset,
      revenueWithoutOrderCr: roundTo(withoutCr, 0),
      revenueWithOrderCr: roundTo(withCr, 0),
      upliftPct: roundTo(upliftPct, 1),
    };
  };

  const orderAnnualCr =
    g.orderValueCr != null && g.executionMonths != null && g.executionMonths > 0
      ? g.orderValueCr / (g.executionMonths / 12)
      : null;

  scenarios.push({
    name: "BEAR",
    assumptions: [
      `Growth at half the historical rate (${(growthRate(0.5) * 100).toFixed(1)}% vs ${g.baseCagrPct?.toFixed(1)}%)`,
      "Execution slips 12 months (approvals/working-capital delays are common)",
      "Only 75% of the order value is eventually recognised (scope changes)",
    ],
    years: ([1, 2, 3] as const).map((y) => projectRow(y, growthRate(0.5), orderAnnualCr, 12, 0.75)),
  });

  const elapsedNote =
    g.monthsElapsed > 0 && g.executionMonths != null && g.executionMonths > g.monthsElapsed
      ? `${Math.round(g.monthsElapsed)} of the ${g.executionMonths}-month window have already run — only the remaining ${Math.round(g.executionMonths - g.monthsElapsed)} months of recognition are projected`
      : g.monthsElapsed > 0 && g.executionMonths != null && g.executionMonths <= g.monthsElapsed
        ? "the disclosed execution window has fully elapsed — no further order revenue is projected"
        : null;
  scenarios.push({
    name: "BASE",
    assumptions: [
      `Growth continues at the historical rate (${g.baseCagrPct?.toFixed(1)}%)`,
      "Order revenue recognised evenly across the disclosed execution window",
      ...(elapsedNote ? [elapsedNote] : []),
      "No follow-on orders assumed (this order only)",
    ],
    years: ([1, 2, 3] as const).map((y) => projectRow(y, growthRate(1), orderAnnualCr, 0, 1)),
  });

  const bullYears: GrowthScenarioYear[] = [];

  let boostedBase = revenue;
  for (const y of [1, 2, 3] as const) {
    const withoutCr = revenue * Math.pow(1 + growthRate(1), y);
    let withCr: number;
    if (orderAnnualCr != null && orderAnnualCr > 0) {

      const y1Months = Math.max(0, Math.min(12, (g.executionMonths ?? 0) - g.monthsElapsed));
      const y1Order = orderAnnualCr * (y1Months / 12);
      boostedBase = y === 1 ? revenue * (1 + growthRate(1)) + y1Order : boostedBase * (1 + growthRate(1));
      withCr = boostedBase;
    } else {
      withCr = withoutCr;
    }
    const upliftPct = withCr !== withoutCr ? ((withCr - withoutCr) / withoutCr) * 100 : null;
    bullYears.push({
      yearOffset: y,
      revenueWithoutOrderCr: roundTo(withoutCr, 0),
      revenueWithOrderCr: roundTo(withCr, 0),
      upliftPct: roundTo(upliftPct, 1),
    });
  }
  scenarios.push({
    name: "BULL",
    assumptions: [
      `Growth continues at the historical rate (${g.baseCagrPct?.toFixed(1)}%)`,
      "Order recognised on time, in full",
      "The order's remaining revenue lands ONCE as a year-1 step; from year 2 the growth rate compounds on that order-BOOSTED base — an order winner keeps winning (stated as an ASSUMPTION, not a fact; no fresh same-size order is re-won each year)",
    ],
    years: bullYears,
  });

  honesty.push("Scenarios are transparent arithmetic on the company's OWN history and the disclosed order — not guidance.");
  if (g.orderValueCr == null || g.executionMonths == null) {
    honesty.push("Order value/period not fully disclosed — scenario rows show the WITHOUT-order trajectory only (uplift stays —).");
  }

  const base = scenarios.find((s) => s.name === "BASE");
  const y1Uplift = base?.years[0]?.upliftPct ?? null;
  const verdict =
    y1Uplift != null
      ? `On the BASE case this order adds ${y1Uplift.toFixed(1)}% to year-1 revenue on top of the historical ${g.baseCagrPct?.toFixed(1)}% growth — the win is incremental growth, not a substitute for it.`
      : `The historical ${g.baseCagrPct?.toFixed(1)}% growth base stands; the order's pacing cannot be projected into it without a disclosed value and period.`;

  return { baseCagrPct: roundTo(g.baseCagrPct, 1), scenarios, verdict, honesty };
}

function composeVerdict(
  input: OrderImpactInput,
  before: CompanyBeforeSnapshot | null,
  size: OrderSizeAssessment,
  impact: OrderImpactEstimate,
  timeline: OrderTimeline,
): string {
  const parts: string[] = [];
  parts.push(
    `${input.companyName} received this order on ${timeline.receivedOn}` +
      (timeline.dueOn ? ` with a disclosed execution window of ${timeline.monthsTotal} months (due ${timeline.dueOn})` : " — execution period undisclosed") +
      ".",
  );
  if (before && before.revenueLatestCr != null) {
    parts.push(
      `Before the order: revenue ₹${fmt(before.revenueLatestCr, 0)} cr (${before.latestFiscalYear ?? "—"})` +
        (before.revenueCagr3yPct != null ? `, 3-year growth ${before.revenueCagr3yPct.toFixed(1)}%` : "") +
        (before.netMarginPct != null ? `, net margin ${before.netMarginPct.toFixed(1)}%` : "") +
        ".",
    );
  } else {
    parts.push("The company's dated fundamentals are not on file — the before-picture cannot be drawn (never guessed).");
  }
  if (size.significance === "VERY SIGNIFICANT" || size.significance === "SIGNIFICANT") {
    parts.push(
      `Size vs the company: ${size.significance} — ${size.orderToRevenuePct != null ? `${size.orderToRevenuePct.toFixed(1)}% of annual revenue` : "sized against market cap only"}.`,
    );
  } else if (size.significance === "DATA UNAVAILABLE") {
    parts.push("Order size vs the company cannot be judged (value or fundamentals undisclosed).");
  } else {
    parts.push(`Size vs the company: ${size.significance}.`);
  }
  if (impact.annualRevenueUpliftPct != null) {
    parts.push(
      `If executed evenly over ${timeline.monthsTotal} months, the order adds ≈${impact.annualRevenueUpliftPct.toFixed(1)}% to each execution year's revenue (ESTIMATE)` +
        (impact.estimatedPatUpliftPct != null ? `, worth ≈${impact.estimatedPatUpliftPct.toFixed(1)}% of annual PAT at the company's own net margin` : "") +
        ".",
    );
  }
  return parts.join(" ");
}

const COMPLETION_VERBS =
  /\b(commissions?|commissioned|commissioning|completes?|completed|completion of|delivers?|delivered|delivery of|executes?|executed|execution of|finishes?|finished|hands over|handed over|handover)\b/i;
const ORDER_CONTEXT_NOUNS =
  /\b(order|orders|contract|contracts|project|projects|work|package|phase|plant|facility|unit|line|mill|supply|turnkey|EPC|expansion|segment)\b/i;

export function looksLikeCompletion(text: string): boolean {
  if (!text) return false;
  return COMPLETION_VERBS.test(text) && ORDER_CONTEXT_NOUNS.test(text);
}

export interface ClientConcentrationEntry {
  name: string;
  share: number;
}

export interface ClientConcentration {
  topClients: ClientConcentrationEntry[];
  hhi: number | null;
  note: string;
}

export function buildClientConcentration(
  wins: Array<{ clientName: string | null; valueCr: number | null }>,
): ClientConcentration {
  const named = wins.filter((w) => w.clientName && w.clientName.trim().length >= 1 && w.valueCr != null && (w.valueCr as number) > 0);
  const namedValueOnly = wins.filter((w) => w.clientName && w.clientName.trim().length >= 1);
  const totalValue = named.reduce((s, w) => s + (w.valueCr as number), 0);

  if (named.length === 0 || totalValue <= 0) {
    return {
      topClients: [],
      hhi: null,
      note:
        wins.length === 0
          ? "No order wins on record for this company yet — concentration cannot be assessed."
          : namedValueOnly.length > 0
            ? `${wins.length} wins on record, ${namedValueOnly.length} name a client, but none of the named ones disclose a ₹ value — shares cannot be computed without fabricating weights.`
            : `${wins.length} wins on record and none name a client — concentration cannot be assessed (the sources did not name counterparties).`,
    };
  }

  const byClient = new Map<string, number>();
  for (const w of named) {
    const key = w.clientName!.trim();
    byClient.set(key, (byClient.get(key) ?? 0) + (w.valueCr as number));
  }
  const entries = [...byClient.entries()]
    .map(([name, v]) => ({ name, share: (v / totalValue) * 100 }))
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));

  const hhi = Math.round(entries.reduce((s, e) => s + e.share * e.share, 0));

  const top = entries.slice(0, 5).map((e) => ({ name: e.name, share: Number(e.share.toFixed(1)) }));
  const coverage = named.length >= wins.length ? "" : ` — covers ${named.length} of ${wins.length} wins (the rest disclose no value or no client)`;
  const concentrationWord =
    hhi >= 5000 ? "highly concentrated" : hhi >= 2500 ? "concentrated" : hhi >= 1500 ? "moderately concentrated" : "well spread";

  return {
    topClients: top,
    hhi,
    note:
      `Client mix across ${named.length} valued wins: ${concentrationWord} (HHI ${hhi}, 0 = perfectly spread · 10,000 = one client)${coverage}. ` +
      (hhi >= 2500
        ? "Revenue dependence on a few counterparties is a real risk — a lost renewal or a payment delay would bite. Check the company's disclosed top-customer data in the dossier."
        : "Multiple clients share the book — single-counterparty risk looks limited from these wins alone."),
  };
}
