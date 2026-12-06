import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { MarginOfSafetyConfig } from "./config";
import { tally, numericRule, fmtPct } from "./helpers";

export interface MosFacts {
  mosBasePct: number | null;
  mosConservativePct: number | null;
  mosRefused: boolean;
}

export function marginOfSafetyRules(f: RuleFacts, mos: MosFacts | undefined, c: MarginOfSafetyConfig): RuleResult[] {
  const engine = "Margin of Safety";
  const L = f.latestLabel;
  const base = mos?.mosBasePct ?? null;
  const cons = mos?.mosConservativePct ?? null;
  const refused = mos?.mosRefused ?? false;

  return [
    numericRule({
      ruleId: "MS-1",
      ruleName: "Margin of safety vs base-case intrinsic value",
      engine,
      formula: "(Base-case DCF value − price) ÷ value ≥ threshold",
      inputs: [
        `Base-case intrinsic value: ${base !== null ? "computed (multi-method DCF — see Margin of Safety panel)" : refused ? "REFUSED — valuation engine declined to produce a number" : "unavailable"}`,
        `Price: ${f.price !== null ? `₹${f.price.toFixed(1)}` : "unavailable"}`,
      ],
      bound: "min",
      threshold: c.minMosBasePct,
      actualValue: base,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`,
      reasonPass: (v) => `The conservative price paid leaves a ${v.toFixed(0)}% cushion to base-case intrinsic value.`,
      reasonFail: (v) => `Only ${v.toFixed(0)}% cushion to base-case value — the price already assumes the base case works out.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MS-2",
      ruleName: "Margin of safety vs conservative intrinsic value",
      engine,
      formula: "(Conservative/bear DCF value − price) ÷ value ≥ threshold",
      inputs: [
        `Conservative intrinsic value: ${cons !== null ? "computed (bear-case DCF)" : refused ? "REFUSED — valuation engine declined" : "unavailable"}`,
      ],
      bound: "min",
      threshold: c.minMosConservativePct,
      actualValue: cons,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`,
      reasonPass: (v) => `Even the bear case leaves a ${v.toFixed(0)}% cushion — the downside is protected by arithmetic, not hope.`,
      reasonFail: (v) => `The bear case value is ${Math.abs(v).toFixed(0)}% ${v >= 0 ? "above" : "below"} price — there is no margin if assumptions slip.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MS-3",
      ruleName: "Earnings yield vs the bond alternative (the app's 1.5× anchor on the classic 1.0× line)",
      engine,
      formula: `Earnings yield (E/P) ≥ ${c.minEarningsYieldMultipleOfGsec} × G-sec yield (${c.gsecYieldPct}%)`,
      inputs: [`P/E ${L}: ${f.pe !== null ? f.pe.toFixed(1) + "×" : "unavailable"}`, `Earnings yield: ${f.earningsYieldPct !== null ? fmtPct(f.earningsYieldPct) : "unavailable"}`],
      bound: "min",
      threshold: c.minEarningsYieldMultipleOfGsec * c.gsecYieldPct,
      actualValue: f.earningsYieldPct,
      format: fmtPct,
      reasonPass: (v) => `Earnings yield ${v.toFixed(1)}% beats the bond-alternative floor (the bond-alternative test is E/P ≥ the high-grade bond rate; the ${c.minEarningsYieldMultipleOfGsec}× multiple is this terminal's stricter anchor) — equity is being paid for the risk taken.`,
      reasonFail: (v) => `Earnings yield ${v.toFixed(1)}% is below the bond-alternative floor — a risk-free bond pays more; you are paying for a story, not earnings.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MS-4",
      ruleName: "Not expensive vs own history",
      engine,
      formula: "Current P/E vs own 5Y median premium ≤ threshold",
      inputs: [
        `Current P/E: ${f.pe !== null ? f.pe.toFixed(1) + "×" : "unavailable"}`,
        `5Y median P/E: ${f.medianHistPe5y !== null ? f.medianHistPe5y.toFixed(1) + "×" : "unavailable"}`,
      ],
      bound: "max",
      threshold: c.maxPeVs5yPremiumPct,
      actualValue: f.peVs5yPct,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`,
      reasonPass: (v) => `P/E is ${v >= 0 ? "at a " + v.toFixed(0) + "% premium" : Math.abs(v).toFixed(0) + "% below"} its own 5Y median — you are not paying peak-multiple risk.`,
      reasonFail: (v) => `P/E is ${v.toFixed(0)}% ABOVE its own 5Y median — buying here embeds a de-rating risk on top of business risk.`,
      dataPeriod: `${f.periodLabel} (multiples at FY-end)`,
    }),
  ];
}

export function marginOfSafetyGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "WIDE";
    if (counts.failed <= 2) return "ADEQUATE";
    return "NONE";
  })();
  const verdictKind =
    verdict === "WIDE" ? "good" : verdict === "ADEQUATE" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "margin-of-safety",
    engine: "Margin of Safety",
    title: "Margin of Safety",
    methodology:
      "Price discipline as rules: base and conservative DCF upside, the bond-alternative test (earnings yield vs the long G-sec), and the own-history multiple test. When the valuation engine refuses to produce a number (negative equity, methods disagreeing too violently), these rules read DATA UNAVAILABLE — a missing margin of safety is never treated as a pass.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "WIDE"
        ? `All ${evaluable} price-discipline tests pass — the entry price carries a demonstrable cushion.`
        : verdict === "ADEQUATE"
          ? `${counts.failed} of ${evaluable} price-discipline tests fail — price is defensible but not obviously cheap.`
          : verdict === "NONE"
            ? `${counts.failed} of ${evaluable} price-discipline tests fail — the price, not the business, is the risk.`
            : "Valuation could not be established (refused by the valuation engine) — no margin of safety can be claimed.",
    rules,
    counts,
  };
}
