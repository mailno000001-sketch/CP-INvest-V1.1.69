import type {
  StockDetail,
  ComparisonResult,
  ComparisonMetricRow,
} from "./types";
import { fmtPct, fmtX } from "../format";

import { median } from "./math";

export function buildComparison(details: StockDetail[]): ComparisonResult {
  const companies = details.map((d) => ({
    id: d.profile.id,
    ticker: d.profile.ticker,
    name: d.profile.name,
    sector: d.profile.sector,
    companyType: d.profile.companyType,
  }));

  const f = (i: number, get: (d: StockDetail) => number | string | null): (number | string | null)[] =>
    details.map((d) => get(d));

  const rows: ComparisonMetricRow[] = [
    { key: "revenue-cagr-10y", metric: "Revenue CAGR 10Y", better: "high", values: f(0, (d) => d.growth.revenueCagr10y ?? null), note: "Geometric; null for loss-affected endpoints." },
    { key: "revenue-cagr-5y", metric: "Revenue CAGR 5Y", better: "high", values: f(0, (d) => d.growth.revenueCagr5y ?? null) },
    { key: "eps-cagr-10y", metric: "EPS CAGR 10Y", better: "high", values: f(0, (d) => d.growth.epsCagr10y ?? null) },
    {
      key: "roce",
      metric: "ROCE (latest)",
      better: "high",
      values: f(0, (d) => (d.profile.companyType === "financial" ? d.computed[d.computed.length - 1]?.roePct ?? null : d.computed[d.computed.length - 1]?.rocePct ?? null)),
      note: "Lenders show ROE (the lender lens) in the ROCE row.",
    },
    {
      key: "roic",
      metric: "ROIC (latest)",
      better: "high",
      values: f(0, (d) => d.computed[d.computed.length - 1]?.roicPct ?? null),
      note: "After-tax, cash-adjusted capital; not meaningful for lenders.",
    },
    { key: "fcf", metric: "FCF (latest, ₹ cr)", better: "high", values: f(0, (d) => (d.profile.companyType === "financial" ? null : d.growth.latestFcf ?? null)), note: "CFO − capex; n/a for lenders." },
    { key: "cfo-pat", metric: "CFO/PAT (5Y avg)", better: "high", values: f(0, (d) => avgOrNull(d.computed.slice(-5).map((c) => c.cfoToPat ?? null))) },
    { key: "de", metric: "Debt/Equity (latest)", better: "low", values: f(0, (d) => d.computed[d.computed.length - 1]?.debtToEquity ?? null), note: "Not meaningful for lenders (leverage is the model)." },
    {
      key: "nd-ebitda",
      metric: "Net debt/EBITDA",
      better: "low",
      values: f(0, (d) => d.computed[d.computed.length - 1]?.netDebtToEbitda ?? null),
      note: "Not meaningful for lenders.",
    },
    { key: "ebitda-margin", metric: "EBITDA margin (latest)", better: "high", values: f(0, (d) => d.computed[d.computed.length - 1]?.ebitdaMarginPct ?? null) },
    { key: "promoter", metric: "Promoter holding", better: null, values: f(0, (d) => d.management.promoterHoldingLatest ?? null), note: "Null = professionally/institutionally owned." },
    { key: "pledge", metric: "Promoter pledge (%)", better: "low", values: f(0, (d) => d.management.pledgeLatest ?? null) },
    { key: "pe", metric: "P/E (current)", better: "low", values: f(0, (d) => d.relativeValuation?.currentPe ?? null), note: "Cyclicals on normalised earnings." },
    { key: "pe-vs-history", metric: "P/E vs own 5Y median", better: "low", values: f(0, (d) => d.relativeValuation?.peVs5yPct ?? d.relativeValuation?.pbVs5yPct ?? null), note: "Negative = cheaper than its own history. Lenders show P/B vs history." },
    { key: "fcf-yield", metric: "FCF yield", better: "high", values: f(0, (d) => d.relativeValuation?.fcfYieldPct ?? null), note: "n/a for lenders." },
    { key: "mos", metric: "Margin of safety (base DCF)", better: "high", values: f(0, (d) => d.marginOfSafety?.mosBasePct ?? null) },
    { key: "saurabh-mukherjea", metric: "Saurabh Mukherjea", better: null, values: f(0, (d) => `${d.coffeeCan.yearsPassed}/${d.coffeeCan.yearsTested} · ${d.coffeeCan.status}`) },
    { key: "ii", metric: "Defensive Strength score", better: "high", values: f(0, (d) => d.intelligentInvestor.total) },
    { key: "compounder", metric: "Compounder score", better: "high", values: f(0, (d) => d.compounder?.total ?? null) },
    { key: "flags", metric: "High-severity red flags", better: "low", values: f(0, (d) => d.redFlags.highCount) },
    { key: "classification", metric: "Classification", better: null, values: f(0, (d) => d.finalReport?.classification ?? "—") },
  ];

  const narrative: string[] = [];
  const notes: string[] = [
    "Cells show the same engine's output as each company's own dossier — nothing is recomputed differently here.",
    "Null (—) means data unavailable. It never silently passes a comparison.",
    "'Better' arrows are heuristics (higher ROCE good, higher D/E bad…); the narrative is where judgment lives.",
  ];

  const ranked = [...details]
    .map((d) => ({ d, c: d.compounder?.total ?? -1 }))
    .sort((a, b) => b.c - a.c);
  const leader = ranked[0];
  const runner = ranked[1];

  const headline = leader
    ? `${leader.d.profile.name} leads this comparison on the Compounder score (${leader.c}/100)${runner ? `, ahead of ${runner.d.profile.name} (${runner.c}/100)` : ""} — but read the narrative before deciding anything: strength of BUSINESS and attractiveness of PRICE are different questions.`
    : "No companies to compare.";

  if (leader) {

    const leaderRet = retOf(leader.d);
    const othersRet = ranked.slice(1).map((r) => retOf(r.d)).filter((x): x is number => x !== null);

    const medRet = othersRet.length ? median(othersRet) : null;
    narrative.push(
      `WHY ${leader.d.profile.name} leads on business strength: it compounds revenue at ${fmtPct(leader.d.growth.revenueCagr10y)} and EPS at ${fmtPct(leader.d.growth.epsCagr10y)} over 10 years, earns ${fmtPct(leaderRet)} on capital (vs ${medRet !== null ? fmtPct(medRet) : "—"} median of the rest), converts profit to cash at ${fmtX(avgOrNull(leader.d.computed.slice(-5).map((c) => c.cfoToPat ?? null)), 2)} CFO/PAT, and carries ${leader.d.redFlags.highCount} high-severity flag${leader.d.redFlags.highCount === 1 ? "" : "s"}. Its Saurabh Mukherjea status: ${leader.d.coffeeCan.status} (${leader.d.coffeeCan.yearsPassed}/${leader.d.coffeeCan.yearsTested} years).`
    );

    const cheapest = [...details]
      .filter((d) => d.marginOfSafety?.mosBasePct != null)
      .sort((a, b) => (b.marginOfSafety!.mosBasePct ?? 0) - (a.marginOfSafety!.mosBasePct ?? 0))[0];
    const safest = [...details]
      .filter((d) => d.computed[d.computed.length - 1]?.debtToEquity != null && d.profile.companyType !== "financial")
      .sort((a, b) => (a.computed[a.computed.length - 1]?.debtToEquity ?? 0) - (b.computed[b.computed.length - 1]?.debtToEquity ?? 0))[0];
    const fastest = [...details]
      .filter((d) => d.growth.revenueCagr10y != null)
      .sort((a, b) => (b.growth.revenueCagr10y ?? 0) - (a.growth.revenueCagr10y ?? 0))[0];

    if (cheapest && cheapest.profile.id !== leader.d.profile.id) {
      narrative.push(
        `But the BEST PRICE in this set is a different company: ${cheapest.profile.name}, with a base-case margin of safety of ${fmtPct(cheapest.marginOfSafety?.mosBasePct)} (vs ${fmtPct(leader.d.marginOfSafety?.mosBasePct)} for the leader). If ${cheapest.profile.name}'s quality pillars (compounder ${cheapest.compounder?.total ?? "—"} vs ${leader.c}) explain that discount, pay up for quality; if they don't, the discount is a warning. That is the judgment this comparison exists to frame — it deliberately does not make it for you.`
      );
    }
    if (fastest && fastest.profile.id !== leader.d.profile.id) {
      narrative.push(
        `Growth leader: ${fastest.profile.name} at ${fmtPct(fastest.growth.revenueCagr10y)} 10-year revenue CAGR (vs ${fmtPct(leader.d.growth.revenueCagr10y)} for the compounder leader) — check whether its return-on-capital row justifies that growth (growth without returns is consumption of capital, not compounding).`
      );
    }
    if (safest && safest.profile.id !== leader.d.profile.id) {
      narrative.push(
        `Balance-sheet anchor: ${safest.profile.name} runs the lowest D/E (${fmtX(safest.computed[safest.computed.length - 1]?.debtToEquity, 2)}) — the set's safest port in a downturn, at whatever growth cost its other rows show.`
      );
    }

    const flagged = details.filter((d) => d.redFlags.highCount > 0);
    if (flagged.length) {
      narrative.push(
        `Risk asymmetry: ${flagged.map((d) => `${d.profile.name} (${d.redFlags.highCount} high-severity flag${d.redFlags.highCount === 1 ? "" : "s"})`).join(", ")} carry the structural warnings in this set — compare them on the flag panel, not the price column, before treating them as 'cheaper alternatives'.`
      );
    }

    narrative.push(
      `Bottom line, stated carefully: on the evidence of the delivered decade, ${leader.d.profile.name} is the stronger BUSINESS in this comparison${runner ? `, with ${runner.d.profile.name} the closest challenger` : ""}. Whether it is the better INVESTMENT depends on the valuation rows — multiples versus each one's own history, margin of safety, and the reverse-DCF question of what growth each price already assumes. A stronger business bought at an unforgiving price regularly loses to a slightly weaker one bought with a margin of safety.`
    );
  }

  return { companies, rows, headline, narrative, notes };
}

function retOf(d: StockDetail): number | null {
  const last = d.computed[d.computed.length - 1];
  return d.profile.companyType === "financial" ? last?.roePct ?? null : last?.rocePct ?? null;
}

function avgOrNull(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => x !== null && x !== undefined);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}
