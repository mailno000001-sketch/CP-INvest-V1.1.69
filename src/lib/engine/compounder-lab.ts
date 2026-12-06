import type {
  LabInputs,
  LabScenarioResult,
  LabYearRow,
  LabSensitivity,
  CompounderLabResult,
  ReturnDecomposition,
} from "./types";

const EPS_FLOOR = 0.05;

export interface AutoAnchorData {

  growthBasePct?: number | null;

  revenueCagrPct?: number | null;

  epsCagrPct?: number | null;

  currentPe?: number | null;

  medianPe5y?: number | null;

  dividendYieldPct?: number | null;

  fcfCagrPct?: number | null;
  investmentAmount?: number | null;
  years?: number | null;
}

export interface AutoLabInputsResult {
  inputs: LabInputs;

  anchors: string[];

  missing: string[];
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const usable = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);
const r1 = (x: number): number => Math.round(x * 10) / 10;

const DEFAULT_GROWTH_PCT = 12;
const DEFAULT_TERMINAL_PE = 25;

export function buildAutoLabInputs(data: AutoAnchorData): AutoLabInputsResult {
  const anchors: string[] = [];
  const missing: string[] = [];

  let growth: number = DEFAULT_GROWTH_PCT;
  const growthSource = usable(data.growthBasePct)
    ? "the provided growth base"
    : usable(data.revenueCagrPct)
      ? "the 5-year revenue CAGR"
      : usable(data.epsCagrPct)
        ? "the 5-year EPS CAGR"
        : null;
  if (growthSource !== null) {
    const raw = usable(data.growthBasePct) ? data.growthBasePct : usable(data.revenueCagrPct) ? data.revenueCagrPct : data.epsCagrPct!;
    growth = clamp(r1(raw), 0, 20);
    anchors.push(
      `growth ${growth.toFixed(1)}%/yr from ${growthSource}${growth !== r1(raw) ? ` (raw ${r1(raw).toFixed(1)}%, clamped to 0–20 for scenario sanity)` : ""}`,
    );
  } else {
    missing.push("growth anchor — no 5-year revenue or EPS CAGR stored; the form keeps its 12%/yr default, set it yourself");
  }

  let terminalPe = DEFAULT_TERMINAL_PE;
  const peSource = usable(data.currentPe) ? "the current price ÷ latest EPS" : usable(data.medianPe5y) ? "the 5-year median historical P/E" : null;
  if (peSource !== null) {
    const raw = usable(data.currentPe) ? data.currentPe : data.medianPe5y!;
    terminalPe = clamp(Math.round(raw * 10) / 10, 5, 60);
    anchors.push(
      `terminal P/E ${terminalPe.toFixed(1)}× from ${peSource}${terminalPe !== r1(raw) ? ` (raw ${r1(raw).toFixed(1)}×, clamped to 5–60)` : ""}`,
    );
  } else {
    missing.push("terminal P/E — no current P/E (needs price + EPS) and no 5-year P/E history; the form keeps its 25× default");
  }

  const dividendYieldPct = usable(data.dividendYieldPct) ? r1(clamp(data.dividendYieldPct, 0, 20)) : 0;
  if (usable(data.dividendYieldPct)) {
    anchors.push(`dividend yield ${dividendYieldPct.toFixed(1)}% from the last-12-month dividends ÷ price`);
  } else {
    missing.push("dividend yield — no dividend history ÷ price for the last 12 months; the lab assumes 0% (cash dividends ignored)");
  }

  const revenueCagrPct = usable(data.revenueCagrPct) ? r1(data.revenueCagrPct) : growth;
  if (usable(data.revenueCagrPct)) {
    anchors.push(`revenue CAGR context ${revenueCagrPct.toFixed(1)}%/yr from the 5-year revenue CAGR`);
  } else {
    missing.push("revenue CAGR context — mirrors the growth anchor (no separate revenue history)");
  }
  const fcfCagrPct = usable(data.fcfCagrPct) ? r1(data.fcfCagrPct) : growth;
  if (!usable(data.fcfCagrPct)) {
    missing.push("FCF CAGR context — mirrors the growth anchor (no separate FCF history)");
  }

  const investmentAmount = usable(data.investmentAmount) && data.investmentAmount > 0 ? Math.round(data.investmentAmount) : 100000;
  const holdingYears = usable(data.years) ? clamp(Math.round(data.years), 1, 30) : 10;

  return {
    inputs: {
      investmentAmount,
      epsCagrPct: growth,
      revenueCagrPct,
      fcfCagrPct,
      terminalPe,
      dividendYieldPct,
      holdingYears,
    },
    anchors,
    missing,
  };
}

function runScenario(
  label: string,
  inputs: LabInputs,
  currentEps: number | null,
  currentPrice: number | null
): LabScenarioResult {

  if (
    currentEps === null ||
    currentEps <= 0 ||
    currentPrice === null ||
    currentPrice <= 0 ||
    !(inputs.investmentAmount > 0)
  ) {
    return {
      label,
      inputs,
      futureEps: null,
      futureEstimatedPrice: null,
      dividendsTotal: null,
      finalValue: null,
      multiple: null,
      cagrPct: null,
      rows: [],
    };
  }

  const g = inputs.epsCagrPct / 100;
  const dy = inputs.dividendYieldPct / 100;
  const N = Math.max(1, Math.min(30, Math.round(inputs.holdingYears)));

  const rows: LabYearRow[] = [];
  let cumDiv = 0;
  let dps = 0;
  let eps = currentEps;
  for (let t = 1; t <= N; t++) {
    const prevPrice = Math.max(eps / (currentEps / currentPrice), EPS_FLOOR * currentPrice);
    eps = Math.max(currentEps * Math.pow(1 + g, t), EPS_FLOOR);
    dps = dy * prevPrice;
    cumDiv += dps;
    rows.push({
      year: t,
      eps,
      priceAtPe: eps * inputs.terminalPe,
      dividendPerShare: dps,
      cumulativeDividendPerShare: cumDiv,
    });
  }

  const futureEps = eps;
  const futurePrice = futureEps * inputs.terminalPe;
  const sharesBought = inputs.investmentAmount / currentPrice;
  const dividendsTotal = cumDiv * sharesBought;
  const finalValue = futurePrice * sharesBought + dividendsTotal;
  const multiple = finalValue / inputs.investmentAmount;
  const cagrPct = (Math.pow(multiple, 1 / N) - 1) * 100;

  return {
    label,
    inputs,
    futureEps,
    futureEstimatedPrice: futurePrice,
    dividendsTotal,
    finalValue,
    multiple,
    cagrPct,
    rows,
  };
}

function buildScenarios(inputs: LabInputs, currentEps: number | null, currentPrice: number | null): LabScenarioResult[] {
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
  const bear: LabInputs = {
    ...inputs,
    epsCagrPct: clamp(inputs.epsCagrPct - 5, -10, 30),

    terminalPe: clamp(r1(inputs.terminalPe * 0.8), 3, 120),
    dividendYieldPct: inputs.dividendYieldPct,
  };
  const bull: LabInputs = {
    ...inputs,
    epsCagrPct: clamp(inputs.epsCagrPct + 5, -10, 30),
    terminalPe: clamp(r1(inputs.terminalPe * 1.2), 3, 150),
  };
  return [
    runScenario("Bear case", bear, currentEps, currentPrice),
    runScenario("Base case", inputs, currentEps, currentPrice),
    runScenario("Bull case", bull, currentEps, currentPrice),
  ];
}

function buildSensitivity(base: LabInputs): LabSensitivity {
  const epsValues = [-10, -5, 0, 5, 10, 15, 20, 25]
    .map((d) => Math.round((base.epsCagrPct + d) * 10) / 10)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 7);
  const peValues = [0.6, 0.8, 1.0, 1.2, 1.4]
    .map((m) => Math.round(base.terminalPe * m * 10) / 10)
    .filter((v, i, arr) => arr.indexOf(v) === i);

  const cagr: number[][] = epsValues.map((g) =>
    peValues.map((pe) => {
      const inputs: LabInputs = { ...base, epsCagrPct: g, terminalPe: pe };
      const r = runScenario("sensitivity", inputs, 1, 1);
      return r.cagrPct ?? 0;
    })
  );

  return {
    epsCagrValues: epsValues,
    terminalPeValues: peValues,
    cagr,
    note: "Each cell = total-return CAGR (price + un-reinvested dividends) for that EPS growth × exit multiple pair. The centre column approximates the base case. This grid exists to show how quickly 'a bit less growth' or 'a lower exit multiple' changes the answer — that sensitivity, not the point estimate, is the insight.",
  };
}

export function runCompounderLab(
  inputs: LabInputs,
  currentEps: number | null,
  currentPrice: number | null
): CompounderLabResult {
  const scenarios = buildScenarios(inputs, currentEps, currentPrice);
  const currentPe = currentEps !== null && currentEps > 0 && currentPrice !== null && currentPrice > 0 ? currentPrice / currentEps : null;
  return {
    currentEps,
    currentPrice,
    currentPe,
    scenarios,
    sensitivity: buildSensitivity(inputs),
    disclaimers: [
      "SCENARIO ANALYSIS — NOT A PREDICTION. These are what-if numbers for assumptions YOU chose; the future does not sign contracts with spreadsheets.",
      "Dividends are accumulated as cash, NOT reinvested (deliberately conservative). Reinvestment would flatter every number here.",
      "The exit multiple is the assumption people get most wrong: check it against the company's own 5/10-year P/E history before believing any cell of the grid.",
      "Terminal-year price is an estimate at YOUR chosen multiple — the market of that year gets a vote you do not control.",
    ],
  };
}

export function decomposeReturn(params: {
  epsCagrPct: number | null;
  dividendYieldPct: number | null;
  currentPe: number | null;
  terminalPe: number | null;
  holdingYears: number;
}): ReturnDecomposition {
  const n = Math.max(1, Math.min(30, Math.round(params.holdingYears || 10)));
  const g = (params.epsCagrPct ?? 0) / 100;
  const dy = (params.dividendYieldPct ?? 0) / 100;
  const pe0 = params.currentPe ?? null;
  const peN = params.terminalPe ?? null;
  const peRatio = pe0 !== null && peN !== null && pe0 > 0 ? peN / pe0 : 1;

  const totalMultiple = Math.pow(1 + g, n) * Math.pow(1 + dy, n) * peRatio;
  const totalCagr = (Math.pow(totalMultiple, 1 / n) - 1) * 100;

  const gComponent = g * 100;
  const dyComponent = dy * 100;
  const peComponent = (Math.pow(peRatio, 1 / n) - 1) * 100;
  const sum = gComponent + dyComponent + peComponent;
  const interaction = totalCagr - sum;

  return {
    holdingYears: n,
    epsCagrPct: params.epsCagrPct,
    dividendYieldPct: params.dividendYieldPct,
    currentPe: pe0,
    terminalPe: peN,
    earningsGrowthComponentPct: gComponent,
    dividendComponentPct: dyComponent,
    valuationComponentPct: peComponent,
    interactionPct: interaction,
    totalScenarioReturnCagrPct: totalCagr,
    note:
      "Components compound, they do not simply add — the interaction term is the exact cross-term so the parts reconcile to the total. Valuation impact is positive when the exit P/E exceeds the entry P/E (expansion) and negative when it is lower (contraction). Change the terminal multiple to see how much of a 'growth story' return is actually just multiple re-rating.",
  };
}
