export const FATAL_FLAW_CAP_SCORE = 45;

export const FATAL_FLAW_WARNING_CAP_SCORE = 70;

export const FATAL_FLAW_CAP_MIN_SCORES = 2;

export interface FatalFlawFlag {
  key: string;
  rule: string;
  message: string;

  forensic?: boolean;
}

export const FORENSIC_PROMOTER_CAP_SCORE = -50;

export interface ForensicTrinity {
  promoterScore: number | null;

  triggered: string[];

  multipleForensicFlags: boolean;
}

export function computeForensicTrinityFlags(input: {
  promoterScore?: number | null;
}): { flags: FatalFlawFlag[]; echo: ForensicTrinity } {
  const promoterScore =
    typeof input.promoterScore === "number" && Number.isFinite(input.promoterScore) ? input.promoterScore : null;

  const flags: FatalFlawFlag[] = [];
  const triggered: string[] = [];

  if (promoterScore !== null && promoterScore <= FORENSIC_PROMOTER_CAP_SCORE) {
    triggered.push("promoter");
    flags.push({
      key: "promoter-behaviour",
      rule: `Promoter behaviour score ${promoterScore} — aggressive pledge/holding/RPT pattern`,
      message: `The promoter-behaviour engine reads ${promoterScore} on its −100…+100 scale — at or below ${FORENSIC_PROMOTER_CAP_SCORE} the pattern (pledge, holding sell-down, related-party dealings) is aggressive, not just watchful.`,
      forensic: true,
    });
  }

  return {
    flags,
    echo: {
      promoterScore,
      triggered,
      multipleForensicFlags: triggered.length >= 2,
    },
  };
}

export interface FatalFlawCapResult {

  cappedScore: number | null;

  capApplied: boolean;

  capReason: string | null;
}

export function computeFatalFlawCap(
  combinedScore: number | null,
  highFlags: FatalFlawFlag[]
): FatalFlawCapResult {
  if (combinedScore === null || highFlags.length < 1) {
    return { cappedScore: combinedScore, capApplied: false, capReason: null };
  }

  const forensic = highFlags.some((f) => f.forensic === true);
  const multiple = highFlags.length >= 2;
  const danger = forensic || multiple;
  const cap = danger ? FATAL_FLAW_CAP_SCORE : FATAL_FLAW_WARNING_CAP_SCORE;
  if (combinedScore <= cap) {
    return { cappedScore: combinedScore, capApplied: false, capReason: null };
  }
  const ruleList = highFlags.map((f) => f.rule).join("; ");
  return {
    cappedScore: cap,
    capApplied: true,
    capReason: forensic && !multiple
      ? `FATAL-FLAW CAP: forensic signal (${ruleList}) — the forensic trigger (the promoter-behaviour engine's aggressive-pattern read) is an evidence-class red flag: one alone caps the master consensus into the danger band (below 50); a serious flaw is never averaged away no matter how good the other numbers look.`
      : danger
        ? `FATAL-FLAW CAP: ${highFlags.length} high-severity warnings (${ruleList}) — ` +
          `multiple forensic signals is real danger and a serious flaw is never averaged away; the master consensus is capped into the danger band (below 50) no matter how good the other numbers look.`
        : `FATAL-FLAW WARNING CAP: 1 high-severity warning (${ruleList}) — ` +
          `one forensic signal is a strong warning, not proof: the consensus is capped at ${FATAL_FLAW_WARNING_CAP_SCORE} and never averaged higher, while a second warning would cap it into the danger band (below 50).`,
  };
}

export interface ConfidenceGradeInput {

  yearsWithStatements: number | null;

  mastersScored: number;

  mastersTotal: number;

  redFlagInsufficientCount: number;

  dataProvenanceVerified: boolean | null;
}

export interface ConfidenceGradeResult {
  grade: "A" | "B" | "C";

  reasons: string[];
}

export function computeConfidenceGrade(input: ConfidenceGradeInput): ConfidenceGradeResult {
  const years = input.yearsWithStatements ?? 0;
  const yearsLine =
    input.yearsWithStatements === null
      ? "statement count unknown on this record — treated as 0 (never guessed)"
      : `${years} fiscal year${years === 1 ? "" : "s"} of statements`;
  const mastersLine = `${input.mastersScored} of ${input.mastersTotal} masters scored`;
  const insufficientLine =
    input.redFlagInsufficientCount > 0
      ? `${input.redFlagInsufficientCount} red-flag rule${input.redFlagInsufficientCount === 1 ? "" : "s"} lack the data to run`
      : "every red-flag rule that could run, ran (none lacked data)";
  const provenanceLine =
    input.dataProvenanceVerified === true
      ? "data provenance verified"
      : input.dataProvenanceVerified === false
        ? "data provenance NOT verified (illustrative/unconfirmed source)"
        : "data provenance unrecorded";

  const fullPanel = Math.max(input.mastersTotal, 1);
  const halfPanel = Math.max(1, Math.ceil(input.mastersTotal / 2));
  const isA = years >= 10 && input.mastersScored >= fullPanel && input.redFlagInsufficientCount <= 2;
  const isB = years >= 5 && input.mastersScored >= halfPanel;
  const grade: ConfidenceGradeResult["grade"] = isA ? "A" : isB ? "B" : "C";
  return {
    grade,
    reasons: [yearsLine, mastersLine, insufficientLine, provenanceLine],
  };
}

export interface MasterDisagreementResult {

  scored: number;

  spread: number | null;

  stdev: number | null;
  verdict: "HIGH CONVICTION" | "MIXED" | "HARD TO JUDGE" | "UNKNOWN";
  why: string;
}

function populationStdev(values: number[]): number {
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  const variance = values.reduce((s, x) => s + (x - mean) * (x - mean), 0) / values.length;
  return Math.sqrt(variance);
}

export function computeMasterDisagreement(scores: (number | null)[]): MasterDisagreementResult {
  const vals = scores.filter((x): x is number => x !== null && Number.isFinite(x));
  if (vals.length < 2) {
    return {
      scored: vals.length,
      spread: null,
      stdev: null,
      verdict: "UNKNOWN",
      why: "fewer than two masters scored — no spread to measure",
    };
  }
  const spread = Math.max(...vals) - Math.min(...vals);
  const stdev = populationStdev(vals);
  const head = `${vals.length} masters scored, spread ${Math.round(spread)} point${Math.round(spread) === 1 ? "" : "s"}, standard deviation ${stdev.toFixed(1)}`;

  if (spread >= 40 || stdev >= 20) {
    return {
      scored: vals.length,
      spread,
      stdev,
      verdict: "HARD TO JUDGE",
      why: `${head} — the masters split widely; this business is hard to judge; treat the average with suspicion`,
    };
  }
  if (vals.length >= 2 && stdev <= 8) {
    return {
      scored: vals.length,
      spread,
      stdev,
      verdict: "HIGH CONVICTION",
      why: `${head} — the masters agree tightly`,
    };
  }
  return {
    scored: vals.length,
    spread,
    stdev,
    verdict: "MIXED",
    why: `${head} — the masters disagree moderately; the consensus is an average of different views, not a shared verdict`,
  };
}

export interface ScoringHonestyInput {

  combinedScore: number | null;

  redFlagHighCount: number;

  redFlagHighFlags: FatalFlawFlag[];
  yearsWithStatements: number | null;
  mastersScored: number;
  mastersTotal: number;
  redFlagInsufficientCount: number;
  dataProvenanceVerified: boolean | null;

  masterScores: (number | null)[];

  promoterScore?: number | null;

  promoterPledgePct?: number | null;

  recentRatingAction?: string | null;

  deliveryFroth?: boolean | null;
}

export interface ScoringHonestyResult {

  cappedConsensusScore: number | null;
  capApplied: boolean;
  capReason: string | null;
  confidenceGrade: "A" | "B" | "C";
  confidenceReasons: string[];
  disagreement: MasterDisagreementResult;

  forensicTrinity?: ForensicTrinity;
}

export function applyScoringHonesty(input: ScoringHonestyInput): ScoringHonestyResult {

  const trinity = computeForensicTrinityFlags({
    promoterScore: input.promoterScore ?? null,
  });
  const trinityProvided = input.promoterScore !== undefined;

  const ratingActionRaw =
    typeof input.recentRatingAction === "string" ? input.recentRatingAction.toUpperCase() : "";
  const ratingDowngrade =
    input.recentRatingAction !== undefined && input.recentRatingAction !== null &&
    (ratingActionRaw.includes("DOWNGRADE") || ratingActionRaw.includes("OUTLOOK NEGATIVE") || ratingActionRaw.includes("WATCH NEGATIVE"));
  const ratingFlag: FatalFlawFlag | null = ratingDowngrade
    ? {
        key: "credit-rating-action",
        rule: `Credit-rating ${input.recentRatingAction} within the last year`,
        message: "The agency's own action is external evidence about the business — a downgrade or negative outlook joins the warning list (an upgrade never boosts; penalty-first).",
        forensic: false,
      }
    : null;
  const highFlags = [...input.redFlagHighFlags, ...trinity.flags, ...(ratingFlag !== null ? [ratingFlag] : [])];

  const capEngages = input.mastersScored >= FATAL_FLAW_CAP_MIN_SCORES;
  const cap = capEngages
    ? computeFatalFlawCap(input.combinedScore, highFlags)
    : { cappedScore: input.combinedScore, capApplied: false, capReason: null };

  let cappedScore = cap.cappedScore;
  let capApplied = cap.capApplied;
  let capReason =
    cap.capReason !== null && trinity.echo.multipleForensicFlags
      ? `${cap.capReason} Two or more of the unholy trinity fired together (${trinity.echo.triggered.length} of 3) — multiple forensic flags — avoid unless manually overridden.`
      : cap.capReason;
  const pledge =
    typeof input.promoterPledgePct === "number" && Number.isFinite(input.promoterPledgePct) && input.promoterPledgePct > 0
      ? input.promoterPledgePct
      : null;
  if (pledge !== null && pledge >= 20 && capEngages && cappedScore !== null) {
    const PLEDGE_SLIDE_FROM = 20;
    const PLEDGE_SLIDE_TO = 40;
    const w = Math.max(0, Math.min(1, (pledge - PLEDGE_SLIDE_FROM) / (PLEDGE_SLIDE_TO - PLEDGE_SLIDE_FROM)));
    const pledgeCap = FATAL_FLAW_WARNING_CAP_SCORE - (FATAL_FLAW_WARNING_CAP_SCORE - FATAL_FLAW_CAP_SCORE) * w;
    if (cappedScore > pledgeCap) {
      cappedScore = Math.round(pledgeCap);
      capApplied = true;
      capReason = `${capReason !== null ? `${capReason} ` : ""}PLEDGE CAP (continuous): promoter pledge ${pledge.toFixed(1)}% (≥ ${PLEDGE_SLIDE_FROM}%, the tripwire TB-6 line) — the cap slides ${FATAL_FLAW_WARNING_CAP_SCORE} → ${FATAL_FLAW_CAP_SCORE} across ${PLEDGE_SLIDE_FROM}–${PLEDGE_SLIDE_TO}% (weight ${(w * 100).toFixed(0)}%), landing at ${cappedScore}: the discipline line is a measured slope on the pledge %, never a binary step.`;
    }
  }
  const grade = computeConfidenceGrade({
    yearsWithStatements: input.yearsWithStatements,
    mastersScored: input.mastersScored,
    mastersTotal: input.mastersTotal,
    redFlagInsufficientCount: input.redFlagInsufficientCount,
    dataProvenanceVerified: input.dataProvenanceVerified,
  });

  let confidenceGrade = grade.grade;
  const confidenceReasons = [...grade.reasons];
  if (input.deliveryFroth === true) {
    const degraded = confidenceGrade === "A" ? "B" : confidenceGrade === "B" ? "C" : confidenceGrade;
    if (degraded !== confidenceGrade) {
      confidenceReasons.push(
        `Delivery % reads FROTH (bottom-decile took-delivery on a rising tape — churn, not accumulation): the DATA grade degrades ${confidenceGrade} → ${degraded} (plan 3.9 — the price action the scores lean on is not genuine buying).`,
      );
      confidenceGrade = degraded;
    } else {
      confidenceReasons.push(
        "Delivery % reads FROTH (bottom-decile took-delivery on a rising tape — churn, not accumulation); the DATA grade is already C (plan 3.9).",
      );
    }
  }
  return {
    cappedConsensusScore: cappedScore,
    capApplied,
    capReason,
    confidenceGrade,
    confidenceReasons,
    disagreement: computeMasterDisagreement(input.masterScores),
    ...(trinityProvided ? { forensicTrinity: trinity.echo } : {}),
  };
}
