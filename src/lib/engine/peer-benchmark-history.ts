export interface SnapshotInput {
  weekKey: string;
  overallPercentile: number | null;
  metricsJson: string;
  peerCount?: number;
}

export interface MetricDrift {
  key: string;
  latest: number | null;
  delta4w: number | null;
  delta12w: number | null;
}

export type DriftDirection = "IMPROVING" | "DECLINING" | "FLAT";

export interface DriftSummary {
  weeksStored: number;
  firstWeek: string | null;
  latestWeek: string | null;
  latestOverall: number | null;

  delta4w: number | null;

  delta12w: number | null;
  direction: DriftDirection | null;
  perMetric: MetricDrift[];
  sparkline: { weekKey: string; overall: number | null }[];
  summary: string;
}

export const DRIFT_FLAT_BAND = 5;

const WINDOW_4W = 4;
const WINDOW_12W = 12;

export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

  const dayNum = (d.getUTCDay() + 6) % 7 + 1;

  d.setUTCDate(d.getUTCDate() - dayNum + 4);
  const isoYear = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7 + 1;
  const week1Monday = new Date(Date.UTC(isoYear, 0, 4 - (jan4DayNum - 1)));
  const week = Math.floor((d.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1;
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function weekOrd(key: string): number {
  const m = /^(\d{4})-W(\d{2})$/.exec(key.trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 100 + Number(m[2]);
}

function isoWeekMonday(year: number, week: number): Date {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(Date.UTC(year, 0, 4 - jan4Day));
  const monday = new Date(week1Monday);
  monday.setUTCDate(monday.getUTCDate() + (week - 1) * 7);
  return monday;
}

export function weeksBetween(a: string, b: string): number {
  const ma = /^(\d{4})-W(\d{2})$/.exec(a.trim());
  const mb = /^(\d{4})-W(\d{2})$/.exec(b.trim());
  if (!ma || !mb) return Number.NaN;
  const mondayA = isoWeekMonday(Number(ma[1]), Number(ma[2]));
  const mondayB = isoWeekMonday(Number(mb[1]), Number(mb[2]));
  return Math.round((mondayB.getTime() - mondayA.getTime()) / (7 * 86_400_000));
}

function parseMetrics(json: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!json) return out;
  try {
    const arr: unknown = JSON.parse(json);
    if (!Array.isArray(arr)) return out;
    for (const e of arr) {
      if (e && typeof e === "object" && "k" in e && "p" in e) {
        const k = String((e as Record<string, unknown>).k);
        const p = (e as Record<string, unknown>).p;
        if (k && typeof p === "number" && Number.isFinite(p)) out.set(k, p);
      }
    }
  } catch {
  }
  return out;
}

function windowAnchor(
  weeks: { key: string; overall: number | null }[],
  fromIdx: number,
  window: number,
): number | null {
  const from = weeks[fromIdx];
  for (let i = fromIdx - 1; i >= 0; i--) {
    if (weeksBetween(weeks[i].key, from.key) >= window) {
      return weeks[i].overall;
    }
  }
  return null;
}

export function driftSummary(rows: SnapshotInput[]): DriftSummary {
  const valid = rows
    .filter((r) => Number.isFinite(weekOrd(r.weekKey)))
    .sort((a, b) => weekOrd(a.weekKey) - weekOrd(b.weekKey));
  const weeks = valid.map((r) => ({ key: r.weekKey, overall: r.overallPercentile }));
  const weeksStored = weeks.length;

  const latestIdx = weeksStored - 1;
  const latestWeek = latestIdx >= 0 ? weeks[latestIdx].key : null;
  const latestOverall = latestIdx >= 0 ? weeks[latestIdx].overall : null;

  const delta4w = latestIdx >= 0 ? windowAnchor(weeks, latestIdx, WINDOW_4W) : null;
  const delta12w = latestIdx >= 0 ? windowAnchor(weeks, latestIdx, WINDOW_12W) : null;
  const d4 = latestOverall != null && delta4w != null ? latestOverall - delta4w : null;
  const d12 = latestOverall != null && delta12w != null ? latestOverall - delta12w : null;

  let direction: DriftDirection | null = null;
  if (latestOverall != null && delta12w != null) {
    const drift = latestOverall - delta12w;
    direction = drift > DRIFT_FLAT_BAND ? "IMPROVING" : drift < -DRIFT_FLAT_BAND ? "DECLINING" : "FLAT";
  }

  const keys = new Set<string>();
  for (const r of valid) for (const k of parseMetrics(r.metricsJson).keys()) keys.add(k);
  const perMetric: MetricDrift[] = [...keys].sort().map((key) => {
    const series = valid.map((r) => parseMetrics(r.metricsJson).get(key) ?? null);
    const latestM = latestIdx >= 0 ? series[latestIdx] : null;
    const anchor4 = latestIdx >= 0 ? seriesAnchor(series, weeks, latestIdx, WINDOW_4W) : null;
    const anchor12 = latestIdx >= 0 ? seriesAnchor(series, weeks, latestIdx, WINDOW_12W) : null;
    return {
      key,
      latest: latestM ?? null,
      delta4w: latestM != null && anchor4 != null ? latestM - anchor4 : null,
      delta12w: latestM != null && anchor12 != null ? latestM - anchor12 : null,
    };
  });

  let summary: string;
  if (weeksStored === 0) {
    summary = `No weekly snapshots stored yet for this company — the first lands on the next weekly pass (Monday 20:00 IST, boot catch-up, or run it now). Nothing is guessed.`;
  } else if (latestOverall == null) {
    summary = `${weeksStored} weekly snapshot${weeksStored === 1 ? "" : "s"} stored, but the latest week had no measurable benchmark (too few peers or missing fundamentals) — an honest gap, not a zero.`;
  } else if (d12 != null && direction != null) {
    const word = direction === "IMPROVING" ? "rising" : direction === "DECLINING" ? "falling" : "flat";
    summary = `Sector percentile ${latestOverall}/100 this week — ${word} vs 12 weeks ago (was ${delta12w}/100, ${d12 > 0 ? "+" : ""}${d12} pts).`;
  } else {
    summary = `Sector percentile ${latestOverall}/100 this week · ${weeksStored} snapshot${weeksStored === 1 ? "" : "s"} stored — drift appears after 12 weeks of history.`;
  }

  return {
    weeksStored,
    firstWeek: weeksStored ? weeks[0].key : null,
    latestWeek,
    latestOverall,
    delta4w: d4,
    delta12w: d12,
    direction,
    perMetric,
    sparkline: weeks.map((w) => ({ weekKey: w.key, overall: w.overall })),
    summary,
  };
}

function seriesAnchor(
  series: (number | null)[],
  weeks: { key: string }[],
  fromIdx: number,
  window: number,
): number | null {
  const from = weeks[fromIdx];
  for (let i = fromIdx - 1; i >= 0; i--) {
    if (weeksBetween(weeks[i].key, from.key) >= window) return series[i];
  }
  return null;
}
