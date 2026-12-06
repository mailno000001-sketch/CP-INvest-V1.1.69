import type { CompanyProfile, YearlyFinancials, ValuationAssessment, ValuationMultiple } from "./types";
import { mean, safeDiv, prevAdjacent } from "./math";
import { roe, fieldCagr } from "./metrics";
import { industryGroup, industryNote } from "./industry";

export interface SectorMedians {
  pe?: number | null;
  evEbitda?: number | null;
  pb?: number | null;
}

export function assessValuation(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  sectorMedians: SectorMedians
): ValuationAssessment {
  const financial = profile.companyType === "financial";
  const group = industryGroup(profile);
  const latest = fys[fys.length - 1];
  const mcap = profile.marketCapCr ?? null;
  const assumptions: string[] = [];
  const multiples: ValuationMultiple[] = [];

  if (!latest || mcap === null) {
    return {
      multiples: [],
      intrinsicValuePerShare: null,
      intrinsicValuePerShareRange: null,
      marginOfSafetyPct: null,
      method: "Insufficient data for valuation",
      assumptions: [],
      industryNotes: industryNote(profile),
      verdict: "Cannot assess",
      why: "Market data or the latest annual result is unavailable — no valuation is attempted. Missing data is never estimated.",
    };
  }

  const pat3 = (() => {
    const pats = fys.slice(-3).map((f) => f.pat ?? null).filter((p): p is number => p !== null);
    return pats.length ? mean(pats) : null;
  })();
  const normalizedPat = group === "cyclical" ? (pat3 ?? latest.pat ?? null) : (latest.pat ?? null);

  const peRaw = safeDiv(mcap, normalizedPat ?? null);
  const pe = peRaw !== null && peRaw > 0 ? peRaw : null;
  multiples.push({
    name: "P/E",
    value: pe,
    sectorMedian: sectorMedians.pe ?? null,
    interpretation:
      group === "cyclical"
        ? "Computed on 3-year NORMALISED earnings (cyclicals earn peak profits at the worst prices to pay)."
        : "Price relative to the latest full-year earnings.",
    unavailableReason: pe === null ? (normalizedPat ?? latest.pat) === null ? "Earnings unavailable or negative — P/E is not meaningful" : "Earnings too small/negative for a meaningful P/E" : undefined,
  });

  if (!financial) {
    const ev = (() => {
      const td = latest.totalDebt ?? null;
      const nd = td !== null ? td - (latest.cash ?? 0) : null;
      return mcap + (nd ?? 0);
    })();
    const evEbitdaRaw = safeDiv(ev, latest.ebitda ?? null);
    multiples.push({
      name: "EV/EBITDA",
      value: evEbitdaRaw !== null && evEbitdaRaw > 0 ? evEbitdaRaw : null,
      sectorMedian: sectorMedians.evEbitda ?? null,
      interpretation: "Enterprise value (market cap + net debt) per unit of pre-depreciation operating profit — capital-structure neutral.",
      unavailableReason: (latest.ebitda ?? null) === null ? "EBITDA not disclosed (common for banks/NBFCs)" : undefined,
    });
    const pFcfRaw = safeDiv(mcap, latest.fcf ?? null);
    multiples.push({
      name: "P/FCF",
      value: pFcfRaw !== null && pFcfRaw > 0 ? pFcfRaw : null,
      interpretation: "Price per rupee of post-capex free cash flow — the cleanest cash-based multiple.",
      unavailableReason: (latest.fcf ?? null) === null ? "FCF not available" : "FCF is negative — P/FCF not meaningful",
    });
    const fcfYieldRaw = safeDiv(latest.fcf ?? null, mcap);
    multiples.push({
      name: "FCF yield",
      value: fcfYieldRaw !== null ? fcfYieldRaw * 100 : null,
      interpretation: "Free cash flow / market cap — compare with bond yields to sense-check equity risk compensation.",
    });
  } else {
    const pbRaw = safeDiv(mcap, latest.equity ?? null);
    multiples.push({
      name: "P/B",
      value: pbRaw !== null && pbRaw > 0 ? pbRaw : null,
      sectorMedian: sectorMedians.pb ?? null,
      interpretation: "For lenders, price-to-book versus the return on that book is the primary valuation lens.",
    });
    const roeLatest = roe(latest, prevAdjacent(fys, fys.length - 1));
    multiples.push({
      name: "ROE",
      value: roeLatest,
      interpretation: "Return the book earns — the engine that justifies (or fails to justify) the P/B multiple.",
    });
  }

  const R = 12.5;
  let iv: number | null = null;
  let method: string;
  const revCagr10 = fieldCagr(fys, "revenue", 10);

  if (financial) {

    const roe5 = (() => {
      const vals: (number | null)[] = [];
      const start = Math.max(1, fys.length - 5);
      for (let i = start; i < fys.length; i++) vals.push(roe(fys[i], prevAdjacent(fys, i)));
      return mean(vals);
    })();
    const g = Math.min((revCagr10 ?? 8) * 0.5, 8);
    const roeUse = roe5 ?? null;
    if (roeUse !== null && (latest.equity ?? null) !== null && R - g > 0.5) {
      const justifiedPb = Math.max((roeUse - g) / (R - g), 0.5);
      iv = (latest.equity as number) * justifiedPb;
      method = `Justified P/B model: net worth × (ROE₅ − g)/(r − g), ROE₅ = ${roeUse.toFixed(1)}%, g = ${g.toFixed(1)}%, r = ${R}% → justified P/B ${justifiedPb.toFixed(2)}×`;
      assumptions.push(
        `ROE (5-yr average) = ${roeUse.toFixed(1)}%`,
        `Sustainable growth g = ${g.toFixed(1)}% (half of 10-yr revenue CAGR, capped 8%)`,
        `Required return r = ${R}% (long-run India equity return assumption)`
      );
    } else {
      method = "Book-value lens (insufficient ROE history for justified P/B)";
      iv = (latest.equity as number) ?? null;
    }
  } else {
    const fcf3 = (() => {
      const arr = fys.slice(-3).map((f) => f.fcf ?? null).filter((v): v is number => v !== null);
      return arr.length ? mean(arr) : null;
    })();
    const oe = (() => {
      if (fcf3 !== null && fcf3 > 0) return { value: fcf3, label: "3-yr average FCF" };
      if (pat3 !== null && pat3 > 0) return { value: pat3, label: "3-yr average PAT (FCF unavailable or negative)" };
      return null;
    })();
    const g = Math.min((revCagr10 ?? 8) * 0.5, 7);
    if (oe && R - g > 0.5) {
      iv = (oe.value * (1 + g / 100)) / ((R - g) / 100);
      method = `Gordon-style earnings-power model: ${oe.label} × (1+g)/(r−g), g = ${g.toFixed(1)}%, r = ${R}%`;
      assumptions.push(
        `Owner earnings proxy = ${oe.label} = ₹${oe.value.toFixed(0)} cr`,
        `Sustainable growth g = ${g.toFixed(1)}% (half of 10-yr revenue CAGR${revCagr10 === null ? ", unavailable → default 8%" : ""}, capped 7%)`,
        `Required return r = ${R}% (long-run India equity return assumption)`,
        group === "cyclical" ? "Cyclical: earnings normalised over 3 years to avoid peak-cycle valuation" : ""
      );
    } else {
      method = "Earnings-power model not applicable (losses or insufficient data)";
      iv = null;
    }
  }

  let mos: number | null = null;
  let mosCapped = false;
  let ivPerShare: number | null = null;
  let range: [number, number] | null = null;
  if (iv !== null && iv > 0 && mcap !== null) {

    const mosUncapped = ((iv - mcap) / iv) * 100;
    mosCapped = Math.abs(mosUncapped) > 80;
    mos = Math.max(-80, Math.min(80, mosUncapped));
    if (latest.shares != null && latest.shares > 0) {
      ivPerShare = iv / latest.shares;
      range = [ivPerShare * 0.8, ivPerShare * 1.2];
    }
    assumptions.push("Range shown = IV ±20% (intrinsic value is a range, not a point)");
    assumptions.push("Margin of safety display is capped at ±80%");
  } else if (iv !== null && iv <= 0 && mcap !== null) {

    assumptions.push("Intrinsic value is non-positive (negative net worth / loss-making base) — valuation not assessable");
    mos = null;
    iv = null;
    ivPerShare = null;
    range = null;
    method = `${method} — refused: non-positive intrinsic value`;
  }

  const verdict: ValuationAssessment["verdict"] = (() => {
    if (mos === null) return "Cannot assess";
    if (mos >= 25) return "Potentially undervalued";
    if (mos >= -10) return "Reasonably valued";
    return "Richly valued";
  })();

  const why = (() => {
    const priceNote = profile.price != null ? ` at ₹${profile.price.toFixed(1)} (market cap ₹${(mcap ?? 0).toLocaleString("en-IN")} cr)` : "";
    if (mos === null) {
      return `Valuation cannot be assessed on available data${priceNote}. This is itself information: when the model refuses to value a business, the reason (losses, missing data) is usually the finding.`;
    }
    const mosText = `Estimated intrinsic value ₹${(iv ?? 0).toLocaleString("en-IN")} cr (₹${(ivPerShare ?? 0).toFixed(0)}/share) vs market cap ₹${(mcap ?? 0).toLocaleString("en-IN")} cr${priceNote} → margin of safety ${mos.toFixed(0)}%${mosCapped ? " (display capped at ±80% — the raw gap is far larger)" : ""}.`;
    switch (verdict) {
      case "Potentially undervalued":
        return `${mosText} The price sits meaningfully below the estimate — a margin of safety IF the assumptions hold. Stress-test g and r before trusting it; cheap can mean the market knows something the model doesn't.`;
      case "Reasonably valued":
        return `${mosText} Price and estimate are within tolerance of each other — this is a fair-price zone, not a bargain zone. Quality matters more than price here.`;
      case "Richly valued":
        return `${mosText} The price is above the estimated intrinsic value. Even an excellent business is a mediocre investment at this price — you are paying for perfection, and assumptions must ALL hold.`;
      default:
        return `${mosText}`;
    }
  })();

  return {
    multiples,
    intrinsicValuePerShare: ivPerShare,
    intrinsicValuePerShareRange: range,
    marginOfSafetyPct: mos,
    method,
    assumptions: assumptions.filter(Boolean),
    industryNotes: industryNote(profile),
    verdict,
    why,
  };
}
