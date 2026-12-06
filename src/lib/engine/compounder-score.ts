import type { CompanyProfile, YearlyFinancials, ScoreResult, ScoreComponent } from "./types";
import { mean, stdev, safeDiv, prevAdjacent } from "./math";
import { softBandScore, softInverseBandScore } from "./math";
import { scoreConfidence, type ScoreConfidenceResult } from "./score-confidence";
import { fieldCagr, roce, roe, sharesCagr, debtToEquity, interestCoverage, roic } from "./metrics";
import { businessQualityScore } from "./quality-score";

export interface CompounderValuationContext {
  currentPe?: number | null;
  medianPe5y?: number | null;
  medianPe10y?: number | null;
  fcfYieldPct?: number | null;

  mosBasePct?: number | null;
}

const bandScore = softBandScore;
const inverseBandScore = softInverseBandScore;

export interface CompounderScoreOpts {
  stalenessMonths?: number | null;
  effectiveBreadthN?: number | null;

  priceAgeDays?: number | null;
}

export function compounderScore(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  valCtx: CompounderValuationContext,
  opts: CompounderScoreOpts = {}
): ScoreResult {
  const financial = profile.companyType === "financial";
  const latest = fys[fys.length - 1];
  const components: ScoreComponent[] = [];
  const missing: string[] = [];

  const bq = businessQualityScore(profile, fys, {
    stalenessMonths: opts.stalenessMonths ?? null,
    effectiveBreadthN: opts.effectiveBreadthN ?? null,
  });

  const bqPtsRaw = (bq.total / 100) * 20;
  const bqPts = Math.round(bqPtsRaw);
  components.push({
    key: "business-quality",
    label: "Business Quality",
    score: bqPts,
    rawScore: bqPtsRaw,
    max: 20,
    why: `Reuses the Part-1 Business Quality score (${bq.total}/100) scaled to 20 points — the compounder deliberately double-weights business quality because price can be waited out, a broken business cannot. ${bq.summary}`,
    evidence: bq.components.map((c) => `${c.label}: ${c.score}/${c.max}`),
    missing: bq.missingData.length ? bq.missingData : undefined,
  });
  if (bq.missingData.length) missing.push(...bq.missingData.map((m) => `Business quality: ${m}`));

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    const revCagr10 = fieldCagr(fys, "revenue", 10);
    const epsCagr10 = fieldCagr(fys, "eps", 10);
    if (revCagr10 !== null) {
      score += bandScore(revCagr10, 4, 18, 6) ?? 0;
      evidence.push(`Revenue 10Y CAGR ${revCagr10.toFixed(1)}%`);
    } else miss.push("Revenue 10Y CAGR");
    if (epsCagr10 !== null) {
      score += bandScore(epsCagr10, 4, 18, 5) ?? 0;
      evidence.push(`EPS 10Y CAGR ${epsCagr10.toFixed(1)}%`);
    } else miss.push("EPS 10Y CAGR");

    let dd = 0;
    let n = 0;
    for (let i = 1; i < fys.length; i++) {
      const p = prevAdjacent(fys, i);
      if (!p || fys[i].revenue == null || p.revenue == null) continue;
      if ((p.revenue as number) <= 0) continue;
      n++;
      if (((fys[i].revenue as number) / (p.revenue as number) - 1) * 100 >= 10) dd++;
    }
    if (n >= 5) {
      score += bandScore((dd / n) * 100, 0, 70, 4) ?? 0;
      evidence.push(`Double-digit growth in ${dd} of ${n} years`);
    } else miss.push("Growth consistency (short record)");

    components.push({
      key: "growth-durability",
      label: "Growth Durability",
      score: Math.round(score),
      rawScore: score,
      max: 15,
      why: "Compounding needs growth that persists: level (10-year CAGR) AND consistency (how many years actually grew double-digit). A company that grows 30% every third year and stalls otherwise is a worse compounder than one growing 12% every year — the per-year table matters more than the average.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Growth durability: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const label = financial ? "Capital Efficiency (ROE lens)" : "Capital Efficiency (ROCE/ROIC)";

    const retSeries = fys.map((fy, i) =>
      financial ? roe(fy, prevAdjacent(fys, i)) : fy.ebit != null ? roce(fy, prevAdjacent(fys, i)) : null
    );
    const ret5 = mean(retSeries.slice(-5));
    if (ret5 !== null) {
      score += bandScore(ret5, 8, 28, 8) ?? 0;
      evidence.push(`${financial ? "ROE" : "ROCE"} 5-yr average ${ret5.toFixed(1)}%`);
    } else miss.push(financial ? "ROE 5-yr average" : "ROCE 5-yr average");

    const tested = retSeries.filter((r): r is number => r !== null);
    if (tested.length >= 5) {
      const above = tested.filter((r) => r >= 15).length;
      score += bandScore((above / tested.length) * 100, 0, 90, 4) ?? 0;
      evidence.push(`≥15% in ${above}/${tested.length} tested years`);
    } else miss.push("Return persistence");

    if (!financial && latest) {
      const ric = roic(latest, prevAdjacent(fys, fys.length - 1));
      if (ric !== null) {
        score += bandScore(ric, 8, 25, 3) ?? 0;
        evidence.push(`Latest ROIC ${ric.toFixed(1)}% (after-tax, cash-adjusted capital)`);
      } else miss.push("ROIC");
    } else if (!financial) miss.push("ROIC");
    else {
      score += 1.5;
      evidence.push("ROIC not meaningful for lenders (interest is the raw material)");
    }

    components.push({
      key: "capital-efficiency",
      label,
      score: Math.round(score),
      rawScore: score,
      max: 15,
      why: financial
        ? "For a lender, capital efficiency is ROE: the return management compounds on the book. Persistence above the cost of equity separates franchise banks from balance-sheet machines."
        : "ROCE/ROIC above the cost of capital, sustained year after year, is the arithmetic of compounding. Capital stuck at low returns dilutes owners even when headline growth looks fine.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `${label}: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    const cfoPat5 = mean(
      fys.slice(-5).map((fy) => (fy.pat != null && fy.pat > 0 ? safeDiv(fy.cfo ?? null, fy.pat) : null))
    );
    if (cfoPat5 !== null) {
      score += bandScore(cfoPat5, 0.5, 1.05, 5) ?? 0;
      evidence.push(`CFO/PAT 5-yr average ${cfoPat5.toFixed(2)}×`);
    } else miss.push("CFO/PAT");

    if (!financial) {
      const fcfYears = fys.slice(-5).filter((fy) => (fy.fcf ?? 0) > 0).length;
      score += bandScore(fcfYears, 0, 5, 3) ?? 0;
      evidence.push(`Positive FCF in ${fcfYears}/5 recent years`);
      const fcfCagr5 = fieldCagr(fys, "fcf", 5);
      const patCagr5 = fieldCagr(fys, "pat", 5);
      if (fcfCagr5 !== null && patCagr5 !== null) {
        const fcfKeepsUp = fcfCagr5 >= patCagr5 - 3;
        score += fcfKeepsUp ? 2 : 0;
        evidence.push(`FCF 5Y CAGR ${fcfCagr5.toFixed(1)}% vs PAT ${patCagr5.toFixed(1)}% ${fcfKeepsUp ? "(cash keeps pace)" : "(cash lags profit — investigate)"}`);
      } else miss.push("FCF vs PAT growth");
    } else {
      score += 2.5;
      evidence.push("Lender CFO≈PAT by model construction; FCF not meaningful");
      miss.push("FCF (not applicable for lenders)");
    }

    components.push({
      key: "cashflow-quality",
      label: "Cash Flow Quality",
      score: Math.round(score),
      rawScore: score,
      max: 10,
      why: "Earnings are an opinion; cash is a fact. A compounder must convert profit into cash at a high rate — otherwise growth is being financed by receivables and inventory (whose quality nobody can see from the outside).",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Cash flow quality: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    if (financial) {
      const eqCagr10 = fieldCagr(fys, "equity", 10);
      if (eqCagr10 !== null) {
        score += bandScore(eqCagr10, 2, 14, 6) ?? 0;
        evidence.push(`Book CAGR 10Y ${eqCagr10.toFixed(1)}% (self-funded compounding)`);
      } else miss.push("Equity CAGR");

      const roeSd = stdev(fys.slice(-6).map((fy, i, arr) => (i === 0 ? null : roe(fy, arr[i - 1]))));
      if (roeSd !== null) {
        score += inverseBandScore(roeSd, 1, 6, 4) ?? 0;
        evidence.push(`ROE volatility σ ${roeSd.toFixed(1)}pp (5Y)`);
      } else miss.push("ROE stability");
    } else {
      const de = latest ? debtToEquity(latest) : null;
      if (de !== null) {
        score += inverseBandScore(de, 0.05, 1.5, 4) ?? 0;
        evidence.push(`Debt/Equity ${de.toFixed(2)}×`);
      } else miss.push("Debt/Equity");
      const ic = latest ? interestCoverage(latest) : null;
      if (ic !== null) {
        score += bandScore(ic, 1.5, 7, 3) ?? 0;
        evidence.push(`Interest coverage ${ic.toFixed(1)}×`);
      } else miss.push("Interest coverage");
      const ndEbitda = latest?.ebitda != null && latest.ebitda > 0 && latest.totalDebt != null
        ? (latest.totalDebt - (latest.cash ?? 0)) / latest.ebitda
        : null;
      if (ndEbitda !== null) {
        score += inverseBandScore(ndEbitda, 0, 3, 3) ?? 0;
        evidence.push(`Net debt/EBITDA ${ndEbitda.toFixed(1)}×`);
      } else miss.push("Net debt/EBITDA");
    }

    components.push({
      key: "financial-strength",
      label: "Financial Strength",
      score: Math.round(score),
      rawScore: score,
      max: 10,
      why: financial
        ? "A lender's strength is an internally-compounding book and stable ROE — leverage itself is the business model, not a risk flag."
        : "Strength = surviving the decade without needing anyone's permission. Low leverage, comfortable coverage and low net debt mean the compounding machine keeps running through downturns instead of pausing to repair the balance sheet.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Financial strength: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    const moatRaw = profile.moatScore;
    if (typeof moatRaw === "number" && Number.isFinite(moatRaw)) {
      score += moatRaw * 0.5;
      evidence.push(`Documented moat score ${moatRaw}/10`);
    } else {
      miss.push("Moat score (missing or non-finite)");
    }

    const retSeries = fys.map((fy, i) =>
      financial ? roe(fy, prevAdjacent(fys, i)) : fy.ebit != null ? roce(fy, prevAdjacent(fys, i)) : null
    );
    const tested = retSeries.filter((r): r is number => r !== null);
    if (tested.length >= 5) {
      const above = tested.filter((r) => r >= 15).length;
      score += bandScore((above / tested.length) * 100, 0, 90, 3) ?? 0;
      evidence.push(`Returns ≥15% in ${above}/${tested.length} years (moat corroboration)`);
    } else miss.push("Return persistence");

    const margins = fys.map((fy) =>
      fy.revenue != null && fy.revenue > 0 ? ((financial ? fy.pat ?? null : fy.ebitda ?? null) != null ? (((financial ? fy.pat! : fy.ebitda!) as number) / fy.revenue) * 100 : null) : null
    );
    const mSd = stdev(margins);
    if (mSd !== null) {
      score += inverseBandScore(mSd, 2, 12, 2) ?? 0;
      evidence.push(`${financial ? "Net" : "EBITDA"} margin volatility σ ${mSd.toFixed(1)}pp`);
    } else miss.push("Margin stability");

    components.push({
      key: "competitive-advantage",
      label: "Competitive Advantage",
      score: Math.round(score),
      rawScore: score,
      max: 10,
      why: "The moat score is the qualitative input; the numbers must corroborate it — a REAL moat shows up as sustained high returns and stable margins. Where the story and the numbers disagree, trust the numbers and re-read the story.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Competitive advantage: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    const dil = sharesCagr(fys, 5);
    if (dil !== null) {
      score += inverseBandScore(dil, 0, 5, 3) ?? 0;
      evidence.push(`Share count 5Y CAGR ${dil.toFixed(1)}%/yr`);
    } else miss.push("Dilution");

    const pledge = latest?.promoterPledge ?? null;
    if (latest?.promoterHolding != null) {
      score += pledge === null ? 2 : inverseBandScore(pledge, 0, 40, 2) ?? 0;
      evidence.push(pledge === null ? "No pledge on record" : `Pledge ${pledge.toFixed(0)}% of promoter holding`);
    } else {
      score += 1.5;
      evidence.push("No promoter (professional ownership)");
    }

    const phFirst = fys[0]?.promoterHolding ?? null;
    const phLast = latest?.promoterHolding ?? null;
    if (phFirst !== null && phLast !== null) {
      score += bandScore(phLast - phFirst, -8, 4, 2) ?? 0;
      evidence.push(`Promoter holding ${phFirst.toFixed(1)}% → ${phLast.toFixed(1)}%`);
    } else miss.push("Promoter holding trend");

    const divYears = fys.filter((fy) => (fy.dividendPerShare ?? 0) > 0).length;
    score += bandScore(divYears, 0, Math.max(fys.length, 1), 2) ?? 0;
    evidence.push(`Dividends in ${divYears}/${fys.length} years`);
    const auditorQ = latest?.auditorQualification ?? null;

    const auditorOnRecord = (latest?.auditor ?? "").trim().length > 0 || auditorQ != null;
    if (auditorOnRecord) {
      score += auditorQ ? 0 : 1;
      evidence.push(auditorQ ? `Auditor qualification: "${auditorQ}"` : "Clean latest auditor report");
      if (auditorQ) miss.push("Clean audit (qualified)");
    } else {
      miss.push("Clean audit (no auditor on record)");
    }

    components.push({
      key: "management",
      label: "Management & Capital Allocation",
      score: Math.round(score),
      rawScore: score,
      max: 10,
      why: "Long-term compounding is a management story told in numbers: shares that don't multiply (dilution), ownership that doesn't erode or get pledged, cash that comes back when it can't be redeployed at high returns, and auditors who sign without caveats.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Management: ${m}`));
  }

  {
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];

    if (valCtx.currentPe != null && valCtx.medianPe5y != null) {
      const rel = valCtx.medianPe5y > 0 ? ((valCtx.currentPe - valCtx.medianPe5y) / valCtx.medianPe5y) * 100 : null;
      if (rel !== null) {
        score += inverseBandScore(rel, -30, 40, 4) ?? 0;
        evidence.push(`Current P/E ${valCtx.currentPe.toFixed(1)}× vs 5-yr median ${valCtx.medianPe5y.toFixed(1)}× (${rel >= 0 ? "+" : ""}${rel.toFixed(0)}%)`);
      }
    } else miss.push("P/E vs history");

    if (valCtx.fcfYieldPct != null) {
      score += bandScore(valCtx.fcfYieldPct, 0.5, 5, 3) ?? 0;
      evidence.push(`FCF yield ${valCtx.fcfYieldPct.toFixed(1)}%`);
    } else miss.push("FCF yield");

    if (valCtx.mosBasePct != null) {
      score += bandScore(valCtx.mosBasePct, -40, 30, 3) ?? 0;
      evidence.push(`Base-case DCF margin of safety ${valCtx.mosBasePct.toFixed(0)}%`);
    } else miss.push("DCF margin of safety");

    components.push({
      key: "valuation",
      label: "Valuation",
      score: Math.round(score),
      rawScore: score,
      max: 10,
      why: "Only 10 of 100 points come from price — deliberately. Valuation modulates the compounder case, it can never create one. A cheap multiple on this score is a tailwind, not a thesis; an expensive one is a drag that time and growth can sometimes cure.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Valuation: ${m}`));
  }

  const rawTotal = components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
  const capped = bq.total < 40 && rawTotal > 50;

  const total = capped ? 50 : Math.round(rawTotal);
  const grade: ScoreResult["grade"] =
    total >= 85 ? "Excellent" : total >= 70 ? "Good" : total >= 55 ? "Average" : total >= 40 ? "Weak" : "Poor";

  const ranked = [...components].sort((a, b) => b.score / b.max - a.score / a.max);
  let summary = `Compounder score ${total}/100 (${grade}) — strongest pillar: ${ranked[0]?.label ?? "—"}; weakest: ${ranked[ranked.length - 1]?.label ?? "—"}. Price contributes at most 10 points: this score asks "CAN this business compound?", while the margin-of-safety panel separately asks "at what price?".`;
  if (capped) {
    summary += ` ⚠ CAPPED AT 50: Business Quality is only ${bq.total}/100, and the rules of this score forbid cheap valuation from compensating for a fundamentally weak business. The low multiple is noted — it is not a thesis.`;
  }

  const confidence: ScoreConfidenceResult | null = scoreConfidence({
    score: total,
    maxScore: 100,
    components: components.map((c) => ({ score: c.score, max: c.max, missing: c.missing })),
    stalenessMonths: opts.stalenessMonths ?? null,
    effectiveBreadthN: opts.effectiveBreadthN ?? null,
    priceAgeDays: opts.priceAgeDays ?? null,
  });

  return { total, grade, summary, components, missingData: missing, ...(confidence ? { confidence } : {}) };
}
