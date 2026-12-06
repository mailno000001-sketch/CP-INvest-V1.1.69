import { roundTo } from "./math";

export const CS_FACTORS = ["value", "quality", "growth", "momentum", "size"] as const;
export type CsFactor = (typeof CS_FACTORS)[number];

export interface CsFactorRow {
  ticker: string;
  value: number | null;
  quality: number | null;
  growth: number | null;
  momentum: number | null;
  size: number | null;
  realizedForwardPct: number | null;
}

export interface CsFactorLoadings {
  factor: CsFactor;
  beta: number;
  zMean: number | null;
  note: string;
}

export interface CsFactorResult {
  usable: boolean;
  rowsRead: number;
  rowsComplete: number;
  nFactors: number;

  lambda: number;
  r2: number | null;
  loadings: CsFactorLoadings[];

  predictions: Array<{ ticker: string; expectedPct: number }>;
  note: string;
}

export const CS_FACTOR_MIN_ROWS = 40;

export const CS_FACTOR_LAMBDA_RATIO = 0.1;

export const CS_FACTOR_PRED_SHRINK_K = 20;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function zScore(xs: number[]): number[] {
  const n = xs.length;
  if (n === 0) return [];
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const varr = xs.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  const sd = Math.sqrt(varr);
  if (sd <= 1e-12) return xs.map(() => 0);
  return xs.map((v) => (v - mean) / sd);
}

function solveRidge(X: number[][], y: number[], lambda: number): number[] | null {
  const k = X[0]?.length ?? 0;
  if (k === 0) return null;

  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let r = 0; r < X.length; r++) s += X[r]![i]! * X[r]![j]!;
      A[i]![j] = s + (i === j ? lambda : 0);
    }
    let sb = 0;
    for (let r = 0; r < X.length; r++) sb += X[r]![i]! * y[r]!;
    b[i] = sb;
  }

  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    if (Math.abs(A[piv]![col]!) < 1e-12) return null;
    if (piv !== col) {
      [A[col], A[piv]] = [A[piv]!, A[col]!];
      [b[col], b[piv]] = [b[piv]!, b[col]!];
    }
    for (let r = col + 1; r < k; r++) {
      const f = A[r]![col]! / A[col]![col]!;
      for (let c = col; c < k; c++) A[r]![c] = A[r]![c]! - f * A[col]![c]!;
      b[r] = b[r] - f * b[col]!;
    }
  }
  const beta = new Array<number>(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < k; c++) s -= A[r]![c]! * beta[c]!;
    beta[r] = s / A[r]![r]!;
  }
  return beta;
}

export function crossSectionalFactor(rows: ReadonlyArray<CsFactorRow>): CsFactorResult {
  const raw = Array.isArray(rows) ? rows.filter((r) => r != null && typeof r.ticker === "string") : [];
  const refusal = (note: string): CsFactorResult => ({
    usable: false,
    rowsRead: raw.length,
    rowsComplete: 0,
    nFactors: CS_FACTORS.length,
    lambda: 0,
    r2: null,
    loadings: CS_FACTORS.map((f) => ({ factor: f, beta: 0, zMean: null, note: "fit abstained" })),
    predictions: [],
    note,
  });

  const complete = raw.filter((r) =>
    (CS_FACTORS as readonly string[]).every((f) => isNum((r as unknown as Record<string, number | null>)[f])) &&
    isNum(r.realizedForwardPct),
  );
  if (complete.length < CS_FACTOR_MIN_ROWS) {
    return refusal(
      `only ${complete.length} complete row(s) (< ${CS_FACTOR_MIN_ROWS}) — a cross-sectional regression from fewer is decoration`,
    );
  }

  const cols: Record<CsFactor, number[]> = {
    value: zScore(complete.map((r) => r.value as number)),
    quality: zScore(complete.map((r) => r.quality as number)),
    growth: zScore(complete.map((r) => r.growth as number)),
    momentum: zScore(complete.map((r) => r.momentum as number)),
    size: zScore(complete.map((r) => r.size as number)),
  };
  const y = complete.map((r) => r.realizedForwardPct as number);
  const X = complete.map((_, i) => CS_FACTORS.map((f) => cols[f][i]!));

  let diagSum = 0;
  for (let i = 0; i < X.length; i++) for (let j = 0; j < CS_FACTORS.length; j++) diagSum += X[i]![j]! ** 2;
  const lambda = (diagSum / (X.length * CS_FACTORS.length)) * CS_FACTOR_LAMBDA_RATIO * X.length;
  const beta = solveRidge(X, y, lambda);
  if (!beta) {
    return refusal("the ridge system was singular even after the λ floor — loadings withheld (never guessed)");
  }

  const yMean = y.reduce((s, v) => s + v, 0) / y.length;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < X.length; i++) {
    const yhat = beta.reduce((s, b, j) => s + b * X[i]![j]!, 0);
    ssRes += (y[i]! - yhat) ** 2;
    ssTot += (y[i]! - yMean) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : null;

  const shrink = X.length / (X.length + CS_FACTOR_PRED_SHRINK_K);
  const predictions = complete.map((r, i) => ({
    ticker: r.ticker,
    expectedPct: roundTo(beta.reduce((s, b, j) => s + b * X[i]![j]!, 0) * shrink, 2) ?? 0,
  }));
  const loadings: CsFactorLoadings[] = CS_FACTORS.map((f, j) => ({
    factor: f,
    beta: roundTo(beta[j] ?? 0, 4) ?? 0,
    zMean: null,
    note: `the cross-section's own payment for a +1sd ${f} exposure over this window (ridge λ=${lambda.toFixed(1)}, EB-shrunk)`,
  }));
  return {
    usable: true,
    rowsRead: raw.length,
    rowsComplete: complete.length,
    nFactors: CS_FACTORS.length,
    lambda: Number(lambda.toFixed(2)),
    r2: r2 == null ? null : Number(r2.toFixed(3)),
    loadings,
    predictions,
    note:
      `ridge factor model over ${complete.length} complete rows (value·quality·growth·momentum·size, z-scored in-section, λ = ${lambda.toFixed(1)} = ${CS_FACTOR_LAMBDA_RATIO}× the mean diagonal)` +
      (r2 != null ? `, in-sample R² ${r2.toFixed(3)}` : "") +
      ` — a CHALLENGER reading beside the drift stack, never its replacement · the survivorship caveat applies (the rows are the names the terminal already tracked)`,
  };
}

export function crossSectionalSelfTest(): { allPass: boolean; passed: number; failed: number } {

  const rows: CsFactorRow[] = Array.from({ length: 60 }, (_, i) => {
    const v = (i % 12) - 5.5;
    const q = ((i * 7) % 11) - 5;
    return {
      ticker: `T${i}`,
      value: v,
      quality: q,
      growth: 0,
      momentum: 0,
      size: 0,
      realizedForwardPct: 10 * v + 5 * q,
    };
  });
  const r = crossSectionalFactor(rows);
  const valueBeta = r.loadings.find((l) => l.factor === "value")!.beta;
  const qualityBeta = r.loadings.find((l) => l.factor === "quality")!.beta;
  const growthBeta = r.loadings.find((l) => l.factor === "growth")!.beta;
  const checks: Array<[string, boolean]> = [
    ["the fit recovers the value loading's sign and rough scale", valueBeta > 5],
    ["the quality loading recovers too", qualityBeta > 2],
    ["a factor with zero variance in-section reads loading 0", growthBeta === 0],
    ["a clean linear world fits almost perfectly", r.r2 != null && r.r2! > 0.98],
    ["below the 40-row floor the fit abstains", crossSectionalFactor(rows.slice(0, 30)).usable === false],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
