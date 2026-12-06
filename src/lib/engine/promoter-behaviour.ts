import type {
  CompanyProfile,
  YearlyFinancials,
  FactorResult,
  FactorComponent,
} from "./types";

const PROMOTER_BEHAVIOUR_MAX = 100;

export function promoterBehaviour(
  _profile: CompanyProfile,
  financials: YearlyFinancials[]
): FactorResult {
  const window = financials.slice(-4);
  const holdingSeries = window.filter((f) => f.promoterHolding != null);
  const latest = holdingSeries[holdingSeries.length - 1];

  if (!latest || holdingSeries.length === 0) {
    return {
      id: "promoter-behaviour",
      score: null,
      max: PROMOTER_BEHAVIOUR_MAX,
      label: null,
      verdict:
        "Promoter shareholding data is missing for every year on record — behaviour cannot be read. Live-imported rows frequently lack the shareholding series; this stays honestly unassessed rather than neutral.",
      components: [],
      dataAvailability: "INSUFFICIENT",
      why: "promoterHolding is null for all years in the window; the engine never fabricates a 'neutral' 0 score from absent data.",
    };
  }

  const components: FactorComponent[] = [];

  const base = holdingSeries.length >= 2 ? holdingSeries[0] : undefined;
  const deltaHold =
    base && base.year !== latest.year && latest.promoterHolding != null && base.promoterHolding != null
      ? latest.promoterHolding - base.promoterHolding
      : null;
  const spanYears = base && deltaHold != null ? latest.year - base.year : null;
  const baseHold = base?.promoterHolding ?? null;

  components.push({
    name: "Δ promoter holding (last ~3y)",
    pass: deltaHold == null ? null : deltaHold > 0,
    value: deltaHold == null ? null : `${deltaHold >= 0 ? "+" : ""}${deltaHold.toFixed(1)} pp`,
    detail: deltaHold == null || baseHold == null
      ? "Only one year of promoter-holding data — no trend readable."
      : `Promoter holding ${baseHold.toFixed(1)}% (FY${base!.year}) → ${latest.promoterHolding!.toFixed(1)}% (FY${latest.year})${spanYears ? ` over ${spanYears} year${spanYears === 1 ? "" : "s"}` : ""}. ${deltaHold > 0 ? "Promoters increased their stake — conventionally read as conviction (or consolidation)." : deltaHold < -3 ? "A fall this size deserves investigation: sell-down, ESOP dilution or pledge unwinds — read the filings, not the narrative." : "Broadly flat."}`,
  });

  const pledgeSeries = window.filter((f) => f.promoterPledge != null);
  const pledgeLatest = pledgeSeries.length ? (pledgeSeries[pledgeSeries.length - 1].promoterPledge as number) : null;
  const pledgeBase = pledgeSeries.length ? (pledgeSeries[0].promoterPledge as number) : null;
  const pledgeRising =
    pledgeLatest != null && pledgeBase != null ? pledgeLatest > pledgeBase : null;

  components.push({
    name: "Pledge level & trend",
    pass: pledgeLatest == null
      ? null
      : pledgeLatest <= 20 && (pledgeRising ?? false) === false
        ? true
        : false,
    value: pledgeLatest == null
      ? null
      : `${pledgeLatest.toFixed(1)}% of promoter holding${pledgeRising != null ? (pledgeRising ? " · rising" : " · not rising") : ""}`,
    detail: pledgeLatest == null
      ? "Pledge data not reported in the window — component left null, never assumed zero."
      : `Pledged shares are ${pledgeLatest.toFixed(1)}% of the promoter holding${pledgeBase != null ? ` (was ${pledgeBase.toFixed(1)}%)` : ""}. ${pledgeLatest > 20 ? "Above 20% — a material forced-selling risk if prices fall; margin calls have destroyed control at other companies." : pledgeLatest > 5 ? "Moderate — track it quarter to quarter." : "Low/none on record."}${pledgeRising === true ? " The trend is RISING — that is the risk direction." : ""}`,
  });

  const rptLatest = [...window].reverse().find((f) => f.relatedPartyShare != null)?.relatedPartyShare ?? null;
  components.push({
    name: "Related-party transactions (% of revenue)",
    pass: rptLatest == null ? null : rptLatest <= 15,
    value: rptLatest == null ? null : `${rptLatest.toFixed(1)}%`,
    detail: rptLatest == null
      ? "Related-party-share of revenue not reported — component left null."
      : `Related-party dealings are ${rptLatest.toFixed(1)}% of revenue${rptLatest > 15 ? " — above the 15% watch level: the business transacts materially with entities the promoters control; audit the pricing in the annual report's RPT annexure." : rptLatest > 5 ? " — moderate; worth an annual check." : " — modest."}`,
  });

  let score = 0;
  if (deltaHold != null) {
    score += deltaHold > 0 ? Math.min(30, deltaHold * 2) : Math.max(-40, deltaHold * 4);
  }
  if (pledgeLatest != null) {
    if (pledgeLatest <= 5) score += 10;
    else if (pledgeLatest <= 20) score -= pledgeLatest;
    else score -= 40;
  }
  if (pledgeRising === true) score -= 15;
  if (rptLatest != null) {
    if (rptLatest <= 5) score += 5;
    else if (rptLatest > 15) score -= 20;
  }

  const missing: string[] = [];
  if (deltaHold == null) missing.push("Δ promoter holding (single year of data only)");
  if (pledgeLatest == null) missing.push("pledge level/trend");
  if (rptLatest == null) missing.push("related-party % of revenue");

  if (deltaHold == null && pledgeLatest == null && rptLatest == null) {
    const zeroVerdict =
      holdingSeries.length === 1
        ? "Only one year of promoter-holding data is on record — no Δ can be measured, and neither pledge nor related-party share is reported. Promoter behaviour is NOT computable; the neutral-looking score is withheld rather than fabricated."
        : "Neither promoter pledge nor related-party share is reported, and holding has no measurable Δ. Promoter behaviour is NOT computable; the neutral-looking score is withheld rather than fabricated.";
    return {
      id: "promoter-behaviour",
      score: null,
      max: 100,
      label: null,
      verdict: zeroVerdict,
      components,
      dataAvailability: "INSUFFICIENT",
      why: "No computable promoter-behaviour leg (no holding Δ, no pledge, no RPT); a neutral 0 would be fabricated data.",
    };
  }
  score = Math.round(Math.max(-100, Math.min(100, score)));

  const availability: FactorResult["dataAvailability"] =
    missing.length === 0 ? "FULL" : missing.length === 3 ? "INSUFFICIENT" : "PARTIAL";

  const word =
    score >= 25 ? "CONVICTION-BEHAVIOUR" : score > 10 ? "SUPPORTIVE" : score >= -10 ? "NEUTRAL" : score > -35 ? "WATCH" : "RISK-BEHAVIOUR";
  const label = `${word} (${score > 0 ? "+" : ""}${score}/100)`;

  const verdict =
    `Promoter behaviour reads ${score >= 25 ? "consistently supportive" : score >= -10 ? "broadly neutral" : "cautionary"}: holding ${deltaHold != null ? `${deltaHold >= 0 ? "up" : "down"} ${Math.abs(deltaHold).toFixed(1)} pp` : "trend unavailable"}${pledgeLatest != null ? `, pledge ${pledgeLatest.toFixed(1)}%${pledgeRising === true ? " and rising" : ""}` : ", pledge not reported"}${rptLatest != null ? `, RPT ${rptLatest.toFixed(1)}% of revenue` : ""}. Behaviour is evidence, not character — always read it with the filings behind it.`;

  return {
    id: "promoter-behaviour",
    score,
    max: PROMOTER_BEHAVIOUR_MAX,
    label,
    verdict,
    components,
    dataAvailability: availability,
    why:
      `score on the −100…+100 scale: Δholding (−40…+30) + pledge level (−40…+10) + rising-pledge (−15) + RPT (−20…+5), transparent weights. ` +
      (missing.length ? `Not computable: ${missing.join("; ")} — those legs contribute nothing (never zero-filled). ` : "") +
      "Companies without an identifiable promoter (many large private banks, MNC subsidiaries) will read as INSUFFICIENT on holding — that is a data shape, not a judgement.",
  };
}
