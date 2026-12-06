import { describe, expect, test } from "bun:test";
import {
  computePead,
  fyEndClose,
  universeMedianFyOverFyDriftPct,
  quarterEndClose,
  firstCloseOnOrAfter,
  buildQuarterlyPeadSection,
  PEAD_LABEL,
  PEAD_QUARTER_LABEL,
  PEAD_QUARTER_REAL_LABEL,
  type QuarterlyPeadInputs,
  type QuarterlyWindowInput,
} from "../../src/lib/engine/pead";
import {
  fy,
  profile,
  compounderProfile,
  approx,
} from "./fixtures";

function histRows(pe: (number | null)[], eps: (number | null)[], startYear = 2018) {
  return pe.map((p, i) =>
    fy({
      fiscalYear: `FY${startYear + i}`,
      year: startYear + i,
      histPe: p,
      eps: eps[i],
      revenue: 100 + i * 10,
      pat: 10,
    })
  );
}

describe("PEAD — fyEndClose", () => {
  test("industrial close = histPe × EPS", () => {
    expect(fyEndClose(fy({ histPe: 20, eps: 50 }), "industrial")).toBe(1000);
  });

  test("financial close = histPb × book per share", () => {
    expect(fyEndClose(fy({ histPb: 2.5, equity: 200, shares: 10 }), "financial")).toBe(50);
  });

  test("missing marks → null (never a guess)", () => {
    expect(fyEndClose(fy({ histPe: null, eps: 50 }), "industrial")).toBeNull();
    expect(fyEndClose(fy({ histPe: 20, eps: null }), "industrial")).toBeNull();
    expect(fyEndClose(fy({ histPb: 2, equity: null, shares: 10 }), "financial")).toBeNull();
    expect(fyEndClose(fy({ histPb: 2, equity: 100, shares: null }), "financial")).toBeNull();
  });

  test("non-positive inputs → null (loss years carry no P/E close)", () => {
    expect(fyEndClose(fy({ histPe: 20, eps: -5 }), "industrial")).toBeNull();
    expect(fyEndClose(fy({ histPe: 0, eps: 5 }), "industrial")).toBeNull();
    expect(fyEndClose(fy({ histPb: 2, equity: -50, shares: 10 }), "financial")).toBeNull();
  });
});

describe("PEAD — computePead", () => {
  test("windows: drift math exact, hit rate and average computed", () => {
    const rows = histRows([10, 12, 11, 13], [5, 5, 5, 5]);
    const r = computePead(profile(), rows)!;
    expect(r).not.toBeNull();
    expect(r.label).toBe(PEAD_LABEL);
    expect(r.windows).toHaveLength(4);
    const withDrift = r.windows.filter((w) => w.driftPct != null);
    expect(withDrift).toHaveLength(3);
    expect(approx(withDrift[0].driftPct, 20, 0.01)).toBe(true);
    expect(approx(withDrift[1].driftPct, -8.333, 0.01)).toBe(true);
    expect(approx(withDrift[2].driftPct, 18.18, 0.01)).toBe(true);

    expect(approx(r.hitRatePct, 66.7, 0.1)).toBe(true);
    expect(approx(r.avgDriftPct, (20 - 8.3333 + 18.1818) / 3, 0.01)).toBe(true);
  });

  test("vsUniversePct requires the universe median; null without it", () => {
    const rows = histRows([10, 12, 11, 13], [5, 5, 5, 5]);
    const without = computePead(profile(), rows)!;
    expect(without.universeMedianDriftPct).toBeNull();
    expect(without.windows.every((w) => w.vsUniversePct === null)).toBe(true);
    expect(without.why).toContain("No universe median");

    const withMed = computePead(profile(), rows, 10)!;
    expect(withMed.universeMedianDriftPct).toBe(10);
    expect(approx(withMed.windows[0].vsUniversePct, 10, 0.01)).toBe(true);
    expect(approx(withMed.windows[1].vsUniversePct, -18.33, 0.01)).toBe(true);
  });

  test("non-adjacent FY years are skipped (a 2-year jump is not 12m drift)", () => {
    const rows = [
      fy({ fiscalYear: "FY2022", year: 2022, histPe: 10, eps: 5 }),
      fy({ fiscalYear: "FY2024", year: 2024, histPe: 12, eps: 5 }),
      fy({ fiscalYear: "FY2025", year: 2025, histPe: 13, eps: 5 }),
    ];
    const r = computePead(profile(), rows)!;
    const w2024 = r.windows.find((w) => w.fy === "FY2024");
    expect(w2024?.driftPct).not.toBeNull();
    const w2022 = r.windows.find((w) => w.fy === "FY2022");
    expect(w2022?.closeNext).toBeNull();
    expect(w2022?.driftPct).toBeNull();
  });

  test("no FY-end marks at all → null result (compounder fixture has none)", () => {
    const r = computePead(compounderProfile(), [{ ...mke() }].concat([]));
    expect(r).toBeNull();

    function mke() {
      return fy({ fiscalYear: "FY2024", year: 2024, revenue: 100 });
    }
  });

  test("the approximation banner is always present", () => {
    const rows = histRows([10, 12], [5, 5]);
    const r = computePead(profile(), rows)!;
    expect(r.label).toBe(
      "FY-END CLOSE APPROXIMATION — post-ANNUAL-result drift, not a quarterly PEAD study"
    );
    expect(r.why).toContain("FY-END CLOSE APPROXIMATION");
    expect(r.why).toContain("NOT resolved");
  });
});

describe("PEAD — universe median helper", () => {
  const co = (peA: number, peB: number) => ({
    companyType: "industrial" as const,
    financials: histRows([peA, peB], [5, 5]),
  });

  test("median of all adjacent close pairs across companies (≥5 observations)", () => {

    const med = universeMedianFyOverFyDriftPct([
      co(10, 12),
      co(20, 18),
      co(10, 10.5),
      co(10, 10.8),
      co(10, 11.2),
    ]);
    expect(approx(med, 8, 0.05)).toBe(true);
  });

  test("financial companies contribute through the P/B close", () => {
    const bank = {
      companyType: "financial" as const,
      financials: [
        fy({ fiscalYear: "FY2024", year: 2024, histPb: 2, equity: 100, shares: 10 }),
        fy({ fiscalYear: "FY2025", year: 2025, histPb: 2.2, equity: 100, shares: 10 }),
      ],
    };

    const med = universeMedianFyOverFyDriftPct([bank, co(10, 12), co(20, 18), co(10, 10.8), co(10, 11.2)]);
    expect(approx(med, 10, 0.05)).toBe(true);
  });

  test("fewer than 5 observations → null (never noise)", () => {
    const one = { companyType: "industrial" as const, financials: histRows([10, 12], [5, 5]) };
    expect(universeMedianFyOverFyDriftPct([one])).toBeNull();
    expect(universeMedianFyOverFyDriftPct([])).toBeNull();
  });

  test("companies with no marks contribute nothing (no crash)", () => {
    const empty = { companyType: "industrial" as const, financials: [fy({ year: 2024 })] };
    const a = { companyType: "industrial" as const, financials: histRows([10, 12], [5, 5]) };
    expect(universeMedianFyOverFyDriftPct([empty, a])).toBeNull();
  });
});

function qEnd(fy: number, quarter: number): string {
  if (quarter === 1) return `${fy - 1}-06-30`;
  if (quarter === 2) return `${fy - 1}-09-30`;
  if (quarter === 3) return `${fy - 1}-12-31`;
  return `${fy}-03-31`;
}

function qLabel(fy: number, quarter: number): string {
  if (quarter === 1) return `Jun ${fy - 1}`;
  if (quarter === 2) return `Sep ${fy - 1}`;
  if (quarter === 3) return `Dec ${fy - 1}`;
  return `Mar ${fy}`;
}

function qrow(
  fy: number,
  quarter: number,
  over: Partial<QuarterlyWindowInput> = {},
): QuarterlyWindowInput {
  return {
    fy,
    quarter,
    periodLabel: qLabel(fy, quarter),
    periodEndKey: qEnd(fy, quarter),
    revenueCr: 100 * quarter,
    patCr: 10,
    opmPct: 20,
    eps: 5,
    ...over,
  };
}

function closesAt(pairs: [string, number][]): { dateKey: string; close: number }[] {
  return pairs
    .slice()
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, close]) => ({ dateKey, close }));
}

describe("PEAD — quarterEndClose (the stored-close lookup)", () => {
  const asc = closesAt([
    ["2025-09-16", 90],
    ["2025-09-20", 95],
    ["2025-09-28", 97],
    ["2025-09-30", 100],
    ["2025-10-01", 111],
  ]);

  test("the close ON the period end wins", () => {
    expect(quarterEndClose("2025-09-30", asc)).toBe(100);
  });

  test("no close on the day → the LAST stored close within the 14 days before it", () => {
    const noExact = asc.filter((c) => c.dateKey !== "2025-09-30");
    expect(quarterEndClose("2025-09-30", noExact)).toBe(97);
  });

  test("a close 15 days before is OUT of the window; only 14 days reaches", () => {
    const only15 = closesAt([["2025-09-15", 88]]);
    expect(quarterEndClose("2025-09-30", only15)).toBeNull();
    const only14 = closesAt([["2025-09-16", 89]]);
    expect(quarterEndClose("2025-09-30", only14)).toBe(89);
  });

  test("a close AFTER the period end is NEVER used (never interpolated forward)", () => {
    const onlyAfter = closesAt([["2025-10-01", 111]]);
    expect(quarterEndClose("2025-09-30", onlyAfter)).toBeNull();
  });

  test("nothing stored at all → null", () => {
    expect(quarterEndClose("2025-09-30", [])).toBeNull();
  });
});

describe("PEAD — buildQuarterlyPeadSection (adjacency, drift, SUE-lite)", () => {
  test("adjacent quarters drift end-to-end; the Mar→Jun FY-wrap IS adjacent", () => {
    const quarters = [
      qrow(2026, 1),
      qrow(2026, 2),
      qrow(2026, 3),
      qrow(2026, 4),
      qrow(2027, 1),
    ];
    const closes = closesAt([
      ["2025-06-30", 100],
      ["2025-09-30", 110],
      ["2025-12-31", 121],
      ["2026-03-31", 108],
      ["2026-06-30", 120],
    ]);
    const s = buildQuarterlyPeadSection({ quarters, closes })!;
    expect(s).not.toBeNull();
    expect(s.label).toBe(PEAD_QUARTER_LABEL);
    expect(s.windows).toHaveLength(5);
    const [w1, w2, w3, w4] = s.windows;
    expect(approx(w1!.driftPct, 10, 0.01)).toBe(true);
    expect(approx(w2!.driftPct, 10, 0.01)).toBe(true);
    expect(approx(w3!.driftPct, 108 / 121 * 100 - 100, 0.01)).toBe(true);
    expect(approx(w4!.driftPct, 120 / 108 * 100 - 100, 0.01)).toBe(true);
    expect(s.windowsWithDrift).toBe(4);
    expect(approx(s.hitRatePct, 75, 0.1)).toBe(true);

    expect(s.windows[4]!.closeNext).toBeNull();
    expect(s.windows[4]!.driftPct).toBeNull();
  });

  test("a missing quarter SKIPS the window — never stretched across the gap", () => {
    const quarters = [
      qrow(2026, 1),
      qrow(2026, 3),
      qrow(2026, 4),
    ];
    const closes = closesAt([
      ["2025-06-30", 100],
      ["2025-09-30", 110],
      ["2025-12-31", 121],
      ["2026-03-31", 108],
    ]);
    const s = buildQuarterlyPeadSection({ quarters, closes })!;
    const jun = s.windows.find((w) => w.quarter === 1 && w.fy === 2026)!;

    expect(jun.closeNext).toBeNull();
    expect(jun.driftPct).toBeNull();
    const dec = s.windows.find((w) => w.quarter === 3 && w.fy === 2026)!;
    expect(approx(dec.driftPct, 108 / 121 * 100 - 100, 0.01)).toBe(true);
  });

  test("quarters with no stored close render honestly null (never interpolated)", () => {
    const s = buildQuarterlyPeadSection({ quarters: [qrow(2026, 1), qrow(2026, 2)], closes: [] })!;
    expect(s.windows.every((w) => w.closeAtResult === null && w.driftPct === null)).toBe(true);
    expect(s.hitRatePct).toBeNull();
    expect(s.avgDriftPct).toBeNull();
    expect(s.why).toContain("No complete drift window");
    expect(s.why).toContain("never interpolated");
  });

  test("SUE-lite: PAT YoY vs the same quarter's earlier YoY history (≥ 3, sample std)", () => {

    const quarters = [
      qrow(2022, 2, { patCr: 100 }),
      qrow(2023, 2, { patCr: 110 }),
      qrow(2024, 2, { patCr: 132 }),
      qrow(2025, 2, { patCr: 145.2 }),
      qrow(2026, 2, { patCr: 180 }),
    ];
    const s = buildQuarterlyPeadSection({ quarters, closes: [] })!;
    const w23 = s.windows.find((w) => w.fy === 2023)!;
    const w24 = s.windows.find((w) => w.fy === 2024)!;
    const w25 = s.windows.find((w) => w.fy === 2025)!;
    const w26 = s.windows.find((w) => w.fy === 2026)!;

    expect(w23.sueLite).toBeNull();
    expect(w24.sueLite).toBeNull();
    expect(w25.sueLite).toBeNull();

    expect(w26.patYoyPct).not.toBeNull();
    expect(approx(w26.sueLite, 1.84, 0.02)).toBe(true);
  });

  test("SUE-lite honesty: zero-variance history → null (never a division by zero)", () => {
    const quarters = [
      qrow(2022, 2, { patCr: 100 }),
      qrow(2023, 2, { patCr: 110 }),
      qrow(2024, 2, { patCr: 121 }),
      qrow(2025, 2, { patCr: 133.1 }),
      qrow(2026, 2, { patCr: 146.41 }),
    ];
    const s = buildQuarterlyPeadSection({ quarters, closes: [] })!;
    expect(s.windows[s.windows.length - 1]!.sueLite).toBeNull();
  });

  test("PAT YoY needs the SAME quarter of the prior FY (a prior-year loss or blank → null)", () => {
    const quarters = [
      qrow(2025, 2, { patCr: 100 }),
      qrow(2026, 2, { patCr: 120 }),
      qrow(2026, 3, { patCr: 50 }),
    ];
    const s = buildQuarterlyPeadSection({ quarters, closes: [] })!;
    const w26q2 = s.windows.find((w) => w.fy === 2026 && w.quarter === 2)!;
    expect(approx(w26q2.patYoyPct, 20, 0.01)).toBe(true);
    const w26q3 = s.windows.find((w) => w.fy === 2026 && w.quarter === 3)!;
    expect(w26q3.patYoyPct).toBeNull();
  });

  test("the honesty banner is always present — announcement dates NOT stored", () => {
    expect(PEAD_QUARTER_LABEL).toContain("announcement dates not stored");
    expect(PEAD_QUARTER_LABEL).toContain("quarter end");
    expect(PEAD_QUARTER_LABEL).toContain("not classic PEAD");
    const s = buildQuarterlyPeadSection({ quarters: [qrow(2026, 1)], closes: closesAt([["2025-06-30", 100]]) })!;
    expect(s.why).toContain("SUE-lite");
    expect(s.why).toContain("quarter end");
  });

  test("no quarters supplied → null section (the annual-only path)", () => {
    expect(buildQuarterlyPeadSection(undefined)).toBeNull();
    expect(buildQuarterlyPeadSection(null)).toBeNull();
    expect(buildQuarterlyPeadSection({ quarters: [], closes: [] })).toBeNull();
  });
});

describe("PEAD — computePead with quarterly inputs (the caller wiring)", () => {
  const rows = histRows([10, 12, 11, 13], [5, 5, 5, 5]);

  test("no quarterly input → the annual result byte-for-byte (old callers keep working)", () => {
    const a = computePead(profile(), rows);
    const b = computePead(profile(), rows, null, null);
    const c = computePead(profile(), rows, null, { quarters: [], closes: [] });
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(a!.quarterly).toBeUndefined();
  });

  test("quarterly input attaches the section; annual part unchanged", () => {
    const inputs: QuarterlyPeadInputs = {
      quarters: [qrow(2026, 1), qrow(2026, 2)],
      closes: closesAt([
        ["2025-06-30", 100],
        ["2025-09-30", 110],
      ]),
    };
    const r = computePead(profile(), rows, null, inputs)!;
    expect(r.quarterly).toBeDefined();
    expect(r.quarterly!.windows).toHaveLength(2);
    expect(approx(r.quarterly!.windows[0]!.driftPct, 10, 0.01)).toBe(true);

    const bare = computePead(profile(), rows)!;
    expect(r.windows).toEqual(bare.windows);
    expect(r.hitRatePct).toBe(bare.hitRatePct);
    expect(r.avgDriftPct).toBe(bare.avgDriftPct);
    expect(r.label).toBe(PEAD_LABEL);
  });

  test("quarterly data alone (no annual marks) still yields an honest result", () => {
    const noMarks = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 100, pat: 10 })];
    const inputs: QuarterlyPeadInputs = {
      quarters: [qrow(2026, 1), qrow(2026, 2)],
      closes: closesAt([
        ["2025-06-30", 100],
        ["2025-09-30", 90],
      ]),
    };

    expect(computePead(profile(), noMarks)).toBeNull();

    const r = computePead(profile(), noMarks, null, inputs)!;
    expect(r).not.toBeNull();
    expect(r.windows).toEqual([]);
    expect(r.hitRatePct).toBeNull();
    expect(r.avgDriftPct).toBeNull();
    expect(r.quarterly!.windows).toHaveLength(2);
    expect(approx(r.quarterly!.windows[0]!.driftPct, -10, 0.01)).toBe(true);
    expect(r.why).toContain("No usable FY-end valuation marks");
  });

  test("nothing computable anywhere → null (unchanged contract)", () => {
    const noMarks = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 100 })];
    expect(computePead(profile(), noMarks, null, null)).toBeNull();
    expect(computePead(profile(), noMarks, null, { quarters: [], closes: [] })).toBeNull();
  });
});

describe("PEAD — firstCloseOnOrAfter (Task 25-d announcement anchor lookup)", () => {
  const asc = closesAt([
    ["2025-07-14", 99],
    ["2025-07-15", 100],
    ["2025-07-20", 104],
    ["2025-08-30", 108],
  ]);

  test("the close ON the announcement date wins", () => {
    expect(firstCloseOnOrAfter("2025-07-15", asc)).toBe(100);
  });

  test("no close on the day → the FIRST close after it, within the 14-day look", () => {
    expect(firstCloseOnOrAfter("2025-07-16", asc)).toBe(104);

    expect(firstCloseOnOrAfter("2025-08-16", asc)).toBe(108);
    expect(firstCloseOnOrAfter("2025-08-15", asc)).toBeNull();
  });

  test("a close BEFORE the anchor is NEVER used; nothing after → null", () => {
    expect(firstCloseOnOrAfter("2025-09-01", asc)).toBeNull();
    expect(firstCloseOnOrAfter("2025-07-15", [])).toBeNull();

    expect(firstCloseOnOrAfter("garbage", asc)).toBeNull();
  });
});

describe("PEAD — announcement-anchored quarterly drift (Task 25-d / P3)", () => {

  const linkedCloses = closesAt([
    ["2025-06-30", 95],
    ["2025-07-14", 99],
    ["2025-07-15", 100],
    ["2025-09-30", 110],
    ["2025-10-15", 112],
  ]);

  test("linked window: first close ON/after the announcement → same window LENGTH forward", () => {
    const s = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: "2025-07-15" }), qrow(2026, 2)],
      closes: linkedCloses,
    })!;
    const w1 = s.windows[0]!;
    expect(w1.anchor).toBe("announcement");
    expect(w1.announcementDate).toBe("2025-07-15");
    expect(w1.closeAtResult).toBe(100);
    expect(w1.closeNext).toBe(112);
    expect(approx(w1.driftPct, 12, 0.01)).toBe(true);

    expect(s.label).toContain("ANNOUNCEMENT-DATE MEASUREMENT");
    expect(s.label).toContain("1 of 1");
    expect(s.linkedQuarters).toBe(1);
    expect(s.measuredFromAnnouncements).toBe(1);
    expect(s.why).toContain("measured from actual announcement dates");

    const w2 = s.windows[1]!;
    expect(w2.anchor).toBeUndefined();
    expect("announcementDate" in w2).toBe(false);
    expect(w2.closeAtResult).toBe(110);
  });

  test("fallback path byte-identical: no announcement dates ⇒ legacy label, windows and NO new keys", () => {
    const legacy = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1), qrow(2026, 2)],
      closes: linkedCloses,
    })!;
    expect(legacy.label).toBe(PEAD_QUARTER_LABEL);
    expect("linkedQuarters" in legacy).toBe(false);
    expect("measuredFromAnnouncements" in legacy).toBe(false);
    for (const w of legacy.windows) {
      expect("announcementDate" in w).toBe(false);
      expect("anchor" in w).toBe(false);
    }

    expect(legacy.windows[0]!.closeAtResult).toBe(95);
    expect(legacy.windows[0]!.closeNext).toBe(110);
    expect(approx(legacy.windows[0]!.driftPct, 110 / 95 * 100 - 100, 0.01)).toBe(true);

    const explicitNull = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: null }), qrow(2026, 2)],
      closes: linkedCloses,
    })!;
    expect(explicitNull).toEqual(legacy);

    const garbage = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: "not-a-date" }), qrow(2026, 2)],
      closes: linkedCloses,
    })!;
    expect(garbage.label).toBe(PEAD_QUARTER_LABEL);
  });

  test("mixed record: some windows announcement-anchored, some quarter-end ⇒ honest X-of-Y + MIXED note", () => {

    const s = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: "2025-07-15" }), qrow(2026, 2), qrow(2026, 3)],
      closes: closesAt([
        ["2025-07-15", 100],
        ["2025-09-30", 110],
        ["2025-10-15", 112],
        ["2025-12-31", 121],
      ]),
    })!;
    expect(s.label).toContain("1 of 2");
    expect(s.why).toContain("MIXED RECORD");
    expect(s.measuredFromAnnouncements).toBe(1);
    expect(s.windowsWithDrift).toBe(2);

    const w2 = s.windows[1]!;
    expect(w2.anchor).toBeUndefined();
    expect(approx(w2.driftPct, 121 / 110 * 100 - 100, 0.01)).toBe(true);
  });

  test("a fresh announcement with no stored close after it → anchor close null, drift null (never interpolated)", () => {
    const s = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: "2025-07-15" }), qrow(2026, 2)],
      closes: closesAt([["2025-06-30", 95]]),
    })!;
    const w1 = s.windows[0]!;
    expect(w1.anchor).toBe("announcement");
    expect(w1.closeAtResult).toBeNull();
    expect(w1.driftPct).toBeNull();
    expect(s.why).toContain("No complete drift window");
  });

  test("a non-adjacent next quarter never stretches an announcement-anchored window", () => {

    const s = buildQuarterlyPeadSection({
      quarters: [qrow(2026, 1, { announcementDate: "2025-07-15" }), qrow(2026, 3)],
      closes: linkedCloses,
    })!;
    const w1 = s.windows[0]!;
    expect(w1.anchor).toBe("announcement");
    expect(w1.closeNext).toBeNull();
    expect(w1.driftPct).toBeNull();
  });

  test("computePead passes the announcement anchoring through to the full result", () => {
    const rows = histRows([10, 12, 11, 13], [5, 5, 5, 5]);
    const r = computePead(profile(), rows, null, {
      quarters: [qrow(2026, 1, { announcementDate: "2025-07-15" }), qrow(2026, 2)],
      closes: linkedCloses,
    })!;
    expect(r.quarterly).toBeDefined();
    expect(r.quarterly!.label).toContain("ANNOUNCEMENT-DATE MEASUREMENT");
    expect(r.quarterly!.windows[0]!.anchor).toBe("announcement");

    expect(PEAD_QUARTER_REAL_LABEL).toContain("actual announcement dates");
    expect(PEAD_QUARTER_LABEL).toContain("announcement dates not stored");
  });
});
