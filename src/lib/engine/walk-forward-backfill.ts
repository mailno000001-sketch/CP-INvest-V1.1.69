import type { ForwardPredictionInput } from "./forward-prediction";
import { fieldCagr, roce } from "./metrics";
import { computeMomentumScore } from "./momentum-score";

import { CHECKPOINT_MONTH_MS } from "./prediction-accuracy";

export const PURGED_SPLIT_DEFAULT_HOLDOUT = 0.3;

export const PURGED_SPLIT_DEFAULT_EMBARGO_MONTHS = 1;

export interface PurgedSplitSample {

  atMs: number;

  horizonMonths: number;
}

export interface PurgedSplitResult {

  trainIdx: number[];

  testIdx: number[];

  purgedFromTrain: number;

  embargoedFromTrain: number;
}

export function purgedTrainTestSplit(
  samples: PurgedSplitSample[],
  opts?: { holdoutFraction?: number; embargoMonths?: number },
): PurgedSplitResult | null {

  const safe = (Array.isArray(samples) ? samples : [])
    .map((s, i) => ({ s, i }))
    .filter(
      ({ s }) =>
        s != null && Number.isFinite(s.atMs) && Number.isFinite(s.horizonMonths) && s.horizonMonths > 0,
    );
  const n = safe.length;
  if (n < 2) return null;

  const holdoutFraction =
    typeof opts?.holdoutFraction === "number" && Number.isFinite(opts.holdoutFraction) && opts.holdoutFraction > 0 && opts.holdoutFraction < 1
      ? opts.holdoutFraction
      : PURGED_SPLIT_DEFAULT_HOLDOUT;
  const embargoMonths =
    typeof opts?.embargoMonths === "number" && Number.isFinite(opts.embargoMonths) && opts.embargoMonths >= 0
      ? opts.embargoMonths
      : PURGED_SPLIT_DEFAULT_EMBARGO_MONTHS;

  const order = [...safe].sort((a, b) => a.s.atMs - b.s.atMs || a.i - b.i);
  const testCount = Math.max(1, Math.floor(n * holdoutFraction));
  const testSet = new Set(order.slice(n - testCount).map((o) => o.i));
  const testStartMs = order[n - testCount].s.atMs;
  const embargoMs = embargoMonths * CHECKPOINT_MONTH_MS;

  const trainIdx: number[] = [];
  let purgedFromTrain = 0;
  let embargoedFromTrain = 0;
  for (const { s, i } of order) {
    if (testSet.has(i)) continue;
    const outcomeEndMs = s.atMs + s.horizonMonths * CHECKPOINT_MONTH_MS;
    if (outcomeEndMs > testStartMs) {
      purgedFromTrain += 1;
      continue;
    }
    if (outcomeEndMs > testStartMs - embargoMs) {
      embargoedFromTrain += 1;
      continue;
    }
    trainIdx.push(i);
  }
  return {
    trainIdx,
    testIdx: [...testSet],
    purgedFromTrain,
    embargoedFromTrain,
  };
}

export const RECONSTRUCTION_DRIVER_KEYS: readonly string[] = [
  "price",
  "earningsCagrPct",
  "revenueCagrPct",
  "rocePct",
  "pe",
  "sectorMedianPe",
  "iiScore",
  "qualityScore",
  "orderMomentumPct",
  "orderWins12m",
  "scoreTrendPct",
  "technicalMomentumPct",
  "insiderNetPct",
  "corporateActionTiltPct",
  "investorConsensusScore",
  "revisionTiltPct",
  "regimeTiltPct",
] as const;

const ABSENT_LEG_LABELS: Record<string, string> = {
  iiScore: "master scores",
  qualityScore: "master scores",
  orderMomentumPct: "order wins",
  orderWins12m: "order wins",
  scoreTrendPct: "score trend",
  insiderNetPct: "insider trades",
  corporateActionTiltPct: "corporate actions",
  investorConsensusScore: "master consensus",
  revisionTiltPct: "analyst consensus",
  regimeTiltPct: "market regime",
};

export interface ReconstructionFyRow {

  year: number;
  fiscalYear: string;
  revenue?: number | null;
  pat?: number | null;
  ebit?: number | null;
  equity?: number | null;
  totalDebt?: number | null;
  cash?: number | null;
  eps?: number | null;
}

export interface ReconstructionCloseRow {

  dateKey: string;
  close: number;

  volume?: number | null;
}

export interface BuildReconstructionInputArgs {

  asOfDate: string;
  ticker: string;
  name: string;

  fyRows: ReconstructionFyRow[];

  priceCloses: ReconstructionCloseRow[];

  benchmarkCloses?: ReconstructionCloseRow[];

  sectorMedianPe?: number | null;

  exitPeContext?: number | null;
}

export interface ReconstructionPlan {

  input: ForwardPredictionInput;
  asOfDate: string;
  fyRowsUsed: number;
  closesUsed: number;

  driversAvailable: number;
  driversTotal: number;

  absentLegs: string[];

  note: string;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function fyEndDateKey(year: number): string {
  return `${year}-03-31`;
}

export const FY_PUBLICATION_LAG_DAYS = 45;

function dateKeyPlusDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

export function fyPublicationDateKey(year: number): string {
  return dateKeyPlusDays(fyEndDateKey(year), FY_PUBLICATION_LAG_DAYS);
}

export function planWalkForwardMonths(args: { today: Date | string; months: number }): string[] {
  const today = typeof args.today === "string" ? new Date(`${args.today.slice(0, 10)}T00:00:00Z`) : args.today;
  const months = Math.max(1, Math.min(120, Math.floor(isNum(args.months) ? args.months : 24)));
  const out: string[] = [];

  let y = today.getUTCFullYear();
  let m = today.getUTCMonth() - 1;
  if (m < 0) {
    m = 11;
    y -= 1;
  }
  for (let i = 0; i < months; i++) {

    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    out.push(`${y}-${String(m + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`);
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
  }
  return out.reverse();
}

export function buildReconstructionInput(args: BuildReconstructionInputArgs): ReconstructionPlan {
  const asOfDate = args.asOfDate;

  const fyRows = (Array.isArray(args.fyRows) ? args.fyRows : [])
    .filter((r) => r != null && isNum(r.year) && fyPublicationDateKey(r.year) <= asOfDate)
    .sort((a, b) => a.year - b.year);

  const closes = (Array.isArray(args.priceCloses) ? args.priceCloses : [])
    .filter((p) => p != null && typeof p.dateKey === "string" && p.dateKey <= asOfDate && isNum(p.close) && (p.close as number) > 0)
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

  const price = closes.length > 0 ? (closes[closes.length - 1].close as number) : null;

  const earningsCagrPct = fieldCagr(fyRows, "pat", 5) ?? fieldCagr(fyRows, "pat", 3);
  const revenueCagrPct = fieldCagr(fyRows, "revenue", 5) ?? fieldCagr(fyRows, "revenue", 3);

  let rocePct: number | null = null;
  {
    const withEbit = fyRows.filter((r) => r.ebit != null && isNum(r.ebit));
    if (withEbit.length > 0) {
      const latest = withEbit[withEbit.length - 1];
      const prevIdx = fyRows.indexOf(latest) - 1;
      const prev = prevIdx >= 0 ? fyRows[prevIdx] : undefined;
      rocePct = roce(latest, prev);
    }
  }

  let pe: number | null = null;
  if (price !== null && price > 0) {
    for (let i = fyRows.length - 1; i >= 0; i--) {
      const eps = fyRows[i].eps;
      if (isNum(eps)) {
        pe = eps > 0 ? price / eps : null;
        break;
      }
    }
  }

  let technicalMomentumPct: number | null = null;
  if (price !== null && price > 0 && closes.length >= 55) {
    const last50 = closes.slice(-50).map((c) => c.close as number);
    const sma = last50.reduce((s, c) => s + c, 0) / last50.length;
    if (sma > 0) technicalMomentumPct = ((price - sma) / sma) * 100;
  }

  let momentumScore: number | null = null;
  if (closes.length >= 253) {
    const benchmark = (Array.isArray(args.benchmarkCloses) ? args.benchmarkCloses : [])
      .filter((p) => p != null && typeof p.dateKey === "string" && p.dateKey <= asOfDate && isNum(p.close) && (p.close as number) > 0)
      .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0))
      .map((p) => p.close as number);
    const result = computeMomentumScore({
      closes: closes.map((c) => c.close as number),
      volumes: closes.map((c) => (c.volume == null ? null : Number(c.volume))),
      ...(benchmark.length >= 253 ? { benchmarkCloses: benchmark } : {}),
      price,
    });
    momentumScore = result.score;
  }

  const sectorMedianPe = isNum(args.sectorMedianPe) ? (args.sectorMedianPe as number) : null;
  const exitPeContext = isNum(args.exitPeContext) && (args.exitPeContext as number) > 0 ? (args.exitPeContext as number) : null;

  const input: ForwardPredictionInput = {
    ticker: args.ticker,
    name: args.name,
    price,
    earningsCagrPct,
    revenueCagrPct,
    rocePct,
    pe,
    sectorMedianPe,
    iiScore: null,
    qualityScore: null,
    orderMomentumPct: null,
    orderWins12m: null,
    scoreTrendPct: null,
    technicalMomentumPct,
    insiderNetPct: null,
    corporateActionTiltPct: null,
    investorConsensusScore: null,
    revisionTiltPct: null,
    regimeTiltPct: null,
    surveillanceTiltPct: null,
    surveillanceStage: null,
    consensusForwardGrowthPct: null,
    momentumScore,
    sentimentScorePct: null,
    consensusGrowthY2Pct: null,
    institutionalTrendPp: null,
    creditRatingTiltPct: null,
    nextResultsInDays: null,
    ...(exitPeContext !== null ? { driverOverrides: { exitPe: exitPeContext } } : {}),
  };

  const available: Record<string, number | null> = {
    price: input.price,
    earningsCagrPct: input.earningsCagrPct,
    revenueCagrPct: input.revenueCagrPct,
    rocePct: input.rocePct,
    pe: input.pe,
    sectorMedianPe: input.sectorMedianPe,
    iiScore: input.iiScore,
    qualityScore: input.qualityScore,
    orderMomentumPct: input.orderMomentumPct,
    orderWins12m: input.orderWins12m,
    scoreTrendPct: input.scoreTrendPct,
    technicalMomentumPct: input.technicalMomentumPct ?? null,
    insiderNetPct: input.insiderNetPct ?? null,
    corporateActionTiltPct: input.corporateActionTiltPct ?? null,
    investorConsensusScore: input.investorConsensusScore ?? null,
    revisionTiltPct: input.revisionTiltPct ?? null,
    regimeTiltPct: input.regimeTiltPct ?? null,
  };
  const driversTotal = RECONSTRUCTION_DRIVER_KEYS.length;
  const driversAvailable = RECONSTRUCTION_DRIVER_KEYS.filter((k) => available[k] != null).length;
  const absentFamilies: string[] = [];
  for (const k of RECONSTRUCTION_DRIVER_KEYS) {
    if (available[k] != null) continue;
    const label = ABSENT_LEG_LABELS[k] ?? k;
    if (!absentFamilies.includes(label)) absentFamilies.push(label);
  }
  const note =
    `reconstructed: ${driversAvailable} of ${driversTotal} drivers available as of ${asOfDate} — ` +
    `${absentFamilies.length > 0 ? `${absentFamilies.join(", ")} leg${absentFamilies.length === 1 ? "" : "s"} absent` : "every leg resolved"} ` +
    `(not knowable then)`;

  return {
    input,
    asOfDate,
    fyRowsUsed: fyRows.length,
    closesUsed: closes.length,
    driversAvailable,
    driversTotal,
    absentLegs: absentFamilies,
    note,
  };
}
