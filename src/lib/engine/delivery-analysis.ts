export type DeliveryVerdict = "ACCUMULATION-LEANING" | "DISTRIBUTION-LEANING" | "NEUTRAL" | "FROTH";

export interface DeliveryReading {

  deliveryPct: number | null;

  percentilePct: number | null;
  verdict: DeliveryVerdict | null;
  note: string;
}

export function deliveryReading(input: {
  latestPct: number | null;
  history: readonly (number | null)[];
  priceChangePct: number | null;
}): DeliveryReading {
  const { latestPct, priceChangePct } = input;
  if (latestPct === null || !Number.isFinite(latestPct) || latestPct < 0 || latestPct > 100) {
    return { deliveryPct: null, percentilePct: null, verdict: null, note: "no stored delivery leg for this day — the reading abstains (NSE leaves the column blank for some series)" };
  }
  const hist = input.history.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100);
  if (hist.length < 10) {
    return {
      deliveryPct: latestPct,
      percentilePct: null,
      verdict: null,
      note: `${latestPct.toFixed(1)}% delivered, but only ${hist.length} stored observations (needs ≥ 10 for an honest percentile) — the verdict stays unsaid`,
    };
  }
  const below = hist.filter((v) => v < latestPct).length;
  const percentilePct = Math.round((below / hist.length) * 1000) / 10;
  const rising = priceChangePct !== null ? priceChangePct > 0 : null;
  let verdict: DeliveryVerdict;
  let note: string;
  if (percentilePct <= 10 && rising === true) {
    verdict = "FROTH";
    note = `delivery ${latestPct.toFixed(1)}% sits in the bottom decile of this scrip's own history while price rose — intraday churn, few took delivery`;
  } else if (percentilePct >= 75 && rising === true) {
    verdict = "ACCUMULATION-LEANING";
    note = `delivery ${latestPct.toFixed(1)}% in the top quartile of its own history while price rose — buyers took delivery`;
  } else if (percentilePct >= 75 && rising === false) {
    verdict = "DISTRIBUTION-LEANING";
    note = `delivery ${latestPct.toFixed(1)}% in the top quartile of its own history while price FELL — sellers delivered into the bid`;
  } else if (percentilePct >= 75 && rising === null) {
    verdict = "NEUTRAL";
    note = `delivery ${latestPct.toFixed(1)}% in the TOP QUARTILE of its own history, but the day's price direction is unknown — the direction-qualified verdict stays unsaid`;
  } else if (percentilePct <= 10 && rising === null) {
    verdict = "NEUTRAL";
    note = `delivery ${latestPct.toFixed(1)}% in the BOTTOM DECILE of its own history, but the day's price direction is unknown — the direction-qualified verdict stays unsaid`;
  } else {
    verdict = "NEUTRAL";
    note = `delivery ${latestPct.toFixed(1)}% at the ${percentilePct.toFixed(0)}th percentile of its own history${rising === null ? "" : rising ? " on a rising day" : " on a falling day"} — no extreme`;
  }
  return { deliveryPct: latestPct, percentilePct, verdict, note };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function deliverySelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const hist = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

  const r40 = deliveryReading({ latestPct: 40, history: hist, priceChangePct: 1.2 });
  checks.push(c("pct-30th", "share of own history strictly below", "40 in [10..100]", 30, r40.percentilePct, 0.001));
  checks.push(c("verdict-neutral-30th", "30th pct is no extreme", "rising day", 1, r40.verdict === "NEUTRAL" ? 1 : 0, 0.001));

  const r85 = deliveryReading({ latestPct: 85, history: hist, priceChangePct: 2.0 });
  checks.push(c("pct-80th", "same", "85 in [10..100]", 80, r85.percentilePct, 0.001));
  checks.push(c("verdict-accumulation", "≥ 75th pct + rising", "85th pct, +2%", 1, r85.verdict === "ACCUMULATION-LEANING" ? 1 : 0, 0.001));

  const r90f = deliveryReading({ latestPct: 90, history: hist, priceChangePct: -1.5 });
  checks.push(c("verdict-distribution", "≥ 75th pct + falling", "80th pct, −1.5%", 1, r90f.verdict === "DISTRIBUTION-LEANING" ? 1 : 0, 0.001));

  const r10 = deliveryReading({ latestPct: 10, history: hist, priceChangePct: 0.8 });
  checks.push(c("verdict-froth", "≤ 10th pct + rising", "0th pct, +0.8%", 1, r10.verdict === "FROTH" ? 1 : 0, 0.001));

  const rNoDir = deliveryReading({ latestPct: 80, history: hist, priceChangePct: null });
  checks.push(c("no-direction-honest", "percentile-only when price sign unknown", "80th pct, no direction", 1, rNoDir.verdict === "NEUTRAL" && rNoDir.note.includes("no extreme") ? 1 : 0, 0.001));

  const rThin = deliveryReading({ latestPct: 50, history: [10, 20, 30], priceChangePct: 1 });
  checks.push(c("thin-null", "< 10 obs ⇒ percentile null", "3 observations", null, rThin.percentilePct));
  checks.push(c("thin-note-counts", "the note names the count", "3 observations", 1, rThin.note.includes("3 stored") ? 1 : 0, 0.001));

  checks.push(c("blank-null", "latest null ⇒ everything null", "NSE blank", null, deliveryReading({ latestPct: null, history: hist, priceChangePct: 1 }).deliveryPct));

  const rJunk = deliveryReading({ latestPct: 50, history: [...hist, -5, 150, Number.NaN], priceChangePct: 0 });
  checks.push(c("junk-dropped", "history outside [0,100] dropped", "10 valid of 13", 50, rJunk.deliveryPct, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
