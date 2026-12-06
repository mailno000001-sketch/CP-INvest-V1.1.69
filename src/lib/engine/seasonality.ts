import { mean, sampleStdev } from "./math";
import { twoSidedPValueFromT } from "./signal-statistics";

export interface MonthSeasonality {

  month: number;
  observations: number;

  meanPct: number | null;
  tStat: number | null;
  pValue: number | null;

  qValue: number | null;
  significant: boolean;
  label: string;
}

export interface SeasonalityAtlas {
  months: MonthSeasonality[];

  significantCount: number;
  note: string;
}

export const MIN_MONTH_OBS = 8;

export const SEASONALITY_FDR_Q = 0.10;

export function buildSeasonalityAtlas(monthlyReturnsPct: readonly { yearMonth: string; returnPct: number }[]): SeasonalityAtlas {

  const byMonth = new Map<number, number[]>();
  for (const r of monthlyReturnsPct) {
    if (typeof r.returnPct !== "number" || !Number.isFinite(r.returnPct)) continue;
    const mm = Number.parseInt(r.yearMonth.slice(5, 7), 10);
    if (!(mm >= 1 && mm <= 12)) continue;
    let arr = byMonth.get(mm);
    if (!arr) {
      arr = [];
      byMonth.set(mm, arr);
    }
    arr.push(r.returnPct);
  }

  const rows: Array<{ month: number; n: number; meanPct: number | null; t: number | null; p: number | null }> = [];
  for (let m = 1; m <= 12; m++) {
    const obs = byMonth.get(m) ?? [];
    if (obs.length < MIN_MONTH_OBS) {
      rows.push({ month: m, n: obs.length, meanPct: null, t: null, p: null });
      continue;
    }
    const mu = mean(obs);
    const sd = sampleStdev(obs);

    const n = obs.length;
    const t =
      sd === null ? null
      : sd > 0 ? (mu as number) / (sd / Math.sqrt(n))
      : Math.abs(mu as number) < 1e-12 ? 0
      : (mu as number) > 0 ? Infinity : -Infinity;
    const p = t !== null ? twoSidedPValueFromT(t) : null;
    rows.push({ month: m, n: obs.length, meanPct: mu, t, p });
  }

  const testable = rows.filter((r) => r.p !== null) as Array<{ month: number; n: number; meanPct: number; t: number; p: number }>;
  const sorted = [...testable].sort((a, b) => a.p - b.p);
  const m = sorted.length;
  const qOf = new Map<number, number>();
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i--) {
    const rank = i + 1;
    const q = Math.min(runningMin, (sorted[i].p * m) / rank);
    runningMin = q;
    qOf.set(sorted[i].month, Math.min(1, q));
  }

  const months: MonthSeasonality[] = rows.map((r) => {
    if (r.meanPct === null || r.p === null) {
      return {
        month: r.month,
        observations: r.n,
        meanPct: null,
        tStat: null,
        pValue: null,
        qValue: null,
        significant: false,
        label: `only ${r.n} observation${r.n === 1 ? "" : "s"} (needs ≥ ${MIN_MONTH_OBS}) — the mean stays unsaid`,
      };
    }
    const q = qOf.get(r.month) ?? 1;
    const significant = q <= SEASONALITY_FDR_Q;
    const name = new Date(2026, r.month - 1, 1).toLocaleString("en-IN", { month: "long" });
    return {
      month: r.month,
      observations: r.n,
      meanPct: Math.round(r.meanPct * 100) / 100,
      tStat: Math.round((r.t ?? 0) * 1000) / 1000,
      pValue: Math.round((r.p ?? 1) * 10000) / 10000,
      qValue: Math.round(q * 10000) / 10000,
      significant,
      label: significant
        ? `${name} survives the Benjamini–Hochberg gate (q = ${q.toFixed(3)} ≤ ${SEASONALITY_FDR_Q}) — a real historical pattern, never a forward promise`
        : `${name} does NOT survive the multiple-testing gate (q = ${q.toFixed(3)} > ${SEASONALITY_FDR_Q}) — indistinguishable from noise`,
    };
  });

  const significantCount = months.filter((x) => x.significant).length;
  const testedCount = testable.length;
  const note =
    testedCount === 0
      ? "not enough stored history for any month — the atlas abstains"
      : `${significantCount} of ${testedCount} tested months survive the Benjamini–Hochberg FDR gate (q = ${SEASONALITY_FDR_Q}) across ${testedCount} simultaneous month hypotheses — the means are shown for honesty, the LABELS are what the gate decides.`;
  return { months, significantCount, note };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function seasonalitySelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const series: Array<{ yearMonth: string; returnPct: number }> = [];
  for (let year = 2017; year <= 2026; year++) {
    series.push({ yearMonth: `${year}-01`, returnPct: 5 });
    series.push({ yearMonth: `${year}-02`, returnPct: 0 });
    series.push({ yearMonth: `${year}-03`, returnPct: -5 });
  }
  const atlas = buildSeasonalityAtlas(series);

  const jan = atlas.months.find((x) => x.month === 1)!;
  checks.push(c("jan-mean", "mean of constant +5s", "10 Jans", 5, jan.meanPct, 0.001));
  checks.push(c("jan-significant", "sd = 0 ⇒ t = ∞ ⇒ p ≈ 0 ⇒ FDR-surviving", "constant +5", 1, jan.significant ? 1 : 0, 0.001));

  const mar = atlas.months.find((x) => x.month === 3)!;
  checks.push(c("mar-mean", "mean of constant −5s", "10 Mars", -5, mar.meanPct, 0.001));
  checks.push(c("mar-significant", "the gate is two-sided — bad months are patterns too", "constant −5", 1, mar.significant ? 1 : 0, 0.001));

  const feb = atlas.months.find((x) => x.month === 2)!;
  checks.push(c("feb-t-zero", "sd 0 with mean 0 ⇒ t = 0 (the guard)", "constant 0", 1, (feb.tStat === 0 || feb.tStat === null) ? 1 : 0, 0.001));

  const apr = atlas.months.find((x) => x.month === 4)!;
  checks.push(c("apr-abstains", "< MIN_MONTH_OBS ⇒ mean unsaid", "no Aprils", null, apr.meanPct));

  checks.push(c("feb-not-significant", "a constant-zero month is a null, not a pattern", "p = 1", 1, feb.significant === false ? 1 : 0, 0.001));
  checks.push(c("atlas-note-counts", "the note reports the honest headline - Jan + Mar survive, Feb does not", "2 of 3 tested", 1, atlas.note.includes("2 of 3") ? 1 : 0, 0.001));

  const noise: Array<{ yearMonth: string; returnPct: number }> = [];
  for (let year = 2017; year <= 2026; year++) {
    for (let m = 1; m <= 12; m++) {
      noise.push({ yearMonth: `${year}-${String(m).padStart(2, "0")}`, returnPct: (year + m) % 2 === 0 ? 1 : -1 });
    }
  }
  const noiseAtlas = buildSeasonalityAtlas(noise);
  checks.push(c("noise-zero-significant", "alternating ±1 ⇒ t = 0 everywhere ⇒ nothing survives", "12 months of noise", 0, noiseAtlas.significantCount, 0.001));

  const mixed: Array<{ yearMonth: string; returnPct: number }> = [];
  for (let year = 2017; year <= 2026; year++) {
    mixed.push({ yearMonth: `${year}-11`, returnPct: year % 2 === 0 ? 6 : 4 });
    for (let m = 1; m <= 12; m++) {
      if (m === 11) continue;
      mixed.push({ yearMonth: `${year}-${String(m).padStart(2, "0")}`, returnPct: (year + m) % 2 === 0 ? 1 : -1 });
    }
  }
  const mixedAtlas = buildSeasonalityAtlas(mixed);
  const nov = mixedAtlas.months.find((x) => x.month === 11)!;
  checks.push(c("nov-mean-5", "mean of alternating 4/6", "10 Novembers", 5, nov.meanPct, 0.001));

  checks.push(c("nov-survives-among-noise", "one strong month among 11 noise months", "t ≈ 15", 1, nov.significant ? 1 : 0, 0.001));
  checks.push(c("mixed-one-significant", "only the real month survives", "1 of 12", 1, mixedAtlas.significantCount === 1 ? 1 : 0, 0.001));

  const junk = buildSeasonalityAtlas([
    { yearMonth: "2026-01", returnPct: 1 },
    { yearMonth: "garbage", returnPct: 2 },
    { yearMonth: "2026-13", returnPct: 3 },
    { yearMonth: "2026-01", returnPct: Number.NaN },
  ]);
  checks.push(c("junk-skipped", "malformed keys + NaN returns skipped", "only 1 valid January", null, junk.months.find((x) => x.month === 1)!.meanPct));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
