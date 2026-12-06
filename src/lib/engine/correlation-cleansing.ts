import { correlation, mean, sampleStdev } from "./math";
import { jacobiEigenDecomposition, jacobiEigenvalues } from "./factor-correlation";

export interface LedoitWolfResult {

  shrunk: number[][];

  intensity: number;

  target: "identity";
}

export interface CorrelationCleansingResult {

  original: number[][];

  cleansed: number[][];

  shrinkageIntensity: number;

  mpEdge: { lambdaMinus: number; lambdaPlus: number };

  noiseEigenvalueFraction: number;

  effectiveRankBefore: number;

  effectiveRankAfter: number;

  note: string;
}

export const LW_MIN_T = 36;

export const LW_MIN_N = 3;

function validatedPanel(returns: number[][]): { columns: number[][]; T: number; N: number } | null {
  if (!Array.isArray(returns) || returns.length === 0) return null;
  const T = returns.length;
  if (T < LW_MIN_T) return null;
  const first = returns[0]!;
  if (!Array.isArray(first) || first.length === 0) return null;
  const N = first.length;
  if (N < LW_MIN_N || N > T - 2) return null;
  for (const row of returns) {
    if (!Array.isArray(row) || row.length !== N) return null;
    for (const v of row) if (typeof v !== "number" || !Number.isFinite(v)) return null;
  }
  const columns: number[][] = [];
  for (let j = 0; j < N; j++) columns.push(returns.map((row) => row[j]!));
  return { columns, T, N };
}

function lwCore(returns: number[][]): { s: number[][]; intensity: number } | null {
  const panel = validatedPanel(returns);
  if (panel === null) return null;
  const { columns, T, N } = panel;

  const z: number[][] = [];
  for (const col of columns) {
    const m = mean(col);
    const sd = sampleStdev(col);
    if (m === null || sd === null || sd <= 0) return null;
    z.push(col.map((v) => (v - m) / sd));
  }
  const s: number[][] = [];
  for (let i = 0; i < N; i++) {
    const row: number[] = [];
    for (let j = 0; j < N; j++) {
      const r = i === j ? 1 : correlation(columns[i]!, columns[j]!);
      if (r === null) return null;
      row.push(r);
    }
    s.push(row);
  }

  let traceS = 0;
  let traceS2 = 0;
  for (let i = 0; i < N; i++) {
    traceS += s[i]![i]!;
    for (let j = 0; j < N; j++) traceS2 += s[i]![j]! * s[i]![j]!;
  }
  const mHat = traceS / N;
  let d2 = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const target = i === j ? mHat : 0;
      d2 += (s[i]![j]! - target) * (s[i]![j]! - target);
    }
  }
  d2 /= N;

  let sumQuartic = 0;
  for (let t = 0; t < T; t++) {
    let nrm2 = 0;
    for (let i = 0; i < N; i++) nrm2 += z[i]![t]! * z[i]![t]!;
    sumQuartic += nrm2 * nrm2;
  }
  const b2 = (sumQuartic - (T - 2) * traceS2) / (N * T * T);

  const intensity = d2 > 0 ? Math.min(1, Math.max(0, b2 / d2)) : 0;

  return { s, intensity };
}

export function ledoitWolfShrinkage(returns: number[][]): LedoitWolfResult | null {
  const core = lwCore(returns);
  if (core === null) return null;
  const { s, intensity } = core;
  const shrunk = s.map((row, i) => row.map((v, j) => (i === j ? (1 - intensity) * v + intensity : (1 - intensity) * v)));
  return { shrunk, intensity, target: "identity" };
}

export function marchenkoPasturEdge(qRatio: number): { lambdaMinus: number; lambdaPlus: number } | null {
  if (typeof qRatio !== "number" || !Number.isFinite(qRatio) || qRatio <= 0) return null;
  const root = Math.sqrt(qRatio);
  return { lambdaMinus: (1 - root) * (1 - root), lambdaPlus: (1 + root) * (1 + root) };
}

export function cleanseCorrelation(returns: number[][]): CorrelationCleansingResult | null {
  const core = lwCore(returns);
  if (core === null) return null;
  const { s, intensity: shrinkageIntensity } = core;
  const N = s.length;
  const T = returns.length;
  const q = N / T;

  const edge = marchenkoPasturEdge(q);
  if (edge === null) return null;

  const decomp = jacobiEigenDecomposition(s);
  if (decomp === null) return null;
  const { eigenvalues, eigenvectors } = decomp;

  const noiseIdx: number[] = [];
  for (let i = 0; i < N; i++) if (eigenvalues[i]! < edge.lambdaPlus) noiseIdx.push(i);
  const noiseEigenvalueFraction = noiseIdx.length / N;
  const clipped = [...eigenvalues];
  if (noiseIdx.length > 0) {
    let sum = 0;
    for (const i of noiseIdx) sum += eigenvalues[i]!;
    const avg = sum / noiseIdx.length;
    for (const i of noiseIdx) clipped[i] = avg;
  }

  const cleansed: number[][] = [];
  for (let i = 0; i < N; i++) {
    const row: number[] = [];
    for (let j = 0; j < N; j++) {
      let sum = 0;
      for (let k = 0; k < N; k++) sum += eigenvectors[i]![k]! * clipped[k]! * eigenvectors[j]![k]!;
      row.push(sum);
    }
    cleansed.push(row);
  }

  const diagPreScale: number[] = [];
  for (let i = 0; i < N; i++) {
    const d = cleansed[i]![i]!;
    diagPreScale.push(d);
    cleansed[i]![i]! = 1;
  }
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const scale = Math.sqrt(diagPreScale[i]! * diagPreScale[j]!);
      const v = cleansed[i]![j]! / (scale > 0 ? scale : 1);
      cleansed[i]![j]! = v;
      cleansed[j]![i]! = v;
    }
  }

  const prBefore = participationRatio(eigenvalues);
  const prAfter = participationRatio(jacobiEigenvalues(cleansed));

  const note =
    `RMT cleansing of a ${N}×${T} panel (q = ${q.toFixed(4)}): MP bulk [${edge.lambdaMinus.toFixed(4)}, ${edge.lambdaPlus.toFixed(4)}]; ` +
    `${noiseIdx.length} of ${N} eigenvalues (${(noiseEigenvalueFraction * 100).toFixed(1)}%) below λ+ were replaced by their average ` +
    `${noiseIdx.length > 0 ? clipped[noiseIdx[0]!]!.toFixed(4) : "—"} (trace preserved at N, then one unit-diagonal renormalization pass). ` +
    `Ledoit-Wolf intensity on the same panel: δ = ${shrinkageIntensity.toFixed(4)} toward the identity (complementary diagnostic — the shrunk matrix is a separate ledoitWolfShrinkage call). ` +
    `Effective rank (participation ratio): ${prBefore.toFixed(3)} before → ${prAfter.toFixed(3)} after.`;

  return {
    original: s,
    cleansed,
    shrinkageIntensity,
    mpEdge: edge,
    noiseEigenvalueFraction,
    effectiveRankBefore: prBefore,
    effectiveRankAfter: prAfter,
    note,
  };
}

function participationRatio(eigenvalues: number[]): number {
  let sum = 0;
  let sumSq = 0;
  for (const l of eigenvalues) {
    sum += l;
    sumSq += l * l;
  }
  return sumSq > 0 ? (sum * sum) / sumSq : 0;
}
