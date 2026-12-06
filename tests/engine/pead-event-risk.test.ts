import { describe, expect, test } from "bun:test";
import {
  computePeadEffect,
  PEAD_DRIFT_TILT_MAX_PCT,
  PEAD_DRIFT_TILT_PER_SIGMA,
  PEAD_EVENT_RISK_BAND_FACTOR,
  PEAD_EVENT_RISK_WINDOW_DAYS,
} from "../../src/lib/engine/pead-event-risk";

describe("computePeadEffect — the event-risk window (the calendar leg)", () => {
  test("the constants are the documented ones (42-day window · ×1.3 · 0.5%/σ · ±2 cap)", () => {
    expect(PEAD_EVENT_RISK_WINDOW_DAYS).toBe(42);
    expect(PEAD_EVENT_RISK_BAND_FACTOR).toBe(1.3);
    expect(PEAD_DRIFT_TILT_PER_SIGMA).toBe(0.5);
    expect(PEAD_DRIFT_TILT_MAX_PCT).toBe(2);
  });

  test("results in 12 days → bands ×1.3 with the plain-language note", () => {
    const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: null })!;
    expect(r.bandWideningFactor).toBe(1.3);
    expect(r.driftTiltPct).toBe(0);
    expect(r.notes).toEqual(["results in 12 days — event risk, bands widened 1.3×"]);
  });

  test("the window boundaries: 0 and 42 widen ×1.3; 43 does not", () => {
    expect(computePeadEffect({ daysToNextResults: 0, lastSueZ: null })!.bandWideningFactor).toBe(1.3);
    expect(computePeadEffect({ daysToNextResults: 42, lastSueZ: null })!.bandWideningFactor).toBe(1.3);
    const outside = computePeadEffect({ daysToNextResults: 43, lastSueZ: null })!;
    expect(outside.bandWideningFactor).toBe(1);
    expect(outside.notes[0]).toContain("outside the 6-week event-risk window, bands unchanged");
  });

  test("a negative day count is bad data, treated as absent (the band-calibration convention)", () => {

    expect(computePeadEffect({ daysToNextResults: -5, lastSueZ: null })).toBeNull();

    const r = computePeadEffect({ daysToNextResults: -5, lastSueZ: 1.8 })!;
    expect(r.bandWideningFactor).toBe(1);
    expect(r.driftTiltPct).toBe(0.9);
    expect(r.notes).toHaveLength(1);
  });

  test("the day note pluralizes honestly (1 day, 2 days)", () => {
    expect(computePeadEffect({ daysToNextResults: 1, lastSueZ: null })!.notes[0]).toBe("results in 1 day — event risk, bands widened 1.3×");
    expect(computePeadEffect({ daysToNextResults: 2, lastSueZ: null })!.notes[0]).toBe("results in 2 days — event risk, bands widened 1.3×");
  });
});

describe("computePeadEffect — the post-earnings drift (the surprise leg)", () => {
  test("SUE +1.8σ → drift +0.9%/yr with the plain-language note", () => {
    const r = computePeadEffect({ daysToNextResults: null, lastSueZ: 1.8 })!;
    expect(r.bandWideningFactor).toBe(1);
    expect(r.driftTiltPct).toBe(0.9);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toContain("last surprise +1.8σ");
    expect(r.notes[0]).toContain("mild positive drift");
    expect(r.notes[0]).toContain("+0.90%/yr");
  });

  test("the ±2 clamp: SUE +6 → +2; SUE −6 → −2; SUE −0.9 → −0.45", () => {
    expect(computePeadEffect({ daysToNextResults: 5, lastSueZ: 6 })!.driftTiltPct).toBe(2);
    expect(computePeadEffect({ daysToNextResults: 5, lastSueZ: -6 })!.driftTiltPct).toBe(-2);
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: -0.9 })!.driftTiltPct).toBe(-0.45);
  });

  test("the strength wording: |z| < 2.5 mild, ≥ 2.5 strong (the note says which)", () => {
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: 1.8 })!.notes[0]).toContain("mild positive drift");
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: 3.2 })!.notes[0]).toContain("strong positive drift");
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: -1.2 })!.notes[0]).toContain("mild negative drift");
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: -4 })!.notes[0]).toContain("strong negative drift");
  });

  test("both legs together: days 12 + SUE +1.8 → ×1.3 bands + 0.9 drift, TWO notes", () => {
    const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8 })!;
    expect(r.bandWideningFactor).toBe(1.3);
    expect(r.driftTiltPct).toBe(0.9);
    expect(r.notes).toHaveLength(2);
    expect(r.notes[0]).toBe("results in 12 days — event risk, bands widened 1.3×");
    expect(r.notes[1]).toContain("last surprise +1.8σ — mild positive drift");
  });
});

describe("computePeadEffect — null-honesty", () => {
  test("both legs absent → null (no event window, no term)", () => {
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: null })).toBeNull();
    expect(computePeadEffect({})).toBeNull();
  });

  test("NaN legs are absent too (never a fabricated window or surprise)", () => {
    expect(computePeadEffect({ daysToNextResults: Number.NaN, lastSueZ: null })).toBeNull();
    expect(computePeadEffect({ daysToNextResults: 10, lastSueZ: Number.NaN })!.driftTiltPct).toBe(0);
  });

  test("deterministic: same input → deep-equal result", () => {
    const a = computePeadEffect({ daysToNextResults: 21, lastSueZ: 2.2 });
    const b = computePeadEffect({ daysToNextResults: 21, lastSueZ: 2.2 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("computePeadEffect — Wave K2 sueZConsensus (labelled context, never a driver)", () => {
  test("absent sueZConsensus → byte-identical result (no key, no note, unchanged tilt)", () => {
    const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8 })!;
    expect(r.bandWideningFactor).toBe(1.3);
    expect(r.driftTiltPct).toBe(0.9);
    expect(r.effectiveSueZ).toBe(1.8);

    expect("sueZConsensus" in r).toBe(false);
    expect(r.notes).toHaveLength(2);
    expect(JSON.stringify(r)).toBe(
      JSON.stringify({ bandWideningFactor: 1.3, driftTiltPct: 0.9, effectiveSueZ: 1.8, notes: r.notes }),
    );
  });

  test("present sueZConsensus → echoed as context; the drift is STILL priced on the own-history lens", () => {
    const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8, sueZConsensus: 0.8 })!;
    expect(r.sueZConsensus).toBe(0.8);
    expect(r.driftTiltPct).toBe(0.9);
    expect(r.effectiveSueZ).toBe(1.8);
    expect(r.bandWideningFactor).toBe(1.3);
    expect(r.notes).toHaveLength(3);
    expect(r.notes[2]).toContain("two SUE lenses");
    expect(r.notes[2]).toContain("own-history (lite) +1.8σ");
    expect(r.notes[2]).toContain("street-consensus (Wave K2) +0.8σ");
    expect(r.notes[2]).toContain("labelled context");
  });

  test("present with NO own-history SUE (calendar only) → the context still rides, drift stays 0", () => {
    const r = computePeadEffect({ daysToNextResults: 20, lastSueZ: null, sueZConsensus: -1.2 })!;
    expect(r.driftTiltPct).toBe(0);
    expect(r.effectiveSueZ).toBeUndefined();
    expect(r.sueZConsensus).toBe(-1.2);
    expect(r.notes).toHaveLength(2);
    expect(r.notes[1]).toContain("own-history (lite) absent");
    expect(r.notes[1]).toContain("street-consensus (Wave K2) −1.2σ");
  });

  test("a NaN/non-finite sueZConsensus is treated as absent (never a fabricated lens)", () => {
    const r = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8, sueZConsensus: Number.NaN })!;
    expect("sueZConsensus" in r).toBe(false);
    expect(r.notes).toHaveLength(2);
    expect(r.driftTiltPct).toBe(0.9);
  });

  test("consensus-only input → still null (context never creates an effect)", () => {
    expect(computePeadEffect({ sueZConsensus: 2.5 })).toBeNull();
    expect(computePeadEffect({ daysToNextResults: null, lastSueZ: null, sueZConsensus: 2.5 })).toBeNull();
  });

  test("deterministic with the context lens: same input → deep-equal result", () => {
    const a = computePeadEffect({ daysToNextResults: 21, lastSueZ: 2.2, sueZConsensus: 0.4 });
    const b = computePeadEffect({ daysToNextResults: 21, lastSueZ: 2.2, sueZConsensus: 0.4 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
