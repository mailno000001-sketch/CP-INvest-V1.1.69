export interface DedupeableHoldingRow {
  stockName: string;
  ticker?: string | null;
  weightPct: number;
  stockSearchId?: string | null;
}

export interface HoldingDedupeResult<T> {

  rows: T[];

  dropped: number;

  duplicateNames: string[];
}

export function dedupeHoldingRows<T extends DedupeableHoldingRow>(rows: T[]): HoldingDedupeResult<T> {
  const seen = new Set<string>();
  const out: T[] = [];
  const duplicateNames: string[] = [];
  let dropped = 0;
  for (const row of rows) {
    const key = row.stockName.trim().toLowerCase();
    if (key === "") {
      dropped++;
      continue;
    }
    if (seen.has(key)) {
      dropped++;
      if (duplicateNames.length < 8 && !duplicateNames.includes(row.stockName)) {
        duplicateNames.push(row.stockName);
      }
      continue;
    }
    seen.add(key);
    out.push(row);
  }
  return { rows: out, dropped, duplicateNames };
}
