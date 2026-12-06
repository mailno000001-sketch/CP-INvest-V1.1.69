import type { CompanyProfile, YearlyFinancials, ScoreResult, ScoreComponent } from "./types";
import { mean, stdev, safeDiv, prevAdjacent } from "./math";
import { softBandScore, softInverseBandScore } from "./math";
import { scoreConfidence, type ScoreConfidenceResult } from "./score-confidence";
import { fieldCagr, latestWith, roce, roe, sharesCagr, debtToEquity, interestCoverage, netDebt } from "./metrics";

const bandScore = softBandScore;
const inverseBandScore = softInverseBandScore;

export interface QualityScoreOpts {
  stalenessMonths?: number | null;
  effectiveBreadthN?: number | null;

  priceAgeDays?: number | null;
}

export function businessQualityScore(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  qualityOpts: QualityScoreOpts = {}
): ScoreResult {
  const financial = profile.companyType === "financial";
  const components: ScoreComponent[] = [];
  const missing: string[] = [];
  const latest = fys[fys.length - 1];
  const latestEbitRow = latestWith(fys, "ebit");

  {
    let max = 20;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const revCagr10 = fieldCagr(fys, "revenue", 10);
    const revCagr5 = fieldCagr(fys, "revenue", 5);
    if (revCagr10 !== null) {
      score += bandScore(revCagr10, 2, 15, 10) ?? 0;
      evidence.push(`Revenue CAGR 10Y = ${revCagr10.toFixed(1)}%`);
    } else if (revCagr5 !== null) {
      score += (bandScore(revCagr5, 2, 15, 10) ?? 0) * 0.7;
      max = 17;
      evidence.push(`Revenue CAGR 5Y = ${revCagr5.toFixed(1)}% (10Y unavailable — short record)`);
      miss.push("Revenue 10Y CAGR");
    } else {
      max = 10;
      miss.push("Revenue CAGR");
    }
    const growthYears: number[] = [];
    for (let i = 1; i < fys.length; i++) {
      const p = prevAdjacent(fys, i);
      if (!p || fys[i].revenue == null || p.revenue == null) continue;
      if ((p.revenue as number) <= 0) continue;
      growthYears.push(((fys[i].revenue as number) / (p.revenue as number) - 1) * 100);
    }
    if (growthYears.length >= 5) {
      const pos = growthYears.filter((g) => g > 0).length;
      score += bandScore((pos / growthYears.length) * 100, 50, 100, 10) ?? 0;
      evidence.push(`Revenue grew in ${pos} of ${growthYears.length} years`);
    } else {
      score += 4;
      miss.push("Growth-year count (short record)");
    }
    components.push({
      key: "growth-durability",
      label: "Growth Durability",
      score: Math.round(score),
      rawScore: score,
      max,
      why: "Durable growth = compound revenue expansion across a full decade, not one or two spike years. Single-digit drift (ITC-like) caps this component; boom-bust cycles score poorly on consistency even when the CAGR looks acceptable.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Growth durability: ${m}`));
  }

  {
    const max = 20;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];
    const label = financial ? "ROE (book returns)" : "ROCE / ROIC";

    if (latestEbitRow || (financial && latest)) {
      const idx = latestEbitRow ? fys.indexOf(latestEbitRow) : fys.length - 1;
      const prev = prevAdjacent(fys, idx);
      const r = financial ? (latest ? roe(latest, prevAdjacent(fys, fys.length - 1)) : null) : roce(latestEbitRow!, prev);
      if (r !== null) {
        score += bandScore(r, 8, 25, 12) ?? 0;
        evidence.push(`Latest ${financial ? "ROE" : "ROCE"} = ${r.toFixed(1)}%`);
        if (r >= 15) why.push("Returns on capital clear the 15% quality threshold — the business reinvests profitably.");
        else if (r < 10) why.push("Returns on capital are below 10% — growth consumes more capital than it creates.");
      } else miss.push(financial ? "ROE" : "ROCE");
    } else miss.push(financial ? "ROE" : "ROCE");

    const retSeries = fys.map((fy, i) => (financial ? roe(fy, prevAdjacent(fys, i)) : (fy.ebit != null ? roce(fy, prevAdjacent(fys, i)) : null))).slice(-10);
    const avgRet = mean(retSeries);
    if (avgRet !== null) {
      score += bandScore(avgRet, 8, 25, 8) ?? 0;
      evidence.push(`${financial ? "ROE" : "ROCE"} 10-yr average = ${avgRet.toFixed(1)}%`);
    } else miss.push("10-yr average return");

    why.push(
      financial
        ? "For lenders the capital-return lens is ROE on net worth — the number management can actually compound."
        : "High ROCE/ROIC is the engine of long-term compounding: every retained rupee earns a high return rather than sitting in assets."
    );
    components.push({
      key: "roce-roic",
      label,
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" "),
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `${label}: ${m}`));
  }

  {
    const max = 15;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];

    const cfoPat = mean(
      fys.slice(-5).map((fy) => (fy.pat != null && fy.pat > 0 ? safeDiv(fy.cfo ?? null, fy.pat) : null))
    );
    if (cfoPat !== null) {
      score += bandScore(cfoPat, 0.5, 1.0, 8) ?? 0;
      evidence.push(`5-yr avg CFO/PAT = ${cfoPat.toFixed(2)}×`);
      if (cfoPat < 0.7) why.push("Cash conversion is weak — profits are tied up in working capital; investigate receivables and inventory trends.");
    } else miss.push("CFO/PAT");

    if (financial) {

      const divYears = fys.filter((fy) => (fy.dividendPerShare ?? 0) > 0).length;
      score += bandScore(divYears, 0, 8, 7) ?? 0;
      evidence.push(`Payout in ${divYears}/${fys.length} years (lender cash-return proxy)`);
      why.push("For lenders, cash quality is proxied by demonstrated payout capacity since loan growth absorbs operating cash by design.");
    } else {
      const fcfConv = mean(
        fys.slice(-3).map((fy) => (fy.pat != null && fy.pat > 0 ? safeDiv(fy.fcf ?? null, fy.pat) : null))
      );
      if (fcfConv !== null) {
        score += bandScore(fcfConv * 100, 15, 75, 7) ?? 0;
        evidence.push(`3-yr FCF/PAT = ${(fcfConv * 100).toFixed(0)}%`);
      } else miss.push("FCF conversion");
      if (!why.length) why.push("Quality businesses convert profit to cash; capital-hungry models show it in weak conversion.");
    }
    components.push({
      key: "cashflow-quality",
      label: "Cash-Flow Quality",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "Quality businesses convert profit to cash; capital-hungry models show it in weak conversion.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Cash-flow quality: ${m}`));
  }

  {
    const max = 15;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];

    if (financial) {
      const eqCagr = fieldCagr(fys, "equity", 10);
      if (eqCagr !== null) {
        score += bandScore(eqCagr, 0, 12, 10) ?? 0;
        evidence.push(`Net worth CAGR 10Y = ${eqCagr.toFixed(1)}%`);
      } else miss.push("Equity CAGR");
      const divYears = fys.filter((fy) => (fy.dividendPerShare ?? 0) > 0).length;
      score += bandScore(divYears, 0, 8, 5) ?? 0;
      why.push("Lender balance-sheet strength = compounding book without repeated emergency dilution; leverage itself is not penalised.");
    } else {
      const de = latest ? debtToEquity(latest) : null;
      if (de !== null) {
        score += inverseBandScore(de, 0.05, 1.5, 7) ?? 0;
        evidence.push(`Debt/Equity ${de.toFixed(2)}×`);
      } else miss.push("Debt/Equity");
      const nd = latest ? netDebt(latest) : null;
      if (nd !== null) {
        const netCash = nd < 0;
        score += netCash ? 4 : 0;
        evidence.push(netCash ? `Net cash ₹${Math.abs(nd).toLocaleString("en-IN")} cr` : `Net debt ₹${nd.toLocaleString("en-IN")} cr`);
        if (!netCash) why.push("The company runs net debt — fine if returns exceed the cost of debt, but it removes flexibility in downturns.");
      } else miss.push("Net debt");
      const ic = latest ? interestCoverage(latest) : null;
      if (ic !== null) {
        score += bandScore(ic, 1.5, 6, 4) ?? 0;
        evidence.push(`Interest coverage ${ic.toFixed(1)}×`);
      } else miss.push("Interest coverage");
      if (!why.length) why.push("A strong balance sheet funds growth internally and survives downturns without dilution.");
    }
    components.push({
      key: "balance-sheet",
      label: "Balance-Sheet Strength",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "A strong balance sheet funds growth internally and survives downturns without dilution.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Balance-sheet strength: ${m}`));
  }

  {
    const max = 10;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];

    if (financial) {

      const margins = fys.map((fy) => (fy.pat != null && fy.revenue != null && fy.revenue > 0 ? (fy.pat / fy.revenue) * 100 : null));
      const m = mean(margins);
      const sd = stdev(margins);
      if (m !== null && sd !== null) {
        score += bandScore(m, 5, 20, 6) ?? 0;
        score += inverseBandScore(sd, 3, 15, 4) ?? 0;
        evidence.push(`Net margin avg ${m.toFixed(1)}%, σ ${sd.toFixed(1)}pp`);
      } else miss.push("Net margin stability");
    } else {
      const margins = fys.map((fy) => (fy.ebitda != null && fy.revenue != null && fy.revenue > 0 ? (fy.ebitda / fy.revenue) * 100 : null));
      const m = mean(margins);
      const sd = stdev(margins);
      if (m !== null) {
        score += bandScore(m, 8, 25, 6) ?? 0;
        evidence.push(`EBITDA margin avg ${m.toFixed(1)}%`);
      } else miss.push("EBITDA margin");
      if (sd !== null) {
        score += inverseBandScore(sd, 3, 15, 4) ?? 0;
        evidence.push(`margin volatility σ = ${sd.toFixed(1)}pp`);
        if (sd > 10) why.push("Margins swing hard across the cycle — pricing power is limited (commodity-like economics).");
      } else miss.push("Margin volatility");
      if (!why.length) why.push("Stable, healthy margins indicate pricing power and cost discipline.");
    }
    components.push({
      key: "margin-stability",
      label: "Margin Stability",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "Stable, healthy margins indicate pricing power and cost discipline.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Margin stability: ${m}`));
  }

  {
    const moat = profile.moatScore;
    if (typeof moat === "number" && Number.isFinite(moat)) {
      const evidence: string[] = [
        `Documented moat score ${moat}/10 (distribution, brands, switching costs, scale, licences)`,
      ];
      components.push({
        key: "competitive-advantage",
        label: "Competitive Advantage",
        score: moat,
        max: 10,
        why: "The moat score is a documented qualitative input (see the profile's moat notes) — it is shown separately so you can challenge it rather than letting the model hide it inside a formula.",
        evidence,
      });
    } else {
      missing.push("Competitive advantage: documented moat score (not documented)");
    }
  }

  {
    const max = 10;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];

    const phFirst = fys[0]?.promoterHolding ?? null;
    const phLast = latest?.promoterHolding ?? null;
    if (phLast !== null && phFirst !== null) {
      const drift = phLast - phFirst;
      score += bandScore(drift, -8, 4, 4) ?? 0;
      evidence.push(`Promoter holding ${phFirst.toFixed(1)}% → ${phLast.toFixed(1)}% over the record`);
      if (drift < -4) why.push("Promoter holding has fallen materially — check whether value is being shared out or cashed out.");
    } else {
      score += 2.5;
      evidence.push("No identifiable promoter — institutionally/professionally owned (neutral credit)");
      miss.push("Promoter holding (not applicable)");
    }

    const pledge = latest?.promoterPledge ?? null;
    if (pledge !== null && phLast !== null) {
      score += inverseBandScore(pledge, 0, 50, 3) ?? 0;
      evidence.push(`Promoter pledge ${pledge.toFixed(0)}% of holding`);
      if (pledge > 20) why.push("Significant promoter pledge — a transmission channel for stress; investigate the purpose and the collateral chain.");
    } else if (pledge === null && phLast !== null) {
      miss.push("Pledge disclosure");
    } else {
      score += 2;
      miss.push("Pledge (not applicable)");
    }

    const dil = sharesCagr(fys, 10);
    if (dil !== null) {
      score += inverseBandScore(dil, 0, 6, 3) ?? 0;
      evidence.push(`Share count CAGR 10Y ${dil.toFixed(1)}%/yr`);
      if (dil > 4) why.push("Persistent dilution — per-share value compounding lags business growth; check whether raises funded growth or survival.");
    } else miss.push("Share count history");

    components.push({
      key: "management",
      label: "Management & Capital Allocation",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "Capital allocation is judged by what management did, not what they said: holding stability, pledge, dilution and payout record.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Management: ${m}`));
  }

  const applicableMax = components.reduce((s, c) => s + c.max, 0);

  const raw = components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
  const total = applicableMax > 0 ? Math.round((raw / applicableMax) * 100) : 0;
  const grade: ScoreResult["grade"] =
    total >= 85 ? "Excellent" : total >= 70 ? "Good" : total >= 55 ? "Average" : total >= 40 ? "Weak" : "Poor";

  const ranked = [...components].filter((c) => c.max > 0).sort((a, b) => b.score / b.max - a.score / a.max);
  const summary = `Business Quality ${total}/100 (${grade}) — this measures the BUSINESS, not the price. Strongest: ${ranked[0]?.label ?? "—"}; weakest: ${ranked[ranked.length - 1]?.label ?? "—"}. A great score at a rich price is a HOLD judgment, not a buy; a middling score at a deep discount may still be a value trap — read the WHY on each pillar.`;

  const confidence: ScoreConfidenceResult | null = scoreConfidence({
    score: total,
    maxScore: 100,
    components: components.map((c) => ({ score: c.score, max: c.max, missing: c.missing })),
    stalenessMonths: qualityOpts.stalenessMonths ?? null,
    effectiveBreadthN: qualityOpts.effectiveBreadthN ?? null,
    priceAgeDays: qualityOpts.priceAgeDays ?? null,
  });

  return { total, grade, summary, components, missingData: missing, ...(confidence ? { confidence } : {}) };
}
