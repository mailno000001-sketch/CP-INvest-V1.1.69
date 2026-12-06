import { dieboldMariano, type DmRow } from "./diebold-mariano";
import { deflatedSharpe } from "./deflated-sharpe";

export interface ChallengeInput {

  championLosses: readonly (number | null)[];

  challengerLosses: readonly (number | null)[];

  challengerHitRatePct: number | null;

  championHitRatePct: number | null;

  trialsThisCycle: number;

  label: string;
}

export interface ChallengeVerdict {
  verdict: "PROMOTE" | "HOLD";
  reason: string;
  dm: ReturnType<typeof dieboldMariano>;
  dsr: ReturnType<typeof deflatedSharpe>;
  hitRateDeltaPp: number | null;
  logLine: string;
}

export function challengeGate(input: ChallengeInput): ChallengeVerdict {
  const n = Math.min(input.championLosses.length, input.challengerLosses.length);
  const rows: DmRow[] = [];
  for (let i = 0; i < n; i++) {
    rows.push({ lossA: input.championLosses[i] ?? null, lossB: input.challengerLosses[i] ?? null });
  }
  const dm = dieboldMariano(rows);

  const diffs: number[] = [];
  for (const r of rows) {
    if (r.lossA !== null && r.lossB !== null && Number.isFinite(r.lossA) && Number.isFinite(r.lossB)) {
      diffs.push(r.lossA - r.lossB);
    }
  }
  const mean = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const sd = diffs.length > 1 ? Math.sqrt(diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / (diffs.length - 1)) : 0;

  const deterministic = Math.abs(mean) > 0 ? sd / Math.abs(mean) < 1e-9 : sd < 1e-12;
  const sharpe = !deterministic && sd > 0 ? (mean / sd) * Math.sqrt(diffs.length) : mean > 0 ? 100 : 0;
  const skew = !deterministic && sd > 0 && diffs.length > 2 ? diffs.reduce((s, v) => s + ((v - mean) / sd) ** 3, 0) / diffs.length : 0;
  const kurt = !deterministic && sd > 0 && diffs.length > 3 ? diffs.reduce((s, v) => s + ((v - mean) / sd) ** 4, 0) / diffs.length - 3 : 0;

  const dsr = deflatedSharpe({
    sharpe,
    nObs: diffs.length,
    skew,
    excessKurtosis: kurt,
    nTrials: Math.max(2, input.trialsThisCycle),
  });
  const hitDelta =
    input.challengerHitRatePct !== null && input.championHitRatePct !== null
      ? Math.round((input.challengerHitRatePct - input.championHitRatePct) * 10) / 10
      : null;

  const reasons: string[] = [];
  if (hitDelta !== null && hitDelta < 0) reasons.push(`the hold-out hit rate regressed ${hitDelta}pp`);

  if (dm && dm.verdict === "A_BETTER") reasons.push(`the Diebold–Mariano test says the CHAMPION is significantly better (p = ${dm.pValue.toFixed(4)}) — the challenger is a measured regression`);
  const dsrPass = dsr ? dsr.verdict === "SIGNIFICANT" : false;
  if (!dsrPass) {
    reasons.push(
      dsr
        ? `the deflated Sharpe verdict is ${dsr.verdict} (luck p = ${dsr.dsrPValue.toFixed(3)}) — the edge does not survive the ${dsr.nTrials}-trial multiple-testing haircut`
        : "the deflated Sharpe could not be computed (the DSR floors: < 12 paired rows or a degenerate edge) — the gate refuses to guess",
    );
  }
  if (dm && dm.verdict === "INSUFFICIENT") reasons.push("the DM test is INSUFFICIENT (fewer than 10 paired rows) — the gate refuses to guess");

  const verdict: "PROMOTE" | "HOLD" = reasons.length === 0 ? "PROMOTE" : "HOLD";
  const dmLine = dm ? `DM ${dm.dmStat.toFixed(2)} (p ${dm.pValue.toFixed(4)}, ${dm.verdict})` : "DM n/a";
  const dsrLine = dsr ? `DSR ${dsr.verdict} (luck p ${dsr.dsrPValue.toFixed(3)}, ${dsr.nTrials}-trial haircut)` : "DSR n/a";
  const logLine = `[challenge] ${input.label} → ${verdict} · ${dmLine} · ${dsrLine}${hitDelta !== null ? ` · hold-out hit ${hitDelta >= 0 ? "+" : ""}${hitDelta}pp` : ""}${reasons.length ? ` · HOLD because: ${reasons.join("; ")}` : " · all three gates passed"}`;
  return {
    verdict,
    reason: reasons.length ? reasons.join("; ") : "all three gates passed: the hit rate did not regress, the DM test found no significant degradation, and the deflated edge survives the trials haircut",
    dm,
    dsr,
    hitRateDeltaPp: hitDelta,
    logLine,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function challengeSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const better: number[] = [];
  const worse: number[] = [];
  for (let i = 0; i < 30; i++) {
    better.push(1 + (i % 5) * 0.1);
    worse.push(0.5 + (i % 5) * 0.1);
  }
  const promote = challengeGate({
    championLosses: better,
    challengerLosses: worse,
    championHitRatePct: 60,
    challengerHitRatePct: 65,
    trialsThisCycle: 1,
    label: "better-challenger",
  });
  checks.push(c("better-promotes", "uniformly lower losses + higher hit rate + a strong edge", "the fixture", 1, promote.verdict === "PROMOTE" ? 1 : 0, 0.001));
  checks.push(c("better-log-carries-all-three", "the log line names DM + DSR + the hit delta", "the fixture", 1, promote.logLine.includes("DM") && promote.logLine.includes("DSR") && promote.logLine.includes("+5pp") ? 1 : 0, 0.001));
  checks.push(c("better-dsr-significant", "a 0.5 constant edge per row survives any haircut", "the fixture", 1, promote.dsr?.verdict === "SIGNIFICANT" ? 1 : 0, 0.001));

  const hold = challengeGate({
    championLosses: worse,
    challengerLosses: better,
    championHitRatePct: 65,
    challengerHitRatePct: 55,
    trialsThisCycle: 1,
    label: "worse-challenger",
  });
  checks.push(c("worse-holds", "higher losses + lower hit rate", "the fixture", 1, hold.verdict === "HOLD" ? 1 : 0, 0.001));
  checks.push(c("worse-hold-reasons", "both the hit-rate and the DM reasons appear", "the fixture", 1, hold.reason.includes("regressed") && hold.reason.includes("CHAMPION is significantly better") ? 1 : 0, 0.001));

  const tie: number[] = [];
  for (let i = 0; i < 30; i++) tie.push(1 + (i % 5) * 0.1);
  const regression = challengeGate({
    championLosses: tie,
    challengerLosses: [...tie],
    championHitRatePct: 70,
    challengerHitRatePct: 60,
    trialsThisCycle: 1,
    label: "regression-only",
  });
  checks.push(c("hit-regression-holds", "identical losses but a −10pp hit rate", "the fixture", 1, regression.verdict === "HOLD" ? 1 : 0, 0.001));
  checks.push(c("hit-regression-reason", "the reason names the regression", "the fixture", 1, regression.reason.includes("regressed") ? 1 : 0, 0.001));

  const thin = challengeGate({
    championLosses: [1, 2, 3],
    challengerLosses: [0.5, 1, 2],
    championHitRatePct: null,
    challengerHitRatePct: null,
    trialsThisCycle: 1,
    label: "thin",
  });
  checks.push(c("thin-holds", "< 10 paired rows ⇒ HOLD (never a guess)", "3 rows", 1, thin.verdict === "HOLD" ? 1 : 0, 0.001));
  checks.push(c("thin-reason-insufficient", "the reason names the refusal to guess", "3 rows", 1, thin.reason.includes("refuses to guess") || thin.reason.includes("INSUFFICIENT") ? 1 : 0, 0.001));

  const edge: number[] = [];
  const noise: number[] = [];
  {

    for (let i = 0; i < 40; i++) {
      noise.push(1 + ((i * 37) % 11 - 5) * 0.8);
      edge.push(1 + ((i * 53) % 13 - 6) * 0.8 - 0.1);
    }
  }
  const luckyFirst = challengeGate({ championLosses: noise, challengerLosses: edge, championHitRatePct: 50, challengerHitRatePct: 51, trialsThisCycle: 2, label: "first-try" });
  const lucky20 = challengeGate({ championLosses: noise, challengerLosses: edge, championHitRatePct: 50, challengerHitRatePct: 51, trialsThisCycle: 20, label: "twentieth-try" });

  checks.push(c("trials-haircut-monotone", "E[max](20 trials) ≥ E[max](2 trials) — the haircut only ever costs", "the same edge", 1, (lucky20.dsr?.expectedMaxSharpe ?? 0) >= (luckyFirst.dsr?.expectedMaxSharpe ?? 0) - 1e-9 ? 1 : 0, 0.001));
  checks.push(c("noisy-edge-holds", "a 0.1-per-row edge in 8× noise does not survive", "both HOLD", 1, luckyFirst.verdict === "HOLD" && lucky20.verdict === "HOLD" ? 1 : 0, 0.001));
  checks.push(c("log-line-shape", "the log line is one structured record", "the fixture", 1, luckyFirst.logLine.startsWith("[challenge]") && luckyFirst.logLine.includes("→") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
