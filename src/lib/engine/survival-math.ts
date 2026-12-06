export interface DrawdownRead {
  peak: number;
  current: number;

  currentDdPct: number;

  maxDdPct: number;
}

export function drawdownFromPeak(series: readonly number[]): DrawdownRead | null {
  const clean = series.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (clean.length < 2) return null;
  let peak = clean[0]!;
  const current = clean[clean.length - 1]!;
  let maxDd = 0;
  let runningPeak = peak;
  for (const v of clean) {
    if (v > runningPeak) runningPeak = v;
    const dd = (v - runningPeak) / runningPeak;
    if (dd < maxDd) maxDd = dd;
  }
  peak = Math.max(...clean);
  return {
    peak,
    current,
    currentDdPct: Math.round(((current - peak) / peak) * 1000) / 10,
    maxDdPct: Math.round(maxDd * 1000) / 10,
  };
}

export function recoveryNeededPct(ddPct: number): number | null {
  if (!Number.isFinite(ddPct) || ddPct >= 0 || ddPct <= -100) return null;
  return (1 / (1 + ddPct / 100) - 1) * 100;
}

export function recoveryYears(ddPct: number, pacePct: number): number | null {
  if (!Number.isFinite(ddPct) || ddPct >= 0 || ddPct <= -100) return null;
  if (!Number.isFinite(pacePct) || pacePct <= 0) return null;
  return Math.log(1 / (1 + ddPct / 100)) / Math.log(1 + pacePct / 100);
}

export interface GovernorLadderRow {
  drawdownPct: number;
  recoveryPct: number;
  yearsAt12: number;
  yearsAt18: number;
  yearsAt24: number;
}

export function governorLadder(): GovernorLadderRow[] {
  const out: GovernorLadderRow[] = [];
  for (let dd = 10; dd <= 60; dd += 10) {
    const rec = recoveryNeededPct(-dd)!;
    out.push({
      drawdownPct: -dd,
      recoveryPct: Math.round(rec * 10) / 10,
      yearsAt12: Math.round((recoveryYears(-dd, 12) ?? 0) * 10) / 10,
      yearsAt18: Math.round((recoveryYears(-dd, 18) ?? 0) * 10) / 10,
      yearsAt24: Math.round((recoveryYears(-dd, 24) ?? 0) * 10) / 10,
    });
  }
  return out;
}

export function constitutionTrim(
  currentDdPct: number,
  ladder: readonly { atPct: number; trimToExposurePct: number }[],
): { atPct: number; trimToExposurePct: number } | null {
  const clean = ladder.filter((r) => typeof r.atPct === "number" && typeof r.trimToExposurePct === "number");
  if (clean.length === 0) return null;

  let active: { atPct: number; trimToExposurePct: number } | null = null;
  for (const r of clean) {
    if (currentDdPct <= r.atPct && (active === null || r.atPct < active.atPct)) active = r;
  }
  return active;
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function survivalSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("recovery-20", "1/(1−dd) − 1", "−20% → 1/0.8 = 1.25", 25, recoveryNeededPct(-20), 0.01));
  checks.push(c("recovery-50", "same", "−50% → 2.0", 100, recoveryNeededPct(-50), 0.01));
  checks.push(c("recovery-10", "same", "−10% → 1.111", 11.1, Math.round(recoveryNeededPct(-10)! * 10) / 10, 0.01));

  checks.push(c("years-20-at-20", "ln(1/(1−dd))/ln(1+r)", "−20% at 20%", 1.22, Math.round(recoveryYears(-20, 20)! * 100) / 100, 0.01));

  checks.push(c("years-50-at-20", "same", "−50% at 20%", 3.8, Math.round(recoveryYears(-50, 20)! * 100) / 100, 0.01));

  checks.push(c("recovery-refuses-100", "−100% has no recovery", "total loss", null, recoveryNeededPct(-100)));
  checks.push(c("years-refuses-0-pace", "a ≤ 0 pace never recovers", "pace 0", null, recoveryYears(-20, 0)));

  const read = drawdownFromPeak([100, 120, 90, 110, 95]);
  checks.push(c("dd-current", "(last − peak)/peak", "peak 120, last 95", -20.8, read?.currentDdPct ?? null, 0.01));
  checks.push(c("dd-max", "the deepest point from its running peak", "90 vs peak 120", -25, read?.maxDdPct ?? null, 0.01));
  checks.push(c("dd-at-high", "a fresh high reads 0", "100 → 110", 0, drawdownFromPeak([100, 110])?.currentDdPct ?? null, 0.001));
  checks.push(c("dd-thin-null", "< 2 points ⇒ null", "single point", null, drawdownFromPeak([100]) as unknown as number));

  const ladder = governorLadder();
  checks.push(c("ladder-rows", "10..60 in 10pp steps", "6 rows", 6, ladder.length, 0.001));
  checks.push(c("ladder-50-recovery", "the famous row", "−50% → +100%", 100, ladder[4]!.recoveryPct, 0.01));

  checks.push(c("ladder-20-at-12", "ln(1.25)/ln(1.12)", "−20%", 2, ladder[1]!.yearsAt12, 0.05));

  const cl = [
    { atPct: -10, trimToExposurePct: 80 },
    { atPct: -20, trimToExposurePct: 50 },
  ];
  checks.push(c("trim-none-above", "no rung triggered above −10%", "DD −5%", null, constitutionTrim(-5, cl) as unknown as number));
  checks.push(c("trim-first-rung", "−12% triggers the −10% rung", "DD −12%", 80, constitutionTrim(-12, cl)?.trimToExposurePct ?? null, 0.001));
  checks.push(c("trim-deepest-rung", "−23% triggers the DEEPEST rung (−20)", "DD −23%", 50, constitutionTrim(-23, cl)?.trimToExposurePct ?? null, 0.001));
  checks.push(c("trim-empty-null", "no ladder ⇒ null", "empty", null, constitutionTrim(-30, []) as unknown as number));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
