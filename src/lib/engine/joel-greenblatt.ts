import type { RuleFacts } from "./rules/facts";
import type { InvestorRuleCheck, InvestorPrinciple } from "./peter-lynch";
import { softBandedScore } from "./peter-lynch";
import { GREENBLATT_CANON } from "./masters-canon";

export type { InvestorRuleCheck, InvestorPrinciple };

export interface GreenblattCtx {
  gsec10yPct?: number | null;
}

export const GREENBLATT_MCAP_FLOOR_CR = 100;

export const GREENBLATT_ROC_FLOOR_PCT = 15;

export interface JoelGreenblattResult {
  investor: "Joel Greenblatt";
  score: number | null;
  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
  checks: InvestorRuleCheck[];
  principles: InvestorPrinciple[];
  applicable: number;
  passed: number;
  dataGap: number;
  excluded: boolean;
  earningsYieldPct: number | null;
  returnOnCapitalPct: number | null;
  why: string;
}

function magicFormulaLegs(f: RuleFacts): {
  earningsYieldPct: number | null;
  returnOnCapitalPct: number | null;
  evCr: number | null;
  tangibleCapitalCr: number | null;
  ebitCr: number | null;
} {
  const latest = f.latest;
  const ebitCr = latest ? latest.ebit ?? null : null;
  const evCr = (() => {
    if (f.marketCapCr === null) return null;
    if (!latest) return null;
    const debt = latest.totalDebt ?? null;
    const cash = latest.cash ?? null;
    if (debt === null) return null;
    return f.marketCapCr + debt - (cash ?? 0);
  })();
  const earningsYieldPct = (() => {
    if (ebitCr === null || evCr === null) return null;
    if (evCr <= 0) return null;
    return Math.round((100 * ebitCr) / evCr * 100) / 100;
  })();
  const tangibleCapitalCr = (() => {
    if (!latest) return null;
    const currentAssets = latest.currentAssets ?? null;
    const currentLiabilities = latest.currentLiabilities ?? null;
    const cash = latest.cash ?? 0;
    const fixedAssets = latest.fixedAssets ?? null;
    if (fixedAssets === null || currentAssets === null || currentLiabilities === null) return null;
    const nwc = currentAssets - cash - currentLiabilities;
    return nwc + fixedAssets;
  })();
  const returnOnCapitalPct = (() => {
    if (ebitCr === null || tangibleCapitalCr === null) return null;
    if (tangibleCapitalCr <= 0) return null;
    return Math.round((100 * ebitCr) / tangibleCapitalCr * 100) / 100;
  })();
  return { earningsYieldPct, returnOnCapitalPct, evCr, tangibleCapitalCr, ebitCr };
}

export function joelGreenblattRules(f: RuleFacts, ctx?: GreenblattCtx): JoelGreenblattResult {
  const gsec10yPct =
    typeof ctx?.gsec10yPct === "number" && Number.isFinite(ctx.gsec10yPct) ? ctx.gsec10yPct : null;

  const principles: InvestorPrinciple[] = GREENBLATT_CANON.filter(
    (p) => p.category === "ST" || p.category === "LT",
  ).map((p) => ({ ...p }));

  const excluded = f.financial || f.utilityLike;
  if (excluded) {
    const reason = f.financial
      ? "a financial company (bank/NBFC/insurance — leverage is the business model, so EBIT-based measures do not apply)"
      : "a utility-like company (power/gas — capital-heavy and regulated, so EBIT-based legs do not compare like with like)";
    const verdict = `GREENBLATT VERDICT: EXCLUDED BY THE SCREEN GATES (${reason})`;
    const why =
      `Joel Greenblatt's Magic Formula starts from the screen gates of LT-FORMULA-11: exclude financial and utility companies before ranking — ${reason}. The two formula legs (earnings yield = EBIT ÷ enterprise value [LT-FORMULA-05] and return on capital = EBIT ÷ (net working capital + net fixed assets) [LT-FORMULA-06]) are measured on ordinary operating companies only, so this dossier abstains rather than scoring a business the formula was never built to rank. The 375-item Greenblatt canon (the 366-item Short-term slice — 36 legacy merger-arbitrage/special-situations items ST-RULE-01..19 · ST-FORMULA-01..10 · ST-STRATEGY-01..07 plus the 330-item GB-001..330 three-book extraction: Stock Market Genius 1997 + The Little Book That Beats the Market 2005 + The Big Secret 2011) and the 9-item Magic Formula Long-term slice (LT-FORMULA-05/06/07/08/11 · LT-STRATEGY-01..04) remain displayed verbatim as principles, never scored here; the special-situations signal engines (shortterm-greenblatt-rules.ts + the AI rulebook deep read) carry the ST canon's measurable side.`;
    return {
      investor: "Joel Greenblatt",
      score: null,
      verdict,
      verdictKind: "neutral",
      checks: [],
      principles,
      applicable: 0,
      passed: 0,
      dataGap: 0,
      excluded: true,
      earningsYieldPct: null,
      returnOnCapitalPct: null,
      why,
    };
  }

  const legs = magicFormulaLegs(f);

  const checks: InvestorRuleCheck[] = [
    {
      id: "LT-FORMULA-11",
      name: "Screen gates — the market-cap liquidity floor (financials and utilities already excluded)",
      pass: f.marketCapCr === null ? null : f.marketCapCr > GREENBLATT_MCAP_FLOOR_CR,
      actual:
        f.marketCapCr === null
          ? "DATA GAP — no market capitalisation stored for the liquidity-floor gate"
          : `Market cap ₹${f.marketCapCr.toFixed(0)} Cr — ${f.marketCapCr > GREENBLATT_MCAP_FLOOR_CR ? "ABOVE" : "AT or BELOW"} the ₹${GREENBLATT_MCAP_FLOOR_CR} Cr floor`,
      threshold: `Market capitalisation above a liquidity floor (app anchor: the terminal's ₹${GREENBLATT_MCAP_FLOOR_CR} Cr universe floor shared with the Saurabh Mukherjea twin-filter screen — the book's own example is a $50 million US floor, market-relative, not an India number) — financial and utility companies are excluded outright, not scored [LT-FORMULA-11]`,
      note:
        "'Screen gates: market capitalisation above a liquidity floor (the book's example: about $50 million minimum) — exclude utility companies — exclude financial companies (banks, insurers, investment firms).' The gates run before the ranking so the two formula legs compare like with like. The Indian floor is anchored to the terminal's own ₹100 Cr data-reliability universe floor (the same floor the Mukherjea screen opens with), labelled as an app anchor because the book's floor is market-relative; the financial/utility exclusion is applied verbatim.",
      cite: "LT-FORMULA-11",
    },
    {
      id: "LT-FORMULA-05",
      name: "Earnings yield — EBIT ÷ enterprise value, above the fixed-income hurdle",
      pass: (() => {
        if (legs.earningsYieldPct === null) return null;
        if (gsec10yPct === null) return null;
        return legs.earningsYieldPct > gsec10yPct;
      })(),
      actual: (() => {
        if (legs.earningsYieldPct === null)
          return "DATA GAP — EBIT or enterprise value not computable from the stored statements";
        const hurdle =
          gsec10yPct === null
            ? "the 10-year G-sec yield is unavailable, so the hurdle leg abstains"
            : `10-year G-sec yield ${gsec10yPct.toFixed(2)}%`;
        return `Earnings yield ${legs.earningsYieldPct.toFixed(2)}% (EBIT ₹${(legs.ebitCr ?? 0).toFixed(0)} Cr ÷ EV ₹${(legs.evCr ?? 0).toFixed(0)} Cr) vs ${hurdle}`;
      })(),
      threshold: `Earnings yield = EBIT ÷ (market cap + total debt − cash), and the fixed-income hurdle: attractive only above the 10-year government bond yield (the book's writing-time benchmark ≈ 6%) [LT-FORMULA-05 + LT-FORMULA-07]`,
      note:
        "'Earnings yield = EBIT / (market cap + total interest-bearing debt - cash and equivalents)' — the measure is indifferent to capital structure and tax rates. LT-FORMULA-07's hurdle: 'if the average earnings yield of the selected companies is below the 10-year government bond yield, stocks are expensive' — the terminal passes the live India 10-year G-sec yield through, so the hurdle is the prevailing rate, never a stale 6%. The hurdle is a market-level sanity check on the screen's output, not a market-timing signal.",
      cite: "LT-FORMULA-05",
    },
    {
      id: "LT-FORMULA-06",
      name: "Return on capital — EBIT ÷ (net working capital + net fixed assets)",
      pass: (() => {
        if (legs.returnOnCapitalPct === null) return null;
        return legs.returnOnCapitalPct >= GREENBLATT_ROC_FLOOR_PCT;
      })(),
      actual:
        legs.returnOnCapitalPct === null
          ? "DATA GAP — EBIT or the tangible capital base not computable from the stored statements"
          : `Return on capital ${legs.returnOnCapitalPct.toFixed(2)}% (EBIT ₹${(legs.ebitCr ?? 0).toFixed(0)} Cr ÷ tangible capital ₹${(legs.tangibleCapitalCr ?? 0).toFixed(0)} Cr) vs the ${GREENBLATT_ROC_FLOOR_PCT}% floor`,
      threshold: `Return on capital = EBIT ÷ (net working capital + net fixed assets) ≥ ${GREENBLATT_ROC_FLOOR_PCT}% (app anchor on the India cost of capital — the book itself ranks relatively and sets no absolute bar) [LT-FORMULA-06]`,
      note:
        "'Return on capital = EBIT / (net working capital + net fixed assets), where net working capital = current assets excluding cash and short-term investments minus current liabilities excluding short-term interest-bearing debt, and net fixed assets = fixed assets net of depreciation.' PROXY, labelled: the stored statements do not split short-term interest-bearing debt out of current liabilities, so the terminal subtracts all current liabilities — the capital base can read slightly small and the ROC slightly high; stated, never hidden. The ≥15% bar is the terminal's India cost-of-capital anchor (the same ~15% hurdle the Mukherjea value-creation test uses), because Greenblatt's own screen ranks companies against each other rather than against an absolute number.",
      cite: "LT-FORMULA-06",
    },
    {
      id: "LT-FORMULA-08",
      name: "The combined rank — cheap AND good on both legs at once",
      pass: null,
      actual: "",
      threshold: "",
      note: "",
    },
  ];

  const eyCheck = checks[1];
  const rocCheck = checks[2];
  const combined = checks[3];
  if (eyCheck && rocCheck && combined) {
    const bothMeasurable = eyCheck.pass !== null && rocCheck.pass !== null;
    combined.pass = bothMeasurable ? (eyCheck.pass === true && rocCheck.pass === true) : null;
    combined.actual =
      !bothMeasurable
        ? "DATA GAP — at least one formula leg unmeasured, so the cheap-AND-good read abstains (a one-legged rank is never a rank)"
        : `Earnings yield ${eyCheck.pass === null ? "unmeasured" : eyCheck.pass ? "PASS" : "FAIL"} + return on capital ${rocCheck.pass === null ? "unmeasured" : rocCheck.pass ? "PASS" : "FAIL"} → ${combined.pass ? "cheap AND good" : "at least one leg fails the single-stock read"}`;
    combined.threshold =
      "Rank every eligible company separately by earnings yield and by return on capital, then combine the two ranks; the single-stock analogue demands both legs pass — buying only the highest earnings yield catches bad businesses, buying only the highest return on capital catches expensive ones [LT-FORMULA-08]";
    combined.note =
      "'Combined rank = rank(earnings yield) + rank(return on capital); select the lowest combined-rank scores, roughly 20 to 30 companies.' The book's rank runs across the whole screened universe; this dossier-level check is the single-stock analogue — both legs must pass at once — and the terminal's screener views carry the cross-sectional side. The basket's diversification law (20–30 positions) rides LT-STRATEGY-01 as a displayed principle: the edge is statistical across the basket, not per stock.";
    combined.cite = "LT-FORMULA-08";
  }

  const applicable = checks.filter((c) => c.pass !== null).length;
  const passed = checks.filter((c) => c.pass === true).length;
  const dataGap = checks.length - applicable;

  const score = softBandedScore(checks, { minApplicable: 3 });

  const verdict =
    score === null
      ? "GREENBLATT VERDICT: INSUFFICIENT DATA (the Magic Formula legs abstain — never guessed)"
      : score >= 75
        ? `MAGIC FORMULA BUY ZONE (${score}/100)`
        : score >= 55
          ? `MAGIC FORMULA WATCHLIST (${score}/100)`
          : `OUTSIDE THE MAGIC FORMULA (${score}/100)`;
  const verdictKind: JoelGreenblattResult["verdictKind"] =
    score === null ? "neutral" : score >= 75 ? "good" : score >= 55 ? "warn" : "bad";

  const eyHurdleText =
    legs.earningsYieldPct === null
      ? "the earnings-yield leg abstained (EBIT or EV not computable)"
      : gsec10yPct === null
        ? `earnings yield ${legs.earningsYieldPct.toFixed(2)}% measured but the hurdle abstained (no live 10-year G-sec yield)`
        : `earnings yield ${legs.earningsYieldPct.toFixed(2)}% vs the live 10-year G-sec ${gsec10yPct.toFixed(2)}%`;
  const rocText =
    legs.returnOnCapitalPct === null
      ? "the return-on-capital leg abstained (tangible capital base not computable) vs the 15% India cost-of-capital anchor"
      : `return on capital ${legs.returnOnCapitalPct.toFixed(2)}% vs the ${GREENBLATT_ROC_FLOOR_PCT}% India cost-of-capital anchor`;

  const why =
    `${passed} of ${applicable} measurable Magic Formula legs pass (${dataGap} abstain on data gaps). ${eyHurdleText}; ${rocText}. The screen gates (LT-FORMULA-11) keep financial and utility companies out of the ranking entirely — the financial/utility exclusion is applied before any leg is measured. The formula legs are the book's own math on the terminal's stored statements: EV = market cap + total debt − cash (the terminal's own EV definition) and tangible capital = net working capital + net fixed assets (labelled proxy: short-term interest-bearing debt is not split out of current liabilities, so the capital base can read slightly small). ${applicable} measured rows + the whole ${principles.length}-item Greenblatt canon displayed verbatim (the 366-item Short-term slice — ST-RULE-01..19 · ST-FORMULA-01..10 · ST-STRATEGY-01..07 plus the 330-item GB-001..330 three-book extraction from Stock Market Genius + The Little Book That Beats the Market + The Big Secret — and the 9-item Magic Formula Long-term slice LT-FORMULA-05/06/07/08/11 · LT-STRATEGY-01..04) — the portfolio-execution rules (20–30 stocks, the yearly rebalance with the tax split, the 5–10-year horizon, the discipline premium) ride as principles, never scored per stock; the ST canon's measurable side runs in the special-situations signal engines (shortterm-greenblatt-rules.ts + the shortterm AI rulebook deep read).`;

  return {
    investor: "Joel Greenblatt",
    score,
    verdict,
    verdictKind,
    checks,
    principles,
    applicable,
    passed,
    dataGap,
    excluded: false,
    earningsYieldPct: legs.earningsYieldPct,
    returnOnCapitalPct: legs.returnOnCapitalPct,
    why,
  };
}
