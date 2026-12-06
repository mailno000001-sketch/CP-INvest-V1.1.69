import { inverseNormalCdf, normalCdf } from "./skill-score";

export const EULER_MASCHERONI = 0.5772156649015329;

export const DSR_MIN_TRIALS = 2;

export const DSR_MIN_OBS = 12;

export const DSR_SIGNIFICANCE = 0.95;

export const HANDSET_CONSTANT_TRIALS = 24;

export interface DeflatedSharpeInput {

  sharpe: number;

  nObs: number;

  skew?: number | null;

  excessKurtosis?: number | null;

  nTrials: number;

  trialSharpeStdev?: number | null;
}

export interface DeflatedSharpeResult {

  nTrials: number;

  expectedMaxSharpe: number;

  srThreshold: number;

  dsrPValue: number;

  verdict: "SIGNIFICANT" | "NOT_SIGNIFICANT" | "INSUFFICIENT";

  note: string;
}

export function deflatedSharpe(input: DeflatedSharpeInput): DeflatedSharpeResult | null {
  if (input == null || typeof input !== "object") return null;

  const sharpe = input.sharpe;
  const nObs = input.nObs;
  const nTrials = input.nTrials;
  if (typeof sharpe !== "number" || !Number.isFinite(sharpe)) return null;
  if (typeof nObs !== "number" || !Number.isFinite(nObs) || !Number.isInteger(nObs) || nObs < 1) return null;
  if (typeof nTrials !== "number" || !Number.isFinite(nTrials) || !Number.isInteger(nTrials) || nTrials < 1) return null;

  const rawSkew = input.skew ?? null;
  if (rawSkew !== null && (typeof rawSkew !== "number" || !Number.isFinite(rawSkew))) return null;
  const rawKurt = input.excessKurtosis ?? null;
  if (rawKurt !== null && (typeof rawKurt !== "number" || !Number.isFinite(rawKurt))) return null;
  const rawTss = input.trialSharpeStdev ?? null;
  if (rawTss !== null && (typeof rawTss !== "number" || !Number.isFinite(rawTss) || rawTss < 0)) return null;

  if (nTrials < DSR_MIN_TRIALS || nObs < DSR_MIN_OBS) {
    const why: string[] = [];
    if (nTrials < DSR_MIN_TRIALS) {
      why.push(
        `nTrials=${nTrials} is below DSR_MIN_TRIALS=${DSR_MIN_TRIALS} — deflation needs at least a choice: at N=1 the expected-max location term Φ⁻¹(1−1/1)=Φ⁻¹(0) diverges, so the best of ONE trial has no luck bar`,
      );
    }
    if (nObs < DSR_MIN_OBS) {
      why.push(
        `nObs=${nObs} is below DSR_MIN_OBS=${DSR_MIN_OBS} — SR standardization below a year of monthly observations is noise`,
      );
    }
    return {
      nTrials,
      expectedMaxSharpe: Number.NaN,
      srThreshold: Number.NaN,
      dsrPValue: Number.NaN,
      verdict: "INSUFFICIENT",
      note: `INSUFFICIENT — ${why.join("; ")}. No DSR computed (numeric fields are NaN by contract; the verdict and this note carry the reason).`,
    };
  }

  const g3 = rawSkew ?? 0;
  const kappa = rawKurt ?? 0;

  const denomSq = 1 - g3 * sharpe + ((kappa + 2) / 4) * sharpe * sharpe;
  if (!(denomSq > 0)) return null;
  const sigmaSr = Math.sqrt(denomSq / (nObs - 1));

  const vSr = rawTss !== null ? rawTss * rawTss : sigmaSr * sigmaSr;
  const expectedMaxSharpe =
    Math.sqrt(vSr) *
    ((1 - EULER_MASCHERONI) * inverseNormalCdf(1 - 1 / nTrials) +
      EULER_MASCHERONI * inverseNormalCdf(1 - 1 / (nTrials * Math.E)));

  const dsrSurvival = normalCdf((sharpe - expectedMaxSharpe) / sigmaSr);
  const dsrPValue = 1 - dsrSurvival;

  const srThreshold = expectedMaxSharpe + inverseNormalCdf(DSR_SIGNIFICANCE) * sigmaSr;
  const verdict: DeflatedSharpeResult["verdict"] = dsrSurvival >= DSR_SIGNIFICANCE ? "SIGNIFICANT" : "NOT_SIGNIFICANT";

  const classic = g3 === 0 && kappa === 0;
  const vPart =
    rawTss !== null
      ? `V[SR] from the supplied cross-trial stdev ${rawTss.toFixed(4)} (same basis as the SR)`
      : `V[SR] from the stated conservative fallback σ²(SR) = ${vSr.toFixed(4)} (cross-trial dispersion not supplied — trial SRs assumed to disperse at least as widely as one strategy's sampling noise)`;
  const note =
    `Deflated Sharpe, SURVIVAL convention (Bailey & López de Prado 2014): DSR = Φ((SR − E[max SR])/σ(SR)) = ${dsrSurvival.toFixed(4)}, ` +
    `so P(observed SR is luck) = 1 − DSR = ${dsrPValue.toFixed(4)}. ` +
    `Inputs used: SR ${sharpe.toFixed(4)} over ${nObs} obs; skew ${g3.toFixed(4)}${rawSkew === null ? " (default)" : ""}, ` +
    `excess kurtosis ${kappa.toFixed(4)}${rawKurt === null ? " (default)" : ""} → σ(SR) = ${sigmaSr.toFixed(4)}` +
    (classic
      ? " (γ₃=κ=0 → √((1+SR²/2)/(n−1)) — the Mertens 2002 small-sample correction, the paper's (γ₄−1)/4 convention)"
      : " (non-normality terms 1 − γ₃·SR + ((κ+2)/4)·SR²)") +
    `; nTrials = ${nTrials}, ${vPart} → E[max SR] = ${expectedMaxSharpe.toFixed(4)}; ` +
    `the 95% bar (E[max] + Φ⁻¹(0.95)·σ(SR)) = ${srThreshold.toFixed(4)} — the observed SR must clear it for SIGNIFICANT. ` +
    `Verdict: ${verdict} (DSR ${dsrSurvival >= DSR_SIGNIFICANCE ? "≥" : "<"} ${DSR_SIGNIFICANCE}).`;

  return { nTrials, expectedMaxSharpe, srThreshold, dsrPValue, verdict, note };
}
