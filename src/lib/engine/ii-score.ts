import type {
  CompanyProfile,
  YearlyFinancials,
  ScoreResult,
  ScoreComponent,
  ValuationAssessment,
} from "./types";
import { mean, stdev, safeDiv, prevAdjacent } from "./math";
import { softBandScore, softInverseBandScore } from "./math";
import { scoreConfidence, type ScoreConfidenceResult } from "./score-confidence";
import { debtToEquity, interestCoverage, netDebtToEbitda, roe, roce, fieldCagr, latestWith } from "./metrics";
import { industryGroup, type IndustryGroup } from "./industry";

const bandScore = softBandScore;
const inverseBandScore = softInverseBandScore;

export interface IiScoreOpts {

  stalenessMonths?: number | null;

  effectiveBreadthN?: number | null;

  priceAgeDays?: number | null;

  gsecYieldPct?: number | null;
}

interface Ctx {
  profile: CompanyProfile;
  fys: YearlyFinancials[];
  valuation: ValuationAssessment;
  group: IndustryGroup;
  financial: boolean;
}

function pctYears(condition: (fy: YearlyFinancials) => boolean | null, fys: YearlyFinancials[]): { count: number; total: number } {
  let count = 0;
  let total = 0;
  for (const fy of fys) {
    const r = condition(fy);
    if (r === null) continue;
    total++;
    if (r) count++;
  }
  return { count, total };
}

export function defensiveVerdictOf(total: number | null): string {
  if (total === null || total === undefined || Number.isNaN(total)) return "DATA GAP";
  if (total >= 70) return "PASS";
  if (total >= 55) return "NEAR PASS";
  return "FAIL";
}

export function intelligentInvestorScore(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  valuation: ValuationAssessment,
  opts: IiScoreOpts = {}
): ScoreResult {
  const group = industryGroup(profile);
  const ctx: Ctx = { profile, fys, valuation, group, financial: profile.companyType === "financial" };
  const components: ScoreComponent[] = [];
  const missing: string[] = [];

  const latest = fys[fys.length - 1];
  const latestRoce = latestWith(fys, "ebit");
  const roceLatest = ctx.financial
    ? latest ? roe(latest, prevAdjacent(fys, fys.length - 1)) : null
    : latestRoce ? roce(latestRoce, prevAdjacent(fys, fys.indexOf(latestRoce))) : null;

  {
    let score = 0;
    let max = 0;
    const why: string[] = [];
    const evidence: string[] = [];
    const miss: string[] = [];

    if (ctx.financial) {

      max = 25;
      if (roceLatest !== null) {
        const s = bandScore(roceLatest, 6, 16, 10) ?? 0;
        score += s;
        evidence.push(`Latest ROE ${roceLatest.toFixed(1)}% (bank capital-return lens)`);
      } else miss.push("ROE");
      const equity10y = fieldCagr(fys, "equity", 10);
      if (equity10y !== null) {
        const s = bandScore(equity10y, 2, 12, 15) ?? 0;
        score += s;
        evidence.push(`Net worth CAGR 10Y ${equity10y.toFixed(1)}% — book compounding pace`);
      } else miss.push("Equity 10Y CAGR");
      why.push(
        "For lenders, financial strength is judged on return on equity and steady book compounding — leverage (deposits) is the business model, not a risk metric."
      );
      if (roceLatest !== null && roceLatest < 0)
        why.push("ROE is negative — the lender is destroying book value.");
    } else {
      const ic = latest ? interestCoverage(latest) : null;
      const de = latest ? debtToEquity(latest) : null;
      const nde = latest ? netDebtToEbitda(latest) : null;

      if (ic !== null) {
        max += 10;
        const s = bandScore(ic, 1.5, 6, 10) ?? 0;
        score += s;
        evidence.push(`Interest coverage ${ic.toFixed(1)}× (EBIT / finance cost)`);
        if (ic < 2) why.push("Interest coverage below 2× — earnings are vulnerable to a demand dip or a rate rise.");
      } else miss.push("Interest coverage");

      if (de !== null) {
        max += 8;
        const s = inverseBandScore(de, 0.1, 1.6, 8) ?? 0;
        score += s;
        evidence.push(`Debt/Equity ${de.toFixed(2)}×`);
        if (de > 1) why.push("Debt exceeds equity — balance sheet is not defensive.");
      } else miss.push("Debt/Equity");

      if (nde !== null) {
        max += 7;
        const s = inverseBandScore(nde, 0, 3, 7) ?? 0;
        score += s;
        evidence.push(`Net debt / EBITDA ${nde.toFixed(2)}×`);
      } else miss.push("Net debt/EBITDA");

      why.push(
        "Financial strength is scored from interest coverage, debt/equity and net debt/EBITDA of the latest year — the defensive foundation of the score."
      );
    }
    if (miss.length) missing.push(...miss.map((m) => `Financial strength: ${m}`));
    components.push({
      key: "financial-strength",
      label: "Financial Strength",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" "),
      evidence,
      missing: miss.length ? miss : undefined,
    });
  }

  {
    const max = 20;
    const evidence: string[] = [];
    const why: string[] = [];
    const miss: string[] = [];

    const profitable = pctYears((fy) => (fy.pat === null || fy.pat === undefined ? null : fy.pat > 0), fys);
    let score = 0;
    if (profitable.total > 0) {
      score += bandScore((profitable.count / profitable.total) * 100, 60, 100, 10) ?? 0;
      evidence.push(`Profitable in ${profitable.count} of ${profitable.total} years`);
    } else miss.push("PAT record");

    const epsGrowth: number[] = [];
    for (let i = 1; i < fys.length; i++) {
      const p = prevAdjacent(fys, i);
      if (!p || fys[i].eps == null || p.eps == null) continue;
      if ((p.eps as number) <= 0) continue;
      epsGrowth.push(((fys[i].eps as number) / (p.eps as number) - 1) * 100);
    }
    if (epsGrowth.length >= 4) {
      const posYears = epsGrowth.filter((g) => g > 0).length;
      score += bandScore((posYears / epsGrowth.length) * 100, 40, 90, 6) ?? 0;
      const sd = stdev(epsGrowth);
      if (sd !== null) {
        score += inverseBandScore(sd, 8, 60, 4) ?? 0;
        evidence.push(
          `EPS grew in ${posYears} of ${epsGrowth.length} years; volatility σ = ${sd.toFixed(1)}pp`
        );
      }
      if (sd !== null && sd > 40)
        why.push("Earnings swing widely year to year — typical of cyclicality; the defensive investor should normalise across a cycle.");
    } else {
      score += 5;
      miss.push("EPS growth history (short record)");
      evidence.push("EPS growth history too short for consistency scoring");
    }

    if (ctx.group === "cyclical") {
      why.push(
        "Cyclical company: stability is judged with the understanding that a single bad year is normal — but the 10-year record still has to show recovery, not decay."
      );
    }

    components.push({
      key: "earnings-stability",
      label: "Earnings Stability",
      score: Math.round(score),
      rawScore: score,
      max,
      why:
        why.join(" ") ||
        "Earnings stability rewards unbroken profitability and steady per-share compounding — the bedrock of the defensive criteria.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Earnings stability: ${m}`));
  }

  {
    const max = 10;
    let score = 0;
    const evidence: string[] = [];
    const miss: string[] = [];
    const why: string[] = [];

    const cfoPat = mean(
      fys.slice(-5).map((fy) => (fy.pat != null && fy.pat > 0 ? safeDiv(fy.cfo ?? null, fy.pat) : null))
    );
    if (cfoPat !== null) {

      score += bandScore(cfoPat, 0.5, 0.95, 6) ?? 0;
      evidence.push(`5-yr average CFO/PAT = ${cfoPat.toFixed(2)}×`);
      if (cfoPat < 0.7)
        why.push("Operating cash persistently trails reported profit — accrual-heavy earnings; verify receivables and inventory build-up.");
    } else miss.push("CFO/PAT");

    const latest2 = fys[fys.length - 1];
    const gwRatio = safeDiv(latest2?.goodwill ?? null, latest2?.equity ?? null);
    if (gwRatio !== null) {
      score += inverseBandScore(gwRatio * 100, 5, 60, 4) ?? 0;
      evidence.push(`Goodwill = ${(gwRatio * 100).toFixed(0)}% of net worth`);
      if (gwRatio > 0.5)
        why.push("More than half of net worth is acquisition goodwill — value depends on acquisition economics holding up.");
    } else miss.push("Goodwill/equity");

    components.push({
      key: "balance-sheet-quality",
      label: "Balance-Sheet Quality",
      score: Math.round(score),
      rawScore: score,
      max,
      why:
        why.join(" ") ||
        "Balance-sheet quality checks whether profits convert to cash and whether net worth is operating assets rather than acquisition goodwill.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Balance-sheet quality: ${m}`));
  }

  {
    let max = 15;
    let score = 0;
    const evidence: string[] = [];
    const why: string[] = [];
    const miss: string[] = [];

    if (ctx.financial) {

      max = 8;
      const divYears = fys.filter((fy) => (fy.dividendPerShare ?? 0) > 0).length;
      score += bandScore(divYears, 0, 8, 8) ?? 0;
      evidence.push(`Dividends paid in ${divYears} of ${fys.length} years (bank payout capacity)`);
      why.push(
        "Free cash flow is not meaningful for lenders (loan growth is the reinvestment), so cash generation is scored on demonstrated payout capacity."
      );
      miss.push("FCF (not meaningful for financials)");
    } else {
      const last5 = fys.slice(-5);
      const fcfPos = last5.filter((fy) => (fy.fcf ?? null) !== null && (fy.fcf as number) > 0).length;
      const fcfKnown = last5.filter((fy) => (fy.fcf ?? null) !== null).length;
      if (fcfKnown > 0) {
        score += bandScore((fcfPos / fcfKnown) * 100, 20, 100, 8) ?? 0;
        evidence.push(`Positive free cash flow in ${fcfPos} of ${fcfKnown} last years`);
        if (fcfPos <= 2)
          why.push("Free cash flow is negative most years — growth (or survival) is being funded by debt or equity, not internally.");
      } else miss.push("FCF record");

      const fcfConv = mean(
        fys.slice(-3).map((fy) => (fy.pat != null && fy.pat > 0 ? safeDiv(fy.fcf ?? null, fy.pat) : null))
      );
      if (fcfConv !== null) {
        score += bandScore(fcfConv * 100, 20, 80, 7) ?? 0;
        evidence.push(`3-yr FCF/PAT conversion = ${(fcfConv * 100).toFixed(0)}%`);
      } else miss.push("FCF conversion");
      if (!why.length)
        why.push("Cash generation checks whether accounting profit turns into distributable cash after reinvestment.");
    }
    components.push({
      key: "cash-generation",
      label: "Cash Generation",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "Cash generation checks whether accounting profit turns into distributable cash after reinvestment.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Cash generation: ${m}`));
  }

  {
    const max = 20;
    let score = 0;
    const evidence: string[] = [];
    const why: string[] = [];
    const miss: string[] = [];

    const mos = valuation.marginOfSafetyPct ?? null;
    if (mos !== null) {

      score += bandScore(mos, -25, 25, 10) ?? 0;
      evidence.push(`Margin of safety vs intrinsic-value estimate: ${mos.toFixed(0)}%`);
      why.push(
        mos < 0
          ? "Price is ABOVE the estimated intrinsic value — negative margin of safety. Even quality is a poor investment at any price."
          : "Price sits below the estimated intrinsic value — the margin of safety is present (verify assumptions before relying on it)."
      );
    } else miss.push("Margin of safety");

    if (ctx.financial) {
      const pb = valuation.multiples.find((m) => m.name === "P/B");
      if (pb?.value !== null && pb?.value !== undefined) {
        score += inverseBandScore(pb.value, 1.2, 4.5, 6) ?? 0;
        evidence.push(`P/B ${pb.value.toFixed(2)}× (lender valuation lens)`);
      } else miss.push("P/B");
      why.push("For lenders, valuation is scored on price-to-book versus the return the book earns — P/E and EV/EBITDA do not apply.");
    } else {
      const pe = valuation.multiples.find((m) => m.name === "P/E");
      if (pe?.value !== null && pe?.value !== undefined) {
        const fairBand = group === "cyclical" ? [8, 22] : group === "consumer" ? [18, 45] : [12, 35];
        const groupCenter = (fairBand[0] + fairBand[1]) / 2;
        const sectorMedian = pe.sectorMedian != null && Number.isFinite(pe.sectorMedian) && pe.sectorMedian > 0 ? pe.sectorMedian : null;
        const blendedCenter = sectorMedian != null ? (groupCenter + sectorMedian) / 2 : groupCenter;
        const halfWidth = (fairBand[1] - fairBand[0]) / 2;
        const band = [Math.max(1, blendedCenter - halfWidth), blendedCenter + halfWidth] as const;
        score += inverseBandScore(pe.value, band[0], band[1], 6) ?? 0;
        evidence.push(
          `P/E ${pe.value.toFixed(1)}×${pe.sectorMedian ? ` vs sector median ${pe.sectorMedian.toFixed(1)}×` : ""} (${group} band ${band[0].toFixed(0)}–${band[1].toFixed(0)}×${sectorMedian != null ? " — the group band re-centered half-way toward the sector median" : ""})`
        );
        if (sectorMedian != null)
          why.push(
            `The fair-P/E band is anchored half-way toward the sector's own live median (${sectorMedian.toFixed(1)}×) — the same re-centering discipline the ranker applies to its ROCE anchors; the group band's width and edge discipline are preserved.`,
          );
        if (group === "consumer")
          why.push("Consumer compounds are allowed a quality premium in the band, but only within reason — pay up only for proven reinvestment runways.");
        if (group === "cyclical")
          why.push("Cyclical valuation uses a low multiple band — high P/Es at cycle peaks are traps, low P/Es at troughs can be genuine bargains.");
      } else miss.push("P/E");

      const fy = valuation.multiples.find((m) => m.name === "FCF yield");
      if (fy?.value !== null && fy?.value !== undefined) {
        const gsec = opts.gsecYieldPct != null && Number.isFinite(opts.gsecYieldPct) ? opts.gsecYieldPct : null;
        const lowEdge = gsec != null ? Math.max(0, Math.min(gsec - 1, 3)) : 0;
        score += bandScore(fy.value, lowEdge, 6, 4) ?? 0;
        evidence.push(
          `FCF yield ${fy.value.toFixed(1)}%${gsec != null ? ` (band floor anchored at the 10Y G-sec ${gsec.toFixed(1)}% − 1pp = ${lowEdge.toFixed(1)}%)` : ""}`
        );
      } else miss.push("FCF yield");
    }

    components.push({
      key: "valuation",
      label: "Valuation & Margin of Safety",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" ") || "Valuation is industry-adjusted and combined with the estimated margin of safety.",
      evidence,
      missing: miss.length ? miss : undefined,
    });
    if (miss.length) missing.push(...miss.map((m) => `Valuation: ${m}`));
  }

  {
    let max = 10;
    let score = 0;
    const evidence: string[] = [];
    const why: string[] = [];

    const divYears = fys.filter((fy) => (fy.dividendPerShare ?? null) !== null && fy.dividendPerShare! > 0).length;
    if (divYears === 0) {
      max = 0;
      why.push(
        "No dividends in the available record — this is a reinvestment-led growth company. The dividend weight is redistributed to the other components rather than penalising growth businesses (dividend history is only scored 'where relevant')."
      );
      evidence.push("0 dividend-paying years");
    } else {
      score += bandScore(divYears, 0, 8, 6) ?? 0;
      evidence.push(`Dividends paid in ${divYears} of ${fys.length} years`);
      const dps = fys.map((fy) => fy.dividendPerShare ?? null);
      const rising = (() => {
        let c = 0;
        for (let i = 1; i < dps.length; i++) {
          if (dps[i] === null || dps[i - 1] === null) continue;

          const y1 = fys[i].year;
          const y0 = fys[i - 1].year;
          if (y1 == null || y0 == null || y1 - y0 !== 1) continue;
          if ((dps[i] as number) >= (dps[i - 1] as number)) c++;
        }
        return c;
      })();
      score += bandScore(rising, 0, 7, 4) ?? 0;
      evidence.push(`Dividend per share maintained or raised in ${rising} sequential years`);
      why.push("Dividend record signals willingness to share cash and anchors management discipline.");
    }
    components.push({
      key: "dividend-history",
      label: "Dividend History",
      score: Math.round(score),
      rawScore: score,
      max,
      why: why.join(" "),
      evidence,
    });
  }

  const applicableMax = components.reduce((s, c) => s + c.max, 0);

  const raw = components.reduce((s, c) => s + (c.rawScore ?? c.score), 0);
  const total = applicableMax > 0 ? Math.round((raw / applicableMax) * 100) : 0;
  const grade: ScoreResult["grade"] =
    total >= 85 ? "Excellent" : total >= 70 ? "Good" : total >= 55 ? "Average" : total >= 40 ? "Weak" : "Poor";

  const confidence: ScoreConfidenceResult | null = scoreConfidence({
    score: total,
    maxScore: 100,
    components: components.map((c) => ({ score: c.score, max: c.max, missing: c.missing })),
    stalenessMonths: opts.stalenessMonths ?? null,
    effectiveBreadthN: opts.effectiveBreadthN ?? null,
    priceAgeDays: opts.priceAgeDays ?? null,
  });

  const topStrength = [...components].filter((c) => c.max > 0).sort((a, b) => b.score / b.max - a.score / a.max)[0];
  const topWeakness = [...components].filter((c) => c.max > 0).sort((a, b) => a.score / a.max - b.score / b.max)[0];

  const summary = `Defensive Strength score ${total}/100 (${grade}). Strongest pillar: ${topStrength?.label ?? "—"} (${topStrength ? Math.round((topStrength.score / topStrength.max) * 100) : 0}% of its weight). Weakest: ${topWeakness?.label ?? "—"} (${topWeakness ? Math.round((topWeakness.score / topWeakness.max) * 100) : 0}%). ${valuation.verdict === "Potentially undervalued" ? "Valuation screen currently works in its favour." : valuation.verdict === "Richly valued" ? "Valuation is the main drag on the score." : ""} This score measures balance-sheet safety and earnings durability FIRST and price SECOND — a high score is not a buy signal, a low score is a warning.`;

  return { total, grade, summary, components, missingData: missing, ...(confidence ? { confidence } : {}) };
}
