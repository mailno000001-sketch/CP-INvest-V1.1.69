import { describe, expect, test } from "bun:test";
import {
  FATAL_FLAW_CAP_SCORE,
  FATAL_FLAW_WARNING_CAP_SCORE,
  FATAL_FLAW_CAP_MIN_SCORES,
  FORENSIC_PROMOTER_CAP_SCORE,
  applyScoringHonesty,
  computeFatalFlawCap,
  computeConfidenceGrade,
  computeMasterDisagreement,
  computeForensicTrinityFlags,
} from "../../src/lib/engine/scoring-honesty";

const flag = (rule: string): { key: string; rule: string; message: string } => ({
  key: rule.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  rule,
  message: `test fixture for ${rule}`,
});
const oneFlag = [flag("Debt growing materially faster than revenue")];
const twoFlags = [flag("Debt growing materially faster than revenue"), flag("Receivables CAGR exceeds revenue CAGR")];

describe("computeFatalFlawCap — A1, the fatal-flaw cap", () => {
  test("the documented constants", () => {
    expect(FATAL_FLAW_CAP_SCORE).toBe(45);
    expect(FATAL_FLAW_WARNING_CAP_SCORE).toBe(70);
    expect(FATAL_FLAW_CAP_MIN_SCORES).toBe(2);
  });

  test("90 with 1 high flag → WARNING tier: capped to 70 (T3.4 ramp — one forensic signal is a strong warning, not the danger band)", () => {
    const r = computeFatalFlawCap(90, oneFlag);
    expect(r.cappedScore).toBe(70);
    expect(r.capApplied).toBe(true);
    expect(r.capReason).not.toBeNull();
  });

  test("90 with 2 high flags → DANGER tier: capped to 45 (the original full cap)", () => {
    const r = computeFatalFlawCap(90, twoFlags);
    expect(r.cappedScore).toBe(45);
    expect(r.capApplied).toBe(true);
  });

  test("the warning-tier boundary: 71 with 1 flag → 70 (capped); 70 with 1 flag → NOT capped", () => {
    const a = computeFatalFlawCap(71, oneFlag);
    expect(a.cappedScore).toBe(70);
    expect(a.capApplied).toBe(true);
    const b = computeFatalFlawCap(70, oneFlag);
    expect(b.cappedScore).toBe(70);
    expect(b.capApplied).toBe(false);
  });

  test("the danger-tier boundary above the cap: 46 with 2 flags → 45 (still capped)", () => {
    const r = computeFatalFlawCap(46, twoFlags);
    expect(r.cappedScore).toBe(45);
    expect(r.capApplied).toBe(true);
  });

  test("a mid score with 1 flag (e.g. 50) is NEVER pushed INTO the danger band by a single flag (the old cliff)", () => {
    const r = computeFatalFlawCap(50, oneFlag);
    expect(r.cappedScore).toBe(50);
    expect(r.capApplied).toBe(false);
    expect(r.capReason).toBeNull();
  });

  test("the boundary at the cap: 45 → NOT capped (already in the danger band)", () => {
    const r = computeFatalFlawCap(45, oneFlag);
    expect(r.cappedScore).toBe(45);
    expect(r.capApplied).toBe(false);
    expect(r.capReason).toBeNull();
  });

  test("below the cap: 40 with 3 flags → stays 40, no cap", () => {
    const r = computeFatalFlawCap(40, [...twoFlags, flag("CFO consistently below PAT")]);
    expect(r.cappedScore).toBe(40);
    expect(r.capApplied).toBe(false);
  });

  test("no high flags → never a cap, whatever the score", () => {
    const r = computeFatalFlawCap(100, []);
    expect(r.cappedScore).toBe(100);
    expect(r.capApplied).toBe(false);
    expect(r.capReason).toBeNull();
  });

  test("null consensus → null capped score, no cap (nothing to cap)", () => {
    const r = computeFatalFlawCap(null, twoFlags);
    expect(r.cappedScore).toBeNull();
    expect(r.capApplied).toBe(false);
    expect(r.capReason).toBeNull();
  });

  test("the cap reason names the count and every rule, joined by '; '", () => {
    const r = computeFatalFlawCap(90, twoFlags);
    expect(r.capReason).toContain("2 high-severity warnings");
    expect(r.capReason).toContain("Debt growing materially faster than revenue; Receivables CAGR exceeds revenue CAGR");
    expect(r.capReason).toContain("a serious flaw is never averaged away");
    expect(r.capReason).toContain("danger band (below 50)");
  });

  test("one flag reads '1 high-severity warning' (singular)", () => {
    const r = computeFatalFlawCap(90, oneFlag);
    expect(r.capReason).toContain("1 high-severity warning ");
  });
});

describe("computeConfidenceGrade — A2, the data-quality grade", () => {

  test("A at the exact thresholds: 10 years · 5 masters (whole panel) · 2 insufficient", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 2, dataProvenanceVerified: true });
    expect(r.grade).toBe("A");
  });

  test("9 years (one below the 10-year line) → B", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 9, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("4 masters (one below the whole-panel A-line) → B", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 4, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("3 insufficient rules (one above the ≤2 line) → B", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 3, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("B at its exact floor: 5 years · 3 masters", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 5, mastersScored: 3, mastersTotal: 5, redFlagInsufficientCount: 9, dataProvenanceVerified: null });
    expect(r.grade).toBe("B");
  });

  test("production 2-master panel: 10 years + both masters scored + ≤2 insufficient → A", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 2, mastersTotal: 2, redFlagInsufficientCount: 2, dataProvenanceVerified: true });
    expect(r.grade).toBe("A");
    expect(r.reasons[1]).toBe("2 of 2 masters scored");
  });

  test("production 2-master panel: 5 years + one master (half the panel) → B", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 5, mastersScored: 1, mastersTotal: 2, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("production 2-master panel: 10 years + one master (half the panel, not the whole) → B, never A", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 1, mastersTotal: 2, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("production 2-master panel: 10 years but 3 rules lacking data (above the ≤2 line) → B", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 2, mastersTotal: 2, redFlagInsufficientCount: 3, dataProvenanceVerified: true });
    expect(r.grade).toBe("B");
  });

  test("C below the B floor: 4 years · 2 masters", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 4, mastersScored: 2, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: false });
    expect(r.grade).toBe("C");
  });

  test("null years treated as 0 → C, never a guess", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: null, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.grade).toBe("C");
  });

  test("the reasons state the binding facts with the actual numbers", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 9, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 4, dataProvenanceVerified: false });
    expect(r.reasons).toHaveLength(4);
    expect(r.reasons[0]).toBe("9 fiscal years of statements");
    expect(r.reasons[1]).toBe("5 of 5 masters scored");
    expect(r.reasons[2]).toBe("4 red-flag rules lack the data to run");
    expect(r.reasons[3]).toBe("data provenance NOT verified (illustrative/unconfirmed source)");
  });

  test("null years produce the honest treated-as-0 reason", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: null, mastersScored: 0, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: null });
    expect(r.reasons[0]).toContain("statement count unknown");
    expect(r.reasons[0]).toContain("treated as 0");
  });

  test("zero insufficient rules reads the every-rule-ran line", () => {
    const r = computeConfidenceGrade({ yearsWithStatements: 10, mastersScored: 5, mastersTotal: 5, redFlagInsufficientCount: 0, dataProvenanceVerified: true });
    expect(r.reasons[2]).toContain("every red-flag rule that could run, ran");
  });
});

describe("computeMasterDisagreement — A4, how far apart the masters are", () => {
  test("fewer than two scored → UNKNOWN, null spread + stdev, the honest why", () => {
    for (const scores of [[], [50], [null], [null, null], [50, null]]) {
      const r = computeMasterDisagreement(scores);
      expect(r.verdict).toBe("UNKNOWN");
      expect(r.spread).toBeNull();
      expect(r.stdev).toBeNull();
      expect(r.why).toContain("fewer than two masters scored — no spread to measure");
    }
  });

  test("HIGH CONVICTION: 5 scored tightly ([70,72,74,71,73]: spread 4, stdev √2)", () => {
    const r = computeMasterDisagreement([70, 72, 74, 71, 73]);
    expect(r.verdict).toBe("HIGH CONVICTION");
    expect(r.scored).toBe(5);
    expect(r.spread).toBe(4);
    expect(r.stdev).toBeCloseTo(Math.SQRT2, 9);
    expect(r.why).toContain("the masters agree tightly");
  });

  test("HIGH CONVICTION: 4 scored tightly ([70,72,71,73]: stdev √1.25) — the panel-relative law (≥2 scored, stdev ≤ 8)", () => {
    const r = computeMasterDisagreement([70, 72, 71, 73]);
    expect(r.verdict).toBe("HIGH CONVICTION");
  });

  test("HIGH CONVICTION: the production 2-master pair agreeing tightly ([74, 76]: spread 2, stdev 1)", () => {
    const r = computeMasterDisagreement([74, 76]);
    expect(r.verdict).toBe("HIGH CONVICTION");
    expect(r.scored).toBe(2);
    expect(r.spread).toBe(2);
    expect(r.stdev).toBe(1);
    expect(r.why).toContain("the masters agree tightly");
  });

  test("HARD TO JUDGE by spread: [20, 90] → spread 70", () => {
    const r = computeMasterDisagreement([20, 90]);
    expect(r.verdict).toBe("HARD TO JUDGE");
    expect(r.spread).toBe(70);
    expect(r.why).toContain("treat the average with suspicion");
  });

  test("HARD TO JUDGE by stdev: [40, 80] → population stdev exactly 20", () => {
    const r = computeMasterDisagreement([40, 80]);
    expect(r.verdict).toBe("HARD TO JUDGE");
    expect(r.stdev).toBe(20);
    expect(r.spread).toBe(40);
  });

  test("just under both lines → MIXED ([52, 84]: spread 32, stdev 16)", () => {
    const r = computeMasterDisagreement([52, 84]);
    expect(r.spread).toBe(32);
    expect(r.stdev).toBe(16);
    expect(r.verdict).toBe("MIXED");
  });

  test("the quartet [50,54,58,62]: spread 12, population stdev √20 ≈ 4.4721 → HIGH CONVICTION (stdev ≤ 8)", () => {
    const r = computeMasterDisagreement([50, 54, 58, 62]);
    expect(r.scored).toBe(4);
    expect(r.spread).toBe(12);
    expect(r.stdev).toBeCloseTo(Math.sqrt(20), 9);
    expect(r.verdict).toBe("HIGH CONVICTION");
  });

  test("the why displays the 1-decimal stdev (√20 → 'standard deviation 4.5') and the spread", () => {
    const r = computeMasterDisagreement([50, 54, 58, 62]);
    expect(r.why).toContain("spread 12 point");
    expect(r.why).toContain("standard deviation 4.5");
  });

  test("nulls abstain and never count as 0 (the disagreement runs on the scored only)", () => {
    const r = computeMasterDisagreement([70, null, 72, null, 74, null, 71, null, 73]);
    expect(r.scored).toBe(5);
    expect(r.verdict).toBe("HIGH CONVICTION");
  });
});

describe("applyScoringHonesty — the assembled overlay", () => {
  const baseInput = {
    combinedScore: 68,
    redFlagHighCount: 2,
    redFlagHighFlags: twoFlags,
    yearsWithStatements: 9,
    mastersScored: 5,
    mastersTotal: 5,
    redFlagInsufficientCount: 0,
    dataProvenanceVerified: true,
    masterScores: [70, 68, 74, 66, 60] as (number | null)[],
  };

  test("cap engaged: the capped consensus replaces the raw average everywhere", () => {
    const r = applyScoringHonesty(baseInput);
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(45);
    expect(r.capReason).toContain("FATAL-FLAW CAP");
    expect(r.confidenceGrade).toBe("B");
    expect(r.disagreement.verdict).toBe("HIGH CONVICTION");
  });

  test("no high flags → no cap; the capped field equals the raw consensus", () => {
    const r = applyScoringHonesty({ ...baseInput, redFlagHighCount: 0, redFlagHighFlags: [] });
    expect(r.capApplied).toBe(false);
    expect(r.cappedConsensusScore).toBe(68);
    expect(r.capReason).toBeNull();
  });

  test("empty inputs — the health-check probe shape: no cap, grade C, UNKNOWN", () => {
    const r = applyScoringHonesty({
      combinedScore: null,
      redFlagHighCount: 0,
      redFlagHighFlags: [],
      yearsWithStatements: 0,
      mastersScored: 0,
      mastersTotal: 5,
      redFlagInsufficientCount: 0,
      dataProvenanceVerified: null,
      masterScores: [],
    });
    expect(r.cappedConsensusScore).toBeNull();
    expect(r.capApplied).toBe(false);
    expect(r.confidenceGrade).toBe("C");
    expect(r.disagreement.verdict).toBe("UNKNOWN");
  });

  test("all three honesty layers carry through (grade reasons + disagreement why)", () => {
    const r = applyScoringHonesty(baseInput);
    expect(r.confidenceReasons.length).toBe(4);
    expect(r.disagreement.why.length).toBeGreaterThan(10);
  });
});

describe("computeForensicTrinityFlags — the promoter forensic leg", () => {
  test("the promoter cap line is the documented −50", () => {
    expect(FORENSIC_PROMOTER_CAP_SCORE).toBe(-50);
  });

  test("promoterScore ≤ −50 trips the aggressive-pattern flag; −49 does not", () => {
    const tripped = computeForensicTrinityFlags({ promoterScore: -60 });
    expect(tripped.flags).toHaveLength(1);
    expect(tripped.flags[0].rule).toBe("Promoter behaviour score -60 — aggressive pledge/holding/RPT pattern");
    expect(computeForensicTrinityFlags({ promoterScore: -50 }).flags).toHaveLength(1);
    expect(computeForensicTrinityFlags({ promoterScore: -49 }).flags).toHaveLength(0);
  });

  test("the echo carries the leg's shape: promoterScore, triggered [\"promoter\"], the multiple-flags count", () => {
    const r = computeForensicTrinityFlags({ promoterScore: -75 });
    expect(r.echo.promoterScore).toBe(-75);
    expect(r.echo.triggered).toEqual(["promoter"]);

    expect(r.echo.multipleForensicFlags).toBe(false);
  });

  test("null/absent legs never fabricate a flag (a missing statistic is not an accusation)", () => {
    const r = computeForensicTrinityFlags({ promoterScore: null });
    expect(r.flags).toHaveLength(0);
    expect(r.echo.triggered).toEqual([]);
    expect(r.echo.multipleForensicFlags).toBe(false);
    expect(r.echo.promoterScore).toBeNull();

    const absent = computeForensicTrinityFlags({});
    expect(absent.flags).toHaveLength(0);
    expect(absent.echo.triggered).toEqual([]);
  });
});

describe("applyScoringHonesty — the promoter forensic leg joins the fatal-flaw cap (Round-2 10-d, A2)", () => {
  const baseInput = {
    combinedScore: 68,
    redFlagHighCount: 0,
    redFlagHighFlags: [] as { key: string; rule: string; message: string }[],
    yearsWithStatements: 9,
    mastersScored: 5,
    mastersTotal: 5,
    redFlagInsufficientCount: 0,
    dataProvenanceVerified: true,
    masterScores: [70, 68, 74, 66, 60] as (number | null)[],
  };

  test("the forensic trigger ALONE caps the consensus to 45 with its own reason (no red flags needed)", () => {
    const r = applyScoringHonesty({ ...baseInput, promoterScore: -75 });
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(45);

    expect(r.capReason).toContain("forensic signal");

    expect(r.capReason).toContain("Promoter behaviour score -75 — aggressive pledge/holding/RPT pattern");
    expect(r.forensicTrinity).toBeDefined();
    expect(r.forensicTrinity?.triggered).toEqual(["promoter"]);
  });

  test("the forensic flag ADDS to the red-flag list (never replaces it)", () => {
    const redFlag = { key: "debt", rule: "Debt growing materially faster than revenue", message: "fixture" };
    const r = applyScoringHonesty({ ...baseInput, redFlagHighCount: 1, redFlagHighFlags: [redFlag], promoterScore: -60 });

    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(45);
    expect(r.capReason).toContain("2 high-severity warnings");
    expect(r.capReason).toContain("Debt growing materially faster than revenue");
    expect(r.capReason).toContain("Promoter behaviour score -60 — aggressive pledge/holding/RPT pattern");
  });

  test("BYTE-COMPAT: absent trinity inputs → the trinity path stays out of the output; one ORDINARY flag now caps at the T3.4 warning tier (re-derived from the pre-ramp 45)", () => {
    const legacy = applyScoringHonesty(baseInput);
    expect(legacy.capApplied).toBe(false);
    expect(legacy.cappedConsensusScore).toBe(68);
    expect(legacy.capReason).toBeNull();
    expect("forensicTrinity" in legacy).toBe(false);

    const legacyCapped = applyScoringHonesty({
      ...baseInput,
      combinedScore: 90,
      redFlagHighCount: 1,
      redFlagHighFlags: [{ key: "k", rule: "Debt growing materially faster than revenue", message: "m" }],
    });
    expect(legacyCapped.capApplied).toBe(true);
    expect(legacyCapped.cappedConsensusScore).toBe(70);
    expect(legacyCapped.capReason).toBe(
      "FATAL-FLAW WARNING CAP: 1 high-severity warning (Debt growing materially faster than revenue) — one forensic signal is a strong warning, not proof: the consensus is capped at 70 and never averaged higher, while a second warning would cap it into the danger band (below 50).",
    );
    expect("forensicTrinity" in legacyCapped).toBe(false);
  });

  test("trinity PROVIDED but nothing triggered → no cap, the echo present with empty triggered (honest all-clear)", () => {

    const r = applyScoringHonesty({ ...baseInput, promoterScore: 20 });
    expect(r.capApplied).toBe(false);
    expect(r.cappedConsensusScore).toBe(68);
    expect(r.forensicTrinity).toBeDefined();
    expect(r.forensicTrinity?.promoterScore).toBe(20);
    expect(r.forensicTrinity?.triggered).toEqual([]);
    expect(r.forensicTrinity?.multipleForensicFlags).toBe(false);
  });

  test("no consensus to cap (< 2 masters scored) → the trinity echo exists but nothing is capped", () => {
    const r = applyScoringHonesty({
      ...baseInput,
      combinedScore: null,
      mastersScored: 1,
      masterScores: [68],
      promoterScore: -60,
    });
    expect(r.capApplied).toBe(false);
    expect(r.cappedConsensusScore).toBeNull();
    expect(r.forensicTrinity?.triggered).toEqual(["promoter"]);
  });
});

describe("applyScoringHonesty — B4 3.9, the forensic enhancements", () => {
  const base = {
    combinedScore: 68,
    redFlagHighCount: 0,
    redFlagHighFlags: [] as { key: string; rule: string; message: string }[],
    yearsWithStatements: 9,
    mastersScored: 5,
    mastersTotal: 5,
    redFlagInsufficientCount: 0,
    dataProvenanceVerified: true,
    masterScores: [70, 68, 74, 66, 60] as (number | null)[],
  };
  const high = {
    ...base,
    combinedScore: 85,
    masterScores: [85, 85, 86, 84, 85] as (number | null)[],
  };

  test("the continuous pledge cap: 25% pledge slides the cap to 70 − 25×0.25 = 63.75 → capped 64", () => {
    const r = applyScoringHonesty({ ...high, promoterPledgePct: 25 });
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(64);
    expect(r.capReason).toContain("PLEDGE CAP (continuous)");
    expect(r.capReason).toContain("promoter pledge 25.0%");
    expect(r.capReason).toContain("landing at 64");
  });

  test("the slope floor: pledge ≥ 40% lands the cap at the danger line 45", () => {
    const r = applyScoringHonesty({ ...high, promoterPledgePct: 45 });
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(45);
  });

  test("below TB-6's 20% trigger line → NO pledge cap, byte-identical", () => {
    const r = applyScoringHonesty({ ...high, promoterPledgePct: 19.9 });
    expect(r.capApplied).toBe(false);
    expect(r.cappedConsensusScore).toBe(85);
  });

  test("the slope above the score never lifts it: 68 vs a 25%-pledge cap of 63.75 caps at 64 — but a 60 stays 60", () => {
    const capped = applyScoringHonesty({ ...base, promoterPledgePct: 25 });
    expect(capped.cappedConsensusScore).toBe(64);
    expect(capped.capApplied).toBe(true);
    const below = applyScoringHonesty({ ...base, combinedScore: 60, masterScores: [60, 60, 60, 60, 60, 60, 60, 60], promoterPledgePct: 25 });
    expect(below.cappedConsensusScore).toBe(60);
    expect(below.capApplied).toBe(false);
  });

  test("the STRICTER of pledge slope and flag-based cap wins: 2 high flags (45) beats the 25% pledge slope (63.75)", () => {
    const r = applyScoringHonesty({ ...high, redFlagHighFlags: twoFlags, redFlagHighCount: 2, promoterPledgePct: 25 });
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(45);
  });

  test("the rating ACTION flag: a DOWNGRADE within a year joins the warning list → 1 flag → WARNING cap 70", () => {
    const r = applyScoringHonesty({ ...high, recentRatingAction: "DOWNGRADE" });
    expect(r.capApplied).toBe(true);
    expect(r.cappedConsensusScore).toBe(70);
    expect(r.capReason).toContain("Credit-rating DOWNGRADE within the last year");
  });

  test("OUTLOOK NEGATIVE and WATCH NEGATIVE are downgrades too; an UPGRADE never boosts (penalty-first)", () => {
    for (const action of ["OUTLOOK NEGATIVE", "CREDIT WATCH NEGATIVE"] as const) {
      const r = applyScoringHonesty({ ...high, recentRatingAction: action });
      expect(r.cappedConsensusScore).toBe(70);
    }
    const up = applyScoringHonesty({ ...high, recentRatingAction: "UPGRADE" });
    expect(up.capApplied).toBe(false);
    expect(up.cappedConsensusScore).toBe(85);
  });

  test("deliveryFroth degrades the DATA grade one tier (B → C here; a higher base degrades too) with a named reason", () => {
    const froth = applyScoringHonesty({ ...base, deliveryFroth: true });
    expect(froth.confidenceGrade).toBe("C");
    expect(froth.confidenceReasons.some((x: string) => x.includes("FROTH"))).toBe(true);

    const aToFroth = applyScoringHonesty({ ...base, yearsWithStatements: 11, deliveryFroth: true });
    expect(aToFroth.confidenceGrade).toBe("B");
    expect(aToFroth.confidenceReasons.some((x: string) => x.includes("A → B"))).toBe(true);

    const cFroth = applyScoringHonesty({ ...base, yearsWithStatements: 2, mastersScored: 2, masterScores: [60, 60], deliveryFroth: true });
    expect(cFroth.confidenceGrade).toBe("C");
    expect(cFroth.confidenceReasons.some((x: string) => x.includes("already C"))).toBe(true);
  });

  test("all three forensic inputs ABSENT → the pre-B4 overlay, byte-identical", () => {
    const legacy = applyScoringHonesty({ ...high });
    expect(legacy.capApplied).toBe(false);
    expect(legacy.cappedConsensusScore).toBe(85);
    expect(legacy.confidenceGrade).toBe("B");
    expect(legacy.confidenceReasons.some((x: string) => x.includes("FROTH"))).toBe(false);
  });
});
