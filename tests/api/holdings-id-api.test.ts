import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { type Row } from "../helpers/fake-prisma-table";

const holdings: Row[] = [
  { id: "h-1", archivedAt: null },
  { id: "h-2", archivedAt: new Date("2026-10-01T00:00:00Z") },
];

let updatedFixture: { id: string } = { id: "" };
let updateCalls: Array<{ id: string; patch: Record<string, unknown> }> = [];
let updateThrows: Error | null = null;
let archiveWrites: Row[] = [];

const db = {
  holding: {
    findUnique: async (q: { where: Row }) => {
      const hit = holdings.find((h) => h.id === q.where.id);
      return hit ? { ...hit } : null;
    },
    update: async (q: { where: Row; data: Row }) => {
      archiveWrites.push({ id: String(q.where.id), ...q.data });
      return { id: String(q.where.id) };
    },
  },
};

const realPortfolioService = await import("../../src/lib/portfolio-service");
const realPortfolioServiceSnapshot = { ...realPortfolioService };
const portfolioService = () => ({
  ...realPortfolioService,
  updateHolding: async (id: string, patch: Record<string, unknown>) => {
    updateCalls.push({ id, patch });
    if (updateThrows) throw updateThrows;
    return { ...updatedFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/portfolio-service", portfolioService);
mock.module(require.resolve("@/lib/portfolio-service"), portfolioService);

const { PATCH, DELETE } = await import("../../src/app/api/holdings/[id]/route");
afterAll(() => {
  mock.module("@/lib/portfolio-service", () => ({ ...realPortfolioServiceSnapshot }));
  mock.module(require.resolve("@/lib/portfolio-service"), () => ({ ...realPortfolioServiceSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const patch = (body: unknown): Request =>
  new Request("http://localhost/api/holdings/h-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  updatedFixture = { id: "h-1" };
  updateCalls = [];
  updateThrows = null;
  archiveWrites = [];
});

describe("PATCH /api/holdings/[id]", () => {
  test("numeric + string + null fields forwarded, id relayed back", async () => {
    const res = await PATCH(patch({ allocationPct: 30, purchasePrice: 150, purchaseDate: null, quantity: null, thesis: "updated thesis text" }), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe("h-1");
    expect(updateCalls).toEqual([
      { id: "h-1", patch: { allocationPct: 30, purchasePrice: 150, purchaseDate: null, quantity: null, thesis: "updated thesis text" } },
    ]);
  });

  test("empty patch → 400 Nothing to update", async () => {
    const res = await PATCH(patch({}), ctx("h-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Nothing to update");
    expect(updateCalls).toHaveLength(0);
  });

  test("unknown-typed fields are ignored → the empty-patch 400 guard fires", async () => {
    const res = await PATCH(patch({ quantity: "ten", note: "extra" }), ctx("h-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Nothing to update");
    expect(updateCalls).toHaveLength(0);
  });

  test("prisma P2025 → honest 404", async () => {
    updateThrows = Object.assign(new Error("record not found"), { code: "P2025" });
    const res = await PATCH(patch({ quantity: 5 }), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Holding not found");
  });

  test("service validation message → 400", async () => {
    updateThrows = new Error("Quantity must be a positive number when provided");
    const res = await PATCH(patch({ quantity: -5 }), ctx("h-1"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("Quantity must be a positive number when provided");
  });

  test("unexpected failure → honest 500", async () => {
    updateThrows = new Error("db exploded");
    const res = await PATCH(patch({ quantity: 5 }), ctx("h-1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Failed to update holding");
  });
});

describe("DELETE /api/holdings/[id] — archive, never erase", () => {
  test("unknown holding → honest 404", async () => {
    const res = await DELETE(new Request("http://localhost/api/holdings/ghost", { method: "DELETE" }), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Holding not found");
  });

  test("already archived → { ok: true, alreadyArchived: true } with no write", async () => {
    const res = await DELETE(new Request("http://localhost/api/holdings/h-2", { method: "DELETE" }), ctx("h-2"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; alreadyArchived: boolean };
    expect(body.ok).toBe(true);
    expect(body.alreadyArchived).toBe(true);
    expect(archiveWrites).toHaveLength(0);
  });

  test("fresh holding → archived true + the history-is-never-destroyed note", async () => {
    const res = await DELETE(new Request("http://localhost/api/holdings/h-1", { method: "DELETE" }), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; archived: boolean; note: string };
    expect(body.ok).toBe(true);
    expect(body.archived).toBe(true);
    expect(body.note).toContain("Archived, never erased");
    expect(body.note).toContain("history is never silently destroyed");
    expect(archiveWrites).toHaveLength(1);
    expect(archiveWrites[0].archivedAt).toBeInstanceOf(Date);
  });
});

