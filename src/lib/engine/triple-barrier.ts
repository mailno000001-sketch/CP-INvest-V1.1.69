import { roundTo } from "./math";

export interface TbLabel {
  entryIdx: number;
  entryPrice: number;
  exitIdx: number | null;
  exitPrice: number | null;
  label: 1 | -1 | 0 | null;
  exitKind: "upper" | "lower" | "time" | "open" | null;
  barsHeld: number | null;
  retPct: number | null;
}

export interface TripleBarrierOptions {
  upperPct: number;
  lowerPct: number;
  horizonBars: number;
}

export function tripleBarrierLabels(closes: number[], opts: TripleBarrierOptions): TbLabel[] {

  if (!closes || !opts) return [];

  if (!Number.isFinite(opts.upperPct) || opts.upperPct <= 0) return [];
  if (!Number.isFinite(opts.lowerPct) || opts.lowerPct <= 0) return [];
  if (!Number.isInteger(opts.horizonBars) || opts.horizonBars < 1) return [];

  if (closes.length < 3) return [];

  for (const c of closes) {
    if (!Number.isFinite(c)) return [];
  }

  const last = closes.length - 1;
  const labels: TbLabel[] = [];

  for (let i = 0; i <= last; i++) {
    const entryPrice = closes[i];
    const horizonEnd = i + opts.horizonBars;
    const walkEnd = Math.min(horizonEnd, last);

    let label: TbLabel["label"] = null;
    let exitKind: TbLabel["exitKind"] = null;
    let exitIdx: number | null = null;

    for (let j = i + 1; j <= walkEnd; j++) {
      const rPct = (closes[j] / entryPrice - 1) * 100;
      if (rPct >= opts.upperPct) {
        label = 1;
        exitKind = "upper";
        exitIdx = j;
        break;
      }
      if (rPct <= -opts.lowerPct) {
        label = -1;
        exitKind = "lower";
        exitIdx = j;
        break;
      }
    }

    if (exitIdx === null) {

      if (horizonEnd <= last) {

        label = 0;
        exitKind = "time";
        exitIdx = horizonEnd;
      } else {

        label = null;
        exitKind = "open";
        exitIdx = null;
      }
    }

    labels.push({
      entryIdx: i,
      entryPrice,
      exitIdx,
      exitPrice: exitIdx === null ? null : closes[exitIdx],
      label,
      exitKind,
      barsHeld: exitIdx === null ? null : exitIdx - i,
      retPct: exitIdx === null ? null : roundTo((closes[exitIdx] / entryPrice - 1) * 100, 4),
    });
  }

  return labels;
}
