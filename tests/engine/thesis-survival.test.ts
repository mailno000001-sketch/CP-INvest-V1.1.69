import { describe, expect, test } from "bun:test";
import {
  kaplanMeier,
  KM_LADDER_MONTHS,
  KM_MIN_EVENTS,
  KM_MIN_OBSERVATIONS,
  thesisSurvival,
  type SurvivalObservation,
} from "../../src/lib/engine/thesis-survival";

const classic = (): SurvivalObservation[] => [
  { cohort: "TEST", months: 3, event: true },
  { cohort: "TEST", months: 3, event: true },
  { cohort: "TEST", months: 6, event: true },
  { cohort: "TEST", months: 9, event: true },
  { cohort: "TEST", months: 9, event: true },
  { cohort: "TEST", months: 12, event: true },
  { cohort: "TEST", months: 2, event: false },
  { cohort: "TEST", months: 4, event: false },
  { cohort: "TEST", months: 5, event: false },
  { cohort: "TEST", months: 11, event: false },
];

describe("thesis-survival — kaplanMeier (the product-limit estimator)", () => {
  test("the constants: floors 10 observations / 1 event, ladder 12/24/36/60/120", () => {
    expect(KM_MIN_OBSERVATIONS).toBe(10);
    expect(KM_MIN_EVENTS).toBe(1);
    expect([...KM_LADDER_MONTHS]).toEqual([12, 24, 36, 60, 120]);
  });

  test("the classic vector — the FULL hand table pinned (risk sets, factors, survival)", () => {
    const km = kaplanMeier(classic())!;
    expect(km).not.toBeNull();
    expect(km.n).toBe(10);
    expect(km.events).toBe(6);
    expect(km.censored).toBe(4);
    expect(km.maxObservedMonths).toBe(12);
    expect(km.medianSurvivalMonths).toBe(9);

    expect(km.points.map((p) => p.months)).toEqual([3, 6, 9, 12, 24, 36, 60, 120]);

    const at = (m: number) => km.points.find((p) => p.months === m)!;

    expect(at(3).atRisk).toBe(9);
    expect(at(3).events).toBe(2);
    expect(at(3).survival).toBeCloseTo(7 / 9, 12);

    expect(at(6).atRisk).toBe(5);
    expect(at(6).events).toBe(1);
    expect(at(6).survival).toBeCloseTo(28 / 45, 12);

    expect(at(9).atRisk).toBe(4);
    expect(at(9).events).toBe(2);
    expect(at(9).survival).toBeCloseTo(14 / 45, 12);

    expect(at(12).atRisk).toBe(1);
    expect(at(12).events).toBe(1);
    expect(at(12).survival).toBe(0);

    for (const m of [24, 36, 60, 120]) {
      expect(at(m).survival).toBe(0);
      expect(at(m).events).toBe(0);
      expect(at(m).atRisk).toBe(0);
    }

    expect(km.note).toContain("over 10 theses: 6 deaths, 4 censored");
    expect(km.note).toContain("Median thesis survival 9 months");
    expect(km.note).toContain("Observations end at month 12");
    expect(km.note).toContain("NOT evidence of immortality");
  });

  test("all-events (no censoring): 10 deaths at months 1..10 → Ŝ(k) = 1 − k/10 exactly, median 5", () => {

    const obs = Array.from({ length: 10 }, (_, i) => ({ cohort: "C", months: i + 1, event: true }));
    const km = kaplanMeier(obs)!;
    expect(km.censored).toBe(0);
    for (let k = 1; k <= 10; k++) {
      expect(km.points.find((p) => p.months === k)!.survival).toBeCloseTo(1 - k / 10, 12);
    }
    expect(km.medianSurvivalMonths).toBe(5);
  });

  test("an event at month 0 (died at entry) is legitimate: Ŝ(0) = 1 − 1/10 = 0.9", () => {
    const obs: SurvivalObservation[] = [
      { cohort: "C", months: 0, event: true },
      ...Array.from({ length: 9 }, (_, i) => ({ cohort: "C", months: 20 + i, event: false })),
    ];
    const km = kaplanMeier(obs)!;
    const at0 = km.points.find((p) => p.months === 0)!;
    expect(at0.events).toBe(1);
    expect(at0.atRisk).toBe(10);
    expect(at0.survival).toBeCloseTo(0.9, 12);
    expect(km.medianSurvivalMonths).toBeNull();
    expect(km.note).toContain("Median survival NOT reached");
  });

  test("a censoring AT an event month is at risk just before it (the standard convention, pinned)", () => {

    const obs: SurvivalObservation[] = [
      { cohort: "C", months: 6, event: true },
      { cohort: "C", months: 6, event: false },
      ...Array.from({ length: 9 }, (_, i) => ({ cohort: "C", months: 20 + i, event: false })),
    ];
    const km = kaplanMeier(obs)!;
    const at6 = km.points.find((p) => p.months === 6)!;
    expect(at6.atRisk).toBe(11);
    expect(at6.events).toBe(1);
    expect(at6.survival).toBeCloseTo(10 / 11, 12);
  });

  test("floors: zero events → null (a flat curve is meaningless); 9 observations → null; empty/junk → null", () => {

    const allCensored = Array.from({ length: 10 }, (_, i) => ({ cohort: "C", months: 10 + i, event: false }));
    expect(kaplanMeier(allCensored)).toBeNull();

    expect(kaplanMeier(classic().slice(0, 9))).toBeNull();

    const boundary: SurvivalObservation[] = [
      { cohort: "C", months: 5, event: true },
      ...Array.from({ length: 9 }, (_, i) => ({ cohort: "C", months: 20 + i, event: false })),
    ];
    expect(kaplanMeier(boundary)!.n).toBe(10);
    expect(kaplanMeier(boundary)!.events).toBe(1);

    expect(kaplanMeier([])).toBeNull();
    expect(kaplanMeier(undefined as unknown as SurvivalObservation[])).toBeNull();
    expect(kaplanMeier(null as unknown as SurvivalObservation[])).toBeNull();
  });

  test("junk rows are excluded and NAMED (never silently dropped)", () => {

    const obs: SurvivalObservation[] = [
      ...classic(),
      { cohort: "J1", months: -5, event: true },
      { cohort: "", months: 30, event: false },
      { cohort: "J3", months: 30, event: "yes" as unknown as boolean },
    ];
    const km = kaplanMeier(obs)!;
    expect(km.n).toBe(10);
    expect(km.events).toBe(6);
    expect(km.note).toContain("3 of 13 observations excluded");
    expect(km.note).toContain("never guessed");
  });

  test("determinism: the same input twice → deep-equal", () => {
    expect(kaplanMeier(classic())).toEqual(kaplanMeier(classic()));
  });
});

describe("thesis-survival — thesisSurvival (the cohort comparison)", () => {

  const qualityA = (): SurvivalObservation[] => [
    { cohort: "QUALITY-A", months: 30, event: true },
    { cohort: "QUALITY-A", months: 36, event: true },
    ...[25, 26, 28, 29, 32, 34, 38, 40].map((m) => ({ cohort: "QUALITY-A", months: m, event: false })),
  ];

  test("the two-cohort case: quality-A survives past 24, quality-B dies early — the curves SEPARATE", () => {
    const obs = [...qualityA(), ...classic().map((o) => ({ ...o, cohort: "QUALITY-B" }))];
    const r = thesisSurvival(obs)!;
    expect(r).not.toBeNull();

    expect(r.cohorts.map((c) => c.cohort)).toEqual(["QUALITY-A", "QUALITY-B"]);
    expect(r.cohorts.every((c) => c.n === 10)).toBe(true);

    const a = r.cohorts[0].curve!;
    const atA = (m: number) => a.points.find((p) => p.months === m)!;
    expect(atA(30).atRisk).toBe(6);
    expect(atA(30).survival).toBeCloseTo(5 / 6, 12);
    expect(atA(36).survival).toBeCloseTo(5 / 9, 12);
    expect(atA(12).survival).toBe(1);
    expect(atA(24).survival).toBe(1);
    expect(a.medianSurvivalMonths).toBeNull();
    expect(a.maxObservedMonths).toBe(40);

    const b = r.cohorts[1].curve!;
    expect(b.points.find((p) => p.months === 24)!.survival).toBe(0);
    expect(b.medianSurvivalMonths).toBe(9);

    expect(atA(24).survival).toBe(1);
    expect(b.points.find((p) => p.months === 24)!.survival).toBe(0);
    expect(r.note).toContain("Cohort separation at 24 months");
    expect(r.note).toContain("QUALITY-A: Ŝ(24m) 100.0%");
    expect(r.note).toContain("QUALITY-B: Ŝ(24m) 0.0%");
  });

  test("the POOLED curve over both cohorts — the full 20-observation hand table", () => {
    const obs = [...qualityA(), ...classic().map((o) => ({ ...o, cohort: "QUALITY-B" }))];
    const r = thesisSurvival(obs)!;
    const pooled = r.pooled!;
    expect(pooled.n).toBe(20);
    expect(pooled.events).toBe(8);
    expect(pooled.censored).toBe(12);

    const at = (m: number) => pooled.points.find((p) => p.months === m)!;
    expect(at(3).atRisk).toBe(19);
    expect(at(3).survival).toBeCloseTo(17 / 19, 12);
    expect(at(6).atRisk).toBe(15);
    expect(at(6).survival).toBeCloseTo(238 / 285, 12);
    expect(at(9).atRisk).toBe(14);
    expect(at(9).survival).toBeCloseTo(476 / 665, 12);
    expect(at(12).atRisk).toBe(11);
    expect(at(12).survival).toBeCloseTo(952 / 1463, 12);
    expect(at(30).atRisk).toBe(6);
    expect(at(30).survival).toBeCloseTo(2380 / 4389, 12);
    expect(at(36).atRisk).toBe(3);
    expect(at(36).survival).toBeCloseTo(4760 / 13167, 12);
    expect(pooled.medianSurvivalMonths).toBe(36);
    expect(r.note).toContain("Pooled: 8 deaths of 20, median 36 months");
  });

  test("per-cohort floors: a 9-member cohort is REPORTED with curve null, never hidden", () => {
    const obs: SurvivalObservation[] = [
      ...classic().slice(0, 9).map((o) => ({ ...o, cohort: "SMALL" })),
      ...classic().map((o) => ({ ...o, cohort: "BIG" })),
    ];
    const r = thesisSurvival(obs)!;
    expect(r.cohorts.map((c) => c.cohort)).toEqual(["SMALL", "BIG"]);
    const small = r.cohorts[0];
    expect(small.n).toBe(9);
    expect(small.curve).toBeNull();
    expect(r.cohorts[1].curve).not.toBeNull();
    expect(r.note).toContain("SMALL (n=9, curve null below the 10-observation / 1-event floor)");
  });

  test("a 10-member cohort with ZERO deaths → curve null (the honest refusal of an immortal curve)", () => {
    const obs: SurvivalObservation[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ cohort: "NOKILL", months: 30 + i, event: false })),
      ...classic().map((o) => ({ ...o, cohort: "KILLER" })),
    ];
    const r = thesisSurvival(obs)!;
    expect(r.cohorts[0].curve).toBeNull();
    expect(r.cohorts[1].curve).not.toBeNull();

    expect(r.pooled).not.toBeNull();
    expect(r.pooled!.events).toBe(6);
  });

  test("pooled below the floor → pooled null, cohorts still listed (the envelope never lies)", () => {

    const obs: SurvivalObservation[] = [
      { cohort: "X", months: 5, event: true },
      { cohort: "X", months: 6, event: true },
      { cohort: "X", months: 7, event: false },
      { cohort: "X", months: 8, event: false },
      { cohort: "Y", months: 5, event: true },
      { cohort: "Y", months: 6, event: true },
      { cohort: "Y", months: 7, event: false },
      { cohort: "Y", months: 8, event: false },
    ];
    const r = thesisSurvival(obs)!;
    expect(r.pooled).toBeNull();
    expect(r.cohorts).toHaveLength(2);
    expect(r.cohorts.every((c) => c.curve === null)).toBe(true);
    expect(r.note).toContain("The pooled curve is null");
    expect(r.note).toContain("below the 10-observation / 1-event floor pooled");
  });

  test("null-honesty: empty array / non-array → null; all-junk input → the honest empty envelope", () => {
    expect(thesisSurvival([])).toBeNull();
    expect(thesisSurvival(undefined as unknown as SurvivalObservation[])).toBeNull();
    expect(thesisSurvival(null as unknown as SurvivalObservation[])).toBeNull();

    const junk: SurvivalObservation[] = [
      { cohort: "", months: 5, event: true },
      { cohort: "J", months: Number.NaN, event: true },
      { cohort: "J", months: 5, event: "yes" as unknown as boolean },
      { cohort: "J", months: -1, event: false },
    ];
    const r = thesisSurvival(junk)!;
    expect(r.cohorts).toEqual([]);
    expect(r.pooled).toBeNull();
    expect(r.note).toContain("4 of 4 observations excluded");
  });

  test("first-seen order is the contract — input order wins over alphabetical", () => {
    const obs: SurvivalObservation[] = [
      { cohort: "ZETA", months: 5, event: true },
      ...Array.from({ length: 9 }, (_, i) => ({ cohort: "ZETA", months: 20 + i, event: false })),
      { cohort: "ALPHA", months: 6, event: true },
      ...Array.from({ length: 9 }, (_, i) => ({ cohort: "ALPHA", months: 20 + i, event: false })),
    ];
    const r = thesisSurvival(obs)!;
    expect(r.cohorts.map((c) => c.cohort)).toEqual(["ZETA", "ALPHA"]);
  });

  test("determinism: the same input twice → deep-equal (pure sort-and-product, no clock)", () => {
    const obs = [...qualityA(), ...classic().map((o) => ({ ...o, cohort: "QUALITY-B" }))];
    expect(thesisSurvival(obs)).toEqual(thesisSurvival(obs));
  });
});
