import { correlation, roundTo, stdev } from "./math";

export interface FactorCorrelationResult {

  factors: string[];

  spearmanMatrix: number[][];

  pairwiseOverlap: number[][];

  effectiveRank: number;

  effectiveBreadthN: number;

  minOverlap: number;

  factorsDropped: string[];

  notes: string[];
}

export const FACTOR_CORR_MIN_OVERLAP = 8;

const JACOBI_TOLERANCE = 1e-10;

const JACOBI_MAX_SWEEPS = 50;

export function spearmanRank(x: Array<number | null>, y: Array<number | null>): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const n = Math.min(Array.isArray(x) ? x.length : 0, Array.isArray(y) ? y.length : 0);
  for (let i = 0; i < n; i++) {
    const xi = x![i];
    const yi = y![i];
    if (typeof xi === "number" && Number.isFinite(xi) && typeof yi === "number" && Number.isFinite(yi)) {
      xs.push(xi);
      ys.push(yi);
    }
  }
  if (xs.length < 3) return null;
  return correlation(averageRanks(xs), averageRanks(ys));
}

export function averageRanks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const ranks = new Array<number>(values.length).fill(0);
  let p = 0;
  while (p < order.length) {
    let q = p;
    while (q + 1 < order.length && order[q + 1]!.v === order[p]!.v) q++;

    const avg = (p + q) / 2 + 1;
    for (let j = p; j <= q; j++) ranks[order[j]!.i] = avg;
    p = q + 1;
  }
  return ranks;
}

export function jacobiEigenvalues(matrix: number[][]): number[] {
  const k = matrix.length;
  const a: number[][] = matrix.map((row) => [...row]);
  for (let sweep = 0; sweep < JACOBI_MAX_SWEEPS; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) maxOff = Math.max(maxOff, Math.abs(a[p]![q]!));
    }
    if (maxOff <= JACOBI_TOLERANCE) break;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) <= JACOBI_TOLERANCE) continue;
        const tau = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const app = a[p]![p]!;
        const aqq = a[q]![q]!;
        a[p]![p]! = app - t * apq;
        a[q]![q]! = aqq + t * apq;
        a[p]![q]! = 0;
        a[q]![p]! = 0;
        for (let i = 0; i < k; i++) {
          if (i === p || i === q) continue;
          const aip = a[i]![p]!;
          const aiq = a[i]![q]!;
          a[i]![p]! = c * aip - s * aiq;
          a[p]![i]! = a[i]![p]!;
          a[i]![q]! = s * aip + c * aiq;
          a[q]![i]! = a[i]![q]!;
        }
      }
    }
  }
  return a.map((row, i) => row[i]!);
}

export function jacobiEigenDecomposition(matrix: number[][]): { eigenvalues: number[]; eigenvectors: number[][] } | null {
  const k = matrix.length;
  if (k === 0) return null;
  for (const row of matrix) if (!Array.isArray(row) || row.length !== k) return null;
  const a: number[][] = matrix.map((row) => [...row]);

  const v: number[][] = matrix.map((_, i) => matrix.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < JACOBI_MAX_SWEEPS; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) maxOff = Math.max(maxOff, Math.abs(a[p]![q]!));
    }
    if (maxOff <= JACOBI_TOLERANCE) break;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) <= JACOBI_TOLERANCE) continue;
        const tau = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const app = a[p]![p]!;
        const aqq = a[q]![q]!;
        a[p]![p]! = app - t * apq;
        a[q]![q]! = aqq + t * apq;
        a[p]![q]! = 0;
        a[q]![p]! = 0;
        for (let i = 0; i < k; i++) {
          if (i === p || i === q) continue;
          const aip = a[i]![p]!;
          const aiq = a[i]![q]!;
          a[i]![p]! = c * aip - s * aiq;
          a[p]![i]! = a[i]![p]!;
          a[i]![q]! = s * aip + c * aiq;
          a[q]![i]! = a[i]![q]!;
        }

        for (let i = 0; i < k; i++) {
          const vip = v[i]![p]!;
          const viq = v[i]![q]!;
          v[i]![p]! = c * vip - s * viq;
          v[i]![q]! = s * vip + c * viq;
        }
      }
    }
  }
  return { eigenvalues: a.map((row, i) => row[i]!), eigenvectors: v };
}

export function factorCorrelation(records: Array<Record<string, number | null>>): FactorCorrelationResult | null {
  const safe = (Array.isArray(records) ? records : []).filter(
    (r) => r !== null && typeof r === "object" && !Array.isArray(r),
  );

  const order: string[] = [];
  const seen = new Set<string>();
  for (const rec of safe) {
    for (const key of Object.keys(rec)) {
      if (!seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
    }
  }

  const columns = new Map<string, number[]>();
  const counts = new Map<string, number>();
  for (const f of order) {
    const col: number[] = [];
    for (const rec of safe) {
      const v = rec[f];
      if (typeof v === "number" && Number.isFinite(v)) col.push(v);
    }
    columns.set(f, col);
    counts.set(f, col.length);
  }

  const notes: string[] = [];
  const factorsDropped: string[] = [];
  const survivors: string[] = [];
  for (const f of order) {
    const count = counts.get(f) ?? 0;
    if (count < FACTOR_CORR_MIN_OVERLAP) {
      factorsDropped.push(f);
      notes.push(
        `${f}: dropped — only ${count} non-null snapshot${count === 1 ? "" : "s"} (below the ${FACTOR_CORR_MIN_OVERLAP}-sample overlap floor; rank correlation there is a coin read)`,
      );
      continue;
    }
    const sd = stdev(columns.get(f) ?? []);
    if (sd === null || sd <= 0) {
      factorsDropped.push(f);
      notes.push(
        `${f}: dropped — CONSTANT across all ${count} measured snapshots (zero variance: rank correlation is undefined, never a fabricated 0)`,
      );
      continue;
    }
    survivors.push(f);
  }
  const k = survivors.length;
  if (k < 2) {

    return null;
  }

  const spearmanMatrix: number[][] = [];
  const pairwiseOverlap: number[][] = [];
  for (let i = 0; i < k; i++) {
    spearmanMatrix.push(new Array<number>(k).fill(0));
    pairwiseOverlap.push(new Array<number>(k).fill(0));
  }
  for (let i = 0; i < k; i++) {
    spearmanMatrix[i]![i]! = 1;
    pairwiseOverlap[i]![i]! = counts.get(survivors[i]!) ?? 0;
    for (let j = i + 1; j < k; j++) {

      const xi: Array<number | null> = [];
      const yj: Array<number | null> = [];
      let overlap = 0;
      for (const rec of safe) {
        const a = rec[survivors[i]!];
        const b = rec[survivors[j]!];
        const aOk = typeof a === "number" && Number.isFinite(a);
        const bOk = typeof b === "number" && Number.isFinite(b);
        if (aOk && bOk) {
          xi.push(a as number);
          yj.push(b as number);
          overlap++;
        }
      }
      const rho = spearmanRank(xi, yj);
      const value = rho === null ? 0 : rho;
      spearmanMatrix[i]![j]! = value;
      spearmanMatrix[j]![i]! = value;
      pairwiseOverlap[i]![j]! = overlap;
      pairwiseOverlap[j]![i]! = overlap;
      if (rho === null) {
        notes.push(
          `pair (${survivors[i]!}, ${survivors[j]!}): rank correlation undefined on their ${overlap} common snapshot${overlap === 1 ? "" : "s"} — read as 0, named (never guessed)`,
        );
      } else if (overlap < FACTOR_CORR_MIN_OVERLAP) {
        notes.push(
          `pair (${survivors[i]!}, ${survivors[j]!}): only ${overlap} common snapshots (below the ${FACTOR_CORR_MIN_OVERLAP} floor) — the correlation is quoted but thin`,
        );
      }
    }
  }

  const eigenvalues = jacobiEigenvalues(spearmanMatrix);
  const sumLambda = eigenvalues.reduce((s, l) => s + l, 0);
  const sumLambdaSq = eigenvalues.reduce((s, l) => s + l * l, 0);
  const effectiveRank = sumLambdaSq > 0 ? (sumLambda * sumLambda) / sumLambdaSq : 0;
  notes.push(
    `effective rank ${roundTo(effectiveRank, 3)} of ${k} factors — participation ratio (Σλ)²/Σλ² over the correlation matrix's Jacobi eigenvalues: the factor table behaves like ${roundTo(effectiveRank, 2)} independent bet${effectiveRank >= 1.95 ? "s" : ""}, not ${k}`,
  );
  notes.push(
    `effectiveBreadthN mirrors effectiveRank for score-confidence's breadth input (Grinold's IC × √breadth must count INDEPENDENT factors, not columns)`,
  );

  return {
    factors: survivors,
    spearmanMatrix,
    pairwiseOverlap,
    effectiveRank,
    effectiveBreadthN: effectiveRank,
    minOverlap: FACTOR_CORR_MIN_OVERLAP,
    factorsDropped,
    notes,
  };
}
