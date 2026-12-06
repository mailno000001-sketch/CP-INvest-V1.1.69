import { mean, percentile } from "./math";
import { mulberry32 } from "./monte-carlo-bands";

export { mulberry32 };

export const BOOTSTRAP_DEFAULT_ITERATIONS = 2000;

export const BOOTSTRAP_MIN_N = 8;

export const BOOTSTRAP_MAX_ITERATIONS = 100000;

export const BOOTSTRAP_DEFAULT_CONFIDENCE = 0.95;

export const BOOTSTRAP_DEFAULT_SEED = 42;

export interface BootstrapCi {

  point: number;

  low: number;

  high: number;

  iterations: number;

  seed: number;

  confidenceLevel: number;

  method: "percentile";

  usableDraws: number;
}

export interface BootstrapOpts {

  iterations?: number;

  seed?: number;

  confidence?: number;
}

function resolveOpts(opts?: BootstrapOpts): {
  iterations: number;
  seed: number;
  confidence: number;
} | null {
  const iterations =
    opts === undefined || opts.iterations === undefined ? BOOTSTRAP_DEFAULT_ITERATIONS : opts.iterations;
  if (typeof iterations !== "number" || !Number.isFinite(iterations) || !Number.isInteger(iterations)) return null;
  if (iterations < 2 || iterations > BOOTSTRAP_MAX_ITERATIONS) return null;

  const seed = opts === undefined || opts.seed === undefined ? BOOTSTRAP_DEFAULT_SEED : opts.seed;
  if (typeof seed !== "number" || !Number.isFinite(seed)) return null;

  const confidence =
    opts === undefined || opts.confidence === undefined ? BOOTSTRAP_DEFAULT_CONFIDENCE : opts.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) return null;
  if (confidence <= 0 || confidence >= 1) return null;

  return { iterations, seed, confidence };
}

export function bootstrapStat(
  stat: (indices: number[]) => number | null,
  n: number,
  opts?: BootstrapOpts
): BootstrapCi | null {
  if (typeof stat !== "function") return null;
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n < BOOTSTRAP_MIN_N || n > BOOTSTRAP_MAX_ITERATIONS) return null;
  const resolved = resolveOpts(opts);
  if (resolved === null) return null;
  const { iterations, seed, confidence: c } = resolved;

  const point = stat(Array.from({ length: n }, (_, i) => i));
  if (point === null || point === undefined || !Number.isFinite(point)) return null;

  const rng = mulberry32(seed);
  const draws: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const indices = new Array<number>(n);
    for (let i = 0; i < n; i++) indices[i] = Math.floor(rng() * n);
    const d = stat(indices);
    if (d === null || d === undefined || !Number.isFinite(d)) continue;
    draws.push(d);
  }

  if (draws.length < 2) return null;

  const alpha = (1 - c) / 2;
  const low = percentile(draws, alpha * 100);
  const high = percentile(draws, 100 - alpha * 100);
  if (low === null || high === null) return null;

  return {
    point,
    low,
    high,
    iterations,
    seed,
    confidenceLevel: c,
    method: "percentile",
    usableDraws: draws.length,
  };
}

export function bootstrapCi(
  values: Array<number | null>,
  opts?: BootstrapOpts
): BootstrapCi | null {
  if (!Array.isArray(values)) return null;
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (v.length < BOOTSTRAP_MIN_N) return null;
  return bootstrapStat((indices) => mean(indices.map((i) => v[i])), v.length, opts);
}

export const BOOTSTRAP_MASTER_VOTES_MIN_N = 2;

export interface MasterConsensusBootstrapCi extends BootstrapCi {

  votes: number;
}

export function bootstrapMasterConsensusCi(
  votes: Array<{ score: number; weight: number }>,
  shrinkWeight: number,
  priorScore: number,
  opts?: BootstrapOpts
): MasterConsensusBootstrapCi | null {
  if (!Array.isArray(votes)) return null;
  const v = votes.filter(
    (x) => x != null && typeof x.score === "number" && Number.isFinite(x.score) && typeof x.weight === "number" && Number.isFinite(x.weight) && x.weight > 0,
  );
  if (v.length < BOOTSTRAP_MASTER_VOTES_MIN_N) return null;
  const totalWeight = v.reduce((s, x) => s + x.weight, 0);
  if (!(totalWeight > 0)) return null;
  if (typeof shrinkWeight !== "number" || !Number.isFinite(shrinkWeight) || shrinkWeight < 0 || shrinkWeight > 1) return null;
  if (typeof priorScore !== "number" || !Number.isFinite(priorScore)) return null;
  const resolved = resolveOpts(opts);
  if (resolved === null) return null;
  const { iterations, seed, confidence: c } = resolved;

  const consensusOf = (indices: number[]): number | null => {
    let sw = 0;
    let tw = 0;
    for (const i of indices) {
      if (i < 0 || i >= v.length) return null;
      sw += v[i].score * v[i].weight;
      tw += v[i].weight;
    }
    if (!(tw > 0)) return null;
    const raw = sw / tw;
    return shrinkWeight * raw + (1 - shrinkWeight) * priorScore;
  };

  const point = consensusOf(Array.from({ length: v.length }, (_, i) => i));
  if (point === null || !Number.isFinite(point)) return null;

  const rng = mulberry32(seed);
  const draws: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const indices = new Array<number>(v.length);
    for (let i = 0; i < v.length; i++) indices[i] = Math.floor(rng() * v.length);
    const d = consensusOf(indices);
    if (d === null || !Number.isFinite(d)) continue;
    draws.push(d);
  }

  if (draws.length < 2) return null;

  const alpha = (1 - c) / 2;
  const low = percentile(draws, alpha * 100);
  const high = percentile(draws, 100 - alpha * 100);
  if (low === null || high === null) return null;

  return {
    point,
    low,
    high,
    iterations,
    seed,
    confidenceLevel: c,
    method: "percentile",
    usableDraws: draws.length,
    votes: v.length,
  };
}
