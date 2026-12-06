export interface SurvivalObservation {
  cohort: string;
  months: number;
  event: boolean;
}

export const KM_MIN_OBSERVATIONS = 10;

export const KM_MIN_EVENTS = 1;

export const KM_LADDER_MONTHS = [12, 24, 36, 60, 120] as const;

export interface KaplanMeierPoint {
  months: number;

  atRisk: number;

  events: number;

  survival: number;
}

export interface KaplanMeierResult {

  n: number;

  events: number;

  censored: number;

  maxObservedMonths: number;

  points: KaplanMeierPoint[];

  medianSurvivalMonths: number | null;

  note: string;
}

function usableSurvivalObservation(o: unknown): o is SurvivalObservation {
  if (o == null || typeof o !== "object") return false;
  const r = o as Partial<SurvivalObservation>;
  return (
    typeof r.cohort === "string" &&
    r.cohort.length > 0 &&
    typeof r.months === "number" &&
    Number.isFinite(r.months) &&
    (r.months as number) >= 0 &&
    typeof r.event === "boolean"
  );
}

export function kaplanMeier(observations: SurvivalObservation[]): KaplanMeierResult | null {
  const safe = Array.isArray(observations) ? observations : [];
  const usable = safe.filter(usableSurvivalObservation);
  const excluded = safe.length - usable.length;
  const n = usable.length;
  if (n < KM_MIN_OBSERVATIONS) return null;

  const eventCount = usable.filter((o) => o.event).length;
  if (eventCount < KM_MIN_EVENTS) return null;

  const monthsAll = usable.map((o) => o.months as number);
  const maxObservedMonths = Math.max(...monthsAll);

  const eventTimes = [...new Set(usable.filter((o) => o.event).map((o) => o.months as number))].sort(
    (a, b) => a - b,
  );

  const survivalAtEvent = new Map<number, { atRisk: number; events: number; survival: number }>();
  let s = 1;
  for (const t of eventTimes) {
    const atRisk = monthsAll.filter((m) => m >= t).length;
    const d = usable.filter((o) => o.event && (o.months as number) === t).length;
    s = s * (1 - d / atRisk);
    survivalAtEvent.set(t, { atRisk, events: d, survival: s });
  }

  const allTimes = [...new Set([...eventTimes, ...KM_LADDER_MONTHS])].sort((a, b) => a - b);
  const points: KaplanMeierPoint[] = [];
  let runningS = 1;
  let eventIdx = 0;
  for (const t of allTimes) {
    while (eventIdx < eventTimes.length && (eventTimes[eventIdx] as number) <= t) {
      runningS = (survivalAtEvent.get(eventTimes[eventIdx] as number) as { survival: number }).survival;
      eventIdx += 1;
    }
    const rec = survivalAtEvent.get(t);
    points.push({
      months: t,
      atRisk: rec !== undefined ? rec.atRisk : monthsAll.filter((m) => m >= t).length,
      events: rec !== undefined ? rec.events : 0,
      survival: runningS,
    });
  }

  let medianSurvivalMonths: number | null = null;
  for (const t of eventTimes) {
    if ((survivalAtEvent.get(t) as { survival: number }).survival <= 0.5) {
      medianSurvivalMonths = t;
      break;
    }
  }

  const censored = n - eventCount;
  const medianLine =
    medianSurvivalMonths !== null
      ? `Median thesis survival ${medianSurvivalMonths} month${medianSurvivalMonths === 1 ? "" : "s"} (the first t with Ŝ(t) ≤ 0.5 — half of these theses are dead by then)`
      : `Median survival NOT reached — Ŝ never dropped to 0.5 inside the window (more than half the theses outlived the data; the curve's floor is ${(Math.round(s * 10000) / 10000).toFixed(4)})`;
  const note =
    `Kaplan–Meier over ${n} theses: ${eventCount} death${eventCount === 1 ? "" : "s"}, ${censored} censored (alive at cutoff — counted at risk until their last known month, never as dead). ` +
    `Ŝ(t) = Π(1 − dᵢ/nᵢ) over the distinct death times, with nᵢ = the at-risk count just before tᵢ (#{months ≥ tᵢ} — deaths and censorings AT tᵢ are at risk just before it, the standard convention). ` +
    `${medianLine}. ` +
    `Observations end at month ${maxObservedMonths} — the flat tail beyond it (${KM_LADDER_MONTHS.filter((m) => m > maxObservedMonths).join("/")} month reads) is the estimator's hold, NOT evidence of immortality.` +
    (excluded > 0 ? ` ${excluded} of ${safe.length} observation${excluded === 1 ? "" : "s"} excluded (bad cohort/months/event — n names what counted, never guessed).` : "");

  return { n, events: eventCount, censored, maxObservedMonths, points, medianSurvivalMonths, note };
}

export interface CohortSurvival {
  cohort: string;

  n: number;

  curve: KaplanMeierResult | null;
}

export interface ThesisSurvivalResult {

  cohorts: CohortSurvival[];

  pooled: KaplanMeierResult | null;

  note: string;
}

export function thesisSurvival(obs: SurvivalObservation[]): ThesisSurvivalResult | null {
  const safe = Array.isArray(obs) ? obs : [];
  if (safe.length === 0) return null;

  const usable = safe.filter(usableSurvivalObservation);
  const excluded = safe.length - usable.length;

  const byCohort = new Map<string, SurvivalObservation[]>();
  for (const o of usable) {
    const key = o.cohort as string;
    if (!byCohort.has(key)) byCohort.set(key, []);
    byCohort.get(key)!.push(o);
  }
  const cohorts: CohortSurvival[] = [...byCohort.entries()].map(([cohort, rows]) => ({
    cohort,
    n: rows.length,
    curve: kaplanMeier(rows),
  }));

  const pooled = kaplanMeier(usable);

  const separated =
    cohorts.filter((c) => c.curve !== null).length >= 2
      ? cohorts
          .filter((c) => c.curve !== null)
          .map((c) => `${c.cohort}: Ŝ(24m) ${(Math.round((c.curve as KaplanMeierResult).points.find((p) => p.months === 24)!.survival * 1000) / 10).toFixed(1)}%`)
          .join(" vs ")
      : null;
  const note =
    `Thesis survival (Kaplan–Meier with censoring) over ${usable.length} usable observation${usable.length === 1 ? "" : "s"} across ${cohorts.length} cohort${cohorts.length === 1 ? "" : "s"}: ${cohorts.map((c) => `${c.cohort} (n=${c.n}${c.curve === null ? `, curve null below the ${KM_MIN_OBSERVATIONS}-observation / ${KM_MIN_EVENTS}-event floor` : ""})`).join(", ")}. ` +
    (pooled === null
      ? `The pooled curve is null — below the ${KM_MIN_OBSERVATIONS}-observation / ${KM_MIN_EVENTS}-event floor pooled. `
      : `Pooled: ${pooled.events} death${pooled.events === 1 ? "" : "s"} of ${pooled.n}, median ${pooled.medianSurvivalMonths !== null ? `${pooled.medianSurvivalMonths} months` : "not reached"}. `) +
    (separated !== null ? `Cohort separation at 24 months — ${separated}. ` : "") +
    (excluded > 0 ? `${excluded} of ${safe.length} observation${excluded === 1 ? "" : "s"} excluded (bad cohort/months/event — counted here, never silently dropped).` : "No junk observations excluded.");

  return { cohorts, pooled, note };
}
