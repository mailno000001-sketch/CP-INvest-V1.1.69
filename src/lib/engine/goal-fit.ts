export const GOAL_FIT_BAND_PP = 4;

export const ADV_POSITION_SHARE_PCT = 5;

export const ADV_LOOKBACK_DAYS = 30;

export const ADV_OK_MONTHS = 12;

export const SANKALP_LTCG_PCT = 12.5;

export interface StoredMcDistribution {
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProbPct: number | null;
  prob15Pct: number | null;
  prob25Pct: number | null;
  prob43Pct: number | null;
  horizonMonths: number;
}

export interface SurvivorPoint {
  x: number;
  p: number;
}

export type PaceBandVerdict = "WELL_BELOW" | "BELOW" | "IN_BAND" | "ABOVE" | "WELL_ABOVE";

export type AdvCapacityFlag = "OK" | "TIGHT" | "ILLIQUID" | "UNKNOWN";

export interface AdvCapacityResult {

  advRupees: number | null;

  maxPositionRupees: number | null;

  sipMonthsAbsorbable: number | null;
  flag: AdvCapacityFlag;
  note: string;
}

export interface GoalFitStockResult {

  usable: boolean;
  reason: string | null;

  probPacePct: number | null;

  probPaceMethod: string | null;

  paceBand: PaceBandVerdict | null;
  inPaceBand: boolean | null;

  paceEstimatePct: number | null;

  paceEstimateBasis: string | null;

  varianceDragPct: number | null;

  lossProbPct: number | null;

  afterTaxAnnualPct: number | null;

  capacity: AdvCapacityResult;
  notes: string[];
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function survivorPoints(mc: StoredMcDistribution): SurvivorPoint[] {
  const raw: { x: number; p: number; quantile: boolean }[] = [];
  if (finite(mc.lossProbPct)) raw.push({ x: 0, p: 100 - mc.lossProbPct, quantile: false });
  if (finite(mc.prob15Pct)) raw.push({ x: 15, p: mc.prob15Pct, quantile: false });
  if (finite(mc.prob25Pct)) raw.push({ x: 25, p: mc.prob25Pct, quantile: false });
  if (finite(mc.prob43Pct)) raw.push({ x: 43, p: mc.prob43Pct, quantile: false });
  if (finite(mc.p10AnnualPct)) raw.push({ x: mc.p10AnnualPct, p: 90, quantile: true });
  if (finite(mc.p50AnnualPct)) raw.push({ x: mc.p50AnnualPct, p: 50, quantile: true });
  if (finite(mc.p90AnnualPct)) raw.push({ x: mc.p90AnnualPct, p: 10, quantile: true });
  raw.sort((a, b) => (a.x - b.x) || (a.quantile === b.quantile ? 0 : a.quantile ? -1 : 1));
  const out: SurvivorPoint[] = [];
  for (const pt of raw) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - pt.x) < 0.05) continue;
    out.push({ x: pt.x, p: pt.p });
  }
  let run = Infinity;
  for (const pt of out) {
    run = Math.min(run, pt.p);
    pt.p = run;
  }
  return out;
}

export function probAtOrAbovePct(
  mc: StoredMcDistribution,
  pacePct: number,
): { pct: number; interpolated: boolean } | null {
  const pts = survivorPoints(mc);
  if (pts.length < 2) return null;
  const x = pacePct;
  if (x <= pts[0]!.x) {

    const p0 = pts[0]!;
    const p1 = pts[1]!;
    const slope = (p1.p - p0.p) / (p1.x - p0.x);
    return { pct: clampPct(p0.p + (x - p0.x) * slope), interpolated: x < pts[0]!.x };
  }
  const last = pts[pts.length - 1]!;
  if (x >= last.x) {
    const prev = pts[pts.length - 2]!;
    const slope = (last.p - prev.p) / (last.x - prev.x);
    return { pct: clampPct(last.p + (x - last.x) * slope), interpolated: x > last.x };
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (x >= a.x && x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return { pct: clampPct(a.p + t * (b.p - a.p)), interpolated: false };
    }
  }
  return null;
}

function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(100, Math.max(0, v));
}

export function paceBandFor(pacePct: number, requiredPacePct: number): PaceBandVerdict {
  const d = pacePct - requiredPacePct;
  const b = GOAL_FIT_BAND_PP;
  if (d < -2 * b) return "WELL_BELOW";
  if (d < -b) return "BELOW";
  if (d <= b) return "IN_BAND";
  if (d <= 2 * b) return "ABOVE";
  return "WELL_ABOVE";
}

export function geometricOverlay(mc: StoredMcDistribution): {
  geometricAnnualPct: number | null;
  varianceDragPct: number | null;
} {
  const g = finite(mc.p50AnnualPct) ? mc.p50AnnualPct : null;
  const drag = g !== null && finite(mc.baseAnnualPct) ? mc.baseAnnualPct - g : null;
  return { geometricAnnualPct: g, varianceDragPct: drag };
}

export function afterTaxCagrPct(
  preTaxAnnualPct: number,
  years: number,
  ltcgPct: number = SANKALP_LTCG_PCT,
): number | null {
  if (!finite(preTaxAnnualPct) || !finite(years) || !finite(ltcgPct)) return null;
  if (!Number.isInteger(years) || years < 1) return null;
  const gross = Math.pow(1 + preTaxAnnualPct / 100, years);
  const gain = gross - 1;
  const tax = Math.max(0, gain) * (ltcgPct / 100);
  const net = gross - tax;
  if (!(net > 0)) return null;
  return (Math.pow(net, 1 / years) - 1) * 100;
}

export function advCapacity(input: {
  avgVolumeShares: number | null;
  price: number | null;
  monthlySip: number | null;
}): AdvCapacityResult {
  const { avgVolumeShares, price, monthlySip } = input;
  if (avgVolumeShares === null || price === null || price <= 0) {
    return {
      advRupees: null,
      maxPositionRupees: null,
      sipMonthsAbsorbable: null,
      flag: "UNKNOWN",
      note: "no stored volume/price history — capacity unsaid rather than guessed",
    };
  }
  const advRupees = avgVolumeShares * price;
  const maxPositionRupees = (advRupees * ADV_POSITION_SHARE_PCT) / 100;
  if (monthlySip === null || monthlySip <= 0) {
    return {
      advRupees,
      maxPositionRupees,
      sipMonthsAbsorbable: null,
      flag: "UNKNOWN",
      note: "no active SIP in the goal profile — the ₹ cap is shown, months unsaid",
    };
  }
  const months = maxPositionRupees / monthlySip;
  const flag: AdvCapacityFlag = months < 1 ? "ILLIQUID" : months < ADV_OK_MONTHS ? "TIGHT" : "OK";
  const note =
    flag === "OK"
      ? `one day's ADV absorbs ${fmt(months)} months of the SIP within the ${ADV_POSITION_SHARE_PCT}% cap`
      : flag === "TIGHT"
        ? `one day's ADV absorbs only ${fmt(months)} months of the SIP within the ${ADV_POSITION_SHARE_PCT}% cap — deploy over several days`
        : `one month's SIP alone would exceed the ${ADV_POSITION_SHARE_PCT}% ADV cap — this size cannot enter honestly in a day`;
  return { advRupees, maxPositionRupees, sipMonthsAbsorbable: months, flag, note };
}

function fmt(v: number): string {
  return v >= 100 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(1);
}

export function multiYearPaceBand(input: {
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  years: number;
}): { p10LongAnnualPct: number | null; p50AnnualPct: number | null; p90LongAnnualPct: number | null; scale: number; note: string } | null {
  const t = typeof input?.years === "number" && Number.isFinite(input.years) && input.years >= 1 ? input.years : null;
  if (t === null) return null;
  const p50 = input?.p50AnnualPct != null && Number.isFinite(input.p50AnnualPct) ? input.p50AnnualPct : null;
  if (p50 === null) return null;
  const scale = 1 / Math.sqrt(t);
  const shrinkToward = (edge: number | null): number | null =>
    edge != null && Number.isFinite(edge) ? p50 + (edge - p50) * scale : null;
  return {
    p10LongAnnualPct: shrinkToward(input?.p10AnnualPct ?? null),
    p50AnnualPct: p50,
    p90LongAnnualPct: shrinkToward(input?.p90AnnualPct ?? null),
    scale: Math.round(scale * 1000) / 1000,
    note: `the stored ${Math.round(t)}-year-horizon read: the 12-month percentiles scaled by 1/√${Math.round(t)} ≈ ${(Math.round(scale * 1000) / 10) / 10 ? (Math.round(scale * 100) / 100).toFixed(2) : ""} — the annualized dispersion tightens with the horizon while the geometric median stands; the i.i.d. assumption is the CONSERVATIVE form (real decade-scale regimes widen the band — a 12-month sample cannot see them; the residual uncertainty is named, never hidden)`,
  };
}

export function goalFitForStock(input: {
  mc: StoredMcDistribution | null;
  requiredPacePct: number | null;
  monthlySip: number | null;
  avgVolumeShares: number | null;
  price: number | null;

  holdingYears: number | null;

  applyHorizonScale?: boolean;
}): GoalFitStockResult {
  const { mc, requiredPacePct, monthlySip, avgVolumeShares, price, holdingYears } = input;
  const capacity = advCapacity({ avgVolumeShares, price, monthlySip });
  if (mc === null) {
    return {
      usable: false,
      reason:
        "no stored Monte-Carlo distribution for this name — the daily MC pass (FETCH ALL's engine stage) covers watchlist, holdings and researched names; until then the fit stays unsaid",
      probPacePct: null,
      probPaceMethod: null,
      paceBand: null,
      inPaceBand: null,
      paceEstimatePct: null,
      paceEstimateBasis: null,
      varianceDragPct: null,
      lossProbPct: null,
      afterTaxAnnualPct: null,
      capacity,
      notes: ["GoalFit needs the stored distribution — nothing is interpolated from fundamentals."],
    };
  }
  if (requiredPacePct === null || !finite(requiredPacePct)) {
    return {
      usable: false,
      reason: "the goal's required pace is not computable right now (profile incomplete or corpus unvalued) — the band is unsaid",
      probPacePct: null,
      probPaceMethod: null,
      paceBand: null,
      inPaceBand: null,
      paceEstimatePct: null,
      paceEstimateBasis: null,
      varianceDragPct: null,
      lossProbPct: finite(mc.lossProbPct) ? mc.lossProbPct : null,
      afterTaxAnnualPct: null,
      capacity,
      notes: ["P(pace) needs the goal's required pace — the Sankalp view computes it from the live profile."],
    };
  }

  const horizonScale =
    input.applyHorizonScale === true && holdingYears !== null && Number.isFinite(holdingYears) && holdingYears > 1
      ? multiYearPaceBand({
          p10AnnualPct: finite(mc.p10AnnualPct) ? mc.p10AnnualPct : null,
          p50AnnualPct: finite(mc.p50AnnualPct) ? mc.p50AnnualPct : null,
          p90AnnualPct: finite(mc.p90AnnualPct) ? mc.p90AnnualPct : null,
          years: holdingYears,
        })
      : null;
  const mcForProb: StoredMcDistribution =
    horizonScale !== null && horizonScale.p10LongAnnualPct !== null && horizonScale.p90LongAnnualPct !== null
      ? { ...mc, p10AnnualPct: horizonScale.p10LongAnnualPct, p90AnnualPct: horizonScale.p90LongAnnualPct }
      : mc;
  const prob = probAtOrAbovePct(mcForProb, requiredPacePct);
  const { geometricAnnualPct, varianceDragPct } = geometricOverlay(mc);
  const paceEstimatePct = geometricAnnualPct ?? (finite(mc.baseAnnualPct) ? mc.baseAnnualPct : null);
  const paceEstimateBasis = geometricAnnualPct !== null ? "geometric (p50)" : finite(mc.baseAnnualPct) ? "base drift" : null;
  const paceBand = paceEstimatePct !== null ? paceBandFor(paceEstimatePct, requiredPacePct) : null;
  const afterTaxAnnualPct =
    paceEstimatePct !== null && holdingYears !== null && Number.isInteger(holdingYears) && holdingYears >= 1
      ? afterTaxCagrPct(paceEstimatePct, holdingYears)
      : null;
  const notes: string[] = [
    `P(pace) = probability the stored ${mc.horizonMonths}-month distribution compounds ≥ ${requiredPacePct.toFixed(2)}%/yr — the goal's required pace.`,
  ];
  if (horizonScale !== null) {
    notes.push(
      `HORIZON FIX (plan 5.10): the 12-month percentiles were scaled by 1/√${holdingYears} ≈ ${horizonScale.scale.toFixed(3)} toward the geometric median before this read — a 12-month simulation is not a ${Math.round(holdingYears as number)}-year pace; the i.i.d. scaling is the CONSERVATIVE form (decade-scale regimes the 12-month sample cannot see would widen the band).`,
    );
  }
  if (varianceDragPct !== null) {
    notes.push(
      `Variance drain: the arithmetic drift ${finite(mc.baseAnnualPct) ? mc.baseAnnualPct.toFixed(1) : "n/a"}%/yr compounds like ${geometricAnnualPct!.toFixed(1)}%/yr (drag ${varianceDragPct.toFixed(1)}pp) — the geometric view, Law 1.`,
    );
  }
  if (afterTaxAnnualPct !== null) {
    notes.push(
      `After-tax ${afterTaxAnnualPct.toFixed(2)}%/yr = the compound pace after ${SANKALP_LTCG_PCT}% LTCG on gains at exit (no ₹1.25L exemption assumed — conservative; W4.6 versions the tax table).`,
    );
  }
  notes.push(`Capacity: ${capacity.note}.`);
  return {
    usable: true,
    reason: null,
    probPacePct: prob !== null ? Math.round(prob.pct * 10) / 10 : null,
    probPaceMethod: prob !== null ? (prob.interpolated ? "survivor-extrap" : "survivor-interp") : null,
    paceBand,
    inPaceBand: paceBand === "IN_BAND",
    paceEstimatePct,
    paceEstimateBasis,
    varianceDragPct,
    lossProbPct: finite(mc.lossProbPct) ? mc.lossProbPct : null,
    afterTaxAnnualPct,
    capacity,
    notes,
  };
}

import { selfCheckRow } from "./goal-math";

export type GoalFitSelfCheck = ReturnType<typeof selfCheckRow>;

const gfCheck = selfCheckRow;

export function goalFitSelfTest(): { checks: GoalFitSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalFitSelfCheck[] = [];

  const mc: StoredMcDistribution = {
    baseAnnualPct: 20,
    p10AnnualPct: -5,
    p50AnnualPct: 12,
    p90AnnualPct: 48,
    lossProbPct: 40,
    prob15Pct: 44,
    prob25Pct: 26,
    prob43Pct: 9,
    horizonMonths: 12,
  };

  const pts = survivorPoints(mc);
  checks.push(gfCheck("survivor-count", "thresholds + percentiles, sorted", "7 stored points", 7, pts.length, 0.001));
  checks.push(gfCheck("survivor-p0", "P(≥p10) = 90", "p10 = −5", 90, pts[0]?.p ?? null, 0.001));
  checks.push(gfCheck("survivor-p50-point", "P(≥p50) = 50", "p50 = 12", 50, pts.find((p) => p.x === 12)?.p ?? null, 0.001));
  checks.push(gfCheck("survivor-monotone-repair", "a survivor curve never rises (running min)", "(48, 10) repaired to 9", 9, pts[pts.length - 1]?.p ?? null, 0.001));

  checks.push(gfCheck("probAtOrAbove-20", "linear interpolation between stored points", "pace 20", 35, probAtOrAbovePct(mc, 20)?.pct ?? null, 0.001));
  checks.push(gfCheck("probAtOrAbove-12", "a stored point returns its own p", "pace 12 (the p50)", 50, probAtOrAbovePct(mc, 12)?.pct ?? null, 0.001));

  checks.push(gfCheck("probAtOrAbove-50-extrap", "edge extrapolation on the last segment, clamped", "pace 50 (beyond p90 48)", 9, probAtOrAbovePct(mc, 50)?.pct ?? null, 0.001));
  checks.push(gfCheck("probAtOrAbove-50-flagged", "interpolated=false only inside the support", "pace 50", 1, probAtOrAbovePct(mc, 50)?.interpolated === true ? 1 : 0, 0.001));

  checks.push(gfCheck("probAtOrAbove-minus10-clamped", "left extrapolation clamped to [0,100]", "pace −10", 100, probAtOrAbovePct(mc, -10)?.pct ?? null, 0.001));

  const lone = { ...mc, p10AnnualPct: null, p50AnnualPct: null, p90AnnualPct: null, lossProbPct: null, prob25Pct: null, prob43Pct: null };
  checks.push(gfCheck("probAtOrAbove-single-point-null", "< 2 stored points ⇒ null", "only prob15 stored", null, probAtOrAbovePct(lone, 20)?.pct ?? null));

  checks.push(gfCheck("band-well-below", "d < −8", "pace 12 vs req 21.26", 1, paceBandFor(12, 21.26) === "WELL_BELOW" ? 1 : 0, 0.001));
  checks.push(gfCheck("band-below", "−8 ≤ d < −4", "pace 15", 1, paceBandFor(15, 21.26) === "BELOW" ? 1 : 0, 0.001));
  checks.push(gfCheck("band-in-lower-edge", "boundary inclusive to the inner rung", "pace 17.26 (= req − 4)", 1, paceBandFor(17.26, 21.26) === "IN_BAND" ? 1 : 0, 0.001));
  checks.push(gfCheck("band-in-upper-edge", "boundary inclusive to the inner rung", "pace 25.26 (= req + 4)", 1, paceBandFor(25.26, 21.26) === "IN_BAND" ? 1 : 0, 0.001));
  checks.push(gfCheck("band-above", "r+4 < d ≤ r+8", "pace 27", 1, paceBandFor(27, 21.26) === "ABOVE" ? 1 : 0, 0.001));
  checks.push(gfCheck("band-well-above", "d > r+8", "pace 32", 1, paceBandFor(32, 21.26) === "WELL_ABOVE" ? 1 : 0, 0.001));

  checks.push(gfCheck("geometric-p50", "geometric = the median compound pace", "p50 = 12", 12, geometricOverlay(mc).geometricAnnualPct, 0.001));
  checks.push(gfCheck("variance-drag", "drag = base − p50", "20 − 12", 8, geometricOverlay(mc).varianceDragPct, 0.001));
  checks.push(gfCheck("geometric-null-honest", "no p50 ⇒ null", "p50 absent", null, geometricOverlay({ ...mc, p50AnnualPct: null }).geometricAnnualPct));

  checks.push(gfCheck("afterTax-20-1y", "(gross − 12.5%×gains)^(1/n) − 1", "20%/1y", 17.5, afterTaxCagrPct(20, 1), 0.01));

  checks.push(gfCheck("afterTax-20-40y", "same", "20%/40y", 19.6, afterTaxCagrPct(20, 40), 0.01));

  checks.push(gfCheck("afterTax-12-40y", "same", "12%/40y", 11.63, afterTaxCagrPct(12, 40), 0.01));

  checks.push(gfCheck("afterTax-loss-no-setoff", "tax only on positive gains", "−10%/5y", -10, afterTaxCagrPct(-10, 5), 0.01));
  checks.push(gfCheck("afterTax-zero-tax", "ltcg 0% ⇒ pre-tax", "20%/40y @ 0% tax", 20, afterTaxCagrPct(20, 40, 0), 0.01));
  checks.push(gfCheck("afterTax-refuses-n<1", "LTCG needs a 12-month holding", "n = 0", null, afterTaxCagrPct(20, 0)));

  const okCap = advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 10_000 });
  checks.push(gfCheck("adv-cap-rupees", "avgVolume × price", "1M × ₹500", 2.5e7, okCap.maxPositionRupees, 1));
  checks.push(gfCheck("adv-cap-months", "cap ÷ SIP", "₹2.5cr ÷ ₹10k", 2500, okCap.sipMonthsAbsorbable, 0.001));
  checks.push(gfCheck("adv-cap-ok", "≥ 12 months ⇒ OK", "2500 months", 1, okCap.flag === "OK" ? 1 : 0, 0.001));

  checks.push(gfCheck("adv-cap-tight", "1 ≤ months < 12 ⇒ TIGHT", "6 months", 1, advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 4_166_666.6667 }).flag === "TIGHT" ? 1 : 0, 0.001));

  checks.push(gfCheck("adv-cap-illiquid", "months < 1 ⇒ ILLIQUID", "0.83 months", 1, advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 3e7 }).flag === "ILLIQUID" ? 1 : 0, 0.001));
  checks.push(gfCheck("adv-cap-unknown", "no volume history ⇒ UNKNOWN", "volume null", 1, advCapacity({ avgVolumeShares: null, price: 500, monthlySip: 10_000 }).flag === "UNKNOWN" ? 1 : 0, 0.001));

  const fit = goalFitForStock({ mc, requiredPacePct: 21.26, monthlySip: 10_000, avgVolumeShares: 1_000_000, price: 500, holdingYears: 40 });
  checks.push(gfCheck("fit-usable", "stored MC + required pace ⇒ usable", "the fixture", 1, fit.usable ? 1 : 0, 0.001));

  checks.push(gfCheck("fit-prob-pace", "the survivor interpolation at the required pace", "req 21.26", 32.7, fit.probPacePct, 0.05));

  checks.push(gfCheck("fit-band", "the p50 pace vs required ± 4pp", "12 vs 21.26", 1, fit.paceBand === "WELL_BELOW" ? 1 : 0, 0.001));

  checks.push(gfCheck("fit-after-tax", "afterTaxCagrPct(geometric, holding)", "12%/40y", 11.63, fit.afterTaxAnnualPct, 0.05));

  checks.push(gfCheck("fit-no-mc-abstains", "no stored distribution ⇒ unusable", "mc null", 0, goalFitForStock({ mc: null, requiredPacePct: 21.26, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 40 }).usable ? 1 : 0, 0.001));
  checks.push(gfCheck("fit-no-pace-abstains", "no required pace ⇒ unusable", "pace null", 0, goalFitForStock({ mc, requiredPacePct: null, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 40 }).usable ? 1 : 0, 0.001));

  const passed = checks.filter((c) => c.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
