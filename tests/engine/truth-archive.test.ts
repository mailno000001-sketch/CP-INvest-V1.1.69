import { describe, expect, test } from "bun:test";
import { archiveEraLabel, classifyDelisted, pitAttrition } from "../../src/lib/engine/truth-archive";

describe("truth-archive — the era label", () => {
  test("an empty archive is EMPTY with the FETCH ALL planting note", () => {
    const r = archiveEraLabel({ firstDay: null, lastDay: null, dayCount: 0 });
    expect(r.era).toBe("EMPTY");
    expect(r.label).toContain("FETCH ALL");
    expect(r.preArchiveNote).toContain("survivorship");
  });

  test("a live archive names its span and the pre-archive boundary by date", () => {
    const r = archiveEraLabel({ firstDay: "2026-10-01", lastDay: "2026-10-21", dayCount: 15 });
    expect(r.era).toBe("LIVE");
    expect(r.label).toContain("15 archived trading day(s)");
    expect(r.preArchiveNote).toContain("before 2026-10-01");
    expect(r.preArchiveNote).toContain("PRE-ARCHIVE ERA");
  });

  test("a positive dayCount with null days is still EMPTY (honest guard)", () => {
    expect(archiveEraLabel({ firstDay: null, lastDay: null, dayCount: 7 }).era).toBe("EMPTY");
  });
});

describe("truth-archive — the PIT attrition (the observed survivorship)", () => {
  test("disappearances and joiners are both named, share hand-derived", () => {
    const r = pitAttrition(["A", "B", "C", "D"], ["A", "B", "C", "E"]);
    expect(r.disappeared).toEqual(["D"]);
    expect(r.joined).toEqual(["E"]);
    expect(r.disappearedSharePct).toBe(25);
    expect(r.note).toContain("25.0%");
  });

  test("identical sets ⇒ zero attrition, identical-set share is 0 (not null)", () => {
    const r = pitAttrition(["X", "Y"], ["Y", "X"]);
    expect(r.disappeared).toEqual([]);
    expect(r.disappearedSharePct).toBe(0);
  });

  test("an empty side ⇒ the share is null, never zero-filled", () => {
    expect(pitAttrition([], ["A"]).disappearedSharePct).toBeNull();
    expect(pitAttrition(["A"], []).disappearedSharePct).toBeNull();
  });

  test("duplicate tickers collapse to sets on both sides", () => {
    const r = pitAttrition(["A", "A", "B"], ["A", "B", "B"]);
    expect(r.firstCount).toBe(2);
    expect(r.latestCount).toBe(2);
    expect(r.disappeared).toEqual([]);
  });
});

describe("truth-archive — the delisted ledger", () => {
  const days = Array.from({ length: 21 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
  const mk = (symbol: string, lastSeenKey: string, inCompanyTable: boolean) => ({
    symbol,
    lastSeries: "EQ",
    lastSeenKey,
    firstSeenKey: "2026-10-01",
    inCompanyTable,
  });

  test("the three verdicts and the inclusive 10-day boundary", () => {
    const ledger = classifyDelisted(
      [mk("RELIANCE", "2026-10-21", true), mk("NEWIPO", "2026-10-21", false), mk("DEADCO", "2026-10-05", false), mk("EDGE10", "2026-10-11", true), mk("EDGE09", "2026-10-10", true)],
      days,
      10,
    );
    const bySym = new Map(ledger.entries.map((e) => [e.symbol, e.verdict]));
    expect(bySym.get("RELIANCE")).toBe("STILL_TRACKED");
    expect(bySym.get("NEWIPO")).toBe("NOT_TRACKED_BY_TERMINAL");
    expect(bySym.get("DEADCO")).toBe("VANISHED_FROM_EXCHANGE");
    expect(bySym.get("EDGE10")).toBe("STILL_TRACKED");
    expect(bySym.get("EDGE09")).toBe("VANISHED_FROM_EXCHANGE");
    expect(ledger.counts.VANISHED_FROM_EXCHANGE).toBe(2);
    expect(ledger.vanishedBeforeIndex).toBe(10);
  });

  test("an archive shorter than the recency window can vanish nobody (the holiday guard)", () => {
    const days5 = Array.from({ length: 5 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
    const r = classifyDelisted([mk("OLDCO", "2026-09-01", true)], days5, 10);
    expect(r.counts.VANISHED_FROM_EXCHANGE).toBe(0);
    expect(r.entries[0]?.verdict).toBe("STILL_TRACKED");
  });

  test("a vanished symbol absent from the Company table is still VANISHED (the exchange verdict outranks the tracking verdict)", () => {
    const r = classifyDelisted([mk("UNTRACKED_DEAD", "2026-10-02", false)], days, 10);
    expect(r.entries[0]?.verdict).toBe("VANISHED_FROM_EXCHANGE");
  });

  test("empty facts or empty days ⇒ the empty ledger, never a guess", () => {
    expect(classifyDelisted([], days, 10).entries).toEqual([]);
    expect(classifyDelisted([mk("A", "2026-10-21", true)], [], 10).entries).toEqual([]);
  });

  test("the why names the last-seen date and the absence span", () => {
    const r = classifyDelisted([mk("DEADCO", "2026-10-05", false)], days, 10);
    expect(r.entries[0]?.why).toContain("2026-10-05");
    expect(r.entries[0]?.why).toContain("absent from the");
  });
});
