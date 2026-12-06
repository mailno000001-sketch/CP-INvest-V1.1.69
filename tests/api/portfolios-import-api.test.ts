import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeHolding {
  id: string;
  portfolioId: string;
  companyId: string;
  allocationPct: number;
  purchasePrice: number;
  purchaseDate: string | null;
  quantity: number | null;
  thesis: string;
  createdAt: Date;
}
interface FakePortfolio {
  id: string;
  name: string;
  type: string;
  note: string | null;
  createdAt: Date;
}

const state: {
  seq: number;
  portfolios: FakePortfolio[];
  holdings: FakeHolding[];
  companies: Array<{ id: string; ticker: string; name: string; marketCapCr: number | null }>;
} = { seq: 0, portfolios: [], holdings: [], companies: [] };

const db = {
  portfolio: {
    findFirst: async ({ where }: { where: { name: string } }) =>
      state.portfolios.find((p) => p.name === where.name) ?? null,
    create: async ({ data }: { data: Omit<FakePortfolio, "id" | "createdAt"> }) => {
      const p: FakePortfolio = { id: `pf-${++state.seq}`, createdAt: new Date(), ...data };
      state.portfolios.push(p);
      return p;
    },
  },
  holding: {
    findFirst: async ({ where }: { where: { portfolioId: string; companyId: string } }) =>
      state.holdings.find((h) => h.portfolioId === where.portfolioId && h.companyId === where.companyId) ?? null,
    create: async ({ data }: { data: Omit<FakeHolding, "id" | "createdAt"> }) => {
      const h: FakeHolding = { id: `hl-${++state.seq}`, createdAt: new Date(), ...data };
      state.holdings.push(h);
      return h;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const h = state.holdings.find((x) => x.id === where.id);
      if (!h) throw new Error("holding not found");
      Object.assign(h, data);
      return h;
    },
    findMany: async ({ where }: { where: { portfolioId: string } }) =>
      state.holdings.filter((h) => h.portfolioId === where.portfolioId),

    deleteMany: async ({ where }: { where: { portfolioId: string; company?: { ticker: { notIn: string[] } } } }) => {
      const before = state.holdings.length;
      const keepTickers = new Set(where.company?.ticker?.notIn ?? []);
      state.holdings = state.holdings.filter((h) => {
        if (h.portfolioId !== where.portfolioId) return true;
        const c = state.companies.find((x) => x.id === h.companyId);
        return keepTickers.has(c?.ticker ?? "");
      });
      return { count: before - state.holdings.length };
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
    findMany: async (_args?: { select?: Record<string, boolean> }) => state.companies,
  },
};

;(db as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};
mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));
const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async () => null,
  getScreenerRows: async () => [],
  invalidateCache: () => undefined,
}));

const { POST } = await import("../../src/app/api/portfolios/import/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

beforeEach(() => {
  state.seq = 0;
  state.portfolios = [];
  state.holdings = [];
  state.companies = [
    { id: "c-1", ticker: "RELIANCE", name: "Reliance Industries Limited", marketCapCr: 1772077 },
    { id: "c-2", ticker: "TCS", name: "Tata Consultancy Services Limited", marketCapCr: 821305 },
    { id: "c-4", ticker: "INFY", name: "Infosys Limited", marketCapCr: 440470 },
  ];
});

const ZERODHA_CSV = `Symbol,ISIN,Quantity,Avg. cost,LTP
RELIANCE,INE002A01018,10,1298.60,1410.20`;

const DHAN_CSV = `Holdings as on 26-Sep-2026 10:30:00,,,,,,,,
Trading Symbol,Stock,ISIN,Qty,Avg. Cost
TCS,Tata Consultancy Services Limited,INE467A01024,5,3900.10
GHOSTTICKER,Ghost Industries,INE123A01099,5,9.50`;

const GROWW_CSV = `Stock,Quantity,Average Price,Invested Amount,Current Value,P&L
Reliance Industries,10,1298.60,12986.00,14102.00,1116.00`;

const URL_ = "http://localhost/api/portfolios/import";

describe("POST /api/portfolios/import — broker parameter", () => {
  test("raw-text post with no broker defaults to AUTO detection (Zerodha sample)", async () => {
    const res = await POST(req(URL_, { method: "POST", body: ZERODHA_CSV }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.detectedBroker).toBe("zerodha");
    expect(d.added).toBe(1);
    expect(d.updated).toBe(0);
    expect(d.skipped).toBe(0);
    expect(d.rowsRead).toBe(1);
    expect(d.tickers).toEqual(["RELIANCE"]);
    expect(Array.isArray(d.skippedRows)).toBe(true);
    expect(typeof d.portfolioId).toBe("string");
    expect(state.portfolios[0]!.name).toBe("Imported (Zerodha)");
  });

  test("multipart 'csv' string field + 'broker' field (Dhan, detected from the header)", async () => {
    const form = new FormData();
    form.append("broker", "auto");
    form.append("csv", DHAN_CSV);
    const res = await POST(req(URL_, { method: "POST", body: form }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.detectedBroker).toBe("dhan");
    expect(d.added).toBe(1);
    expect(d.skipped).toBe(1);
    expect(d.rowsRead).toBe(2);
    expect(d.skippedRows[0].reason).toContain("not in the research universe");
    expect(state.portfolios[0]!.name).toBe("Imported (Dhan)");
  });

  test("multipart FILE field with an explicit broker (Groww, no detection needed)", async () => {
    const form = new FormData();
    form.append("broker", "groww");
    form.append("file", new File([GROWW_CSV], "groww-holdings.csv", { type: "text/csv" }));
    const res = await POST(req(URL_, { method: "POST", body: form }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.detectedBroker).toBe("groww");
    expect(d.added).toBe(1);
    expect(state.portfolios[0]!.name).toBe("Imported (Groww)");
  });

  test("JSON body { csv, broker } is accepted", async () => {
    const res = await POST(
      req(URL_, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: DHAN_CSV, broker: "dhan" }),
      }),
    );
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.detectedBroker).toBe("dhan");
    expect(d.added).toBe(1);
  });

  test("raw-text post reads the broker from the ?broker= query parameter", async () => {
    const res = await POST(req(`${URL_}?broker=groww`, { method: "POST", body: GROWW_CSV }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.detectedBroker).toBe("groww");
  });
});

describe("POST /api/portfolios/import — honest rejections", () => {
  test("an invalid broker value → 400 listing the legal values", async () => {
    const form = new FormData();
    form.append("broker", "upstox");
    form.append("csv", ZERODHA_CSV);
    const res = await POST(req(URL_, { method: "POST", body: form }));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("broker must be one of");
    expect(d.error).toContain("zerodha");
    expect(d.error).toContain("dhan");
    expect(d.error).toContain("groww");
    expect(d.error).toContain("auto");
  });

  test("empty upload → 400", async () => {
    const res = await POST(req(URL_, { method: "POST", body: "   " }));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("Empty upload");
  });

  test("unknown CSV format in auto mode → 400 with the honest parse message", async () => {
    const res = await POST(req(URL_, { method: "POST", body: "hello world\nnot a csv" }));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("unrecognized holdings CSV");
  });

  test("uploads above the 1 MB cap → 413", async () => {
    const big = "Symbol,Quantity,Avg. cost\n" + "x".repeat(1_048_577);
    const res = await POST(req(URL_, { method: "POST", body: big }));
    expect(res.status).toBe(413);

    expect((await json(res)).error).toContain("1000000-byte cap");
  });
});

void mock;
