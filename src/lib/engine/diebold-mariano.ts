import { variance } from "./math";
import { neweyWestTStat } from "./signal-statistics";

import { studentTTwoSidedP } from "./granger";

export interface DmRow {

  lossA: number | null;

  lossB: number | null;
}

export interface DieboldMarianoResult {
  n: number;
  meanDiff: number;

  dmStat: number;
  pValue: number;
  verdict: "A_BETTER" | "B_BETTER" | "NO_SIGNIFICANT_DIFFERENCE" | "INSUFFICIENT";
  note: string;
}

export const DM_MIN_SAMPLES = 10;

const DM_ALPHA = 0.05;

const dp4 = (x: number): string => (Math.round(x * 1e4) / 1e4).toFixed(4);

const pDisplay = (p: number): string => (p > 0 && p < 1e-4 ? p.toExponential(2) : dp4(p));

export function dieboldMariano(rows: DmRow[], maxLag?: number, horizon?: number): DieboldMarianoResult | null {

  if (maxLag !== undefined && (!Number.isFinite(maxLag) || maxLag < 1)) return null;
  const h = horizon === undefined ? 1 : horizon;
  if (!Number.isFinite(h) || !Number.isInteger(h) || h < 1) return null;

  const safe = Array.isArray(rows) ? rows : [];
  const d: number[] = [];
  let dropped = 0;
  for (const r of safe) {
    if (r == null) {
      dropped += 1;
      continue;
    }
    const a = typeof r.lossA === "number" && Number.isFinite(r.lossA) ? r.lossA : null;
    const b = typeof r.lossB === "number" && Number.isFinite(r.lossB) ? r.lossB : null;
    if (a === null || b === null) {
      dropped += 1;
      continue;
    }
    d.push(a - b);
  }
  const n = d.length;
  if (n < DM_MIN_SAMPLES) return null;

  const popVariance = variance(d);

  const nw = neweyWestTStat(d, maxLag);
  if (nw === null) {

    const constantD = popVariance === null || popVariance === 0;
    const meanDiff = d.reduce((s, v) => s + v, 0) / n;
    const reason = constantD
      ? Math.abs(meanDiff) < 1e-12
        ? "every pair carried identical losses — zero difference, nothing to test"
        : "the loss differences are constant (zero variance) — the DM statistic has no denominator; no significance is claimed on a degenerate denominator"
      : "the Bartlett long-run variance of the differences collapsed to machine zero (a perfectly anti-persistent difference series) — the HAC denominator does not exist; no significance is claimed";
    return {
      n,
      meanDiff,
      dmStat: 0,
      pValue: 1,
      verdict: "NO_SIGNIFICANT_DIFFERENCE",
      note:
        `Diebold–Mariano over ${n} loss pair${n === 1 ? "" : "s"}` +
        (dropped > 0 ? ` (${dropped} pair${dropped === 1 ? "" : "s"} dropped for a missing loss leg — never silently mixed in)` : "") +
        `: mean loss difference (A − B) = ${dp4(meanDiff)} — ${reason}. Reported as NO_SIGNIFICANT_DIFFERENCE (degenerate honest, never a guessed significance).`,
    };
  }

  const meanDiff = nw.meanIc;

  const hlnFactor = Math.sqrt((n + 1 - 2 * h + (h * (h - 1)) / n) / (n - 1));
  const dmStat = nw.tStat * hlnFactor;
  const pValue = studentTTwoSidedP(dmStat, n - 1);

  if (pValue === null || Number.isNaN(dmStat) || Number.isNaN(pValue) || !Number.isFinite(meanDiff)) return null;

  let verdict: DieboldMarianoResult["verdict"];
  let verdictWords: string;
  if (pValue < DM_ALPHA && meanDiff < 0) {
    verdict = "A_BETTER";
    verdictWords = "A's losses are statistically LOWER — A is the better forecaster at the 5% level";
  } else if (pValue < DM_ALPHA && meanDiff > 0) {
    verdict = "B_BETTER";
    verdictWords = "B's losses are statistically LOWER — B is the better forecaster at the 5% level";
  } else {
    verdict = "NO_SIGNIFICANT_DIFFERENCE";
    verdictWords = "the loss difference is not distinguishable from zero at the 5% level — the league gap is noise at this sample size";
  }

  const note =
    `Diebold–Mariano over ${n} loss pair${n === 1 ? "" : "s"}` +
    (dropped > 0 ? ` (${dropped} pair${dropped === 1 ? "" : "s"} dropped for a missing loss leg — never silently mixed in)` : "") +
    `: mean loss difference (A − B) = ${dp4(meanDiff)}, DM* = ${dp4(dmStat)} (HAC SE ${dp4(nw.se)} from the Newey–West long-run variance; the Harvey–Leybourne–Newbold small-sample correction ×${dp4(hlnFactor)} at horizon h = ${h}), two-sided p = ${pDisplay(pValue)} under the Student-t(n−1) HLN convention for multi-step forecasts — ${verdictWords}.`;

  return { n, meanDiff, dmStat, pValue, verdict, note };
}
