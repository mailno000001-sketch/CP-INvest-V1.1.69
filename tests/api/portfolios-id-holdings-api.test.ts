import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let addResult: { id: string } = { id: "" };
let addCalls: Array<{ portfolioId: string; input: Record<string, unknown> }> = [];
let addThrows: Error | null = null;

const realPortfolioService = await import("../../src/lib/portfolio-service");
const realPortfolioServiceSnapshot = { ...realPortfolioService };
const portfolioService = () => ({
  ...realPortfolioService,
  addHolding: async (portfolioId: string, input: Record<string, unknown>) => {
    addCalls.push({ portfolioId, input });
    if (addThrows) throw addThrows;
    return { ...addResult };
  },
});

mock.module("@/lib/portfolio-service", portfolioService);
mock.module(require.resolve("@/lib/portfolio-service"), portfolioService);

const { POST } = await import("../../src/app/api/portfolios/[id]/holdings/route");
afterAll(() => {
  mock.module("@/lib/portfolio-service", () => ({ ...realPortfolioServiceSnapshot }));
  mock.module(require.resolve("@/lib/portfolio-service"), () => ({ ...realPortfolioServiceSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const post = (body: unknown): Request =>
  new Request("http://localhost/api/portfolios/p1/holdings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const validBody = {
  companyId: "company-1",
  allocationPct: 25,
  purchasePrice: 120.5,
  purchaseDate: "2026-01-15",
  quantity: 10,
  thesis: "A durable compounder with a clean balance sheet and honest management.",
};

beforeEach(() => {
  addResult = { id: "holding-7" };
  addCalls = [];
  addThrows = null;
});

describe("POST /api/portfolios/[id]/holdings — the thesis-first holding gate", () => {
  test("valid input → 201 with the created holding id", async () => {
    const res = await POST(post(validBody), ctx("p1"));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe("holding-7");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0].portfolioId).toBe("p1");
    expect(addCalls[0].input).toEqual(validBody);
  });

  test("missing companyId → 400, service never called", async () => {
    const res = await POST(post({ ...validBody, companyId: "" }), ctx("p1"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("companyId required");
    expect(addCalls).toHaveLength(0);
  });

  test("non-positive allocationPct → 400", async () => {
    const res = await POST(post({ ...validBody, allocationPct: 0 }), ctx("p1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("allocationPct must be a positive number");
  });

  test("non-positive purchasePrice → 400", async () => {
    const res = await POST(post({ ...validBody, purchasePrice: -5 }), ctx("p1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("purchasePrice must be a positive number");
  });

  test("short thesis → the no-thesis-no-holding 400", async () => {
    const res = await POST(post({ ...validBody, thesis: "too short" }), ctx("p1"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain("Write the investment thesis first");
    expect(body.error).toContain("no thesis, no holding");
    expect(addCalls).toHaveLength(0);
  });

  test("unknown company/portfolio → honest 404", async () => {
    addThrows = new Error("Company not found");
    const res = await POST(post(validBody), ctx("p1"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("Company not found");
  });

  test("field validation messages from the service → 400", async () => {
    addThrows = new Error("Quantity must be positive when provided");
    const res = await POST(post(validBody), ctx("p1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Quantity must be positive when provided");
  });

  test("unexpected service failure → honest 500", async () => {
    addThrows = new Error("db exploded");
    const res = await POST(post(validBody), ctx("p1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Failed to add holding");
  });
});

