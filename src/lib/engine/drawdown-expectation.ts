import { median, percentile, roundTo } from "./math";

import { fitGpdTail } from "./evt-tails";

export interface DrawdownExpectationInput {

  cohortDrawdownsPct: number[];

  currentPrice: number | null;

  bearBandPct: number | null;
}

export interface DrawdownExpectationResult {

  n: number;

  medianMaxDrawdownPct: number;

  p90MaxDrawdownPct: number;

  p90Method: "gpd-tail" | "empirical";

  thesisBreakPrice: number | null;

  note: string;
}

export const DRAWDOWN_MIN_COHORT = 3;

export function computeDrawdownExpectation(input: DrawdownExpectationInput): DrawdownExpectationResult | null {
  const raw = Array.isArray(input.cohortDrawdownsPct) ? input.cohortDrawdownsPct : [];

  const dd = raw.filter((v) => Number.isFinite(v) && v >= 0);
  const price = input.currentPrice != null && Number.isFinite(input.currentPrice) && input.currentPrice > 0 ? input.currentPrice : null;
  const bearBandPct = input.bearBandPct != null && Number.isFinite(input.bearBandPct) && input.bearBandPct >= 0 ? input.bearBandPct : null;

  if (dd.length < DRAWDOWN_MIN_COHORT || price === null) return null;

  const medianDd = median(dd);
  const p90Empirical = percentile(dd, 90);
  if (medianDd === null || p90Empirical === null) return null;

  const gpdThresholdPct = percentile(dd, 75);
  let p90Dd = p90Empirical;
  let p90Method: "gpd-tail" | "empirical" = "empirical";
  let gpdNote = "";
  if (
    gpdThresholdPct !== null &&
    gpdThresholdPct > 0 &&
    gpdThresholdPct <= 50
  ) {
    const gpd = fitGpdTail(
      dd.map((x) => -x),
      gpdThresholdPct,
    );
    if (gpd !== null) {
      const gpdP90 = -gpd.tailP90Pct;
      if (gpdP90 >= gpdThresholdPct) {
        p90Dd = gpdP90;
        p90Method = "gpd-tail";
        gpdNote =
          ` The worst-decile figure is the GPD tail fit over the ${gpd.nExceedances} drawdowns above the cohort's own 75th-percentile threshold (${roundTo(gpdThresholdPct, 1)}%) — extreme-value theory prices the fall the sample itself has not yet shown; the raw sample's own worst-decile order statistic would read ${roundTo(p90Empirical, 1)}%.`;
      }
    }
  }

  const thesisBreakPrice = bearBandPct !== null ? roundTo(price * (1 - bearBandPct / 100), 2) : null;

  const medianTxt = `${roundTo(medianDd, 1)}%`;
  const p90Txt = `${roundTo(p90Dd, 1)}%`;
  const note =
    `The ${dd.length} closest historical matches sat through a median ${medianTxt} max drawdown over their own forward windows (the worst decile: ${p90Txt}) — ` +
    `the price of earning the analogue outcome is surviving a fall like that.` +
    gpdNote +
    (thesisBreakPrice !== null
      ? ` The thesis-break price ₹${thesisBreakPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} is a MODEL floor — where the engine's own bear case (−${roundTo(bearBandPct as number, 1)}%) lands, not a promise of a bottom.`
      : " No stored bear band yet — the thesis-break price appears once a 12-month prediction is saved.");

  return {
    n: dd.length,
    medianMaxDrawdownPct: roundTo(medianDd, 1) as number,
    p90MaxDrawdownPct: roundTo(p90Dd, 1) as number,
    p90Method,
    thesisBreakPrice,
    note,
  };
}
