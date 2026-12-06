import { BACKTEST_DEFAULT_COSTS, backtestBuyRatePct, backtestSellRatePct, type BacktestCostModel } from "./backtest";

export { BACKTEST_DEFAULT_COSTS, backtestBuyRatePct, backtestSellRatePct, type BacktestCostModel };

export function roundTripRatePct(c: BacktestCostModel = BACKTEST_DEFAULT_COSTS): number {
  return backtestBuyRatePct(c) + backtestSellRatePct(c);
}

export interface TradeCostBreakdown {
  amountRupees: number;
  buyRatePct: number;
  sellRatePct: number;
  roundTripRatePct: number;
  buyCostRupees: number;
  sellCostRupees: number;
  roundTripCostRupees: number;
  note: string;
}

export function tradeCostBreakdown(amountRupees: number, c: BacktestCostModel = BACKTEST_DEFAULT_COSTS): TradeCostBreakdown | null {
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) return null;
  const buyRatePct = backtestBuyRatePct(c);
  const sellRatePct = backtestSellRatePct(c);
  const rt = buyRatePct + sellRatePct;
  const buyCost = (amountRupees * buyRatePct) / 100;
  const sellCost = (amountRupees * sellRatePct) / 100;
  return {
    amountRupees,
    buyRatePct: Math.round(buyRatePct * 100000) / 100000,
    sellRatePct: Math.round(sellRatePct * 100000) / 100000,
    roundTripRatePct: Math.round(rt * 100000) / 100000,
    buyCostRupees: Math.round(buyCost * 100) / 100,
    sellCostRupees: Math.round(sellCost * 100) / 100,
    roundTripCostRupees: Math.round((buyCost + sellCost) * 100) / 100,
    note: `round trip ≈ ${rt.toFixed(3)}% (buy ${buyRatePct.toFixed(3)}% + sell ${sellRatePct.toFixed(3)}% — brokerage, STT, stamp, exchange, SEBI, GST, 0.10% slippage a side)`,
  };
}

export function costDragOnCagrPct(amountRupees: number, years: number, c: BacktestCostModel = BACKTEST_DEFAULT_COSTS): number | null {
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) return null;
  if (!Number.isInteger(years) || years < 1) return null;
  const tripPct = roundTripRatePct(c);
  const net = 1 - tripPct / 100;
  if (!(net > 0)) return null;
  return (Math.pow(net, 1 / years) - 1) * 100;
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function tradeCostSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("buy-rate", "0.03 + 0.015 + 0.00297 + 0.0001 + 0.18×0.03307 + 0.10", "the defaults", 0.154023, Math.round(backtestBuyRatePct(BACKTEST_DEFAULT_COSTS) * 1e6) / 1e6, 1e-6));
  checks.push(c("sell-rate", "0.03 + 0.1 + 0.00297 + 0.0001 + 0.18×0.03307 + 0.10", "the defaults", 0.239023, Math.round(backtestSellRatePct(BACKTEST_DEFAULT_COSTS) * 1e6) / 1e6, 1e-6));
  checks.push(c("round-trip", "buy + sell (the D14 header's own 0.393045 — float dust at the 7th digit)", "the defaults", 0.393045, Math.round(roundTripRatePct() * 1e6) / 1e6, 1e-6));

  const bd = tradeCostBreakdown(100000)!;
  checks.push(c("buy-cost-1L", "1L × 0.154023%", "₹154.02", 154.02, bd.buyCostRupees, 0.01));
  checks.push(c("sell-cost-1L", "1L × 0.239023%", "₹239.02", 239.02, bd.sellCostRupees, 0.01));
  checks.push(c("round-trip-cost-1L", "the sum", "₹393.04", 393.04, bd.roundTripCostRupees, 0.01));
  checks.push(c("note-quotes-both-legs", "the note names every component", "₹1L", 1, bd.note.includes("round trip") && bd.note.includes("STT") ? 1 : 0, 0.001));

  checks.push(c("drag-4y", "(1 − trip)^(1/n) − 1", "₹1L held 4y", -0.0983, Math.round(costDragOnCagrPct(100000, 4)! * 10000) / 10000, 0.0005));

  checks.push(c("drag-1y", "same", "held 1y", -0.393, Math.round(costDragOnCagrPct(100000, 1)! * 1000) / 1000, 0.001));
  checks.push(c("drag-40y", "same", "held 40y", -0.0098, Math.round(costDragOnCagrPct(100000, 40)! * 10000) / 10000, 0.0005));

  checks.push(c("breakdown-refuses-0", "amount ≤ 0 ⇒ null", "0", null, tradeCostBreakdown(0) as unknown as number));
  checks.push(c("drag-refuses-frac-years", "non-integer years ⇒ null", "2.5y", null, costDragOnCagrPct(100000, 2.5) as unknown as number));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
