import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { type Row } from "../helpers/fake-prisma-table";

const PORTFOLIO_TYPES = ["coffee-can", "quality", "value", "custom"];

let portfolioFixture: Record<string, unknown> | null = null;
let getPortfolioCalls: string[] = [];
let updateWrites: Array<{ id: string; data: Record<string, unknown> }> = [];
let deleted: string[] = [];
let prismaError: { code?: string } | null = null;

const db = {
  portfolio: {
    update: async (q: { where: Row; data: Record<string, unknown> }) => {
      if (prismaError) throw Object.assign(new Error("record not found"), prismaError);
      updateWrites.push({ id: String(q.where.id), data: { ...q.data } });
      return { id: String(q.where.id) };
    },
    delete: async (q: { where: Row }) => {
      if (prismaError) throw Object.assign(new Error("record not found"), prismaError);
      deleted.push(String(q.where.id));
      return { id: String(q.where.id) };
    },
  },
};

const realPortfolioService = await import("../../src/lib/portfolio-service");
const realPortfolioServiceSnapshot = { ...realPortfolioService };
const portfolioService = () => ({
  ...realPortfolioService,
  PORTFOLIO_TYPES,
  getPortfolio: async (id: string) => {
    getPortfolioCalls.push(id);
    return portfolioFixture ? { ...portfolioFixture } : null;
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/portfolio-service", portfolioService);
mock.module(require.resolve("@/lib/portfolio-service"), portfolioService);

const { GET, PATCH, DELETE } = await import("../../src/app/api/portfolios/[id]/route");
afterAll(() => {
  mock.module("@/lib/portfolio-service", () => ({ ...realPortfolioServiceSnapshot }));
  mock.module(require.resolve("@/lib/portfolio-service"), () => ({ ...realPortfolioServiceSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const req = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/portfolios/p1", {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  portfolioFixture = { id: "p1", name: "Core", type: "coffee-can", holdings: [] };
  getPortfolioCalls = [];
  updateWrites = [];
  deleted = [];
  prismaError = null;
});

describe("GET /api/portfolios/[id]", () => {
  test("known portfolio → relayed verbatim", async () => {
    const res = await GET(req("GET"), ctx("p1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(portfolioFixture as Record<string, unknown>);
    expect(getPortfolioCalls).toEqual(["p1"]);
  });

  test("unknown portfolio → honest 404", async () => {
    portfolioFixture = null;
    const res = await GET(req("GET"), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Portfolio not found");
  });
});

describe("PATCH /api/portfolios/[id]", () => {
  test("name trimmed, type validated, note capped at 500", async () => {
    const res = await PATCH(req("PATCH", { name: "  Core Book  ", type: "value", note: "x".repeat(600) }), ctx("p1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe("p1");
    expect(updateWrites).toEqual([{ id: "p1", data: { name: "Core Book", type: "value", note: "x".repeat(500) } }]);
  });

  test("invalid type ignored → only the legal fields land", async () => {
    await PATCH(req("PATCH", { name: "New", type: "leverage" }), ctx("p1"));
    expect(updateWrites).toEqual([{ id: "p1", data: { name: "New" } }]);
  });

  test("nothing recognizable → 400", async () => {
    const res = await PATCH(req("PATCH", { type: "leverage", junk: 1 }), ctx("p1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Nothing to update");
  });

  test("prisma P2025 → honest 404", async () => {
    prismaError = { code: "P2025" };
    const res = await PATCH(req("PATCH", { name: "New" }), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("Portfolio not found");
  });
});

describe("DELETE /api/portfolios/[id] — the confirm-word gate", () => {
  test("missing/incorrect confirm word → 400, nothing deleted", async () => {
    const res = await DELETE(req("DELETE", { confirm: "delete" }), ctx("p1"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain('send {"confirm":"DELETE"}');
    expect(deleted).toHaveLength(0);
  });

  test("correct confirm word → { ok: true } and the row removed", async () => {
    const res = await DELETE(req("DELETE", { confirm: "DELETE" }), ctx("p1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(deleted).toEqual(["p1"]);
  });

  test("unknown portfolio → 404 via P2025", async () => {
    prismaError = { code: "P2025" };
    const res = await DELETE(req("DELETE", { confirm: "DELETE" }), ctx("ghost"));
    expect(res.status).toBe(404);
  });
});

