import { cagr, sampleStdev } from "./math";

export interface ManagerChangeEffect {
  changeDateKey: string;
  fromManager: string | null;
  toManager: string | null;

  beforeMonths: number;
  afterMonths: number;
  beforeCagrPct: number | null;
  afterCagrPct: number | null;

  deltaPp: number | null;
  beforeVolPct: number | null;
  afterVolPct: number | null;
  note: string;
}

export const MANAGER_EFFECT_MIN_MONTHS = 12;

export function managerChangeEffect(input: {
  navPoints: readonly { dateKey: string; nav: number }[];
  changeDateKey: string;
  fromManager: string | null;
  toManager: string | null;

  windowMonths?: number;
}): ManagerChangeEffect {
  const { changeDateKey, fromManager, toManager } = input;
  const windowMonths = Number.isInteger(input.windowMonths) && (input.windowMonths as number) >= MANAGER_EFFECT_MIN_MONTHS ? (input.windowMonths as number) : 24;
  const clean = input.navPoints
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) && Number.isFinite(p.nav) && p.nav > 0)
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  const before = clean.filter((p) => p.dateKey < changeDateKey);
  const after = clean.filter((p) => p.dateKey >= changeDateKey);
  const monthMs = 30.44 * 24 * 3600 * 1000;
  const legCagr = (pts: typeof clean): number | null => {
    if (pts.length < 2) return null;
    const years = (new Date(`${pts[pts.length - 1]!.dateKey}T00:00:00Z`).getTime() - new Date(`${pts[0]!.dateKey}T00:00:00Z`).getTime()) / (365.25 * 24 * 3600 * 1000);
    return cagr(pts[0]!.nav, pts[pts.length - 1]!.nav, years);
  };
  const legVol = (pts: typeof clean): number | null => {
    if (pts.length < 13) return null;
    const logs: number[] = [];
    for (let i = 1; i < pts.length; i++) logs.push(Math.log(pts[i]!.nav / pts[i - 1]!.nav));
    const sd = sampleStdev(logs);
    return sd !== null ? Math.round(sd * Math.sqrt(12) * 100 * 100) / 100 : null;
  };

  const changeMs = Date.parse(`${changeDateKey}T00:00:00Z`);
  const windowedBefore = Number.isFinite(changeMs)
    ? before.filter((p) => {
        const t = Date.parse(`${p.dateKey}T00:00:00Z`);
        return Number.isFinite(t) && t >= changeMs - windowMonths * monthMs;
      })
    : before;
  const windowedAfter = Number.isFinite(changeMs)
    ? after.filter((p) => {
        const t = Date.parse(`${p.dateKey}T00:00:00Z`);
        return Number.isFinite(t) && t < changeMs + windowMonths * monthMs;
      })
    : after;
  const spanMonths = (pts: typeof clean): number =>
    pts.length >= 2 ? Math.round((new Date(`${pts[pts.length - 1]!.dateKey}T00:00:00Z`).getTime() - new Date(`${pts[0]!.dateKey}T00:00:00Z`).getTime()) / monthMs) : 0;

  const beforeMonths = spanMonths(windowedBefore);
  const afterMonths = spanMonths(windowedAfter);
  const beforeLegCagr = legCagr(windowedBefore);
  const afterLegCagr = legCagr(windowedAfter);
  const base: ManagerChangeEffect = {
    changeDateKey,
    fromManager,
    toManager,
    beforeMonths,
    afterMonths,
    beforeCagrPct: beforeLegCagr !== null ? Math.round(beforeLegCagr * 100) / 100 : null,
    afterCagrPct: afterLegCagr !== null ? Math.round(afterLegCagr * 100) / 100 : null,
    deltaPp: beforeLegCagr !== null && afterLegCagr !== null ? Math.round((afterLegCagr - beforeLegCagr) * 100) / 100 : null,
    beforeVolPct: legVol(windowedBefore),
    afterVolPct: legVol(windowedAfter),
    note: "",
  };
  if (beforeMonths < MANAGER_EFFECT_MIN_MONTHS || afterMonths < MANAGER_EFFECT_MIN_MONTHS) {

    return {
      ...base,
      beforeCagrPct: null,
      afterCagrPct: null,
      deltaPp: null,
      beforeVolPct: null,
      afterVolPct: null,
      note: `The measured record is too short to judge: ${beforeMonths} month(s) before, ${afterMonths} after (needs ≥ ${MANAGER_EFFECT_MIN_MONTHS} on each side). ${
        afterMonths < MANAGER_EFFECT_MIN_MONTHS ? "The new manager's record is still being written — this line stays honest, not predictive." : ""
      }`,
    };
  }
  const who = fromManager !== null && toManager !== null ? `${fromManager} → ${toManager}` : "the manager change";
  return {
    ...base,
    note: `${who} on ${changeDateKey}: measured ${base.beforeCagrPct?.toFixed(1)}%/yr over ${beforeMonths} months before vs ${base.afterCagrPct?.toFixed(1)}%/yr over ${afterMonths} months after ${(base.deltaPp ?? 0) >= 0 ? "+" : ""}${base.deltaPp?.toFixed(1)}pp. CAVEATS, verbatim: the market moved in between — a before/after read is NOT a controlled experiment; the style may have changed with the manager (the drift engine's own read); ${afterMonths < 36 ? "the after-record is still short." : ""} A reading, never a verdict on a person.`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function managerEffectSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const nav: Array<{ dateKey: string; nav: number }> = [];
  {
    let level = 100;
    for (let m = 0; m < 48; m++) {
      const year = 2021 + Math.floor(m / 12);
      const month = (m % 12) + 1;
      const rate = m < 24 ? 1.12 : 1.18;
      level *= rate ** (1 / 12);
      nav.push({ dateKey: `${year}-${String(month).padStart(2, "0")}-01`, nav: level });
    }
  }
  const eff = managerChangeEffect({ navPoints: nav, changeDateKey: "2023-01-01", fromManager: "Old Hand", toManager: "New Star" });
  checks.push(c("before-12", "the first leg compounds at 12%", "24 months", 12, eff.beforeCagrPct, 0.2));
  checks.push(c("after-18", "the second leg at 18%", "24 months", 18, eff.afterCagrPct, 0.2));
  checks.push(c("delta-6", "after − before", "18 − 12", 6, eff.deltaPp, 0.4));
  checks.push(c("months-counted", "~24 months each side", "the fixture", 1, eff.beforeMonths >= 23 && eff.afterMonths >= 23 ? 1 : 0, 0.001));
  checks.push(c("note-caveats", "the caveats are verbatim", "not a controlled experiment", 1, eff.note.includes("NOT a controlled experiment") ? 1 : 0, 0.001));
  checks.push(c("note-names-managers", "the note names the transition", "Old Hand → New Star", 1, eff.note.includes("Old Hand → New Star") ? 1 : 0, 0.001));

  const short = managerChangeEffect({ navPoints: nav.slice(0, 30), changeDateKey: "2023-01-01", fromManager: "A", toManager: "B" });
  checks.push(c("short-after-null", "6 months after ⇒ the after-CAGR stays unsaid", "30 months total", null, short.afterCagrPct));
  checks.push(c("short-after-note", "the note says the record is being written", "the honest line", 1, short.note.includes("still being written") ? 1 : 0, 0.001));

  const junk = managerChangeEffect({
    navPoints: [...nav, { dateKey: "garbage", nav: 999 }, { dateKey: "2026-13-45", nav: -1 }],
    changeDateKey: "2023-01-01",
    fromManager: null,
    toManager: null,
  });
  checks.push(c("junk-dropped", "malformed rows never reach the math", "the fixture", 18, junk.afterCagrPct, 0.5));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
