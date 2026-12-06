import { mulberry32 } from "./monte-carlo-bands";

export type GoalRegimeState = "BULL" | "SIDEWAYS" | "BEAR";

export interface GoalRegimeModel {
  pacePct: Record<GoalRegimeState, number>;
  volPct: Record<GoalRegimeState, number>;

  transition: Record<GoalRegimeState, Record<GoalRegimeState, number>>;
}

export interface GoalRegimeMcInput {

  startCapital: number;

  monthlySip: number;

  stepUpPct: number;

  horizonYears: number;

  targetCorpus: number;
  model: GoalRegimeModel;

  paths?: number;

  seed?: number;
}

export interface GoalRegimeMcResult {

  pGoalPct: number;

  p10Corpus: number;
  p50Corpus: number;
  p90Corpus: number;

  occupancyPct: Record<GoalRegimeState, number>;

  paths: number;
  note: string;
}

export const GOAL_REGIME_MC_DEFAULT_PATHS = 2000;

function finitePos(x: number | null | undefined): x is number {
  return typeof x === "number" && Number.isFinite(x) && x > 0;
}

function rowStochastic(row: Record<GoalRegimeState, number>): boolean {
  const s = row.BULL + row.SIDEWAYS + row.BEAR;
  return Math.abs(s - 1) < 1e-9 && row.BULL >= 0 && row.SIDEWAYS >= 0 && row.BEAR >= 0;
}

export function goalRegimeMc(input: GoalRegimeMcInput): GoalRegimeMcResult | null {
  const m = input.model;
  if (!finitePos(input.startCapital) && input.startCapital !== 0) return null;
  if (!(input.startCapital >= 0) || !Number.isFinite(input.monthlySip) || input.monthlySip < 0) return null;
  if (!Number.isFinite(input.stepUpPct)) return null;
  if (!Number.isInteger(input.horizonYears) || input.horizonYears < 1) return null;
  if (!finitePos(input.targetCorpus)) return null;
  for (const s of ["BULL", "SIDEWAYS", "BEAR"] as const) {
    if (!Number.isFinite(m.pacePct[s]) || !Number.isFinite(m.volPct[s]) || m.volPct[s] < 0) return null;

    if (m.pacePct[s] <= -100) return null;
    if (!rowStochastic(m.transition[s])) return null;
  }
  const paths = Number.isInteger(input.paths) && (input.paths as number) >= 200 ? Math.min(20000, input.paths as number) : GOAL_REGIME_MC_DEFAULT_PATHS;
  const seed = Number.isFinite(input.seed) ? (input.seed as number) : 1;

  const finals: number[] = new Array(paths);
  const occupancy = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  const totalYears = paths * input.horizonYears;

  for (let p = 0; p < paths; p++) {

    const rng = mulberry32((seed * 2654435761 + p * 40503) >>> 0);
    let regime: GoalRegimeState = "SIDEWAYS";
    let balance = input.startCapital;
    let sip = input.monthlySip;
    for (let y = 0; y < input.horizonYears; y++) {

      const row = m.transition[regime];
      const u = rng();
      let next: GoalRegimeState;
      if (u < row.BULL) next = "BULL";
      else if (u < row.BULL + row.SIDEWAYS) next = "SIDEWAYS";
      else next = "BEAR";
      regime = next;
      occupancy[regime] += 1;

      const mu = m.pacePct[regime] / 100;
      const sigma = m.volPct[regime] / 100;
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);

      const r = Math.max(-0.999, mu + sigma * z);

      const mr = Math.pow(1 + r, 1 / 12) - 1;
      for (let mo = 0; mo < 12; mo++) {
        balance = (balance + sip) * (1 + mr);
      }

      if (y + 1 < input.horizonYears) sip = sip * (1 + input.stepUpPct / 100);
    }
    finals[p] = balance;
  }

  finals.sort((a, b) => a - b);
  const q = (p: number): number => {
    const pos = p * (finals.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lo === hi ? finals[lo]! : finals[lo]! + (finals[hi]! - finals[lo]!) * (pos - lo);
  };
  const hits = finals.filter((f) => f >= input.targetCorpus).length;

  return {
    pGoalPct: Math.round((hits / paths) * 1000) / 10,
    p10Corpus: Math.round(q(0.1)),
    p50Corpus: Math.round(q(0.5)),
    p90Corpus: Math.round(q(0.9)),
    occupancyPct: {
      BULL: Math.round((occupancy.BULL / totalYears) * 1000) / 10,
      SIDEWAYS: Math.round((occupancy.SIDEWAYS / totalYears) * 1000) / 10,
      BEAR: Math.round((occupancy.BEAR / totalYears) * 1000) / 10,
    },
    paths,
    note:
      `the regime-switching walk of the goal program — ${paths} deterministic paths through the 3-state Markov chain (BULL/SIDEWAYS/BEAR; the walk starts SIDEWAYS, the neutral middle), each year drawn from the active state's own (pace, vol), the SIP flowing monthly annuity-due with the ${input.stepUpPct}%/yr step-up. Expected occupancy: BULL ${Math.round((occupancy.BULL / totalYears) * 1000) / 10}% · SIDEWAYS ${Math.round((occupancy.SIDEWAYS / totalYears) * 1000) / 10}% · BEAR ${Math.round((occupancy.BEAR / totalYears) * 1000) / 10}% of years. The static lognormal P(goal) assumes the average pace every year; this walk prices the ORDER the regimes arrive in — G3 (2026-11-06, owner-approved): the walk's number is the sequence-risk-PRIMARY headline, the static formula stays as the named smoother reference`,
  };
}

export const GOAL_REGIME_LITERATURE_MODEL: GoalRegimeModel = {
  pacePct: { BULL: 25, SIDEWAYS: 9, BEAR: -18 },
  volPct: { BULL: 16, SIDEWAYS: 10, BEAR: 22 },
  transition: {
    BULL: { BULL: 0.8, SIDEWAYS: 0.15, BEAR: 0.05 },
    SIDEWAYS: { BULL: 0.25, SIDEWAYS: 0.55, BEAR: 0.2 },
    BEAR: { BULL: 0.15, SIDEWAYS: 0.35, BEAR: 0.5 },
  },
};

const REGIME_CLASSIFY_THRESHOLD_PCT = 15;

const REGIME_CLASSIFY_LOOKBACK_MONTHS = 12;

const CALIBRATION_MIN_MONTHS = 120;

const CALIBRATION_SHRINK_K = 60;

export interface RegimeCalibrationResult {
  model: GoalRegimeModel;
  monthsUsed: number;

  stateMonths: Record<GoalRegimeState, number>;

  measuredPacePct: Record<GoalRegimeState, number>;
  measuredVolPct: Record<GoalRegimeState, number>;
  note: string;
}

export function calibrateRegimeModel(monthlyReturnsPct: ReadonlyArray<number | null>): RegimeCalibrationResult | null {
  const rets = (Array.isArray(monthlyReturnsPct) ? monthlyReturnsPct : []).filter(
    (r) => typeof r === "number" && Number.isFinite(r),
  );
  if (rets.length < CALIBRATION_MIN_MONTHS) return null;

  const labels: GoalRegimeState[] = [];
  for (let i = REGIME_CLASSIFY_LOOKBACK_MONTHS; i < rets.length; i++) {
    let cum = 1;
    for (let k = i - REGIME_CLASSIFY_LOOKBACK_MONTHS + 1; k <= i; k++) cum *= 1 + rets[k]! / 100;
    const tr = (cum - 1) * 100;
    labels.push(tr > REGIME_CLASSIFY_THRESHOLD_PCT ? "BULL" : tr < -REGIME_CLASSIFY_THRESHOLD_PCT ? "BEAR" : "SIDEWAYS");
  }
  if (labels.length < CALIBRATION_MIN_MONTHS - REGIME_CLASSIFY_LOOKBACK_MONTHS) return null;

  const states: GoalRegimeState[] = ["BULL", "SIDEWAYS", "BEAR"];
  const sums: Record<string, { n: number; sum: number; sq: number }> = {
    BULL: { n: 0, sum: 0, sq: 0 },
    SIDEWAYS: { n: 0, sum: 0, sq: 0 },
    BEAR: { n: 0, sum: 0, sq: 0 },
  };
  const trans: Record<string, Record<string, number>> = {
    BULL: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
    SIDEWAYS: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
    BEAR: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
  };

  for (let i = 0; i < labels.length; i++) {
    const st = labels[i]!;
    const r = rets[i + REGIME_CLASSIFY_LOOKBACK_MONTHS]!;
    sums[st]!.n++;
    sums[st]!.sum += r;
    sums[st]!.sq += r * r;
    if (i + 1 < labels.length) trans[st]![labels[i + 1]!]!++;
  }
  const anchor = GOAL_REGIME_LITERATURE_MODEL;
  const pacePct: Record<GoalRegimeState, number> = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  const volPct: Record<GoalRegimeState, number> = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  const measuredPace: Record<GoalRegimeState, number> = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  const measuredVol: Record<GoalRegimeState, number> = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  const stateMonths: Record<GoalRegimeState, number> = { BULL: 0, SIDEWAYS: 0, BEAR: 0 };
  for (const st of states) {
    const s = sums[st]!;
    stateMonths[st] = s.n;
    const mean = s.n > 0 ? s.sum / s.n : 0;
    const varr = s.n > 1 ? s.sq / s.n - mean * mean : 0;
    const sd = Math.sqrt(Math.max(0, varr));
    const mPace = mean * 12;
    const mVol = sd * Math.sqrt(12);
    measuredPace[st] = Number(mPace.toFixed(2));
    measuredVol[st] = Number(mVol.toFixed(2));

    const k = s.n / (s.n + CALIBRATION_SHRINK_K);
    pacePct[st] = Number((k * mPace + (1 - k) * anchor.pacePct[st]).toFixed(2));
    volPct[st] = Number((k * mVol + (1 - k) * anchor.volPct[st]).toFixed(2));
  }
  const transition: Record<GoalRegimeState, Record<GoalRegimeState, number>> = {
    BULL: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
    SIDEWAYS: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
    BEAR: { BULL: 0, SIDEWAYS: 0, BEAR: 0 },
  };
  for (const from of states) {
    const raw = trans[from]!;
    const laplace = { BULL: raw.BULL! + 0.5, SIDEWAYS: raw.SIDEWAYS! + 0.5, BEAR: raw.BEAR! + 0.5 };
    const tot = laplace.BULL + laplace.SIDEWAYS + laplace.BEAR;

    const rowCount = raw.BULL + raw.SIDEWAYS + raw.BEAR;
    const k = rowCount / (rowCount + CALIBRATION_SHRINK_K);
    for (const to of states) {
      const measured = laplace[to]! / tot;
      transition[from][to] = Number((k * measured + (1 - k) * anchor.transition[from][to]).toFixed(4));
    }

    const rowSum = transition[from].BULL + transition[from].SIDEWAYS + transition[from].BEAR;
    for (const to of states) transition[from][to] = Number((transition[from][to] / rowSum).toFixed(4));
  }
  return {
    model: { pacePct, volPct, transition },
    monthsUsed: rets.length,
    stateMonths,
    measuredPacePct: measuredPace,
    measuredVolPct: measuredVol,
    note:
      `calibrated from ${rets.length} monthly return(s) (${labels.length} labelled by the trailing-${REGIME_CLASSIFY_LOOKBACK_MONTHS}m ±${REGIME_CLASSIFY_THRESHOLD_PCT}% convention): BULL ${stateMonths.BULL} · SIDEWAYS ${stateMonths.SIDEWAYS} · BEAR ${stateMonths.BEAR} month(s) — measured (pace, vol) BULL (${measuredPace.BULL}%, ${measuredVol.BULL}%) · SIDEWAYS (${measuredPace.SIDEWAYS}%, ${measuredVol.SIDEWAYS}%) · BEAR (${measuredPace.BEAR}%, ${measuredVol.BEAR}%), every cell EB-shrunk toward the literature anchor by n/(n+${CALIBRATION_SHRINK_K}) and the transitions Laplace-smoothed +0.5 — a short history moves the model part-way, never all the way`,
  };
}
