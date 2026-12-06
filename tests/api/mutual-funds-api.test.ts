import { beforeEach, describe, expect, mock, test } from "bun:test";

const realTracker = await import("../../src/lib/market-data/mutual-fund-tracker");

type QueryShape = {
  category: string | null;
  search: string | null;
  tier: "all" | "deep" | "listed";
  sort: "score" | "return3y" | "return5y" | "aum" | "expense" | "name" | "return1y" | "nav" | "risk" | "house" | "inception";
  dir: "asc" | "desc";
  limit: number;
  offset: number;

  aumMinCr: number | null;
  aumMaxCr: number | null;
  expenseMaxPct: number | null;
  return3yMinPct: number | null;
  riskLevel: string | null;
};

let lastQuery: QueryShape | null = null;
let stateFixture: Record<string, unknown> = {};
let stateThrows = false;
let schedulerCalls = 0;
let ensureThrows = false;

const importCalls: Array<{ force?: boolean } | undefined> = [];
let importResult: Record<string, unknown> = { fetched: true, parsed: 14100, upserted: 0, created: 0, updated: 24, skippedDuplicates: 0, navPointsRecorded: 14100 };
let importThrows = false;

const sweepCalls: Array<{ force?: boolean; limit?: number; batches?: number } | undefined> = [];
let sweepResult: Record<string, unknown> = { ok: true, candidates: 12, deepened: 8, holdingsPersisted: 15, holdingsUnresolved: 4, searches: 24, llm: "used" };
let sweepThrows = false;

const pendingCalls: Array<void> = [];
let pendingResult: { gapFill: number; refresh: number; total: number } | null = { gapFill: 320, refresh: 30, total: 350 };
let pendingThrows = false;

const fundSweepCalls: string[] = [];
let fundSweepResult: Record<string, unknown> = { ok: true, candidates: 1, deepened: 1, holdingsPersisted: 5, holdingsUnresolved: 1, searches: 2, llm: "used", fundName: "Test Fund · Direct Plan · Growth" };
let fundSweepThrows = false;

let detailResult: Record<string, unknown> | null = null;
let detailThrows = false;

mock.module("@/lib/market-data/mutual-fund-tracker", () => ({
  ...realTracker,
  ensureMutualFundScheduler: () => {
    schedulerCalls++;
    if (ensureThrows) throw new Error("boom");
  },
  getMutualFundSchedule: () => ({
    dailyPass: "20:30 IST daily (AMFI import → equity fund deep dive)",
    rateLimitMs: 900000,
    lastSweepAt: "2026-09-05T15:00:00Z",
    nextEligibleAt: "2026-09-05T15:15:00Z",
    inFlight: false,
    amfiImportInFlight: false,
  }),
  getMutualFundState: async (q: QueryShape) => {
    if (stateThrows) throw new Error("db exploded: SELECT * FROM MutualFund");
    lastQuery = q;
    return { ...stateFixture };
  },
  importAmfiMasterList: async (opts?: { force?: boolean }) => {
    importCalls.push(opts);
    if (importThrows) throw new Error("network gone");
    return { ...importResult };
  },
  sweepFundDeepDive: async (opts?: { force?: boolean; limit?: number; batches?: number }) => {
    sweepCalls.push(opts);
    if (sweepThrows) throw new Error("network gone");
    return { ...sweepResult };
  },
  countDeepSweepPending: async () => {
    pendingCalls.push();
    if (pendingThrows) throw new Error("db gone");
    if (pendingResult == null) return { gapFill: 0, refresh: 0, total: 0 };
    return { ...pendingResult };
  },
  sweepFundById: async (id: string) => {
    fundSweepCalls.push(id);
    if (fundSweepThrows) throw new Error("network gone");
    return { ...fundSweepResult } as Record<string, unknown> & { ok: boolean; fundName: string | null };
  },
  getFundDetail: async (idOrName: string) => {
    if (detailThrows) throw new Error("db gone");
    return detailResult ? { ...detailResult, _lookedUp: idOrName } : null;
  },
}));

const { GET: mfGET, POST: mfPOST } = await import("../../src/app/api/mutual-funds/route");
const { GET: detailGET, POST: detailPOST } = await import("../../src/app/api/mutual-funds/[id]/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

beforeEach(() => {
  lastQuery = null;
  stateFixture = {
    rows: [{ id: "f1", schemeName: "Test Fund · Direct Plan · Growth", tier: "deep", fundScore: 64 }],
    stats: { total: 14100, deepCount: 22, byCategory: [], medianExpenseRatio: null, topFund: null },
    total: 14100,
    categories: ["ELSS", "Large Cap"],
    categoryCounts: [{ category: "Debt", count: 4221 }],
    tierCounts: { all: 14100, deep: 22, listed: 14078 },
    median3yDeep: 16.8,
    lastSweepAt: "2026-09-05T15:00:00Z",
  };
  stateThrows = false;
  ensureThrows = false;
  schedulerCalls = 0;
  importCalls.length = 0;
  sweepCalls.length = 0;
  fundSweepCalls.length = 0;
  importResult = { fetched: true, parsed: 14100, upserted: 0, created: 0, updated: 24, skippedDuplicates: 0, navPointsRecorded: 14100 };
  importThrows = false;
  sweepResult = { ok: true, candidates: 12, deepened: 8, holdingsPersisted: 15, holdingsUnresolved: 4, searches: 24, llm: "used" };
  sweepThrows = false;
  pendingCalls.length = 0;
  pendingResult = { gapFill: 320, refresh: 30, total: 350 };
  pendingThrows = false;
  fundSweepResult = { ok: true, candidates: 1, deepened: 1, holdingsPersisted: 5, holdingsUnresolved: 1, searches: 2, llm: "used", fundName: "Test Fund · Direct Plan · Growth" };
  fundSweepThrows = false;
  detailResult = {
    fund: { id: "f1", schemeName: "Test Fund", tier: "deep", fundScore: 64 },
    holdings: [],
    navHistory: [{ dateKey: "2026-09-04", nav: 14.5464 }],
    navStats: { points: 1, firstDateKey: "2026-09-04", lastDateKey: "2026-09-04", days: null, absReturnPct: null, cagrPct: null, minNav: 14.5464, maxNav: 14.5464 },
    categoryMedian: { category: "ELSS", return3y: 16.8, return5y: 13.2, deepCount: 9 },
  };
  detailThrows = false;
});

describe("GET /api/mutual-funds — query contract", () => {
  test("defaults: tier all, sort score, dir desc, limit 50, page 1, no filters, scheduler re-armed", async () => {
    const r = await mfGET(req("http://t/api/mutual-funds"));
    expect(r.status).toBe(200);
    expect(lastQuery).toEqual({
      category: null,
      search: null,
      tier: "all",
      sort: "score",
      dir: "desc",
      limit: 50,
      offset: 0,

      aumMinCr: null,
      aumMaxCr: null,
      expenseMaxPct: null,
      return3yMinPct: null,
      riskLevel: null,
    });
    expect(schedulerCalls).toBe(1);
  });

  test("explicit params pass through: category, search, tier=deep, sort=return3y, dir=asc, page 3", async () => {
    const r = await mfGET(req("http://t/api/mutual-funds?category=ELSS&search=navi&tier=deep&sort=return3y&dir=asc&limit=100&page=3"));
    expect(r.status).toBe(200);
    expect(lastQuery).toEqual({
      category: "ELSS",
      search: "navi",
      tier: "deep",
      sort: "return3y",
      dir: "asc",
      limit: 100,
      offset: 200,

      aumMinCr: null,
      aumMaxCr: null,
      expenseMaxPct: null,
      return3yMinPct: null,
      riskLevel: null,
    });
  });

  test("U3 numeric screeners pass through and junk degrades to null", async () => {
    const r = await mfGET(req("http://t/api/mutual-funds?aumMin=500&aumMax=20000&expMax=0.8&r3yMin=12&risk=High"));
    expect(r.status).toBe(200);
    expect(lastQuery).toMatchObject({
      aumMinCr: 500,
      aumMaxCr: 20000,
      expenseMaxPct: 0.8,
      return3yMinPct: 12,
      riskLevel: "High",
    });
    const j = await mfGET(req("http://t/api/mutual-funds?aumMin=junk&expMax=zzz"));
    expect(j.status).toBe(200);
    expect(lastQuery).toMatchObject({ aumMinCr: null, expenseMaxPct: null });
  });

  test("v1.7.10 sort keys pass through: nav, risk, house, inception", async () => {
    for (const k of ["nav", "risk", "house", "inception"] as const) {
      const r = await mfGET(req(`http://t/api/mutual-funds?sort=${k}&dir=asc`));
      expect(r.status).toBe(200);
      expect(lastQuery?.sort).toBe(k);
      expect(lastQuery?.dir).toBe("asc");
    }
  });

  test("junk params degrade honestly: sort=zzz→score, dir=junk→desc, tier=zzz→all, page=0→1, limit=9999→200", async () => {
    const r = await mfGET(req("http://t/api/mutual-funds?sort=zzz&dir=junk&tier=zzz&page=0&limit=9999"));
    expect(r.status).toBe(200);
    expect(lastQuery?.sort).toBe("score");
    expect(lastQuery?.dir).toBe("desc");
    expect(lastQuery?.tier).toBe("all");

    expect((lastQuery as unknown as Record<string, unknown>)?.page).toBeUndefined();
    expect(lastQuery?.limit).toBe(200);
    expect(lastQuery?.offset).toBe(0);
  });

  test("limit below the floor clamps to 10", async () => {
    await mfGET(req("http://t/api/mutual-funds?limit=1"));
    expect(lastQuery?.limit).toBe(10);
  });

  test("empty-string category/search become null (not empty filters)", async () => {
    await mfGET(req("http://t/api/mutual-funds?category=&search="));
    expect(lastQuery?.category).toBeNull();
    expect(lastQuery?.search).toBeNull();
  });
});

describe("GET /api/mutual-funds — response envelope", () => {
  test("rows/stats/total + the NEW tierCounts + categoryCounts + schedule + intervals passthrough", async () => {
    const d = await json(await mfGET(req("http://t/api/mutual-funds")));
    expect(d.rows).toHaveLength(1);
    expect(d.total).toBe(14100);
    expect(d.tierCounts).toEqual({ all: 14100, deep: 22, listed: 14078 });
    expect(d.categoryCounts).toEqual([{ category: "Debt", count: 4221 }]);
    expect(d.categories).toEqual(["ELSS", "Large Cap"]);
    expect(d.median3yDeep).toBe(16.8);
    expect(d.schedule?.dailyPass).toContain("20:30 IST");
    expect(d.sweepMinIntervalMs).toBe(900000);
    expect(d.amfiMinIntervalMs).toBe(300000);
    expect(d.page).toBe(1);
    expect(d.pageSize).toBe(50);
  });

  test("state failure → honest 500 with generic copy (no internals leaked)", async () => {
    stateThrows = true;
    const r = await mfGET(req("http://t/api/mutual-funds"));
    expect(r.status).toBe(500);
    const d = await json(r);
    expect(d.error).toBe("Mutual fund tracker failed");
    expect(JSON.stringify(d)).not.toContain("db exploded");
  });

  test("scheduler arm failure still answers (the view never dies on re-arm)", async () => {
    ensureThrows = true;
    const r = await mfGET(req("http://t/api/mutual-funds"));
    expect(r.status).toBe(500);
    ensureThrows = false;
    const r2 = await mfGET(req("http://t/api/mutual-funds"));
    expect(r2.status).toBe(200);
  });
});

describe("POST /api/mutual-funds — action routing", () => {
  test("an explicit action 'both' runs BOTH: import first, then sweep (an empty body is now an honest 400 — the bounded reader)", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "both" }) }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.action).toBe("both");
    expect(d.amfi.fetched).toBe(true);
    expect(d.deep.deepened).toBe(8);
    expect(importCalls).toHaveLength(1);
    expect(sweepCalls).toHaveLength(1);

    const empty = await mfPOST(req("http://t/api/mutual-funds", { method: "POST" }));
    expect(empty.status).toBe(400);
    expect((await json(empty)).error).toContain("empty request body");
  });

  test("action amfi only — sweep NOT called", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "amfi" }) }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.action).toBe("amfi");
    expect(d.amfi.parsed).toBe(14100);
    expect(d.deep).toBeUndefined();
    expect(sweepCalls).toHaveLength(0);
  });

  test("action deep only — import NOT called", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep" }) }));
    expect(r.status).toBe(200);
    expect(importCalls).toHaveLength(0);
    expect(sweepCalls).toHaveLength(1);
  });

  test("action fund with id routes to sweepFundById (force not required — manual action)", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "fund", id: "f1" }),
    }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.action).toBe("fund");
    expect(d.fund.fundName).toContain("Test Fund");
    expect(fundSweepCalls).toEqual(["f1"]);
    expect(importCalls).toHaveLength(0);
    expect(sweepCalls).toHaveLength(0);
  });

  test("action fund WITHOUT id → 400 Missing fund id", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "fund" }),
    }));
    expect(r.status).toBe(400);
    const d = await json(r);
    expect(d.error).toBe("Missing fund id");
    expect(fundSweepCalls).toHaveLength(0);
  });

  test("force passthrough reaches the service", async () => {
    await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "amfi", force: true }),
    }));
    expect(importCalls[0]).toEqual({ force: true });
  });

  test("invalid JSON body → the honest 400 client error (junk input is a 4xx, never a silent default sweep)", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: "not json at all",
    }));
    expect(r.status).toBe(400);
    expect((await json(r)).error).toContain("not valid JSON");
  });

  test("throwing service → honest 500, no internals leaked", async () => {
    importThrows = true;
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({}) }));
    expect(r.status).toBe(500);
    const d = await json(r);
    expect(d.error).toBe("Mutual fund sweep failed");
    expect(JSON.stringify(d)).not.toContain("network gone");
  });
});

describe("POST /api/mutual-funds — deep/both sweeps ALL pending in one click", () => {
  test("batches are computed from the live pending total: 350 pending → 1 batch × 500 (v4.7 no-limits sizing)", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "deep", force: true }),
    }));
    expect(r.status).toBe(200);
    expect(sweepCalls).toHaveLength(1);

    expect(sweepCalls[0]).toEqual({ force: true, batches: 1, limit: 500 });
  });

  test("exact multiple of 500 → no extra batch (1,000 pending → 2 batches)", async () => {
    pendingResult = { gapFill: 1_000, refresh: 0, total: 1_000 };
    await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "deep" }),
    }));
    expect(sweepCalls[0]?.batches).toBe(2);
    expect(sweepCalls[0]?.limit).toBe(500);
    expect(sweepCalls[0]?.force).toBe(false);
  });

  test("the 300-batch runaway-guard ceiling: 150,000 funds fit, more caps at 300 (NEVER a data truncation — the sweep early-breaks on an exhausted pool)", async () => {
    pendingResult = { gapFill: 149_950, refresh: 50, total: 150_000 };
    await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep" }) }));
    expect(sweepCalls[0]?.batches).toBe(300);
    pendingResult = { gapFill: 900_000, refresh: 0, total: 900_000 };
    await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep" }) }));
    expect(sweepCalls[1]?.batches).toBe(300);
  });

  test("zero pending → 1 honest batch (the tracker reports 'no equity candidates')", async () => {
    pendingResult = { gapFill: 0, refresh: 0, total: 0 };
    await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep" }) }));
    expect(sweepCalls[0]?.batches).toBe(1);
  });

  test("unreadable pending count → honest 20-batch fallback (10,000 funds, one big pass)", async () => {
    pendingThrows = true;
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "deep" }),
    }));
    expect(r.status).toBe(200);
    expect(sweepCalls[0]?.batches).toBe(20);
    expect(sweepCalls[0]?.limit).toBe(500);
    const d = await json(r);
    expect(d.deep.queued).toEqual({ batches: 20, perBatch: 500, expectedFunds: null, expectedFundsExact: false });
  });

  test("the response says honestly what was queued (batches, per-batch, expected funds)", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep", force: true }) }));
    const d = await json(r);
    expect(d.deep.queued).toEqual({ batches: 1, perBatch: 500, expectedFunds: 350, expectedFundsExact: true });

    expect(d.deep.deepened).toBe(8);
    expect(d.deep.holdingsPersisted).toBe(15);
  });

  test("both action: import first, then the SAME one-pass sweep sizing", async () => {
    const r = await mfPOST(req("http://t/api/mutual-funds", {
      method: "POST",
      body: JSON.stringify({ action: "both", force: true }),
    }));
    expect(r.status).toBe(200);
    expect(importCalls).toHaveLength(1);
    expect(sweepCalls).toHaveLength(1);
    expect(sweepCalls[0]).toEqual({ force: true, batches: 1, limit: 500 });
  });

  test("a pending-count failure NEVER fails the POST (honest fallback, sweep still runs)", async () => {
    pendingThrows = true;
    sweepThrows = true;
    const r = await mfPOST(req("http://t/api/mutual-funds", { method: "POST", body: JSON.stringify({ action: "deep" }) }));

    expect(r.status).toBe(500);
  });
});

describe("GET /api/mutual-funds/[id] — detail contract", () => {
  test("found: fund + holdings + navHistory + navStats + categoryMedian passthrough", async () => {
    const r = await detailGET(req("http://t/api/mutual-funds/f1"), { params: Promise.resolve({ id: "f1" }) });
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.fund.id).toBe("f1");
    expect(d.navHistory).toHaveLength(1);
    expect(d.navStats.points).toBe(1);
    expect(d.categoryMedian?.return3y).toBe(16.8);
  });

  test("unknown fund → 404", async () => {
    detailResult = null;
    const r = await detailGET(req("http://t/api/mutual-funds/nope"), { params: Promise.resolve({ id: "nope" }) });
    expect(r.status).toBe(404);
    const d = await json(r);
    expect(d.error).toBe("Fund not found");
  });

  test("throwing detail → honest 500", async () => {
    detailThrows = true;
    const r = await detailGET(req("http://t/api/mutual-funds/f1"), { params: Promise.resolve({ id: "f1" }) });
    expect(r.status).toBe(500);
    const d = await json(r);
    expect(d.error).toBe("Fund detail failed");
  });
});

describe("POST /api/mutual-funds/[id] — per-fund sweep", () => {
  test("sweeps the fund by id and reports the result", async () => {
    const r = await detailPOST(req("http://t/api/mutual-funds/f1", { method: "POST" }), { params: Promise.resolve({ id: "f1" }) });
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.action).toBe("fund");
    expect(d.fund.deepened).toBe(1);
    expect(fundSweepCalls).toEqual(["f1"]);
  });

  test("unknown fund (ok:false, fundName:null) → 404", async () => {
    fundSweepResult = { ok: false, candidates: 0, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 0, llm: "skipped", fundName: null, error: "fund not found" };
    const r = await detailPOST(req("http://t/api/mutual-funds/nope", { method: "POST" }), { params: Promise.resolve({ id: "nope" }) });
    expect(r.status).toBe(404);
  });

  test("failed extraction (ok:false but fund found) still 200s with the honest result", async () => {
    fundSweepResult = { ok: true, candidates: 1, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 2, llm: "failed", fundName: "Some Fund", error: "LLM extraction failed" };
    const r = await detailPOST(req("http://t/api/mutual-funds/f1", { method: "POST" }), { params: Promise.resolve({ id: "f1" }) });
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.fund.llm).toBe("failed");
  });

  test("throwing sweep → honest 500", async () => {
    fundSweepThrows = true;
    const r = await detailPOST(req("http://t/api/mutual-funds/f1", { method: "POST" }), { params: Promise.resolve({ id: "f1" }) });
    expect(r.status).toBe(500);
    const d = await json(r);
    expect(d.error).toBe("Per-fund sweep failed");
  });
});
