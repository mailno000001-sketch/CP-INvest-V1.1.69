import { roundTo } from "./math";
import { normalCdf } from "./skill-score";
import { bandHalfWidthAnnual, type Confidence } from "./forward-prediction";

export interface ProbabilityPair {

  pUp: number;

  outcome: 0 | 1;
}

export interface ProbabilityCalibrationFit {

  n: number;

  knots: number[];

  values: number[];

  shrinkWeight: number;

  factors: string[];
}

export const PROB_CALIBRATION_MIN_PAIRS = 30;

export const PROB_CALIBRATION_SHRINK_K = 10;

export const PROB_POOL_SHRINK_K = 20;

export function reliabilityHalfWidthOfBand(
  bullPct: number | null | undefined,
  bearPct: number | null | undefined,
  confidence?: string | null,
): number {
  if (
    typeof bullPct === "number" &&
    Number.isFinite(bullPct) &&
    typeof bearPct === "number" &&
    Number.isFinite(bearPct) &&
    bullPct > bearPct
  ) {
    return (bullPct - bearPct) / 2;
  }
  const tier: Confidence = confidence === "HIGH" ? "HIGH" : confidence === "LOW" ? "LOW" : "MEDIUM";
  return bandHalfWidthAnnual(tier) * 100;
}

export function bandImpliedPUpPct(input: {
  basePct: number;
  bullPct?: number | null;
  bearPct?: number | null;
  confidence?: string | null;
}): number | null {
  if (typeof input?.basePct !== "number" || !Number.isFinite(input.basePct)) return null;
  const halfWidthPct = reliabilityHalfWidthOfBand(input.bullPct, input.bearPct, input.confidence);
  if (!(halfWidthPct > 0)) return null;
  const pUp = normalCdf(input.basePct / halfWidthPct);
  return Number.isFinite(pUp) ? pUp * 100 : null;
}

export function fitProbabilityCalibration(pairs: ProbabilityPair[]): ProbabilityCalibrationFit | null {
  const raw = Array.isArray(pairs) ? pairs : [];
  const clean: ProbabilityPair[] = [];
  for (const p of raw) {
    if (p == null) continue;
    const u = (p as ProbabilityPair).pUp;
    const o = (p as ProbabilityPair).outcome;
    if (typeof u !== "number" || !Number.isFinite(u) || u < 0 || u > 1) continue;
    if (o !== 0 && o !== 1) continue;
    clean.push({ pUp: u, outcome: o });
  }
  const excluded = raw.length - clean.length;
  const n = clean.length;
  if (n < PROB_CALIBRATION_MIN_PAIRS) return null;

  const sorted = [...clean].sort((a, b) => a.pUp - b.pUp || a.outcome - b.outcome);

  const knots: number[] = [];
  const blocks: Array<{ x: number; sum: number; count: number }> = [];
  for (const p of sorted) {
    const top = blocks.length - 1;
    if (top >= 0 && blocks[top]!.x === p.pUp) {
      blocks[top]!.sum += p.outcome;
      blocks[top]!.count += 1;
    } else {
      knots.push(p.pUp);
      blocks.push({ x: p.pUp, sum: p.outcome, count: 1 });
    }
  }
  const distinct = blocks.length;

  const emitted: Array<{ x: number; sum: number; count: number; xs: number[] }> = [];
  let merges = 0;
  for (const b of blocks) {
    emitted.push({ x: b.x, sum: b.sum, count: b.count, xs: [b.x] });
    while (emitted.length >= 2) {
      const prev = emitted[emitted.length - 2]!;
      const last = emitted[emitted.length - 1]!;
      if (prev.sum / prev.count > last.sum / last.count) {
        prev.sum += last.sum;
        prev.count += last.count;
        prev.xs.push(...last.xs);
        emitted.pop();
        merges++;
      } else {
        break;
      }
    }
  }

  const pooledByKnot = new Map<number, number>();
  for (const e of emitted) {
    const mean = e.sum / e.count;
    for (const x of e.xs) pooledByKnot.set(x, mean);
  }

  const shrinkWeight = n / (n + PROB_CALIBRATION_SHRINK_K);
  const values = knots.map((k) => (1 - shrinkWeight) * k + shrinkWeight * (pooledByKnot.get(k) as number));

  const factors: string[] = [];
  if (excluded > 0) factors.push(`${excluded} non-probability pair(s) excluded — pUp outside [0,1] or a non-Bernoulli outcome, never propagated`);
  factors.push(`n = ${n} matured (pUp, outcome) pairs — the ${PROB_CALIBRATION_MIN_PAIRS}-pair floor met`);
  factors.push(
    `${distinct} distinct stated probabilit${distinct === 1 ? "y" : "ies"} after deduplication (equal pUps pooled, weighted by their call counts)`,
  );
  if (merges > 0) {
    factors.push(`PAVA pooled ${merges} violator merge${merges === 1 ? "" : "s"} into ${emitted.length} final block${emitted.length === 1 ? "" : "s"} (blocks weighted by their pair counts)`);
  } else {
    factors.push("PAVA: already non-decreasing — no pooling needed (the fit is the observed up-rates themselves)");
  }
  factors.push(
    `shrink weight w = n/(n+${PROB_CALIBRATION_SHRINK_K}) = ${roundTo(shrinkWeight, 4)} toward the identity map (prior: the stated probability honest; empirical: the PAVA fit)`,
  );
  factors.push(
    `knots span [${roundTo(knots[0]!, 4)}, ${roundTo(knots[knots.length - 1]!, 4)}] — outside the span the map extrapolates FLAT (the pool has no evidence there, never a projected slope)`,
  );

  return { n, knots, values, shrinkWeight, factors };
}

export function applyProbabilityCalibration(fit: ProbabilityCalibrationFit, pUp: number): number {
  const k = fit?.knots;
  const v = fit?.values;
  if (!Array.isArray(k) || !Array.isArray(v) || k.length === 0 || k.length !== v.length) {
    return pUp;
  }
  for (let i = 0; i < k.length; i++) {
    if (!Number.isFinite(k[i]) || !Number.isFinite(v[i])) return pUp;
  }
  if (!Number.isFinite(pUp)) return pUp;
  if (pUp <= k[0]!) return v[0]!;
  const last = k.length - 1;
  if (pUp >= k[last]!) return v[last]!;
  let i = 0;
  while (i < last - 1 && pUp > k[i + 1]!) i++;
  if (pUp === k[i]!) return v[i]!;
  if (pUp === k[i + 1]!) return v[i + 1]!;
  const span = k[i + 1]! - k[i]!;
  if (span <= 0) return v[i]!;
  const t = (pUp - k[i]!) / span;
  return v[i]! + (v[i + 1]! - v[i]!) * t;
}

export interface PooledCalibrationLevel {
  level: "market" | "sector" | "own";

  n: number;
}

export interface PooledProbabilityCalibration {

  calibratedPUp: number;

  weights: { market: number; sector: number; own: number };

  levels: PooledCalibrationLevel[];

  note: string;
}

export function pooledProbabilityCalibration(input: {

  pUp: number;

  market?: ProbabilityCalibrationFit | null;

  sector?: ProbabilityCalibrationFit | null;

  own?: ProbabilityCalibrationFit | null;
}): PooledProbabilityCalibration | null {
  const pUp = input?.pUp;
  if (typeof pUp !== "number" || !Number.isFinite(pUp) || pUp < 0 || pUp > 1) return null;
  const market = input.market ?? null;
  const sector = input.sector ?? null;
  const own = input.own ?? null;
  if (market === null && sector === null && own === null) return null;

  let effective = (p: number): number => p;
  const levels: PooledCalibrationLevel[] = [];
  let wMarket = 0;
  let wSector = 0;
  let wOwn = 0;

  if (market !== null) {
    const marketMap = (p: number): number => applyProbabilityCalibration(market, p);
    effective = marketMap;
    wMarket = 1;
    levels.push({ level: "market", n: market.n });
    if (sector !== null) {
      const wS = sector.n / (sector.n + PROB_POOL_SHRINK_K);
      const sectorMap = (p: number): number => applyProbabilityCalibration(sector, p);
      const marketEffective = effective;
      effective = (p: number): number => (1 - wS) * marketEffective(p) + wS * sectorMap(p);
      wMarket = 1 - wS;
      wSector = wS;
      levels.push({ level: "sector", n: sector.n });
      if (own !== null) {
        const wO = own.n / (own.n + PROB_POOL_SHRINK_K);
        const ownMap = (p: number): number => applyProbabilityCalibration(own, p);
        const sectorEffective = effective;
        effective = (p: number): number => (1 - wO) * sectorEffective(p) + wO * ownMap(p);
        wMarket = (1 - wO) * wMarket;
        wSector = (1 - wO) * wSector;
        wOwn = wO;
        levels.push({ level: "own", n: own.n });
      }
    } else if (own !== null) {

      const wO = own.n / (own.n + PROB_POOL_SHRINK_K);
      const ownMap = (p: number): number => applyProbabilityCalibration(own, p);
      const marketEffective = effective;
      effective = (p: number): number => (1 - wO) * marketEffective(p) + wO * ownMap(p);
      wMarket = 1 - wO;
      wOwn = wO;
      levels.push({ level: "own", n: own.n });
    }
  } else if (sector !== null) {

    const sectorMap = (p: number): number => applyProbabilityCalibration(sector, p);
    effective = sectorMap;
    wSector = 1;
    levels.push({ level: "sector", n: sector.n });
    if (own !== null) {
      const wO = own.n / (own.n + PROB_POOL_SHRINK_K);
      const ownMap = (p: number): number => applyProbabilityCalibration(own, p);
      const sectorEffective = effective;
      effective = (p: number): number => (1 - wO) * sectorEffective(p) + wO * ownMap(p);
      wSector = 1 - wO;
      wOwn = wO;
      levels.push({ level: "own", n: own.n });
    }
  } else {

    const ownMap = (p: number): number => applyProbabilityCalibration(own!, p);
    effective = ownMap;
    wOwn = 1;
    levels.push({ level: "own", n: own!.n });
  }

  const calibratedPUp = effective(pUp);
  if (!Number.isFinite(calibratedPUp)) return null;

  const pct = (x: number): string => `${Math.round(x * 1000) / 10}%`;
  const parts: string[] = [];
  for (const lv of levels) {
    parts.push(`${lv.level} n=${lv.n}`);
  }
  const note =
    `hierarchically pooled calibration: ${pct(calibratedPUp)} up (raw ${pct(pUp)}) — ` +
    `levels ${parts.join(" · ")}; weights market ${pct(wMarket)} · sector ${pct(wSector)} · own ${pct(wOwn)} ` +
    `(each level shrunk toward its parent by n/(n+${PROB_POOL_SHRINK_K}) — thin pools lean on the coarser level, the hierarchical growth posterior's own arithmetic)`;

  return { calibratedPUp, weights: { market: wMarket, sector: wSector, own: wOwn }, levels, note };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function probCalibrationSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("half-width-of-band", "(bull − bear)/2 when the band exists", "bull 30, bear −10", 20, reliabilityHalfWidthOfBand(30, -10, "LOW"), 0.001));
  checks.push(c("half-width-nominal-medium", "no band → the tier's nominal annual band (MEDIUM 18)", "no band, MEDIUM", 18, reliabilityHalfWidthOfBand(null, null, "MEDIUM"), 0.001));
  checks.push(c("half-width-nominal-unknown", "an unknown tier reads MEDIUM (the mapping's middle)", "no band, 'REFUSED'", 18, reliabilityHalfWidthOfBand(null, null, "REFUSED"), 0.001));
  checks.push(c("half-width-nominal-low", "LOW tier → 24", "no band, LOW", 24, reliabilityHalfWidthOfBand(undefined, undefined, "LOW"), 0.001));

  checks.push(c("band-implied-pup", "Φ(12/20) × 100 (the skill-score rail)", "base 12, band ±20", 72.57468822, bandImpliedPUpPct({ basePct: 12, bullPct: 30, bearPct: -10 }) ?? -1, 0.001));
  checks.push(c("band-implied-degenerate-band", "bull == bear → the nominal tier (the stored-band convention): Φ(12/18) × 100 = 74.75", "bull == bear", 74.7508, bandImpliedPUpPct({ basePct: 12, bullPct: 10, bearPct: 10 }) ?? -1, 0.01));
  checks.push(c("band-implied-nominal", "no band → Φ(10/18) × 100 = 71.07…", "base 10, MEDIUM", 71.0743, bandImpliedPUpPct({ basePct: 10, confidence: "MEDIUM" }) ?? -1, 0.01));

  const up30: ProbabilityPair[] = Array.from({ length: 30 }, () => ({ pUp: 0.6, outcome: 1 as const }));
  const fitUp = fitProbabilityCalibration(up30);
  checks.push(c("fit-all-up-value", "30×(0.6, up) → knot 0.6, value 0.25×0.6 + 0.75×1 = 0.90", "30 pairs", 0.9, fitUp === null ? -1 : fitUp.values[0] ?? -1, 0.0001));
  checks.push(c("fit-all-up-flat", "one knot → flat everywhere: apply(0.2) = 0.90 too", "apply at 0.2", 0.9, fitUp === null ? -1 : applyProbabilityCalibration(fitUp, 0.2), 0.0001));

  const down30: ProbabilityPair[] = Array.from({ length: 30 }, () => ({ pUp: 0.6, outcome: 0 as const }));
  const fitDown = fitProbabilityCalibration(down30);
  checks.push(c("fit-all-down-value", "30×(0.6, down) → 0.25×0.6 + 0.75×0 = 0.15", "30 pairs", 0.15, fitDown === null ? -1 : fitDown.values[0] ?? -1, 0.0001));

  const identity: ProbabilityPair[] = [
    ...Array.from({ length: 8 }, () => ({ pUp: 0.2, outcome: 0 as const })),
    ...Array.from({ length: 2 }, () => ({ pUp: 0.2, outcome: 1 as const })),
    ...Array.from({ length: 5 }, () => ({ pUp: 0.5, outcome: 0 as const })),
    ...Array.from({ length: 5 }, () => ({ pUp: 0.5, outcome: 1 as const })),
    ...Array.from({ length: 2 }, () => ({ pUp: 0.8, outcome: 0 as const })),
    ...Array.from({ length: 8 }, () => ({ pUp: 0.8, outcome: 1 as const })),
  ];
  const fitIdentity = fitProbabilityCalibration(identity);
  checks.push(c("fit-identity-values", "outcomes match the pUps → the identity map, knot-for-knot", "30 pairs, 3 knots", 1, fitIdentity !== null && Math.abs(fitIdentity.values[0]! - 0.2) < 1e-9 && Math.abs(fitIdentity.values[1]! - 0.5) < 1e-9 && Math.abs(fitIdentity.values[2]! - 0.8) < 1e-9 ? 1 : 0, 0.001));

  checks.push(c("fit-identity-interp", "linear between knots: apply(0.65) = 0.65", "apply at 0.65", 0.65, fitIdentity === null ? -1 : applyProbabilityCalibration(fitIdentity, 0.65), 0.0001));

  const violator: ProbabilityPair[] = [
    ...Array.from({ length: 6 }, () => ({ pUp: 0.8, outcome: 0 as const })),
    ...Array.from({ length: 9 }, () => ({ pUp: 0.8, outcome: 1 as const })),
    ...Array.from({ length: 11 }, () => ({ pUp: 0.9, outcome: 0 as const })),
    ...Array.from({ length: 4 }, () => ({ pUp: 0.9, outcome: 1 as const })),
  ];
  const fitViolator = fitProbabilityCalibration(violator);
  checks.push(c("fit-violator-pooled", "the violator pools to (9+4)/30 = 0.43333; knot 0.8 → 0.525", "30 pairs", 0.525, fitViolator === null ? -1 : fitViolator.values[0] ?? -1, 0.0001));
  checks.push(c("fit-violator-monotone", "knot 0.9 → 0.25×0.9 + 0.75×0.43333 = 0.55 ≥ 0.525", "30 pairs", 0.55, fitViolator === null ? -1 : fitViolator.values[1] ?? -1, 0.0001));

  const thin: ProbabilityPair[] = Array.from({ length: 29 }, () => ({ pUp: 0.6, outcome: 1 as const }));
  checks.push(c("fit-floor-null", "29 pairs < 30 → null (the honest abstain)", "29 pairs", null, fitProbabilityCalibration(thin) === null ? null : -1));

  const junky: ProbabilityPair[] = [...thin, { pUp: 1.5, outcome: 1 }, { pUp: Number.NaN, outcome: 0 } as unknown as ProbabilityPair];
  checks.push(c("fit-junk-excluded", "29 good + 2 junk → still 29 usable → null", "31 raw pairs", null, fitProbabilityCalibration(junky) === null ? null : -1));

  const marketFit = fitIdentity;
  const sectorFit = fitUp;
  const ownFit = fitDown;
  const pooled = pooledProbabilityCalibration({ pUp: 0.6, market: marketFit ?? null, sector: { ...(sectorFit as ProbabilityCalibrationFit), n: 20 }, own: { ...(ownFit as ProbabilityCalibrationFit), n: 20 } });
  checks.push(c("pool-chain-value", "0.5×(0.5×0.6 + 0.5×0.9) + 0.5×0.15 = 0.45", "market 30 · sector 20 · own 20", 0.45, pooled === null ? -1 : pooled.calibratedPUp, 0.0001));
  checks.push(c("pool-chain-weights", "own 0.5 · sector 0.25 · market 0.25 (sum 1)", "the chain weights", 1, pooled !== null && Math.abs(pooled.weights.own - 0.5) < 1e-9 && Math.abs(pooled.weights.sector - 0.25) < 1e-9 && Math.abs(pooled.weights.market - 0.25) < 1e-9 ? 1 : 0, 0.001));

  const pooledNoOwn = pooledProbabilityCalibration({ pUp: 0.6, market: marketFit ?? null, sector: { ...(sectorFit as ProbabilityCalibrationFit), n: 20 }, own: null });
  checks.push(c("pool-zero-own-still-calibrated", "own absent → 0.5×M(0.6) + 0.5×S(0.6) = 0.75 (the wall came down)", "market 30 · sector 20 · own 0", 0.75, pooledNoOwn === null ? -1 : pooledNoOwn.calibratedPUp, 0.0001));
  checks.push(c("pool-market-only", "market only → M(p) stands alone: 0.6", "market 30 only", 0.6, (pooledProbabilityCalibration({ pUp: 0.6, market: marketFit ?? null }) ?? { calibratedPUp: -1 }).calibratedPUp, 0.0001));
  checks.push(c("pool-all-absent-null", "no level → null (the honest abstain)", "all null", null, pooledProbabilityCalibration({ pUp: 0.6 }) === null ? null : -1));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
