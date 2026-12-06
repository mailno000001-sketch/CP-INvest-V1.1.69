export interface ConstitutionRules {
  maxPositionPct?: number | null;
  maxSectorPct?: number | null;
  cashFloorPct?: number | null;
  drawdownLadder?: Array<{ atPct: number; trimToExposurePct: number }> | null;
}

export interface PortfolioStateInput {
  positions: Array<{ ticker: string; sector: string | null; valueRupees: number | null }>;
  cashRupees: number;

  currentDdPct: number | null;
}

export interface GuardrailWarning {
  kind: "MAX_POSITION" | "MAX_SECTOR" | "CASH_FLOOR" | "DRAWDOWN_RUNG";
  severity: "BREACH" | "NEAR";
  message: string;
}

export interface GuardrailReadout {
  warnings: GuardrailWarning[];
  evaluatedRules: string[];
  note: string;
}

export const NEAR_BREACH_PP = 2;

export function evaluateConstitution(rules: ConstitutionRules, state: PortfolioStateInput): GuardrailReadout {
  const warnings: GuardrailWarning[] = [];
  const evaluated: string[] = [];
  const valued = state.positions.filter((p) => p.valueRupees !== null && (p.valueRupees as number) > 0);
  const total = valued.reduce((s, p) => s + (p.valueRupees as number), 0) + Math.max(0, state.cashRupees);

  if (typeof rules.maxPositionPct === "number" && Number.isFinite(rules.maxPositionPct) && rules.maxPositionPct > 0) {
    evaluated.push(`max position ${rules.maxPositionPct}%`);
    if (total > 0) {
      for (const p of valued) {
        const pct = ((p.valueRupees as number) / total) * 100;
        if (pct > rules.maxPositionPct) {
          warnings.push({
            kind: "MAX_POSITION",
            severity: "BREACH",
            message: `${p.ticker} is ${pct.toFixed(1)}% of the portfolio — the constitution's ceiling is ${rules.maxPositionPct}%.`,
          });
        } else if (pct > rules.maxPositionPct - NEAR_BREACH_PP) {
          warnings.push({
            kind: "MAX_POSITION",
            severity: "NEAR",
            message: `${p.ticker} is ${pct.toFixed(1)}% — within ${NEAR_BREACH_PP}pp of the ${rules.maxPositionPct}% ceiling.`,
          });
        }
      }
    }
  }

  if (typeof rules.maxSectorPct === "number" && Number.isFinite(rules.maxSectorPct) && rules.maxSectorPct > 0) {
    evaluated.push(`max sector ${rules.maxSectorPct}%`);
    if (total > 0) {
      const bySector = new Map<string, number>();
      for (const p of valued) {
        const key = p.sector ?? "Unclassified";
        bySector.set(key, (bySector.get(key) ?? 0) + (p.valueRupees as number));
      }
      for (const [sector, value] of bySector) {
        const pct = (value / total) * 100;
        if (pct > rules.maxSectorPct) {
          warnings.push({
            kind: "MAX_SECTOR",
            severity: "BREACH",
            message: `Sector ${sector} is ${pct.toFixed(1)}% of the portfolio — the constitution's ceiling is ${rules.maxSectorPct}%.`,
          });
        } else if (pct > rules.maxSectorPct - NEAR_BREACH_PP) {
          warnings.push({
            kind: "MAX_SECTOR",
            severity: "NEAR",
            message: `Sector ${sector} is ${pct.toFixed(1)}% — within ${NEAR_BREACH_PP}pp of the ${rules.maxSectorPct}% ceiling.`,
          });
        }
      }
    }
  }

  if (typeof rules.cashFloorPct === "number" && Number.isFinite(rules.cashFloorPct) && rules.cashFloorPct >= 0) {
    evaluated.push(`cash floor ${rules.cashFloorPct}%`);
    if (total > 0) {
      const cashPct = (Math.max(0, state.cashRupees) / total) * 100;
      if (cashPct < rules.cashFloorPct) {
        warnings.push({
          kind: "CASH_FLOOR",
          severity: "BREACH",
          message: `Cash is ${cashPct.toFixed(1)}% — below the constitution's ${rules.cashFloorPct}% floor.`,
        });
      } else if (cashPct < rules.cashFloorPct + NEAR_BREACH_PP) {
        warnings.push({
          kind: "CASH_FLOOR",
          severity: "NEAR",
          message: `Cash is ${cashPct.toFixed(1)}% — within ${NEAR_BREACH_PP}pp of the ${rules.cashFloorPct}% floor.`,
        });
      }
    }
  }

  if (Array.isArray(rules.drawdownLadder) && rules.drawdownLadder.length > 0 && state.currentDdPct !== null) {
    evaluated.push(`drawdown ladder (${rules.drawdownLadder.length} rungs)`);

    const triggered = rules.drawdownLadder.filter((r) => state.currentDdPct !== null && state.currentDdPct <= r.atPct);
    if (triggered.length > 0) {
      const deepest = triggered.reduce((a, b) => (a.atPct < b.atPct ? a : b));
      warnings.push({
        kind: "DRAWDOWN_RUNG",
        severity: "BREACH",
        message: `The portfolio is ${Math.abs(state.currentDdPct!).toFixed(1)}% down from its peak — the constitution's ${deepest.atPct}% rung prescribes trimming exposure to ${deepest.trimToExposurePct}%. VISIBILITY-ONLY: nothing trims automatically; the constitution is yours to execute.`,
      });
    }
  }

  return {
    warnings,
    evaluatedRules: evaluated,
    note: warnings.length === 0
      ? "All constitution guardrails hold — no warnings."
      : `${warnings.filter((w) => w.severity === "BREACH").length} breach(es), ${warnings.filter((w) => w.severity === "NEAR").length} near-miss(es). VISIBILITY-ONLY: the constitution is the owner's document — nothing is ever auto-trimmed, auto-sold or auto-rebalanced.`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function constitutionSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const rules: ConstitutionRules = {
    maxPositionPct: 10,
    maxSectorPct: 25,
    cashFloorPct: 5,
    drawdownLadder: [
      { atPct: -10, trimToExposurePct: 80 },
      { atPct: -20, trimToExposurePct: 50 },
    ],
  };
  const state: PortfolioStateInput = {
    positions: [
      { ticker: "BIG", sector: "IT", valueRupees: 15000 },
      { ticker: "SMALL", sector: "IT", valueRupees: 3000 },
      { ticker: "OTHER", sector: "FMCG", valueRupees: 7000 },
    ],
    cashRupees: 5000,
    currentDdPct: null,
  };

  const read = evaluateConstitution(rules, state);
  checks.push(c("big-position-breach", "50% > 10%", "BIG ₹15k of ₹30k", 1, read.warnings.some((w) => w.kind === "MAX_POSITION" && w.severity === "BREACH" && w.message.includes("BIG")) ? 1 : 0, 0.001));
  checks.push(c("it-sector-breach", "IT 18k/30k = 60% > 25%", "two IT names", 1, read.warnings.some((w) => w.kind === "MAX_SECTOR" && w.severity === "BREACH" && w.message.includes("IT")) ? 1 : 0, 0.001));
  checks.push(c("cash-ok", "16.7% > 5% floor — no CASH_FLOOR warning", "₹5k cash", 1, read.warnings.some((w) => w.kind === "CASH_FLOOR") ? 0 : 1, 0.001));
  checks.push(c("rules-listed", "3 rules evaluated (the drawdown ladder waits for a measured DD)", "null DD", 3, read.evaluatedRules.length, 0.001));
  checks.push(c("note-counts", "the note counts breaches + nears — BIG+OTHER+IT breach, SMALL+FMCG near", "3 breaches", 1, read.note.includes("3 breach") ? 1 : 0, 0.001));

  const near = evaluateConstitution(rules, {
    positions: [{ ticker: "NEARLY", sector: "Misc", valueRupees: 850 }],
    cashRupees: 9150,
    currentDdPct: null,
  });
  checks.push(c("near-band", "8.5% is within 2pp of 10%", "NEARLY", 1, near.warnings.some((w) => w.severity === "NEAR" && w.message.includes("NEARLY")) ? 1 : 0, 0.001));

  const dd = evaluateConstitution(rules, { positions: [], cashRupees: 1000, currentDdPct: -23 });
  checks.push(c("dd-rung-triggered", "−23% ≤ −20%", "the deep rung", 1, dd.warnings.some((w) => w.kind === "DRAWDOWN_RUNG" && w.message.includes("50%")) ? 1 : 0, 0.001));
  checks.push(c("dd-visibility-wording", "the rung names the VISIBILITY-ONLY rule", "never auto-trim", 1, dd.warnings.some((w) => w.kind === "DRAWDOWN_RUNG" && w.message.includes("VISIBILITY-ONLY")) ? 1 : 0, 0.001));

  const shallow = evaluateConstitution(rules, { positions: [], cashRupees: 1000, currentDdPct: -8 });
  checks.push(c("dd-shallow-none", "−8% is above the −10 rung", "no rung", 1, shallow.warnings.some((w) => w.kind === "DRAWDOWN_RUNG") ? 0 : 1, 0.001));

  const clean = evaluateConstitution(rules, {
    positions: [{ ticker: "OKAY", sector: "Misc", valueRupees: 700 }],
    cashRupees: 9300,
    currentDdPct: null,
  });
  checks.push(c("clean-no-warnings", "7% < 8% (the near band), 30% cash > 5%", "all hold", 1, clean.warnings.length === 0 ? 1 : 0, 0.001));

  const unvalued = evaluateConstitution(rules, {
    positions: [{ ticker: "MYSTERY", sector: null, valueRupees: null }],
    cashRupees: 100,
    currentDdPct: null,
  });
  checks.push(c("unvalued-never-fabricates", "null value ⇒ no percentage math", "MYSTERY", 1, unvalued.warnings.some((w) => w.message.includes("MYSTERY")) ? 0 : 1, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
