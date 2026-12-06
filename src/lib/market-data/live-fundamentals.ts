import type { YearlyFinancials } from "@/lib/engine/types";
import type { ScreenerData, ScreenerSchedules, ScheduleSeries, TableData } from "./screener";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

interface PeriodCol {
  index: number;
  year: number;
  month: number;
}

const PERIOD_HEADER_RE = /^([A-Za-z]{3})[\s-]*(\d{4})(?:\s*\(\s*[A-Za-z0-9]{1,4}\s*\))?\s*$/;

export function periodColumns(headers: string[]): PeriodCol[] {
  const out: PeriodCol[] = [];
  headers.forEach((h, index) => {
    const m = h.trim().match(PERIOD_HEADER_RE);
    if (!m) return;
    const month = MONTHS[m[1].toLowerCase()];
    if (!month) return;
    out.push({ index, year: Number(m[2]), month });
  });
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function rowMap(td: TableData): Map<string, (number | null)[]> {
  const map = new Map<string, (number | null)[]>();
  for (const r of td.rows) map.set(norm(r.label), r.values);
  return map;
}

export function pick(map: Map<string, (number | null)[]>, ...labels: string[]): (number | null)[] | null {
  for (const l of labels) {
    const v = map.get(norm(l));
    if (v) return v;
  }
  return null;
}

export const at = (vals: (number | null)[] | null, col: { index: number }): number | null =>
  vals && col.index < vals.length ? vals[col.index] ?? null : null;

function series(
  td: TableData,
  cols: PeriodCol[],
  ...labels: string[]
): { year: number; month: number; value: number | null }[] {
  const map = rowMap(td);
  const vals = pick(map, ...labels);
  return cols.map((c) => ({ year: c.year, month: c.month, value: at(vals, c) }));
}

const sum2 = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

function sub(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return a - b;
}

const firstNonNull = (...vals: (number | null)[]): number | null => {
  for (const v of vals) if (v !== null) return v;
  return null;
};

export function deriveGrossProfitCr(
  revenueCr: number | null,
  materialCostPct: number | null,
  manufacturingCostPct: number | null,
): number | null {
  if (revenueCr == null || !(revenueCr > 0)) return null;
  if (materialCostPct == null || manufacturingCostPct == null) return null;
  const cogsPct = materialCostPct + manufacturingCostPct;
  if (!(cogsPct > 0) || cogsPct >= 100) return null;
  return Math.round(revenueCr * (1 - cogsPct / 100) * 100) / 100;
}

function scheduleSeriesByYear(
  rows: ScheduleSeries[] | undefined,
  ...labels: string[]
): Map<number, number> {
  const out = new Map<number, number>();
  if (!rows || !rows.length) return out;
  const wanted = new Set(labels.map(norm));
  for (const row of rows) {
    if (!wanted.has(norm(row.label))) continue;
    for (const [col, value] of row.values) {
      const m = col.trim().match(PERIOD_HEADER_RE);

      if (!m || !MONTHS[m[1].toLowerCase()]) continue;
      const year = Number(m[2]);
      if (!out.has(year)) out.set(year, value);
    }
    break;
  }
  return out;
}

export function fyEndQuarterValueByYear(
  quarterly: TableData,
  ...labels: string[]
): Map<number, number> {
  const out = new Map<number, number>();
  const map = rowMap(quarterly);
  const vals = pick(map, ...labels);
  if (!vals) return out;
  for (const c of periodColumns(quarterly.headers)) {
    if (c.month !== 3) continue;
    const v = at(vals, c);
    if (v !== null) out.set(c.year, v);
  }
  return out;
}

export interface MapOptions {

  fyEndPrice?: (year: number) => number | null;

  latestCashCr?: number | null;

  schedules?: ScreenerSchedules | null;
}

export interface LiveFundamentalsResult {
  financials: YearlyFinancials[];

  bankLike: boolean;

  firstLiveYear: number | null;
  latestFy: string | null;

  scheduleYears: number[];
  notes: string[];
}

export function mapScreenerToFinancials(
  sd: ScreenerData,
  opts: MapOptions = {},
): LiveFundamentalsResult {
  const notes: string[] = [];

  const plLabels = sd.profitLoss.rows.map((r) => norm(r.label));
  const bsLabels = sd.balanceSheet.rows.map((r) => norm(r.label));
  const bankLike =
    plLabels.includes("financingprofit") ||
    plLabels.includes("interestearned") ||
    plLabels.includes("interestexpended") ||
    bsLabels.includes("deposits") ||
    bsLabels.includes("borrowing");

  const plCols = periodColumns(sd.profitLoss.headers);
  const bsCols = periodColumns(sd.balanceSheet.headers);
  const cfCols = periodColumns(sd.cashFlow.headers);
  const ratioCols = periodColumns(sd.ratiosTable.headers);

  const years = new Set<number>();
  for (const c of [...plCols, ...bsCols, ...cfCols]) years.add(c.year);
  const sortedYears = [...years].sort((a, b) => a - b);

  const colFor = (cols: PeriodCol[], year: number): PeriodCol | null =>
    cols.find((c) => c.year === year) ?? null;

  const sales = series(sd.profitLoss, plCols, "Sales", "Revenue", "Total Revenue", "Interest Earned");
  const opProfit = series(sd.profitLoss, plCols, "Operating Profit", "Operating Profit Margins");
  const otherIncome = series(sd.profitLoss, plCols, "Other Income");
  const interest = series(sd.profitLoss, plCols, "Interest", "Interest Expended");
  const depreciation = series(sd.profitLoss, plCols, "Depreciation");
  const pbt = series(sd.profitLoss, plCols, "Profit before tax", "PBT");
  const netProfit = series(sd.profitLoss, plCols, "Net Profit", "Profit after tax", "PAT");

  const taxRupeeRow = sd.profitLoss.rows.find((r) => /^tax$/i.test(r.label.trim()));
  const eps = series(sd.profitLoss, plCols, "EPS in Rs", "EPS", "Diluted EPS");
  const payout = series(sd.profitLoss, plCols, "Dividend Payout %", "Dividend Payout");

  const research = series(sd.profitLoss, plCols, "Research & Development", "R & D", "Research and Development");

  const equityCapital = series(sd.balanceSheet, bsCols, "Equity Capital");
  const reserves = series(sd.balanceSheet, bsCols, "Reserves");
  const borrowings = series(sd.balanceSheet, bsCols, "Borrowings", "Borrowing");
  const deposits = series(sd.balanceSheet, bsCols, "Deposits");
  const advances = series(sd.balanceSheet, bsCols, "Advances");
  const totalAssets = series(sd.balanceSheet, bsCols, "Total Assets");
  const fixedAssets = series(sd.balanceSheet, bsCols, "Fixed Assets");
  const cwip = series(sd.balanceSheet, bsCols, "CWIP", "Capital Work in Progress");

  const totalLiabilities = series(sd.balanceSheet, bsCols, "Total Liabilities");

  const cfo = series(sd.cashFlow, cfCols, "Cash from Operating Activity", "Cash from Operations");
  const fcfRow = series(sd.cashFlow, cfCols, "Free Cash Flow");

  const debtorDays = series(sd.ratiosTable, ratioCols, "Debtor Days");

  const sched = opts.schedules ?? null;
  const schedEmployee = scheduleSeriesByYear(sched?.expenses, "Employee Cost %", "Employee Cost");
  const schedOther = scheduleSeriesByYear(sched?.expenses, "Other Cost %", "Other Cost");
  const schedMaterial = scheduleSeriesByYear(sched?.expenses, "Material Cost %", "Material Cost");
  const schedManufacturing = scheduleSeriesByYear(
    sched?.expenses,
    "Manufacturing Cost %",
    "Manufacturing Cost",
  );
  const schedGrossBlock = scheduleSeriesByYear(sched?.fixedAssets, "Gross Block");
  const schedAccDep = scheduleSeriesByYear(sched?.fixedAssets, "Accumulated Depreciation");
  const schedNetFA = scheduleSeriesByYear(sched?.fixedAssets, "Net Fixed Assets");
  const schedPayables = scheduleSeriesByYear(sched?.otherLiabilities, "Trade Payables");
  const schedShortDebt = scheduleSeriesByYear(
    sched?.borrowings,
    "Short term Borrowings",
    "Short Term Borrowings",
  );
  const schedLongDebt = scheduleSeriesByYear(
    sched?.borrowings,
    "Long term Borrowings",
    "Long Term Borrowings",
  );
  const schedReceivables = scheduleSeriesByYear(sched?.otherAssets, "Trade receivables");
  const schedInventories = scheduleSeriesByYear(sched?.otherAssets, "Inventories", "Inventory");

  const schedCashEquiv = scheduleSeriesByYear(sched?.otherAssets, "Cash Equivalents");

  const schedExceptional = scheduleSeriesByYear(sched?.otherIncome, "Exceptional items");

  const gnpaByYear = fyEndQuarterValueByYear(sd.quarterly, "Gross NPA %", "Gross NPA");
  const nnpaByYear = fyEndQuarterValueByYear(sd.quarterly, "Net NPA %", "Net NPA");

  const advanceYears: number[] = [];

  const val = (
    s: { year: number; month: number; value: number | null }[],
    year: number,
  ): number | null => s.find((x) => x.year === year)?.value ?? null;

  const promoterForYear = (year: number): number | null => {
    const sh = sd.shareholding;
    if (!sh) return null;
    for (let i = 0; i < sh.periods.length; i++) {
      const m = sh.periods[i].match(/^([A-Za-z]{3})\s*(\d{4})(?:\s*\(\s*[A-Za-z0-9]{1,4}\s*\))?\s*$/);
      if (!m) continue;
      const month = MONTHS[m[1].toLowerCase()];
      const pYear = Number(m[2]);
      if (pYear === year && month === 3) return sh.promoter[i] ?? null;
    }
    return null;
  };

  const financials: YearlyFinancials[] = [];
  const maxYear = sortedYears[sortedYears.length - 1] ?? null;
  const scheduleYears: number[] = [];
  const recvReplacedYears: number[] = [];
  const gpDerivedYears: number[] = [];
  const gnpaYears: number[] = [];
  const exceptionalYears: number[] = [];
  const researchYears: number[] = [];

  for (const year of sortedYears) {
    const revenue = val(sales, year);
    const op = val(opProfit, year);
    const dep = val(depreciation, year);
    const pat = val(netProfit, year);
    const pbtV = val(pbt, year);
    const epsV = val(eps, year);
    const cfoV = val(cfo, year);
    const fcfV = val(fcfRow, year);

    const taxRow = taxRupeeRow
      ? taxRupeeRow.values[colFor(plCols, year)?.index ?? -1] ?? null
      : null;
    const tax = taxRow !== null ? taxRow : sub(pbtV, pat);

    const equity = sum2(val(equityCapital, year), val(reserves, year));
    const debt = val(borrowings, year);

    let capex: number | null = null;
    if (cfoV !== null && fcfV !== null) capex = cfoV - fcfV;
    if (capex === null) {
      const faNow = sum2(val(fixedAssets, year), val(cwip, year));
      const faPrev = (() => {
        const prev = sortedYears[sortedYears.indexOf(year) - 1];
        return prev !== undefined ? sum2(val(fixedAssets, prev), val(cwip, prev)) : null;
      })();
      if (faNow !== null && faPrev !== null) capex = sum2(sub(faNow, faPrev), dep);
    }

    const shares = pat !== null && epsV !== null && epsV > 0 ? pat / epsV : null;

    const payoutV = val(payout, year);
    const dps = payoutV !== null && epsV !== null ? (payoutV / 100) * epsV : null;

    const dd = val(debtorDays, year);
    const receivablesDerived =
      !bankLike && dd !== null && revenue !== null && revenue > 0 ? (dd / 365) * revenue : null;

    const sEmployee = schedEmployee.get(year) ?? null;
    const sOther = schedOther.get(year) ?? null;
    const sMaterial = schedMaterial.get(year) ?? null;
    const sManufacturing = schedManufacturing.get(year) ?? null;
    const sGrossBlock = schedGrossBlock.get(year) ?? null;
    const sAccDep = schedAccDep.get(year) ?? null;
    const sNetFA = schedNetFA.get(year) ?? null;
    const sPayables = schedPayables.get(year) ?? null;
    const sShortDebt = schedShortDebt.get(year) ?? null;
    const sLongDebt = schedLongDebt.get(year) ?? null;
    const sReceivables = schedReceivables.get(year) ?? null;
    const sInventories = schedInventories.get(year) ?? null;
    const sCashEquiv = schedCashEquiv.get(year) ?? null;

    const sExceptional = schedExceptional.get(year) ?? null;
    const sExceptionalNorm = sExceptional === 0 ? 0 : sExceptional;
    if (sExceptionalNorm !== null) exceptionalYears.push(year);
    if (
      [sEmployee, sOther, sMaterial, sManufacturing, sGrossBlock, sAccDep, sNetFA, sPayables, sShortDebt, sLongDebt, sReceivables, sInventories, sCashEquiv, sExceptionalNorm].some(
        (v) => v !== null,
      )
    ) {
      scheduleYears.push(year);
    }
    const receivables = firstNonNull(sReceivables, receivablesDerived);
    if (sReceivables !== null && receivablesDerived !== null) recvReplacedYears.push(year);

    const gnpaV = gnpaByYear.get(year) ?? null;
    const nnpaV = nnpaByYear.get(year) ?? null;
    if (gnpaV !== null) gnpaYears.push(year);

    const advancesV = bankLike ? val(advances, year) : null;
    if (advancesV !== null) advanceYears.push(year);

    const researchV = val(research, year);
    if (researchV !== null) researchYears.push(year);

    const grossProfitV = deriveGrossProfitCr(revenue, sMaterial, sManufacturing);
    if (grossProfitV !== null) gpDerivedYears.push(year);

    let histPe: number | null = null;
    let histPb: number | null = null;
    const p = opts.fyEndPrice?.(year) ?? null;
    if (p !== null && p > 0) {
      if (epsV !== null && epsV > 0) histPe = p / epsV;
      const bvps = equity !== null && shares !== null && shares > 0 ? equity / shares : null;
      if (bvps !== null && bvps > 0) histPb = p / bvps;
    }

    const fyLabel = `FY${year}`;

    const f: YearlyFinancials = {
      fiscalYear: fyLabel,
      year,
      reportingDate: `${year}-03-31`,

      revenue,
      ebitda: bankLike ? null : sum2(op, dep),
      ebit: bankLike ? null : op,
      otherIncome: val(otherIncome, year),

      exceptionalItems: sExceptionalNorm,
      interestExpense: val(interest, year),
      tax,
      pat,
      eps: epsV,

      cfo: cfoV,
      capex,
      fcf: firstNonNull(fcfV, cfoV !== null && capex !== null ? cfoV - capex : null),

      equity,
      totalDebt: debt,

      cash: firstNonNull(sCashEquiv, opts.latestCashCr != null && year === maxYear ? opts.latestCashCr : null),
      shares,
      receivables,
      inventory: sInventories,
      goodwill: null,
      currentAssets: null,
      currentLiabilities: null,
      totalAssets: val(totalAssets, year),

      grossProfit: grossProfitV,

      promoterHolding: promoterForYear(year),

      promoterPledge: null,
      dividendPerShare: dps,
      auditor: null,
      auditorQualification: null,
      relatedPartyShare: null,

      histPe,
      histPb,

      nimPct: null,
      gnpaPct: gnpaV,
      nnpaPct: nnpaV,
      creditCostPct: null,
      crarPct: null,
      casaPct: null,
      provisionCoveragePct: null,
      loanBook: bankLike ? val(advances, year) : null,
      deposits: bankLike ? val(deposits, year) : null,
      costOfFundsPct: null,
      employeeCostPct: sEmployee,
      clientTopPct: null,

      depreciation: dep,

      fixedAssets: firstNonNull(sNetFA, val(fixedAssets, year)),
      grossBlock: sGrossBlock,
      accumulatedDepreciation: sAccDep,
      totalLiabilities: val(totalLiabilities, year),
      otherCostPct: sOther,
      materialCostPct: sMaterial,
      manufacturingCostPct: sManufacturing,
      tradePayables: sPayables,

      shortTermDebt: sShortDebt,
      longTermDebt: sLongDebt,

      cwip: val(cwip, year),

      researchSpend: researchV,
    };
    financials.push(f);
  }

  if (bankLike) notes.push("Lender P&L detected — EBITDA/EBIT left null (engine judges lenders on ROE/P/B).");
  notes.push("TTM columns excluded — annual statements only keep CAGRs year-aligned.");
  if (opts.fyEndPrice) notes.push("histPe/histPb derived from Yahoo monthly closes at each FY end.");
  if (opts.latestCashCr != null) notes.push("Latest-FY cash from Yahoo totalCash; earlier years null (not disclosed on screener).");
  notes.push("capex = CFO − Free Cash Flow (screener FCF row) or Δ(Fixed Assets + CWIP) + Depreciation estimate.");
  if (gpDerivedYears.length) {
    notes.push(
      `gross profit DERIVED (not reported) on FY${gpDerivedYears.join(", FY")} — revenue × (1 − material% − manufacturing%) from the schedules' COGS legs; a reported figure (Yahoo deep history) still wins where present.`,
    );
  }

  if (gnpaYears.length) {
    notes.push(
      `GNPA/NNPA from the quarterly table's March-ending (FY-end) quarters — published only where screener.in serves it (FY${gnpaYears.join(", FY")} here); NIM/CRAR/CASA/credit-cost/provision-coverage/cost-of-funds are not published by screener.in and stay null.`,
    );
  }
  if (advanceYears.length) {
    notes.push(
      `loan book (the balance-sheet Advances row) stored on FY${advanceYears.join(", FY")} — feeds Mukherjea LT-03's lender filter (loan-book growth ≥15% per year) and the Saurabh Mukherjea lender branch; a stored LenderCtx quarter still wins on the latest year.`,
    );
  }
  if (exceptionalYears.length) {
    notes.push(
      `exceptional items stored as published (₹ cr, sign included) on FY${exceptionalYears.join(", FY")} from the Other-Income schedule — the annual P&L table itself serves no exceptional row.`,
    );
  }

  if (researchYears.length) {
    notes.push(
      `research spend stored from the P&L research row on FY${researchYears.join(", FY")} — stored for the record (no whitelisted master's rule consumes R&D spend today); years without a published row stay null (the honest abstention).`,
    );
  } else {
    notes.push(
      "research spend: this page publishes no P&L research row — researchSpend stays null on every year (stored only when published; never a guessed zero).",
    );
  }
  notes.push(
    "promoter pledge: screener.in serves no pledge data on its current pages (live-probe 2026-10-03) — stays null until a source publishes it; a stored value survives the merge.",
  );

  if (sched) {
    notes.push(
      "screener.in schedules merged by year: employee/material/manufacturing/other cost % of sales, the Other-Income breakdown (exceptional items + normal other income), gross block, accumulated depreciation, borrowings long/short-term split, trade payables, and the exact trade receivables / inventories / cash-equivalents rows.",
    );
    if (recvReplacedYears.length) {
      notes.push(
        `Schedule-exact trade receivables replaced the Debtor-Days derivation on FY${recvReplacedYears.join(", FY")}.`,
      );
    }
    notes.push(
      'cash = the schedules "Cash Equivalents" row only (bank balances are NOT added to it); long/short-term debt = the Borrowings schedule rows exactly as published (lease and other borrowing rows are not folded into either leg).',
    );
    notes.push(
      "depreciation stored from the P&L row; totalLiabilities from the balance-sheet row; fixedAssets = net block (schedule Net Fixed Assets when published, else the balance-sheet Fixed Assets row); cwip = the main balance-sheet CWIP row (Mukherjea LT-34b's capitalization-games WATCH input).",
    );
    for (const n of sched.notes) notes.push(`schedules: ${n}`);
  }

  return {
    financials,
    bankLike,
    firstLiveYear: sortedYears[0] ?? null,
    latestFy: maxYear !== null ? `FY${maxYear}` : null,
    scheduleYears,
    notes,
  };
}

function seedGpIsReported(s: YearlyFinancials): boolean {
  if (s.grossProfit == null) return false;
  const ref = String((s as { sourceRef?: unknown }).sourceRef ?? "");
  return /deep-history|fundamentals-timeseries/i.test(ref);
}

export function mergeWithSeed(
  live: YearlyFinancials[],
  seed: YearlyFinancials[],
): YearlyFinancials[] {
  const seedByYear = new Map<number, YearlyFinancials>();
  for (const s of seed) seedByYear.set(s.year, s);
  const firstLiveYear = live.length ? live[0].year : null;

  const out: YearlyFinancials[] = [];

  for (const s of seed) {
    if (firstLiveYear === null || s.year < firstLiveYear) out.push(s);
  }
  for (const l of live) {
    const s = seedByYear.get(l.year);
    if (!s) {
      out.push(l);
      continue;
    }
    out.push({
      ...s,
      ...l,

      exceptionalItems: l.exceptionalItems ?? s.exceptionalItems ?? null,
      cash: l.cash ?? s.cash ?? null,
      inventory: l.inventory ?? s.inventory ?? null,
      goodwill: l.goodwill ?? s.goodwill ?? null,
      currentAssets: l.currentAssets ?? s.currentAssets ?? null,
      currentLiabilities: l.currentLiabilities ?? s.currentLiabilities ?? null,

      grossProfit: seedGpIsReported(s) ? s.grossProfit : (l.grossProfit ?? s.grossProfit ?? null),
      promoterPledge: l.promoterPledge ?? s.promoterPledge ?? null,
      auditor: l.auditor ?? s.auditor ?? null,
      auditorQualification: l.auditorQualification ?? s.auditorQualification ?? null,
      relatedPartyShare: l.relatedPartyShare ?? s.relatedPartyShare ?? null,
      histPe: l.histPe ?? s.histPe ?? null,
      histPb: l.histPb ?? s.histPb ?? null,
      nimPct: l.nimPct ?? s.nimPct ?? null,
      gnpaPct: l.gnpaPct ?? s.gnpaPct ?? null,
      nnpaPct: l.nnpaPct ?? s.nnpaPct ?? null,
      creditCostPct: l.creditCostPct ?? s.creditCostPct ?? null,
      crarPct: l.crarPct ?? s.crarPct ?? null,
      casaPct: l.casaPct ?? s.casaPct ?? null,
      provisionCoveragePct: l.provisionCoveragePct ?? s.provisionCoveragePct ?? null,
      loanBook: l.loanBook ?? s.loanBook ?? null,

      deposits: l.deposits ?? s.deposits ?? null,

      researchSpend: l.researchSpend ?? s.researchSpend ?? null,
      costOfFundsPct: l.costOfFundsPct ?? s.costOfFundsPct ?? null,
      employeeCostPct: l.employeeCostPct ?? s.employeeCostPct ?? null,
      clientTopPct: l.clientTopPct ?? s.clientTopPct ?? null,

      promoterHolding: l.promoterHolding ?? s.promoterHolding ?? null,
    });
  }
  return out.sort((a, b) => a.year - b.year);
}
