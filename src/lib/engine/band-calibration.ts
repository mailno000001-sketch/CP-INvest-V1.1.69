import { roundTo } from "./math";

const BASE_HALF_WIDTH_BY_TIER: Record<"HIGH" | "MEDIUM" | "LOW", number> = {
  HIGH: 15,
  MEDIUM: 18,
  LOW: 24,
};

export const BAND_HARD_CAP_PCT = 60;

const BAND_YOUNG_LEDGER_MIN_ROWS = 10;

const BAND_REGIME_MIN_ROWS = 10;

const BAND_YOUNG_LEDGER_MULTIPLIER = 1.5;

const BAND_MEASURED_MIN_FRACTION = 0.5;

export interface BandLedgerContext {

  gradedRows: number;

  pooledRmsePct: number | null;

  currentRegime: string | null;

  regimeBlocks: ReadonlyArray<{ regime: string; n: number; rmsePct: number | null }>;
}

export interface BandCalibrationInput {

  baseHalfWidthAnnualPct?: number | null;

  confidence?: "HIGH" | "MEDIUM" | "LOW" | null;

  honestyGrade?: "A" | "B" | "C" | null;

  disagreementVerdict?: string | null;

  earningsVolatilityPct?: number | null;

  niftyRealizedVolPct?: number | null;

  liquidityTier?: "large" | "mid" | "small" | "micro" | "illiquid" | null;

  daysToNextResults?: number | null;

  empiricalMultiplier?: number | null;

  garchVolPct?: number | null;

  garchVolMethod?: string | null;

  ohlcVolPct?: number | null;

  bandLedger?: BandLedgerContext | null;
}

export interface BandMultiplier {
  reason: string;
  factor: number;
}

export interface BandCalibrationResult {

  halfWidthAnnualPct: number;

  baseHalfWidthAnnualPct: number;

  effectiveConfidence: "HIGH" | "MEDIUM" | "LOW";

  multipliers: BandMultiplier[];

  notes: string[];
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function fmt1(x: number): string {
  const r = roundTo(x, 1);
  return r === null ? "—" : `${r}`;
}

export const BAND_COVERAGE_TARGET_PCT = 66.7;

export const EMPIRICAL_BAND_MIN_SAMPLES = 10;

export const EMPIRICAL_BAND_MULTIPLIER_MIN = 0.75;
export const EMPIRICAL_BAND_MULTIPLIER_MAX = 1.35;

export const PREDICTION_BAND_CALIBRATION_SETTING_KEY = "prediction-band-calibration";

const GARCH_BAND_REFERENCE_VOL_PCT = 30;

const GARCH_BAND_VOL_SENSITIVITY = 50;

const GARCH_BAND_MAX_WIDENING = 0.4;

export interface EmpiricalBandTierCoverage {
  tier: "HIGH" | "MEDIUM" | "LOW";

  coveragePct: number;

  n: number;
}

export interface EmpiricalBandTierResult {
  tier: "HIGH" | "MEDIUM" | "LOW";
  coveragePct: number;
  n: number;

  multiplier: number;

  learned: boolean;

  note: string;
}

export interface EmpiricalBandCalibration {
  tiers: EmpiricalBandTierResult[];
}

export interface BandCalibrationStoreTier {
  tier: "HIGH" | "MEDIUM" | "LOW";
  coveragePct: number;
  n: number;
  multiplier: number;
}

export interface BandCalibrationStore {
  version: number;
  tiers: BandCalibrationStoreTier[];
  updatedAt: string;
  stats: { evaluatedSnapshots: number; tiersLearned: number };
}

function fmtCov(x: number): string {
  const oneDecimal = Math.round(x * 10) / 10;
  return `${Number.isInteger(oneDecimal) ? oneDecimal : oneDecimal.toFixed(1)}`;
}

export function computeEmpiricalBandMultipliers(
  coverage: EmpiricalBandTierCoverage[],
): EmpiricalBandCalibration {
  const safeRows = Array.isArray(coverage)
    ? coverage.filter(
        (r) =>
          r != null &&
          (r.tier === "HIGH" || r.tier === "MEDIUM" || r.tier === "LOW") &&
          typeof r.coveragePct === "number" &&
          Number.isFinite(r.coveragePct) &&
          typeof r.n === "number" &&
          Number.isFinite(r.n),
      )
    : [];
  const byTier = new Map<"HIGH" | "MEDIUM" | "LOW", EmpiricalBandTierCoverage>();
  for (const r of safeRows) {
    const prev = byTier.get(r.tier);

    if (prev == null || prev.n <= r.n) byTier.set(r.tier, r);
  }
  const tiers: EmpiricalBandTierResult[] = (["HIGH", "MEDIUM", "LOW"] as const).map((tier) => {
    const row = byTier.get(tier);
    const n = row != null ? Math.max(0, Math.round(row.n)) : 0;
    const coveragePct = row != null && Number.isFinite(row.coveragePct) ? row.coveragePct : 0;
    if (row == null || n < EMPIRICAL_BAND_MIN_SAMPLES) {
      return {
        tier,
        coveragePct,
        n,
        multiplier: 1,
        learned: false,
        note:
          row == null
            ? `${tier} tier: no matured bands of this tier in the ledger yet — unlearned, the base half-width stands`
            : `${tier} tier: only ${n} matured band${n === 1 ? "" : "s"} — below the ${EMPIRICAL_BAND_MIN_SAMPLES}-band floor, unlearned, the base half-width stands`,
      };
    }
    const raw = Math.sqrt(BAND_COVERAGE_TARGET_PCT / Math.max(coveragePct, 5));
    const clamped = Math.min(
      EMPIRICAL_BAND_MULTIPLIER_MAX,
      Math.max(EMPIRICAL_BAND_MULTIPLIER_MIN, raw),
    );
    const multiplier = Math.round(clamped * 100) / 100;
    const direction = multiplier < 1 ? "narrows" : multiplier > 1 ? "widens" : "leaves unchanged";
    return {
      tier,
      coveragePct,
      n,
      multiplier,
      learned: true,
      note:
        multiplier === 1
          ? `${tier} tier covered ${fmtCov(coveragePct)}% of ${n} matured bands — right at the ${BAND_COVERAGE_TARGET_PCT}% target, the base half-width stands`
          : `${tier} tier covered ${fmtCov(coveragePct)}% of ${n} matured bands vs the ${BAND_COVERAGE_TARGET_PCT}% (2/3) target — learned multiplier ×${multiplier.toFixed(2)} ${direction} the base toward honest coverage${
              Math.abs(clamped - raw) > 1e-12 ? ` (raw ×${raw.toFixed(3)} clamped to [${EMPIRICAL_BAND_MULTIPLIER_MIN}, ${EMPIRICAL_BAND_MULTIPLIER_MAX}])` : ""
            }`,
    };
  });
  return { tiers };
}

export function parseBandCalibrationStore(raw: string): BandCalibrationStore | null {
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
  const rawTiers = o.tiers;
  if (!Array.isArray(rawTiers)) return null;
  const tiers: BandCalibrationStoreTier[] = [];
  for (const t of rawTiers) {
    if (t === null || typeof t !== "object" || Array.isArray(t)) return null;
    const r = t as Record<string, unknown>;
    if (r.tier !== "HIGH" && r.tier !== "MEDIUM" && r.tier !== "LOW") return null;
    const coveragePct = r.coveragePct;
    if (typeof coveragePct !== "number" || !Number.isFinite(coveragePct) || coveragePct < 0 || coveragePct > 100) return null;
    const n = r.n;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
    const multiplier = r.multiplier;
    if (
      typeof multiplier !== "number" ||
      !Number.isFinite(multiplier) ||
      multiplier < EMPIRICAL_BAND_MULTIPLIER_MIN - 1e-9 ||
      multiplier > EMPIRICAL_BAND_MULTIPLIER_MAX + 1e-9
    )
      return null;
    tiers.push({ tier: r.tier, coveragePct, n, multiplier });
  }
  const stats = (o.stats ?? {}) as Record<string, unknown>;
  const statNum = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return {
    version,
    tiers,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
    stats: { evaluatedSnapshots: statNum(stats.evaluatedSnapshots), tiersLearned: statNum(stats.tiersLearned) },
  };
}

export function computeBandHalfWidth(input: BandCalibrationInput): BandCalibrationResult {
  const notes: string[] = [];
  const multipliers: BandMultiplier[] = [];

  const explicitBase = numOrNull(input.baseHalfWidthAnnualPct);
  const confidence = input.confidence ?? null;
  const honestyGrade = input.honestyGrade ?? null;
  const disagreement =
    typeof input.disagreementVerdict === "string" ? input.disagreementVerdict : null;
  const earningsVol = numOrNull(input.earningsVolatilityPct);
  const niftyVol = numOrNull(input.niftyRealizedVolPct);
  const liquidityTier = input.liquidityTier ?? null;
  const daysToResults = numOrNull(input.daysToNextResults);
  const empiricalMultiplier = numOrNull(input.empiricalMultiplier);

  const garchVolPct = numOrNull(input.garchVolPct);

  const ohlcVolPct = numOrNull(input.ohlcVolPct);

  const garchVolMethod =
    typeof input.garchVolMethod === "string" && input.garchVolMethod.length > 0 ? input.garchVolMethod : null;

  const bandLedgerRaw = input.bandLedger ?? null;
  const bandLedger =
    bandLedgerRaw !== null &&
    typeof bandLedgerRaw === "object" &&
    Number.isFinite(bandLedgerRaw.gradedRows) &&
    bandLedgerRaw.gradedRows >= 0
      ? {
          gradedRows: Math.floor(bandLedgerRaw.gradedRows),
          pooledRmsePct: numOrNull(bandLedgerRaw.pooledRmsePct),
          currentRegime:
            typeof bandLedgerRaw.currentRegime === "string" && bandLedgerRaw.currentRegime.length > 0
              ? bandLedgerRaw.currentRegime
              : null,
          regimeBlocks: Array.isArray(bandLedgerRaw.regimeBlocks)
            ? bandLedgerRaw.regimeBlocks
                .filter(
                  (b): b is { regime: string; n: number; rmsePct: number | null } =>
                    b !== null && typeof b === "object" && typeof (b as { regime?: unknown }).regime === "string",
                )
                .map((b) => ({
                  regime: b.regime,
                  n: Number.isFinite(b.n) ? Math.floor(b.n) : 0,
                  rmsePct: numOrNull(b.rmsePct),
                }))
            : [],
        }
      : null;

  let effective: "HIGH" | "MEDIUM" | "LOW" = confidence ?? "MEDIUM";
  if (confidence === null) {
    notes.push(
      "Driver confidence not provided — the MEDIUM base band (±18%/yr) is assumed, never guessed tighter.",
    );
  }
  if (disagreement === "HARD TO JUDGE" && effective === "HIGH") {
    effective = "MEDIUM";
    notes.push(
      "Unified confidence: the masters split widely (HARD TO JUDGE) — the driver confidence is capped at MEDIUM.",
    );
  }
  if (honestyGrade === "C") {
    const before = effective;
    effective = effective === "HIGH" ? "MEDIUM" : "LOW";
    if (before !== effective) {
      notes.push(
        `Unified confidence: data grade C (the weakest data tier) downgraded the confidence one notch (${before} → ${effective}).`,
      );
    }
  }

  const base =
    explicitBase !== null && explicitBase > 0
      ? explicitBase
      : BASE_HALF_WIDTH_BY_TIER[effective];
  if (explicitBase !== null && explicitBase > 0) {
    notes.push(
      `Base half-width ±${fmt1(base)}%/yr supplied by the caller (its own band system — the tier lookup is skipped).`,
    );
  }

  if (bandLedger !== null) {
    if (bandLedger.gradedRows < BAND_YOUNG_LEDGER_MIN_ROWS) {

      multipliers.push({ reason: "Young accuracy ledger", factor: BAND_YOUNG_LEDGER_MULTIPLIER });
      notes.push(
        `Young accuracy ledger — only ${bandLedger.gradedRows} graded call(s) on record (below the ${BAND_YOUNG_LEDGER_MIN_ROWS}-row floor): the ledger has not yet measured its own error scale, so the honest range widens ×${BAND_YOUNG_LEDGER_MULTIPLIER.toFixed(1)} (a precision claim the record has not earned is decoration, not calibration).`,
      );
    } else {

      const block =
        bandLedger.currentRegime !== null
          ? bandLedger.regimeBlocks.find((b) => b.regime === bandLedger.currentRegime) ?? null
          : null;
      const regimeUsable =
        block !== null && block.n >= BAND_REGIME_MIN_ROWS && block.rmsePct !== null && block.rmsePct > 0;
      const pooledUsable = bandLedger.pooledRmsePct !== null && bandLedger.pooledRmsePct > 0;
      if (regimeUsable && block !== null) {
        const measuredPct = block.rmsePct as number;
        const factor = Math.max(BAND_MEASURED_MIN_FRACTION, measuredPct / base);
        const reBasedPct = Math.min(base * factor, BAND_HARD_CAP_PCT);
        multipliers.push({
          reason: `Regime-conditional ledger scale (${block.regime}, RMSE ${fmt1(measuredPct)}%)`,
          factor,
        });
        notes.push(
          `REGIME-CONDITIONAL BAND — the accuracy ledger's own ${block.regime}-regime error scale stands in for the tier band: RMSE ${fmt1(measuredPct)}%/yr over ${block.n} graded call(s) in this regime → the half-width moves ${fmt1(base)} → ${fmt1(reBasedPct)}%/yr${factor < 1 ? ` (narrowed, floored at ×${BAND_MEASURED_MIN_FRACTION} of the tier base — a measured scale, not a precision license)` : ""}; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules.`,
        );
      } else if (pooledUsable) {
        const measuredPct = bandLedger.pooledRmsePct as number;
        const factor = Math.max(BAND_MEASURED_MIN_FRACTION, measuredPct / base);
        const reBasedPct = Math.min(base * factor, BAND_HARD_CAP_PCT);
        multipliers.push({ reason: `Pooled ledger scale (RMSE ${fmt1(measuredPct)}%)`, factor });
        notes.push(
          `POOLED LEDGER BAND — the current regime${bandLedger.currentRegime !== null ? ` (${bandLedger.currentRegime})` : ""} has no measured block at the ${BAND_REGIME_MIN_ROWS}-row floor, so the ledger's ALL-REGIME error scale stands: RMSE ${fmt1(measuredPct)}%/yr over ${bandLedger.gradedRows} graded call(s) → the half-width moves ${fmt1(base)} → ${fmt1(reBasedPct)}%/yr (floored at ×${BAND_MEASURED_MIN_FRACTION} of the tier base; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules).`,
        );
      } else {
        notes.push(
          `The accuracy ledger carries ${bandLedger.gradedRows} graded call(s) but no measurable error scale (the regime block and the pooled RMSE are both absent) — the tier band stands uncalibrated (named, never guessed).`,
        );
      }
    }
  }
  if (honestyGrade === "C") {
    multipliers.push({ reason: "Data grade C", factor: 1.25 });
    notes.push(
      "Data grade C — the data behind the scores is the weakest tier; the honest range widens ×1.25.",
    );
  }
  if (disagreement === "HARD TO JUDGE") {
    multipliers.push({ reason: "Masters hard to judge", factor: 1.15 });
    notes.push(
      "Masters split widely (HARD TO JUDGE) — the average is a number about nothing; the honest range widens ×1.15.",
    );
  }
  if (earningsVol !== null && earningsVol > 0) {
    const factor = 1 + Math.min(0.4, earningsVol / 50);
    multipliers.push({ reason: `Earnings volatility ${fmt1(earningsVol)}%`, factor });
    notes.push(
      `Earnings-growth dispersion ${fmt1(earningsVol)}% (std-dev of the company's own YoY PAT growth) — lumpy earnings widen the honest range ×${factor.toFixed(2)} (capped ×1.40).`,
    );
  }
  if (niftyVol !== null && niftyVol > 0) {
    if (niftyVol > 28) {
      multipliers.push({ reason: "Market volatility regime high", factor: 1.4 });
      notes.push(
        `Market realized volatility ${fmt1(niftyVol)}%/yr (> 28%) — a violent regime widens EVERY single-name band ×1.4.`,
      );
    } else if (niftyVol > 20) {
      multipliers.push({ reason: "Market volatility regime elevated", factor: 1.2 });
      notes.push(
        `Market realized volatility ${fmt1(niftyVol)}%/yr (> 20%) — an elevated regime widens every single-name band ×1.2.`,
      );
    }
  }

  if (garchVolPct !== null && garchVolPct > GARCH_BAND_REFERENCE_VOL_PCT) {
    const factor =
      1 +
      Math.min(
        GARCH_BAND_MAX_WIDENING,
        Math.max(0, (garchVolPct - GARCH_BAND_REFERENCE_VOL_PCT) / GARCH_BAND_VOL_SENSITIVITY),
      );

    if (garchVolMethod === null) {
      multipliers.push({ reason: `GARCH(1,1) forecast volatility ${fmt1(garchVolPct)}%`, factor });
      notes.push(
        `GARCH(1,1) forecast volatility ${fmt1(garchVolPct)}%/yr (the stock's own conditional vol from ≥ 60 stored daily closes — the forward-looking regime, not a trailing average) — above the ${GARCH_BAND_REFERENCE_VOL_PCT}%/yr reference, the honest range widens ×${factor.toFixed(2)} (capped ×${(1 + GARCH_BAND_MAX_WIDENING).toFixed(1)}; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules).`,
      );
    } else {
      multipliers.push({ reason: `${garchVolMethod} forecast volatility ${fmt1(garchVolPct)}%`, factor });
      notes.push(
        `${garchVolMethod} forecast volatility ${fmt1(garchVolPct)}%/yr (the stock's own conditional vol from the stored daily closes — the forward-looking regime, not a trailing average; the label names WHICH fit stood) — above the ${GARCH_BAND_REFERENCE_VOL_PCT}%/yr reference, the honest range widens ×${factor.toFixed(2)} (capped ×${(1 + GARCH_BAND_MAX_WIDENING).toFixed(1)}; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules).`,
      );
    }
  }

  if (ohlcVolPct !== null && ohlcVolPct > GARCH_BAND_REFERENCE_VOL_PCT) {
    const factor =
      1 +
      Math.min(
        GARCH_BAND_MAX_WIDENING,
        Math.max(0, (ohlcVolPct - GARCH_BAND_REFERENCE_VOL_PCT) / GARCH_BAND_VOL_SENSITIVITY),
      );
    multipliers.push({ reason: `Measured OHLC range volatility ${fmt1(ohlcVolPct)}%`, factor });
    notes.push(
      `Measured OHLC range volatility ${fmt1(ohlcVolPct)}%/yr (the Parkinson/Garman–Klass/Yang–Zhang median over the stored bhavcopy highs/lows — the measured intraday-range regime) — above the ${GARCH_BAND_REFERENCE_VOL_PCT}%/yr reference, the honest range widens ×${factor.toFixed(2)} (capped ×${(1 + GARCH_BAND_MAX_WIDENING).toFixed(1)}; the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules). Range estimators read below close-vol in gap-heavy series — this rail only ever widens, never narrows.`,
    );
  }
  if (liquidityTier === "micro" || liquidityTier === "illiquid" || liquidityTier === "small") {
    const spec =
      liquidityTier === "micro"
        ? { reason: "Microcap liquidity", factor: 1.3, why: "a microcap cannot always be exited at the model price" }
        : liquidityTier === "illiquid"
          ? { reason: "Illiquid tape", factor: 1.5, why: "an illiquid tape exits at whatever price a buyer offers" }
          : { reason: "Smallcap liquidity", factor: 1.1, why: "smallcap exits are slower and thinner than the large caps the band math grew up on" };
    multipliers.push({ reason: spec.reason, factor: spec.factor });
    notes.push(
      `Liquidity tier ${liquidityTier.toUpperCase()} — ${spec.why}; the honest range widens ×${spec.factor.toFixed(2)}.`,
    );
  }
  if (daysToResults !== null && daysToResults >= 0 && daysToResults <= 42) {

    const weeks = Math.ceil(daysToResults / 7);
    const label = weeks <= 1 ? "Results within a week" : `Results in ${weeks} weeks`;
    multipliers.push({ reason: label, factor: 1.3 });
    notes.push(
      `Results due in ${daysToResults} day(s) — the print is a step-change, not a smooth drift; the honest range widens ×1.30 until it is out.`,
    );
  }

  if (empiricalMultiplier !== null && Math.abs(empiricalMultiplier - 1) > 1e-9) {
    multipliers.push({ reason: "Empirical band calibration", factor: empiricalMultiplier });
    notes.push(
      `Empirical band calibration ×${empiricalMultiplier.toFixed(2)} — the ledger's own measured band coverage says the base widths for calls like this one were miscalibrated; the base is re-learned toward the ${BAND_COVERAGE_TARGET_PCT}% (2/3) coverage target (the ${BAND_HARD_CAP_PCT}%/yr hard cap still rules).`,
    );
  }

  const product = multipliers.reduce((p, m) => p * m.factor, 1);
  let finalWidth = roundTo(base * product, 1) ?? base * product;
  if (finalWidth > BAND_HARD_CAP_PCT) {
    notes.push(
      `Final half-width ${fmt1(base * product)}%/yr hard-capped at ${BAND_HARD_CAP_PCT}%/yr — beyond that a band is decoration, not information.`,
    );
    finalWidth = BAND_HARD_CAP_PCT;
  }

  return {
    halfWidthAnnualPct: finalWidth,
    baseHalfWidthAnnualPct: base,
    effectiveConfidence: effective,
    multipliers,
    notes,
  };
}
