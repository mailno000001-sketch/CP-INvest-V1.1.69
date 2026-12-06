import { clamp } from "./math";

export type ExitSignal =
  | "HOLD"
  | "HOLD & ACCUMULATE"
  | "REVIEW SOON"
  | "EXIT REVIEW";

export type ExitConviction = "high" | "medium" | "low";

export type ThesisStatusForExit =
  | "THESIS STRENGTHENED"
  | "THESIS UNCHANGED"
  | "THESIS WEAKENING"
  | "THESIS BROKEN"
  | "INSUFFICIENT DATA";

export interface PredictionDirectionInput {

  basePct12m: number | null;

  confidence: "LOW" | "MEDIUM" | "HIGH" | null;
}

export interface TechnicalTrendInput {
  trend: "UP" | "DOWN" | "SIDEWAYS" | null;

  priceVsSma50Pct: number | null;
  rsiZone: "OVERBOUGHT" | "OVERSOLD" | "NEUTRAL" | null;
}

export interface AlertsActiveInput {
  urgent: number;
  watch: number;
}

export interface ExitSignalInput {
  ticker: string;

  holdingDays?: number | null;
  thesisStatus?: ThesisStatusForExit | null;
  predictionDirection?: PredictionDirectionInput | null;
  technicalTrend?: TechnicalTrendInput | null;
  valuationVerdict?: "Cheap" | "Fair" | "Expensive" | null;

  scoreTrendPct?: number | null;
  alertsActive?: AlertsActiveInput | null;
  coffeeCanStatus?: "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null;

  realizedVolPct?: number | null;
}

export interface ExitSignalResult {
  ticker: string;
  signal: ExitSignal;
  conviction: ExitConviction;

  holdHorizonMonths: number | null;

  reasons: string[];
  plainEnglish: string;
}

export const STRONG_PREDICTION_BASE_PCT = 12;

const WEAK_PREDICTION_BASE_PCT = 4;

const SCORE_TREND_CAUTION_PCT = -10;

const SCORE_TREND_SUPPORT_PCT = 10;

const TECH_BELOW_SMA50_CAUTION_PCT = -10;

export const EXIT_SIGNALS_REFERENCE_VOL_PCT = 25;

const VOL_FACTOR_MIN = 0.5;
const VOL_FACTOR_MAX = 2.0;

const HOLD_HORIZON_BASE_MONTHS = 12;

const HOLD_HORIZON_COFFEE_CAN_MONTHS = 24;

const REVIEW_SOON_HORIZON_MONTHS = 3;

export const EXIT_SIGNALS_DISCLAIMER =
  "Signals combine the thesis review, the 12-month prediction, technical conditions, valuation and active alerts — they suggest REVIEW points and estimated hold horizons, never an auto-sell. Price is information; the thesis is the verdict. Delivery-based investing only — no F&O/options (Rule 9).";

const LADDER: readonly ExitSignal[] = ["HOLD & ACCUMULATE", "HOLD", "REVIEW SOON", "EXIT REVIEW"];
const LEVEL: Record<ExitSignal, number> = {
  "HOLD & ACCUMULATE": 0,
  HOLD: 1,
  "REVIEW SOON": 2,
  "EXIT REVIEW": 3,
};

function escalateOneLevel(level: ExitSignal, cap: ExitSignal): ExitSignal {
  const next = Math.min(LEVEL[level] + 1, LEVEL[cap]);
  return LADDER[next];
}

function fmtSignedPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

export function buildExitSignal(input: ExitSignalInput): ExitSignalResult {
  const ticker = input.ticker;
  const reasons: string[] = [];
  const gaps: string[] = [];

  const thesis = input.thesisStatus ?? null;
  const pred = input.predictionDirection ?? null;
  const predBase = pred != null && pred.basePct12m != null ? pred.basePct12m : null;
  const predConf = pred?.confidence ?? null;
  const valuation = input.valuationVerdict ?? null;
  const tech = input.technicalTrend ?? null;
  const techAny =
    tech != null && (tech.trend != null || tech.priceVsSma50Pct != null || tech.rsiZone != null);
  const cc = input.coffeeCanStatus ?? null;
  const alerts = input.alertsActive ?? null;
  const scoreTrend = input.scoreTrendPct ?? null;

  const realizedVol =
    input.realizedVolPct != null && Number.isFinite(input.realizedVolPct) ? input.realizedVolPct : null;
  const volFactor =
    realizedVol !== null
      ? clamp(realizedVol / EXIT_SIGNALS_REFERENCE_VOL_PCT, VOL_FACTOR_MIN, VOL_FACTOR_MAX)
      : 1;
  const volScaled = realizedVol !== null;

  const volClause = volScaled
    ? ` (thresholds scaled ×${volFactor.toFixed(2)} to this stock's own ${realizedVol.toFixed(1)}% yearly noise)`
    : "";
  const strongPredictionBase = STRONG_PREDICTION_BASE_PCT * volFactor;
  const weakPredictionBase = WEAK_PREDICTION_BASE_PCT * volFactor;
  const scoreTrendCaution = SCORE_TREND_CAUTION_PCT * volFactor;
  const scoreTrendSupport = SCORE_TREND_SUPPORT_PCT * volFactor;
  const techBelowSma50Caution = TECH_BELOW_SMA50_CAUTION_PCT * volFactor;

  if (thesis == null && predBase == null && valuation == null && !techAny) {
    return {
      ticker,
      signal: "REVIEW SOON",
      conviction: "low",
      holdHorizonMonths: null,
      reasons: [
        "insufficient data — deep research not yet run for this stock: no thesis review, no usable prediction, no valuation verdict and no technical history. The signal becomes meaningful once the dossier and its inputs exist (never a guessed HOLD).",
      ],
      plainEnglish:
        "Not enough local data to judge this stock yet — review it once deep research has run. The terminal never guesses a HOLD.",
    };
  }

  let level: ExitSignal;
  let forcedExitReview = false;
  if (thesis === "THESIS BROKEN") {
    level = "EXIT REVIEW";
    forcedExitReview = true;
    reasons.push(
      "Thesis review: THESIS BROKEN — the fundamentals the purchase was built on no longer hold (the review measures business factors only, never the share price). This is an EXIT REVIEW point: re-read the dossier and make the decision yourself — the terminal never auto-sells.",
    );
  } else {
    level = "HOLD";
    if (thesis === "THESIS WEAKENING") {
      level = "REVIEW SOON";
      reasons.push(
        "Thesis review: THESIS WEAKENING — some fundamentals factors have started failing; the next annual-report read should come sooner than the planned yearly cycle.",
      );
    } else if (thesis === "THESIS STRENGTHENED") {
      reasons.push("Thesis review: THESIS STRENGTHENED — the fundamentals case has improved since purchase.");
    } else if (thesis === "THESIS UNCHANGED") {
      reasons.push("Thesis review: THESIS UNCHANGED — the fundamentals case is intact.");
    } else {
      gaps.push("no thesis review recorded yet (the fundamentals verdict layer is missing)");
    }

    if (predBase != null) {
      const strong = predBase >= strongPredictionBase && predConf === "HIGH";
      const thesisIntact = thesis === "THESIS STRENGTHENED" || thesis === "THESIS UNCHANGED";
      if (strong && thesisIntact) {
        reasons.push(
          `12-month prediction: base case ${fmtSignedPct(predBase)}/yr with ${predConf} confidence — the expected return supports holding through the horizon.${volClause}`,
        );
      } else if (predBase < weakPredictionBase) {
        reasons.push(
          `12-month prediction: base case ${fmtSignedPct(predBase)}/yr — below the +${volScaled ? weakPredictionBase.toFixed(1) : WEAK_PREDICTION_BASE_PCT}%/yr weak-return threshold${volClause}, so the expected return is thin.`,
        );
        if (valuation === "Expensive" && level === "HOLD") {
          level = "REVIEW SOON";
          reasons.push(
            "Valuation verdict: EXPENSIVE + a weak expected return — the price already captured the growth. A review (never an auto-exit) is due.",
          );
        }
      } else {
        reasons.push(
          `12-month prediction: base case ${fmtSignedPct(predBase)}/yr, confidence ${predConf ?? "unknown"}.`,
        );
      }
    } else {
      gaps.push("12-month prediction not computable yet (no stored fundamentals growth inputs)");
    }

    if (valuation === "Cheap") {
      if (level === "HOLD") {
        level = "HOLD & ACCUMULATE";
        reasons.push(
          "Valuation verdict: CHEAP with the thesis intact — an accumulation window (price is information; the thesis is the verdict).",
        );
      } else {
        reasons.push("Valuation verdict: CHEAP — but the signal stays at its review level (cheapness never rescues a weakening thesis).");
      }
    } else if (valuation === "Fair") {
      reasons.push("Valuation verdict: FAIR — price roughly tracks the fundamentals.");
    } else if (valuation === "Expensive") {
      reasons.push(
        "Valuation verdict: EXPENSIVE — new buys are not justified at this price; the hold itself rests on the thesis, not the quote.",
      );
    } else {
      gaps.push("valuation verdict unavailable (no computed margin-of-safety analysis yet)");
    }
  }

  const urgent = alerts?.urgent ?? 0;
  const watch = alerts?.watch ?? 0;
  if (urgent > 0 && !forcedExitReview) {
    const escalated = escalateOneLevel(level, "REVIEW SOON");
    reasons.push(
      `${urgent} URGENT alert${urgent === 1 ? "" : "s"} active (e.g. a mega order win or another material event) — ${
        escalated !== level
          ? `escalated one level to ${escalated} for an urgent look`
          : "already at the review level"
      }. Alerts carry material information; they never command an exit (only a THESIS BROKEN review does).`,
    );
    level = escalated;
  } else if (watch > 0) {
    reasons.push(
      `${watch} WATCH alert${watch === 1 ? "" : "s"} active (52-week band, score drop or 30-day drawdown) — worth a glance, not a verdict.`,
    );
  }

  if (techAny) {
    if (tech?.priceVsSma50Pct != null && tech.priceVsSma50Pct <= techBelowSma50Caution) {
      reasons.push(
        `Technicals: price ${fmtSignedPct(tech.priceVsSma50Pct)} vs its 50-day average (trend ${tech.trend ?? "n/a"}) — a price condition, information only, deliberately NOT a thesis input.${volClause}`,
      );
    } else if (tech?.rsiZone === "OVERSOLD") {
      reasons.push("Technicals: RSI in the OVERSOLD zone — historically a stretched-weak window; information only.");
    } else if (tech?.rsiZone === "OVERBOUGHT") {
      reasons.push("Technicals: RSI OVERBOUGHT — the price is running hot vs its recent range; information only.");
    }
  } else {
    gaps.push("technical conditions unavailable (fewer than 20 stored daily closes)");
  }

  if (scoreTrend != null) {
    if (scoreTrend <= scoreTrendCaution) {
      reasons.push(
        `Engine score trend ${fmtSignedPct(scoreTrend)} over ~1 year — the composite quality score has been falling (a fundamentals signal worth reading next to the thesis review).${volClause}`,
      );
    } else if (scoreTrend >= scoreTrendSupport) {
      reasons.push(`Engine score trend ${fmtSignedPct(scoreTrend)} over ~1 year — quality scores have been improving.${volClause}`);
    }
  } else {
    gaps.push("score trend not measurable yet (fewer than 2 stored score snapshots ~1 year apart)");
  }

  if (realizedVol === null && (predBase != null || scoreTrend != null)) {
    gaps.push(
      `this stock's own yearly noise (realized volatility) is not measured yet — the prediction and score-trend thresholds ride the fixed ${EXIT_SIGNALS_REFERENCE_VOL_PCT}%-reference scale instead of scaling to its own tape (needs at least 120 stored daily closes)`,
    );
  }

  if (cc === "SAURABH MUKHERJEA PASS") {
    reasons.push("Saurabh Mukherjea test: PASS (the 10-year growth + returns discipline) — supports the extended 24-month hold horizon.");
  } else if (cc === "NEAR PASS") {
    reasons.push("Saurabh Mukherjea test: NEAR PASS — hold horizon stays at the standard window.");
  } else if (cc === "FAIL") {
    reasons.push("Saurabh Mukherjea test: FAIL — no 24-month horizon extension; hold only while the thesis review stays intact.");
  }

  let holdHorizonMonths: number | null;
  if (level === "EXIT REVIEW") {
    holdHorizonMonths = 0;
  } else if (level === "REVIEW SOON") {
    holdHorizonMonths = REVIEW_SOON_HORIZON_MONTHS;
  } else if (cc === "SAURABH MUKHERJEA PASS") {
    holdHorizonMonths = HOLD_HORIZON_COFFEE_CAN_MONTHS;
  } else if (predBase != null || thesis === "THESIS STRENGTHENED" || thesis === "THESIS UNCHANGED") {
    holdHorizonMonths = HOLD_HORIZON_BASE_MONTHS;
  } else {
    holdHorizonMonths = null;
  }

  const coreGaps = (thesis == null || thesis === "INSUFFICIENT DATA" ? 1 : 0) + (predBase == null ? 1 : 0) +
    (valuation == null ? 1 : 0) + (techAny ? 0 : 1);
  let conviction: ExitConviction;
  if (forcedExitReview) {
    conviction = "high";
  } else if (coreGaps === 0) {
    conviction = "high";
  } else if (coreGaps === 1) {
    conviction = "medium";
  } else {
    conviction = "low";
  }

  if (watch > 0 && conviction === "high" && !forcedExitReview) conviction = "medium";
  for (const g of gaps) reasons.push(`${g} (conviction reduced, never guessed)`);

  const heldNote =
    input.holdingDays != null && input.holdingDays > 0
      ? ` Held for ${Math.round(input.holdingDays)} day${Math.round(input.holdingDays) === 1 ? "" : "s"}.`
      : "";
  const horizonNote =
    holdHorizonMonths == null
      ? "no honest hold-horizon basis yet"
      : level === "EXIT REVIEW"
        ? "review now"
        : `estimated hold horizon ≈ ${holdHorizonMonths} month${holdHorizonMonths === 1 ? "" : "s"}`;
  let plainEnglish: string;
  switch (level) {
    case "EXIT REVIEW":
      plainEnglish = `THESIS BROKEN — treat ${ticker} as an exit-review point (${horizonNote}). The decision and the sell order stay yours; this terminal never auto-sells.${heldNote}`;
      break;
    case "REVIEW SOON":
      plainEnglish = `${ticker} deserves a review at the next checkpoint (~${REVIEW_SOON_HORIZON_MONTHS} months) — a weakening thesis, a thin expected return at an expensive price, or material alerts asked for a fresh look.${heldNote}`;
      break;
    case "HOLD & ACCUMULATE":
      plainEnglish = `HOLD ${ticker} and the valuation says this is an accumulation window — ${horizonNote}.${heldNote}`;
      break;
    default:
      plainEnglish = `HOLD ${ticker} while the thesis stays intact — ${horizonNote}.${heldNote}`;
      break;
  }
  plainEnglish += " Signals suggest review points, never auto-sell.";

  return { ticker, signal: level, conviction, holdHorizonMonths, reasons, plainEnglish };
}
