export type EventKind = "order" | "insider-buy" | "insider-sell" | "corporate-action";

export interface EventForImpact {
  kind: EventKind;
  ticker: string;

  eventMs: number;

  label: string;

  url?: string | null;

  id: string;
}

export interface PricePointLite {
  dateKey: string;
  close: number;
}

export const IMPACT_HORIZON_DAYS: readonly number[] = [7, 30, 90, 180, 365];

export const HORIZON_MATCH_TOLERANCE_DAYS = 10;

export interface HorizonImpact {

  days: number;

  close: number | null;

  pctChange: number | null;

  benchmarkPctChange: number | null;

  excessPct: number | null;
}

export interface EventPriceImpact {
  event: EventForImpact;

  baseDateKey: string | null;
  baseClose: number | null;
  horizons: HorizonImpact[];

  note: string | null;
}

const IST_OFFSET_MS = 5.5 * 3_600_000;

export function istDateKeyOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function dateKeyDiffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

function cmpDateKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function closeAtOrBefore(series: readonly PricePointLite[], dateKey: string): PricePointLite | null {
  let best: PricePointLite | null = null;
  for (const p of series) {
    if (cmpDateKey(p.dateKey, dateKey) <= 0) {
      if (best == null || cmpDateKey(p.dateKey, best.dateKey) >= 0) best = p;
    }
  }
  return best;
}

export function closeNear(
  series: readonly PricePointLite[],
  dateKey: string,
  toleranceDays = HORIZON_MATCH_TOLERANCE_DAYS,
  minDateKey?: string,
): PricePointLite | null {
  let best: PricePointLite | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const p of series) {
    if (minDateKey != null && cmpDateKey(p.dateKey, minDateKey) <= 0) continue;
    const gap = Math.abs(dateKeyDiffDays(p.dateKey, dateKey));
    if (gap <= toleranceDays && gap < bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  return best;
}

function pct(from: number, to: number): number {
  return ((to - from) / from) * 100;
}

export function computeEventImpact(event: EventForImpact, series: readonly PricePointLite[], benchmark?: readonly PricePointLite[], nowMs: number = Date.now()): EventPriceImpact {
  const eventKey = istDateKeyOf(event.eventMs);
  const base = closeAtOrBefore(series, eventKey);
  if (series.length === 0) {
    return { event, baseDateKey: null, baseClose: null, horizons: emptyHorizons(), note: "No stored price history for this company yet — open the company once (or run FETCH ALL DATA) and the study fills." };
  }
  if (base == null) {
    return { event, baseDateKey: null, baseClose: null, horizons: emptyHorizons(), note: `Price history starts after the event date (${eventKey}) — a base close before the event does not exist.` };
  }
  const nowKey = istDateKeyOf(nowMs);
  const horizons: HorizonImpact[] = IMPACT_HORIZON_DAYS.map((days) => {
    const horizonKey = istDateKeyOf(event.eventMs + days * 86_400_000);
    if (cmpDateKey(horizonKey, nowKey) > 0) {
      return { days, close: null, pctChange: null, benchmarkPctChange: null, excessPct: null };
    }

    const hClose = closeNear(series, horizonKey, HORIZON_MATCH_TOLERANCE_DAYS, base.dateKey);
    if (hClose == null) return { days, close: null, pctChange: null, benchmarkPctChange: null, excessPct: null };
    const pctChange = base.close > 0 ? pct(base.close, hClose.close) : null;

    let benchmarkPctChange: number | null = null;
    if (benchmark && benchmark.length > 0) {
      const benchBase = closeAtOrBefore(benchmark, eventKey);
      const benchAt = benchBase != null ? closeNear(benchmark, horizonKey, HORIZON_MATCH_TOLERANCE_DAYS, benchBase.dateKey) : null;
      if (benchBase != null && benchAt != null && benchBase.close > 0) {
        benchmarkPctChange = pct(benchBase.close, benchAt.close);
      }
    }
    return {
      days,
      close: hClose.close,
      pctChange: pctChange != null ? round2(pctChange) : null,
      benchmarkPctChange: benchmarkPctChange != null ? round2(benchmarkPctChange) : null,
      excessPct: pctChange != null && benchmarkPctChange != null ? round2(pctChange - benchmarkPctChange) : null,
    };
  });
  return { event, baseDateKey: base.dateKey, baseClose: base.close, horizons, note: null };
}

function emptyHorizons(): HorizonImpact[] {
  return IMPACT_HORIZON_DAYS.map((days) => ({ days, close: null, pctChange: null, benchmarkPctChange: null, excessPct: null }));
}

export interface HorizonBaseRate {
  days: number;

  samples: number;
  medianPctChange: number | null;
  medianExcessPct: number | null;

  hitRatePctChange: number | null;

  hitRateExcess: number | null;
}

export interface EventKindBaseRate {
  kind: EventKind;
  events: number;

  skipped: number;
  horizons: HorizonBaseRate[];
}

export function aggregateEventImpacts(
  impacts: readonly EventPriceImpact[],
  skippedCount: Record<string, number> = {},
): EventKindBaseRate[] {
  const byKind = new Map<EventKind, EventPriceImpact[]>();
  for (const i of impacts) {
    const list = byKind.get(i.event.kind) ?? [];
    list.push(i);
    byKind.set(i.event.kind, list);
  }
  const kinds: EventKind[] = ["order", "insider-buy", "insider-sell", "corporate-action"];
  const out: EventKindBaseRate[] = [];
  for (const kind of kinds) {
    const list = byKind.get(kind) ?? [];
    if (list.length === 0 && !(skippedCount[kind] > 0)) continue;
    const horizons: HorizonBaseRate[] = IMPACT_HORIZON_DAYS.map((days) => {
      const pcts = list
        .map((i) => i.horizons.find((h) => h.days === days)?.pctChange ?? null)
        .filter((v): v is number => v != null);
      const excesses = list
        .map((i) => i.horizons.find((h) => h.days === days)?.excessPct ?? null)
        .filter((v): v is number => v != null);
      return {
        days,
        samples: pcts.length,
        medianPctChange: pcts.length > 0 ? round2(medianOf(pcts)) : null,
        medianExcessPct: excesses.length > 0 ? round2(medianOf(excesses)) : null,
        hitRatePctChange: pcts.length > 0 ? round2((pcts.filter((v) => v > 0).length / pcts.length) * 100) : null,
        hitRateExcess: excesses.length > 0 ? round2((excesses.filter((v) => v > 0).length / excesses.length) * 100) : null,
      };
    });
    out.push({ kind, events: list.length, skipped: skippedCount[kind] ?? 0, horizons });
  }
  return out;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
