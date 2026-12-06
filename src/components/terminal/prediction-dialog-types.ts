import type { ForwardPrediction, ForwardPredictionInput } from "@/lib/engine/forward-prediction";
import type { ThesisBreakerReport } from "@/lib/engine/types";
import type { PredictionDiff } from "@/lib/engine/prediction-diff";
import type { TornadoResult } from "@/lib/engine/sensitivity";
import type { StockLongHorizon } from "@/lib/engine/long-horizon-projection";
import type { AnalogueResult, AnalogueTarget, ShortHorizonBaseRates } from "@/lib/engine/analogue-engine";
import type { DrawdownExpectationResult } from "@/lib/engine/drawdown-expectation";

export interface PredictionResponse {
  ticker: string;
  prediction: ForwardPrediction;
  inputs: Record<string, string | number | null>;
  rawInput?: ForwardPredictionInput;
  tripwires?: ThesisBreakerReport | null;
  lastDiff?: PredictionDiff | null;

  tooLate?: { mosPct: number | null; week52PositionPct: number | null; frothLabel: string | null } | null;

  crossHorizon?: {
    disagree: boolean;
    note: string;
    base12mPct: number;
    longHorizonCagrPct: number;
    source: "stored-snapshot";
    dateKey: string;
  } | null;

  recalibration?: {
    used: boolean;
    n: number | null;
    knots: number[] | null;
    values: number[] | null;
  } | null;

  sensitivity?: TornadoResult | null;

  conformalBand?: {
    lower: number;
    upper: number;
    halfWidth: number;
    epsilon: number;
    nCalibration: number;
    quantileRank: number;

    basis?: "live" | "live+reconstructed";
    calibrationNote?: string;
    note: string;
  } | null;

  primaryBand?: {
    basis: "conformal" | "heuristic";
    horizonMonths: 12;
    lower: number | null;
    upper: number | null;
    halfWidth: number | null;
    epsilon: number | null;
    coverageTargetPct: number | null;
    nCalibration: number | null;
    calibrationBasis: "live" | "live+reconstructed" | null;
    calibrationNote: string | null;
    reason: string | null;
  } | null;

  disagreement?: {
    spread: number;
    crossSigma: number;
    meanPoint: number;
    disagreementIndex: number | null;
    uncertaintyMultiplier: number | null;
    methodCount: number;
    note: string;
  } | null;

  stackedEnsemble?: {
    weights: Array<{ method: string; weight: number }>;
    blendedPct: number;
    ownCallPct: number;
    gapPct: number;
    correctionAppliedPct: number;
    nObservations: number;
    notes: string[];
  } | null;

  recencyEnsemble?: {
    weights: Array<{ method: string; weight: number }> | null;
    weightedErrorPp: number | null;
    reported: string[];
    abstained: string[];
    usable: boolean;
    note: string;
  } | null;

  distribution?: PersistedDistribution | null;
}

export interface PersistedDistribution {
  ticker: string;
  asOfKey: string;
  horizonMonths: number;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProbPct: number | null;
  prob15Pct: number | null;
  prob25Pct: number | null;
  prob43Pct: number | null;
  paths: number;
  method: string;
  createdAt: string;
}

export interface StockLongResponse {
  ticker: string;
  longProjection: StockLongHorizon;
  analogue?: {
    ticker: string;
    name: string;
    target: AnalogueTarget;
    result: AnalogueResult;

    shortHorizon?: ShortHorizonBaseRates | null;
    shortHorizonNote?: string;

    drawdownExpectation?: DrawdownExpectationResult | null;
    drawdownNote?: string;
  } | null;
  note?: string;
  error?: string;
}
