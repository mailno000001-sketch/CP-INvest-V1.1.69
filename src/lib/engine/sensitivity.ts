import { roundTo, safeDiv } from "./math";

export const TORNADO_PARETO_CUT_PCT = 80;

export interface PerturbationRow {

  label: string;

  baseValue: number | null;

  lowValue: number | null;

  highValue: number | null;

  resultLow: number | null;

  resultHigh: number | null;
}

export interface SensitivityRow {
  label: string;

  deltaLow: number | null;

  deltaHigh: number | null;

  maxAbsDelta: number;

  shareOfTotalPct: number;

  cumulativeSharePct: number;
}

export interface TornadoResult {

  rows: SensitivityRow[];

  baseResult: number;

  totalAbsDelta: number;

  drivers80Pct: string[];

  elasticityNotes: string[];

  droppedRows: string[];
}

export function elasticity(
  baseValue: number | null,
  deltaValuePct: number | null,
  deltaResultPct: number | null
): number | null {
  if (baseValue === null || baseValue === undefined || !Number.isFinite(baseValue)) return null;
  if (baseValue === 0) return null;
  if (deltaValuePct === null || deltaValuePct === undefined || !Number.isFinite(deltaValuePct)) return null;
  if (deltaResultPct === null || deltaResultPct === undefined || !Number.isFinite(deltaResultPct)) return null;
  return safeDiv(deltaResultPct, deltaValuePct);
}

function fin(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function fmt(x: number, dp: number): string {
  const r = roundTo(x, dp);
  return (r === null ? x : r).toFixed(dp);
}

export function rankTornado(rows: PerturbationRow[], baseResult: number): TornadoResult | null {
  const base = fin(baseResult);
  if (base === null) return null;

  const droppedRows: string[] = [];
  const input = Array.isArray(rows) ? rows : [];

  if (input.length === 0) {
    droppedRows.push("empty perturbation table — no drivers tested, nothing to rank");
    return { rows: [], baseResult: base, totalAbsDelta: 0, drivers80Pct: [], elasticityNotes: [], droppedRows };
  }

  interface Kept {
    label: string;
    deltaLow: number | null;
    deltaHigh: number | null;
    maxAbsDelta: number;
    baseValue: number | null;
    lowValue: number | null;
    highValue: number | null;
    resultLow: number | null;
    resultHigh: number | null;
  }
  const kept: Kept[] = [];

  for (const rowOfInput of input) {

    const row: PerturbationRow = rowOfInput ?? ({} as PerturbationRow);
    const label = typeof row.label === "string" ? row.label : "(unlabeled driver)";
    const resultLow = fin(row.resultLow);
    const resultHigh = fin(row.resultHigh);
    const rawLow = row.resultLow ?? null;
    const rawHigh = row.resultHigh ?? null;
    const junkLow = rawLow !== null && resultLow === null;
    const junkHigh = rawHigh !== null && resultHigh === null;

    if (resultLow === null && resultHigh === null) {
      droppedRows.push(
        `${label} — both result legs null${junkLow || junkHigh ? " (non-finite treated as missing)" : ""}: row dropped`
      );
      continue;
    }

    const deltaLow = resultLow === null ? null : resultLow - base;
    const deltaHigh = resultHigh === null ? null : resultHigh - base;
    const maxAbsDelta = Math.max(
      deltaLow === null ? 0 : Math.abs(deltaLow),
      deltaHigh === null ? 0 : Math.abs(deltaHigh)
    );

    if (resultLow === null || resultHigh === null) {
      const present = resultLow === null ? "high" : "low";
      const absent = resultLow === null ? "low" : "high";
      const junk = resultLow === null ? junkLow : junkHigh;
      droppedRows.push(
        `${label} — ranked on the ${present} leg only (${absent} result leg ${junk ? "non-finite" : "null"})`
      );
    }

    kept.push({
      label,
      deltaLow,
      deltaHigh,
      maxAbsDelta,
      baseValue: fin(row.baseValue),
      lowValue: fin(row.lowValue),
      highValue: fin(row.highValue),
      resultLow,
      resultHigh,
    });
  }

  kept.sort((a, b) => b.maxAbsDelta - a.maxAbsDelta || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));

  const totalAbsDelta = kept.reduce((s, r) => s + r.maxAbsDelta, 0);

  let cumulative = 0;
  const outRows: SensitivityRow[] = kept.map((r) => {

    const share = totalAbsDelta > 0 ? (r.maxAbsDelta / totalAbsDelta) * 100 : 0;
    cumulative += share;
    return {
      label: r.label,
      deltaLow: r.deltaLow,
      deltaHigh: r.deltaHigh,
      maxAbsDelta: r.maxAbsDelta,
      shareOfTotalPct: share,
      cumulativeSharePct: cumulative,
    };
  });

  const drivers80Pct: string[] = [];
  if (totalAbsDelta > 0) {
    let cum = 0;
    for (const r of kept) {
      if (r.maxAbsDelta <= 0) continue;
      drivers80Pct.push(r.label);
      cum += (r.maxAbsDelta / totalAbsDelta) * 100;
      if (cum >= TORNADO_PARETO_CUT_PCT) break;
    }
  } else if (kept.length > 0) {
    droppedRows.push(
      "every tested driver moved the result by exactly 0 — no Pareto cut exists (the call is insensitive to the tested assumptions)"
    );
  }

  const elasticityNotes: string[] = [];
  if (base === 0) {
    droppedRows.push("baseResult is 0 — %Δresult is undefined for every driver; elasticity notes suppressed");
  } else {
    for (const r of kept) {
      const baseValue = r.baseValue;
      if (baseValue === null || baseValue === 0) {
        droppedRows.push(`${r.label} — elasticity not computable (driver base value missing or zero — %Δdriver undefined)`);
        continue;
      }

      interface Leg {
        name: "low" | "high";
        result: number;
        value: number;
        dDriver: number;
        dResult: number;
        e: number;
      }
      const legs: Leg[] = [];
      const tryLeg = (name: "low" | "high", value: number | null, result: number | null) => {
        if (value === null || result === null) return;
        if (value === baseValue) return;
        const dDriver = ((value - baseValue) / Math.abs(baseValue)) * 100;
        const dResult = ((result - base) / Math.abs(base)) * 100;
        const e = elasticity(baseValue, dDriver, dResult);
        if (e === null) return;
        legs.push({ name, result, value, dDriver, dResult, e });
      };
      tryLeg("low", r.lowValue, r.resultLow);
      tryLeg("high", r.highValue, r.resultHigh);

      if (legs.length === 0) {
        const hasPerturbedValue =
          (r.lowValue !== null && r.lowValue !== baseValue) || (r.highValue !== null && r.highValue !== baseValue);
        droppedRows.push(
          hasPerturbedValue
            ? `${r.label} — elasticity not computable (the perturbed driver values have no matching result legs)`
            : `${r.label} — elasticity not computable (perturbed driver values missing or equal to the base — no %Δdriver)`
        );
        continue;
      }

      const leg =
        legs.length === 2 && Math.abs(legs[0].dDriver) > Math.abs(legs[1].dDriver) ? legs[0] : legs.length === 2 ? legs[1] : legs[0];
      elasticityNotes.push(
        `${r.label} — ${leg.name}-leg elasticity ${fmt(leg.e, 2)} (driver ${leg.dDriver >= 0 ? "+" : ""}${fmt(leg.dDriver, 1)}%, result ${leg.dResult >= 0 ? "+" : ""}${fmt(leg.dResult, 1)}%)`
      );
    }
  }

  return { rows: outRows, baseResult: base, totalAbsDelta, drivers80Pct, elasticityNotes, droppedRows };
}
