import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeShRow {
  id: string;
  ticker: string;
  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;
  govtPct: number | null;
  publicPct: number | null;
  pledgePct: number | null;
  shareholdersCount: number | null;
  sourceUrl: string | null;
  capturedAt: Date;
}

const state: {
  seq: number;
  rows: FakeShRow[];
  companies: Array<{ ticker: string; name: string }>;
  pageShareholding: unknown;
  pageFetchThrows: boolean;
} = { seq: 0, rows: [], companies: [], pageShareholding: null, pageFetchThrows: false };

const db = {
  shareholdingSnapshot: {
    findMany: async ({ where }: { where?: { ticker?: string } }) =>
      state.rows.filter((r) => !where?.ticker || r.ticker === where.ticker).map((r) => ({ ...r })),
    upsert: async ({
      where,
      create,
    }: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
      create: Record<string, unknown>;
    }) => {
      const row: FakeShRow = {
        id: `sh-${++state.seq}`,
        ticker: where.ticker_quarterLabel.ticker,
        quarterLabel: where.ticker_quarterLabel.quarterLabel,
        promoterPct: (create.promoterPct as number | null) ?? null,
        fiiPct: (create.fiiPct as number | null) ?? null,
        diiPct: (create.diiPct as number | null) ?? null,
        govtPct: (create.govtPct as number | null) ?? null,
        publicPct: (create.publicPct as number | null) ?? null,
        pledgePct: (create.pledgePct as number | null) ?? null,
        shareholdersCount: (create.shareholdersCount as number | null) ?? null,
        sourceUrl: (create.sourceUrl as string | null) ?? null,
        capturedAt: new Date(),
      };
      state.rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = state.rows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
    findFirst: async () => (state.companies[0] ? { id: "cmp-1" } : null),
  },
  financialYear: {
    updateMany: async () => ({ count: 0 }),
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realScreener = await import(
  require.resolve("@/lib/market-data/screener") + "?iso=shareholding-api-test"
);
mock.module("@/lib/market-data/screener", () => ({
  ...realScreener,
  getScreenerData: async (ticker: string) => {
    if (state.pageFetchThrows) throw new Error("screener.in page unavailable for " + ticker);
    return {
      ticker,
      name: "Reliance Industries",
      url: `https://www.screener.in/company/${ticker}/`,
      variant: "consolidated",
      companyId: 2726,
      about: null,
      website: null,
      nseCode: ticker,
      bseCode: null,
      ratios: realScreener.parseTopRatios(""),
      quarterly: { headers: [], rows: [] },
      profitLoss: { headers: [], rows: [] },
      balanceSheet: { headers: [], rows: [] },
      cashFlow: { headers: [], rows: [] },
      ratiosTable: { headers: [], rows: [] },
      shareholding: state.pageShareholding,
      peers: [],
      documents: [],
      fetchedAt: new Date().toISOString(),
    };
  },
}));

const SCREENER_PATH = require.resolve("@/lib/market-data/screener");
if (require.cache[SCREENER_PATH]) delete require.cache[SCREENER_PATH];

const { GET, POST } = await import("../../src/app/api/shareholding/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);

const LIVE_SERIES = {
  periods: ["Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "Mar 2026", "Jun 2026"],
  promoter: [50.13, 50.1, 50.07, 50.01, 50.0, 50.0, 50.48],
  fii: [19.16, 19.07, 19.21, 18.65, 19.09, 18.67, 17.19],
  dii: [19.02, 19.36, 19.72, 20.25, 20.1, 20.46, 21.1],
  publicPct: [11.52, 11.29, 10.84, 10.92, 10.64, 10.7, 11.05],
  government: [0.18, 0.17, 0.17, 0.17, 0.17, 0.17, 0.17],
  shareholdersCount: [4_714_959, 4_765_728, 4_435_756, 4_393_764, 4_206_159, 4_421_289, 4_651_863],
  pledge: [null, null, null, null, null, null, null],
} as const;

beforeEach(() => {
  state.seq = 0;
  state.rows.length = 0;
  state.companies = [{ ticker: "RELIANCE", name: "Reliance Industries Ltd" }];
  state.pageShareholding = null;
  state.pageFetchThrows = false;
});

describe("GET /api/shareholding — pure local read", () => {
  test("missing ticker → 400; unknown ticker → 404", async () => {
    expect((await GET(req("http://localhost/api/shareholding"))).status).toBe(400);
    const res = await GET(req("http://localhost/api/shareholding?ticker=NOPE"));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toContain("Unknown ticker");
  });

  test("empty store → honest note, null latest/deltas", async () => {
    const res = await GET(req("http://localhost/api/shareholding?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.history).toEqual([]);
    expect(body.latest).toBeNull();
    expect(body.deltas).toBeNull();
    expect(body.note).toContain("REFRESH");
  });

  test("stored quarters → chronological history, latest, deltas latest-vs-4-back", async () => {
    state.pageShareholding = LIVE_SERIES;
    await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    state.pageShareholding = null;
    const res = await GET(req("http://localhost/api/shareholding?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.history).toHaveLength(7);
    expect(body.history.map((h: { quarterLabel: string }) => h.quarterLabel)).toEqual([
      "Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "Mar 2026", "Jun 2026",
    ]);
    expect(body.latest.quarterLabel).toBe("Jun 2026");
    expect(body.quartersCompared).toBe(4);

    expect(body.deltas.fiiPct).toBeCloseTo(-2.02, 2);
    expect(body.deltas.diiPct).toBeCloseTo(1.38, 2);
    expect(body.deltas.promoterPct).toBeCloseTo(0.41, 2);
    expect(body.deltas.shareholdersCount).toBe(4_651_863 - 4_435_756);
  });

  test("short history (2 quarters) → delta against 1 quarter back, honestly stated", async () => {
    state.pageShareholding = { ...LIVE_SERIES, periods: ["Mar 2026", "Jun 2026"], promoter: [50, 50.48], fii: [18.67, 17.19], dii: [20.46, 21.1], publicPct: [10.7, 11.05], government: [0.17, 0.17], shareholdersCount: [4_421_289, 4_651_863], pledge: [null, null] };
    await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    const body = await (await GET(req("http://localhost/api/shareholding?ticker=RELIANCE"))).json();
    expect(body.quartersCompared).toBe(1);
    expect(body.deltas.fiiPct).toBeCloseTo(17.19 - 18.67, 2);
  });
});

describe("POST /api/shareholding — the manual refresh", () => {
  test("one page fetch → real persist → fresh state with fetch stats", async () => {
    state.pageShareholding = LIVE_SERIES;
    const res = await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fetch.ok).toBe(true);
    expect(body.fetch.quartersOnPage).toBe(7);
    expect(body.fetch.written).toBe(7);
    expect(body.latest.quarterLabel).toBe("Jun 2026");
    expect(body.latest.sourceUrl).toBe("https://www.screener.in/company/RELIANCE/");
    expect(state.rows).toHaveLength(7);
  });

  test("page serves no shareholding table → honest fetch.ok false, nothing written", async () => {
    state.pageShareholding = null;
    const res = await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fetch.ok).toBe(false);
    expect(body.fetch.reason).toContain("no shareholding table");
    expect(state.rows).toHaveLength(0);
  });

  test("page fetch failure → 502, never a throw", async () => {
    state.pageFetchThrows = true;
    const res = await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toContain("Shareholding refresh failed");
  });

  test("missing/unknown ticker → 400/404; invalid body degrades honestly", async () => {
    expect((await POST(req("http://localhost/api/shareholding", { method: "POST", body: "not json" }))).status).toBe(400);
    const res = await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "NOPE" }) }));
    expect(res.status).toBe(404);
  });

  test("identical replay → all unchanged (idempotent, no duplicate rows)", async () => {
    state.pageShareholding = LIVE_SERIES;
    await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }));
    const body = await (await POST(req("http://localhost/api/shareholding", { method: "POST", body: JSON.stringify({ ticker: "RELIANCE" }) }))).json();
    expect(body.fetch.unchanged).toBe(7);
    expect(body.fetch.written).toBe(0);
    expect(state.rows).toHaveLength(7);
  });
});
