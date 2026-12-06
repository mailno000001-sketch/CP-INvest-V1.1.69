import { roundTo } from "./math";
import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export const SUE_RANGE_SIGMA_MIN_ANALYSTS = 3;

export const SUE_SIGMA_FLOOR = 1e-9;

export interface EarningsSurpriseInput {

  actualEps: number | null;

  consensusEps: number | null;

  consensusTargetMean?: number | null;

  consensusTargetHigh?: number | null;

  consensusTargetLow?: number | null;

  numAnalysts?: number | null;

  trailingSurpriseSigma?: number | null;
}

export interface EarningsSurpriseReading {

  surpriseEps: number;

  surprisePct: number | null;

  sueZ: number | null;

  dispersionPct: number | null;

  provenanceNote: string;
}

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || Number.isNaN(x) || !Number.isFinite(x) ? null : x;
}

export function computeEarningsSurprise(input: EarningsSurpriseInput): EarningsSurpriseReading | null {
  if (input == null || typeof input !== "object") return null;
  const actual = finiteOrNull(input.actualEps);
  const consensus = finiteOrNull(input.consensusEps);
  if (actual === null || consensus === null) return null;

  const surpriseEps = roundTo(actual - consensus, 3);
  if (surpriseEps === null) return null;

  const surprisePct =
    Math.abs(consensus) >= SUE_SIGMA_FLOOR
      ? roundTo((surpriseEps / Math.abs(consensus)) * 100, 2)
      : null;

  const high = finiteOrNull(input.consensusTargetHigh);
  const low = finiteOrNull(input.consensusTargetLow);
  const mean = finiteOrNull(input.consensusTargetMean);
  const n = finiteOrNull(input.numAnalysts);
  const nAnalysts = n !== null ? Math.round(n) : null;
  const covered = nAnalysts !== null && nAnalysts >= SUE_RANGE_SIGMA_MIN_ANALYSTS;

  const dispersionPct =
    high !== null && low !== null && mean !== null && Math.abs(mean) >= SUE_SIGMA_FLOOR && covered
      ? roundTo(((high - low) / mean) * 100, 2)
      : null;

  const rangeSigmaUsable =
    high !== null && low !== null && mean !== null && Math.abs(mean) >= SUE_SIGMA_FLOOR && covered;
  const rangeSigma = rangeSigmaUsable ? (high! - low!) / 4 : null;
  const rangeSigmaOk = rangeSigma !== null && rangeSigma > SUE_SIGMA_FLOOR;
  const trailing = finiteOrNull(input.trailingSurpriseSigma);
  const trailingOk = trailing !== null && trailing > SUE_SIGMA_FLOOR;

  let sueZ: number | null = null;
  let sigmaNote: string;
  if (rangeSigmaOk) {
    sueZ = surpriseEps / (rangeSigma as number);
    sigmaNote =
      `SUE z standardized on the street's target range: σ = (high − low)/4 = ${rangeSigma} ` +
      `(range→σ approximation — ~95% of a normal spread sits within ±2σ, so the target half-range ≈ 2σ; ` +
      `${nAnalysts} analysts, mean target ${mean})`;
  } else if (trailingOk) {
    sueZ = surpriseEps / (trailing as number);
    const why =
      !covered
        ? nAnalysts !== null
          ? `only ${nAnalysts} analyst(s) — below the ${SUE_RANGE_SIGMA_MIN_ANALYSTS}-analyst coverage floor`
          : "analyst count not on record — below the coverage floor"
        : mean === null || Math.abs(mean) < SUE_SIGMA_FLOOR
          ? "no usable mean target (a range without a centre is two numbers, not a distribution)"
          : high === null || low === null
            ? "target range not on record"
            : "degenerate target range (high − low → σ ≤ 0)";
    sigmaNote =
      `SUE z standardized on the stock's own trailing surprise σ = ${trailing} ` +
      `(the street's target-range σ was refused: ${why})`;
  } else {
    const why =
      !covered
        ? nAnalysts !== null
          ? `only ${nAnalysts} analyst(s) — below the ${SUE_RANGE_SIGMA_MIN_ANALYSTS}-analyst coverage floor`
          : "analyst count not on record — below the coverage floor"
        : mean === null || Math.abs(mean) < SUE_SIGMA_FLOOR
          ? "no usable mean target (a range without a centre is two numbers, not a distribution)"
          : high === null || low === null
            ? "target range not on record"
            : "degenerate target range (high − low → σ ≤ 0)";
    const trailingWhy =
      trailing === null
        ? "no trailing surprise σ supplied"
        : "the supplied trailing surprise σ is ≤ 0 (not a measurement)";
    sigmaNote = `SUE z refused — never faked: the street's target-range σ was unusable (${why}) and ${trailingWhy}`;
  }

  const pctNote =
    surprisePct === null ? " Surprise % refused too: consensus ≈ 0 (a percentage of zero is not a measurement)." : "";

  return {
    surpriseEps,
    surprisePct,
    sueZ,
    dispersionPct,
    provenanceNote: `${sigmaNote}.${pctNote}`,
  };
}

export function sueEngineSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const a = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1500,
    consensusTargetLow: 1300,
    consensusTargetMean: 1400,
    numAnalysts: 5,
  });
  checks.push(c("a-surprise-eps", "actual − consensus", "12.5 vs 11.0", 1.5, a?.surpriseEps ?? null, 0.0005));
  checks.push(c("a-surprise-pct", "1.5 ÷ 11 × 100 = 13.6363… → 13.64", "12.5 vs 11.0", 13.64, a?.surprisePct ?? null, 0.005));
  checks.push(c("a-sue-z", "1.5 ÷ ((1500 − 1300)/4) = 1.5 ÷ 50", "σ = 50 (range→σ)", 0.03, a?.sueZ ?? null, 0.0005));
  checks.push(c("a-dispersion", "(1500 − 1300) ÷ 1400 × 100 = 14.2857… → 14.29", "5 analysts", 14.29, a?.dispersionPct ?? null, 0.005));
  checks.push(c("a-note-names-range-sigma", "the note names the range→σ convention and its value", "vector (a)", 1, a != null && a.provenanceNote.includes("target range") && a.provenanceNote.includes("50") ? 1 : 0, 0.001));

  const b = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1500,
    consensusTargetLow: 1300,
    consensusTargetMean: 1400,
    numAnalysts: 2,
    trailingSurpriseSigma: 0.25,
  });
  checks.push(c("b-trailing-z", "1.5 ÷ 0.25 = 6.0 (the trailing σ standardizes)", "2 analysts + trailing σ 0.25", 6.0, b?.sueZ ?? null, 0.0005));
  checks.push(c("b-dispersion-null", "below the 3-analyst floor ⇒ dispersion null (an anecdote is not dispersion)", "2 analysts", null, b?.dispersionPct ?? null));
  checks.push(c("b-note-names-trailing", "the note names the trailing σ and why the range was refused", "vector (b)", 1, b != null && b.provenanceNote.includes("trailing") && b.provenanceNote.includes("0.25") ? 1 : 0, 0.001));

  const ab = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1500,
    consensusTargetLow: 1300,
    consensusTargetMean: 1400,
    numAnalysts: 5,
    trailingSurpriseSigma: 0.25,
  });
  checks.push(c("range-sigma-precedence", "usable range σ wins over the trailing σ (1.5 ÷ 50, not 1.5 ÷ 0.25)", "both σ sources supplied", 0.03, ab?.sueZ ?? null, 0.0005));

  const cv = computeEarningsSurprise({
    actualEps: 12.5,
    consensusEps: 11.0,
    consensusTargetHigh: 1400,
    consensusTargetLow: 1400,
    consensusTargetMean: 1400,
    numAnalysts: 5,
  });
  checks.push(c("c-degenerate-range-z-null", "(1400 − 1400)/4 = 0 ⇒ z refused, never faked", "high = low, 5 analysts", null, cv?.sueZ ?? null));
  checks.push(c("c-dispersion-real-zero", "0 ÷ 1400 × 100 = 0 (a real zero, kept — never null-ed)", "same", 0, cv?.dispersionPct ?? null, 0.005));
  checks.push(c("c-note-names-refusal", "the note names the degenerate range and the refusal", "vector (c)", 1, cv != null && cv.provenanceNote.includes("refused") && cv.provenanceNote.includes("degenerate") ? 1 : 0, 0.001));

  const whole = (r: EarningsSurpriseReading | null): number | null => (r === null ? null : -1);
  checks.push(c("d-null-missing-actual", "actual null ⇒ the WHOLE reading null", "no actual", null, whole(computeEarningsSurprise({ actualEps: null, consensusEps: 11.0 }))));
  checks.push(c("d-null-missing-consensus", "consensus null ⇒ the WHOLE reading null", "no consensus", null, whole(computeEarningsSurprise({ actualEps: 12.5, consensusEps: null }))));
  checks.push(c("d-null-nan-actual", "NaN actual is not a measurement ⇒ the WHOLE reading null", "NaN actual", null, whole(computeEarningsSurprise({ actualEps: Number.NaN, consensusEps: 11.0 }))));
  checks.push(c("d-null-null-input", "a null input object ⇒ the WHOLE reading null (never a throw)", "null input", null, whole(computeEarningsSurprise(null as unknown as EarningsSurpriseInput))));

  const zero = computeEarningsSurprise({ actualEps: 10, consensusEps: 0, consensusTargetHigh: 1500, consensusTargetLow: 1300, consensusTargetMean: 1400, numAnalysts: 5 });
  checks.push(c("zero-consensus-surprise-kept", "10 − 0 = 10 (the ₹ surprise stands)", "consensus 0", 10, zero?.surpriseEps ?? null, 0.0005));
  checks.push(c("zero-consensus-pct-null", "10 ÷ 0 is not a measurement ⇒ pct null", "consensus 0", null, zero?.surprisePct ?? null));

  const neg = computeEarningsSurprise({ actualEps: -5, consensusEps: -10 });
  checks.push(c("negative-consensus-pct", "5 ÷ |−10| × 100 = +50 (the sign rides the surprise)", "−5 vs −10", 50, neg?.surprisePct ?? null, 0.005));

  const junkTrailing = computeEarningsSurprise({ actualEps: 12.5, consensusEps: 11.0, trailingSurpriseSigma: 0 });
  checks.push(c("junk-trailing-z-null", "trailing σ = 0 ⇒ z refused", "no range, trailing 0", null, junkTrailing?.sueZ ?? null));

  return { checks, allPass: checks.every((x) => x.pass) };
}
