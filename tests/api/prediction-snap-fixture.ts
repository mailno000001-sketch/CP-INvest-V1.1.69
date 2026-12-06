import { istDateKey } from "../../src/lib/engine/order-tracking";

export const SNAP_FIXTURE_DAY_MS = 86_400_000;

export interface SeedableSnapRow {
  id?: string;
  ticker: string;
  createdAt: Date;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}

export interface SeedableCloseRow {
  ticker: string;
  dateKey: string;
  close: number;
  volume: number | null;
}

export function seedMaturedRows(
  rows: SeedableSnapRow[],
  closeRows: SeedableCloseRow[],
  n: number,
  opts: { ticker: string; daysBack?: number; idPrefix?: string },
): void {
  const daysBack = opts.daysBack ?? 400;
  const idPrefix = opts.idPrefix ?? "snap-matured";
  for (let i = 1; i <= n; i++) {
    const createdAt = new Date(Date.now() - daysBack * SNAP_FIXTURE_DAY_MS);
    rows.push({
      id: `${idPrefix}-${i}`,
      ticker: opts.ticker,
      createdAt,
      dateKey: istDateKey(createdAt.getTime()),
      priceAtPrediction: 100,
      horizonMonths: 12,
      basePct: i,
      bearPct: null,
      bullPct: null,
      confidence: "MEDIUM",
      method: "forward-prediction",
      driversJson: "{}",
    });
  }
  closeRows.push({
    ticker: opts.ticker,
    dateKey: istDateKey(Date.now() - 200 * SNAP_FIXTURE_DAY_MS),
    close: 110,
    volume: null,
  });
}
