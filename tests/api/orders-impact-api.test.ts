import { beforeEach, describe, expect, mock, test } from "bun:test";

const NOW_MS = Date.UTC(2026, 2, 30);

const financials = [
  { id: "fy1", companyId: "c1", fiscalYear: "FY2022", year: 2022, revenue: 900, pat: 70, ebitda: 135, ebit: 112, interestExpense: 10, equity: 530, totalDebt: 210, receivables: 160, shares: 10 },
  { id: "fy2", companyId: "c1", fiscalYear: "FY2023", year: 2023, revenue: 1000, pat: 80, ebitda: 150, ebit: 125, interestExpense: 10, equity: 560, totalDebt: 220, receivables: 170, shares: 10 },
  { id: "fy3", companyId: "c1", fiscalYear: "FY2024", year: 2024, revenue: 1100, pat: 90, ebitda: 165, ebit: 137, interestExpense: 10, equity: 590, totalDebt: 230, receivables: 180, shares: 10 },
];

const companyRow = {
  id: "c1",
  ticker: "KPIT",
  name: "KPIT Technologies",
  exchanges: "NSE,BSE",
  sector: "IT",
  industry: "Software",
  companyType: "industrial",
  description: "Automotive software engineering.",
  financials,
};

const liveRow = { ticker: "KPIT", name: "KPIT Technologies", sector: "IT", exchange: "NSE", price: 1400, marketCapCr: 38000 };

type WinFixture = {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  occurredAt: Date;
  valueCr: number | null;
  clientName: string | null;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  valueToMcapPct: number | null;
  executionMonths: number | null;
  dueDateKey: string | null;
};

let win: WinFixture;
let findUniqueThrows = false;

const wins = () => [win];

const companyWins = () => [
  { clientName: "Bosch", valueCr: 500 },
  { clientName: "Indian Railways", valueCr: 300 },
  { clientName: "Bosch", valueCr: 200 },
  { clientName: null, valueCr: 100 },
];

const db = {
  orderWin: {
    findUnique: async ({ where }: { where: { id: string } }) => {
      if (findUniqueThrows) throw new Error("db exploded: SELECT * FROM order_win");
      return wins().find((w) => w.id === where.id) ?? null;
    },
    findMany: async () => (win.ticker ? companyWins() : []),
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      where.ticker === companyRow.ticker ? { ...companyRow, financials: [...financials] } : null,
  },
  liveStock: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      where.ticker === liveRow.ticker ? { ...liveRow } : null,
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const { GET: impactGET } = await import("../../src/app/api/orders/impact/route");

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

beforeEach(() => {
  findUniqueThrows = false;
  win = {
    id: "ow-1",
    ticker: "KPIT",
    companyName: "KPIT Technologies",
    dateKey: "2026-03-28",
    occurredAt: new Date(NOW_MS - 2 * 86_400_000),
    valueCr: 500,
    clientName: "Bosch",
    title: "KPIT Technologies bags ₹500 crore order from Bosch",
    snippet: "to be completed in 12 months",
    url: "https://example.com/kpit",
    source: "z-ai web search (example.com)",
    sector: "IT",
    marketCapCr: 42000,
    valueToMcapPct: 1.19,
    executionMonths: 12,
    dueDateKey: "2027-03-25",
  };
});

describe("GET /api/orders/impact", () => {
  test("missing ?id → 400", async () => {
    const res = await impactGET(req("http://localhost/api/orders/impact"));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("Missing");
  });

  test("unknown id → 404", async () => {
    const res = await impactGET(req("http://localhost/api/orders/impact?id=nope"));
    expect(res.status).toBe(404);
  });

  test("full dossier for a resolved company with filed fundamentals", async () => {
    const res = await impactGET(req("http://localhost/api/orders/impact?id=ow-1"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.order.title).toContain("₹500 crore");
    expect(d.company.name).toBe("KPIT Technologies");
    expect(d.company.hasFundamentals).toBe(true);

    const imp = d.impact;
    expect(imp.companyName).toBe("KPIT Technologies");

    expect(imp.timeline.receivedOn).toBe("2026-03-28");
    expect(imp.timeline.monthsTotal).toBe(12);
    expect(imp.timeline.dueOn).toBe("2027-03-28");

    expect(imp.before.revenueLatestCr).toBe(1100);
    expect(imp.before.latestFiscalYear).toBe("FY2024");
    expect(imp.before.netMarginPct).toBeCloseTo(8.2, 1);

    expect(imp.size.orderToMcapPct).toBeCloseTo(1.3, 1);
    expect(imp.size.orderToRevenuePct).toBeCloseTo(45.5, 1);
    expect(imp.size.significance).toBe("VERY SIGNIFICANT");

    expect(imp.impact.annualRevenueFromOrderCr).toBe(500);
    expect(imp.impact.annualRevenueUpliftPct).toBeCloseTo(45.5, 1);

    expect(imp.growth.scenarios.map((s: { name: string }) => s.name)).toEqual(["BEAR", "BASE", "BULL"]);

    expect(d.live.price).toBe(1400);
    expect(d.live.marketCapCr).toBe(38000);

    expect(d.concentration.topClients[0]).toMatchObject({ name: "Bosch", share: 70 });
    expect(d.concentration.topClients.map((c: { name: string }) => c.name)).toEqual(["Bosch", "Indian Railways"]);
    expect(d.concentration.hhi).toBe(4900 + 900);
    expect(d.concentration.note).toContain("3 of 4");

    expect(d.order.completedAt).toBeNull();
    expect(d.order.completionNote).toBeNull();
  });

  test("unresolved company → honest nulls, no fabrication", async () => {
    win = { ...win, ticker: null, marketCapCr: null };
    const res = await impactGET(req("http://localhost/api/orders/impact?id=ow-1"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.company).toBeNull();
    expect(d.impact.before).toBeNull();
    expect(d.impact.size.orderToMcapPct).toBeNull();
    expect(d.impact.size.orderToRevenuePct).toBeNull();
    expect(d.impact.size.significance).toBe("DATA UNAVAILABLE");
    expect(d.impact.growth.scenarios).toHaveLength(0);
    expect(d.impact.honestyNotes.some((h: string) => h.includes("not on file"))).toBe(true);

    expect(d.concentration).toBeUndefined();
  });

  test("undisclosed order value → impact honestly unavailable", async () => {
    win = { ...win, valueCr: null };
    const res = await impactGET(req("http://localhost/api/orders/impact?id=ow-1"));
    const d = await json(res);
    expect(d.impact.size.orderValueCr).toBeNull();
    expect(d.impact.impact.annualRevenueUpliftPct).toBeNull();
    expect(d.impact.impact.note).toContain("undisclosed");
  });

  test("undisclosed execution period → timeline PERIOD UNDISCLOSED", async () => {
    win = { ...win, executionMonths: null, dueDateKey: null };
    const res = await impactGET(req("http://localhost/api/orders/impact?id=ow-1"));
    const d = await json(res);
    expect(d.impact.timeline.status).toBe("PERIOD UNDISCLOSED");
    expect(d.impact.timeline.dueOn).toBeNull();
  });

  test("db failure → honest 500 with generic copy (no internals leaked)", async () => {
    findUniqueThrows = true;
    const res = await impactGET(req("http://localhost/api/orders/impact?id=ow-1"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Order impact analysis failed");
    expect(JSON.stringify(d)).not.toContain("SELECT");
  });
});
