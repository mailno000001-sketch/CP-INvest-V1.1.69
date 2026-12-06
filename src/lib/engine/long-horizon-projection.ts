import { clamp, roundTo } from "./math";

import { blendGrowthBase, consensusAnchorOf } from "./forward-prediction";

export const STOCK_LONG_HORIZON_DISCLAIMER =
  "A 20-year scenario, not a promise — assumptions fade toward long-run means on purpose. The base case is one path under stated assumptions, never a forecast; use the bear/base/bull band to size expectations and re-underwrite when the facts change.";

export const STOCK_LONG_HORIZON_YEARS = [3, 5, 10, 15, 20] as const;

const FADE_YEARS = 20;

export interface StockLongHorizonInput {
  ticker: string;
  name: string;

  price: number | null;

  eps: number | null;

  pe: number | null;

  sectorMedianPe: number | null;
  earningsCagrPct: number | null;
  revenueCagrPct: number | null;

  consensusGrowthPct: number | null;

  consensusGrowthY2Pct?: number | null;
  rocePct: number | null;

  dividendYieldPct: number | null;

  analogueMedianGrowthPct?: number | null;

  confidence: "LOW" | "MEDIUM" | "HIGH";

  nowMs?: number;
}

export interface GrowthPathPoint {
  year: number;
  growthPct: number;
}

export interface StockLongHorizonPoint {
  years: number;

  epsBase: number;

  exitPeUsed: number;

  priceBase: number;
  priceBear: number;
  priceBull: number;

  totalReturnCagrBasePct: number;
  totalReturnCagrBearPct: number;
  totalReturnCagrBullPct: number;

  multipleBase: number;
}

export interface StockLongHorizon {
  usable: boolean;
  insufficientReason: string | null;

  baseGrowthPct: number | null;

  terminalGrowthPct: number | null;

  exitPe: number | null;

  growthPath: GrowthPathPoint[];
  horizons: StockLongHorizonPoint[];
  assumptions: string[];
  fadeNotes: string[];
  disclaimer: string;
  generatedAt: string;
}

function bandHalfWidthAnnual(confidence: "LOW" | "MEDIUM" | "HIGH"): number {
  return confidence === "LOW" ? 0.24 : confidence === "MEDIUM" ? 0.18 : 0.15;
}

function degrade(confidence: "LOW" | "MEDIUM" | "HIGH"): "LOW" | "MEDIUM" | "HIGH" {
  return confidence === "HIGH" ? "MEDIUM" : "LOW";
}

function num(x: number | null | undefined): string {
  const r = roundTo(x, 1);
  return r === null ? "—" : `${r}`;
}

function nn(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

export function projectStockLongHorizon(input: StockLongHorizonInput): StockLongHorizon {
  const price = nn(input.price);
  const eps = nn(input.eps);
  const pe = nn(input.pe);
  const sectorMedianPe = nn(input.sectorMedianPe);
  const earnings = nn(input.earningsCagrPct);
  const revenue = nn(input.revenueCagrPct);
  const consensus = nn(input.consensusGrowthPct);
  const rocePct = nn(input.rocePct);
  const dividendYieldPct = nn(input.dividendYieldPct);
  const analogueMedian = nn(input.analogueMedianGrowthPct);
  const generatedAt = input.nowMs != null && Number.isFinite(input.nowMs) ? new Date(input.nowMs).toISOString() : "";

  const refused = (reason: string): StockLongHorizon => ({
    usable: false,
    insufficientReason: reason,
    baseGrowthPct: null,
    terminalGrowthPct: null,
    exitPe: null,
    growthPath: [],
    horizons: [],
    assumptions: [`Projection refused: ${reason} — the terminal never fabricates a multi-year path.`],
    fadeNotes: [],
    disclaimer: STOCK_LONG_HORIZON_DISCLAIMER,
    generatedAt,
  });

  if (eps === null || eps <= 0) {
    return refused(
      "no positive earnings base — a 20-year price path without earnings is a story, not a projection",
    );
  }
  if (pe === null || pe <= 0) {
    return refused(
      "no positive P/E — the exit multiple anchors every price on the path; a 20-year path without a multiple is a story, not a projection",
    );
  }
  if (price === null || price <= 0) {
    return refused(
      "no current price — total returns cannot be measured without the price you would pay today (never fabricated)",
    );
  }
  const analogueAvailable = analogueMedian !== null;

  const consensusY2 = nn(input.consensusGrowthY2Pct);
  const consensusAnchor = consensusAnchorOf(consensus, consensusY2);
  const blend = blendGrowthBase(earnings, revenue, consensusAnchor);
  if (analogueMedian === null && blend === null) {
    return refused(
      "no growth basis — earnings CAGR, revenue CAGR, the analyst consensus and the analogue study are all missing; a 20-year path with no growth anchor is a story, not a projection",
    );
  }

  const g0Raw = analogueMedian !== null ? analogueMedian : (blend as number);
  const g0 = clamp(g0Raw, -10, 30);

  const gT = Math.min(g0, 8);

  const growthAt = (t: number): number => gT + (g0 - gT) * Math.max(0, 1 - t / 10);
  const growthPath: GrowthPathPoint[] = Array.from({ length: FADE_YEARS }, (_, i) => ({
    year: i + 1,
    growthPct: growthAt(i + 1),
  }));

  const assumptions: string[] = [
    analogueAvailable
      ? `Starting growth ${num(g0)}%/yr from the analogue study — the median realized EPS growth of companies that looked like this one at a similar stage (the base rate beats any single-name estimate${g0 !== g0Raw ? `; raw ${num(g0Raw)}% clamped to [−10, +30]` : ""})`
      : `Starting growth ${num(g0)}%/yr = the same blend as the 12-month engine (realized earnings 60 / revenue 40 × 60% + analyst consensus × 40%${consensusY2 !== null ? " — the SAME two-year Y1+Y2-averaged consensus anchor the 12-month engine blends" : ""}), clamped to [−10, +30]${g0 !== g0Raw ? ` (raw ${num(g0Raw)}%)` : ""}`,
    `Terminal growth ${num(gT)}%/yr — min(g0, 8): today's growth rate never lasts forever; the path flattens at the long-run ceiling`,
    `Growth fade: g_t = gT + (g0 − gT) × max(0, 1 − t/10) — the excess over terminal fades linearly to zero by year 10, then flat at ${num(gT)}%/yr`,
  ];

  const fadeNotes: string[] = [];
  let exitPeAt: (t: number) => number;
  if (sectorMedianPe !== null && sectorMedianPe > 0) {
    exitPeAt = (t: number) => sectorMedianPe + (pe - sectorMedianPe) * Math.max(0, 1 - t / 10);
    assumptions.push(
      `Exit P/E fades from ${num(pe)} toward the sector median ${num(sectorMedianPe)} over the same 10 years — you never keep a premium forever (pe_t = median + (pe − median) × max(0, 1 − t/10))`,
    );
  } else {
    exitPeAt = () => pe;
    assumptions.push(`Exit P/E stays flat at ${num(pe)} — no sector median stored, so there is no mean to fade toward`);
    fadeNotes.push(
      `no sector median P/E stored — the exit multiple stays flat at ${num(pe)} (no fade toward a sector mean; assuming the premium persists is generous — check the multiple by hand before leaning on the base case)`,
    );
  }

  let bandConfidence = input.confidence;
  if (rocePct !== null && g0 > rocePct) {
    fadeNotes.push(
      `growth ${num(g0)}% outruns ROCE ${num(rocePct)}% — the path needs heavy reinvestment or dilution; treat the base case with suspicion`,
    );
    bandConfidence = degrade(bandConfidence);
    fadeNotes.push(
      `band confidence degraded ${input.confidence} → ${bandConfidence} (growth above ROCE must be financed — wider bands are the honest answer)`,
    );
  }

  const h = bandHalfWidthAnnual(bandConfidence);
  const halfWidthAt = (t: number): number => Math.max(h * Math.sqrt(t), 0.08 * t);
  assumptions.push(
    `Bands: ±${num(h * 100)}%/yr × √t (confidence ${bandConfidence}), floored at ±8%/yr × t — at 20 years the floor dominates (±160%); the engine never fakes precision at 20 years`,
  );

  const priceBaseAt: number[] = [eps * pe];
  const epsAt: number[] = [eps];
  let epsRunning = eps;
  for (let t = 1; t <= FADE_YEARS; t++) {
    epsRunning = epsRunning * (1 + growthAt(t) / 100);
    epsAt.push(epsRunning);
    priceBaseAt.push(epsRunning * exitPeAt(t));
  }

  const dividendYield = dividendYieldPct !== null && dividendYieldPct > 0 ? dividendYieldPct : 0;
  if (dividendYield > 0) {
    assumptions.push(
      `Dividends: ${num(dividendYield)}% of the prior-year base price, taken as cash (NOT reinvested); total-return CAGR = ((price at horizon + Σ dividends) / today's price ₹${num(price)})^(1/years) − 1`,
    );
  } else {
    assumptions.push(
      "Dividends: no yield stored — the paths are pure price paths (any dividend the company actually pays is upside not counted here)",
    );
  }

  const horizons: StockLongHorizonPoint[] = STOCK_LONG_HORIZON_YEARS.map((years) => {
    const t = years as number;
    const hw = halfWidthAt(t);
    const pBase = priceBaseAt[t];

    const pBear = Math.max(0, pBase * (1 - hw));
    const pBull = pBase * (1 + hw);

    let dividends = 0;
    for (let i = 1; i <= t; i++) dividends += (dividendYield / 100) * priceBaseAt[i - 1];
    const cagrOf = (terminal: number): number =>
      (Math.pow((terminal + dividends) / price, 1 / t) - 1) * 100;
    return {
      years: t,
      epsBase: epsAt[t],
      exitPeUsed: exitPeAt(t),
      priceBase: pBase,
      priceBear: pBear,
      priceBull: pBull,
      totalReturnCagrBasePct: cagrOf(pBase),
      totalReturnCagrBearPct: cagrOf(pBear),
      totalReturnCagrBullPct: cagrOf(pBull),
      multipleBase: roundTo(pBase / price, 2) ?? 0,
    };
  });

  return {
    usable: true,
    insufficientReason: null,
    baseGrowthPct: g0,
    terminalGrowthPct: gT,
    exitPe: pe,
    growthPath,
    horizons,
    assumptions,
    fadeNotes,
    disclaimer: STOCK_LONG_HORIZON_DISCLAIMER,
    generatedAt,
  };
}

export interface CrossHorizonDirectionFlag {

  disagree: boolean;

  note: string;
}

function crossFmt1(x: number): string {
  const r = Math.round(x * 10) / 10;
  return `${r}`;
}

export function crossHorizonDirectionFlag(
  base12mPct: number | null,
  longHorizonCagrPct: number | null,
): CrossHorizonDirectionFlag | null {
  const a =
    base12mPct === null || base12mPct === undefined || !Number.isFinite(base12mPct) ? null : base12mPct;
  const b =
    longHorizonCagrPct === null || longHorizonCagrPct === undefined || !Number.isFinite(longHorizonCagrPct)
      ? null
      : longHorizonCagrPct;
  if (a === null || b === null) return null;

  const disagree = Math.sign(a) !== Math.sign(b);
  const flat = a === 0 || b === 0;
  const note = !disagree
    ? `the 12-month call (${crossFmt1(a)}%) and the 5-year view (${crossFmt1(b)}%/yr) agree in direction`
    : flat
      ? `the 12-month call (${crossFmt1(a)}%) and the 5-year view (${crossFmt1(b)}%/yr) are not aligned — one is flat while the other points ${
          b < 0 || (b === 0 && a < 0) ? "down" : "up"
        }; read both before acting`
      : `the 12-month call (${crossFmt1(a)}%) and the 5-year view (${crossFmt1(b)}%/yr) point in OPPOSITE directions — one of them is wrong; read both before acting`;
  return { disagree, note };
}

export const CROSS_HORIZON_GAP_BAND_PP = 5;

export interface CrossHorizonGap {

  gapPp: number;

  withinBand: boolean;

  note: string;
}

export function crossHorizonGapCheck(
  base12mPct: number | null,
  longHorizonCagrPct: number | null,
  bandPp: number = CROSS_HORIZON_GAP_BAND_PP,
): CrossHorizonGap | null {
  const a =
    base12mPct === null || base12mPct === undefined || !Number.isFinite(base12mPct) ? null : base12mPct;
  const b =
    longHorizonCagrPct === null || longHorizonCagrPct === undefined || !Number.isFinite(longHorizonCagrPct)
      ? null
      : longHorizonCagrPct;
  if (a === null || b === null) return null;
  const gapPp = Math.round((b - a) * 100) / 100;
  const withinBand = Math.abs(gapPp) <= bandPp;
  const note = withinBand
    ? `the 12-month call (${crossFmt1(a)}%/yr) and the 5-year view (${crossFmt1(b)}%/yr) sit ${Math.abs(gapPp).toFixed(1)}pp apart — inside the ±${bandPp}pp consistency band, one story told at two horizons`
    : `HORIZON DIVERGENCE: the 12-month call (${crossFmt1(a)}%/yr) and the 5-year view (${crossFmt1(b)}%/yr) sit ${Math.abs(gapPp).toFixed(1)}pp apart — beyond the ±${bandPp}pp band. Both engines keep their own math (nothing rescaled); read BOTH before acting: the near-term call may price a cyclical move the long view averages away, or one of them is leaning on an assumption the other rejects.`;
  return { gapPp, withinBand, note };
}
