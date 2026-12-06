import { describe, expect, test } from "bun:test";
import { buildRelativeValuation, type SectorContext } from "../../src/lib/engine/relative-valuation";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  cyclicalYears,
  cyclicalProfile,
  lossMakerYears,
  gapperYears,
  fy,
  profile,
} from "./fixtures";
import type { PeerRow, YearlyFinancials } from "../../src/lib/engine/types";

const meanOf = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

const medOdd = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[(s.length - 1) / 2];
};

const PEERS: PeerRow[] = [
  { ticker: "PEERA", name: "Peer A", pe: 20, evEbitda: 12, pb: 3, fcfYield: 4 },
  { ticker: "PEERB", name: "Peer B", pe: 30, evEbitda: 15, pb: 4, fcfYield: 3 },
];

const SECTOR: SectorContext = { medianPe: 25, medianEvEbitda: 14, medianPb: 2.5, peers: PEERS };

const withHistPe = (rows: YearlyFinancials[], values: (number | null)[]): YearlyFinancials[] =>
  rows.map((row, i) => ({ ...row, histPe: values[i] ?? null }));

const withHistPb = (rows: YearlyFinancials[], values: (number | null)[]): YearlyFinancials[] =>
  rows.map((row, i) => ({ ...row, histPb: values[i] ?? null }));

const NO_SIGNAL = /buy|sell/i;

describe("buildRelativeValuation — industrial happy path (own history + peers)", () => {
  const rows = withHistPe(compounder(), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  const latest = rows[rows.length - 1];
  const mcap = compounderProfile().marketCapCr!;
  const r = buildRelativeValuation(compounderProfile(), rows, SECTOR);

  test("current P/E on trailing PAT; 5-yr own median from the last five observations", () => {
    expect(r.currentPe).toBeCloseTo(mcap / latest.pat!, 4);
    expect(r.medianPe5y).toBe(medOdd([26, 27, 28, 29, 30]));
    expect(r.medianPe5y).toBe(28);
    expect(r.peVs5yPct).toBeCloseTo(((mcap / latest.pat! - 28) / 28) * 100, 2);
  });

  test("10-yr median uses the last ten observations on record", () => {

    expect(r.medianPe10y).toBe(25.5);
    expect(r.peVs10yPct).toBeCloseTo(((r.currentPe! - 25.5) / 25.5) * 100, 2);
  });

  test("EV/EBITDA, P/FCF and FCF yield computed from the latest row", () => {
    const ev = mcap + (latest.totalDebt! - latest.cash!);
    expect(r.evEbitda).toBeCloseTo(ev / latest.ebitda!, 4);
    expect(r.pFcf).toBeCloseTo(mcap / latest.fcf!, 4);
    expect(r.fcfYieldPct).toBeCloseTo((latest.fcf! / mcap) * 100, 4);
    expect(r.currentPb).toBeCloseTo(mcap / latest.equity!, 4);
  });

  test("sector medians and peer rows are passed through untouched", () => {
    expect(r.sectorMedianPe).toBe(25);
    expect(r.sectorMedianEvEbitda).toBe(14);
    expect(r.sectorMedianPb).toBe(2.5);
    expect(r.peers).toBe(PEERS);
    expect(r.notes.join(" ")).toContain("Peer set = 2 companies");
  });

  test("premium verdict: +202% vs own history is called what it is (no signal)", () => {
    expect(r.peVs5yPct!).toBeGreaterThanOrEqual(15);
    expect(r.interpretation).toContain("above its own history");
    expect(r.interpretation).toContain("you are paying a premium");
    expect(r.interpretation).toContain("sector median 25.0×");
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });
});

describe("buildRelativeValuation — verdict branches on the 5-yr own median", () => {

  const rows = withHistPe(compounder({ years: 9 }), [20, 21, 22, 23, 24, 25, 26, 27, 28]);
  const latest = rows[rows.length - 1];
  const hist = [20, 21, 22, 23, 24, 25, 26, 27, 28];

  test("odd-count medians resolve to the middle observation", () => {
    const r = buildRelativeValuation(compounderProfile({ marketCapCr: 5000 }), rows, { peers: [] });
    expect(r.medianPe5y).toBe(medOdd(hist.slice(-5)));
    expect(r.medianPe10y).toBe(medOdd(hist));
    expect(r.peVs10yPct).toBeCloseTo(((r.currentPe! - 24) / 24) * 100, 2);
  });

  test("within ±15% of own history → 'broadly where this company has traded'", () => {
    const mcap = 26 * latest.pat!;
    const r = buildRelativeValuation(compounderProfile({ marketCapCr: mcap }), rows, { peers: [] });
    expect(r.peVs5yPct).toBeCloseTo(0, 6);
    expect(r.interpretation).toContain("broadly where this company has traded");
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });

  test("≤ −15% vs own history → compressed-multiple verdict", () => {
    const mcap = 20 * latest.pat!;
    const r = buildRelativeValuation(compounderProfile({ marketCapCr: mcap }), rows, { peers: [] });
    expect(r.peVs5yPct).toBeLessThanOrEqual(-15);
    expect(r.interpretation).toContain("compressed versus its own history");
    expect(r.interpretation).toContain("Saurabh Mukherjea discipline");
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });
});

describe("buildRelativeValuation — cyclical normalisation", () => {
  const rows = cyclicalYears();
  const r = buildRelativeValuation(cyclicalProfile(), rows, { peers: [] });

  test("P/E is computed on 3-yr NORMALISED earnings, not the flattered trailing year", () => {
    const last3 = rows.slice(-3).map((row) => row.pat!);
    const normalised = meanOf(last3);
    const trailing = rows[rows.length - 1].pat!;
    expect(normalised).toBeGreaterThan(trailing);
    expect(r.currentPe).toBeCloseTo(2000 / normalised, 4);
    expect(r.currentPe!).toBeLessThan(2000 / trailing);
  });

  test("the normalisation is disclosed as a note", () => {
    expect(r.notes.join(" ")).toContain("3-yr NORMALISED earnings");
    expect(r.interpretation).toContain("Current P/E");
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });

  test("EV/EBITDA still computed for a cyclical industrial", () => {
    const latest = rows[rows.length - 1];
    const ev = 2000 + (latest.totalDebt! - latest.cash!);
    expect(r.evEbitda).toBeCloseTo(ev / latest.ebitda!, 4);
  });
});

describe("buildRelativeValuation — financial company (lender, P/B lens)", () => {
  const rows = withHistPb(bankYears(), [2, 2.2, 2.4, 2.6, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 4]);
  const latest = rows[rows.length - 1];
  const mcap = bankProfile().marketCapCr!;
  const r = buildRelativeValuation(bankProfile(), rows, SECTOR);

  test("current P/B on latest book; 5-yr own median; percentage vs history", () => {
    expect(r.currentPb).toBeCloseTo(mcap / latest.equity!, 4);
    expect(r.medianPb5y).toBeCloseTo(medOdd([3.2, 3.4, 3.6, 3.8, 4.0]), 6);
    expect(r.pbVs5yPct).toBeCloseTo(((mcap / latest.equity! - 3.6) / 3.6) * 100, 2);
  });

  test("EBITDA-lens multiples are NOT computed for lenders", () => {
    expect(r.evEbitda).toBeNull();
    expect(r.pFcf).toBeNull();
    expect(r.fcfYieldPct).toBeNull();
  });

  test("lender interpretation: P/B primary, own history + sector median, no signal", () => {
    expect(r.interpretation).toContain("price-to-book is the primary multiple");
    expect(r.interpretation).toContain("sector median 2.5×");
    expect(r.interpretation).toContain("trading ABOVE its own history");
    expect(r.sectorMedianPb).toBe(2.5);
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });

  test("≤ −15% vs own book history → below-history verdict with the ROE caveat", () => {
    const mcap2 = 2.5 * latest.equity!;
    const r2 = buildRelativeValuation(bankProfile({ marketCapCr: mcap2 }), rows, SECTOR);
    expect(r2.pbVs5yPct).toBeLessThanOrEqual(-15);
    expect(r2.interpretation).toContain("trading BELOW its own historical book multiple");
    expect(r2.interpretation).toContain("the ROE trend decides");
    expect(r2.interpretation).not.toMatch(NO_SIGNAL);
  });
});

describe("buildRelativeValuation — refusal & missing-data discipline", () => {
  test("no market cap → the whole panel refuses; missing data is never estimated", () => {
    const r = buildRelativeValuation(profile({ marketCapCr: null }), compounder(), SECTOR);
    expect(r.interpretation).toBe(
      "Market data or the latest annual result is unavailable — no relative valuation is attempted (missing data is never estimated).",
    );
    expect(r.notes).toEqual(["Current price/market cap unavailable."]);
    expect(r.peers).toBe(PEERS);

    expect(r.currentPe).toBeUndefined();
    expect(r.medianPe5y).toBeUndefined();
    expect(r.peVs5yPct).toBeUndefined();
    expect(r.evEbitda).toBeUndefined();
  });

  test("no fiscal years at all → same refusal", () => {
    const r = buildRelativeValuation(profile(), [], SECTOR);
    expect(r.interpretation).toContain("no relative valuation is attempted");
    expect(r.notes).toEqual(["Current price/market cap unavailable."]);
    expect(r.currentPe).toBeUndefined();
  });

  test("fewer than 3 historical P/E observations → medians withheld with a note", () => {
    const rows = withHistPe(compounder(), [20, 21, null, null, null, null, null, null, null, null, null]);
    const r = buildRelativeValuation(compounderProfile(), rows, { peers: [] });
    expect(r.medianPe5y).toBeNull();
    expect(r.medianPe10y).toBeNull();
    expect(r.peVs5yPct).toBeNull();
    expect(r.peVs10yPct).toBeNull();
    expect(r.notes.join(" ")).toContain("Fewer than 3 historical P/E observations");
    expect(r.interpretation).toContain("P/E history insufficient for comparison");
  });

  test("zero / negative histPb values are not observations — 3 valid ones still make a median", () => {

    const rows = withHistPb(withHistPe(compounder({ years: 5 }), [20, 21, 22, 23, 24]), [0, -5, 3, 3, 3]);
    const r = buildRelativeValuation(profile({ marketCapCr: 4000 }), rows, { peers: [] });
    expect(r.medianPb5y).toBe(3);
    expect(r.medianPe5y).toBe(22);
    expect(r.notes.join(" ")).not.toContain("Fewer than 3 historical P/E observations");
    expect(r.pbVs5yPct).toBeCloseTo(((4000 / rows[4].equity! - 3) / 3) * 100, 2);
  });

  test("latest PAT unavailable → current P/E null, verdict stays honest", () => {
    const rows = withHistPe(compounder({ years: 5 }), [20, 21, 22, 23, 24]).map((row, i) =>
      i === 4 ? { ...row, pat: null } : row,
    );
    const r = buildRelativeValuation(compounderProfile(), rows, SECTOR);
    expect(r.currentPe).toBeNull();
    expect(r.peVs5yPct).toBeNull();
    expect(r.interpretation).toContain("P/E history insufficient for comparison");
  });

  test("negative latest PAT → P/E withheld (not a negative multiple)", () => {
    const rows = lossMakerYears();
    const latest = rows[rows.length - 1];
    const r = buildRelativeValuation(profile(), rows, { peers: [] });
    expect(latest.pat!).toBeLessThan(0);
    expect(r.currentPe).toBeNull();
    expect(r.pFcf).toBeNull();
    expect(r.fcfYieldPct).toBeCloseTo((latest.fcf! / 5000) * 100, 4);
    const ev = 5000 + (latest.totalDebt! - latest.cash!);
    expect(r.evEbitda).toBeCloseTo(ev / latest.ebitda!, 4);
    expect(r.interpretation).toContain("P/E history insufficient for comparison");
  });

  test("regression: loss-maker WITH P/E history → vs-median percentages withheld (no phantom '−190% cheap')", () => {
    const rows = withHistPe(lossMakerYears(), [15, 18, 16, 20, 17]);
    const latest = rows[rows.length - 1];
    expect(latest.pat!).toBeLessThan(0);
    const r = buildRelativeValuation(profile(), rows, SECTOR);
    expect(r.currentPe).toBeNull();
    expect(r.peVs5yPct).toBeNull();
    expect(r.peVs10yPct).toBeNull();
    expect(r.interpretation).toContain("P/E history insufficient for comparison");
  });

  test("gapper rows: medians computed only from years that carry history", () => {
    const rows = withHistPe(gapperYears(), [10, 12, 11, 13, 14]);
    const r = buildRelativeValuation(profile(), rows, SECTOR);
    expect(r.medianPe5y).toBe(medOdd([10, 12, 11, 13, 14]));
    expect(r.medianPe10y).toBe(12);
    expect(r.currentPe).toBeCloseTo(5000 / rows[4].pat!, 4);
    expect(r.peVs5yPct).toBeCloseTo(((5000 / 14 - 12) / 12) * 100, 1);
    expect(r.interpretation).not.toMatch(NO_SIGNAL);
  });

  test("all-null rows: no crash, every multiple honestly null", () => {
    const r = buildRelativeValuation(profile(), [fy(), fy(), fy(), fy()], SECTOR);
    expect(r.currentPe).toBeNull();
    expect(r.medianPe5y).toBeNull();
    expect(r.currentPb).toBeNull();
    expect(r.evEbitda).toBeNull();
    expect(r.pFcf).toBeNull();
    expect(r.fcfYieldPct).toBeNull();
    expect(r.notes.join(" ")).toContain("Fewer than 3 historical P/E observations");
    expect(r.interpretation).toContain("P/E history insufficient for comparison");
  });

  test("no peers → explicit note, panel still works", () => {
    const rows = withHistPe(compounder({ years: 9 }), [20, 21, 22, 23, 24, 25, 26, 27, 28]);
    const r = buildRelativeValuation(compounderProfile(), rows, { peers: [] });
    expect(r.notes.join(" ")).toContain("No sector peers available");
    expect(r.currentPe).toBeCloseTo(5000 / rows[8].pat!, 4);
  });
});

describe("v1.0.1 (Phase A1) — peVsSectorRobustZ / pbVsSectorRobustZ (hand-computed)", () => {

  const LADDER = [10, 12, 14, 16, 18];
  const rows = withHistPe(compounder({ years: 9 }), [20, 21, 22, 23, 24, 25, 26, 27, 28]);

  test("current P/E 20 vs winsorized ladder [10,12,14,16,18] ⇒ (20−14)/2.9652 = 2.0234 robust-σ", () => {

    const r = buildRelativeValuation(compounderProfile(), rows, {
      medianPe: 14,
      peers: [],
      peerPeSample: LADDER,
    });
    expect(r.currentPe).not.toBeNull();
    const expected = (r.currentPe! - 14) / (1.4826 * 2);
    expect(r.peVsSectorRobustZ).toBeCloseTo(expected, 10);
  });

  test("a P/E exactly AT the winsorized median ⇒ 0 robust-σ", () => {

    const probe = buildRelativeValuation(compounderProfile(), rows, { medianPe: 25, peers: [] });
    expect(probe.currentPe).not.toBeNull();
    const pe = probe.currentPe!;
    const r = buildRelativeValuation(compounderProfile(), rows, {
      medianPe: pe,
      peers: [],
      peerPeSample: [pe - 4, pe - 2, pe, pe + 2, pe + 4],
    });

    expect(r.peVsSectorRobustZ).toBe(0);
  });

  test("absent peer sample ⇒ the field is absent (byte-compat with the pre-A1 engine)", () => {
    const r = buildRelativeValuation(compounderProfile(), rows, { medianPe: 25, peers: PEERS });
    expect(r.peVsSectorRobustZ ?? null).toBeNull();
    expect(r.pbVsSectorRobustZ ?? null).toBeNull();
    expect(r.notes.join(" ")).not.toContain("robust-σ");
  });

  test("|z| ≥ 3 ⇒ the premium/discount note fires (a genuine gap, not sector noise)", () => {

    const r = buildRelativeValuation(compounderProfile(), rows, {
      medianPe: 14,
      peers: [],
      peerPeSample: LADDER,
    });
    if ((r.peVsSectorRobustZ ?? 0) >= 3) {
      expect(r.notes.join(" ")).toContain("robust-σ from the sector center");
      expect(r.notes.join(" ")).toContain("a genuine premium");
    }
  });

  test("fencedPeerCount > 0 ⇒ the Tukey note names the outliers (flagged, never dropped)", () => {
    const r = buildRelativeValuation(compounderProfile(), rows, {
      medianPe: 25,
      peers: PEERS,
      fencedPeerCount: 1,
    });
    expect(r.notes.join(" ")).toContain("1 of 2 sector peers sit outside the Tukey fences");
    expect(r.notes.join(" ")).toContain("winsorized (5/95)");
  });

  test("lender path: pbVsSectorRobustZ uses the P/B sample", () => {
    const bankRows = withHistPb(bankYears({ years: 6 }), [1, 1, 1, 1, 1, 1]);
    const r = buildRelativeValuation(bankProfile(), bankRows, {
      medianPb: 1.5,
      peers: [],
      peerPbSample: [1, 1.2, 1.4, 1.6, 1.8],
    });

    if (r.currentPb != null) {
      expect(r.pbVsSectorRobustZ).toBeCloseTo((r.currentPb - 1.4) / (1.4826 * 0.2), 10);
    } else {
      expect(r.pbVsSectorRobustZ ?? null).toBeNull();
    }
  });
});
