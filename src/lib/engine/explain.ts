import type { StockDetail, ScoreComponent, RedFlag } from "./types";
import type { InvestorRulesSummary } from "./investor-rules";
import type { SwingBoardRow } from "./swing-board";
import type { RankerResult } from "./types";

export interface PredictionSummaryLite {
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string | null;
  insufficientReason?: string | null;
}

export interface ExitSignalEvidenceLite {
  verdict: string;
  conviction?: string | null;
  horizonMonths?: number | null;
  reasons?: string[];
  source?: string | null;
  generatedAtKey?: string | null;
}

export interface PlainDriver {
  title: string;
  detail: string;
  positive: boolean;
}

export interface PlainPillar {
  label: string;
  score: number | null;
  max: number;
  plain: string;
}

export interface PlainMaster {
  investor: string;
  score: number | null;
  verdict: string;
  rulesMeasured: number | null;
  rulesPassed: number | null;
  plain: string;
}

export interface PlainRedFlag {
  severity: string;
  message: string;
  plain: string;
}

export interface ScoreExplanation {
  ticker: string;
  name: string;
  headline: string;
  scoreSummary: {
    iiScore: number | null;
    grade: string;
    verdict: string;
    confidence: string | null;
  };
  overall: string;
  positives: PlainDriver[];
  negatives: PlainDriver[];
  pillars: PlainPillar[];
  masters: PlainMaster[];
  masterConsensus: { score: number | null; verdict: string; plain: string } | null;
  redFlags: PlainRedFlag[];
  widerMasters: string | null;
  dataCaveat: string | null;
}

export interface SwingExplanation {
  ticker: string;
  signal: string;
  conviction: string | null;
  headline: string;
  plain: string;
  bullets: string[];
  risks: string[];
  entry: string;
  stop: string;
  target: string;
  trend?: string | null;
  rsi14?: number | null;
  dataCaveat: string | null;
}

export interface ScopeExplanation {
  ticker: string;
  name: string;
  headline: string;
  plain: string;
  growthDrivers: PlainDriver[];
  growthHeadwinds: PlainDriver[];
  bullCase: string;
  bearCase: string;
  investmentThesis: string;
  horizon: string;
  valuationPlain: string;
  prediction: {
    basePct12m: number | null;
    bearPct12m: number | null;
    bullPct12m: number | null;
    confidence: string | null;
    plain: string;
  } | null;
  dataCaveat: string | null;
}

const PILLAR_PLAIN: Record<string, string> = {
  "financial-strength": "Can the company pay its bills and survive bad years?",
  "earnings-stability": "Are profits steady and predictable year after year?",
  "balance-sheet-quality": "How much debt is on the books and is it manageable?",
  "cash-generation": "Does the business actually turn profit into real cash?",
  valuation: "Is today's share price cheap, fair, or expensive for what you get?",
  "dividend-history": "Has the company regularly shared profits with shareholders?",
};

const WIDER_MASTERS_NOTE =
  "Five masters are whitelisted in this terminal. The three long-term masters above feed the consensus (Mukherjea's and Lynch's published checklists plus Greenblatt's Magic Formula, which abstains on financial and utility companies by its own screen gates — an exclusion or data gap, never a neutral), Mark Minervini reads the swing board (see the swing section below), and Monika Halan's rules grade mutual funds (see the Mutual Funds view) — each master speaks only where their published rules actually measure.";

function pct1(x: number | null | undefined): string {
  return x == null || !Number.isFinite(x) ? "—" : `${x.toFixed(1)}%`;
}

function rs(x: number | null | undefined): string {
  return x == null || !Number.isFinite(x) ? "—" : `₹${x.toFixed(0)}`;
}

function gradeSentence(grade: string, name: string, score: number | null): string {
  const s = score != null ? `${score}/100` : "no score";
  switch (grade) {
    case "Excellent":
      return `${name} scores ${s} (Excellent). In plain terms: this ranks among the strongest businesses in the terminal's universe — the scoring engine found broad strength across profitability, stability and price discipline.`;
    case "Good":
      return `${name} scores ${s} (Good). In plain terms: this is a fundamentally sound business with only a few weak spots — worth a closer look, not a blind buy.`;
    case "Average":
      return `${name} scores ${s} (Average). In plain terms: the strengths and weaknesses roughly cancel out — the engine neither champions nor rejects this business.`;
    case "Weak":
      return `${name} scores ${s} (Weak). In plain terms: the engine found more problems than strengths here — approach only with a specific reason to disagree.`;
    default:
      return `${name} scores ${s} (Poor). In plain terms: most quality tests failed — the engine treats this as a business to avoid unless you have first-hand contrary knowledge.`;
  }
}

function pillarPlain(key: string, comp: ScoreComponent): string {
  const question = PILLAR_PLAIN[key] ?? "What this pillar measures";
  const share = comp.max > 0 ? Math.round((comp.score / comp.max) * 100) : 0;
  const level = share >= 80 ? "strong" : share >= 60 ? "decent" : share >= 40 ? "mixed" : "weak";
  return `${question} Verdict: ${level} (${comp.score}/${comp.max}). ${comp.why}`;
}

function driverFromPillar(comp: ScoreComponent): PlainDriver | null {
  if (comp.max <= 0) return null;
  const share = comp.score / comp.max;
  if (share >= 0.75) return { title: comp.label, detail: comp.why, positive: true };
  if (share <= 0.4) return { title: comp.label, detail: comp.why, positive: false };
  return null;
}

function masterPlain(row: { investor: string; score: number | null; verdict: string; rulesMeasured: number | null; rulesPassed: number | null }): string {
  if (row.score == null) {
    return `${row.investor}'s rules could not be scored on the data stored here (${row.rulesMeasured ?? 0} measurable checks) — this is an honest abstain, not a neutral verdict.`;
  }
  const passed = row.rulesPassed != null && row.rulesMeasured != null ? `${row.rulesPassed}/${row.rulesMeasured} published checks passed` : "his published checks ran";
  return `${row.investor} would read this stock at ${row.score}/100 — ${passed}. ${row.verdict}.`;
}

function redFlagPlain(f: RedFlag): string {
  const lead =
    f.severity === "high"
      ? "A serious warning"
      : f.severity === "medium"
        ? "A warning worth checking"
        : "A minor note";
  return `${lead}: ${f.message}`;
}

export function explainScore(detail: StockDetail): ScoreExplanation {
  const profile = detail.profile;
  const ii = detail.intelligentInvestor;
  const masters: InvestorRulesSummary | null = detail.investorRules ?? null;
  const honesty = detail.scoringHonesty ?? null;
  const reds = detail.redFlags;

  const positives: PlainDriver[] = [];
  const negatives: PlainDriver[] = [];

  for (const comp of ii.components) {
    const d = driverFromPillar(comp);
    if (d) (d.positive ? positives : negatives).push(d);
  }

  if (detail.coffeeCan?.status === "SAURABH MUKHERJEA PASS") {
    positives.push({
      title: "Saurabh Mukherjea compounder",
      detail: `This stock passed Saurabh Mukherjea's strict 10-year Saurabh Mukherjea filter — revenue grew at least 10% and returns on capital stayed above 15% in every tested year (${detail.coffeeCan.yearsPassed} of ${detail.coffeeCan.yearsTested} years passed). That is the profile of a genuine long-term compounder.`,
      positive: true,
    });
  } else if (detail.coffeeCan?.status === "FAIL") {
    negatives.push({
      title: "Failed the Saurabh Mukherjea test",
      detail: `The 10-year Saurabh Mukherjea filter failed in ${detail.coffeeCan.yearsFailed} of ${detail.coffeeCan.yearsTested} tested years — growth or returns on capital dipped below the strict bars at least once. Great compounders rarely trip this filter.`,
      positive: false,
    });
  }

  const g = detail.growth;
  if (g?.epsCagr10y != null && Number.isFinite(g.epsCagr10y)) {
    if (g.epsCagr10y >= 12) {
      positives.push({
        title: "Profits compound fast",
        detail: `Earnings per share grew at ${pct1(g.epsCagr10y)} per year over the last decade — meaning profit roughly ${g.epsCagr10y >= 15 ? "doubled every 5 years" : "compounded well ahead of inflation"}.`,
        positive: true,
      });
    } else if (g.epsCagr10y < 0) {
      negatives.push({
        title: "Profits shrank over the decade",
        detail: `Earnings per share actually declined ${pct1(Math.abs(g.epsCagr10y))} per year over 10 years — the business is shrinking, not compounding.`,
        positive: false,
      });
    }
  }

  for (const f of reds.flags.filter((x) => x.severity === "high").slice(0, 3)) {
    negatives.push({ title: f.rule, detail: redFlagPlain(f), positive: false });
  }

  const mos = detail.valuation?.marginOfSafetyPct ?? null;
  if (detail.valuation?.verdict === "Potentially undervalued") {
    positives.push({
      title: "The price looks cheap",
      detail: `The valuation engine reads today's price as potentially below intrinsic value${mos != null ? ` (margin of safety about ${pct1(mos)})` : ""}. Cheap does not mean safe — but it means you are not paying top price.`,
      positive: true,
    });
  } else if (detail.valuation?.verdict === "Richly valued") {
    negatives.push({
      title: "The price looks expensive",
      detail: `The valuation engine reads today's price as rich${mos != null ? ` (margin of safety is negative, about ${pct1(mos)})` : ""}. Even a good business can be a poor investment at the wrong price.`,
      positive: false,
    });
  }

  const mgmt = detail.management;
  if (mgmt?.pledgeLatest != null && mgmt.pledgeLatest > 5) {
    negatives.push({
      title: "Promoter shares are pledged",
      detail: `${pct1(mgmt.pledgeLatest)} of the promoter's shareholding is pledged (borrowed against). A margin call on those shares can force sudden selling — a classic retail-investor trap.`,
      positive: false,
    });
  }

  const compounder = detail.compounder ?? null;
  if (compounder?.total != null && Number.isFinite(compounder.total)) {
    if (compounder.total >= 70) {
      positives.push({
        title: `Compounder lab score ${Math.round(compounder.total)}/100`,
        detail: `The dedicated compounding engine (growth + reinvestment quality + runway) rates this business ${Math.round(compounder.total)}/100 — the profile of a company that can multiply value over years, not just survive.`,
        positive: true,
      });
    } else if (compounder.total <= 40) {
      negatives.push({
        title: `Compounder lab score ${Math.round(compounder.total)}/100`,
        detail: `The dedicated compounding engine rates this business only ${Math.round(compounder.total)}/100 — growth, reinvestment quality or runway is thin somewhere. Long-term compounding is unlikely at this grade.`,
        positive: false,
      });
    }
  }

  if (honesty?.capApplied === true) {
    negatives.push({
      title: "The score was capped for a fatal flaw",
      detail: `The honesty layer capped the masters' consensus at ${honesty.cappedConsensusScore ?? "—"}/100: ${honesty.capReason ?? "a serious red flag outranks arithmetic"}. A capped score means the strengths below cannot cancel this problem.`,
      positive: false,
    });
  }

  const consensusPlain =
    masters?.combinedScore != null
      ? `The long-term masters (Mukherjea, Lynch, Greenblatt's Magic Formula) have scored this stock on their published rules — ${masters.combinedVerdict.toLowerCase()}.`
      : "The long-term masters' consensus could not be computed on the stored data.";

  const overall = [
    gradeSentence(ii.grade, profile.name, ii.total),
    consensusPlain,
    reds.highCount > 0
      ? `There ${reds.highCount === 1 ? "is 1 serious red flag" : `are ${reds.highCount} serious red flags`} in the books — read the negatives below before acting.`
      : "No serious red flags were found in the stored financials.",
    detail.dataCoverage?.shortHistory
      ? `Honesty note: only ${detail.dataCoverage.yearsWithStatements} years of statements are stored — scores carry lower confidence on short histories.`
      : null,
  ]
    .filter((x): x is string => x != null)
    .join(" ");

  return {
    ticker: profile.ticker,
    name: profile.name,
    headline: `Why ${profile.name} (${profile.ticker}) scores ${ii.total != null ? `${ii.total}/100` : "—"}`,
    scoreSummary: {
      iiScore: ii.total ?? null,
      grade: ii.grade,
      verdict: detail.valuation?.verdict ?? "Cannot assess",
      confidence: honesty?.confidenceGrade ?? ii.confidence?.tier ?? null,
    },
    overall,
    positives: positives.slice(0, 6),
    negatives: negatives.slice(0, 6),
    pillars: ii.components.map((c) => ({
      label: c.label,
      score: c.score,
      max: c.max,
      plain: pillarPlain(c.key, c),
    })),
    masters:
      masters?.rows.map((r) => ({
        investor: r.investor,
        score: r.score,
        verdict: r.verdict,
        rulesMeasured: r.rulesMeasured,
        rulesPassed: r.rulesPassed,
        plain: masterPlain(r),
      })) ?? [],
    masterConsensus:
      masters?.combinedScore != null
        ? {
            score: Math.round(masters.combinedScore),
            verdict: masters.combinedVerdict,
            plain: consensusPlain,
          }
        : null,
    redFlags: reds.flags.slice(0, 5).map((f) => ({ severity: f.severity, message: f.message, plain: redFlagPlain(f) })),
    widerMasters: WIDER_MASTERS_NOTE,
    dataCaveat: detail.dataCoverage?.shortHistory
      ? `Short history: ${detail.dataCoverage.label}.`
      : (ii.missingData?.length ?? 0) > 0
        ? `${ii.missingData.length} data point(s) were missing and simply not scored — never guessed.`
        : null,
  };
}

export type ExplainSwingRow = Omit<SwingBoardRow, "setup" | "quality"> & {
  setup: SwingBoardRow["setup"] | null;
  quality: SwingBoardRow["quality"] | null;
};

export function explainSwingSignal(row: ExplainSwingRow | null, fallbackTrend?: { trend: string; note: string } | null): SwingExplanation {
  if (!row) {
    const plain =
      fallbackTrend?.note ??
      "This stock is not on the current swing board — the swing engine only lists liquid, high-quality setups, and this name did not make the cut in the latest scan. No swing signal exists for it right now, and the engine does not invent one.";
    return {
      ticker: "",
      signal: "NOT ON BOARD",
      conviction: null,
      headline: "No swing trade signal right now",
      plain,
      bullets: [],
      risks: ["A missing board seat is not a sell signal — it simply means the setup conditions are absent."],
      entry: "—",
      stop: "—",
      target: "—",
      dataCaveat: "The swing board re-scans the liquid universe regularly; a stock can join or drop off as its setup forms or fades.",
    };
  }

  const signal = row.signal ?? "NONE";
  const conviction = row.conviction ?? null;
  const headline =
    signal === "BUY"
      ? `Swing signal: BUY (${conviction ?? "—"} conviction)`
      : signal === "WATCH"
        ? "Swing signal: WATCH — not buyable yet"
        : "Swing signal: none";

  const bullets: string[] = [];
  if (row.trend === "UP") bullets.push("The trend is UP: price is above its key moving averages and making higher lows — trades in the direction of an uptrend win more often.");
  else if (row.trend === "DOWN") bullets.push("The trend is DOWN: the stock is below its key averages — the engine avoids buying against a downtrend.");
  else if (row.trend === "FLAT") bullets.push("The trend is FLAT: price is going sideways, which usually means no edge either way.");
  if (row.rsi14 != null) {
    const r = row.rsi14;
    bullets.push(
      r >= 70
        ? `Momentum is hot (RSI ${r.toFixed(0)}) — the stock is overbought; chasing it here risks buying a top.`
        : r <= 30
          ? `Momentum is washed out (RSI ${r.toFixed(0)}) — oversold, which can bounce but can also keep falling.`
          : `Momentum is balanced (RSI ${r.toFixed(0)}) — neither overheated nor washed out.`,
    );
  }
  if (row.setup === "PULLBACK_TO_SUPPORT") bullets.push("Setup: a pullback to support — the stock rose, then cooled off to a level where buyers previously stepped in. That dip is the classic low-risk entry window.");
  else if (row.setup === "DIVERGENCE") bullets.push("Setup: a divergence — price is still moving one way while the underlying momentum reading weakens, often the first hint of a turn.");
  else if (row.setup === "NO_SETUP") bullets.push("No clean setup: price is not at a support level, a breakout, or a divergence — there is no low-risk entry point to describe.");
  else bullets.push("This stored swing read predates the setup-grading upgrade — the setup type and quality were not recorded back then, so they are not narrated here (never guessed).");
  if (row.reasons?.length) bullets.push(...row.reasons.slice(0, 4));
  if (row.volumeConfirm?.verdict != null && row.volumeConfirm.verdict !== "ABSTAINS") {
    bullets.push(
      row.volumeConfirm.verdict === "CONFIRMS"
        ? "Volume backs the move — real participation, not a thin drift."
        : row.volumeConfirm.verdict === "DRY"
          ? "Volume is balanced — up-day and down-day volume are roughly equal, so participation neither backs nor warns against the move."
          : "Volume cautions — down-day volume outweighs up-day volume, the failure footprint of distribution; the signal is weaker.",
    );
  }

  const risks: string[] = [];
  if (row.stopPct != null) risks.push(`The plan risks ${pct1(row.stopPct)} from entry to the stop level — decide before buying whether you can accept that loss.`);
  if (row.earningsCollision?.daysAway != null && row.earningsCollision.daysAway <= 30) {
    risks.push(`Results are due in about ${row.earningsCollision.daysAway} day(s) — earnings can gap the price straight through any stop. The engine flags this rather than pretending the stop protects you.`);
  }
  if (row.quality === "C" || row.quality === "D") risks.push(`Setup quality is only ${row.quality} — the statistical edge is thin; position size should be smaller or skipped.`);
  risks.push("A swing signal is a reading, not advice — the swing sleeve is capped at a small share of the corpus and every position carries a hard exit.");

  const plain =
    signal === "BUY"
      ? `The swing engine's read: BUY with ${conviction ?? "—"} conviction. In plain terms — the trend is in the right direction, the price is at a sensible entry window, and the reward-to-risk math works (${row.riskRewardRatio != null ? `${row.riskRewardRatio.toFixed(1)}:1` : "not measured"}). The engine still expects you to respect the stop, because the whole method depends on cutting losers fast.`
      : signal === "WATCH"
        ? "The swing engine's read: WATCH. In plain terms — something interesting is forming (trend or setup) but the conditions for a high-quality entry are not all met yet. The engine would rather miss a trade than take a bad one."
        : "The swing engine's read: no signal. In plain terms — trend, setup and volume do not line up in a way that historically paid. Doing nothing is the correct swing action.";

  return {
    ticker: row.symbol,
    signal,
    conviction,
    headline,
    plain,
    bullets: bullets.slice(0, 7),
    risks: risks.slice(0, 5),
    entry: row.entryLow != null && row.entryHigh != null ? `${rs(row.entryLow)} – ${rs(row.entryHigh)}` : "—",
    stop: row.stop != null ? rs(row.stop) : "—",
    target: row.target != null ? rs(row.target) : "—",
    trend: row.trend ?? null,
    rsi14: row.rsi14 ?? null,
    dataCaveat: "Swing reads come from stored daily price bars; stale bars honestly widen the abstain zone rather than guessing.",
  };
}

export function explainStockScope(detail: StockDetail, prediction?: PredictionSummaryLite | null): ScopeExplanation {
  const profile = detail.profile;
  const g = detail.growth;
  const gp = detail.growthPotential ?? null;

  const drivers: PlainDriver[] = [];
  const headwinds: PlainDriver[] = [];

  if (g?.revenueCagr5y != null && Number.isFinite(g.revenueCagr5y)) {
    (g.revenueCagr5y >= 10 ? drivers : g.revenueCagr5y < 4 ? headwinds : drivers).push({
      title: `Revenue growth ${pct1(g.revenueCagr5y)}/yr (5y)`,
      detail:
        g.revenueCagr5y >= 10
          ? "Sales are compounding at a double-digit pace — the business is winning customers or pricing power, or both. This is the fuel for a long-term thesis."
          : g.revenueCagr5y < 4
            ? "Sales growth is slow — future upside must come from margins or re-rating, not from a growing business. That is a weaker foundation."
            : "Sales are growing steadily, at a moderate pace.",
      positive: g.revenueCagr5y >= 4,
    });
  }
  const latestRoce = detail.computed?.[detail.computed.length - 1]?.rocePct ?? null;
  const latestRoe = detail.computed?.[detail.computed.length - 1]?.roePct ?? null;
  const returnMetric = profile.companyType === "financial" ? latestRoe : latestRoce;
  const returnName = profile.companyType === "financial" ? "ROE" : "ROCE";
  if (returnMetric != null) {
    (returnMetric >= 15 ? drivers : returnMetric < 10 ? headwinds : drivers).push({
      title: `${returnName} ${pct1(returnMetric)}`,
      detail:
        returnMetric >= 15
          ? `Every ₹100 the business deploys earns about ₹${returnMetric.toFixed(0)} a year — capital is working hard, which is the engine of compounding.`
          : returnMetric < 10
            ? `Every ₹100 deployed earns only about ₹${returnMetric.toFixed(0)} a year — the business is a mediocre user of capital; long-term wealth creation is hard at this rate.`
            : `Returns on capital are moderate (about ₹${returnMetric.toFixed(0)} per ₹100 deployed).`,
      positive: returnMetric >= 10,
    });
  }
  if (gp?.grade === "Strong" || gp?.grade === "Solid") {
    drivers.push({
      title: `Growth-potential grade: ${gp.grade}`,
      detail: gp.summary,
      positive: true,
    });
  } else if (gp?.grade === "Limited" || gp?.grade === "Poor") {
    headwinds.push({
      title: `Growth-potential grade: ${gp.grade}`,
      detail: gp.summary,
      positive: false,
    });
  }
  const orderBook = detail.orderBook;
  if (orderBook?.orderBookCr != null && orderBook.orderBookCr > 0) {
    drivers.push({
      title: `Order book ₹${Math.round(orderBook.orderBookCr).toLocaleString("en-IN")} Cr`,
      detail: "Future revenue is partly already contracted — customers have committed to buy. Order books make growth more visible and more certain.",
      positive: true,
    });
  }
  const moat = profile.moatScore;
  if (moat != null) {
    (moat >= 6 ? drivers : moat <= 3 ? headwinds : drivers).push({
      title: `Moat score ${moat}/10`,
      detail: moat >= 6 ? "The business has durable competitive advantages — competitors struggle to take its profits away, which protects the next decade of growth." : moat <= 3 ? "Competitive advantages look thin — profits here can be competed away, which caps the future." : "The moat is moderate — some protection, but not unassailable.",
      positive: moat >= 4,
    });
  }
  const pledge = detail.management?.pledgeLatest ?? null;
  if (pledge != null && pledge > 5) {
    headwinds.push({
      title: "Promoter pledge",
      detail: `${pct1(pledge)} of promoter shares are pledged — a governance overhang that can ambush the price.`,
      positive: false,
    });
  }

  const valVerdict = detail.valuation?.verdict ?? "Cannot assess";
  const valuationPlain =
    valVerdict === "Potentially undervalued"
      ? "On price: the engine reads the stock as potentially cheap today — you are buying below its estimated fair value."
      : valVerdict === "Reasonably valued"
        ? "On price: the engine reads the stock as fairly priced — you are paying roughly what it is worth, so returns must come from growth."
        : valVerdict === "Richly valued"
          ? "On price: the engine reads the stock as expensive — you are paying a premium, and premium prices need premium future growth to work out."
          : "On price: the engine could not judge value on the stored data.";

  const predPlain =
    prediction?.basePct != null
      ? `The 12-month forward engine's base case is ${pct1(prediction.basePct)} (bear ${pct1(prediction.bearPct)} / bull ${pct1(prediction.bullPct)}), confidence ${(prediction.confidence ?? "—").toLowerCase()}. That is a scenario band from earnings growth, quality, momentum and valuation — not a promise.`
      : null;

  const bullCase = [
    drivers.slice(0, 3).map((d) => d.title).join("; "),
    predPlain ? "the forward engine's base-to-bull band stays positive" : null,
  ]
    .filter((x): x is string => x != null && x.length > 0)
    .join(" · ") || "There is no measured bull case on the stored data — the engine refuses to narrate one.";

  const bearCase = [
    headwinds.slice(0, 3).map((d) => d.title).join("; "),
    valVerdict === "Richly valued" ? "the price already assumes a lot goes right" : null,
  ]
    .filter((x): x is string => x != null && x.length > 0)
    .join(" · ") || "No material headwinds were measurable on the stored data.";

  const firstDriver = drivers[0]?.title.toLowerCase() ?? null;
  const secondDriver = drivers[1]?.title.toLowerCase() ?? null;
  const thesis =
    drivers.length >= 2 && firstDriver != null && secondDriver != null && (detail.investorRules?.combinedScore ?? 0) >= 55
      ? `Why consider ${profile.name}: the stored numbers describe a business that ${firstDriver} and ${secondDriver}, while scoring above the mid-line on the masters' published checklists. That combination — visible growth, working capital, and a price you can at least justify — is the classic case for a long-term holding. It is not a promise; it is the engine's honest read of what the data supports today.`
      : drivers.length >= 1 && firstDriver != null
        ? `Why consider ${profile.name}: ${firstDriver} stands out in the stored data. A single strong driver is a starting point for research, not a full thesis — check the negatives in the score explanation before acting.`
        : `The stored data does not yet make a measurable case for investing in ${profile.name}. That is an honest no-case, not a hidden negative — fetch more data or wait for the fundamentals to speak.`;

  const horizon =
    detail.coffeeCan?.status === "SAURABH MUKHERJEA PASS" || (detail.investorRules?.combinedScore ?? 0) >= 60
      ? "Holding style: long-term core (multi-year, Saurabh Mukherjea discipline — buy genuinely good businesses and let them compound)."
      : "Holding style: this reads as a satellite or swing candidate rather than a core holding — size it smaller and review the thesis more often.";

  const ranker = detail.ranker ?? null;
  const ltisPlain =
    ranker?.longTermInvestmentScore != null && Number.isFinite(ranker.longTermInvestmentScore)
      ? `The long-term rule engine scores it ${Math.round(ranker.longTermInvestmentScore)}/100${ranker.ruleModeScorePct != null ? ` (rule-mode pass ${Math.round(ranker.ruleModeScorePct)}%)` : ""}${ranker.gated ? " — but hard gates tripped, see the investment section" : ""}.`
      : null;

  const headline =
    gp?.grade != null
      ? `${profile.name}: growth scope reads ${gp.grade.toLowerCase()} on the stored data`
      : `${profile.name}: growth scope not yet measurable`;

  return {
    ticker: profile.ticker,
    name: profile.name,
    headline,
    plain: [
      `Future scope in one paragraph: ${gp?.summary ?? "the growth-potential engine has too little data to grade this business yet."}`,
      valuationPlain,
      ltisPlain,
    ]
      .filter((x): x is string => x != null)
      .join(" "),
    growthDrivers: drivers.slice(0, 5),
    growthHeadwinds: headwinds.slice(0, 5),
    bullCase,
    bearCase,
    investmentThesis: thesis,
    horizon,
    valuationPlain,
    prediction:
      prediction?.basePct != null
        ? {
            basePct12m: prediction.basePct,
            bearPct12m: prediction.bearPct,
            bullPct12m: prediction.bullPct,
            confidence: prediction.confidence ?? null,
            plain: predPlain ?? "The prediction engine ran but produced no usable 12-month band.",
          }
        : prediction
          ? {
              basePct12m: null,
              bearPct12m: null,
              bullPct12m: null,
              confidence: null,
              plain: `The prediction engine abstained: ${prediction.insufficientReason ?? "insufficient inputs"} — no forward band is shown, never a guessed one.`,
            }
          : null,
    dataCaveat: "Scope statements ride only on stored fundamentals and the forward engine — qualitative upside (new products, management changes) is invisible to this engine by design.",
  };
}

export interface InvestmentExplanation {
  ticker: string;
  headline: string;
  ltis: number | null;
  ruleModeScorePct: number | null;
  mode: string | null;
  strictModesPassed: string[];
  gated: boolean;
  gateCount: number;
  exitVerdict: string | null;
  exitConviction: string | null;
  holdHorizonMonths: number | null;
  exitReasons: string[];
  exitGeneratedAtKey: string | null;
  plain: string;
  bullets: string[];
  risks: string[];
  dataCaveat: string | null;
}

function ltisSentence(name: string, ranker: RankerResult): string {
  const s = ranker.longTermInvestmentScore;
  if (s == null || !Number.isFinite(s)) {
    return `${name}'s long-term investment score could not be computed (too many abstaining pillars) — the ranker refuses to guess, and so does this explanation.`;
  }
  const rounded = Math.round(s);
  if (ranker.gated) {
    return `The long-term rule engine wanted to score ${name} ${rounded}/100, but ${ranker.gates.triggeredCount} hard gate(s) tripped — non-negotiable failures that outrank any arithmetic. A gated stock cannot qualify as a "best" candidate no matter how good the weighted math looks.`;
  }
  if (rounded >= 75) {
    return `The long-term rule engine scores ${name} ${rounded}/100 — the weighted pillars (profitability, stability, valuation discipline, capital conduct) line up the way they do in the historical winners. In plain terms: this is the shape of business the long-term engine actively wants owned.`;
  }
  if (rounded >= 60) {
    return `The long-term rule engine scores ${name} ${rounded}/100 — a genuine long-term candidate with some unfinished homework. In plain terms: worth owning with eyes open, not a blind buy.`;
  }
  if (rounded >= 45) {
    return `The long-term rule engine scores ${name} ${rounded}/100 — borderline. In plain terms: the pillars disagree with each other, so this is a "study harder before committing" case, not a core holding.`;
  }
  return `The long-term rule engine scores ${name} only ${rounded}/100 — the weighted rules say this is not long-term material on the stored data. The engine would not own this at full size.`;
}

function exitSentence(exit: ExitSignalEvidenceLite | null | undefined): string | null {
  if (!exit) return null;
  const v = exit.verdict?.toUpperCase() ?? "";
  const horizonTxt =
    exit.horizonMonths != null && exit.horizonMonths > 0 ? ` The engine suggests re-checking in about ${exit.horizonMonths} month(s).` : "";
  if (v.includes("HOLD & ACCUMULATE")) {
    return `The exit engine's current verdict is HOLD & ACCUMULATE — the thesis is intact and valuation says this is an accumulation window: keeping the position AND adding on discipline is the engine's actual recommendation.${horizonTxt}`;
  }
  if (v.includes("HOLD")) {
    return `The exit engine's current verdict is HOLD — keep holding; nothing in the stored data says leave yet.${horizonTxt}`;
  }
  if (v.includes("REVIEW SOON")) {
    return `The exit engine's current verdict is REVIEW SOON — the warning lights are on; study the reasons below before adding more.${horizonTxt}`;
  }
  if (v.includes("EXIT")) {
    return `The exit engine's current verdict is EXIT REVIEW — it is questioning the position itself. Read the reasons below as exit homework, not as a footnote.${horizonTxt}`;
  }
  return `The exit engine's current verdict reads "${exit.verdict}".${horizonTxt}`;
}

export function explainInvestmentSignal(
  detail: StockDetail,
  exit?: ExitSignalEvidenceLite | null,
): InvestmentExplanation {
  const profile = detail.profile;
  const ranker = detail.ranker ?? null;
  const exitRead = exit ?? null;

  const bullets: string[] = [];
  const risks: string[] = [];

  if (ranker != null) {
    if (ranker.ruleModeScorePct != null) {
      bullets.push(
        ranker.ruleModeScorePct >= 70
          ? `Rule-mode pass ${Math.round(ranker.ruleModeScorePct)}% — the binary "does this business clear the published bar" rules mostly clear it.`
          : ranker.ruleModeScorePct >= 50
            ? `Rule-mode pass ${Math.round(ranker.ruleModeScorePct)}% — about half the binary rules clear the bar; the weighted score carries the rest.`
            : `Rule-mode pass ${Math.round(ranker.ruleModeScorePct)}% — most binary rules fail their bars; the weighted score alone cannot rescue that.`,
      );
    }
    if (ranker.strictModesPassed.length > 0) {
      bullets.push(
        `It satisfies the strict ${ranker.strictModesPassed.join(" + ")} discipline(s) — the hardest published filters this engine knows.`,
      );
    } else if (ranker.longTermInvestmentScore != null) {
      bullets.push("It satisfies no strict discipline (defensive strength / compounder) — the specialised filters all abstained or failed somewhere.");
    }
    if (ranker.gated) {
      risks.push(
        `${ranker.gates.triggeredCount} hard gate(s) tripped — these are the non-negotiable failure conditions (fatal red flags, forensic markers). A gated score is transparency, not a recommendation.`,
      );
    }
  }

  if (exitRead != null) {
    for (const r of (exitRead.reasons ?? []).slice(0, 3)) bullets.push(r);
    if ((exitRead.verdict ?? "").toUpperCase().includes("EXIT")) {
      risks.push("The exit engine is questioning the position — treat new buys here as arguing with the engine, and know why you disagree.");
    }
  }

  const exitTxt = exitSentence(exitRead);
  const parts: string[] = [];
  if (ranker != null) parts.push(ltisSentence(profile.name, ranker));
  if (exitTxt != null) parts.push(exitTxt);
  if (ranker == null && exitTxt == null) {
    parts.push(
      `Neither the long-term ranker nor the exit engine has a stored read for ${profile.name} yet — the ranker needs enough fundamental history and the exit engine runs over holdings and watchlist names. This is an honest blank, not a hidden verdict.`,
    );
  }

  const verdictWord =
    (exitRead?.verdict ?? "").toUpperCase().includes("EXIT")
      ? "exit review"
      : ranker?.gated
        ? "gated — handle with care"
        : ranker?.longTermInvestmentScore != null && ranker.longTermInvestmentScore >= 60 && !ranker.gated
          ? "long-term candidate"
          : "no clean long-term read";

  return {
    ticker: profile.ticker,
    headline: `The long-term investment engine's read: ${verdictWord}`,
    ltis: ranker?.longTermInvestmentScore != null && Number.isFinite(ranker.longTermInvestmentScore)
      ? Math.round(ranker.longTermInvestmentScore)
      : null,
    ruleModeScorePct:
      ranker?.ruleModeScorePct != null && Number.isFinite(ranker.ruleModeScorePct)
        ? Math.round(ranker.ruleModeScorePct)
        : null,
    mode: ranker?.mode ?? null,
    strictModesPassed: ranker?.strictModesPassed ?? [],
    gated: ranker?.gated ?? false,
    gateCount: ranker?.gates?.triggeredCount ?? 0,
    exitVerdict: exitRead?.verdict ?? null,
    exitConviction: exitRead?.conviction ?? null,
    holdHorizonMonths: exitRead?.horizonMonths ?? null,
    exitReasons: exitRead?.reasons ?? [],
    exitGeneratedAtKey: exitRead?.generatedAtKey ?? null,
    plain: parts.join(" "),
    bullets: bullets.slice(0, 6),
    risks: risks.slice(0, 4),
    dataCaveat:
      ranker == null
        ? "The ranker abstained on thin history — scores are never narrated from guessed pillars."
        : exitRead == null
          ? "No stored exit-signal read yet (the exit engine covers holdings and watchlist names on its daily pass)."
          : null,
  };
}
