import { describe, expect, test } from "bun:test";
import {
  ratingMomentum,
  type RatingActionObs,
} from "../../src/lib/engine/rating-momentum";

const AS_OF = "2025-06-30";
const DISCLAIMER = "rating actions lag fundamentals — they confirm, they do not lead";

const approx = (actual: number | null, expected: number, tol: number): boolean =>
  actual !== null && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;

function action(
  dateKey: string,
  act: string,
  over: Partial<RatingActionObs> = {},
): RatingActionObs {
  return { dateKey, agency: "CRISIL", action: act, grade: null, outlook: null, ...over };
}

describe("RATING MOMENTUM — abstain honesty", () => {
  test("no rows at all → abstain, disclaimer present", () => {
    const r = ratingMomentum([], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(0);
    expect(r.verdict).toContain("no rating actions");
    expect(r.verdict).toContain("bstain");
    expect(r.notes).toContain(DISCLAIMER);
  });

  test("reaffirm-only → abstain (nothing directional to tilt on), sample still counted", () => {
    const r = ratingMomentum(
      [
        action("2025-05-02", "Rating retained; outlook Stable"),
        action("2025-06-16", "Reaffirmed"),
      ],
      AS_OF,
    );
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(2);
    expect(r.verdict).toContain("non-directional");
    expect(r.notes).toContain(DISCLAIMER);
  });

  test("withdrawn-only → abstain; withdrawals are not in sampleCount", () => {
    const r = ratingMomentum([action("2025-06-23", "Rating withdrawn")], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(0);
    const note = r.notes.find((n) => n.includes("withdrawal"));
    expect(note).toBeDefined();
    expect(note !== undefined && note.includes("no directional signal")).toBe(true);
    expect(r.notes).toContain(DISCLAIMER);
  });

  test("malformed asOfKey → abstain outright (the window cannot be formed)", () => {
    const r = ratingMomentum([action("2025-06-23", "Downgraded")], "not-a-date");
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(0);
    expect(r.verdict).toContain("not a valid YYYY-MM-DD");
  });
});

describe("RATING MOMENTUM — directional tilt", () => {
  test("three recent downgrades → strongly negative tilt, streak −3", () => {

    const r = ratingMomentum(
      [
        action("2025-04-28", "Downgraded"),
        action("2025-06-02", "DOWNGRADED to AA- from AA"),
        action("2025-06-23", "Downgraded"),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("tilt must not be null");
    expect(tilt).toBeLessThanOrEqual(-0.5);
    expect(tilt).toBeGreaterThanOrEqual(-1);
    expect(approx(tilt, -0.9307, 0.01)).toBe(true);
    expect(r.streak).toBe(-3);
    expect(r.sampleCount).toBe(3);
    expect(r.verdict).toContain("STRONG");
    expect(r.verdict).toContain("NEGATIVE");
    expect(r.notes).toContain(DISCLAIMER);
  });

  test("conflicting agencies (1 UP + 1 DOWN) → clamped tilt halved + conflict note", () => {

    const r = ratingMomentum(
      [
        action("2025-04-01", "Downgraded", { agency: "CRISIL" }),
        action("2025-06-23", "Upgraded", { agency: "ICRA" }),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("tilt must not be null");
    expect(approx(tilt, 0.0942, 0.01)).toBe(true);
    expect(approx(tilt * 2, 0.1884, 0.01)).toBe(true);
    expect(r.streak).toBe(1);
    expect(r.sampleCount).toBe(2);
    expect(
      r.notes.some((n) => n.includes("ICRA") && n.includes("CRISIL") && n.includes("halved")),
    ).toBe(true);
  });

  test("'Rating withdrawn' is ignored — it never dilutes the sample or the tilt", () => {

    const r = ratingMomentum(
      [
        action("2025-06-23", "Downgraded"),
        action("2025-06-20", "Rating withdrawn", { agency: "India Ratings" }),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("tilt must not be null");
    expect(approx(tilt, -0.3773, 0.01)).toBe(true);
    expect(r.streak).toBe(-1);
    expect(r.sampleCount).toBe(1);
    expect(r.notes.some((n) => n.includes("withdrawal"))).toBe(true);
  });

  test("outlook-negative after a reaffirm → the outlook revision counts as direction", () => {

    const r = ratingMomentum(
      [
        action("2025-05-01", "Reaffirmed", { agency: "CRISIL" }),
        action("2025-06-15", "Outlook revised to Negative", {
          agency: "ICRA",
          outlook: "Negative",
        }),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("tilt must not be null");
    expect(tilt).toBeLessThan(0);
    expect(approx(tilt, -0.1765, 0.01)).toBe(true);
    expect(r.streak).toBe(-1);
    expect(r.sampleCount).toBe(2);
  });
});

describe("RATING MOMENTUM — window & data hygiene", () => {
  test("window boundary: an action exactly 365 days old is IN, 366 is OUT", () => {

    const edge = ratingMomentum([action("2024-06-30", "Downgraded")], AS_OF);
    const edgeTilt = edge.tilt;
    if (edgeTilt === null) throw new Error("a 365-day-old action must be in the window");
    expect(approx(edgeTilt, -0.0191, 0.005)).toBe(true);
    expect(edge.sampleCount).toBe(1);

    const outside = ratingMomentum([action("2024-06-29", "Upgraded")], AS_OF);
    expect(outside.tilt).toBeNull();
    expect(outside.sampleCount).toBe(0);
    expect(outside.notes.some((n) => n.includes("outside the 365-day window"))).toBe(true);
  });

  test("future-dated rows (after asOf) are excluded — no look-ahead", () => {
    const r = ratingMomentum([action("2025-07-05", "Upgraded")], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(0);
  });

  test("malformed dateKey rows are skipped and named, never guessed into the window", () => {

    const r = ratingMomentum(
      [
        action("2025-06-23", "Downgraded"),
        action("2025-06-31", "Downgraded"),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("the valid row must still produce a tilt");
    expect(approx(tilt, -0.3773, 0.01)).toBe(true);
    expect(r.sampleCount).toBe(1);
    expect(r.notes.some((n) => n.includes("unparseable dateKey"))).toBe(true);
  });
});

describe("RATING MOMENTUM — clamp & conflict mechanics", () => {
  test("tilt saturates at −1: three same-day downgrades", () => {

    const r = ratingMomentum(
      [
        action(AS_OF, "Downgraded"),
        action(AS_OF, "Downgraded", { agency: "ICRA" }),
        action(AS_OF, "Downgraded", { agency: "CARE" }),
      ],
      AS_OF,
    );
    expect(r.tilt).toBe(-1);
    expect(r.streak).toBe(-3);
    expect(r.sampleCount).toBe(3);
  });

  test("clamp FIRST, then the conflict halving: 4 UP + 1 DOWN same-day → exactly +0.5", () => {

    const r = ratingMomentum(
      [
        action(AS_OF, "Upgraded"),
        action(AS_OF, "Upgraded", { agency: "ICRA" }),
        action(AS_OF, "Upgraded", { agency: "CARE" }),
        action(AS_OF, "Upgraded", { agency: "India Ratings" }),
        action(AS_OF, "Downgraded", { agency: "CRISIL" }),
      ],
      AS_OF,
    );
    expect(r.tilt).toBe(0.5);
    expect(r.streak).toBe(4);
    expect(r.sampleCount).toBe(5);
    expect(r.notes.some((n) => n.toLowerCase().includes("conflict"))).toBe(true);
  });

  test("outlook revisions join the direction families for conflict detection", () => {

    const r = ratingMomentum(
      [
        action("2025-06-23", "Outlook revised to Positive", { agency: "ICRA" }),
        action("2025-06-23", "Downgraded", { agency: "CRISIL" }),
      ],
      AS_OF,
    );
    const tilt = r.tilt;
    if (tilt === null) throw new Error("tilt must not be null");
    expect(approx(tilt, -0.0943, 0.01)).toBe(true);
    expect(r.streak).toBe(1);
    expect(r.sampleCount).toBe(2);
    expect(r.notes.some((n) => n.toLowerCase().includes("conflict"))).toBe(true);
  });
});

describe("RATING MOMENTUM — classification ladder", () => {
  test("action text outranks the outlook field: 'Reaffirmed' + outlook 'Positive' is an AFFIRM, not an UP_OUTLOOK", () => {
    const r = ratingMomentum([action("2025-06-16", "Reaffirmed", { outlook: "Positive" })], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(1);
    expect(r.verdict).toContain("non-directional");
  });

  test("outlook 'Stable' on an otherwise keyword-free action → AFFIRM → abstain", () => {
    const r = ratingMomentum([action("2025-06-16", "Rating assigned", { outlook: "Stable" })], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.sampleCount).toBe(1);
  });

  test("unknown action wording → OTHER → abstain, still counted, still explained", () => {
    const r = ratingMomentum([action("2025-06-16", "Annual review completed")], AS_OF);
    expect(r.tilt).toBeNull();
    expect(r.sampleCount).toBe(1);
    expect(r.verdict).toContain("non-directional");
  });
});
