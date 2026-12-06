import type { StockDetail, ThesisReviewResult, ThesisFactor, ThesisDirection } from "./types";
import { fmtPct, fmtX } from "../format";

function factor(
  label: string,
  value: string,
  direction: ThesisDirection,
  why: string
): ThesisFactor {
  return { label, value, direction, why };
}

export function buildThesisReview(detail: StockDetail): ThesisReviewResult {
  const d = detail;
  const financial = d.profile.companyType === "financial";
  const last = d.computed[d.computed.length - 1];
  const prev = d.computed[d.computed.length - 2];
  const factors: ThesisFactor[] = [];

  const PRICE_NOTE =
    "Price movement is deliberately NOT an input to this review. A fallen price with intact fundamentals is the classic long-term opportunity; a risen price with broken fundamentals is the classic trap. The market's quote is not evidence about the business — annual reports are.";

  if (d.financials.length < 5 || !last) {
    return {
      status: "INSUFFICIENT DATA",
      factors: [],
      strengthened: 0,
      weakened: 0,
      broken: 0,
      summary: `Only ${d.financials.length} fiscal years on record — a thesis review needs at least 5 years of evidence. Track the business qualitatively and re-run when the record fills.`,
      priceNote: PRICE_NOTE,
    };
  }

  {
    const latest = last.revenueGrowthPct ?? null;
    const c3 = d.growth.revenueCagr3y ?? null;
    const v = `Latest YoY ${fmtPct(latest)} · 3Y CAGR ${fmtPct(c3)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";

    if (latest === null) {
      dir = "unavailable";
      why = "Latest-year revenue unavailable — cannot evaluate growth this cycle.";
    } else if (latest >= 12 && (c3 ?? 0) >= 10) {
      dir = "strengthened";
      why = "Growth at or above the double-digit line both this year and the recent window — the runway thesis is being fed.";
    } else if (latest >= 8) {
      dir = "unchanged";
      why = "Growth healthy but below the double-digit line — acceptable for the thesis, not additive to it.";
    } else if (latest >= 3) {
      dir = "weakened";
      why = "Growth has slowed materially. One soft year is noise; two is a trend forming — watch the next annual report closely.";
    } else {
      dir = "broken";
      why = "Growth has stalled or reversed. A compounding thesis without growth is not a thesis; investigate what changed (market, competition, execution).";
    }
    factors.push(factor("Revenue growth", v, dir, why));
  }

  {
    const latest = last.epsGrowthPct ?? null;
    const c5 = d.growth.epsCagr5y ?? null;
    const v = `Latest YoY ${fmtPct(latest)} · 5Y CAGR ${fmtPct(c5)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (latest === null) {
      dir = "unavailable";
      why = "EPS unavailable this year (loss or missing data).";
    } else if (latest >= 12 && (c5 ?? 0) >= 10) {
      dir = "strengthened";
      why = "Per-share earnings growth confirms operating growth is reaching shareholders (not being diluted away).";
    } else if (latest >= 6) {
      dir = "unchanged";
      why = "EPS growth adequate — the per-share engine is intact.";
    } else if (latest >= 0) {
      dir = "weakened";
      why = "EPS growth lagging revenue — check dilution and margin rows for the cause.";
    } else {
      dir = "broken";
      why = "EPS fell. If revenue did not, margins or one-offs did — read the notes before deciding it's temporary.";
    }
    factors.push(factor("EPS growth", v, dir, why));
  }

  {
    if (financial) {
      factors.push(
        factor(
          "Free cash flow",
          "n/a for lenders",
          "unavailable",
          "FCF is not meaningful for banks/NBFCs — loan disbursements are the reinvestment. The cash-flow judgment for lenders lives in ROE and payout capacity."
        )
      );
    } else {
      const fcf = d.growth.latestFcf ?? null;
      const cfoPat = avg5(d.computed.map((c) => c.cfoToPat ?? null));
      const fcfPrev = prev?.fcf ?? null;
      const v = `Latest FCF ${fcf === null ? "—" : `₹${Math.round(fcf).toLocaleString("en-IN")} cr`} · CFO/PAT 5Y ${fmtX(cfoPat, 2)}`;
      let dir: ThesisDirection = "unchanged";
      let why = "";
      if (fcf === null) {
        dir = "unavailable";
        why = "FCF unavailable this year.";
      } else if (fcf > 0 && (cfoPat ?? 0) >= 0.9 && (fcfPrev ?? 0) > 0) {
        dir = "strengthened";
        why = "Cash conversion above 0.9× with positive FCF two years running — profits are becoming cash, the quietest and best form of confirmation.";
      } else if (fcf > 0 && (cfoPat ?? 0) >= 0.7) {
        dir = "unchanged";
        why = "FCF positive, conversion acceptable — the cash engine is intact.";
      } else if (fcf > 0) {
        dir = "weakened";
        why = "FCF positive but conversion is weak — working capital is absorbing earnings; watch receivables/inventory in the next annual report.";
      } else {
        dir = "broken";
        why = "FCF negative. Growth funded by balance sheet rather than cash flow changes who owns the future value — check whether it is a capex cycle (fine) or a structural hole (not).";
      }
      factors.push(factor("Free cash flow", v, dir, why));
    }
  }

  {
    const ret = financial ? last.roePct ?? null : last.rocePct ?? null;
    const retPrev = financial ? prev?.roePct ?? null : prev?.rocePct ?? null;
    const v = `Latest ${fmtPct(ret)} · prior year ${fmtPct(retPrev)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (ret === null) {
      dir = "unavailable";
      why = "Return metric unavailable.";
    } else if (ret >= 20 && (retPrev ?? 0) <= ret + 1) {
      dir = "strengthened";
      why = `Returns comfortably above the 15% hurdle${retPrev !== null && ret >= retPrev ? " and rising" : ""} — the compounding engine is running at high output.`;
    } else if (ret >= 15) {
      dir = "unchanged";
      why = "Returns above the hurdle — the engine is intact though not accelerating.";
    } else if (ret >= 10) {
      dir = "weakened";
      why = "Returns below 15% — reinvestment is creating less value per rupee; a compounding thesis notices this immediately even when EPS still grows.";
    } else {
      dir = "broken";
      why = "Returns near or below the cost of capital — the business is destroying value per rupee retained, regardless of what the P&L shows.";
    }
    factors.push(factor(financial ? "ROE" : "ROCE", v, dir, why));
  }

  {
    if (financial) {
      factors.push(
        factor(
          "Debt",
          "lender lens — see ROE",
          "unavailable",
          "For lenders, deposits/borrowings are inputs to the spread business; the solvency question is answered by ROE and book compounding, not D/E."
        )
      );
    } else {
      const de = last.debtToEquity ?? null;
      const dePrev = prev?.debtToEquity ?? null;
      const ic = last.interestCoverage ?? null;
      const v = `D/E ${fmtX(de, 2)} (prior ${fmtX(dePrev, 2)}) · coverage ${fmtX(ic, 1)}`;
      let dir: ThesisDirection = "unchanged";
      let why = "";
      if (de === null) {
        dir = "unavailable";
        why = "Debt data unavailable.";
      } else if (de < 0.3 && (dePrev ?? 1) >= de) {
        dir = "strengthened";
        why = "Low leverage, falling — the balance sheet is compounding alongside the business.";
      } else if (de < 1 && (dePrev ?? de) <= de + 0.2) {
        dir = "unchanged";
        why = "Leverage contained — fine while returns exceed the cost of debt.";
      } else if (de < 1.5) {
        dir = "weakened";
        why = "Leverage building — growth is increasingly funded by creditors; watch coverage and the reason for the borrowings.";
      } else {
        dir = "broken";
        why = "Leverage beyond 1.5× (or coverage below 2×) — the balance sheet starts making the operating decisions. This is where compounding theses usually die first.";
      }
      factors.push(factor("Debt", v, dir, why));
    }
  }

  {
    const dil = d.management.dilutionCagr5y ?? null;
    const v = `Share count 5Y CAGR ${fmtPct(dil, 1, true)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (dil === null) {
      dir = "unavailable";
      why = "Share-count history insufficient.";
    } else if (dil <= 0.5) {
      dir = "strengthened";
      why = "Share count essentially flat — all per-share growth is real growth.";
    } else if (dil <= 2) {
      dir = "unchanged";
      why = "Modest dilution — ESOP-driven and ordinary for the structure.";
    } else if (dil <= 4) {
      dir = "weakened";
      why = "Dilution is eating a visible slice of growth; check whether raises funded high-return expansion or survival.";
    } else {
      dir = "broken";
      why = "Heavy dilution — your share of the business is shrinking faster than it compounds; per-share compounding is largely fiction at this rate.";
    }
    factors.push(factor("Dilution", v, dir, why));
  }

  {
    const m = financial ? last.netMarginPct ?? null : last.ebitMarginPct ?? null;
    const mPrev = financial ? prev?.netMarginPct ?? null : prev?.ebitMarginPct ?? null;
    const v = `${financial ? "Net" : "EBIT"} margin latest ${fmtPct(m)} · prior ${fmtPct(mPrev)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (m === null || mPrev === null) {
      dir = "unavailable";
      why = "Margin history incomplete.";
    } else {
      const delta = m - mPrev;
      if (delta > 1.5) {
        dir = "strengthened";
        why = "Margins expanding — pricing power or operating leverage is working.";
      } else if (delta > -1.5) {
        dir = "unchanged";
        why = "Margins stable — the pricing-power story is holding.";
      } else if (delta > -4) {
        dir = "weakened";
        why = "Margin compression this year — input costs or competition; one year is noise, two is a moat question.";
      } else {
        dir = "broken";
        why = "Sharp margin compression — the competitive position is being expressed in the P&L; re-read the moat thesis.";
      }
    }
    factors.push(factor("Margins", v, dir, why));
  }

  {
    const retSeries = d.computed.map((c) => (financial ? c.roePct ?? null : c.rocePct ?? null)).filter((x): x is number => x !== null);
    const recent = retSeries.slice(-3);
    const prior = retSeries.slice(0, Math.max(retSeries.length - 3, 0)).slice(-3);
    const recentAvg = recent.length ? recent.reduce((s, x) => s + x, 0) / recent.length : null;
    const priorAvg = prior.length ? prior.reduce((s, x) => s + x, 0) / prior.length : null;
    const v = `Returns: recent 3Y avg ${fmtPct(recentAvg)} vs earlier ${fmtPct(priorAvg)} · documented moat ${d.profile.moatScore != null ? `${d.profile.moatScore}/10` : "not documented"}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (recentAvg === null || priorAvg === null) {
      dir = "unavailable";
      why = "Return history too short to test moat persistence.";
    } else {
      const drift = recentAvg - priorAvg;
      if (drift > 2) {
        dir = "strengthened";
        why = "Returns IMPROVING versus the earlier period — the moat is deepening (or the business found pricing power). Numbers corroborating the story is the best a moat thesis gets.";
      } else if (drift > -2) {
        dir = "unchanged";
        why = "Returns steady versus the earlier period — moat holding.";
      } else if (drift > -6) {
        dir = "weakened";
        why = "Returns eroding — competition or capital drift is visible in the numbers before it is visible in the narrative.";
      } else {
        dir = "broken";
        why = "Returns collapsed versus the earlier period — a moat that stops showing up in returns was never a moat, only a head start.";
      }
    }
    factors.push(factor("Competitive advantage", v, dir, why));
  }

  {
    const pledge = d.management.pledgeLatest ?? null;
    const phChange = d.management.promoterHoldingChange5y ?? null;
    const qual = d.management.auditorQualificationLatest ?? null;
    const v = `Pledge ${fmtPct(pledge, 0)} · promoter holding change ${fmtPct(phChange, 1, true)} · auditor ${qual ? "QUALIFIED" : "clean"}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (qual) {
      dir = "broken";
      why = "The latest audit carries a qualification — the paper trail underpinning every number in this review is itself flagged. Read the auditor's report in full before anything else.";
    } else if ((pledge ?? 0) > 20) {
      dir = "broken";
      why = "Promoter pledge above 20% — the promoter's creditors now have a claim on the control that underpins your thesis's stability.";
    } else if ((pledge ?? 0) > 5 || (phChange ?? 0) < -5) {
      dir = "weakened";
      why = "Pledge climbing or promoter holding falling materially — ownership stress is building; investigate the purpose before dismissing it.";
    } else if ((phChange ?? 0) >= 0 && pledge === 0) {

      dir = "strengthened";
      why = "Stable or rising promoter holding, zero pledge, clean audit — the ownership and governance foundations are solid.";
    } else {
      dir = "unchanged";
      why = "Ownership and audit foundations steady.";
    }
    factors.push(factor("Management & ownership", v, dir, why));
  }

  {
    const payout = d.management.dividendPayoutAvg ?? null;
    const divYears = d.management.dividendYears;
    const ret = financial ? last.roePct ?? null : last.rocePct ?? null;
    const v = `Dividends ${divYears}/${d.financials.length} years · avg payout ${fmtPct(payout, 0)} · returns ${fmtPct(ret)}`;
    let dir: ThesisDirection = "unchanged";
    let why = "";
    if (ret === null) {
      dir = "unavailable";
      why = "Returns unavailable for the reinvestment judgment.";
    } else if (ret >= 18 && (payout ?? 1) <= 0.45) {
      dir = "strengthened";
      why = `Retaining most earnings while earning ${fmtPct(ret)} on them — retained earnings compound at high rates, which is precisely what a long-term owner wants (dividends would earn far less in your hands).`;
    } else if (ret >= 15) {
      dir = "unchanged";
      why = "Reinvestment returns acceptable — capital allocation is neither stealing from nor adding to the thesis.";
    } else if ((payout ?? 0) >= 0.6) {
      dir = "unchanged";
      why = "High payout with modest returns — management returns cash rather than reinvesting at low rates; a defensible, income-oriented stance, but it caps compounding.";
    } else {
      dir = "weakened";
      why = "Reinvesting into low returns — the reinvestment is the problem even when the business looks fine; capital allocation is the compounding thesis's last mile.";
    }
    factors.push(factor("Capital allocation", v, dir, why));
  }

  const strengthened = factors.filter((x) => x.direction === "strengthened").length;
  const weakened = factors.filter((x) => x.direction === "weakened").length;
  const broken = factors.filter((x) => x.direction === "broken").length;

  const status: ThesisReviewResult["status"] =
    broken >= 2
      ? "THESIS BROKEN"
      : broken === 1 || weakened >= 3
        ? "THESIS WEAKENING"
        : strengthened >= 4 && weakened === 0
          ? "THESIS STRENGTHENED"
          : "THESIS UNCHANGED";

  const summary = (() => {
    const brokenList = factors.filter((x) => x.direction === "broken").map((x) => x.label);
    const weakenedList = factors.filter((x) => x.direction === "weakened").map((x) => x.label);
    const strengthList = factors.filter((x) => x.direction === "strengthened").map((x) => x.label);
    switch (status) {
      case "THESIS BROKEN":
        return `The thesis is broken on the fundamentals: ${brokenList.join(", ")}. This is a sell-review trigger in the classical discipline — but the review exists to make you RE-READ the annual report and decide consciously, not to automate the decision. Note what is NOT broken (strengths: ${strengthList.join(", ") || "none"}) — sometimes one broken pillar is curable; two rarely is.`;
      case "THESIS WEAKENING":
        return `Fundamentals are weakening: ${weakenedList.join(", ")}${brokenList.length ? `; broken: ${brokenList.join(", ")}` : ""}. No automatic action — the discipline is to write down WHICH weakening matters to the original thesis and what would reverse it. If you cannot articulate the reversal condition, the weakening is structural.`;
      case "THESIS STRENGTHENED":
        return `The fundamentals STRENGTHENED since the thesis was formed: ${strengthList.join(", ")}. This is the quiet, compounding years doing their work. The only risk now is valuation: a strengthened thesis is how investors talk themselves into overpaying at the margin — check the margin-of-safety panel before adding.`;
      case "THESIS UNCHANGED":
        return `Fundamentals are broadly unchanged${weakenedList.length ? ` with soft spots (${weakenedList.join(", ")})` : ""}${strengthList.length ? ` and some strengths (${strengthList.join(", ")})` : ""}. An unchanged thesis with a fallen price is opportunity; unchanged with a risen price is a hold — the review deliberately cannot tell you which, because price is not its input.`;
      default:
        return "Insufficient data for a thesis review.";
    }
  })();

  return { status, factors, strengthened, weakened, broken, summary, priceNote: PRICE_NOTE };
}

function avg5(values: (number | null | undefined)[]): number | null {
  const v = values.slice(-5).filter((x): x is number => x !== null && x !== undefined);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}
