import { roundTo } from "./math";

export interface IsotonicPair {

  forecastPct: number;

  realizedPct: number;
}

export interface IsotonicFit {

  n: number;

  knots: number[];
  values: number[];

  shrinkWeight: number;

  factors: string[];
}

export const ISOTONIC_MIN_SAMPLES = 25;

export const ISOTONIC_SHRINK_K = 10;

function fin(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function signed(x: number | null | undefined, dp = 1): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const r = roundTo(x, dp);
  return r === null ? "—" : `${x > 0 ? "+" : ""}${r}`.replace("-", "−");
}

export function pavaIsotonic(pairs: IsotonicPair[]): IsotonicFit | null {
  const raw = Array.isArray(pairs) ? pairs : [];
  const clean: IsotonicPair[] = [];
  for (const p of raw) {
    if (p == null) continue;
    const f = fin((p as IsotonicPair).forecastPct);
    const r = fin((p as IsotonicPair).realizedPct);
    if (f === null || r === null) continue;
    clean.push({ forecastPct: f, realizedPct: r });
  }
  const excluded = raw.length - clean.length;
  const n = clean.length;
  if (n < ISOTONIC_MIN_SAMPLES) return null;

  const sorted = [...clean].sort((a, b) => a.forecastPct - b.forecastPct || a.realizedPct - b.realizedPct);

  const knots: number[] = [];
  const blocks: Array<{ x: number; sum: number; count: number }> = [];
  for (const p of sorted) {
    const top = blocks.length - 1;
    if (top >= 0 && blocks[top]!.x === p.forecastPct) {
      blocks[top]!.sum += p.realizedPct;
      blocks[top]!.count += 1;
    } else {
      knots.push(p.forecastPct);
      blocks.push({ x: p.forecastPct, sum: p.realizedPct, count: 1 });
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

  const shrinkWeight = n / (n + ISOTONIC_SHRINK_K);
  const values = knots.map((k) => (1 - shrinkWeight) * k + shrinkWeight * (pooledByKnot.get(k) as number));

  const factors: string[] = [];
  if (excluded > 0) factors.push(`${excluded} non-finite pair(s) excluded — never propagated into the fit`);
  factors.push(`n = ${n} matured (forecast, realized) pairs — the ${ISOTONIC_MIN_SAMPLES}-pair floor met`);
  factors.push(
    `${distinct} distinct forecast${distinct === 1 ? "" : "s"} after deduplication (equal forecasts averaged, duplicates weighted by count)`,
  );
  if (merges > 0) {
    factors.push(`PAVA pooled ${merges} violator merge${merges === 1 ? "" : "s"} into ${emitted.length} final block${emitted.length === 1 ? "" : "s"} (blocks weighted by their pair counts)`);
  } else {
    factors.push("PAVA: already non-decreasing — no pooling needed (the fit is the data itself)");
  }
  factors.push(
    `shrink weight w = n/(n+${ISOTONIC_SHRINK_K}) = ${roundTo(shrinkWeight, 4)} toward the identity map (prior: the engine's own forecast unbiased; empirical: the PAVA fit)`,
  );
  factors.push(
    `knots span [${roundTo(knots[0]!, 2)}, ${roundTo(knots[knots.length - 1]!, 2)}] — outside the span the map extrapolates FLAT (the ledger has no evidence there, never a projected slope)`,
  );

  return { n, knots, values, shrinkWeight, factors };
}

export function applyIsotonic(fit: IsotonicFit, forecastPct: number): number {
  const k = fit?.knots;
  const v = fit?.values;
  if (!Array.isArray(k) || !Array.isArray(v) || k.length === 0 || k.length !== v.length) {
    return forecastPct;
  }
  for (let i = 0; i < k.length; i++) {
    if (!Number.isFinite(k[i]) || !Number.isFinite(v[i])) return forecastPct;
  }
  if (!Number.isFinite(forecastPct)) return forecastPct;
  if (forecastPct <= k[0]!) return v[0]!;
  const last = k.length - 1;
  if (forecastPct >= k[last]!) return v[last]!;

  let i = 0;
  while (i < last - 1 && forecastPct > k[i + 1]!) i++;

  if (forecastPct === k[i]!) return v[i]!;
  if (forecastPct === k[i + 1]!) return v[i + 1]!;
  const span = k[i + 1]! - k[i]!;
  if (span <= 0) return v[i]!;
  const t = (forecastPct - k[i]!) / span;
  return v[i]! + (v[i + 1]! - v[i]!) * t;
}

export function isotonicCalibrationSummary(
  fit: IsotonicFit,
  forecastPct: number,
): { rawPct: number; calibratedPct: number; adjustmentPct: number; note: string } {
  const rawPct = forecastPct;
  const calibratedPct = applyIsotonic(fit, forecastPct);
  const adjustmentPct = calibratedPct - rawPct;
  const note =
    `isotonic recalibration: ${signed(rawPct, 2)}% → ${signed(calibratedPct, 2)}% (${signed(adjustmentPct, 2)}pp from the ledger's monotone map — ` +
    `n = ${fit?.n ?? 0} matured pairs, shrink ${roundTo(fit?.shrinkWeight ?? 0, 2)}, ${Array.isArray(fit?.knots) ? fit.knots.length : 0} knots, ` +
    `flat outside the fitted range; the consumer applies its own defensibility clamp)`;
  return { rawPct, calibratedPct, adjustmentPct, note };
}
