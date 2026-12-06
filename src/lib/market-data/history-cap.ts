import { db } from "@/lib/db";

export const HISTORY_CAP_YEARS = 12;

export const MF_HISTORY_CAP_YEARS = 12;

export const HISTORY_CAP_PRUNE_COOLDOWN_MS = 12 * 60 * 60_000;

const HISTORY_CAP_LAST_PRUNE_KEY = "historyCapLastPruneAt";

const YEAR_MS = 365.25 * 86_400_000;

export function historyCapDate(now: Date = new Date()): Date {
  return new Date(now.getTime() - HISTORY_CAP_YEARS * YEAR_MS);
}

export function historyCapDateKey(now: Date = new Date()): string {
  const d = historyCapDate(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

export function historyCapYearFloor(now: Date = new Date()): number {
  return historyCapDate(now).getUTCFullYear();
}

export function clampFetchStartToCap(
  start: Date | number | string | null | undefined,
  now: Date = new Date(),
): { start: Date; clamped: boolean } {
  const cap = historyCapDate(now);
  if (start == null) return { start: cap, clamped: false };
  let d: Date;
  if (start instanceof Date) d = start;
  else if (typeof start === "number") d = new Date(start);
  else d = new Date(start);
  if (Number.isNaN(d.getTime())) return { start: cap, clamped: false };
  if (d.getTime() >= cap.getTime()) return { start: d, clamped: false };
  return { start: cap, clamped: true };
}

export function clampDateKeyToCap(dateKey: string | null | undefined, now: Date = new Date()): string {
  const cap = historyCapDateKey(now);
  if (dateKey == null || dateKey.length < 10) return cap;
  return dateKey < cap ? cap : dateKey;
}

interface PrunableTable {
  model: string;
  field: string;
  kind: "dateKey" | "date" | "year" | "lastSeenKey" | "exDateKey";
  label: string;
}

const PRUNABLE_TABLES: PrunableTable[] = [
  { model: "stockPricePoint", field: "dateKey", kind: "dateKey", label: "daily price history" },
  { model: "sectorIndexPoint", field: "dateKey", kind: "dateKey", label: "sector/index closes" },
  { model: "fundNavPoint", field: "dateKey", kind: "dateKey", label: "mutual fund NAV history" },
  { model: "marketIndicatorPoint", field: "dateKey", kind: "dateKey", label: "market indicators" },
  { model: "marketFlowDay", field: "dateKey", kind: "dateKey", label: "FII/DII flows" },
  { model: "benchmarkRow", field: "dateKey", kind: "dateKey", label: "benchmark closes" },
  { model: "deliveryStatRow", field: "dateKey", kind: "dateKey", label: "delivery stats" },
  { model: "bhavcopyArchiveRow", field: "dateKey", kind: "dateKey", label: "NSE bhavcopy archive" },
  { model: "foBhavcopyRow", field: "dateKey", kind: "dateKey", label: "F&O bhavcopy" },
  { model: "slbBhavcopyRow", field: "dateKey", kind: "dateKey", label: "SLB bhavcopy" },
  { model: "bseBhavcopyRow", field: "dateKey", kind: "dateKey", label: "BSE bhavcopy" },
  { model: "bseDeliveryRow", field: "dateKey", kind: "dateKey", label: "BSE delivery" },
  { model: "fpiSectorFlowDay", field: "dateKey", kind: "dateKey", label: "FPI sector flows" },
  { model: "googleTrendRow", field: "dateKey", kind: "dateKey", label: "Google trends" },
  { model: "shortInterestRow", field: "dateKey", kind: "dateKey", label: "short interest" },
  { model: "participantOiRow", field: "dateKey", kind: "dateKey", label: "participant OI" },
  { model: "bulkBlockDeal", field: "dateKey", kind: "dateKey", label: "bulk/block deals" },
  { model: "fnoBanRow", field: "dateKey", kind: "dateKey", label: "F&O ban history" },
  { model: "analystEstimateSnapshot", field: "dateKey", kind: "dateKey", label: "analyst estimate snapshots" },
  { model: "predictionSnapshot", field: "dateKey", kind: "dateKey", label: "prediction snapshots" },
  { model: "sentimentSnapshot", field: "dateKey", kind: "dateKey", label: "sentiment snapshots" },
  { model: "orderWin", field: "occurredAt", kind: "date", label: "order wins" },
  { model: "sastTrade", field: "occurredAt", kind: "date", label: "insider trades" },
  { model: "corporateActionRow", field: "occurredAt", kind: "date", label: "corporate actions" },
  { model: "announcement", field: "occurredAt", kind: "date", label: "announcements" },
  { model: "dividendEvent", field: "exDateKey", kind: "exDateKey", label: "stock dividends" },
  { model: "mfDividendEvent", field: "exDateKey", kind: "exDateKey", label: "fund dividends" },
  { model: "surveillanceFlagHistory", field: "lastSeenKey", kind: "lastSeenKey", label: "surveillance archive" },
];

export interface HistoryPruneResult {
  ranAt: string;
  cutoffKey: string;
  pruned: Record<string, number>;
  totalDeleted: number;
  failed: string[];
  skipped: boolean;
  skipReason?: string;
}

async function lastPruneAtMs(): Promise<number | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: HISTORY_CAP_LAST_PRUNE_KEY } });
    return row && /^\d+$/.test(row.value.trim()) ? Number(row.value.trim()) : null;
  } catch {
    return null;
  }
}

export async function pruneHistoryOlderThanCap(opts?: { force?: boolean; now?: Date }): Promise<HistoryPruneResult> {
  const now = opts?.now ?? new Date();
  const cutoffKey = historyCapDateKey(now);
  const cutoffDate = historyCapDate(now);
  const base: HistoryPruneResult = { ranAt: now.toISOString(), cutoffKey, pruned: {}, totalDeleted: 0, failed: [], skipped: false };
  if (!opts?.force) {
    const last = await lastPruneAtMs();
    if (last != null && now.getTime() - last < HISTORY_CAP_PRUNE_COOLDOWN_MS) {
      return { ...base, skipped: true, skipReason: `the last prune ran ${Math.round((now.getTime() - last) / 3_600_000)}h ago — the 12h cooldown holds` };
    }
  }
  let totalDeleted = 0;
  const pruned: Record<string, number> = {};
  const failed: string[] = [];
  for (const t of PRUNABLE_TABLES) {
    const tableDelegate = (db as unknown as Record<string, { deleteMany: (args: { where: Record<string, unknown> }) => Promise<{ count: number }> }>)[t.model];
    if (tableDelegate == null || typeof tableDelegate.deleteMany !== "function") {
      failed.push(`${t.model}: not a prunable model`);
      continue;
    }
    try {
      const where =
        t.kind === "date" ? { [t.field]: { lt: cutoffDate } } : { [t.field]: { lt: cutoffKey } };
      const res = await tableDelegate.deleteMany({ where });
      pruned[t.model] = res.count;
      totalDeleted += res.count;
    } catch (err) {
      failed.push(`${t.model}: ${(err as Error).message.slice(0, 80)}`);
    }
  }
  try {
    await db.appSetting.upsert({
      where: { key: HISTORY_CAP_LAST_PRUNE_KEY },
      update: { value: String(now.getTime()) },
      create: { key: HISTORY_CAP_LAST_PRUNE_KEY, value: String(now.getTime()) },
    });
  } catch {
  }
  if (totalDeleted > 0) {
    console.log(
      `[history-cap] rolling ${HISTORY_CAP_YEARS}-year window enforced — ${totalDeleted} row(s) older than ${cutoffKey} pruned across ${Object.keys(pruned).filter((k) => (pruned[k] ?? 0) > 0).length} table(s)${failed.length > 0 ? ` (${failed.length} table(s) failed)` : ""}`,
    );
  }
  return { ...base, pruned, totalDeleted, failed };
}
