import type { HardGate, HardGateReport } from "../types";
import type { RuleFacts } from "./facts";
import type { RiskConfig } from "./config";
import { fmtX, fmtPct } from "./helpers";

export function assessHardGates(f: RuleFacts, c: RiskConfig): HardGateReport {
  const gates: HardGate[] = [];
  const financial = f.financial;

  const accEvidence: string[] = [];
  let accTriggered = false;
  if (financial) {
    accEvidence.push("Lender lens: CFO/PAT, receivables pace and other-income share are industrial accounting-quality inputs — not applicable to banks/NBFCs (fee/treasury income is core revenue; CFO moves with deposit flows). Lender accounting quality is judged via GNPA, provision coverage and CRAR in §6.");
  } else {
    if (f.cfoPatAvg3y !== null) {
      accEvidence.push(`3Y average CFO/PAT = ${fmtX(f.cfoPatAvg3y)} (critical < ${fmtX(c.criticalCfoPatAvg3y)})`);
      if (f.cfoPatAvg3y < c.criticalCfoPatAvg3y) accTriggered = true;
    }
    if (f.receivablesGrowthExcessPp !== null) {
      accEvidence.push(`Receivables growth minus revenue growth = ${f.receivablesGrowthExcessPp.toFixed(0)} pp (critical > ${c.criticalReceivablesExcessPp} pp)`);
      if (f.receivablesGrowthExcessPp > c.criticalReceivablesExcessPp) accTriggered = true;
    }
    if (f.otherIncomePctOfPbt !== null) {
      accEvidence.push(`Other income = ${f.otherIncomePctOfPbt.toFixed(0)}% of PBT (critical > ${c.criticalOtherIncomePct}%)`);
      if (f.otherIncomePctOfPbt > c.criticalOtherIncomePct) accTriggered = true;
    }
  }
  gates.push({
    key: "severe-accounting-warning",
    name: "Severe accounting warning",
    formula: `3Y CFO/PAT < ${c.criticalCfoPatAvg3y} OR receivables growth > revenue growth + ${c.criticalReceivablesExcessPp}pp OR other income > ${c.criticalOtherIncomePct}% of PBT`,
    evidence: accEvidence.length ? accEvidence : ["No accounting inputs measurable on this record"],
    triggered: accTriggered,
    why: accTriggered
      ? "The earnings record shows a severe accounting-quality problem: reported profits are not being matched by cash, or the profit mix leans on non-operating/low-quality items. No score can compensate for this — verify in the annual report before any further consideration."
      : "Cash backing of profits, receivables pace and other-income share are all inside the critical bounds (or were not computable — in which case they were not guessed).",
  });

  let debtTriggered = false;
  const debtEvidence: string[] = [];
  if (!financial) {
    if (f.debtToEquity !== null) {
      debtEvidence.push(`Debt/Equity = ${fmtX(f.debtToEquity)} (critical > ${fmtX(c.criticalDebtToEquity)})`);
      if (f.debtToEquity > c.criticalDebtToEquity) debtTriggered = true;
    }
    if (f.netDebtToEbitda !== null) {
      debtEvidence.push(`Net debt/EBITDA = ${fmtX(f.netDebtToEbitda)} (critical > ${fmtX(c.criticalNetDebtToEbitda)})`);
      if (f.netDebtToEbitda > c.criticalNetDebtToEbitda) debtTriggered = true;
    }
    if (f.interestCoverage !== null) {
      debtEvidence.push(`Interest coverage = ${fmtX(f.interestCoverage)} (critical < ${fmtX(c.minInterestCoverage)})`);
      if (f.interestCoverage < c.minInterestCoverage) debtTriggered = true;
    }
  } else {
    debtEvidence.push("Lender: leverage is judged by CRAR / asset quality (sector engine), not by D/E on deposits.");
    if (f.crarPct !== null && f.crarPct < 11.5) {
      debtEvidence.push(`CRAR = ${fmtPct(f.crarPct)} — below the regulatory floor.`);
      debtTriggered = true;
    }
  }
  gates.push({
    key: "unsustainable-debt",
    name: "Unsustainable debt",
    formula: `D/E > ${c.criticalDebtToEquity} OR net debt/EBITDA > ${c.criticalNetDebtToEbitda} OR interest coverage < ${c.minInterestCoverage} (lenders: CRAR below regulatory floor)`,
    evidence: debtEvidence.length ? debtEvidence : ["Debt inputs not computable on this record"],
    triggered: debtTriggered,
    why: debtTriggered
      ? "The debt load has crossed into unsustainable territory: the balance sheet, not the business, would make the decisions in a downturn."
      : financial
        ? "Leverage is structurally different for lenders; capital adequacy carries this gate (see evidence)."
        : "Debt metrics are inside sustainable bounds (or not computable — not guessed).",
  });

  let cashTriggered = false;
  const cashEvidence: string[] = [];
  if (financial) {
    cashEvidence.push("Lender: FCF is not the persistence lens (NIM/credit-cost stability carries it in the sector engine).");
  } else {
    cashEvidence.push(`FCF was negative in ${f.fcfNegativeYearsOf5} of the last 5 years (critical ≥ ${c.criticalFcfNegativeYearsOf5})`);
    if (f.fcfYearsOf5 < 5) {

      cashEvidence.push(`FCF disclosed for only ${f.fcfYearsOf5} of the last 5 years — the count reflects disclosed years, not a full window.`);
    }
    if (f.fcfNegativeYearsOf5 >= c.criticalFcfNegativeYearsOf5) cashTriggered = true;
  }
  gates.push({
    key: "persistent-negative-cash-flow",
    name: "Persistent negative cash flow",
    formula: `FCF ≤ 0 in ≥ ${c.criticalFcfNegativeYearsOf5} of the last 5 years`,
    evidence: cashEvidence,
    triggered: cashTriggered,
    why: cashTriggered
      ? "Free cash flow is persistently negative — the business consumes cash year after year. For a long-term compounding thesis this is disqualifying on its own."
      : "Cash generation persists (or the lender lens applies).",
  });

  let govTriggered = false;
  const govEvidence: string[] = [];
  if (f.promoterPledgeLatest !== null) {
    govEvidence.push(`Promoter pledge = ${fmtPct(f.promoterPledgeLatest)} (critical > ${fmtPct(c.criticalPledgePct)})`);
    if (f.promoterPledgeLatest > c.criticalPledgePct) govTriggered = true;
  }
  if (f.relatedPartySharePct !== null) {
    govEvidence.push(`Related-party transactions = ${fmtPct(f.relatedPartySharePct)} of revenue (critical > ${fmtPct(c.criticalRelatedPartySharePct)})`);
    if (f.relatedPartySharePct > c.criticalRelatedPartySharePct) govTriggered = true;
  }
  if (f.auditorQualification) {
    govEvidence.push(`Auditor qualification on record: "${f.auditorQualification}"`);
    govTriggered = true;
  }
  gates.push({
    key: "major-governance-warning",
    name: "Major governance warning",
    formula: `Promoter pledge > ${c.criticalPledgePct}% OR RPTs > ${c.criticalRelatedPartySharePct}% of revenue OR a qualified auditor opinion`,
    evidence: govEvidence.length ? govEvidence : ["Pledge/RPT/auditor inputs not on record or clean"],
    triggered: govTriggered,
    why: govTriggered
      ? "A governance channel is openly transmitting risk: pledge, related-party leakage, or a qualified audit opinion. This is the classic 'cheap for a reason' pattern — it bars Exceptional/Quality classifications regardless of score."
      : "No governance channel fires at critical levels.",
  });

  const detTriggered =
    f.epsDeclineStreakYears >= c.epsDeclineYears &&
    f.epsDepthRatio !== null &&
    f.epsDepthRatio < c.epsDeclineDepthRatio;
  gates.push({
    key: "severe-earnings-deterioration",
    name: "Severe earnings deterioration",
    formula: `EPS declined ≥ ${c.epsDeclineYears} consecutive years AND latest EPS < ${c.epsDeclineDepthRatio}× the EPS of ${c.epsDeclineYears + 1} years ago`,
    evidence: [
      `EPS decline streak: ${f.epsDeclineStreakYears} consecutive year(s)`,
      `Depth ratio (latest ÷ 3Y-ago): ${f.epsDepthRatio !== null ? fmtX(f.epsDepthRatio) : "not computable"}`,
    ],
    triggered: detTriggered,
    why: detTriggered
      ? "Earnings are not merely soft — they have fallen materially and persistently. The compounding engine (not the multiple) is deteriorating."
      : "Earnings deterioration is within tolerance (streak and depth both inside bounds, or not computable).",
  });

  const triggeredCount = gates.filter((g) => g.triggered).length;
  return {
    anyTriggered: triggeredCount > 0,
    triggeredCount,
    gates,
    effect:
      triggeredCount > 0
        ? `${triggeredCount} hard gate${triggeredCount === 1 ? "" : "s"} TRIGGERED — this stock cannot be classified as an Exceptional Compounder and is excluded from LOW/MODERATE-risk 'best stock' lists regardless of its numerical score. The score is shown, but the gates outrank it.`
        : "No hard gate triggers. The numerical ranking may proceed — but the gates would have overridden it if any had fired (that is the point).",
  };
}
