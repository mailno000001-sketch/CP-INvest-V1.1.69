import { describe, expect, test } from "bun:test";
import {
  IPO_PRELISTING_STATUSES,
  IPO_SORTS,
  IPO_STATUS_ANNOUNCED,
  IPO_STATUS_CLOSED,
  IPO_STATUS_LISTED,
  IPO_STATUS_OPEN,
  IPO_STATUS_WITHDRAWN,
  computeIpoStats,
  ipoDateKey,
  ipoLifecycle,
  ipoRankList,
  isDateKey,
  mergeIpoStatus,
  scoreIpo,
  sortIpoEvents,
  type IpoEventLite,
} from "../../src/lib/engine/ipo-tracking";

const NOW = Date.parse("2026-03-30T12:00:00Z");

const TODAY = "2026-03-30";
const YESTERDAY = "2026-03-29";
const TOMORROW = "2026-03-31";
const D4 = "2026-04-03";
const D5 = "2026-04-04";
const WEEK_AGO = "2026-03-23";
const MONTH_AGO = "2026-02-28";

function mkIpo(partial: Partial<IpoEventLite> & Pick<IpoEventLite, "id" | "companyName">): IpoEventLite {
  return {
    ticker: null,
    status: "announced",
    announcedDateKey: null,
    openDateKey: null,
    closeDateKey: null,
    listingDateKey: null,
    allotmentDateKey: null,
    issueSizeCr: null,
    freshIssueCr: null,
    priceBandLow: null,
    priceBandHigh: null,
    lotSize: null,
    subscriptionX: null,
    gmpRs: null,
    listingGainPct: null,
    cutoffPrice: null,
    listingClose: null,
    ipoScore: null,
    category: null,
    sector: null,
    exchange: null,
    notes: null,
    source: "test",
    sourceUrl: null,
    deepQueued: false,
    ...partial,
  };
}

function pillarOf(e: IpoEventLite, label: string) {
  return scoreIpo(e).pillars.find((p) => p.label === label)!;
}

describe("isDateKey / ipoDateKey — guards", () => {
  test("well-formed keys pass, junk fails", () => {
    expect(isDateKey("2026-03-30")).toBe(true);
    expect(isDateKey("2026-3-30")).toBe(false);
    expect(isDateKey("26-03-30")).toBe(false);
    expect(isDateKey(null)).toBe(false);
    expect(isDateKey("dates")).toBe(false);
  });
  test("primary milestone date: listing > close > open > announced", () => {
    expect(ipoDateKey(mkIpo({ id: "a", companyName: "A", listingDateKey: "2026-04-10", closeDateKey: "2026-04-01" }))).toBe("2026-04-10");
    expect(ipoDateKey(mkIpo({ id: "a", companyName: "A", closeDateKey: "2026-04-01", openDateKey: "2026-03-28" }))).toBe("2026-04-01");
    expect(ipoDateKey(mkIpo({ id: "a", companyName: "A", openDateKey: "2026-03-28", announcedDateKey: "2026-03-01" }))).toBe("2026-03-28");
    expect(ipoDateKey(mkIpo({ id: "a", companyName: "A", announcedDateKey: "2026-03-01" }))).toBe("2026-03-01");
    expect(ipoDateKey(mkIpo({ id: "a", companyName: "A" }))).toBeNull();
  });
});

describe("ipoLifecycle — the 5 states, derived fresh from dates", () => {
  test("LISTED: listing date known and already passed (+ daysSinceListing math)", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "listed", listingDateKey: WEEK_AGO }), NOW);
    expect(lc.status).toBe("LISTED");
    expect(lc.daysSinceListing).toBe(7);
    expect(lc.openInDays).toBeNull();
    expect(lc.listsInDays).toBeNull();
  });

  test("LISTED: listing TODAY counts as day 0", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "listed", listingDateKey: TODAY, openDateKey: YESTERDAY }), NOW);
    expect(lc.status).toBe("LISTED");
    expect(lc.daysSinceListing).toBe(0);
  });

  test("LISTED: sweep-reported listing without a date — the fact survives, the date does not", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "listed", listingGainPct: 22.5 }), NOW);
    expect(lc.status).toBe("LISTED");
    expect(lc.daysSinceListing).toBeNull();
  });

  test("OPEN: today between open and close (inclusive of both)", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "open", openDateKey: "2026-03-28", closeDateKey: "2026-04-01" }), NOW);
    expect(lc.status).toBe("OPEN");

    const openEnded = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "open", openDateKey: "2026-03-28" }), NOW);
    expect(openEnded.status).toBe("OPEN");
  });

  test("OPEN: today is the close day itself (close end-of-day)", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "open", openDateKey: "2026-03-28", closeDateKey: TODAY }), NOW);
    expect(lc.status).toBe("OPEN");
  });

  test("CLOSED·AWAITING LISTING: close passed, no listing yet", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "closed", openDateKey: "2026-03-25", closeDateKey: "2026-03-27" }), NOW);
    expect(lc.status).toBe("CLOSED·AWAITING LISTING");
    expect(lc.listsInDays).toBeNull();
    expect(lc.daysSinceListing).toBeNull();
  });

  test("CLOSED·AWAITING LISTING: a known FUTURE listing date yields listsInDays", () => {
    const lc = ipoLifecycle(
      mkIpo({ id: "a", companyName: "A", status: "closed", openDateKey: "2026-03-25", closeDateKey: "2026-03-27", listingDateKey: D5 }),
      NOW,
    );
    expect(lc.status).toBe("CLOSED·AWAITING LISTING");
    expect(lc.listsInDays).toBe(5);
  });

  test("UPCOMING: open date in the future (+ openInDays math)", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "announced", openDateKey: D5, closeDateKey: "2026-04-07" }), NOW);
    expect(lc.status).toBe("UPCOMING");
    expect(lc.openInDays).toBe(5);
    expect(lc.listsInDays).toBeNull();
    expect(lc.daysSinceListing).toBeNull();
  });

  test("UPCOMING: only a future listing date known (no open date)", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "announced", listingDateKey: D4 }), NOW);
    expect(lc.status).toBe("UPCOMING");
    expect(lc.listsInDays).toBe(4);
  });

  test("UPCOMING: announced (past) with no open/listing dates — nothing datable has happened yet", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "announced", announcedDateKey: "2026-03-01" }), NOW);
    expect(lc.status).toBe("UPCOMING");
    expect(lc.openInDays).toBeNull();
    expect(lc.listsInDays).toBeNull();
  });

  test("UNKNOWN: no usable dates at all — honest nulls everywhere", () => {
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "announced" }), NOW);
    expect(lc.status).toBe("UNKNOWN");
    expect(lc.openInDays).toBeNull();
    expect(lc.listsInDays).toBeNull();
    expect(lc.daysSinceListing).toBeNull();
  });

  test("UNKNOWN: withdrawn IPOs have no live lifecycle", () => {
    const lc = ipoLifecycle(
      mkIpo({ id: "a", companyName: "A", status: "withdrawn", openDateKey: YESTERDAY, closeDateKey: TOMORROW }),
      NOW,
    );
    expect(lc.status).toBe("UNKNOWN");
  });

  test("malformed date keys are ignored (treated as absent, never guessed)", () => {

    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "listed", listingDateKey: "not-a-date" }), NOW);
    expect(lc.status).toBe("LISTED");
    expect(lc.daysSinceListing).toBeNull();

    const lc2 = ipoLifecycle(
      mkIpo({ id: "b", companyName: "B", status: "announced", listingDateKey: "not-a-date", announcedDateKey: "2026-03-01" }),
      NOW,
    );
    expect(lc2.status).toBe("UPCOMING");
  });

  test("the IST day boundary is respected by the injected clock", () => {

    const lateNight = Date.parse("2026-03-30T18:31:00Z");
    const lc = ipoLifecycle(mkIpo({ id: "a", companyName: "A", status: "open", openDateKey: "2026-03-28", closeDateKey: TODAY }), lateNight);
    expect(lc.status).toBe("CLOSED·AWAITING LISTING");
  });
});

describe("scoreIpo — the null-honest 4-pillar score", () => {
  test("no disclosed pillars → score null (insufficient data is the honest answer)", () => {
    const s = scoreIpo(mkIpo({ id: "a", companyName: "A" }));
    expect(s.score).toBeNull();
    expect(s.max).toBe(100);
    expect(s.pillars).toHaveLength(4);
    for (const p of s.pillars) {
      expect(p.score).toBeNull();
      expect(p.max).toBe(25);
    }
  });

  test("Demand: strong band (15-50X) scores 22 and cites the number", () => {
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", subscriptionX: 34.2 }), "Demand");
    expect(p.score).toBe(22);
    expect(p.why).toContain("34.2X");
    expect(p.why).toContain("15-50X");
  });

  test("Demand: EUPHORIA — >50X caps the pillar BELOW the 15-50X band (documented, deliberate)", () => {
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", subscriptionX: 82 }), "Demand");
    expect(p.score).toBe(12);
    expect(p.score!).toBeLessThan(22);
    expect(p.why).toContain("82X");
    expect(p.why).toContain("CAPPED");
  });

  test("Demand: moderate / low / under-subscribed bands", () => {
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", subscriptionX: 9 }), "Demand").score).toBe(15);
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", subscriptionX: 3 }), "Demand").score).toBe(9);
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", subscriptionX: 1.4 }), "Demand").score).toBe(4);
  });

  test("Grey-market: strong (≥20% of band) / moderate / weak bands, numbers cited", () => {
    const strong = pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: 25, priceBandHigh: 100 }), "Grey-market signal");
    expect(strong.score).toBe(22);
    expect(strong.why).toContain("₹25");
    expect(strong.why).toContain("₹100");
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: 10, priceBandHigh: 100 }), "Grey-market signal").score).toBe(14);
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: 2, priceBandHigh: 100 }), "Grey-market signal").score).toBe(6);
  });

  test("Grey-market: NEGATIVE GMP is red — score 0, discount cited", () => {
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: -20, priceBandHigh: 100 }), "Grey-market signal");
    expect(p.score).toBe(0);
    expect(p.why).toContain("DISCOUNT");
    expect(p.why).toContain("₹-20");
  });

  test("Grey-market: GMP without a band/cutoff stays NULL (the ratio cannot be computed — never guessed)", () => {
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: 50 }), "Grey-market signal");
    expect(p.score).toBeNull();
    expect(p.why).toContain("cannot be computed");

    expect(pillarOf(mkIpo({ id: "a", companyName: "A", gmpRs: 15, cutoffPrice: 100 }), "Grey-market signal").score).toBe(14);
  });

  test("Issue economics: mostly-fresh capital scores high, pure OFS scores low, numbers cited", () => {
    const fresh = pillarOf(mkIpo({ id: "a", companyName: "A", issueSizeCr: 400, freshIssueCr: 350 }), "Issue economics");
    expect(fresh.score).toBe(25);
    expect(fresh.why).toContain("350");
    expect(fresh.why).toContain("400");
    expect(fresh.why).toContain("88%");
    const ofs = pillarOf(mkIpo({ id: "b", companyName: "B", issueSizeCr: 400, freshIssueCr: 40 }), "Issue economics");
    expect(ofs.score).toBe(14);
    expect(ofs.why).toContain("OFFER-FOR-SALE");
    expect(pillarOf(mkIpo({ id: "c", companyName: "C", issueSizeCr: 400, freshIssueCr: 200 }), "Issue economics").score).toBe(20);
    expect(pillarOf(mkIpo({ id: "d", companyName: "D", issueSizeCr: 4000, freshIssueCr: 3000 }), "Issue economics").score).toBe(19);
  });

  test("Issue economics: undisclosed fresh share → size component only; undisclosed size → pillar null", () => {
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", issueSizeCr: 400 }), "Issue economics");
    expect(p.score).toBe(10);
    expect(p.why).toContain("NOT disclosed");
    expect(pillarOf(mkIpo({ id: "b", companyName: "B", freshIssueCr: 300 }), "Issue economics").score).toBeNull();
    expect(pillarOf(mkIpo({ id: "c", companyName: "C" }), "Issue economics").score).toBeNull();
  });

  test("Listing outcome: RETROSPECTIVE — null before listing, scored after with the number cited", () => {
    expect(pillarOf(mkIpo({ id: "a", companyName: "A", status: "open", listingGainPct: null }), "Listing outcome").score).toBeNull();
    const p = pillarOf(mkIpo({ id: "a", companyName: "A", status: "listed", listingGainPct: 55 }), "Listing outcome");
    expect(p.score).toBe(25);
    expect(p.why).toContain("55");
    const broken = pillarOf(mkIpo({ id: "b", companyName: "B", status: "listed", listingGainPct: -12.5 }), "Listing outcome");
    expect(broken.score).toBe(2);
    expect(broken.why).toContain("-12.5");
  });

  test("rescale: ONE disclosed pillar is scored over its own 25 — never padded with guesses", () => {

    expect(scoreIpo(mkIpo({ id: "a", companyName: "A", subscriptionX: 34.2 })).score).toBe(88);

    expect(scoreIpo(mkIpo({ id: "b", companyName: "B", subscriptionX: 3.6 })).score).toBe(36);
  });

  test("rescale: TWO disclosed pillars score over 50", () => {

    const s = scoreIpo(mkIpo({ id: "a", companyName: "A", subscriptionX: 34.2, gmpRs: 25, priceBandHigh: 100 }));
    expect(s.score).toBe(88);
  });

  test("rescale: all four pillars score over 100 (the post-listing mix re-normalises)", () => {
    const s = scoreIpo(
      mkIpo({
        id: "a",
        companyName: "A",
        status: "listed",
        subscriptionX: 10,
        gmpRs: 10,
        priceBandHigh: 100,
        issueSizeCr: 400,
        freshIssueCr: 350,
        listingGainPct: 55,
      }),
    );
    expect(s.score).toBe(79);
    expect(s.pillars.every((p) => p.score != null)).toBe(true);
  });

  test("a null score never blocks the other pillars (partial honesty)", () => {
    const s = scoreIpo(mkIpo({ id: "a", companyName: "A", subscriptionX: 34.2, listingGainPct: null }));
    expect(s.score).toBe(88);
    expect(s.pillars[3].score).toBeNull();
  });
});

describe("computeIpoStats — null-honest aggregation", () => {
  const listed = (id: string, gain: number, listingKey = WEEK_AGO) =>
    mkIpo({ id, companyName: `Listed ${id}`, status: "listed", listingDateKey: listingKey, listingGainPct: gain });

  test("median listing gain over LISTED events only — even count averages the middle two", () => {
    const stats = computeIpoStats(
      [listed("a", 10), listed("b", 20), listed("c", 30), listed("d", 40), mkIpo({ id: "e", companyName: "Open", status: "open", openDateKey: YESTERDAY, closeDateKey: TOMORROW, listingGainPct: null })],
      NOW,
    );
    expect(stats.medianListingGainPct).toBe(25);
    expect(stats.bestListing?.companyName).toBe("Listed d");
    expect(stats.worstListing?.companyName).toBe("Listed a");
    expect(stats.openNow).toBe(1);
    expect(stats.listedThisMonth).toBe(4);
  });

  test("odd count takes the middle value exactly", () => {
    const stats = computeIpoStats([listed("a", 10), listed("b", 30), listed("c", 60)], NOW);
    expect(stats.medianListingGainPct).toBe(30);
    expect(stats.bestListing?.companyName).toBe("Listed c");
    expect(stats.worstListing?.companyName).toBe("Listed a");
  });

  test("no listed events → median/best/worst null (never zero)", () => {
    const stats = computeIpoStats(
      [mkIpo({ id: "a", companyName: "A", status: "announced", announcedDateKey: "2026-03-01" })],
      NOW,
    );
    expect(stats.medianListingGainPct).toBeNull();
    expect(stats.bestListing).toBeNull();
    expect(stats.worstListing).toBeNull();
    expect(stats.avgSubscriptionX).toBeNull();
    expect(stats.total).toBe(1);
    expect(stats.upcoming).toBe(1);
  });

  test("empty input → total 0, everything null", () => {
    const stats = computeIpoStats([], NOW);
    expect(stats.total).toBe(0);
    expect(stats.openNow).toBe(0);
    expect(stats.medianListingGainPct).toBeNull();
    expect(stats.byCategory).toEqual([]);
  });

  test("avgSubscriptionX averages DISCLOSED rows only", () => {
    const stats = computeIpoStats(
      [
        mkIpo({ id: "a", companyName: "A", subscriptionX: 10 }),
        mkIpo({ id: "b", companyName: "B", subscriptionX: 30 }),
        mkIpo({ id: "c", companyName: "C", subscriptionX: null }),
      ],
      NOW,
    );
    expect(stats.avgSubscriptionX).toBe(20);
  });

  test("listedThisMonth: only same IST calendar month counts", () => {
    const stats = computeIpoStats([listed("a", 10, WEEK_AGO), listed("b", 10, MONTH_AGO)], NOW);
    expect(stats.listedThisMonth).toBe(1);
    expect(stats.total).toBe(2);
  });

  test("byCategory counts (null → 'unknown'), sorted by count desc then name", () => {
    const stats = computeIpoStats(
      [
        mkIpo({ id: "a", companyName: "A", category: "mainboard" }),
        mkIpo({ id: "b", companyName: "B", category: "mainboard" }),
        mkIpo({ id: "c", companyName: "C", category: "sme" }),
        mkIpo({ id: "d", companyName: "D", category: null }),
      ],
      NOW,
    );
    expect(stats.byCategory).toEqual([
      { category: "mainboard", count: 2 },
      { category: "sme", count: 1 },
      { category: "unknown", count: 1 },
    ]);
  });
});

describe("sortIpoEvents — 7 keys × asc/desc, nulls LAST both directions, deterministic ties", () => {
  const a = mkIpo({ id: "1", companyName: "Alpha Ltd", issueSizeCr: 500, subscriptionX: 34.2, gmpRs: 25, listingGainPct: 12, priceBandHigh: 100, listingDateKey: WEEK_AGO, status: "listed" });
  const b = mkIpo({ id: "2", companyName: "Beta Ltd", issueSizeCr: 100, subscriptionX: 3.6, gmpRs: 5, listingGainPct: -8, priceBandHigh: 100, listingDateKey: MONTH_AGO, status: "listed" });
  const c = mkIpo({ id: "3", companyName: "Gamma Ltd", issueSizeCr: null, subscriptionX: null, gmpRs: null, listingGainPct: null, openDateKey: D5, status: "announced" });
  const rows = [a, b, c];

  const ids = (sorted: IpoEventLite[]) => sorted.map((r) => r.id);

  test("size: desc → 500, 100, null last; asc → 100, 500, null STILL last", () => {
    expect(ids(sortIpoEvents(rows, "size", "desc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "size", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("subscription: nulls last both directions", () => {
    expect(ids(sortIpoEvents(rows, "subscription", "desc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "subscription", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("gmp: nulls last both directions", () => {
    expect(ids(sortIpoEvents(rows, "gmp", "desc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "gmp", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("listingGain: nulls last both directions", () => {
    expect(ids(sortIpoEvents(rows, "listingGain", "desc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "listingGain", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("score: fresh scoreIpo values, nulls last both directions", () => {
    expect(ids(sortIpoEvents(rows, "score", "desc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "score", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("date: primary milestone date (listing > close > open > announced)", () => {

    expect(ids(sortIpoEvents(rows, "date", "desc"))).toEqual(["3", "1", "2"]);
    expect(ids(sortIpoEvents(rows, "date", "asc"))).toEqual(["2", "1", "3"]);
  });

  test("date: rows with NO dates at all sort last in both directions", () => {
    const noDate = mkIpo({ id: "4", companyName: "No Dates" });
    const withDate = mkIpo({ id: "5", companyName: "Has Date", announcedDateKey: "2026-03-01" });
    expect(ids(sortIpoEvents([noDate, withDate], "date", "desc"))).toEqual(["5", "4"]);
    expect(ids(sortIpoEvents([noDate, withDate], "date", "asc"))).toEqual(["5", "4"]);
  });

  test("company: A→Z asc, Z→A desc", () => {
    expect(ids(sortIpoEvents(rows, "company", "asc"))).toEqual(["1", "2", "3"]);
    expect(ids(sortIpoEvents(rows, "company", "desc"))).toEqual(["3", "2", "1"]);
  });

  test("v1.7.10 sector: A→Z asc, Z→A desc, empty/unknown LAST both directions", () => {
    const s1 = mkIpo({ id: "s1", companyName: "Alpha Ltd", sector: "Banking" });
    const s2 = mkIpo({ id: "s2", companyName: "Beta Ltd", sector: "Aerospace" });
    const s3 = mkIpo({ id: "s3", companyName: "Gamma Ltd", sector: null });
    expect(ids(sortIpoEvents([s1, s2, s3], "sector", "asc"))).toEqual(["s2", "s1", "s3"]);
    expect(ids(sortIpoEvents([s1, s2, s3], "sector", "desc"))).toEqual(["s1", "s2", "s3"]);
    const blank = mkIpo({ id: "s4", companyName: "Blank Ltd", sector: "  " });
    expect(ids(sortIpoEvents([blank, s1], "sector", "asc"))).toEqual(["s1", "s4"]);
  });

  test("v1.7.10 category: mainboard/SME, empty/unknown LAST both directions", () => {
    const m1 = mkIpo({ id: "m1", companyName: "Alpha Ltd", category: "mainboard" });
    const m2 = mkIpo({ id: "m2", companyName: "Beta Ltd", category: "sme" });
    const m3 = mkIpo({ id: "m3", companyName: "Gamma Ltd", category: null });
    expect(ids(sortIpoEvents([m2, m1, m3], "category", "asc"))).toEqual(["m1", "m2", "m3"]);
    expect(ids(sortIpoEvents([m2, m1, m3], "category", "desc"))).toEqual(["m2", "m1", "m3"]);
  });

  test("deterministic ties: equal values fall back to newest primary date, then name, then id", () => {
    const x = mkIpo({ id: "x1", companyName: "Same Name", issueSizeCr: 500, listingDateKey: "2026-03-01" });
    const y = mkIpo({ id: "x2", companyName: "Same Name", issueSizeCr: 500, listingDateKey: "2026-03-20" });

    expect(ids(sortIpoEvents([x, y], "size", "desc"))).toEqual(["x2", "x1"]);
    expect(ids(sortIpoEvents([y, x], "size", "asc"))).toEqual(["x2", "x1"]);

    const p = mkIpo({ id: "p", companyName: "Same", issueSizeCr: 500 });
    const q = mkIpo({ id: "q", companyName: "Same", issueSizeCr: 500 });
    expect(ids(sortIpoEvents([q, p], "size", "desc"))).toEqual(["p", "q"]);
  });

  test("all null values on a key keep a stable deterministic order (nothing thrown away)", () => {
    const allNull = [a, b, c].map((r) => mkIpo({ ...r, id: r.id, issueSizeCr: null }));
    expect(ids(sortIpoEvents(allNull, "size", "desc"))).toEqual(ids(sortIpoEvents(allNull, "size", "asc")));
    expect(sortIpoEvents(allNull, "size", "desc")).toHaveLength(3);
  });

  test("IPO_SORTS exports exactly the 9 keys (7 + v1.7.10 sector/category)", () => {
    expect([...IPO_SORTS]).toEqual(["date", "size", "subscription", "gmp", "score", "listingGain", "company", "sector", "category"]);
  });
});

describe("ipoRankList — 1-based ranks, score desc, nulls last", () => {
  test("ranks are 1-based and sequential, scored desc, unscoreable last", () => {
    const rows = [
      mkIpo({ id: "1", companyName: "Unscoreable", subscriptionX: null }),
      mkIpo({ id: "2", companyName: "Strong", subscriptionX: 34.2 }),
      mkIpo({ id: "3", companyName: "Weak", subscriptionX: 3.6 }),
    ];
    const ranked = ipoRankList(rows, NOW);
    expect(ranked.map((r) => r.id)).toEqual(["2", "3", "1"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(ranked.find((r) => r.id === "2")?.score).toBe(88);
    expect(ranked.find((r) => r.id === "1")?.score).toBeNull();
  });

  test("score ties break by the injected clock (more imminent lifecycle first)", () => {
    const soon = mkIpo({ id: "s", companyName: "Soon", subscriptionX: 34.2, openDateKey: TOMORROW, status: "announced" });
    const later = mkIpo({ id: "l", companyName: "Later", subscriptionX: 34.2, openDateKey: D5, status: "announced" });
    const ranked = ipoRankList([later, soon], NOW);
    expect(ranked[0].id).toBe("s");
    expect(ranked.map((r) => r.rank)).toEqual([1, 2]);
  });

  test("the ranked rows keep the full IpoEventLite shape (nothing is dropped)", () => {
    const ranked = ipoRankList([mkIpo({ id: "a", companyName: "A", subscriptionX: 9 })], NOW);
    expect(ranked[0].companyName).toBe("A");
    expect(ranked[0].rank).toBe(1);
    expect(typeof ranked[0].status).toBe("string");
  });
});

describe("mergeIpoStatus — the monotonic status lattice (delta updates)", () => {
  test("status only moves FORWARD along announced → open → closed → listed", () => {
    expect(mergeIpoStatus(IPO_STATUS_ANNOUNCED, IPO_STATUS_OPEN)).toBe(IPO_STATUS_OPEN);
    expect(mergeIpoStatus(IPO_STATUS_OPEN, IPO_STATUS_CLOSED)).toBe(IPO_STATUS_CLOSED);
    expect(mergeIpoStatus(IPO_STATUS_CLOSED, IPO_STATUS_LISTED)).toBe(IPO_STATUS_LISTED);
    expect(mergeIpoStatus(IPO_STATUS_ANNOUNCED, IPO_STATUS_LISTED)).toBe(IPO_STATUS_LISTED);
  });

  test("stale news never regresses a status", () => {
    expect(mergeIpoStatus(IPO_STATUS_LISTED, IPO_STATUS_OPEN)).toBe(IPO_STATUS_LISTED);
    expect(mergeIpoStatus(IPO_STATUS_CLOSED, IPO_STATUS_ANNOUNCED)).toBe(IPO_STATUS_CLOSED);
  });

  test("withdrawn wins over anything except an already-LISTED company", () => {
    expect(mergeIpoStatus(IPO_STATUS_OPEN, IPO_STATUS_WITHDRAWN)).toBe(IPO_STATUS_WITHDRAWN);
    expect(mergeIpoStatus(IPO_STATUS_LISTED, IPO_STATUS_WITHDRAWN)).toBe(IPO_STATUS_LISTED);
  });

  test("null / junk next values keep the current status; junk stored values get repaired", () => {
    expect(mergeIpoStatus(IPO_STATUS_OPEN, null)).toBe(IPO_STATUS_OPEN);
    expect(mergeIpoStatus(IPO_STATUS_OPEN, undefined)).toBe(IPO_STATUS_OPEN);
    expect(mergeIpoStatus(IPO_STATUS_OPEN, "junk")).toBe(IPO_STATUS_OPEN);
    expect(mergeIpoStatus("junk", IPO_STATUS_OPEN)).toBe(IPO_STATUS_OPEN);
    expect(mergeIpoStatus(IPO_STATUS_OPEN, IPO_STATUS_OPEN)).toBe(IPO_STATUS_OPEN);
  });

  test("IPO_PRELISTING_STATUSES is the pre-listing match window", () => {
    expect(IPO_PRELISTING_STATUSES).toContain(IPO_STATUS_ANNOUNCED);
    expect(IPO_PRELISTING_STATUSES).toContain(IPO_STATUS_OPEN);
    expect(IPO_PRELISTING_STATUSES).toContain(IPO_STATUS_CLOSED);
    expect(IPO_PRELISTING_STATUSES).not.toContain(IPO_STATUS_LISTED);
    expect(IPO_PRELISTING_STATUSES).not.toContain(IPO_STATUS_WITHDRAWN);
  });
});
