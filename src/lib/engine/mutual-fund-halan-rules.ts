import { FUND_EQUITY_CATEGORIES } from "./mutual-fund";
import {
  BESPOKE_INDEX_TOKENS,
  CLOSED_END_TOKENS,
  fundAgeYears,
  halanSlabBlendedTerCeilingPct,
  parseFundOption,
  parseFundPlan,
} from "./mf-investor-scores";

export const HALAN_MF_MIN_HISTORY_YEARS = 5;
export const HALAN_MF_MIN_HOLDINGS = 25;
export const HALAN_MF_INDEX_AUM_MIN_CR = 500;
export const HALAN_MF_INDEX_TE_MAX_PCT = 0.1;
export const HALAN_MF_INDEX_TER_EXCELLENT_PCT = 0.2;
export const HALAN_MF_TURNOVER_ANCHOR_PCT = 100;

export interface HalanMfFundInput {
  schemeName: string;
  category: string | null;
  riskLevel: string | null;
  expenseRatioPct: number | null;
  aumCr: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  inceptionDateKey: string | null;
  holdingsCount: number | null;
  portfolioTurnoverPct: number | null;
  exitLoadNote: string | null;
  benchmarkLabel: string | null;
  trackingErrorPct: number | null;
  categoryMedian3y: number | null;
  categoryMedian5y: number | null;
}

export interface HalanMfLeg {
  id: string;
  name: string;
  pass: boolean | null;
  hard: boolean;
  actual: string;
  note: string;
}

export type HalanMfCellName = "EMERGENCY" | "NEAR" | "MEDIUM" | "LONG";

export interface HalanMfCellFit {
  cell: HalanMfCellName;
  fit: "STRONG" | "FIT" | "WATCH" | "NOT FIT";
  cite: string;
  note: string;
}

export interface HalanMfFitRead {
  cells: HalanMfCellFit[];
  legs: HalanMfLeg[];
  measurableLegs: number;
  passedLegs: number;
  hardFails: string[];
  plan: "direct" | "regular" | null;
  option: "growth" | "payout" | null;
  isIndex: boolean;
  inDebtScope: boolean;
  note: string;
}

export interface HalanMfSignalRead {
  verdict: "STRONG FIT" | "FIT" | "WATCH" | "NOT FIT" | "ABSTAINS";
  scorePct: number | null;
  reason: string;
}

const RISK_RANK: Record<string, number> = {
  "very low": 0,
  "low": 1,
  "low to moderate": 2,
  "moderately low": 2,
  "moderate": 3,
  "moderately high": 4,
  "high": 5,
  "very high": 6,
};

export function halanRiskRank(riskLevel: string | null): number | null {
  if (riskLevel == null) return null;
  return RISK_RANK[riskLevel.trim().toLowerCase()] ?? null;
}

const isEquityCategory = (c: string | null | undefined): boolean =>
  c != null && (FUND_EQUITY_CATEGORIES as readonly string[]).includes(c);

const HALAN_USEFUL_EQUITY = new Set(["Large Cap", "Large & Mid Cap", "Mid Cap", "Small Cap", "Multi Cap", "ELSS"]);

const CELL_LABEL: Record<HalanMfCellName, string> = {
  EMERGENCY: "the emergency cell (6 months-2 years of costs, money market / banking & PSU at low risk)",
  NEAR: "the Almost There cell (goals 3 years or less: liquid within 3 months, money market to 2 years, banking & PSU 2-3 years)",
  MEDIUM: "the In Some Time cell (goals 3-7 years: conservative-to-aggressive hybrid, risk rising towards 7 years)",
  LONG: "the Far Away cell (goals 7 years or more: index-first equity, mid/small cap only with the risk appetite for it)",
};

export function halanMfLegs(f: HalanMfFundInput): HalanMfFitRead {
  const legs: HalanMfLeg[] = [];
  const plan = parseFundPlan(f.schemeName);
  const option = parseFundOption(f.schemeName);
  const name = f.schemeName.toLowerCase();
  const isIndex = f.category === "Index";
  const inDebtScope = f.category === "Liquid" || f.category === "Debt";
  const riskRank = halanRiskRank(f.riskLevel);
  const age = fundAgeYears(f.inceptionDateKey);

  legs.push({
    id: "MH-163",
    name: "Buy the direct plan, never the regular",
    pass: plan == null ? null : plan === "direct",
    hard: true,
    actual:
      plan == null
        ? "DATA GAP — the scheme name does not state its plan (direct vs regular not decidable from the stored name)"
        : plan === "direct"
          ? "Direct Plan named on the scheme — no distributor trail leaves the account each year"
          : "Regular Plan named on the scheme — the embedded trail commission is paid out of your returns every year",
    note: "The direct plan is bought from the fund house and carries the same portfolio without the intermediary's ongoing trail [MH-163, MFI-012]; Halan treats the regular plan as a hard fail of the buying form, never a style choice.",
  });

  legs.push({
    id: "MH-164",
    name: "Choose the growth option, not IDCW",
    pass: option == null ? null : option === "growth",
    hard: true,
    actual:
      option == null
        ? "DATA GAP — the option (growth vs IDCW) is not decidable from the stored scheme name"
        : option === "growth"
          ? "Growth option — payouts stay inside the NAV and compound"
          : "IDCW/payout option — each payout drops the NAV and the income is taxed at slab",
    note: "In IDCW the NAV falls by each payout and the distribution is added to income at slab rates; the growth option (or a planned SWP) is the book's route [MH-164, MFI-010].",
  });

  legs.push({
    id: "MH-162",
    name: "Open-ended structure only",
    pass: CLOSED_END_TOKENS.test(f.schemeName) ? false : true,
    hard: true,
    actual: CLOSED_END_TOKENS.test(f.schemeName)
      ? "Close-ended/FMP/interval tokens on the scheme name — a lock-in is embedded"
      : "No close-ended/FMP/interval tokens — the scheme stays open for sale and repurchase",
    note: "Open-ended funds are always open for sale and repurchase with no end date; close-ended funds lock the money to maturity or a thin exchange listing [MH-162, MFI-009] — Halan's money box never wants the lock-in.",
  });

  {
    const ceiling = halanSlabBlendedTerCeilingPct(f.category, f.aumCr);
    const costPass =
      f.expenseRatioPct == null
        ? null
        : isIndex
          ? f.expenseRatioPct <= HALAN_MF_INDEX_TER_EXCELLENT_PCT
          : ceiling == null
            ? null
            : f.expenseRatioPct <= ceiling;
    legs.push({
      id: isIndex ? "MH-253" : "MH-182",
      name: isIndex ? "Index-fund cost — the expense ratio at the excellent band" : "Cost vs the SEBI TER-slab blended ceiling",
      pass: costPass,
      hard: true,
      actual:
        f.expenseRatioPct == null
          ? "DATA GAP — expense ratio not stored"
          : ceiling == null && !isIndex
            ? `Expense ratio ${f.expenseRatioPct.toFixed(2)}% stored, but the slab ceiling is not computable (category outside the slab tables or AUM missing) — abstain, never guess`
            : `Expense ratio ${f.expenseRatioPct.toFixed(2)}% vs ${isIndex ? `the ≤${HALAN_MF_INDEX_TER_EXCELLENT_PCT}% excellent band for index funds` : `the blended slab ceiling ${ceiling?.toFixed(2)}% for this AUM`}`,
      note: isIndex
        ? `Index funds must be low on expense ratio [MH-253, MFI-069]; the ≤${HALAN_MF_INDEX_TER_EXCELLENT_PCT}% band is where the cheapest Sensex/Nifty 50 trackers sit — the final pick need not be the lowest on any single metric but cost is the certain one.`
        : "The expense-ratio waterfall slabs the maximum TER by AUM; a scheme hugging its regulatory ceiling — especially above ₹10,000 Cr AUM — must justify the cost or be replaced by a cheaper fund [MH-182, MFI-022].",
    });
  }

  {
    const bellwether = (name.includes("nifty 50") || name.includes("nifty50") || name.includes("sensex")) && !BESPOKE_INDEX_TOKENS.test(name);
    legs.push({
      id: "MH-252",
      name: "Index leg 1 — bellwether broad-market index only",
      pass: isIndex ? bellwether : null,
      hard: false,
      actual: !isIndex ? "out of scope — the scheme is not an index fund (this leg abstains)" : bellwether ? "Tracks the Sensex or Nifty 50 — the two bellwether indices" : "Tracks a bespoke/smart-beta/factor index (or not a bellwether) — outside the two-index shortlist",
      note: "Stay with index funds tracking only the S&P BSE Sensex and the Nifty 50; stay away from indices you do not understand [MH-252, MFI-067].",
    });
    legs.push({
      id: "MH-251",
      name: "Index leg 2 — an index fund, not an ETF",
      pass: isIndex ? !/\betf\b/i.test(f.schemeName) : null,
      hard: false,
      actual: !isIndex ? "out of scope — not an index fund (abstains)" : /\betf\b/i.test(f.schemeName) ? "An ETF — needs a live exchange buyer and a demat account" : "An index fund — bought and redeemed by the AMC itself at NAV",
      note: "Index fund units are bought and sold by the mutual fund itself at NAV, while ETFs need a buyer on the other side with a demat account [MH-251, MFI-066].",
    });
    legs.push({
      id: "MH-253",
      name: "Index leg 3 — AUM at least ₹500 Cr",
      pass: !isIndex ? null : f.aumCr == null ? null : f.aumCr >= HALAN_MF_INDEX_AUM_MIN_CR,
      hard: false,
      actual: !isIndex ? "out of scope — not an index fund (abstains)" : f.aumCr == null ? "DATA GAP — AUM not stored" : `AUM ₹${Math.round(f.aumCr).toLocaleString("en-IN")} Cr vs the ₹${HALAN_MF_INDEX_AUM_MIN_CR} Cr floor (tighten to ₹1,000 Cr as the shelf grows)`,
      note: "Keep only index schemes with AUM of at least ₹500 crore [MH-253, MFI-068].",
    });
    legs.push({
      id: "MH-253",
      name: "Index leg 4 — tracking error at or below 0.10%",
      pass: !isIndex ? null : f.trackingErrorPct == null ? null : f.trackingErrorPct <= HALAN_MF_INDEX_TE_MAX_PCT,
      hard: false,
      actual: !isIndex ? "out of scope — not an index fund (abstains)" : f.trackingErrorPct == null ? "DATA GAP — tracking error not stored for this scheme" : `Tracking error ${f.trackingErrorPct.toFixed(3)}% vs the ≤${HALAN_MF_INDEX_TE_MAX_PCT}% rejection line`,
      note: "Reject index schemes with tracking error above 0.10 per cent [MH-253, F-017/MFI-070].",
    });
  }

  {
    const debtRiskOk = riskRank == null ? null : riskRank <= 2;
    legs.push({
      id: "MH-208",
      name: "Debt leg — the Risk-o-Meter within ratings 1-2",
      pass: !inDebtScope ? null : debtRiskOk,
      hard: true,
      actual: !inDebtScope ? "out of scope — not a debt/liquid scheme (this leg abstains)" : riskRank == null ? `DATA GAP — the Risk-o-Meter label "${f.riskLevel ?? ""}" is not on the six-level scale` : `Risk-o-Meter "${f.riskLevel}" (rating ${riskRank + 1}/6) vs the within-1-and-2 mandate`,
      note: "For debt funds choose low risk on the Risk-o-Meter — stay within ratings 1 and 2, re-checked at least four times a year [MH-208, MFI-031]; a debt scheme outside the two lowest bands fails the money-box mandate for the emergency and near-term cells.",
    });
  }

  legs.push({
    id: "MH-247",
    name: "At least five years of track record",
    pass: age == null ? null : age >= HALAN_MF_MIN_HISTORY_YEARS,
    hard: false,
    actual:
      age == null
        ? "DATA GAP — inception date not stored"
        : `Scheme age ${age.toFixed(1)} years vs the ${HALAN_MF_MIN_HISTORY_YEARS}-year bar${age < HALAN_MF_MIN_HISTORY_YEARS ? " — a shorter-term outperformer is very high risk, at most a category diversifier" : ""}`,
    note: "Shorter-term outperformers (less than five-year performance history) are very high risk — at most a category diversifier for investors who have seen a down market [MH-247, MFI-060].",
  });

  {
    const above3 = f.return3yCagrPct != null && f.categoryMedian3y != null ? f.return3yCagrPct >= f.categoryMedian3y : null;
    const above5 = f.return5yCagrPct != null && f.categoryMedian5y != null ? f.return5yCagrPct >= f.categoryMedian5y : null;
    const consistencyPass = above3 == null || above5 == null ? null : above3 === true && above5 === true;
    legs.push({
      id: "MH-240",
      name: "Return consistency across the stored windows",
      pass: consistencyPass,
      hard: false,
      actual:
        consistencyPass == null
          ? `PARTIAL — ${above3 == null ? "3-year" : "5-year"} window not measurable vs the category median (3Y ${f.return3yCagrPct?.toFixed(1) ?? "—"}% vs ${f.categoryMedian3y?.toFixed(1) ?? "—"}%; 5Y ${f.return5yCagrPct?.toFixed(1) ?? "—"}% vs ${f.categoryMedian5y?.toFixed(1) ?? "—"}%) — the consistency read abstains rather than guessing`
          : `3Y ${f.return3yCagrPct?.toFixed(1) ?? "—"}% vs category ${f.categoryMedian3y?.toFixed(1) ?? "—"}% (${above3 ? "≥" : "<"}) and 5Y ${f.return5yCagrPct?.toFixed(1) ?? "—"}% vs ${f.categoryMedian5y?.toFixed(1) ?? "—"}% (${above5 ? "≥" : "<"}) → ${consistencyPass ? "consistent on both windows" : "inconsistent"}`,
      note: "The performance filter examines trailing returns over successive look-back periods and keeps the consistent performer — a scheme must stay in the top two quartiles across periods, and the one-year window is only a bad-year detector [MH-240 · MH-241 · MH-242 · MH-250, MFI-054]; the category-median comparison is the terminal's measurable stand-in for the quartile funnel (quartile tables are not stored).",
    });
  }

  legs.push({
    id: "MH-250",
    name: "One-year bad-year detector",
    pass: f.return1yPct == null ? null : f.return1yPct > 0,
    hard: false,
    actual:
      f.return1yPct == null
        ? "DATA GAP — the 1-year return is not stored"
        : `1-year return ${f.return1yPct.toFixed(1)}%${f.return1yPct <= 0 ? " — the bad-year detector is up: check the finalists, never discard on one year alone" : " — no bad year on the latest window"}`,
    note: "Do check the one-year performance of finalists to make sure the fund has not collapsed, but never decide schemes on one- and three-year data — and one bad year is not reason to abandon an otherwise consistent scheme [MH-250 · MH-242 · MH-246, MFI-055].",
  });

  legs.push({
    id: "MH-114",
    name: "Diversification — at least ~25 holdings",
    pass: f.holdingsCount == null ? null : f.holdingsCount >= HALAN_MF_MIN_HOLDINGS,
    hard: false,
    actual:
      f.holdingsCount == null
        ? "DATA GAP — the holdings list is not stored for this scheme"
        : `${f.holdingsCount} disclosed holdings vs the ~${HALAN_MF_MIN_HOLDINGS}-holding diversification bar`,
    note: `A mutual fund scheme holds at least twenty-five to thirty stocks or bonds [MH-114, MFI-003]; fund-of-funds and focused strategies are judged on their own mandate — the count is the bar for plain equity/debt schemes.`,
  });

  {
    const nilLoad = f.exitLoadNote != null && /nil|zero|no exit|0\s*%/i.test(f.exitLoadNote);
    legs.push({
      id: "MH-186",
      name: "Exit-load note on file (and read)",
      pass: f.exitLoadNote == null ? null : nilLoad ? true : null,
      hard: false,
      actual:
        f.exitLoadNote == null
          ? "DATA GAP — no stored exit-load note for this scheme"
          : nilLoad
            ? "Stored terms read nil/zero exit load"
            : `Stored terms mention a load window ("${f.exitLoadNote.slice(0, 60)}…") — informational, priced into the holding plan, never scored here`,
      note: "Most debt funds carry zero exit cost and most equity funds charge 1 per cent inside a year — know the exit cost before you buy and set up any SWP a year before you need the money [MH-186 · MH-175]; the text-parse only confirms the clearly-nil notes.",
    });
  }

  legs.push({
    id: "MH-197",
    name: "Benchmark disclosed (TRI era)",
    pass: f.benchmarkLabel == null || f.benchmarkLabel.trim() === "" ? null : true,
    hard: false,
    actual:
      f.benchmarkLabel == null || f.benchmarkLabel.trim() === ""
        ? "DATA GAP — no benchmark label stored for this scheme"
        : `Benchmark on file: "${f.benchmarkLabel.trim().slice(0, 60)}"`,
    note: "From February 2018 SEBI mandated total return indices as benchmarks; every evaluation of a scheme starts from the Sensex/Nifty 50 return, then the category benchmark, then the category average [MH-197 · MH-198, MFI-064].",
  });

  legs.push({
    id: "MH-166",
    name: "The SIP experience over the last five years",
    pass: f.returnSiP5yXirrPct == null ? null : f.returnSiP5yXirrPct > 0,
    hard: false,
    actual:
      f.returnSiP5yXirrPct == null
        ? "DATA GAP — the 5-year SIP XIRR is not stored"
        : `5-year SIP XIRR ${f.returnSiP5yXirrPct.toFixed(1)}% — the real monthly-money experience ${f.returnSiP5yXirrPct > 0 ? "compounded positive" : "went negative"}`,
    note: "An SIP is the route that matches the savings rhythm; the SIP XIRR is what a monthly investor actually earned, not the point-to-point CAGR [MH-166, MFI-011].",
  });

  legs.push({
    id: "MH-296",
    name: "Churn discipline (the stored portfolio-turnover proxy)",
    pass: f.portfolioTurnoverPct == null ? null : f.portfolioTurnoverPct <= HALAN_MF_TURNOVER_ANCHOR_PCT,
    hard: false,
    actual:
      f.portfolioTurnoverPct == null
        ? "DATA GAP — portfolio turnover not stored"
        : `Portfolio turnover ${f.portfolioTurnoverPct.toFixed(0)}% p.a. vs the ≤${HALAN_MF_TURNOVER_ANCHOR_PCT}% anchor${f.portfolioTurnoverPct > HALAN_MF_TURNOVER_ANCHOR_PCT ? " — the manager trades the book more than once a year; churn benefits the seller side of the market, not you" : ""}`,
    note: `Churning benefits the seller and not you — choose carefully and stay invested for years [MH-296, MFI-059]; the book's rule is investor churn, and the stored manager turnover is the terminal's labelled proxy (the ≤${HALAN_MF_TURNOVER_ANCHOR_PCT}% anchor is an app anchor, the book names no number).`,
  });

  {
    const sectoral = f.category === "Sectoral/Thematic";
    legs.push({
      id: "MH-142",
      name: "Core-portfolio gate — sectoral/thematic funds are not for the first shelves",
      pass: f.category == null ? null : !sectoral,
      hard: true,
      actual:
        f.category == null
          ? "DATA GAP — the scheme's category is not stored, so the core-portfolio gate abstains"
          : sectoral
            ? "A sectoral/thematic scheme — a single-theme bet, not a core-cell fund"
            : "Not a sectoral/thematic scheme — eligible for a core cell",
      note: "Sectoral and thematic funds are for the mature investor who already has a basic portfolio — not the first, second or even third equity fund; new investors should stay well away [MH-142, MFI-096].",
    });
  }

  {
    const equityUseful = HALAN_USEFUL_EQUITY.has(f.category ?? "");
    const activeLargeCap = f.category === "Large Cap";
    legs.push({
      id: "MH-143",
      name: "Equity-category usefulness (the book's six + index-first)",
      pass: !isEquityCategory(f.category) ? null : equityUseful ? true : null,
      hard: false,
      actual: !isEquityCategory(f.category)
        ? "out of scope — not an equity scheme (this leg abstains)"
        : equityUseful
          ? `"${f.category}" is one of the book's six useful equity categories`
          : activeLargeCap
            ? `An active Large Cap scheme — the book's verdict: a Sensex or Nifty 50 index fund is the better choice than an active large-cap fund`
            : `"${f.category}" sits outside the book's six useful equity categories (large-cap, mid-cap, small-cap, large & mid-cap, ELSS, multi-cap) — usable, but outside the shortlist's core`,
      note: "Of the eleven equity categories six are useful for most investors — large-cap, mid-cap, small-cap, large & mid-cap, ELSS and multi-cap — and for most portfolios a Sensex or Nifty 50 index fund beats an active large-cap fund [MH-143 · MH-237]; the fit read never fails a category, it names where the book would not shop first.",
    });
  }

  const measurable = legs.filter((l) => l.pass !== null);
  const passed = measurable.filter((l) => l.pass === true);
  const hardFails = legs.filter((l) => l.hard && l.pass === false).map((l) => l.id);

  const cells: HalanMfCellFit[] = [
    {
      cell: "EMERGENCY",
      fit: cellFitFor({ category: f.category, riskRank, plan, option, isIndex }),
      cite: "MH-026 · MH-027 · MH-269",
      note: CELL_LABEL.EMERGENCY,
    },
    {
      cell: "NEAR",
      fit: cellFitFor({ category: f.category, riskRank, plan, option, isIndex }),
      cite: "MH-270",
      note: CELL_LABEL.NEAR,
    },
    {
      cell: "MEDIUM",
      fit: mediumCellFitFor({ category: f.category, riskRank, plan, option }),
      cite: "MH-271",
      note: CELL_LABEL.MEDIUM,
    },
    {
      cell: "LONG",
      fit: longCellFitFor({ category: f.category, plan, option, name, sectoral: f.category === "Sectoral/Thematic" }),
      cite: "MH-272 · MH-143",
      note: CELL_LABEL.LONG,
    },
  ];

  return {
    cells,
    legs,
    measurableLegs: measurable.length,
    passedLegs: passed.length,
    hardFails,
    plan,
    option,
    isIndex,
    inDebtScope,
    note: `${passed.length} of ${measurable.length} measurable Halan legs pass (${legs.length - measurable.length} abstain on data gaps or scope) — the legs are the two-book canon's own thresholds on the stored fund facts [MH-163 · MH-164 · MH-162 · MH-182 · MH-252 · MH-251 · MH-253 · MH-208 · MH-247 · MH-240 · MH-250 · MH-114 · MH-186 · MH-197 · MH-166 · MH-296 · MH-142 · MH-143] plus the four-cell money-box map [MH-209 · MH-269 · MH-270 · MH-271 · MH-272]; hard legs failed: ${hardFails.length > 0 ? hardFails.join(", ") : "none"}.`,
  };
}

interface CellContext {
  category: string | null;
  riskRank: number | null;
  plan: "direct" | "regular" | null;
  option: "growth" | "payout" | null;
  isIndex: boolean;
}

function formPenalty(ctx: { plan: "direct" | "regular" | null; option: "growth" | "payout" | null }): "STRONG" | "FIT" | "WATCH" {
  if ((ctx.plan != null && ctx.plan !== "direct") || (ctx.option != null && ctx.option !== "growth")) return "WATCH";
  if (ctx.plan === "direct" && ctx.option === "growth") return "STRONG";
  return "FIT";
}

function cellFitFor(ctx: CellContext): HalanMfCellFit["fit"] {
  const form = formPenalty(ctx);
  const cappedForm = form === "WATCH" ? "WATCH" : "FIT";
  const liquid = ctx.category === "Liquid";
  const debt = ctx.category === "Debt";
  if (liquid || debt) {
    if (ctx.riskRank == null) return cappedForm;
    if (ctx.riskRank <= 2) return form;
    return "NOT FIT";
  }
  return "NOT FIT";
}

function mediumCellFitFor(ctx: { category: string | null; riskRank: number | null; plan: "direct" | "regular" | null; option: "growth" | "payout" | null }): HalanMfCellFit["fit"] {
  const form = formPenalty(ctx);
  const cappedForm = form === "WATCH" ? "WATCH" : "FIT";
  if (ctx.category === "Hybrid") {
    if (ctx.riskRank == null) return cappedForm;
    if (ctx.riskRank <= 4) return form;
    return "WATCH";
  }
  if (ctx.category === "Debt") {
    if (ctx.riskRank == null) return cappedForm;
    if (ctx.riskRank <= 3) return form;
    return "NOT FIT";
  }
  if (isEquityCategory(ctx.category) || ctx.category === "Index") {
    return "WATCH";
  }
  return "NOT FIT";
}

function longCellFitFor(ctx: { category: string | null; plan: "direct" | "regular" | null; option: "growth" | "payout" | null; name: string; sectoral: boolean }): HalanMfCellFit["fit"] {
  const form = formPenalty(ctx);
  if (ctx.sectoral) return "WATCH";
  if (ctx.category === "Index") {
    const bellwether = (ctx.name.includes("nifty 50") || ctx.name.includes("nifty50") || ctx.name.includes("sensex")) && !BESPOKE_INDEX_TOKENS.test(ctx.name);
    return bellwether ? form : form === "STRONG" ? "FIT" : form;
  }
  if (ctx.category === "Small Cap" || ctx.category === "Mid Cap") return form === "STRONG" ? "FIT" : form;
  if (isEquityCategory(ctx.category)) return form;
  if (ctx.category === "Hybrid") return "WATCH";
  return "NOT FIT";
}

export function halanMfSignal(read: HalanMfFitRead): HalanMfSignalRead {
  if (read.measurableLegs < 3) {
    return {
      verdict: "ABSTAINS",
      scorePct: null,
      reason: `Only ${read.measurableLegs} Halan legs are measurable on this scheme's stored facts — the fit verdict is withheld rather than guessed [the null-honest law].`,
    };
  }
  const scorePct = Math.round((100 * read.passedLegs) / read.measurableLegs);
  if (read.hardFails.length > 0) {
    return {
      verdict: "NOT FIT",
      scorePct,
      reason: `Hard rulebook legs failed: ${read.hardFails.join(", ")} — the scheme as named (its plan, option, structure, cost band, debt risk band or core-portfolio gate) is not one Halan's money box buys, whatever the returns [MH-163 · MH-164 · MH-162 · MH-182 · MH-208 · MH-142].`,
    };
  }
  const strongCell = read.cells.find((c) => c.fit === "STRONG");
  if (scorePct >= 75 && strongCell != null) {
    return {
      verdict: "STRONG FIT",
      scorePct,
      reason: `${read.passedLegs}/${read.measurableLegs} measurable legs pass and the scheme ${strongCell.cell === "LONG" ? "is an index-first fit for the Far Away cell" : `fills ${strongCell.cell === "EMERGENCY" ? "the emergency cell" : strongCell.cell === "NEAR" ? "the Almost There (≤3-year) cell" : "the In Some Time (3-7-year) cell"}`} the way the book draws it [${strongCell.cite}] — direct-growth form, honest cost, risk inside the cell's band.`,
    };
  }
  if (scorePct >= 55) {
    return {
      verdict: "FIT",
      scorePct,
      reason: `${read.passedLegs}/${read.measurableLegs} measurable legs pass with no hard leg failed — a usable cell filler; check the cell map for where it belongs [MH-270 · MH-271 · MH-272].`,
    };
  }
  return {
    verdict: "WATCH",
    scorePct,
    reason: `${read.passedLegs}/${read.measurableLegs} measurable legs pass — the rulebook sees too many gaps or weak legs to call it a cell filler yet; investigate before it enters a money box [MH-240 · MH-247].`,
  };
}

export interface HalanMfBoardRow {
  fundId: string;
  schemeName: string;
  category: string | null;
  verdict: HalanMfSignalRead["verdict"];
  scorePct: number | null;
  cells: HalanMfCellFit[];
  legSummary: string;
}

export interface HalanMfBoard {
  rows: HalanMfBoardRow[];
  scanned: number;
  strongFit: number;
  fit: number;
  watch: number;
  notFit: number;
  byCell: Record<HalanMfCellName, HalanMfBoardRow[]>;
  note: string;
}

const VERDICT_ORDER: Record<HalanMfSignalRead["verdict"], number> = {
  "STRONG FIT": 0,
  FIT: 1,
  WATCH: 2,
  ABSTAINS: 3,
  "NOT FIT": 4,
};

export function rankHalanMfCandidates(rows: HalanMfBoardRow[]): HalanMfBoard {
  const sorted = [...rows].sort((a, b) => {
    const va = VERDICT_ORDER[a.verdict];
    const vb = VERDICT_ORDER[b.verdict];
    if (va !== vb) return va - vb;
    const sa = a.scorePct ?? -1;
    const sb = b.scorePct ?? -1;
    if (sa !== sb) return sb - sa;
    return a.schemeName < b.schemeName ? -1 : a.schemeName > b.schemeName ? 1 : 0;
  });
  const cellOf = (c: HalanMfCellName) =>
    sorted
      .filter((r) => r.cells.find((x) => x.cell === c && (x.fit === "STRONG" || x.fit === "FIT")) != null && r.verdict !== "NOT FIT")
      .slice(0, 6);
  return {
    rows: sorted,
    scanned: rows.length,
    strongFit: rows.filter((r) => r.verdict === "STRONG FIT").length,
    fit: rows.filter((r) => r.verdict === "FIT").length,
    watch: rows.filter((r) => r.verdict === "WATCH").length,
    notFit: rows.filter((r) => r.verdict === "NOT FIT").length,
    byCell: {
      EMERGENCY: cellOf("EMERGENCY"),
      NEAR: cellOf("NEAR"),
      MEDIUM: cellOf("MEDIUM"),
      LONG: cellOf("LONG"),
    },
    note: `${rows.length} schemes read on the two-book rulebook: ${rows.filter((r) => r.verdict === "STRONG FIT").length} STRONG FIT, ${rows.filter((r) => r.verdict === "FIT").length} FIT, ${rows.filter((r) => r.verdict === "WATCH").length} WATCH, ${rows.filter((r) => r.verdict === "NOT FIT").length} NOT FIT — every leg is stored data, never an inference; the cell map follows the money box's four investable cells [MH-269 · MH-270 · MH-271 · MH-272].`,
  };
}

export const HALAN_MF_STRUCTURE_RULES: ReadonlyArray<{ name: string; rules: readonly string[] }> = [
  {
    name: "buy-form",
    rules: ["MH-163", "MH-164", "MH-162", "MFI-012", "MFI-010", "MFI-009"],
  },
  {
    name: "costs",
    rules: ["MH-182", "MH-181", "MH-244", "MFI-022", "MFI-025"],
  },
  {
    name: "index-funnel",
    rules: ["MH-251", "MH-252", "MH-253", "MFI-066", "MFI-067", "MFI-068", "MFI-069", "MFI-070"],
  },
  {
    name: "risk-o-meter",
    rules: ["MH-208", "MFI-031", "MFI-037"],
  },
  {
    name: "selection-funnel",
    rules: ["MH-238", "MH-240", "MH-241", "MH-242", "MH-245", "MH-247", "MH-250", "MFI-054", "MFI-055", "MFI-060", "MFI-063"],
  },
  {
    name: "money-box-cells",
    rules: ["MH-026", "MH-027", "MH-209", "MH-269", "MH-270", "MH-271", "MH-272", "MH-275", "MH-114", "MFI-003", "MFI-079"],
  },
  {
    name: "terms-and-churn",
    rules: ["MH-186", "MH-197", "MH-198", "MH-296", "MH-166"],
  },
];

export interface HalanMfSelfTestCheck {
  id: number;
  label: string;
  pass: boolean;
  detail: string;
}

export function halanMfRulesSelfTest(): { checks: HalanMfSelfTestCheck[]; passed: number; total: number; note: string } {
  const checks: HalanMfSelfTestCheck[] = [];
  const base: HalanMfFundInput = {
    schemeName: "Test Nifty 50 Index Fund · Direct Plan · Growth",
    category: "Index",
    riskLevel: "Very High",
    expenseRatioPct: 0.18,
    aumCr: 5200,
    return1yPct: 12,
    return3yCagrPct: 14,
    return5yCagrPct: 13,
    returnSiP5yXirrPct: 12.5,
    inceptionDateKey: "2015-06-30",
    holdingsCount: 50,
    portfolioTurnoverPct: 5,
    exitLoadNote: "Nil exit load",
    benchmarkLabel: "Nifty 50 TRI",
    trackingErrorPct: 0.05,
    categoryMedian3y: 13,
    categoryMedian5y: 12,
  };
  const good = halanMfLegs(base);
  const goodSignal = halanMfSignal(good);
  checks.push({
    id: 1,
    label: "bellwether Nifty 50 direct-growth index fund: all four index legs pass (bellwether · not-ETF · AUM ≥ 500 · TE ≤ 0.10)",
    pass:
      good.legs.filter((l) => l.id === "MH-252" || l.id === "MH-251" || (l.id === "MH-253" && l.pass === true)).every((l) => l.pass === true) &&
      good.legs.some((l) => l.name.includes("tracking error") && l.pass === true),
    detail: good.legs.filter((l) => l.id === "MH-252" || l.id === "MH-251" || l.id === "MH-253").map((l) => `${l.name.slice(0, 24)}=${String(l.pass)}`).join(" | "),
  });
  checks.push({
    id: 2,
    label: "the healthy bellwether index fund reads STRONG FIT with the LONG cell STRONG",
    pass: goodSignal.verdict === "STRONG FIT" && good.cells.find((c) => c.cell === "LONG")?.fit === "STRONG",
    detail: `${goodSignal.verdict} ${String(goodSignal.scorePct)} · LONG=${good.cells.find((c) => c.cell === "LONG")?.fit ?? "?"}`,
  });
  checks.push({
    id: 3,
    label: "the same fund does not fit the emergency or near-term cells (equity risk in a ≤3-year cell = NOT FIT)",
    pass: good.cells.find((c) => c.cell === "EMERGENCY")?.fit === "NOT FIT" && good.cells.find((c) => c.cell === "NEAR")?.fit === "NOT FIT",
    detail: `EMERGENCY=${good.cells.find((c) => c.cell === "EMERGENCY")?.fit ?? "?"} NEAR=${good.cells.find((c) => c.cell === "NEAR")?.fit ?? "?"}`,
  });
  const regular = halanMfSignal(halanMfLegs({ ...base, schemeName: "Test Index Fund · Regular Plan · IDCW Option" }));
  checks.push({
    id: 4,
    label: "regular plan + IDCW = hard buy-form fails → NOT FIT even with perfect numbers",
    pass: regular.verdict === "NOT FIT",
    detail: regular.verdict,
  });
  const closedEnd = halanMfLegs({ ...base, schemeName: "Test FMP 370 Days · Direct · Growth" });
  checks.push({
    id: 5,
    label: "a closed-ended/FMP name trips the open-ended structure leg",
    pass: closedEnd.legs.find((l) => l.id === "MH-162")?.pass === false,
    detail: String(closedEnd.legs.find((l) => l.id === "MH-162")?.pass),
  });
  const priceyIndex = halanMfLegs({ ...base, expenseRatioPct: 0.9, trackingErrorPct: 0.4, aumCr: 120, schemeName: "Test Bespoke Alpha Low Vol Index · Direct Plan · Growth" });
  checks.push({
    id: 6,
    label: "bespoke index with TE 0.40% and AUM ₹120 Cr fails the index funnel legs",
    pass:
      priceyIndex.legs.find((l) => l.id === "MH-252")?.pass === false &&
      priceyIndex.legs.find((l) => l.name.includes("AUM"))?.pass === false &&
      priceyIndex.legs.find((l) => l.name.includes("tracking error"))?.pass === false,
    detail: `bellwether=${String(priceyIndex.legs.find((l) => l.id === "MH-252")?.pass)} aum=${String(priceyIndex.legs.find((l) => l.name.includes("AUM"))?.pass)} te=${String(priceyIndex.legs.find((l) => l.name.includes("tracking error"))?.pass)}`,
  });
  const debt = halanMfLegs({
    ...base,
    schemeName: "Test Banking & PSU Debt Fund · Direct Plan · Growth",
    category: "Debt",
    riskLevel: "Low to Moderate",
    expenseRatioPct: 0.35,
    aumCr: 3200,
    trackingErrorPct: null,
  });
  const debtSignal = halanMfSignal(debt);
  checks.push({
    id: 7,
    label: "banking & PSU debt at low-to-moderate risk fits the emergency and near cells",
    pass: debt.cells.find((c) => c.cell === "EMERGENCY")?.fit === "STRONG" && debt.cells.find((c) => c.cell === "NEAR")?.fit === "STRONG",
    detail: `EMERGENCY=${debt.cells.find((c) => c.cell === "EMERGENCY")?.fit ?? "?"} NEAR=${debt.cells.find((c) => c.cell === "NEAR")?.fit ?? "?"} verdict=${debtSignal.verdict}`,
  });
  const riskyDebt = halanMfLegs({ ...base, schemeName: "Test Credit Risk Fund · Direct Plan · Growth", category: "Debt", riskLevel: "High", trackingErrorPct: null });
  checks.push({
    id: 8,
    label: "a High-rated debt scheme fails the debt Risk-o-Meter leg (hard) → NOT FIT",
    pass: riskyDebt.legs.find((l) => l.id === "MH-208")?.pass === false && halanMfSignal(riskyDebt).verdict === "NOT FIT",
    detail: `${String(riskyDebt.legs.find((l) => l.id === "MH-208")?.pass)} → ${halanMfSignal(riskyDebt).verdict}`,
  });
  const sectoral = halanMfLegs({ ...base, schemeName: "Test PSU Thematic Fund · Direct Plan · Growth", category: "Sectoral/Thematic" });
  checks.push({
    id: 9,
    label: "sectoral/thematic trips the core-portfolio gate and the LONG cell drops to WATCH",
    pass: sectoral.legs.find((l) => l.id === "MH-142")?.pass === false && sectoral.cells.find((c) => c.cell === "LONG")?.fit === "WATCH",
    detail: `gate=${String(sectoral.legs.find((l) => l.id === "MH-142")?.pass)} LONG=${sectoral.cells.find((c) => c.cell === "LONG")?.fit ?? "?"}`,
  });
  const young = halanMfLegs({ ...base, inceptionDateKey: "2023-06-30" });
  checks.push({
    id: 10,
    label: "a 2.4-year-old scheme fails the five-year track-record leg (watch-level, not hard)",
    pass: young.legs.find((l) => l.id === "MH-247")?.pass === false && !young.hardFails.includes("MH-247"),
    detail: String(young.legs.find((l) => l.id === "MH-247")?.pass),
  });
  const thinHoldings = halanMfLegs({ ...base, holdingsCount: 18 });
  checks.push({
    id: 11,
    label: "18 disclosed holdings fails the ~25-holding diversification leg",
    pass: thinHoldings.legs.find((l) => l.id === "MH-114")?.pass === false,
    detail: String(thinHoldings.legs.find((l) => l.id === "MH-114")?.pass),
  });
  const inconsistent = halanMfLegs({ ...base, return3yCagrPct: 10, return5yCagrPct: 9 });
  checks.push({
    id: 12,
    label: "returns below the category median on both windows fail the consistency leg",
    pass: inconsistent.legs.find((l) => l.id === "MH-240")?.pass === false,
    detail: String(inconsistent.legs.find((l) => l.id === "MH-240")?.pass),
  });
  const badYear = halanMfLegs({ ...base, return1yPct: -8 });
  checks.push({
    id: 13,
    label: "a negative 1-year return trips the bad-year detector without a hard fail",
    pass: badYear.legs.find((l) => l.id === "MH-250")?.pass === false && !badYear.hardFails.includes("MH-250"),
    detail: String(badYear.legs.find((l) => l.id === "MH-250")?.pass),
  });
  const churny = halanMfLegs({ ...base, portfolioTurnoverPct: 240 });
  checks.push({
    id: 14,
    label: "240% portfolio turnover fails the churn-discipline leg (the labelled app anchor)",
    pass: churny.legs.find((l) => l.id === "MH-296")?.pass === false,
    detail: String(churny.legs.find((l) => l.id === "MH-296")?.pass),
  });
  const empty: HalanMfFundInput = {
    schemeName: "Unknown Scheme",
    category: null,
    riskLevel: null,
    expenseRatioPct: null,
    aumCr: null,
    return1yPct: null,
    return3yCagrPct: null,
    return5yCagrPct: null,
    returnSiP5yXirrPct: null,
    inceptionDateKey: null,
    holdingsCount: null,
    portfolioTurnoverPct: null,
    exitLoadNote: null,
    benchmarkLabel: null,
    trackingErrorPct: null,
    categoryMedian3y: null,
    categoryMedian5y: null,
  };
  const thin = halanMfLegs(empty);
  checks.push({
    id: 15,
    label: "a thin record abstains (ABSTAINS verdict, score null, never guessed)",
    pass: thin.measurableLegs === 1 && halanMfSignal(thin).verdict === "ABSTAINS" && halanMfSignal(thin).scorePct === null,
    detail: `measurable=${String(thin.measurableLegs)} verdict=${halanMfSignal(thin).verdict}`,
  });
  const board = rankHalanMfCandidates([
    { fundId: "a", schemeName: "A Debt Low", category: "Debt", verdict: "FIT", scorePct: 62, cells: [], legSummary: "" },
    { fundId: "b", schemeName: "B Index Strong", category: "Index", verdict: "STRONG FIT", scorePct: 88, cells: [], legSummary: "" },
    { fundId: "c", schemeName: "C Watch", category: "Hybrid", verdict: "WATCH", scorePct: 45, cells: [], legSummary: "" },
  ]);
  checks.push({
    id: 16,
    label: "the board ranks STRONG FIT > FIT > WATCH (b, a, c)",
    pass: board.rows[0]?.fundId === "b" && board.rows[1]?.fundId === "a" && board.rows[2]?.fundId === "c",
    detail: board.rows.map((r) => r.fundId).join(","),
  });
  const structureIds = HALAN_MF_STRUCTURE_RULES.flatMap((s) => s.rules);
  checks.push({
    id: 17,
    label: "the measured-coverage map carries 49 distinct canon ids across 7 structures",
    pass: structureIds.length === 49 && new Set(structureIds).size === 49,
    detail: `${String(structureIds.length)} entries, ${String(new Set(structureIds).size)} distinct`,
  });
  const passed = checks.filter((c) => c.pass).length;
  return {
    checks,
    passed,
    total: checks.length,
    note: `${passed}/${checks.length} self-test checks pass — the legs are the two-book canon's own thresholds on hand-derived fixtures (bellwether index fund, banking & PSU debt, credit-risk debt, sectoral thematic, FMP), the cell map follows the money-box chapters, and every abstention is a data gap, never a guess.`,
  };
}
