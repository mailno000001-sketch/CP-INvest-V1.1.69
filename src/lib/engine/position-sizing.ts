import { marketImpactCostPct } from "./market-impact-cost";

export interface SizingCandidate {
  ticker: string;
  name?: string | null;

  annualVolPct: number | null;

  price?: number | null;

  advShares?: number | null;

  ticketRupees?: number | null;

  currentWeightPct?: number | null;
}

export interface SizingOptions {

  maxPositionPct?: number;

  minPositionPct?: number;

  maxADVSharePct?: number;
}

export interface SizingRow {
  ticker: string;
  name: string | null;
  annualVolPct: number | null;

  invVol: number | null;

  rawWeightPct: number;

  advCapPct: number | null;

  suggestedWeightPct: number;
  capped: "none" | "max-position" | "adv-liquidity" | "min-cut";
  notes: string[];
}

export interface SizingResult {

  usable: boolean;
  rows: SizingRow[];
  excluded: { ticker: string; name: string | null; reason: string }[];

  sumWeightPct: number;

  normalised: boolean;
  why: string;
  notes: string[];
}

const DEFAULT_MAX_POSITION_PCT = 20;
const DEFAULT_MIN_POSITION_PCT = 2;
const DEFAULT_MAX_ADV_SHARE_PCT = 5;

const RUPEES_PER_CRORE = 1e7;

const round2 = (x: number): number => Math.round(x * 100) / 100;
const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;

const EPS = 1e-9;

function byTicker(a: { ticker: string }, b: { ticker: string }): number {
  return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
}

export function sizePositionsByInverseVol(
  candidates: SizingCandidate[],
  opts: SizingOptions = {},
): SizingResult {
  const maxPositionPct = opts.maxPositionPct ?? DEFAULT_MAX_POSITION_PCT;
  const minPositionPct = opts.minPositionPct ?? DEFAULT_MIN_POSITION_PCT;
  const maxADVSharePct = opts.maxADVSharePct ?? DEFAULT_MAX_ADV_SHARE_PCT;

  const list: SizingCandidate[] = Array.isArray(candidates) ? candidates : [];
  const excluded: SizingResult["excluded"] = [];
  const eligible: SizingCandidate[] = [];

  for (const c of list) {
    const ticker = typeof c?.ticker === "string" ? c.ticker : "";
    if (!ticker.trim()) {
      excluded.push({ ticker, name: c?.name ?? null, reason: "ticker missing — a position cannot be sized without a ticker" });
      continue;
    }
    if (c.annualVolPct == null) {
      excluded.push({
        ticker,
        name: c.name ?? null,
        reason: "annual volatility missing (null) — the inverse-volatility weight 1/σ is not computable",
      });
      continue;
    }
    if (!Number.isFinite(c.annualVolPct) || c.annualVolPct <= 0) {
      excluded.push({
        ticker,
        name: c.name ?? null,
        reason: `annual volatility ${c.annualVolPct} is not a positive finite number — 1/σ is undefined`,
      });
      continue;
    }
    eligible.push(c);
  }

  const sumInvVol = eligible.reduce((s, c) => s + 1 / (c.annualVolPct as number), 0);

  let sumUnrounded = 0;
  const rows: SizingRow[] = eligible
    .map((c): SizingRow => {
      const invVol = 1 / (c.annualVolPct as number);
      const rawWeightPct = sumInvVol > 0 ? (invVol / sumInvVol) * 100 : 0;
      const notes: string[] = [];
      const price = c.price ?? null;
      const advShares = c.advShares ?? null;

      if (price != null && price > 0 && advShares != null && advShares > 0) {
        const advValueCr = (price * advShares) / RUPEES_PER_CRORE;
        const advBudgetCr = (price * advShares * maxADVSharePct) / 100 / RUPEES_PER_CRORE;
        notes.push(
          `ADV ₹${round2(advValueCr)} cr/day; at ${maxADVSharePct}% participation a position may be worth up to ₹${round2(advBudgetCr)} cr — ` +
            `on a ₹100 cr portfolio each 1% of weight is ₹1 cr, so the ADV-safe weight is ≈${round2(advBudgetCr)}% and it scales DOWN linearly as the portfolio grows. ` +
            `The caller knows the portfolio size and must enforce this; this engine cannot turn it into a weight cap.`,
        );
        const currentWeightPct = c.currentWeightPct ?? null;
        if (currentWeightPct != null && currentWeightPct > 0) {
          const maxSafePortfolioCr = (advBudgetCr * 100) / currentWeightPct;
          notes.push(
            `current weight ${round2(currentWeightPct)}% is ADV-safe only while the WHOLE portfolio stays ≤ ₹${round2(maxSafePortfolioCr)} cr ` +
              `(₹${round2(advBudgetCr)} cr budget ÷ ${round2(currentWeightPct)}% × 100) — a bigger portfolio breaches the ADV limit at this weight.`,
          );
        }

        const ticket = c.ticketRupees ?? null;
        if (ticket != null && Number.isFinite(ticket) && ticket > 0) {
          const impact = marketImpactCostPct({ amountRupees: ticket, price, advShares, volPct: c.annualVolPct ?? null });
          if (impact != null) {
            notes.push(
              `a ₹${Math.round(ticket).toLocaleString("en-IN")} ticket at ${round2(impact.participationPct)}% of ADV carries ≈${round2(impact.impactPctPerSide)}%/side market impact ` +
                `(Wave K3 — the floor is today's flat 0.10%).`,
            );
          }
        }
      }

      let suggested = rawWeightPct;
      let capped: SizingRow["capped"] = "none";
      if (rawWeightPct > maxPositionPct + EPS) {
        suggested = maxPositionPct;
        capped = "max-position";
        notes.push(
          `raw weight ${round2(rawWeightPct)}% exceeds the ${round2(maxPositionPct)}% single-position cap → capped.`,
        );
      }
      if (suggested < minPositionPct - EPS) {
        notes.push(
          `weight ${round2(suggested)}% is below the ${round2(minPositionPct)}% minimum position size → cut to 0 ` +
            `(a position too small to matter is friction, not diversification).`,
        );
        suggested = 0;
        capped = "min-cut";
      }
      sumUnrounded += suggested;

      return {
        ticker: c.ticker,
        name: c.name ?? null,
        annualVolPct: c.annualVolPct,
        invVol: round6(invVol),
        rawWeightPct: round2(rawWeightPct),
        advCapPct: null,
        suggestedWeightPct: round2(suggested),
        capped,
        notes,
      };
    })
    .sort(byTicker);

  excluded.sort(byTicker);

  const sumWeightPct = round2(sumUnrounded);
  const weightedCount = rows.filter((r) => r.suggestedWeightPct > 0).length;
  const usable = weightedCount >= 2;

  const notes: string[] = [];
  if (excluded.length > 0) {
    notes.push(
      `${excluded.length} candidate(s) excluded before sizing (missing ticker, or missing/non-positive annual volatility) — see \`excluded\` for the per-name reason.`,
    );
  }
  notes.push(
    "ADV liquidity is informational here: converting an ADV participation budget into a WEIGHT needs the portfolio's total value, which the caller knows and this pure engine does not — `advCapPct` stays null and the per-row notes carry the exact ₹ math for the caller to enforce.",
  );
  if (!usable && eligible.length === 1) {
    notes.push(
      "only one candidate carried a usable volatility — inverse-volatility weighting balances risk ACROSS names; with a single name there is nothing to balance (usable=false).",
    );
  } else if (!usable && eligible.length > 1) {
    notes.push(
      "every suggested weight fell below the minimum position size — nothing worth sizing survives the cut (usable=false).",
    );
  }
  if (usable) {
    notes.push(
      sumWeightPct < 100 - EPS
        ? `suggested weights sum to ${sumWeightPct}% — the remaining ${round2(100 - sumWeightPct)}% stays in CASH by design (cap-and-cut is never renormalised).`
        : "suggested weights sum to 100% — the caps did not bind this time, so there is no cash remainder.",
    );
  }

  const why =
    "Inverse-volatility sizing: each position's weight is proportional to 1/σ (annualised volatility), so calmer names get larger weights and every holding contributes roughly equal RISK — " +
    "a poor man's risk parity. Raw weights are normalised to 100% across the candidates that carry a usable volatility, then two caps are applied WITHOUT renormalising: " +
    `the single-position cap (${maxPositionPct}%) and the minimum-position cut (${minPositionPct}%). Because cap-and-cut REMOVES weight instead of redistributing it, the suggested weights deliberately sum to ≤ 100% and the remainder stays in CASH. ` +
    `The ADV liquidity limit (${maxADVSharePct}% of a stock's average daily volume) cannot become a weight inside this pure engine — it needs the portfolio's total value, which only the caller knows — so it is surfaced as exact ₹ math in the per-row notes (advCapPct stays null). ` +
    "`normalised` is false by design: re-normalising after the caps would re-concentrate the portfolio and defeat them.";

  return { usable, rows, excluded, sumWeightPct, normalised: false, why, notes };
}

export const SIZING_V2_BASE_PCT = 8;

const SIZING_V2_CONV_HIGH = 70;

const SIZING_V2_CONV_MID = 50;

const SIZING_V2_REF_HALF_WIDTH = 15;

const SIZING_V2_UNCERTAINTY_MIN = 0.6;
const SIZING_V2_UNCERTAINTY_MAX = 1.3;

const SIZING_V2_THIN_TIER_FACTOR = 0.6;

const SIZING_V2_BAND_MIN_PCT = 1;

const SIZING_V2_BAND_MAX_PCT = 12;

export const SIZING_BETA_MIN = 0.5;
export const SIZING_BETA_MAX = 2.0;

export type SizingLiquidityTier = "large" | "mid" | "small" | "micro" | "illiquid";

export interface SuggestedBandInput {

  convictionScore: number | null;

  confidence: "HIGH" | "MEDIUM" | "LOW" | null;

  bandHalfWidthAnnualPct: number | null;

  liquidityTier: SizingLiquidityTier | null;

  beta?: number | null;

  betaSampleSize?: number | null;
}

export interface SuggestedBand {

  minPct: number;

  maxPct: number;

  basePct: number;

  factors: string[];
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

export function suggestedPositionBandPct(input: SuggestedBandInput): SuggestedBand | null {
  const score =
    input.convictionScore != null && Number.isFinite(input.convictionScore)
      ? Math.max(0, Math.min(100, input.convictionScore))
      : null;
  if (score === null) return null;

  const factors: string[] = [];

  const convFactor = score >= SIZING_V2_CONV_HIGH ? 1 : score >= SIZING_V2_CONV_MID ? 0.75 : 0.5;
  factors.push(
    `Conviction: master consensus ${round1(score)}/100 → ×${convFactor} (≥${SIZING_V2_CONV_HIGH} → ×1.0 · ≥${SIZING_V2_CONV_MID} → ×0.75 · below → ×0.5)`
  );

  const halfWidth =
    input.bandHalfWidthAnnualPct != null && Number.isFinite(input.bandHalfWidthAnnualPct) && input.bandHalfWidthAnnualPct > 0
      ? input.bandHalfWidthAnnualPct
      : null;
  const uncFactor = halfWidth === null ? 1 : Math.min(SIZING_V2_UNCERTAINTY_MAX, Math.max(SIZING_V2_UNCERTAINTY_MIN, SIZING_V2_REF_HALF_WIDTH / halfWidth));
  factors.push(
    halfWidth === null
      ? `Uncertainty: no band width stored → ×1.0 (the neutral default, never a guess)`
      : `Uncertainty: band ±${round1(halfWidth)}%/yr → ${SIZING_V2_REF_HALF_WIDTH}/${round1(halfWidth)} = ×${Math.round(uncFactor * 100) / 100} (clamped [${SIZING_V2_UNCERTAINTY_MIN}, ${SIZING_V2_UNCERTAINTY_MAX}] — a wider honest band earns a smaller position)`
  );

  const tier = input.liquidityTier ?? null;
  const tierFactor = tier === "micro" || tier === "illiquid" ? SIZING_V2_THIN_TIER_FACTOR : 1;
  if (tierFactor !== 1) {
    factors.push(`Liquidity: ${tier} tier → ×${SIZING_V2_THIN_TIER_FACTOR} (a position you cannot exit at will is not a full-size position)`);
  }

  const betaRaw = input.beta ?? null;
  const beta = betaRaw !== null && Number.isFinite(betaRaw) ? Math.max(SIZING_BETA_MIN, Math.min(SIZING_BETA_MAX, betaRaw)) : null;
  const betaDivisor = beta !== null ? Math.max(1, beta) : 1;
  if (beta !== null) {
    const pairs =
      input.betaSampleSize != null && Number.isFinite(input.betaSampleSize) && (input.betaSampleSize as number) > 0
        ? Math.floor(input.betaSampleSize as number)
        : null;
    factors.push(
      `Beta (Kalman${pairs !== null ? `, ${pairs} aligned pairs` : ""}): ${beta.toFixed(2)}${betaRaw !== null && beta !== betaRaw ? ` (banded from ${betaRaw.toFixed(2)})` : ""} → ÷${betaDivisor.toFixed(2)} (a high-beta name swings the portfolio harder per rupee; a low-beta name earns the FULL base, never more)`,
    );
  }

  const base = (SIZING_V2_BASE_PCT * convFactor * uncFactor * tierFactor) / betaDivisor;
  let minPct = Math.max(SIZING_V2_BAND_MIN_PCT, round1(base * 0.7));
  const maxPct = Math.min(SIZING_V2_BAND_MAX_PCT, round1(base * 1.3));
  if (minPct > maxPct) minPct = maxPct;
  if (round1(base * 0.7) < SIZING_V2_BAND_MIN_PCT) {
    factors.push(`Band floor: the computed lower edge ${round1(base * 0.7)}% is lifted to the ${SIZING_V2_BAND_MIN_PCT}% minimum position size`);
  }
  if (round1(base * 1.3) > SIZING_V2_BAND_MAX_PCT) {
    factors.push(`Band cap: the computed upper edge ${round1(base * 1.3)}% is cut to the ${SIZING_V2_BAND_MAX_PCT}% single-position ceiling`);
  }
  if (input.confidence != null) {
    factors.push(`Prediction confidence ${input.confidence} — informational (conviction is the masters' measured consensus, not the engine's driver-count tier)`);
  }

  return { minPct, maxPct, basePct: round1(base), factors };
}

export const PORTFOLIO_OVERLAP_THRESHOLD_PCT = 40;

export interface OverlapHoldingRow {
  ticker: string;
  sector: string | null;
  weightPct: number;
}

export interface PortfolioOverlap {

  topSectors: { sector: string; weightPct: number }[];

  combinedTop3Pct: number;

  thresholdPct: number;

  exceeded: boolean;

  message: string;
}

export function portfolioOverlapWarning(rows: OverlapHoldingRow[]): PortfolioOverlap | null {
  const usable = (Array.isArray(rows) ? rows : []).filter(
    (r) => r != null && typeof r.sector === "string" && r.sector.trim().length > 0 && Number.isFinite(r.weightPct) && r.weightPct > 0,
  );
  if (usable.length === 0) return null;
  const bySector = new Map<string, { label: string; weight: number }>();
  for (const r of usable) {
    const sector = typeof r.sector === "string" ? r.sector.trim() : "";
    if (sector.length === 0) continue;
    const key = sector.toLowerCase();
    const cur = bySector.get(key) ?? { label: sector, weight: 0 };
    cur.weight += r.weightPct;
    bySector.set(key, cur);
  }
  const topSectors = [...bySector.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((s) => ({ sector: s.label, weightPct: round1(s.weight) }));
  const combined = round1(topSectors.reduce((s, x) => s + x.weightPct, 0));
  const exceeded = combined > PORTFOLIO_OVERLAP_THRESHOLD_PCT;
  return {
    topSectors,
    combinedTop3Pct: combined,
    thresholdPct: PORTFOLIO_OVERLAP_THRESHOLD_PCT,
    exceeded,
    message: exceeded
      ? `Top-3 sector concentration ${combined}% (${topSectors.map((s) => `${s.sector} ${s.weightPct}%`).join(" · ")}) — above the ${PORTFOLIO_OVERLAP_THRESHOLD_PCT}% line: one sector shock moves most of this portfolio. Any new position in these sectors adds to the pile.`
      : `Top-3 sector concentration ${combined}% — under the ${PORTFOLIO_OVERLAP_THRESHOLD_PCT}% line (${topSectors.map((s) => `${s.sector} ${s.weightPct}%`).join(" · ")}).`,
  };
}
