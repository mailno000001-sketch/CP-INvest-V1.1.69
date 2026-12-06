import { roundTo } from "./math";

export interface StoredPredictionEcho {
  dateKey: string;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;

  driversJson: Record<string, unknown>;
}

export interface PredictionDiff {

  lines: string[];

  summary: string;
}

const DRIVER_KEYS: Array<{ key: string; label: string; pct: boolean }> = [
  { key: "earningsCagrPct", label: "earnings CAGR", pct: true },
  { key: "revenueCagrPct", label: "revenue CAGR", pct: true },
  { key: "pe", label: "P/E", pct: false },
  { key: "sectorMedianPe", label: "sector median P/E", pct: false },
  { key: "iiScore", label: "II score", pct: false },
  { key: "qualityScore", label: "quality score", pct: false },
  { key: "investorConsensusScore", label: "investor consensus", pct: false },
  { key: "consensusForwardGrowthPct", label: "consensus forward growth", pct: true },
  { key: "orderWins12m", label: "order wins (12m)", pct: false },
  { key: "momentumScore", label: "momentum score", pct: false },
];

const MEANINGFUL_DELTA = 0.5;

function num(x: number): string {
  const r = roundTo(x, 1);
  return r === null ? "—" : `${r}`;
}

function signed(x: number): string {
  const r = roundTo(x, 1);
  return r === null ? "—" : `${r > 0 ? "+" : ""}${r}`;
}

function numFrom(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function diffPredictionSnapshots(
  prev: StoredPredictionEcho | null,
  current: StoredPredictionEcho
): PredictionDiff | null {
  if (prev === null) return null;

  const lines: string[] = [];

  for (const { key, label, pct } of DRIVER_KEYS) {
    const before = numFrom(prev.driversJson[key]);
    const after = numFrom(current.driversJson[key]);
    if (before === null || after === null) continue;
    if (Math.abs(after - before) < MEANINGFUL_DELTA) continue;
    const suffix = pct ? "%" : "";
    lines.push(`${label} ${num(before)}${suffix} → ${num(after)}${suffix}`);
  }

  if (prev.basePct != null && current.basePct != null) {
    const delta = current.basePct - prev.basePct;
    if (Math.abs(delta) >= MEANINGFUL_DELTA) {
      lines.push(`base case ${signed(prev.basePct)}% → ${signed(current.basePct)}% (${signed(delta)}pp)`);
    }
  }

  if (
    typeof prev.confidence === "string" &&
    typeof current.confidence === "string" &&
    prev.confidence.length > 0 &&
    current.confidence.length > 0 &&
    prev.confidence !== current.confidence
  ) {
    lines.push(`confidence ${prev.confidence} → ${current.confidence}`);
  }

  return {
    lines,
    summary:
      lines.length > 0
        ? `What changed since ${prev.dateKey}: ${lines.length} driver(s) moved`
        : `What changed since ${prev.dateKey}: nothing meaningful moved`,
  };
}
