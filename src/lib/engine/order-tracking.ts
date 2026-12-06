import { orderTimeline, type OrderStatus } from "./order-impact";

export const IST_OFFSET_MS = 5.5 * 3600_000;
export const DAY_MS = 86_400_000;

export const ORDER_MONTH_MS = 30.44 * DAY_MS;

export function istDateKey(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10) : "";
}

function istMinutes(ms: number): number {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8,
  sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export const ORDER_DATE_MAX_FUTURE_DAYS = 45;

export const ORDER_DATE_MAX_PAST_DAYS = 120;

export const ORDER_DATE_MAX_FULL_PAST_DAYS = 1095;

const ORDINAL_SUFFIX = "(?:st|nd|rd|th)?";
const MONTH_NAME_PATTERN = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)";

const MONTH_NAME_PATTERN_CAP = "(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)";

const DATE_RE_ISO = /\b(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g;

const DATE_RE_DAY_MONTH_YEAR = new RegExp(`\\b(\\d{1,2})${ORDINAL_SUFFIX}\\s+${MONTH_NAME_PATTERN}\\s+(\\d{4})(?!\\d)`, "gi");

const DATE_RE_MONTH_DAY_YEAR = new RegExp(`\\b${MONTH_NAME_PATTERN}\\s+(\\d{1,2})${ORDINAL_SUFFIX},?\\s+(\\d{4})(?!\\d)`, "gi");

const DATE_RE_DOTTED_DMY = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/g;

const DATE_RE_MONTH_DAY = new RegExp(`\\b${MONTH_NAME_PATTERN_CAP}\\s+(\\d{1,2})${ORDINAL_SUFFIX}(?!\\d)`, "g");

const DATE_RE_DAY_MONTH = new RegExp(`\\b(\\d{1,2})${ORDINAL_SUFFIX}\\s+${MONTH_NAME_PATTERN_CAP}\\b`, "g");

function utcMidnight(y: number, m: number, d: number): number {
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? ms : Number.NaN;
}

function withinBounds(ms: number, nowMs: number, maxPastDays: number = ORDER_DATE_MAX_PAST_DAYS): boolean {
  const deltaDays = (nowMs - ms) / DAY_MS;
  return deltaDays >= -ORDER_DATE_MAX_FUTURE_DAYS && deltaDays <= maxPastDays;
}

export function extractOrderDateMs(text: string, nowMs: number): number | null {
  if (!text) return null;

  const fullCandidates: number[] = [];
  for (const m of text.matchAll(DATE_RE_ISO)) {
    fullCandidates.push(utcMidnight(Number(m[1]), Number(m[2]), Number(m[3])));
  }
  for (const m of text.matchAll(DATE_RE_DAY_MONTH_YEAR)) {
    fullCandidates.push(utcMidnight(Number(m[3]), MONTH_NAME_TO_NUM[m[2].toLowerCase()], Number(m[1])));
  }
  for (const m of text.matchAll(DATE_RE_MONTH_DAY_YEAR)) {
    fullCandidates.push(utcMidnight(Number(m[3]), MONTH_NAME_TO_NUM[m[1].toLowerCase()], Number(m[2])));
  }
  for (const m of text.matchAll(DATE_RE_DOTTED_DMY)) {
    fullCandidates.push(utcMidnight(Number(m[3]), Number(m[2]), Number(m[1])));
  }

  const validFull = fullCandidates.filter((ms) => Number.isFinite(ms));
  if (validFull.length > 0) {

    for (const ms of validFull) if (withinBounds(ms, nowMs, ORDER_DATE_MAX_FULL_PAST_DAYS)) return ms;
    return null;
  }

  const nowYear = new Date(nowMs).getUTCFullYear();
  for (const m of text.matchAll(DATE_RE_MONTH_DAY)) {
    const ms = utcMidnight(nowYear, MONTH_NAME_TO_NUM[m[1].toLowerCase()], Number(m[2]));
    if (Number.isFinite(ms) && withinBounds(ms, nowMs)) return ms;
  }
  for (const m of text.matchAll(DATE_RE_DAY_MONTH)) {
    const ms = utcMidnight(nowYear, MONTH_NAME_TO_NUM[m[2].toLowerCase()], Number(m[1]));
    if (Number.isFinite(ms) && withinBounds(ms, nowMs)) return ms;
  }
  return null;
}

export interface TrackedOrder {
  id: string;
  ticker: string | null;
  companyName: string;
  title: string;
  clientName: string | null;
  orderValueCr: number | null;

  occurredMs: number;
  executionMonths: number | null;
  dueMs: number | null;
  marketCapCr: number | null;
  valueToMcapPct: number | null;
  sector: string | null;
  sourceUrl: string | null;

  completedAtMs: number | null;

  importedAtMs: number;
}

export interface TrackedOrderSourceRow {
  id: string;
  ticker?: string | null;
  companyName: string;
  title?: string | null;
  clientName?: string | null;
  valueCr?: number | null;
  occurredAt: Date | number | string;

  importedAt?: Date | number | string | null;
  executionMonths?: number | null;
  marketCapCr?: number | null;

  valueToMcapPct?: number | null;
  sector?: string | null;
  url?: string | null;

  completedAt?: Date | number | string | null;
  completionNote?: string | null;
  completionSourceUrl?: string | null;
}

function coerceMs(v: Date | number | string): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export function buildTrackedOrder(row: TrackedOrderSourceRow): TrackedOrder {
  const occurredMs = coerceMs(row.occurredAt);
  const importedRaw = row.importedAt != null ? coerceMs(row.importedAt) : null;
  const importedAtMs = importedRaw != null && Number.isFinite(importedRaw) ? importedRaw : occurredMs;
  const executionMonths =
    row.executionMonths != null && row.executionMonths > 0 ? row.executionMonths : null;
  const dueMs =
    Number.isFinite(occurredMs) && executionMonths != null
      ? occurredMs + executionMonths * ORDER_MONTH_MS
      : null;
  const valueCr = row.valueCr ?? null;
  const marketCapCr = row.marketCapCr ?? null;
  const completedRaw = row.completedAt != null ? coerceMs(row.completedAt) : null;
  const completedAtMs = completedRaw != null && Number.isFinite(completedRaw) ? completedRaw : null;
  const valueToMcapPct =
    row.valueToMcapPct != null
      ? row.valueToMcapPct
      : valueCr != null && marketCapCr != null && marketCapCr > 0
        ? Number(((valueCr / marketCapCr) * 100).toFixed(1))
        : null;
  return {
    id: row.id,
    ticker: row.ticker ?? null,
    companyName: row.companyName,
    title: row.title ?? row.companyName,
    clientName: row.clientName ?? null,
    orderValueCr: valueCr,
    occurredMs,

    executionMonths,
    dueMs,
    marketCapCr,
    valueToMcapPct,
    sector: row.sector ?? null,
    sourceUrl: row.url ?? null,
    completedAtMs,
    importedAtMs,
  };
}

export const MEGA_ORDER_PCT = 20;
export const BIG_ORDER_PCT = 5;

export interface TrackedOrderStatus {
  status: OrderStatus;
  dueOn: string | null;
  monthsRemaining: number | null;
  isDueSoon: boolean;
  isOverdue: boolean;
  isMega: boolean;
  isBig: boolean;
  isCompleted: boolean;
}

export function trackingStatus(o: TrackedOrder, nowMs: number): TrackedOrderStatus {
  if (o.completedAtMs != null) {
    const tl = orderTimeline(o.occurredMs, o.executionMonths, nowMs);
    return {
      status: "COMPLETED",
      dueOn: tl.dueOn,
      monthsRemaining: 0,
      isDueSoon: false,
      isOverdue: false,
      isMega: o.valueToMcapPct != null && o.valueToMcapPct >= MEGA_ORDER_PCT,
      isBig: o.valueToMcapPct != null && o.valueToMcapPct >= BIG_ORDER_PCT,
      isCompleted: true,
    };
  }
  const tl = orderTimeline(o.occurredMs, o.executionMonths, nowMs);
  return {
    status: tl.status,
    dueOn: tl.dueOn,
    monthsRemaining: tl.monthsRemaining,
    isDueSoon: tl.status === "DUE SOON",
    isOverdue: tl.status === "OVERDUE",
    isMega: o.valueToMcapPct != null && o.valueToMcapPct >= MEGA_ORDER_PCT,
    isBig: o.valueToMcapPct != null && o.valueToMcapPct >= BIG_ORDER_PCT,
    isCompleted: false,
  };
}

export function winLifecycle(
  r: { occurredAt: Date; executionMonths: number | null },
  nowMs: number = Date.now(),
): {
  status: OrderStatus;
  dueOn: string | null;
  monthsRemaining: number | null;
} {
  const tl = orderTimeline(r.occurredAt.getTime(), r.executionMonths, nowMs);
  return { status: tl.status, dueOn: tl.dueOn, monthsRemaining: tl.monthsRemaining };
}

export interface TrackerDayBucket {
  dateKey: string;
  count: number;
  valueCr: number;
}

export interface TrackerTopCompany {
  ticker: string | null;
  companyName: string;
  sector: string | null;
  marketCapCr: number | null;
  count: number;
  totalValueCr: number;
  totalVsMcapPct: number | null;
  lastDateKey: string;
}

export interface TrackerTopSector {
  sector: string;
  count: number;
  valueCr: number;
}

export interface TrackerStats {
  totalWins: number;
  totalValueCr: number;
  todayCount: number;
  largestWin: TrackedOrder | null;
  unresolvedCount: number;
  completedCount: number;
  executingCount: number;
  dueSoonCount: number;
  overdueCount: number;
  periodUnknownCount: number;
  megaCount: number;
  byDay: TrackerDayBucket[];
  topCompanies: TrackerTopCompany[];
  topSectors: TrackerTopSector[];
}

export const BY_DAY_WINDOW_DAYS = 30;

export function computeTrackerStats(orders: TrackedOrder[], nowMs: number): TrackerStats {
  const todayKey = istDateKey(nowMs);
  const windowKeys = new Set<string>();
  for (let i = 0; i < BY_DAY_WINDOW_DAYS; i++) windowKeys.add(istDateKey(nowMs - i * DAY_MS));

  let totalValueCr = 0;
  let todayCount = 0;
  let unresolvedCount = 0;
  let largestWin: TrackedOrder | null = null;
  let completedCount = 0;
  let dueSoonCount = 0;
  let overdueCount = 0;
  let executingCount = 0;
  let periodUnknownCount = 0;
  let megaCount = 0;

  const byDay = new Map<string, TrackerDayBucket>(
    [...windowKeys].map((dateKey) => [dateKey, { dateKey, count: 0, valueCr: 0 }]),
  );
  const byCompany = new Map<string, TrackerTopCompany>();
  const bySector = new Map<string, TrackerTopSector>();

  for (const o of orders) {

    if (o.completedAtMs != null) {
      completedCount++;
    } else {
      const tl = orderTimeline(o.occurredMs, o.executionMonths, nowMs);
      if (tl.status === "EXECUTING") executingCount++;
      else if (tl.status === "DUE SOON") dueSoonCount++;
      else if (tl.status === "OVERDUE") overdueCount++;
      else periodUnknownCount++;
    }

    if (o.valueToMcapPct != null && o.valueToMcapPct >= MEGA_ORDER_PCT) megaCount++;

    if (o.orderValueCr != null) {
      totalValueCr += o.orderValueCr;
      if (largestWin == null || o.orderValueCr > largestWin.orderValueCr!) largestWin = o;
    }

    const key = istDateKey(o.occurredMs);
    if (key === todayKey) todayCount++;
    const bucket = byDay.get(key);
    if (bucket) {
      bucket.count += 1;
      if (o.orderValueCr != null) bucket.valueCr += o.orderValueCr;
    }

    if (o.ticker == null) unresolvedCount++;

    const cKey = o.ticker ?? `name:${o.companyName}`;
    const agg =
      byCompany.get(cKey) ??
      {
        ticker: o.ticker,
        companyName: o.companyName,
        sector: o.sector,
        marketCapCr: o.marketCapCr,
        count: 0,
        totalValueCr: 0,
        totalVsMcapPct: null,
        lastDateKey: key,
      };
    if (o.orderValueCr != null) agg.totalValueCr += o.orderValueCr;
    if (o.marketCapCr != null) agg.marketCapCr = o.marketCapCr;
    agg.count += 1;
    byCompany.set(cKey, agg);

    if (o.sector) {
      const s = bySector.get(o.sector) ?? { sector: o.sector, count: 0, valueCr: 0 };
      if (o.orderValueCr != null) s.valueCr += o.orderValueCr;
      s.count += 1;
      bySector.set(o.sector, s);
    }
  }

  const topCompanies = [...byCompany.values()]
    .map((c) => ({
      ...c,
      totalValueCr: Number(c.totalValueCr.toFixed(1)),
      totalVsMcapPct:
        c.marketCapCr != null && c.marketCapCr > 0 && c.totalValueCr > 0
          ? Number(((c.totalValueCr / c.marketCapCr) * 100).toFixed(1))
          : null,
    }))
    .sort((a, b) => b.totalValueCr - a.totalValueCr || b.count - a.count || a.companyName.localeCompare(b.companyName))
    .slice(0, 12);

  const topSectors = [...bySector.values()]
    .map((s) => ({ ...s, valueCr: Number(s.valueCr.toFixed(1)) }))
    .sort((a, b) => b.valueCr - a.valueCr || b.count - a.count || a.sector.localeCompare(b.sector))
    .slice(0, 8);

  return {
    totalWins: orders.length,
    totalValueCr: Number(totalValueCr.toFixed(1)),
    todayCount,
    largestWin,
    unresolvedCount,
    completedCount,
    executingCount,
    dueSoonCount,
    overdueCount,
    periodUnknownCount,
    megaCount,
    byDay: [...byDay.values()].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
    topCompanies,
    topSectors,
  };
}

export const SWEEP_SLOTS_IST: readonly string[] = ["09:30 IST", "19:30 IST"];

export const SWEEP_SLOT_MINUTES_IST: readonly number[] = [9 * 60 + 30, 19 * 60 + 30];

export const SWEEP_CATCHUP_WINDOW_MIN = 120;

const SWEEP_STALE_MS = 12 * 3600_000;

export interface SweepPlan {
  slots: readonly string[];
  nextRunAtMs: number;
  nextSlotLabel: string;

  catchUpDue: boolean;

  stale: boolean;
  msSinceLastSweep: number | null;
}

export function computeSweepPlan(nowMs: number, lastSweepMs: number | null): SweepPlan {
  const mins = istMinutes(nowMs);
  const nextSlotMinutes =
    SWEEP_SLOT_MINUTES_IST.find((slot) => slot > mins) ?? SWEEP_SLOT_MINUTES_IST[0];
  const nextRunAtMs =
    nextSlotMinutes > mins
      ? nowMs + (nextSlotMinutes - mins) * 60_000
      : nowMs + (24 * 60 - mins + nextSlotMinutes) * 60_000;
  const nextSlotLabel =
    nextSlotMinutes === SWEEP_SLOT_MINUTES_IST[0] ? SWEEP_SLOTS_IST[0] : SWEEP_SLOTS_IST[1];

  const catchUpDue = SWEEP_SLOT_MINUTES_IST.some(
    (slot) => mins >= slot && mins < slot + SWEEP_CATCHUP_WINDOW_MIN,
  );
  const msSinceLastSweep = lastSweepMs != null ? Math.max(0, nowMs - lastSweepMs) : null;
  const stale = msSinceLastSweep == null || msSinceLastSweep > SWEEP_STALE_MS;

  return { slots: SWEEP_SLOTS_IST, nextRunAtMs, nextSlotLabel, catchUpDue, stale, msSinceLastSweep };
}

export type OrderSortKey = "date" | "value" | "ratio" | "completion" | "due" | "company" | "status" | "client" | "sector";
export type OrderSortDir = "asc" | "desc";

export const ORDER_STATUS_RANK: Record<OrderStatus, number> = {
  "COMPLETED": 0,
  "EXECUTING": 1,
  "DUE SOON": 2,
  "OVERDUE": 3,
  "PERIOD UNDISCLOSED": 4,
};

function orderTie(a: TrackedOrder, b: TrackedOrder): number {
  return b.occurredMs - a.occurredMs || a.id.localeCompare(b.id);
}

function cmpNullableDescLast(a: number | null, b: number | null, sign: number): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return sign * (a - b);
}

export function sortOrderWins(
  orders: TrackedOrder[],
  sort: OrderSortKey,
  dir: OrderSortDir = "desc",
  nowMs?: number,
): TrackedOrder[] {
  const arr = [...orders];
  const sign = dir === "asc" ? 1 : -1;
  switch (sort) {
    case "value":
      arr.sort((a, b) => cmpNullableDescLast(a.orderValueCr, b.orderValueCr, sign) || orderTie(a, b));
      break;
    case "ratio":
      arr.sort((a, b) => cmpNullableDescLast(a.valueToMcapPct, b.valueToMcapPct, sign) || orderTie(a, b));
      break;
    case "completion":
      arr.sort((a, b) => cmpNullableDescLast(a.completedAtMs, b.completedAtMs, sign) || orderTie(a, b));
      break;
    case "due":
      arr.sort((a, b) => cmpNullableDescLast(a.dueMs, b.dueMs, sign) || orderTie(a, b));
      break;
    case "company":
      arr.sort((a, b) => sign * a.companyName.localeCompare(b.companyName) || orderTie(a, b));
      break;

    case "client":
      arr.sort((a, b) => {
        const va = (a.clientName ?? "").trim();
        const vb = (b.clientName ?? "").trim();
        if (!va && !vb) return orderTie(a, b);
        if (!va) return 1;
        if (!vb) return -1;
        return sign * va.localeCompare(vb, "en") || orderTie(a, b);
      });
      break;
    case "sector":
      arr.sort((a, b) => {
        const va = (a.sector ?? "").trim();
        const vb = (b.sector ?? "").trim();
        if (!va && !vb) return orderTie(a, b);
        if (!va) return 1;
        if (!vb) return -1;
        return sign * va.localeCompare(vb, "en") || orderTie(a, b);
      });
      break;
    case "status": {
      const statusNow = nowMs ?? Date.now();
      arr.sort(
        (a, b) =>
          sign *
            (ORDER_STATUS_RANK[trackingStatus(a, statusNow).status] -
              ORDER_STATUS_RANK[trackingStatus(b, statusNow).status]) ||
          orderTie(a, b),
      );
      break;
    }
    default:
      arr.sort((a, b) => sign * (a.occurredMs - b.occurredMs) || a.id.localeCompare(b.id));
  }
  return arr;
}

export interface CompanyOrderRowLite {
  id: string;
  dateKey: string;
  occurredMs: number;
  valueCr: number | null;
  clientName: string | null;
  completedAtMs: number | null;
  completionNote: string | null;
}

export interface CompanyOrderTimeline {
  wins: number;
  completed: number;
  totalValueCr: number | null;
  firstDate: string | null;
  lastDate: string | null;
  received: string | null;
  clients: string[];
  latestCompletion: { dateKey: string; note: string } | null;
}

export function buildCompanyOrderTimeline(rows: CompanyOrderRowLite[]): CompanyOrderTimeline {
  if (rows.length === 0) {
    return {
      wins: 0,
      completed: 0,
      totalValueCr: null,
      firstDate: null,
      lastDate: null,
      received: null,
      clients: [],
      latestCompletion: null,
    };
  }
  const sorted = [...rows].sort((a, b) => a.occurredMs - b.occurredMs);
  const values = sorted.map((r) => r.valueCr).filter((v): v is number => v != null && v > 0);
  const completedRows = sorted.filter((r) => r.completedAtMs != null);
  const clients = [...new Set(sorted.map((r) => r.clientName?.trim()).filter((c): c is string => c != null && c.length > 1))].sort((a, b) => a.localeCompare(b));

  const lastCompleted = completedRows.length > 0
    ? completedRows.reduce((best, r) => ((r.completedAtMs ?? 0) > (best.completedAtMs ?? 0) ? r : best))
    : null;

  return {
    wins: sorted.length,
    completed: completedRows.length,
    totalValueCr: values.length > 0 ? Number(values.reduce((s, v) => s + v, 0).toFixed(2)) : null,

    firstDate: istDateKey(sorted[0].occurredMs),
    lastDate: istDateKey(sorted[sorted.length - 1].occurredMs),
    received: istDateKey(sorted[0].occurredMs),
    clients,
    latestCompletion: lastCompleted
      ?

        { dateKey: istDateKey(lastCompleted.completedAtMs ?? lastCompleted.occurredMs), note: lastCompleted.completionNote ?? "Completed (per company/news disclosure)" }
      : null,
  };
}
