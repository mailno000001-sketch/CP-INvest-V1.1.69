import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FyRow {
  companyId: string;
  fiscalYear: string;
  year: number;
  revenue: number | null;
  eps: number | null;
  histPe: number | null;
}
interface DivRow {
  ticker: string;
  exDateKey: string;
  amount: number;
}

const DAY_MS = 86_400_000;
const istToday = (offsetDays = 0): string => new Date(Date.now() + 5.5 * 3600_000 - offsetDays * DAY_MS).toISOString().slice(0, 10);

let companyRow: { id: string; ticker: string; name: string; price: number | null } | null = null;
let fyRows: FyRow[] = [];
let divRows: DivRow[] = [];

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRow && companyRow.ticker === where.ticker ? companyRow : null,
  },
  financialYear: {
    findMany: async ({ where }: { where: { companyId: string } }) =>
      fyRows.filter((f) => f.companyId === where.companyId).sort((a, b) => a.year - b.year),
  },
  dividendEvent: {
    findMany: async ({ where }: { where: { ticker: string; exDateKey: { gte: string } } }) =>
      divRows.filter((d) => d.ticker === where.ticker && d.exDateKey >= where.exDateKey.gte),
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/compounder-lab/route");
const { GET } = (await import(ROUTE_PATH + "?iso=compounder-lab-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

function sixGoodYears(): FyRow[] {
  const out: FyRow[] = [];
  let rev = 100;
  let eps = 10;
  for (let y = 2020; y <= 2025; y++) {
    out.push({ companyId: "C1", fiscalYear: `FY${y}`, year: y, revenue: Math.round(rev * 100) / 100, eps: Math.round(eps * 100) / 100, histPe: null });
    rev *= 1.2;
    eps *= 1.1;
  }
  return out;
}

beforeEach(() => {
  companyRow = { id: "C1", ticker: "TESTCO", name: "Test Compounder Ltd", price: 550 };
  fyRows = sixGoodYears();
  divRows = [];
});

describe("GET /api/compounder-lab — parameter & lookup honesty", () => {
  test("missing ?ticker → 400", async () => {
    const res = await GET(req("http://localhost/api/compounder-lab"));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toContain("Missing");
  });

  test("unknown ticker → honest 404 (never a fabricated fill)", async () => {
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=NOPE"));
    expect(res.status).toBe(404);
    const body = await json(res);
    expect(body.error).toContain("Unknown ticker: NOPE");
    expect(body.error).toContain("stored locally");
  });
});

describe("GET /api/compounder-lab — anchor assembly", () => {
  test("happy path: revenue-CAGR growth, current-P/E terminal, 12m dividend yield", async () => {
    divRows = [
      { ticker: "TESTCO", exDateKey: istToday(60), amount: 12.5 },
      { ticker: "TESTCO", exDateKey: istToday(200), amount: 12.5 },
    ];
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=testco"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ticker).toBe("TESTCO");
    expect(body.companyName).toBe("Test Compounder Ltd");

    expect(body.inputs.epsCagrPct).toBe(20);
    expect(body.anchors.some((a: string) => a.includes("the 5-year revenue CAGR") && a.includes("20.0%/yr"))).toBe(true);

    expect(body.inputs.terminalPe).toBeCloseTo(Math.round((550 / 16.11) * 10) / 10, 5);
    expect(body.anchors.some((a: string) => a.includes("current price ÷ latest EPS"))).toBe(true);

    expect(body.inputs.dividendYieldPct).toBeCloseTo(4.5, 5);
    expect(body.anchors.some((a: string) => a.includes("dividend yield 4.5%"))).toBe(true);

    expect(body.inputs.investmentAmount).toBe(100000);
    expect(body.inputs.holdingYears).toBe(10);

    expect(body.context.fiscalYearsStored).toBe(6);
    expect(body.context.latestFiscalYear).toBe("FY2025");
    expect(body.context.note).toContain("nothing was fetched");
  });

  test("no dividend history → input 0% with the honest missing note", async () => {
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=TESTCO"));
    const body = await json(res);
    expect(body.inputs.dividendYieldPct).toBe(0);
    expect(body.missing.some((m: string) => m.includes("dividend yield"))).toBe(true);
  });

  test("no EPS → current P/E null → terminal P/E falls back to the 5y median histPe", async () => {
    fyRows = fyRows.map((f) => ({ ...f, eps: null }));

    fyRows[3].histPe = 20;
    fyRows[4].histPe = 30;
    fyRows[5].histPe = 40;
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=TESTCO"));
    const body = await json(res);
    expect(body.context.currentPe).toBeNull();
    expect(body.inputs.terminalPe).toBe(30);
    expect(body.anchors.some((a: string) => a.includes("5-year median historical P/E"))).toBe(true);
  });

  test("thin fundamentals (1 FY row) → growth honestly missing, documented default kept", async () => {
    fyRows = [{ companyId: "C1", fiscalYear: "FY2025", year: 2025, revenue: 500, eps: 20, histPe: null }];
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=TESTCO"));
    const body = await json(res);
    expect(body.inputs.epsCagrPct).toBe(12);
    expect(body.missing.some((m: string) => m.includes("growth anchor"))).toBe(true);

    expect(body.inputs.terminalPe).toBeCloseTo(27.5, 5);
  });

  test("no price at all → both P/E anchors gone, terminal P/E keeps the default and says so", async () => {
    companyRow = { id: "C1", ticker: "TESTCO", name: "Test Compounder Ltd", price: null };
    const res = await GET(req("http://localhost/api/compounder-lab?ticker=TESTCO"));
    const body = await json(res);
    expect(body.inputs.terminalPe).toBe(25);
    expect(body.missing.some((m: string) => m.includes("terminal P/E"))).toBe(true);
  });
});
