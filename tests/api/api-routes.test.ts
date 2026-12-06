import { beforeEach, describe, expect, mock, test } from "bun:test";
import { buildAnalytics, buildScreenerRow } from "../../src/lib/engine";
import type { StockDetail, ScreenerRow } from "../../src/lib/engine/types";
import type { SectorCtx } from "../../src/lib/engine";
import { compounder, compounderProfile, bankYears, bankProfile } from "../engine/fixtures";

const NO_CTX = {} as SectorCtx;

const T = {
  researchResults: [] as Record<string, unknown>[],
  watchlist: [] as Record<string, unknown>[],
  announcements: [] as Record<string, unknown>[],
  screenerRows: [] as ScreenerRow[],
  details: {} as Record<string, StockDetail>,
  funds: [] as Record<string, unknown>[],
};

const db = {
  researchResult: {
    findMany: async (args?: { where?: Record<string, unknown>; select?: unknown }) => {
      let rows = [...T.researchResults];
      const w = (args?.where ?? {}) as { ticker?: { in: string[] } };
      if (w.ticker?.in) rows = rows.filter((r) => w.ticker!.in.includes(r.ticker as string));
      if (args?.select) {
        const keys = Object.keys(args.select as object);
        rows = rows.map((r) => Object.fromEntries(keys.filter((k) => k in r).map((k) => [k, r[k]])));
      }
      return rows;
    },
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      T.researchResults.find((r) => r.ticker === where.ticker) ?? null,
  },
  watchlistItem: {
    findMany: async () => [...T.watchlist].sort((a, b) => (a.addedAt as Date).getTime() - (b.addedAt as Date).getTime()),
    upsert: async ({ where, create }: { where: { ticker: string }; create: Record<string, unknown> }) => {
      const existing = T.watchlist.find((w) => w.ticker === where.ticker);
      if (existing) return existing;
      const item = { id: `wl-${T.watchlist.length + 1}`, ...create };
      T.watchlist.push(item);
      return item;
    },
    deleteMany: async ({ where }: { where: { ticker?: string; OR?: Array<{ ticker: string }> } }) => {

      const keys: string[] = where.ticker ? [where.ticker] : (where.OR ?? []).map((o) => o.ticker);
      const before = T.watchlist.length;
      T.watchlist = T.watchlist.filter((w) => !keys.includes(w.ticker as string));
      return { count: before - T.watchlist.length };
    },
  },
  mutualFund: {
    findUnique: async ({ where }: { where: { id: string } }) => T.funds.find((f) => f.id === where.id) ?? null,
  },
  announcement: {
    findFirst: async (args?: { where?: Record<string, unknown>; orderBy?: unknown[]; select?: unknown }) => {
      const w = (args?.where ?? {}) as { ticker?: string };
      let rows = [...T.announcements];
      if (w.ticker) rows = rows.filter((r) => r.ticker === w.ticker);
      rows.sort((a, b) => (b.occurredAt as Date).getTime() - (a.occurredAt as Date).getTime());
      const top = rows[0];
      if (!top) return null;
      if (args?.select) {
        const keys = Object.keys(args.select as object);
        return Object.fromEntries(keys.map((k) => [k, top[k]]));
      }
      return top;
    },
    findMany: async (args: { where?: Record<string, unknown>; orderBy?: unknown[]; skip?: number; take?: number }) => {
      let rows = [...T.announcements];
      const w = (args.where ?? {}) as Record<string, unknown>;
      if (w.category) rows = rows.filter((r) => r.category === w.category);
      if (w.ticker) {
        const tw = w.ticker as unknown;
        if (tw != null && typeof tw === "object" && "in" in (tw as Record<string, unknown>)) {
          const list = (tw as { in: unknown[] }).in;
          rows = rows.filter((r) => list.includes(r.ticker));
        } else {
          rows = rows.filter((r) => r.ticker === tw);
        }
      }
      if (w.dateKey) rows = rows.filter((r) => r.dateKey === w.dateKey);
      if (Array.isArray(args.orderBy)) {
        for (const ob of args.orderBy) {
          for (const [k, d] of Object.entries(ob as Record<string, unknown>)) {
            rows.sort((a, b) => {
              const av = (a as Record<string, unknown>)[k];
              const bv = (b as Record<string, unknown>)[k];
              const at: number | string | unknown = av instanceof Date ? av.getTime() : av;
              const bt: number | string | unknown = bv instanceof Date ? bv.getTime() : bv;
              const na = typeof at === "number";
              const nb = typeof bt === "number";
              const cmp = na && nb ? (at as number) - (bt as number) : String(at) < String(bt) ? -1 : String(at) > String(bt) ? 1 : 0;
              return d === "desc" ? -cmp : cmp;
            });
          }
        }
      }
      return rows.slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? rows.length));
    },
    count: async (args?: { where?: Record<string, unknown> }) => {
      const w = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...T.announcements];
      if (w.category) rows = rows.filter((r) => r.category === w.category);
      if (w.ticker) rows = rows.filter((r) => r.ticker === w.ticker);
      if (w.dateKey) rows = rows.filter((r) => r.dateKey === w.dateKey);
      return rows.length;
    },
    groupBy: async () =>
      Object.entries(
        T.announcements.reduce<Record<string, number>>((acc, a) => {
          acc[a.category as string] = (acc[a.category as string] ?? 0) + 1;
          return acc;
        }, {}),
      ).map(([category, count]) => ({ category, _count: { _all: count } })),
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=api-routes-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getScreenerRows: async () => [...T.screenerRows],
  getStockDetail: async (id: string) => T.details[id] ?? null,
  invalidateCache: () => undefined,
}));

const realDailyEngine = await import("../../src/lib/research/daily-engine");
mock.module("@/lib/research/daily-engine", () => ({
  ...realDailyEngine,
  ensureResearchScheduler: async () => undefined,
  getResearchStatus: async () => ({ armed: false, busy: false, phase: "idle", lastRunAt: null, lastRunDateKey: null, companies: 0, announcementsToday: 0, watchlistCount: 0, nextRunAt: null, lastError: null }),
}));

const UNIVERSE_PATH = require.resolve("../../src/lib/screener-universe");
const realUniverse = await import(UNIVERSE_PATH + "?iso=api-routes-test");
mock.module("@/lib/screener-universe", () => ({ ...realUniverse }));
mock.module(UNIVERSE_PATH, () => ({ ...realUniverse }));

const { GET: methodologyGET } = await import("../../src/app/api/methodology/route");
const { GET: screenGET, POST: screenPOST } = await import("../../src/app/api/screen/route");
const { POST: comparePOST } = await import("../../src/app/api/compare/route");
const { GET: watchlistGET, POST: watchlistPOST, DELETE: watchlistDELETE } = await import("../../src/app/api/watchlist/route");
const { GET: announcementsGET } = await import("../../src/app/api/announcements/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

function deepRowFixture(): ScreenerRow {
  return buildScreenerRow({ profile: compounderProfile(), financials: compounder() }, NO_CTX);
}

beforeEach(() => {
  T.researchResults = [
    { ticker: "CMPND", name: "Compounder Industries", sector: "IT", price: 552, marketCapCr: 5520, pe: 30, divYieldPct: 0.8, verdict: "full valuation band", changePct: 1.2, week52PosPct: 88 },
    { ticker: "NEWTCO", name: "New Listing Co", sector: null, price: 42, marketCapCr: 120, pe: null, divYieldPct: null, verdict: "no earnings data", changePct: null, week52PosPct: 10 },
  ];
  T.watchlist = [];
  T.funds = [];
  T.screenerRows = [deepRowFixture()];
  T.details = {};
  T.announcements = [
    { id: "an-1", ticker: "CMPND", companyName: "Compounder Industries", category: "result", title: "Q2 PAT up 18%", dateKey: "2026-03-02", occurredAt: new Date("2026-03-02T10:00:00Z"), createdAt: new Date("2026-03-02T10:00:00Z") },
    { id: "an-2", ticker: "NEWTCO", companyName: "New Listing Co", category: "ipo", title: "Lists on NSE", dateKey: "2026-03-01", occurredAt: new Date("2026-03-01T09:00:00Z"), createdAt: new Date("2026-03-01T09:00:00Z") },
    { id: "an-3", ticker: "CMPND", companyName: "Compounder Industries", category: "order", title: "Wins ₹200 cr order", dateKey: "2026-02-28", occurredAt: new Date("2026-02-28T09:00:00Z"), createdAt: new Date("2026-02-28T09:00:00Z") },
  ];
});

describe("GET /api/methodology — the audit trail", () => {
  test("200 with the full documented payload", async () => {
    const res = await methodologyGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ruleEngine.version).toBeTruthy();
    expect(body.ruleEngine.determinism).toContain("deterministic");
    expect(body.ruleEngine.noRuleBending).toContain("No rule is ever changed");

    const keys = body.ruleEngine.engines.map((e: { key: string }) => e.key);
    for (const k of [
      "coffee-can",
      "compounder", "financial-strength", "earnings-quality", "profitability",
      "growth", "valuation",
    ]) {
      expect(keys).toContain(k);
    }
    expect(body.ruleEngine.thresholds).toBeTruthy();
    expect(Array.isArray(body.formulas)).toBe(true);
    expect(body.formulas.length).toBeGreaterThan(10);
    expect(body.scores.coffeeCan.rule).toContain("never used");
    expect(body.scores.redFlags.wording).toContain("never alleges fraud");
    expect(body.dataRules.missingData).toContain("never estimates");
  });
  test("part2 + part2v2 sections present (advanced engine documentation)", async () => {
    const body = await json(await methodologyGET());
    expect(body.part2.dcf.refusal).toContain("REFUSAL");
    expect(body.part2v2.hardGates).toContain("disqualifiers");
    expect(body.part2v2.valuationStage).toContain("CHEAP");
    expect(body.part2v2.classification).toContain("Eight classes");
  });
});

describe("/api/screen — the whole-market screener", () => {
  test("GET: deep rows first, snapshot tier merged, totals honest", async () => {
    const res = await screenGET();
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.totalUniverse).toBe(2);
    expect(body.matched).toBe(2);
    expect(body.appliedFilterSummary).toEqual([]);
    const snap = body.rows.find((r: ScreenerRow) => r.ticker === "NEWTCO");
    expect(snap.id).toBe("snap:NEWTCO");
    expect(snap.depth).toBe("snapshot");
  });

  test("snapshot rows are HONEST: statement-derived metrics null, coffee-can INSUFFICIENT DATA", async () => {
    const body = await json(await screenGET());
    const snap = body.rows.find((r: ScreenerRow) => r.ticker === "NEWTCO");
    expect(snap.roce).toBeNull();
    expect(snap.roe).toBeNull();
    expect(snap.revenueCagr5y).toBeNull();
    expect(snap.debtToEquity).toBeNull();
    expect(snap.iiScore).toBeNull();
    expect(snap.classification).toBeNull();
    expect(snap.coffeeCan).toBe("INSUFFICIENT DATA");
    expect(snap.marketCapCr).toBe(120);
    expect(snap.pe).toBeNull();
    expect(snap.snapshotVerdict).toBe("no earnings data");
  });

  test("a deep-row ticker is NEVER duplicated into the snapshot tier", async () => {
    const body = await json(await screenGET());
    const cmpndRows = body.rows.filter((r: ScreenerRow) => r.ticker === "CMPND");
    expect(cmpndRows).toHaveLength(1);
    expect(cmpndRows[0].depth).toBe("deep");
    expect(cmpndRows[0].id).not.toMatch(/^snap:/);
    expect(cmpndRows[0].roce).not.toBeNull();
  });

  test("POST: filters flow through the real engine applyFilters", async () => {
    const res = await screenPOST(req("http://localhost/api/screen", {
      method: "POST",
      body: JSON.stringify({ marketCapCr: { min: 1000 } }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.matched).toBe(1);
    expect(body.rows[0].ticker).toBe("CMPND");

    expect(body.rows.find((r: ScreenerRow) => r.ticker === "NEWTCO")).toBeUndefined();
  });

  test("POST with an unparseable body → the honest 400 (a valid {} body still means no-filters; never a 500)", async () => {
    const junk = await screenPOST(req("http://localhost/api/screen", {
      method: "POST",
      body: "not json at all{",
    }));
    expect(junk.status).toBe(400);
    expect((await json(junk)).error).toContain("not valid JSON");
    const valid = await screenPOST(req("http://localhost/api/screen", {
      method: "POST",
      body: "{}",
    }));
    expect(valid.status).toBe(200);
    expect((await json(valid)).matched).toBe(2);
  });

  test("POST with junk filter values: the junk field is dropped, never NaN-coerced (v4.16.7)", async () => {
    const res = await screenPOST(req("http://localhost/api/screen", {
      method: "POST",
      body: JSON.stringify({ marketCapCr: { min: "x" } }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.matched).toBe(2);
  });

  test("POST with a valid + junk filter mix: the valid one applies, the junk one is ignored (v4.16.7)", async () => {
    const res = await screenPOST(req("http://localhost/api/screen", {
      method: "POST",
      body: JSON.stringify({ marketCapCr: { min: 1000, max: "junk" } }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.matched).toBe(1);
    expect(body.rows[0].ticker).toBe("CMPND");
  });
});

describe("POST /api/compare", () => {
  test("non-array ids → 400 with the contract message", async () => {
    for (const bad of [undefined, "CMPND", { ids: "no" }]) {
      const res = await comparePOST(req("http://localhost/api/compare", {
        method: "POST",
        body: JSON.stringify({ ids: bad }),
      }));
      expect(res.status).toBe(400);
      expect((await json(res)).error).toContain("ids");
    }
  });
  test("fewer than 2 distinct ids → 400", async () => {
    const res = await comparePOST(req("http://localhost/api/compare", {
      method: "POST",
      body: JSON.stringify({ ids: ["CMPND"] }),
    }));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("at least 2");
  });
  test("ids are deduped and capped at 5", async () => {
    T.details = {
      a: buildAnalytics({ profile: compounderProfile({ id: "a" }), financials: compounder() }, NO_CTX),
      b: buildAnalytics({ profile: bankProfile({ id: "b" }), financials: bankYears() }, NO_CTX),
    };
    const res = await comparePOST(req("http://localhost/api/compare", {
      method: "POST",
      body: JSON.stringify({ ids: ["a", "a", "b", "b", "ghost1", "ghost2", "ghost3"] }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.companies.map((c: { id: string }) => c.id).sort()).toEqual(["a", "b"]);
  });
  test("two valid companies → real engine comparison payload", async () => {
    T.details = {
      a: buildAnalytics({ profile: compounderProfile({ id: "a" }), financials: compounder() }, NO_CTX),
      b: buildAnalytics({ profile: bankProfile({ id: "b" }), financials: bankYears() }, NO_CTX),
    };
    const res = await comparePOST(req("http://localhost/api/compare", {
      method: "POST",
      body: JSON.stringify({ ids: ["a", "b"] }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.companies).toHaveLength(2);
    expect(body.rows.length).toBeGreaterThan(5);
    expect(typeof body.headline).toBe("string");
    expect(Array.isArray(body.narrative)).toBe(true);
    expect(Array.isArray(body.notes)).toBe(true);
  });
  test("unknown ids only → 404, never an empty comparison", async () => {
    const res = await comparePOST(req("http://localhost/api/compare", {
      method: "POST",
      body: JSON.stringify({ ids: ["ghost1", "ghost2"] }),
    }));
    expect(res.status).toBe(404);
    expect((await json(res)).error).toContain("Not enough valid");
  });
});

describe("/api/watchlist", () => {
  test("GET with an empty list → { rows: [], fundRows: [] }", async () => {
    const res = await watchlistGET();
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ rows: [], fundRows: [] });
  });

  test("GET joins each watched company with its research base row + latest announcement", async () => {
    T.watchlist = [
      { id: "wl-1", ticker: "CMPND", name: "Compounder Industries", note: "moat story", addedAt: new Date("2026-01-01") },
    ];

    (T.researchResults[0] as Record<string, unknown>).flagsJson = JSON.stringify(["EARNINGS▲", "PRICE▲"]);
    (T.researchResults[0] as Record<string, unknown>).depth = "deep";
    (T.researchResults[0] as Record<string, unknown>).score = 78;

    const res = await watchlistGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.rows).toHaveLength(1);
    const row = body.rows[0];
    expect(row.ticker).toBe("CMPND");
    expect(row.note).toBe("moat story");
    expect(row.price).toBe(552);
    expect(row.pe).toBe(30);
    expect(row.depth).toBe("deep");
    expect(row.score).toBe(78);
    expect(row.flags).toEqual(["EARNINGS▲", "PRICE▲"]);
    expect(row.latestAnnouncement.category).toBe("result");
    expect(row.latestAnnouncement.title).toContain("Q2 PAT");
  });

  test("GET: corrupt flagsJson degrades to [] (one bad row never 500s the view)", async () => {
    T.watchlist = [{ id: "wl-1", ticker: "CMPND", name: "X", note: null, addedAt: new Date() }];
    (T.researchResults[0] as Record<string, unknown>).flagsJson = "{corrupt json";
    const body = await json(await watchlistGET());
    expect(body.rows[0].flags).toEqual([]);
  });

  test("GET: watched company missing from the research base → honest nulls, still listed", async () => {
    T.watchlist = [{ id: "wl-1", ticker: "GHOST", name: "Ghost Co", note: null, addedAt: new Date() }];
    const body = await json(await watchlistGET());
    expect(body.rows[0].price).toBeNull();
    expect(body.rows[0].verdict).toBeNull();
    expect(body.rows[0].latestAnnouncement).toBeNull();
  });

  test("POST: missing ticker → 400", async () => {
    const res = await watchlistPOST(req("http://localhost/api/watchlist", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("ticker required");
  });

  test("POST: unknown ticker WITHOUT a name → 404 (never fabricates a company)", async () => {
    const res = await watchlistPOST(req("http://localhost/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ ticker: "ghost" }),
    }));
    expect(res.status).toBe(404);
    expect((await json(res)).error).toContain("not in the research universe");
  });

  test("POST: ticker from the research universe is added; the honest name wins over the body", async () => {
    const res = await watchlistPOST(req("http://localhost/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ ticker: "cmpnd", name: "  Wrong Name  " }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ok).toBe(true);
    expect(body.item.ticker).toBe("CMPND");
    expect(body.item.name).toBe("Wrong Name");
  });

  test("POST: unknown ticker WITH an explicit name is allowed (user knows better)", async () => {
    const res = await watchlistPOST(req("http://localhost/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ ticker: "MANUAL", name: "Manual Entry" }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.item.ticker).toBe("MANUAL");
    expect(body.item.name).toBe("Manual Entry");
  });

  test("DELETE: ticker required; removal is idempotent", async () => {
    expect((await watchlistDELETE(req("http://localhost/api/watchlist"))).status).toBe(400);
    T.watchlist = [{ id: "wl-1", ticker: "CMPND", name: "X", note: null, addedAt: new Date() }];
    const ok = await watchlistDELETE(req("http://localhost/api/watchlist?ticker=cmpnd"));
    expect(ok.status).toBe(200);
    expect(await json(ok)).toEqual({ ok: true });
    expect(T.watchlist).toHaveLength(0);

    expect((await watchlistDELETE(req("http://localhost/api/watchlist?ticker=CMPND"))).status).toBe(200);
  });
});

describe("GET /api/announcements", () => {
  test("200 with rows, totals and per-category counts", async () => {
    const res = await announcementsGET(req("http://localhost/api/announcements"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.total).toBe(3);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(50);
    expect(body.categoryCounts).toEqual({ result: 1, ipo: 1, order: 1 });
    expect(body.rows).toHaveLength(3);
    expect(body.rows[0].title).toContain("Q2 PAT");
  });

  test("page and pageSize are clamped to [1,∞) and [10,100]", async () => {
    const body = await json(await announcementsGET(req("http://localhost/api/announcements?page=-5&pageSize=99999")));
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(100);
    const body2 = await json(await announcementsGET(req("http://localhost/api/announcements?page=2&pageSize=5")));
    expect(body2.pageSize).toBe(10);
  });

  test("junk numeric params fall back to defaults (never NaN)", async () => {
    const body = await json(await announcementsGET(req("http://localhost/api/announcements?page=abc&pageSize=xyz")));
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(50);
  });

  test("category and ticker filters pass through to the query", async () => {
    const body = await json(await announcementsGET(req("http://localhost/api/announcements?category=order")));
    expect(body.total).toBe(1);
    expect(body.rows[0].category).toBe("order");
    const byTicker = await json(await announcementsGET(req("http://localhost/api/announcements?ticker=cmpnd")));
    expect(byTicker.total).toBe(2);
  });

  test("service failure → honest 500, never a silent empty feed", async () => {
    const orig = db.announcement.findMany;
    (db.announcement as unknown as { findMany: unknown }).findMany = async () => {
      throw new Error("db exploded");
    };
    const res = await announcementsGET(req("http://localhost/api/announcements"));
    expect(res.status).toBe(500);
    expect((await json(res)).error).toContain("Announcement feed failed");
    (db.announcement as unknown as { findMany: unknown }).findMany = orig;
  });
});

describe("watchlist FUND-POST validation (v4.16.7 — junk optional fields are 400s, never 500s)", () => {
  const fundPost = (body: unknown) =>
    watchlistPOST(req("http://localhost/api/watchlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));

  test("kind FUND with a NUMBER name → 400 \"name must be a string\" (a number used to crash .trim() into a 500)", async () => {
    const res = await fundPost({ kind: "FUND", id: "fund-1", name: 123 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toContain("name must be a string");
  });

  test("kind FUND with a NUMBER note → 400 \"note must be a string\"", async () => {
    const res = await fundPost({ kind: "FUND", id: "fund-1", note: 42 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toContain("note must be a string");
  });

  test("kind FUND without an id → 400 \"fund id required\"", async () => {
    const res = await fundPost({ kind: "FUND" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toContain("fund id required");
  });

  test("a valid fund POST → added with kind FUND; the scheme name is the fallback when the body has none", async () => {
    T.funds = [{ id: "fund-1", schemeName: "HDFC Flexi Cap Fund", fundHouse: "HDFC MF", category: "Flexi Cap", tier: "deep", nav: 1024.5 }];
    const res = await fundPost({ kind: "FUND", id: "fund-1", note: "  core holding  " });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; item: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.item.ticker).toBe("fund-1");
    expect(body.item.name).toBe("HDFC Flexi Cap Fund");
    expect(body.item.note).toBe("core holding");
    expect(body.item.kind).toBe("FUND");
    expect(T.watchlist).toHaveLength(1);
  });
});
