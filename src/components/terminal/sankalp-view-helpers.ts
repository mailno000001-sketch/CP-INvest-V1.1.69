import { fmtCr as fmtCrRaw } from "@/lib/format";
import type { Regime3StateDto } from "./sankalp-view-types";

export function fmtCr(v: number | null | undefined): string {
  return fmtCrRaw(v == null || !Number.isFinite(v) ? v : v / 1e7);
}

export function fmtINR(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

export function fmtPctOrNull(v: number | null | undefined, dp = 2): string {
  return v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)}%`;
}

export const ALERT_COPY: Record<string, string> = {
  PATH_BELOW_P10: "Corpus is below the glide path's p10 band — the pace has slipped; the four-lever panel below shows the repair options.",
  PATH_ABOVE_P90: "Corpus is above the glide path's p90 band — running hot; consider whether the assumption should be re-based at the yearly Dakhal.",
  XIRR_5PT_BELOW_ASSUMPTION: "Measured XIRR is more than 5 points below the working assumption — the assumption, not the math, needs a re-look.",
  ENGINE_PACE_5PT_BELOW_ASSUMPTION: "Wave C5: the engine's own blended expected pace (holdings-weighted stock predictions + fund projections) is more than 5 points BELOW the profile's hand-set assumption — the plan's number and the machine's measured number disagree; open the truth pack's engine-pace leg and reconcile.",
  ENGINE_PACE_5PT_ABOVE_ASSUMPTION: "Wave C5: the engine's own blended expected pace is more than 5 points ABOVE the profile's hand-set assumption — the plan may be more conservative than the measured engines say; open the truth pack's engine-pace leg and consider applying the measured number.",
  HOLDINGS_UNVALUED: "Some holdings have no quantity or live price — the corpus is partial (honest, never guessed).",
  RUNG1_SLIPPED_6M: "Rung 1's projected arrival slipped more than 6 months versus a month ago — the monthly review should name the cause.",
};

export function parseConstitution(json: string): { maxPositionPct: number; maxSectorPct: number; cashFloorPct: number; ladderText: string } {
  try {
    const c = JSON.parse(json) as { maxPositionPct?: number; maxSectorPct?: number; cashFloorPct?: number; drawdownLadder?: Array<{ atPct: number; trimToExposurePct: number }> };
    const ladder = (c.drawdownLadder ?? []).map((d) => `${d.atPct}%→${d.trimToExposurePct}%`).join(" · ");
    return {
      maxPositionPct: c.maxPositionPct ?? 10,
      maxSectorPct: c.maxSectorPct ?? 25,
      cashFloorPct: c.cashFloorPct ?? 5,
      ladderText: ladder || "—",
    };
  } catch {
    return { maxPositionPct: 10, maxSectorPct: 25, cashFloorPct: 5, ladderText: "—" };
  }
}

export const EXIT_LADDER_ORDER: Record<string, number> = { "EXIT REVIEW": 0, "REVIEW SOON": 1, HOLD: 2, "HOLD & ACCUMULATE": 3 };

export function exitBadgeCls(signal: string): string {
  switch (signal) {
    case "EXIT REVIEW":
      return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
    case "REVIEW SOON":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "HOLD & ACCUMULATE":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    default:
      return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  }
}

export const REGIME3_WHY: Record<Regime3StateDto["label"], string> = {
  bull: "The high-mean state — the tape that pays buy-and-hold. Its share says how much of the stored window the index actually spent trending up.",
  sideways: "Sideways markets are where swing trades die and long-term entries get made — the state a 2-state world hides. A dead tape is not risk-on, and a base-building tape is not risk-off; the middle deserves its own mean, its own vol, its own persistence.",
  bear: "The low-mean state — drawdown territory. Its share is how often the index actually bled, not how often the news said it would.",
};

export const REGIME3_BAR: Record<Regime3StateDto["label"], string> = {
  bull: "bg-emerald-500",
  sideways: "bg-amber-500",
  bear: "bg-rose-500",
};

export const REGIME3_CHIP: Record<Regime3StateDto["label"], string> = {
  bull: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  sideways: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  bear: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};
