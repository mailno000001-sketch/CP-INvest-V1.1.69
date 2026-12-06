export type BreadthZone = "FROZEN" | "WEAK" | "NEUTRAL" | "BROAD" | "EUPHORIC";

export interface BreadthTickerFacts {
  ticker: string;

  advancing: boolean;

  above50Dma: boolean | null;

  above200Dma: boolean | null;
  at52wHigh: boolean;
  at52wLow: boolean;
}

export interface BreadthAtlas {
  universeCount: number;
  advancing: number;
  declining: number;
  advDeclRatio: number;
  pctAbove50Dma: number | null;
  pctAbove200Dma: number | null;
  newHighs52w: number;
  newLows52w: number;

  compositePct: number | null;
  zone: BreadthZone;

  legsUsed: number;
}

export function buildBreadthAtlas(facts: readonly BreadthTickerFacts[]): BreadthAtlas {
  const universeCount = facts.length;
  if (universeCount === 0) {
    return {
      universeCount: 0,
      advancing: 0,
      declining: 0,
      advDeclRatio: 0,
      pctAbove50Dma: null,
      pctAbove200Dma: null,
      newHighs52w: 0,
      newLows52w: 0,
      compositePct: null,
      zone: "NEUTRAL",
      legsUsed: 0,
    };
  }
  const advancing = facts.filter((f) => f.advancing).length;
  const declining = universeCount - advancing;

  const advDeclRatio = declining === 0 ? advancing : advancing / declining;
  const with50 = facts.filter((f) => f.above50Dma !== null);
  const with200 = facts.filter((f) => f.above200Dma !== null);
  const pctAbove50Dma = with50.length ? (with50.filter((f) => f.above50Dma).length / with50.length) * 100 : null;
  const pctAbove200Dma = with200.length ? (with200.filter((f) => f.above200Dma).length / with200.length) * 100 : null;
  const newHighs52w = facts.filter((f) => f.at52wHigh).length;
  const newLows52w = facts.filter((f) => f.at52wLow).length;
  const netHighs = Math.max(0, Math.min(1, (newHighs52w - newLows52w) / universeCount));

  const legs: number[] = [];
  legs.push(Math.max(0, Math.min(1, advancing / universeCount)) * 100);
  if (pctAbove50Dma !== null) legs.push(pctAbove50Dma);
  if (pctAbove200Dma !== null) legs.push(pctAbove200Dma);
  legs.push(netHighs * 100);
  const compositePct = legs.length ? Math.round(legs.reduce((a, b) => a + b, 0) / legs.length) : null;
  const zone: BreadthZone = compositePct === null ? "NEUTRAL" : breadthZoneFor(compositePct);
  return {
    universeCount,
    advancing,
    declining,
    advDeclRatio: Math.round(advDeclRatio * 100) / 100,
    pctAbove50Dma: pctAbove50Dma !== null ? Math.round(pctAbove50Dma * 10) / 10 : null,
    pctAbove200Dma: pctAbove200Dma !== null ? Math.round(pctAbove200Dma * 10) / 10 : null,
    newHighs52w,
    newLows52w,
    compositePct,
    zone,
    legsUsed: legs.length,
  };
}

export function breadthZoneFor(compositePct: number): BreadthZone {
  if (compositePct < 25) return "FROZEN";
  if (compositePct < 40) return "WEAK";
  if (compositePct < 60) return "NEUTRAL";
  if (compositePct < 80) return "BROAD";
  return "EUPHORIC";
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function breadthSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const facts = [
    { ticker: "A", advancing: true, above50Dma: true, above200Dma: true, at52wHigh: true, at52wLow: false },
    { ticker: "B", advancing: true, above50Dma: false, above200Dma: true, at52wHigh: false, at52wLow: false },
    { ticker: "C", advancing: true, above50Dma: null, above200Dma: true, at52wHigh: false, at52wLow: false },
    { ticker: "D", advancing: false, above50Dma: false, above200Dma: false, at52wHigh: false, at52wLow: true },
    { ticker: "E", advancing: false, above50Dma: true, above200Dma: false, at52wHigh: false, at52wLow: false },
  ];
  const a = buildBreadthAtlas(facts);
  checks.push(c("counts", "advancing/declining over the universe", "3 up, 2 down of 5", 1, a.advancing === 3 && a.declining === 2 ? 1 : 0, 0.001));
  checks.push(c("adv-decl-ratio", "adv ÷ dec", "3 ÷ 2", 1.5, a.advDeclRatio, 0.001));
  checks.push(c("pct-above-50", "above50 count ÷ with-leg count", "2 of 4 (C has no leg)", 50, a.pctAbove50Dma, 0.001));
  checks.push(c("pct-above-200", "above200 count ÷ with-leg count", "3 of 5", 60, a.pctAbove200Dma, 0.001));
  checks.push(c("new-highs-lows", "at/within 2% of the stored extreme", "1 high, 1 low", 1, a.newHighs52w === 1 && a.newLows52w === 1 ? 1 : 0, 0.001));

  checks.push(c("composite-43", "plain average of the available legs, rounded", "hand: (60+50+60+0)/4 = 42.5 → 43", 43, a.compositePct, 0.001));
  checks.push(c("zone-neutral-43", "the WEAK band is [25,40) — the rounded 43 composite lands NEUTRAL", "43 → NEUTRAL", 1, a.zone === "NEUTRAL" ? 1 : 0, 0.001));
  checks.push(c("legs-used", "every available leg counted once", "4 legs", 4, a.legsUsed, 0.001));

  const no50 = buildBreadthAtlas(facts.map((f) => ({ ...f, above50Dma: null })));
  checks.push(c("missing-50-leg-drops-out", "a missing DMA leg leaves the average, never counts 0", "no 50-DMA anywhere", null, no50.pctAbove50Dma));

  checks.push(c("composite-recomputes", "(60+60+0)/3 = 40", "3 legs", 40, no50.compositePct, 0.001));

  const empty = buildBreadthAtlas([]);
  checks.push(c("empty-universe", "no facts ⇒ zeros, composite null, NEUTRAL placeholder", "empty cross-section", 1, empty.compositePct === null && empty.universeCount === 0 ? 1 : 0, 0.001));

  checks.push(c("zone-24-frozen", "< 25", "24", 1, breadthZoneFor(24) === "FROZEN" ? 1 : 0, 0.001));
  checks.push(c("zone-25-weak", "25 ≤ x < 40", "25", 1, breadthZoneFor(25) === "WEAK" ? 1 : 0, 0.001));
  checks.push(c("zone-40-weak", "40 < x < 60 (WEAK band is [25,40) — 40 belongs to NEUTRAL)", "40", 1, breadthZoneFor(40) === "NEUTRAL" ? 1 : 0, 0.001));
  checks.push(c("zone-59-neutral", "< 60", "59", 1, breadthZoneFor(59) === "NEUTRAL" ? 1 : 0, 0.001));
  checks.push(c("zone-60-broad", "60 ≤ x < 80", "60", 1, breadthZoneFor(60) === "BROAD" ? 1 : 0, 0.001));
  checks.push(c("zone-80-euphoric", "≥ 80", "80", 1, breadthZoneFor(80) === "EUPHORIC" ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
