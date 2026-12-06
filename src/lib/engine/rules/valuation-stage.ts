import type { ValuationStageAssessment, ValuationStageEvidence } from "../types";
import type { RuleFacts } from "./facts";
import type { ValuationStageConfig } from "./config";

export interface ValuationStageInputs {
  facts: RuleFacts;
  mosBasePct: number | null;
  mosConservativePct: number | null;
  mosRefused: boolean;
  reverseDcfRequiredGrowthPct: number | null;
  reverseDcfDeliveredGrowthPct: number | null;
}

function bandVote(
  value: number | null,
  bands: { p2: number; p1: number; m1: number; m2: number },
  direction: "highIsCheap" | "lowIsCheap"
): number | null {
  if (value === null || Number.isNaN(value)) return null;
  const cheap = direction === "highIsCheap" ? value : -value;
  const { p2, p1, m1, m2 } = bands;

  if (cheap >= p2) return 2;
  if (cheap >= p1) return 1;
  if (cheap > m1) return 0;
  if (cheap > m2) return -1;
  return -2;
}

export function assessValuationStage(
  input: ValuationStageInputs,
  c: ValuationStageConfig
): ValuationStageAssessment {
  const f = input.facts;
  const evidence: ValuationStageEvidence[] = [];

  const peVote = f.pe !== null && f.pe > 0
    ? bandVote(f.pe, { p2: -15, p1: -20, m1: -25, m2: -35 }, "lowIsCheap")
    : null;
  evidence.push({
    method: "Trailing P/E",
    verdict: f.pe !== null && f.pe > 0 ? `${f.pe.toFixed(1)}×` : "not computable",
    vote: peVote,
    note:
      peVote === null
        ? "P/E not computable (losses or missing market data) — abstains."
        : peVote > 0
          ? "P/E below the neutral band."
          : peVote === 0
            ? "P/E in the neutral band (≈20–25×)."
            : "P/E above the neutral band.",
  });

  const evVote = f.evEbitda !== null && f.evEbitda > 0
    ? bandVote(f.evEbitda, { p2: -8, p1: -12, m1: -15, m2: -20 }, "lowIsCheap")
    : null;
  evidence.push({
    method: "EV/EBITDA",
    verdict: f.evEbitda !== null && f.evEbitda > 0 ? `${f.evEbitda.toFixed(1)}×` : "not applicable (lender)",
    vote: evVote,
    note:
      evVote === null
        ? f.financial
          ? "EBITDA-based multiples are not meaningful for lenders — abstains by design."
          : "EV/EBITDA not computable — abstains."
        : "Enterprise-level multiple vs the neutral band (≈12–15×).",
  });

  const fcfVote = f.fcfYieldPct !== null
    ? bandVote(f.fcfYieldPct, { p2: 6, p1: 4, m1: 3, m2: 1.5 }, "highIsCheap")
    : null;
  evidence.push({
    method: "P/FCF & FCF yield",
    verdict: f.fcfYieldPct !== null ? `${f.fcfYieldPct.toFixed(1)}% FCF yield` : "not applicable (lender)",
    vote: fcfVote,
    note:
      fcfVote === null
        ? "FCF yield not applicable/available — abstains."
        : "What an owner of the whole business would earn in free cash at this price.",
  });

  const peVs5y = f.peVs5yPct;
  const histVote = peVs5y !== null
    ? bandVote(peVs5y, { p2: -20, p1: -5, m1: 10, m2: 25 }, "lowIsCheap")
    : null;
  evidence.push({
    method: "vs own 5Y median multiple",
    verdict: peVs5y !== null ? `${peVs5y >= 0 ? "+" : ""}${peVs5y.toFixed(0)}% vs own history` : "not computable",
    vote: histVote,
    note:
      histVote === null
        ? "No 5Y multiple history on record — abstains."
        : peVs5y !== null && peVs5y < 0
          ? "Trading BELOW its own 5-year median multiple."
          : "Trading above its own 5-year median multiple.",
  });

  const peVsSector =
    f.pe !== null && f.sectorMedianPe !== null && f.sectorMedianPe > 0
      ? ((f.pe - f.sectorMedianPe) / f.sectorMedianPe) * 100
      : null;
  const peerVote = peVsSector !== null
    ? bandVote(peVsSector, { p2: -25, p1: -10, m1: 10, m2: 30 }, "lowIsCheap")
    : null;
  evidence.push({
    method: "vs sector median",
    verdict: peVsSector !== null ? `${peVsSector >= 0 ? "+" : ""}${peVsSector.toFixed(0)}% vs sector median` : "not computable",
    vote: peerVote,
    note:
      peerVote === null
        ? "Not enough sector peers with a computable multiple — abstains rather than guess."
        : "Same formula for every peer (see peer table).",
  });

  const dcfBaseVote = input.mosBasePct !== null
    ? bandVote(input.mosBasePct, { p2: 30, p1: 15, m1: 0, m2: -15 }, "highIsCheap")
    : null;
  evidence.push({
    method: "DCF margin of safety (base)",
    verdict: input.mosBasePct !== null
      ? `${input.mosBasePct >= 0 ? "+" : ""}${input.mosBasePct.toFixed(0)}%`
      : input.mosRefused
        ? "valuation refused"
        : "not computable",
    vote: input.mosRefused ? null : dcfBaseVote,
    note:
      input.mosRefused
        ? "The valuation engine REFUSED to produce a base-case value (methods disagreed too violently or equity is non-positive) — abstains honestly."
        : "Base-case DCF value vs price (multi-method; assumptions documented in the MoS panel).",
  });

  const dcfConsVote = input.mosConservativePct !== null
    ? bandVote(input.mosConservativePct, { p2: 15, p1: 5, m1: 0, m2: -10 }, "highIsCheap")
    : null;
  evidence.push({
    method: "DCF margin of safety (conservative)",
    verdict: input.mosConservativePct !== null
      ? `${input.mosConservativePct >= 0 ? "+" : ""}${input.mosConservativePct.toFixed(0)}%`
      : input.mosRefused
        ? "valuation refused"
        : "not computable",
    vote: input.mosRefused ? null : dcfConsVote,
    note: input.mosRefused
      ? "Conservative case also refused — no number is invented."
      : "Bear-case DCF value vs price — the downside view of the margin.",
  });

  const rdcfGap =
    input.reverseDcfRequiredGrowthPct !== null && input.reverseDcfDeliveredGrowthPct !== null
      ? input.reverseDcfDeliveredGrowthPct - input.reverseDcfRequiredGrowthPct
      : null;
  const rdcfVote = rdcfGap !== null
    ? bandVote(rdcfGap, { p2: 5, p1: 0, m1: -5, m2: -15 }, "highIsCheap")
    : null;
  evidence.push({
    method: "Reverse DCF (implied vs delivered growth)",
    verdict:
      input.reverseDcfRequiredGrowthPct !== null && input.reverseDcfDeliveredGrowthPct !== null
        ? `price assumes ${input.reverseDcfRequiredGrowthPct.toFixed(1)}%/yr vs ${input.reverseDcfDeliveredGrowthPct.toFixed(1)}%/yr delivered`
        : "not computable",
    vote: rdcfVote,
    note:
      rdcfVote === null
        ? "Reverse DCF not computable — abstains."
        : rdcfGap !== null && rdcfGap >= 0
          ? "The price assumes LESS growth than the company delivered over the decade."
          : "The price assumes MORE growth than the company ever delivered.",
  });

  const fwdPeVote = f.forwardPe !== null && f.forwardPe > 0
    ? bandVote(f.forwardPe, { p2: -12, p1: -18, m1: -22, m2: -30 }, "lowIsCheap")
    : null;
  evidence.push({
    method: "Forward P/E (analyst consensus)",
    verdict: f.forwardPe !== null && f.forwardPe > 0 ? `${f.forwardPe.toFixed(1)}×` : "no consensus coverage",
    vote: fwdPeVote,
    note:
      fwdPeVote === null
        ? "No stored analyst-consensus EPS for next FY (or consensus expects losses) — abstains rather than guess."
        : f.pe !== null && f.forwardPe !== null && f.forwardPe < f.pe
          ? "Price vs NEXT-year consensus EPS (expected earnings growth is priced in — cheaper than the trailing multiple)."
          : "Price vs NEXT-year consensus EPS — the forward multiple is richer than the trailing one (consensus sees earnings dipping).",
  });

  const votes = evidence.map((e) => e.vote).filter((v): v is number => v !== null);
  const methodsAvailable = votes.length;
  const netVote = votes.length ? votes.reduce((s, v) => s + v, 0) : null;
  const maxVote = votes.length ? votes.reduce((s, v) => s + Math.abs(v), 0) : 0;
  const stage = (() => {
    if (methodsAvailable < c.minMethodsForVerdict || netVote === null) return "CANNOT ASSESS" as const;
    if (netVote >= c.cheapNetVote) return "CHEAP" as const;
    if (netVote >= c.reasonableNetVote) return "REASONABLE" as const;
    if (netVote >= c.fullyValuedNetVote) return "FULLY VALUED" as const;
    if (netVote >= c.expensiveNetVote) return "EXPENSIVE" as const;
    return "EXTREMELY EXPENSIVE" as const;
  })();
  const maxPositive = votes.length ? Math.max(...votes) : 0;
  const minNegative = votes.length ? Math.min(...votes) : 0;

  const disagreement =
    maxPositive >= 2 && minNegative <= -2 && maxPositive - minNegative >= c.disagreementSpread;

  const why = (() => {
    if (stage === "CANNOT ASSESS" || netVote === null)
      return `Only ${methodsAvailable} valuation method(s) could vote (minimum ${c.minMethodsForVerdict}) — the engine refuses to call a stage rather than lean on a single number.`;
    const nv = netVote;
    const dir = nv > 0 ? "cheapness" : "expensiveness";
    return `Net evidence vote ${nv >= 0 ? "+" : ""}${nv} of a possible ±${maxVote} across ${methodsAvailable} methods — the weight of evidence points to ${dir}. Stage boundaries are version-controlled: CHEAP ≥ ${c.cheapNetVote}, REASONABLE ≥ ${c.reasonableNetVote}, FULLY VALUED ≥ ${c.fullyValuedNetVote}, EXPENSIVE ≥ ${c.expensiveNetVote}, below that EXTREMELY EXPENSIVE.`;
  })();

  return {
    stage,
    netVote,
    maxVote,
    methodsAvailable,
    methodsTotal: evidence.length,
    disagreement,
    disagreementWhy: disagreement
      ? `Methods disagree strongly: at least one votes +2 (cheap) and one −2 (expensive), spread ${maxPositive - minNegative} ≥ ${c.disagreementSpread}. Treat the stage as fragile — the truth may be regime-dependent (e.g. multiple-based methods vs DCF).`
      : "No strong two-sided disagreement among the voting methods.",
    evidence,
    why,
    ladder: `Stage = f(net vote): CHEAP ≥ ${c.cheapNetVote} · REASONABLE ≥ ${c.reasonableNetVote} · FULLY VALUED ≥ ${c.fullyValuedNetVote} · EXPENSIVE ≥ ${c.expensiveNetVote} · EXTREMELY EXPENSIVE below · CANNOT ASSESS if < ${c.minMethodsForVerdict} methods vote. Never P/E alone.`,
  };
}
