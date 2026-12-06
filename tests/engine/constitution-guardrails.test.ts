import { describe, expect, test } from "bun:test";
import { evaluateConstitution } from "../../src/lib/engine/constitution-guardrails";

describe("constitution-guardrails — the mirror, never the hand", () => {
  const rules = { maxPositionPct: 10, maxSectorPct: 25, cashFloorPct: 5, drawdownLadder: [{ atPct: -10, trimToExposurePct: 80 }, { atPct: -20, trimToExposurePct: 50 }] };

  test("breaches and near-misses on the 3-position fixture", () => {
    const read = evaluateConstitution(rules, {
      positions: [
        { ticker: "BIG", sector: "IT", valueRupees: 15000 },
        { ticker: "SMALL", sector: "IT", valueRupees: 3000 },
        { ticker: "OTHER", sector: "FMCG", valueRupees: 7000 },
      ],
      cashRupees: 5000,
      currentDdPct: null,
    });

    const breaches = read.warnings.filter((w) => w.severity === "BREACH");
    const nears = read.warnings.filter((w) => w.severity === "NEAR");
    expect(breaches.map((w) => w.message)).toEqual(expect.arrayContaining([expect.stringContaining("BIG"), expect.stringContaining("OTHER"), expect.stringContaining("IT")]));
    expect(nears.length).toBe(2);
    expect(read.note).toContain("3 breach");
  });

  test("the drawdown rung: the DEEPEST triggered rung, visibility-only wording", () => {
    const dd = evaluateConstitution(rules, { positions: [], cashRupees: 1000, currentDdPct: -23 });
    const rung = dd.warnings.find((w) => w.kind === "DRAWDOWN_RUNG")!;
    expect(rung.message).toContain("50%");
    expect(rung.message).toContain("VISIBILITY-ONLY");
    expect(evaluateConstitution(rules, { positions: [], cashRupees: 1000, currentDdPct: -8 }).warnings.some((w) => w.kind === "DRAWDOWN_RUNG")).toBe(false);
  });

  test("unvalued positions never fabricate percentages; a clean portfolio stays quiet", () => {
    const unvalued = evaluateConstitution(rules, { positions: [{ ticker: "MYSTERY", sector: null, valueRupees: null }], cashRupees: 100, currentDdPct: null });
    expect(unvalued.warnings.some((w) => w.message.includes("MYSTERY"))).toBe(false);
    const clean = evaluateConstitution(rules, { positions: [{ ticker: "OKAY", sector: "Misc", valueRupees: 700 }], cashRupees: 9300, currentDdPct: null });
    expect(clean.warnings).toHaveLength(0);
  });
});
