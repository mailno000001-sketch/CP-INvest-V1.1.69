import { clamp } from "./math";
import { spearman, spearmanPValue } from "./pillar-evidence";
import { spearmanICConfidenceInterval } from "./prediction-accuracy";
import { BH_DEFAULT_Q, benjaminiHochberg } from "./signal-statistics";
import { LEARNED_WEIGHT_MAX, LEARNED_WEIGHT_MIN } from "./self-learning-weights";
import { SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT } from "./score-ic-spreads";

export interface CompositeWeightFitInput {
  rows: ReadonlyArray<{
    ii: number | null;
    quality: number | null;
    compounder: number | null;
    ltis: number | null;
    realizedForwardPct: number | null;
  }>;
}

export interface CompositeWeightFitComponent {

  component: string;
  label: string;

  ic: number | null;

  n: number;

  ciLow: number | null;
  ciHigh: number | null;

  pValue: number | null;

  fdrSurvivor: boolean;

  multiplier: number;

  capped: boolean;
  note: string;
}

export interface CompositeWeightFitResult {
  usable: boolean;

  rowsRead: number;

  rowsComplete: number;

  components: CompositeWeightFitComponent[];

  fdrThreshold: number | null;
  note: string;
}

export const COMPOSITE_FIT_MIN_ROWS = 30;

export const COMPOSITE_FIT_SHRINK_K = 10;

const COMPOSITE_FIT_IC_GAIN = 2;

const COMPONENTS: ReadonlyArray<{
  key: "ii" | "quality" | "compounder" | "ltis";
  component: string;
  label: string;
}> = [
  { key: "ii", component: "II", label: "Defensive Strength" },
  { key: "quality", component: "BQ", label: "Business Quality" },
  { key: "compounder", component: "Compounder", label: "Compounder" },
  { key: "ltis", component: "LTS", label: "Long-Term score" },
];

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r4 = (x: number): number => Math.round(x * 10000) / 10000;

export function compositeWeightFit(input: CompositeWeightFitInput): CompositeWeightFitResult {
  const raw = Array.isArray(input?.rows) ? input.rows : [];

  const complete = raw.filter(
    (r) =>
      r != null &&
      isNum(r.ii) &&
      isNum(r.quality) &&
      isNum(r.compounder) &&
      isNum(r.ltis) &&
      isNum(r.realizedForwardPct),
  );
  const n = complete.length;
  const refusal = (reason: string): CompositeWeightFitResult => ({
    usable: false,
    rowsRead: raw.length,
    rowsComplete: n,
    components: COMPONENTS.map((c) => ({
      component: c.component,
      label: c.label,
      ic: null,
      n,
      ciLow: null,
      ciHigh: null,
      pValue: null,
      fdrSurvivor: false,
      multiplier: 1,
      capped: false,
      note: reason,
    })),
    fdrThreshold: null,
    note:
      `${reason} · the prediction side learns its weights from outcomes; this is the scoring side's first challenger — ` +
      `the hand-set weights stand until the evidence separates`,
  });

  if (n < COMPOSITE_FIT_MIN_ROWS) {
    return refusal(
      n === 0
        ? `no complete rows (all four scores + a realized forward return) — a fit from zero observations is decoration`
        : `only ${n} complete row${n === 1 ? "" : "s"} — the fit needs ${COMPOSITE_FIT_MIN_ROWS}+ (a fit from a handful of observations is decoration, not evidence)`,
    );
  }

  const realized = complete.map((r) => r.realizedForwardPct as number);

  const measured = COMPONENTS.map((c) => {
    const scores = complete.map((r) => r[c.key] as number);
    const ic = spearman(scores, realized);
    const p = ic !== null ? spearmanPValue(ic, n) : null;
    const ci = ic !== null ? spearmanICConfidenceInterval(ic, n) : null;
    return { c, ic, p, ci };
  });

  const bh = benjaminiHochberg({ pValues: measured.map((m) => m.p), q: BH_DEFAULT_Q });
  const survivor = measured.map((_, i) => (bh === null ? false : bh.rejected[i] === true));

  const shrink = n / (n + COMPOSITE_FIT_SHRINK_K);
  const components: CompositeWeightFitComponent[] = measured.map((m, i) => {
    const survives = survivor[i]!;
    const ic = m.ic;
    let multiplier = 1;
    let capped = false;
    if (survives && ic !== null) {
      const rawMult = clamp(1 + ic * COMPOSITE_FIT_IC_GAIN, LEARNED_WEIGHT_MIN, LEARNED_WEIGHT_MAX);
      capped = rawMult === LEARNED_WEIGHT_MIN || rawMult === LEARNED_WEIGHT_MAX;
      multiplier = 1 + (rawMult - 1) * shrink;
    }
    const ciLo = m.ci !== null ? r3(m.ci.lo) : null;
    const ciHi = m.ci !== null ? r3(m.ci.hi) : null;
    const note = survives
      ? `rank IC ${r3(ic ?? 0).toFixed(3)} over n=${n} survived the BH-FDR gate at q=${BH_DEFAULT_Q} — recommended multiplier ${r3(multiplier).toFixed(3)} ` +
        `(1 + IC×${COMPOSITE_FIT_IC_GAIN} clamped to the [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}] band, EB-shrunk by n/(n+${COMPOSITE_FIT_SHRINK_K}) = ${r3(shrink)})${capped ? " — the raw multiplier hit the band rail before shrinkage" : ""}`
      : `rank IC ${ic === null ? "—" : r3(ic).toFixed(3)} over n=${n} did not survive the BH-FDR gate at q=${BH_DEFAULT_Q} — not distinguishable from noise, the multiplier stays exactly 1.000`;
    return {
      component: m.c.component,
      label: m.c.label,
      ic: ic !== null ? r3(ic) : null,
      n,
      ciLow: ciLo,
      ciHigh: ciHi,
      pValue: m.p !== null ? r4(m.p) : null,
      fdrSurvivor: survives,
      multiplier: r3(multiplier),
      capped,
      note,
    };
  });

  const survivors = components.filter((c) => c.fdrSurvivor);
  const note =
    `the prediction side learns its weights from outcomes; this is the scoring side's first challenger — the hand-set weights stand until the evidence separates · ` +
    `${survivors.length} of ${COMPONENTS.length} pillar ICs survived the BH-FDR gate at q=${BH_DEFAULT_Q} over ${n} complete cross-section rows` +
    (survivors.length > 0
      ? ` (${survivors.map((s) => `${s.component} ×${s.multiplier.toFixed(3)}`).join(" · ")} — proposals inside the [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}] band, never auto-applied)`
      : ` — no component earned a move; every multiplier stays exactly 1.000`) +
    ` · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`;

  return {
    usable: true,
    rowsRead: raw.length,
    rowsComplete: n,
    components,
    fdrThreshold: bh !== null ? bh.threshold : null,
    note,
  };
}

import { challengeGate, type ChallengeVerdict } from "./champion-challenger";

export interface CompositeWeightPromotionResult {
  verdict: ChallengeVerdict["verdict"];

  gate: ChallengeVerdict;

  payload: {
    multipliers: Array<{ component: string; multiplier: number }>;
    rowsComplete: number;
    survivors: number;
  } | null;
  note: string;
}

function avgRanks(values: ReadonlyArray<number | null>): Array<number | null> {
  const idx = values.map((v, i) => ({ v, i })).filter((x) => isNum(x.v)) as Array<{ v: number; i: number }>;
  const sorted = [...idx].sort((a, b) => a.v - b.v);
  const ranks = new Map<number, number>();
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.v === sorted[i]!.v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks.set(sorted[k]!.i, avg);
    i = j + 1;
  }
  return values.map((_, i2) => ranks.get(i2) ?? null);
}

export function compositeWeightPromotion(input: CompositeWeightFitInput): CompositeWeightPromotionResult {
  const raw = Array.isArray(input?.rows) ? input.rows : [];
  const complete = raw.filter(
    (r) => r != null && isNum(r.ii) && isNum(r.quality) && isNum(r.compounder) && isNum(r.ltis) && isNum(r.realizedForwardPct),
  );
  const n = complete.length;
  const hold = (reason: string): CompositeWeightPromotionResult => ({
    verdict: "HOLD",
    gate: {
      verdict: "HOLD",
      reason,
      dm: { n: 0, meanDiff: 0, dmStat: 0, pValue: 1, verdict: "INSUFFICIENT", note: "not evaluated — the fit abstained" },
      dsr: { nTrials: 0, expectedMaxSharpe: 0, srThreshold: 0, dsrPValue: 1, verdict: "INSUFFICIENT" as never, note: "not evaluated" },
      hitRateDeltaPp: null,
      logLine: `composite weight promotion: HOLD — ${reason}`,
    },
    payload: null,
    note: reason,
  });
  if (n < COMPOSITE_FIT_MIN_ROWS) {
    return hold(`only ${n} complete rows (< ${COMPOSITE_FIT_MIN_ROWS}) — the promotion gate refuses to judge a thin cross-section`);
  }

  const fit = compositeWeightFit(input);
  if (!fit.usable) {
    return hold(fit.note);
  }
  const mult: Record<string, number> = {};
  for (const c of fit.components) mult[c.component] = c.multiplier;

  const blend = (r: (typeof complete)[number], useMult: boolean): number => {
    const parts = [
      { v: r.ii as number, m: useMult ? (mult["II"] ?? 1) : 1 },
      { v: r.quality as number, m: useMult ? (mult["BQ"] ?? 1) : 1 },
      { v: r.compounder as number, m: useMult ? (mult["Compounder"] ?? 1) : 1 },
      { v: r.ltis as number, m: useMult ? (mult["LTS"] ?? 1) : 1 },
    ];
    return parts.reduce((s, p) => s + p.v * p.m, 0) / parts.length;
  };
  const championScores = complete.map((r) => blend(r, false));
  const challengerScores = complete.map((r) => blend(r, true));
  const realized = complete.map((r) => r.realizedForwardPct as number);

  const lossOf = (scores: number[]): Array<number | null> => {
    const sr = avgRanks(scores);
    const rr = avgRanks(realized);
    const denom = Math.max(1, (n - 1) ** 2);
    return scores.map((_, i) => {
      const a = sr[i];
      const b = rr[i];
      return a != null && b != null ? ((a - b) ** 2) / denom : null;
    });
  };
  const championLosses = lossOf(championScores);
  const challengerLosses = lossOf(challengerScores);

  const med = (arr: number[]): number => {
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  };
  const medScore = med(championScores);
  const medReturn = med(realized);
  const hitOf = (scores: number[]): number => {
    let agree = 0;
    scores.forEach((s, i) => {
      if ((s >= medScore) === (realized[i]! >= medReturn)) agree++;
    });
    return (agree / n) * 100;
  };
  const championHit = hitOf(championScores);
  const challengerHit = hitOf(challengerScores);

  const gate = challengeGate({
    championLosses,
    challengerLosses,
    championHitRatePct: championHit,
    challengerHitRatePct: challengerHit,
    trialsThisCycle: 1,
    label: "composite weight-fit promotion (Wave F)",
  });

  const survivors = fit.components.filter((c) => c.fdrSurvivor);
  const payload =
    gate.verdict === "PROMOTE"
      ? {
          multipliers: fit.components.map((c) => ({ component: c.component, multiplier: c.multiplier })),
          rowsComplete: n,
          survivors: survivors.length,
        }
      : null;

  return {
    verdict: gate.verdict,
    gate,
    payload,
    note:
      `${gate.reason} · champion hit ${championHit.toFixed(1)}% vs challenger ${challengerHit.toFixed(1)}% over ${n} complete rows · ` +
      (gate.verdict === "PROMOTE"
        ? `the payload (II ×${mult["II"]}, BQ ×${mult["BQ"]}, CMPD ×${mult["Compounder"]}, LTS ×${mult["LTS"]}) is PROPOSED — application stays the owner's explicit order, never silent`
        : "the hand-set weights stand"),
  };
}

export const COMPOSITE_MULTIPLIERS_SETTING_KEY = "scoring-composite-multipliers";

export interface AppliedCompositeMultipliers {
  ii: number;
  quality: number;
  compounder: number;
  ltis: number;
  appliedAtKey: string;
  reason: string;
}

const APPLIED_MULTIPLIER_KEYS = ["ii", "quality", "compounder", "ltis"] as const;

export function serializeAppliedMultipliers(payload: AppliedCompositeMultipliers): string {
  return JSON.stringify({
    ii: payload.ii,
    quality: payload.quality,
    compounder: payload.compounder,
    ltis: payload.ltis,
    appliedAtKey: payload.appliedAtKey,
    reason: payload.reason,
  });
}

export function parseAppliedMultipliers(raw: string | null): AppliedCompositeMultipliers | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  for (const key of APPLIED_MULTIPLIER_KEYS) {
    const v = rec[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    if (v < LEARNED_WEIGHT_MIN || v > LEARNED_WEIGHT_MAX) return null;
  }
  if (typeof rec.appliedAtKey !== "string" || rec.appliedAtKey.length === 0) return null;
  if (typeof rec.reason !== "string") return null;
  return {
    ii: rec.ii as number,
    quality: rec.quality as number,
    compounder: rec.compounder as number,
    ltis: rec.ltis as number,
    appliedAtKey: rec.appliedAtKey as string,
    reason: rec.reason as string,
  };
}

export function appliedMultipliersFromPayload(
  multipliers: unknown,
  appliedAtKey: string,
  reason: string,
): AppliedCompositeMultipliers | null {
  if (!Array.isArray(multipliers) || multipliers.length === 0) return null;
  if (typeof appliedAtKey !== "string" || appliedAtKey.length === 0) return null;
  if (typeof reason !== "string") return null;
  const byComponent = new Map<string, number>();
  for (const entry of multipliers) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.component !== "string") return null;
    if (typeof rec.multiplier !== "number" || !Number.isFinite(rec.multiplier)) return null;
    if (rec.multiplier < LEARNED_WEIGHT_MIN || rec.multiplier > LEARNED_WEIGHT_MAX) return null;
    if (byComponent.has(rec.component)) return null;
    byComponent.set(rec.component, rec.multiplier);
  }

  for (const comp of COMPONENTS) {
    if (!byComponent.has(comp.component)) return null;
  }
  if (byComponent.size !== COMPONENTS.length) return null;
  return {
    ii: byComponent.get("II") as number,
    quality: byComponent.get("BQ") as number,
    compounder: byComponent.get("Compounder") as number,
    ltis: byComponent.get("LTS") as number,
    appliedAtKey,
    reason,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function compositeMultipliersSelfTest(): {
  checks: GoalSelfCheck[];
  allPass: boolean;
  passed: number;
  failed: number;
} {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const payload: AppliedCompositeMultipliers = {
    ii: 1.2,
    quality: 0.9,
    compounder: 1,
    ltis: 0.75,
    appliedAtKey: "2026-10-28",
    reason: "self-test vector",
  };
  const serialized = serializeAppliedMultipliers(payload);
  const roundTrip = parseAppliedMultipliers(serialized);
  checks.push(
    c("apply-roundtrip", "serialize → parse returns the exact payload", "ii 1.2 · bq 0.9 · cmpd 1 · ltis 0.75", 1, roundTrip !== null && JSON.stringify(roundTrip) === JSON.stringify(payload) ? 1 : 0, 0.001),
  );
  checks.push(
    c("apply-deterministic-serialize", "the same payload serializes to the same bytes", "the vector payload ×2", 1, serializeAppliedMultipliers(payload) === serialized ? 1 : 0, 0.001),
  );

  const badStores = [
    "null-store"  ,
    "{not json",
    "null",
    "{}",
    '{"ii":1,"quality":1,"compounder":1,"ltis":1}',
    '{"ii":1,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"","reason":"x"}',
    '{"ii":1,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28"}',
    '{"ii":"1","quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}',
    '{"ii":0.4,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}',
    '{"ii":1,"quality":1.6,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}',
    '{"ii":1,"quality":1,"compounder":1,"ltis":1e400,"appliedAtKey":"2026-10-28","reason":"x"}',
  ];
  const allRefused = badStores.every((s) => parseAppliedMultipliers(s) === null);
  checks.push(
    c("apply-parse-refuses", `every malformed/band-violating store string parses to null (n=${badStores.length})`, "null / not-JSON / wrong shape / empty key / missing reason / out-of-band / non-finite", 1, allRefused ? 1 : 0, 0.001),
  );
  checks.push(
    c("apply-parse-null-and-empty", "null and empty-string inputs parse to null (absent store)", "null, ''", 1, parseAppliedMultipliers(null) === null && parseAppliedMultipliers("") === null ? 1 : 0, 0.001),
  );

  const goodPayload = appliedMultipliersFromPayload(
    [
      { component: "II", multiplier: 1.2 },
      { component: "BQ", multiplier: 0.9 },
      { component: "Compounder", multiplier: 1 },
      { component: "LTS", multiplier: 0.75 },
    ],
    "2026-10-28",
    "self-test",
  );
  checks.push(
    c("apply-from-payload", "the promotion payload (II/BQ/Compounder/LTS) reduces to the store keys (ii/quality/compounder/ltis)", "the 4-component payload", 1, goodPayload !== null && goodPayload.ii === 1.2 && goodPayload.quality === 0.9 && goodPayload.compounder === 1 && goodPayload.ltis === 0.75 ? 1 : 0, 0.001),
  );
  const partialPayload = appliedMultipliersFromPayload(
    [
      { component: "II", multiplier: 1.2 },
      { component: "BQ", multiplier: 0.9 },
      { component: "Compounder", multiplier: 1 },
    ],
    "2026-10-28",
    "self-test",
  );
  const outOfBandPayload = appliedMultipliersFromPayload(
    [
      { component: "II", multiplier: 2 },
      { component: "BQ", multiplier: 0.9 },
      { component: "Compounder", multiplier: 1 },
      { component: "LTS", multiplier: 0.75 },
    ],
    "2026-10-28",
    "self-test",
  );
  checks.push(
    c("apply-payload-refuses", "a partial payload (a missing LTS) and an out-of-band payload (II ×2) both reduce to null", "3-of-4 components · II ×2", 1, partialPayload === null && outOfBandPayload === null ? 1 : 0, 0.001),
  );

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
