import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ConcallSweepResult } from "../../src/lib/market-data/concall-transcripts";

const fakeDb = {
  watchlistItem: {
    findMany: async (): Promise<never[]> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
  holding: {
    findMany: async (): Promise<never[]> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
  company: {
    findMany: async (): Promise<never[]> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
  concallTranscript: {
    upsert: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
  verificationLog: {
    create: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
    createMany: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
};
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/concall-transcripts");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
for (const p of [SUT_PATH, UNIVERSAL_PATH, VERIFICATION_SERVICE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const {
  CONCALL_SOURCES,
  CONCALL_SEARCH_GAP_MS,
  normalizeQuarterLabel,
  detectQuarterLabels,
  freshestQuarterLabel,
  latestLikelyQuarterLabel,
  sourceNameFromUrl,
} = (await import(SUT_PATH + "?iso=concall-transcripts-test")) as typeof import(
  "../../src/lib/market-data/concall-transcripts"
);

afterAll(() => {
  mock.restore();
});

describe("concall-transcripts — the free-source battery + pacing (pure)", () => {
  test("CONCALL_SOURCES is the non-empty free-source list, every name non-empty", () => {
    expect(CONCALL_SOURCES.length).toBeGreaterThan(0);
    for (const s of CONCALL_SOURCES) {
      expect(typeof s).toBe("string");
      expect(s.trim().length).toBeGreaterThan(0);
    }
    expect(CONCALL_SOURCES).toContain("alphastreet");
    expect(CONCALL_SOURCES).toContain("researchbytes");
    expect(CONCALL_SOURCES).toContain("trendlyne");
    expect(CONCALL_SOURCES).toContain("bseindia");
  });

  test("CONCALL_SEARCH_GAP_MS — the politeness gap is a positive number", () => {
    expect(typeof CONCALL_SEARCH_GAP_MS).toBe("number");
    expect(CONCALL_SEARCH_GAP_MS).toBeGreaterThan(0);
  });
});

describe("concall-transcripts — quarter-label hygiene (pure)", () => {
  test("normalizeQuarterLabel: every written form lands the canonical label", () => {
    expect(normalizeQuarterLabel("Q2 FY26")).toBe("Q2 FY26");
    expect(normalizeQuarterLabel("Q2FY26")).toBe("Q2 FY26");
    expect(normalizeQuarterLabel("Q2 FY 2026")).toBe("Q2 FY26");
    expect(normalizeQuarterLabel("q2 fy26")).toBe("Q2 FY26");
    expect(normalizeQuarterLabel("Q4-FY25")).toBe("Q4 FY25");
    expect(normalizeQuarterLabel("  H1 FY27  ")).toBe("H1 FY27");
    expect(normalizeQuarterLabel("h2fy2028")).toBe("H2 FY28");
  });

  test("normalizeQuarterLabel: garbage is NULL, never a guess", () => {
    expect(normalizeQuarterLabel("Q5 FY26")).toBeNull();
    expect(normalizeQuarterLabel("FY26")).toBeNull();
    expect(normalizeQuarterLabel("Q2")).toBeNull();
    expect(normalizeQuarterLabel("quarter two")).toBeNull();
    expect(normalizeQuarterLabel("")).toBeNull();
    expect(normalizeQuarterLabel(null)).toBeNull();
    expect(normalizeQuarterLabel(undefined)).toBeNull();
  });

  test("detectQuarterLabels: distinct canonical labels, mixed forms collapse", () => {
    const text =
      "Coal India Q2 FY26 concall highlights — the Q2FY26 transcript is on AlphaStreet; H1 FY27 volume growth commentary; q3 fy 2026 management remarks";
    expect(detectQuarterLabels(text).sort()).toEqual(["H1 FY27", "Q2 FY26", "Q3 FY26"].sort());
    expect(detectQuarterLabels("no quarter anywhere in this snippet")).toEqual([]);
    expect(detectQuarterLabels("")).toEqual([]);
  });

  test("freshestQuarterLabel ranks by year first, then quarter/half", () => {
    expect(freshestQuarterLabel(["Q2 FY26", "Q3 FY26", "Q1 FY26"])).toBe("Q3 FY26");
    expect(freshestQuarterLabel(["Q4 FY25", "Q1 FY26"])).toBe("Q1 FY26");
    expect(freshestQuarterLabel(["H1 FY27", "Q2 FY27", "H2 FY27"])).toBe("H2 FY27");
    expect(freshestQuarterLabel([])).toBeNull();
  });

  test("latestLikelyQuarterLabel: the just-ended-quarter search bias", () => {

    expect(latestLikelyQuarterLabel(new Date("2026-10-25T10:30:00+05:30"))).toBe("Q2 FY27");

    expect(latestLikelyQuarterLabel(new Date("2026-02-10T10:30:00+05:30"))).toBe("Q3 FY26");

    expect(latestLikelyQuarterLabel(new Date("2026-05-15T10:30:00+05:30"))).toBe("Q4 FY26");
  });
});

describe("concall-transcripts — source naming (pure)", () => {
  test("sourceNameFromUrl: host-derived names with the honest ai-web fallback", () => {
    expect(sourceNameFromUrl("https://alphastreet.com/india/coal-india-q2-fy26-earnings-call-transcript")).toBe("alphastreet");
    expect(sourceNameFromUrl("https://www.researchbytes.com/transcripts/coal-india")).toBe("researchbytes");
    expect(sourceNameFromUrl("https://trendlyne.com/concalls/coal-india/")).toBe("trendlyne");
    expect(sourceNameFromUrl("https://www.bseindia.com/xml-data/corpfiling/AttachLive/xyz.pdf")).toBe("bseindia");

    expect(sourceNameFromUrl("https://www.moneycontrol.com/news/business/xyz.html")).toBe("ai-web");
    expect(sourceNameFromUrl("not a url")).toBe("ai-web");
    expect(sourceNameFromUrl("")).toBe("ai-web");
    expect(sourceNameFromUrl(null)).toBe("ai-web");
    expect(sourceNameFromUrl(undefined)).toBe("ai-web");
  });
});

describe("concall-transcripts — the honest sweep result (type-level sanity)", () => {
  test("ConcallSweepResult: ok · tickersScanned · transcriptsWritten · skipped[] · notes[]", () => {
    const sample: ConcallSweepResult = {
      ok: true,
      tickersScanned: 2,
      transcriptsWritten: 1,
      skipped: ["TICKER: no current-quarter transcript surfaced"],
      notes: ["TICKER Q2 FY26 (alphastreet): single-source unverified"],
    };
    expect(sample.ok).toBe(true);
    expect(sample.tickersScanned).toBe(2);
    expect(sample.transcriptsWritten).toBe(1);
    expect(Array.isArray(sample.skipped)).toBe(true);
    expect(Array.isArray(sample.notes)).toBe(true);
    expect(Object.keys(sample).sort()).toEqual(
      ["notes", "ok", "skipped", "tickersScanned", "transcriptsWritten"].sort(),
    );
  });
});
