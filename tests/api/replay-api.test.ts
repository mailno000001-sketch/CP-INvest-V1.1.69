import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FyRow {
  companyId: string;
  fiscalYear: string;
  year: number;
  revenue: number | null;
  ebit: number | null;
  pat: number | null;
  eps: number | null;
  cfo: number | null;
  equity: number | null;
  totalDebt: number | null;
  totalAssets: number | null;
  grossProfit: number | null;
  shares: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
}
interface PriceRow {
  ticker: string;
  dateKey: string;
  close: number;
}
interface CoRow {
  id: string;
  ticker: string;
  name: string;
  exchanges: string;
  sector: string;
  industry: string;
  companyType: "industrial" | "financial";
}

const fy = (companyId: string, year: number, over: Partial<FyRow> = {}): FyRow => ({
  companyId,
  fiscalYear: `FY${year}`,
  year,
  revenue: null,
  ebit: null,
  pat: null,
  eps: null,
  cfo: null,
  equity: null,
  totalDebt: null,
  totalAssets: null,
  grossProfit: null,
  shares: null,
  currentAssets: null,
  currentLiabilities: null,
  ...over,
});

function aRows(): FyRow[] {

  const base: [number, number, number, number, number, number, number, number, number, number, number, number, number][] = [
    [2018, 500, 90, 50, 5, 70, 400, 150, 500, 150, 10, 250, 170],
    [2019, 600, 105, 60, 5, 80, 450, 160, 600, 180, 10, 260, 175],
    [2020, 700, 125, 70, 6, 90, 500, 170, 660, 210, 10, 270, 180],
    [2021, 820, 150, 80, 7, 100, 560, 175, 740, 250, 10, 280, 185],
    [2022, 1000, 170, 90, 8, 110, 640, 200, 900, 300, 10, 300, 200],
    [2023, 1100, 190, 100, 10, 120, 700, 180, 950, 340, 10, 340, 210],
  ];
  const out = base.map(([year, revenue, ebit, pat, eps, cfo, equity, totalDebt, totalAssets, grossProfit, shares, currentAssets, currentLiabilities]) =>
    fy("CA", year, { revenue, ebit, pat, eps, cfo, equity, totalDebt, totalAssets, grossProfit, shares, currentAssets, currentLiabilities }),
  );

  out.push(
    fy("CA", 2024, { revenue: 500, ebit: -40, pat: -50, eps: 2, cfo: -20, equity: 700, totalDebt: 300, totalAssets: 940, grossProfit: 100, shares: 12, currentAssets: 250, currentLiabilities: 300 }),
    fy("CA", 2025, { revenue: 1200, pat: 120, eps: 12, cfo: 140, equity: 720, totalDebt: 280, totalAssets: 1000, grossProfit: 360, shares: 12 }),
    fy("CA", 2026, { revenue: 1400, pat: 140, eps: 14, cfo: 160, equity: 760, totalDebt: 260, totalAssets: 1050, grossProfit: 420, shares: 12 }),
  );
  return out;
}

let fyRows: FyRow[] = [];
const companyRows: CoRow[] = [
  { id: "CA", ticker: "AAA", name: "Compounder A Ltd", exchanges: "NSE,BSE", sector: "Consumer", industry: "Paints", companyType: "industrial" },
  { id: "CB", ticker: "BBB", name: "Bank B Ltd", exchanges: "NSE,BSE", sector: "Financials", industry: "Banks", companyType: "financial" },
  { id: "CC", ticker: "CCC", name: "One-Year C Ltd", exchanges: "NSE", sector: "Consumer", industry: "Foods", companyType: "industrial" },
  { id: "CD", ticker: "DDD", name: "No-History D Ltd", exchanges: "NSE", sector: "Tech", industry: "IT", companyType: "industrial" },
];
const priceRows: PriceRow[] = [
  { ticker: "AAA", dateKey: "2021-10-04", close: 100 },
  { ticker: "AAA", dateKey: "2023-03-31", close: 200 },
  { ticker: "AAA", dateKey: "2023-04-05", close: 220 },
  { ticker: "AAA", dateKey: "2024-03-31", close: 400 },
  { ticker: "AAA", dateKey: "2026-03-31", close: 500 },
  { ticker: "AAA", dateKey: "2026-10-04", close: 510 },
  { ticker: "BBB", dateKey: "2024-01-01", close: 900 },
  { ticker: "CCC", dateKey: "2022-06-01", close: 50 },
  { ticker: "DDD", dateKey: "2023-03-31", close: 10 },
];

const db = {
  stockPricePoint: {
    findFirst: async ({ orderBy }: { orderBy: { dateKey: "asc" | "desc" } }) => {
      const sorted = [...priceRows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return orderBy.dateKey === "asc" ? (sorted[0] ?? null) : (sorted[sorted.length - 1] ?? null);
    },
    findMany: async ({ where }: { where: { dateKey: { lte: string } } }) =>
      priceRows
        .filter((p) => p.dateKey <= where.dateKey.lte)
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0)),
  },

  $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
    if (!/^\s*SELECT ticker, close, MAX\(dateKey\) FROM StockPricePoint WHERE dateKey <= \? GROUP BY ticker\s*$/.test(sql)) {
      throw new Error(`replay-api fake: unmocked raw query: ${sql.slice(0, 80)}`);
    }
    const bound = String(params[0]);
    const best = new Map<string, { dateKey: string; close: number }>();
    for (const p of priceRows) {
      if (p.dateKey > bound) continue;
      const cur = best.get(p.ticker);
      if (cur == null || p.dateKey > cur.dateKey) best.set(p.ticker, { dateKey: p.dateKey, close: p.close });
    }
    return [...best.entries()].map(([ticker, r]) => ({ ticker, close: r.close }));
  },
  financialYear: {
    findMany: async (args: Record<string, unknown>) => {
      if (Array.isArray(args.distinct)) {
        return [...new Set(fyRows.map((r) => r.year))].sort((a, b) => a - b).map((year) => ({ year }));
      }
      const lte = (args.where as { year?: { lte?: number } } | undefined)?.year?.lte;
      return fyRows.filter((r) => lte == null || r.year <= lte).sort((a, b) => a.year - b.year);
    },
  },
  company: {
    findMany: async () => companyRows,
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/replay/route");
const { GET } = (await import(ROUTE_PATH + "?iso=replay-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

beforeEach(() => {
  fyRows = [
    ...aRows(),

    fy("CB", 2022, { revenue: 1000, pat: 150, eps: 15, cfo: 180, equity: 1000, totalDebt: 900, totalAssets: 2000, shares: 10 }),
    fy("CB", 2023, { revenue: 1200, pat: 200, eps: 20, cfo: 260, equity: 1100, totalDebt: 950, totalAssets: 2100, shares: 10 }),

    fy("CC", 2022, { revenue: 100, pat: 10, eps: 5, cfo: 15, equity: 50, totalDebt: 20, totalAssets: 100, shares: 5, currentAssets: 30, currentLiabilities: 20, grossProfit: 40 }),

  ];
});

describe("GET /api/replay — the assessable FY range", () => {
  test("no ?fy → availableFys from price coverage ∩ FY years (2021-10-04 → 2026-10-04)", async () => {
    const body = await json(await GET(req("http://localhost/api/replay")));
    expect(body.availableFys).toEqual([2022, 2023, 2024, 2025, 2026]);
    expect(body.priceCoverage).toEqual({ from: "2021-10-04", to: "2026-10-04" });
    expect(body.note).toContain("nothing is fetched");
    expect(body.universeNote).toContain("survivorship");
  });

  test("invalid fy → honest 400; a non-replayable year lists the available FYs", async () => {
    const bad = await GET(req("http://localhost/api/replay?fy=abc"));
    expect(bad.status).toBe(400);
    expect((await json(bad)).error).toContain("Invalid fy");
    const early = await GET(req("http://localhost/api/replay?fy=2021"));
    expect(early.status).toBe(400);
    const body = await json(early);
    expect(body.error).toContain("not replayable");
    expect(body.availableFys).toEqual([2022, 2023, 2024, 2025, 2026]);
  });
});

describe("GET /api/replay?fy=2023 — point-in-time slicing + scoring", () => {
  test("company A (FYs 2018–2026) is scored on ≤2023 rows ONLY — the FY2024 disaster never leaks", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2023")));
    expect(body.fy).toBe(2023);
    expect(body.fyEndDate).toBe("2023-03-31");
    expect(body.companiesScored).toBe(3);
    const a = body.notable.find((n: { ticker: string }) => n.ticker === "AAA");

    expect(a.saurabhMukherjeaStatus).toBe("FAIL");
    expect(body.saurabhMukherjea).toEqual({ pass: 0, nearPass: 0, fail: 1, insufficient: 2 });
  });

  test("price at FY-end = the LAST stored close ≤ Mar 31 (a close 5 days later is never used)", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2023")));
    const a = body.notable.find((n: { ticker: string }) => n.ticker === "AAA");
    expect(a.priceAtFyEnd).toBe(200);
    expect(body.companiesWithPrice).toBe(2);
  });

  test("P/E at FY-end = price ÷ the TARGET FY's own EPS (20.0× with eps 10 — never FY2024's eps 2)", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2023")));
    const a = body.notable.find((n: { ticker: string }) => n.ticker === "AAA");
    expect(a.peAtFyEnd).toBe(20);
  });

  test("a null-price company is still scored and listed WITHOUT a price (never dropped)", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2023")));
    const b = body.notable.find((n: { ticker: string }) => n.ticker === "BBB");
    expect(b).toBeDefined();
    expect(b.priceAtFyEnd).toBeNull();
    expect(b.peAtFyEnd).toBeNull();
  });

  test("notable is the top-20 by the Saurabh Mukherjea verdict (then ticker) with the survivorship note", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2023")));

    expect(body.notable.map((n: { ticker: string }) => n.ticker)).toEqual(["AAA", "BBB", "CCC"]);
    expect(body.notable.map((n: { saurabhMukherjeaStatus: string }) => n.saurabhMukherjeaStatus)).toEqual(["FAIL", "INSUFFICIENT DATA", "INSUFFICIENT DATA"]);
    expect(body.universeNote).toContain("survivorship");
    expect(body.universeNote).toContain("delisted before today are absent");
    expect(body.note).toContain("sliced to years ≤ 2023");
  });
});

describe("GET /api/replay?fy=2024 — the same company one year later (the leak probe)", () => {
  test("A's FY2024 loss row IS in scope now and P/E uses the FY2024 EPS", async () => {
    const body = await json(await GET(req("http://localhost/api/replay?fy=2024")));
    const a = body.notable.find((n: { ticker: string }) => n.ticker === "AAA");
    expect(a.priceAtFyEnd).toBe(400);
    expect(a.peAtFyEnd).toBe(200);

    const b = body.notable.find((n: { ticker: string }) => n.ticker === "BBB");
    expect(b.priceAtFyEnd).toBe(900);
    expect(b.peAtFyEnd).toBeNull();
    expect(body.companiesWithPrice).toBe(3);
  });
});
