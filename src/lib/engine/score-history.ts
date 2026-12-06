export interface ScoreSnapshot {
  ticker: string;
  dateKey: string;
  iiScore: number | null;
  qualityScore: number | null;
  compounderScore: number | null;
  verdict: string | null;
}

export type TrendDirection = "UP" | "DOWN" | "FLAT" | "UNKNOWN";

export interface ScoreTrend {
  direction: TrendDirection;
  deltaIi: number | null;
  why: string;
}

export const DIRECTION_BAND_PTS = 3;

export function sortSnapshotsAsc(snaps: ScoreSnapshot[]): ScoreSnapshot[] {
  return [...snaps].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
}

export function directionBand(delta: number): Exclude<TrendDirection, "UNKNOWN"> {
  if (delta >= DIRECTION_BAND_PTS) return "UP";
  if (delta <= -DIRECTION_BAND_PTS) return "DOWN";
  return "FLAT";
}

function deltaOf(snaps: ScoreSnapshot[], pick: (s: ScoreSnapshot) => number | null): number | null {
  if (snaps.length < 2) return null;
  const first = pick(snaps[0]);
  const last = pick(snaps[snaps.length - 1]);
  if (first == null || last == null) return null;
  return last - first;
}

export function summarizeScoreTrend(snaps: ScoreSnapshot[]): ScoreTrend {
  const sorted = sortSnapshotsAsc(snaps);
  if (sorted.length < 2) {
    return {
      direction: "UNKNOWN",
      deltaIi: null,
      why: sorted.length === 0
        ? "No score snapshots recorded yet — the daily master pass writes the first one tonight (18:45 IST)."
        : "Only one snapshot so far — a trend needs at least two dated points (tomorrow's pass adds the second).",
    };
  }
  const deltaIi = deltaOf(sorted, (s) => s.iiScore);
  if (deltaIi == null) {
    return {
      direction: "UNKNOWN",
      deltaIi: null,
      why:
        `${sorted.length} snapshots on record (${sorted[0].dateKey} → ${sorted[sorted.length - 1].dateKey}) but the II score is missing at one or both ends — no honest delta can be computed.`,
    };
  }
  const direction = directionBand(deltaIi);
  const d = Number(deltaIi.toFixed(1));
  const why =
    `II Score ${Math.round(sorted[0].iiScore ?? 0)} → ${Math.round(sorted[sorted.length - 1].iiScore ?? 0)} ` +
    `(${deltaIi >= 0 ? "+" : ""}${d}) between ${sorted[0].dateKey} and ${sorted[sorted.length - 1].dateKey} ` +
    `across ${sorted.length} daily snapshots.`;
  return { direction, deltaIi: d, why };
}

export interface ScoreDeltas {
  ii: number | null;
  quality: number | null;
  compounder: number | null;
}

export function scoreDeltas(snaps: ScoreSnapshot[]): ScoreDeltas {
  const sorted = sortSnapshotsAsc(snaps);
  return {
    ii: deltaOf(sorted, (s) => s.iiScore),
    quality: deltaOf(sorted, (s) => s.qualityScore),
    compounder: deltaOf(sorted, (s) => s.compounderScore),
  };
}

export interface ScoreStreak {
  field: "iiScore" | "qualityScore" | "compounderScore";
  direction: "IMPROVING" | "WORSENING" | "NONE";
  days: number;
  why: string;
}

export function scoreStreak(snaps: ScoreSnapshot[], field: ScoreStreak["field"]): ScoreStreak {
  const sorted = sortSnapshotsAsc(snaps);
  const read = (s: ScoreSnapshot) => s[field];
  let days = 0;
  let direction: ScoreStreak["direction"] = "NONE";
  for (let i = sorted.length - 1; i > 0; i--) {
    const cur = read(sorted[i]);
    const prev = read(sorted[i - 1]);
    if (cur == null || prev == null) break;
    const diff = cur - prev;
    if (diff > 0 && (direction === "NONE" || direction === "IMPROVING")) {
      direction = "IMPROVING";
      days++;
    } else if (diff < 0 && (direction === "NONE" || direction === "WORSENING")) {
      direction = "WORSENING";
      days++;
    } else {
      break;
    }
  }
  const label = field === "iiScore" ? "II Score" : field === "qualityScore" ? "Business Quality" : "Compounder";
  const why =
    direction === "NONE"
      ? `No consecutive-day movement in the ${label} (needs ≥2 daily snapshots with strict day-over-day moves; flat or missing values break the streak).`
      : `${label} has been ${direction.toLowerCase()} for ${days} consecutive daily snapshot${days === 1 ? "" : "s"}.`;
  return { field, direction, days, why };
}

export function sparkline(
  snaps: ScoreSnapshot[],
  field: "iiScore" | "qualityScore" | "compounderScore",
): Array<{ dateKey: string; value: number | null }> {
  return sortSnapshotsAsc(snaps).map((s) => ({ dateKey: s.dateKey, value: s[field] }));
}
