export type VixZone = "CALM" | "NORMAL" | "ELEVATED" | "PANIC";

export interface VixPercentileResult {

  percentilePct: number | null;
  zone: VixZone | null;

  note: string;
}

export function vixPercentile(latest: number, history: readonly number[]): VixPercentileResult {
  const clean = history.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (typeof latest !== "number" || !Number.isFinite(latest) || latest <= 0) {
    return { percentilePct: null, zone: null, note: "no valid VIX level stored — the zone stays unsaid rather than guessed" };
  }
  if (clean.length < 20) {
    return {
      percentilePct: null,
      zone: null,
      note: `only ${clean.length} stored VIX observations (needs ≥ 20 for an honest percentile) — the zone stays unsaid`,
    };
  }
  const below = clean.filter((v) => v < latest).length;
  const percentilePct = Math.round((below / clean.length) * 1000) / 10;
  const zone: VixZone = percentilePct <= 25 ? "CALM" : percentilePct <= 75 ? "NORMAL" : percentilePct <= 90 ? "ELEVATED" : "PANIC";
  const framing: Record<VixZone, string> = {
    CALM: "a low-VIX tape by its own history — historically the complacent end (option writers paid, hedging cheap to buy)",
    NORMAL: "a mid-range VIX by its own history — no tail signal in either direction",
    ELEVATED: "an elevated VIX by its own history — fear measurable but not extreme",
    PANIC: "a top-decile VIX by its own history — the panic zone; historically volatile both ways, never a one-way signal",
  };
  return { percentilePct, zone, note: `${percentilePct.toFixed(1)}th percentile of ${clean.length} stored observations — ${framing[zone]}.` };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function vixSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const hist100 = Array.from({ length: 100 }, (_, i) => i + 1);
  const r30 = vixPercentile(30, hist100);
  checks.push(c("percentile-29th", "share of history strictly below", "latest 30 in 1..100", 29, r30.percentilePct, 0.001));
  checks.push(c("zone-30th-normal", "25 < p ≤ 75 ⇒ NORMAL", "29th percentile", 1, r30.zone === "NORMAL" ? 1 : 0, 0.001));

  checks.push(c("zone-24th-calm", "p ≤ 25 ⇒ CALM", "latest 25 in 1..100 → 24th", 1, vixPercentile(25, hist100).zone === "CALM" ? 1 : 0, 0.001));

  checks.push(c("zone-75-still-normal", "p ≤ 75 ⇒ NORMAL (the boundary)", "latest 76 → 75th", 1, vixPercentile(76, hist100).zone === "NORMAL" ? 1 : 0, 0.001));
  checks.push(c("zone-76th-elevated", "75 < p ≤ 90 ⇒ ELEVATED", "latest 77 → 76th", 1, vixPercentile(77, hist100).zone === "ELEVATED" ? 1 : 0, 0.001));

  checks.push(c("zone-90th-still-elevated", "p ≤ 90 ⇒ ELEVATED (the boundary)", "latest 91 → 90th", 1, vixPercentile(91, hist100).zone === "ELEVATED" ? 1 : 0, 0.001));
  checks.push(c("zone-91st-panic", "p > 90 ⇒ PANIC", "latest 92 → 91st", 1, vixPercentile(92, hist100).zone === "PANIC" ? 1 : 0, 0.001));

  checks.push(c("ties-strictly-below", "strictly below, ties excluded", "latest 100 in 1..100", 99, vixPercentile(100, hist100).percentilePct, 0.001));

  const rThin = vixPercentile(15, [10, 12, 14, 16, 18]);
  checks.push(c("thin-history-null", "< 20 obs ⇒ percentile null", "5 observations", null, rThin.percentilePct));
  checks.push(c("thin-history-note", "the note names the count", "5 observations", 1, rThin.note.includes("5 stored") ? 1 : 0, 0.001));

  checks.push(c("invalid-latest-null", "level ≤ 0 ⇒ null", "latest 0", null, vixPercentile(0, hist100).percentilePct));

  const rJunk = vixPercentile(50, [...hist100.slice(0, 30), Number.NaN, 0, -3]);
  checks.push(c("junk-history-dropped", "non-finite/≤0 history dropped — 50 sits ABOVE all 30 valid", "30 valid of 33", 100, rJunk.percentilePct, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
