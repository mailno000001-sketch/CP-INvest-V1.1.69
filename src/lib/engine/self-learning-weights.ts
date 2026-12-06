import type { FactorContribution, ForwardPredictionInput } from "./forward-prediction";

import { BH_DEFAULT_Q, benjaminiHochberg, pairedTTest, twoSidedPValueFromT } from "./signal-statistics";

import { clamp, mean, stdev } from "./math";

export const LEARNED_WEIGHT_MIN = 0.5;
export const LEARNED_WEIGHT_MAX = 1.5;

export const LEARN_MIN_SAMPLES = 10;

export const FDR_GATE_MIN_SAMPLES = 30;

export const PREDICTION_WEIGHTS_SETTING_KEY = "prediction-weights";

export interface LearnedWeightSet {

  version: number;

  weights: Record<string, number>;
  updatedAt: string;
  stats: {
    evaluatedSnapshots: number;
    factorsAdjusted: number;
  };
}

export interface LearningFactorRow {
  factor: string;
  contributionPct: number | null;
  realizedPct: number;

  realizedExcessPct?: number | null;
  snapshotKey?: string;
}

export interface WeightChange {
  factor: string;
  samples: number;
  agreementRatePct: number;
  oldWeight: number;
  newWeight: number;
  capped: boolean;

  signal: "excess" | "absolute" | "mixed";

  fdrBlocked?: boolean;

  fdrVerdict?: "SURVIVES" | "NOT SIGNIFICANT" | "TOO FEW SAMPLES";
}

export interface LearnWeightsOutcome {
  next: LearnedWeightSet;
  changes: WeightChange[];
  summary: string;

  signal: "excess" | "absolute" | "mixed";
}

export function weightForFactor(weights: Record<string, number> | null | undefined, factor: string): number {
  const w = weights?.[factor];
  return typeof w === "number" && Number.isFinite(w) ? w : 1.0;
}

export function shortFactorLabel(factor: string): string {
  const idx = factor.indexOf(" — ");
  const base = idx > 0 ? factor.slice(0, idx) : factor;
  return base.length > 30 ? `${base.slice(0, 29)}…` : base;
}

export function countAdjustedFactors(weights: Record<string, number>): number {
  return Object.values(weights).filter((w) => typeof w === "number" && Number.isFinite(w) && Math.abs(w - 1) > 1e-9).length;
}

export function emptyWeightSet(nowMs: number): LearnedWeightSet {
  return {
    version: 0,
    weights: {},
    updatedAt: new Date(nowMs).toISOString(),
    stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 },
  };
}

export function parseWeightSet(raw: string): LearnedWeightSet | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const version = o.version;
  if (typeof version !== "number" || !Number.isFinite(version) || !Number.isInteger(version) || version < 0) return null;
  const wObj = o.weights;
  if (wObj === null || typeof wObj !== "object" || Array.isArray(wObj)) return null;
  const weights: Record<string, number> = {};
  for (const [k, v] of Object.entries(wObj as Record<string, unknown>)) {
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    if (v < LEARNED_WEIGHT_MIN - 1e-9 || v > LEARNED_WEIGHT_MAX + 1e-9) return null;
    weights[k] = v;
  }
  const stats = (o.stats ?? {}) as Record<string, unknown>;
  const statNum = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return {
    version,
    weights,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
    stats: { evaluatedSnapshots: statNum(stats.evaluatedSnapshots), factorsAdjusted: statNum(stats.factorsAdjusted) },
  };
}

export function computeLearnedWeights(
  current: LearnedWeightSet | null,
  learningRows: LearningFactorRow[],
  nowMs: number,
): LearnWeightsOutcome {
  const safeRows = Array.isArray(learningRows) ? learningRows : [];
  const fromVersion =
    current !== null && typeof current.version === "number" && Number.isFinite(current.version) && current.version >= 0
      ? Math.floor(current.version)
      : 0;

  const excessLeg = (r: LearningFactorRow): number | null =>
    typeof r?.realizedExcessPct === "number" && Number.isFinite(r.realizedExcessPct) ? r.realizedExcessPct : null;
  const agreesWith = (r: LearningFactorRow, contributionPct: number): boolean => {
    const ex = excessLeg(r);
    return ex !== null ? Math.sign(contributionPct) === Math.sign(ex) : Math.sign(contributionPct) === Math.sign(r.realizedPct);
  };

  const signalOf = (r: LearningFactorRow): number => {
    const ex = excessLeg(r);
    return ex !== null ? ex : r.realizedPct;
  };

  const byFactor = new Map<string, LearningFactorRow[]>();
  for (const r of safeRows) {
    if (typeof r?.factor !== "string" || r.factor.length === 0) continue;
    if (!byFactor.has(r.factor)) byFactor.set(r.factor, []);
    byFactor.get(r.factor)!.push(r);
  }

  interface FactorStat {
    factor: string;
    samples: number;
    agreementRatePct: number;
    oldWeight: number;
    signal: WeightChange["signal"];

    pValue: number | null;
  }
  const stats: FactorStat[] = [];
  let maxSamples = 0;

  let passExcessSamples = 0;
  let passAbsoluteSamples = 0;
  for (const [factor, rows] of byFactor) {
    const samples = rows.filter((r) => typeof r.contributionPct === "number" && Number.isFinite(r.contributionPct));
    maxSamples = Math.max(maxSamples, samples.length);
    if (samples.length === 0) continue;
    let factorExcess = 0;
    const agreements = samples.filter((r) => {
      const hasExcess = excessLeg(r) !== null;
      if (hasExcess) factorExcess += 1;
      return agreesWith(r, r.contributionPct as number);
    }).length;
    passExcessSamples += factorExcess;
    passAbsoluteSamples += samples.length - factorExcess;
    const signal: WeightChange["signal"] =
      factorExcess === samples.length ? "excess" : factorExcess === 0 ? "absolute" : "mixed";
    const agreementRatePct = (agreements / samples.length) * 100;

    let pValue: number | null = null;
    if (samples.length >= FDR_GATE_MIN_SAMPLES) {
      const improvements = samples.map((r) => (r.contributionPct as number) * Math.sign(signalOf(r)));
      const t = pairedTTest(improvements);
      pValue = t === null ? null : twoSidedPValueFromT(t.t);
    }
    stats.push({ factor, samples: samples.length, agreementRatePct, oldWeight: weightForFactor(current?.weights, factor), signal, pValue });
  }

  const family = stats.filter((s) => s.samples >= FDR_GATE_MIN_SAMPLES);
  const bh = benjaminiHochberg({ pValues: family.map((s) => s.pValue), q: BH_DEFAULT_Q });
  const survives = new Map<string, boolean>();
  family.forEach((s, i) => {
    survives.set(s.factor, bh !== null && bh.rejected[i] === true);
  });

  const changes: WeightChange[] = [];
  const nextWeights: Record<string, number> = { ...(current?.weights ?? {}) };
  let cappedCount = 0;
  let belowFloor = 0;
  let fdrSurvived = 0;
  let fdrBlocked = 0;

  for (const s of stats) {
    const { factor, samples, agreementRatePct, oldWeight, signal } = s;
    const eligible = samples >= FDR_GATE_MIN_SAMPLES;
    const survived = eligible ? survives.get(factor) === true : false;
    let newWeight = oldWeight;
    let capped = false;
    let blocked = false;
    let verdict: WeightChange["fdrVerdict"];
    if (eligible) {
      if (survived) {
        fdrSurvived++;
        verdict = "SURVIVES";
      } else {
        fdrBlocked++;
        blocked = true;
        verdict = "NOT SIGNIFICANT";
      }
    } else {
      verdict = "TOO FEW SAMPLES";
    }
    if (samples >= LEARN_MIN_SAMPLES && !blocked) {

      const rawDelta = (agreementRatePct / 100 - 0.5) * 1.0;
      const unclamped = oldWeight + rawDelta;
      newWeight = Math.min(LEARNED_WEIGHT_MAX, Math.max(LEARNED_WEIGHT_MIN, unclamped));
      capped = Math.abs(newWeight - unclamped) > 1e-12;
      if (capped) cappedCount++;
    } else if (samples < LEARN_MIN_SAMPLES) {
      belowFloor++;
    }
    nextWeights[factor] = newWeight;
    changes.push({
      factor,
      samples,
      agreementRatePct,
      oldWeight,
      newWeight,
      capped,
      signal,
      fdrBlocked: blocked,
      fdrVerdict: verdict,
    });
  }

  const passSignal: LearnWeightsOutcome["signal"] =
    passExcessSamples > 0 && passAbsoluteSamples === 0
      ? "excess"
      : passExcessSamples === 0 && passAbsoluteSamples > 0
        ? "absolute"
        : passExcessSamples > 0 && passAbsoluteSamples > 0
          ? "mixed"
          : "absolute";

  changes.sort((a, b) => b.samples - a.samples || a.factor.localeCompare(b.factor));

  const keys = new Set<string>();
  for (const r of safeRows) {
    if (typeof r.snapshotKey === "string" && r.snapshotKey.length > 0) keys.add(r.snapshotKey);
  }
  const evaluatedSnapshots = keys.size > 0 ? keys.size : maxSamples;

  const adjusted = changes.filter((c) => Math.abs(c.newWeight - c.oldWeight) > 1e-9);
  const gained = adjusted.filter((c) => c.newWeight > 1).sort((a, b) => b.newWeight - a.newWeight);
  const lost = adjusted.filter((c) => c.newWeight < 1).sort((a, b) => a.newWeight - b.newWeight);

  const signalLine =
    `signal: ${passSignal} — ` +
    (passSignal === "excess"
      ? "agreement measured against each stock's realized move RELATIVE to the market (the value-added test)"
      : passSignal === "mixed"
        ? "a mix of excess and absolute samples graded row by row (named, never silently mixed)"
        : "no excess legs resolved — agreement measured against the absolute realized move");
  const parts: string[] = [
    `weight set v${fromVersion + 1}: ${adjusted.length} factor(s) adjusted from ${evaluatedSnapshots} evaluated snapshot${evaluatedSnapshots === 1 ? "" : "s"}`,
  ];
  if (adjusted.length > 0) {
    const bits: string[] = [];
    if (gained.length > 0) bits.push(`biggest gain ${shortFactorLabel(gained[0].factor)} ${gained[0].newWeight.toFixed(2)}`);
    if (lost.length > 0) bits.push(`biggest loss ${shortFactorLabel(lost[0].factor)} ${lost[0].newWeight.toFixed(2)}`);
    if (bits.length > 0) parts.push(`— ${bits.join(", ")}`);
    parts.push(
      cappedCount > 0
        ? `every change capped inside [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}] (${cappedCount} hit the cap)`
        : `every change capped inside [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}]`,
    );

    parts.push(
      "OD4 rails: per-pass movement widened to ±50% (was ±25% before 2026-11-03, owner-approved Round-3 Wave 5) — promotion still requires the unchanged champion-challenger DM+DSR gate",
    );
  } else {
    const scored = changes.filter((c) => c.samples >= LEARN_MIN_SAMPLES);
    if (cappedCount > 0) {
      parts.push(
        `— every scored factor is already at its band edge (${cappedCount} clamped at the cap); nothing can move until the agreement rates change`,
      );
    } else if (scored.length > 0) {
      parts.push("— the scored factors sit at the coin-flip line, nothing earned an adjustment");
    } else {
      parts.push(`— no factor has ${LEARN_MIN_SAMPLES}+ scored samples yet; no weight moved`);
    }
  }
  if (belowFloor > 0) {
    parts.push(`${belowFloor} factor(s) below the ${LEARN_MIN_SAMPLES}-sample honesty floor stayed unchanged`);
  }

  if (family.length > 0) {
    parts.push(
      `FDR gate (Benjamini–Hochberg q=${BH_DEFAULT_Q} over ${family.length} testable factor${family.length === 1 ? "" : "s"} at n ≥ ${FDR_GATE_MIN_SAMPLES}): ${fdrSurvived} survived the multiple-testing discipline, ${fdrBlocked} blocked as NOT SIGNIFICANT — noise never becomes learning (try enough factors and some WILL look great by luck)`,
    );
  }
  parts.push(signalLine);

  return {
    next: {
      version: fromVersion + 1,
      weights: nextWeights,
      updatedAt: new Date(nowMs).toISOString(),
      stats: { evaluatedSnapshots, factorsAdjusted: adjusted.length },
    },
    changes,
    summary: parts.join(" "),
    signal: passSignal,
  };
}

export function applyLearnedWeights(
  contributions: FactorContribution[],
  weights: Record<string, number>,
): FactorContribution[] {
  return contributions.map((row) => {
    const w = weightForFactor(weights, row.factor);
    if (row.contributionPct == null || !Number.isFinite(row.contributionPct)) {
      return row;
    }
    if (Math.abs(w - 1) <= 1e-9) return row;
    return {
      ...row,
      contributionPct: row.contributionPct * w,
      note: `${row.note} · learned ×${w.toFixed(2)}`,
    };
  });
}

export function rebuildPredictionInputFromEcho(
  ticker: string,
  priceAtPrediction: number | null,
  echo: Record<string, unknown>,
): ForwardPredictionInput {
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const safeEcho = echo !== null && typeof echo === "object" ? echo : {};
  return {
    ticker,
    name: ticker,
    price: priceAtPrediction != null && priceAtPrediction > 0 ? priceAtPrediction : null,
    earningsCagrPct: num(safeEcho.earningsCagrPct),
    revenueCagrPct: num(safeEcho.revenueCagrPct),
    rocePct: num(safeEcho.rocePct),
    pe: num(safeEcho.pe),
    sectorMedianPe: num(safeEcho.sectorMedianPe),
    iiScore: num(safeEcho.iiScore),
    qualityScore: num(safeEcho.qualityScore),
    orderMomentumPct: num(safeEcho.orderMomentumPct),
    orderWins12m: num(safeEcho.orderWins12m),
    scoreTrendPct: num(safeEcho.scoreTrendPct),
    technicalMomentumPct: num(safeEcho.technicalMomentumPct),
    insiderNetPct: num(safeEcho.insiderNetPct),
    corporateActionTiltPct: num(safeEcho.corporateActionTiltPct),
    investorConsensusScore: num(safeEcho.investorConsensusScore),
    revisionTiltPct: num(safeEcho.revisionTiltPct),
    regimeTiltPct: num(safeEcho.regimeTiltPct),

    frothRegimeTiltPct: num(safeEcho.frothRegimeTiltPct),
    surveillanceTiltPct: num(safeEcho.surveillanceTiltPct),
    surveillanceStage: typeof safeEcho.surveillanceStage === "string" && safeEcho.surveillanceStage.length > 0 ? safeEcho.surveillanceStage : null,
    consensusForwardGrowthPct: num(safeEcho.consensusForwardGrowthPct),
    momentumScore: num(safeEcho.momentumScore),
    sentimentScorePct: num(safeEcho.sentimentScorePct),
    consensusGrowthY2Pct: num(safeEcho.consensusGrowthY2Pct),
    institutionalTrendPp: num(safeEcho.institutionalTrendPp),
    creditRatingTiltPct: num(safeEcho.creditRatingTiltPct),
    nextResultsInDays: num(safeEcho.nextResultsInDays),

    kalmanConsensusGrowthPct: num(safeEcho.kalmanConsensusGrowthPct),
    ouHalfLifeYears: num(safeEcho.ouHalfLifeYears),
    garchVolPct: num(safeEcho.garchVolPct),
    markovRegimeExpectedTiltPct: num(safeEcho.markovRegimeExpectedTiltPct),
    hurstExponent: num(safeEcho.hurstExponent),
  };
}

export const PREDICTION_BIAS_OFFSETS_SETTING_KEY = "prediction-bias-offsets";

export const BIAS_OFFSET_MIN_SAMPLES = 10;

const BIAS_OFFSET_MAX_PCT = 5;

const BIAS_OFFSET_MIN_MEANINGFUL_PP = 1;

export interface BiasLearnRow {

  sector: string | null;

  sizeBucket: string | null;
  basePct: number;
  realizedPct: number;
}

export interface BiasOffsetStore {
  version: number;
  sectors: Record<string, number>;
  sizeBuckets: Record<string, number>;
  updatedAt: string;
  stats: { evaluatedSnapshots: number; bucketsWritten: number };
}

export interface BiasBucketChange {
  kind: "sector" | "sizeBucket";
  bucket: string;
  samples: number;
  meanErrorPp: number;
  oldOffsetPct: number | null;
  newOffsetPct: number | null;
  written: boolean;
  reason: string;
}

export interface BiasLearnOutcome {
  next: BiasOffsetStore;
  changes: BiasBucketChange[];
  summary: string;
}

const clampNum = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export function parseBiasOffsetStore(raw: string): BiasOffsetStore | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const version = o.version;
  if (typeof version !== "number" || !Number.isFinite(version) || !Number.isInteger(version) || version < 0) return null;
  const mapOf = (v: unknown): Record<string, number> | null => {
    if (v === undefined || v === null) return {};
    if (typeof v !== "object" || Array.isArray(v)) return null;
    const out: Record<string, number> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x !== "number" || !Number.isFinite(x)) return null;
      if (Math.abs(x) > BIAS_OFFSET_MAX_PCT + 1e-9) return null;
      out[k] = x;
    }
    return out;
  };
  const sectors = mapOf(o.sectors);
  if (sectors === null) return null;
  const sizeBuckets = mapOf(o.sizeBuckets);
  if (sizeBuckets === null) return null;
  const stats = (o.stats ?? {}) as Record<string, unknown>;
  const statNum = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return {
    version,
    sectors,
    sizeBuckets,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
    stats: { evaluatedSnapshots: statNum(stats.evaluatedSnapshots), bucketsWritten: statNum(stats.bucketsWritten) },
  };
}

export function computeBiasOffsets(
  current: BiasOffsetStore | null,
  rows: BiasLearnRow[],
  nowMs: number,
): BiasLearnOutcome {
  const safeRows = Array.isArray(rows) ? rows.filter((r) => r != null && typeof r.basePct === "number" && Number.isFinite(r.basePct) && typeof r.realizedPct === "number" && Number.isFinite(r.realizedPct)) : [];
  const fromVersion =
    current !== null && Number.isFinite(current.version) && current.version >= 0 ? Math.floor(current.version) : 0;
  const prevSectors: Record<string, number> = { ...(current?.sectors ?? {}) };
  const prevBuckets: Record<string, number> = { ...(current?.sizeBuckets ?? {}) };

  const sectorErrors = new Map<string, number[]>();
  const bucketErrors = new Map<string, number[]>();
  for (const r of safeRows) {
    if (r.sector != null && typeof r.sector === "string" && r.sector.length > 0) {
      if (!sectorErrors.has(r.sector)) sectorErrors.set(r.sector, []);
      sectorErrors.get(r.sector)!.push(r.realizedPct - r.basePct);
    }
    if (r.sizeBucket != null && typeof r.sizeBucket === "string" && r.sizeBucket.length > 0) {
      if (!bucketErrors.has(r.sizeBucket)) bucketErrors.set(r.sizeBucket, []);
      bucketErrors.get(r.sizeBucket)!.push(r.realizedPct - r.basePct);
    }
  }
  const ordered: Array<{ kind: "sector" | "sizeBucket"; bucket: string; errors: number[] }> = [];
  for (const [bucket, errors] of sectorErrors) ordered.push({ kind: "sector", bucket, errors });
  for (const [bucket, errors] of bucketErrors) ordered.push({ kind: "sizeBucket", bucket, errors });

  ordered.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "sector" ? -1 : 1) || a.bucket.localeCompare(b.bucket));

  const changes: BiasBucketChange[] = [];
  let bucketsWritten = 0;
  for (const g of ordered) {
    const samples = g.errors.length;
    const meanError = g.errors.reduce((s, x) => s + x, 0) / samples;
    const prevMap = g.kind === "sector" ? prevSectors : prevBuckets;
    const oldOffset = typeof prevMap[g.bucket] === "number" ? (prevMap[g.bucket] as number) : null;
    let newOffset: number | null = oldOffset;
    let written = false;
    let reason: string;
    if (samples < BIAS_OFFSET_MIN_SAMPLES) {
      reason = `only ${samples} matured sample${samples === 1 ? "" : "s"} — below the ${BIAS_OFFSET_MIN_SAMPLES}-sample floor, the previous offset stands`;
    } else if (Math.abs(meanError) < BIAS_OFFSET_MIN_MEANINGFUL_PP) {
      reason = `mean error ${meanError >= 0 ? "+" : ""}${(Math.round(meanError * 10) / 10).toFixed(1)}pp is inside the ±${BIAS_OFFSET_MIN_MEANINGFUL_PP}pp noise band — no correction warranted`;
    } else {
      const clamped = clampNum(meanError, -BIAS_OFFSET_MAX_PCT, BIAS_OFFSET_MAX_PCT);
      newOffset = Math.round(clamped * 100) / 100;
      written = true;
      bucketsWritten += 1;
      prevMap[g.bucket] = newOffset;
      reason = `mean error ${meanError >= 0 ? "+" : ""}${(Math.round(meanError * 10) / 10).toFixed(1)}pp over ${samples} matured calls → offset ${newOffset >= 0 ? "+" : ""}${newOffset}pp${Math.abs(clamped - meanError) > 1e-9 ? " (clamped to ±5)" : ""}`;
    }
    changes.push({
      kind: g.kind,
      bucket: g.bucket,
      samples,
      meanErrorPp: Math.round(meanError * 100) / 100,
      oldOffsetPct: oldOffset,
      newOffsetPct: newOffset,
      written,
      reason,
    });
  }

  const parts: string[] = [
    `bias store v${fromVersion + 1}: ${bucketsWritten} bucket offset${bucketsWritten === 1 ? "" : "s"} written from ${safeRows.length} matured call${safeRows.length === 1 ? "" : "s"}`,
  ];
  const writtenRows = changes.filter((c) => c.written);
  if (writtenRows.length > 0) {
    const biggest = [...writtenRows].sort((a, b) => Math.abs(b.meanErrorPp) - Math.abs(a.meanErrorPp))[0];
    parts.push(
      `— biggest: ${biggest.kind === "sector" ? "sector" : "size bucket"} ${biggest.bucket} ${biggest.meanErrorPp >= 0 ? "+" : ""}${biggest.meanErrorPp}pp → ${biggest.newOffsetPct}pp`,
    );
    parts.push(`every offset clamped inside ±${BIAS_OFFSET_MAX_PCT}pp and needing ≥ ${BIAS_OFFSET_MIN_SAMPLES} samples + a ≥ ${BIAS_OFFSET_MIN_MEANINGFUL_PP}pp mean error`);
  } else {
    parts.push(`— no bucket met the ${BIAS_OFFSET_MIN_SAMPLES}-sample + ${BIAS_OFFSET_MIN_MEANINGFUL_PP}pp bar; nothing moved`);
  }

  return {
    next: {
      version: fromVersion + 1,
      sectors: prevSectors,
      sizeBuckets: prevBuckets,
      updatedAt: new Date(nowMs).toISOString(),
      stats: { evaluatedSnapshots: safeRows.length, bucketsWritten },
    },
    changes,
    summary: parts.join(" "),
  };
}

export const PREDICTION_CONFIDENCE_BLEND_SETTING_KEY = "prediction-confidence-blend";

export const CONFIDENCE_BLEND_MIN_SAMPLES = 10;

export const CONFIDENCE_BLEND_SHRINKAGE_N = 20;

export interface ConfidenceBlendRow {

  sector: string | null;

  sizeBucket: string | null;

  hit: boolean;

  signal: "excess" | "absolute";

  snapshotKey?: string;
}

export interface ConfidenceBlendBucket {
  sector: string | null;
  sizeBucket: string | null;

  hitRatePct: number;

  n: number;
}

export interface ConfidenceBlendStore {
  version: number;
  buckets: ConfidenceBlendBucket[];
  updatedAt: string;
  stats: {
    evaluatedSnapshots: number;
    bucketsWritten: number;

    signal: "excess" | "absolute" | "mixed";
  };
}

export interface ConfidenceBucketChange {

  bucket: string;
  sector: string | null;
  sizeBucket: string | null;
  samples: number;

  rawHitRatePct: number;

  hitRatePct: number;
  written: boolean;
  reason: string;

  signal: "excess" | "absolute" | "mixed";
}

export interface ConfidenceLearnOutcome {
  next: ConfidenceBlendStore;
  changes: ConfidenceBucketChange[];
  summary: string;

  signal: "excess" | "absolute" | "mixed";
}

export function confidenceBucketLabel(sector: string | null, sizeBucket: string | null): string {
  const s = sector != null && sector.length > 0 ? sector : "?";
  const b = sizeBucket != null && sizeBucket.length > 0 ? sizeBucket : "?";
  return `${s} × ${b}`;
}

export function parseConfidenceBlendStore(raw: string): ConfidenceBlendStore | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const version = o.version;
  if (typeof version !== "number" || !Number.isFinite(version) || !Number.isInteger(version) || version < 0) return null;
  const rawBuckets = o.buckets;
  if (!Array.isArray(rawBuckets)) return null;
  const buckets: ConfidenceBlendBucket[] = [];
  for (const b of rawBuckets) {
    if (b === null || typeof b !== "object" || Array.isArray(b)) return null;
    const r = b as Record<string, unknown>;
    const sector = typeof r.sector === "string" ? r.sector : r.sector == null ? null : undefined;
    const sizeBucket = typeof r.sizeBucket === "string" ? r.sizeBucket : r.sizeBucket == null ? null : undefined;
    if (sector === undefined || sizeBucket === undefined) return null;
    const hitRatePct = r.hitRatePct;
    if (typeof hitRatePct !== "number" || !Number.isFinite(hitRatePct) || hitRatePct < 0 || hitRatePct > 100) return null;
    const n = r.n;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
    buckets.push({ sector, sizeBucket, hitRatePct, n });
  }
  const stats = (o.stats ?? {}) as Record<string, unknown>;
  const statNum = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const statSignal = stats.signal;
  const signal: ConfidenceBlendStore["stats"]["signal"] =
    statSignal === "excess" || statSignal === "absolute" || statSignal === "mixed" ? statSignal : "absolute";
  return {
    version,
    buckets,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
    stats: {
      evaluatedSnapshots: statNum(stats.evaluatedSnapshots),
      bucketsWritten: statNum(stats.bucketsWritten),
      signal,
    },
  };
}

export function computeConfidenceBlend(
  current: ConfidenceBlendStore | null,
  rows: ConfidenceBlendRow[],
  nowMs: number,
): ConfidenceLearnOutcome {
  const safeRows = Array.isArray(rows)
    ? rows.filter(
        (r) =>
          r != null &&
          typeof r.hit === "boolean" &&
          (r.signal === "excess" || r.signal === "absolute"),
      )
    : [];
  const fromVersion =
    current !== null && Number.isFinite(current.version) && current.version >= 0
      ? Math.floor(current.version)
      : 0;
  const prevByLabel = new Map<string, ConfidenceBlendBucket>();
  for (const b of current?.buckets ?? []) prevByLabel.set(confidenceBucketLabel(b.sector, b.sizeBucket), b);

  const groups = new Map<string, ConfidenceBlendRow[]>();
  for (const r of safeRows) {
    const label = confidenceBucketLabel(
      typeof r.sector === "string" && r.sector.length > 0 ? r.sector : null,
      typeof r.sizeBucket === "string" && r.sizeBucket.length > 0 ? r.sizeBucket : null,
    );
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(r);
  }
  const labels = [...groups.keys()].sort((a, b) => a.localeCompare(b));

  const changes: ConfidenceBucketChange[] = [];
  const buckets: ConfidenceBlendBucket[] = [];
  let bucketsWritten = 0;
  let passExcess = 0;
  let passAbsolute = 0;
  for (const label of labels) {
    const group = groups.get(label)!;
    const first = group[0]!;
    const sector = typeof first.sector === "string" && first.sector.length > 0 ? first.sector : null;
    const sizeBucket = typeof first.sizeBucket === "string" && first.sizeBucket.length > 0 ? first.sizeBucket : null;
    const n = group.length;
    const hits = group.filter((r) => r.hit === true).length;
    const raw = (hits / n) * 100;
    const groupExcess = group.filter((r) => r.signal === "excess").length;
    passExcess += groupExcess;
    passAbsolute += n - groupExcess;
    const signal: ConfidenceBucketChange["signal"] =
      groupExcess === n ? "excess" : groupExcess === 0 ? "absolute" : "mixed";
    const prev = prevByLabel.get(label) ?? null;
    let hitRatePct = prev !== null ? prev.hitRatePct : 50;
    let written = false;
    let reason: string;
    if (n < CONFIDENCE_BLEND_MIN_SAMPLES) {
      reason = `only ${n} matured sample${n === 1 ? "" : "s"} — below the ${CONFIDENCE_BLEND_MIN_SAMPLES}-sample floor, the previous measurement stands`;
    } else {
      const w = n / (n + CONFIDENCE_BLEND_SHRINKAGE_N);
      hitRatePct = Math.round((50 + (raw - 50) * w) * 100) / 100;
      written = true;
      bucketsWritten += 1;
      reason = `${hits} of ${n} matured calls (${Math.round(raw * 10) / 10}% raw) → shrunk ${hitRatePct}% by n/(n+${CONFIDENCE_BLEND_SHRINKAGE_N}) toward the 50% coin`;
    }
    buckets.push({ sector, sizeBucket, hitRatePct, n });
    changes.push({
      bucket: label,
      sector,
      sizeBucket,
      samples: n,
      rawHitRatePct: Math.round(raw * 100) / 100,
      hitRatePct,
      written,
      reason,
      signal,
    });
  }

  const passSignal: ConfidenceLearnOutcome["signal"] =
    passExcess > 0 && passAbsolute === 0
      ? "excess"
      : passExcess === 0 && passAbsolute > 0
        ? "absolute"
        : passExcess > 0 && passAbsolute > 0
          ? "mixed"
          : "absolute";

  const keys = new Set<string>();
  for (const r of safeRows) {
    if (typeof r.snapshotKey === "string" && r.snapshotKey.length > 0) keys.add(r.snapshotKey);
  }
  const evaluatedSnapshots = keys.size > 0 ? keys.size : safeRows.length;

  const parts: string[] = [
    `confidence blend store v${fromVersion + 1}: ${bucketsWritten} bucket rate${bucketsWritten === 1 ? "" : "s"} written from ${safeRows.length} matured call${safeRows.length === 1 ? "" : "s"}`,
  ];
  const writtenRows = changes.filter((c) => c.written);
  if (writtenRows.length > 0) {
    const extreme = [...writtenRows].sort(
      (a, b) => Math.abs(b.hitRatePct - 50) - Math.abs(a.hitRatePct - 50),
    )[0]!;
    parts.push(
      `— strongest: ${extreme.bucket} ${extreme.hitRatePct}% over ${extreme.samples} matured calls (raw ${Math.round(extreme.rawHitRatePct * 10) / 10}%, shrunk n/(n+${CONFIDENCE_BLEND_SHRINKAGE_N}) toward 50%)`,
    );
    parts.push(
      `every rate needs ≥ ${CONFIDENCE_BLEND_MIN_SAMPLES} matured calls; a bucket at ≥ 65% upgrades the confidence tier one notch, ≤ 35% downgrades it — never more than one notch, never without the samples`,
    );
  } else {
    parts.push(`— no bucket has ${CONFIDENCE_BLEND_MIN_SAMPLES}+ matured calls yet; the driver-count tier stands everywhere`);
  }
  parts.push(
    `signal: ${passSignal} — ${
      passSignal === "excess"
        ? "hits graded against the market (realized beat NIFTYBEES)"
        : passSignal === "mixed"
          ? "a mix of excess and absolute samples graded row by row (named, never silently mixed)"
          : "no benchmark legs resolved — hits graded against the absolute direction"
    }`,
  );

  return {
    next: {
      version: fromVersion + 1,
      buckets,
      updatedAt: new Date(nowMs).toISOString(),
      stats: { evaluatedSnapshots, bucketsWritten, signal: passSignal },
    },
    changes,
    summary: parts.join(" "),
    signal: passSignal,
  };
}

export interface RidgeLearnRow {
  factorContributions: Record<string, number>;
  realizedExcessPct: number;
}

export interface RidgeFactorOutcome {
  factor: string;

  slope: number;

  se: number;
  tStat: number;

  weight: number;

  capped: boolean;

  fdrVerdict: string;

  samples: number;
}

export interface RidgeLearnResult {

  version: number;

  weights: Record<string, number>;

  lambda: number;
  gcv: number;
  perFactor: RidgeFactorOutcome[];

  minSamplesMet: boolean;

  summary: string;
}

export const RIDGE_LAMBDA_GRID = [0.1, 0.3, 1, 3, 10] as const;

export const RIDGE_SLOPE_TO_WEIGHT = 0.5;

export function choleskyLower(S: number[][]): number[][] | null {
  const k = S.length;
  let scale = 0;
  for (let i = 0; i < k; i++) scale = Math.max(scale, S[i]![i]!);
  if (!(scale > 0)) return null;
  const floor = 1e-12 * scale;
  const L: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = S[i]![j]!;
      for (let t = 0; t < j; t++) sum -= L[i]![t]! * L[j]![t]!;
      if (i === j) {
        if (!(sum > floor)) return null;
        L[i]![j] = Math.sqrt(sum);
      } else {
        L[i]![j] = sum / L[j]![j]!;
      }
    }
  }
  return L;
}

export function solveSpd(L: number[][], b: number[]): number[] {
  const k = b.length;
  const z: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    let s = b[i]!;
    for (let t = 0; t < i; t++) s -= L[i]![t]! * z[t]!;
    z[i] = s / L[i]![i]!;
  }
  const x: number[] = new Array<number>(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    let s = z[i]!;
    for (let t = i + 1; t < k; t++) s -= L[t]![i]! * x[t]!;
    x[i] = s / L[i]![i]!;
  }
  return x;
}

export function ridgeBeta(X: number[][], y: number[], lambda: number): number[] | null {
  if (!Array.isArray(X) || !Array.isArray(y)) return null;
  const n = X.length;
  if (n === 0 || y.length !== n) return null;
  if (typeof lambda !== "number" || !Number.isFinite(lambda) || lambda < 0) return null;
  const k = X[0]!.length;
  if (k === 0) return null;
  for (const row of X) if (!Array.isArray(row) || row.length !== k) return null;
  for (const row of X) for (const v of row) if (typeof v !== "number" || !Number.isFinite(v)) return null;
  for (const v of y) if (typeof v !== "number" || !Number.isFinite(v)) return null;

  const S: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const c: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let s = i === j ? lambda : 0;
      for (let r = 0; r < n; r++) s += X[r]![i]! * X[r]![j]!;
      S[i]![j] = s;
      S[j]![i] = s;
    }
    let s = 0;
    for (let r = 0; r < n; r++) s += X[r]![i]! * y[r]!;
    c[i] = s;
  }
  const L = choleskyLower(S);
  if (L === null) return null;
  return solveSpd(L, c);
}

export function learnWeightsRidge(rows: RidgeLearnRow[], currentWeights?: Record<string, number>): RidgeLearnResult | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => r !== null && typeof r === "object" && typeof r.realizedExcessPct === "number" && Number.isFinite(r.realizedExcessPct),
  );
  const contributionsOf = (r: RidgeLearnRow): Record<string, number> =>
    r.factorContributions !== null && typeof r.factorContributions === "object"
      ? (r.factorContributions as Record<string, number>)
      : {};

  const order: string[] = [];
  const seen = new Set<string>();
  const countOf = new Map<string, number>();
  for (const r of safeRows) {
    for (const [key, value] of Object.entries(contributionsOf(r))) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      if (!seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
      countOf.set(key, (countOf.get(key) ?? 0) + 1);
    }
  }

  const candidates = order.filter((f) => (countOf.get(f) ?? 0) >= LEARN_MIN_SAMPLES);
  const belowFloor = order.filter((f) => (countOf.get(f) ?? 0) < LEARN_MIN_SAMPLES);
  if (candidates.length === 0) return null;

  const usable = safeRows.filter((r) => {
    const c = contributionsOf(r);
    return candidates.every((f) => typeof c[f] === "number" && Number.isFinite(c[f]));
  });
  const n = usable.length;
  if (n < LEARN_MIN_SAMPLES) return null;

  const colMean: number[] = [];
  const colSd: number[] = [];
  for (let j = 0; j < candidates.length; j++) {
    const column = usable.map((r) => contributionsOf(r)[candidates[j]!]!);
    colMean.push(mean(column) ?? 0);
    colSd.push(stdev(column) ?? 0);
  }
  const zeroVar = candidates.filter((f, j) => colSd[j]! <= 0);
  const modelIdx = candidates.map((f, j) => ({ f, j })).filter(({ j }) => colSd[j]! > 0);
  if (modelIdx.length === 0) return null;
  const yRaw = usable.map((r) => r.realizedExcessPct);
  const yMean = mean(yRaw) ?? 0;
  const ySd = stdev(yRaw);
  if (ySd === null || ySd <= 0) return null;

  const X: number[][] = usable.map((r) => modelIdx.map(({ j }) => (contributionsOf(r)[candidates[j]!]! - colMean[j]!) / colSd[j]!));
  const y: number[] = yRaw.map((v) => (v - yMean) / ySd);
  const k = modelIdx.length;

  const G: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let s = 0;
      for (let r = 0; r < n; r++) s += X[r]![i]! * X[r]![j]!;
      G[i]![j] = s;
      G[j]![i] = s;
    }
  }

  let bestLambda: number = RIDGE_LAMBDA_GRID[0];
  let bestGcv = Infinity;
  let bestBeta: number[] | null = null;
  let bestRss = 0;
  let bestTrH = 0;
  for (const lambda of RIDGE_LAMBDA_GRID) {
    const beta = ridgeBeta(X, y, lambda);
    if (beta === null) continue;
    let rss = 0;
    for (let r = 0; r < n; r++) {
      let pred = 0;
      for (let j = 0; j < k; j++) pred += X[r]![j]! * beta[j]!;
      const resid = y[r]! - pred;
      rss += resid * resid;
    }

    const S: number[][] = G.map((row, i) => row.map((v, j) => v + (i === j ? lambda : 0)));
    const L = choleskyLower(S);
    if (L === null) continue;
    let trH = 0;
    for (let i = 0; i < k; i++) {
      const e = new Array<number>(k).fill(0);
      e[i] = 1;
      const aCol = solveSpd(L, e);
      for (let j = 0; j < k; j++) trH += aCol[j]! * G[j]![i]!;
    }
    const denom = n - trH;
    if (!(denom > 0)) continue;
    const gcv = (n * rss) / (denom * denom);
    if (gcv < bestGcv) {
      bestGcv = gcv;
      bestLambda = lambda;
      bestBeta = beta;
      bestRss = rss;
      bestTrH = trH;
    }
  }
  if (bestBeta === null) return null;

  const sigma2 = bestRss / (n - bestTrH);
  const S: number[][] = G.map((row, i) => row.map((v, j) => v + (i === j ? bestLambda : 0)));
  const L = choleskyLower(S);
  if (L === null) return null;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    const e = new Array<number>(k).fill(0);
    e[i] = 1;
    const col = solveSpd(L, e);
    for (let j = 0; j < k; j++) A[j]![i] = col[j]!;
  }

  const varDiag: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    let s = 0;
    for (let p = 0; p < k; p++) {
      for (let q = 0; q < k; q++) s += A[i]![p]! * G[p]![q]! * A[q]![i]!;
    }
    varDiag[i] = sigma2 * s;
  }

  const fdrEngaged = n >= FDR_GATE_MIN_SAMPLES;
  const tStats: number[] = [];
  const pValues: Array<number | null> = [];
  for (let i = 0; i < k; i++) {
    const se = Math.sqrt(Math.max(0, varDiag[i]!));
    const t = se > 0 ? bestBeta[i]! / se : 0;
    tStats.push(t);
    pValues.push(se > 0 ? twoSidedPValueFromT(t) : null);
  }
  const bh = fdrEngaged ? benjaminiHochberg({ pValues, q: BH_DEFAULT_Q }) : null;
  const survives = new Map<string, boolean>();
  if (fdrEngaged) {
    modelIdx.forEach((m, i) => survives.set(m.f, bh !== null && bh.rejected[i] === true));
  }

  const weights: Record<string, number> = { ...(currentWeights ?? {}) };
  const perFactor: RidgeFactorOutcome[] = [];
  let cappedCount = 0;
  let survivedCount = 0;
  let blockedCount = 0;
  for (let i = 0; i < modelIdx.length; i++) {
    const m = modelIdx[i]!;
    const slope = bestBeta[i]!;
    const se = Math.sqrt(Math.max(0, varDiag[i]!));
    const current = weightForFactor(currentWeights, m.f);
    let verdict: string;
    let weight = current;
    let capped = false;
    if (!fdrEngaged) {
      verdict = "TOO FEW SAMPLES";
    } else if (survives.get(m.f) === true) {
      verdict = "SURVIVES";
      survivedCount++;
    } else {
      verdict = "NOT SIGNIFICANT";
      blockedCount++;
    }
    if (!fdrEngaged || survives.get(m.f) === true) {
      const unclamped = current * (1 + slope * RIDGE_SLOPE_TO_WEIGHT);
      weight = clamp(unclamped, LEARNED_WEIGHT_MIN, LEARNED_WEIGHT_MAX);
      capped = Math.abs(weight - unclamped) > 1e-12;
      if (capped) cappedCount++;
    }
    weights[m.f] = weight;
    perFactor.push({
      factor: m.f,
      slope,
      se,
      tStat: tStats[i]!,
      weight,
      capped,
      fdrVerdict: verdict,
      samples: countOf.get(m.f) ?? 0,
    });
  }

  for (const f of zeroVar) {
    perFactor.push({
      factor: f,
      slope: 0,
      se: 0,
      tStat: 0,
      weight: weightForFactor(currentWeights, f),
      capped: false,
      fdrVerdict: "ZERO VARIANCE — NO SLOPE",
      samples: countOf.get(f) ?? 0,
    });
  }

  const parts: string[] = [
    `ridge learn pass v1 (R4-1b): ${modelIdx.length} factor${modelIdx.length === 1 ? "" : "s"} regressed on ${n} matured complete-case rows — λ = ${bestLambda} chosen by GCV over [${RIDGE_LAMBDA_GRID.join(", ")}] (GCV ${Math.round(bestGcv * 1e6) / 1e6})`,
    `slopes are standardized (a 1-sd factor response moves the weight ×(1 ± ${RIDGE_SLOPE_TO_WEIGHT}) — a strong factor rides the band, a weak one barely moves); every weight clamped inside [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}]${cappedCount > 0 ? ` (${cappedCount} hit the cap)` : ""}`,
    "OD4 rails: per-pass movement widened to ±50% (was ±25% before 2026-11-03, owner-approved Round-3 Wave 5) — promotion still requires the unchanged champion-challenger DM+DSR gate",
  ];
  if (fdrEngaged) {
    parts.push(
      `FDR gate (Benjamini–Hochberg q=${BH_DEFAULT_Q} over ${k} testable factor${k === 1 ? "" : "s"} at n ≥ ${FDR_GATE_MIN_SAMPLES}): ${survivedCount} survived, ${blockedCount} blocked as NOT SIGNIFICANT — noise never becomes learning`,
    );
  } else {
    parts.push(
      `FDR gate not engaged (n = ${n} < ${FDR_GATE_MIN_SAMPLES} rows — the legacy convention; the slope alone moved the weights)`,
    );
  }
  if (zeroVar.length > 0) {
    parts.push(`${zeroVar.length} constant factor${zeroVar.length === 1 ? " was" : "s were"} measured but carried no slope (weight unchanged, listed honestly)`);
  }
  if (belowFloor.length > 0) {
    parts.push(`${belowFloor.length} factor${belowFloor.length === 1 ? "" : "s"} below the ${LEARN_MIN_SAMPLES}-sample honesty floor kept their weight${belowFloor.length === 1 ? "" : "s"}`);
  }

  return {
    version: 1,
    weights,
    lambda: bestLambda,
    gcv: bestGcv,
    perFactor,
    minSamplesMet: true,
    summary: parts.join(" — "),
  };
}
