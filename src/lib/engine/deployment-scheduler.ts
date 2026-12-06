export type DeployBias = "BASE" | "FEAR_SPREAD" | "FROTH_SLOW";

export interface DeployTranche {

  n: number;

  weekOffset: number;

  pctOfAmount: number;
  rationale: string;
}

export interface DeployPlan {
  usable: boolean;
  reason: string | null;
  bias: DeployBias;
  trancheCount: number;
  tranches: DeployTranche[];
  policyNote: string;
}

export function deployBias(input: {
  vixZone?: string | null;
  breadthZone?: string | null;
  regimeTiltPct?: number | null;
}): DeployBias {
  const vix = input.vixZone ?? null;
  const breadth = input.breadthZone ?? null;
  const fear = (vix === "PANIC" || vix === "ELEVATED" || breadth === "FROZEN" || breadth === "WEAK");
  const froth = (vix === "CALM" || breadth === "EUPHORIC" || breadth === "BROAD") && !fear;
  if (fear) return "FEAR_SPREAD";
  if (froth) return "FROTH_SLOW";
  return "BASE";
}

export function buildDeployPlan(input: {
  amountRupees: number;
  vixZone?: string | null;
  breadthZone?: string | null;
  regimeTiltPct?: number | null;
}): DeployPlan {
  const { amountRupees } = input;
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) {
    return {
      usable: false,
      reason: "no positive amount to deploy — the plan abstains",
      bias: "BASE",
      trancheCount: 0,
      tranches: [],
      policyNote: "",
    };
  }
  const bias = deployBias(input);
  const tilt = typeof input.regimeTiltPct === "number" && Number.isFinite(input.regimeTiltPct)
    ? Math.max(-3, Math.min(3, input.regimeTiltPct))
    : 0;
  const trancheCount = bias === "FEAR_SPREAD" ? 8 : bias === "FROTH_SLOW" ? 6 : 4;

  const slope = (tilt / 3) * 15;
  const flat = 100 / trancheCount;
  const raw = Array.from({ length: trancheCount }, (_, i) => {
    const t = i / (trancheCount - 1);
    return flat + slope * (0.5 - t);
  });

  const sum = raw.reduce((a, b) => a + b, 0);
  const pcts = raw.map((v) => (v / sum) * 100);
  const dust = 100 - pcts.reduce((a, b) => a + b, 0);
  pcts[pcts.length - 1] += dust;
  const tranches: DeployTranche[] = pcts.map((pct, i) => ({
    n: i + 1,
    weekOffset: i,
    pctOfAmount: Math.round(pct * 10) / 10,
    rationale:
      i === 0
        ? "the opening tranche"
        : `tranche ${i + 1} of ${trancheCount} — equal weekly calendar, sizes ${tilt > 0.5 ? "front-loaded (bullish tilt)" : tilt < -0.5 ? "back-loaded (bearish tilt)" : "flat (no regime tilt)"}`,
  }));
  const policyNote =
    bias === "FEAR_SPREAD"
      ? "FEAR-SPREAD policy: elevated VIX or frozen/weak breadth → 8 weekly tranches. Staggered entry over panic months reduces entry-price variance without changing the expected value — the months it feels worst are the months it works best. ADVISORY-ONLY: a plan preview, never a signal."
      : bias === "FROTH_SLOW"
        ? "FROTH-SLOW policy: calm VIX with broad/euphoric breadth → 6 weekly tranches. Entering a hot tape slower than neutral, never faster. ADVISORY-ONLY: a plan preview, never a signal."
        : "NEUTRAL policy: no fear or froth extreme → 4 weekly tranches of ~25%. ADVISORY-ONLY: a plan preview, never a signal.";
  return { usable: true, reason: null, bias, trancheCount, tranches, policyNote };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function deploySelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("bias-base", "no extremes", "no VIX, no breadth", 1, deployBias({}) === "BASE" ? 1 : 0, 0.001));
  checks.push(c("bias-base-normal", "NORMAL VIX + NEUTRAL breadth", "both mid-range", 1, deployBias({ vixZone: "NORMAL", breadthZone: "NEUTRAL" }) === "BASE" ? 1 : 0, 0.001));
  checks.push(c("bias-fear-vix-panic", "VIX PANIC", "panic", 1, deployBias({ vixZone: "PANIC" }) === "FEAR_SPREAD" ? 1 : 0, 0.001));
  checks.push(c("bias-fear-breadth-frozen", "breadth FROZEN", "frozen", 1, deployBias({ breadthZone: "FROZEN" }) === "FEAR_SPREAD" ? 1 : 0, 0.001));
  checks.push(c("bias-froth", "VIX CALM + breadth EUPHORIC", "both froth", 1, deployBias({ vixZone: "CALM", breadthZone: "EUPHORIC" }) === "FROTH_SLOW" ? 1 : 0, 0.001));
  checks.push(c("bias-fear-beats-froth", "mixed inputs → fear wins (the conservative fold)", "PANIC + EUPHORIC", 1, deployBias({ vixZone: "PANIC", breadthZone: "EUPHORIC" }) === "FEAR_SPREAD" ? 1 : 0, 0.001));

  const base = buildDeployPlan({ amountRupees: 100000 });
  checks.push(c("base-count", "BASE → 4 tranches", "neutral", 4, base.trancheCount, 0.001));
  checks.push(c("base-flat-25", "no tilt ⇒ flat shares", "4 × 25", 25, base.tranches[0].pctOfAmount, 0.001));
  checks.push(c("base-sums-100", "tranches always sum to 100", "4 tranches", 100, Math.round(base.tranches.reduce((s, t) => s + t.pctOfAmount, 0)), 0.05));
  checks.push(c("base-weeks", "weekly cadence", "weeks 0,1,2,3", 1, base.tranches.every((t, i) => t.weekOffset === i) ? 1 : 0, 0.001));

  const fear = buildDeployPlan({ amountRupees: 100000, vixZone: "PANIC" });
  checks.push(c("fear-count", "FEAR_SPREAD → 8 tranches", "panic VIX", 8, fear.trancheCount, 0.001));
  checks.push(c("fear-sums-100", "8 tranches sum to 100", "8 × ~12.5", 100, Math.round(fear.tranches.reduce((s, t) => s + t.pctOfAmount, 0)), 0.05));

  const froth = buildDeployPlan({ amountRupees: 50000, vixZone: "CALM", breadthZone: "BROAD" });
  checks.push(c("froth-count", "FROTH_SLOW → 6 tranches", "calm + broad", 6, froth.trancheCount, 0.001));

  const bull = buildDeployPlan({ amountRupees: 100000, regimeTiltPct: 3 });
  checks.push(c("bull-frontloads", "+3 tilt ⇒ first > last", "slope +15pp across", 1, bull.tranches[0].pctOfAmount > bull.tranches[bull.tranches.length - 1].pctOfAmount ? 1 : 0, 0.001));

  checks.push(c("bull-first-32.5", "flat 25 + slope/2", "+3 tilt", 32.5, bull.tranches[0].pctOfAmount, 0.05));
  checks.push(c("bull-last-17.5", "flat 25 − slope/2", "+3 tilt", 17.5, bull.tranches[bull.tranches.length - 1].pctOfAmount, 0.05));
  checks.push(c("bull-sums-100", "slope never changes the sum", "4 tranches", 100, Math.round(bull.tranches.reduce((s, t) => s + t.pctOfAmount, 0)), 0.05));

  const clamped = buildDeployPlan({ amountRupees: 100000, regimeTiltPct: 99 });
  checks.push(c("tilt-clamped", "tilt clamped to ±3", "+99 input", 32.5, clamped.tranches[0].pctOfAmount, 0.05));

  checks.push(c("no-amount-unusable", "amount ≤ 0 ⇒ unusable with reason", "0", 0, buildDeployPlan({ amountRupees: 0 }).usable ? 1 : 0, 0.001));

  checks.push(c("advisory-label", "the policy note says ADVISORY-ONLY", "every usable plan", 1, base.policyNote.includes("ADVISORY-ONLY") && fear.policyNote.includes("ADVISORY-ONLY") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
