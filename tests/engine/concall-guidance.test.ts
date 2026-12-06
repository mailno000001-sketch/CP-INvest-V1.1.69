import { describe, expect, test } from "bun:test";
import { concallGuidance, GUIDANCE_TILT_UNIT, GUIDANCE_WINDOW_DAYS } from "../../src/lib/engine/concall-guidance";
import type { ConcallTranscriptObs } from "../../src/lib/engine/concall-guidance";

const AS_OF = "2026-06-30";

const rows = (obs: Array<Partial<ConcallTranscriptObs>>): ConcallTranscriptObs[] =>
  obs.map((o, i) => ({
    ticker: "TEST",
    quarterLabel: o.quarterLabel ?? `Q${i + 1} FY26`,
    heldOnKey: o.heldOnKey ?? null,
    summary: o.summary ?? "",
    toneNote: o.toneNote ?? null,
    sourceName: o.sourceName ?? "test-source",
  }));

describe("concall-guidance — classification from matched phrases only", () => {
  test("a positive-phrased transcript classifies POSITIVE with the phrases + figures cited", () => {
    const read = concallGuidance(
      rows([
        {
          quarterLabel: "Q4 FY26",
          heldOnKey: "2026-05-20",
          summary: "We expect strong demand growth of 18% this fiscal and announced capex of ₹1,200 cr for capacity expansion.",
        },
      ]),
      AS_OF,
    );
    expect(read.rows).toHaveLength(1);
    const r = read.rows[0]!;
    expect(r.classification).toBe("POSITIVE");

    expect(r.matchedPhrases.length).toBeGreaterThanOrEqual(2);
    expect(r.matchedPhrases.every((p) => p.polarity === "positive")).toBe(true);
    expect(r.growthPcts).toContain(18);
    expect(r.croreFigures).toContain(1200);
    expect(read.latest).not.toBeNull();
    expect(read.latest!.classification).toBe("POSITIVE");
  });

  test("a negative-phrased transcript classifies NEGATIVE (guidance cut + challenging macros)", () => {
    const read = concallGuidance(
      rows([
        {
          quarterLabel: "Q4 FY26",
          heldOnKey: "2026-05-20",
          summary: "The board announced a guidance cut amid challenging macros this quarter.",
        },
      ]),
      AS_OF,
    );
    expect(read.rows[0]!.classification).toBe("NEGATIVE");
    const polarities = read.rows[0]!.matchedPhrases.map((p) => p.polarity);
    expect(polarities).toContain("negative");
    expect(polarities.every((p) => p === "negative")).toBe(true);
  });

  test("equal positives and negatives → NEUTRAL (ties never guess a side)", () => {

    const read = concallGuidance(
      rows([
        {
          heldOnKey: "2026-05-20",
          summary: "We remain confident about the franchise, though the sector faces a slowdown.",
        },
      ]),
      AS_OF,
    );
    expect(read.rows[0]!.classification).toBe("NEUTRAL");
    expect(read.tilt).toBeNull();
  });

  test("zero guidance phrases → NEUTRAL with no matched phrases (never dropped silently)", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-05-20", summary: "The management discussed the quarter's results and the new plant's commissioning schedule." }]),
      AS_OF,
    );
    expect(read.rows[0]!.classification).toBe("NEUTRAL");
    expect(read.rows[0]!.matchedPhrases).toHaveLength(0);
  });

  test("toneNote is scanned too (the one-line tone read carries evidence phrases)", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-05-20", summary: "Results were discussed.", toneNote: "Management signaled a guidance cut." }]),
      AS_OF,
    );
    expect(read.rows[0]!.classification).toBe("NEGATIVE");
  });

  test("the ₹-crore fallback collector serves figures when no capex shape matched", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-05-20", summary: "Order wins stand at ₹450 cr in the quarter; no guidance language here." }]),
      AS_OF,
    );

    expect(read.rows[0]!.croreFigures).toContain(450);
  });
});

describe("concall-guidance — the latest-dated read drives the tilt", () => {
  test("a newer NEGATIVE supersedes an older POSITIVE (a quarter's guidance supersedes the prior one's)", () => {
    const read = concallGuidance(
      rows([
        { quarterLabel: "Q3 FY26", heldOnKey: "2026-02-10", summary: "We expect strong growth and remain confident." },
        { quarterLabel: "Q4 FY26", heldOnKey: "2026-05-20", summary: "The company announced a guidance cut." },
      ]),
      AS_OF,
    );
    expect(read.sampleCount).toBe(2);
    expect(read.rows[0]!.quarterLabel).toBe("Q4 FY26");
    expect(read.latest!.quarterLabel).toBe("Q4 FY26");
    expect(read.tilt).toBe(-GUIDANCE_TILT_UNIT);
    expect(read.verdict).toContain("NEGATIVE");
    expect(read.verdict).toContain("Q4 FY26");
  });

  test("a POSITIVE latest earns exactly +0.75", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-05-20", summary: "We expect strong recovery in demand growth of 15%." }]),
      AS_OF,
    );
    expect(read.tilt).toBe(GUIDANCE_TILT_UNIT);
    expect(read.tilt).toBe(0.75);
  });

  test("a NEUTRAL latest reads as NO guidance signal (tilt null, never a fake zero)", () => {
    const read = concallGuidance(
      rows([
        { heldOnKey: "2026-02-10", summary: "We expect strong growth and remain confident." },
        { heldOnKey: "2026-05-20", summary: "The management discussed the quarter's results." },
      ]),
      AS_OF,
    );
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("no guidance signal"))).toBe(true);
  });

  test("undated rows are classified but NEVER the latest (an undated row cannot claim to be the freshest view)", () => {
    const read = concallGuidance(
      rows([
        { quarterLabel: "Q2 FY26 (undated)", heldOnKey: null, summary: "We expect strong growth and remain confident." },
        { quarterLabel: "Q1 FY26", heldOnKey: "2025-08-15", summary: "The company announced a guidance cut." },
      ]),
      AS_OF,
    );
    expect(read.sampleCount).toBe(2);

    expect(read.latest!.quarterLabel).toBe("Q1 FY26");
    expect(read.tilt).toBe(-GUIDANCE_TILT_UNIT);
    expect(read.notes.some((n) => n.includes("no held-on date"))).toBe(true);
  });

  test("ONLY undated rows → classified but tilt null (the freshest-view tilt needs a dated read)", () => {
    const read = concallGuidance(rows([{ heldOnKey: null, summary: "We expect strong growth." }]), AS_OF);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]!.classification).toBe("POSITIVE");
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("none carries a held-on date"))).toBe(true);
  });
});

describe("concall-guidance — window honesty", () => {
  test(`transcripts older than ${GUIDANCE_WINDOW_DAYS} days carry zero weight (the boundary day itself is IN)`, () => {

    const read = concallGuidance(
      rows([
        { heldOnKey: "2025-03-30", summary: "We expect strong growth of 20%." },
        { heldOnKey: "2025-03-31", summary: "The company announced a guidance cut." },
      ]),
      AS_OF,
    );
    expect(read.sampleCount).toBe(1);
    expect(read.rows[0]!.heldOnKey).toBe("2025-03-31");
    expect(read.notes.some((n) => n.includes("predate"))).toBe(true);
    expect(read.tilt).toBe(-GUIDANCE_TILT_UNIT);
  });

  test("future-dated transcripts are excluded — no look-ahead", () => {
    const read = concallGuidance(
      rows([
        { heldOnKey: "2026-08-01", summary: "We expect strong growth." },
        { heldOnKey: "2026-05-20", summary: "We expect strong growth of 10%." },
      ]),
      AS_OF,
    );
    expect(read.sampleCount).toBe(1);
    expect(read.notes.some((n) => n.includes("after the as-of date"))).toBe(true);
  });

  test("empty summaries are skipped whole + counted", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-05-20", summary: "   " }, { heldOnKey: "2026-05-18", summary: "We remain confident." }]),
      AS_OF,
    );
    expect(read.sampleCount).toBe(1);
    expect(read.notes.some((n) => n.includes("empty summary"))).toBe(true);
  });

  test("an empty input abstains with the honest no-dated-transcript verdict", () => {
    const read = concallGuidance([], AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(0);
    expect(read.verdict).toContain("no signal");
  });

  test("an invalid as-of key abstains (no window can be formed)", () => {
    const read = concallGuidance(rows([{ heldOnKey: "2026-05-20", summary: "We expect strong growth." }]), "not-a-date");
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(0);
    expect(read.verdict).toContain("ABSTAIN");
  });

  test("an impossible calendar date (2026-02-31) is undated, never rolled over", () => {
    const read = concallGuidance(
      rows([{ heldOnKey: "2026-02-31", summary: "We expect strong growth." }]),
      AS_OF,
    );
    expect(read.rows[0]!.classification).toBe("POSITIVE");
    expect(read.tilt).toBeNull();
  });
});
