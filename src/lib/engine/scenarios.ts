import type {
  CompanyProfile,
  YearlyFinancials,
  PriceAnalysis,
  PriceScenarios,
  ScenarioAssumptions,
  ScenarioHorizon,
  ScenarioPoint,
} from "./types";
import { marketValuation } from "./metrics";
import { DEFAULT_RULE_CONFIG } from "./rules/config";

const sc = DEFAULT_RULE_CONFIG.scenario;

export function buildPriceAnalysis(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  sectorMedianPe: number | null
): PriceAnalysis {
  const latest = financials[financials.length - 1] ?? null;
  const v = marketValuation(profile, latest, sectorMedianPe);

  const med = (n: number): number | null => {
    const arr = financials
      .slice(-n)
      .map((f) => f.histPe)
      .filter((v): v is number => v != null && v > 0)
      .sort((a, b) => a - b);
    if (arr.length === 0) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? (arr[mid] ?? null) : (arr[mid - 1] + arr[mid]) / 2;
  };
  const histPe5yMedian = med(5);
  const histPe10yMedian = med(10);
  const price = profile.price ?? null;
  return {
    currentPrice: price,
    w52High: (profile as unknown as { w52High?: number | null }).w52High ?? null,
    w52Low: (profile as unknown as { w52Low?: number | null }).w52Low ?? null,
    positionIn52wkPct: (() => {
      const hi = (profile as unknown as { w52High?: number | null }).w52High ?? null;
      const lo = (profile as unknown as { w52Low?: number | null }).w52Low ?? null;
      if (price === null || hi === null || lo === null || hi <= lo) return null;
      return Math.max(0, Math.min(100, ((price - lo) / (hi - lo)) * 100));
    })(),
    marketCapCr: profile.marketCapCr ?? null,
    pe: v.pe,
    pb: v.pb,
    evEbitda: v.evEbitda,
    pFcf: v.pFcf,
    fcfYieldPct: v.fcfYield,
    earningsYieldPct: v.pe !== null && v.pe > 0 ? (1 / v.pe) * 100 : null,
    histPe5yMedian,
    histPe10yMedian,
    peVs5yPct: v.pe !== null && histPe5yMedian !== null ? (v.pe / histPe5yMedian - 1) * 100 : null,

    sourceNote: (() => {
      const prov = profile.dataProvenance;
      const asOf = prov?.asOf || "unknown date";
      const lineage = prov?.confidence === "verified" ? "live import" : "illustrative";
      return `Price, market cap and 52-week range are dataset snapshots (as of ${asOf}, ${lineage}). Multiples are computed from the latest filed financials.`;
    })(),
  };
}

export function deriveScenarioDefaults(
  financials: YearlyFinancials[],
  profile: CompanyProfile
): { assumptions: ScenarioAssumptions; basis: string; refusal: string | null; currentEps: number | null } {
  const latest = financials[financials.length - 1] ?? null;
  const price = profile.price ?? null;
  const eps = latest?.eps ?? null;
  if (price === null || eps === null || eps <= 0) {
    return {
      assumptions: { epsGrowthPct: 0, peBear: 0, peBase: 0, peBull: 0 },
      basis: "",
      refusal:
        price === null
          ? "CANNOT ASSESS — no price on record for this company."
          : eps === null
            ? "CANNOT ASSESS — no EPS on record for the latest year."
            : "CANNOT ASSESS — the company made a loss in the latest year; 'Expected EPS × P/E' would be meaningless. Scenario analysis is refused rather than fabricated.",
      currentEps: eps,
    };
  }

  const cagrOf = (field: "eps" | "revenue", years: number): number | null => {
    const n = Math.min(years, financials.length - 1);
    if (n < 2) return null;
    const last = financials[financials.length - 1];
    const first = financials[financials.length - 1 - n];
    const a = last?.[field] ?? null;
    const b = first?.[field] ?? null;
    if (a === null || b === null || b <= 0 || a <= 0) return null;
    if (last?.year == null || first?.year == null || last.year <= first.year) return null;
    const span = last.year - first.year;
    return (Math.pow(a / b, 1 / span) - 1) * 100;
  };
  const epsCagr = cagrOf("eps", 5);
  const revCagr = cagrOf("revenue", 5);
  const epsGrowthPct = epsCagr ?? revCagr ?? 0;
  const basis =
    `Assumed EPS growth ${epsGrowthPct.toFixed(1)}%/yr ` +
    (epsCagr !== null
      ? "= the company's own 5-year EPS CAGR (per-share, net of dilution)."
      : revCagr !== null
        ? "= the 5-year revenue CAGR (EPS history unusable — losses/gaps at window start)."
        : "= 0% (no reliable 5-year growth record — flat earnings assumed).");

  const hist = financials
    .slice(-5)
    .map((f) => f.histPe)
    .filter((p): p is number => p != null && p > 0)
    .sort((a, b) => a - b);
  const currentPe = price / eps;
  if (hist.length >= 3) {

    const mid = Math.floor(hist.length / 2);
    const median = hist.length % 2 ? (hist[mid] as number) : ((hist[mid - 1] as number) + (hist[mid] as number)) / 2;
    const lo = hist[0] as number;
    const hiRaw = hist[hist.length - 1] as number;
    const hi = Math.min(hiRaw, median * sc.maxBullMultipleOfMedian);
    return {
      assumptions: {
        epsGrowthPct: Math.round(epsGrowthPct * 10) / 10,
        peBear: Math.round(lo * 10) / 10,
        peBase: Math.round(median * 10) / 10,
        peBull: Math.round(hi * 10) / 10,
      },
      basis:
        basis +
        ` Assumed P/Es from the company's own 5-year historical band: Bear = band low (${lo.toFixed(1)}×), Base = band median (${median.toFixed(1)}×), Bull = band high${hi < hiRaw ? ` (capped at ${sc.maxBullMultipleOfMedian}× median)` : ""} (${hi.toFixed(1)}×).`,
      refusal: null,
      currentEps: eps,
    };
  }

  const f = sc.fallbackBandFraction;
  return {
    assumptions: {
      epsGrowthPct: Math.round(epsGrowthPct * 10) / 10,
      peBear: Math.round(Math.max(1, currentPe * (1 - f)) * 10) / 10,
      peBase: Math.round(currentPe * 10) / 10,
      peBull: Math.round(currentPe * (1 + f) * 10) / 10,
    },
    basis:
      basis +
      ` Historical multiple band unusable (< 3 usable years) — P/E assumptions default to the CURRENT multiple (${currentPe.toFixed(1)}×) ± ${Math.round(f * 100)}% (documented fallback; edit the assumptions to stress-test).`,
    refusal: null,
    currentEps: eps,
  };
}

export function scenarioPoint(
  label: ScenarioPoint["label"],
  currentPrice: number | null,
  currentEps: number | null,
  a: ScenarioAssumptions,
  horizonYears: number
): ScenarioPoint {
  if (currentPrice === null || currentEps === null || currentEps <= 0) {
    return { label, price: null, changePct: null, assumedEps: null, assumedPe: null, epsGrowthPct: null, formulaNote: "Not computable — missing price or positive EPS." };
  }
  const growth = a.epsGrowthPct / 100;
  const pe = label === "Bear" ? a.peBear : label === "Base" ? a.peBase : a.peBull;
  const expectedEps = currentEps * Math.pow(1 + growth, horizonYears);
  const price = expectedEps * pe;
  const changePct = ((price / currentPrice) - 1) * 100;
  const formulaNote =
    `Expected EPS ₹${expectedEps.toFixed(2)} (₹${currentEps.toFixed(2)} × (1 + ${(a.epsGrowthPct).toFixed(1)}%)^${horizonYears}yr) × Assumed P/E ${pe.toFixed(1)}× = ₹${price.toFixed(0)}`;
  return {
    label,
    price: Math.round(price * 10) / 10,
    changePct: Math.round(changePct * 10) / 10,
    assumedEps: Math.round(expectedEps * 100) / 100,
    assumedPe: pe,
    epsGrowthPct: a.epsGrowthPct,
    formulaNote,
  };
}

export function runPriceScenarios(
  currentPrice: number | null,
  currentEps: number | null,
  a: ScenarioAssumptions,
  horizon: "3-MONTH" | "6-MONTH"
): ScenarioHorizon {
  const years = horizon === "3-MONTH" ? sc.horizon3mYears : sc.horizon6mYears;
  return {
    horizon,
    points: (["Bear", "Base", "Bull"] as const).map((l) =>
      scenarioPoint(l, currentPrice, currentEps, a, years)
    ),
  };
}

export function buildPriceScenarios(
  profile: CompanyProfile,
  financials: YearlyFinancials[]
): PriceScenarios {
  const price = profile.price ?? null;
  const { assumptions, basis, refusal, currentEps } = deriveScenarioDefaults(financials, profile);
  const defaultsBlock: PriceScenarios = {
    currentPrice: price,
    currentEps,
    label: "MODEL SCENARIO — NOT A PREDICTION",
    disclaimer:
      "These are MODEL SCENARIOS, not predictions. Each price is exactly Expected EPS × Assumed P/E over the horizon. The model does not forecast news, orders, sentiment or market flows, and no stock 'will reach' any number shown. Edit the assumptions to see how the price depends on them.",
    refusal,
    basis,
    defaults: assumptions,
    threeMonth: runPriceScenarios(price, currentEps, assumptions, "3-MONTH"),
    sixMonth: runPriceScenarios(price, currentEps, assumptions, "6-MONTH"),
    w52: {
      high: (profile as unknown as { w52High?: number | null }).w52High ?? null,
      low: (profile as unknown as { w52Low?: number | null }).w52Low ?? null,
      positionPct: (() => {
        const hi = (profile as unknown as { w52High?: number | null }).w52High ?? null;
        const lo = (profile as unknown as { w52Low?: number | null }).w52Low ?? null;
        if (price === null || hi === null || lo === null || hi <= lo) return null;
        return Math.max(0, Math.min(100, ((price - lo) / (hi - lo)) * 100));
      })(),
    },
  };
  return defaultsBlock;
}
