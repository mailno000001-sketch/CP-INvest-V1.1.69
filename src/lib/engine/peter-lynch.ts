import type { RuleFacts } from "./rules/facts";
import { pegRatio, softPass } from "./math";
import { LYNCH_CANON } from "./masters-canon";
import { LYNCH_BOOKS_CANON } from "./lt-books-canon";

export interface InvestorRuleCheck {
  id: string;
  name: string;
  pass: boolean | null;
  soft?: number | null;
  actual: string;
  threshold: string;
  note: string;
  cite?: string;
}

export function softBandedScore(
  checks: ReadonlyArray<{ pass: boolean | null; soft?: number | null }>,
  opts?: { minApplicable?: number },
): number | null {
  const applicable = checks.filter((c) => c.pass !== null).length;
  if (applicable === 0) return null;

  const floor = opts?.minApplicable ?? Math.ceil(checks.length / 2);
  if (applicable < floor) return null;
  const weightSum = checks.reduce(
    (s, c) => (c.pass === null ? s : s + (c.soft !== null && c.soft !== undefined ? c.soft : c.pass ? 1 : 0)),
    0
  );
  return Math.round((weightSum / applicable) * 100);
}

export interface InvestorPrinciple {
  id: string;
  text: string;
  source: string;
}

export type LynchCategory =
  | "SLOW GROWER (2–4% growth)"
  | "STALWART (10–12% growth)"
  | "FAST GROWER (20–25% growth)"
  | "CYCLICAL (oscillating earnings)"
  | "TURNAROUND (recent recovery to solid profit)"
  | "ASSET PLAY (price below tangible book, slow growth)"
  | "UNCLASSIFIED (insufficient growth data)";

export interface PeterLynchResult {
  investor: "Peter Lynch";
  score: number | null;
  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
  checks: InvestorRuleCheck[];
  principles: InvestorPrinciple[];
  applicable: number;
  passed: number;
  dataGap: number;
  category: LynchCategory;
  why: string;
}

export interface LynchCtx {
  institutionalSharePct?: number | null;
  insiderNetValueCr12m?: number | null;
  insiderDeals12m?: number | null;
  insiderBuys12m?: number | null;
  insiderSells12m?: number | null;
}

function fmt(x: number | null | undefined, dp = 2, suffix = ""): string {
  return x === null || x === undefined ? "—" : `${x.toFixed(dp)}${suffix}`;
}

function definedSeries(xs: readonly (number | null)[] | null | undefined): number[] {
  if (!xs) return [];
  const out: number[] = [];
  for (const x of xs) if (x !== null && Number.isFinite(x)) out.push(x);
  return out;
}

function andLegs(legs: ReadonlyArray<boolean | null>): boolean | null {
  const measurable = legs.filter((l): l is boolean => l !== null);
  if (measurable.length === 0) return null;
  return measurable.every((l) => l);
}

export function classifyLynchCategory(f: RuleFacts): LynchCategory {
  const g = f.epsCagr10y ?? f.epsCagr5y ?? f.epsCagr3y ?? f.revenueCagr10y ?? f.revenueCagr5y ?? null;
  if (g === null) return "UNCLASSIFIED (insufficient growth data)";

  const margins = definedSeries(f.marginSeriesPct?.net);
  const latestMargin = margins.length > 0 ? margins[margins.length - 1] : null;
  const earlierMargins = margins.length > 1 ? margins.slice(0, -1) : [];
  const troughMargin = earlierMargins.length > 0 ? Math.min(...earlierMargins) : null;

  const revenueCagr = f.revenueCagr10y ?? f.revenueCagr5y ?? f.revenueCagr3y ?? null;

  let signChanges = 0;
  for (let i = 1; i < margins.length; i++) {
    if ((margins[i - 1] <= 0) !== (margins[i] <= 0)) signChanges++;
  }

  let reversals = 0;
  let lastDirection = 0;
  for (let i = 1; i < margins.length; i++) {
    const direction = Math.sign(margins[i] - margins[i - 1]);
    if (direction === 0) continue;
    if (lastDirection !== 0 && direction !== lastDirection) reversals++;
    lastDirection = direction;
  }
  const marginRangePp = margins.length > 0 ? Math.max(...margins) - Math.min(...margins) : 0;
  const revenueRoughlyStable = revenueCagr !== null && Number.isFinite(revenueCagr) && Math.abs(revenueCagr) <= 5;
  const oscillates =
    signChanges >= 2 ||
    (reversals >= 2 && marginRangePp >= 5 && revenueRoughlyStable);

  const recovered =
    troughMargin !== null &&
    latestMargin !== null &&
    troughMargin < 2 &&
    latestMargin > 0 &&
    latestMargin - troughMargin >= 5;

  const distressed =
    (f.lossYears >= 2 && f.yearsCount >= 3) ||
    (f.epsDeclineStreakYears >= 2 && f.epsDepthRatio != null && f.epsDepthRatio < 0.8);
  if (distressed || oscillates || recovered) {
    if (recovered) return "TURNAROUND (recent recovery to solid profit)";
    return "CYCLICAL (oscillating earnings)";
  }

  const belowTangibleBook =
    f.priceToTangibleBook != null &&
    Number.isFinite(f.priceToTangibleBook) &&
    f.priceToTangibleBook > 0 &&
    f.priceToTangibleBook < 1;
  if (belowTangibleBook && revenueCagr !== null && Number.isFinite(revenueCagr) && revenueCagr < 10) {
    return "ASSET PLAY (price below tangible book, slow growth)";
  }

  if (g < 7) return "SLOW GROWER (2–4% growth)";
  if (g < 16) return "STALWART (10–12% growth)";
  return "FAST GROWER (20–25% growth)";
}

function categoryPeBand(category: LynchCategory): { bottom: number; top: number; label: string } | null {
  if (category === "SLOW GROWER (2–4% growth)") return { bottom: 7, top: 9, label: "utility/slow-grower" };
  if (category === "STALWART (10–12% growth)") return { bottom: 10, top: 14, label: "stalwart" };
  if (category === "FAST GROWER (20–25% growth)") return { bottom: 14, top: 20, label: "fast-grower" };
  return null;
}

export function peterLynchRules(f: RuleFacts, ctx?: LynchCtx): PeterLynchResult {
  const category = classifyLynchCategory(f);
  const isSlowGrower = category === "SLOW GROWER (2–4% growth)";
  const isStalwart = category === "STALWART (10–12% growth)";
  const isFastGrower = category === "FAST GROWER (20–25% growth)";
  const isCyclical = category === "CYCLICAL (oscillating earnings)";
  const isTurnaround = category === "TURNAROUND (recent recovery to solid profit)";
  const isTroubled = isCyclical || isTurnaround;
  const isLender = f.sectorEngineKey === "bank" || f.sectorEngineKey === "nbfc";

  const growthForVal = f.epsCagr10y ?? f.epsCagr5y ?? f.epsCagr3y ?? null;

  const derivedYieldPct =
    f.dividendPayoutLatestPct != null && f.earningsYieldPct != null
      ? (f.dividendPayoutLatestPct / 100) * f.earningsYieldPct
      : null;

  const peg = f.peg != null ? f.peg : pegRatio(f.pe, growthForVal);

  const dividendScore =
    f.pe != null && f.pe > 0 && growthForVal !== null && derivedYieldPct !== null
      ? (growthForVal + derivedYieldPct) / f.pe
      : null;

  const pCfo = f.pCfo ?? null;
  const numAnalysts = f.numAnalysts ?? null;
  const instOwn = ctx?.institutionalSharePct ?? null;

  const sharesOut = f.latest?.shares ?? null;
  const netCashPerShare: number | null =
    f.netDebtCr != null && f.netDebtCr < 0 && sharesOut !== null && sharesOut > 0
      ? -f.netDebtCr / sharesOut
      : null;

  const insiderNet = ctx?.insiderNetValueCr12m ?? null;
  const insiderDeals = ctx?.insiderDeals12m ?? null;
  const insiderDealsLeg: boolean | null =
    insiderNet === null || insiderDeals === null
      ? null
      : insiderDeals === 0
        ? null
        : insiderNet > 0;
  const promoterTrendLeg: boolean | null =
    f.promoterHoldingFirst == null || f.promoterHoldingLatest == null
      ? null
      : f.promoterHoldingLatest > f.promoterHoldingFirst;

  const checks: InvestorRuleCheck[] = [
    {
      id: "98",
      name: "Classify before you buy — every stock into one of six categories",
      pass: category === "UNCLASSIFIED (insufficient growth data)" ? null : true,
      actual:
        category === "UNCLASSIFIED (insufficient growth data)"
          ? "DATA GAP — no growth history to classify the stock into one of the six categories"
          : `Classified ${category}${growthForVal === null ? " (growth read from the revenue record)" : ` (EPS growth ${growthForVal.toFixed(1)}%/yr)`}`,
      threshold: "Place every stock into one of six categories before purchase: slow grower 2–4%/yr (the GNP rate) · stalwart 10–12%/yr · fast grower 20–25%/yr · cyclical, turnaround and asset play defined by pattern, not growth rate — the category determines the valuation method, the expectation, the two-minute script and the sell rules [98]",
      note: "'Place every stock into one of six general categories: slow growers, stalwarts, fast growers, cyclicals, turnarounds, and asset plays. The category determines the valuation method, the expectation, the two-minute script, and the sell rules. Putting stocks in categories is the first step in developing the story.' Slow growers (100) grow at 2–4 percent, roughly in line with the economy (GNP ~3 percent); stalwarts (101) are large, established companies growing 10–12 percent a year; fast growers (102) are small, aggressive companies growing 20–25 percent a year — the land of the 10- to 40-baggers, and even the 200-bagger. The doc leaves the inter-band gaps (4–10 and 12–20) unspecified; this classifier partitions them deterministically at the band midpoints (7 and 16). Big companies have small moves, small companies have big moves (99).",
      cite: "98",
    },
    {
      id: "100",
      name: "Slow grower — the generous and regular dividend is the reason to own it",
      pass: (() => {
        if (!isSlowGrower) return null;
        if (f.dividendYearsTotal < 1) return null;
        return f.dividendYearsPaid / f.dividendYearsTotal >= 0.8;
      })(),
      actual: (() => {
        if (!isSlowGrower)
          return `N/A — classified ${category}; the dividend-regularity test is the slow grower's reason to exist`;
        if (f.dividendYearsTotal < 1) return "DATA GAP — no fiscal years stored to judge the dividend record";
        return `Dividend paid in ${f.dividendYearsPaid} of ${f.dividendYearsTotal} stored years (${((f.dividendYearsPaid / f.dividendYearsTotal) * 100).toFixed(0)}%)${f.dividendPayoutLatestPct != null ? ` · latest payout ${fmt(f.dividendPayoutLatestPct, 0, "%")} of earnings` : ""}`;
      })(),
      threshold: "Dividend paid in ≥ 80% of stored years (app anchor on 'regular'; the doc states the signal qualitatively) — 'A sure sign of a slow grower is a generous and regular dividend' [100]",
      note: "'Slow growers (2-4 percent): Grow at 2-4 percent, roughly in line with the economy (GNP ~3 percent). A sure sign of a slow grower is a generous and regular dividend — companies pay big dividends when they cannot dream up better uses for the money. You own them for the dividend, not the price. Do not waste time on sluggards: if companies are not going anywhere fast, neither will the price of their stocks.' The ≥ 80%-of-stored-years bar is the app's measurable anchor on 'regular', labelled as such. The yield level itself is 240's sell-side test (a yield too low to attract investors is the slow grower's exit signal).",
      cite: "100",
    },
    {
      id: "102",
      name: "Fast grower — demand good balance sheets and substantial profits",
      pass: (() => {
        if (!isFastGrower) return null;
        return andLegs([
          f.debtToEquity == null ? null : f.debtToEquity <= 0.33,
          f.profitableYearsPct == null ? null : f.profitableYearsPct >= 80,
        ]);
      })(),
      actual: (() => {
        if (!isFastGrower)
          return `N/A — classified ${category}; the balance-sheet-and-profits demand is the fast grower's own`;
        return `D/E ${fmt(f.debtToEquity, 2, "×")} (168's normal 75/25 balance sheet) · profitable in ${fmt(f.profitableYearsPct, 0, "%")} of stored years`;
      })(),
      threshold: "Fast growers: D/E ≤ 0.33 (the doc's normal balance sheet, 168) AND profitable in ≥ 80% of stored years (app anchor on 'substantial profits') — 'Demand good balance sheets and substantial profits; underfinanced fast growers end up in Chapter 11' [102]",
      note: "'Fast growers (20-25 percent): Small, aggressive companies growing 20-25 percent a year — the land of the 10- to 40-baggers, and even the 200-bagger. A fast grower does not need a fast-growing industry; prefer one in a slow-growth industry with room to expand (Marriott grew 20 percent in a 2 percent hotel industry by capturing market share and expanding into new markets). Demand good balance sheets and substantial profits; underfinanced fast growers end up in Chapter 11. The trick is figuring out when they will stop growing, and how much to pay for the growth.' The 25% growth ceiling for projections is 161; the stall and its P/E compression (30 down to 12) is 103's principle.",
      cite: "102",
    },
    {
      id: "105",
      name: "Turnaround — can it survive a raid by its creditors?",
      pass: (() => {
        if (!isTurnaround) return null;
        if (f.netDebtCr != null && f.netDebtCr < 0) return true;
        if (f.netDebtToEbitda == null) return null;
        return f.netDebtToEbitda <= 2;
      })(),
      soft: (() => {
        if (!isTurnaround) return null;
        if (f.netDebtCr != null && f.netDebtCr < 0) return 1;
        if (f.netDebtToEbitda == null) return null;
        return softPass(f.netDebtToEbitda, 2, { direction: "max" });
      })(),
      actual: (() => {
        if (!isTurnaround)
          return `N/A — classified ${category}; the creditor-survival test applies to turnarounds`;
        if (f.netDebtCr != null && f.netDebtCr < 0)
          return "Net cash — the strongest survivable position";
        if (f.netDebtToEbitda == null) return "DATA GAP — net debt or EBITDA unavailable";
        return `Net debt/EBITDA ${f.netDebtToEbitda.toFixed(1)}×`;
      })(),
      threshold: "Turnarounds: net cash, or net debt/EBITDA ≤ 2× (app anchor — the doc's test is cash vs. debt with no multiple: 'debt determines who survives') [105]",
      note: "'Turnarounds: Battered, depressed, often barely dragging themselves toward Chapter 11 — no growers that make up lost ground very quickly. The best thing about successful turnarounds: of all the categories, their ups and downs are least related to the general market.' Among turnarounds and troubled companies debt determines who survives (169's principle): bank debt is the worst kind — due on demand; funded (long-dated, noncallable) debt is the best. Types include the bailout-or-else, the who-would-have-thunk-it, the little-problem-we-didn't-anticipate, the perfectly-good-company-inside-a-bankrupt-company, and the restructuring-to-maximize-shareholder-values.",
      cite: "105",
    },
    {
      id: "115",
      name: "Institutions don't own it, and the analysts don't follow it",
      pass: instOwn === null ? null : instOwn < 50,
      soft: instOwn === null ? null : softPass(instOwn, 50, { direction: "max" }),
      actual: (() => {
        if (instOwn === null)
          return "DATA GAP — institutional-share context not supplied by the caller (FII+DII level)";
        const line = `FII+DII ${instOwn.toFixed(1)}% — ${instOwn <= 20 ? "little or no institutional ownership, the neglect edge zone" : instOwn < 50 ? "institutions are in the name but below the 50% pile-in line" : "at/above the doc's 50% line — when institutions eventually pile in, the easy gains are gone"}`;
        return numAnalysts === null
          ? line
          : `${line} · ${numAnalysts} analyst${numAnalysts === 1 ? "" : "s"} on the consensus${numAnalysts <= 3 ? " (thin coverage)" : ""}`;
      })(),
      threshold: "Institutional ownership < 50% ('When institutions eventually pile in (over 50 percent of shares), the easy gains are gone'); little or no ownership is the winner zone — the doc's own 50% pile-in line [115]",
      note: "The doc's thirteen favorable traits, #5: 'The institutions don't own it, and the analysts don't follow it. Little or no institutional ownership is a potential winner; a company no analyst has ever visited is a double winner. Equally attractive: once-popular stocks the professionals have abandoned. When institutions eventually pile in (over 50 percent of shares), the easy gains are gone.' The 50% line is the doc's own number; the ≤ 20% 'little or no' edge zone is the reading, not a pass bar. The app measures FII+DII share as the Indian institutional proxy (supplied by the caller); analyst count rides the consensus coverage.",
      cite: "115",
    },
    {
      id: "122",
      name: "The insiders are buyers (they normally sell 2.3 shares for every 1 they buy)",
      pass: insiderDealsLeg ?? promoterTrendLeg,
      actual: (() => {
        const parts: string[] = [];
        if (insiderNet !== null && insiderDeals !== null) {
          if (insiderDeals === 0)
            parts.push("zero SAST disclosures over the trailing 12 months (no signal, not a zero net)");
          else {
            const b = ctx?.insiderBuys12m ?? 0;
            const s = ctx?.insiderSells12m ?? 0;
            parts.push(
              `net insider dealings ${insiderNet >= 0 ? "+" : "−"}₹${Math.abs(insiderNet).toFixed(1)} cr over 12 months (${insiderDeals} disclosures: ${b} buys, ${s} sells)`
            );
          }
        }
        if (promoterTrendLeg !== null && f.promoterHoldingFirst != null && f.promoterHoldingLatest != null)
          parts.push(
            `promoter ${f.promoterHoldingFirst.toFixed(1)}% → ${f.promoterHoldingLatest.toFixed(1)}% (the Indian insider-accumulation proxy)`
          );
        if (parts.length === 0)
          return "DATA GAP — no insider-dealings context (SAST, trailing 12 months) and no shareholding history";
        return parts.join(" · ");
      })(),
      threshold: "Net insider dealings > ₹0 over the trailing 12 months (buys − sells), or a rising promoter stake — insiders normally sell 2.3 shares for every 1 they buy, so only unusual buying matters [122]",
      note: "The doc's thirteen favorable traits, #12: 'The insiders are buyers. There is no better tip-off to the probable success of a stock than people in the company putting their own money into it. Insiders normally sell 2.3 shares for every one they buy — so insider selling usually means nothing, but there is only one reason insiders buy: they think the stock price is undervalued and will eventually go up. It is more significant when employees at the lower echelons buy — seven vice presidents buying 1,000 shares apiece beats the president buying 5,000. If the price drops after insiders have bought, so you can buy cheaper than they did, so much the better. Track the trades via SEC Form 4 and insider newsletters.' The app reads SAST disclosures (net value of buys − sells over 12 months) plus the promoter-stake trend as the Indian proxies. Heavy insider buying also guarantees the company will not go bankrupt in the next six months (186's principle).",
      cite: "122",
    },
    {
      id: "123",
      name: "The company is buying back shares — the simplest and best reward",
      pass: f.sharesCagr10y == null ? null : f.sharesCagr10y <= 0.5,
      soft: f.sharesCagr10y == null ? null : softPass(f.sharesCagr10y, 0.5, { direction: "max" }),
      actual:
        f.sharesCagr10y == null
          ? "DATA GAP — share-count history unavailable"
          : `Share count CAGR ${f.sharesCagr10y.toFixed(1)}%/yr (10y)${f.sharesCagr10y <= 0 ? " — falling, the balance-sheet evidence of buybacks" : f.sharesCagr10y <= 0.5 ? " — essentially flat" : " — dilution"}`,
      threshold: "Share count CAGR ≤ 0.5%/yr (app anchor — the doc wants the share count shrinking from buybacks, no number stated; flat counts as not diluting) [123]",
      note: "The doc's thirteen favorable traits, #13: 'The company is buying back shares. Buying back shares is the simplest and best way a company can reward its investors. When stock is bought in, the number of outstanding shares shrinks; if a company buys back half its shares with flat overall earnings, earnings per share have just doubled. The reverse — issuing more shares — is dilution, which cheapens the stock like a government printing money. Prefer buybacks over the alternatives: raising the dividend, developing new products, starting new operations, or making acquisitions.' The 10-year share CAGR is the app's measurable leg; the buyback bonus math (tax-deductible interest, dividend checks saved) is 124's principle and the EPS arithmetic rides 123's own buyback math.",
      cite: "123",
    },
    {
      id: "130",
      name: "No big-customer dependence (25–50% to a single customer is precarious)",
      pass: f.clientTopPct == null ? null : f.clientTopPct <= 25,
      soft: f.clientTopPct == null ? null : softPass(f.clientTopPct, 25, { direction: "max" }),
      actual:
        f.clientTopPct == null
          ? "DATA GAP — client concentration not disclosed (typically non-IT sectors)"
          : `Largest client ${f.clientTopPct.toFixed(1)}% of revenue${f.clientTopPct > 25 ? " — inside or beyond the doc's 25–50% precarious band" : ""}`,
      threshold: "Largest customer ≤ 25% of sales ('The company that sells 25-50 percent of its wares to a single customer is in a precarious situation') — the doc's own band edge [130]",
      note: "'The single-customer middleman. The company that sells 25-50 percent of its wares to a single customer is in a precarious situation; if the loss of one customer would be catastrophic to a supplier, be wary of the supplier — the big customer has incredible leverage to extract price cuts and concessions.' The 25% bar is the doc's own band edge, verbatim. This is one of the stocks-to-avoid rules (the same chapter's IPO discipline — three out of four brand-new-enterprise IPOs have been long-term disappointments — is 129's principle).",
      cite: "130",
    },
    {
      id: "156",
      name: "P/E payback years (price ÷ prior-12-month EPS)",
      pass: f.pe == null || f.pe <= 0 ? null : true,
      actual:
        f.pe == null || f.pe <= 0
          ? "DATA GAP — no positive earnings to compute a P/E"
          : `P/E ${f.pe.toFixed(1)}× — ${f.pe.toFixed(1)} years to earn back the price at constant earnings`,
      threshold: "P/E = current stock price ÷ earnings per share for the prior 12 months (or fiscal year); think of the P/E as the number of years it will take the company to earn back your initial investment, assuming earnings stay constant — a stock at 40 times earnings takes forty years [156]",
      note: "'Formula — P/E ratio. P/E = current stock price divided by the company's earnings per share for the prior twelve months (or fiscal year). Example: a $35 stock earning $3.50 a share has a P/E of 10. Think of the P/E as the number of years it will take the company to earn back your initial investment, assuming earnings stay constant — a stock at 40 times earnings takes forty years.' This row is the formula's own payback reading: it measures (positive P/E present) rather than judges a level — the level judgements are 157 (category norms), 158 (growth parity), 166 (the 40× capacity test) and 178 (the earnings line).",
      cite: "156",
    },
    {
      id: "157",
      name: "P/E inside its category norm (utility 7–9 · stalwart 10–14 · fast grower 14–20)",
      pass: (() => {
        if (f.pe == null) return null;
        const band = categoryPeBand(category);
        return band === null ? null : f.pe <= band.top;
      })(),
      soft: (() => {
        if (f.pe == null) return null;
        const band = categoryPeBand(category);
        return band === null ? null : softPass(f.pe, band.top, { direction: "max" });
      })(),
      actual: (() => {
        if (f.pe == null) return "DATA GAP — P/E unavailable (losses)";
        const band = categoryPeBand(category);
        if (band === null)
          return `N/A — classified ${category}; the doc's P/E norms cover the growth categories, and 'cyclicals vacillate in between' (the cyclical reading rides 242's inverted-P/E leg)`;
        return `P/E ${f.pe.toFixed(1)}× vs the ${band.label} norm ${band.bottom}–${band.top}× — ${f.pe <= band.top ? "at or below the band top (the buy zone)" : "above the band without growth support"}`;
      })(),
      threshold: "P/E ≤ category-norm band top: utility/slow grower 7–9 · stalwart 10–14 · fast grower 14–20 (doc verbatim, 'typical ranges of the era') [157]",
      note: "'Formula — category P/E ranges. P/E levels are lowest for slow growers and highest for fast growers, with cyclicals vacillating in between. Typical ranges of the era: utilities 7-9, stalwarts 10-14, fast growers 14-20.' The band tops are inclusive; the doc gives no band for turnarounds or asset plays — those abstain rather than borrow a growth-category bar. The band bottom (a P/E below the category floor) is a read-the-reason signal, not a failure here.",
      cite: "157",
    },
    {
      id: "158",
      name: "Fair-value P/E = growth rate (half very positive, twice very negative)",
      pass:
        f.pe == null || growthForVal === null || growthForVal <= 0
          ? null
          : f.pe <= growthForVal,
      soft:
        f.pe == null || growthForVal === null || growthForVal <= 0
          ? null
          : softPass(f.pe, growthForVal, { direction: "max" }),
      actual: (() => {
        if (f.pe == null || growthForVal === null || growthForVal <= 0)
          return "DATA GAP — P/E or a positive EPS growth rate unavailable";
        const ratio = f.pe / growthForVal;
        const tier =
          ratio <= 0.5
            ? "half the growth rate — very positive"
            : ratio < 1
              ? "below the growth rate — a bargain"
              : ratio <= 1
                ? "at the growth rate — fairly priced"
                : ratio >= 2
                  ? "twice the growth rate — very negative ('headed for a comedown')"
                  : "above the growth rate — unattractive";
        return `P/E ${f.pe.toFixed(1)}× vs growth ${growthForVal.toFixed(1)}%/yr → P/E ÷ growth ${ratio.toFixed(2)} (${tier})`;
      })(),
      threshold: "P/E ≤ growth rate (fairly priced: P/E = g; bargain: P/E < g; ≤ ½g very positive; ≥ 2g very negative) [158]",
      note: "'Formula — P/E versus growth rate (the PEG logic). The P/E ratio of any company that is fairly priced will equal its growth rate (P/E of 15 with 15 percent growth). If the P/E is less than the growth rate, you may have found a bargain: a 12 percent grower with a P/E of 6 is very attractive; a 6 percent grower with a P/E of 12 is unattractive and headed for a comedown. In general, a P/E that is half the growth rate is very positive, and a P/E that is twice the growth rate is very negative.' The boundary is inclusive at P/E = g (fairly priced). The dividend-adjusted extension of the same logic is 159; the 20-vs-10 compound-growth demonstration behind it is 160's principle.",
      cite: "158",
    },
    {
      id: "159",
      name: "Dividend-adjusted growth score — (growth + dividend yield) ÷ P/E ≥ 2",
      pass: dividendScore === null ? null : dividendScore >= 2,
      soft: dividendScore === null ? null : softPass(dividendScore, 2, { ease: 0.5 }),
      actual: (() => {
        if (f.pe == null || f.pe <= 0 || growthForVal === null || derivedYieldPct === null)
          return "DATA GAP — P/E, growth or payout/yield inputs unavailable (yield derived from payout × earnings yield)";
        const score = (growthForVal + derivedYieldPct) / f.pe;
        const tier =
          score >= 3
            ? "a fabulous 3"
            : score >= 2
              ? "2 or better — what you're really looking for"
              : score >= 1.5
                ? "1.5 — okay"
                : score < 1
                  ? "below 1 — poor"
                  : "between 1 and 1.5 — below okay";
        return `(${growthForVal.toFixed(1)} + ${derivedYieldPct.toFixed(2)}) ÷ ${f.pe.toFixed(1)} = ${score.toFixed(2)} — ${tier}`;
      })(),
      threshold: "≥ 2 ('what you're really looking for'); 1.5 okay; < 1 poor; 3 fabulous — score = (long-term growth rate % + dividend yield %) ÷ P/E [159]",
      note: "'Formula — the dividend-adjusted growth score. Find the long-term growth rate (say, 12 percent), add the dividend yield (say, 3 percent), and divide by the P/E (say, 10): 12 plus 3 divided by 10 is 1.5. Less than 1 is poor, 1.5 is okay, but what you are really looking for is a 2 or better. A company with a 15 percent growth rate, a 3 percent dividend, and a P/E of 6 scores a fabulous 3.' The app derives the yield from payout × earnings yield when no direct yield is stored; the boundary is inclusive at 2. The plain PEG logic without the dividend leg is 158.",
      cite: "159",
    },
    {
      id: "161",
      name: "The 25 percent growth ceiling (the best growth companies are 20–25% growers)",
      pass: growthForVal === null ? null : growthForVal <= 25,
      soft: growthForVal === null ? null : softPass(growthForVal, 25, { direction: "max" }),
      actual:
        growthForVal === null
          ? "DATA GAP — no EPS growth record"
          : growthForVal >= 20 && growthForVal <= 25
            ? `EPS growth ${growthForVal.toFixed(1)}%/yr — inside the doc's 20–25% favorite range`
            : growthForVal > 25
              ? `EPS growth ${growthForVal.toFixed(1)}%/yr — above 25% (wary; 25–30% 'very difficult to sustain for three years, much less ten'; 50–100% suspicious)`
              : `EPS growth ${growthForVal.toFixed(1)}%/yr — below the fast-growth band (fine for stalwarts and slow growers; this rule's failure mode is excessive growth)`,
      threshold: "Growth ≤ 25%/yr ('Do not project growth above 25-30 percent: that level is very difficult to sustain for three years, much less ten'; the 50–100 percenters usually appear in hot industries) [161]",
      note: "'The 25 percent growth ceiling. Do not project growth above 25-30 percent: that level is very difficult to sustain for three years, much less ten. Even the fastest-growing companies can rarely achieve more than 25 percent growth, and 40 percent is a rarity — frenetic progress cannot be sustained, and companies that grow too fast tend to self-destruct. Be suspicious of companies with growth rates of 50-100 percent a year; those “50 percenters” usually appear in hot industries. The best growth companies are 20-25 percent growers; Wal-Mart-type 20 percent growth sustained 10-15 years doubles earnings in 3.5 years and quadruples them in 7, with the price following and often outpacing.' The compounding demonstration behind the ceiling is 160's principle ($6.19 / $123.80 / $92.85 / $9.31 / $139).",
      cite: "161",
    },
    {
      id: "166",
      name: "Required earnings for the target valuation — the 40× capacity test",
      pass: f.pe == null ? null : f.pe <= 40,
      soft: f.pe == null ? null : softPass(f.pe, 40, { direction: "max" }),
      actual: (() => {
        if (f.pe == null) return "DATA GAP — no P/E on record (losses)";
        const required = f.marketCapCr != null && f.marketCapCr > 0 ? (f.marketCapCr / 40) : null;
        const delivered = f.pe > 0 && f.marketCapCr != null && f.marketCapCr > 0 ? f.marketCapCr / f.pe : null;
        return `P/E ${f.pe.toFixed(1)}× — ${f.pe <= 40 ? "within" : "beyond"} the doc's 40× reasonable-multiple test${required != null && delivered != null ? ` · a ₹${fmt(f.marketCapCr, 0)} Cr market cap at a 40 P/E requires ₹${fmt(required, 0)} Cr of earnings; the company delivers ₹${fmt(delivered, 0)} Cr` : ""}`;
      })(),
      threshold: "P/E ≤ 40 — at the current market cap, the earnings a 40× multiple requires (market cap ÷ 40) are already delivered ('a $100 billion cap at a 40 P/E requires $2.5 billion of earnings — a feat only 33 U.S. corporations achieved in 1999') [166]",
      note: "'Formula — market capitalization and required earnings. Market cap = number of shares outstanding multiplied by the current stock price. Before a stock can become a tenbagger, its market cap must increase tenfold. To test a target valuation, divide the target market cap by a reasonable P/E to get the earnings the company must deliver (a $100 billion cap at a 40 P/E requires $2.5 billion of earnings — a feat only 33 U.S. corporations achieved in 1999).' The app runs the doc's own worked example as the capacity bar: the company already earns at least the earnings a 40× multiple at this cap would demand. The dot-com caveat rides this item's own exceptions (no 'e' in the P/E of a company with no earnings — dot.coms without earnings cannot be rated on P/E at all).",
      cite: "166",
    },
    {
      id: "167",
      name: "Net cash per share — the hidden floor under the price",
      pass: f.netDebtCr == null ? null : f.netDebtCr < 0,
      actual: (() => {
        if (f.netDebtCr == null) return "DATA GAP — debt or cash not disclosed";
        if (f.netDebtCr >= 0) return `Net debt ₹${fmt(f.netDebtCr, 0)} Cr — no net-cash floor under the price`;
        if (f.price == null || f.price <= 0 || netCashPerShare === null)
          return `Net cash ₹${fmt(-f.netDebtCr, 0)} Cr (price or share count unavailable to express it per share)`;
        return `Net cash ₹${fmt(-f.netDebtCr, 0)} Cr ≈ ₹${fmt(netCashPerShare, 0)}/share = ${fmt((netCashPerShare / f.price) * 100, 1)}% of price (effective price ₹${fmt(f.price - netCashPerShare, 0)})`;
      })(),
      threshold: "Net cash = (cash + cash items + marketable securities) − long-term debt > 0 (short-term debt ignored in thumbnail evaluations); net cash per share = net cash ÷ shares; effective price = price − net cash per share [167]",
      note: "'Formula — net cash per share and the effective price. Net cash = cash and cash items plus marketable securities, minus long-term debt. Divide by shares outstanding for net cash per share. Subtract it from the stock price to get the effective price of the business, and divide the effective price by earnings for the effective P/E. Example: Ford at $38 with $16.30 of net cash per share was effectively a $21.70 stock — a P/E of 3.1 versus the headline 5.4. A big cash position makes bankruptcy remote and puts a floor under the share price; also subtract the value of subsidiaries (Ford's finance companies at a 10 P/E on $1.66 of earnings = another $16.60, leaving the auto business for $5.10).' The cash-floor survival extension (no debt, liquidation value) is 226's principle.",
      cite: "167",
    },
    {
      id: "168",
      name: "The balance-sheet standard — 75 percent equity and 25 percent debt",
      pass: f.debtToEquity == null ? null : f.debtToEquity <= 0.33,
      soft: f.debtToEquity == null ? null : softPass(f.debtToEquity, 0.33, { direction: "max" }),
      actual:
        f.debtToEquity == null
          ? "DATA GAP — equity or debt unavailable"
          : `D/E ${f.debtToEquity.toFixed(2)} (${fmt((100 * f.debtToEquity) / (1 + f.debtToEquity), 0)}% debt on the right side of the balance sheet — the doc's normal is 25%)`,
      threshold: "D/E ≤ 0.33 (the doc's normal corporate balance sheet: 75 percent equity and 25 percent debt) [168]",
      note: "'Formula — the balance-sheet standard. A normal corporate balance sheet has 75 percent equity and 25 percent debt; a weak one might have 80 percent debt and 20 percent equity. The higher the equity and the lower the debt, the better. When cash increases relative to debt it is an improving balance sheet; when debt grows instead, it is deteriorating. Ignore short-term debt in the calculation (assume other current assets cover it).' The debt-TYPE rule (bank debt due on demand = the worst; funded, long-dated noncallable debt = the best) is 169's principle — the app stores no debt-maturity split, an honest stated gap.",
      cite: "168",
    },
    {
      id: "170",
      name: "The cash-flow ratio — 10-to-1 is standard",
      pass: pCfo === null ? null : pCfo <= 10,
      soft: pCfo === null ? null : softPass(pCfo, 10, { direction: "max" }),
      actual: (() => {
        if (pCfo === null) return "DATA GAP — CFO or market cap unavailable (negative CFO refuses too)";
        const tier =
          pCfo <= 2
            ? "50% of price in cash flow — the 'mortgage your house' zone"
            : pCfo <= 5
              ? "20% of price in cash flow — terrific"
              : "the 10% standard";
        return `P/CFO ${pCfo.toFixed(1)}× — cash flow ≈ ${fmt(100 / pCfo, 0)}% of price per year (${tier})`;
      })(),
      threshold: "P/CFO ≤ 10 ('a $20 stock with $2 per share in annual cash flow has a 10-to-1 ratio, which is standard' — a 10 percent return on cash, the 10 percent minimum reward for owning stocks long term); ≤ 5 = 20% terrific; ≤ 2 = 50% 'mortgage your house and buy all the shares you can find' [170]",
      note: "'Formula — the cash-flow ratio. Compare the price to the cash flow per share: a $20 stock with $2 per share of annual cash flow has a 10-to-1 ratio, which is standard — a 10 percent return on cash corresponds to the 10 percent minimum reward for owning stocks long term. A $20 stock with $4 of cash flow gives a 20 percent return, which is terrific; if you find a $20 stock with a sustainable $10-per-share cash flow, “mortgage your house and buy all the shares you can find.”' The boundary is inclusive at 10. The free-cash-flow caveat — always confirm a 'cash flow' story is FREE cash flow after normal capital spending — is 171's own row.",
      cite: "170",
    },
    {
      id: "171",
      name: "Free cash flow — the cash left over after normal capital spending",
      pass: f.fcfMarginPct == null ? null : f.fcfMarginPct > 0,
      actual:
        f.fcfMarginPct == null
          ? "DATA GAP — free cash flow not disclosed (or no positive operating record)"
          : `FCF margin ${f.fcfMarginPct.toFixed(1)}% of revenue — ${f.fcfMarginPct > 0 ? "the company generates free cash after normal capital spending" : "no free cash flow: capital spending consumes the operating cash"}`,
      threshold: "FCF margin > 0 (app anchor — the doc states the preference with no bar: 'make sure it is free cash flow — the cash left over after normal capital spending. Prefer companies that do not depend on capital spending') [171]",
      note: "'Free cash flow. Whenever cash flow is cited as a reason to buy, make sure it is free cash flow — the cash left over after normal capital spending. It is the cash the company has taken in that it does not have to spend. Prefer companies that do not depend on capital spending: a company that can earn $1 per share per year of free cash flow while reporting no book earnings is theoretically adding $1 per share per year to intrinsic value (a $20 stock with $7 of annual free cash flow returns $70 over ten years even with reported earnings of zero).' The pass bar (FCF margin > 0) is an app anchor, labelled; the $1-per-share intrinsic-value arithmetic is quoted verbatim in this note.",
      cite: "171",
    },
    {
      id: "172",
      name: "The inventory rule — inventories growing faster than sales",
      pass: f.inventoryGrowthExcessPp == null ? null : f.inventoryGrowthExcessPp <= 0,
      actual:
        f.inventoryGrowthExcessPp == null
          ? "DATA GAP — inventory not disclosed in both years"
          : `Inventory growth − sales growth ${f.inventoryGrowthExcessPp.toFixed(0)}pp${f.inventoryGrowthExcessPp > 0 ? " — the red flag (the doc's example: sales up 10 percent with inventories up 30 percent)" : " — no buildup"}`,
      threshold: "Inventory growth ≤ sales growth, year-over-year, same accounting basis — 'When inventories grow faster than sales, it is a red flag' [172]",
      note: "'The inventory rule. Check whether inventories are piling up. With a manufacturer or a retailer, an inventory buildup is usually a bad sign; when inventories grow faster than sales, it is a red flag — sales up 10 percent with inventories up 30 percent means a problem next year and a bigger one the year after, until the company is forced to cut prices. Inventory growth defers losses and overstates earnings. Conversely, when a depressed company's inventories begin to be depleted, it is the first evidence that things have turned around. Compare the year-over-year change each quarter (balance sheets are now published in quarterly reports), and be aware inventory trouble is more serious in fashion than in autos.' The cyclical's own inventory sell-trigger is 242; the turnaround's inventories-rising-at-twice-sales-growth sell sign is 244's principle.",
      cite: "172",
    },
    {
      id: "173",
      name: "Pretax profit margin by category — low for the turnaround, high for the holding",
      pass:
        f.netMarginPct == null || f.netMarginAvg10y == null
          ? null
          : isTroubled
            ? f.netMarginPct < f.netMarginAvg10y
            : f.netMarginPct >= 0.9 * f.netMarginAvg10y,
      actual: (() => {
        if (f.netMarginPct == null || f.netMarginAvg10y == null)
          return "DATA GAP — margin history unavailable";
        if (isTroubled)
          return `${category.split(" (")[0]}: net margin ${f.netMarginPct.toFixed(1)}% vs own 10-yr avg ${f.netMarginAvg10y.toFixed(1)}% — ${f.netMarginPct < f.netMarginAvg10y ? "below normal: recovery room present (maximum operating leverage on the rebound)" : "already at/above normal: the easy recovery has happened"}`;
        return `Net margin ${f.netMarginPct.toFixed(1)}% vs 10-yr avg ${f.netMarginAvg10y.toFixed(1)}% (holding test: ≥ 90% of own average)`;
      })(),
      threshold: "Cyclical/turnaround: net margin below the own 10-yr average (recovery-room test — 'want a relatively low profit margin in a turnaround: low-margin companies bounce hardest'); others: ≥ 90% of the 10-yr average (app anchor on 'want a relatively high profit margin in a long-term holding'); net margin is the app's labelled proxy for the doc's pretax margin (no pretax-margin field stored) [173]",
      note: "'Formula — pretax profit margin. Pretax margin = pretax profit divided by sales. There is not much to be gained comparing margins across industries, but within the same industry the company with the highest profit margin is by definition the lowest-cost operator, and the low-cost operator has the best chance of surviving if business deteriorates. Want a relatively high margin in a long-term holding; want a relatively low margin in a turnaround (low-margin companies bounce hardest: profits can triple on recovery versus +50 percent for the high-margin company).' Net margin is the app's stored proxy for pretax margin, stated as such.",
      cite: "173",
    },
    {
      id: "174",
      name: "Dividend yield and payout — the yield falls as the price rises",
      pass: (() => {
        if (f.dividendYearsTotal === 0) return null;
        return f.dividendPayoutLatestPct == null ? null : f.dividendPayoutLatestPct <= 60;
      })(),
      soft: (() => {
        if (f.dividendYearsTotal === 0) return null;
        return f.dividendPayoutLatestPct == null ? null : softPass(f.dividendPayoutLatestPct, 60, { direction: "max" });
      })(),
      actual: (() => {
        if (f.dividendYearsTotal === 0)
          return "N/A — no dividend on record; the yield-and-payout reading applies to dividend payers";
        if (f.dividendPayoutLatestPct == null) return "DATA GAP — payout history unavailable";
        return `Latest payout ${f.dividendPayoutLatestPct.toFixed(0)}% of earnings${derivedYieldPct != null ? ` · dividend yield ${derivedYieldPct.toFixed(2)}% (derived from payout × earnings yield)` : ""}`;
      })(),
      threshold: "Payout ≤ 60% of earnings (app anchor — the doc states the direction with no percentage: 'a low payout gives a cushion in hard times, a high payout makes the dividend riskier') [174]",
      note: "'Formula — dividend yield and payout. Dividend yield = annual dividend divided by the share price; as the price rises, the yield naturally falls (a $50 stock paying $5 yields 10 percent; at $100 it yields 5 percent). For dividend stocks, check what percentage of earnings is being paid out: a low payout gives a cushion in hard times, a high payout makes the dividend riskier. A 20- or 30-year record of regularly raising the dividend is the best protection; a slow grower that omits its dividend is a difficult situation, and cyclicals are not reliable payers.' The 60% bar is an app anchor, labelled; the through-the-cycle recession view of the same test is 183, and the raise-record itself is 181's Achievers row.",
      cite: "174",
    },
    {
      id: "176",
      name: "Hidden assets — book value understating worth (the greatest asset plays)",
      pass: f.priceToTangibleBook == null ? null : f.priceToTangibleBook < 1,
      soft: f.priceToTangibleBook == null ? null : softPass(f.priceToTangibleBook, 1, { direction: "max" }),
      actual:
        f.priceToTangibleBook == null
          ? "DATA GAP — tangible book unavailable"
          : `Price ÷ tangible book ${f.priceToTangibleBook.toFixed(2)}${f.priceToTangibleBook < 1 ? " — asset value per share exceeds the price (the asset-play trigger)" : " — the market pays above the assets on the books"}`,
      threshold: "Price ÷ tangible book < 1.0 (the app's measurable floor for the doc's hidden-asset hunt, labelled; stated book value often misstates the real assets — see 175's skepticism) [176]",
      note: "'Hidden assets to hunt. Just as often as book value overstates worth, it understates it — the greatest asset plays. Look for: natural resources carried at a fraction of true value (railroad land carried at nearly zero that sold for $264 million after taxes); oil in the ground carried at original cost; TV stations sold at roughly 300 times depreciated book value; real estate; tax-loss carryforwards (a company reborn from bankruptcy pays no taxes on new profits — a 50 percent head start); patent drugs with 17-year exclusivity; cable subscribers worth $200 to $2,200 each as the industry matured; pension surpluses (pension assets above vested liabilities — always check this before buying a turnaround); goodwill write-offs that understate real earnings; and subsidiaries worth more than the whole (buying the parent gets the famous subsidiary at a discount, or the airline free).' Price-to-tangible-book < 1 is the app's measurable trigger, stated as such; the classifier's ASSET PLAY category reads the same signal with slow growth.",
      cite: "176",
    },
    {
      id: "177",
      name: "The price-increase franchise — raising prices without losing customers",
      pass: f.grossMarginTrendPp == null ? null : f.grossMarginTrendPp >= 0,
      actual:
        f.grossMarginTrendPp == null
          ? "DATA GAP — gross-margin history unavailable"
          : `Gross-margin trend ${f.grossMarginTrendPp >= 0 ? "+" : "−"}${Math.abs(f.grossMarginTrendPp).toFixed(1)}pp — ${f.grossMarginTrendPp >= 0 ? "margins holding or expanding: the measurable shadow of pricing power" : "margins contracting: no price-increase franchise visible"}`,
      threshold: "Gross-margin trend ≥ 0pp (app anchor on the doc's franchise test — the doc states the franchise qualitatively and its arithmetic, no stored price series) [177]",
      note: "'The price-increase franchise. If you find a business that can raise prices year after year without losing customers (an addictive product fills the bill), you have found a terrific investment. If costs rise 4 percent and prices rise 6 percent, the 2-point margin gain on a 10 percent margin means 20 percent more earnings.' The app reads the gross-margin trend (latest vs the stored history) as the measurable shadow of the franchise — margins holding or expanding is the pass, labelled an app anchor; the 4/6/2-point/10-percent/20-percent arithmetic is the doc's own, quoted verbatim.",
      cite: "177",
    },
    {
      id: "178",
      name: "The earnings line — buy at or below, not in the danger zone above",
      pass: f.peVs5yPct == null ? null : f.peVs5yPct <= 0,
      soft: f.peVs5yPct == null ? null : softPass(f.peVs5yPct, 0, { direction: "max", ease: 10 }),
      actual:
        f.peVs5yPct == null
          ? "DATA GAP — no 5-yr P/E history"
          : `P/E ${f.peVs5yPct > 0 ? "above" : "below"} own 5-yr median by ${Math.abs(f.peVs5yPct).toFixed(0)}% — the price line ${f.peVs5yPct <= 0 ? "at or below the earnings line (the buy zone)" : "in the danger zone above the earnings line"}`,
      threshold: "P/E ≤ own 5-yr median (the app's P/E-vs-history rendering of the chart rule: 'Buy shares when the stock price is at or below the earnings line, and not when the price line diverges into the danger zone above it') [178]",
      note: "'The earnings line on charts. On long-term charts the stock price and the earnings line move in tandem; when the price strays from the earnings line, it comes back. Buy shares when the stock price is at or below the earnings line, and not when the price line diverges into the danger zone above it. There is no quicker way to tell if a large growth stock is overvalued, undervalued, or fairly priced.' Stocks priced above their earnings lines have a regular habit of moving sideways or falling until they are brought back to more reasonable valuations (this item's own execution: when the price strays from the earnings line, it comes back); the market-wide version of the warning is 179.",
      cite: "178",
    },
    {
      id: "179",
      name: "Market-wide P/E warning — paying more than twice for the same earnings",
      pass: (() => {
        if (f.pe == null) return null;
        const sectorMedian = f.sectorMedianPe ?? null;
        return sectorMedian == null ? null : f.pe < 2 * sectorMedian;
      })(),
      soft: (() => {
        if (f.pe == null) return null;
        const sectorMedian = f.sectorMedianPe ?? null;
        return sectorMedian == null ? null : softPass(f.pe, 2 * sectorMedian, { direction: "max" });
      })(),
      actual: (() => {
        if (f.pe == null) return "DATA GAP — P/E unavailable (losses)";
        const sectorMedian = f.sectorMedianPe ?? null;
        if (sectorMedian == null) return "DATA GAP — sector-median P/E unavailable (the market-collective gauge abstains)";
        return `Stock P/E ${f.pe.toFixed(1)}× vs sector-median (the market-collective proxy) ${sectorMedian.toFixed(1)}× — ${f.pe < 2 * sectorMedian ? "paying under twice the collective multiple for the same earnings" : "paying more than TWICE the collective multiple for the same earnings — the doc's warning arithmetic"}`;
      })(),
      threshold: "P/E < 2 × sector-median P/E (app anchor on the doc's own creep arithmetic: the move from about 8 to 16 meant 'investors were paying twice as much for the same earnings — a warning') [179]",
      note: "'Market-wide P/E warning. The market as a whole has a collective P/E — a good indicator of whether stocks at large are overvalued. The creep from about 8 to 16 between 1982 and 1987 meant investors were paying twice as much for the same earnings — a warning. When a few stocks are selling at inflated prices relative to earnings, most stocks usually are. Interest rates have a large effect on P/Es: investors pay more for stocks when rates are low and bonds are less attractive.' The app uses the sector-median P/E as the 'collective' gauge, labelled as the proxy; the 2× line is the doc's own 8-to-16 arithmetic, stated as an app anchor on it.",
      cite: "179",
    },
    {
      id: "181",
      name: "The Dividend Achievers streak — follow the dividend",
      pass: (() => {
        const streak = f.dividendRaiseStreakYears ?? null;
        if (streak === null) return null;
        if (f.dividendYearsTotal < 4) return null;
        return streak >= 5;
      })(),
      soft: (() => {
        const streak = f.dividendRaiseStreakYears ?? null;
        if (streak === null || f.dividendYearsTotal < 4) return null;
        return softPass(streak, 5, { ease: 0.75 });
      })(),
      actual: (() => {
        const streak = f.dividendRaiseStreakYears ?? null;
        if (streak === null) return "DATA GAP — dividend-per-share history unavailable";
        if (f.dividendYearsTotal < 4)
          return `Only ${f.dividendYearsTotal} years on record — too short to judge the raise discipline`;
        return `${streak} consecutive raise${streak === 1 ? "" : "s"} (strictly higher DPS year over year, ending at the latest FY)`;
      })(),
      threshold: "≥ 5 consecutive raises (app floor on the doc's Achiever tiers: 362 companies with 10-year unbroken records of increases, 134 with 20-year) [181]",
      note: "'The Dividend Achievers strategy. The dividend is such an important factor in the success of many stocks that you could hardly go wrong making an entire portfolio of companies that have raised their dividends for 10 or 20 years in a row — buy the Dividend Achievers list and stick with them as long as they stay on it (134 companies with 20-year records; 362 with 10-year records at the time of writing).' The ≥ 5-raise floor is the app's measurable anchor on the 10/20-year tiers, labelled; the broken-streak exit signal (a tradition of raising that mentions discontinuing for paltry savings) is 187's principle.",
      cite: "181",
    },
    {
      id: "183",
      name: "The payout-ratio check — can it pay the dividend in recessions?",
      pass:
        f.dividendYearsTotal === 0 || f.dividendPayoutAvgPct == null
          ? null
          : f.dividendPayoutAvgPct <= 60,
      soft:
        f.dividendYearsTotal === 0 || f.dividendPayoutAvgPct == null
          ? null
          : softPass(f.dividendPayoutAvgPct, 60, { direction: "max" }),
      actual:
        f.dividendYearsTotal === 0
          ? "No dividend on record — the recession-payability test applies to dividend payers"
          : f.dividendPayoutAvgPct == null
            ? "DATA GAP — payout history unavailable"
            : `Average payout ${f.dividendPayoutAvgPct.toFixed(0)}% of earnings (through-the-cycle view: ${f.dividendPayoutAvgPct <= 60 ? "a cushion remains in bad times" : "the dividend is at risk when earnings fall"})`,
      threshold: "Payout ≤ 60% of earnings on the stored average (app anchor — the doc states no percentage: 'a low payout ratio provides a cushion') [183]",
      note: "'The payout-ratio check. Before buying for the dividend, find out whether the company can pay it in recessions and bad times. A company with a 20- or 30-year record of regularly raising the dividend is the best bet; a low payout ratio provides a cushion.' The app measures the through-the-cycle average payout (174 reads the latest year's formula values); the 60% bar is an app anchor, labelled. The crash-cushion mechanism (the yield doubling as the price halves puts a floor under sound payers) is 182's principle.",
      cite: "183",
    },
    {
      id: "215",
      name: "The recession test — proven through the down years",
      pass: (() => {
        if (isTurnaround) return null;
        return f.profitableYearsPct == null ? null : f.profitableYearsPct >= 90;
      })(),
      soft: (() => {
        if (isTurnaround) return null;
        return f.profitableYearsPct == null ? null : softPass(f.profitableYearsPct, 90);
      })(),
      actual: (() => {
        if (isTurnaround)
          return `N/A — classified ${category}; turnarounds are bought in distress (the doc's own category design)`;
        if (f.profitableYearsPct == null) return "DATA GAP — profitable-years record unavailable";
        return `Profitable in ${f.profitableYearsPct.toFixed(0)}% of stored years — ${f.profitableYearsPct >= 90 ? "the record survives its own down years" : "loss years on the record: the recession test is unproven"}`;
      })(),
      threshold: "Profitable in ≥ 90% of stored years (app anchor — the app has no recession calendar; the doc's test is 'A company that increased earnings during a recession has proven itself') [215]",
      note: "'The recession test. A company that increased earnings during a recession has proven itself; prefer a company that has proven it can survive a depressed economy over one that has only thrived in booms. Ask how the company fared in previous recessions before paying a stalwart premium.' The app has no recession-marker series, so the stored profitable-years share is the labelled proxy for surviving the down years; turnarounds abstain by the doc's own design (battered, depressed candidates are the category).",
      cite: "215",
    },
    {
      id: "218",
      name: "The S&L scorecard — E/A ≥ 7.5, nonperformers < 2%, P/E 7–8 (lenders)",
      pass: (() => {
        if (!isLender) return null;
        const eaLeg = f.crarPct == null ? null : f.crarPct >= 7.5;
        const npaLeg: boolean | null = (() => {
          if (f.gnpaPct == null) return null;
          if (f.gnpaPct >= 2) return false;
          if (f.gnpaTrendPp == null) return true;
          return f.gnpaTrendPp <= 0;
        })();
        const peLeg = f.pe == null ? null : f.pe <= 8;
        return andLegs([eaLeg, npaLeg, peLeg]);
      })(),
      actual: (() => {
        if (!isLender)
          return `N/A — ${f.sectorEngineKey} profile; the S&L scorecard applies to lenders (the doc's thrift screen, mapped to banks/NBFCs with labelled proxies)`;
        const parts: string[] = [];
        parts.push(
          f.crarPct == null ? "E/A proxy (CRAR) unavailable" : `E/A proxy CRAR ${f.crarPct.toFixed(1)}% (bar ≥ 7.5)`
        );
        parts.push(
          f.gnpaPct == null
            ? "nonperformer proxy (gross NPA) unavailable"
            : `gross NPA ${f.gnpaPct.toFixed(1)}% (bar < 2${f.gnpaTrendPp == null ? "" : f.gnpaTrendPp <= 0 ? ", falling" : ", RISING"})`
        );
        parts.push(f.pe == null ? "P/E unavailable" : `P/E ${f.pe.toFixed(1)}× (bar ≤ 8 — 'prefer P/Es of 7-8 for 15 percent growers')`);
        return parts.join(" · ");
      })(),
      threshold: "E/A ≥ 7.5 (CRAR as the labelled proxy — risk-weighted, not the doc's unweighted equity-to-assets) · 90-day nonperformers < 2% and falling (gross NPA as the proxy) · P/E ≤ 8 ('prefer P/Es of 7-8 for 15 percent growers') — the doc's S&L screen [218]",
      note: "'The S&L scorecard. Equity-to-assets ratio is the most important number — 5.5-6 is average, below 5 is the danger zone, and before investing require at least 7.5 (an E/A of 12.5 makes a thrift stronger than the strongest money-center bank at 5.17). High-risk real-estate assets (commercial and construction loans) should stay under 5-10 percent of assets — you can compute the ratio yourself by dividing construction and commercial lending by total loans. 90-day nonperforming assets should be under 2 percent of total assets and falling. Real estate owned is less worrisome than nonperformers (the write-down is taken) but must not be rising. Buy below the initial offering price, prefer P/Es of 7-8 for 15 percent growers (versus a market P/E of 23), and prefer sellers below book value with reliable assets.' The app maps E/A to CRAR and 90-day nonperformers to gross NPA, both labelled proxies; the high-risk-asset ratio has no stored construction/commercial split — an honest stated data gap. The long-shot equity-vs-commercial-loans stress test is 219's principle.",
      cite: "218",
    },
    {
      id: "220",
      name: "The book-value drill — equity ≥ 2× debt, goodwill small",
      pass: (() => {
        const latest = f.latest;
        const equityLeg = f.debtToEquity == null ? null : f.debtToEquity <= 0.5;
        const goodwillLeg: boolean | null =
          latest != null && latest.goodwill != null && latest.totalAssets != null
            ? latest.goodwill < 0.5 * latest.totalAssets
            : null;
        return andLegs([equityLeg, goodwillLeg]);
      })(),
      actual: (() => {
        const latest = f.latest;
        const deKnown = f.debtToEquity != null;
        const gwKnown = latest != null && latest.goodwill != null && latest.totalAssets != null;
        if (!deKnown && !gwKnown)
          return "DATA GAP — equity/debt and goodwill inputs unavailable (the book-value drill abstains)";
        const parts: string[] = [];
        parts.push(
          f.debtToEquity == null
            ? "D/E unavailable"
            : `D/E ${f.debtToEquity.toFixed(2)} (${f.debtToEquity <= 0.5 ? "equity ≥ 2× debt" : "equity below 2× debt"})`
        );
        parts.push(
          latest == null || latest.goodwill == null || latest.totalAssets == null
            ? "goodwill share of assets unavailable"
            : `goodwill ${((latest.goodwill / latest.totalAssets) * 100).toFixed(1)}% of total assets`
        );
        return parts.join(" · ");
      })(),
      threshold: "Equity ≥ 2× debt (D/E ≤ 0.5, doc verbatim: 'What you want to see on a balance sheet is at least twice as much equity as debt') AND goodwill < 50% of total assets (app anchor on 'a small fraction is not troublesome') [220]",
      note: "'The book-value drill. When book value is cited, ask whether it is based on a true story: cash is cash, but inventory may be out-of-style miniskirts, and goodwill is only as good as the business it bought. What you want is at least twice as much equity as debt, and check what percentage of assets is goodwill (a small fraction is not troublesome).' The goodwill < half-of-assets leg is an app anchor on 'a small fraction', labelled; the cash-is-cash reliability ranking and the overvalued-assets-plus-heavy-debt treachery live in 175's principle.",
      cite: "220",
    },
    {
      id: "240",
      name: "Sell slow growers — the dividend yield too low to attract",
      pass: !isSlowGrower ? null : derivedYieldPct === null ? null : derivedYieldPct >= 4,
      soft: !isSlowGrower || derivedYieldPct === null ? null : softPass(derivedYieldPct, 4),
      actual: (() => {
        if (!isSlowGrower)
          return `N/A — classified ${category}; the yield test is the slow grower's reason to exist`;
        if (derivedYieldPct === null)
          return "DATA GAP — yield inputs unavailable (derived from payout × earnings yield)";
        return `Dividend yield ${derivedYieldPct.toFixed(2)}% (derived from payout × earnings yield)${derivedYieldPct >= 4 ? " — high enough to attract income buyers" : " — 'even at a lower stock price the dividend yield will not be high enough to attract investors'"}`;
      })(),
      threshold: "Yield ≥ 4% for slow growers (app anchor — the doc's sell signal is directional: a yield 'not high enough to attract investors,' no number stated) [240]",
      note: "'Sell slow growers. The ones worth owning are sold when there has been a 30-50 percent appreciation, or when the fundamentals have deteriorated — even if the stock has declined in price. Warning signs: market share lost for two consecutive years and a new advertising agency hired; no new products and curtailed R&D; two unrelated acquisitions (diworseification) with more planned “at the leading edge of technology”; the balance sheet deteriorated from no debt and millions in cash to the reverse; even at the lower stock price the dividend yield is too low to attract investors.' The 30–50% appreciation exit belongs to the stalwart rotation math (101); the ≥ 4% yield bar here is the app's measurable anchor on the doc's own exit wording, labelled.",
      cite: "240",
    },
    {
      id: "241",
      name: "Sell stalwarts — P/E above the similar-quality group",
      pass: (() => {
        if (!isStalwart) return null;
        if (f.pe == null) return null;
        const groupMedian = f.sectorMedianPe ?? f.peerMedianPe;
        return groupMedian == null ? null : f.pe <= groupMedian;
      })(),
      soft: (() => {
        if (!isStalwart) return null;
        if (f.pe == null) return null;
        const groupMedian = f.sectorMedianPe ?? f.peerMedianPe;
        return groupMedian == null ? null : softPass(f.pe, groupMedian, { direction: "max" });
      })(),
      actual: (() => {
        if (!isStalwart)
          return `N/A — classified ${category}; the similar-quality P/E exit is the stalwart's own`;
        if (f.pe == null) return "DATA GAP — P/E unavailable (losses)";
        const groupMedian = f.sectorMedianPe ?? f.peerMedianPe;
        if (groupMedian == null) return "P/E present but no sector or peer median stored (the similar-quality gauge abstains)";
        return `P/E ${f.pe.toFixed(1)}× vs the similar-quality median ${groupMedian.toFixed(1)}× — ${f.pe <= groupMedian ? "at or below the group: no extended-stalwart exit signal" : "extended vs the group (the doc's case: a P/E of 15 while similar-quality companies sell at 11-12)"}`;
      })(),
      threshold: "Stalwarts: P/E ≤ sector/peer median (the app's 'similar-quality companies in the industry' proxy, labelled) — 'a stalwart selling at a P/E of 15, while similar-quality companies in the industry sell at 11-12, is extended' [241]",
      note: "'Sell stalwarts. Sell when the stock price gets above the earnings line or the P/E strays beyond its normal range. Warning signs: new products have mixed results; the stock's P/E is 15 while similar-quality companies sell at 11-12; no officers or directors have bought shares in the last year; a division contributing 25 percent of earnings is exposed to a slump; the growth rate is slowing and future cost-cutting opportunities are limited.' The sector/peer median is the app's measurable stand-in for 'similar-quality companies in the industry', labelled as such; the earnings-line leg of the same exit is 178's own row.",
      cite: "241",
    },
    {
      id: "242",
      name: "Sell cyclicals — inventory buildup and the inverted-P/E trap",
      pass: (() => {
        if (!isCyclical) return null;
        const inventoryLeg = f.inventoryGrowthExcessPp == null ? null : f.inventoryGrowthExcessPp <= 0;
        const paradoxLeg = f.peVs5yPct == null ? null : f.peVs5yPct > 0;
        return andLegs([inventoryLeg, paradoxLeg]);
      })(),
      actual: (() => {
        if (!isCyclical)
          return `N/A — classified ${category}; the inventory/P/E-cycle sell rules apply to cyclicals`;
        const inventory =
          f.inventoryGrowthExcessPp == null
            ? "inventory buildup unavailable"
            : `inventory growth − sales growth ${f.inventoryGrowthExcessPp.toFixed(0)}pp${f.inventoryGrowthExcessPp > 0 ? " — 'inventories building up' is the sell trigger" : " — no buildup"}`;
        const paradox =
          f.peVs5yPct == null
            ? "no 5-yr P/E history for the cycle reading"
            : `P/E ${f.peVs5yPct > 0 ? "above" : "below"} own 5-yr median by ${Math.abs(f.peVs5yPct).toFixed(0)}% (${f.peVs5yPct > 0 ? "trough earnings — the buy zone per the inverted cyclical P/E" : "the low-P/E trap: 'buying a cyclical after several years of record earnings and when the P/E ratio has hit a low point is a proven method for losing half your money'"}`;
        return `${inventory} · ${paradox}`;
      })(),
      threshold: "Cyclicals: inventory growth ≤ sales growth ('inventories are building up' is a doc sell trigger) AND P/E above the own 5-yr median (trough earnings — the buy zone per the inverted cyclical P/E signal; app proxy, labelled) [242]",
      note: "'Sell cyclicals. Sell toward the end of the cycle — sometimes the vanguard begins selling a year before any sign of decline, and the stock starts falling for no earthly reason. Otherwise sell when something has actually gone wrong: costs rising, plants at full capacity with capacity spending beginning, inventories building up, future commodity prices below spot, new competition, wage pressures in expiring union contracts, final demand slowing, or a doubled capital-spending budget for a fancy new plant.' The second leg renders the inverted cyclical P/E paradox (P/E item 156's exceptions: 'Cyclical stocks invert the reading' — very low cyclical P/Es signal the end of a prosperous interlude, the record-earnings-plus-low-P/E buy is 'a proven method for losing half your money in a short period of time', and a high P/E on a cyclical can be good news; the extraction files the full signal under its short-term section, outside this Long-term slice) — the P/E-vs-own-median reading is the app's labelled proxy for the earnings cycle position.",
      cite: "242",
    },
    {
      id: "243",
      name: "Sell fast growers — the P/E-30 trigger against 15–20% growth",
      pass: (() => {
        if (!isFastGrower) return null;
        if (f.pe == null || growthForVal === null || growthForVal <= 0) return null;
        return !(f.pe >= 30 && growthForVal <= 20);
      })(),
      actual: (() => {
        if (!isFastGrower)
          return `N/A — classified ${category}; the sell triggers apply to fast growers`;
        if (f.pe == null || growthForVal === null || growthForVal <= 0)
          return "DATA GAP — P/E or a positive growth record unavailable";
        const fires = f.pe >= 30 && growthForVal <= 20;
        return fires
          ? `P/E ${f.pe.toFixed(1)}× with ${growthForVal.toFixed(1)}%/yr growth — the trigger fires: 'The stock is selling at a p/e of 30, while the most optimistic projections of earnings growth are 15-20 percent'`
          : `P/E ${f.pe.toFixed(1)}× with ${growthForVal.toFixed(1)}%/yr growth — no trigger (historical CAGR as the app's proxy for the growth projections)`;
      })(),
      threshold: "Fast growers: NOT (P/E ≥ 30 while growth ≤ 20%/yr) — 'The stock is selling at a p/e of 30, while the most optimistic projections of earnings growth are 15-20 percent for the next two years.' [243]",
      note: "'Sell fast growers. The trick is not to lose the potential tenbagger; the main thing to watch for is the end of the second phase of rapid expansion. Definite sell signs: forty analysts giving the stock their highest recommendation, 60 percent institutional ownership, and three national magazines fawning over the CEO; same-store sales down 3 percent in the last quarter; new store results disappointing; two top executives and several key employees leaving for a rival; the stock selling at a P/E of 30 with the most optimistic growth projection at 15-20 percent; a “dog and pony” show in twelve cities in two weeks. The P/E usually gets bigger and bigger as the end nears — selling a growth stock at 40 times earnings, as with Holiday Inn, can be confidently right. All the characteristics of the stock you would avoid are characteristics of the stock you would want to sell.' The historical CAGR stands in for the doc's growth projections, labelled.",
      cite: "243",
    },
  ];

  const measuredIds = new Set(
    checks.map((c) => c.cite).filter((x): x is string => typeof x === "string" && x.length > 0),
  );
  const principles: InvestorPrinciple[] = [
    ...LYNCH_CANON.filter((p) => p.category === "LT" && !measuredIds.has(p.id)),
    ...LYNCH_BOOKS_CANON,
  ];

  const applicable = checks.filter((c) => c.pass !== null).length;
  const passed = checks.filter((c) => c.pass === true).length;
  const dataGap = checks.length - applicable;

  const score = softBandedScore(checks);

  const verdict =
    score === null
      ? "LYNCH VERDICT: INSUFFICIENT DATA"
      : score >= 70
        ? `LYNCH-SOURCED PASS (${score}/100)`
        : score >= 50
          ? `LYNCH MIXED (${score}/100)`
          : `LYNCH FAIL (${score}/100)`;
  const verdictKind: PeterLynchResult["verdictKind"] =
    score === null ? "neutral" : score >= 70 ? "good" : score >= 50 ? "warn" : "bad";

  const why =
    score === null
      ? `Only ${applicable} of ${checks.length} Lynch rules measurable on ${f.yearsCount} year${f.yearsCount === 1 ? "" : "s"} of data — the verdict is withheld rather than guessed.`
      : `${passed} of ${applicable} measurable Lynch rules pass (${dataGap} abstain on data gaps). Classified ${category}. PEG ${peg === null ? "unavailable" : peg.toFixed(2)}; the score renormalises over measurable rules only. ${principles.length} unmeasured canon items — the ${LYNCH_CANON.length}-item Long-term slice of Peter Lynch AI_Structured.json (verbatim sequential ids 60–253 minus the misattributed id 92 removed by the online cross-check; the 59 short-term + 37 swing items are excluded by the strict category whitelist) plus the ${LYNCH_BOOKS_CANON.length}-item two-book canon merge (Peter Lynch LONG TERM INVEST AI.json — One Up on Wall Street 1989 + Beating the Street 1993, crosscheck 2026-12-06) — are shown for reference; wisdom is never scored.`;

  return { investor: "Peter Lynch", score, verdict, verdictKind, checks, principles, applicable, passed, dataGap, category, why };
}
