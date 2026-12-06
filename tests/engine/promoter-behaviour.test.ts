import { describe, expect, test } from "bun:test";
import { promoterBehaviour } from "../../src/lib/engine/promoter-behaviour";
import {
  fy,
  profile,
  compounder,
  compounderProfile,
  gapperYears,
} from "./fixtures";

function years(over: Partial<ReturnType<typeof fy>>[], startYear = 2016): ReturnType<typeof fy>[] {
  return over.map((o, i) => fy({ fiscalYear: `FY${startYear + i}`, year: startYear + i, ...o }));
}

describe("PROMOTER BEHAVIOUR — core contracts", () => {
  test("rising holding, no pledge, low RPT → positive score", () => {
    const rows = years([
      { promoterHolding: 50, promoterPledge: 0, relatedPartyShare: 2, revenue: 100 },
      { promoterHolding: 52, promoterPledge: 0, relatedPartyShare: 2, revenue: 110 },
      { promoterHolding: 55, promoterPledge: 0, relatedPartyShare: 2, revenue: 120 },
      { promoterHolding: 57, promoterPledge: 0, relatedPartyShare: 2, revenue: 130 },
    ]);
    const r = promoterBehaviour(profile(), rows);
    expect(r.id).toBe("promoter-behaviour");
    expect(r.score).not.toBeNull();
    expect((r.score as number) > 0).toBe(true);

    expect(r.score).toBe(29);
    expect(r.max).toBe(100);
    expect(r.dataAvailability).toBe("FULL");
    expect(r.components).toHaveLength(3);
    expect(r.label).toMatch(/^[A-Z-]+ \(\+\d+\/100\)$/);
  });

  test("falling holding + high rising pledge + high RPT → negative score", () => {
    const rows = years([
      { promoterHolding: 60, promoterPledge: 5, relatedPartyShare: 18, revenue: 100 },
      { promoterHolding: 58, promoterPledge: 10, relatedPartyShare: 18, revenue: 110 },
      { promoterHolding: 55, promoterPledge: 22, relatedPartyShare: 18, revenue: 120 },
      { promoterHolding: 50, promoterPledge: 30, relatedPartyShare: 18, revenue: 130 },
    ]);
    const r = promoterBehaviour(profile(), rows);

    expect(r.score).toBe(-100);
    expect(r.label).toMatch(/RISK-BEHAVIOUR \(-100\/100\)/);
    const pledge = r.components.find((c) => c.name.startsWith("Pledge"));
    expect(pledge?.pass).toBe(false);
    const hold = r.components.find((c) => c.name.startsWith("Δ"));
    expect(hold?.pass).toBe(false);
    expect(hold?.value).toBe("-10.0 pp");
  });

  test("score is clamped to [−100, +100]", () => {
    const rows = years([
      { promoterHolding: 100, promoterPledge: 0, relatedPartyShare: 0, revenue: 100 },
      { promoterHolding: 100, promoterPledge: 0, relatedPartyShare: 0, revenue: 100 },
      { promoterHolding: 100, promoterPledge: 0, relatedPartyShare: 0, revenue: 100 },
      { promoterHolding: 100, promoterPledge: 0, relatedPartyShare: 0, revenue: 100 },
    ]);
    const r = promoterBehaviour(profile(), rows);
    expect((r.score as number) <= 100).toBe(true);
    expect((r.score as number) >= -100).toBe(true);
  });
});

describe("PROMOTER BEHAVIOUR — null honesty", () => {
  test("no shareholding data at all → INSUFFICIENT, score null (never neutral)", () => {
    const rows = years([{ revenue: 100 }, { revenue: 110 }, { revenue: 120 }, { revenue: 130 }]);
    const r = promoterBehaviour(profile(), rows);
    expect(r.score).toBeNull();
    expect(r.label).toBeNull();
    expect(r.dataAvailability).toBe("INSUFFICIENT");
    expect(r.verdict).toContain("missing");
    expect(r.why).toContain("never fabricates");
  });

  test("gapper fixture (no promoter fields) → INSUFFICIENT", () => {
    const r = promoterBehaviour(profile(), gapperYears());
    expect(r.score).toBeNull();
    expect(r.dataAvailability).toBe("INSUFFICIENT");
  });

  test("holding present but pledge/RPT missing → PARTIAL, those legs silent", () => {
    const rows = years([
      { promoterHolding: 50, revenue: 100 },
      { promoterHolding: 51, revenue: 110 },
      { promoterHolding: 52, revenue: 120 },
      { promoterHolding: 54, revenue: 130 },
    ]);
    const r = promoterBehaviour(profile(), rows);
    expect(r.score).not.toBeNull();
    expect(r.dataAvailability).toBe("PARTIAL");
    expect(r.why).toContain("pledge");
    expect(r.why).toContain("related-party");
    const pledge = r.components.find((c) => c.name.startsWith("Pledge"));
    const rpt = r.components.find((c) => c.name.startsWith("Related"));
    expect(pledge?.pass).toBeNull();
    expect(rpt?.pass).toBeNull();

    expect(r.score).toBe(8);
  });

  test("single year of holding → Δ component null, PARTIAL", () => {
    const rows = years([{ promoterHolding: 55, promoterPledge: 0, relatedPartyShare: 3, revenue: 100 }]);
    const r = promoterBehaviour(profile(), rows);
    const hold = r.components.find((c) => c.name.startsWith("Δ"));
    expect(hold?.pass).toBeNull();
    expect(r.dataAvailability).toBe("PARTIAL");
    expect(r.why).toContain("single year");
  });

  test("regression: single year + no pledge/RPT → score null (never a fabricated NEUTRAL 0)", () => {
    const rows = years([{ promoterHolding: 55, revenue: 100 }]);
    const r = promoterBehaviour(profile(), rows);
    expect(r.score).toBeNull();
    expect(r.label).toBeNull();
    expect(r.dataAvailability).toBe("INSUFFICIENT");
    expect(r.verdict).toContain("NOT computable");
  });
});

describe("PROMOTER BEHAVIOUR — fixture integration", () => {
  test("compounder fixture: flat 55% holding, zero pledge, RPT null → small positive", () => {
    const r = promoterBehaviour(compounderProfile(), compounder());
    expect(r.score).not.toBeNull();

    expect(r.score).toBe(10);
    expect(r.label).toContain("NEUTRAL");
    expect(r.dataAvailability).toBe("PARTIAL");
  });
});
