export interface OpenPredictionRow {
  ticker: string;

  basePct: number | null;

  createdAt: Date | string;
}

export const MARKET_ANCHOR_FALLBACK_PCT = 10;

export interface CrossSectionAudit {
  count: number;
  meanBasePct: number;
  medianBasePct: number;
  p90BasePct: number;
  anchorPct: number;

  excessPp: number;

  flag: boolean;
  verdict: "CALIBRATED" | "SYSTEMATICALLY_OPTIMISTIC";

  note: string;
}

export interface AuditOpenPredictionsArgs {
  rows: OpenPredictionRow[];

  marketAnchorPct: number | null;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const round1 = (x: number): number => Math.round(x * 10) / 10;

function nearestRankPercentile(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  const rank = Math.max(1, Math.ceil(p * n));
  return sortedAsc[rank - 1];
}

function medianOf(sortedAsc: number[]): number {
  const n = sortedAsc.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

export function auditOpenPredictions(args: AuditOpenPredictionsArgs): CrossSectionAudit | null {
  const bases = (Array.isArray(args.rows) ? args.rows : [])
    .filter((r) => r != null && isNum(r.basePct))
    .map((r) => r.basePct as number);
  if (bases.length === 0) return null;

  const anchor = isNum(args.marketAnchorPct) ? (args.marketAnchorPct as number) : 0;
  const sortedAsc = [...bases].sort((a, b) => a - b);
  const mean = bases.reduce((s, x) => s + x, 0) / bases.length;
  const median = medianOf(sortedAsc);
  const p90 = nearestRankPercentile(sortedAsc, 0.9);
  const excessPp = round1(mean - anchor);
  const flag = mean > anchor + 10;
  const verdict: CrossSectionAudit["verdict"] = flag ? "SYSTEMATICALLY_OPTIMISTIC" : "CALIBRATED";

  const dp = (x: number): string => `${Math.round(x * 10) / 10}`;
  const note = flag
    ? `the open calls average +${dp(mean)}% against a +${dp(anchor)}% market anchor (+${dp(excessPp)}pp excess, p90 at +${dp(p90)}%) — as a crowd they are systematically optimistic, not independently judged`
    : `the open calls average +${dp(mean)}% against a +${dp(anchor)}% market anchor (+${dp(excessPp)}pp excess, p90 at +${dp(p90)}%) — inside the +10pp tolerance, the crowd reads calibrated`;

  return {
    count: bases.length,
    meanBasePct: Math.round(mean * 100) / 100,
    medianBasePct: Math.round(median * 100) / 100,
    p90BasePct: Math.round(p90 * 100) / 100,
    anchorPct: anchor,
    excessPp,
    flag,
    verdict,
    note,
  };
}
