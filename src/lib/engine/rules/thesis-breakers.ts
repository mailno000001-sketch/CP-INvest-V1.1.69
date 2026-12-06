import type { ThesisBreakerReport, ThesisBreakerRule } from "../types";
import type { RuleFacts } from "./facts";
import { fmtPct, fmtX } from "./helpers";

export function buildThesisBreakers(f: RuleFacts): ThesisBreakerReport {
  const L = f.latestLabel;
  const breakers: ThesisBreakerRule[] = [];

  const push = (b: ThesisBreakerRule) => breakers.push(b);
  const num = (
    ruleId: string,
    name: string,
    formula: string,
    threshold: string,
    currentValue: number | null,
    current: string,
    watchBand: "below" | "above",
    triggerAt: number,
    watchAt: number,
    whyTriggered: string,
    whyWatch: string,
    naWhy: string
  ) => {
    if (currentValue === null || Number.isNaN(currentValue)) {
      push({
        ruleId, name, formula, threshold, current: "Data unavailable", currentValue: null,
        status: "DATA UNAVAILABLE",
        why: naWhy,
        dataPeriod: L,
      });
      return;
    }
    const triggered = watchBand === "below" ? currentValue < triggerAt : currentValue > triggerAt;
    const watch = watchBand === "below" ? currentValue < watchAt : currentValue > watchAt;
    push({
      ruleId, name, formula, threshold, current, currentValue,
      status: triggered ? "TRIGGERED" : watch ? "WATCH" : "NOT TRIGGERED",
      why: triggered ? whyTriggered : watch ? whyWatch : `Current reading ${current} is comfortably inside the thesis bound.`,
      dataPeriod: L,
    });
  };

  const returnMetric = f.financial ? f.roePct : f.rocePct;
  const returnName = f.financial ? "ROE" : "ROCE";
  num(
    "TB-1",
    `${returnName} floor`,
    `${returnName} (latest) — trigger below 12%, watch below 15%`,
    "≥ 15% comfortable · 12–15% watch · < 12% trigger",
    returnMetric,
    returnMetric !== null ? fmtPct(returnMetric) : "—",
    "below",
    12,
    15,
    `${returnName} has fallen below 12%${f.financial ? " — the cost of equity; the residual-income engine is dead and the book stops compounding at a premium" : " — reinvestment is no longer creating value; growth becomes dilution"}. The compounding thesis is INVALID on this reading.`,
    `${returnName} has slipped into the 12–15% watch band — the thesis is not broken but the cushion is gone.`,
    `${returnName} not computable on this record — the tripwire stays armed but unread.`
  );

  const revGrowth = f.revenueCagr3y;
  num(
    "TB-2",
    "Revenue growth floor",
    "3Y revenue CAGR — trigger below 6%, watch below 10%",
    "≥ 10% comfortable · 6–10% watch · < 6% trigger",
    revGrowth,
    revGrowth !== null ? fmtPct(revGrowth) : "—",
    "below",
    6,
    10,
    "Revenue growth below 6% for the growth window — the runway that justified the multiple has closed. This is the 'story changed' breaker.",
    "3Y growth below 10% — slower than the compounding assumption; re-underwrite the growth leg.",
    "Revenue history insufficient — tripwire armed but unread."
  );

  num(
    "TB-3",
    "Cash conversion floor",
    "3Y average CFO ÷ PAT — trigger below 0.6, watch below 0.8",
    "≥ 0.8 comfortable · 0.6–0.8 watch · < 0.6 trigger",
    f.cfoPatAvg3y,
    f.cfoPatAvg3y !== null ? fmtX(f.cfoPatAvg3y) : "—",
    "below",
    0.6,
    0.8,
    "CFO/PAT below 0.6 — earnings have stopped converting to cash; receivables/inventory are absorbing them. The accounting-quality breaker is live.",
    "CFO/PAT below 0.8 — conversion is softening; demand an explanation in the next annual report.",
    "CFO/PAT not computable — tripwire armed but unread."
  );

  const leverageValue = f.financial ? null : f.debtToEquity;
  if (f.financial) {
    num(
      "TB-4",
      "Lender capital adequacy floor",
      "CRAR (latest) — trigger below 13%, watch below 14%",
      "≥ 14% comfortable · 13–14% watch · < 13% trigger",
      f.crarPct,
      f.crarPct !== null ? fmtPct(f.crarPct) : "—",
      "below",
      13,
      14,
      "CRAR below 13% — growth will need dilution; the regulator is now a shareholder. The thesis's 'self-funded growth' premise is gone.",
      "CRAR inside the 13–14% watch band — capital is getting tight for the growth plan.",
      "CRAR not reported — tripwire armed but unread."
    );
  } else {
    num(
      "TB-4",
      "Leverage ceiling",
      "Debt/Equity (latest) — trigger above 1.5×, watch above 1.0×",
      "≤ 1.0× comfortable · 1.0–1.5× watch · > 1.5× trigger",
      leverageValue,
      leverageValue !== null ? fmtX(leverageValue) : "—",
      "above",
      1.5,
      1.0,
      "D/E beyond 1.5× — external capital starts making the decisions; in a downturn the balance sheet overrides the business.",
      "D/E above 1.0× — leverage is building; watch coverage alongside.",
      "D/E not computable — tripwire armed but unread."
    );
  }

  num(
    "TB-5",
    "Dilution ceiling",
    "10Y share-count CAGR — trigger above 4%/yr, watch above 2%/yr",
    "≤ 2%/yr comfortable · 2–4% watch · > 4% trigger",
    f.sharesCagr10y,
    f.sharesCagr10y !== null ? fmtPct(f.sharesCagr10y) : "—",
    "above",
    4,
    2,
    "Dilution beyond 4%/yr — your share of the business shrinks faster than it compounds. Per-share compounding is an illusion at this issuance rate.",
    "Dilution above 2%/yr — issuance is a real drag on per-share compounding.",
    "Share history insufficient — tripwire armed but unread."
  );

  if (f.promoterHoldingLatest === null) {
    push({
      ruleId: "TB-6",
      name: "Promoter pledge ceiling",
      formula: "Pledge (% of promoter holding) — trigger above 20%, watch above 5%",
      threshold: "≤ 5% comfortable · 5–20% watch · > 20% trigger",
      current: "No promoter (institutionally owned)",
      currentValue: null,
      status: "NOT TRIGGERED",
      why: "No identifiable promoter — the pledge transmission channel is structurally absent.",
      dataPeriod: L,
    });
  } else {
    num(
      "TB-6",
      "Promoter pledge ceiling",
      "Pledge (% of promoter holding) — trigger above 20%, watch above 5%",
      "≤ 5% comfortable · 5–20% watch · > 20% trigger",
      f.promoterPledgeLatest,
      f.promoterPledgeLatest !== null ? fmtPct(f.promoterPledgeLatest) : "—",
      "above",
      20,
      5,
      "Pledge above 20% — a stress-transmission channel is wide open between the promoter's lenders and your equity. Classic forced-selling spiral setup.",
      "Pledge above 5% — the channel exists; monitor it every quarter.",
      "Pledge not reported — tripwire armed but unread."
    );
  }

  const gmLatest = f.grossMarginPct;
  const gmAvg = f.grossMarginAvg10y;

  const gmDrop = gmLatest !== null && gmAvg !== null ? (gmAvg - gmLatest) * 100 : null;
  if (f.financial) {
    num(
      "TB-7",
      "NIM compression",
      "NIM (latest) vs 5Y average — trigger when NIM < 2.5%, watch below 3%",
      "≥ 3% comfortable · 2.5–3% watch · < 2.5% trigger",
      f.nimPct,
      f.nimPct !== null ? fmtPct(f.nimPct) : "—",
      "below",
      2.5,
      3,
      "NIM below 2.5% — the spread engine can no longer absorb credit costs and still earn its cost of equity.",
      "NIM below 3% — margin pressure is real; check funding costs and loan mix.",
      "NIM not reported — tripwire armed but unread."
    );
  } else {
    num(
      "TB-7",
      "Margin collapse",
      "10Y average gross margin − latest gross margin — trigger above 300bps, watch above 150bps",
      "≤ 150bps comfortable · 150–300bps watch · > 300bps trigger",
      gmDrop,
      gmDrop !== null ? `${gmDrop.toFixed(0)} bps` : "—",
      "above",
      300,
      150,
      "Gross margin has collapsed >300bps vs its own average — moats die through margins first; the competitive-advantage leg of the thesis is failing.",
      "Gross margin is 150–300bps below its average — pricing power is eroding.",
      "Gross margins not computable — tripwire armed but unread."
    );
  }

  if (f.financial) {
    num(
      "TB-8",
      "Asset quality ceiling",
      "GNPA (latest) — trigger above 5%, watch above 3%",
      "≤ 3% comfortable · 3–5% watch · > 5% trigger",
      f.gnpaPct,
      f.gnpaPct !== null ? fmtPct(f.gnpaPct) : "—",
      "above",
      5,
      3,
      "GNPA above 5% — underwriting discipline has failed a full cycle; the lender thesis requires re-underwriting from scratch.",
      "GNPA above 3% — asset quality is elevated; provisioning trajectory matters more than growth now.",
      "GNPA not reported — tripwire armed but unread."
    );
  } else {
    num(
      "TB-8",
      "Moat indicator floor",
      "Documented moat score (input) — trigger below 5, watch below 6",
      "≥ 6 comfortable · 5–6 watch · < 5 trigger",
      f.moatScore,
      f.moatScore !== null ? `${f.moatScore}/10` : "—",
      "below",
      5,
      6,
      "Documented moat assessment below 5/10 — the qualitative franchise case has deteriorated; combine with TB-7 margin evidence before concluding, but the burden of proof has flipped.",
      "Moat assessment at 5–6/10 — thin; the quantitative rules must carry the thesis alone.",
      "No documented moat assessment — tripwire armed but unread."
    );
  }

  const epsStatus: ThesisBreakerRule["status"] =
    f.epsDepthRatio === null
      ? "DATA UNAVAILABLE"
      : f.epsDeclineStreakYears >= 2 && f.epsDepthRatio < 0.8
        ? "TRIGGERED"
        : f.epsDeclineStreakYears >= 1
          ? "WATCH"
          : "NOT TRIGGERED";
  push({
    ruleId: "TB-9",
    name: "Earnings persistence",
    formula: "EPS decline streak — trigger at 2+ consecutive down years AND depth < 0.8×; watch at any down year",
    threshold: "0 consecutive down years comfortable · 1 watch · 2+ with depth trigger",
    current: `${f.epsDeclineStreakYears} consecutive down year(s), depth ${f.epsDepthRatio !== null ? fmtX(f.epsDepthRatio) : "unavailable"}`,
    currentValue: f.epsDeclineStreakYears,
    status: epsStatus,
    why:
      epsStatus === "TRIGGERED"
        ? "Earnings have fallen for 2+ consecutive years to materially lower levels — the earnings engine, not the multiple, is deteriorating. Thesis invalid as written."
        : epsStatus === "WATCH"
          ? "At least one down EPS year on the record — a single year is noise, two is a pattern forming."
          : epsStatus === "DATA UNAVAILABLE"
            ? "EPS history has gaps or losses — tripwire armed but unread."
            : "Earnings persist; no consecutive-decline pattern.",
    dataPeriod: f.periodLabel,
  });

  num(
    "TB-10",
    "Debt-service floor",
    "EBIT ÷ interest — trigger below 2×, watch below 3×",
    "≥ 3× comfortable · 2–3× watch · < 2× trigger",
    f.interestCoverage,
    f.interestCoverage !== null ? fmtX(f.interestCoverage) : "—",
    "below",
    2,
    3,
    "Interest coverage below 2× — one ordinary downturn breaks debt service. The balance sheet now sets the strategy.",
    "Coverage 2–3× — thin buffer for a cyclical world.",
    f.financial
      ? "Interest is a lender's cost of goods, not a fixed charge — the CRAR/asset-quality tripwires (TB-4, TB-8) carry this risk for lenders."
      : "Coverage not computable — tripwire armed but unread."
  );

  const triggered = breakers.filter((b) => b.status === "TRIGGERED").length;
  const watch = breakers.filter((b) => b.status === "WATCH").length;
  const summary =
    triggered > 0
      ? `${triggered} breaker(s) TRIGGERED and ${watch} on watch. A triggered breaker means the investment thesis, as written, no longer holds — re-underwrite or exit the reasoning, in that order. (The tool never tells you to sell; it tells you when your own thesis has died.)`
      : watch > 0
        ? `No breaker is live, but ${watch} condition(s) sit in the WATCH band — these are the numbers to re-check at the next annual report.`
        : "All ten tripwires read comfortably inside the thesis bounds. Re-check annually — that is what the annual thesis review is for.";

  return { breakers, triggered, watch, summary };
}
