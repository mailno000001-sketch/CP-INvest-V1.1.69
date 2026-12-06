import { mean, sampleStdev, sharpe } from "./math";

export const PBO_MIN_TRIALS = 4;

export const PBO_MIN_PARTITIONS = 4;

export const PBO_DEFAULT_PARTITIONS = 8;

export const PBO_SUSPECT = 0.25;

export const PBO_LIKELY_LUCK = 0.5;

export interface PboResult {

  pbo: number;

  nTrials: number;

  nCombinations: number;

  nPartitions: number;
  verdict: "LOW_OVERFITTING" | "SUSPECT" | "LIKELY_SELECTION_LUCK";

  note: string;
}

export function cscvTestBlockCombinations(S: number): number[][] | null {
  if (typeof S !== "number" || !Number.isFinite(S) || !Number.isInteger(S) || S < PBO_MIN_PARTITIONS || S % 2 !== 0) {
    return null;
  }
  const k = S / 2;
  const out: number[][] = [];

  const c: number[] = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    out.push([...c]);

    let i = k - 1;
    while (i >= 0 && c[i] === S - k + i) i -= 1;
    if (i < 0) break;
    c[i] += 1;
    for (let j = i + 1; j < k; j++) c[j] = c[j - 1] + 1;
  }
  return out;
}

export function probabilityOfBacktestOverfitting(returnsByTrial: number[][], partitions = PBO_DEFAULT_PARTITIONS): PboResult | null {
  if (!Array.isArray(returnsByTrial)) return null;
  const N = returnsByTrial.length;
  if (N < PBO_MIN_TRIALS) return null;
  for (const row of returnsByTrial) {
    if (!Array.isArray(row)) return null;
  }
  const T = returnsByTrial[0].length;
  if (T < 1) return null;

  for (const row of returnsByTrial) {
    if (row.length !== T) return null;
  }

  for (const row of returnsByTrial) {
    for (const cell of row) {
      if (typeof cell !== "number" || !Number.isFinite(cell)) return null;
    }
  }

  if (typeof partitions !== "number" || !Number.isFinite(partitions) || !Number.isInteger(partitions) || partitions < PBO_MIN_PARTITIONS || partitions % 2 !== 0) {
    return null;
  }
  const P = partitions;

  if (T < 2 * P) return null;

  let S = P;
  const ladder = T < 4 * P;
  if (ladder) S = Math.max(PBO_MIN_PARTITIONS, P - 2);

  const trimmed = T % S;
  const tPrime = T - trimmed;

  const blockLen = tPrime / S;

  const combos = cscvTestBlockCombinations(S)!;
  const nCombinations = combos.length;

  let usable = 0;
  let bottomHalf = 0;
  let skipped = 0;

  for (const testBlocks of combos) {
    const trainMask = new Array<boolean>(S).fill(true);
    for (const b of testBlocks) trainMask[b] = false;

    const trainIdx: number[] = [];
    const testIdx: number[] = [];
    for (let b = 0; b < S; b++) {
      for (let p = 0; p < blockLen; p++) {
        const t = trimmed + b * blockLen + p;
        (trainMask[b] ? trainIdx : testIdx).push(t);
      }
    }

    const trainSharpes: number[] = [];
    let degenerate = false;
    for (let j = 0; j < N; j++) {
      const vals = trainIdx.map((t) => returnsByTrial[j][t]);
      const s = sharpe(mean(vals), 0, sampleStdev(vals), 1);
      if (s === null) {
        degenerate = true;
        break;
      }
      trainSharpes.push(s);
    }
    if (degenerate) {
      skipped += 1;
      continue;
    }

    let best = 0;
    for (let j = 1; j < N; j++) {
      if (trainSharpes[j] > trainSharpes[best]) best = j;
    }

    const testVals = testIdx.map((t) => returnsByTrial[best][t]);
    const bestTestSharpe = sharpe(mean(testVals), 0, sampleStdev(testVals), 1);
    if (bestTestSharpe === null) {
      skipped += 1;
      continue;
    }
    let strictlyBetter = 0;
    let rankDegenerate = false;
    for (let j = 0; j < N; j++) {
      const vals = testIdx.map((t) => returnsByTrial[j][t]);
      const s = sharpe(mean(vals), 0, sampleStdev(vals), 1);
      if (s === null) {
        rankDegenerate = true;
        break;
      }
      if (s > bestTestSharpe) strictlyBetter += 1;
    }
    if (rankDegenerate) {
      skipped += 1;
      continue;
    }

    const rank = 1 + strictlyBetter;
    const omega = (rank - 1) / (N - 1);
    usable += 1;
    if (omega > PBO_LIKELY_LUCK) bottomHalf += 1;
  }

  if (usable === 0) {
    return null;
  }

  const pbo = bottomHalf / usable;
  const verdict: PboResult["verdict"] =
    pbo < PBO_SUSPECT ? "LOW_OVERFITTING" : pbo <= PBO_LIKELY_LUCK ? "SUSPECT" : "LIKELY_SELECTION_LUCK";

  const note =
    `Probability of backtest overfitting (Bailey/Borwein/López de Prado/Zhu 2017, CSCV): across ${nCombinations} = C(${S},${S / 2}) symmetric train/test splits ` +
    `of ${N} trials × ${T} periods${trimmed > 0 ? ` (front-trimmed to T′ = ${tPrime}: the ${trimmed} oldest periods dropped so ${S} blocks divide the window)` : ` (${S} equal blocks)`}, ` +
    `the in-sample winner landed in the bottom half out-of-sample in ${bottomHalf} of ${usable} usable splits → PBO = ${pbo.toFixed(4)}. ` +
    (skipped > 0 ? `${skipped} split${skipped === 1 ? "" : "s"} skipped (a constant train/test slice gives some trial no Sharpe — zero variance) and disclosed here. ` : "") +
    (ladder ? `Ladder: ${P} partitions requested but T = ${T} < 4·${P} = ${4 * P} (the ≥ 4-periods-per-block density bar), so the effective count stepped down to S = ${S} (T ≥ 2·${S} = ${2 * S} ✓). ` : `Ladder: none — T = ${T} ≥ 4·${S} carries the requested block count with ≥ 4 periods per block. `) +
    `Sharpe convention: math.ts's sharpe at periodsPerYear = 1 (mean ÷ sample stdev, un-annualized — the same convention backtest.ts's cross-sectional Sharpe pins; scale-invariant, so input units never matter). ` +
    `Verdict ${verdict}: ` +
    (verdict === "LOW_OVERFITTING"
      ? `below ${PBO_SUSPECT} — the in-sample champion stays out-of-sample competitive in at least 3 of every 4 splits; the selection is more skill than luck.`
      : verdict === "SUSPECT"
        ? `in [${PBO_SUSPECT}, ${PBO_LIKELY_LUCK}] — the champion underperforms out-of-sample worryingly often; treat the backtest as fragile until more evidence arrives.`
        : `above ${PBO_LIKELY_LUCK} — the in-sample winner falls to the bottom half more often than not: more likely selection luck than skill. The backtest is a lottery ticket, not an edge.`);

  return { pbo, nTrials: N, nCombinations, nPartitions: S, verdict, note };
}
