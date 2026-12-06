import { beforeEach, describe, expect, mock, test } from "bun:test";

interface AeRow {
  id: string;
  ticker: string;
  dateKey: string;
  targetMeanPrice: number | null;
  numAnalysts: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
  [k: string]: unknown;
}

const aeRows: AeRow[] = [];
const verificationRows: Array<Record<string, unknown>> = [];
const companyRows: Array<{ ticker: string; name: string }> = [];
const updates: Array<{ id: string; data: Record<string, unknown> }> = [];

const db = {
  analystEstimateSnapshot: {
    findFirst: async ({ where }: { where: { ticker: string } }) => {
      const rows = aeRows.filter((r) => r.ticker === where.ticker).sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
      return rows[0] ?? null;
    },
    findUnique: async () => null,
    upsert: async () => ({}),
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      updates.push({ id: where.id, data });
      const row = aeRows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ?? null,
  },
  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push(d);
      return { count: data.length };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      verificationRows.push(data);
      return data;
    },
    count: async () => verificationRows.length,
    findMany: async () => [] as never[],
    deleteMany: async () => ({ count: 0 }),
  },
  appSetting: { findUnique: async () => null },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const AE_PATH = require.resolve("../../src/lib/market-data/analyst-estimates");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[AE_PATH]) delete require.cache[AE_PATH];
if (require.cache[VERIFICATION_SERVICE_PATH]) delete require.cache[VERIFICATION_SERVICE_PATH];

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=analyst-consensus-y2-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const {
  forwardFYLabels,
  parseForwardConsensusAnswer,
  sanityCheckForwardYears,
  forwardConsensusQuery,
  fillForwardConsensusYears,
} = (await import(AE_PATH + "?iso=analyst-consensus-y2-test")) as typeof import("../../src/lib/market-data/analyst-estimates");

beforeEach(() => {
  aeRows.length = 0;
  verificationRows.length = 0;
  companyRows.length = 0;
  updates.length = 0;
});

describe("forwardFYLabels — the Indian-FY anchors (April–March)", () => {
  test("October 2026: current FY27 → next FY28, y2 FY29, y3 FY30 (short + long)", () => {
    const l = forwardFYLabels(new Date("2026-10-04T06:00:00Z"));
    expect(l.nextLabel).toBe("FY28");
    expect(l.nextLong).toBe("FY2028");
    expect(l.y2Label).toBe("FY29");
    expect(l.y2Long).toBe("FY2029");
    expect(l.y3Label).toBe("FY30");
    expect(l.y3Long).toBe("FY2030");
  });
  test("March 2026 still belongs to FY26 (next FY27, y2 FY28); April flips to FY27", () => {
    expect(forwardFYLabels(new Date("2026-03-31T06:00:00Z")).y2Label).toBe("FY28");
    expect(forwardFYLabels(new Date("2026-04-01T06:00:00Z")).y2Label).toBe("FY29");
    expect(forwardFYLabels(new Date("2027-01-15T06:00:00Z")).y3Label).toBe("FY30");
  });
  test("the FY flips at IST midnight of April 1, not UTC — the 5.5h window (2026-11-21 fix, JOURNAL #175's law)", () => {

    expect(forwardFYLabels(new Date("2026-03-31T18:00:00Z")).y2Label).toBe("FY28");

    expect(forwardFYLabels(new Date("2026-03-31T18:45:00Z")).y2Label).toBe("FY29");
    expect(forwardFYLabels(new Date("2026-03-31T18:45:00Z")).nextLabel).toBe("FY28");

    expect(forwardFYLabels(new Date("2026-04-01T00:30:00Z")).y2Label).toBe("FY29");
  });
  test("forwardConsensusQuery — the free-aggregator phrasing with the label anchors", () => {
    const l = forwardFYLabels(new Date("2026-10-04T06:00:00Z"));
    expect(forwardConsensusQuery("Reliance Industries", l)).toBe(
      "Reliance Industries Trendlyne EPS forecast FY28 FY29 FY30 consensus",
    );
  });
});

describe("parseForwardConsensusAnswer — lenient LLM JSON recovery", () => {
  test("plain JSON parses; numbers must be numbers, URLs must be URLs", () => {
    const ok = parseForwardConsensusAnswer('{"epsYear2": 77.9, "epsYear3": 82.1, "sourceUrl": "https://trendlyne.example/rel"}');
    expect(ok).toEqual({ epsYear2: 77.9, epsYear3: 82.1, sourceUrl: "https://trendlyne.example/rel" });
    const stringy = parseForwardConsensusAnswer('{"epsYear2": "77.9", "epsYear3": null, "sourceUrl": "javascript:alert(1)"}');
    expect(stringy.epsYear2).toBeNull();
    expect(stringy.epsYear3).toBeNull();
    expect(stringy.sourceUrl).toBeNull();
  });
  test("JSON inside prose / fences recovers; garbage → all-null (never a throw)", () => {
    const fenced = parseForwardConsensusAnswer('Sure:\n```json\n{"epsYear2": 80, "epsYear3": 85, "sourceUrl": null}\n```');
    expect(fenced.epsYear2).toBe(80);
    for (const junk of ["", "no json", "{broken", "[]"]) {
      const out = parseForwardConsensusAnswer(junk);
      expect(out).toEqual({ epsYear2: null, epsYear3: null, sourceUrl: null });
    }
  });
});

describe("sanityCheckForwardYears — the owner's ±100%/yr bands vs epsNextYear", () => {
  test("realistic consensus passes and growthYear2Pct = (y2/next − 1)×100", () => {
    const s = sanityCheckForwardYears(77.9, 82.1, 71.4);
    expect(s.rejects).toEqual([]);
    expect(s.epsYear2).toBe(77.9);
    expect(s.epsYear3).toBe(82.1);
    expect(s.growthYear2Pct).toBeCloseTo((77.9 / 71.4 - 1) * 100, 9);
  });
  test("boundaries: y2 = exactly 2× next passes; a hair above rejects; y3 = 4× passes (annualized)", () => {
    expect(sanityCheckForwardYears(142.8, null, 71.4).epsYear2).toBe(142.8);
    expect(sanityCheckForwardYears(142.9, null, 71.4).epsYear2).toBeNull();
    expect(sanityCheckForwardYears(142.9, null, 71.4).rejects[0].reason).toContain("±100%/yr");
    expect(sanityCheckForwardYears(null, 285.6, 71.4).epsYear3).toBe(285.6);
    expect(sanityCheckForwardYears(null, 285.7, 71.4).epsYear3).toBeNull();
    expect(sanityCheckForwardYears(null, 285.7, 71.4).rejects[0].reason).toContain("annualized");
  });
  test("non-positive values reject; a missing anchor rejects BOTH (unverifiable)", () => {
    const neg = sanityCheckForwardYears(-5, 0, 71.4);
    expect(neg.epsYear2).toBeNull();
    expect(neg.epsYear3).toBeNull();
    expect(neg.rejects).toHaveLength(2);
    const noAnchor = sanityCheckForwardYears(77.9, 82.1, null);
    expect(noAnchor.epsYear2).toBeNull();
    expect(noAnchor.epsYear3).toBeNull();
    expect(noAnchor.rejects.every((r) => r.reason.includes("no next-FY consensus EPS"))).toBe(true);
    const zeroAnchor = sanityCheckForwardYears(77.9, 82.1, 0);
    expect(zeroAnchor.rejects).toHaveLength(2);
  });
  test("independent gating: a good y2 stores while a bad y3 rejects (and vice versa)", () => {
    const s = sanityCheckForwardYears(77.9, 999, 71.4);
    expect(s.epsYear2).toBe(77.9);
    expect(s.epsYear3).toBeNull();
    expect(s.rejects).toHaveLength(1);
    expect(s.rejects[0].field).toBe("epsYear3");
    const s2 = sanityCheckForwardYears(null, 82, 71.4);
    expect(s2.epsYear3).toBe(82);
    expect(s2.growthYear2Pct).toBeNull();
  });
});

function snap(over: Partial<AeRow> = {}): AeRow {
  return {
    id: `ae-${aeRows.length}`,
    ticker: "RELIANCE",
    dateKey: "2026-10-04",
    targetMeanPrice: 1676.85,
    numAnalysts: 26,
    epsCurrentYear: 63.97,
    epsNextYear: 71.39,
    growthNextYearPct: 11.6,
    epsYear2: null,
    epsYear3: null,
    growthYear2Pct: null,
    ...over,
  };
}

const HIT = { url: "https://trendlyne.example/stocks/rel/eps", name: "Reliance EPS forecast", snippet: "FY29 77.9 FY30 82.1", host_name: "trendlyne.example", date: "2026-10-01" };

describe("fillForwardConsensusYears — the same-day-row update path", () => {
  test("happy path: ONE search with the labelled query + ONE extraction; ONLY the 3 y2/y3 columns updated (Yahoo fields untouched); UNVERIFIED audit row", async () => {
    aeRows.push(snap());
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    const queries: string[] = [];
    const res = await fillForwardConsensusYears("reliance", {
      search: async (q) => {
        queries.push(q);
        return [HIT];
      },
      extract: async () => ({ epsYear2: 77.9, epsYear3: 82.1, sourceUrl: HIT.url }),
    });
    expect(res.ok).toBe(true);
    expect(res.filled).toBe(1);
    expect(res.note).toContain("FY+2 EPS 77.90");

    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("Reliance Industries");
    expect(queries[0]).toContain("Trendlyne");
    expect(queries[0]).toMatch(/FY\d\d FY\d\d FY\d\d consensus/);

    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0].data).sort()).toEqual(["epsYear2", "epsYear3", "growthYear2Pct"]);
    expect(updates[0].data.epsYear2).toBe(77.9);
    expect(updates[0].data.epsYear3).toBe(82.1);
    expect(updates[0].data.growthYear2Pct).toBeCloseTo((77.9 / 71.39 - 1) * 100, 9);

    expect(aeRows[0].targetMeanPrice).toBe(1676.85);
    expect(aeRows[0].epsNextYear).toBe(71.39);

    expect(verificationRows).toHaveLength(1);
    expect(verificationRows[0].entityKind).toBe("analyst-consensus");
    expect(verificationRows[0].verdict).toBe("UNVERIFIED");
    expect(String(verificationRows[0].reason)).toContain("Yahoo field unchanged");
  });

  test("honest no-ops: no snapshot · no +1y anchor · already filled · unknown ticker — the search is NEVER fired", async () => {
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    let searches = 0;
    const search = async () => {
      searches++;
      return [HIT];
    };
    const noSnap = await fillForwardConsensusYears("RELIANCE", { search });
    expect(noSnap.ok).toBe(false);
    expect(noSnap.note).toContain("no stored snapshot");
    aeRows.push(snap({ epsNextYear: null, growthNextYearPct: null }));
    const noAnchor = await fillForwardConsensusYears("RELIANCE", { search });
    expect(noAnchor.ok).toBe(false);
    expect(noAnchor.note).toContain("cannot be growth-checked");
    aeRows[0].epsNextYear = 71.39;
    aeRows[0].epsYear2 = 77.9;
    const done = await fillForwardConsensusYears("RELIANCE", { search });
    expect(done.ok).toBe(true);
    expect(done.filled).toBe(0);
    expect(done.note).toContain("already filled");
    const unknown = await fillForwardConsensusYears("NOSUCH", { search });
    expect(unknown.ok).toBe(false);
    expect(unknown.note).toContain("no stored snapshot");
    expect(searches).toBe(0);
  });

  test("no search hits / nothing stated in the coverage → honest notes, no write", async () => {
    aeRows.push(snap());
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    const noHits = await fillForwardConsensusYears("RELIANCE", { search: async () => [] });
    expect(noHits.ok).toBe(false);
    expect(noHits.note).toContain("no results");
    const nothingStated = await fillForwardConsensusYears("RELIANCE", {
      search: async () => [HIT],
      extract: async () => ({ epsYear2: null, epsYear3: null, sourceUrl: null }),
    });
    expect(nothingStated.ok).toBe(false);
    expect(nothingStated.note).toContain("stay honestly null");
    expect(updates).toHaveLength(0);
  });

  test("sanity rejects: nothing written when BOTH fail, every reject in the VerificationLog with its reason", async () => {
    aeRows.push(snap());
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    const res = await fillForwardConsensusYears("RELIANCE", {
      search: async () => [HIT],
      extract: async () => ({ epsYear2: 300, epsYear3: 999, sourceUrl: HIT.url }),
    });
    expect(res.ok).toBe(false);
    expect(res.filled).toBe(0);
    expect(res.note).toContain("±100%/yr");
    expect(updates).toHaveLength(0);
    const rejects = verificationRows.filter((r) => r.verdict === "REJECTED");
    expect(rejects).toHaveLength(2);
    expect(rejects.map((r) => r.field).sort()).toEqual(["epsYear2", "epsYear3"]);

    expect(aeRows[0].epsYear2).toBeNull();
    expect(aeRows[0].epsYear3).toBeNull();
  });

  test("a y2 reject with a VALID y3: only the y3 lands (independent gating — the good value is never thrown away)", async () => {
    aeRows.push(snap());
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    const res = await fillForwardConsensusYears("RELIANCE", {
      search: async () => [HIT],
      extract: async () => ({ epsYear2: 300, epsYear3: 82.1, sourceUrl: HIT.url }),
    });
    expect(res.filled).toBe(1);
    expect(updates).toHaveLength(1);

    expect(updates[0].data.epsYear2).toBeUndefined();
    expect(updates[0].data.epsYear3).toBe(82.1);
    expect(verificationRows.filter((r) => r.verdict === "REJECTED")).toHaveLength(1);
    expect(verificationRows.some((r) => r.verdict === "UNVERIFIED")).toBe(true);
  });

  test("a y3-only extraction still lands (independent gating) with the y2 columns honest-null", async () => {
    aeRows.push(snap());
    companyRows.push({ ticker: "RELIANCE", name: "Reliance Industries" });
    const res = await fillForwardConsensusYears("RELIANCE", {
      search: async () => [HIT],
      extract: async () => ({ epsYear2: null, epsYear3: 82.1, sourceUrl: HIT.url }),
    });
    expect(res.filled).toBe(1);
    expect(updates[0].data.epsYear3).toBe(82.1);

    expect(updates[0].data.epsYear2).toBeUndefined();
    expect(updates[0].data.growthYear2Pct).toBeUndefined();
  });
});
