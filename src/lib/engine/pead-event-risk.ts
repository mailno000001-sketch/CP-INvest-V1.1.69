import { clamp, roundTo } from "./math";

export const PEAD_EVENT_RISK_WINDOW_DAYS = 42;

export const PEAD_EVENT_RISK_BAND_FACTOR = 1.3;

export const PEAD_DRIFT_TILT_PER_SIGMA = 0.5;

export const PEAD_DRIFT_TILT_MAX_PCT = 2;

const PEAD_SUE_HISTORY_WEIGHTS: readonly number[] = [3, 2, 1];

const PEAD_ABSORPTION_MIN_N = 5;

const PEAD_ABSORPTION_SCALE_FLOOR = 0.25;

export interface PeadEventRiskInput {

  daysToNextResults?: number | null;

  lastSueZ?: number | null;

  sueZConsensus?: number | null;

  sueHistory?: number[] | null;

  absorption?: { share30Of90Pct: number | null; n: number } | null;
}

export interface PeadEventRiskResult {

  bandWideningFactor: number;

  driftTiltPct: number;

  effectiveSueZ?: number;

  absorptionScale?: number;

  sueZConsensus?: number;

  notes: string[];
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || Number.isNaN(x) || !Number.isFinite(x) ? null : x;
}

function sigma1(z: number): string {
  return `${z > 0 ? "+" : ""}${z.toFixed(1)}σ`.replace("-", "−");
}

export function computePeadEffect(input: PeadEventRiskInput): PeadEventRiskResult | null {
  const daysRaw = numOrNull(input.daysToNextResults);

  const days = daysRaw !== null && daysRaw >= 0 ? daysRaw : null;
  const lastSueZ = numOrNull(input.lastSueZ);

  const sueZConsensus = numOrNull(input.sueZConsensus);

  const sueHistory =
    Array.isArray(input.sueHistory)
      ? (input.sueHistory as unknown[])
          .filter((z): z is number => typeof z === "number" && Number.isFinite(z))
          .slice(0, PEAD_SUE_HISTORY_WEIGHTS.length)
      : null;

  const zFromHistory =
    sueHistory !== null && sueHistory.length > 0
      ? sueHistory.reduce((s, z, i) => s + z * PEAD_SUE_HISTORY_WEIGHTS[i]!, 0) /
        PEAD_SUE_HISTORY_WEIGHTS.slice(0, sueHistory.length).reduce((s, w) => s + w, 0)
      : null;
  const effectiveSueZ = zFromHistory !== null ? zFromHistory : lastSueZ;

  const absorptionRaw = input.absorption ?? null;
  const absorptionOk =
    absorptionRaw !== null &&
    typeof absorptionRaw === "object" &&
    Number.isFinite(absorptionRaw.n) &&
    absorptionRaw.n >= PEAD_ABSORPTION_MIN_N &&
    typeof absorptionRaw.share30Of90Pct === "number" &&
    Number.isFinite(absorptionRaw.share30Of90Pct) &&
    absorptionRaw.share30Of90Pct >= 0;
  const absorptionScale =
    absorptionOk
      ? Math.max(
          PEAD_ABSORPTION_SCALE_FLOOR,
          Math.min(1, 1 - (absorptionRaw!.share30Of90Pct as number) / 100),
        )
      : 1;

  if (days === null && effectiveSueZ === null) return null;

  const notes: string[] = [];
  const withinWindow = days !== null && days <= PEAD_EVENT_RISK_WINDOW_DAYS;
  const bandWideningFactor = withinWindow ? PEAD_EVENT_RISK_BAND_FACTOR : 1;
  if (days !== null) {
    notes.push(
      withinWindow
        ? `results in ${days} day${days === 1 ? "" : "s"} — event risk, bands widened ${PEAD_EVENT_RISK_BAND_FACTOR}×`
        : `results in ${days} days — outside the 6-week event-risk window, bands unchanged`,
    );
  }
  const driftTiltPct =
    effectiveSueZ === null
      ? 0
      : roundTo(
          clamp(
            effectiveSueZ * PEAD_DRIFT_TILT_PER_SIGMA * absorptionScale,
            -PEAD_DRIFT_TILT_MAX_PCT,
            PEAD_DRIFT_TILT_MAX_PCT,
          ),
          2,
        ) ?? 0;
  if (effectiveSueZ !== null) {
    const strength = Math.abs(effectiveSueZ) >= 2.5 ? "strong" : "mild";
    const direction = effectiveSueZ >= 0 ? "positive" : "negative";
    const trendNote =
      sueHistory !== null && sueHistory.length > 1
        ? `the ${sueHistory.length}-quarter SUE trend (3/2/1 newest-heaviest weights → effective ${sigma1(effectiveSueZ)})`
        : `last surprise ${sigma1(effectiveSueZ)}`;
    const absorptionNote =
      absorptionOk
        ? ` · the app's own measured absorption window (median ${Math.round(absorptionRaw!.share30Of90Pct as number)}% of the 90-day post-announcement move realized by day 30, n = ${Math.round(absorptionRaw!.n as number)}) scales the tilt ×${absorptionScale.toFixed(2)}`
        : "";
    notes.push(
      `${trendNote} — ${strength} ${direction} drift (tilt ${driftTiltPct > 0 ? "+" : ""}${driftTiltPct.toFixed(2)}%/yr, capped ±2${absorptionNote})`,
    );
  }

  if (sueZConsensus !== null) {
    notes.push(
      `two SUE lenses on record: own-history (lite) ${effectiveSueZ !== null ? sigma1(effectiveSueZ) : "absent"} + street-consensus (Wave K2) ${sigma1(sueZConsensus)} — the drift tilt stays priced on the own-history lens; the street-consensus z (actual vs the street's pre-announcement consensus, sue-engine) rides as labelled context`,
    );
  }
  return {
    bandWideningFactor,
    driftTiltPct,
    ...(effectiveSueZ !== null ? { effectiveSueZ } : {}),
    ...(absorptionOk ? { absorptionScale } : {}),
    ...(sueZConsensus !== null ? { sueZConsensus } : {}),
    notes,
  };
}
