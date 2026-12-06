export const REGIME_TILT_MAX_PP = 3;

export const ONE_VIEW_MIN_SPREAD_PP = 6;

export interface SurfaceView {

  cagrPct: number | null;

  confidence: number | null;
}

export interface ExpectedReturnSurfaceInput {
  symbol: string;

  fundamental: SurfaceView;

  analyst: SurfaceView;

  momentum: SurfaceView;

  regimeTiltPp: number | null;
}

export interface ExpectedReturnSurface {
  symbol: string;

  expectedCagrPct: number | null;

  intervalLowPct: number | null;
  intervalHighPct: number | null;

  viewsReported: string[];

  viewsAbstained: string[];

  viewSpreadPp: number | null;
  note: string;
}

export function clampRegimeTilt(tiltPp: number | null): number {
  if (tiltPp == null || !Number.isFinite(tiltPp)) return 0;
  return Math.max(-REGIME_TILT_MAX_PP, Math.min(REGIME_TILT_MAX_PP, tiltPp));
}

export function expectedReturnSurface(input: ExpectedReturnSurfaceInput): ExpectedReturnSurface {
  const labeled: Array<{ label: string; view: SurfaceView }> = [
    { label: "fundamental", view: input.fundamental },
    { label: "analyst", view: input.analyst },
    { label: "momentum", view: input.momentum },
  ];
  const reported = labeled.filter(
    (l) => l.view.cagrPct != null && Number.isFinite(l.view.cagrPct) && (l.view.confidence ?? 0) > 0,
  );
  const abstained = labeled.filter((l) => !reported.includes(l)).map((l) => l.label);
  const base: ExpectedReturnSurface = {
    symbol: input.symbol,
    expectedCagrPct: null,
    intervalLowPct: null,
    intervalHighPct: null,
    viewsReported: reported.map((l) => l.label),
    viewsAbstained: abstained,
    viewSpreadPp: null,
    note: "",
  };
  if (!reported.length) {
    return {
      ...base,
      note:
        "no view reported (fundamental · analyst · momentum all abstained) — the surface refuses to guess; the candidate cannot enter the optimizer without mathematics",
    };
  }
  const totalConf = reported.reduce((s, l) => s + Math.min(1, Math.max(0, l.view.confidence ?? 0)), 0);
  const weights = reported.map((l) => Math.min(1, Math.max(0, l.view.confidence ?? 0)) / totalConf);
  const values = reported.map((l) => l.view.cagrPct!);
  const blend = values.reduce((s, v, i) => s + v * weights[i]!, 0);
  const tilt = clampRegimeTilt(input.regimeTiltPp);
  const expected = blend + tilt;

  const variance = values.reduce((s, v, i) => s + weights[i]! * (v - blend) * (v - blend), 0);
  let spread = Math.sqrt(variance);
  if (reported.length === 1) spread = Math.max(spread, ONE_VIEW_MIN_SPREAD_PP);
  const viewSpread = Math.max(...values) - Math.min(...values);
  return {
    symbol: input.symbol,
    expectedCagrPct: expected,
    intervalLowPct: expected - spread,
    intervalHighPct: expected + spread,
    viewsReported: reported.map((l) => l.label),
    viewsAbstained: abstained,
    viewSpreadPp: viewSpread,
    note:
      `the ${reported.map((l) => l.label).join(" + ")} blend (confidence-weighted${tilt !== 0 ? `, regime tilt ${tilt >= 0 ? "+" : ""}${tilt.toFixed(1)}pp` : ""}) ⇒ ${expected.toFixed(1)}% with the views' own dispersion [${(expected - spread).toFixed(1)}%, ${(expected + spread).toFixed(1)}%]${abstained.length ? ` — ${abstained.join(", ")} abstained (named, never hidden)` : ""}${reported.length === 1 ? ` — a single view carries the minimum ±${ONE_VIEW_MIN_SPREAD_PP}pp humility load` : ""}`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function expectedReturnSurfaceSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const two = expectedReturnSurface({
    symbol: "X",
    fundamental: { cagrPct: 15, confidence: 0.75 },
    analyst: { cagrPct: 20, confidence: 0.25 },
    momentum: { cagrPct: null, confidence: null },
    regimeTiltPp: 0,
  });
  checks.push(c("blend-two-view", "15×0.75 + 20×0.25 = 16.25", "conf .75/.25", 16.25, two.expectedCagrPct ?? NaN, 0.001));
  checks.push(c("blend-abstention-named", "momentum abstained ⇒ named in the note", "note", 1, two.viewsAbstained.includes("momentum") && two.note.includes("momentum") ? 1 : 0, 0.001));

  checks.push(c("blend-wsd", "the weighted sd of the two views ≈ 2.1651 ⇒ the interval [14.08, 18.42]", "hand sqrt", 2.1651, two.expectedCagrPct != null ? (two.intervalHighPct! - two.intervalLowPct!) / 2 : NaN, 0.001));

  const three = expectedReturnSurface({
    symbol: "Y",
    fundamental: { cagrPct: 12, confidence: 0.5 },
    analyst: { cagrPct: 18, confidence: 0.5 },
    momentum: { cagrPct: 24, confidence: 0.5 },
    regimeTiltPp: 10,
  });
  checks.push(c("blend-three-equal", "(12+18+24)/3 = 18, + the clamped tilt 3 ⇒ 21", "tilt 10 → 3", 21, three.expectedCagrPct ?? NaN, 0.001));
  checks.push(c("blend-tilt-clamp", "the tilt's hard clamp is ±3pp", "const", 3, REGIME_TILT_MAX_PP, 0.001));
  checks.push(c("blend-spread", "the views' spread = 24 − 12 = 12pp (named)", "spread", 12, three.viewSpreadPp ?? NaN, 0.001));

  const one = expectedReturnSurface({
    symbol: "Z",
    fundamental: { cagrPct: 15, confidence: 1 },
    analyst: { cagrPct: null, confidence: null },
    momentum: { cagrPct: null, confidence: null },
    regimeTiltPp: null,
  });
  checks.push(c("blend-one-view-min-spread", "a single view ⇒ the ±6pp minimum humility load", "one view", 6, one.expectedCagrPct != null ? one.intervalHighPct! - one.expectedCagrPct! : NaN, 0.001));
  checks.push(c("blend-one-view-note", "the single-view note names the humility load", "note", 1, one.note.includes("humility") ? 1 : 0, 0.001));

  const none = expectedReturnSurface({
    symbol: "W",
    fundamental: { cagrPct: null, confidence: null },
    analyst: { cagrPct: null, confidence: null },
    momentum: { cagrPct: null, confidence: null },
    regimeTiltPp: null,
  });
  checks.push(c("blend-none-null", "every view abstained ⇒ null number, the refusal note", "no views", 1,
    none.expectedCagrPct == null && none.note.includes("refuses") ? 1 : 0, 0.001));

  checks.push(c("blend-zero-conf-abstains", "confidence 0 ⇒ the view abstains (never a divide-by-zero)", "conf 0", 1,
    expectedReturnSurface({ symbol: "V", fundamental: { cagrPct: 15, confidence: 0 }, analyst: { cagrPct: null, confidence: null }, momentum: { cagrPct: null, confidence: null }, regimeTiltPp: null }).viewsAbstained.includes("fundamental") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
