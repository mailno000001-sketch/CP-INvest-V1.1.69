import { roundTo } from "./math";
import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export const MARKET_IMPACT_K = 0.1 / (20 * Math.sqrt(0.05));

export const MARKET_IMPACT_DEFAULT_VOL_PCT = 20;

export const MARKET_IMPACT_FLOOR_PCT = 0.1;

export const MARKET_IMPACT_CAP_PCT = 2.0;

export interface MarketImpactInput {

  amountRupees: number;

  price: number | null;

  advShares: number | null;

  volPct?: number | null;
}

export interface MarketImpactReading {

  impactPctPerSide: number;

  participationPct: number;

  provenanceNote: string;
}

export function marketImpactCostPct(input: MarketImpactInput): MarketImpactReading | null {
  if (input == null || typeof input !== "object") return null;
  const amount = Number.isFinite(input.amountRupees) ? input.amountRupees : null;
  const price = input.price != null && Number.isFinite(input.price) ? input.price : null;
  const advShares = input.advShares != null && Number.isFinite(input.advShares) ? input.advShares : null;
  if (amount === null || amount <= 0 || price === null || price <= 0 || advShares === null || advShares <= 0) {
    return null;
  }

  let volPct: number | null;
  let usedDefaultVol = false;
  if (input.volPct == null) {
    volPct = MARKET_IMPACT_DEFAULT_VOL_PCT;
    usedDefaultVol = true;
  } else if (Number.isFinite(input.volPct) && input.volPct > 0) {
    volPct = input.volPct;
  } else {
    return null;
  }

  const advRupees = advShares * price;
  const participation = amount / advRupees;
  if (!Number.isFinite(participation) || participation <= 0) return null;

  const raw = MARKET_IMPACT_K * volPct * Math.sqrt(participation);
  if (!Number.isFinite(raw)) return null;
  const clamped = Math.min(MARKET_IMPACT_CAP_PCT, Math.max(MARKET_IMPACT_FLOOR_PCT, raw));

  const participationPct = roundTo(participation * 100, 2) ?? participation * 100;
  const impactPctPerSide = roundTo(clamped, 2) ?? clamped;
  const advRupeesCr = advRupees / 1e7;
  const note =
    `a ₹${Math.round(amount).toLocaleString("en-IN")} ticket = ${participationPct}% of one day's ₹${(Math.round(advRupeesCr * 100) / 100).toLocaleString("en-IN")} cr ADV ` +
    `at σ ${volPct}%/yr${usedDefaultVol ? " (the documented 20% calibration default — no vol supplied)" : ""} → the Almgren–Chriss square-root law prices ≈${impactPctPerSide}%/side ` +
    `(k × σ × √participation, k = 0.0223607 calibrated so 5% of ADV at 20% vol = today's flat 0.10%/side; ` +
    `floored at 0.10%/side — never cheaper than the flat assumption — capped at 2.00%/side; Wave K3 — the floor is today's flat 0.10%)`;

  return { impactPctPerSide, participationPct, provenanceNote: note };
}

export function marketImpactSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("k-calibration", "k = 0.10 / (20 × √0.05)", "the house floor at 5% ADV, 20% vol", 0.0223607, Math.round(MARKET_IMPACT_K * 1e7) / 1e7, 1e-6));

  const a = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000, volPct: 20 });
  checks.push(c("calibration-point", "k × 20 × √0.05 = 0.10 (the flat house slippage, exactly)", "5% of ADV, σ20", 0.1, a?.impactPctPerSide ?? null, 0.001));
  checks.push(c("calibration-participation", "2.5L ÷ (20000 × 250) = 0.05 → 5%", "5% of ADV", 5, a?.participationPct ?? null, 0.001));

  const b = marketImpactCostPct({ amountRupees: 2000000, price: 400, advShares: 25000, volPct: 25 });
  checks.push(c("b-20pct-25vol", "k × 25 × √0.20 = 0.0223607 × 25 × 0.4472136 = 0.25", "20% of ADV, σ25", 0.25, b?.impactPctPerSide ?? null, 0.001));
  checks.push(c("b-participation", "20L ÷ 1 cr = 20%", "20% of ADV", 20, b?.participationPct ?? null, 0.001));

  const cf = marketImpactCostPct({ amountRupees: 50000, price: 500, advShares: 20000, volPct: 30 });
  checks.push(c("c-floor-engages", "raw 0.0474 < 0.10 → floored to the flat house slippage", "0.5% of ADV, σ30", 0.1, cf?.impactPctPerSide ?? null, 0.001));

  const d = marketImpactCostPct({ amountRupees: 4000000, price: 200, advShares: 20000, volPct: 40 });
  checks.push(c("d-full-day-sweep", "k × 40 × √1 = 0.8944 → 0.89", "100% of ADV, σ40", 0.89, d?.impactPctPerSide ?? null, 0.001));

  const capCase = marketImpactCostPct({ amountRupees: 90000000, price: 1000, advShares: 10000, volPct: 60 });
  checks.push(c("cap-engages", "raw 4.0249 > 2.00 → capped", "900% of ADV, σ60", 2, capCase?.impactPctPerSide ?? null, 0.001));
  checks.push(c("cap-participation", "9 cr ÷ 1 cr = 900% (a ticket bigger than the day itself)", "900% of ADV", 900, capCase?.participationPct ?? null, 0.001));

  const noVol = marketImpactCostPct({ amountRupees: 250000, price: 250, advShares: 20000 });
  checks.push(c("default-vol-20", "absent vol → the 20% calibration default = the explicit-20 reading", "5% of ADV, no vol", 0.1, noVol?.impactPctPerSide ?? null, 0.001));
  checks.push(c("default-vol-named", "the note names the default, never silent", "no vol", 1, noVol != null && noVol.provenanceNote.includes("calibration default") ? 1 : 0, 0.001));

  const qQuad = marketImpactCostPct({ amountRupees: 1000000, price: 250, advShares: 20000, volPct: 20 });
  checks.push(c("sqrt-law-shape", "k × 20 × √0.20 = 0.0223607 × 20 × 0.4472136 = 0.20", "4× ticket: 5% → 20% of ADV, σ20", 0.2, qQuad?.impactPctPerSide ?? null, 0.001));
  checks.push(c("sqrt-law-ratio", "4× ticket → ×√4 = exactly ×2 the impact (the square-root law's signature)", "0.20 ÷ 0.10", 2, a != null && qQuad != null ? qQuad.impactPctPerSide / a.impactPctPerSide : null, 0.001));

  const rr = (r: { impactPctPerSide: number } | null): number | null => (r === null ? null : r.impactPctPerSide);
  checks.push(c("null-no-price", "price null ⇒ null", "no price", null, rr(marketImpactCostPct({ amountRupees: 100000, price: null, advShares: 20000 }))));
  checks.push(c("null-no-adv", "advShares null ⇒ null", "no ADV", null, rr(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: null }))));
  checks.push(c("null-zero-amount", "amount ≤ 0 ⇒ null", "₹0 ticket", null, rr(marketImpactCostPct({ amountRupees: 0, price: 250, advShares: 20000 }))));
  checks.push(c("null-zero-price", "price ≤ 0 ⇒ null", "₹0 price", null, rr(marketImpactCostPct({ amountRupees: 100000, price: 0, advShares: 20000 }))));
  checks.push(c("null-zero-adv", "advShares ≤ 0 ⇒ null", "0 shares ADV", null, rr(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: 0 }))));
  checks.push(c("null-junk-vol", "present-but-junk vol (−5) ⇒ null (never a guessed vol)", "vol −5", null, rr(marketImpactCostPct({ amountRupees: 100000, price: 250, advShares: 20000, volPct: -5 }))));

  checks.push(c("note-provenance", "the note names the law, the calibration and the floor", "any priced ticket", 1, a != null && a.provenanceNote.includes("Wave K3") && a.provenanceNote.includes("square-root law") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
