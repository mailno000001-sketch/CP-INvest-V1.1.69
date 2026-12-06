import { describe, expect, test } from "bun:test";
import { tripleBarrierLabels } from "../../src/lib/engine/triple-barrier";

describe("tripleBarrierLabels — the upper barrier (hand-built path)", () => {
  test("[100,102,107,112] · upper 10/lower 10/horizon 5 → entry 0 labels +1 at the upper; entries 1 and 2 run out of series → OPEN", () => {

    const labels = tripleBarrierLabels([100, 102, 107, 112], {
      upperPct: 10,
      lowerPct: 10,
      horizonBars: 5,
    });
    expect(labels).toHaveLength(4);

    expect(labels[0].entryIdx).toBe(0);
    expect(labels[0].entryPrice).toBe(100);
    expect(labels[0].label).toBe(1);
    expect(labels[0].exitKind).toBe("upper");
    expect(labels[0].exitIdx).toBe(3);
    expect(labels[0].exitPrice).toBe(112);
    expect(labels[0].barsHeld).toBe(3);
    expect(labels[0].retPct).toBe(12);

    expect(labels[1].entryIdx).toBe(1);
    expect(labels[1].entryPrice).toBe(102);
    expect(labels[1].label).toBeNull();
    expect(labels[1].exitKind).toBe("open");
    expect(labels[1].exitIdx).toBeNull();
    expect(labels[1].exitPrice).toBeNull();
    expect(labels[1].barsHeld).toBeNull();
    expect(labels[1].retPct).toBeNull();

    expect(labels[2].entryIdx).toBe(2);
    expect(labels[2].entryPrice).toBe(107);
    expect(labels[2].label).toBeNull();
    expect(labels[2].exitKind).toBe("open");
    expect(labels[2].exitIdx).toBeNull();
    expect(labels[2].exitPrice).toBeNull();
    expect(labels[2].barsHeld).toBeNull();
    expect(labels[2].retPct).toBeNull();

    expect(labels[3].entryIdx).toBe(3);
    expect(labels[3].entryPrice).toBe(112);
    expect(labels[3].label).toBeNull();
    expect(labels[3].exitKind).toBe("open");
    expect(labels[3].exitIdx).toBeNull();
    expect(labels[3].exitPrice).toBeNull();
    expect(labels[3].barsHeld).toBeNull();
    expect(labels[3].retPct).toBeNull();
  });
});

describe("tripleBarrierLabels — the lower barrier (hand-built path)", () => {
  test("[100,97,94,88] · lower 10 → entry 0 hits −12% at bar 3 → label −1 at the lower", () => {

    const labels = tripleBarrierLabels([100, 97, 94, 88], {
      upperPct: 10,
      lowerPct: 10,
      horizonBars: 5,
    });
    expect(labels).toHaveLength(4);
    expect(labels[0].entryIdx).toBe(0);
    expect(labels[0].entryPrice).toBe(100);
    expect(labels[0].label).toBe(-1);
    expect(labels[0].exitKind).toBe("lower");
    expect(labels[0].exitIdx).toBe(3);
    expect(labels[0].exitPrice).toBe(88);
    expect(labels[0].barsHeld).toBe(3);
    expect(labels[0].retPct).toBe(-12);
  });
});

describe("tripleBarrierLabels — the time barrier (hand-built path)", () => {
  test("[100,101,100,101,100,101] · upper 10/lower 10/horizon 5 → entry 0 exits at the horizon", () => {

    const labels = tripleBarrierLabels([100, 101, 100, 101, 100, 101], {
      upperPct: 10,
      lowerPct: 10,
      horizonBars: 5,
    });
    expect(labels[0].entryIdx).toBe(0);
    expect(labels[0].entryPrice).toBe(100);
    expect(labels[0].label).toBe(0);
    expect(labels[0].exitKind).toBe("time");
    expect(labels[0].exitIdx).toBe(5);
    expect(labels[0].exitPrice).toBe(101);
    expect(labels[0].barsHeld).toBe(5);
    expect(labels[0].retPct).toBe(1);
  });
});

describe("tripleBarrierLabels — the OPEN refusal (series shorter than the horizon)", () => {
  test("4 closes, horizon 10 → EVERY entry open, every exit field null", () => {

    const labels = tripleBarrierLabels([100, 101, 102, 103], {
      upperPct: 10,
      lowerPct: 10,
      horizonBars: 10,
    });
    expect(labels).toHaveLength(4);
    for (const l of labels) {
      expect(l.label).toBeNull();
      expect(l.exitKind).toBe("open");
      expect(l.exitIdx).toBeNull();
      expect(l.exitPrice).toBeNull();
      expect(l.barsHeld).toBeNull();
      expect(l.retPct).toBeNull();
    }
  });
});

describe("tripleBarrierLabels — the honest refusals", () => {
  test("upperPct 0 → []; two closes → []; a NaN close → [] (garbage in, nothing out)", () => {

    expect(
      tripleBarrierLabels([100, 101, 102], { upperPct: 0, lowerPct: 10, horizonBars: 5 }),
    ).toEqual([]);

    expect(
      tripleBarrierLabels([100, 101], { upperPct: 10, lowerPct: 10, horizonBars: 5 }),
    ).toEqual([]);

    expect(
      tripleBarrierLabels([100, Number.NaN, 102], { upperPct: 10, lowerPct: 10, horizonBars: 5 }),
    ).toEqual([]);
  });

  test("the sibling guards: lowerPct 0, horizon 0, fractional horizon, ±Infinity close — all []", () => {
    expect(
      tripleBarrierLabels([100, 101, 102], { upperPct: 10, lowerPct: 0, horizonBars: 5 }),
    ).toEqual([]);
    expect(
      tripleBarrierLabels([100, 101, 102], { upperPct: 10, lowerPct: 10, horizonBars: 0 }),
    ).toEqual([]);

    expect(
      tripleBarrierLabels([100, 101, 102], { upperPct: 10, lowerPct: 10, horizonBars: 2.5 }),
    ).toEqual([]);

    expect(
      tripleBarrierLabels([100, Number.POSITIVE_INFINITY, 102], {
        upperPct: 10,
        lowerPct: 10,
        horizonBars: 5,
      }),
    ).toEqual([]);
  });
});

describe("tripleBarrierLabels — the overlap convention (one label per bar)", () => {
  test("10 closes → 10 labels, entryIdx 0..9 — the standard training-set convention", () => {

    const closes = Array.from({ length: 10 }, (_, i) => 100 + i);
    const labels = tripleBarrierLabels(closes, { upperPct: 50, lowerPct: 50, horizonBars: 3 });
    expect(labels).toHaveLength(10);
    for (let i = 0; i < 10; i++) {
      expect(labels[i].entryIdx).toBe(i);
      expect(labels[i].entryPrice).toBe(100 + i);
    }
    for (let i = 0; i <= 6; i++) {
      expect(labels[i].label).toBe(0);
      expect(labels[i].exitKind).toBe("time");
      expect(labels[i].exitIdx).toBe(i + 3);
      expect(labels[i].barsHeld).toBe(3);
    }
    for (let i = 7; i <= 9; i++) {
      expect(labels[i].label).toBeNull();
      expect(labels[i].exitKind).toBe("open");
      expect(labels[i].exitIdx).toBeNull();
    }
  });
});
