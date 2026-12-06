import { describe, expect, test } from "bun:test";
import { rebalanceFlowRead, type PriceBar } from "../../src/lib/engine/rebalance-flow";

const DATES_61: readonly string[] = [
  "2025-01-01", "2025-01-02", "2025-01-03", "2025-01-04", "2025-01-05", "2025-01-06", "2025-01-07",
  "2025-01-08", "2025-01-09", "2025-01-10", "2025-01-11", "2025-01-12", "2025-01-13", "2025-01-14",
  "2025-01-15", "2025-01-16", "2025-01-17", "2025-01-18", "2025-01-19", "2025-01-20", "2025-01-21",
  "2025-01-22", "2025-01-23", "2025-01-24", "2025-01-25", "2025-01-26", "2025-01-27", "2025-01-28",
  "2025-01-29", "2025-01-30", "2025-01-31",
  "2025-02-01", "2025-02-02", "2025-02-03", "2025-02-04", "2025-02-05", "2025-02-06", "2025-02-07",
  "2025-02-08", "2025-02-09", "2025-02-10", "2025-02-11", "2025-02-12", "2025-02-13", "2025-02-14",
  "2025-02-15", "2025-02-16", "2025-02-17", "2025-02-18", "2025-02-19", "2025-02-20", "2025-02-21",
  "2025-02-22", "2025-02-23", "2025-02-24", "2025-02-25", "2025-02-26", "2025-02-27", "2025-02-28",
  "2025-03-01", "2025-03-02",
];

const ADD_CLOSES: readonly number[] = [

  128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,

  129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148,

  149,

  128, 127, 126, 125, 124, 123, 122, 121, 120, 119, 118, 117, 116, 115, 114, 113, 112,

  112, 112, 112,
];

const REM_CLOSES: readonly number[] = [

  128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,

  127, 126, 125, 124, 123, 122, 121, 120, 119, 118, 117, 116, 115, 114, 113, 112, 111, 110, 109, 108,

  107,

  128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144,

  144, 144, 144,
];

function zipBars(dates: readonly string[], closes: readonly number[]): PriceBar[] {
  if (dates.length !== closes.length) {
    throw new Error(`fixture shape mismatch: ${dates.length} dates vs ${closes.length} closes`);
  }
  return dates.map((dateKey, i) => ({ dateKey, close: closes[i] }));
}

const SYNTHADD_BARS: PriceBar[] = zipBars(DATES_61, ADD_CLOSES);
const SYNTHREM_BARS: PriceBar[] = zipBars(DATES_61, REM_CLOSES);

function dk(offset: number): string {
  return new Date(Date.UTC(2025, 0, 1 + offset)).toISOString().slice(0, 10);
}

function flatBars(offset: number, count: number, close: number): PriceBar[] {
  const out: PriceBar[] = [];
  for (let i = 0; i < count; i++) out.push({ dateKey: dk(offset + i), close });
  return out;
}

const SYNTHGAP_BARS: PriceBar[] = [...flatBars(0, 40, 128), ...flatBars(41, 5, 128)];

const SYNTHNEW_BARS: PriceBar[] = flatBars(40, 24, 128);

function postJumpBars(postClose: number): PriceBar[] {
  const bars: PriceBar[] = flatBars(0, 21, 128);
  bars.push({ dateKey: dk(22), close: 128 });
  for (let i = 23; i <= 41; i++) bars.push({ dateKey: dk(i), close: postClose });
  return bars;
}

describe("REBALANCE FLOW — hand-audited 61-bar fixture (core windows)", () => {
  test("ADD effective 2025-02-10 (a bar exists ON the date): pre +15.625%, post −12.5%, sample true", () => {
    const read = rebalanceFlowRead(
      [{ ticker: "SYNTHADD", kind: "ADD", effectiveDateKey: "2025-02-10" }],
      { SYNTHADD: SYNTHADD_BARS },
    );
    expect(read.adds).toHaveLength(1);
    const s = read.adds[0];
    expect(s.ticker).toBe("SYNTHADD");
    expect(s.kind).toBe("ADD");

    expect(s.preWindowPct).toBe(15.625);

    expect(s.postWindowPct).toBe(-12.5);
    expect(s.sample).toBe(true);
    expect(read.addPostDriftMedianPct).toBe(-12.5);
    expect(read.removes).toHaveLength(0);
    expect(read.removePostDriftMedianPct).toBeNull();
    expect(read.tilt).toBeNull();
  });

  test("REMOVE effective 2025-02-10 (mirror shape): pre −15.625%, post +12.5%, sample true", () => {
    const read = rebalanceFlowRead(
      [{ ticker: "SYNTHREM", kind: "REMOVE", effectiveDateKey: "2025-02-10" }],
      { SYNTHREM: SYNTHREM_BARS },
    );
    expect(read.removes).toHaveLength(1);
    const s = read.removes[0];

    expect(s.preWindowPct).toBe(-15.625);

    expect(s.postWindowPct).toBe(12.5);
    expect(s.sample).toBe(true);
    expect(read.removePostDriftMedianPct).toBe(12.5);
    expect(read.adds).toHaveLength(0);
    expect(read.addPostDriftMedianPct).toBeNull();
    expect(read.tilt).toBeNull();
  });

  test("the two-event set: medians exact, tilt WITHHELD (1 & 1 < 3 of each) and documented", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "SYNTHADD", kind: "ADD", effectiveDateKey: "2025-02-10" },
        { ticker: "SYNTHREM", kind: "REMOVE", effectiveDateKey: "2025-02-10" },
      ],
      { SYNTHADD: SYNTHADD_BARS, SYNTHREM: SYNTHREM_BARS },
    );
    expect(read.addPostDriftMedianPct).toBe(-12.5);
    expect(read.removePostDriftMedianPct).toBe(12.5);
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("WITHHELD");
    expect(read.verdict).toContain("1 sampled ADD");
    expect(read.verdict).toContain("1 sampled REMOVE");
    expect(read.verdict).toContain("-12.5%");
    expect(read.verdict).toContain("+12.5%");
    expect(read.notes.some((n) => n.includes("withheld below 3"))).toBe(true);
  });
});

describe("REBALANCE FLOW — missing bars are never fabricated", () => {
  test("too few bars AFTER the effective date → post null, sample false, excluded from the median", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "SYNTHADD", kind: "ADD", effectiveDateKey: "2025-02-10" },
        { ticker: "SYNTHGAP", kind: "ADD", effectiveDateKey: "2025-02-10" },
      ],
      { SYNTHADD: SYNTHADD_BARS, SYNTHGAP: SYNTHGAP_BARS },
    );
    expect(read.adds).toHaveLength(2);
    const gap = read.adds[1];
    expect(gap.ticker).toBe("SYNTHGAP");
    expect(gap.preWindowPct).toBe(0);
    expect(gap.postWindowPct).toBeNull();
    expect(gap.sample).toBe(false);
    expect(read.addPostDriftMedianPct).toBe(-12.5);
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("unsampled"))).toBe(true);
  });

  test("too few bars BEFORE the date → pre null even though post is measurable → still NOT a sample", () => {
    const read = rebalanceFlowRead(
      [{ ticker: "SYNTHNEW", kind: "ADD", effectiveDateKey: "2025-02-12" }],
      { SYNTHNEW: SYNTHNEW_BARS },
    );
    expect(read.adds).toHaveLength(1);
    const s = read.adds[0];
    expect(s.preWindowPct).toBeNull();
    expect(s.postWindowPct).toBe(0);
    expect(s.sample).toBe(false);
    expect(read.addPostDriftMedianPct).toBeNull();
    expect(read.tilt).toBeNull();
  });

  test("a ticker with no bars at all → both windows null, sample false", () => {
    const read = rebalanceFlowRead(
      [{ ticker: "SYNTHGHOST", kind: "REMOVE", effectiveDateKey: "2025-02-10" }],
      {},
    );
    expect(read.removes).toHaveLength(1);
    const s = read.removes[0];
    expect(s.preWindowPct).toBeNull();
    expect(s.postWindowPct).toBeNull();
    expect(s.sample).toBe(false);
    expect(read.removePostDriftMedianPct).toBeNull();
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("unsampled"))).toBe(true);
  });

  test("a malformed effective date is bad data — no window, no sample, never a lexicographic guess", () => {
    const read = rebalanceFlowRead(
      [{ ticker: "SYNTHADD", kind: "ADD", effectiveDateKey: "2025-2-10" }],
      { SYNTHADD: SYNTHADD_BARS },
    );
    expect(read.adds).toHaveLength(1);
    const s = read.adds[0];
    expect(s.preWindowPct).toBeNull();
    expect(s.postWindowPct).toBeNull();
    expect(s.sample).toBe(false);
  });
});

describe("REBALANCE FLOW — tilt aggregation (≥ 3 sampled of each kind)", () => {
  test("3 sampled ADDs vs 3 sampled REMOVEs: tilt = median spread ÷ 20 — here exactly 0.625", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA3", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR2", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR3", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
      ],
      {
        FA1: postJumpBars(136),
        FA2: postJumpBars(136),
        FA3: postJumpBars(136),
        FR1: postJumpBars(120),
        FR2: postJumpBars(120),
        FR3: postJumpBars(120),
      },
    );

    expect(read.adds.every((s) => s.sample && s.preWindowPct === 0 && s.postWindowPct === 6.25)).toBe(true);
    expect(read.removes.every((s) => s.sample && s.preWindowPct === 0 && s.postWindowPct === -6.25)).toBe(true);
    expect(read.addPostDriftMedianPct).toBe(6.25);
    expect(read.removePostDriftMedianPct).toBe(-6.25);

    expect(read.tilt).toBe(0.625);
    expect(read.verdict).toContain("MEASUREMENT");
  });

  test("a 25-pt spread clamps at −1 (ADDs −12.5% vs REMOVEs +12.5%)", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA3", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR2", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR3", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
      ],
      {
        FA1: postJumpBars(112),
        FA2: postJumpBars(112),
        FA3: postJumpBars(112),
        FR1: postJumpBars(144),
        FR2: postJumpBars(144),
        FR3: postJumpBars(144),
      },
    );
    expect(read.addPostDriftMedianPct).toBe(-12.5);
    expect(read.removePostDriftMedianPct).toBe(12.5);

    expect(read.tilt).toBe(-1);
  });

  test("the mirrored 25-pt spread clamps at +1", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA3", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR2", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR3", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
      ],
      {
        FA1: postJumpBars(144),
        FA2: postJumpBars(144),
        FA3: postJumpBars(144),
        FR1: postJumpBars(112),
        FR2: postJumpBars(112),
        FR3: postJumpBars(112),
      },
    );

    expect(read.tilt).toBe(1);
  });

  test("3 sampled ADDs but only 2 sampled REMOVEs → tilt WITHHELD (the ≥ 3 rule is per kind)", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA3", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR2", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
      ],
      {
        FA1: postJumpBars(136),
        FA2: postJumpBars(136),
        FA3: postJumpBars(136),
        FR1: postJumpBars(120),
        FR2: postJumpBars(120),
      },
    );
    expect(read.addPostDriftMedianPct).toBe(6.25);
    expect(read.removePostDriftMedianPct).toBe(-6.25);
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("WITHHELD");
    expect(read.verdict).toContain("2 sampled REMOVEs");
  });

  test("an unsampled event never blocks the tilt: 3 sampled + 1 unsampled REMOVE still tilts", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA3", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR2", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FR3", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "SYNTHGHOST", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
      ],
      {
        FA1: postJumpBars(136),
        FA2: postJumpBars(136),
        FA3: postJumpBars(136),
        FR1: postJumpBars(120),
        FR2: postJumpBars(120),
        FR3: postJumpBars(120),

      },
    );
    expect(read.removes).toHaveLength(4);
    expect(read.removes[3].ticker).toBe("SYNTHGHOST");
    expect(read.removes[3].sample).toBe(false);
    expect(read.removePostDriftMedianPct).toBe(-6.25);
    expect(read.tilt).toBe(0.625);
  });
});

describe("REBALANCE FLOW — degenerate inputs & honesty notes", () => {
  test("empty event set → empty reads, null medians/tilt, honest verdict", () => {
    const read = rebalanceFlowRead([], {});
    expect(read.adds).toHaveLength(0);
    expect(read.removes).toHaveLength(0);
    expect(read.addPostDriftMedianPct).toBeNull();
    expect(read.removePostDriftMedianPct).toBeNull();
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("No index-rebalance events");
    expect(read.notes.length).toBeGreaterThan(0);
  });

  test("the honesty notes ride every read (public knowledge, bounded ETF flows, measures-never-assumes)", () => {
    const read = rebalanceFlowRead([], {});
    expect(read.notes.some((n) => n.includes("PUBLIC knowledge"))).toBe(true);
    expect(read.notes.some((n) => n.includes("real but bounded"))).toBe(true);
    expect(read.notes.some((n) => n.includes("MEASURES"))).toBe(true);
    expect(read.notes.some((n) => n.includes("÷ 20"))).toBe(true);
  });

  test("events partition into adds/removes preserving input order", () => {
    const read = rebalanceFlowRead(
      [
        { ticker: "FR1", kind: "REMOVE", effectiveDateKey: "2025-01-22" },
        { ticker: "FA1", kind: "ADD", effectiveDateKey: "2025-01-22" },
        { ticker: "FA2", kind: "ADD", effectiveDateKey: "2025-01-22" },
      ],
      { FA1: postJumpBars(136), FA2: postJumpBars(136), FR1: postJumpBars(120) },
    );
    expect(read.removes.map((s) => s.ticker)).toEqual(["FR1"]);
    expect(read.adds.map((s) => s.ticker)).toEqual(["FA1", "FA2"]);
  });
});
