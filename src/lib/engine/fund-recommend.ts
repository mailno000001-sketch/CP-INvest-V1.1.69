export interface FundHalanFit {
  verdict: "STRONG FIT" | "FIT" | "WATCH" | "NOT FIT" | "ABSTAINS";
  scorePct: number | null;
  cells: string[];
  hardFails: string[];
  cite: string;
}

export interface FundRecommendCandidate {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  riskLevel: string | null;
  inceptionDateKey: string | null;
  fundScore: number | null;
  masterConsensus: number | null;
  halanScore: number | null;
  halanFit?: FundHalanFit | null;
  riskMetrics?: {
    volPct: number | null;
    sharpe: number | null;
    sortino: number | null;
    betaPct: number | null;
    alphaPct: number | null;
    maxDrawdownPct?: number | null;
    monthsUnderwater?: number | null;
  } | null;
  holdingsCount: number | null;
  pillars?: Array<{ label: string; score: number | null; max: number }> | null;
  holdingsQuality?: { analysedCount?: number | null; weightedIi?: number | null; weightedCompounder?: number | null; weightedGrowth?: number | null } | null;
  outlookLabel?: string | null;
  sipXirr5yPct?: number | null;
}

export interface BestFundPick {
  rank: number;
  fundId: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  fundScore: number | null;
  masterConsensus: number | null;
  compositeScore: number | null;
  halanFit?: FundHalanFit | null;
  reasons: string[];
  cautions: string[];
}

export interface BestFundCategoryResult {
  category: string;
  fundsEvaluated: number;
  picks: BestFundPick[];
  categoryMedian3y: number | null;
  note: string;
}

export interface BestFundsResult {
  generatedAtKey: string;
  categories: BestFundCategoryResult[];
  overall: BestFundPick[];
  methodology: string;
  honestGaps: string[];
}

const WEIGHTS = {
  fundScore: 40,
  masterConsensus: 20,
  return3yVsMedian: 15,
  sharpe: 10,
  sortino: 10,
  cost: 10,
  age: 5,
} as const;

const MAX_AGE_YEARS_BONUS = 10;
const MAX_PER_CATEGORY_IN_OVERALL = 2;
const MIN_HOLDINGS_DIVERSIFIED = 25;

function pct1(x: number | null | undefined): string {
  return x == null || !Number.isFinite(x) ? "—" : `${x.toFixed(1)}%`;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const lo = s[mid - 1];
  const hi = s[mid];
  if (hi == null) return null;
  return s.length % 2 === 1 ? hi : lo != null ? (lo + hi) / 2 : null;
}

function clampScore(x: number): number {
  return Math.max(0, Math.min(100, x));
}

function fundAgeYears(inceptionDateKey: string | null): number | null {
  if (!inceptionDateKey) return null;
  const t = Date.parse(`${inceptionDateKey.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return (Date.now() - t) / (365.25 * 86_400_000);
}

function percentileRank(xs: number[], v: number): number | null {
  if (xs.length < 3) return null;
  const below = xs.filter((x) => x < v).length;
  return (100 * below) / (xs.length - 1);
}

function isDirectGrowth(schemeName: string): boolean {
  return /\bdirect\b/i.test(schemeName) && /\bgrowth\b/i.test(schemeName);
}

interface ComponentRead {
  fundScore: number | null;
  masterConsensus: number | null;
  return3yRel: number | null;
  sharpeRank: number | null;
  sortinoRank: number | null;
  costRel: number | null;
  ageScore: number | null;
}

function compositeOf(read: ComponentRead): number | null {
  const parts: Array<{ w: number; v: number }> = [];
  if (read.fundScore != null) parts.push({ w: WEIGHTS.fundScore, v: clampScore(read.fundScore) });
  if (read.masterConsensus != null) parts.push({ w: WEIGHTS.masterConsensus, v: clampScore(read.masterConsensus) });
  if (read.return3yRel != null) parts.push({ w: WEIGHTS.return3yVsMedian, v: clampScore(read.return3yRel) });
  if (read.sharpeRank != null) parts.push({ w: WEIGHTS.sharpe, v: clampScore(read.sharpeRank) });
  if (read.sortinoRank != null) parts.push({ w: WEIGHTS.sortino, v: clampScore(read.sortinoRank) });
  if (read.costRel != null) parts.push({ w: WEIGHTS.cost, v: clampScore(read.costRel) });
  if (read.ageScore != null) parts.push({ w: WEIGHTS.age, v: clampScore(read.ageScore) });
  if (parts.length === 0) return null;
  const totalW = parts.reduce((s, p) => s + p.w, 0);
  return Math.round((parts.reduce((s, p) => s + (p.v * p.w) / 100, 0) / totalW) * 100);
}

function reasonsFor(
  c: FundRecommendCandidate,
  read: ComponentRead,
  catMedian3y: number | null,
  peerSharpe: number[] | null,
  peerSortino: number[] | null,
): string[] {
  const out: string[] = [];
  if (c.fundScore != null && c.fundScore >= 70) {
    out.push(`Terminal fund score ${c.fundScore}/100 — the four-pillar engine (performance, holdings quality, costs, risk discipline) rates this fund near the top of its shelf.`);
  } else if (c.fundScore != null) {
    out.push(`Terminal fund score ${c.fundScore}/100 on the four-pillar engine.`);
  }
  const pillars = (c.pillars ?? []).filter((p) => p.score != null && p.max > 0);
  for (const p of pillars) {
    const share = (p.score as number) / p.max;
    if (share >= 0.85) {
      const plain =
        p.label === "PERFORMANCE"
          ? "it beat its category's typical returns over the measured windows"
          : p.label === "HOLDINGS QUALITY"
            ? "the businesses it owns measure as genuinely high-quality"
            : p.label === "COSTS & SCALE"
              ? "it is cheap to own and sized right"
              : "its risk behaviour matches its labelling";
      out.push(`${p.label} pillar ${p.score}/${p.max} — ${plain}.`);
    }
  }
  const hq = c.holdingsQuality ?? null;
  if (hq?.weightedIi != null && (hq.analysedCount ?? 0) >= 5) {
    out.push(
      `Its disclosed holdings average ${Math.round(hq.weightedIi)}/100 on the terminal's stock-quality score (${hq.analysedCount} analysed) — it owns good businesses, not just popular ones.`,
    );
  }
  if (c.outlookLabel === "FAVOURABLE") {
    out.push(
      `The engine's own outlook reads FAVOURABLE${hq?.weightedGrowth != null ? ` — the growth-potential of what it holds averages ${Math.round(hq.weightedGrowth)}/100` : ""}: the stocks inside it are positioned to grow.`
    );
  }
  if (isDirectGrowth(c.schemeName)) {
    out.push("Direct + Growth plan — no distributor commission leaves your account every year, and payouts stay invested to compound (Monika Halan teaches exactly this).");
  }
  if (c.holdingsCount != null && c.holdingsCount >= MIN_HOLDINGS_DIVERSIFIED) {
    out.push(`Well spread across ${c.holdingsCount} holdings — Monika Halan's 25-holding diversification bar is cleared, so a single stock cannot sink this fund.`);
  }
  if (c.sipXirr5yPct != null && Number.isFinite(c.sipXirr5yPct) && c.sipXirr5yPct > 0) {
    out.push(`₹-a-month SIP investors earned about ${pct1(c.sipXirr5yPct)} a year over the last 5 years — the real-world experience of actually investing in it monthly.`);
  }
  if (catMedian3y != null && c.return3yCagrPct != null) {
    const diff = c.return3yCagrPct - catMedian3y;
    if (diff >= 1.5) {
      out.push(`3-year return ${pct1(c.return3yCagrPct)} beats the category's typical ${pct1(catMedian3y)} by ${diff.toFixed(1)} points a year — that gap compounds meaningfully over a decade.`);
    } else if (diff <= -1.5) {
      out.push(`3-year return ${pct1(c.return3yCagrPct)} trails the category's typical ${pct1(catMedian3y)}.`);
    }
  }
  if (c.return5yCagrPct != null && c.return3yCagrPct != null && c.return5yCagrPct > 0 && c.return5yCagrPct >= c.return3yCagrPct - 0.5) {
    out.push(`The 5-year record backs it up: ${pct1(c.return5yCagrPct)} a year over five years beside the 3-year ${pct1(c.return3yCagrPct)} — the pace is a habit, not a lucky window (the 5-year consistency habit).`);
  }
  if (c.expenseRatioPct != null && read.costRel != null && read.costRel >= 65) {
    out.push(`Expense ratio ${pct1(c.expenseRatioPct)} sits at the cheaper end of this category — costs are the one input guaranteed to compound against you, and here it is small.`);
  }
  if (read.sharpeRank != null && read.sharpeRank >= 65 && peerSharpe && peerSharpe.length >= 3) {
    const peerMed = median(peerSharpe);
    if (peerMed != null && c.riskMetrics?.sharpe != null) {
      out.push(`Risk-adjusted return is better than peers: Sharpe ${c.riskMetrics.sharpe.toFixed(2)} vs the category's typical ${peerMed.toFixed(2)} — more return per unit of turbulence.`);
    }
  }
  if (read.sortinoRank != null && read.sortinoRank >= 65 && peerSortino && peerSortino.length >= 3 && c.riskMetrics?.sortino != null) {
    const peerMed = median(peerSortino);
    out.push(
      peerMed != null
        ? `Downside discipline is real: Sortino ${c.riskMetrics.sortino.toFixed(2)} vs the category's typical ${peerMed.toFixed(2)} — its bad months have been shallower than peers', which is what protects compounding.`
        : `Downside discipline is real: Sortino ${c.riskMetrics.sortino.toFixed(2)} ranks near the top of this category — its bad months have been shallow, which is what protects compounding.`,
    );
  }
  if (c.masterConsensus != null) {
    out.push(`Monika Halan's fund-hygiene verdict: ${c.masterConsensus}/100${c.halanScore != null ? ` (her row: ${c.halanScore})` : ""} on her published fund rules — she is the sole whitelisted Funds author.`);
  }
  if (c.halanFit != null && c.halanFit.verdict === "STRONG FIT") {
    out.push(
      `The full two-book Halan rulebook reads STRONG FIT (${c.halanFit.scorePct != null ? `${c.halanFit.scorePct}/100 on the measurable legs` : "on the measurable legs"}) — direct-growth form, honest cost and a clean money-box cell map (${c.halanFit.cells.length > 0 ? c.halanFit.cells.join(" / ") : "cell map on file"}) [${c.halanFit.cite}].`,
    );
  }
  const age = fundAgeYears(c.inceptionDateKey);
  if (age != null && age >= 5) {
    out.push(`A ${Math.floor(age)}-year-old scheme with a full track record — you can see how it behaved in at least one real correction.`);
  }
  if (c.aumCr != null && c.aumCr >= 1000) {
    out.push(`AUM ₹${Math.round(c.aumCr).toLocaleString("en-IN")} Cr — large enough that survival is not a worry.`);
  }
  return out;
}

function cautionsFor(c: FundRecommendCandidate, _catMedian3y: number | null): string[] {
  const out: string[] = [];
  if (c.expenseRatioPct != null && c.expenseRatioPct > 1.2) {
    out.push(`Expense ratio ${pct1(c.expenseRatioPct)} is on the higher side — check what you get for it.`);
  }
  if (c.category === "Sectoral/Thematic") {
    out.push("This is a sectoral/thematic fund — it bets on one theme, so it can stay underwater for years when that theme is out of favour (Monika Halan penalises these)." );
  }
  if (c.return1yPct != null && c.return3yCagrPct != null && c.return1yPct - c.return3yCagrPct >= 10) {
    out.push(`Last year's ${pct1(c.return1yPct)} spiked well above its own 3-year ${pct1(c.return3yCagrPct)} pace — recent heat, not a sustainable run rate.`);
  }
  if (c.aumCr != null && c.aumCr > 50000) {
    out.push("AUM above ₹50,000 Cr — very large funds can get harder to steer nimbly (the size flag).");
  }
  if (c.riskMetrics?.volPct != null && c.riskMetrics.volPct >= 22) {
    out.push(`Measured volatility ${pct1(c.riskMetrics.volPct)} a year — the ride is genuinely bumpy; expect deep interim drawdowns.`);
  }
  if (c.riskMetrics?.maxDrawdownPct != null && Number.isFinite(c.riskMetrics.maxDrawdownPct) && c.riskMetrics.maxDrawdownPct <= -40) {
    out.push(`Its worst measured drawdown was ${pct1(Math.abs(c.riskMetrics.maxDrawdownPct))} — you would have needed to sit through that to keep the long-run returns.`);
  }
  if (c.riskMetrics?.monthsUnderwater != null && c.riskMetrics.monthsUnderwater > 12) {
    out.push(`It has spent about ${c.riskMetrics.monthsUnderwater} months underwater since its peak NAV — patience is part of owning this fund.`);
  }
  if (c.outlookLabel === "CAUTION") {
    out.push("The engine's own outlook reads CAUTION — the growth quality or valuation mix of what it holds is strained right now.");
  }
  const age = fundAgeYears(c.inceptionDateKey);
  if (age != null && age < 3) {
    out.push(`Only ${age.toFixed(1)} years old — the track record is too short to judge a full cycle.`);
  }
  if (c.riskLevel != null && /very\s+high/i.test(c.riskLevel)) {
    out.push(`Risk-o-meter reads "${c.riskLevel}" — the fund itself grades its losses at the top band; match it to your own risk appetite first (Halan's rule).`);
  }
  if (c.holdingsCount != null && c.holdingsCount > 0 && c.holdingsCount < MIN_HOLDINGS_DIVERSIFIED && !/FoF|fund of funds/i.test(c.category ?? "")) {
    out.push(`Only ${c.holdingsCount} holdings — more concentrated than Halan's 25-holding bar, so each position carries real weight.`);
  }
  if (c.return5yCagrPct != null && c.return3yCagrPct != null && c.return5yCagrPct <= c.return3yCagrPct - 3) {
    out.push(`The 5-year pace ${pct1(c.return5yCagrPct)} trails its own 3-year ${pct1(c.return3yCagrPct)} — the long-run engine runs cooler than the recent glow.`);
  }
  if (c.fundScore == null) {
    out.push("The four-pillar score could not be computed for this fund (thin data) — ranking rides on the measurable parts only.");
  }
  if (c.halanFit != null && (c.halanFit.verdict === "NOT FIT" || c.halanFit.verdict === "WATCH")) {
    out.push(
      c.halanFit.verdict === "NOT FIT"
        ? `The full two-book Halan rulebook reads NOT FIT${c.halanFit.hardFails.length > 0 ? ` (hard legs failed: ${c.halanFit.hardFails.join(", ")})` : ""} — as named, this scheme is not one the money box buys [${c.halanFit.cite}].`
        : `The full two-book Halan rulebook reads WATCH (${c.halanFit.scorePct != null ? `${c.halanFit.scorePct}/100 on the measurable legs` : "thin measurable legs"}) — check the fit legs before it enters a money box [${c.halanFit.cite}].`,
    );
  }
  return out;
}

export function recommendBestFunds(
  candidates: FundRecommendCandidate[],
  opts?: { perCategory?: number; overallCount?: number; now?: Date },
): BestFundsResult {
  const perCategory = opts?.perCategory ?? 3;
  const overallCount = opts?.overallCount ?? 6;
  const now = opts?.now ?? new Date();
  const istKey = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

  const byCategory = new Map<string, FundRecommendCandidate[]>();
  for (const c of candidates) {
    const cat = (c.category ?? "").trim();
    if (!cat) continue;
    let arr = byCategory.get(cat);
    if (!arr) {
      arr = [];
      byCategory.set(cat, arr);
    }
    arr.push(c);
  }

  const honestGaps: string[] = [];
  const categoryResults: BestFundCategoryResult[] = [];
  const overallPool: Array<{ pick: BestFundPick; category: string }> = [];

  for (const [category, funds] of byCategory) {
    const returns3y = funds.map((f) => f.return3yCagrPct).filter((x): x is number => x != null && Number.isFinite(x));
    const catMedian3y = median(returns3y);
    const sharpes = funds.map((f) => f.riskMetrics?.sharpe ?? null).filter((x): x is number => x != null && Number.isFinite(x));
    const sortinos = funds.map((f) => f.riskMetrics?.sortino ?? null).filter((x): x is number => x != null && Number.isFinite(x));
    const expenses = funds.map((f) => f.expenseRatioPct).filter((x): x is number => x != null && Number.isFinite(x));
    const catMedExpense = median(expenses);

    const ranked = funds
      .map((c) => {
        const age = fundAgeYears(c.inceptionDateKey);
        const read: ComponentRead = {
          fundScore: c.fundScore,
          masterConsensus: c.masterConsensus,
          return3yRel:
            c.return3yCagrPct != null && catMedian3y != null
              ? 50 + (c.return3yCagrPct - catMedian3y) * 8
              : null,
          sharpeRank: c.riskMetrics?.sharpe != null ? percentileRank(sharpes, c.riskMetrics.sharpe) : null,
          sortinoRank: c.riskMetrics?.sortino != null ? percentileRank(sortinos, c.riskMetrics.sortino) : null,
          costRel: c.expenseRatioPct != null && catMedExpense != null ? 50 + (catMedExpense - c.expenseRatioPct) * 60 : null,
          ageScore: age != null ? Math.min(100, (age / MAX_AGE_YEARS_BONUS) * 100) : null,
        };
        let composite = compositeOf(read);
        if (composite != null && isDirectGrowth(c.schemeName)) composite = clampScore(composite + 3);
        return { c, read, composite };
      })
      .sort((a, b) => (b.composite ?? -1) - (a.composite ?? -1) || (a.c.schemeName < b.c.schemeName ? -1 : 1));

    const scoredCount = ranked.filter((r) => r.composite != null).length;
    if (scoredCount === 0) {
      honestGaps.push(
        `${category}: no fund carries enough measured data to rank — the category is listed with an honest empty pick set, never a guessed podium.`,
      );
    }

    const picks: BestFundPick[] = ranked
      .filter((r) => r.composite != null)
      .slice(0, perCategory)
      .map((r, i) => ({
        rank: i + 1,
        fundId: r.c.id,
        schemeName: r.c.schemeName,
        fundHouse: r.c.fundHouse,
        category,
        fundScore: r.c.fundScore,
        masterConsensus: r.c.masterConsensus,
        compositeScore: r.composite,
        halanFit: r.c.halanFit ?? null,
        reasons: reasonsFor(r.c, r.read, catMedian3y, sharpes, sortinos).slice(0, 7),
        cautions: cautionsFor(r.c, catMedian3y).slice(0, 5),
      }));
    const note =
      catMedian3y != null
        ? `${funds.length} scheme(s) evaluated · category's typical 3-year CAGR ${pct1(catMedian3y)} · ${scoredCount} rankable on measured data. Picks ride the composite: fund score, masters' consensus, returns vs the category, risk-adjusted returns on both the upside (Sharpe) and the downside (Sortino), costs and age.`
        : `${funds.length} scheme(s) evaluated · category 3-year median not yet measurable · ${scoredCount} rankable on measured data.`;

    categoryResults.push({ category, fundsEvaluated: funds.length, picks, categoryMedian3y: catMedian3y, note });
    for (const pick of picks) overallPool.push({ pick, category });
  }

  categoryResults.sort((a, b) => b.fundsEvaluated - a.fundsEvaluated || (a.category < b.category ? -1 : 1));

  const overallSorted = overallPool
    .sort((a, b) => (b.pick.compositeScore ?? -1) - (a.pick.compositeScore ?? -1) || (a.pick.schemeName < b.pick.schemeName ? -1 : 1));
  const perCatTaken = new Map<string, number>();
  const overall: BestFundPick[] = [];
  for (const x of overallSorted) {
    if (overall.length >= overallCount) break;
    const taken = perCatTaken.get(x.category) ?? 0;
    if (taken >= MAX_PER_CATEGORY_IN_OVERALL) continue;
    perCatTaken.set(x.category, taken + 1);
    overall.push({ ...x.pick, halanFit: x.pick.halanFit ?? null, rank: overall.length + 1, category: x.category });
  }

  return {
    generatedAtKey: istKey,
    categories: categoryResults,
    overall,
    methodology:
      "Best-fund ranking = composite of the stored four-pillar fund score (40), Monika Halan's fund-hygiene score (20), 3-year return vs the category median (15), Sharpe percentile within the category (10), downside discipline via the Sortino percentile within the category (10), expense ratio vs the category (10), and scheme age (5); direct+growth plans earn a small bonus; every leg is null-honest — missing data drops out and the weights renormalise, nothing is guessed. The overall podium caps itself at two funds per category so it reads like a beginner's spread, not one shelf. Reasons and cautions are generated only from measured fields, including the pillar breakdown, holdings quality and count, 5-year consistency, the risk-o-meter level, measured NAV volatility, drawdown depth and underwater months.",
    honestGaps,
  };
}
