import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface FakeRatingRow {
  id: string;
  ticker: string;
  agency: string;
  rating: string;
  action: string;
  ratingDate: Date | null;
  note: string | null;
  sourceUrl: string | null;
  createdAt: Date;
}

interface FakeRatingActionRow {
  ticker: string;
  agency: string;
  action: string;
  rating: string;
  outlook?: string | null;
  dateKey: string;
  sourceUrl?: string | null;
  rationale?: string | null;
}

const state: {
  seq: number;
  rows: FakeRatingRow[];
  ratingActionRows: FakeRatingActionRow[];
  ratingActionRowsFail: boolean;
  rejects: Array<{ entityKind: string; entityKey: string; verdict: string; reason: string }>;
  failPersist: boolean;
} = { seq: 0, rows: [], ratingActionRows: [], ratingActionRowsFail: false, rejects: [], failPersist: false };

const db = {
  creditRatingSnapshot: {
    findFirst: async ({ where }: { where?: { ticker?: string; agency?: string; ratingDate?: Date } }) =>
      state.rows.find(
        (r) =>
          (!where?.ticker || r.ticker === where.ticker) &&
          (!where?.agency || r.agency === where.agency) &&
          (!where?.ratingDate || (r.ratingDate && r.ratingDate.getTime() === where.ratingDate.getTime())),
      ) ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (state.failPersist) throw new Error("simulated rating-persist failure");
      const row: FakeRatingRow = {
        id: `cr-${++state.seq}`,
        ticker: data.ticker as string,
        agency: data.agency as string,
        rating: data.rating as string,
        action: data.action as string,
        ratingDate: (data.ratingDate as Date) ?? null,
        note: (data.note as string | null) ?? null,
        sourceUrl: (data.sourceUrl as string | null) ?? null,
        createdAt: new Date(),
      };
      state.rows.push(row);
      return row;
    },
  },
  ratingActionRow: {

    findMany: async ({ where }: { where?: { ticker?: string } }) => {
      if (state.ratingActionRowsFail) throw new Error("ratingActionRow unreadable");
      const t = where?.ticker;
      return state.ratingActionRows
        .filter((r) => !t || r.ticker === t)
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    },
  },
  verificationLog: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      state.rejects.push({
        entityKind: data.entityKind as string,
        entityKey: data.entityKey as string,
        verdict: data.verdict as string,
        reason: data.reason as string,
      });
      return {};
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

let searchHits: Hit[] = [];
let llmContent: string | null = null;

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: { invoke: async (_fn: string, _args: unknown) => searchHits },
      chat: {
        completions: {
          create: async () => {
            if (llmContent == null) throw new Error("LLM down");
            return { choices: [{ message: { content: llmContent } }] };
          },
        },
      },
    }),
  },
}));

const FRESH_UNIVERSAL = await import(
  require.resolve("@/lib/ai/universal") + "?iso=credit-ratings-lib-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/credit-ratings");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");

const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
for (const p of [SERVICE_PATH, UNIVERSAL_PATH, VERIFICATION_SERVICE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

const SERVICE_FRESH = SERVICE_PATH + "?iso=credit-ratings-test-bind";
const {
  canonicalAgency,
  isPlausibleRating,
  extractLeadingGrade,
  normalizeRating,
  ratingRank,
  detectRatingChange,
  fetchCreditRating,
} = (await import(SERVICE_FRESH)) as typeof import("../../src/lib/market-data/credit-ratings");

const DAYS = 86_400_000;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * DAYS).toISOString().slice(0, 10);

const HITS: Hit[] = [
  {
    url: "https://www.crisil.com/en/home/newsroom/press-releases.html",
    name: "CRISIL reaffirms AAA rating on Reliance Industries",
    snippet: "CRISIL has reaffirmed its AAA long-term rating on Reliance Industries Ltd; outlook stable.",
    host_name: "crisil.com",
    date: iso(30),
  },
  {
    url: "https://www.icra.in/press-release",
    name: "ICRA assigns A1+ to Reliance Industries",
    snippet: "ICRA has assigned A1+ short-term rating.",
    host_name: "icra.in",
    date: iso(20),
  },
];

beforeEach(() => {
  state.seq = 0;
  state.rows.length = 0;
  state.ratingActionRows.length = 0;
  state.ratingActionRowsFail = false;
  state.rejects.length = 0;
  state.failPersist = false;
  searchHits = [];
  llmContent = null;
});

describe("canonicalAgency", () => {
  test("aliases map to the canonical agencies", () => {
    expect(canonicalAgency("CRISIL")).toBe("CRISIL");
    expect(canonicalAgency("Crisil Ratings")).toBe("CRISIL");
    expect(canonicalAgency("ICRA Limited")).toBe("ICRA");
    expect(canonicalAgency("CARE Edge")).toBe("CARE");
    expect(canonicalAgency("CARE Ratings")).toBe("CARE");
    expect(canonicalAgency("India Ratings and Research")).toBe("INDIA RATINGS");
    expect(canonicalAgency("Acuité Ratings")).toBe("ACUITE");
    expect(canonicalAgency("SMERA Ratings")).toBe("OTHER");
    expect(canonicalAgency("Moody's")).toBe("OTHER");
  });
  test("unknown / junk agencies are rejected (null)", () => {
    expect(canonicalAgency("Ministry of Finance")).toBeNull();
    expect(canonicalAgency("")).toBeNull();
    expect(canonicalAgency("x".repeat(80))).toBeNull();
  });
});

describe("isPlausibleRating + normalizeRating + ratingRank", () => {
  test("long-term grades with +/- and parentheticals pass", () => {
    for (const g of ["AAA", "AA+", "AA", "A-", "BBB-", "BB+", "B", "C", "D", "aaa"]) {
      expect(isPlausibleRating(g)).toBe(true);
    }
    expect(isPlausibleRating("BBB- (downgraded from A-)")).toBe(true);
    expect(isPlausibleRating("A1+")).toBe(true);
    expect(isPlausibleRating("A5")).toBe(true);
    expect(isPlausibleRating("WR")).toBe(true);
  });
  test("junk ratings fail the pattern gate (a real grade passes even with a trailing space)", () => {
    for (const g of ["very good", "AAA investment grade", "", "AA++", "E", "A9"]) {
      expect(isPlausibleRating(g)).toBe(false);
    }

    expect(isPlausibleRating("BBB- (note) ")).toBe(true);
  });
  test("normalizeRating splits base + parenthetical; junk → null", () => {
    expect(normalizeRating("BBB- (downgraded from A-)")).toEqual({ base: "BBB-", parenthetical: "DOWNGRADED FROM A-" });
    expect(normalizeRating("AA+")).toEqual({ base: "AA+", parenthetical: null });
    expect(normalizeRating("not a grade")).toBeNull();
  });

  test("extractLeadingGrade reads a grade-led sentence; mid-sentence grades never qualify", () => {

    expect(extractLeadingGrade("AA+ with a stable outlook")).toEqual({ rating: "AA+", rest: "with a stable outlook" });
    expect(extractLeadingGrade("A1+ (short term)")).toEqual({ rating: "A1+", rest: "short term" });
    expect(extractLeadingGrade("BBB-")).toEqual({ rating: "BBB-", rest: null });

    expect(extractLeadingGrade("upgraded from BBB to AA")).toBeNull();
    expect(extractLeadingGrade("rating of AA+")).toBeNull();
    expect(extractLeadingGrade("")).toBeNull();
  });
  test("ranks: AAA highest, D lowest, independent scales never cross-compare", () => {
    expect(ratingRank("AAA")!).toBeGreaterThan(ratingRank("AA+")!);
    expect(ratingRank("BBB-")!).toBeGreaterThan(ratingRank("BB+")!);
    expect(ratingRank("B")!).toBeGreaterThan(ratingRank("C")!);
    expect(ratingRank("A1+")).not.toBeNull();
    expect(ratingRank("WR")).toBeNull();
  });
});

const row = (rating: string, ratingDate: string | null, action = "REAFFIRM") => ({
  agency: "CRISIL",
  rating,
  action,
  ratingDate: ratingDate ? new Date(ratingDate) : null,
  createdAt: new Date(ratingDate ?? "2026-01-01"),
});

describe("detectRatingChange (pure)", () => {
  test("empty → all nulls + UNKNOWN", () => {
    expect(detectRatingChange([])).toEqual({ latest: null, previous: null, direction: "UNKNOWN", daysSince: null });
  });

  test("single row → previous null + UNKNOWN, daysSince from ratingDate", () => {
    const r = row("AA+", "2026-09-01");
    const out = detectRatingChange([r], Date.parse("2026-10-01"));
    expect(out.latest?.rating).toBe("AA+");
    expect(out.previous).toBeNull();
    expect(out.direction).toBe("UNKNOWN");
    expect(out.daysSince).toBe(30);
  });

  test("grade rank up → UPGRADE; down → DOWNGRADE; equal → STABLE", () => {
    expect(detectRatingChange([row("AA+", "2026-09-01"), row("A+", "2026-03-01")]).direction).toBe("UPGRADE");
    expect(detectRatingChange([row("BBB-", "2026-09-01", "DOWNGRADE"), row("A-", "2026-03-01")]).direction).toBe("DOWNGRADE");
    expect(detectRatingChange([row("AA+", "2026-09-01"), row("AA+", "2026-03-01")]).direction).toBe("STABLE");
  });

  test("ordering is by ratingDate regardless of input order", () => {
    const out = detectRatingChange([row("A+", "2026-03-01"), row("AA+", "2026-09-01")]);
    expect(out.latest?.rating).toBe("AA+");
    expect(out.previous?.rating).toBe("A+");
    expect(out.direction).toBe("UPGRADE");
  });

  test("parenthetical grades compare by the BASE grade", () => {
    const out = detectRatingChange([row("BBB- (downgraded from A-)", "2026-09-01", "DOWNGRADE"), row("A-", "2026-03-01")]);
    expect(out.direction).toBe("DOWNGRADE");
  });

  test("cross-scale (long-term vs short-term) → the action word is the witness", () => {
    expect(detectRatingChange([row("A1+", "2026-09-01", "UPGRADE"), row("AA", "2026-03-01")]).direction).toBe("UPGRADE");
    expect(detectRatingChange([row("A1+", "2026-09-01", "DOWNGRADE"), row("AA", "2026-03-01")]).direction).toBe("DOWNGRADE");
    expect(detectRatingChange([row("A1+", "2026-09-01", "REAFFIRM"), row("AA", "2026-03-01")]).direction).toBe("STABLE");
  });

  test("null ratingDate → daysSince null; the newest row by createdAt wins the ordering", () => {
    const now = Date.parse("2026-10-01");

    const nullDateRow = {
      agency: "CRISIL", rating: "AA+", action: "REAFFIRM", ratingDate: null,
      createdAt: new Date("2026-09-20"),
    };
    const older = {
      agency: "CRISIL", rating: "A+", action: "REAFFIRM", ratingDate: new Date("2026-03-01"),
      createdAt: new Date("2026-03-01"),
    };
    const out = detectRatingChange([older, nullDateRow], now);
    expect(out.latest?.rating).toBe("AA+");
    expect(out.previous?.rating).toBe("A+");
    expect(out.direction).toBe("UPGRADE");
    expect(out.daysSince).toBeNull();
  });
});

describe("fetchCreditRating (search → LLM → gates → persist)", () => {
  test("valid extraction passes every gate and is stored with its source URL", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true,
      agency: "CRISIL",
      rating: "AAA",
      action: "REAFFIRM",
      ratingDate: iso(30),
      note: "Outlook stable",
      sourceIdx: 0,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(out.ok).toBe(true);
    expect(out.row?.agency).toBe("CRISIL");
    expect(out.row?.rating).toBe("AAA");
    expect(out.row?.sourceUrl).toBe(HITS[0]!.url);
    expect(state.rows).toHaveLength(1);
    expect(state.rejects).toHaveLength(0);
  });

  test("a grade-led sentence (live-observed LLM shape) is normalized and stored; the outlook lands in the note", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true,
      agency: "CRISIL",
      rating: "AA+ with a stable outlook",
      action: "REAFFIRM",
      ratingDate: iso(30),
      note: null,
      sourceIdx: 0,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(out.row?.rating).toBe("AA+");
    expect(out.row?.note).toContain("with a stable outlook");
  });

  test("duplicate (same ticker + agency + ratingDate) → no second write", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(30), note: null, sourceIdx: 0,
    });
    await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("duplicate");
    expect(out.ok).toBe(true);
    expect(state.rows).toHaveLength(1);
  });

  test("unknown agency → REJECTED + VerificationLog, never written", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "Ministry of Finance", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(30), note: null, sourceIdx: 0,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("rejected");
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("not a known rating agency");
    expect(state.rows).toHaveLength(0);
    expect(state.rejects).toHaveLength(1);
    expect(state.rejects[0]).toMatchObject({ entityKind: "credit-rating", entityKey: "RELIANCE", verdict: "REJECTED" });
  });

  test("non-grade rating string → REJECTED", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "ICRA", rating: "excellent quality", action: "ASSIGN",
      ratingDate: iso(20), note: null, sourceIdx: 1,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("rejected");
    expect(out.reason).toContain("Indian grade pattern");
    expect(state.rows).toHaveLength(0);
  });

  test("non-enum action → REJECTED", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "ICRA", rating: "A1+", action: "IMPROVE",
      ratingDate: iso(20), note: null, sourceIdx: 1,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("rejected");
    expect(out.reason).toContain("ASSIGN");
    expect(state.rows).toHaveLength(0);
  });

  test("unparseable / future ratingDate → REJECTED; an older-than-3y action → honest no-rating-found (not a rejection)", async () => {
    searchHits = HITS;

    for (const bad of ["not-a-date", iso(-10)]) {
      llmContent = JSON.stringify({
        found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
        ratingDate: bad, note: null, sourceIdx: 0,
      });
      const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
      expect(out.status).toBe("rejected");
      expect(state.rows).toHaveLength(0);
    }
    expect(state.rejects).toHaveLength(2);

    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(1200), note: null, sourceIdx: 0,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("no-rating-found");
    expect(out.reason).toContain("older than the 3-year watch window");
    expect(state.rows).toHaveLength(0);
    expect(state.rejects).toHaveLength(2);
  });

  test("sourceIdx not pointing at a real hit → REJECTED (no verifiable source URL)", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(30), note: null, sourceIdx: 9,
    });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("rejected");
    expect(out.reason).toContain("source");
    expect(state.rows).toHaveLength(0);
  });

  test("empty search → honest no-search-results", async () => {
    searchHits = [];
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("no-search-results");
    expect(out.ok).toBe(false);
  });

  test("LLM finds no rating → honest no-rating-found", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({ found: false });
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("no-rating-found");
    expect(state.rows).toHaveLength(0);
  });

  test("persist failure → honest error, never a throw", async () => {
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(30), note: null, sourceIdx: 0,
    });
    state.failPersist = true;
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("error");
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("persist failed");
  });
});

describe("fetchCreditRating — LANE 1: the deterministic RatingActionRow mirror (zero AI)", () => {
  test("newest in-window row is mirrored with mapped action + rationale + outlook; the AI lane NEVER runs (no search key consumed)", async () => {
    state.ratingActionRows = [
      {
        ticker: "RELIANCE", agency: "CRISIL", action: "RETAIN", rating: "AAA", outlook: "STABLE",
        dateKey: iso(10), sourceUrl: "https://www.crisil.com/en/home/newsroom/press-releases.html",
        rationale: "Strong liquidity; unchanged business risk profile.",
      },
      {
        ticker: "RELIANCE", agency: "ICRA", action: "UPGRADE", rating: "AA+", outlook: null,
        dateKey: iso(80), sourceUrl: "https://www.icra.in/press-release", rationale: null,
      },
    ];

    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(out.ok).toBe(true);
    expect(out.row?.agency).toBe("CRISIL");
    expect(out.row?.rating).toBe("AAA");
    expect(out.row?.action).toBe("REAFFIRM");
    expect(out.row?.ratingDate).toBe(new Date(iso(10)).toISOString());
    expect(out.row?.note).toContain("Strong liquidity");
    expect(out.row?.note).toContain("outlook STABLE");
    expect(out.row?.sourceUrl).toBe("https://www.crisil.com/en/home/newsroom/press-releases.html");
    expect(out.reason).toContain("deterministic");
    expect(state.rows).toHaveLength(1);
    expect(state.rejects).toHaveLength(0);
  });

  test("second fetch of the same action → duplicate (the same idempotent key as the AI lane)", async () => {
    state.ratingActionRows = [
      {
        ticker: "RELIANCE", agency: "CRISIL", action: "UPGRADE", rating: "AA+",
        dateKey: iso(15), sourceUrl: "https://www.icra.in/press-release", rationale: null, outlook: null,
      },
    ];
    const first = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(first.status).toBe("stored");
    const second = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(second.status).toBe("duplicate");
    expect(second.ok).toBe(true);
    expect(state.rows).toHaveLength(1);
  });

  test("gated rows are SKIPPED (never forced): unknown agency / missing sourceUrl / future dateKey → the next-newest clean row wins", async () => {
    state.ratingActionRows = [
      { ticker: "RELIANCE", agency: "Some Blog", action: "UPGRADE", rating: "AAA", dateKey: iso(5), sourceUrl: "https://blog.example/x", rationale: null },
      { ticker: "RELIANCE", agency: "CRISIL", action: "RETAIN", rating: "AAA", dateKey: iso(4), sourceUrl: null, rationale: null },
      { ticker: "RELIANCE", agency: "CRISIL", action: "RETAIN", rating: "AAA", dateKey: iso(-10), sourceUrl: "https://crisil.com/f", rationale: null },
      {
        ticker: "RELIANCE", agency: "ICRA", action: "DOWNGRADE", rating: "BBB-",
        dateKey: iso(30), sourceUrl: "https://www.icra.in/dg", rationale: null,
      },
    ];
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(out.row?.agency).toBe("ICRA");
    expect(out.row?.action).toBe("DOWNGRADE");
  });

  test("out-of-window rows (> 3 years) → the deterministic lane abstains and the AI search lane carries (here: honest no-search-results)", async () => {
    state.ratingActionRows = [
      {
        ticker: "RELIANCE", agency: "CRISIL", action: "RETAIN", rating: "AAA",
        dateKey: iso(1200), sourceUrl: "https://www.crisil.com/old", rationale: null,
      },
    ];
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("no-search-results");
    expect(state.rows).toHaveLength(0);
  });

  test("empty / throwing ratingActionRow read → the AI lane proceeds unchanged (a test fake without the model behaves like a fresh boot)", async () => {

    state.ratingActionRows = [];
    searchHits = HITS;
    llmContent = JSON.stringify({
      found: true, agency: "CRISIL", rating: "AAA", action: "REAFFIRM",
      ratingDate: iso(30), note: null, sourceIdx: 0,
    });
    let out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");

    state.rows.length = 0;
    state.ratingActionRowsFail = true;
    out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(state.rows).toHaveLength(1);
  });

  test("persist failure inside the deterministic lane → honest error, never a throw", async () => {
    state.ratingActionRows = [
      {
        ticker: "RELIANCE", agency: "CRISIL", action: "RETAIN", rating: "AAA",
        dateKey: iso(5), sourceUrl: "https://www.crisil.com/x", rationale: null,
      },
    ];
    state.failPersist = true;
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("error");
    expect(out.reason).toContain("persist failed");
  });

  test("WITHDRAW maps to action UNKNOWN with the withdrawn note (no enum member for withdrawal — the rating token carries the meaning)", async () => {
    state.ratingActionRows = [
      {
        ticker: "RELIANCE", agency: "ICRA", action: "WITHDRAW", rating: "WR",
        dateKey: iso(6), sourceUrl: "https://www.icra.in/w", rationale: null,
      },
    ];
    const out = await fetchCreditRating("RELIANCE", "Reliance Industries Ltd");
    expect(out.status).toBe("stored");
    expect(out.row?.action).toBe("UNKNOWN");
    expect(out.row?.rating).toBe("WR");
    expect(out.row?.note).toContain("withdrawn");
  });
});
