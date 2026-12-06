import type {
  CompanyProfile,
  YearlyFinancials,
  DcfInputs,
  DcfBundle,
  DcfResult,
  DcfScenarioSpec,
  DcfScenarioName,
  DcfYearRow,
  ReverseDcfResult,
  MarginOfSafetyAssessment,
} from "./types";
import { mean, clamp } from "./math";
import { fieldCagr, effectiveTaxRate, netDebt as netDebtOf } from "./metrics";
import { industryGroup } from "./industry";

export const DCF_DISCLAIMER =
  "Intrinsic values are scenario outputs of stated assumptions, NOT guarantees. Change every input, stress-test the terminal growth, and treat the result as a thinking aid — the market does not owe you the model's number.";

const N_YEARS = 10;

const round1 = (x: number): number => Math.round(x * 10) / 10;

export interface DcfDefaults {
  base: DcfInputs;
  bear: DcfInputs;
  bull: DcfInputs;
  rationale: string[];
}

export type DiscountRateSizeBucket = "large" | "mid" | "small";

export interface DerivedDiscountRate {
  discountPct: number;
  source: "live" | "static";

  components: string;
}

export function sizeBucketOf(mcapCr: number | null): DiscountRateSizeBucket {
  const size = mcapCr ?? 0;
  return size > 100000 ? "large" : size > 10000 ? "mid" : "small";
}

const STATIC_DISCOUNT_PCT: Record<DiscountRateSizeBucket, number> = { large: 11.5, mid: 12, small: 13.5 };

const SIZE_PREMIUM_PCT: Record<DiscountRateSizeBucket, number> = { large: 0, mid: 1.0, small: 2.5 };

const INDIA_ERP_PCT = 7.0;

export function deriveDiscountRate(gsecYieldPct: number | null, sizeBucket: DiscountRateSizeBucket): DerivedDiscountRate {
  if (gsecYieldPct == null || !Number.isFinite(gsecYieldPct)) {
    return {
      discountPct: STATIC_DISCOUNT_PCT[sizeBucket],
      source: "static",
      components: `static equity-cost proxy — ${sizeBucket}-cap ${STATIC_DISCOUNT_PCT[sizeBucket]}% (large 11.5 / mid 12 / small 13.5, no stored G-sec yield to build a live rate)`,
    };
  }
  const g = Math.round(gsecYieldPct * 10) / 10;
  const discount = Math.round((g + INDIA_ERP_PCT + SIZE_PREMIUM_PCT[sizeBucket]) * 10) / 10;
  const parts = [`${g.toFixed(1)}% 10Y G-sec`, `+ ${INDIA_ERP_PCT.toFixed(1)}% India ERP`];
  if (SIZE_PREMIUM_PCT[sizeBucket] > 0) parts.push(`+ ${SIZE_PREMIUM_PCT[sizeBucket].toFixed(1)}% ${sizeBucket}-cap premium`);
  return {
    discountPct: discount,
    source: "live",
    components: `${parts.join(" ")} = ${discount.toFixed(1)}%`,
  };
}

export function deriveDcfDefaults(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  gsecYieldPct?: number | null
): DcfDefaults {
  const financial = profile.companyType === "financial";
  const latest = fys[fys.length - 1];
  const rationale: string[] = [];

  const rev5 = fieldCagr(fys, "revenue", 5);
  const rev10 = fieldCagr(fys, "revenue", 10);
  const pat5 = fieldCagr(fys, "pat", 5);
  const growthAnchor = financial ? (pat5 ?? rev5 ?? rev10 ?? 12) : (rev5 ?? rev10 ?? 10);
  const baseG = clamp(growthAnchor, 2, 16);
  rationale.push(
    `Growth anchor = ${financial ? "5-yr PAT CAGR (a lender's book grows with retained earnings)" : "5-yr revenue CAGR"} ${growthAnchor.toFixed(1)}%, clamped to 2–16% for prudence.`
  );

  let baseMargin = 12;
  if (latest?.ebit != null && latest?.revenue != null && latest.revenue > 0) {
    baseMargin = (latest.ebit / latest.revenue) * 100;
    if (industryGroup(profile) === "cyclical") {
      const m3 = mean(
        fys.slice(-3).map((f) =>
          f.ebit != null && f.revenue != null && f.revenue > 0 ? (f.ebit / f.revenue) * 100 : null
        )
      );
      if (m3 !== null) {
        baseMargin = m3;
        rationale.push(`Cyclical: EBIT margin normalised to the 3-yr average (${m3.toFixed(1)}%) — peak-cycle margins flatter DCFs dangerously.`);
      }
    } else {
      rationale.push(`EBIT margin anchored on the latest fiscal year (${baseMargin.toFixed(1)}%).`);
    }
  } else if (!financial) {
    rationale.push("EBIT margin unavailable → 12% assumed and stated (edit it).");
  }
  baseMargin = clamp(baseMargin, 2, 40);

  const etr = latest ? effectiveTaxRate(latest) : null;
  const baseTax = etr !== null ? clamp(etr, 15, 35) : 25;
  rationale.push(
    etr !== null
      ? `Tax = latest effective rate ${etr.toFixed(1)}% (clamped 15–35%).`
      : "Tax = 25% flat assumption (effective rate unavailable)."
  );

  let reinvestPct: number;
  if (financial) {
    const dps = latest?.dividendPerShare ?? null;
    const eps = latest?.eps ?? null;
    const payout = dps !== null && eps !== null && eps > 0 ? clamp(dps / eps, 0.05, 0.9) : 0.25;
    reinvestPct = clamp((1 - payout) * 100, 20, 85);
    rationale.push(
      `Book retention = 1 − payout; payout from latest FY = ${(payout * 100).toFixed(0)}% → retention ${(reinvestPct).toFixed(0)}%. ROE implied by the identity g = ROE × retention → ROE* = ${(baseG / (reinvestPct / 100)).toFixed(1)}%.`
    );
  } else {

    let roicProxy: number | null = null;
    for (let i = fys.length - 1; i >= 0; i--) {
      const f = fys[i];
      if (f.ebit != null && f.equity != null && f.totalDebt != null) {
        const ic = f.equity + f.totalDebt - (f.cash ?? 0);
        const nopat = f.ebit * (1 - (etr ?? 25) / 100);
        roicProxy = ic > 0 ? (nopat / ic) * 100 : null;
        break;
      }
    }
    const roicUse = roicProxy !== null && roicProxy > 5 ? roicProxy : 20;
    reinvestPct = clamp((baseG / roicUse) * 100, 10, 85);
    rationale.push(
      `Reinvestment = growth ÷ ROIC (${baseG.toFixed(1)}% ÷ ${roicProxy !== null ? roicProxy.toFixed(1) : "20 (assumed)"}%) → ${reinvestPct.toFixed(0)}% of NOPAT plowed back (the plowback that funds the growth; clamped 10–85%).`
    );
  }

  const mcap = profile.marketCapCr ?? null;
  const size = mcap ?? 0;
  const sizeBucket = sizeBucketOf(mcap);
  let wacc: number;
  if (gsecYieldPct != null && Number.isFinite(gsecYieldPct)) {

    const rate = deriveDiscountRate(gsecYieldPct, sizeBucket);
    wacc = rate.discountPct;
    rationale.push(
      `Discount rate ${wacc}% (LIVE) — ${rate.components}; the 10Y G-sec yield comes from the terminal's own stored market-indicator series.`
    );
  } else {
    wacc = size > 100000 ? 11.5 : size > 10000 ? 12 : 13.5;
    rationale.push(
      `Discount rate ${wacc}% — a documented equity-cost proxy (large caps 11.5%, mid 12%, small 13.5%); it is an input to argue with, not a truth.`
    );
  }
  rationale.push("Terminal growth 4% — a long-run nominal-GDP proxy, deliberately below the discount rate.");

  const base: DcfInputs = {
    growthPct: round1(baseG),
    ebitMarginPct: round1(baseMargin),
    taxRatePct: round1(baseTax),
    reinvestmentPct: round1(reinvestPct),
    waccPct: wacc,
    terminalGrowthPct: 4,
    projectionYears: N_YEARS,
  };

  const bear: DcfInputs = {
    ...base,
    growthPct: round1(clamp(baseG - 4, 0, 16)),
    ebitMarginPct: round1(clamp(baseMargin * 0.85, 2, 40)),
    terminalGrowthPct: 3,
  };
  const bull: DcfInputs = {
    ...base,
    growthPct: round1(clamp(baseG + 3, 2, 22)),
    ebitMarginPct: round1(clamp(baseMargin * 1.1, 2, 40)),
    terminalGrowthPct: 4.5,
  };

  return { base, bear, bull, rationale };
}

function sanitize(inputs: DcfInputs): DcfInputs {
  const fin = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);
  const waccPct = clamp(fin(inputs.waccPct, 12), 6, 20);
  return {
    growthPct: clamp(fin(inputs.growthPct, 10), -8, 35),
    ebitMarginPct: clamp(fin(inputs.ebitMarginPct, 12), 1, 50),
    taxRatePct: clamp(fin(inputs.taxRatePct, 25), 0, 40),
    reinvestmentPct: clamp(fin(inputs.reinvestmentPct, 50), 0, 95),
    waccPct,
    terminalGrowthPct: clamp(fin(inputs.terminalGrowthPct, 4), 0, Math.min(6, waccPct - 1.5)),
    projectionYears: clamp(Math.round(fin(inputs.projectionYears, N_YEARS)) || N_YEARS, 5, 15),
  };
}

function runIndustrialDcf(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  inputs: DcfInputs,
  scenario: DcfScenarioName
): DcfResult {
  const latest = fys[fys.length - 1];
  const notes: string[] = [];
  const rev0 = latest?.revenue ?? null;
  const shares = latest?.shares ?? null;
  const price = profile.price ?? null;
  const nd = latest ? netDebtOf(latest) : null;
  const g = inputs.growthPct / 100;
  const wacc = inputs.waccPct / 100;
  const gT = inputs.terminalGrowthPct / 100;

  if (rev0 === null || !Number.isFinite(rev0) || rev0 <= 0 || !Number.isFinite(wacc) || !Number.isFinite(gT) || wacc - gT <= 0.005) {
    return {
      scenario,
      inputs,
      baseRevenue: rev0,
      netDebt: nd,
      rows: [],
      pvExplicit: 0,
      terminalValue: 0,
      pvTerminal: 0,
      enterpriseValue: 0,
      equityValue: 0,
      perShare: null,
      price,
      upsidePct: null,
      notes: [
        rev0 === null || !Number.isFinite(rev0) || rev0 <= 0
          ? "No revenue base available — the model refuses to value rather than fabricate."
          : "Terminal growth must stay at least 0.5% below the discount rate — this input combination is refused.",
      ],
    };
  }

  const rows: DcfYearRow[] = [];
  let pvExplicit = 0;
  let fcfN = 0;
  let revenueN = 0;
  for (let t = 1; t <= inputs.projectionYears; t++) {
    const revenue = rev0 * Math.pow(1 + g, t);
    const ebit = (inputs.ebitMarginPct / 100) * revenue;
    const nopat = ebit * (1 - inputs.taxRatePct / 100);
    const reinvestment = (inputs.reinvestmentPct / 100) * nopat;
    const fcf = nopat - reinvestment;
    const df = 1 / Math.pow(1 + wacc, t);
    const pv = fcf * df;
    pvExplicit += pv;
    fcfN = fcf;
    revenueN = revenue;
    rows.push({ year: t, revenue, ebit, nopat, reinvestment, fcf, discountFactor: df, pvFcf: pv });
  }
  if (inputs.ebitMarginPct * (1 - inputs.taxRatePct / 100) <= 0) {
    notes.push("Margin/tax combination yields non-positive NOPAT — check inputs.");
  }
  notes.push(
    `Terminal year (Y${inputs.projectionYears}) revenue ₹${Math.round(revenueN).toLocaleString("en-IN")} cr = ${(revenueN / rev0).toFixed(1)}× today's.`
  );

  const terminalValue = (fcfN * (1 + gT)) / (wacc - gT);
  const pvTerminal = terminalValue / Math.pow(1 + wacc, inputs.projectionYears);
  const enterpriseValue = pvExplicit + pvTerminal;
  const equityValue = enterpriseValue - (nd ?? 0);

  const valueMeaningful = equityValue > 1;
  const perShare = valueMeaningful && shares !== null && shares > 0 ? equityValue / shares : null;
  const upsidePct = perShare !== null && price !== null && price > 0 ? ((perShare - price) / price) * 100 : null;
  const terminalImpliedEbitdaMultiple =
    latest?.ebitda != null && latest.ebitda > 0 ? terminalValue / latest.ebitda : null;
  if (!valueMeaningful)
    notes.push(
      "These assumptions leave no positive equity value after net debt (thin margins and heavy reinvestment produce little free cash). The model refuses to emit a negative 'intrinsic value' instead of pretending precision — that refusal is the finding."
    );
  notes.push(
    `Terminal value is ${((pvTerminal / Math.max(enterpriseValue, 1)) * 100).toFixed(0)}% of enterprise value — most DCF value always lives in the terminal assumption; that is exactly why it is stress-tested here.`
  );

  return {
    scenario,
    inputs,
    baseRevenue: rev0,
    netDebt: nd,
    rows,
    pvExplicit,
    terminalValue,
    pvTerminal,
    enterpriseValue,
    equityValue,
    perShare,
    price,
    upsidePct,
    terminalImpliedEbitdaMultiple,
    notes,
  };
}

function runLenderDcf(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  inputs: DcfInputs,
  scenario: DcfScenarioName
): DcfResult {
  const latest = fys[fys.length - 1];
  const shares = latest?.shares ?? null;
  const price = profile.price ?? null;
  const book0 = latest?.equity ?? null;
  const r = inputs.waccPct / 100;
  const gT = inputs.terminalGrowthPct / 100;
  const g = inputs.growthPct / 100;
  const retention = clamp(inputs.reinvestmentPct / 100, 0.05, 0.95);
  const roeStar = clamp(g / retention, 0.02, 0.4);

  const notes: string[] = [
    `Lender model (residual income): growth ${inputs.growthPct}% with retention ${(retention * 100).toFixed(0)}% implies the book must earn ROE* = ${(roeStar * 100).toFixed(1)}% (identity g = ROE × retention).`,
    "EBIT margin and tax inputs are not used for lenders — interest is the raw material of banking, so an operating-margin DCF would mislead (documented, not silent).",
  ];

  if (book0 === null || !Number.isFinite(book0) || book0 <= 0 || !Number.isFinite(r) || !Number.isFinite(gT) || r - gT <= 0.005 || !Number.isFinite(roeStar) || roeStar <= 0) {
    return {
      scenario,
      inputs,
      baseRevenue: latest?.revenue ?? null,
      netDebt: null,
      rows: [],
      pvExplicit: 0,
      terminalValue: 0,
      pvTerminal: 0,
      enterpriseValue: 0,
      equityValue: 0,
      perShare: null,
      price,
      upsidePct: null,
      notes: [
        book0 === null || !Number.isFinite(book0) || book0 <= 0
          ? "No positive book value available — the model refuses to value rather than fabricate."
          : "Terminal growth must stay below the discount rate.",
      ],
    };
  }

  const rows: DcfYearRow[] = [];
  let book = book0;
  let pvExplicit = 0;
  let riN = 0;
  for (let t = 1; t <= inputs.projectionYears; t++) {
    const ri = (roeStar - r) * book;
    const earnings = roeStar * book;
    riN = ri;
    const df = 1 / Math.pow(1 + r, t);
    const pv = ri * df;
    pvExplicit += pv;
    rows.push({
      year: t,
      revenue: null,
      ebit: null,
      nopat: earnings,
      reinvestment: earnings * retention,
      fcf: earnings * (1 - retention),
      discountFactor: df,
      pvFcf: pv,
    });
    book = book * (1 + g);
  }

  const terminalValue = (riN * (1 + gT)) / (r - gT);
  const pvTerminal = terminalValue / Math.pow(1 + r, inputs.projectionYears);
  const equityValue = book0 + pvExplicit + pvTerminal;

  const valueMeaningful = equityValue > book0 * 0.5;
  const perShare = valueMeaningful && shares !== null && shares > 0 ? equityValue / shares : null;
  const upsidePct = perShare !== null && price !== null && price > 0 ? ((perShare - price) / price) * 100 : null;
  notes.push(
    `Excess return over book: the valuation rests on ROE* (${(roeStar * 100).toFixed(1)}%) clearing the ${inputs.waccPct}% hurdle for ${inputs.projectionYears} years and fading slowly after.`
  );
  if (!valueMeaningful)
    notes.push(
      `Scenario ROE* of ${(roeStar * 100).toFixed(1)}% barely clears the ${inputs.waccPct}% cost of capital — residual income ≈ 0, so the model value collapses toward book. The market's price demands a much better bank than these assumptions describe.`
    );

  return {
    scenario,
    inputs,
    baseRevenue: latest?.revenue ?? null,
    netDebt: null,
    rows,
    pvExplicit,
    terminalValue,
    pvTerminal,
    enterpriseValue: equityValue,
    equityValue,
    perShare,
    price,
    upsidePct,
    notes,
  };
}

export function runDcf(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  inputs: DcfInputs,
  scenario: DcfScenarioName
): DcfResult {
  const sane = sanitize(inputs);
  return profile.companyType === "financial"
    ? runLenderDcf(profile, fys, sane, scenario)
    : runIndustrialDcf(profile, fys, sane, scenario);
}

export interface DcfBundleDiscountRateInfo {

  discountRateSource?: "live" | "static";

  discountRateComponents?: string;
}
export type DcfBundleLive = DcfBundle & DcfBundleDiscountRateInfo;

export function buildDcfBundle(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  overrides?: Partial<Record<DcfScenarioName, Partial<DcfInputs>>>,
  gsecYieldPct?: number | null
): DcfBundleLive {
  const liveRate = gsecYieldPct != null && Number.isFinite(gsecYieldPct) ? deriveDiscountRate(gsecYieldPct, sizeBucketOf(profile.marketCapCr ?? null)) : null;
  const defaults = deriveDcfDefaults(profile, fys, gsecYieldPct);
  const financial = profile.companyType === "financial";

  const bearIn = sanitize({ ...defaults.bear, ...(overrides?.bear ?? {}) });
  const baseIn = sanitize({ ...defaults.base, ...(overrides?.base ?? {}) });
  const bullIn = sanitize({ ...defaults.bull, ...(overrides?.bull ?? {}) });

  const scenarios: DcfScenarioSpec[] = [
    {
      name: "bear",
      label: "Bear case",
      inputs: bearIn,
      rationale: "Growth −4pp vs base, margins ×0.85, terminal growth 3% — the 'good business, worse decade' path.",
    },
    {
      name: "base",
      label: "Base case",
      inputs: baseIn,
      rationale: defaults.rationale.join(" "),
    },
    {
      name: "bull",
      label: "Bull case",
      inputs: bullIn,
      rationale: "Growth +3pp vs base, margins ×1.1, terminal growth 4.5% — the reinvestment runway fully converts.",
    },
  ];

  const results: Record<DcfScenarioName, DcfResult> = {
    bear: runDcf(profile, fys, bearIn, "bear"),
    base: runDcf(profile, fys, baseIn, "base"),
    bull: runDcf(profile, fys, bullIn, "bull"),
  };

  const gap = baseIn.waccPct - baseIn.terminalGrowthPct;
  if (gap < 5) {
    results.base.notes.push(
      `Sanity note: the discount rate (${baseIn.waccPct}%) sits only ${gap.toFixed(1)}pp above terminal growth (${baseIn.terminalGrowthPct}%) — the terminal value divides by exactly that gap, so each 0.5pp change in either input moves the valuation violently. A ≥ 5pp gap is the comfortable zone; below it, treat every digit of this scenario as fragile.`
    );
  }

  const bundle: DcfBundleLive = {
    financial,
    scenarios,
    results,
    method: financial
      ? "Residual-income DCF (lenders): Equity = Book₀ + Σ PV[(ROE* − r) × Bookₜ₋₁] + PV of terminal residual income, where ROE* = growth ÷ retention. FCF-DCF is not meaningful for banks/NBFCs."
      : "FCF DCF: Revenue_t = Rev₀ × (1+g)^t → EBIT = margin × revenue → NOPAT = EBIT × (1−tax) → FCF = NOPAT × (1−reinvestment); EV = Σ PV(FCF) + PV[FCF_N × (1+gT)/(WACC−gT)]; Equity = EV − net debt.",
    assumptions: [...defaults.rationale, DCF_DISCLAIMER],
    disclaimer: DCF_DISCLAIMER,
    inputsEditable: [
      "growthPct",
      "ebitMarginPct",
      "taxRatePct",
      "reinvestmentPct",
      "waccPct",
      "terminalGrowthPct",
      "projectionYears",
    ],
  };

  if (liveRate != null) {
    const userOverrodeWacc =
      overrides?.base?.waccPct != null || overrides?.bear?.waccPct != null || overrides?.bull?.waccPct != null;
    bundle.discountRateSource = liveRate.source;
    bundle.discountRateComponents =
      liveRate.components +
      (userOverrodeWacc ? " (a user override replaces this default where a scenario sets its own discount rate)" : "");
  }
  return bundle;
}

function equityValueAtGrowth(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  gPct: number,
  fixed: DcfInputs
): number {
  return runDcf(profile, fys, { ...fixed, growthPct: gPct }, "base").equityValue;
}

function bisect(
  f: (x: number) => number,
  lo: number,
  hi: number,
  target: number,
  iters = 60
): number | null {
  let a = lo;
  let b = hi;
  let fa = f(a);
  let fb = f(b);
  if ((fa - target) * (fb - target) > 0) return null;
  for (let i = 0; i < iters; i++) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (Math.abs(fm - target) < Math.max(Math.abs(target) * 0.0005, 0.5)) return m;
    if ((fa - target) * (fm - target) <= 0) {
      b = m;
      fb = fm;
    } else {
      a = m;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

export function buildReverseDcf(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  fixed?: Partial<DcfInputs>
): ReverseDcfResult {
  const defaults = deriveDcfDefaults(profile, fys);
  const baseInputs = sanitize({ ...defaults.base, ...(fixed ?? {}) });
  const marketCap = profile.marketCapCr ?? null;
  const price = profile.price ?? null;
  const financial = profile.companyType === "financial";
  const latest = fys[fys.length - 1];

  const assumptions = [
    financial
      ? `Discount rate r = ${baseInputs.waccPct}%, book retention ${baseInputs.reinvestmentPct}% (g = ROE × retention → the solved growth maps to a required ROE), terminal growth ${baseInputs.terminalGrowthPct}%.`
      : `WACC = ${baseInputs.waccPct}%, EBIT margin ${baseInputs.ebitMarginPct}%, tax ${baseInputs.taxRatePct}%, reinvestment ${baseInputs.reinvestmentPct}%, terminal growth ${baseInputs.terminalGrowthPct}%.`,
    "Only the growth rate is solved; every other assumption is held at the documented base case. Change them and the answer moves — that is the point.",
  ];

  const rev10 = fieldCagr(fys, "revenue", 10);
  const rev5 = fieldCagr(fys, "revenue", 5);
  const fcf5 = fieldCagr(fys, "fcf", 5);
  const eps10 = fieldCagr(fys, "eps", 10);

  if (marketCap === null || marketCap <= 0 || !latest) {
    return {
      price,
      marketCapCr: marketCap,
      requiredGrowthPct: null,
      impliedRevenueGrowthPct: null,
      impliedFcfGrowthPct: null,
      impliedTerminalMarginPct: null,
      requiredTerminalMultiple: null,
      deliveredRevenueCagr10y: rev10,
      deliveredRevenueCagr5y: rev5,
      deliveredFcfCagr5y: fcf5,
      deliveredEpsCagr10y: eps10,
      assumptions,
      impliedAssumptions: [],
      justification: "To justify today's price: no market data on record — the reverse DCF refuses to run rather than guess.",
      verdict: "Cannot assess",
      why: "Market data unavailable — the reverse DCF refuses to run rather than guess.",
    };
  }

  const LO = -8;
  const HI = 35;
  const vLo = equityValueAtGrowth(profile, fys, LO, baseInputs);
  const vHi = equityValueAtGrowth(profile, fys, HI, baseInputs);
  const gStar = bisect((g) => equityValueAtGrowth(profile, fys, g, baseInputs), LO, HI, marketCap);
  const requiredGrowthPct = gStar !== null ? round1(gStar) : null;

  const baseRun = runDcf(profile, fys, baseInputs, "base");
  let requiredTerminalMultiple: number | null = null;
  if (baseRun.rows.length > 0) {
    const lastRow = baseRun.rows[baseRun.rows.length - 1];
    if (financial) {

      if (lastRow.nopat > 0) {
        const m = marketCap / lastRow.nopat;
        if (Number.isFinite(m) && m > 0 && m < 200) requiredTerminalMultiple = round1(m);
      }
    } else {
      const pvPerUnitMultiple = lastRow.fcf * lastRow.discountFactor;
      if (pvPerUnitMultiple > 0) {
        const m = (marketCap + (baseRun.netDebt ?? 0) - baseRun.pvExplicit) / pvPerUnitMultiple;
        if (Number.isFinite(m) && m > 0 && m < 500) requiredTerminalMultiple = round1(m);
      }
    }
  }

  const impliedAssumptions: string[] = [];
  const gUse = requiredGrowthPct;
  if (gUse !== null && baseRun.baseRevenue !== null && baseRun.baseRevenue > 0) {
    const revN = baseRun.baseRevenue * Math.pow(1 + gUse / 100, baseInputs.projectionYears);
    impliedAssumptions.push(
      `Revenue compounds to ₹${Math.round(revN).toLocaleString("en-IN")} cr by year ${baseInputs.projectionYears} — ${(revN / baseRun.baseRevenue).toFixed(1)}× today's ₹${Math.round(baseRun.baseRevenue).toLocaleString("en-IN")} cr, sustained for a decade.`
    );
    if (!financial) {
      const fcfN = (baseInputs.ebitMarginPct / 100) * revN * (1 - baseInputs.taxRatePct / 100) * (1 - baseInputs.reinvestmentPct / 100);
      impliedAssumptions.push(`Free cash flow must reach ~₹${Math.round(fcfN).toLocaleString("en-IN")} cr/yr in the terminal year at the assumed margins and reinvestment.`);
    }
    if (financial) {
      const roeReq = (gUse / 100) / clamp(baseInputs.reinvestmentPct / 100, 0.05, 0.95);
      impliedAssumptions.push(`The book must earn ~${(roeReq * 100).toFixed(1)}% ROE every year (growth ÷ retention) for the price to clear the ${baseInputs.waccPct}% hurdle.`);
    }
  }
  if (requiredTerminalMultiple !== null) {
    impliedAssumptions.push(
      financial
        ? `At base growth, today's price implies selling at ~${requiredTerminalMultiple.toFixed(0)}× terminal earnings.`
        : `At base growth, today's price implies a terminal value of ~${requiredTerminalMultiple.toFixed(0)}× year-${baseInputs.projectionYears} free cash flow.`
    );
  }

  let verdict: ReverseDcfResult["verdict"] = "Cannot assess";
  let why = "";
  if (gUse !== null) {
    const delivered = financial ? (eps10 ?? rev10) : (rev10 ?? rev5);
    const deliveredTxt = delivered === null ? "its 10-year record (unavailable)" : `${delivered.toFixed(1)}% delivered over 10 years`;
    if (gUse < 0) {
      verdict = "Price implies decline";
      why = `Today's price already assumes the business SHRINKS ~${Math.abs(gUse).toFixed(1)}%/yr and still clears the discount-rate hurdle. That is a price banking on decline — sometimes a bargain, sometimes the market spotting a broken franchise. Check the red flags before calling it cheap.`;
    } else if (delivered !== null && gUse > delivered + 6) {
      verdict = "Priced for unrealistic growth";
      why = `Today's price already assumes ~${gUse.toFixed(1)}%/yr compounding versus ${deliveredTxt}. Even an excellent business becomes a mediocre investment when the price has banked a decade of excellence in advance — the market would have to be wrong in your favour, by a lot, for this to work.`;
    } else if (gUse >= 12) {
      verdict = "Priced for excellence";
      why = `The price assumes ~${gUse.toFixed(1)}%/yr compounding — a demanding ask versus ${deliveredTxt}. You are paying for continued excellence; there is little room for a stumble.`;
    } else {
      verdict = "Priced in line with history";
      why = `The price assumes ~${gUse.toFixed(1)}%/yr compounding, broadly consistent with ${deliveredTxt}. The market is not demanding a big acceleration — valuation is not the main risk here; execution is.`;
    }
  } else if (vLo !== null && vLo > marketCap) {
    verdict = "Price implies decline";
    why = `Even at −8%/yr shrinkage the model values the business above the current market cap — the price is banking on decline steeper than the solver's sane band, or on distress. Deep-value territory: verify the balance sheet and red flags before trusting cheapness.`;
  } else if (vHi !== null && vHi < marketCap) {
    verdict = "Priced for unrealistic growth";
    why = `Even 35%/yr growth for a full decade does not lift the modelled value (₹${Math.round(vHi ?? 0).toLocaleString("en-IN")} cr) to the market cap (₹${Math.round(marketCap).toLocaleString("en-IN")} cr) at these margins and reinvestment rates — the price is paying for something a 10-year cash-flow model cannot underwrite (usually faith in a terminal multiple). The honest required-growth answer is '>35%/yr'.`;
  } else {
    why = `The solver could not reconcile the market cap within the −8%…+35% growth band (value at +35%: ₹${Math.round(vHi ?? 0).toLocaleString("en-IN")} cr vs market cap ₹${Math.round(marketCap).toLocaleString("en-IN")} cr). The price demands a path the model refuses to underwrite — that itself is the finding.`;
  }

  const justification = (() => {
    if (gUse === null || price === null) {
      return "To justify today's price, the required growth could not be solved within the model's sane band — the price demands a path this model refuses to underwrite.";
    }
    const delivered = financial ? (eps10 ?? rev10) : (rev10 ?? rev5);
    const deliveredTxt = delivered === null ? "an unavailable growth history" : `it delivered ${delivered.toFixed(1)}% over the last decade`;
    const gap = delivered !== null ? gUse - delivered : null;
    const gapTxt = gap === null ? "" : gap > 6 ? ` — a ${gap.toFixed(0)}pp ACCELERATION on the delivered record` : gap < -3 ? ` — ${Math.abs(gap).toFixed(0)}pp BELOW the delivered record (the market expects deceleration)` : " — broadly in line with the delivered record";
    return `To justify today's price of ₹${price.toFixed(1)}, the company would need approximately ${gUse.toFixed(1)}% annual growth for ${baseInputs.projectionYears} years under these assumptions${gapTxt}; ${deliveredTxt}. This is what the price ALREADY assumes — the market must be wrong in your favour for the investment to beat the discount rate.`;
  })();

  return {
    price,
    marketCapCr: marketCap,
    requiredGrowthPct,
    impliedRevenueGrowthPct: requiredGrowthPct,
    impliedFcfGrowthPct: financial ? null : requiredGrowthPct,
    impliedTerminalMarginPct: financial ? null : round1(baseInputs.ebitMarginPct),
    requiredTerminalMultiple,
    deliveredRevenueCagr10y: rev10,
    deliveredRevenueCagr5y: rev5,
    deliveredFcfCagr5y: fcf5,
    deliveredEpsCagr10y: eps10,
    assumptions,
    impliedAssumptions,
    justification,
    verdict,
    why,
  };
}

export function buildMarginOfSafety(
  profile: CompanyProfile,
  dcf: DcfBundle,
  earningsPowerPerShare: number | null,
  valuationVerdictPart1: string
): MarginOfSafetyAssessment {
  const price = profile.price ?? null;

  const positive = (v: number | null): number | null => (v !== null && v > 0 ? v : null);
  const conservative = positive(dcf.results.bear.perShare);
  const base = positive(dcf.results.base.perShare);
  const bull = positive(dcf.results.bull.perShare);
  const epv = positive(earningsPowerPerShare);

  const mos = (iv: number | null): number | null => {
    if (iv === null || price === null || price <= 0) return null;
    return Math.max(-80, Math.min(80, ((iv - price) / iv) * 100));
  };
  const mosRaw = (iv: number | null): number | null =>
    iv !== null && price !== null && price > 0 ? ((iv - price) / iv) * 100 : null;

  const mosConservativePct = mos(conservative);
  const mosBasePct = mos(base);
  const mosBullPct = mos(bull);

  const spread =
    conservative !== null && bull !== null && base !== null && base > 0
      ? (bull - conservative) / base
      : null;
  const mosEpvRaw = mosRaw(epv);
  const mosBaseRaw = mosRaw(base);
  const methodGap =
    mosBaseRaw !== null && mosEpvRaw !== null ? Math.abs(mosBaseRaw - mosEpvRaw) : null;
  const mosBullRaw = mosRaw(bull);
  const mosConsRaw = mosRaw(conservative);

  const uncertaintyHigh =
    (spread !== null && spread > 0.8) ||
    (methodGap !== null && methodGap > 30) ||
    (mosBullRaw !== null && mosConsRaw !== null && mosBullRaw >= 25 && mosConsRaw <= -25) ||
    mosBasePct === null;

  const uncertaintyWhy = (() => {
    const parts: string[] = [];
    if (mosBasePct === null)
      parts.push(`The base-case DCF refused to produce a positive equity value${epv === null ? " and the earnings-power model also refused" : " (the earnings-power estimate below is the only number standing)"}. When the primary method refuses, valuation uncertainty is not high — it is total, and saying so IS the output.`);
    if (spread !== null && spread > 0.8)
      parts.push(`Bear and bull intrinsic values differ by ${(spread * 100).toFixed(0)}% of base (₹${conservative?.toFixed(0) ?? "—"} vs ₹${bull?.toFixed(0) ?? "—"} per share) — the assumptions, not the arithmetic, dominate the answer.`);
    if (methodGap !== null && methodGap > 30)
      parts.push(`The DCF and the earnings-power model disagree by ${methodGap.toFixed(0)}pp of margin of safety (DCF base ${mosBaseRaw?.toFixed(0)}% vs earnings-power ${mosEpvRaw?.toFixed(0)}%). When honest methods disagree this much, the honest output is uncertainty, not precision.`);
    if (parts.length === 0)
      parts.push(`Scenario spread ${spread !== null ? (spread * 100).toFixed(0) : "—"}% of base, method gap ${methodGap !== null ? methodGap.toFixed(0) : "—"}pp — valuation uncertainty is moderate rather than extreme.`);
    parts.push("Displayed margins of safety are capped at ±80% — beyond that the statement is simply 'far from intrinsic value' without false numeric precision.");
    return parts.join(" ");
  })();

  const verdict: MarginOfSafetyAssessment["verdict"] = (() => {
    if (mosBasePct === null) return "Cannot assess";
    if (mosConservativePct !== null && mosConservativePct >= 20) return "Wide margin of safety";
    if (mosBasePct >= 10) return "Fair margin of safety";
    return "Thin or negative margin";
  })();

  const why = (() => {
    if (mosBasePct === null)
      return `Margin of safety cannot be computed — the DCF leaves no positive equity value at these assumptions (see the DCF panel notes) and ${epv === null ? "the earnings-power model also refused" : "the earnings-power estimate is shown below"}. Part-1 lens: ${valuationVerdictPart1}`;
    const dir = mosBasePct >= 0 ? "below" : "above";

    const capped = mosBaseRaw !== null && Math.abs(mosBaseRaw) > 80;
    const capNote = capped ? ` (display capped at ±80% — raw gap ${mosBaseRaw?.toFixed(0)}%)` : "";
    return `Base-case intrinsic value ₹${(base ?? 0).toFixed(0)}/share vs price ₹${price?.toFixed(0) ?? "—"} → price sits ${dir} the estimate, margin of safety ${mosBasePct.toFixed(0)}%${capNote}. Conservative ₹${conservative?.toFixed(0) ?? "—"}, bull ₹${bull?.toFixed(0) ?? "—"}. A margin of safety only protects you if the assumptions behind it are conservative enough — that is your judgement call, not the model's.`;
  })();

  return {
    conservativePerShare: conservative,
    basePerShare: base,
    bullPerShare: bull,
    earningsPowerPerShare: epv,
    price,
    mosConservativePct,
    mosBasePct,
    mosBullPct,
    uncertaintyHigh,
    uncertaintyWhy,
    verdict,
    why,
  };
}

export function cheapFairExpensive(
  mosBasePct: number | null,
  mosConservativePct: number | null
): "Cheap" | "Fair" | "Expensive" | "Cannot assess" {
  if (mosBasePct === null) return "Cannot assess";
  const conservative = mosConservativePct ?? mosBasePct;
  if (conservative >= 15) return "Cheap";
  if (mosBasePct >= -10) return "Fair";
  return "Expensive";
}
