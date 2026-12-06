import { crpsSummary, type CrpsSummary } from "./prediction-accuracy";

export const SKILL_MIN_MATURED = 5;

export interface SkillScoreRow {
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  realizedPct: number | null;

  matured: boolean;
}

export interface SkillScoreResult {

  n: number;

  brierScore: number;

  bandCoverage: number;

  sharpnessPct: number;

  compositeSkill: number;

  note: string;

  crps?: CrpsSummary | null;
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);

export function inverseNormalCdf(p: number): number {
  if (typeof p !== "number" || Number.isNaN(p)) return Number.NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;

  const a = [-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02, 1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00];
  const b = [-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02, 6.680131188771972e01, -1.328068155288572e01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00, -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00, 3.754408661907416e00];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? Number.NaN : x > 0 ? 1 : 0;
  const a1 = 0.31938153;
  const a2 = -0.356563782;
  const a3 = 1.781477937;
  const a4 = -1.821255978;
  const a5 = 1.330274429;
  const p = 0.2316419;
  const phi = Math.exp(-x * x / 2) / SQRT_2PI;
  if (x >= 0) {
    const t = 1 / (1 + p * x);
    return 1 - phi * (a1 * t + a2 * t * t + a3 * t ** 3 + a4 * t ** 4 + a5 * t ** 5);
  }
  return 1 - normalCdf(-x);
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function computeSkillScore(rows: SkillScoreRow[]): SkillScoreResult | null {
  const safeRows = Array.isArray(rows) ? rows : [];

  const usable = safeRows.filter(
    (r) =>
      r != null &&
      r.matured === true &&
      isNum(r.basePct) &&
      isNum(r.bearPct) &&
      isNum(r.bullPct) &&
      isNum(r.realizedPct) &&
      (r.bullPct as number) > (r.bearPct as number),
  );
  if (usable.length < SKILL_MIN_MATURED) return null;

  let brierSum = 0;
  let covered = 0;
  let sharpnessSum = 0;
  for (const r of usable) {
    const halfWidth = ((r.bullPct as number) - (r.bearPct as number)) / 2;
    const pUp = normalCdf((r.basePct as number) / halfWidth);
    const outcome = (r.realizedPct as number) > 0 ? 1 : 0;
    brierSum += (pUp - outcome) * (pUp - outcome);
    sharpnessSum += halfWidth;
    if ((r.bearPct as number) <= (r.realizedPct as number) && (r.realizedPct as number) <= (r.bullPct as number)) {
      covered += 1;
    }
  }
  const n = usable.length;
  const brierScore = brierSum / n;
  const bandCoverage = covered / n;
  const sharpnessPct = sharpnessSum / n;

  const crps = crpsSummary(usable);
  const crpsSkill = crps !== null ? crps.skillScore : null;

  const dp = (x: number): string => (Math.round(x * 100) / 100).toFixed(2);

  let raw: number;
  if (crpsSkill !== null && Number.isFinite(crpsSkill)) {

    raw =
      (1 - brierScore / 0.25) * 0.4 +
      bandCoverage * 0.24 +
      Math.max(0, 1 - sharpnessPct / 40) * 0.16 +
      crpsSkill * 0.2;
  } else {

    raw =
      (1 - brierScore / 0.25) * 0.5 + bandCoverage * 0.3 + Math.max(0, 1 - sharpnessPct / 40) * 0.2;
  }
  const compositeSkill = Math.min(100, Math.max(0, Math.round(100 * raw)));

  let note: string;
  if (crpsSkill !== null && Number.isFinite(crpsSkill)) {
    note =
      `skill ${compositeSkill}/100 (with CRPS) — Brier ${dp(brierScore)} (a coin-flip scores 0.25, lower is better) · ` +
      `band coverage ${(Math.round(bandCoverage * 1000) / 10).toFixed(1)}% · ` +
      `band half-width ${dp(sharpnessPct)}%/yr (narrower is more informative) · ` +
      `CRPS skill ${dp(crpsSkill)} (the band's weighted distribution vs the point-base forecast, 1 − CRPS/CRPS_naive, over ${crps?.n ?? n} calls) · ` +
      `weights 0.40/0.24/0.16/0.20 over ${n} matured call${n === 1 ? "" : "s"}`;
  } else {
    note =
      `skill ${compositeSkill}/100 — Brier ${dp(brierScore)} (a coin-flip scores 0.25, lower is better) · ` +
      `band coverage ${(Math.round(bandCoverage * 1000) / 10).toFixed(1)}% · ` +
      `band half-width ${dp(sharpnessPct)}%/yr (narrower is more informative) over ${n} matured call${n === 1 ? "" : "s"}`;
  }

  const result: SkillScoreResult = { n, brierScore, bandCoverage, sharpnessPct, compositeSkill, note };
  if (crps !== null) result.crps = crps;
  return result;
}

export interface GrinoldPanel {

  ic: number;

  breadth: number;

  expectedIr: number;

  realizedIr: number | null;

  interpretation: string;
}

export const GRINOLD_MIN_BREADTH = 5;

export function grinoldFundamentalLaw(ic: number | null, breadth: number | null, realizedIr?: number | null): GrinoldPanel | null {
  if (ic === null || !Number.isFinite(ic)) return null;
  if (Math.abs(ic) > 1) return null;
  if (breadth === null || !Number.isFinite(breadth)) return null;
  if (breadth < GRINOLD_MIN_BREADTH) return null;
  const expectedIr = ic * Math.sqrt(breadth);

  const realized =
    realizedIr !== null && realizedIr !== undefined && Number.isFinite(realizedIr) ? realizedIr : null;

  const r2 = (x: number): string => (Math.round(x * 100) / 100).toFixed(2);
  const icStr = r2(ic);
  const brStr = Number.isInteger(breadth) ? String(breadth) : r2(breadth);
  const irStr = r2(expectedIr);
  const head = `IC ${icStr} × √${brStr} ≈ ${irStr} expected IR`;

  let body: string;
  const absIr = Math.abs(expectedIr);
  if (ic === 0) {
    body = `an IC of exactly 0 has no lever at any breadth — the law is honest about it: the signal must show rank power first (measure it with spearmanICConfidenceInterval, prediction-accuracy.ts — never a recomputation)`;
  } else if (absIr >= 0.5) {
    body = `institutional-grade expected active return — breadth is the lever an IC this size actually has (the classic Grinold arithmetic: a 0.05 IC needs 200 independent calls a year to run ≈ 0.71)`;
  } else if (absIr >= 0.25) {
    body = `a solid engine by institutional standards (top-quartile active managers run ≈ 0.3–0.5 realized) — breadth is the lever an IC this size actually has`;
  } else if (absIr >= 0.05) {
    body = `modest — either the IC or the breadth must grow before this compounds; remember the √: quadrupling the independent-call count only DOUBLES the expected IR`;
  } else {
    body = `near-zero — at this IC and breadth the expected active return rounds away; grow the IC first (breadth alone cannot rescue it: 4× the calls buys only 2× the IR)`;
  }

  const sign =
    ic < 0
      ? ` The IC is NEGATIVE — a consistently inverted ranking is still information: read |IC| = ${r2(Math.abs(ic))} as the lever and the sign as the direction to flip.`
      : "";

  const law =
    ` The law assumes INDEPENDENT scored calls — correlated calls shrink the effective breadth (pass the independent-call count, not the trade count), and the IC should be the measured spearmanICConfidenceInterval value (prediction-accuracy.ts), never a recomputation.`;

  const echo =
    realized !== null
      ? ` Realized IR ${r2(realized)} vs expected ${irStr} — the law's forecast vs what was actually delivered (a gap in EITHER direction is information about the inputs, not the law).`
      : "";

  return {
    ic,
    breadth,
    expectedIr,
    realizedIr: realized,
    interpretation: `${head} — ${body}.${sign}${law}${echo}`,
  };
}
