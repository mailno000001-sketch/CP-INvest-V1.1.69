export const SCORE_CHANGELOG_THRESHOLD_PTS = 5;

export interface ScoreChangeEntry {

  scoreKind: string;
  fromScore: number;
  toScore: number;

  delta: number;

  why: string;
}

export const MASTER_SNAPSHOT_COLUMN_MAP: ReadonlyArray<{

  kind: string;

  column: string;

  label: string;
}> = [
  { kind: "coffee-can", column: "mukherjeaScore", label: "MUKHERJEA" },
  { kind: "peter-lynch", column: "lynchScore", label: "LYNCH" },
  { kind: "greenblatt-magic", column: "greenblattScore", label: "GREENBLATT" },
  { kind: "consensus", column: "mastersConsensus", label: "MASTERS" },
];

export const MASTER_SNAPSHOT_COLUMNS: Record<string, string> = Object.fromEntries(
  MASTER_SNAPSHOT_COLUMN_MAP.map((m) => [m.kind, m.column])
);

export const MASTER_KIND_LABELS: Record<string, string> = Object.fromEntries(
  MASTER_SNAPSHOT_COLUMN_MAP.map((m) => [m.kind, m.label])
);

export interface MasterSnapshotColumns {
  mukherjeaScore: number | null;
  lynchScore: number | null;
  greenblattScore: number | null;
  mastersConsensus: number | null;
}

export interface MasterScoreSnapshot extends MasterSnapshotColumns {
  dateKey: string;
}

export function masterColumnsForSnapshot(
  rows: Array<{ id: string; score: number | null }>,
  consensus: number | null
): MasterSnapshotColumns {
  const byId = new Map(rows.map((r) => [r.id, r.score]));
  const out: Record<string, number | null> = {};
  for (const m of MASTER_SNAPSHOT_COLUMN_MAP) {
    out[m.column] = m.kind === "consensus" ? consensus : (byId.get(m.kind) ?? null);
  }
  return out as unknown as MasterSnapshotColumns;
}

export function snapshotRowToScoreRecord(
  row: Record<string, unknown>
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const m of MASTER_SNAPSHOT_COLUMN_MAP) {
    const v = row[m.column];
    out[m.kind] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return out;
}

function fmtDelta(d: number): string {
  const n = Math.abs(d) % 1 === 0 ? Math.abs(d).toString() : Math.abs(d).toFixed(1);
  return `${d < 0 ? "−" : "+"}${n}`;
}

function fmtScore(v: number): string {
  return v % 1 === 0 ? v.toString() : v.toFixed(1);
}

export function buildScoreChangeEntries(
  prev: Record<string, number | null> | null,
  current: Record<string, number | null>,
  threshold: number = SCORE_CHANGELOG_THRESHOLD_PTS
): ScoreChangeEntry[] {
  if (prev === null) return [];

  const masterKinds = MASTER_SNAPSHOT_COLUMN_MAP.filter((m) => m.kind !== "consensus").map((m) => m.kind);
  const entries: ScoreChangeEntry[] = [];

  for (const kind of masterKinds) {
    const from = prev[kind] ?? null;
    const to = current[kind] ?? null;
    if (from === null || to === null) continue;
    const delta = to - from;
    if (Math.abs(delta) < threshold) continue;
    const label = MASTER_KIND_LABELS[kind] ?? kind;
    const verb = delta < 0 ? "fell" : "rose";
    entries.push({
      scoreKind: kind,
      fromScore: from,
      toScore: to,
      delta,
      why: `${label} ${verb} ${fmtScore(from)}→${fmtScore(to)} (${fmtDelta(delta)})`,
    });
  }

  const prevConsensus = prev["consensus"] ?? null;
  const curConsensus = current["consensus"] ?? null;
  if (prevConsensus !== null && curConsensus !== null) {
    const delta = curConsensus - prevConsensus;
    if (Math.abs(delta) >= threshold) {
      let biggest: { kind: string; delta: number } | null = null;
      for (const kind of masterKinds) {
        const from = prev[kind] ?? null;
        const to = current[kind] ?? null;
        if (from === null || to === null) continue;
        const d = to - from;
        if (biggest === null || Math.abs(d) > Math.abs(biggest.delta)) biggest = { kind, delta: d };
      }
      const moverWhy =
        biggest !== null && Math.abs(biggest.delta) >= threshold
          ? `biggest mover ${MASTER_KIND_LABELS[biggest.kind] ?? biggest.kind} ${fmtDelta(biggest.delta)}`
          : biggest !== null
            ? `no single master moved ${threshold}+ points (biggest ${MASTER_KIND_LABELS[biggest.kind] ?? biggest.kind} ${fmtDelta(biggest.delta)}) — the shift came from masters joining or leaving the average`
            : `no single master moved ${threshold}+ points — the shift came from masters joining or leaving the average`;
      entries.push({
        scoreKind: "consensus",
        fromScore: prevConsensus,
        toScore: curConsensus,
        delta,
        why: `consensus ${fmtScore(prevConsensus)}→${fmtScore(curConsensus)} (${fmtDelta(delta)}): ${moverWhy}`,
      });
    }
  }

  return entries;
}

function sortAsc<T extends { dateKey: string }>(snaps: T[]): T[] {
  return [...snaps].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
}

export function masterScoreDeltas(snaps: MasterScoreSnapshot[]): Record<string, number | null> {
  const sorted = sortAsc(snaps);
  const out: Record<string, number | null> = {};
  for (const m of MASTER_SNAPSHOT_COLUMN_MAP) {
    if (sorted.length < 2) {
      out[m.kind] = null;
      continue;
    }
    const first = sorted[0][m.column as keyof MasterSnapshotColumns];
    const last = sorted[sorted.length - 1][m.column as keyof MasterSnapshotColumns];
    out[m.kind] = typeof first === "number" && typeof last === "number" ? last - first : null;
  }
  return out;
}

export function masterSparklineSeries(
  snaps: MasterScoreSnapshot[]
): Record<string, Array<{ dateKey: string; value: number | null }>> {
  const sorted = sortAsc(snaps);
  const out: Record<string, Array<{ dateKey: string; value: number | null }>> = {};
  for (const m of MASTER_SNAPSHOT_COLUMN_MAP) {
    out[m.kind] = sorted.map((s) => ({
      dateKey: s.dateKey,
      value: s[m.column as keyof MasterSnapshotColumns] ?? null,
    }));
  }
  return out;
}

export function latestMasterDelta(snaps: MasterScoreSnapshot[], kind: string): number | null {
  const column = MASTER_SNAPSHOT_COLUMNS[kind];
  if (!column) return null;
  const sorted = sortAsc(snaps);
  const vals: number[] = [];
  for (let i = sorted.length - 1; i >= 0 && vals.length < 2; i--) {
    const v = sorted[i][column as keyof MasterSnapshotColumns];
    if (typeof v === "number") vals.push(v);
  }
  if (vals.length < 2) return null;
  return vals[0] - vals[1];
}
