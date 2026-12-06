import { checkpointDate, coinFlipBandPct } from "@/lib/engine/prediction-accuracy";
import type { LiveCall, LeagueMz, CallStatusCode } from "./prediction-accuracy-types";

export function fmtPct(v: number | null | undefined, dp = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%`;
}

export function fmtRate(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(0)}%`;
}

export function coinBandNote(ratePct: number | null | undefined, n: number): string | null {
  if (ratePct == null || !Number.isFinite(ratePct) || !Number.isFinite(n) || n < 1) return null;
  const band = coinFlipBandPct(n);
  if (band == null) return null;
  const lo = Math.max(0, Math.round(50 - band));
  const hi = Math.min(100, Math.round(50 + band));
  return `${Math.round(ratePct)}% (n=${n} — a coin flip would land anywhere in ${lo}–${hi}% at this sample size)`;
}

export function leagueClassOf(method: string): { label: string; className: string; title: string } {
  if (method === "reconstructed") {
    return {
      label: "RECONSTRUCTED · OOS",
      className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      title: "Walk-forward backdated month-end calls, PIT-disciplined (only data knowable then), graded identically to live calls — out-of-sample by construction.",
    };
  }
  return {
    label: "LIVE",
    className: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    title: "Recorded the day the call was made, graded against what actually happened.",
  };
}

export function learnVerdictOf(summary: string): "PROMOTED" | "HELD" | null {
  if (summary.includes("decision: PROMOTED")) return "PROMOTED";
  if (summary.includes("decision: HELD")) return "HELD";
  return null;
}

export function methodChip(method: string): { label: string; className: string } {
  switch (method) {
    case "forward-prediction":
      return { label: "12M ENGINE", className: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" };
    case "long-horizon":
      return { label: "3–20Y", className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" };
    case "what-if-saved":
      return { label: "WHAT-IF", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
    case "forward-prediction-refused":
      return { label: "REFUSED", className: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" };
    default:
      return { label: method, className: "border-term-border-strong bg-term-inset text-term-muted" };
  }
}

export function pitShapeChip(shape: string): { label: string; className: string } {
  switch (shape) {
    case "U_SHAPED_OVERCONFIDENT":
      return { label: "PIT U-shaped — bands too narrow", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
    case "HUMPED_UNDERCONFIDENT":
      return { label: "PIT humped — bands too wide", className: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" };
    case "SKEWED_HIGH":
      return { label: "PIT skewed high — forecasts too low", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
    case "SKEWED_LOW":
      return { label: "PIT skewed low — forecasts too high", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
    default:
      return { label: "PIT uniform", className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" };
  }
}

export function mzBiasRead(mz: LeagueMz): string | null {
  if (mz.verdict !== "BIASED") return null;
  if (!Number.isFinite(mz.beta) || mz.beta <= 0) return null;
  if (mz.beta < 1) return `systematically ${(1 / mz.beta).toFixed(1)}× too optimistic`;
  return `systematically ${mz.beta.toFixed(1)}× too pessimistic (realized runs ${mz.beta.toFixed(2)}× the call)`;
}

export function callStatus(s: LiveCall, nowMs: number): { code: CallStatusCode; className: string } {
  if (s.refused) {
    return { code: "REFUSED", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  }
  const matured = nowMs >= checkpointDate(s.createdAt, 12).getTime();
  if (!matured) {
    return { code: "MATURING", className: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" };
  }
  if (s.realizedPct12m == null || s.basePct == null || !Number.isFinite(s.realizedPct12m) || !Number.isFinite(s.basePct)) {
    return { code: "UNRESOLVABLE", className: "border-term-border-strong bg-term-inset text-term-muted" };
  }
  return Math.sign(s.realizedPct12m) === Math.sign(s.basePct)
    ? { code: "MATURED-HIT", className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" }
    : { code: "MATURED-MISS", className: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" };
}

export function ageLabel(createdAtIso: string, nowMs: number): string {
  const created = Date.parse(createdAtIso);
  if (!Number.isFinite(created)) return "—";
  const months = Math.floor((nowMs - created) / (30.44 * 86_400_000));
  if (months <= 0) return "new";
  return `${months} month${months === 1 ? "" : "s"}`;
}
