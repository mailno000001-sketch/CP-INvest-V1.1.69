import { bandScore, linregTrend, median, roundTo } from "./math";
import type { IndustryHhiResult } from "./industry-hhi";

export const MOAT_DECAY_MIN_YEARS = 5;

const MOAT_DECAY_THIN_WINDOW_MAX_YEARS = 7;

export const MOAT_DECAY_WEIGHTS = { fade: 0.45, slope: 0.35, persistence: 0.2 } as const;

const MOAT_DECAY_FADE_FLOOR_PP = -15;

const MOAT_DECAY_SLOPE_FLOOR_PP_PER_YEAR = -3;
const MOAT_DECAY_SLOPE_CEIL_PP_PER_YEAR = 0.5;

const MOAT_DECAY_PERSISTENCE_BAND_SHARE = 0.3;

const MOAT_DECAY_DURABLE_MIN_SCORE = 70;
const MOAT_DECAY_SLOW_FADE_MIN_SCORE = 45;
const MOAT_DECAY_FADING_MIN_SCORE = 25;

const MOAT_DECAY_CONFLICT_FADE_PP = 2;
const MOAT_DECAY_CONFLICT_SLOPE_PP_PER_YEAR = 0.5;

export const MOAT_DECAY_HHI_TIP_MARGIN_POINTS = 5;

export interface MoatDecayInput {
  returnsSeriesPct: (number | null)[];
  labels?: string[];
  financial?: boolean;
  industryHhiTrend?: IndustryHhiResult | null;
}

export type MoatDecayVerdict = "DURABLE" | "SLOW FADE" | "FADING" | "COLLAPSING" | "DATA THIN";

export interface MoatDecayResult {

  fadePp: number | null;

  slopePpPerYear: number | null;

  persistencePct: number | null;

  moatDecayScore: number;

  verdict: MoatDecayVerdict;

  consolidationRead: string | null;

  reasons: string[];

  honestYears: number;
}

function fixed1(v: number): string {
  const raw = v.toFixed(1);
  return /^-0\.0$/.test(raw) ? "0.0" : raw;
}

function fixed2(v: number): string {
  const raw = v.toFixed(2);
  return /^-0\.00$/.test(raw) ? "0.00" : raw;
}

export function computeMoatDecay(input: MoatDecayInput): MoatDecayResult | null {
  const raw = Array.isArray(input?.returnsSeriesPct) ? input.returnsSeriesPct : [];

  const honest: Array<{ i: number; v: number }> = [];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (v !== null && v !== undefined && Number.isFinite(v)) {
      honest.push({ i, v });
    }
  }
  const n = honest.length;
  if (n < MOAT_DECAY_MIN_YEARS) return null;

  const values = honest.map((p) => p.v);
  const gaps = raw.length - n;
  const metric = input.financial ? "ROE" : "ROCE";

  const labels =
    Array.isArray(input?.labels) && input.labels!.length === raw.length ? input.labels! : null;
  const firstLabel = labels ? labels[honest[0]!.i] ?? null : null;
  const lastLabel = labels ? labels[honest[n - 1]!.i] ?? null : null;

  const firstMed = median(values.slice(0, 3))!;
  const lastMed = median(values.slice(-3))!;
  const fadePpRaw = lastMed - firstMed;

  const fit = linregTrend(honest.map((p) => ({ x: p.i, y: p.v })));
  const slopeRaw = fit !== null && Number.isFinite(fit.slope) ? fit.slope : null;

  const med = median(values)!;
  let persistencePct: number | null = null;
  if (med !== 0) {
    const band = MOAT_DECAY_PERSISTENCE_BAND_SHARE * Math.abs(med);
    const within = values.filter((v) => Math.abs(v - med) <= band).length;
    persistencePct = (within / n) * 100;
  }

  const fadeLeg = bandScore(fadePpRaw, MOAT_DECAY_FADE_FLOOR_PP, 0, 100) ?? 0;
  const slopeLeg =
    slopeRaw === null
      ? null
      : bandScore(slopeRaw, MOAT_DECAY_SLOPE_FLOOR_PP_PER_YEAR, MOAT_DECAY_SLOPE_CEIL_PP_PER_YEAR, 100);
  const persistenceLeg = persistencePct;

  const legs: Array<{ w: number; s: number | null }> = [
    { w: MOAT_DECAY_WEIGHTS.fade, s: fadeLeg },
    { w: MOAT_DECAY_WEIGHTS.slope, s: slopeLeg },
    { w: MOAT_DECAY_WEIGHTS.persistence, s: persistenceLeg },
  ];
  const usable = legs.filter((l) => l.s !== null);
  const weightSum = usable.reduce((s, l) => s + l.w, 0);

  const scoreRaw =
    weightSum > 0 ? usable.reduce((s, l) => s + l.w * (l.s as number), 0) / weightSum : 0;
  const score = roundTo(scoreRaw, 1)!;

  const thinWindow = n <= MOAT_DECAY_THIN_WINDOW_MAX_YEARS;
  const fadeRising = fadePpRaw >= MOAT_DECAY_CONFLICT_FADE_PP;
  const fadeFalling = fadePpRaw <= -MOAT_DECAY_CONFLICT_FADE_PP;
  const slopeRising = (slopeRaw ?? 0) >= MOAT_DECAY_CONFLICT_SLOPE_PP_PER_YEAR;
  const slopeFalling = (slopeRaw ?? 0) <= -MOAT_DECAY_CONFLICT_SLOPE_PP_PER_YEAR;
  const conflicting = (fadeRising && slopeFalling) || (fadeFalling && slopeRising);

  let verdict: MoatDecayVerdict;
  if (thinWindow && conflicting) {
    verdict = "DATA THIN";
  } else if (score >= MOAT_DECAY_DURABLE_MIN_SCORE) {
    verdict = "DURABLE";
  } else if (score >= MOAT_DECAY_SLOW_FADE_MIN_SCORE) {
    verdict = "SLOW FADE";
  } else if (score >= MOAT_DECAY_FADING_MIN_SCORE) {
    verdict = "FADING";
  } else {
    verdict = "COLLAPSING";
  }

  const ladderVerdict = verdict;

  const hhiTrendRaw = input?.industryHhiTrend;
  const hhiTrend =
    hhiTrendRaw !== null && hhiTrendRaw !== undefined && typeof hhiTrendRaw === "object"
      ? (hhiTrendRaw as IndustryHhiResult)
      : null;
  let consolidationRead: string | null = null;
  let hhiReason: string | null = null;
  let verdictTip: string | null = null;
  if (
    hhiTrend !== null &&
    (hhiTrend.verdict === "consolidating" ||
      hhiTrend.verdict === "fragmenting" ||
      hhiTrend.verdict === "stable")
  ) {
    const hhiVerdict = hhiTrend.verdict;

    const perYear = Array.isArray(hhiTrend.perYear) ? hhiTrend.perYear : [];
    const usableHhiYears = perYear.filter(
      (p) => p !== null && typeof p === "object" && p.hhi != null && Number.isFinite(p.year),
    );
    const firstHhiYear = usableHhiYears.length > 0 ? usableHhiYears[0]!.year : null;
    const lastHhiYear =
      usableHhiYears.length > 0 ? usableHhiYears[usableHhiYears.length - 1]!.year : null;
    const span =
      firstHhiYear !== null && lastHhiYear !== null
        ? firstHhiYear === lastHhiYear
          ? `${firstHhiYear}`
          : `${firstHhiYear}–${lastHhiYear}`
        : "n/a";
    const hhiFmt = (x: number | null | undefined): string =>
      x !== null && x !== undefined && Number.isFinite(x) ? String(x) : "n/a";
    const move =
      `${hhiFmt(hhiTrend.hhiFirst)} → ${hhiFmt(hhiTrend.hhiLast)} HHI points over ${span} ` +
      `(${hhiFmt(hhiTrend.deltaPoints)} pts, ${hhiFmt(hhiTrend.slopePerYear)}/yr OLS)`;

    if (hhiVerdict === "consolidating") {
      consolidationRead =
        `the industry consolidated ${hhiFmt(hhiTrend.hhiFirst)} → ${hhiFmt(hhiTrend.hhiLast)} HHI points over ${span} — ` +
        `scale winners taking share; moats strengthening`;

      if (
        verdict === "SLOW FADE" &&
        score >= MOAT_DECAY_DURABLE_MIN_SCORE - MOAT_DECAY_HHI_TIP_MARGIN_POINTS
      ) {
        verdict = "DURABLE";
        verdictTip = "SLOW FADE → DURABLE";
      }
    } else if (hhiVerdict === "fragmenting") {
      consolidationRead =
        `the industry fragmented ${hhiFmt(hhiTrend.hhiFirst)} → ${hhiFmt(hhiTrend.hhiLast)} HHI points over ${span} — ` +
        `competition intensifying; moats under attack`;

      if (
        verdict === "FADING" &&
        score <= MOAT_DECAY_FADING_MIN_SCORE + MOAT_DECAY_HHI_TIP_MARGIN_POINTS
      ) {
        verdict = "COLLAPSING";
        verdictTip = "FADING → COLLAPSING";
      }
    } else {
      consolidationRead =
        `industry concentration held stable at ${hhiFmt(hhiTrend.hhiFirst)} → ${hhiFmt(hhiTrend.hhiLast)} HHI points over ${span} — ` +
        `inside the dead-band, no consolidation or fragmentation trend worth acting on`;
    }

    if (verdictTip !== null) {
      hhiReason =
        `Industry HHI: ${move} — ${hhiVerdict.toUpperCase()}; the score ${fixed1(score)} sits within ` +
        `${MOAT_DECAY_HHI_TIP_MARGIN_POINTS} points of the ${verdict === "DURABLE" ? MOAT_DECAY_DURABLE_MIN_SCORE : MOAT_DECAY_FADING_MIN_SCORE} ` +
        `${verdict} bar, so the corroborating industry trend tips the verdict one notch ${verdictTip} ` +
        `(the score itself is unchanged — the quantitative read stays the company's own returns).`;
    } else if (ladderVerdict === "DATA THIN") {
      hhiReason =
        `Industry HHI: ${move} — ${hhiVerdict.toUpperCase()}; the DATA THIN refusal stands: the company's own ` +
        `window is too thin to arbitrate, and industry context never certifies a verdict the engine refused to issue.`;
    } else if (hhiVerdict === "stable") {
      hhiReason =
        `Industry HHI: ${move} — STABLE inside the dead-band; no concentration trend worth acting on, ` +
        `verdict unchanged (${verdict}).`;
    } else if (hhiVerdict === "consolidating") {
      hhiReason =
        ladderVerdict === "DURABLE"
          ? `Industry HHI: ${move} — CONSOLIDATING (scale winners taking share, moats strengthening); ` +
            `verdict unchanged: DURABLE is already the top rung.`
          : ladderVerdict === "SLOW FADE"
            ? `Industry HHI: ${move} — CONSOLIDATING (scale winners taking share, moats strengthening); ` +
              `verdict unchanged: the score ${fixed1(score)} is more than ${MOAT_DECAY_HHI_TIP_MARGIN_POINTS} points below the ` +
              `${MOAT_DECAY_DURABLE_MIN_SCORE} DURABLE bar — context corroborates a marginal miss, it never jumps a deep band.`
            : `Industry HHI: ${move} — CONSOLIDATING (scale winners taking share); verdict unchanged (${verdict}): ` +
              `industry context corroborates a healthy read, it never rescues a weak one.`;
    } else {
      hhiReason =
        ladderVerdict === "COLLAPSING"
          ? `Industry HHI: ${move} — FRAGMENTING (competition intensifying, moats under attack); ` +
            `verdict unchanged: COLLAPSING is already the bottom rung.`
          : ladderVerdict === "FADING"
            ? `Industry HHI: ${move} — FRAGMENTING (competition intensifying, moats under attack); ` +
              `verdict unchanged: the score ${fixed1(score)} is more than ${MOAT_DECAY_HHI_TIP_MARGIN_POINTS} points above the ` +
              `${MOAT_DECAY_FADING_MIN_SCORE} COLLAPSING bar — context corroborates, it does not pile on.`
            : `Industry HHI: ${move} — FRAGMENTING (competition intensifying, moats under attack); ` +
              `verdict unchanged (${verdict}): the company's own returns read healthy — industry context does not ` +
              `condemn a healthy read (the risk is reported in the consolidation read, not acted on).`;
    }
  }

  const reasons: string[] = [];
  const windowText = firstLabel && lastLabel ? ` ${firstLabel}–${lastLabel}` : "";
  reasons.push(
    `Window: ${n} honest ${metric} year${n === 1 ? "" : "s"}${windowText}` +
      (gaps > 0 ? ` — ${gaps} gap year${gaps === 1 ? "" : "s"} skipped, never interpolated` : "") +
      (n === MOAT_DECAY_MIN_YEARS ? " (the first-3 and last-3 medians share the middle year — the honest price of a 5-year record)" : "") +
      ".",
  );
  reasons.push(
    `Fade: first-3-year median ${fixed1(firstMed)}% vs last-3-year median ${fixed1(lastMed)}% ` +
      `→ fadePp = ${fixed1(lastMed)} − ${fixed1(firstMed)} = ${fixed1(fadePpRaw)} pp (last − first; negative = fading).`,
  );
  if (slopeRaw !== null) {
    reasons.push(
      `Trend: ${fixed2(slopeRaw)} pp per year (least-squares slope over the ${n} honest years; x = the fiscal-year index, so gap years elapse honestly).`,
    );
  } else {
    reasons.push("Trend: not computable — fewer than two honest points for the fit (weight redistributed).");
  }
  if (persistencePct !== null) {
    reasons.push(
      `Persistence: ${fixed1(persistencePct)}% of the ${n} honest years sit within 30% of the series' own median (${fixed1(med)}%).`,
    );
  } else {
    reasons.push(
      "Persistence: not computable — the series' own median is 0.0%, so a ±30% relative band is degenerate (the leg's weight was redistributed, not guessed).",
    );
  }
  if (verdict === "DATA THIN") {
    reasons.push(
      `The fade leg (${fixed1(fadePpRaw)} pp) and the trend leg (${slopeRaw === null ? "—" : fixed2(slopeRaw)} pp/yr) point in OPPOSITE directions ` +
        `and the window is thin (${n} honest years, 5–7) — too thin to arbitrate, so no verdict is certified. The score (${fixed1(score)}) is still reported.`,
    );
  } else if (thinWindow) {
    reasons.push(
      `Thin window: ${n} honest years (5–7) — the read is directionally useful but thin; verdicts firm up at 8+ years (DATA THIN fires here only when the fade and trend legs disagree).`,
    );
  }
  reasons.push(
    `Verdict: ${verdict} — moat-decay score ${fixed1(score)}/100 ` +
      `(durable ≥ ${MOAT_DECAY_DURABLE_MIN_SCORE} · slow fade ${MOAT_DECAY_SLOW_FADE_MIN_SCORE}–${MOAT_DECAY_DURABLE_MIN_SCORE - 1}.9 · fading ${MOAT_DECAY_FADING_MIN_SCORE}–${MOAT_DECAY_SLOW_FADE_MIN_SCORE - 1}.9 · collapsing < ${MOAT_DECAY_FADING_MIN_SCORE})` +
      (verdictTip !== null
        ? ` — the ladder alone said ${ladderVerdict}; the Industry HHI line below tips it one notch`
        : "") +
      ".",
  );

  if (hhiReason !== null) reasons.push(hhiReason);

  return {
    fadePp: roundTo(fadePpRaw, 1),
    slopePpPerYear: slopeRaw === null ? null : roundTo(slopeRaw, 2),
    persistencePct: persistencePct === null ? null : roundTo(persistencePct, 1),
    moatDecayScore: score,
    verdict,
    consolidationRead,
    reasons,
    honestYears: n,
  };
}
