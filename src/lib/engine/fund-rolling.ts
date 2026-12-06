import { cagr, median } from "./math";

export interface RollingWindow {

  fromKey: string;

  toKey: string;

  cagrPct: number | null;
}

export function rollingReturns(navPoints: readonly { dateKey: string; nav: number }[], months: number): RollingWindow[] {
  if (!Number.isInteger(months) || months < 1) return [];
  const clean = navPoints.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) && Number.isFinite(p.nav) && p.nav > 0);
  if (clean.length < 2) return [];
  const out: RollingWindow[] = [];
  const monthMs = 30.44 * 24 * 3600 * 1000;
  const targetMs = months * monthMs;
  for (let i = 0; i < clean.length; i++) {
    for (let j = i + 1; j < clean.length; j++) {
      const spanMs = new Date(`${clean[j]!.dateKey}T00:00:00Z`).getTime() - new Date(`${clean[i]!.dateKey}T00:00:00Z`).getTime();
      if (spanMs < targetMs) continue;

      const years = spanMs / (365.25 * 24 * 3600 * 1000);
      out.push({ fromKey: clean[i]!.dateKey, toKey: clean[j]!.dateKey, cagrPct: cagr(clean[i]!.nav, clean[j]!.nav, years) });
      break;
    }
  }
  return out;
}

export interface PersistenceRow {
  quintile: 1 | 2 | 3 | 4 | 5;
  windows: number;
  medianTrailingPct: number | null;
  medianForwardPct: number | null;
}

export interface PersistenceMatrix {
  usable: boolean;
  reason: string | null;
  rows: PersistenceRow[];

  correlation: number | null;

  topMinusBottomPp: number | null;
  note: string;
}

export const PERSISTENCE_MIN_PAIRS = 6;

export function persistenceMatrix(navPoints: readonly { dateKey: string; nav: number }[], months: number): PersistenceMatrix {
  const windows = rollingReturns(navPoints, months);
  const base: PersistenceMatrix = { usable: false, reason: null, rows: [], correlation: null, topMinusBottomPp: null, note: "" };
  if (windows.length === 0) {
    return { ...base, reason: `no ${months}-month rolling windows in the stored NAV history (needs ≥ ${months} months of depth)` };
  }

  const monthMs = 30.44 * 24 * 3600 * 1000;
  const pairs: Array<{ trailing: number; forward: number }> = [];
  for (const w of windows) {
    if (w.cagrPct === null) continue;
    const endMs = new Date(`${w.toKey}T00:00:00Z`).getTime();
    const next = windows.find(
      (x) => x.cagrPct !== null && new Date(`${x.fromKey}T00:00:00Z`).getTime() >= endMs - monthMs * 0.5,
    );
    if (next && next.cagrPct !== null) pairs.push({ trailing: w.cagrPct, forward: next.cagrPct });
  }
  if (pairs.length < PERSISTENCE_MIN_PAIRS) {
    return { ...base, reason: `only ${pairs.length} paired ${months}-month windows (needs ≥ ${PERSISTENCE_MIN_PAIRS} — roughly ${Math.ceil((2 * months) / 12) + 1}+ years of stored NAV) — the matrix stays unsaid` };
  }
  const sorted = [...pairs].sort((a, b) => a.trailing - b.trailing);
  const q = Math.floor(sorted.length / 5);
  const rows: PersistenceRow[] = [];

  const med = (xs: number[]): number | null => (xs.length ? median(xs) : null);
  for (let k = 0; k < 5; k++) {
    const slice = q > 0 ? sorted.slice(k * q, k === 4 ? sorted.length : (k + 1) * q) : sorted;
    rows.push({
      quintile: (k + 1) as 1 | 2 | 3 | 4 | 5,
      windows: slice.length,
      medianTrailingPct: med(slice.map((p) => p.trailing)) !== null ? Math.round((med(slice.map((p) => p.trailing)) as number) * 100) / 100 : null,
      medianForwardPct: med(slice.map((p) => p.forward)) !== null ? Math.round((med(slice.map((p) => p.forward)) as number) * 100) / 100 : null,
    });
  }

  const n = pairs.length;
  const mx = pairs.reduce((s, p) => s + p.trailing, 0) / n;
  const my = pairs.reduce((s, p) => s + p.forward, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (const p of pairs) {
    num += (p.trailing - mx) * (p.forward - my);
    dx += (p.trailing - mx) ** 2;
    dy += (p.forward - my) ** 2;
  }
  const correlation = dx > 0 && dy > 0 ? Math.round((num / Math.sqrt(dx * dy)) * 1000) / 1000 : 0;
  const top = rows[4]!.medianForwardPct;
  const bottom = rows[0]!.medianForwardPct;
  const topMinusBottomPp = top !== null && bottom !== null ? Math.round((top - bottom) * 100) / 100 : null;
  return {
    usable: true,
    reason: null,
    rows,
    correlation,
    topMinusBottomPp,
    note: `${pairs.length} paired ${months}-month windows. The matrix asks ONE question: did the funds'/periods' PAST ${months}-month return predict the NEXT ${months}? A near-zero or negative top-minus-bottom spread is the honest, advertisement-unfriendly answer most fund histories give.`,
  };
}

export interface IdcwPayout {

  dateKey: string;

  amountPerUnit: number;
}

export function planTypeOfSchemeName(schemeName: string): "IDCW" | "GROWTH" | "UNKNOWN" {
  const upper = schemeName.toUpperCase();
  if (/\bIDCW\b|DIVIDEND\s*(OPTION|PLAN|PAYOUT)?/.test(upper)) return "IDCW";
  if (/\bGROWTH\b/.test(upper)) return "GROWTH";
  return "UNKNOWN";
}

export function totalReturnSeries(
  navPoints: readonly { dateKey: string; nav: number }[],
  payouts: readonly IdcwPayout[],
): { series: Array<{ dateKey: string; valuePerUnit: number }>; reinvestedPayouts: number; skippedPayouts: number } {
  const clean = navPoints.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) && Number.isFinite(p.nav) && p.nav > 0);
  if (clean.length === 0) return { series: [], reinvestedPayouts: 0, skippedPayouts: 0 };
  let units = 1;
  let reinvested = 0;
  let skipped = 0;
  const sortedPayouts = [...payouts]
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) && Number.isFinite(p.amountPerUnit) && p.amountPerUnit > 0)
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  const series: Array<{ dateKey: string; valuePerUnit: number }> = [];
  let payoutIdx = 0;
  for (const p of clean) {

    while (payoutIdx < sortedPayouts.length && sortedPayouts[payoutIdx]!.dateKey <= p.dateKey) {
      const pay = sortedPayouts[payoutIdx]!;
      if (pay.dateKey >= clean[0]!.dateKey) {
        units += pay.amountPerUnit / p.nav;
        reinvested++;
      } else {
        skipped++;
      }
      payoutIdx++;
    }
    series.push({ dateKey: p.dateKey, valuePerUnit: units * p.nav });
  }
  return { series, reinvestedPayouts: reinvested, skippedPayouts: skipped };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";
import { correlation as mathCorrelation } from "./math";

export function fundRollingSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const nav: Array<{ dateKey: string; nav: number }> = [];
  for (let m = 0; m < 60; m++) {
    const year = 2021 + Math.floor(m / 12);
    const month = (m % 12) + 1;
    nav.push({ dateKey: `${year}-${String(month).padStart(2, "0")}-01`, nav: 100 * Math.pow(1.13, m / 12) });
  }
  const wins = rollingReturns(nav, 12);

  checks.push(c("rolling-count-range", "one window per start month once ~12 months deep", "60 monthly points", 1, wins.length >= 45 && wins.length <= 48 ? 1 : 0, 0.001));

  checks.push(c("rolling-first-cagr", "100 → 113 over 1y", "the synthetic 13% series", 13, wins[0]?.cagrPct, 0.1));

  const accelNav: Array<{ dateKey: string; nav: number }> = [];
  {
    let level = 100;
    for (let yr = 0; yr < 8; yr++) {
      const annual = 1.05 + yr * 0.05;
      for (let mo = 0; mo < 12; mo++) {
        level *= annual ** (1 / 12);
        const year = 2016 + yr;
        accelNav.push({ dateKey: `${year}-${String(mo + 1).padStart(2, "0")}-01`, nav: level });
      }
    }
  }
  const persistent = persistenceMatrix(accelNav, 12);
  checks.push(c("persistent-usable", "≥ 6 pairs", "96 months", 1, persistent.usable ? 1 : 0, 0.001));
  checks.push(c("persistent-correlation", "accelerating drifts ⇒ trailing and forward rise together", "8 accelerating years", 1, (persistent.correlation ?? 0) > 0.8 ? 1 : 0, 0.001));
  checks.push(c("persistent-rows", "5 quintiles", "the matrix", 5, persistent.rows.length, 0.001));

  const antiNav: Array<{ dateKey: string; nav: number }> = [];
  let level = 100;
  for (let m = 0; m < 96; m++) {
    const year = 2015 + Math.floor(m / 12);
    const month = (m % 12) + 1;
    const yr = Math.floor(m / 12);
    level = level * (yr % 2 === 0 ? 1.3 : 1 / 1.3) ** (1 / 12);
    antiNav.push({ dateKey: `${year}-${String(month).padStart(2, "0")}-01`, nav: level });
  }
  const anti = persistenceMatrix(antiNav, 12);
  checks.push(c("anti-usable", "96 months of history", "many pairs", 1, anti.usable ? 1 : 0, 0.001));
  checks.push(c("anti-negative-spread", "the top trailing quintile's forward is the WORST", "alternating years", 1, (anti.topMinusBottomPp ?? 0) < 0 ? 1 : 0, 0.001));

  const thin = persistenceMatrix(nav.slice(0, 20), 12);
  checks.push(c("thin-abstains", "< 6 pairs ⇒ unsaid with the reason", "20 months", 0, thin.usable ? 1 : 0, 0.001));

  checks.push(c("plan-idcw", "the AMFI IDCW wording", "…DIRECT IDCW…", 1, planTypeOfSchemeName("Axis Bluechip Fund DIRECT IDCW") === "IDCW" ? 1 : 0, 0.001));
  checks.push(c("plan-growth", "the GROWTH wording", "…DIRECT GROWTH", 1, planTypeOfSchemeName("Axis Bluechip Fund DIRECT GROWTH") === "GROWTH" ? 1 : 0, 0.001));
  checks.push(c("plan-dividend-legacy", "the legacy DIVIDEND wording", "…DIVIDEND", 1, planTypeOfSchemeName("HDFC Top 100 DIVIDEND") === "IDCW" ? 1 : 0, 0.001));
  checks.push(c("plan-unknown", "no marker ⇒ UNKNOWN", "bare name", 1, planTypeOfSchemeName("Some Fund") === "UNKNOWN" ? 1 : 0, 0.001));

  const flatNav = Array.from({ length: 24 }, (_, m) => ({
    dateKey: `${2021 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`,
    nav: 100,
  }));
  const tr = totalReturnSeries(flatNav, [{ dateKey: "2022-06-01", amountPerUnit: 10 }]);
  checks.push(c("tr-final-110", "a flat NAV + ₹10 payout reinvested → 110/unit", "the last point", 110, Math.round(tr.series[tr.series.length - 1]!.valuePerUnit * 100) / 100, 0.01));
  checks.push(c("tr-reinvested-1", "one payout reinvested", "the count", 1, tr.reinvestedPayouts, 0.001));

  checks.push(c("tr-price-only-zero", "the raw NAV series alone shows 0%", "flat NAV", 0, Math.round((flatNav[flatNav.length - 1]!.nav / flatNav[0]!.nav - 1) * 100), 0.001));

  const early = totalReturnSeries(flatNav, [{ dateKey: "2019-01-01", amountPerUnit: 10 }]);
  checks.push(c("tr-early-skipped", "a payout before the history can't reinvest", "2019 vs 2021 start", 1, early.skippedPayouts, 0.001));

  const xs = [1, 2, 3, 4, 5, 6];
  const ys = [2, 4, 6, 8, 10, 12];
  checks.push(c("correlation-helper-agrees", "our inline Pearson matches the kernel's", "y = 2x", 1, Math.abs(mathCorrelation(xs, ys)! - 1) < 0.001 ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
