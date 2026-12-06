import type { CompoundingTest, CompoundingTestCell, CompoundingTestScenario } from "../types";
import type { RuleFacts } from "./facts";

export const EPS_CAGRS = [10, 15, 20] as const;
export const TERMINAL_PES = [15, 20, 25, 30] as const;
export const REVENUE_CAGRS = [10, 15, 20] as const;
const YEARS = 10;

export function buildCompoundingTest(f: RuleFacts): CompoundingTest {
  const price = f.price;
  const eps = f.latest?.eps ?? null;
  const dps = f.latest?.dividendPerShare ?? null;
  const revenue = f.latest?.revenue ?? null;
  const shares = f.latest?.shares ?? null;
  const dividendYieldPct =
    dps !== null && price !== null && price > 0 ? (dps / price) * 100 : null;

  const grid: CompoundingTestCell[] = [];
  for (const g of EPS_CAGRS) {
    for (const pe of TERMINAL_PES) {
      if (eps === null || eps <= 0 || price === null || price <= 0) {
        grid.push({ epsCagrPct: g, terminalPe: pe, futureEps: null, futurePrice: null, priceCagrPct: null, totalReturnX: null });
        continue;
      }
      const futureEps = eps * Math.pow(1 + g / 100, YEARS);
      const futurePrice = futureEps * pe;
      const dividends = dps !== null ? dps * YEARS : 0;
      const finalValue = futurePrice + dividends;
      const totalReturnX = finalValue / price;
      const cagr = (Math.pow(totalReturnX, 1 / YEARS) - 1) * 100;
      grid.push({
        epsCagrPct: g,
        terminalPe: pe,
        futureEps: Math.round(futureEps * 10) / 10,
        futurePrice: Math.round(futurePrice * 10) / 10,
        priceCagrPct: Math.round(cagr * 10) / 10,
        totalReturnX: Math.round(totalReturnX * 100) / 100,
      });
    }
  }

  const revenueScenarios: CompoundingTestScenario[] = REVENUE_CAGRS.map((g) => {
    const futureRevenue = revenue !== null ? revenue * Math.pow(1 + g / 100, YEARS) : null;
    const impliedNetMarginAtEps: Record<string, number | null> = {};
    for (const e of EPS_CAGRS) {
      const key = String(e);
      impliedNetMarginAtEps[key] =
        eps !== null && futureRevenue !== null && shares !== null && shares > 0 && futureRevenue > 0
          ? Math.round(((eps * Math.pow(1 + e / 100, YEARS) * shares) / futureRevenue) * 1000) / 10
          : null;
    }
    return { cagrPct: g, futureRevenue: futureRevenue !== null ? Math.round(futureRevenue) : null, impliedNetMarginAtEps };
  });

  return {
    price,
    eps,
    dividendYieldPct: dividendYieldPct !== null ? Math.round(dividendYieldPct * 10) / 10 : null,
    grid,
    revenueScenarios,
    note:
      "SCENARIO ANALYSIS — NOT A PREDICTION. Each cell is arithmetic: Future EPS = current EPS × (1+g)^10; Future Price = Future EPS × terminal P/E; Total Return also counts dividends received as cash (current DPS held flat, NOT reinvested — the conservative floor). The revenue table ties each EPS path to the net margin it would require at 10%/15%/20% revenue growth: an EPS scenario whose implied margin is absurd for the business model is a scenario you should discard. No cell is a forecast; all are boundaries of the possible.",
  };
}
