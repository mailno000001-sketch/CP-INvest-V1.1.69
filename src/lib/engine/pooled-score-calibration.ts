import { roundTo } from "./math";

export interface PooledCalibrationPair {
  score: number;
  realizedForwardPct: number;
}

export interface PooledBand {

  bandLow: number;
  n: number;

  expectedPct: number | null;

  rawIsotonicPct: number | null;
  note: string;
}

export interface PooledScoreCalibrationResult {
  usable: boolean;
  pairsRead: number;
  pairsUsed: number;
  pooledMeanPct: number | null;
  bands: PooledBand[];
  note: string;
}

export const POOLED_MIN_PAIRS = 100;

export const POOLED_SHRINK_K = 30;

export function pavaFit(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  if (n === 0) return [];

  const idx = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x || a.i - b.i);
  const blocks: Array<{ y: number; w: number }> = [];
  const blockOf = new Array<number>(n).fill(0);
  for (let k = 0; k < n; k++) {
    blocks.push({ y: ys[idx[k]!.i]!, w: 1 });
    const bi = blocks.length - 1;
    blockOf[k] = bi;

    while (blocks.length > 1 && blocks[blocks.length - 2]!.y > blocks[blocks.length - 1]!.y) {
      const a = blocks[blocks.length - 2]!;
      const b = blocks[blocks.length - 1]!;
      blocks.splice(blocks.length - 2, 2, { y: (a.y * a.w + b.y * b.w) / (a.w + b.w), w: a.w + b.w });
      for (let z = 0; z <= k; z++) if (blockOf[z] === blocks.length) blockOf[z] = blocks.length - 1;
      for (let z = 0; z < n; z++) if (blockOf[z] === bi) blockOf[z] = blocks.length - 1;
    }
  }
  const fitted = new Array<number>(n).fill(0);
  for (let k = 0; k < n; k++) fitted[idx[k]!.i] = blocks[blockOf[k]]!.y;
  return fitted;
}

export function pooledScoreCalibration(pairs: ReadonlyArray<PooledCalibrationPair>): PooledScoreCalibrationResult {
  const raw = Array.isArray(pairs) ? pairs : [];
  const clean = raw.filter(
    (p) => p != null && typeof p.score === "number" && Number.isFinite(p.score) && typeof p.realizedForwardPct === "number" && Number.isFinite(p.realizedForwardPct),
  );
  const refusal = (note: string): PooledScoreCalibrationResult => ({
    usable: false,
    pairsRead: raw.length,
    pairsUsed: clean.length,
    pooledMeanPct: null,
    bands: Array.from({ length: 10 }, (_, b) => ({
      bandLow: b * 10,
      n: 0,
      expectedPct: null,
      rawIsotonicPct: null,
      note: "map abstained",
    })),
    note,
  });
  if (clean.length < POOLED_MIN_PAIRS) {
    return refusal(
      `only ${clean.length} complete pair(s) (< ${POOLED_MIN_PAIRS}) — a pooled map from fewer is decoration; the per-band reading appears as the ledger matures`,
    );
  }
  const pooledMean = clean.reduce((s, p) => s + p.realizedForwardPct, 0) / clean.length;

  const xs = clean.map((p) => Math.max(0, Math.min(100, p.score)));
  const ys = clean.map((p) => p.realizedForwardPct);
  const fitted = pavaFit(xs, ys);

  const bands: PooledBand[] = [];
  for (let b = 0; b < 10; b++) {
    const lo = b * 10;
    const hi = b === 9 ? 100.0001 : (b + 1) * 10;
    const idxs: number[] = [];
    clean.forEach((p, i) => {
      if (xs[i]! >= lo && xs[i]! < hi) idxs.push(i);
    });
    if (idxs.length === 0) {
      bands.push({
        bandLow: lo,
        n: 0,
        expectedPct: Number(roundTo(pooledMean, 2) ?? 0),
        rawIsotonicPct: null,
        note: "no matured pair in this band — reads the pooled mean (borrowed strength, named)",
      });
      continue;
    }
    const rawIso = idxs.reduce((s, i) => s + fitted[i]!, 0) / idxs.length;
    const shrink = idxs.length / (idxs.length + POOLED_SHRINK_K);
    const expected = shrink * rawIso + (1 - shrink) * pooledMean;
    bands.push({
      bandLow: lo,
      n: idxs.length,
      expectedPct: roundTo(expected, 2) ?? null,
      rawIsotonicPct: roundTo(rawIso, 2) ?? null,
      note:
        `n=${idxs.length}, EB-shrunk ${(shrink * 100).toFixed(0)}% toward its own isotonic reading and ${(((1 - shrink) * 100)).toFixed(0)}% toward the pooled mean ${pooledMean.toFixed(2)}%`,
    });
  }
  return {
    usable: true,
    pairsRead: raw.length,
    pairsUsed: clean.length,
    pooledMeanPct: roundTo(pooledMean, 2) ?? null,
    bands,
    note:
      `pooled isotonic map over ${clean.length} matured (score, realized) pair(s) — monotone by PAVA construction, EB-shrunk per band (K=${POOLED_SHRINK_K}), empty bands borrow the pooled mean · the survivorship caveat applies (delisted losers are absent from the pairs)`,
  };
}

export function pooledCalibrationSelfTest(): { allPass: boolean; passed: number; failed: number } {

  const pairs: PooledCalibrationPair[] = Array.from({ length: 150 }, (_, i) => ({
    score: (i * 13) % 101,
    realizedForwardPct: ((i * 13) % 101) * 0.3 - 15,
  }));
  const r = pooledScoreCalibration(pairs);
  const low = r.bands[0]!;
  const high = r.bands[9]!;
  const checks: Array<[string, boolean]> = [
    ["the map is usable at 150 pairs", r.usable],
    ["a monotone world calibrates monotone: the top band beats the bottom", (high.expectedPct ?? 0) > (low.expectedPct ?? 0)],
    ["empty bands borrow the pooled mean, named", r.bands.some((b) => b.n === 0) === false || r.bands.every((b) => b.n > 0 || b.note.includes("pooled mean"))],
    ["below the floor the map abstains", pooledScoreCalibration(pairs.slice(0, 50)).usable === false],
    ["PAVA recovers a constant series exactly", pavaFit([1, 2, 3], [5, 5, 5]).every((v) => v === 5)],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
