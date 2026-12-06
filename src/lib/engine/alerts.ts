export interface AlertInput {
  ticker: string;
  name: string;
  price: number | null;
  week52Low: number | null;
  week52High: number | null;
  changePct30d: number | null;
  iiScore: number | null;
  megaOrderWinPctOfMcap: number | null;

  iiScorePrev?: number | null;

  staleQuoteNote?: string | null;
}

export type AlertSeverity = "INFO" | "WATCH" | "URGENT";

export interface AlertItem {
  key: string;
  ticker: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
}

const NEAR_52W_LOW_PCT = 5;
const AT_52W_HIGH_PCT = 95;
export const MEGA_ORDER_ALERT_PCT = 20;
const SCORE_DROP_PTS = 5;
const DRAWDOWN_30D_PCT = -25;

export const ALERT_QUOTE_STALE_DAYS = 4;

const SEVERITY_ORDER: Record<AlertSeverity, number> = { URGENT: 0, WATCH: 1, INFO: 2 };

export function evaluateAlerts(inputs: AlertInput[], _nowMs: number): AlertItem[] {
  const out: AlertItem[] = [];
  for (const d of inputs) {
    if (!d || !d.ticker) continue;

    if (d.megaOrderWinPctOfMcap != null && d.megaOrderWinPctOfMcap >= MEGA_ORDER_ALERT_PCT) {
      out.push({
        key: `mega-order:${d.ticker}`,
        ticker: d.ticker,
        severity: "URGENT",
        title: `MEGA order win — ${d.megaOrderWinPctOfMcap.toFixed(1)}% of market cap`,
        detail:
          `${d.name} landed an order win worth ${d.megaOrderWinPctOfMcap.toFixed(1)}% of its market cap within the last 7 days. ` +
          "Size-of-the-prize territory — open the Order Tracker's IMPACT analysis for the before/after picture and Bear/Base/Bull execution scenarios.",
      });
    }

    if (
      d.price != null && d.week52Low != null && d.week52Low > 0 &&
      d.price >= d.week52Low &&
      d.price <= d.week52Low * (1 + NEAR_52W_LOW_PCT / 100)
    ) {
      const above = ((d.price - d.week52Low) / d.week52Low) * 100;
      out.push({
        key: `52w-low:${d.ticker}`,
        ticker: d.ticker,
        severity: "WATCH",
        title: `Near 52-week low (${above.toFixed(1)}% above it)`,
        detail:
          `${d.name} trades at ₹${d.price.toFixed(2)} vs its 52-week low of ₹${d.week52Low.toFixed(2)} — within ${NEAR_52W_LOW_PCT}%. ` +
          "Check WHY it is here: business deterioration, sector de-rating, or market noise? The red-flag engine and the dossier's risk notes are the next stop." +
          (d.staleQuoteNote != null ? ` ${d.staleQuoteNote}` : ""),
      });
    }

    if (
      d.iiScore != null && d.iiScorePrev != null &&
      d.iiScorePrev - d.iiScore >= SCORE_DROP_PTS
    ) {
      out.push({
        key: `ii-drop:${d.ticker}`,
        ticker: d.ticker,
        severity: "WATCH",
        title: `Defensive Strength score fell ${Math.round(d.iiScorePrev - d.iiScore)} pts`,
        detail:
          `${d.name}: II Score ${Math.round(d.iiScorePrev)} → ${Math.round(d.iiScore)} since the previous daily snapshot. ` +
          "A drop this size usually means a fundamental input moved (margins, leverage, growth or valuation re-rating) — open the dossier to see which component degraded.",
      });
    }

    if (d.changePct30d != null && d.changePct30d <= DRAWDOWN_30D_PCT) {
      out.push({
        key: `drawdown-30d:${d.ticker}`,
        ticker: d.ticker,
        severity: "WATCH",
        title: `30-day drawdown ${d.changePct30d.toFixed(1)}%`,
        detail:
          `${d.name} is down ${Math.abs(d.changePct30d).toFixed(1)}% over 30 days. ` +
          "Compare against the sector and the 52-week band — a company-specific fall with no news deserves a red-flag check." +
          (d.staleQuoteNote != null ? ` ${d.staleQuoteNote}` : ""),
      });
    }

    if (
      d.price != null && d.week52High != null && d.week52High > 0 &&
      d.price >= d.week52High * (AT_52W_HIGH_PCT / 100) &&
      d.price <= d.week52High * 1.05
    ) {
      const below = ((d.week52High - d.price) / d.week52High) * 100;
      out.push({
        key: `52w-high:${d.ticker}`,
        ticker: d.ticker,
        severity: "INFO",
        title: `At 52-week high (${below.toFixed(1)}% below it)`,
        detail:
          `${d.name} trades at ₹${d.price.toFixed(2)} vs its 52-week high of ₹${d.week52High.toFixed(2)}. ` +
          "Momentum context — highs are not sells; check whether earnings growth is keeping pace with the price (the compounder engine's valuation history)." +
          (d.staleQuoteNote != null ? ` ${d.staleQuoteNote}` : ""),
      });
    }
  }

  out.sort((a, b) => {
    const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    return s !== 0 ? s : a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
  });
  return out;
}

export function countBySeverity(alerts: AlertItem[]): Record<AlertSeverity, number> {
  const out: Record<AlertSeverity, number> = { INFO: 0, WATCH: 0, URGENT: 0 };
  for (const a of alerts) out[a.severity]++;
  return out;
}
