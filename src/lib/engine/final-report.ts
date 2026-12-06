import type {
  CompanyProfile,
  YearlyFinancials,
  StockDetail,
  FinalReport,
  Classification,
  RedFlagReport,
  ScoreResult,
  CoffeeCanResult,
  MarginOfSafetyAssessment,
  RelativeValuation,
  ValuationStage,
  HardGateReport,
  RuleReportSummary,
  RuleSummaryLine,
  RankerResult,
} from "./types";
import { bandScore, inverseBandScore, safeDiv } from "./math";
import { fieldCagr, debtToEquity, interestCoverage } from "./metrics";
import { defensiveVerdictOf } from "./ii-score";

function pct(x: number | null | undefined): string {
  return x === null || x === undefined ? "—" : `${x.toFixed(1)}%`;
}

function financialQualityScore(
  profile: CompanyProfile,
  fys: YearlyFinancials[]
): number | null {
  const financial = profile.companyType === "financial";
  const latest = fys[fys.length - 1];
  if (!latest) return null;
  let score = 0;
  let max = 0;

  if (financial) {

    const roe5 = (() => {
      const vals: (number | null)[] = [];
      const start = Math.max(1, fys.length - 5);
      for (let i = start; i < fys.length; i++) {
        const f = fys[i];
        const p = fys[i - 1];
        if (f.pat == null || f.equity == null || p.equity == null) {
          vals.push(null);
          continue;
        }
        const avg = ((f.equity as number) + (p.equity as number)) / 2;
        vals.push(avg > 0 ? ((f.pat as number) / avg) * 100 : null);
      }
      const v = vals.filter((x): x is number => x !== null);
      return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    })();
    if (roe5 !== null) score += bandScore(roe5, 8, 20, 40) ?? 0;
    max += 40;
    const eqC = fieldCagr(fys, "equity", 10);
    if (eqC !== null) score += bandScore(eqC, 2, 14, 30) ?? 0;
    max += 30;
    const payout = (() => {
      const dps = latest.dividendPerShare ?? null;
      const eps = latest.eps ?? null;
      return dps !== null && eps !== null && eps > 0 ? Math.min(dps / eps, 1) : null;
    })();
    if (payout !== null) score += bandScore(payout, 0.05, 0.5, 30) ?? 0;
    max += 30;
  } else {
    const de = debtToEquity(latest);
    if (de !== null) score += inverseBandScore(de, 0.05, 2, 25) ?? 0;
    max += 25;
    const ic = interestCoverage(latest);
    if (ic !== null) score += bandScore(ic, 1.5, 8, 20) ?? 0;
    max += 20;
    const ndEbitda = latest.ebitda != null && latest.ebitda > 0 && latest.totalDebt != null
      ? (latest.totalDebt - (latest.cash ?? 0)) / latest.ebitda
      : null;
    if (ndEbitda !== null) score += inverseBandScore(ndEbitda, 0, 3.5, 15) ?? 0;
    max += 15;
    const cfoPat5 = (() => {
      const arr = fys.slice(-5).map((f) => (f.pat != null && f.pat > 0 ? safeDiv(f.cfo ?? null, f.pat) : null));
      const v = arr.filter((x): x is number => x !== null);
      return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    })();
    if (cfoPat5 !== null) score += bandScore(cfoPat5, 0.5, 1.05, 25) ?? 0;
    max += 25;
    const fcfYears = fys.slice(-5).filter((f) => (f.fcf ?? 0) > 0).length;
    score += bandScore(fcfYears, 0, 5, 15) ?? 0;
    max += 15;
  }
  return max > 0 ? Math.round((score / max) * 100) : null;
}

function growthQualityScore(profile: CompanyProfile, fys: YearlyFinancials[]): number | null {
  let score = 0;
  let max = 0;
  const rev10 = fieldCagr(fys, "revenue", 10);
  const rev5 = fieldCagr(fys, "revenue", 5);
  if (rev10 !== null) score += bandScore(rev10, 2, 18, 30) ?? 0;
  max += 30;
  if (rev5 !== null) score += bandScore(rev5, 2, 18, 20) ?? 0;
  max += 20;
  const eps10 = fieldCagr(fys, "eps", 10);
  if (eps10 !== null) score += bandScore(eps10, 2, 18, 30) ?? 0;
  max += 30;
  const profitable = fys.filter((f) => (f.pat ?? 0) > 0).length;
  score += bandScore(profitable, 0, fys.length, 20) ?? 0;
  max += 20;
  return max > 0 ? Math.round((score / max) * 100) : null;
}

function managementQualityScore(profile: CompanyProfile, fys: YearlyFinancials[]): number | null {
  const latest = fys[fys.length - 1];
  if (!latest) return null;
  let score = 0;
  let max = 0;
  const dil = fieldCagr(fys, "shares", 5);
  if (dil !== null) score += inverseBandScore(dil, 0, 5, 30) ?? 0;
  max += 30;
  const pledge = latest.promoterPledge;
  if (latest.promoterHolding != null) {
    score += pledge == null ? 25 : inverseBandScore(pledge, 0, 50, 25) ?? 0;
    max += 25;
  }
  const phFirst = fys[0]?.promoterHolding ?? null;
  const phLast = latest.promoterHolding ?? null;
  if (phFirst !== null && phLast !== null) {
    score += bandScore(phLast - phFirst, -8, 4, 15) ?? 0;
    max += 15;
  }
  const divYears = fys.filter((f) => (f.dividendPerShare ?? 0) > 0).length;
  score += bandScore(divYears, 0, Math.max(fys.length, 1), 15) ?? 0;
  max += 15;

  const auditorOnRecord = (latest.auditor ?? "").trim().length > 0 || latest.auditorQualification != null;
  if (auditorOnRecord) {
    score += latest.auditorQualification ? 0 : 15;
    max += 15;
  }
  return max > 0 ? Math.round((score / max) * 100) : null;
}

function buildMajorRisks(profile: CompanyProfile, flags: RedFlagReport): string[] {
  const out: string[] = [];
  const ranked = [...flags.flags].sort((a, b) => {
    const w = (s: string) => (s === "high" ? 3 : s === "medium" ? 2 : 1);
    return w(b.severity) - w(a.severity);
  });
  for (const f of ranked.slice(0, 5)) {
    out.push(f.message.replace("Potential Risk — Requires Investigation: ", "Potential risk (requires investigation): "));
  }
  if (out.length < 3) {
    const q = profile.riskNotes.split(/(?<=\.)\s+/).filter((s) => s.trim().length > 30);
    for (const s of q.slice(0, 3 - out.length)) out.push(s.trim());
  }
  return out.slice(0, 5);
}

function buildThesis(
  profile: CompanyProfile,
  d: {
    growth: { revenueCagr10y?: number | null; epsCagr10y?: number | null };
    businessQuality: ScoreResult;
    coffeeCan: CoffeeCanResult;
    financials: YearlyFinancials[];
  }
): string {
  const latest = d.financials[d.financials.length - 1];
  const retMetric =
    profile.companyType === "financial"
      ? latest?.pat != null && latest?.equity != null
        ? (latest.pat / latest.equity) * 100
        : null
      : latest?.ebit != null && latest?.equity != null && latest?.totalDebt != null
        ? (latest.ebit / (latest.equity + latest.totalDebt)) * 100
        : null;
  const parts: string[] = [];
  parts.push(
    `${profile.name} compounding case, in the numbers: revenue compounded ${pct(d.growth.revenueCagr10y)} and EPS ${pct(d.growth.epsCagr10y)} over the decade, while earning ${pct(retMetric)} on capital in the latest year.`
  );
  if (d.coffeeCan.status === "SAURABH MUKHERJEA PASS")
    parts.push(`It survives the strict Saurabh Mukherjea test (${d.coffeeCan.yearsPassed}/${d.coffeeCan.yearsTested} years of ≥10% growth AND ≥15% returns) — growth and returns arrived TOGETHER, which is the signature of a reinvestment runway rather than a balance-sheet trick.`);
  else if (d.coffeeCan.status === "NEAR PASS")
    parts.push(`It nearly survives the Saurabh Mukherjea test (${d.coffeeCan.yearsPassed}/${d.coffeeCan.yearsTested} qualifying years) — the misses are visible year by year in the Saurabh Mukherjea panel; the thesis needs those misses explained, not averaged away.`);
  else if (d.coffeeCan.status === "FAIL")
    parts.push(`It FAILS the Saurabh Mukherjea test (${d.coffeeCan.yearsPassed}/${d.coffeeCan.yearsTested} qualifying years) — any compounding thesis here rests on a specific, articulable change, not on the record.`);
  else parts.push(`Insufficient history for the Saurabh Mukherjea test — the compounding thesis is provisional by definition.`);
  const strongest = [...d.businessQuality.components].sort((a, b) => b.score / b.max - a.score / a.max)[0];
  if (strongest) parts.push(`Its strongest quality pillar is ${strongest.label} (${strongest.score}/${strongest.max}) — ${strongest.why.split(". ")[0]}.`);
  parts.push("This is a conditional, numbers-anchored narrative — the thesis holds only while the cited numbers hold. Re-read it once a year in the thesis review; do not fall in love with it.");
  return parts.join(" ");
}

function buildThesisBreakers(
  profile: CompanyProfile,
  d: {
    redFlags: RedFlagReport;
    coffeeCan: CoffeeCanResult;
    financials: YearlyFinancials[];
    mos: MarginOfSafetyAssessment | undefined;
    relative: RelativeValuation | undefined;
  }
): string[] {
  const out: string[] = [];
  const flagKeys = new Set(d.redFlags.flags.map((f) => f.key));
  const latest = d.financials[d.financials.length - 1];

  out.push(
    profile.companyType === "financial"
      ? "ROE falls and stays below ~12% (cost of equity) for 2+ years — the residual-income engine dies and the book stops compounding at a premium."
      : "ROCE falls and stays below ~12% for 2+ years — reinvestment is no longer creating value; growth becomes dilution."
  );
  out.push("Revenue growth below ~6% for 3 consecutive years — the runway that justified the multiple has closed.");
  out.push("CFO/PAT below ~0.6 for 2–3 consecutive years — earnings stop converting to cash (receivables/inventory are absorbing them).");
  if (latest?.totalDebt != null && latest?.equity != null && latest.equity > 0 && latest.totalDebt / latest.equity > 0.5)
    out.push(`Leverage rising with D/E beyond ~1.5× (currently ${(latest.totalDebt / latest.equity).toFixed(2)}×) with coverage under ~2× — the balance sheet starts making the decisions.`);
  else out.push("Debt/Equity beyond ~1.5× with interest coverage under ~2× — external capital starts making the decisions.");
  out.push("Share dilution beyond ~4–5%/yr persistently — your share of the business shrinks faster than it compounds.");
  if (latest?.promoterPledge != null && latest.promoterPledge > 5)
    out.push(`Promoter pledge climbing above ~20% of holdings (currently ${latest.promoterPledge.toFixed(0)}%) — a stress-transmission channel opens between the promoter's lenders and your equity.`);
  if (flagKeys.has("auditor-issues"))
    out.push("A fresh auditor qualification or a mid-cycle auditor change without a compelling reason — the paper trail is part of the moat.");
  if (d.mos?.uncertaintyHigh && d.relative && (d.relative.peVs5yPct ?? 0) < -25)
    out.push("Valuation keeps falling WHILE fundamentals deteriorate — a falling multiple on a weakening business is the market writing the breaker for you.");
  out.push("Competitive attack shows up as sustained margin compression (>300bps over 2–3 years) — moats die through margins first.");
  return out.slice(0, 6);
}

export function classify(d: {
  profile: CompanyProfile;
  financials: YearlyFinancials[];
  compounder: ScoreResult;
  businessQuality: ScoreResult;
  coffeeCan: CoffeeCanResult;
  redFlags: RedFlagReport;
  mos: MarginOfSafetyAssessment | undefined;
  valuationVerdict: "Cheap" | "Fair" | "Expensive" | "Cannot assess";

  valuationStage: ValuationStage;
  gates: HardGateReport;
}): { classification: Classification; why: string } {
  const years = d.financials.length;
  const cc = d.coffeeCan;
  const c = d.compounder.total;
  const bq = d.businessQuality.total;
  const highFlags = d.redFlags.highCount;
  const mosBase = d.mos?.mosBasePct ?? null;
  const mosCons = d.mos?.mosConservativePct ?? null;

  if (years < 5 || cc.status === "INSUFFICIENT DATA") {
    return {
      classification: "Insufficient Data",
      why: `Only ${years} fiscal years of data on record (Saurabh Mukherjea: ${cc.status}). The disciplines in this terminal require a decade of evidence before any verdict — 'interesting, come back with data' is the honest output. Analyse the business qualitatively; do not score it yet.`,
    };
  }

  const triggeredGates = d.gates.gates.filter((g) => g.triggered);
  if (d.gates.anyTriggered) {
    return {
      classification: "High Risk",
      why: `HARD GATE${triggeredGates.length === 1 ? "" : "S"} TRIGGERED — ${triggeredGates.map((g) => g.name.toLowerCase()).join("; ")}. A high numerical score can never compensate: severe accounting warnings, unsustainable debt, persistent negative cash flow, major governance warnings and severe earnings deterioration cap this classification by construction.${highFlags > 0 ? ` Additionally, ${highFlags} high-severity red flag${highFlags === 1 ? "" : "s"} on record.` : ""} Re-examine only with primary-source evidence (annual report, auditor notes) that resolves each gate.`,
    };
  }

  const distress =
    highFlags >= 2 ||
    (mosBase === null && d.valuationVerdict === "Cannot assess" && bq < 45);
  if (distress) {
    return {
      classification: "High Risk",
      why: `${highFlags} high-severity red flag${highFlags === 1 ? "" : "s"} on record${highFlags > 0 ? ` (see the red-flags panel — each is a question, not an accusation)` : ""}. With this many structural warnings, cheapness is not a margin of safety — it is the market's opinion of the risk. This classification protects the downside FIRST; re-examine only with primary-source evidence (annual report, auditor notes) that resolves each flag.`,
    };
  }

  if (c >= 78 && cc.status === "SAURABH MUKHERJEA PASS" && bq >= 80 && highFlags === 0) {
    return {
      classification: "Exceptional Compounder",
      why: `Compounder ${c}/100 on a Saurabh Mukherjea PASS (${cc.yearsPassed}/${cc.yearsTested} years), Business Quality ${bq}/100, a clean flag record and NO hard gate triggered. Growth, returns and cash have arrived together for a decade. NOTE: this says nothing about price — an exceptional business at an unpayable price is a WAIT, and the five-stage valuation (${d.valuationStage}) plus the margin-of-safety panel are where that judgment is made.`,
    };
  }

  const qualityCase = c >= 62 && bq >= 70 && highFlags <= 1;
  const reasonablePrice = d.valuationStage === "CHEAP" || d.valuationStage === "REASONABLE";
  if (qualityCase && reasonablePrice) {
    return {
      classification: "Quality at Reasonable Price",
      why: `Compounder ${c}/100 with Business Quality ${bq}/100, no hard gates, ≤1 high-severity flag — and the multi-method valuation engine calls the price ${d.valuationStage} (never P/E alone: P/E, EV/EBITDA, FCF yield, own history, peers, DCF and reverse DCF all vote). This is the combination the whole terminal hunts for: a demonstrably good business where the price has not yet escaped the evidence. The risk shifts from business quality to thesis durability — the thesis-breaker panel is the monitoring kit.`,
    };
  }

  if (qualityCase) {
    return {
      classification: "Quality Compounder",
      why: `Compounder ${c}/100 with Business Quality ${bq}/100 and ≤1 high-severity flag${cc.status === "SAURABH MUKHERJEA PASS" || cc.status === "NEAR PASS" ? `, plus a ${cc.status} on the strict test (${cc.yearsPassed}/${cc.yearsTested} qualifying years)` : ` (Saurabh Mukherjea: ${cc.status} — ${cc.yearsPassed}/${cc.yearsTested} years, so the growth consistency is not textbook, but quality pillars carry the case)`}. The business case is solid; the investment case then depends entirely on valuation — currently ${d.valuationStage}; check the margin of safety before the story seduces you.`,
    };
  }

  if (cc.status === "SAURABH MUKHERJEA PASS") {
    return {
      classification: "Saurabh Mukherjea Candidate",
      why: `The STRICT Saurabh Mukherjea test passes — every testable year delivered ≥10% revenue growth AND ≥15% ROCE (${cc.yearsPassed}/${cc.yearsTested}). The compounding discipline is satisfied even though the broader quality pillars (score ${c}/100, BQ ${bq}/100) have not reached Quality Compounder level. Saurabh Mukherjea history says the market eventually pays for this pattern — at the right price; the valuation engine currently says ${d.valuationStage}.`,
    };
  }

  if (d.valuationStage === "CHEAP" && d.valuationVerdict === "Cheap" && bq >= 55 && c >= 45 && (mosCons ?? -100) >= 10) {
    return {
      classification: "Value Opportunity",
      why: `Trading CHEAP on the multi-method valuation engine with a genuine margin of safety (conservative-case ${(mosCons ?? 0).toFixed(0)}%) on a business of acceptable quality (BQ ${bq}/100). The classic value tension: is the market wrong, or early? The red-flag panel and the reverse DCF decide which — a cheap price on a clean flag record is opportunity; a cheap price with flags is a trap wearing opportunity's clothes.`,
    };
  }

  if (c >= 45) {
    return {
      classification: "Watchlist",
      why: `Compounder ${c}/100 — promising but not yet proven. The pillars that drag the score are visible in the score panel; the watchlist question is whether those weaknesses are structural (avoid) or transitional (opportunity). Re-review each year: the thesis review tool exists exactly for this.`,
    };
  }

  return {
    classification: "High Risk",
    why: `Compounder score ${c}/100 with Business Quality ${bq}/100 — the compounding arithmetic does not work on the delivered record. Cheap valuation cannot rescue it (the score's own rules prevent that). High Risk here does not mean 'will fail'; it means the terminal cannot construct a long-term compounding case from the evidence available.`,
  };
}

function buildRuleSummary(s: RuleReportSummary, stage: ValuationStage, defensiveVerdict: string): RuleSummaryLine[] {

  const kindOf = (v: string): RuleSummaryLine["kind"] => {
    if (/FAIL|WEAK|ERODING|CRITICAL|EXPENSIVE|OUTSIDE|NONE|LOW \(|HIGH \(|^HIGH$/.test(v)) return "bad";
    if (/NEAR|ADEQUATE|NARROW|ELEVATED|STRETCHED|PARTIAL|ACCEPTABLE/.test(v)) return "warn";
    if (/PASS|STRONG|WIDE|LOW|INSIDE|REASONABLE|COMPOUNDER PROFILE|HIGH/.test(v)) return "good";
    return "neutral";
  };
  const cat = (key: string) => s.categories.find((c) => c.key === key);
  const growth = cat("growth");
  const profitability = cat("profitability");
  const moat = cat("competitive-advantage");

  const qualityVerdict = (() => {
    const pPct = profitability?.passPct;
    const mPct = moat?.passPct;
    const parts: string[] = [];
    if (pPct !== null) parts.push(`Profitability ${pPct}%`);
    if (mPct !== null) parts.push(`Moat ${mPct}%`);
    if (!parts.length) return "NOT ASSESSABLE";
    const avgPct = [pPct, mPct].filter((x): x is number => x !== null);
    const a = avgPct.reduce((x, y) => x + y, 0) / avgPct.length;
    return a >= 70 ? `PASS (${parts.join(" · ")})` : a >= 45 ? `PARTIAL (${parts.join(" · ")})` : `FAIL (${parts.join(" · ")})`;
  })();

  const valuationVerdict = (() => {
    const v = cat("valuation");
    const ms = cat("margin-of-safety");
    const parts: string[] = [stage];
    if (v?.passPct !== null && v?.passPct !== undefined) parts.push(`rules ${v.passPct}%`);
    if (ms?.passPct !== null && ms?.passPct !== undefined) parts.push(`MoS ${ms.passPct}%`);
    return `${parts.join(" · ")}`;
  })();

  return [
    {
      label: "Defensive Strength",
      verdict: defensiveVerdict,
      kind: defensiveVerdict === "PASS" ? "good" : defensiveVerdict === "NEAR PASS" ? "warn" : defensiveVerdict === "DATA GAP" ? "neutral" : "bad",
      detail: `Defensive Strength verdict from the 0–100 composite (PASS ≥ 70 · NEAR PASS ≥ 55) — pillars itemised in the score breakdown`,
    },
    {
      label: "Saurabh Mukherjea",
      verdict: s.coffeeCan === "SAURABH MUKHERJEA PASS" ? "PASS" : s.coffeeCan === "NEAR PASS" ? "NEAR PASS" : s.coffeeCan === "FAIL" ? "FAIL" : "INSUFFICIENT DATA",
      kind: s.coffeeCan === "SAURABH MUKHERJEA PASS" ? "good" : s.coffeeCan === "NEAR PASS" ? "warn" : s.coffeeCan === "FAIL" ? "bad" : "neutral",
      detail: `Strict test: revenue ≥10% AND ROCE ≥15% in every testable year (${s.coffeeCan})`,
    },
    {
      label: "Financial Strength",
      verdict: s.financialStrength,
      kind: kindOf(s.financialStrength),
      detail: `Balance sheet & solvency rules (${s.financialStrength})`,
    },
    {
      label: "Growth",
      verdict: growth?.verdict ?? "NOT ASSESSABLE",
      kind: kindOf(growth?.verdict ?? "NOT ASSESSABLE"),
      detail: growth?.passPct !== null && growth?.passPct !== undefined ? `3/5/10Y CAGR + consistency — ${growth.passPct}% of rules pass` : "Growth rules not testable on this record",
    },
    {
      label: "Quality",
      verdict: qualityVerdict,
      kind: qualityVerdict.startsWith("PASS") ? "good" : qualityVerdict.startsWith("PARTIAL") ? "warn" : qualityVerdict === "NOT ASSESSABLE" ? "neutral" : "bad",
      detail: `Profitability (H) + Competitive Advantage (K) combined`,
    },
    {
      label: "Valuation",
      verdict: valuationVerdict,
      kind: stage === "CHEAP" ? "good" : stage === "REASONABLE" ? "warn" : stage === "CANNOT ASSESS" ? "neutral" : "bad",
      detail: `Five-stage engine: ${stage} — multiple methods, never P/E alone`,
    },
    {
      label: "Risk",
      verdict: s.risk,
      kind: kindOf(s.risk),
      detail: `Risk rules fired: ${s.risk} (hard gates decide disqualification)`,
    },
  ];
}

export function buildFinalReport(d: {
  profile: CompanyProfile;
  financials: YearlyFinancials[];
  growth: StockDetail["growth"];
  businessQuality: ScoreResult;
  intelligentInvestor: ScoreResult;
  compounder: ScoreResult;
  coffeeCan: CoffeeCanResult;
  redFlags: RedFlagReport;
  mos: MarginOfSafetyAssessment | undefined;
  relative: RelativeValuation | undefined;
  valuationVerdict: "Cheap" | "Fair" | "Expensive" | "Cannot assess";

  ruleSummarySource: RuleReportSummary | undefined;
  valuationStage: ValuationStage;
  valuationStageWhy: string;
  gates: HardGateReport;
  ranker: RankerResult | undefined;
}): FinalReport {
  const coffeeCanScore =
    d.coffeeCan.yearsTested > 0
      ? Math.round((d.coffeeCan.yearsPassed / d.coffeeCan.yearsTested) * 100)
      : null;

  const { classification, why } = classify({
    profile: d.profile,
    financials: d.financials,
    compounder: d.compounder,
    businessQuality: d.businessQuality,
    coffeeCan: d.coffeeCan,
    redFlags: d.redFlags,
    mos: d.mos,
    valuationVerdict: d.valuationVerdict,
    valuationStage: d.valuationStage,
    gates: d.gates,
  });

  return {
    businessQuality: d.businessQuality.total,
    financialQuality: financialQualityScore(d.profile, d.financials),
    growthQuality: growthQualityScore(d.profile, d.financials),
    management: managementQualityScore(d.profile, d.financials),
    coffeeCanScore,
    defensiveStrengthScore: d.intelligentInvestor.total,
    compounderScore: d.compounder.total,
    valuationVerdict: d.valuationVerdict,
    marginOfSafetyPct: d.mos?.mosBasePct ?? null,
    majorRisks: buildMajorRisks(d.profile, d.redFlags),
    thesis: buildThesis(d.profile, d),
    thesisBreakers: buildThesisBreakers(d.profile, d),
    classification,
    classificationWhy: why,
    disclaimer:
      "This report is a structured summary of computed evidence under stated assumptions — not investment advice, not a guarantee, not a prediction. No output in this terminal promises returns. Verify every number against annual reports and exchange filings before acting; think for yourself — that is the entire point of the tool.",

    valuationStage: d.valuationStage,
    valuationStageWhy: d.valuationStageWhy,
    ruleSummary: d.ruleSummarySource
      ? buildRuleSummary(d.ruleSummarySource, d.valuationStage, defensiveVerdictOf(d.intelligentInvestor.total ?? null))
      : undefined,
    hardGates: d.gates,
    strictModesPassed: d.ranker?.strictModesPassed,
    longTermInvestmentScore: d.ranker?.longTermInvestmentScore ?? null,
  };
}
