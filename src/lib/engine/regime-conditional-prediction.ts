import { clamp } from "./math";
import { LEARNED_WEIGHT_MAX, LEARNED_WEIGHT_MIN } from "./self-learning-weights";

export type RegimeState = "BULL" | "SIDEWAYS" | "BEAR";
const REGIME_STATES: readonly RegimeState[] = ["BULL", "SIDEWAYS", "BEAR"] as const;

export type CondFamily = "momentum" | "valuation" | "technical" | "quality";
const COND_FAMILIES: readonly CondFamily[] = ["momentum", "valuation", "technical", "quality"] as const;

export interface RegimeIcInput {
  family: CondFamily;
  regime: RegimeState;
  ic: number | null;
  n: number;
}

export interface RegimeConditionalWeightsResult {
  usable: boolean;
  multipliers: Array<{
    family: CondFamily;
    regime: RegimeState;
    multiplier: number;
    ic: number | null;
    n: number;
    note: string;
  }>;
  note: string;
}

export interface ConditionalVolTermResult {
  termPp: number;
  volNowPct: number | null;
  volMedianPct: number | null;
  gapRatio: number | null;
  note: string;
}

export const REGIME_COND_GAIN = 2;

export const REGIME_COND_SHRINK_K = 10;

export const REGIME_COND_MIN_ROWS = 30;

export const COND_VOL_DRIFT_MAX_PP = 1.5;

export function regimeConditionalWeights(
  ics: ReadonlyArray<RegimeIcInput>,
): RegimeConditionalWeightsResult {
  const map = new Map<string, RegimeIcInput>();
  for (const e of Array.isArray(ics) ? ics : []) {
    if (e != null && (COND_FAMILIES as readonly string[]).includes(e.family) && (REGIME_STATES as readonly string[]).includes(e.regime)) {
      map.set(`${e.family}|${e.regime}`, {
        family: e.family,
        regime: e.regime,
        ic: typeof e.ic === "number" && Number.isFinite(e.ic) ? e.ic : null,
        n: Number.isFinite(e.n) && e.n > 0 ? Math.floor(e.n) : 0,
      });
    }
  }
  const multipliers: RegimeConditionalWeightsResult["multipliers"] = [];
  let measured = 0;
  for (const family of COND_FAMILIES) {
    for (const regime of REGIME_STATES) {
      const e = map.get(`${family}|${regime}`);
      const ic = e?.ic ?? null;
      const n = e?.n ?? 0;
      if (ic == null || n < REGIME_COND_MIN_ROWS) {
        multipliers.push({
          family,
          regime,
          multiplier: 1,
          ic,
          n,
          note:
            n === 0
              ? "no per-regime evidence yet — the hand-set weight stands"
              : `only ${n} row(s) in this regime's window (< ${REGIME_COND_MIN_ROWS}) — a multiplier from a thin window is decoration`,
        });
        continue;
      }
      measured++;
      const m = clamp(
        1 + ic * (n / (n + REGIME_COND_SHRINK_K)) * REGIME_COND_GAIN,
        LEARNED_WEIGHT_MIN,
        LEARNED_WEIGHT_MAX,
      );
      multipliers.push({
        family,
        regime,
        multiplier: Number(m.toFixed(3)),
        ic: Number(ic.toFixed(3)),
        n,
        note: `IC ${ic.toFixed(3)} over ${n} ${regime} rows → ×${m.toFixed(3)} (railed [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}], shrunk n/(n+${REGIME_COND_SHRINK_K}))`,
      });
    }
  }
  return {
    usable: measured > 0,
    multipliers,
    note:
      measured > 0
        ? `${measured} of ${COND_FAMILIES.length * REGIME_STATES.length} (family, regime) cells carry measured evidence — the rest stand at ×1.000 (named, never guessed)`
        : "no per-regime factor evidence yet — every family keeps its single all-weather weight (the per-regime ledger fills as predictions mature inside labelled regimes)",
  };
}

export function regimeMultiplierOf(
  result: RegimeConditionalWeightsResult,
  family: CondFamily,
  regime: RegimeState,
): number {
  const cell = result.multipliers.find((m) => m.family === family && m.regime === regime);
  return cell && Number.isFinite(cell.multiplier) ? cell.multiplier : 1;
}

export function conditionalVolTerm(input: {
  volNowPct: number | null;
  volHistoryPct: ReadonlyArray<number | null>;
}): ConditionalVolTermResult {
  const none = (note: string): ConditionalVolTermResult => ({
    termPp: 0,
    volNowPct: input?.volNowPct ?? null,
    volMedianPct: null,
    gapRatio: null,
    note,
  });
  const volNow = input?.volNowPct;
  if (typeof volNow !== "number" || !Number.isFinite(volNow) || volNow <= 0) {
    return none("no finite current vol forecast — the conditional-vol term abstains (0, never guessed)");
  }
  const hist = (Array.isArray(input?.volHistoryPct) ? input.volHistoryPct : []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
  );
  if (hist.length < 2) {
    return none(`only ${hist.length} stored vol observation(s) — a median of fewer than two is decoration (0)`);
  }
  const sorted = [...hist].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const gap = volNow / median;
  const term = clamp(gap - 1, -1, 1) * COND_VOL_DRIFT_MAX_PP;
  return {
    termPp: Number(term.toFixed(2)),
    volNowPct: volNow,
    volMedianPct: Number(median.toFixed(2)),
    gapRatio: Number(gap.toFixed(3)),
    note:
      `current forecast vol ${volNow.toFixed(1)}% vs the stock's own stored median ${median.toFixed(1)}% (gap ×${gap.toFixed(2)}) → ` +
      (Math.abs(term) < 0.005
        ? "≈ its own norm — the term reads 0"
        : `${term > 0 ? "+" : ""}${term.toFixed(2)}pp/yr of volatility risk premium (a TERM inside the drift, capped ±${COND_VOL_DRIFT_MAX_PP}pp — not a strategy)`),
  };
}

export function regimeConditionalSelfTest(): { allPass: boolean; passed: number; failed: number } {
  const w = regimeConditionalWeights([
    { family: "momentum", regime: "BULL", ic: 0.2, n: 100 },
    { family: "momentum", regime: "BEAR", ic: -0.15, n: 100 },
  ]);
  const bullM = regimeMultiplierOf(w, "momentum", "BULL");
  const bearM = regimeMultiplierOf(w, "momentum", "BEAR");
  const sidewaysM = regimeMultiplierOf(w, "momentum", "SIDEWAYS");
  const volHigh = conditionalVolTerm({ volNowPct: 40, volHistoryPct: [20, 22, 18, 24, 21] });
  const volNone = conditionalVolTerm({ volNowPct: null, volHistoryPct: [] });
  const checks: Array<[string, boolean]> = [
    ["a positive bull IC lifts the family weight", bullM > 1],
    ["a negative bear IC cuts it (and never below the 0.5 rail — OD4)", bearM < 1 && bearM >= 0.5],
    ["an unmeasured regime cell reads exactly 1.000", sidewaysM === 1],
    ["elevated vol vs own norm earns a positive premium", volHigh.termPp > 0],
    ["no vol forecast ⇒ term 0 with the abstaining note", volNone.termPp === 0 && volNone.note.includes("abstains")],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
