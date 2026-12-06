export function lumpsumFV(principal: number, annualRatePct: number, years: number): number | null {
  if (!Number.isFinite(principal) || !Number.isFinite(annualRatePct) || !Number.isFinite(years)) return null;
  if (principal <= 0 || annualRatePct <= -100 || years < 0) return null;
  return principal * Math.pow(1 + annualRatePct / 100, years);
}

export function sipInvested(monthly: number, years: number): number | null {
  if (!Number.isFinite(monthly) || !Number.isFinite(years)) return null;
  if (monthly <= 0 || years <= 0) return null;
  return monthly * 12 * years;
}

export function fixedRiskPosition(
  capital: number,
  riskPctPerTrade: number,
  entry: number,
  direction: "long" | "short",
  stop: number
): { shares: number; amount: number; riskAmount: number } | null {
  if (
    !Number.isFinite(capital) ||
    !Number.isFinite(riskPctPerTrade) ||
    !Number.isFinite(entry) ||
    !Number.isFinite(stop)
  ) {
    return null;
  }
  if (capital <= 0 || entry <= 0 || stop <= 0) return null;
  if (riskPctPerTrade <= 0 || riskPctPerTrade > 100) return null;
  if (direction === "long" && stop >= entry) return null;
  if (direction === "short" && stop <= entry) return null;

  const perShareRisk = direction === "long" ? entry - stop : stop - entry;
  const intendedRisk = capital * (riskPctPerTrade / 100);

  let shares = Math.floor(intendedRisk / perShareRisk);
  if (shares * entry > capital) {

    shares = Math.floor(capital / entry);
  }
  const amount = shares * entry;
  const riskAmount = shares * perShareRisk;
  return { shares, amount, riskAmount };
}
