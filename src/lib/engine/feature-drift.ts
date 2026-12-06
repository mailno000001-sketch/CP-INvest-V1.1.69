import { mean, percentile, stdev } from "./math";

export const PSI_MIN_PER_SIDE = 8;

const PSI_DEFAULT_BINS = 10;

export const PSI_SHARE_FLOOR = 1e-6;

export const PSI_STABLE_MAX = 0.1;

export const PSI_SEVERE_ABOVE = 0.25;

export const CUSUM_DEFAULT_SLACK = 0.5;

export const CUSUM_DEFAULT_THRESHOLD = 4;

export const CUSUM_MIN_N = 5;

export type DriftVerdict = "STABLE" | "MODERATE" | "SEVERE" | "UNKNOWN";

export interface CusumResult {
  detected: boolean;

  firstIdx: number | null;

  maxStat: number;
}

export interface FeatureDriftRow {
  feature: string;

  n: number;

  psi: number | null;
  verdict: DriftVerdict;
  cusumDetected: boolean;
  cusumFirstIdx: number | null;
  note: string;
}

export interface DriftPoint {
  atMs: number;
  value: number | null;
}

function finiteList(values: ReadonlyArray<number | null | undefined>): number[] {
  return values.filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
}

export function psi(a: ReadonlyArray<number>, b: ReadonlyArray<number>, bins = PSI_DEFAULT_BINS): number | null {
  const av = finiteList(a);
  const bv = finiteList(b);
  if (av.length < PSI_MIN_PER_SIDE || bv.length < PSI_MIN_PER_SIDE) return null;

  const binCount = Number.isFinite(bins) ? Math.min(Math.max(Math.floor(bins), 2), 50) : PSI_DEFAULT_BINS;

  const edges: number[] = [];
  for (let i = 1; i < binCount; i++) {
    const e = percentile(av, (100 * i) / binCount);
    if (e === null) return null;
    if (edges.length === 0 || e > edges[edges.length - 1]) edges.push(e);
  }

  const countShares = (v: number[]): number[] => {
    const counts = new Array<number>(edges.length + 1).fill(0);
    for (const x of v) {

      let j = 0;
      while (j < edges.length && x > edges[j]) j++;
      counts[j]++;
    }
    return counts.map((c) => c / v.length);
  };

  const sa = countShares(av);
  const sb = countShares(bv);

  let total = 0;
  for (let j = 0; j < sa.length; j++) {
    const ea = Math.max(sa[j], PSI_SHARE_FLOOR);
    const eb = Math.max(sb[j], PSI_SHARE_FLOOR);
    total += (eb - ea) * Math.log(eb / ea);
  }
  return total;
}

export function cusumDetect(
  xs: ReadonlyArray<number>,
  slack = CUSUM_DEFAULT_SLACK,
  threshold = CUSUM_DEFAULT_THRESHOLD,
): CusumResult {

  const pairs: Array<{ idx: number; v: number }> = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (typeof x === "number" && Number.isFinite(x)) pairs.push({ idx: i, v: x });
  }
  const v = pairs.map((p) => p.v);
  if (v.length < CUSUM_MIN_N) return { detected: false, firstIdx: null, maxStat: 0 };

  const baseCount = Math.max(2, Math.floor(v.length / 4));
  const base = v.slice(0, baseCount);
  const mu = mean(base);
  if (mu === null) return { detected: false, firstIdx: null, maxStat: 0 };

  let sd = stdev(base);
  if (sd === null || sd <= 1e-9) sd = stdev(v);
  if (sd === null || sd <= 1e-9) {
    return { detected: false, firstIdx: null, maxStat: 0 };
  }

  const k = Number.isFinite(slack) && slack > 0 ? slack : CUSUM_DEFAULT_SLACK;
  const h = Number.isFinite(threshold) && threshold > 0 ? threshold : CUSUM_DEFAULT_THRESHOLD;

  let sUp = 0;
  let sDown = 0;
  let firstIdx: number | null = null;
  let maxStat = 0;
  for (let i = 0; i < v.length; i++) {
    const z = (v[i] - mu) / sd;
    sUp = Math.max(0, sUp + z - k);
    sDown = Math.max(0, sDown - z - k);
    const stat = Math.max(sUp, sDown);
    if (stat > maxStat) maxStat = stat;

    if (firstIdx === null && (sUp >= h || sDown >= h)) firstIdx = pairs[i]!.idx;
  }
  return { detected: firstIdx !== null, firstIdx, maxStat };
}

export function driftVerdict(p: number | null): DriftVerdict {
  if (p === null || !Number.isFinite(p)) return "UNKNOWN";
  if (p < PSI_STABLE_MAX) return "STABLE";
  if (p <= PSI_SEVERE_ABOVE) return "MODERATE";
  return "SEVERE";
}

export function assessFeatureDrift(
  series: ReadonlyArray<DriftPoint>,
  feature = "",
): FeatureDriftRow {
  const sorted = [...series].sort((x, y) => x.atMs - y.atMs);
  const split = Math.floor(sorted.length / 2);
  const oldVals = finiteList(sorted.slice(0, split).map((p) => p.value));
  const newVals = finiteList(sorted.slice(split).map((p) => p.value));
  const allVals = finiteList(sorted.map((p) => p.value));
  const n = allVals.length;

  const psiValue = psi(oldVals, newVals);
  const verdict = driftVerdict(psiValue);
  const cusum = cusumDetect(allVals);

  const oldConstant = oldVals.length > 0 && oldVals.every((x) => x === oldVals[0]);
  const newConstant = newVals.length > 0 && newVals.every((x) => x === newVals[0]);

  const noteParts: string[] = [];
  noteParts.push(
    `${n} finite point(s) of ${sorted.length} stored — split at the median timestamp (${oldVals.length} old / ${newVals.length} new)`,
  );
  if (psiValue === null) {
    noteParts.push(
      `PSI abstains: fewer than ${PSI_MIN_PER_SIDE} finite observations on a side — the feature has not accumulated enough history to judge (never a guessed verdict)`,
    );
  } else if (oldConstant && newConstant) {
    noteParts.push(
      oldVals[0] === newVals[0]
        ? "the feature is constant on both halves — PSI 0 by the identical-distribution convention (nothing to drift, not a measured stability)"
        : "the feature is constant on both halves at DIFFERENT values — a total location shift; the floored PSI reports it as enormous (never 'stable' out of degeneracy)",
    );
  } else {
    noteParts.push(
      `PSI ${psiValue.toFixed(3)} (${verdict.toLowerCase()} — the 0.1/0.25 industry-standard breakpoints) between the old and new halves over shared decile bins`,
    );
  }
  if (cusum.detected && cusum.firstIdx !== null) {
    noteParts.push(
      `CUSUM alarmed at index ${cusum.firstIdx} (slack ${CUSUM_DEFAULT_SLACK}, threshold ${CUSUM_DEFAULT_THRESHOLD} — the standardized run drifted hard enough, fast enough)`,
    );
  } else if (allVals.length >= CUSUM_MIN_N && allVals.every((x) => x === allVals[0])) {
    noteParts.push("CUSUM quiet — the feature is constant over the whole run (nothing to accumulate)");
  } else {
    noteParts.push("CUSUM quiet — no sustained drift in the standardized run");
  }

  return {
    feature,
    n,
    psi: psiValue,
    verdict,
    cusumDetected: cusum.detected,
    cusumFirstIdx: cusum.firstIdx,
    note: noteParts.join(" · "),
  };
}
