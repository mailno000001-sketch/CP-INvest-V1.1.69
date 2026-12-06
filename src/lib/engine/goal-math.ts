import { mulberry32 } from "./monte-carlo-bands";

export interface GoalMathInput {

  startCapital: number;

  monthlySip: number;

  stepUpPct: number;

  horizonYears: number;

  targetCorpus: number;

  assumedCagrPct: number;

  volPct: number;
}

export interface GlidePathPoint {
  year: number;

  p50: number;

  p10: number;

  p90: number;

  invested: number;
}

export interface GoalRung {
  index: number;

  amount: number;

  amountCr: number;

  medianYearsToRung: number | null;

  probByHorizonPct: number | null;
}

export interface FourLeverPanel {

  requiredCagrNowPct: number | null;

  sipNowForAssumed: number | null;

  sipPerCagrPoint: number | null;

  cagrPointsPer5Years: number | null;

  corpusAtHorizon: number | null;

  corpusIfMinus2: number | null;

  corpusIfPlus2: number | null;
}

export type GoalPhase = "SHIKSHAN" | "SANCHAY" | "SURAKSHA" | "SAMPATTI";

export interface SleeveGlide {
  phase: GoalPhase;
  phaseLabel: string;
  satellitePct: number;
  corePct: number;
}

function finiteOrNull(x: number | null | undefined): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly =
    t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - (Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI)) * poly;
  return z >= 0 ? p : 1 - p;
}

export function requiredCagrLumpsum(targetCorpus: number, startCapital: number, years: number): number | null {
  const f = finiteOrNull(targetCorpus);
  const p = finiteOrNull(startCapital);
  const n = finiteOrNull(years);
  if (f === null || p === null || n === null || f <= 0 || p <= 0 || n <= 0) return null;
  const r = Math.pow(f / p, 1 / n) - 1;
  if (!Number.isFinite(r)) return null;
  return r * 100;
}

export function lumpsumFvAtRate(principal: number, annualRatePct: number, years: number): number | null {
  const p = finiteOrNull(principal);
  const r = finiteOrNull(annualRatePct);
  const n = finiteOrNull(years);
  if (p === null || r === null || n === null || p <= 0 || r <= -100 || n < 0) return null;
  const fv = p * Math.pow(1 + r / 100, n);
  return Number.isFinite(fv) && fv >= 0 ? fv : null;
}

export function programFv(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct">,
  annualRatePct: number,
  years: number,
): number | null {
  const p = finiteOrNull(input.startCapital);
  const sip0 = finiteOrNull(input.monthlySip);
  const step = finiteOrNull(input.stepUpPct);
  const r = finiteOrNull(annualRatePct);
  const n = finiteOrNull(years);
  if (p === null || sip0 === null || step === null || r === null || n === null) return null;
  if (p < 0 || sip0 < 0 || r <= -100 || n < 0 || !Number.isInteger(n)) return null;
  const m = 1 + r / 100 / 12;
  let balance = p;
  let sip = sip0;
  for (let y = 0; y < n; y++) {
    for (let month = 0; month < 12; month++) {
      balance = (balance + sip) * m;
    }
    sip *= 1 + step / 100;
  }
  return Number.isFinite(balance) && balance >= 0 ? balance : null;
}

export function investedByYear(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct">,
  years: number,
): number | null {
  const p = finiteOrNull(input.startCapital);
  const sip0 = finiteOrNull(input.monthlySip);
  const step = finiteOrNull(input.stepUpPct);
  const n = finiteOrNull(years);
  if (p === null || sip0 === null || step === null || n === null || p < 0 || sip0 < 0 || n < 0 || !Number.isInteger(n))
    return null;
  let invested = p;
  let sip = sip0;
  for (let y = 0; y < n; y++) {
    invested += sip * 12;
    sip *= 1 + step / 100;
  }
  return Number.isFinite(invested) ? invested : null;
}

export function requiredCagrWithProgram(input: GoalMathInput): number | null {
  const target = finiteOrNull(input.targetCorpus);
  const n = finiteOrNull(input.horizonYears);
  if (target === null || n === null || target <= 0 || n <= 0 || !Number.isInteger(n)) return null;
  const fvAt = (ratePct: number) => programFv(input, ratePct, n);
  let lo = -99;
  let hi = 200;
  const fLo = fvAt(lo);
  const fHi = fvAt(hi);
  if (fLo === null || fHi === null) return null;
  if (fLo >= target) return lo;
  if (fHi < target) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = fvAt(mid);
    if (fMid === null) return null;
    if (fMid < target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-9) break;
  }
  return hi;
}

export function requiredStartSip(
  targetCorpus: number,
  startCapital: number,
  stepUpPct: number,
  annualRatePct: number,
  years: number,
): number | null {
  const target = finiteOrNull(targetCorpus);
  const p = finiteOrNull(startCapital);
  const step = finiteOrNull(stepUpPct);
  const r = finiteOrNull(annualRatePct);
  const n = finiteOrNull(years);
  if (target === null || p === null || step === null || r === null || n === null) return null;
  if (target <= 0 || p < 0 || n <= 0 || !Number.isInteger(n) || r <= -100) return null;
  const base = { startCapital: p, monthlySip: 0, stepUpPct: step };
  const lumpOnly = programFv(base, r, n);
  if (lumpOnly !== null && lumpOnly >= target) return 0;

  let lo = 0;
  let hi = Math.max(target, 1000);
  const fHi = programFv({ ...base, monthlySip: hi }, r, n);
  if (fHi === null || fHi < target) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = programFv({ ...base, monthlySip: mid }, r, n);
    if (fMid === null) return null;
    if (fMid < target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-4) break;
  }
  return hi;
}

export function glidePath(input: GoalMathInput, maxYear?: number): GlidePathPoint[] | null {
  const n = finiteOrNull(input.horizonYears);
  if (n === null || n <= 0 || !Number.isInteger(n)) return null;
  const vol = finiteOrNull(input.volPct);
  if (vol === null || vol < 0) return null;
  const years = Math.min(n, maxYear !== undefined && Number.isFinite(maxYear) ? Math.max(0, Math.floor(maxYear)) : n);
  const out: GlidePathPoint[] = [];
  for (let k = 0; k <= years; k++) {
    const p50 = programFv(input, input.assumedCagrPct, k);
    const invested = investedByYear(input, k);
    if (p50 === null || invested === null) continue;
    const sigma = (vol / 100) * Math.sqrt(k);
    const band = Math.exp(1.2816 * sigma);
    out.push({
      year: k,
      p50,
      p10: p50 / band,
      p90: p50 * band,
      invested,
    });
  }
  return out.length ? out : null;
}

export function pathPercentile(expectedCorpus: number, actualCorpus: number, volPct: number, yearsElapsed: number): number | null {
  const e = finiteOrNull(expectedCorpus);
  const v = finiteOrNull(actualCorpus);
  const vol = finiteOrNull(volPct);
  const k = finiteOrNull(yearsElapsed);
  if (e === null || v === null || vol === null || k === null || e <= 0 || v <= 0 || vol <= 0 || k <= 0) return null;
  const sigma = (vol / 100) * Math.sqrt(k);
  if (sigma <= 0) return null;
  const z = Math.log(v / e) / sigma;
  const pct = normalCdf(z) * 100;
  if (!Number.isFinite(pct)) return null;
  return Math.min(100, Math.max(0, pct));
}

export function probAtOrAbove(
  threshold: number,
  input: GoalMathInput,
  horizonYears?: number,
): number | null {
  const thr = finiteOrNull(threshold);
  if (thr === null || thr <= 0) return null;
  const h = finiteOrNull(horizonYears ?? input.horizonYears);
  const vol = finiteOrNull(input.volPct);
  if (h === null || vol === null || h <= 0 || vol <= 0) return null;
  const median = programFv(input, input.assumedCagrPct, h);
  if (median === null || median <= 0) return null;
  const sigma = (vol / 100) * Math.sqrt(h);
  const z = Math.log(thr / median) / sigma;
  const p = (1 - normalCdf(z)) * 100;
  if (!Number.isFinite(p)) return null;
  return Math.min(100, Math.max(0, p));
}

export const RUNG_FRACTIONS = [0.002, 0.01, 0.05, 0.2, 1.0] as const;
export const RUNG_LABELS = ["Rung 1 — first crore class", "Rung 2", "Rung 3 — independence class", "Rung 4 — capacity-wall zone", "Rung 5 — the sankalp"] as const;

export function milestoneLadder(input: GoalMathInput): GoalRung[] | null {
  const n = finiteOrNull(input.horizonYears);
  const target = finiteOrNull(input.targetCorpus);
  if (n === null || target === null || n <= 0 || target <= 0 || !Number.isInteger(n)) return null;
  const out: GoalRung[] = [];
  for (let i = 0; i < RUNG_FRACTIONS.length; i++) {
    const amount = target * RUNG_FRACTIONS[i];

    let crossing: number | null = null;
    for (let k = 1; k <= n; k++) {
      const v = programFv(input, input.assumedCagrPct, k);
      if (v !== null && v >= amount) {
        crossing = k;
        break;
      }
    }
    out.push({
      index: i + 1,
      amount,
      amountCr: amount / 1e7,
      medianYearsToRung: crossing,
      probByHorizonPct: probAtOrAbove(amount, input, n),
    });
  }
  return out;
}

export function phaseForYear(yearsIntoProgram: number, horizonYears: number): GoalPhase | null {
  const k = finiteOrNull(yearsIntoProgram);
  const n = finiteOrNull(horizonYears);
  if (k === null || n === null || n <= 0 || k < 0) return null;

  if (k * 40 <= 7 * n) return "SHIKSHAN";
  if (k * 40 <= 15 * n) return "SANCHAY";
  if (k * 40 <= 25 * n) return "SURAKSHA";
  return "SAMPATTI";
}

const PHASE_LABELS: Record<GoalPhase, string> = {
  SHIKSHAN: "Phase 1 · Shikshan (resolve + learning)",
  SANCHAY: "Phase 2 · Sanchay (accumulation)",
  SURAKSHA: "Phase 3 · Suraksha (protection + scale)",
  SAMPATTI: "Phase 4 · Sampatti (harvest)",
};

export function sleeveGlide(phase: GoalPhase): SleeveGlide {
  const table: Record<GoalPhase, { sat: number; core: number }> = {
    SHIKSHAN: { sat: 60, core: 40 },
    SANCHAY: { sat: 50, core: 50 },
    SURAKSHA: { sat: 35, core: 65 },
    SAMPATTI: { sat: 20, core: 80 },
  };
  const t = table[phase];
  return {
    phase,
    phaseLabel: PHASE_LABELS[phase],
    satellitePct: t.sat,
    corePct: t.core,
  };
}

export function fourLeverPanel(input: GoalMathInput): FourLeverPanel | null {
  const requiredNow = requiredCagrWithProgram(input);
  const sipAssumed = requiredStartSip(input.targetCorpus, input.startCapital, input.stepUpPct, input.assumedCagrPct, input.horizonYears);
  const sipPlus1 = requiredStartSip(input.targetCorpus, input.startCapital, input.stepUpPct, input.assumedCagrPct + 1, input.horizonYears);
  const corpusNow = programFv(input, input.assumedCagrPct, input.horizonYears);
  const corpusMinus2 = programFv(input, input.assumedCagrPct - 2, input.horizonYears);
  const corpusPlus2 = programFv(input, input.assumedCagrPct + 2, input.horizonYears);
  const extended = requiredCagrWithProgram({ ...input, horizonYears: input.horizonYears + 5 });
  const cagrPer5 = requiredNow !== null && extended !== null ? requiredNow - extended : null;
  return {
    requiredCagrNowPct: requiredNow,
    sipNowForAssumed: sipAssumed,
    sipPerCagrPoint: sipAssumed !== null && sipPlus1 !== null ? sipAssumed - sipPlus1 : null,
    cagrPointsPer5Years: cagrPer5,
    corpusAtHorizon: corpusNow,
    corpusIfMinus2: corpusMinus2,
    corpusIfPlus2: corpusPlus2,
  };
}

export function equivalentCagrForCorpus(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct">,
  years: number,
  corpusAtHorizon: number,
): number | null {
  const target = finiteOrNull(corpusAtHorizon);
  const n = finiteOrNull(years);
  if (target === null || n === null || target <= 0 || n <= 0 || !Number.isInteger(n)) return null;
  let lo = -99;
  let hi = 200;
  const fLo = programFv(input, lo, n);
  const fHi = programFv(input, hi, n);
  if (fLo === null || fHi === null) return null;
  if (fLo >= target) return lo;
  if (fHi < target) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = programFv(input, mid, n);
    if (fMid === null) return null;
    if (fMid < target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-9) break;
  }
  return hi;
}

export interface PhaseBlendedResult {

  corpus: number;

  equivalentPacePct: number;

  realizedAveragePacePct: number;
}

export function phaseBlendedProgramFv(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct"> & { horizonYears: number },
  satellitePacePct: number,
  corePacePct: number,
): PhaseBlendedResult | null {
  const p = finiteOrNull(input.startCapital);
  const sip0 = finiteOrNull(input.monthlySip);
  const step = finiteOrNull(input.stepUpPct);
  const n = finiteOrNull(input.horizonYears);
  const satPace = finiteOrNull(satellitePacePct);
  const corePace = finiteOrNull(corePacePct);
  if (p === null || sip0 === null || step === null || n === null || satPace === null || corePace === null) return null;
  if (p < 0 || sip0 < 0 || n <= 0 || !Number.isInteger(n) || satPace <= -100 || corePace <= -100) return null;
  const satM = 1 + satPace / 100 / 12;
  const coreM = 1 + corePace / 100 / 12;

  let sat = p / 2;
  let core = p / 2;
  let sip = sip0;
  for (let y = 0; y < n; y++) {
    const phase = phaseForYear(y, n) ?? "SHIKSHAN";
    const glide = sleeveGlide(phase);
    const satTarget = glide.satellitePct / 100;
    for (let month = 0; month < 12; month++) {
      sat = (sat + sip * satTarget) * satM;
      core = (core + sip * (1 - satTarget)) * coreM;
    }
    sip *= 1 + step / 100;

    const total = sat + core;
    if (total > 0) {
      sat = total * satTarget;
      core = total * (1 - satTarget);
    }
  }
  const corpus = sat + core;
  if (!Number.isFinite(corpus) || corpus < 0) return null;
  const equivalent = equivalentCagrForCorpus(input, n, corpus);
  if (equivalent === null) return null;
  const realizedAveragePacePct = (Math.pow(corpus / Math.max(p, 1e-9), 1 / n) - 1) * 100;
  return {
    corpus,
    equivalentPacePct: equivalent,
    realizedAveragePacePct: Number.isFinite(realizedAveragePacePct) ? realizedAveragePacePct : 0,
  };
}

export interface AfterExitTaxResult {

  corpusGross: number;

  corpusNet: number;

  pacePct: number;

  taxPaid: number;
}

export function afterExitTaxPacePct(
  input: GoalMathInput,
  ltcgPct: number,
): AfterExitTaxResult | null {
  const n = finiteOrNull(input.horizonYears);
  const ltcg = finiteOrNull(ltcgPct);
  const pace = finiteOrNull(input.assumedCagrPct);
  if (n === null || ltcg === null || pace === null || n <= 0 || !Number.isInteger(n) || ltcg < 0 || ltcg > 100 || pace <= -100) return null;
  const corpusGross = programFv(input, pace, n);
  const invested = investedByYear(input, n);
  if (corpusGross === null || invested === null) return null;
  const gain = Math.max(0, corpusGross - invested);
  const taxPaid = gain * (ltcg / 100);
  const corpusNet = corpusGross - taxPaid;
  if (!(corpusNet > 0)) return null;
  const eq = equivalentCagrForCorpus(input, n, corpusNet);
  if (eq === null) return null;
  return { corpusGross, corpusNet, pacePct: eq, taxPaid };
}

const FIRST_PASSAGE_BAND_YEARS = 10;

const GOAL_CORPUS_DEFAULT_PATHS = 2000;

const GOAL_CORPUS_SEED = 5263521;

const HARVEST_DEFAULT_YEARS = 30;

const DECUMULATION_LEVELS_ANNUAL_PCT = [3, 4, 5, 6, 8] as const;

export interface GoalCorpusOpts {

  accumulationYears: number;

  totalYears?: number;

  paths?: number;

  seed?: number;
}

export function goalProgramPathCorpus(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct">,
  annualRatePct: number,
  volPct: number,
  opts: GoalCorpusOpts,
): number[][] | null {
  const p = finiteOrNull(input.startCapital);
  const sip0 = finiteOrNull(input.monthlySip);
  const step = finiteOrNull(input.stepUpPct);
  const r = finiteOrNull(annualRatePct);
  const vol = finiteOrNull(volPct);
  const acc = finiteOrNull(opts.accumulationYears);
  const total = finiteOrNull(opts.totalYears ?? opts.accumulationYears);
  const paths = finiteOrNull(opts.paths ?? GOAL_CORPUS_DEFAULT_PATHS);
  const seed = finiteOrNull(opts.seed ?? GOAL_CORPUS_SEED);
  if (p === null || sip0 === null || step === null || r === null || vol === null || acc === null || total === null || paths === null || seed === null)
    return null;
  if (
    p <= 0 ||
    sip0 < 0 ||
    r <= -100 ||
    vol < 0 ||
    !Number.isInteger(acc) ||
    acc < 1 ||
    !Number.isInteger(total) ||
    total < acc ||
    total > 100 ||
    !Number.isInteger(paths) ||
    paths < 100 ||
    paths > 20000
  )
    return null;
  const m = 1 + r / 100 / 12;
  const sigmaM = (vol / 100) / Math.sqrt(12);
  const rng = mulberry32(seed);
  const out: number[][] = [];
  for (let path = 0; path < paths; path++) {
    const marks: number[] = [p];
    let balance = p;
    let sip = sip0;
    for (let y = 0; y < total; y++) {
      const sipThisYear = y < acc ? sip : 0;
      for (let month = 0; month < 12; month++) {
        const u1 = rng() + 2.3283064365386963e-10;
        const u2 = rng();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        balance = (balance + sipThisYear) * m * Math.exp(sigmaM * z);
        if (!(balance > 0)) balance = 0;
      }
      marks.push(balance);
      if (y < acc) sip *= 1 + step / 100;
    }
    out.push(marks);
  }
  return out;
}

export interface FirstPassageRungRead {

  rungRs: number;

  touchEverPct: number;

  firstTouchByBandPct: number[];

  touchAndHoldPct: number;

  touchedButNotHeldPct: number;

  medianFirstTouchYear: number | null;
}

export interface FirstPassageResult {
  pathsUsed: number;

  bands: Array<{ from: number; to: number }>;
  rungs: FirstPassageRungRead[];
  note: string;
}

export function firstPassageRungs(
  corpus: readonly (readonly number[] | number[])[],
  rungs: readonly number[],
  horizonYears?: number,
): FirstPassageResult | null {
  const paths = (corpus ?? []).filter(
    (marks): marks is number[] =>
      Array.isArray(marks) && marks.length >= 2 && marks.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0),
  );
  if (paths.length === 0) return null;
  const rungList = (rungs ?? []).filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (rungList.length === 0) return null;
  const maxPathYears = Math.max(...paths.map((p) => p.length - 1));
  const h = Math.max(1, Math.min(finiteOrNull(horizonYears ?? maxPathYears) ?? maxPathYears, maxPathYears));
  const bandCount = Math.ceil(h / FIRST_PASSAGE_BAND_YEARS);
  const bands: Array<{ from: number; to: number }> = [];
  for (let b = 0; b < bandCount; b++) {
    bands.push({ from: b * FIRST_PASSAGE_BAND_YEARS + 1, to: Math.min((b + 1) * FIRST_PASSAGE_BAND_YEARS, h) });
  }
  const n = paths.length;
  const reads: FirstPassageRungRead[] = rungList.map((rung) => {
    let touchEver = 0;
    let touchAndHold = 0;
    const bandHits = new Array<number>(bandCount).fill(0);
    const firstTouches: number[] = [];
    for (const marks of paths) {
      const limit = Math.min(h, marks.length - 1);
      let first: number | null = null;
      for (let k = 1; k <= limit; k++) {
        if (marks[k]! >= rung) {
          first = k;
          break;
        }
      }
      if (first === null) continue;
      touchEver++;
      firstTouches.push(first);
      bandHits[Math.min(bandCount - 1, Math.floor((first - 1) / FIRST_PASSAGE_BAND_YEARS))]++;
      if (marks[limit]! >= rung) touchAndHold++;
    }
    firstTouches.sort((a, b) => a - b);
    const medianFirst =
      firstTouches.length === 0
        ? null
        : firstTouches.length % 2 === 1
          ? firstTouches[(firstTouches.length - 1) / 2]!
          : (firstTouches[firstTouches.length / 2 - 1]! + firstTouches[firstTouches.length / 2]!) / 2;
    return {
      rungRs: rung,
      touchEverPct: (touchEver / n) * 100,
      firstTouchByBandPct: bandHits.map((x) => (x / n) * 100),
      touchAndHoldPct: (touchAndHold / n) * 100,
      touchedButNotHeldPct: ((touchEver - touchAndHold) / n) * 100,
      medianFirstTouchYear: medianFirst,
    };
  });
  return {
    pathsUsed: n,
    bands,
    rungs: reads,
    note: `first-touch measured at YEAR-END marks over ${n} seeded paths (an intra-year touch is honestly unseen); the bands are decades — a rung touched early and held is a different life from one touched and lost`,
  };
}

export interface DecumulationLevelRead {

  monthlyRupees: number;

  annualPctOfBase: number;

  depletionPct: number;
}

export interface DecumulationNeedRead {
  monthlyRupees: number;
  depletionPct: number;

  medianDepletedYear: number | null;

  p10EndCorpusRs: number | null;
}

export interface DecumulationResult {

  retirementBaseMedianRs: number;
  harvestYears: number;

  windowYears: number;

  worstDecadeCagrPct: number | null;

  medianFirstDecadeCagrPct: number | null;

  sustainableMonthlyRupees: number | null;

  sustainableAnnualPctOfBase: number | null;
  need: DecumulationNeedRead | null;
  levels: DecumulationLevelRead[];
  pathsUsed: number;
  note: string;
}

export function decumulationRead(
  corpus: readonly (readonly number[] | number[])[],
  opts: {

    retirementYearIndex: number;

    monthlyWithdrawalRs?: number | null;

    inflationPct?: number;

    harvestYears?: number;
  },
): DecumulationResult | null {
  const ri = finiteOrNull(opts.retirementYearIndex);
  const H = finiteOrNull(opts.harvestYears ?? HARVEST_DEFAULT_YEARS);
  const infl = finiteOrNull(opts.inflationPct ?? 0);
  const need = finiteOrNull(opts.monthlyWithdrawalRs ?? null);
  if (ri === null || H === null || infl === null || !Number.isInteger(ri) || ri < 0 || !Number.isInteger(H) || H < 1 || H > 60 || infl <= -100)
    return null;
  if (need !== null && need <= 0) return null;
  const paths = (corpus ?? []).filter(
    (marks): marks is number[] =>
      Array.isArray(marks) && marks.length >= ri + 2 && marks.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0),
  );
  if (paths.length === 0) return null;

  const bases: number[] = [];
  const growthss: number[][] = [];
  for (const marks of paths) {
    const base = marks[ri]!;
    if (!(base > 0)) continue;
    const growths: number[] = [];

    for (let t = 1; t <= H && ri + t <= marks.length - 1; t++) {
      const prev = marks[ri + t - 1]!;
      const cur = marks[ri + t]!;
      growths.push(prev > 0 ? cur / prev : 0);
    }
    if (growths.length === 0) continue;
    bases.push(base);
    growthss.push(growths);
  }
  if (bases.length === 0) return null;
  const hUsed = Math.min(H, Math.min(...growthss.map((g) => g.length)));
  const window = Math.min(10, hUsed);
  const sortedBases = [...bases].sort((a, b) => a - b);

  const medianBase = sortedBases[Math.floor((sortedBases.length - 1) / 2)]!;

  const depletedYear = (idx: number, w0: number): number => {
    let V = bases[idx]!;
    let w = w0;
    for (let t = 1; t <= hUsed; t++) {
      if (V < 12 * w) return t;
      V = (V - 12 * w) * growthss[idx]![t - 1]!;
      w *= 1 + infl / 100;
      if (!(V > 0)) return t < hUsed ? t + 1 : 0;
    }
    return 0;
  };
  const allSurvive = (w0: number): boolean => growthss.every((_, i) => depletedYear(i, w0) === 0);

  let sustainable: number | null = null;
  const minBase = sortedBases[0]!;
  const hiBound = minBase / 12;
  if (allSurvive(0)) {
    if (allSurvive(hiBound)) sustainable = hiBound;
    else {
      let lo = 0;
      let hi = hiBound;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (allSurvive(mid)) lo = mid;
        else hi = mid;
      }
      sustainable = lo;
    }
  }

  let worst: number | null = null;
  const firstDecades: number[] = [];
  for (const growths of growthss) {
    for (let s = 0; s + window <= hUsed; s++) {
      let prod = 1;
      for (let t = s; t < s + window; t++) prod *= growths[t]!;
      const cagr = (Math.pow(prod, 1 / window) - 1) * 100;
      if (worst === null || cagr < worst) worst = cagr;
    }
    let prod1 = 1;
    for (let t = 0; t < window; t++) prod1 *= growths[t]!;
    firstDecades.push((Math.pow(prod1, 1 / window) - 1) * 100);
  }
  firstDecades.sort((a, b) => a - b);

  const medianFirstDecade =
    firstDecades.length === 0
      ? null
      : firstDecades.length % 2 === 1
        ? firstDecades[(firstDecades.length - 1) / 2]!
        : (firstDecades[firstDecades.length / 2 - 1]! + firstDecades[firstDecades.length / 2]!) / 2;

  const levels: DecumulationLevelRead[] = DECUMULATION_LEVELS_ANNUAL_PCT.map((pct) => {
    const w0 = (medianBase * pct) / 100 / 12;
    const depleted = growthss.reduce((cnt, _, i) => cnt + (depletedYear(i, w0) === 0 ? 0 : 1), 0);
    return { monthlyRupees: w0, annualPctOfBase: pct, depletionPct: (depleted / growthss.length) * 100 };
  });

  let needRead: DecumulationNeedRead | null = null;
  if (need !== null) {
    const years = growthss.map((_, i) => depletedYear(i, need));
    const depletedCount = years.filter((y) => y !== 0).length;
    const depletedYears = years.filter((y) => y !== 0).sort((a, b) => a - b);
    const endCorpora = growthss.map((g, i) => {
      let V = bases[i]!;
      let w = need;
      for (let t = 1; t <= hUsed; t++) {
        if (V < 12 * w) return 0;
        V = (V - 12 * w) * g[t - 1]!;
        w *= 1 + infl / 100;
        if (!(V > 0)) return 0;
      }
      return V;
    });
    endCorpora.sort((a, b) => a - b);

    const medianDepletedYear =
      depletedYears.length * 2 >= years.length
        ? depletedYears.length % 2 === 1
          ? depletedYears[(depletedYears.length - 1) / 2]!
          : (depletedYears[depletedYears.length / 2 - 1]! + depletedYears[depletedYears.length / 2]!) / 2
        : null;
    needRead = {
      monthlyRupees: need,
      depletionPct: (depletedCount / growthss.length) * 100,
      medianDepletedYear,
      p10EndCorpusRs: endCorpora[Math.floor((endCorpora.length - 1) * 0.1)] ?? null,
    };
  }
  return {
    retirementBaseMedianRs: medianBase,
    harvestYears: hUsed,
    windowYears: window,
    worstDecadeCagrPct: worst,
    medianFirstDecadeCagrPct: medianFirstDecade,
    sustainableMonthlyRupees: sustainable,
    sustainableAnnualPctOfBase: sustainable !== null && medianBase > 0 ? ((sustainable * 12) / medianBase) * 100 : null,
    need: needRead,
    levels,
    pathsUsed: growthss.length,
    note: `harvest walk over ${growthss.length} paths × ${hUsed}y: withdrawals at each year's start (annuity-due — conservative), inflated ${infl.toFixed(2)}%/yr; the sustainable level is gated by the WORST life in the corpus (every path must survive), the grid levels are fixed ₹ from the median base — a bad accumulation decade meets a fixed lifestyle`,
  };
}

export interface JourneyFlex {

  injections?: Array<{ monthIndex: number; amountRupees: number }>;

  sipHolidayMonths?: number[];

  stepUpFixedRupees?: number;

  costBpsPerInstalment?: number;
}

export interface FlexProgramResult {

  corpus: number;

  investedGross: number;
  injectionsCounted: number;
  injectionsDropped: number;
  sipHolidayMonthsCounted: number;
  note: string;
}

export function flexProgramFv(
  input: Pick<GoalMathInput, "startCapital" | "monthlySip" | "stepUpPct">,
  annualRatePct: number,
  years: number,
  flex?: JourneyFlex | null,
): FlexProgramResult | null {

  if (flex === null || flex === undefined) {
    const fv = programFv(input, annualRatePct, years);
    if (fv === null) return null;
    const invested = investedByYear(input, years);
    if (invested === null) return null;
    return {
      corpus: fv,
      investedGross: invested,
      injectionsCounted: 0,
      injectionsDropped: 0,
      sipHolidayMonthsCounted: 0,
      note: "the plain program (programFv's own loop) — no flexibility engaged",
    };
  }
  const p = finiteOrNull(input.startCapital);
  const sip0 = finiteOrNull(input.monthlySip);
  const step = finiteOrNull(input.stepUpPct);
  const r = finiteOrNull(annualRatePct);
  const n = finiteOrNull(years);
  const fixedStep = finiteOrNull(flex.stepUpFixedRupees ?? null);
  const costBps = finiteOrNull(flex.costBpsPerInstalment ?? 0);
  if (p === null || sip0 === null || step === null || r === null || n === null || costBps === null) return null;
  if (p < 0 || sip0 < 0 || r <= -100 || n < 0 || !Number.isInteger(n)) return null;
  if (costBps < 0 || costBps > 500) return null;
  if (fixedStep !== null && fixedStep < 0) return null;
  const totalMonths = n * 12;
  const m = 1 + r / 100 / 12;
  const costFactor = 1 - costBps / 10000;

  const injectionByMonth = new Map<number, number>();
  let injectionsDropped = 0;
  let injectionsCounted = 0;
  for (const inj of flex.injections ?? []) {
    const idx = finiteOrNull(inj?.monthIndex);
    const amt = finiteOrNull(inj?.amountRupees);
    if (idx === null || amt === null || !Number.isInteger(idx) || idx < 0 || idx >= totalMonths || amt <= 0) {
      injectionsDropped++;
      continue;
    }
    injectionByMonth.set(idx, (injectionByMonth.get(idx) ?? 0) + amt);
    injectionsCounted++;
  }
  const holidaySet = new Set<number>();
  for (const idx of flex.sipHolidayMonths ?? []) {
    const k = finiteOrNull(idx);
    if (k === null || !Number.isInteger(k) || k < 0 || k >= totalMonths) continue;
    holidaySet.add(k);
  }
  let balance = p;
  let sip = sip0;
  let investedGross = p;
  for (let y = 0; y < n; y++) {
    for (let month = 0; month < 12; month++) {
      const globalMonth = y * 12 + month;
      const injection = injectionByMonth.get(globalMonth) ?? 0;
      const sipThisMonth = holidaySet.has(globalMonth) ? 0 : sip;
      balance = (balance + injection * costFactor + sipThisMonth * costFactor) * m;
      investedGross += injection + sipThisMonth;
    }

    if (fixedStep !== null && fixedStep > 0) sip += fixedStep;
    else sip *= 1 + step / 100;
  }
  if (!Number.isFinite(balance) || balance < 0) return null;
  const bits: string[] = [];
  if (injectionsCounted > 0) bits.push(`${injectionsCounted} mid-journey injection(s)`);
  if (holidaySet.size > 0) bits.push(`${holidaySet.size} SIP-holiday month(s)`);
  if (fixedStep !== null && fixedStep > 0) bits.push(`fixed ₹${Math.round(fixedStep).toLocaleString("en-IN")}/yr step-up`);
  if (costBps > 0) bits.push(`a ${costBps.toFixed(1)}bps per-instalment cost drag`);
  return {
    corpus: balance,
    investedGross: Number.isFinite(investedGross) ? investedGross : 0,
    injectionsCounted,
    injectionsDropped,
    sipHolidayMonthsCounted: holidaySet.size,
    note: bits.length ? `the flexible program: ${bits.join(" · ")}` : "the plain program (programFv's own loop) — no flexibility engaged",
  };
}

export interface CapacityGlideMark {

  corpusRs: number;

  satellitePct: number;
}

export interface CapacityGlidePoint {
  corpusRs: number;
  satellitePct: number;

  satellitePaceDegradedPct: number;

  headwindPp: number;

  participationPct: number;
}

export interface CapacityGlideResult {
  points: CapacityGlidePoint[];

  sleeveCapacityRs: number;
  advRupees: number;
  nameCount: number;
  positionCapPct: number;
  note: string;
}

export function capacityGlide(input: {
  satellitePacePct: number;
  corePacePct: number;

  sleeveAdvRupees: number | null;

  nameCount: number | null;

  positionCapPct: number;
  marks: CapacityGlideMark[];
}): CapacityGlideResult | null {
  const sat = finiteOrNull(input.satellitePacePct);
  const core = finiteOrNull(input.corePacePct);
  const adv = finiteOrNull(input.sleeveAdvRupees ?? null);
  const names = finiteOrNull(input.nameCount ?? null);
  const cap = finiteOrNull(input.positionCapPct);
  if (sat === null || core === null || cap === null) return null;
  if (adv === null || adv <= 0 || names === null || !Number.isInteger(names) || names < 1 || cap <= 0 || cap > 100) return null;
  const marks = (input.marks ?? []).filter(
    (mk) => typeof mk?.corpusRs === "number" && Number.isFinite(mk.corpusRs) && mk.corpusRs > 0 && typeof mk?.satellitePct === "number" && Number.isFinite(mk.satellitePct) && mk.satellitePct > 0 && mk.satellitePct <= 100,
  );
  if (marks.length === 0) return null;
  const capPerName = (adv * cap) / 100;
  const paceGap = Math.max(0, sat - core);
  const points: CapacityGlidePoint[] = marks.map((mk) => {
    const sleeveCorpus = (mk.corpusRs * mk.satellitePct) / 100;
    const perName = sleeveCorpus / names;
    const participation = perName / capPerName;
    const degradation = Math.min(1, Math.sqrt(Math.max(0, participation)));
    const headwindPp = paceGap * degradation;
    return {
      corpusRs: mk.corpusRs,
      satellitePct: mk.satellitePct,
      satellitePaceDegradedPct: sat - headwindPp,
      headwindPp,
      participationPct: participation * 100,
    };
  });
  return {
    points,
    sleeveCapacityRs: capPerName * names,
    advRupees: adv,
    nameCount: names,
    positionCapPct: cap,
    note: `the square-root market-impact law on the sleeve's per-name participation in the ${cap}%-of-ADV cap: at ${Math.round(Math.SQRT1_2 * 1000) / 10}% participation the sleeve has already lost half its edge, at 100% it is fully a core sleeve — the honest headwind of getting big, VISIBILITY-ONLY (the projection itself is never silently rescaled)`,
  };
}

export interface GoalSelfCheck {
  fn: string;
  formula: string;
  input: string;
  expected: number | null;
  actual: number | null;
  pass: boolean;
}

export interface GoalSelfTestResult {
  allPass: boolean;
  passed: number;
  failed: number;
  checks: GoalSelfCheck[];
}

export function selfCheckRow(fn: string, formula: string, input: string, expected: number | null, actual: number | null, tol = 0.02): GoalSelfCheck {
  const pass =
    expected === null && actual === null
      ? true
      : expected !== null && actual !== null
        ? Math.abs(actual - expected) <= Math.max(tol, Math.abs(expected) * 1e-9)
        : false;
  return { fn, formula, input, expected, actual, pass };
}

export function goalSelfTest(): GoalSelfTestResult {
  const checks: GoalSelfCheck[] = [];
  const check = selfCheckRow;

  checks.push(check("requiredCagrLumpsum-30y", "(F/P)^(1/n) − 1", "₹1L → ₹500 Cr over 30y", 43.43, requiredCagrLumpsum(5e9, 1e5, 30), 0.01));

  checks.push(check("requiredCagrLumpsum-40y", "(F/P)^(1/n) − 1", "₹1L → ₹500 Cr over 40y", 31.06, requiredCagrLumpsum(5e9, 1e5, 40), 0.01));
  checks.push(check("lumpsumFvAtRate", "P(1+r)^n", "₹1L @ 20% for 40y", 1.469772e8, lumpsumFvAtRate(1e5, 20, 40), 1e4));
  checks.push(check("requiredCagrLumpsum-null", "invalid input ⇒ null", "zero capital", null, requiredCagrLumpsum(5e9, 0, 30)));

  const fv1 = programFv({ startCapital: 100000, monthlySip: 10000, stepUpPct: 0 }, 12, 1);
  checks.push(check("programFv-1y", "(P + sip) × (1+r/12) monthly loop", "₹1L + ₹10k/mo @ 12% for 1y", 240775.78, fv1, 0.05));

  const sip4022 = requiredStartSip(5e9, 1e5, 0, 22, 40);
  checks.push(check("requiredStartSip-40y-22pct", "binary search on programFv = target", "₹1L start, flat SIP, 40y @ 22%", 12900, sip4022, 60));

  const sip3525 = requiredStartSip(5e9, 1e5, 0, 25, 35);
  checks.push(check("requiredStartSip-35y-25pct", "same", "₹1L start, flat SIP, 35y @ 25%", 15650, sip3525, 80));

  const sip4022step = requiredStartSip(5e9, 1e5, 10, 22, 40);
  checks.push(check("requiredStartSip-40y-22pct-step10", "same, SIP ×1.1 each year", "₹1L start, 10% step-up, 40y @ 22%", 7660, sip4022step, 50));

  const reqCagr = requiredCagrWithProgram({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 22, volPct: 20 });
  checks.push(check("requiredCagrWithProgram-10k-step10-40y", "bisection on programFv", "₹1L + ₹10k/mo +10%/yr → ₹500 Cr / 40y", 21.26, reqCagr, 0.15));

  checks.push(check("investedByYear-1", "P + Σ sip×12", "year 1", 220000, investedByYear({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 1), 0.01));

  checks.push(check("investedByYear-2", "step-up applied after 12 months", "year 2", 352000, investedByYear({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 2), 0.01));

  const path = glidePath({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 20, volPct: 20 });
  const y4 = path?.find((pt) => pt.year === 4);
  checks.push(check("glidePath-band-4y", "p90/p50 = exp(1.2816σ√k)", "20% vol at year 4 → ×1.6697", 1.6697, y4 ? y4.p90 / y4.p50 : null, 0.001));

  const e = 10000000;
  checks.push(check("pathPercentile-median", "Φ(ln(V/E)/σ√k)", "V = E → 50", 50, pathPercentile(e, e, 20, 4), 0.5));
  checks.push(check("pathPercentile-p10", "same", "V = p10 → ≈10", 10, pathPercentile(e, e / 1.6697, 20, 4), 0.5));
  checks.push(check("pathPercentile-k0-null", "no time spread ⇒ null", "k = 0", null, pathPercentile(e, e, 20, 0)));

  const median40 = programFv({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 20, 40);
  const probAtMedian40 = median40 !== null ? probAtOrAbove(median40, { startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 20, volPct: 20 }, 40) : null;
  checks.push(check("probAtOrAbove-median", "1 − Φ((ln thr − ln median)/σ√h)", "threshold = median → 50", 50, probAtMedian40, 0.5));
  checks.push(check("probAtOrAbove-null", "threshold ≤ 0 ⇒ null", "zero threshold", null, probAtOrAbove(0, { startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 20, volPct: 20 })));
  const ladder = milestoneLadder({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 22, volPct: 20 });
  checks.push(check("rung-amounts", "target × [0.002, 0.01, 0.05, 0.2, 1.0]", "rung 1 of ₹500 Cr = ₹1 Cr", 1, ladder ? ladder[0].amountCr : null, 0.001));
  checks.push(check("rung-5", "same", "rung 5 = ₹500 Cr", 500, ladder ? ladder[4].amountCr : null, 0.001));

  if (ladder) {
    const ordered = ladder.every((r, i) => i === 0 || (ladder[i - 1].medianYearsToRung ?? Infinity) <= (r.medianYearsToRung ?? Infinity));
    checks.push(check("rung-monotone", "later rungs are reached later or never", "ladder ordering", 1, ordered ? 1 : 0, 0.001));
  }

  checks.push(check("phase-year2-40y", "fractions 7/40 · 15/40 · 25/40 of horizon", "year 2 of 40 → SHIKSHAN", 1, phaseForYear(2, 40) === "SHIKSHAN" ? 1 : 0, 0.001));
  checks.push(check("phase-year20-40y", "same", "year 20 of 40 → SURAKSHA", 1, phaseForYear(20, 40) === "SURAKSHA" ? 1 : 0, 0.001));
  checks.push(check("phase-year30-40y", "same", "year 30 of 40 → SAMPATTI", 1, phaseForYear(30, 40) === "SAMPATTI" ? 1 : 0, 0.001));
  checks.push(check("sleeve-shikshan", "60/40 → 20/80 glide", "SHIKSHAN satellite 60", 60, sleeveGlide("SHIKSHAN").satellitePct, 0.001));
  checks.push(check("sleeve-sampatti", "same", "SAMPATTI core 80", 80, sleeveGlide("SAMPATTI").corePct, 0.001));

  const panel = fourLeverPanel({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40, targetCorpus: 5e9, assumedCagrPct: 22, volPct: 20 });

  checks.push(check("lever-sipPerCagrPoint-positive", "dSIP/dCAGR < 0 (saving)", "+1 CAGR point reduces the required SIP", 1, panel && panel.sipPerCagrPoint !== null && panel.sipPerCagrPoint > 0 ? 1 : 0, 0.001));

  checks.push(check("lever-cagrPer5y-positive", "dCAGR/dHorizon < 0", "+5 years reduces required CAGR", 1, panel && panel.cagrPointsPer5Years !== null && panel.cagrPointsPer5Years > 0 ? 1 : 0, 0.001));

  checks.push(check("lever-corpus-ordered", "FV monotone in r", "corpusIfPlus2 > corpusIfMinus2", 1, panel && panel.corpusIfPlus2 !== null && panel.corpusIfMinus2 !== null && panel.corpusIfPlus2 > panel.corpusIfMinus2 ? 1 : 0, 0.001));

  const rtInput = { startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 };
  const rtCorpus = programFv(rtInput, 22, 40);
  checks.push(check("equiv-roundtrip", "programFv(input, p, n) = C ⇒ equivalentCagrForCorpus(C) = p", "22% for 40y", 22, rtCorpus !== null ? equivalentCagrForCorpus(rtInput, 40, rtCorpus) : null, 0.0001));
  checks.push(check("equiv-null-noninteger", "n must be a positive integer", "n = 0", null, equivalentCagrForCorpus(rtInput, 0, 1e8)));

  const taxInput: GoalMathInput = { startCapital: 100, monthlySip: 0, stepUpPct: 0, horizonYears: 10, targetCorpus: 1e6, assumedCagrPct: 10, volPct: 20 };
  const tax = afterExitTaxPacePct(taxInput, 12.5);

  checks.push(check("exit-tax-gross", "100 × (1+0.10/12)^120 (programFv compounds monthly)", "zero-SIP program", 270.7041, tax ? tax.corpusGross : null, 0.01));
  checks.push(check("exit-tax-net", "270.7041 − 0.125×(270.7041−100)", "LTCG 12.5%", 249.3661, tax ? tax.corpusNet : null, 0.01));
  checks.push(check("exit-tax-paid", "0.125 × 170.7041", "same", 21.3380, tax ? tax.taxPaid : null, 0.01));
  checks.push(check("exit-tax-pace-below-gross", "the net corpus is smaller ⇒ the equivalent pace is below 10%", "ordering", 1, tax !== null && tax.pacePct < 10 ? 1 : 0, 0.001));

  const pbInput = { startCapital: 1e5, monthlySip: 10000, stepUpPct: 10, horizonYears: 40 };
  const pb = phaseBlendedProgramFv(pbInput, 20, 20);
  const fv20 = programFv(rtInput, 20, 40);
  checks.push(check("phase-blended-equal-paces", "satellite pace = core pace ⇒ programFv at that pace (the pinned equivalence)", "20%/20% for 40y", 1, pb && fv20 !== null && Math.abs(pb.corpus - fv20) <= Math.max(0.01, fv20 * 1e-9) ? 1 : 0, 0.001));
  checks.push(check("phase-blended-equiv-consistency", "equivalentPacePct round-trips to the blended corpus", "same", 1, pb ? (Math.abs((programFv(rtInput, pb.equivalentPacePct, 40) ?? 0) - pb.corpus) <= Math.max(0.01, pb.corpus * 1e-6) ? 1 : 0) : 0, 0.001));

  const pb2 = phaseBlendedProgramFv(pbInput, 22, 11);
  const fv22 = programFv(rtInput, 22, 40);
  checks.push(check("phase-blended-core-discount", "core 11% < satellite 22% ⇒ blended corpus < flat-22 FV", "glide honesty", 1, pb2 && fv22 !== null && pb2.corpus < fv22 ? 1 : 0, 0.001));
  const nb0 = phaseBlendedProgramFv({ ...pbInput, horizonYears: 0 }, 20, 11);
  checks.push(check("phase-blended-null-guard", "n ≤ 0 ⇒ null", "n = 0", 1, nb0 === null ? 1 : 0, 0.001));

  const fpCorpus = [
    [100, 150, 60, 110],
    [100, 110, 130, 140],
    [100, 90, 95, 105],
  ];
  const fp = firstPassageRungs(fpCorpus, [120], 3);
  checks.push(check("first-passage-touch-ever", "2 of 3 paths touch", "rung 120, horizon 3", 66.67, fp ? fp.rungs[0]!.touchEverPct : null, 0.01));
  checks.push(check("first-passage-hold", "1 of 3 holds at the horizon", "same", 33.33, fp ? fp.rungs[0]!.touchAndHoldPct : null, 0.01));
  checks.push(check("first-passage-not-held", "1 of 3 touched and lost — the round-trip risk", "same", 33.33, fp ? fp.rungs[0]!.touchedButNotHeldPct : null, 0.01));
  checks.push(check("first-passage-median-year", "median of the touch years {1, 2} = 1.5", "same", 1.5, fp ? fp.rungs[0]!.medianFirstTouchYear : null, 0.001));

  const dblPath = Array.from({ length: 13 }, (_, k) => 100 * Math.pow(2, k));
  const fp2 = firstPassageRungs([dblPath, new Array<number>(13).fill(100)], [100 * Math.pow(2, 11)], 15);
  checks.push(check("first-passage-bands", "year 11 lands in the second decade band; 1 of 2 paths", "rung 204800, horizon 15", 1, fp2 && fp2.bands.length === 2 && fp2.rungs[0]!.firstTouchByBandPct[0] === 0 && fp2.rungs[0]!.firstTouchByBandPct[1] === 50 ? 1 : 0, 0.001));
  checks.push(check("first-passage-null", "no valid paths ⇒ null", "empty corpus", null, firstPassageRungs([], [100]) as unknown as number));

  const dcCorpus = [
    [120, 120, 120],
    [120, 132, 145.2],
  ];
  const dc = decumulationRead(dcCorpus, { retirementYearIndex: 0, harvestYears: 2 });

  checks.push(check("decumulation-worst-window", "min(0%, 10%) over paths × windows", "2 harvest years", 0, dc ? dc.worstDecadeCagrPct : null, 0.01));
  checks.push(check("decumulation-median-first-window", "median(0%, 10%) = 5", "same", 5, dc ? dc.medianFirstDecadeCagrPct : null, 0.01));

  checks.push(check("decumulation-sustainable", "the worst life gates: 120 − 24w ≥ 0 ⇒ w ≤ 5", "same", 5, dc ? dc.sustainableMonthlyRupees : null, 0.001));
  const dcNeed = decumulationRead(dcCorpus, { retirementYearIndex: 0, harvestYears: 2, monthlyWithdrawalRs: 6 });

  checks.push(check("decumulation-need-depletes", "w = 6 > 5 ⇒ 100% depletion", "need ₹6/mo", 100, dcNeed ? dcNeed.need!.depletionPct : null, 0.01));

  const flat240 = [Array.from({ length: 21 }, () => 240)];
  const dc20 = decumulationRead(flat240, { retirementYearIndex: 0, harvestYears: 20 });
  checks.push(check("decumulation-sustainable-20y", "240 over 20y ⇒ w* = 240/(12×20) = 1", "flat ₹240, 20 harvest years", 1, dc20 ? dc20.sustainableMonthlyRupees : null, 0.001));
  checks.push(check("decumulation-grid-6pct-depletes", "w = 1.2: 240 − 14.4t < 0 at t = 17 ⇒ depleted", "the grid at 6%/yr", 100, dc20 ? dc20.levels.find((l) => l.annualPctOfBase === 6)!.depletionPct : null, 0.01));
  checks.push(check("decumulation-grid-5pct-survives", "w = 1.0 ends at exactly 0 — funded, survived", "the grid at 5%/yr", 0, dc20 ? dc20.levels.find((l) => l.annualPctOfBase === 5)!.depletionPct : null, 0.01));
  checks.push(check("decumulation-null", "no corpus ⇒ null", "empty", null, decumulationRead([], { retirementYearIndex: 0 }) as unknown as number));

  const fxInput = { startCapital: 100000, monthlySip: 10000, stepUpPct: 0 };
  const plain1y = programFv(fxInput, 12, 1);
  checks.push(check("flex-absent-is-programFv", "flex absent ⇒ EXACTLY programFv (the pinned equivalence)", "the 1y fixture", plain1y, flexProgramFv(fxInput, 12, 1, null)?.corpus ?? null, 0.000001));
  checks.push(check("flex-empty-is-programFv", "an empty flex object ⇒ the same", "same", plain1y, flexProgramFv(fxInput, 12, 1, {})?.corpus ?? null, 0.000001));

  checks.push(check("flex-injection-month0", "₹50k at month 0 ≡ start capital ₹1.5L", "zero-SIP program", programFv({ startCapital: 150000, monthlySip: 0, stepUpPct: 0 }, 12, 1), flexProgramFv({ startCapital: 100000, monthlySip: 0, stepUpPct: 0 }, 12, 1, { injections: [{ monthIndex: 0, amountRupees: 50000 }] })?.corpus ?? null, 0.000001));

  checks.push(check("flex-holiday-month0", "plain − sip×1.01^12 = plain − 11268.25", "the 1y fixture @12%", plain1y !== null ? plain1y - 10000 * Math.pow(1.01, 12) : null, flexProgramFv(fxInput, 12, 1, { sipHolidayMonths: [0] })?.corpus ?? null, 0.01));

  const pct2y = flexProgramFv({ startCapital: 0, monthlySip: 10000, stepUpPct: 10 }, 0, 2, null);
  checks.push(check("flex-percent-stepup", "10% step-up: 120000 + 132000 = 252000 @ 0%", "zero rate", 252000, pct2y ? pct2y.corpus : null, 0.001));
  const fixed2y = flexProgramFv({ startCapital: 0, monthlySip: 10000, stepUpPct: 10 }, 0, 2, { stepUpFixedRupees: 2000 });
  checks.push(check("flex-fixed-stepup", "fixed ₹2000 step-up: 120000 + 144000 = 264000 (takes precedence)", "same", 264000, fixed2y ? fixed2y.corpus : null, 0.001));

  const cost1y = flexProgramFv({ startCapital: 100000, monthlySip: 10000, stepUpPct: 0 }, 0, 1, { costBpsPerInstalment: 100 });
  checks.push(check("flex-cost-drag", "100bps/instalment: 100000 + 118800 = 218800 @ 0%", "the D14 buy leg", 218800, cost1y ? cost1y.corpus : null, 0.001));
  checks.push(check("flex-cost-gross-invested", "the money IN stays gross (220000) — the drag hits the corpus", "same", 220000, cost1y ? cost1y.investedGross : null, 0.001));

  const cg = capacityGlide({
    satellitePacePct: 22,
    corePacePct: 12,
    sleeveAdvRupees: 1e7,
    nameCount: 2,
    positionCapPct: 5,
    marks: [
      { corpusRs: 4e5, satellitePct: 50 },
      { corpusRs: 4e7, satellitePct: 50 },
    ],
  });

  checks.push(check("capacity-sqrt-law", "22 − 10×√0.2 = 22 − 4.4721 = 17.5279", "participation 0.2", 17.5279, cg ? cg.points[0]!.satellitePaceDegradedPct : null, 0.001));
  checks.push(check("capacity-saturated", "participation ≥ 1 ⇒ the core pace (12)", "participation 20", 12, cg ? cg.points[1]!.satellitePaceDegradedPct : null, 0.001));
  checks.push(check("capacity-null", "no ADV basis ⇒ null (never a guessed ceiling)", "adv null", null, capacityGlide({ satellitePacePct: 22, corePacePct: 12, sleeveAdvRupees: null, nameCount: 2, positionCapPct: 5, marks: [{ corpusRs: 1e6, satellitePct: 50 }] }) as unknown as number));

  const corpus0 = goalProgramPathCorpus(rtInput, 22, 0, { accumulationYears: 40, paths: 100, seed: 7 });
  checks.push(check("corpus-vol0-is-programFv", "σ = 0 ⇒ the shocks are exactly 1 — each path IS programFv", "the 40y @22% fixture", fv22 !== null ? fv22 : null, corpus0 ? corpus0[0]![40] : null, 0.000001));

  const corpusA = goalProgramPathCorpus(rtInput, 22, 20, { accumulationYears: 40, paths: 100, seed: 99 });
  const corpusB = goalProgramPathCorpus(rtInput, 22, 20, { accumulationYears: 40, paths: 100, seed: 99 });
  checks.push(check("corpus-deterministic", "the same seed ⇒ the identical corpus (byte-for-byte)", "seed 99", 1, corpusA && corpusB && corpusA[50]![40] === corpusB[50]![40] ? 1 : 0, 0.001));

  if (corpusA) {
    const median40 = programFv(rtInput, 22, 40);
    const above = median40 !== null ? corpusA.filter((m) => m[40]! >= median40).length / corpusA.length : 0;
    checks.push(check("corpus-median-agreement", "the lognormal corpus's median IS programFv ⇒ ~50% above", "100 paths @20% vol", 50, above * 100, 8));
  }

  const passed = checks.filter((c) => c.pass).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed, checks };
}
