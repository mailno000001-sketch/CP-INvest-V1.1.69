import type {
  CompanyProfile,
  YearlyFinancials,
  FactorResult,
  FactorComponent,
} from "./types";

const DIVIDEND_CONSISTENCY_MAX = 100;

export function dividendConsistency(
  profile: CompanyProfile,
  financials: YearlyFinancials[]
): FactorResult {
  const window = financials.slice(-10);
  const tested = window.filter((f) => f.dividendPerShare != null);
  const yearsTested = tested.length;
  const yearsPaid = tested.filter((f) => (f.dividendPerShare as number) > 0).length;

  const components: FactorComponent[] = [];
  const last = window[window.length - 1];

  if (yearsTested === 0) {
    return {
      id: "dividend-consistency",
      score: null,
      max: DIVIDEND_CONSISTENCY_MAX,
      label: null,
      verdict: "No dividend-per-share data on record for any of the last 10 years — dividend discipline cannot be evaluated.",
      components: [],
      dataAvailability: "INSUFFICIENT",
      why: "DPS is not reported for any year in the window (live-imported rows often lack the dividend field); the engine refuses to guess.",
    };
  }

  const adjacent = (a: YearlyFinancials, b: YearlyFinancials): boolean =>
    a.year != null && b.year != null && a.year - b.year === 1;
  let streak = 0;
  for (let i = tested.length - 1; i > 0; i--) {
    const cur = tested[i];
    const prev = tested[i - 1];
    if (adjacent(cur, prev) && (cur.dividendPerShare as number) > (prev.dividendPerShare as number)) streak++;
    else break;
  }

  let cutsTotal = 0;
  let cutsRecent = 0;
  const latestYear = tested[tested.length - 1].year ?? null;
  for (let i = 1; i < tested.length; i++) {
    const cur = tested[i];
    const prev = tested[i - 1];
    const curD = cur.dividendPerShare as number;
    const prevD = prev.dividendPerShare as number;
    if (adjacent(cur, prev) && prevD > 0 && curD < prevD * 0.75) {
      cutsTotal++;
      const within5 = latestYear != null && cur.year != null ? latestYear - cur.year < 5 : i >= tested.length - 5;
      if (within5) cutsRecent++;
    }
  }

  const latest = last && last.dividendPerShare != null ? last : [...tested].reverse().find((f) => f.dividendPerShare != null);
  const payoutPct = latest && latest.dividendPerShare != null && latest.eps != null && latest.eps > 0
    ? (latest.dividendPerShare / latest.eps) * 100
    : null;
  const dpsLatest = latest?.dividendPerShare ?? null;
  const sharesLatest = latest?.shares ?? null;
  const yieldPct =
    profile.marketCapCr != null && profile.marketCapCr > 0 && dpsLatest != null && sharesLatest != null
      ? ((dpsLatest * sharesLatest) / profile.marketCapCr) * 100
      : profile.price != null && profile.price > 0 && dpsLatest != null
        ? (dpsLatest / profile.price) * 100
        : null;

  components.push({
    name: "Years paid (of tested)",
    pass: yearsPaid / yearsTested >= 0.8 ? true : yearsPaid === 0 ? false : null,
    value: `${yearsPaid}/${yearsTested}`,
    detail: `${yearsPaid} of the last ${yearsTested} reported years paid a dividend (only years with a reported DPS are tested; ${10 - yearsTested || "0"} of the 10-year window had no DPS data).`,
  });
  components.push({
    name: "Consecutive growth years",
    pass: streak >= 3 ? true : streak > 0 ? null : false,
    value: `${streak} yrs`,
    detail: streak > 0
      ? `DPS has risen ${streak} year${streak === 1 ? "" : "s"} in a row into ${latest?.fiscalYear ?? "the latest FY"}.`
      : "No trailing run of rising dividends (flat, cut or first-year payout).",
  });
  components.push({
    name: "Cuts > 25%",
    pass: cutsRecent === 0 ? true : cutsRecent <= 1 ? null : false,
    value: `${cutsTotal} total (${cutsRecent} in last 5 tested)`,
    detail: cutsTotal === 0
      ? "No year-on-year dividend cut deeper than 25% in the tested window."
      : `${cutsTotal} cut${cutsTotal === 1 ? "" : "s"} deeper than 25% on record${cutsRecent ? `, ${cutsRecent} within the last 5 tested years` : ""} — a cut is a signal to re-read the thesis, not automatically a verdict.`,
  });
  components.push({
    name: "Payout ratio (latest FY)",
    pass: null,
    value: payoutPct == null ? null : `${payoutPct.toFixed(0)}%`,
    detail: payoutPct == null
      ? "DPS or EPS not available for the latest paid year — payout left null, never assumed."
      : `DPS ₹${dpsLatest!.toFixed(2)} ÷ EPS ₹${latest!.eps!.toFixed(2)} = ${payoutPct.toFixed(0)}% of earnings paid out${payoutPct > 80 ? " (high — little retained buffer)" : payoutPct < 20 ? " (low — most earnings retained)" : ""}.`,
  });
  components.push({
    name: "Current yield",
    pass: null,
    value: yieldPct == null ? null : `${yieldPct.toFixed(2)}%`,
    detail: yieldPct == null
      ? "Market cap, price, shares or DPS unavailable — yield left null."
      : `DPS ₹${dpsLatest!.toFixed(2)} on ${profile.marketCapCr != null ? `market cap ₹${profile.marketCapCr.toLocaleString("en-IN")} cr` : `price ₹${profile.price!.toFixed(1)}`} = ${yieldPct.toFixed(2)}%${yieldPct > 6 ? " (very high — check sustainability, not just the sticker)" : ""}.`,
  });

  const paidRatio = yearsPaid / yearsTested;
  const streakRatio = Math.min(streak, 5) / 5;

  const cutPenalty = yearsPaid === 0 ? 0 : Math.max(0, 1 - cutsRecent / 3);
  const score = Math.round(50 * paidRatio + 30 * streakRatio + 20 * cutPenalty);

  const paidPct = yearsTested > 0 ? (yearsPaid / yearsTested) * 100 : 0;
  const isCompounder = paidRatio >= 0.8 && streak >= 3 && cutsRecent === 0;
  const verdict = isCompounder
    ? `Dividend Compounder — paid in ${paidPct.toFixed(0)}% of tested years, ${streak} consecutive growth years, no recent cuts${yieldPct != null ? `, yielding ${yieldPct.toFixed(2)}%` : ""}.`
    : yearsPaid === 0
      ? `Non-payer — no dividend in any of the ${yearsTested} tested years${payoutPct != null ? "" : "; judge management purely on reinvestment returns"}.`
      : `Paying but irregular — ${paidPct.toFixed(0)}% of tested years paid${streak > 0 ? `, ${streak}-year growth streak` : ", no growth streak"}${cutsRecent ? `, ${cutsRecent} recent cut${cutsRecent === 1 ? "" : "s"} > 25%` : ""}.`;

  const label = isCompounder
    ? `DIVIDEND COMPOUNDER (${score}/100)`
    : yearsPaid === 0
      ? `NON-PAYER (${score}/100)`
      : `IRREGULAR (${score}/100)`;

  const windowRows = Math.min(10, financials.length);
  const availability: FactorResult["dataAvailability"] =
    yearsTested >= windowRows ? "FULL" : "PARTIAL";

  return {
    id: "dividend-consistency",
    score,
    max: DIVIDEND_CONSISTENCY_MAX,
    label,
    verdict,
    components,
    dataAvailability: availability,
    why:
      `score = 50 × years-paid ratio + 30 × growth-streak ratio (capped at 5) + 20 × no-recent-cuts — transparent, no hidden weights. ` +
      `${yearsTested} of the last ${windowRows} window years had reported DPS${yearsTested < windowRows ? ` (PARTIAL — ${windowRows - yearsTested} year(s) missing DPS data are excluded from every ratio, never counted as zero)` : ""}. ` +
      `Payout ratio and yield reported only where derivable (DPS, EPS, shares, market cap).`,
  };
}
