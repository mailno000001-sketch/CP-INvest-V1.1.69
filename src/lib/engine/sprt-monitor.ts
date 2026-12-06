export const SPRT_ALPHA_DEFAULT = 0.05;

export const SPRT_BETA_DEFAULT = 0.10;

export const SPRT_MIN_N = 5;

export interface SprtResult {

  state: "CONTINUE" | "ACCEPT_H0" | "REJECT_H0";

  logLikelihoodRatio: number;

  upperBoundary: number;

  lowerBoundary: number;

  n: number;

  hits: number;

  note: string;
}

export function sprtBernoulli(
  hits: Array<0 | 1 | null>,
  p0: number,
  p1: number,
  alpha = SPRT_ALPHA_DEFAULT,
  beta = SPRT_BETA_DEFAULT,
): SprtResult | null {
  if (!Array.isArray(hits)) return null;

  if (typeof p0 !== "number" || !Number.isFinite(p0) || p0 <= 0 || p0 >= 1) return null;
  if (typeof p1 !== "number" || !Number.isFinite(p1) || p1 <= 0 || p1 >= 1) return null;
  if (p1 >= p0) return null;

  const a = alpha ?? SPRT_ALPHA_DEFAULT;
  const b = beta ?? SPRT_BETA_DEFAULT;
  if (!(typeof a === "number" && Number.isFinite(a) && a > 0 && a < 1)) return null;
  if (!(typeof b === "number" && Number.isFinite(b) && b > 0 && b < 1)) return null;

  const upperBoundary = Math.log((1 - b) / a);
  const lowerBoundary = Math.log(b / (1 - a));

  const logP1OverP0 = Math.log(p1 / p0);
  const logQ1OverQ0 = Math.log((1 - p1) / (1 - p0));
  let llr = 0;
  let n = 0;
  let hitCount = 0;
  let skipped = 0;
  for (const raw of hits) {
    if (raw === null || raw === undefined) {
      skipped += 1;
      continue;
    }
    if (raw !== 0 && raw !== 1) return null;
    n += 1;
    if (raw === 1) {
      hitCount += 1;
      llr += logP1OverP0;
    } else {
      llr += logQ1OverQ0;
    }
  }

  const rawState: SprtResult["state"] = llr >= upperBoundary ? "REJECT_H0" : llr <= lowerBoundary ? "ACCEPT_H0" : "CONTINUE";
  let state: SprtResult["state"] = rawState;
  let floorNote = "";
  if (n < SPRT_MIN_N) {
    state = "CONTINUE";
    floorNote =
      rawState === "CONTINUE"
        ? ` Below SPRT_MIN_N=${SPRT_MIN_N} non-null observations (n=${n}) — keep collecting; no verdict is stated below ${SPRT_MIN_N}.`
        : ` Although the raw LLR already sits in the ${rawState} region, n=${n} < SPRT_MIN_N=${SPRT_MIN_N} — the verdict is SUPPRESSED and the state stays CONTINUE (Wald's boundaries are asymptotic; a single observation can cross one at this sample size).`;
  }

  const note =
    `Wald SPRT (1945) on a Bernoulli hit rate — a degradation monitor: H0 healthy p0=${p0} vs H1 degraded p1=${p1}, α=${a} (false-alarm budget), β=${b} (missed-degradation budget). ` +
    `Boundaries: upper ln((1−β)/α) = ${upperBoundary.toFixed(6)}, lower ln(β/(1−α)) = ${lowerBoundary.toFixed(6)}; ` +
    `evidence: ${hitCount} hits / ${n} non-null observations → LLR = ${llr.toFixed(6)} ` +
    `(each hit adds ln(p1/p0) = ${logP1OverP0.toFixed(6)}, each miss adds ln((1−p1)/(1−p0)) = ${logQ1OverQ0.toFixed(6)}). ` +
    (skipped > 0 ? `${skipped} null observation${skipped === 1 ? "" : "s"} skipped (a non-observation is not a miss). ` : "") +
    `State: ${state}` +
    (state === "REJECT_H0"
      ? " — the misses have crossed the upper boundary: the hit rate is more consistent with the degraded level p1 than the healthy p0. Sound the alarm, recalibrate or retire."
      : state === "ACCEPT_H0"
        ? " — the hits have crossed the lower boundary: the league is healthy at the p0 level; the monitor stands down."
        : " — the evidence does not yet settle healthy vs degraded; keep collecting.") +
    floorNote;

  return { state, logLikelihoodRatio: llr, upperBoundary, lowerBoundary, n, hits: hitCount, note };
}
