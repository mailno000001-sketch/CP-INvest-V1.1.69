import { describe, expect, test } from "bun:test";
import {
  factorExposure,
  FACTOR_EXPOSURE_MIN_N,
  FACTOR_TILT_MIN_COVERAGE,
  MOVER_MIN_PLACES,
  NEUTRALIZE_MIN_SECTOR_N,
  type FactorExposureRow,
  type FactorExposureResult,
} from "../../src/lib/engine/factor-exposure";

function row(
  ticker: string,
  sector: string | null,
  score: number,
  extras: Partial<Pick<FactorExposureRow, "marketCapCr" | "momentumScore">> = {},
): FactorExposureRow {
  return {
    ticker,
    sector,

    marketCapCr: extras.marketCapCr !== undefined ? (extras.marketCapCr ?? null) : 1000,
    momentumScore: extras.momentumScore !== undefined ? (extras.momentumScore ?? null) : 50,
    score,
  };
}

describe("factorExposure — the floor + the honest abstentions", () => {
  test("fewer than 10 rows ⇒ usable:false with the reason, structures present but empty", () => {
    const r = factorExposure({ rows: Array.from({ length: 9 }, (_, i) => row(`T${i}`, "IT", 100 - i)) });
    expect(r.usable).toBe(false);
    expect(r.n).toBe(9);
    expect(r.reason).toContain("9 rankable row");
    expect(r.reason).toContain(String(FACTOR_EXPOSURE_MIN_N));
    expect(r.sectorTilt.rows).toEqual([]);
    expect(r.sectorTilt.hhi).toBeNull();
    expect(r.neutralized.top10).toEqual([]);
    expect(r.neutralized.movers).toEqual([]);
    expect(r.sizeTilt.reading).toBeNull();
  });

  test("the empty list abstains with its own reason (never a fabricated reading)", () => {
    const r = factorExposure({ rows: [] });
    expect(r.usable).toBe(false);
    expect(r.reason).toContain("empty");
    expect(r.n).toBe(0);
  });

  test("the mandated plain-English note rides every result (usable or not)", () => {
    const short = factorExposure({ rows: Array.from({ length: 3 }, (_, i) => row(`T${i}`, "IT", 50)) });
    const ok = factorExposure({ rows: Array.from({ length: 12 }, (_, i) => row(`T${String(i).padStart(2, "0")}`, "IT", 100 - i)) });
    for (const r of [short, ok]) {
      expect(r.note).toContain("rankings can be silent sector/size bets");
      expect(r.note).toContain("the list itself never changes silently");
    }
  });

  test("non-finite scores and empty tickers are dropped and counted, never zeroed", () => {
    const rows: FactorExposureRow[] = [
      ...Array.from({ length: 12 }, (_, i) => row(`T${String(i).padStart(2, "0")}`, "IT", 100 - i)),
      row("JUNK1", "IT", Number.NaN),
      row("", "IT", 90),
    ];
    const r = factorExposure({ rows });
    expect(r.usable).toBe(true);
    expect(r.n).toBe(12);
    expect(r.droppedRows).toBe(2);
    expect(r.note).toContain("2 row(s) dropped");
  });
});

describe("factorExposure — the sector tilt", () => {
  test("a list entirely from one sector ⇒ HHI exactly 1, that sector's row present, delta 0, no movers", () => {

    const r = factorExposure({
      rows: Array.from({ length: 12 }, (_, i) => row(`T${String(i).padStart(2, "0")}`, "Information Technology", 100 - i)),
    });
    expect(r.usable).toBe(true);
    expect(r.sectorTilt.hhi).toBeCloseTo(1, 10);
    expect(r.sectorTilt.coverage).toBe(1);
    expect(r.sectorTilt.rows).toHaveLength(1);
    const it = r.sectorTilt.rows[0]!;
    expect(it.sector).toBe("Information Technology");
    expect(it.listShare).toBeCloseTo(1, 10);
    expect(it.universeShare).toBeCloseTo(1, 10);
    expect(it.delta).toBeCloseTo(0, 10);
    expect(it.listCount).toBe(6);
    expect(it.universeCount).toBe(12);

    expect(r.neutralized.movers).toEqual([]);
    expect(r.neutralized.top10.every((t) => t.rawRank === t.neutralRank)).toBe(true);
    expect(r.neutralized.sectorsStandardized).toBe(1);
    expect(r.neutralized.sectorsPassthrough).toBe(0);
  });

  test("a tilted multi-sector list: the deltas, the HHI, the top overweight — all hand-derived", () => {

    const rows: FactorExposureRow[] = [
      ...Array.from({ length: 12 }, (_, i) => row(`P${String(i + 1).padStart(2, "0")}`, "Paints", 99 - i)),
      ...Array.from({ length: 6 }, (_, i) => row(`R${String(i + 1).padStart(2, "0")}`, "Realty", 70 - i)),
      ...Array.from({ length: 12 }, (_, i) => row(`Q${String(i + 1).padStart(2, "0")}`, "Quartz", 60 - i)),
    ];
    const r = factorExposure({ rows });
    expect(r.n).toBe(30);
    expect(r.sectorTilt.hhi).toBeCloseTo(0.36, 10);
    expect(r.sectorTilt.rows.map((x) => x.sector)).toEqual(["Paints", "Realty", "Quartz"]);
    const [p, rl, q] = r.sectorTilt.rows as Array<{ sector: string; delta: number }>;
    expect(p.sector).toBe("Paints");
    expect(p.delta).toBeCloseTo(0.4, 10);
    expect(rl.delta).toBeCloseTo(0, 10);
    expect(q.delta).toBeCloseTo(-0.4, 10);

    expect(r.sectorTilt.topOverweights.map((x) => x.sector)).toEqual(["Paints"]);
    expect(r.sectorTilt.topOverweights.length).toBeLessThanOrEqual(3);
  });

  test("a balanced list ⇒ small deltas and the even-spread HHI", () => {

    const rows: FactorExposureRow[] = [];
    for (const s of ["Alpha", "Beta", "Gamma", "Delta"]) {
      for (let i = 0; i < 5; i++) rows.push(row(`${s[0]}${i + 1}`, s, 100 - i * 10));
    }
    const r = factorExposure({ rows });
    expect(r.sectorTilt.hhi).toBeCloseTo(0.25, 10);
    expect(r.sectorTilt.rows).toHaveLength(4);
    for (const sr of r.sectorTilt.rows) {
      expect(Math.abs(sr.delta)).toBeLessThanOrEqual(0.05);
      expect(sr.universeShare).toBeCloseTo(0.25, 10);
    }
  });

  test("rows without a sector abstain from the tilt table and pass through the re-rank unchanged", () => {

    const rows: FactorExposureRow[] = [
      ...Array.from({ length: 5 }, (_, i) => row(`A${i + 1}`, "Alpha", 60 - i)),
      ...Array.from({ length: 5 }, (_, i) => row(`B${i + 1}`, "Beta", 55 - i)),
      row("X01", null, 95),
      row("X02", null, 94),
    ];
    const r = factorExposure({ rows });
    expect(r.sectorTilt.coverage).toBeCloseTo(10 / 12, 10);
    expect(r.sectorTilt.rows.map((x) => x.sector)).toEqual(["Alpha", "Beta"]);
    expect(r.neutralized.sectorsPassthrough).toBe(1);

    expect(r.neutralized.top10[0]!.ticker).toBe("X01");
    expect(r.neutralized.top10[0]!.sector).toBeNull();
    expect(r.neutralized.top10[0]!.neutralScore).toBe(95);
    expect(r.neutralized.top10[0]!.rawScore).toBe(95);

    expect(NEUTRALIZE_MIN_SECTOR_N).toBe(3);
    expect(r.neutralized.sectorsStandardized).toBe(2);
  });
});

describe("factorExposure — the size and momentum tilts", () => {
  test("the LARGE lean, hand-derived (top-half median 200000 vs cross-section 100500)", () => {
    const rows: FactorExposureRow[] = Array.from({ length: 12 }, (_, i) =>
      row(`L${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { marketCapCr: i < 6 ? 200000 : 1000 }),
    );
    const t = factorExposure({ rows }).sizeTilt;
    expect(t.coverage).toBe(1);
    expect(t.topHalfMedian).toBe(200000);
    expect(t.crossSectionMedian).toBeCloseTo(100500, 6);
    expect(t.leanPct).toBeCloseTo((200000 / 100500 - 1) * 100, 6);
    expect(t.direction).toBe("LARGE");
    expect(t.reading).toContain("leans LARGE");
  });

  test("a small-cap lean reads SMALL with the same machinery", () => {
    const rows: FactorExposureRow[] = Array.from({ length: 12 }, (_, i) =>
      row(`S${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { marketCapCr: i < 6 ? 500 : 90000 }),
    );
    const t = factorExposure({ rows }).sizeTilt;
    expect(t.direction).toBe("SMALL");
    expect(t.leanPct).toBeLessThanOrEqual(-10);
    expect(t.reading).toContain("leans SMALL");
  });

  test("market-cap coverage below the floor ⇒ the size tilt abstains (nulls, never a guess)", () => {

    const rows: FactorExposureRow[] = Array.from({ length: 12 }, (_, i) =>
      row(`N${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { marketCapCr: i < 5 ? 5000 : null }),
    );
    const r = factorExposure({ rows });
    expect(FACTOR_TILT_MIN_COVERAGE).toBe(0.6);
    expect(r.sizeTilt.coverage).toBeCloseTo(5 / 12, 10);
    expect(r.sizeTilt.reading).toBeNull();
    expect(r.sizeTilt.leanPct).toBeNull();
    expect(r.sizeTilt.direction).toBeNull();
    expect(r.sizeTilt.topHalfMedian).toBeNull();
    expect(r.note).toContain("size tilt abstained");

    expect(r.momentumTilt.reading).not.toBeNull();
  });

  test("the momentum tilt: HIGH vocabulary, shared machinery, same floor", () => {
    const rows: FactorExposureRow[] = Array.from({ length: 12 }, (_, i) =>
      row(`M${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { momentumScore: i < 6 ? 90 : 50 }),
    );
    const t = factorExposure({ rows }).momentumTilt;
    expect(t.direction).toBe("HIGH");
    expect(t.topHalfMedian).toBe(90);
    expect(t.reading).toContain("leans HIGH");

    const thin = factorExposure({
      rows: Array.from({ length: 12 }, (_, i) =>
        row(`M${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { momentumScore: i < 5 ? 70 : null }),
      ),
    }).momentumTilt;
    expect(thin.reading).toBeNull();
    expect(thin.direction).toBeNull();
  });

  test("an even size distribution reads MID inside the ±10% band", () => {
    const rows: FactorExposureRow[] = Array.from({ length: 12 }, (_, i) =>
      row(`E${String(i + 1).padStart(2, "0")}`, "IT", 100 - i, { marketCapCr: 1000 }),
    );
    const t = factorExposure({ rows }).sizeTilt;
    expect(t.leanPct).toBeCloseTo(0, 10);
    expect(t.direction).toBe("MID");
    expect(t.reading).toContain("no material market cap lean");
  });
});

describe("factorExposure — the sector-neutral re-rank", () => {

  function tiltedRows(): FactorExposureRow[] {
    return [
      ...Array.from({ length: 12 }, (_, i) => row(`P${String(i + 1).padStart(2, "0")}`, "Paints", 99 - i)),
      ...Array.from({ length: 6 }, (_, i) => row(`R${String(i + 1).padStart(2, "0")}`, "Realty", 70 - i)),
      ...Array.from({ length: 12 }, (_, i) => row(`Q${String(i + 1).padStart(2, "0")}`, "Quartz", 60 - i)),
    ];
  }

  test("the neutralized re-rank DIFFERS: the top-10 interleaves all three sectors", () => {
    const r = factorExposure({ rows: tiltedRows() });

    expect(r.neutralized.top10.map((t) => t.ticker)).toEqual([
      "P01", "Q01", "R01", "P02", "Q02", "P03", "Q03", "R02", "P04", "Q04",
    ]);
    expect(new Set(r.neutralized.top10.map((t) => t.sector))).toEqual(new Set(["Paints", "Realty", "Quartz"]));
    expect(r.neutralized.top10[1]!.rawRank).toBe(19);
    expect(r.neutralized.top10[1]!.neutralRank).toBe(2);
  });

  test("the movers table: 12 names moved ≥ 10 places, |change| desc then ticker, sector + reason named", () => {
    const r = factorExposure({ rows: tiltedRows() });
    expect(MOVER_MIN_PLACES).toBe(10);
    expect(r.neutralized.movers).toHaveLength(12);

    expect(r.neutralized.movers[0]!.ticker).toBe("P12");
    expect(r.neutralized.movers[0]!.fromRank).toBe(12);
    expect(r.neutralized.movers[0]!.toRank).toBe(29);
    expect(r.neutralized.movers[0]!.change).toBe(17);
    expect(r.neutralized.movers[0]!.sector).toBe("Paints");
    expect(r.neutralized.movers[0]!.sectorDeltaPp).toBeCloseTo(40, 6);
    expect(r.neutralized.movers[0]!.reason).toContain("Paints");
    expect(r.neutralized.movers[0]!.reason).toContain("over-weights");
    expect(r.neutralized.movers[0]!.reason).toContain("demoted");
    expect(r.neutralized.movers[1]!.ticker).toBe("Q01");
    expect(r.neutralized.movers[1]!.change).toBe(-17);
    expect(r.neutralized.movers[1]!.sector).toBe("Quartz");
    expect(r.neutralized.movers[1]!.sectorDeltaPp).toBeCloseTo(-40, 6);
    expect(r.neutralized.movers[1]!.reason).toContain("under-weights");
    expect(r.neutralized.movers[1]!.reason).toContain("promoted");

    for (const m of r.neutralized.movers) expect(Math.abs(m.change)).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < r.neutralized.movers.length; i++) {
      const prev = r.neutralized.movers[i - 1]!;
      const cur = r.neutralized.movers[i]!;
      expect(Math.abs(prev.change)).toBeGreaterThanOrEqual(Math.abs(cur.change) - 1e-9);
    }
    expect(r.neutralized.sectorsStandardized).toBe(3);
    expect(r.neutralized.sectorsPassthrough).toBe(0);
  });

  test("a sub-3-name sector keeps its raw scores (the pass-through rule, named in the reason)", () => {

    const rows: FactorExposureRow[] = [
      ...Array.from({ length: 4 }, (_, i) => row(`A${i + 1}`, "Alpha", 60 - i)),
      ...Array.from({ length: 4 }, (_, i) => row(`B${i + 1}`, "Beta", 50 - i)),
      ...Array.from({ length: 4 }, (_, i) => row(`C${i + 1}`, "Charlie", 40 - i)),
      row("D1", "Delta", 3),
      row("D2", "Delta", 2),
    ];
    const r = factorExposure({ rows });
    expect(r.neutralized.sectorsStandardized).toBe(3);
    expect(r.neutralized.sectorsPassthrough).toBe(1);

    expect(r.neutralized.top10[0]!.ticker).toBe("D1");
    expect(r.neutralized.top10[0]!.neutralScore).toBe(3);
    expect(r.neutralized.top10[0]!.rawScore).toBe(3);

    expect(r.neutralized.movers.map((m) => m.ticker)).toEqual(["D1", "D2"]);
    expect(r.neutralized.movers[0]!.fromRank).toBe(13);
    expect(r.neutralized.movers[0]!.toRank).toBe(1);
    expect(r.neutralized.movers[0]!.change).toBe(-12);
    for (const m of r.neutralized.movers) {
      expect(m.sector).toBe("Delta");
      expect(m.reason).toContain("only 2 name(s)");
      expect(m.reason).toContain("scale artifact");
    }
  });

  test("determinism + the input is never mutated", () => {
    const rows = tiltedRows();
    const snapshot = JSON.stringify(rows);
    const r1 = factorExposure({ rows });
    const r2 = factorExposure({ rows });
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    expect(JSON.stringify(rows)).toBe(snapshot);
  });
});

describe("factorExposure — the contract surface", () => {
  test("the result shape is pinned by field set (the UI route's contract)", () => {
    const r: FactorExposureResult = factorExposure({
      rows: Array.from({ length: 12 }, (_, i) => row(`T${String(i).padStart(2, "0")}`, "IT", 100 - i)),
    });
    expect(Object.keys(r).sort()).toEqual(
      ["droppedRows", "momentumTilt", "n", "neutralized", "note", "reason", "sectorTilt", "sizeTilt", "usable"].sort(),
    );
    expect(Object.keys(r.sectorTilt).sort()).toEqual(["coverage", "hhi", "rows", "topOverweights"].sort());
    expect(Object.keys(r.sizeTilt).sort()).toEqual(
      ["coverage", "crossSectionMedian", "direction", "leanPct", "reading", "topHalfMedian"].sort(),
    );
    expect(Object.keys(r.neutralized).sort()).toEqual(["movers", "sectorsPassthrough", "sectorsStandardized", "top10"].sort());
    if (r.neutralized.top10.length > 0) {
      expect(Object.keys(r.neutralized.top10[0]!).sort()).toEqual(
        ["neutralRank", "neutralScore", "rawRank", "rawScore", "sector", "ticker"].sort(),
      );
    }
    if (r.neutralized.movers.length > 0) {
      expect(Object.keys(r.neutralized.movers[0]!).sort()).toEqual(
        ["change", "fromRank", "reason", "sector", "sectorDeltaPp", "ticker", "toRank"].sort(),
      );
    }
  });

  test("the house floors are exported as named constants (auditable, not magic)", () => {
    expect(FACTOR_EXPOSURE_MIN_N).toBe(10);
    expect(FACTOR_TILT_MIN_COVERAGE).toBe(0.6);
    expect(NEUTRALIZE_MIN_SECTOR_N).toBe(3);
    expect(MOVER_MIN_PLACES).toBe(10);
  });
});
