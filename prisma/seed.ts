
import { PrismaClient } from "@prisma/client";


interface SeedProfile {
  ticker: string;
  name: string;
  sector: string;
  industry: string;
  companyType: "financial" | "industrial";
  listingYear?: number;
  marketCapOverride?: number | null;
  baseYear: number;
  baseRevenue: number;
  baseShares: number;
  baseEquity: number;
  baseDebt: number;
  baseCash: number;
  growth: number[];
  targetRoce?: number[];
  targetRoe?: number[];
  targetDE?: number | [number, number];
  debtGrowthPct?: number;
  debtSchedule?: Record<number, number>;
  deleveraging?: boolean;
  capitalRaise?: Record<number, number>;
  dsoDays: number | [number, number];
  dioDays: number | [number, number];
  depRate: number;
  otherIncomeRate: number;
  capexRate: number;
  payoutRatio: number;
  dilutionPct?: number | Record<number, number>;
  cfoQuality?: number | Record<number, number>;
  exceptionalSchedule?: Record<number, number>;
  goodwillSchedule?: Record<number, number>;
  patOverrides?: Record<number, number>;
  revenueOverrides?: Record<number, number>;
  auditor?: string;
  auditorChange?: Record<number, string>;
  auditorQualification?: { from: number; to?: number; text: string };
  promoter?: number | [number, number] | null;
  pledge?: number | [number, number] | null;
  rptShare?: number;
  cashFloorPct?: number;
  cashCapPct?: number;
  peAnchor?: number;
  pbAnchor?: number;
  moatScore: number;
  description: string;
  businessOverview: string;
  moatNotes: string;
  managementNotes: string;
  riskNotes: string;
  missing?: Record<string, number[]>;
}

interface SeedOrderData {
  orders: Array<{
    announcedOn: string;
    orderValueCr: number;
    customer: string;
    customerType: string;
    orderType: string;
    executionMonths: number;
    expectedCompletion: string | null;
    source: string;
    sourceRef: string;
    note: string;
    flaggedEstimate?: boolean;
  }>;
  orderBook: Record<string, number>;
  intake?: Record<string, number>;
}

const requireSeedModule = async (spec: string): Promise<Record<string, unknown>> => {
  try {
    return (await import(spec)) as Record<string, unknown>;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND") return {};
    console.warn(`[seed] module ${spec} present but failed to load:`, (err as Error).message);
    throw err;
  }
};

const modCompanies = await requireSeedModule("../src/db/companies");
const modP3A = await requireSeedModule("../src/db/companies-p3a");
const modP3B1 = await requireSeedModule("../src/db/companies-p3b1");
const modP3B2 = await requireSeedModule("../src/db/companies-p3b2");
const modP3C = await requireSeedModule("../src/db/companies-p3c");
const modP3D = await requireSeedModule("../src/db/companies-p3d");
const modOrders = await requireSeedModule("../src/db/orders");

const SEED_COMPANIES = (modCompanies.SEED_COMPANIES ?? []) as SeedProfile[];
const SEED_COMPANIES_P3A = (modP3A.SEED_COMPANIES ?? []) as SeedProfile[];
const SEED_COMPANIES_P3B1 = (modP3B1.SEED_COMPANIES ?? []) as SeedProfile[];
const SEED_COMPANIES_P3B2 = (modP3B2.SEED_COMPANIES ?? []) as SeedProfile[];
const SEED_COMPANIES_P3C = (modP3C.SEED_COMPANIES ?? []) as SeedProfile[];
const SEED_COMPANIES_P3D = (modP3D.SEED_COMPANIES ?? []) as SeedProfile[];
const PE_BANDS_P3A = (modP3A.PE_BANDS ?? {}) as Record<string, [number, number]>;
const PB_BANDS_P3A = (modP3A.PB_BANDS ?? {}) as Record<string, [number, number]>;
const GROSS_MARGIN_P3A = (modP3A.GROSS_MARGIN ?? {}) as Record<string, number>;
const PB_BANDS_P3B1 = (modP3B1.PB_BANDS ?? {}) as Record<string, [number, number]>;
const SECTOR_METRICS_P3B1 = (modP3B1.SECTOR_METRICS ?? {}) as Record<string, SectorMetricPath>;
const PE_BANDS_P3B2 = (modP3B2.PE_BANDS ?? {}) as Record<string, [number, number]>;
const GROSS_MARGIN_P3B2 = (modP3B2.GROSS_MARGIN ?? {}) as Record<string, number>;
const SECTOR_METRICS_P3B2 = (modP3B2.SECTOR_METRICS ?? {}) as Record<string, SectorMetricPath>;
const PE_BANDS_P3C = (modP3C.PE_BANDS ?? {}) as Record<string, [number, number]>;
const GROSS_MARGIN_P3C = (modP3C.GROSS_MARGIN ?? {}) as Record<string, number>;
const PE_BANDS_P3D = (modP3D.PE_BANDS ?? {}) as Record<string, [number, number]>;
const PB_BANDS_P3D = (modP3D.PB_BANDS ?? {}) as Record<string, [number, number]>;
const GROSS_MARGIN_P3D = (modP3D.GROSS_MARGIN ?? {}) as Record<string, number>;
const ORDER_BOOK_DATA = (modOrders.ORDER_BOOK_DATA ?? {}) as Record<string, SeedOrderData>;
const W52_BANDS = (modOrders.W52_BANDS ?? {}) as Record<string, { hi: number; lo: number }>;

const prisma = new PrismaClient();

const ALL_SEED_COMPANIES: SeedProfile[] = [
  ...SEED_COMPANIES,
  ...SEED_COMPANIES_P3A,
  ...SEED_COMPANIES_P3B1,
  ...SEED_COMPANIES_P3B2,
  ...SEED_COMPANIES_P3C,
  ...SEED_COMPANIES_P3D,
];

if (ALL_SEED_COMPANIES.length === 0) {
  console.log(
    "[seed] NO seed-data modules in this tree — src/db/companies*.ts and src/db/orders.ts never shipped in this build " +
      "(checked: not in the repo, not in git history, not inside the release zip; zips ship DB-less per Rule 11.3). " +
      "Nothing seeded, nothing fabricated — the app boots into its honest empty state (run FETCH ALL for real data).",
  );
  await prisma.$disconnect();
  process.exit(0);
}

const PE_BANDS: Record<string, [number, number]> = {
  ASIANPAINT: [42, 52],
  DMART: [92, 96],
  TITAN: [92, 86],
  TCS: [27, 29],
  INFY: [27, 25],
  DIVISLAB: [125, 76],
  PAGEIND: [52, 57],
  PIDILITIND: [62, 67],
  DIXON: [115, 128],
  MARUTI: [25, 28],
  ITC: [24, 25],
  HINDUNILVR: [51, 54],
  LT: [29, 34],
  COALINDIA: [8.4, 7],
  SUNPHARMA: [32, 35],
  RELIANCE: [23, 24],
  BHARATFORG: [40, 44],
  MOTHERSUMI: [26, 27],
  TATASTEEL: [18, 16],
  VEDL: [16, 18],
  ADANIENT: [26, 30],
  FSNL: [150, 165],
  ...PE_BANDS_P3A,
  ...PE_BANDS_P3B2,
  ...PE_BANDS_P3C,
  ...PE_BANDS_P3D,
};
const PB_BANDS: Record<string, [number, number]> = {
  HDFCBANK: [4.4, 2.75],
  BAJFINANCE: [4.6, 5.1],
  YESBANK: [2.6, 1.35],
  ...PB_BANDS_P3A,
  ...PB_BANDS_P3B1,
  ...PB_BANDS_P3D,
};

const GROSS_MARGIN_PCT: Record<string, number> = {
  ASIANPAINT: 24,
  PIDILITIND: 45,
  TITAN: 55,
  DMART: 8,
  TCS: 28,
  INFY: 29,
  DIVISLAB: 38,
  PAGEIND: 58,
  DIXON: 6,
  MARUTI: 12,
  ITC: 36,
  HINDUNILVR: 52,
  LT: 12,
  COALINDIA: 30,
  SUNPHARMA: 40,
  RELIANCE: 18,
  BHARATFORG: 28,
  MOTHERSUMI: 22,
  TATASTEEL: 22,
  VEDL: 20,
  ADANIENT: 14,
  FSNL: 42,
  IDEA: 60,
  ...GROSS_MARGIN_P3A,
  ...GROSS_MARGIN_P3B2,
  ...GROSS_MARGIN_P3C,
  ...GROSS_MARGIN_P3D,
};

const r1 = (x: number): number => Math.round(x * 10) / 10;
const r2 = (x: number): number => Math.round(x * 100) / 100;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

interface SectorMetricPath {
  nimPct?: number[];
  gnpaPct?: number[];
  nnpaPct?: number[];
  creditCostPct?: number[];
  crarPct?: number[];
  casaPct?: number[];
  provisionCoveragePct?: number[];
  loanBook?: number[];
  deposits?: number[];
  costOfFundsPct?: number[];
  employeeCostPct?: number[];
  clientTopPct?: number[];
  note?: string;
}

const SECTOR_METRICS: Record<string, SectorMetricPath> = {
  HDFCBANK: {
    nimPct: [4.1, 4.2, 4.25, 4.3, 4.35, 4.3, 4.15, 4.1, 4.1, 4.15, 4.3],
    gnpaPct: [1.05, 1.15, 1.25, 1.35, 1.45, 1.26, 1.05, 1.08, 1.12, 1.1, 1.05],
    nnpaPct: [0.3, 0.33, 0.4, 0.45, 0.5, 0.4, 0.32, 0.35, 0.36, 0.33, 0.3],
    creditCostPct: [0.45, 0.5, 0.55, 0.6, 0.65, 0.75, 0.6, 0.5, 0.45, 0.4, 0.4],
    crarPct: [16.2, 16.5, 16.8, 17.0, 17.3, 16.5, 18.5, 18.0, 17.5, 17.8, 18.3],
    casaPct: [43, 44, 45, 46, 47, 46, 44, 43, 42, 41, 39],
    provisionCoveragePct: [72, 73, 74, 75, 74, 77, 76, 75, 74, 73, 75],
    loanBook: [340000, 391000, 457000, 544000, 659000, 804000, 932000, 1058000, 1206000, 1400000, 2490000],
    deposits: [311000, 360000, 422000, 510000, 621000, 760000, 883000, 1071000, 1243000, 1426000, 2380000],
    costOfFundsPct: [5.2, 5.0, 4.6, 4.4, 4.5, 4.7, 4.9, 4.6, 4.4, 4.3, 4.4],
  },
  YESBANK: {
    nimPct: [3.1, 3.0, 3.0, 2.9, 2.75, 2.6, 2.2, 2.05, 2.2, 2.3, 2.5],
    gnpaPct: [1.5, 1.8, 2.2, 2.8, 4.0, 6.5, 16.8, 15.4, 13.9, 8.1, 5.2],
    nnpaPct: [0.5, 0.6, 0.8, 1.2, 2.0, 3.5, 8.0, 5.9, 4.9, 2.2, 1.6],
    creditCostPct: [0.5, 0.6, 0.8, 1.2, 2.0, 3.5, 12.0, 2.0, 1.5, 1.0, 0.9],
    crarPct: [13.5, 13.2, 13.0, 12.5, 11.8, 9.9, 16.6, 17.5, 17.0, 16.8, 15.7],
    casaPct: [34, 33, 32, 31, 30, 29, 31, 30, 29, 28, 28],
    provisionCoveragePct: [30, 32, 35, 38, 40, 33, 50, 63, 71, 80, 84],
    loanBook: [58000, 68000, 80000, 98000, 122000, 160000, 172000, 160000, 138000, 121000, 118000],
    deposits: [74000, 84000, 97000, 115000, 141000, 176000, 157000, 151000, 142000, 137000, 131000],
    costOfFundsPct: [6.5, 6.3, 6.0, 5.8, 6.0, 6.8, 7.2, 5.8, 5.0, 4.8, 4.9],
  },
  BAJFINANCE: {
    nimPct: [7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.4, 7.5, 7.8, 8.0, 8.1],
    gnpaPct: [0.5, 0.55, 0.6, 0.65, 0.7, 0.8, 1.98, 2.2, 1.8, 0.9, 0.6],
    nnpaPct: [0.15, 0.2, 0.2, 0.25, 0.3, 0.4, 0.75, 1.06, 0.7, 0.35, 0.25],
    creditCostPct: [0.6, 0.65, 0.7, 0.75, 0.8, 0.9, 2.6, 1.8, 1.0, 0.8, 0.7],
    crarPct: [16.5, 16.8, 16.6, 17.2, 16.9, 17.5, 15.5, 15.8, 16.4, 16.1, 16.3],
    provisionCoveragePct: [55, 56, 57, 58, 60, 62, 55, 58, 60, 62, 64],
    loanBook: [29500, 37900, 49500, 63800, 82000, 106000, 115400, 138700, 167000, 200000, 243000],
    costOfFundsPct: [8.5, 8.2, 7.9, 7.7, 7.9, 8.2, 8.4, 7.5, 7.0, 7.2, 7.3],
  },
  TCS: {
    employeeCostPct: [54.0, 54.5, 55.0, 55.5, 56.0, 57.0, 57.5, 57.0, 56.5, 56.5, 56.8],
    clientTopPct: [6.8, 6.6, 6.4, 6.2, 6.0, 5.8, 5.6, 5.4, 5.3, 5.2, 5.1],
  },
  INFY: {
    employeeCostPct: [57.0, 58.0, 59.0, 60.5, 61.0, 61.5, 60.0, 59.5, 60.0, 59.5, 59.8],
    clientTopPct: [10.5, 10.8, 11.0, 11.2, 11.5, 12.0, 12.5, 13.0, 12.8, 12.5, 12.4],
  },
  ...SECTOR_METRICS_P3B1,
  ...SECTOR_METRICS_P3B2,
};

function applySectorMetrics(ticker: string, baseYear: number, rows: Row[]): void {
  const path = SECTOR_METRICS[ticker];
  if (!path) return;
  for (const rw of rows) {
    const i = rw.year - baseYear;
    if (i < 0) continue;
    const at = (arr?: number[]): number | null => {
      if (!arr || i >= arr.length) return null;
      const v = arr[i];
      return v === undefined ? null : v;
    };
    rw.nimPct = at(path.nimPct);
    rw.gnpaPct = at(path.gnpaPct);
    rw.nnpaPct = at(path.nnpaPct);
    rw.creditCostPct = at(path.creditCostPct);
    rw.crarPct = at(path.crarPct);
    rw.casaPct = at(path.casaPct);
    rw.provisionCoveragePct = at(path.provisionCoveragePct);
    rw.loanBook = at(path.loanBook) !== null ? r1(at(path.loanBook) as number) : null;
    rw.deposits = at(path.deposits) !== null ? r1(at(path.deposits) as number) : null;
    rw.costOfFundsPct = at(path.costOfFundsPct);
    rw.employeeCostPct = at(path.employeeCostPct);
    rw.clientTopPct = at(path.clientTopPct);
  }
}

function hashTick(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100000;
  return h;
}

function reportingDate(ticker: string, year: number): string {
  const day = 20 + (hashTick(ticker + year) % 8);
  return `${year}-05-${String(day).padStart(2, "0")}`;
}

function schedAt(schedule: Record<number, number>, year: number): number | null {
  const years = Object.keys(schedule).map(Number).sort((a, b) => a - b);
  if (years.length === 0) return null;
  if (year <= years[0]) return schedule[years[0]];
  if (year >= years[years.length - 1]) return schedule[years[years.length - 1]];
  for (let i = 0; i < years.length - 1; i++) {
    const y0 = years[i];
    const y1 = years[i + 1];
    if (year >= y0 && year <= y1) {
      const t = (year - y0) / (y1 - y0);
      return schedule[y0] + t * (schedule[y1] - schedule[y0]);
    }
  }
  return null;
}

function pairAt(v: number | [number, number] | undefined, t: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "number") return v;
  return v[0] + (v[1] - v[0]) * t;
}

function dilutionForYear(p: SeedProfile, year: number): number {
  if (typeof p.dilutionPct === "number") return p.dilutionPct;
  if (p.dilutionPct && p.dilutionPct[year] !== undefined) return p.dilutionPct[year];
  return 0;
}

function cfoQualityForYear(p: SeedProfile, year: number): number {
  if (typeof p.cfoQuality === "number") return p.cfoQuality;
  if (p.cfoQuality && p.cfoQuality[year] !== undefined) return p.cfoQuality[year];
  const vals = Object.values(p.cfoQuality ?? {});
  return vals.length ? vals[vals.length - 1] : 1;
}

function idxFor(year: number, baseYear: number): number {
  return year === baseYear ? 0 : year - baseYear - 1;
}

function targetRoceAt(p: SeedProfile, year: number): number | undefined {
  if (!p.targetRoce) return undefined;
  const i = idxFor(year, p.baseYear);
  return p.targetRoce[Math.max(0, Math.min(i, p.targetRoce.length - 1))];
}

function targetRoeAt(p: SeedProfile, year: number): number | undefined {
  if (!p.targetRoe) return undefined;
  const i = idxFor(year, p.baseYear);
  return p.targetRoe[Math.max(0, Math.min(i, p.targetRoe.length - 1))];
}

function growthAt(p: SeedProfile, year: number): number {
  const i = year - p.baseYear - 1;
  if (i < 0 || i >= p.growth.length) return 0;
  return p.growth[i];
}

function auditorForYear(p: SeedProfile, year: number): string | null {
  if (p.auditorChange) {
    const changeYears = Object.keys(p.auditorChange).map(Number).sort((a, b) => b - a);
    for (const cy of changeYears) {
      if (year >= cy) return p.auditorChange[cy];
    }
  }
  return p.auditor ?? null;
}

function qualificationForYear(p: SeedProfile, year: number): string | null {
  const q = p.auditorQualification;
  if (!q) return null;
  if (year >= q.from && (q.to === undefined || year <= q.to)) return q.text;
  return null;
}

interface Row {
  fiscalYear: string;
  year: number;
  reportingDate: string | null;
  revenue: number | null;
  ebitda: number | null;
  ebit: number | null;
  otherIncome: number | null;
  exceptionalItems: number | null;
  interestExpense: number | null;
  tax: number | null;
  pat: number | null;
  eps: number | null;
  cfo: number | null;
  capex: number | null;
  fcf: number | null;
  equity: number | null;
  totalDebt: number | null;
  cash: number | null;
  shares: number | null;
  receivables: number | null;
  inventory: number | null;
  goodwill: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  totalAssets: number | null;
  grossProfit: number | null;
  promoterHolding: number | null;
  promoterPledge: number | null;
  dividendPerShare: number | null;
  auditor: string | null;
  auditorQualification: string | null;
  relatedPartyShare: number | null;
  sourceRef: string;
  histPe: number | null;
  histPb: number | null;
  nimPct?: number | null;
  gnpaPct?: number | null;
  nnpaPct?: number | null;
  creditCostPct?: number | null;
  crarPct?: number | null;
  casaPct?: number | null;
  provisionCoveragePct?: number | null;
  loanBook?: number | null;
  deposits?: number | null;
  costOfFundsPct?: number | null;
  employeeCostPct?: number | null;
  clientTopPct?: number | null;
}

function ruleEngineBalances(
  p: SeedProfile,
  financial: boolean,
  revenue: number,
  ebitda: number | null,
  receivables: number | null,
  inventory: number | null,
  cash: number,
  equity: number,
  totalDebt: number
): { currentAssets: number | null; currentLiabilities: number | null; totalAssets: number | null; grossProfit: number | null } {
  if (financial) {
    const otherLiab = 0.02 * revenue;
    return {
      currentAssets: null,
      currentLiabilities: null,
      totalAssets: r1(equity + totalDebt + otherLiab),
      grossProfit: null,
    };
  }
  const gm = GROSS_MARGIN_PCT[p.ticker];
  const grossProfit = gm === undefined ? null : r1((revenue * gm) / 100);
  const cogsForPayables = grossProfit !== null ? revenue - grossProfit : ebitda !== null ? Math.max(revenue - ebitda, 0) : null;
  const dio = Array.isArray(p.dioDays) ? p.dioDays[0] : p.dioDays;
  const dpo = cogsForPayables === null ? null : dio != null && dio > 0 ? Math.round(dio * 0.8) : 45;
  const payables = cogsForPayables === null || dpo === null ? null : (cogsForPayables * dpo) / 365;
  const otherCA = 0.04 * revenue;
  const otherCL = 0.05 * revenue;
  const stDebt = 0.35 * totalDebt;
  const currentAssets = (receivables ?? 0) + (inventory ?? 0) + cash + otherCA;
  const currentLiabilities = (payables ?? 0.2 * revenue) + stDebt + otherCL;
  const otherLTLiab = 0.02 * revenue;
  const totalAssets = currentLiabilities + 0.65 * totalDebt + otherLTLiab + equity;
  return {
    currentAssets: r1(currentAssets),
    currentLiabilities: r1(currentLiabilities),
    totalAssets: r1(totalAssets),
    grossProfit,
  };
}

function debtForYear(
  p: SeedProfile,
  year: number,
  prevDebt: number,
  equityEst: number
): number {
  if (p.debtSchedule) {
    const s = schedAt(p.debtSchedule, year);
    if (s !== null) return s;
  }
  if (p.debtGrowthPct !== undefined) {
    return prevDebt * (1 + p.debtGrowthPct / 100);
  }
  if (p.targetDE !== undefined) {
    const span = 2024 - p.baseYear;
    const t = span > 0 ? (year - p.baseYear) / span : 1;
    const de = pairAt(p.targetDE, t) as number;
    return Math.max(0, de * equityEst);
  }
  return prevDebt;
}

function buildRows(p: SeedProfile): Row[] {
  const rows: Row[] = [];
  const financial = p.companyType === "financial";
  const cashFloorPct = p.cashFloorPct ?? 2;
  const cashCapPct = p.cashCapPct ?? 25;

  const by = p.baseYear;
  {
    const revenue = p.baseRevenue;
    const shares = p.baseShares;
    const equity = p.baseEquity;
    const debt = p.baseDebt;
    let pat: number;
    let ebit: number | null = null;
    let ebitda: number | null = null;
    let dep: number | null = null;
    let interest: number | null = null;
    let otherIncome: number | null = null;
    let exceptional: number | null = null;
    let tax: number | null = null;

    if (financial) {
      const roe = targetRoeAt(p, by) ?? 15;
      pat = p.patOverrides?.[by] ?? (roe / 100) * equity;
      tax = pat > 0 ? (0.24 / 0.76) * pat : 0;
      interest = null;
      dep = null;
      ebit = null;
      ebitda = null;
      otherIncome = null;
    } else {
      dep = (revenue * p.depRate) / 100;
      const oi = (revenue * p.otherIncomeRate) / 100;
      const intr = debt > 0 ? 0.085 * debt : 0;
      const exc = p.exceptionalSchedule?.[by] ?? 0;
      if (p.patOverrides?.[by] !== undefined) {
        pat = p.patOverrides[by];
        tax = 0;
        ebit = pat + exc - oi + intr;
      } else {
        const roce = (targetRoceAt(p, by) ?? 10) / 100;
        ebit = roce * (equity + debt);
        const pbt = ebit + oi - intr + exc;
        tax = pbt > 0 ? 0.252 * pbt : 0;
        pat = pbt - tax;
      }
      ebitda = ebit + dep;
      interest = intr;
      otherIncome = oi;
      exceptional = exc !== 0 ? exc : 0;
    }

    const dividends = (p.payoutRatio / 100) * Math.max(pat, 0);
    const eps = pat / shares;
    const dps = dividends / shares;
    const receivables = p.dsoDays === 0 ? null : (revenue * (Array.isArray(p.dsoDays) ? p.dsoDays[0] : p.dsoDays)) / 365;
    const cogs = financial || ebitda === null ? null : Math.max(revenue - ebitda, 0);
    const baseDio = Array.isArray(p.dioDays) ? p.dioDays[0] : p.dioDays;
    const inventory = p.dioDays === 0 || cogs === null ? null : (cogs * baseDio) / 365;
    const cfoQ = cfoQualityForYear(p, by);
    const cfo = financial ? pat : pat + (dep ?? 0) * 0 + (dep ?? 0) * cfoQ;
    const capex = financial ? null : (revenue * p.capexRate) / 100;
    const fcf = capex === null || cfo === null ? null : cfo - capex;
    const goodwill = p.goodwillSchedule ? schedAt(p.goodwillSchedule, by) ?? 0 : 0;

    const balances = ruleEngineBalances(p, financial, revenue, ebitda, receivables, inventory, p.baseCash, equity, debt);
    rows.push({
      fiscalYear: `FY${by}`,
      year: by,
      reportingDate: reportingDate(p.ticker, by),
      revenue: r1(revenue),
      ebitda: ebitda === null ? null : r1(ebitda),
      ebit: ebit === null ? null : r1(ebit),
      otherIncome: otherIncome === null ? null : r1(otherIncome),
      exceptionalItems: exceptional,
      interestExpense: interest === null ? null : r1(interest),
      tax: tax === null ? null : r1(tax),
      pat: r1(pat),
      eps: r2(eps),
      cfo: r1(cfo),
      capex: capex === null ? null : r1(capex),
      fcf: fcf === null ? null : r1(fcf),
      equity: r1(equity),
      totalDebt: r1(debt),
      cash: r1(p.baseCash),
      shares: r3(shares),
      receivables: receivables === null ? null : r1(receivables),
      inventory: inventory === null ? null : r1(inventory),
      goodwill: r1(goodwill),
      currentAssets: balances.currentAssets,
      currentLiabilities: balances.currentLiabilities,
      totalAssets: balances.totalAssets,
      grossProfit: balances.grossProfit,
      promoterHolding: p.promoter === null || p.promoter === undefined ? null : r1(pairAt(p.promoter, 0) as number),
      promoterPledge: p.pledge === null || p.pledge === undefined ? null : r1(pairAt(p.pledge, 0) as number),
      dividendPerShare: r2(dps),
      auditor: auditorForYear(p, by),
      auditorQualification: qualificationForYear(p, by),
      relatedPartyShare: p.rptShare === undefined ? null : p.rptShare,
      sourceRef: `FY${by} Annual Report — illustrative reconstruction`,
      histPe: null,
      histPb: null,
    });
  }

  for (let year = p.baseYear + 1; year <= 2024; year++) {
    const prev = rows[rows.length - 1];
    const g = growthAt(p, year) / 100;

    const revenueOverride = p.revenueOverrides?.[year];
    const revenue = revenueOverride !== undefined ? revenueOverride : (prev.revenue as number) * (1 + g);

    const dil = dilutionForYear(p, year) / 100;
    const shares = (prev.shares as number) * (1 + dil);
    const raise = p.capitalRaise?.[year] ?? 0;

    const prevPat = prev.pat as number;
    const estPat =
      p.patOverrides?.[year] !== undefined
        ? p.patOverrides[year]
        : prevPat > 0
          ? prevPat * (1 + g)
          : Math.max(prevPat * (1 + g), 0.04 * revenue);
    const estDividends = (p.payoutRatio / 100) * Math.max(estPat, 0);
    let equityEst = (prev.equity as number) + estPat - estDividends + raise;
    const equityFloor = 0.1 * revenue;
    let forcedRaise = 0;
    if (equityEst < equityFloor) {
      forcedRaise = equityFloor - equityEst;
      equityEst = equityFloor;
    }
    const totalRaise = raise + forcedRaise;

    let debt = debtForYear(p, year, prev.totalDebt as number, equityEst);
    if (financial) {
      debt = (prev.totalDebt as number) * (1 + g * 0.8 + (raise > 0 ? 0.02 : 0));
    }

    const cfoQ = cfoQualityForYear(p, year);
    let pat: number;
    let ebit: number | null = null;
    let ebitda: number | null = null;
    let dep: number | null = null;
    let interest: number | null = null;
    let otherIncome: number | null = null;
    let exceptional: number | null = null;
    let tax: number | null = null;

    const t = (year - p.baseYear) / Math.max(1, 2024 - p.baseYear);
    const dso = Array.isArray(p.dsoDays) ? p.dsoDays[0] + (p.dsoDays[1] - p.dsoDays[0]) * t : p.dsoDays;
    const receivables = dso === 0 ? null : (revenue * dso) / 365;

    if (financial) {
      const roe = targetRoeAt(p, year) ?? 15;
      pat = p.patOverrides?.[year] ?? (roe / 100) * ((prev.equity as number) + equityEst) / 2;
      tax = pat > 0 ? (0.24 / 0.76) * pat : 0;
      ebit = null;
      ebitda = null;
      dep = null;
      interest = null;
      otherIncome = null;
    } else {
      dep = (revenue * p.depRate) / 100;
      const oi = (revenue * p.otherIncomeRate) / 100;
      const intr = debt > 0 ? 0.085 * ((prev.totalDebt as number) + debt) / 2 : 0;
      const exc = p.exceptionalSchedule?.[year] ?? 0;
      const prevCE = (prev.equity as number) + (prev.totalDebt as number);
      const ce = equityEst + debt;
      if (p.patOverrides?.[year] !== undefined) {
        pat = p.patOverrides[year];
        tax = 0;
        ebit = pat + exc - oi + intr;
      } else {
        const roce = (targetRoceAt(p, year) ?? 10) / 100;
        ebit = roce * ((prevCE + ce) / 2);
        const pbt = ebit + oi - intr + exc;
        tax = pbt > 0 ? 0.252 * pbt : 0;
        pat = pbt - tax;
      }
      ebitda = ebit + dep;
      interest = intr;
      otherIncome = oi;
      exceptional = exc !== 0 ? exc : null;
    }

    const cogs = financial || ebitda === null ? null : Math.max(revenue - ebitda, 0);
    const pathDio = Array.isArray(p.dioDays) ? p.dioDays[0] + (p.dioDays[1] - p.dioDays[0]) * t : p.dioDays;
    const inventory = p.dioDays === 0 || cogs === null ? null : (cogs * pathDio) / 365;

    const dividends = (p.payoutRatio / 100) * Math.max(pat, 0);
    let equity = (prev.equity as number) + pat - dividends + totalRaise;

    const deltaRec = receivables !== null && prev.receivables !== null ? receivables - (prev.receivables as number) : 0;
    const deltaInv = inventory !== null && prev.inventory !== null ? inventory - (prev.inventory as number) : 0;
    const exceptionalAddback = exceptional !== null && exceptional < 0 ? -exceptional * 0.7 : 0;
    const cfo =
      financial || dep === null
        ? pat
        : pat + dep * cfoQ - deltaRec - deltaInv + exceptionalAddback;
    const capex = financial ? null : (revenue * p.capexRate) / 100;
    const fcf = capex === null || cfo === null ? null : cfo - capex;

    let cash = (prev.cash as number) + cfo - (capex ?? 0) + (debt - (prev.totalDebt as number)) - dividends + totalRaise;
    const cashFloor = (cashFloorPct / 100) * revenue;
    const cashCap = (cashCapPct / 100) * revenue;
    if (cash < cashFloor) {
      const borrow = cashFloor - cash;
      debt += borrow;
      cash = cashFloor;
    } else if (p.deleveraging && cash > cashCap && debt > 0) {
      const repay = Math.min(cash - cashCap, debt);
      debt -= repay;
      cash -= repay;
    }
    if (equity < equityFloor) {
      const lift = equityFloor - equity;
      equity += lift;
      cash += lift;
    }

    const eps = pat / shares;
    const dps = dividends / shares;
    const goodwill = p.goodwillSchedule ? schedAt(p.goodwillSchedule, year) ?? 0 : 0;
    const balances = ruleEngineBalances(p, financial, revenue, ebitda, receivables, inventory, Math.max(cash, 0), equity, debt);

    rows.push({
      fiscalYear: `FY${year}`,
      year,
      reportingDate: reportingDate(p.ticker, year),
      revenue: r1(revenue),
      ebitda: ebitda === null ? null : r1(ebitda),
      ebit: ebit === null ? null : r1(ebit),
      otherIncome: otherIncome === null ? null : r1(otherIncome),
      exceptionalItems: exceptional,
      interestExpense: interest === null ? null : r1(interest),
      tax: tax === null ? null : r1(tax),
      pat: r1(pat),
      eps: r2(eps),
      cfo: r1(cfo),
      capex: capex === null ? null : r1(capex),
      fcf: fcf === null ? null : r1(fcf),
      equity: r1(equity),
      totalDebt: r1(debt),
      cash: r1(Math.max(cash, 0)),
      shares: r3(shares),
      receivables: receivables === null ? null : r1(receivables),
      inventory: inventory === null ? null : r1(inventory),
      goodwill: r1(goodwill),
      currentAssets: balances.currentAssets,
      currentLiabilities: balances.currentLiabilities,
      totalAssets: balances.totalAssets,
      grossProfit: balances.grossProfit,
      promoterHolding: p.promoter === null || p.promoter === undefined ? null : r1(pairAt(p.promoter, t) as number),
      promoterPledge: p.pledge === null || p.pledge === undefined ? null : r1(pairAt(p.pledge, t) as number),
      dividendPerShare: r2(dps),
      auditor: auditorForYear(p, year),
      auditorQualification: qualificationForYear(p, year),
      relatedPartyShare: p.rptShare === undefined ? null : p.rptShare,
      sourceRef: `FY${year} Annual Report — illustrative reconstruction`,
      histPe: null,
      histPb: null,
    });
  }

  if (p.missing) {
    for (const [field, years] of Object.entries(p.missing)) {
      for (const yr of years) {
        const row = rows.find((r) => r.year === yr);
        if (row) (row as unknown as Record<string, unknown>)[field] = null;
      }
    }
  }

  return rows;
}

function checkRows(p: SeedProfile, rows: Row[]): string[] {
  const issues: string[] = [];
  const financial = p.companyType === "financial";
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.fcf !== null && r.cfo !== null && r.capex !== null) {
      if (Math.abs(r.fcf - (r.cfo - r.capex)) > 0.15) issues.push(`${p.ticker} ${r.fiscalYear}: fcf != cfo - capex`);
    }
    if (r.eps !== null && r.pat !== null && r.shares !== null) {
      if (Math.abs(r.eps - r.pat / r.shares) > Math.abs(r.eps * 0.02) + 0.02) issues.push(`${p.ticker} ${r.fiscalYear}: eps mismatch`);
    }
    if (r.cash !== null && r.cash < -0.5) issues.push(`${p.ticker} ${r.fiscalYear}: negative cash`);
    if (r.equity !== null && r.equity < 0) issues.push(`${p.ticker} ${r.fiscalYear}: negative equity`);
  }
  if (!financial) {
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const prev = rows[i - 1];
      if (r.ebit === null || r.equity === null || r.totalDebt === null) continue;
      if (p.patOverrides?.[r.year] !== undefined) continue;
      const target = targetRoceAt(p, r.year);
      if (target === undefined) continue;
      if (prev.equity === null || prev.totalDebt === null) continue;
      const avgCE = (r.equity + r.totalDebt + prev.equity + prev.totalDebt) / 2;
      if (avgCE > 0) {
        const realized = (r.ebit / avgCE) * 100;
        if (Math.abs(realized - target) > 1.5) {
          issues.push(`${p.ticker} ${r.fiscalYear}: ROCE ${realized.toFixed(1)} vs target ${target}`);
        }
      }
    }
  }
  return issues;
}

function coffeeCanYears(p: SeedProfile, rows: Row[]): { passed: number; tested: number } {
  const financial = p.companyType === "financial";
  let passed = 0;
  let tested = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const prev = rows[i - 1];
    if (r.revenue === null || prev.revenue === null || (prev.revenue as number) <= 0) continue;
    const growth = ((r.revenue as number) / (prev.revenue as number) - 1) * 100;
    let returnMetric: number | null = null;
    if (financial) {
      if (r.pat !== null && r.equity !== null && prev.equity !== null) {
        returnMetric = (r.pat / ((r.equity + prev.equity) / 2)) * 100;
      }
    } else if (r.ebit !== null && r.equity !== null && r.totalDebt !== null && prev.equity !== null && prev.totalDebt !== null) {
      const avgCE = (r.equity + r.totalDebt + prev.equity + prev.totalDebt) / 2;
      returnMetric = (r.ebit / avgCE) * 100;
    }
    if (returnMetric === null) continue;
    tested++;
    if (growth >= 10 && returnMetric >= 15) passed++;
  }
  return { passed, tested };
}

async function main() {
  const allIssues: string[] = [];
  const summary: {
    ticker: string;
    rows: number;
    fy24Rev: number | null;
    fy24Pat: number | null;
    fy24Ret: number | null;
    cc: string;
    nulls: number;
  }[] = [];

  console.log("Seeding database (deterministic, illustrative dataset v1)…\n");
  await prisma.financialYear.deleteMany();
  await prisma.orderBookYear.deleteMany();
  await prisma.companyOrder.deleteMany();
  await prisma.company.deleteMany();

  let orderCount = 0;
  let obYearCount = 0;

  for (const p of ALL_SEED_COMPANIES) {
    const rows = buildRows(p);
    applySectorMetrics(p.ticker, p.baseYear, rows);
    allIssues.push(...checkRows(p, rows));
    const cc = coffeeCanYears(p, rows);

    const last = rows[rows.length - 1];
    let marketCap: number | null = p.marketCapOverride ?? null;
    if (marketCap === null) {
      if (p.pbAnchor && last.equity) marketCap = p.pbAnchor * last.equity;
      else if (p.peAnchor && last.pat && last.pat > 0) marketCap = p.peAnchor * last.pat;
    }
    const price = marketCap !== null && last.shares ? r1(marketCap / last.shares) : null;

    const w52 = W52_BANDS[p.ticker] ?? { hi: 1.2, lo: 0.8 };
    const w52High = price !== null ? r1(price * w52.hi) : null;
    const w52Low = price !== null ? r1(price * w52.lo) : null;

    const financial = p.companyType === "financial";
    const peBand = PE_BANDS[p.ticker] ?? (p.peAnchor ? [p.peAnchor * 0.95, p.peAnchor * 1.04] : undefined);
    const pbBand = PB_BANDS[p.ticker] ?? (p.pbAnchor ? [p.pbAnchor * 0.98, p.pbAnchor * 1.06] : undefined);
    const nRows = rows.length;
    rows.forEach((rw, i) => {
      const t = nRows > 1 ? i / (nRows - 1) : 1;
      if (financial) {
        rw.histPe = null;
        const band = pbBand;
        if (band && rw.equity !== null && rw.equity > 0) {
          const base = band[0] + (band[1] - band[0]) * t;
          const wig = 1 + ((hashTick(p.ticker + "pb" + rw.year) % 13) - 6) / 100;
          rw.histPb = r2(base * wig);
        } else {
          rw.histPb = null;
        }
        if (i === nRows - 1 && marketCap !== null && rw.equity !== null && rw.equity > 0) {
          rw.histPb = r2(marketCap / rw.equity);
        }
      } else {
        rw.histPb = null;
        const band = peBand;
        if (band && rw.pat !== null && rw.pat > 0) {
          const base = band[0] + (band[1] - band[0]) * t;
          const wig = 1 + ((hashTick(p.ticker + "pe" + rw.year) % 13) - 6) / 100;
          rw.histPe = r1(base * wig);
        } else {
          rw.histPe = null;
        }
        if (i === nRows - 1 && marketCap !== null && rw.pat !== null && rw.pat > 0) {
          rw.histPe = r1(marketCap / rw.pat);
        }
      }
    });

    await prisma.company.create({
      data: {
        id: p.ticker,
        ticker: p.ticker,
        name: p.name,
        exchanges: "NSE,BSE",
        sector: p.sector,
        industry: p.industry,
        companyType: p.companyType,
        listingYear: p.listingYear ?? null,
        marketCapCr: marketCap !== null ? r1(marketCap) : null,
        price,
        currency: "INR",
        description: p.description,
        businessOverview: p.businessOverview,
        moatNotes: p.moatNotes,
        managementNotes: p.managementNotes,
        riskNotes: p.riskNotes,
        moatScore: p.moatScore,
        w52High,
        w52Low,
        dataProvenance: {
          source: "Sandbox seed dataset — illustrative reconstruction from public-domain scale and character",
          asOf: "2024-09-30",
          methodology: "Synthetic internally-consistent model driven by target ROCE/ROE, growth paths and balance-sheet roll-forwards (see prisma/seed.ts). Not live exchange data.",
          confidence: "illustrative",
        },
        financials: {
          create: rows.map((r) => ({ ...r })),
        },
      },
    });

    const obData = ORDER_BOOK_DATA[p.ticker];
    if (obData) {
      if (obData.orders.length > 0) {
        await prisma.companyOrder.createMany({
          data: obData.orders.map((o) => ({
            companyId: p.ticker,
            announcedOn: o.announcedOn,
            orderValueCr: o.orderValueCr,
            customer: o.customer,
            customerType: o.customerType,
            orderType: o.orderType,
            executionMonths: o.executionMonths,
            expectedCompletion: o.expectedCompletion,
            source: o.source,
            sourceRef: o.sourceRef,
            note: o.note,
            flaggedEstimate: o.flaggedEstimate ?? false,
          })),
        });
        orderCount += obData.orders.length;
      }
      const obYears = Object.entries(obData.orderBook).map(([yearStr, book]) => ({
        year: Number(yearStr),
        orderBookCr: book,
        orderIntakeCr: obData.intake?.[Number(yearStr)] ?? null,
      }));
      if (obYears.length > 0) {
        await prisma.orderBookYear.createMany({
          data: obYears.map((o) => ({
            companyId: p.ticker,
            year: o.year,
            fiscalYear: `FY${o.year}`,
            orderBookCr: o.orderBookCr,
            orderIntakeCr: o.orderIntakeCr,
            source: "Investor presentation (order-book disclosure)",
          })),
        });
        obYearCount += obYears.length;
      }
    }

    const fy24Ret =
      p.companyType === "financial"
        ? last.pat !== null && last.equity
          ? r1((last.pat / last.equity) * 100)
          : null
        : last.ebit !== null && last.equity !== null && last.totalDebt !== null
          ? r1((last.ebit / (last.equity + last.totalDebt)) * 100)
          : null;

    const nulls = rows.reduce(
      (s, r) => s + Object.values(r).filter((v) => v === null && v !== undefined).length,
      0
    );
    summary.push({
      ticker: p.ticker,
      rows: rows.length,
      fy24Rev: last.revenue,
      fy24Pat: last.pat,
      fy24Ret,
      cc: `${cc.passed}/${cc.tested}`,
      nulls,
    });
  }

  console.log(
    "TICKER      | ROWS | FY24 REV   | FY24 PAT   | FY24 ROCE/ROE | CC PASS | NULLS"
  );
  for (const s of summary) {
    console.log(
      `${s.ticker.padEnd(12)}| ${String(s.rows).padStart(4)} | ${(s.fy24Rev ?? "-").toLocaleString("en-IN").padStart(10)} | ${(s.fy24Pat ?? "-").toLocaleString("en-IN").padStart(10)} | ${String(s.fy24Ret ?? "-").padStart(13)} | ${s.cc.padStart(7)} | ${String(s.nulls).padStart(5)}`
    );
  }

  const totalRows = summary.reduce((s, x) => s + x.rows, 0);
  console.log(`\nCompanies: ${summary.length} | FinancialYear rows: ${totalRows} | Orders: ${orderCount} | Order-book year rows: ${obYearCount}`);

  if (allIssues.length > 0) {
    console.log(`\n⚠ SANITY WARNINGS (${allIssues.length}):`);
    for (const i of allIssues) console.log("  " + i);
  } else {
    console.log("\n✓ All sanity checks passed (fcf/capex/eps/equity/ROCE consistency).");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
