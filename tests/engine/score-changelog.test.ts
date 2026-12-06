import { describe, expect, test } from "bun:test";
import {
  SCORE_CHANGELOG_THRESHOLD_PTS,
  MASTER_SNAPSHOT_COLUMN_MAP,
  MASTER_SNAPSHOT_COLUMNS,
  MASTER_KIND_LABELS,
  buildScoreChangeEntries,
  masterColumnsForSnapshot,
  snapshotRowToScoreRecord,
  masterScoreDeltas,
  masterSparklineSeries,
  latestMasterDelta,
} from "../../src/lib/engine/score-changelog";

describe("MASTER_SNAPSHOT_COLUMN_MAP — the ONE kind↔column definition", () => {
  test("exactly 4 kinds: the 3 investor-rules row ids + consensus (the 3-master consensus — Greenblatt's Magic Formula joined by the 2026-12-02 owner order)", () => {
    expect(MASTER_SNAPSHOT_COLUMN_MAP).toHaveLength(4);
    const kinds = MASTER_SNAPSHOT_COLUMN_MAP.map((m) => m.kind);
    expect(kinds).toContain("consensus");
    expect(kinds).toContain("coffee-can");
    expect(kinds).toContain("peter-lynch");
    expect(kinds).toContain("greenblatt-magic");
    expect(kinds).not.toContain("warren-buffett");
    expect(kinds).not.toContain("graham-defensive");
  });

  test("kind → column is injective (no two kinds share a snapshot column)", () => {
    const cols = Object.values(MASTER_SNAPSHOT_COLUMNS);
    expect(new Set(cols).size).toBe(4);
    expect(MASTER_SNAPSHOT_COLUMNS["coffee-can"]).toBe("mukherjeaScore");
    expect(MASTER_SNAPSHOT_COLUMNS["peter-lynch"]).toBe("lynchScore");
    expect(MASTER_SNAPSHOT_COLUMNS["greenblatt-magic"]).toBe("greenblattScore");
    expect(MASTER_SNAPSHOT_COLUMNS["consensus"]).toBe("mastersConsensus");
  });

  test("masterColumnsForSnapshot maps investor-rule rows onto the columns (row id → column)", () => {
    const cols = masterColumnsForSnapshot(
      [
        { id: "coffee-can", score: 61 },
        { id: "peter-lynch", score: 74 },
        { id: "greenblatt-magic", score: 80 },
      ],
      70
    );
    expect(cols.mukherjeaScore).toBe(61);
    expect(cols.lynchScore).toBe(74);
    expect(cols.greenblattScore).toBe(80);
    expect(cols.mastersConsensus).toBe(70);
  });

  test("snapshotRowToScoreRecord inverts the map (column row → kind record)", () => {
    const rec = snapshotRowToScoreRecord({
      mukherjeaScore: 61,
      lynchScore: 74,
      mastersConsensus: 70,
    });
    expect(rec["coffee-can"]).toBe(61);
    expect(rec["consensus"]).toBe(70);
  });

  test("MASTER_KIND_LABELS carries the display labels", () => {
    expect(MASTER_KIND_LABELS["coffee-can"]).toBe("MUKHERJEA");
    expect(MASTER_KIND_LABELS["peter-lynch"]).toBe("LYNCH");
    expect(MASTER_KIND_LABELS["consensus"]).toBe("MASTERS");
  });
});

describe("buildScoreChangeEntries — the ≥5-point move ledger", () => {
  test("the documented threshold", () => {
    expect(SCORE_CHANGELOG_THRESHOLD_PTS).toBe(5);
  });

  test("delta exactly at the threshold (−5) IS an entry", () => {
    const entries = buildScoreChangeEntries({ "peter-lynch": 74 }, { "peter-lynch": 69 });
    expect(entries).toHaveLength(1);
    expect(entries[0].scoreKind).toBe("peter-lynch");
    expect(entries[0].delta).toBe(-5);
    expect(entries[0].why).toBe("LYNCH fell 74→69 (−5)");
  });

  test("delta just under the threshold (−4.9) is NOT an entry", () => {
    expect(buildScoreChangeEntries({ "peter-lynch": 74 }, { "peter-lynch": 69.1 })).toHaveLength(0);
  });

  test("a rise names 'rose' and carries the + sign", () => {
    const entries = buildScoreChangeEntries({ "coffee-can": 60 }, { "coffee-can": 72 });
    expect(entries[0].why).toBe("MUKHERJEA rose 60→72 (+12)");
    expect(entries[0].delta).toBe(12);
  });

  test("prev null → NO entries (the first snapshot is a baseline, never a move)", () => {
    expect(buildScoreChangeEntries(null, { consensus: 61, "peter-lynch": 58 })).toHaveLength(0);
  });

  test("the consensus entry names its biggest mover (the spec's worked example: 68→61, LYNCH −16)", () => {
    const prev = { consensus: 68, "peter-lynch": 74, "coffee-can": 70 };
    const current = { consensus: 61, "peter-lynch": 58, "coffee-can": 70 };
    const entries = buildScoreChangeEntries(prev, current);
    expect(entries).toHaveLength(2);
    const consensus = entries.find((e) => e.scoreKind === "consensus")!;
    expect(consensus.fromScore).toBe(68);
    expect(consensus.toScore).toBe(61);
    expect(consensus.delta).toBe(-7);
    expect(consensus.why).toBe("consensus 68→61 (−7): biggest mover LYNCH −16");
    const lynch = entries.find((e) => e.scoreKind === "peter-lynch")!;
    expect(lynch.why).toBe("LYNCH fell 74→58 (−16)");
  });

  test("a consensus shift with NO big single-master move is named honestly (masters joining/leaving)", () => {

    const prev = { consensus: 50, "peter-lynch": 50, "coffee-can": 50 };
    const current = { consensus: 65, "peter-lynch": 50, "coffee-can": null };
    const entries = buildScoreChangeEntries(prev, current);
    expect(entries).toHaveLength(1);
    expect(entries[0].scoreKind).toBe("consensus");
    expect(entries[0].why).toContain("masters joining or leaving the average");
    expect(entries[0].why).toContain("no single master moved 5+ points");
  });

  test("a consensus under the threshold records nothing", () => {
    expect(buildScoreChangeEntries({ consensus: 61 }, { consensus: 65 })).toHaveLength(0);
    expect(buildScoreChangeEntries({ consensus: 61 }, { consensus: 66 })).toHaveLength(1);
  });

  test("an abstaining kind is never diffed (null ≠ 0)", () => {

    const entries = buildScoreChangeEntries({ "peter-lynch": 74, consensus: 74 }, { "peter-lynch": null, consensus: 74 });
    expect(entries).toHaveLength(0);
  });

  test("a kind newly scored yesterday→today IS diffed (both ends non-null)", () => {
    const entries = buildScoreChangeEntries({ "coffee-can": null, consensus: null }, { "coffee-can": 60, consensus: null });
    expect(entries).toHaveLength(0);
    const entries2 = buildScoreChangeEntries({ "coffee-can": 40, consensus: 40 }, { "coffee-can": 60, consensus: 40 });
    expect(entries2).toHaveLength(1);
    expect(entries2[0].scoreKind).toBe("coffee-can");
  });
});

const snap = (dateKey: string, over: Partial<Record<"mukherjeaScore" | "lynchScore" | "greenblattScore" | "mastersConsensus", number | null>>) => ({
  dateKey,
  mukherjeaScore: null,
  lynchScore: null,
  greenblattScore: null,
  mastersConsensus: null,
  ...over,
});

describe("latestMasterDelta — the A3 trend arrows", () => {
  test("the last two snapshots that carry the kind (74 → 58 = −16)", () => {
    const snaps = [
      snap("2026-10-09", { lynchScore: 80 }),
      snap("2026-10-10", { lynchScore: 74 }),
      snap("2026-10-11", { lynchScore: 58 }),
    ];
    expect(latestMasterDelta(snaps, "peter-lynch")).toBe(-16);
    expect(latestMasterDelta(snaps, "consensus")).toBeNull();
  });

  test("gaps are skipped — the last two DATED values that both exist", () => {
    const snaps = [
      snap("2026-10-09", { lynchScore: 74, mastersConsensus: 70 }),
      snap("2026-10-10", { lynchScore: null, mastersConsensus: null }),
      snap("2026-10-11", { lynchScore: 58, mastersConsensus: 66 }),
    ];
    expect(latestMasterDelta(snaps, "peter-lynch")).toBe(-16);
    expect(latestMasterDelta(snaps, "consensus")).toBe(-4);
  });

  test("fewer than two dated values → null (the honest '—' arrow)", () => {
    expect(latestMasterDelta([snap("2026-10-11", { lynchScore: 58 })], "peter-lynch")).toBeNull();
    expect(latestMasterDelta([], "peter-lynch")).toBeNull();
  });

  test("input order never matters (sorted ascending internally)", () => {
    const snaps = [snap("2026-10-11", { lynchScore: 58 }), snap("2026-10-10", { lynchScore: 74 })];
    expect(latestMasterDelta(snaps, "peter-lynch")).toBe(-16);
  });

  test("an unknown kind → null (never a crash)", () => {
    expect(latestMasterDelta([snap("2026-10-11", {})], "no-such-kind")).toBeNull();
  });
});

describe("masterScoreDeltas — first→last per kind", () => {
  test("per-kind first→last with null-honest per field", () => {
    const snaps = [
      snap("2026-10-09", { lynchScore: 74, mukherjeaScore: 70, mastersConsensus: 68 }),
      snap("2026-10-10", { lynchScore: 76, mukherjeaScore: 70, mastersConsensus: 71 }),
      snap("2026-10-11", { lynchScore: 58, mukherjeaScore: null, mastersConsensus: 61 }),
    ];
    const d = masterScoreDeltas(snaps);
    expect(d["peter-lynch"]).toBe(-16);
    expect(d["consensus"]).toBe(-7);
    expect(d["coffee-can"]).toBeNull();
  });

  test("fewer than two snapshots → every kind null", () => {
    const d = masterScoreDeltas([snap("2026-10-11", { lynchScore: 58 })]);
    expect(d["peter-lynch"]).toBeNull();
    expect(d["consensus"]).toBeNull();
  });
});

describe("masterSparklineSeries — per-kind series for the panel", () => {
  test("ascending dateKey, value|null per point, one series per kind (4 kinds — the 3 masters + consensus, Greenblatt joined 2026-12-02)", () => {
    const snaps = [
      snap("2026-10-11", { lynchScore: 58, mastersConsensus: 61 }),
      snap("2026-10-10", { lynchScore: 74, mastersConsensus: 68 }),
    ];
    const s = masterSparklineSeries(snaps);
    expect(Object.keys(s)).toHaveLength(4);
    expect(s["peter-lynch"]).toEqual([
      { dateKey: "2026-10-10", value: 74 },
      { dateKey: "2026-10-11", value: 58 },
    ]);
    expect(s["consensus"][0].value).toBe(68);
    expect(s["coffee-can"]).toEqual([
      { dateKey: "2026-10-10", value: null },
      { dateKey: "2026-10-11", value: null },
    ]);
    expect(s["greenblatt-magic"]).toEqual([
      { dateKey: "2026-10-10", value: null },
      { dateKey: "2026-10-11", value: null },
    ]);
  });
});
