import type { PeterLynchResult } from "./peter-lynch";
import type { SaurabhMukherjeaResult } from "./saurabh-mukherjea";
import type { JoelGreenblattResult } from "./joel-greenblatt";

import { empiricalBayesShrinkage, precisionEnsembleFactors } from "./bayesian-updates";

import { bootstrapMasterConsensusCi } from "./bootstrap-confidence";

export interface InvestorScoreRow {

  id: string;

  investor: string;

  approach: string;

  score: number | null;

  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";

  rulesMeasured: number | null;

  rulesPassed: number | null;
}

export interface MasterEvidenceRecord {

  hitRate?: number;

  n?: number;

  scoreVariance?: number | null;
}

export type MasterEvidenceMap = Record<string, MasterEvidenceRecord>;

const CONSENSUS_WEIGHT_FULL_RULES = 12;

const CONSENSUS_WEIGHT_BASE_MIN = 0.5;

const CONSENSUS_EVIDENCE_FACTOR_MIN = 0.5;
const CONSENSUS_EVIDENCE_FACTOR_MAX = 1.5;

const CONSENSUS_EVIDENCE_FULL_N = 20;

export const CONSENSUS_MAX_MASTER_SHARE = 0.4;

export const CONSENSUS_BAYES_PRIOR_SCORE = 50;

export const CONSENSUS_BAYES_PRIOR_STRENGTH = 2;

export function bayesianConsensusOf(rawConsensus: number, scoredMasters: number): number | null {
  return empiricalBayesShrinkage({
    estimate: rawConsensus,
    prior: CONSENSUS_BAYES_PRIOR_SCORE,
    n: scoredMasters,
    priorStrength: CONSENSUS_BAYES_PRIOR_STRENGTH,
  });
}

export const CALIBRATION_MIN_PAIRS = 100;

const CALIBRATION_DEFAULT_MASTERS_SCORED = 8;

export interface ConsensusPriorPair {
  consensus: number;
  realizedOutcome: number;
  mastersScored?: number | null;
}

export interface CalibratedConsensusPrior {

  priorScore: number;

  priorStrength: number;

  nUsed: number;
}

export function calibrateConsensusPrior(pairs: ConsensusPriorPair[]): CalibratedConsensusPrior | null {
  const usable = (Array.isArray(pairs) ? pairs : []).filter(
    (p) =>
      p != null &&
      typeof p.consensus === "number" &&
      Number.isFinite(p.consensus) &&
      typeof p.realizedOutcome === "number" &&
      Number.isFinite(p.realizedOutcome),
  );
  if (usable.length < CALIBRATION_MIN_PAIRS) return null;

  let best: CalibratedConsensusPrior | null = null;
  let bestMse = Infinity;
  for (let priorScore = 40; priorScore <= 60; priorScore += 1) {
    for (let priorStrength = 1; priorStrength <= 8; priorStrength += 0.5) {
      let mse = 0;
      for (const p of usable) {
        const n =
          typeof p.mastersScored === "number" && Number.isFinite(p.mastersScored) && p.mastersScored > 0
            ? p.mastersScored
            : CALIBRATION_DEFAULT_MASTERS_SCORED;
        const w = n / (n + priorStrength);
        const prediction = w * p.consensus + (1 - w) * priorScore;
        const err = prediction - p.realizedOutcome;
        mse += err * err;
      }
      mse /= usable.length;
      if (mse < bestMse - 1e-12) {
        bestMse = mse;
        best = { priorScore, priorStrength, nUsed: usable.length };
      }
    }
  }
  return best;
}

export interface ConsensusPriorInput {
  calibrated: CalibratedConsensusPrior | null;
  maturedPairs: number;
}

export const MASTER_OVERLAP_MIN_CO_SCORED = 30;

export interface MasterCorrelationInput {
  order: string[];
  matrix: number[][];
  measuredPairs: number;
  minCoScoredCompanies: number;
}

export function effectiveIndependentMasters(weights: number[], correlationMatrix: number[][]): number | null {
  if (!Array.isArray(weights) || !Array.isArray(correlationMatrix)) return null;
  const n = weights.length;
  if (n === 0) return null;
  for (const w of weights) {
    if (typeof w !== "number" || !Number.isFinite(w) || w < 0) return null;
  }
  if (correlationMatrix.length !== n) return null;
  for (const row of correlationMatrix) {
    if (!Array.isArray(row) || row.length !== n) return null;
    for (const rho of row) {
      if (typeof rho !== "number" || !Number.isFinite(rho)) return null;
    }
  }
  let sumW = 0;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    sumW += weights[i];
    for (let j = 0; j < n; j++) {

      const rho = i === j ? 1 : correlationMatrix[i][j];
      denom += weights[i] * weights[j] * rho;
    }
  }
  if (!(sumW > 0) || !(denom > 1e-12)) return null;
  return Math.max(1, (sumW * sumW) / denom);
}

function correlationSubMatrixOver(
  corr: MasterCorrelationInput | null,
  scoredIds: string[],
): number[][] {
  const n = scoredIds.length;
  const idx = new Map((corr?.order ?? []).map((id, i) => [id, i]));
  const sub: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) {
        row.push(1);
        continue;
      }
      const a = idx.get(scoredIds[i]);
      const b = idx.get(scoredIds[j]);
      const rho = a !== undefined && b !== undefined ? corr?.matrix?.[a]?.[b] : undefined;
      row.push(typeof rho === "number" && Number.isFinite(rho) ? rho : 0);
    }
    sub.push(row);
  }
  return sub;
}

export interface ConsensusPriorInfo {
  priorScore: number;
  priorStrength: number;
  learned: boolean;

  maturedPairs: number | null;

  label: string;
}

export interface EffectiveMastersInfo {

  nEff: number;
  scoredMasters: number;

  measurable: boolean;
  minCoScoredCompanies: number;
  label: string;
}

export interface ConsensusBootstrapInfo {
  low: number;
  high: number;

  halfWidth: number;
  confidenceLevel: number;
  votes: number;
  seed: number;
}

export interface ConsensusWeightRow {
  id: string;
  investor: string;
  score: number;
  applicableRules: number;

  weight: number;

  sharePct: number;
}

export function masterEvidenceFactor(e: MasterEvidenceRecord | undefined | null): number {
  if (!e || typeof e.hitRate !== "number" || !Number.isFinite(e.hitRate)) return 1;
  const n = typeof e.n === "number" && Number.isFinite(e.n) ? e.n : 0;
  const confidence = Math.min(1, n / CONSENSUS_EVIDENCE_FULL_N);
  const raw = 1 + (e.hitRate - 0.5) * 2 * confidence;
  return Math.max(CONSENSUS_EVIDENCE_FACTOR_MIN, Math.min(CONSENSUS_EVIDENCE_FACTOR_MAX, raw));
}

export function consensusWeightsOf(
  scored: InvestorScoreRow[],
  evidence?: MasterEvidenceMap | null
): { rows: ConsensusWeightRow[]; unrounded: number[]; precisionWeighted: boolean } {
  if (scored.length === 0) return { rows: [], unrounded: [], precisionWeighted: false };

  const base = scored.map(
    (r) =>
      CONSENSUS_WEIGHT_BASE_MIN +
      0.5 * Math.min(1, (r.rulesMeasured ?? 0) / CONSENSUS_WEIGHT_FULL_RULES)
  );
  let weights = base.map((w, i) => w * masterEvidenceFactor(evidence?.[scored[i].id]));

  const precision = precisionEnsembleFactors(
    scored.map((r) => {
      const v = evidence?.[r.id]?.scoreVariance;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }),
  );
  const precisionWeighted = precision?.applied === true;
  if (precision !== null && precision.applied) {
    weights = weights.map((w, i) => w * precision.factors[i]);
  }

  const limitShare = Math.max(CONSENSUS_MAX_MASTER_SHARE, 1 / scored.length);
  for (let iter = 0; iter < scored.length; iter++) {
    const total = weights.reduce((s, x) => s + x, 0);
    if (total <= 1e-12) break;
    const limit = limitShare * total;
    const over = weights.map((w) => w > limit + 1e-9);
    if (!over.some(Boolean)) break;
    const cappedCount = over.filter(Boolean).length;
    const freeOriginal = weights.reduce((s, w, i) => s + (over[i] ? 0 : w), 0);
    const freeTarget = total - limit * cappedCount;
    if (freeOriginal <= 1e-12) {

      weights = weights.map(() => total / weights.length);
      break;
    }
    const scale = freeTarget / freeOriginal;
    weights = weights.map((w, i) => (over[i] ? limit : w * scale));
  }

  const total = weights.reduce((s, x) => s + x, 0);
  const rows: ConsensusWeightRow[] = scored.map((r, i) => ({
    id: r.id,
    investor: r.investor,
    score: r.score ?? 0,
    applicableRules: r.rulesMeasured ?? 0,
    weight: Math.round(weights[i] * 100) / 100,
    sharePct: total > 0 ? Math.round((weights[i] / total) * 1000) / 10 : 0,
  }));
  return { rows, unrounded: weights, precisionWeighted };
}

export interface InvestorRulesSummary {

  rows: InvestorScoreRow[];

  combinedScore: number | null;

  combinedScoreRaw: number | null;
  combinedVerdict: string;
  combinedKind: "good" | "warn" | "bad" | "neutral";

  investorsScored: number;

  consensusWeights: ConsensusWeightRow[] | null;

  precisionWeighted: boolean;

  consensusPrior: ConsensusPriorInfo | null;

  effectiveMasters: EffectiveMastersInfo | null;

  consensusBootstrap: ConsensusBootstrapInfo | null;

  why: string;

  disclaimer: string;
}

export interface InvestorRulesInput {
  lynch: PeterLynchResult;

  mukherjea: SaurabhMukherjeaResult | null;

  greenblatt?: JoelGreenblattResult | null;

  masterEvidence?: MasterEvidenceMap | null;

  consensusPrior?: ConsensusPriorInput | null;

  masterCorrelation?: MasterCorrelationInput | null;
}

const INVESTOR_DISCLAIMER =
  "Each master's score is computed ONLY from that master's published rules on this terminal's stored statements — they will disagree with each other, and that disagreement is the point. The combined score is a Bayesian-shrunk, evidence-weighted consensus (each master's weight grows with the rules it could measure and, once the accuracy ledger has samples, with its own measured hit rate — no master above 40% of the total; the raw average is then pulled toward the neutral 50 by the scored-master count, so a thin crowd never reads as conviction), not advice; data gaps abstain and never lower a score.";

export function buildInvestorRulesSummary(input: InvestorRulesInput): InvestorRulesSummary {
  const rows: InvestorScoreRow[] = [];

  if (input.mukherjea) {
    rows.push({
      id: "coffee-can",
      investor: "Saurabh Mukherjea",
      approach: "Saurabh Mukherjea AI_Structured.json (Long-term slice): the ten-year filter screens (LT-01..LT-05 — the ₹100 Cr floor, the twin filters, the 15% cost-of-capital hurdle, the GDP-anchored growth floor), the FCF/entry-PE valuation basis (LT-23/LT-25), the return-on-capital categories and value-creation spread (LT-29/LT-30), the management, moat and forensic checks (LT-32..LT-34) and the capital-allocation guardrails (LT-41/LT-42) — 15 measured rows + the remainder of the 60-item Long-term canon.",
      score: input.mukherjea.score,
      verdict: input.mukherjea.verdict,
      verdictKind: input.mukherjea.verdictKind,
      rulesMeasured: input.mukherjea.applicable,
      rulesPassed: input.mukherjea.passed,
    });
  }

  rows.push({
    id: "peter-lynch",
    investor: "Peter Lynch",
    approach: "Peter Lynch AI_Structured.json (Long-term slice): the six-category classifier on the doc's own growth bands, fair-value P/E = growth rate, (growth + dividend yield) ÷ P/E ≥ 2, category P/E norms, the 25% fast-grower ceiling, net cash per share, inventories behaving, insiders buying — 34 measured rows + the remainder of the 193-item Long-term canon.",
    score: input.lynch.score,
    verdict: input.lynch.verdict,
    verdictKind: input.lynch.verdictKind,
    rulesMeasured: input.lynch.applicable,
    rulesPassed: input.lynch.passed,
  });

  if (input.greenblatt) {
    rows.push({
      id: "greenblatt-magic",
      investor: "Joel Greenblatt",
      approach: "Joel Greenblatt AI_Structured.json (Magic Formula Long-term slice, The Little Book That Beats the Market): the screen gates (market-cap liquidity floor; financials and utilities excluded before ranking), earnings yield = EBIT ÷ (market cap + total debt − cash) vs the live 10-year G-sec hurdle, return on capital = EBIT ÷ (net working capital + net fixed assets) vs the India cost-of-capital anchor, and the combined cheap-AND-good read — measured rows + the remainder of the 375-item ST+LT canon (the 366-item Short-term slice — 36 legacy merger-arbitrage/special-situations items + the 330-item GB-001..330 three-book extraction — displayed verbatim; its measurable side runs as Short-term signals in shortterm-greenblatt-rules.ts + the shortterm AI rulebook engine).",
      score: input.greenblatt.score,
      verdict: input.greenblatt.verdict,
      verdictKind: input.greenblatt.verdictKind,
      rulesMeasured: input.greenblatt.applicable,
      rulesPassed: input.greenblatt.passed,
    });
  }

  const scored = rows.filter((r) => r.score !== null);
  let combinedScore: number | null = null;

  let combinedScoreRaw: number | null = null;
  let consensusWeights: ConsensusWeightRow[] | null = null;
  let weightsUniform = true;

  let precisionWeighted = false;

  let consensusPrior: ConsensusPriorInfo | null = null;
  let effectiveMasters: EffectiveMastersInfo | null = null;
  let consensusBootstrap: ConsensusBootstrapInfo | null = null;

  let shrinkNEcho: number | null = null;
  if (scored.length >= 2) {
    const w = consensusWeightsOf(scored, input.masterEvidence ?? null);
    precisionWeighted = w.precisionWeighted;
    const total = w.unrounded.reduce((s, x) => s + x, 0);
    const raw =
      total > 0
        ? scored.reduce((s, r, i) => s + (r.score ?? 0) * w.unrounded[i], 0) / total
        : null;
    combinedScoreRaw = raw !== null ? Math.round(raw) : null;

    const calibrated = input.consensusPrior?.calibrated ?? null;
    const priorUsed = calibrated !== null ? calibrated.priorScore : CONSENSUS_BAYES_PRIOR_SCORE;
    const strengthUsed =
      calibrated !== null ? calibrated.priorStrength : CONSENSUS_BAYES_PRIOR_STRENGTH;

    const corrInput = input.masterCorrelation ?? null;
    const subMatrix = correlationSubMatrixOver(corrInput, scored.map((r) => r.id));
    const nEff = corrInput !== null ? effectiveIndependentMasters(w.unrounded, subMatrix) : null;
    const overlapMeasurable = corrInput !== null && (corrInput.measuredPairs ?? 0) > 0 && nEff !== null;
    const nShrink = nEff !== null ? Math.max(1, nEff) : scored.length;
    shrinkNEcho = nShrink;

    const shrunk =
      raw !== null
        ? empiricalBayesShrinkage({ estimate: raw, prior: priorUsed, n: nShrink, priorStrength: strengthUsed })
        : null;
    combinedScore = shrunk !== null ? Math.round(shrunk) : combinedScoreRaw;
    consensusWeights = w.rows;
    weightsUniform = w.unrounded.every((x) => Math.abs(x - w.unrounded[0]) < 1e-9);

    consensusPrior = {
      priorScore: priorUsed,
      priorStrength: strengthUsed,
      learned: calibrated !== null,
      maturedPairs: typeof input.consensusPrior?.maturedPairs === "number" ? input.consensusPrior.maturedPairs : null,
      label:
        calibrated !== null
          ? `prior learned from ${calibrated.nUsed} matured outcomes (score ${calibrated.priorScore}, strength ${calibrated.priorStrength})`
          : input.consensusPrior
            ? `prior (hand-set ${CONSENSUS_BAYES_PRIOR_SCORE}/${CONSENSUS_BAYES_PRIOR_STRENGTH} — calibration needs ≥ ${CALIBRATION_MIN_PAIRS} matured consensus outcomes, has ${input.consensusPrior.maturedPairs})`
            : `prior (hand-set ${CONSENSUS_BAYES_PRIOR_SCORE}/${CONSENSUS_BAYES_PRIOR_STRENGTH} — calibration needs ≥ ${CALIBRATION_MIN_PAIRS} matured consensus outcomes)`,
    };

    if (corrInput !== null) {
      const nEffDisplay = nEff !== null ? Math.round(nEff * 10) / 10 : scored.length;
      effectiveMasters = {
        nEff: nEffDisplay,
        scoredMasters: scored.length,
        measurable: overlapMeasurable,
        minCoScoredCompanies: corrInput.minCoScoredCompanies,
        label: overlapMeasurable
          ? `effective independent masters: ${nEffDisplay} of ${scored.length} (overlap-deflated)`
          : `effective independent masters: ${nEffDisplay} of ${scored.length} — overlap not measurable yet (needs ≥ ${corrInput.minCoScoredCompanies} co-scored companies; votes treated as independent)`,
      };
    }

    const shrinkWeight = nShrink / (nShrink + strengthUsed);
    const boot = bootstrapMasterConsensusCi(
      scored.map((r, i) => ({ score: r.score ?? 0, weight: w.unrounded[i] })),
      shrinkWeight,
      priorUsed,
      { confidence: 0.9 },
    );
    consensusBootstrap =
      boot === null
        ? null
        : {
            low: Math.round(boot.low),
            high: Math.round(boot.high),
            halfWidth: Math.round(((boot.high - boot.low) / 2) * 10) / 10,
            confidenceLevel: boot.confidenceLevel,
            votes: boot.votes,
            seed: boot.seed,
          };
  }
  const combinedVerdict =
    combinedScore === null
      ? "CONSENSUS UNAVAILABLE (too few scored masters)"
      : `MASTER CONSENSUS ${combinedScore}/100 (Bayesian, from raw ${combinedScoreRaw}) — ${scored.length} of ${rows.length} scored`;
  const combinedKind: InvestorRulesSummary["combinedKind"] =
    combinedScore === null ? "neutral" : combinedScore >= 70 ? "good" : combinedScore >= 50 ? "warn" : "bad";

  const scoredNames = scored.map((r) => `${r.investor.split(" (")[0]} ${r.score}`).join(" · ");
  const abstained = rows.length - scored.length;

  const priorDesc =
    consensusPrior !== null && consensusPrior.learned
      ? `the learned prior ${consensusPrior.priorScore}`
      : "the neutral 50";
  const strengthDisplay = consensusPrior !== null ? consensusPrior.priorStrength : CONSENSUS_BAYES_PRIOR_STRENGTH;
  const nDesc =
    effectiveMasters !== null
      ? `${effectiveMasters.nEff} effective masters (overlap-deflated from ${scored.length})`
      : `${scored.length} scored masters`;

  const nForWhy = shrinkNEcho ?? scored.length;
  const weightOnMastersPct = Math.round((nForWhy / (nForWhy + strengthDisplay)) * 100);
  const why =
    combinedScore === null
      ? `Fewer than 2 of the ${rows.length} investor rule sets produced a score — the consensus is withheld rather than guessed.`
      : `${weightsUniform ? "Equal-weight" : "Evidence-weighted"} raw consensus ${combinedScoreRaw}/100 from ${scored.length} masters → Bayesian ${combinedScore}/100 (shrunk toward ${priorDesc} by n/(n+${strengthDisplay}) — a thin crowd's extreme average is over-fitted; ${nDesc} ⇒ weight ${weightOnMastersPct}% on the masters' own average)${
          precisionWeighted ? `; PRECISION-WEIGHTED — each measured master's weight is scaled by its relative precision (1/score variance vs the measured crowd, clamped ×0.5–×2.0): a tight, steadily-scoring master outranks a wild one` : ""
        }${
          abstained ? `; ${abstained} withheld — insufficient data, never guessed` : ""
        }${
          weightsUniform
            ? ""
            : "; weights by rules measured × the ledger's learned hit rate, no master above 40% of the total"
        }. ${scoredNames}.`;

  return {
    rows,
    combinedScore,
    combinedScoreRaw,
    combinedVerdict,
    combinedKind,
    investorsScored: scored.length,
    consensusWeights,
    precisionWeighted,
    consensusPrior,
    effectiveMasters,
    consensusBootstrap,
    why,
    disclaimer: INVESTOR_DISCLAIMER,
  };
}
