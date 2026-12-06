import { clamp, yoyGrowth } from "./math";
import { grangerCausality, type GrangerResult } from "./granger";

export interface SeriesPoint {

  dateKey: string;
  value: number;
}

export interface RegulatorTiltInput {

  family: string;

  series: ReadonlyArray<SeriesPoint>;

  target: ReadonlyArray<SeriesPoint>;

  positiveIsBullish: boolean;

  maxLag?: number;
}

export interface RegulatorTilt {

  tilt: number | null;

  grangerPass: boolean | null;

  direction: "positive" | "negative" | null;

  verdict: string;

  notes: string[];
}

export const MIN_ALIGNED_POINTS = 24;

export const DEFAULT_MAX_LAG = 3;

export const GRANGER_GATE_P = 0.1;

const GATE_P_DISPLAY = "0.10";

export const MOMENTUM_WINDOW = 3;

export const TILT_UNIT = 1.0;

export const TILT_LIMIT = 1.5;

const NECESSARY_NOT_PROOF =
  "Honesty: correlation is not causation — the Granger gate is a necessary condition, not proof. Passing buys consideration of a tilt, never proof of demand, and a third series may still drive both.";

const fmtP = (p: number): string => (p > 0 && p < 1e-4 ? p.toExponential(2) : p.toFixed(4));

const fmtF = (f: number | null): string => (f == null ? "n/a" : f.toFixed(4));

interface DatedMap {
  ok: true;
  map: Map<string, number>;
  duplicates: number;
}
interface DatedMapRefusal {
  ok: false;
  reason: string;
}

function toDatedMap(label: string, points: ReadonlyArray<SeriesPoint>): DatedMap | DatedMapRefusal {
  if (!Array.isArray(points)) {
    return { ok: false, reason: `the ${label} is not an array — nothing to align` };
  }
  const pts: readonly SeriesPoint[] = points;
  const map = new Map<string, number>();
  let duplicates = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p == null || typeof p !== "object") {
      return {
        ok: false,
        reason: `the ${label} has a malformed entry at index ${i} (not a point) — the run refuses rather than guessing which measurement it was`,
      };
    }
    const key = typeof p.dateKey === "string" ? p.dateKey.trim() : "";
    if (!key) {
      return {
        ok: false,
        reason: `the ${label} has an entry at index ${i} with no usable dateKey — a point without a date cannot be aligned, and the run refuses rather than dropping it silently`,
      };
    }
    if (typeof p.value !== "number" || !Number.isFinite(p.value)) {
      return {
        ok: false,
        reason: `the ${label} has a non-finite value at index ${i} (dateKey ${key}) — not a measurement; the run refuses rather than dropping, bridging or imputing it`,
      };
    }
    if (map.has(key)) duplicates++;
    map.set(key, p.value);
  }
  return { ok: true, map, duplicates };
}

function computeTilt(input: RegulatorTiltInput): RegulatorTilt {
  const family =
    typeof input.family === "string" && input.family.trim().length > 0
      ? input.family.trim()
      : "(unnamed family)";

  const notes: string[] = [NECESSARY_NOT_PROOF];
  if (family === "(unnamed family)") {
    notes.push("No usable family label was given — the verdict says so rather than inventing one.");
  }

  if (input.maxLag !== undefined) {
    if (typeof input.maxLag !== "number" || !Number.isFinite(input.maxLag) || Math.floor(input.maxLag) < 1) {
      const reason = `maxLag ${String(input.maxLag)} is not a usable lag (a whole number ≥ 1) — never silently repaired into the default ${DEFAULT_MAX_LAG}`;
      notes.push(reason + ".");
      return {
        tilt: null,
        grangerPass: null,
        direction: null,
        verdict: `ABSTAINS — ${reason}; no tilt, no claim.`,
        notes,
      };
    }
  }
  const maxLag = input.maxLag === undefined ? DEFAULT_MAX_LAG : input.maxLag;

  if (typeof input.positiveIsBullish !== "boolean") {
    const reason =
      "positiveIsBullish is not a boolean; the family semantics decide the tilt's sign, so the run refuses rather than guessing a direction";
    notes.push(reason + ".");
    return {
      tilt: null,
      grangerPass: null,
      direction: null,
      verdict: `ABSTAINS — ${reason}. No tilt, no claim.`,
      notes,
    };
  }

  const reg = toDatedMap("regulator series", input.series);
  if (!reg.ok) {
    notes.push(reg.reason);
    return { tilt: null, grangerPass: null, direction: null, verdict: `ABSTAINS — ${reg.reason}; no tilt, no claim.`, notes };
  }
  const tgt = toDatedMap("target series", input.target);
  if (!tgt.ok) {
    notes.push(tgt.reason);
    return { tilt: null, grangerPass: null, direction: null, verdict: `ABSTAINS — ${tgt.reason}; no tilt, no claim.`, notes };
  }

  if (reg.duplicates > 0) {
    notes.push(`Duplicate dateKeys in the regulator series: ${reg.duplicates} collapsed to the LAST occurrence (the most recent revision wins) — disclosed, never silent.`);
  }
  if (tgt.duplicates > 0) {
    notes.push(`Duplicate dateKeys in the target series: ${tgt.duplicates} collapsed to the LAST occurrence — disclosed, never silent.`);
  }

  const keys: string[] = [];
  for (const k of reg.map.keys()) if (tgt.map.has(k)) keys.push(k);
  keys.sort();

  if (keys.length < MIN_ALIGNED_POINTS) {
    notes.push(
      `Alignment: only ${keys.length} dateKey${keys.length === 1 ? "" : "s"} common to both series (< ${MIN_ALIGNED_POINTS} required) — below the floor a lead test is noise dressed as evidence, so the engine abstains BEFORE testing.`,
    );
    return {
      tilt: null,
      grangerPass: null,
      direction: null,
      verdict: `ABSTAINS — ${family} vs the target: only ${keys.length} aligned dateKeys (< ${MIN_ALIGNED_POINTS} required to even test whether ${family} leads); no tilt, no claim.`,
      notes,
    };
  }

  const firstKey = keys[0];
  const lastKey = keys[keys.length - 1];

  let asymmetric = 0;
  for (const k of reg.map.keys()) if (k > firstKey && k < lastKey && !tgt.map.has(k)) asymmetric++;
  for (const k of tgt.map.keys()) if (k > firstKey && k < lastKey && !reg.map.has(k)) asymmetric++;
  if (asymmetric > 0) {
    notes.push(
      `Alignment window ${firstKey}…${lastKey}: ${asymmetric} dateKey${asymmetric === 1 ? "" : "s"} exist in only one series — growth across such holes SPANS them (adjacent aligned points are differenced). Counted and disclosed here, never silently spanned.`,
    );
  }

  const regGrowth: number[] = [];
  const tgtGrowth: number[] = [];
  for (let i = 1; i < keys.length; i++) {
    const gReg = yoyGrowth(reg.map.get(keys[i - 1]), reg.map.get(keys[i]));
    const gTgt = yoyGrowth(tgt.map.get(keys[i - 1]), tgt.map.get(keys[i]));
    const badBase = gReg === null || gTgt === null;
    const badFinite = !badBase && (!Number.isFinite(gReg) || !Number.isFinite(gTgt));
    if (badBase || badFinite) {
      const which = badBase
        ? gReg === null
          ? "regulator series"
          : "target series"
        : Number.isFinite(gReg)
          ? "target series"
          : "regulator series";
      const why = badBase
        ? "the previous aligned value is ≤ 0 or not finite — a growth rate from that base would be meaningless"
        : "the growth rate did not come out finite (a near-zero base against a far larger value) — not a measurement";
      notes.push(`Growth transform refused at ${keys[i]} (${which}): ${why}. Never bridged, never imputed.`);
      return {
        tilt: null,
        grangerPass: null,
        direction: null,
        verdict: `ABSTAINS — the period-over-period growth could not be computed at ${keys[i]} (${which}); no tilt, no claim.`,
        notes,
      };
    }
    regGrowth.push(gReg);
    tgtGrowth.push(gTgt);
  }

  const g: GrangerResult = grangerCausality(regGrowth, tgtGrowth, maxLag);
  notes.push(g.note);
  notes.push(
    `Sample: ${keys.length} aligned dateKeys (${firstKey}…${lastKey}) → ${regGrowth.length} growth observations → ${g.n} Granger design rows at lag ${g.lagUsed}.`,
  );

  if (g.verdict === "insufficient-data") {
    notes.push(
      `The reused screen abstained on its own floors (${g.n} design rows at lag ${g.lagUsed} sit below its default minObs of 3·lag+15 = ${3 * g.lagUsed + 15}) — this engine's ${MIN_ALIGNED_POINTS}-point gate is a necessary pre-filter, never a promise the screen can run.`,
    );
    return {
      tilt: null,
      grangerPass: null,
      direction: null,
      verdict: `ABSTAINS — ${family}: the Granger screen itself abstained before any test (its own floors or an unusable design — the exact reason is in its note above); no tilt, no claim.`,
      notes,
    };
  }

  const p = g.pValue;
  if (p === null) {
    notes.push(
      "Granger gate FAILED: the screen ran but returned no F/p (a degenerate effect — its own lags already predict it, no variance left for ANY cause) — no lead, no tilt.",
    );
    return {
      tilt: null,
      grangerPass: false,
      direction: null,
      verdict: `NO TILT — ${family} fails to lead and never earns a tilt: the target's own lags already explain it and no F statistic exists to improve on.`,
      notes,
    };
  }

  if (p > GRANGER_GATE_P) {
    notes.push(
      `Granger gate FAILED: lag ${g.lagUsed}, F = ${fmtF(g.fStat)}, p = ${fmtP(p)} > ${GATE_P_DISPLAY} — the regulator's lagged growth adds no forecast value beyond the target's own lags. No lead, no tilt.`,
    );
    return {
      tilt: null,
      grangerPass: false,
      direction: null,
      verdict: `NO TILT — ${family} fails to lead and never earns a tilt: its lagged growth adds no forecast value to the target's returns beyond the target's own lags (p = ${fmtP(p)} > ${GATE_P_DISPLAY} gate at lag ${g.lagUsed}).`,
      notes,
    };
  }

  notes.push(
    `Granger gate PASSED: lag ${g.lagUsed}, F = ${fmtF(g.fStat)}, p = ${fmtP(p)} ≤ ${GATE_P_DISPLAY}` +
      (p >= 0.05
        ? " — above the terminal-wide 0.05 significance bar but within this screen's 0.10 consideration gate: weak evidence, stated as such"
        : "") +
      ".",
  );

  const momWindow = Math.min(MOMENTUM_WINDOW, regGrowth.length);
  let momSum = 0;
  for (let i = regGrowth.length - momWindow; i < regGrowth.length; i++) momSum += regGrowth[i];
  const momentumMean = momWindow > 0 ? momSum / momWindow : 0;
  const dirSign = Number.isFinite(momentumMean) ? Math.sign(momentumMean) : 0;
  const direction: "positive" | "negative" | null = dirSign > 0 ? "positive" : dirSign < 0 ? "negative" : null;
  const semantics = input.positiveIsBullish ? 1 : -1;
  const tilt = clamp(dirSign * semantics * TILT_UNIT, -TILT_LIMIT, TILT_LIMIT);
  notes.push(
    `Recent momentum: mean of the regulator's last ${momWindow} growth observations = ${momentumMean.toFixed(2)}%/period → direction ${direction ?? "flat (exactly zero)"}; effectiveTilt = clamp(${dirSign} × ${semantics > 0 ? "+1" : "−1"} × ${TILT_UNIT}, ±${TILT_LIMIT}) = ${tilt > 0 ? "+" : ""}${tilt.toFixed(1)}.`,
  );
  notes.push(
    `Family semantics: positiveIsBullish = ${input.positiveIsBullish} — ${
      input.positiveIsBullish
        ? "a rising regulator value means rising demand"
        : "a rising regulator value means FALLING demand — the tilt's sign is inverted"
    }. The tilt is a signed strength; the caller maps it to %/yr or portfolio units.`,
  );

  const verdict =
    tilt === 0
      ? `${family} Granger-leads the target's returns (p = ${fmtP(p)} ≤ ${GATE_P_DISPLAY} at lag ${g.lagUsed}) but its recent ${momWindow}-period momentum is exactly flat — the earned tilt is 0.0 and no direction is claimed.`
      : `${tilt > 0 ? "BULLISH" : "BEARISH"} DEMAND TILT ${tilt > 0 ? "+" : ""}${tilt.toFixed(1)} — ${family}'s growth Granger-leads the target's returns (p = ${fmtP(p)} ≤ ${GATE_P_DISPLAY} at lag ${g.lagUsed}) and its recent ${momWindow}-period momentum is ${direction}` +
        (input.positiveIsBullish
          ? ""
          : " — inverted by family semantics (positiveIsBullish = false: a rising regulator value means FALLING demand)") +
        ".";

  return { tilt, grangerPass: true, direction, verdict, notes };
}

export function regulatorTilt(input: RegulatorTiltInput): RegulatorTilt {
  if (input == null || typeof input !== "object") {
    return {
      tilt: null,
      grangerPass: null,
      direction: null,
      verdict: "ABSTAINS — no input was given; no tilt, no claim.",
      notes: [NECESSARY_NOT_PROOF],
    };
  }
  try {
    return computeTilt(input);
  } catch {
    return {
      tilt: null,
      grangerPass: null,
      direction: null,
      verdict: "ABSTAINS — an unexpected internal condition was refused rather than guessed at; no tilt, no claim.",
      notes: [
        NECESSARY_NOT_PROOF,
        "The computation was abandoned with every statistic null — an engine that never throws also never fabricates a partial answer.",
      ],
    };
  }
}
