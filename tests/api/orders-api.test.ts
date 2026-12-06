import { beforeEach, describe, expect, mock, test } from "bun:test";

const realTracker = await import("../../src/lib/market-data/order-tracker");

type QueryShape = {
  days: number;
  minCr: number | null;
  sector: string | null;
  search: string | null;
  ticker: string | null;
  sort: "date" | "value" | "ratio" | "completion" | "due" | "company" | "status" | "client" | "sector";
  dir: "asc" | "desc";
  limit: number;
};

let lastQuery: QueryShape | null = null;
let stateFixture: {
  rows: unknown[];
  stats: unknown;
  lastSweepAt: string | null;
  sweepStale: boolean;
} = { rows: [], stats: {}, lastSweepAt: null, sweepStale: false };

const sweepCalls: Array<{ force?: boolean; backfill?: boolean } | undefined> = [];
let sweepResult: Record<string, unknown> = { ok: true, searches: 6, hits: 40, candidates: 24, persisted: 5, announcements: 4, unresolved: 2, llm: "used" };
let sweepThrows = false;
let stateThrows = false;

mock.module("@/lib/market-data/order-tracker", () => ({
  ...realTracker,
  getOrderTrackerState: async (q: QueryShape) => {
    if (stateThrows) throw new Error("db exploded: SELECT * FROM order_win");
    lastQuery = q;
    return { ...stateFixture };
  },
  getOrderSectors: async () => ["Defence", "Engineering & Construction"],
  sweepOrderWins: async (opts?: { force?: boolean; backfill?: boolean }) => {
    sweepCalls.push(opts);
    if (sweepThrows) throw new Error("network gone");
    return { ...sweepResult };
  },
}));

const { GET: ordersGET, POST: ordersPOST } = await import("../../src/app/api/orders/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

beforeEach(() => {
  lastQuery = null;
  sweepCalls.length = 0;
  sweepThrows = false;
  stateThrows = false;
  sweepResult = { ok: true, searches: 6, hits: 40, candidates: 24, persisted: 5, announcements: 4, unresolved: 2, llm: "used" };
  stateFixture = {
    rows: [
      {
        id: "ow-1", ticker: "KPIT", companyName: "KPIT Technologies", dateKey: "2026-03-30",
        occurredAt: "2026-03-30T09:00:00Z", valueCr: 250, clientName: "Bosch", title: "KPIT bags ₹250 crore order",
        snippet: null, url: "https://example.com/kpit", source: "z-ai web search (example.com)",
        sector: "IT", marketCapCr: 42000, valueToMcapPct: 0.6,
      },
    ],
    stats: {
      count: 1, totalValueCr: 250, todayCount: 1, largestCr: 250, largestTitle: "KPIT bags ₹250 crore order",
      unresolvedCount: 0, byDay: [{ dateKey: "2026-03-30", totalCr: 250, count: 1 }],
      topCompanies: [{ ticker: "KPIT", companyName: "KPIT Technologies", sector: "IT", marketCapCr: 42000, totalValueCr: 250, count: 1, lastDateKey: "2026-03-30", totalVsMcapPct: 0.6 }],
      topSectors: [{ sector: "IT", totalValueCr: 250, count: 1 }],
    },
    lastSweepAt: "2026-03-30T13:15:00Z",
    sweepStale: false,
  };
});

describe("GET /api/orders — tracker state", () => {
  test("returns rows, stats, sectors and sweep metadata", async () => {
    const res = await ordersGET(req("http://localhost/api/orders?days=30"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0].ticker).toBe("KPIT");
    expect(d.stats.totalValueCr).toBe(250);
    expect(d.sectors).toEqual(["Defence", "Engineering & Construction"]);
    expect(d.lastSweepAt).toBe("2026-03-30T13:15:00Z");
    expect(d.sweepStale).toBe(false);
    expect(d.sweepMinIntervalMs).toBe(20 * 60_000);
  });

  test("query defaults: 30d window, date sort, desc direction, no filters", async () => {
    await ordersGET(req("http://localhost/api/orders"));
    expect(lastQuery).toMatchObject({ days: 30, sort: "date", dir: "desc", minCr: null, sector: null, search: null, ticker: null });
  });

  test("days clamped to [1,1095] (2026-10-12: the 3-year window the history backfill reaches)", async () => {
    await ordersGET(req("http://localhost/api/orders?days=4000"));
    expect(lastQuery?.days).toBe(1095);
    await ordersGET(req("http://localhost/api/orders?days=0"));
    expect(lastQuery?.days).toBe(30);
    await ordersGET(req("http://localhost/api/orders?days=-5"));
    expect(lastQuery?.days).toBe(1);
  });

  test("junk params degrade honestly (no NaN into the query)", async () => {

    await ordersGET(req("http://localhost/api/orders?sort=client&dir=asc"));
    expect(lastQuery?.sort).toBe("client");
    expect(lastQuery?.dir).toBe("asc");
    await ordersGET(req("http://localhost/api/orders?sort=sector&dir=desc"));
    expect(lastQuery?.sort).toBe("sector");
    await ordersGET(req("http://localhost/api/orders?minCr=abc&sort=junk&days=junk&dir=sideways"));
    expect(lastQuery?.minCr).toBeNull();
    expect(lastQuery?.sort).toBe("date");
    expect(lastQuery?.dir).toBe("desc");
    expect(lastQuery?.days).toBe(30);
  });

  test("valid filters pass through (minCr, sector, search, ticker, sort, limit)", async () => {
    await ordersGET(req("http://localhost/api/orders?minCr=100&sector=Defence&search=kpit&ticker=KPIT&sort=ratio&limit=60"));
    expect(lastQuery).toMatchObject({ minCr: 100, sector: "Defence", search: "kpit", ticker: "KPIT", sort: "ratio", limit: 60 });
  });

  test("value sort is honoured", async () => {
    await ordersGET(req("http://localhost/api/orders?sort=value"));
    expect(lastQuery?.sort).toBe("value");
  });

  test("V4: every new sort key passes through (completion/due/company/status)", async () => {
    for (const key of ["completion", "due", "company", "status"] as const) {
      await ordersGET(req(`http://localhost/api/orders?sort=${key}`));
      expect(lastQuery?.sort).toBe(key);
    }
  });

  test("V4: dir=asc passes through; dir defaults to desc", async () => {
    await ordersGET(req("http://localhost/api/orders?sort=company&dir=asc"));
    expect(lastQuery).toMatchObject({ sort: "company", dir: "asc" });
    await ordersGET(req("http://localhost/api/orders?sort=company"));
    expect(lastQuery?.dir).toBe("desc");
  });

  test("stale tracker + sweep=now → PURE READ: no ambient sweep (v1.7.1 auto-fetch-off order)", async () => {
    stateFixture.sweepStale = true;
    const res = await ordersGET(req("http://localhost/api/orders?sweep=now"));
    expect(res.status).toBe(200);

    expect(sweepCalls).toHaveLength(0);
  });

  test("fresh tracker + sweep=now → still a pure read (GET never sweeps, stale or fresh)", async () => {
    stateFixture.sweepStale = false;
    await ordersGET(req("http://localhost/api/orders?sweep=now"));
    expect(sweepCalls).toHaveLength(0);
  });

  test("stale tracker without sweep param does NOT sweep", async () => {
    stateFixture.sweepStale = true;
    await ordersGET(req("http://localhost/api/orders"));
    expect(sweepCalls).toHaveLength(0);
  });

  test("service failure → honest 500 with generic copy (no internals leaked)", async () => {
    stateThrows = true;
    const res = await ordersGET(req("http://localhost/api/orders"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Order tracker failed");
    expect(JSON.stringify(d)).not.toContain("SELECT");
  });
});

describe("POST /api/orders — sweep now", () => {
  test("JSON body force:true passes through to the sweep (backfill defaults false)", async () => {
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    expect(sweepCalls).toEqual([{ force: true, backfill: false }]);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, persisted: 5, llm: "used" });
  });

  test("JSON body { force: true, backfill: true } → the history-backfill leg is requested (the 2026-10-12 one-click full-window sweep)", async () => {
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true, backfill: true }),
    }));
    expect(res.status).toBe(200);
    expect(sweepCalls).toEqual([{ force: true, backfill: true }]);
  });

  test("invalid JSON body degrades to a normal (rate-limited) sweep", async () => {
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json {{",
    }));
    expect(res.status).toBe(200);
    expect(sweepCalls).toEqual([{ force: false, backfill: false }]);
  });

  test("empty body → normal sweep", async () => {
    const res = await ordersPOST(req("http://localhost/api/orders", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(sweepCalls).toEqual([{ force: false, backfill: false }]);
  });

  test("rate-limited sweep → 200 { rateLimited: true } (not an error)", async () => {
    sweepResult = { ok: false, searches: 0, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, llm: "skipped", error: "rate-limited (swept recently)" };
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.rateLimited).toBe(true);
    expect(d.ok).toBe(false);
  });

  test("non-rate-limit sweep failure → 200 with the result (callers see the diagnostics)", async () => {
    sweepResult = { ok: false, persisted: 0, error: "persist failed: unique constraint" };
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ok).toBe(false);
    expect(d.rateLimited).toBeUndefined();
  });

  test("throwing sweep → honest 500", async () => {
    sweepThrows = true;
    const res = await ordersPOST(req("http://localhost/api/orders", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Order sweep failed");
  });
});
